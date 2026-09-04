// Single service layer for every Supabase call the app makes — nothing in index.html talks
// to Supabase directly except through window.DataService. All functions degrade gracefully
// (return null/[]/false, never throw into the UI) when Supabase isn't configured, so the
// hardcoded-values fallback path in index.html keeps working with zero credentials.
(function () {
  function client() { return window.STECSupabase || null; }
  function configured() { return !!(window.STECSupabaseConfigured && client()); }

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
  // app_settings (0003) holds the editable engineering/business configuration seeded by
  // migration 0015 — the commercial rate block and the ANCHOR_6/ANCHOR_10 BOQ anchors. Returned
  // as a plain { key: value } map so callers never deal with row shape. Public read by design
  // (0004 policy `using (true)`): these are published commercial rates, never secrets.
  // null (not {}) on failure, so "could not load" stays distinguishable from "loaded, empty" —
  // only the former is allowed to fall back to the hardcoded constants.
  async function loadAppSettings() {
    if (!configured()) return null;
    const { data, error } = await client().from('app_settings').select('key, value');
    if (error) { console.warn('[DataService] loadAppSettings failed', error.message); return null; }
    const map = {};
    for (const row of data || []) map[row.key] = row.value;
    return map;
  }

  // Provenance stamp for a proposal being generated: which generation of the engineering
  // configuration was in force (migration 0017). Aggregate timestamps and counts only — no
  // prices or client data cross this boundary. Returns null when unavailable (Supabase not
  // configured, or 0017 not yet applied), and a null stamp never blocks generating a proposal:
  // the snapshot, not this, is what reproduces the quote.
  async function getEngineeringConfigVersion() {
    if (!configured()) return null;
    const { data, error } = await client().rpc('engineering_config_version');
    if (error) { console.warn('[DataService] engineering_config_version failed', error.message); return null; }
    return data || null;
  }

  // Single fetch of everything the calculation engine treats as canonical configuration.
  // Every consumer — calculator, recommendation, BOQ, proposal, PDF, admin — goes through this
  // one call rather than keeping its own copy, which is what stops the four screens from
  // drifting apart. Each member is independently null on failure so one unreachable table
  // degrades that slice to its offline fallback instead of blanking the whole engine.
  async function refreshEngineeringData() {
    const [rules, pricing, products, settings] = await Promise.all([
      loadCalculationRules(), loadPricingPackages(), loadProducts(), loadAppSettings(),
    ]);
    return { rules, pricing, products, settings };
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
      // Provenance (migration 0017). Optional server-side, so an older deployment that has not
      // applied 0017 yet still finalizes successfully instead of failing on unknown arguments.
      p_config_version: proposal.configVersion || null,
      p_input_fingerprint: proposal.inputFingerprint || null,
    });
    if (error) { console.warn('[DataService] finalizeProposal failed', error.message); return { ok: false, error: error.message }; }
    const row = data && data[0];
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
    return !!data;
  }

  async function sendProposalEmail(proposalId, recipientEmail) {
    if (!configured()) return { ok: false, message: 'Email backend is not configured.' };
    const { data, error } = await client().functions.invoke('send-proposal-email', { body: { proposal_id: proposalId, recipient_email: recipientEmail } });
    if (error) return { ok: false, message: (data && data.message) || error.message || 'The email could not be sent.' };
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
    if (error) return { ok: false, message: (data && data.message) || error.message || "The Solar Assistant is temporarily unavailable." };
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
  // Admin error presentation
  // ---------------------------------------------------------------------
  // Postgres/PostgREST/Supabase errors are engineering diagnostics, not end-user copy. Raw
  // strings like "permission denied for table products" used to be rendered straight into the
  // admin panel. Everything admin-facing now goes through this: the technical detail is logged
  // to the console (where an engineer can actually act on it) and the caller gets a plain-English
  // sentence plus a stable `code` it can branch on.
  //
  // `error` is kept as the friendly string because that is the field the UI already reads;
  // `technical` carries the original message for anyone who wants it (never rendered by default).
  const ADMIN_ERROR_CODES = {
    '42501': 'permission',       // insufficient_privilege — missing table GRANT
    'PGRST301': 'session',       // JWT expired / invalid
    '23505': 'duplicate',        // unique_violation
    '23514': 'constraint',       // check_violation
    '23503': 'reference',        // foreign_key_violation
    '22P02': 'invalid_input',    // invalid_text_representation
  };
  const ENTITY_LABELS = {
    products: 'Product Catalog',
    calculation_rules: 'Recommendation Rules',
    pricing_packages: 'Pricing',
    audit_logs: 'Audit Log',
    app_settings: 'System Settings',
    admin_profiles: 'Engineering account',
  };
  function describeAdminError(error, table, operation) {
    const label = ENTITY_LABELS[table] || 'This engineering data';
    const raw = (error && (error.message || error.error_description || error.details)) || 'Unknown error';
    const rawCode = String((error && error.code) || '');
    let code = ADMIN_ERROR_CODES[rawCode] || '';
    // PostgREST surfaces a missing GRANT as message text on some versions and as code 42501 on
    // others — match both rather than depending on one shape.
    if (!code && /permission denied|insufficient privilege/i.test(raw)) code = 'permission';
    if (!code && /row-level security|violates row-level/i.test(raw)) code = 'permission';
    if (!code && /jwt|token is expired|not authenticated/i.test(raw)) code = 'session';
    if (!code && /fetch|network|failed to fetch/i.test(raw)) code = 'network';

    let message;
    switch (code) {
      case 'permission':
        message = label + ' could not be ' + (operation === 'read' ? 'loaded' : 'saved') +
          '. Your Engineering account does not currently have permission to access this data.';
        break;
      case 'session':
        message = 'Your Engineering session has expired. Sign in again to continue.';
        break;
      case 'duplicate':
        message = 'A record with these details already exists in ' + label + '.';
        break;
      case 'constraint':
        message = 'One or more values are outside the range this record allows. Check the highlighted fields and try again.';
        break;
      case 'reference':
        message = 'This record is still referenced by other engineering data and cannot be removed.';
        break;
      case 'invalid_input':
        message = 'One or more values are not in the expected format. Check the numeric fields and try again.';
        break;
      case 'network':
        message = label + ' could not be reached. Check your connection and retry.';
        break;
      default:
        message = label + ' could not be ' + (operation === 'read' ? 'loaded' : 'saved') + ' right now. Please retry.';
    }
    // Technical detail goes to the console only — deliberately never returned as the display string.
    console.warn('[DataService] ' + table + '.' + operation + ' failed [' + (rawCode || 'no-code') + ']: ' + raw, error);
    return { ok: false, error: message, code: code || 'unknown', technical: raw };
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
    if (error || !profile) {
      // A privilege/RLS failure here is indistinguishable from "no admin row" as far as
      // authorization goes — both mean "not an admin", and that stays the answer. But an actual
      // error is a different operational situation from a clean miss, so it is logged and
      // reported separately instead of being silently folded into "not an admin".
      if (error) describeAdminError(error, 'admin_profiles', 'read');
      return { ok: true, isAdmin: false, email: session.user.email, profileError: !!error };
    }
    // userId is returned for in-app attribution only (matching audit_logs.admin_user so the Audit
    // Log can label a row "You"). It is never rendered in the account area — see section 11 of the
    // Engineering spec: no tokens, no internal ids on screen.
    return { ok: true, isAdmin: true, email: session.user.email, fullName: profile.full_name, userId: session.user.id };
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
  // Every entry point below is guarded by configured() first: without it, client() is null and
  // `client().from(...)` throws a TypeError out of the caller's Promise.all, which the admin UI
  // then reports as an unexplained blank screen rather than "backend not configured".
  const NOT_CONFIGURED = (table, operation) => ({
    ok: false, code: 'not_configured', technical: 'Supabase is not configured',
    error: (ENTITY_LABELS[table] || 'This engineering data') + ' is unavailable because the backend is not configured yet (see SETUP.md).',
  });
  function crud(table, orderCol) {
    return {
      list: async () => {
        if (!configured()) return { ...NOT_CONFIGURED(table, 'read'), data: [] };
        const { data, error } = await client().from(table).select('*').order(orderCol || 'created_at', { ascending: true });
        if (error) return { ...describeAdminError(error, table, 'read'), data: [] };
        return { ok: true, data };
      },
      save: async (row) => {
        if (!configured()) return NOT_CONFIGURED(table, 'write');
        const { data, error } = await client().from(table).upsert(row).select().single();
        if (error) return describeAdminError(error, table, 'write');
        return { ok: true, data };
      },
      // Deactivation, not deletion — this is what the admin "Deactivate" button calls.
      // calculation_rules and pricing_packages are referenced by proposals.rule_id /
      // proposals.pricing_package_id and system_recommendations (0003), and every historical
      // proposal's frozen snapshot names the product rows it was quoted from. Hard-deleting a
      // referenced row either fails outright on the foreign key or erases the provenance of a
      // quote already sent to a client. Flipping active=false instead removes the row from every
      // new calculation immediately (loadCalculationRules/loadPricingPackages/loadProducts all
      // filter active=true) while history keeps resolving. Returns the refetched row so the
      // caller can confirm the write landed rather than assuming it did.
      deactivate: async (id) => {
        if (!configured()) return NOT_CONFIGURED(table, 'write');
        const { data, error } = await client().from(table).update({ active: false }).eq('id', id).select().single();
        if (error) return describeAdminError(error, table, 'write');
        return { ok: true, data };
      },
      // Mirror of deactivate() — the Engineering UI's "Activate" action. Same single-row,
      // single-column update, so it inherits the same audit trigger and the same RLS check.
      activate: async (id) => {
        if (!configured()) return NOT_CONFIGURED(table, 'write');
        const { data, error } = await client().from(table).update({ active: true }).eq('id', id).select().single();
        if (error) return describeAdminError(error, table, 'write');
        return { ok: true, data };
      },
      // Hard delete. Still available for rows that were never referenced by a proposal (e.g.
      // a typo'd row created and removed in the same session); the admin UI deliberately does
      // not offer it, so nothing reachable from the browser can destroy quoted history.
      remove: async (id) => {
        if (!configured()) return NOT_CONFIGURED(table, 'write');
        const { error } = await client().from(table).delete().eq('id', id);
        if (error) return describeAdminError(error, table, 'delete');
        return { ok: true };
      },
    };
  }
  // Admin write for app_settings. Keyed by `key` (app_settings' primary key) rather than an id,
  // so this is an upsert on that column. Returns the refetched row so the caller can update its
  // state from what the database actually stored rather than from what it hoped it stored.
  // updated_at is set here because app_settings has no trigger maintaining it (0003).
  async function adminSaveSetting(key, value) {
    if (!configured()) return NOT_CONFIGURED('app_settings', 'write');
    const { data, error } = await client().from('app_settings')
      .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' })
      .select().single();
    if (error) return describeAdminError(error, 'app_settings', 'write');
    return { ok: true, data };
  }
  // ---------------------------------------------------------------------
  // Google Sheets manual sync (Phase 7). The browser only ever sends a mode and, for 'apply',
  // the admin's per-row DECISIONS — never configuration data. The Sheet is read, validated,
  // diffed and written entirely inside the sheets-sync Edge Function, which holds the Google
  // credential and the service-role key server-side. supabase-js attaches the signed-in admin's
  // JWT automatically; the function verifies it against admin_profiles before doing anything.
  // ---------------------------------------------------------------------
  async function sheetsSyncInvoke(body) {
    if (!configured()) return { ok: false, message: 'Supabase is not configured.' };
    const { data, error } = await client().functions.invoke('sheets-sync', { body });
    if (error) return { ok: false, message: (data && data.message) || error.message || 'The Google Sheets sync is unavailable.' };
    return data || { ok: false, message: 'No response from the sync service.' };
  }
  const sheetsSyncStatus = () => sheetsSyncInvoke({ mode: 'status' });
  // Read-only: returns the proposed changes and writes nothing.
  const sheetsSyncPreview = () => sheetsSyncInvoke({ mode: 'preview' });
  // Applies ONLY the rows present in `decisions`. Each decision carries the db_value the admin
  // was actually shown, so the function can refuse a row whose database value moved since the
  // preview instead of overwriting a change nobody reviewed.
  const sheetsSyncApply = (decisions) => sheetsSyncInvoke({ mode: 'apply', decisions: decisions || [] });

  async function adminListSettings() {
    if (!configured()) return { ...NOT_CONFIGURED('app_settings', 'read'), data: [] };
    const { data, error } = await client().from('app_settings').select('*').order('key', { ascending: true });
    if (error) return { ...describeAdminError(error, 'app_settings', 'read'), data: [] };
    return { ok: true, data };
  }

  const adminRules = () => crud('calculation_rules', 'priority');
  const adminPricing = () => crud('pricing_packages', 'system_kw');
  const adminProducts = () => crud('products', 'category');

  async function adminListAuditLogs(limit) {
    if (!configured()) return { ...NOT_CONFIGURED('audit_logs', 'read'), data: [] };
    const { data, error } = await client().from('audit_logs').select('*').order('created_at', { ascending: false }).limit(limit || 100);
    if (error) return { ...describeAdminError(error, 'audit_logs', 'read'), data: [] };
    return { ok: true, data };
  }

  // Admin-only Excel import: rows are already parsed/mapped/previewed client-side (SheetJS,
  // in index.html's admin Excel-import UI); this just persists the admin-approved rows.
  // `kind` selects the target table; RLS's is_active_admin() is the actual enforcement.
  // Routed through the admin_import_rows() RPC (migration 0018) rather than a direct table
  // insert, so the write can declare source='excel_import' inside its own transaction and have
  // the audit/provenance triggers observe it. A direct PostgREST insert cannot do that — each
  // request is its own transaction, so a separately-issued set_config would never be visible to
  // the trigger. Authorization is unchanged: the RPC re-checks is_active_admin() server-side.
  async function adminImportRows(kind, rows) {
    const table = kind === 'rules' ? 'calculation_rules' : kind === 'pricing' ? 'pricing_packages' : 'products';
    if (!configured()) return { ...NOT_CONFIGURED(table, 'write'), inserted: 0 };
    if (!rows || !rows.length) return { ok: false, error: 'There are no rows to import.', code: 'empty', inserted: 0 };
    const { data, error } = await client().rpc('admin_import_rows', { p_kind: kind, p_rows: rows });
    if (error) return { ...describeAdminError(error, table, 'write'), inserted: 0 };
    return { ok: true, inserted: Number(data) || 0 };
  }
  async function uploadExcelImportFile(file) {
    if (!configured() || !file) return { ok: false };
    const path = Date.now() + '-' + file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const { error } = await client().storage.from('excel-imports').upload(path, file, { contentType: file.type || undefined });
    if (error) { console.warn('[DataService] uploadExcelImportFile failed', error.message); return { ok: false, error: 'The source file could not be archived. The import itself was not affected.' }; }
    return { ok: true, path: 'excel-imports/' + path };
  }

  window.DataService = {
    isConfigured: configured,
    loadCalculationRules, loadPricingPackages, loadProducts, loadAppSettings,
    // Canonical-configuration surface. These are the names the rest of the app should reach for:
    // one place that reads the source of truth, one call that refreshes all of it.
    getCalculationRules: loadCalculationRules,
    getPricingPackages: loadPricingPackages,
    getProducts: loadProducts,
    getEngineeringConfig: loadAppSettings,
    getEngineeringConfigVersion,
    refreshEngineeringData,
    ensureProject, saveProgress, finalizeProject, saveProposalAlternatives,
    uploadProjectFile, uploadProposalPdf, uploadExcelImportFile,
    finalizeProposal, recordProposalPdf, sendProposalEmail, askAssistant, fetchAssistantHistory,
    adminSignIn, adminSignOut, getAdminSession, onAdminAuthStateChange,
    adminRules, adminPricing, adminProducts, adminListAuditLogs, adminImportRows,
    adminSaveSetting, adminListSettings,
    sheetsSyncStatus, sheetsSyncPreview, sheetsSyncApply,
  };
})();
