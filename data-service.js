// Single service layer for every Supabase call the app makes — nothing in index.html talks
// to Supabase directly except through window.DataService. All functions degrade gracefully
// (return null/[]/false, never throw into the UI) when Supabase isn't configured, so the
// hardcoded-values fallback path in index.html keeps working with zero credentials.
(function () {
  function client() { return window.STECSupabase || null; }
  function configured() { return !!(window.STECSupabaseConfigured && client()); }

  // FunctionsHttpError keeps the Edge Function's structured JSON response on `context` rather
  // than in `data`. Reading that body preserves the safe code/message returned by our function
  // instead of replacing every 4xx/5xx with the unhelpful "non-2xx status code" SDK message.
  async function edgeFunctionError(error, data, fallbackMessage) {
    let payload = data && typeof data === 'object' ? data : null;
    if (!payload && error && error.context) {
      try {
        const response = typeof error.context.clone === 'function' ? error.context.clone() : error.context;
        payload = await response.json();
      } catch (_) {}
    }
    return {
      ok: false,
      code: (payload && payload.code) || 'EDGE_FUNCTION_ERROR',
      message: (payload && payload.message) || fallbackMessage,
    };
  }

  // ---------------------------------------------------------------------
  // Public config reads (RLS: anon may SELECT active=true rows only)
  // ---------------------------------------------------------------------
  async function loadCalculationRules() {
    if (!configured()) return null;
    const { data, error } = await client().from('calculation_rules').select('*').eq('active', true).order('priority', { ascending: true });
    if (error) { console.warn('[DataService] loadCalculationRules failed', error.message); return null; }
    return data;
  }
  async function loadPricingPackages() {
    if (!configured()) return null;
    const { data, error } = await client().from('pricing_packages').select('*').eq('active', true).order('system_kw', { ascending: true });
    if (error) { console.warn('[DataService] loadPricingPackages failed', error.message); return null; }
    return data;
  }
  async function loadProducts() {
    if (!configured()) return null;
    const { data, error } = await client().from('products').select('*').eq('active', true);
    if (error) { console.warn('[DataService] loadProducts failed', error.message); return null; }
    return data;
  }
  // Every app_settings row, keyed as { [key]: value } for easy lookup by
  // getEffectiveEngineeringConfig()/getEffectiveAnchors() in index.html — those keys
  // ('engineering_config', 'boq_anchor_6', 'boq_anchor_10') are seeded by migration 0015.
  async function loadAppSettings() {
    if (!configured()) return null;
    const { data, error } = await client().from('app_settings').select('key, value');
    if (error) { console.warn('[DataService] loadAppSettings failed', error.message); return null; }
    const out = {};
    for (const row of data || []) out[row.key] = row.value;
    return out;
  }
  // Cable route allowance/surcharge rules (migration 0016) — the Sheet/Supabase-backed
  // replacement for the hardcoded CABLE_ROUTE_RULES constant in index.html.
  async function loadCableRules() {
    if (!configured()) return null;
    const { data, error } = await client().from('cable_rules').select('*').eq('active', true);
    if (error) { console.warn('[DataService] loadCableRules failed', error.message); return null; }
    return data;
  }
  // Client-facing read of the APPROVED (Google-Sheets-sourced) Major Components BOQ — Section H
  // only (panel/inverter/battery model+qty+cost), Hybrid only, for both families at once. RLS
  // (migration 0030) scopes this to active=true rows only, the same "anon may read active rows"
  // pattern as every other function in this block. Absence of a row for a given
  // (system_family, system_kw) is the normal, expected "not yet approved" state — the caller
  // decides what that means (block the option), this function never guesses or falls back.
  async function loadApprovedBoqLines() {
    if (!configured()) return null;
    const { data, error } = await client().from('boq_approved_lines').select('*')
      .eq('active', true);
    if (error) { console.warn('[DataService] loadApprovedBoqLines failed', error.message); return null; }
    return data;
  }
  let pricingRefresh = null;
  async function syncBoqPricing() {
    if (!configured()) return { rows: [], sources: {} };
    if (pricingRefresh) return pricingRefresh;
    pricingRefresh = (async () => {
      const sources = {};
      await Promise.all(['standard', 'huawei'].map(async source => {
        try {
          const { data, error } = await client().functions.invoke('boq-adapter', { body: { mode: 'sync', source } });
          sources[source] = !error && data && data.ok ? data : { ok: false, message: 'Pricing source could not be refreshed. Please retry.' };
        } catch (_) {
          sources[source] = { ok: false, message: 'Pricing source could not be refreshed. Please retry.' };
        }
      }));
      const rows = await loadApprovedBoqLines();
      return { sources, rows: (rows || []).filter(row => {
        const source = sources[row.system_family];
        const scope = Number(row.system_kw) + ':' + row.system_type + ':' + (row.critical_loads ? 'yes' : 'no');
        return source && source.ok && source.versionId === row.config_version
          && Array.isArray(source.availableScopes) && source.availableScopes.includes(scope);
      }) };
    })();
    try { return await pricingRefresh; } finally { pricingRefresh = null; }
  }
  // Aggregate fingerprint of the live engineering configuration (migration 0018), stamped into
  // a proposal at generation time so an old proposal's frozen snapshot can be explained later —
  // never read back to recompute a price.
  async function getEngineeringConfigVersion() {
    if (!configured()) return null;
    const { data, error } = await client().rpc('engineering_config_version');
    if (error) { console.warn('[DataService] getEngineeringConfigVersion failed', error.message); return null; }
    return data || null;
  }

  // ---------------------------------------------------------------------
  // Public project persistence (token-gated RPCs — see 0004_rls_policies.sql)
  // ---------------------------------------------------------------------
  const TOKEN_KEY = 'stec_supabase_access_token';

  async function ensureProject() {
    if (!configured()) return null;
    let token = null;
    try { token = localStorage.getItem(TOKEN_KEY); } catch (e) {}
    if (token) {
      const { data, error } = await client().rpc('get_project_by_token', { p_access_token: token });
      if (!error && data) return { id: data.id, accessToken: token, projectCode: data.project_code, progressData: data.progress_data || {} };
      // token invalid/expired server-side — fall through and mint a new project
    }
    const { data: created, error: createErr } = await client().rpc('create_project');
    if (createErr || !created || !created[0]) { console.warn('[DataService] ensureProject failed', createErr && createErr.message); return null; }
    const row = created[0];
    try { localStorage.setItem(TOKEN_KEY, row.access_token); } catch (e) {}
    return { id: row.id, accessToken: row.access_token, projectCode: row.project_code, progressData: {} };
  }

  async function saveProgress(accessToken, progressObj) {
    if (!configured() || !accessToken) return false;
    const { data, error } = await client().rpc('save_project_progress', { p_access_token: accessToken, p_progress: progressObj });
    if (error) { console.warn('[DataService] saveProgress failed', error.message); return false; }
    if (data) queueMonitoring(accessToken);
    return !!data;
  }

  async function finalizeProject(accessToken, parts) {
    if (!configured() || !accessToken) return false;
    const { data, error } = await client().rpc('finalize_project', {
      p_access_token: accessToken,
      p_client: parts.client || {}, p_energy: parts.energy || {}, p_technical: parts.technical || {},
      p_config: parts.config || {}, p_recommendation: parts.recommendation || {},
    });
    if (error) { console.warn('[DataService] finalizeProject failed', error.message); return false; }
    if (data) queueMonitoring(accessToken);
    return !!data;
  }

  // Persists the client's SAVED proposal options (1 to 3) into proposal_alternatives /
  // proposal_alternative_items (migration 0011). Token-gated exactly like saveProgress and
  // finalizeProject — the opaque access_token is the authorization check, and the RPC resolves
  // the project from it rather than trusting any project id from the browser. Best-effort: a
  // failure is logged and reported, never thrown, because the frozen local snapshot is what the
  // wizard actually renders from.
  async function saveProposalAlternatives(accessToken, alternatives) {
    if (!configured() || !accessToken) return false;
    const { data, error } = await client().rpc('save_proposal_alternatives', {
      p_access_token: accessToken, p_alternatives: alternatives || [],
    });
    if (error) { console.warn('[DataService] saveProposalAlternatives failed', error.message); return false; }
    return !!data;
  }

  // ---------------------------------------------------------------------
  // Files
  // ---------------------------------------------------------------------
  async function uploadProjectFile(accessToken, file, fileKind) {
    if (!configured() || !accessToken || !file) return { ok: false };
    const bucket = fileKind === 'site_image' ? 'site-images' : 'project-uploads';
    const path = accessToken + '/' + Date.now() + '-' + file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const { error: uploadErr } = await client().storage.from(bucket).upload(path, file, { contentType: file.type || undefined });
    if (uploadErr) { console.warn('[DataService] uploadProjectFile failed', uploadErr.message); return { ok: false, error: uploadErr.message }; }
    const { data: recorded, error: rpcErr } = await client().rpc('record_project_file', {
      p_access_token: accessToken, p_filename: file.name, p_storage_path: bucket + '/' + path, p_mime_type: file.type || null, p_file_kind: fileKind || 'other',
    });
    if (rpcErr) { console.warn('[DataService] record_project_file failed', rpcErr.message); }
    return { ok: !!recorded, path: bucket + '/' + path };
  }

  // Same PDF blob buildProposalPdf() produced for Download PDF — uploaded verbatim, never
  // regenerated for email. Kept as a direct storage call (not a new RPC) since the
  // proposal-pdfs bucket policy (0002) is anon insert-only — deliberately no anon UPDATE
  // policy, so anon can never overwrite an existing file's contents. upsert MUST be false to
  // respect that: upsert:true compiles to INSERT ... ON CONFLICT DO UPDATE server-side, which
  // Postgres RLS requires an UPDATE-satisfying policy for regardless of whether a conflict
  // actually occurs — anon has none, so upsert:true always fails here (confirmed empirically).
  //
  // With upsert:false, a genuine retry/"Send Again" for the same proposalId — which re-uploads
  // to this function's same deterministic path — now hits Storage's own duplicate-key
  // rejection (statusCode '409', code 'KeyAlreadyExists') instead of succeeding outright. That
  // specific, unambiguous case is treated as success: the PDF is already there, byte-identical
  // (buildProposalPdf() is deterministic from the same frozen snapshot, so there's nothing new
  // to upload), and the path is already known deterministically — no need to look it up. Any
  // other error still fails normally; this never grants anon the ability to overwrite content.
  async function uploadProposalPdf(proposalId, pdfBlob) {
    if (!configured()) return { ok: false };
    const path = 'proposals/' + proposalId + '.pdf';
    const { error } = await client().storage.from('proposal-pdfs').upload(path, pdfBlob, { contentType: 'application/pdf', upsert: false });
    if (error) {
      const isDuplicate = error.statusCode === '409' || error.code === 'KeyAlreadyExists';
      if (!isDuplicate) { console.warn('[DataService] uploadProposalPdf failed', error.message); return { ok: false, error: error.message }; }
    }
    return { ok: true, path };
  }

  // Replaces the old raw `.from('proposals').upsert(...)` — proposals has no anon insert/update
  // policy any more (see migration 0007), so this token-gated, server-validated RPC is now the
  // only way a proposals row gets created or updated. Idempotent by id: a second call for the
  // same id from the same project (e.g. Generate, then Send with an edited recipient email)
  // updates that row in place rather than erroring or duplicating.
  async function finalizeProposal(accessToken, proposal) {
    if (!configured() || !accessToken) return { ok: false, error: 'not_configured' };
    const { data, error } = await client().rpc('finalize_proposal', {
      p_access_token: accessToken,
      p_id: proposal.id,
      p_client_name: proposal.clientName,
      p_client_email: proposal.clientEmail,
      p_project_name: proposal.projectName,
      p_recommended_system: proposal.recommendedSystem,
      p_pricing: proposal.pricing,
      p_financial_analysis: proposal.financialAnalysis,
      p_rule_id: proposal.ruleId || null,
      p_pricing_package_id: proposal.pricingPackageId || null,
      p_snapshot: proposal.snapshot,
      // Provenance only (migration 0018) — first-write-wins server-side, so a later re-finalize
      // at email time (which does not resend these) never blanks out the original stamp.
      p_config_version: proposal.configVersion || null,
      p_input_fingerprint: proposal.inputFingerprint || null,
    });
    if (error) { console.warn('[DataService] finalizeProposal failed', error.message); return { ok: false, error: error.message }; }
    const row = data && data[0];
    queueMonitoring(accessToken, proposal.id);
    return { ok: true, proposalNumber: row ? row.proposal_number : null };
  }

  // Attaches the PDF's storage path after the fact, once uploadProposalPdf() finishes —
  // decoupled from finalizeProposal() so the row can exist (and be emailed) even if this
  // particular call fails; see migration 0007's record_proposal_pdf().
  async function recordProposalPdf(accessToken, proposalId, pdfStoragePath) {
    if (!configured() || !accessToken) return false;
    const { data, error } = await client().rpc('record_proposal_pdf', {
      p_access_token: accessToken, p_proposal_id: proposalId, p_pdf_storage_path: pdfStoragePath,
    });
    if (error) { console.warn('[DataService] recordProposalPdf failed', error.message); return false; }
    if (data) queueMonitoring(accessToken, proposalId);
    return !!data;
  }

  // The SQL outbox is authoritative. A browser wake-up makes normal saves immediate, while
  // the server scheduler retries after the page closes. No Google secret/client list is public.
  let monitoringWork = null;
  let monitoringWake = null;
  function queueMonitoring(accessToken, proposalId) {
    monitoringWake = { accessToken, proposalId };
    if (monitoringWork) return;
    monitoringWork = Promise.resolve().then(async () => {
      while (monitoringWake) {
        const next = monitoringWake;
        monitoringWake = null;
        await syncProjectMonitoring(next.accessToken, next.proposalId);
      }
    }).catch(() => {}).finally(() => { monitoringWork = null; });
  }
  async function monitoringInvoke(body) {
    if (!configured()) return { ok: false, configured: false, connected: false, queued: true, code: 'MONITORING_SETUP_REQUIRED', message: 'Cloud monitoring is not connected yet.' };
    try {
      const { data, error } = await client().functions.invoke('client-monitoring', { body });
      if (error) return edgeFunctionError(error, data, 'Saved records are queued for monitoring retry.');
      return data || { ok: false, queued: true, message: 'Monitoring will retry.' };
    } catch (_) { return { ok: false, queued: true, code: 'MONITORING_UNAVAILABLE', message: 'Saved records are queued for monitoring retry.' }; }
  }
  const syncProjectMonitoring = (accessToken, proposalId) => !accessToken
    ? Promise.resolve({ ok: false, code: 'SESSION_REQUIRED', message: 'Your assessment session is required.' })
    : monitoringInvoke({ mode: 'sync', access_token: accessToken, ...(proposalId ? { proposal_id: proposalId } : {}) });
  const monitoringStatus = () => monitoringInvoke({ mode: 'status' });
  const monitoringInitialize = () => monitoringInvoke({ mode: 'initialize' });
  const monitoringRetry = (limit) => monitoringInvoke({ mode: 'retry', limit: limit || 10 });
  async function adminListMonitoring(limit, offset) {
    const result = await monitoringInvoke({ mode: 'list', limit: limit || 100, offset: offset || 0 });
    return { ...result, data: Array.isArray(result.data) ? result.data : [] };
  }

  async function sendProposalEmail(proposalId, recipientEmail, accessToken, options) {
    if (!configured()) return { ok: false, message: 'Email backend is not configured.' };
    if (!accessToken) return { ok: false, message: 'Your project session is not ready. Please reload and try again.' };
    const { data, error } = await client().functions.invoke('send-proposal-email', { body: { proposal_id: proposalId, recipient_email: recipientEmail, access_token: accessToken, ...(options && options.resend === true ? { resend: true } : {}) } });
    if (error) return edgeFunctionError(error, data, 'The email could not be sent.');
    if (data && data.ok) queueMonitoring(accessToken, proposalId);
    return data || { ok: false, message: 'No response from email service.' };
  }

  // Solar Engineer Assistant chat — the browser only ever sends the project's access_token,
  // session id, wizard step, and the question text. Project data and the Gemini API key never
  // leave the assistant-chat Edge Function; see supabase/functions/assistant-chat/index.ts.
  async function askAssistant(accessToken, sessionId, wizardStep, question) {
    if (!configured()) return { ok: false, message: "The Solar Assistant isn't available right now." };
    if (!accessToken) return { ok: false, message: "The Solar Assistant isn't available right now — your session isn't ready yet." };
    const { data, error } = await client().functions.invoke('assistant-chat', {
      body: { access_token: accessToken, session_id: sessionId, wizard_step: wizardStep, question },
    });
    if (error) return edgeFunctionError(error, data, "The Solar Assistant is temporarily unavailable.");
    return data || { ok: false, message: 'No response from the Solar Assistant.' };
  }

  // Restores the assistant's active (not-yet-expired, server-enforced) conversation for this
  // project+session, if one exists — used when the floating widget mounts/reopens so a reload
  // within the 1-hour retention window still shows the prior turns. Returns
  // { ok:true, conversation: null } (not an error) when there is nothing to restore, e.g. the
  // conversation expired — the caller should treat that as "start fresh", not report a failure.
  async function fetchAssistantHistory(accessToken, sessionId) {
    if (!configured() || !accessToken) return { ok: true, conversation: null };
    const { data, error } = await client().functions.invoke('assistant-chat', {
      body: { access_token: accessToken, session_id: sessionId, mode: 'history' },
    });
    if (error) return { ok: true, conversation: null };
    return data || { ok: true, conversation: null };
  }

  // ---------------------------------------------------------------------
  // Admin auth
  // ---------------------------------------------------------------------
  async function adminSignIn(email, password) {
    if (!configured()) return { ok: false, error: 'Supabase is not configured.' };
    const { error } = await client().auth.signInWithPassword({ email, password });
    if (error) return { ok: false, error: error.message };
    return getAdminSession();
  }
  async function adminSignOut() {
    if (!configured()) return;
    await client().auth.signOut();
  }
  // Real admin gate: authenticated Supabase user AND a matching admin_profiles row with
  // role='admin' and active=true. Never just "is a button hidden" — every admin write also
  // re-checked server-side by RLS's is_active_admin(), so this check is defense-in-depth for
  // the UI, not the actual security boundary.
  async function getAdminSession() {
    if (!configured()) return { ok: false, isAdmin: false };
    const { data: sessionData } = await client().auth.getSession();
    const session = sessionData && sessionData.session;
    if (!session) return { ok: true, isAdmin: false };
    const { data: profile, error } = await client().from('admin_profiles').select('*').eq('user_id', session.user.id).eq('active', true).eq('role', 'admin').maybeSingle();
    if (error || !profile) return { ok: true, isAdmin: false, email: session.user.email };
    return { ok: true, isAdmin: true, email: session.user.email, fullName: profile.full_name };
  }

  // Lets the app react when the Supabase session itself changes (sign-out in another tab,
  // token refresh failure, expiry) instead of only re-checking on demand. The callback is
  // handed the raw (event, session) pair; callers decide what "no longer admin" means by
  // re-running getAdminSession() themselves — this function never assumes admin status.
  function onAdminAuthStateChange(callback) {
    if (!configured() || typeof callback !== 'function') return { unsubscribe: () => {} };
    const { data } = client().auth.onAuthStateChange((event, session) => callback(event, session));
    return { unsubscribe: () => data && data.subscription && data.subscription.unsubscribe() };
  }

  // ---------------------------------------------------------------------
  // Admin CRUD (RLS additionally enforces is_active_admin() server-side on every call)
  // ---------------------------------------------------------------------
  function crud(table, orderCol) {
    return {
      list: async () => {
        const { data, error } = await client().from(table).select('*').order(orderCol || 'created_at', { ascending: true });
        if (error) return { ok: false, error: error.message, data: [] };
        return { ok: true, data };
      },
      save: async (row) => {
        const { data, error } = await client().from(table).upsert(row).select().single();
        if (error) return { ok: false, error: error.message };
        return { ok: true, data };
      },
      remove: async (id) => {
        const { error } = await client().from(table).delete().eq('id', id);
        if (error) return { ok: false, error: error.message };
        return { ok: true };
      },
    };
  }
  const adminRules = () => crud('calculation_rules', 'priority');
  const adminPricing = () => crud('pricing_packages', 'system_kw');
  const adminProducts = () => crud('products', 'category');
  const adminCableRules = () => crud('cable_rules', 'cable_type');

  // ---------------------------------------------------------------------
  // Google Sheets sync (Engineering Control Center -> Sheets Sync tab). Calls the sheets-sync
  // Edge Function with the admin's own session — supabase-js attaches the JWT automatically, so
  // no Google credential and no service-role key ever reaches the browser. See
  // supabase/functions/sheets-sync/index.ts for the preview/apply contract.
  // ---------------------------------------------------------------------
  async function sheetsSyncInvoke(body) {
    if (!configured()) return { ok: false, message: 'Supabase is not configured.' };
    const { data, error } = await client().functions.invoke('sheets-sync', { body });
    if (error) return { ok: false, message: (data && data.message) || error.message || 'The Google Sheets sync is unavailable.' };
    return data || { ok: false, message: 'No response from the sync service.' };
  }
  const sheetsSyncStatus  = () => sheetsSyncInvoke({ mode: 'status' });
  const sheetsSyncPreview = () => sheetsSyncInvoke({ mode: 'preview' });   // read-only, writes nothing
  const sheetsSyncApply   = (decisions) => sheetsSyncInvoke({ mode: 'apply', decisions: decisions || [] });

  async function adminListSheetSyncChanges(limit) {
    if (!configured()) return { ok: false, data: [] };
    const { data, error } = await client().from('sheet_sync_changes').select('*').order('synced_at', { ascending: false }).limit(limit || 50);
    if (error) return { ok: false, error: error.message, data: [] };
    return { ok: true, data };
  }

  // ---------------------------------------------------------------------
  // Dual-sheet BOQ adapter (Engineering Control Center -> BOQ Snapshots tab, Phase 1D). Calls the
  // boq-adapter Edge Function with the admin's own session, same pattern as sheetsSyncInvoke
  // above — no Google credential and no service-role key ever reach the browser. See
  // supabase/functions/boq-adapter/index.ts for the preview/approve contract. This function is a
  // NEW, separate Edge Function — it does not share code or state with sheets-sync/sheets-webhook,
  // and the existing Engineering Master Sheet integration those two power is untouched by it.
  // ---------------------------------------------------------------------
  async function boqAdapterInvoke(body) {
    if (!configured()) return { ok: false, message: 'Supabase is not configured.' };
    const { data, error } = await client().functions.invoke('boq-adapter', { body });
    if (error) return { ok: false, message: (data && data.message) || error.message || 'The BOQ adapter is unavailable.' };
    return data || { ok: false, message: 'No response from the BOQ adapter.' };
  }
  // source: 'standard' | 'huawei'. mode=preview is read-only — writes nothing to
  // boq_approved_lines/boq_snapshot_versions (see index.ts's own guard + boq-adapter tests).
  const boqAdapterPreview = (source) => boqAdapterInvoke({ source, mode: 'preview' });
  // decisions: [{ systemKw, systemType, section, itemCode, resolution }]. Refused (blocked) lines
  // — unresolved critical validation issues, unconfirmed Grid-Tied models — are reported back in
  // the response's `refused` array rather than silently skipped.
  const boqAdapterApprove = (source, decisions, label) => boqAdapterInvoke({ source, mode: 'approve', decisions: decisions || [], label });

  async function adminListBoqValidationIssues(source, limit) {
    if (!configured()) return { ok: false, data: [] };
    const { data, error } = await client().from('boq_validation_issues').select('*')
      .eq('system_family', source).neq('review_status', 'resolved')
      .order('severity', { ascending: false }).limit(limit || 100);
    if (error) return { ok: false, error: error.message, data: [] };
    return { ok: true, data };
  }

  async function adminListBoqSnapshotVersions(source, limit) {
    if (!configured()) return { ok: false, data: [] };
    const { data, error } = await client().from('boq_snapshot_versions').select('*')
      .eq('system_family', source).order('approved_at', { ascending: false }).limit(limit || 5);
    if (error) return { ok: false, error: error.message, data: [] };
    return { ok: true, data };
  }

  async function adminBoqApprovedLineCount(source) {
    if (!configured()) return { ok: false, count: 0 };
    const { count, error } = await client().from('boq_approved_lines').select('id', { count: 'exact', head: true })
      .eq('system_family', source).eq('active', true);
    if (error) return { ok: false, error: error.message, count: 0 };
    return { ok: true, count: count || 0 };
  }

  async function adminListAuditLogs(limit) {
    if (!configured()) return { ok: false, data: [] };
    const { data, error } = await client().from('audit_logs').select('*').order('created_at', { ascending: false }).limit(limit || 100);
    if (error) return { ok: false, error: error.message, data: [] };
    return { ok: true, data };
  }

  // Admin-only Excel import: rows are already parsed/mapped/previewed client-side (SheetJS,
  // in index.html's admin Excel-import UI); this just persists the admin-approved rows.
  // `kind` selects the target table; RLS's is_active_admin() is the actual enforcement.
  async function adminImportRows(kind, rows) {
    if (!configured() || !rows || !rows.length) return { ok: false, inserted: 0 };
    const table = kind === 'rules' ? 'calculation_rules' : kind === 'pricing' ? 'pricing_packages' : 'products';
    const { data, error } = await client().from(table).insert(rows).select();
    if (error) return { ok: false, error: error.message, inserted: 0 };
    return { ok: true, inserted: (data || []).length };
  }
  async function uploadExcelImportFile(file) {
    if (!configured() || !file) return { ok: false };
    const path = Date.now() + '-' + file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const { error } = await client().storage.from('excel-imports').upload(path, file, { contentType: file.type || undefined });
    if (error) return { ok: false, error: error.message };
    return { ok: true, path: 'excel-imports/' + path };
  }

  window.DataService = {
    isConfigured: configured,
    loadCalculationRules, loadPricingPackages, loadProducts, loadAppSettings, loadCableRules,
    getEngineeringConfigVersion, loadApprovedBoqLines, syncBoqPricing,
    loadApprovedBoqMajorComponents: loadApprovedBoqLines,
    ensureProject, saveProgress, finalizeProject, saveProposalAlternatives,
    uploadProjectFile, uploadProposalPdf, uploadExcelImportFile,
    finalizeProposal, recordProposalPdf, sendProposalEmail, askAssistant, fetchAssistantHistory,
    syncProjectMonitoring, monitoringStatus, monitoringInitialize, monitoringRetry, adminListMonitoring,
    adminSignIn, adminSignOut, getAdminSession, onAdminAuthStateChange,
    adminRules, adminPricing, adminProducts, adminCableRules, adminListAuditLogs, adminImportRows,
    sheetsSyncStatus, sheetsSyncPreview, sheetsSyncApply, adminListSheetSyncChanges,
    boqAdapterPreview, boqAdapterApprove, adminListBoqValidationIssues, adminListBoqSnapshotVersions, adminBoqApprovedLineCount,
  };
})();
