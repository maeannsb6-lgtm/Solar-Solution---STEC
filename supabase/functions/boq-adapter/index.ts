// Supabase Edge Function: boq-adapter
//
// Phase 1 dual-sheet BOQ pipeline (Standard + Huawei), READ-ONLY against Google Sheets:
//
//   Google Sheet (Standard or Huawei, read-only) -> this function, mode=preview
//     -> parse (parsers/standard.ts | parsers/huawei.ts) -> validate (validation.ts)
//     -> diff against the currently active boq_approved_lines snapshot -> return, WRITE NOTHING
//   mode=sync automatically publishes complete, valid scopes for client proposals.
//   ADMIN may also review per line: Use Sheet / Keep Database / Skip
//   -> this function, mode=approve -> writes ONLY approved, unblocked lines into a new
//      boq_snapshot_versions + boq_approved_lines batch, then boq_activate_snapshot_version()
//      (0027 migration) flips them active — refusing, in the database itself, any scope with an
//      unresolved critical validation issue or an unconfirmed Grid-Tied model.
//
// This function NEVER calls values.update / batchUpdate / append against Google — google-read.ts
// only ever calls spreadsheets.get with a spreadsheets.readonly-scoped token. auto_apply is not a
// concept in the manual path: mode=approve requires an authenticated admin.
// Public mode=sync accepts no client-provided prices and uses fixed source tabs only.
//
// Nothing here is read by the existing proposal engine yet (Phase 1F — no runtime cutover).
// Existing legacy sheets-sync/sheets-webhook, BOQ_EXCEL_SECTIONS, PACKAGES, HUAWEI_BOQ_PROFILES,
// HUAWEI_GRID_TIED_BOQ_PROFILES are all untouched by this function.
//
// Secrets (server-side only):
//   GOOGLE_STANDARD_SHEET_ID, GOOGLE_HUAWEI_SHEET_ID   the two workbook ids (see
//                                                       docs/dual-sheet-boq-continuation.md)
//   GOOGLE_SERVICE_ACCOUNT_JSON                        same Viewer-only credential sheets-sync /
//                                                       sheets-inspect already use
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are injected automatically.
//
// Deploy: supabase functions deploy boq-adapter

import { automaticScopes, snapshotRow } from './automatic.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type { NormalizedLine, SystemFamily, Tier, ValidationIssue } from './types.ts';
import { fetchCellFormula, fetchCellValue, fetchTabAsTable, fetchTabWithMergedHeader, getGoogleAccessToken } from './google-read.ts';
import type { SystemType } from './types.ts';

// Confirmed by live inspection (boq-sheet-diagnostic, 2026-09-18): both workbooks' SIZING tabs
// have row 1 blank and the real header split across row 6 (group labels "Hybrid"/"Grid Tie") and
// row 7 (specific "3 kW"/"6.3 kW"/"10 kW" sub-labels) — see google-read.ts's
// fetchTabWithMergedHeader for why these must be merged rather than read as a single row.
const SIZING_HEADER_ROWS = [6, 7];

// Confirmed by live inspection (boq-sheet-diagnostic, 2026-09-18): the Standard workbook's
// Quotation tab has its per-supplier price columns (including "STEC (Prev)" / "STEC (ACTUAL)")
// labeled on row 2, while the leading identity columns ("Number" / "Description") are labeled on
// row 4 — rows 1 and 3 carry unrelated title/contact-block text for far-right columns. Merging
// rows 2+4 the same way SIZING merges 6+7 puts every needed keyword in one row.
const QUOTATION_HEADER_ROWS = [2, 4];

// Confirmed by live inspection (2026-09-18): both workbooks' "BOQ" tabs have the same title-block
// row 1 (Project:/Type of System/Stec Actual/Profit/Remarks) and metadata rows 2-6 (Solar
// Capacity, Battery Capacity, Client:, Location:, DC Capacity) — the real per-column item header
// ("Item No."/"Description"/"Qty"/"Unit"/"Unit Cost (PHP)"/...) is row 7 alone (no merge needed).
const BOQ_HEADER_ROWS = [7];

const KNOWN_TIERS: Tier[] = [3, 6, 10];

/**
 * Reads BOQ!C2 (capacity) / BOQ!D2 (system type) — confirmed by live inspection (2026-09-18) to be
 * exactly the "current live quote scenario" cells this project's architecture has always referred
 * to as the read-only-only "scenario switch". Read, never written. Returns null (never a guess) if
 * either cell is missing or the capacity doesn't match one of the three known tiers.
 */
async function readCurrentBoqScope(
  token: string,
  spreadsheetId: string,
  boqTab: string,
  includeCriticalLoads = false,
): Promise<{ systemKw: Tier; systemType: SystemType; criticalLoads: boolean } | null> {
  let capacityRaw: unknown;
  let typeRaw: unknown;
  let criticalRaw: unknown = false;
  try {
    [capacityRaw, typeRaw, criticalRaw] = await Promise.all([
      fetchCellValue(token, spreadsheetId, boqTab, 'C2'),
      fetchCellValue(token, spreadsheetId, boqTab, 'D2'),
      includeCriticalLoads ? fetchCellValue(token, spreadsheetId, boqTab, 'F2') : Promise.resolve(false),
    ]);
  } catch {
    return null;
  }
  const capacityNum = typeof capacityRaw === 'number' ? capacityRaw : Number(capacityRaw);
  const tier = KNOWN_TIERS.find((t) => Number.isFinite(capacityNum) && Math.round(capacityNum) === t);
  if (!tier) return null;
  const typeText = String(typeRaw ?? '').toLowerCase();
  const criticalText = String(criticalRaw ?? '').trim().toLowerCase();
  if (includeCriticalLoads && !['yes', 'true', '1', 'no', 'false', '0'].includes(criticalText)) return null;
  const criticalLoads = includeCriticalLoads && ['yes', 'true', '1'].includes(criticalText);
  if (typeText.includes('hybrid')) return { systemKw: tier, systemType: 'hybrid', criticalLoads };
  if (typeText.includes('grid')) return { systemKw: tier, systemType: 'ongrid', criticalLoads };
  return null;
}
import { KNOWN_EQUIPMENT_ROLES as STANDARD_ROLES, parseStandardSizingTable, parseStandardWorkbook } from './parsers/standard.ts';
import { KNOWN_EQUIPMENT_ROLES as HUAWEI_ROLES, parseHuaweiSizingTable, parseHuaweiWorkbook } from './parsers/huawei.ts';
import { runCommonValidation } from './validation.ts';
import type { SizingEquipmentRow } from './validation.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } });
}

const SOURCE_ENV: Record<SystemFamily, string> = {
  standard: 'GOOGLE_STANDARD_SHEET_ID',
  huawei: 'GOOGLE_HUAWEI_SHEET_ID',
};

// Tab names as confirmed for Standard in docs/dual-sheet-boq-continuation.md. Huawei's tab names
// have not been independently re-verified beyond "same A1-H contract as Standard" — overridable
// per-request via payload.tabs for exactly that reason, without a code change.
const DEFAULT_TABS: Record<SystemFamily, { sizing: string; boq: string; quotation?: string; gridTiedBoq?: string }> = {
  standard: { sizing: 'SIZING', boq: 'BOQ', quotation: 'Quotation' },
  huawei: { sizing: 'SIZING', boq: 'BOQ' },
};

interface DecisionInput {
  systemKw: number;
  systemType: string;
  section: string;
  itemCode: string;
  resolution: 'use_sheet' | 'keep_database' | 'skip';
}

function lineKey(l: { systemKw: number; systemType: string; section: string; itemCode: string }): string {
  return [l.systemKw, l.systemType, l.section, l.itemCode].join('::');
}

async function parseSource(
  family: SystemFamily,
  spreadsheetId: string,
  token: string,
  tabs: { sizing: string; boq: string; quotation?: string; gridTiedBoq?: string },
): Promise<{ lines: NormalizedLine[]; issues: ValidationIssue[]; sizing: SizingEquipmentRow[] }> {
  if (family === 'standard') {
    const [sizing, boq, quotation, currentBoqScope] = await Promise.all([
      fetchTabWithMergedHeader(token, spreadsheetId, tabs.sizing, SIZING_HEADER_ROWS),
      fetchTabWithMergedHeader(token, spreadsheetId, tabs.boq, BOQ_HEADER_ROWS),
      fetchTabWithMergedHeader(token, spreadsheetId, tabs.quotation || 'Quotation', QUOTATION_HEADER_ROWS),
      readCurrentBoqScope(token, spreadsheetId, tabs.boq, true),
    ]);
    let inverterModelFormula: { cell: string; formula: string } | null = null;
    try {
      inverterModelFormula = await fetchCellFormula(token, spreadsheetId, tabs.sizing, 'AD10');
    } catch {
      inverterModelFormula = null; // Absence is reported as a validation issue below, not a hard failure.
    }
    const { lines, issues } = parseStandardWorkbook({ workbookId: spreadsheetId, sizing, boq, quotation, inverterModelFormula, currentBoqScope });
    const sizingRows = parseStandardSizingTable(sizing);
    const extraIssues = [...issues];
    if (!inverterModelFormula) {
      extraIssues.push({
        systemFamily: 'standard', systemKw: null, systemType: 'hybrid',
        issueType: 'unresolved_model_mapping', equipmentRole: 'hybrid_inverter',
        description: `${tabs.sizing}!AD10 (the Hybrid inverter model IFS formula) was not readable — Hybrid inverter model fell back to the confirmed reference table instead of a live read.`,
        boqValue: null, sizingValue: null, sourceCells: null, severity: 'warning',
      });
    }
    const validation = runCommonValidation(lines, sizingRows, STANDARD_ROLES);
    return { lines, issues: [...extraIssues, ...validation], sizing: sizingRows };
  }

  // huawei
  const [sizing, hybridBoq, currentBoqScope] = await Promise.all([
    fetchTabWithMergedHeader(token, spreadsheetId, tabs.sizing, SIZING_HEADER_ROWS),
    fetchTabWithMergedHeader(token, spreadsheetId, tabs.boq, BOQ_HEADER_ROWS),
    readCurrentBoqScope(token, spreadsheetId, tabs.boq),
  ]);
  let gridTiedBoq = null;
  if (tabs.gridTiedBoq) {
    try {
      gridTiedBoq = await fetchTabWithMergedHeader(token, spreadsheetId, tabs.gridTiedBoq, BOQ_HEADER_ROWS);
    } catch {
      gridTiedBoq = null;
    }
  }
  const { lines, issues } = parseHuaweiWorkbook({ workbookId: spreadsheetId, sizing, hybridBoq, gridTiedBoq, currentBoqScope });
  const sizingRows = parseHuaweiSizingTable(sizing);
  const validation = runCommonValidation(lines, sizingRows, HUAWEI_ROLES);
  return { lines, issues: [...issues, ...validation], sizing: sizingRows };
}

// deno-lint-ignore no-explicit-any
async function reconcileValidationIssues(admin: any, family: SystemFamily, issues: ValidationIssue[]) {
  const { data: open } = await admin.from('boq_validation_issues').select('*').eq('system_family', family).neq('review_status', 'resolved');
  const openRows: Array<Record<string, unknown>> = open || [];

  const stillOpenIds = new Set<string>();
  for (const issue of issues) {
    const match = openRows.find((r) =>
      r.system_kw === issue.systemKw &&
      r.system_type === issue.systemType &&
      r.issue_type === issue.issueType &&
      r.equipment_role === issue.equipmentRole,
    );
    if (match) {
      stillOpenIds.add(match.id as string);
      await admin.from('boq_validation_issues').update({
        description: issue.description, boq_value: issue.boqValue, sizing_value: issue.sizingValue,
        source_cells: issue.sourceCells, severity: issue.severity, updated_at: new Date().toISOString(),
      }).eq('id', match.id);
    } else {
      await admin.from('boq_validation_issues').insert({
        system_family: family, system_kw: issue.systemKw, system_type: issue.systemType,
        issue_type: issue.issueType, equipment_role: issue.equipmentRole, description: issue.description,
        boq_value: issue.boqValue, sizing_value: issue.sizingValue, source_cells: issue.sourceCells,
        severity: issue.severity, review_status: 'open',
      });
    }
  }
  for (const row of openRows) {
    if (!stillOpenIds.has(row.id as string)) {
      await admin.from('boq_validation_issues').update({ review_status: 'resolved', resolved_at: new Date().toISOString() }).eq('id', row.id as string);
    }
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ ok: false, message: 'Method not allowed' }, 405);

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
  const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  let payload: {
    source?: string; mode?: string; decisions?: DecisionInput[]; label?: string;
    tabs?: { sizing?: string; boq?: string; quotation?: string; gridTiedBoq?: string };
  };
  try { payload = await req.json(); } catch { return json({ ok: false, message: 'Invalid JSON body.' }, 400); }
  const source = payload.source as SystemFamily;
  if (source !== 'standard' && source !== 'huawei') return json({ ok: false, message: 'Invalid source.' }, 400);
  const mode = payload.mode || 'preview';
  if (!['preview', 'approve', 'sync'].includes(mode)) return json({ ok: false, message: 'Invalid mode.' }, 400);
  // Public sync only reads fixed, server-configured workbooks. No client rows, tab names,
  // approval decisions or credentials are accepted. Administrative actions retain their auth.
  let userId: string | null = null;
  if (mode !== 'sync') {
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: userData, error: userErr } = await admin.auth.getUser(jwt);
    if (userErr || !userData?.user) return json({ ok: false, message: 'Not authorized.' }, 401);
    userId = userData.user.id;
    const { data: profile } = await admin.from('admin_profiles').select('user_id').eq('user_id', userId).eq('active', true).eq('role', 'admin').maybeSingle();
    if (!profile) return json({ ok: false, message: 'This action requires an active administrator account.' }, 403);
  }
  const checkedAt = new Date().toISOString();
  if (mode === 'sync') {
    const { data: cached, error } = await admin.from('boq_auto_sync_state').select('checked_at,result').eq('system_family', source).maybeSingle();
    if (error) return json({ ok: false, message: 'Automatic pricing sync is not configured.' }, 503);
    if (cached && Date.now() - Date.parse(cached.checked_at) < 60000) return json(cached.result);
  }

  const spreadsheetId = Deno.env.get(SOURCE_ENV[source]);
  if (!spreadsheetId) return json({ ok: false, message: SOURCE_ENV[source] + ' is not configured.' }, 501);
  const SA_JSON = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON');
  if (!SA_JSON) return json({ ok: false, message: 'GOOGLE_SERVICE_ACCOUNT_JSON is not configured.' }, 501);

  let token: string;
  try {
    token = await getGoogleAccessToken(SA_JSON);
  } catch (e) {
    return json({ ok: false, message: e instanceof Error ? e.message : 'Google authentication failed.' }, 502);
  }

  const tabs = { ...DEFAULT_TABS[source], ...(mode === 'sync' ? {} : payload.tabs || {}) };

  let parsed: { lines: NormalizedLine[]; issues: ValidationIssue[] };
  try {
    parsed = await parseSource(source, spreadsheetId, token, tabs);
  } catch (e) {
    return json({ ok: false, message: e instanceof Error ? e.message : 'Failed to read/parse the workbook.' }, 502);
  }

  if (mode === 'sync') {
    const eligible = automaticScopes(parsed.lines, parsed.issues);
    const rows = eligible.lines.map(snapshotRow).sort((a, b) =>
      JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(rows)));
    const fingerprint = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    const { data, error } = await admin.rpc('boq_auto_publish', {
      p_family: source, p_workbook: spreadsheetId, p_rows: rows,
      p_scopes: eligible.availableScopes, p_fingerprint: fingerprint, p_checked_at: checkedAt,
    });
    if (error) return json({ ok: false, message: 'Could not synchronize validated pricing.' }, 503);
    return json(data);
  }

  // Persist drift/validation findings regardless of mode — this is diagnostic metadata, not a
  // proposal-facing configuration write, and both preview and approve need the up-to-date list to
  // decide what's blocked.
  await reconcileValidationIssues(admin, source, parsed.issues);

  const criticalIssuesByKey = new Map<string, ValidationIssue[]>();
  for (const i of parsed.issues) {
    if (i.severity !== 'critical') continue;
    const key = [i.systemFamily, i.systemKw, i.systemType, i.equipmentRole].join('::');
    const list = criticalIssuesByKey.get(key) || [];
    list.push(i);
    criticalIssuesByKey.set(key, list);
  }
  const isBlocked = (l: NormalizedLine) =>
    l.needsEngineerConfirmation || criticalIssuesByKey.has([l.systemFamily, l.systemKw, l.systemType, l.equipmentRole].join('::'));

  // Both paths need the complete active family snapshot. Approval carries forward scopes that
  // are not present in the workbook's current single-scenario BOQ tab, then re-versions every row
  // into one replacement snapshot. That keeps sequential 3/6/10 approvals atomic and prevents
  // active rows from ending up split across multiple config versions.
  const { data: activeRows, error: activeRowsError } = await admin.from('boq_approved_lines').select('*').eq('system_family', source).eq('active', true);
  if (activeRowsError) {
    return json({ ok: false, message: 'Could not read the active BOQ snapshot: ' + activeRowsError.message }, 500);
  }
  const activeByKey = new Map<string, Record<string, unknown>>();
  for (const row of activeRows || []) activeByKey.set(lineKey({ systemKw: row.system_kw as number, systemType: row.system_type as string, section: row.section as string, itemCode: row.item_code as string }), row);

  if (mode === 'preview') {
    const changes = [];
    for (const line of parsed.lines) {
      const key = lineKey(line);
      const db = activeByKey.get(key);
      const same = db &&
        Number(db.quantity) === line.quantity &&
        Number(db.unit_cost_material) === line.unitCostMaterial &&
        Number(db.unit_cost_labor) === line.unitCostLabor;
      if (same) continue;
      const matchingCritical = criticalIssuesByKey.get([line.systemFamily, line.systemKw, line.systemType, line.equipmentRole].join('::')) || [];
      const disagreement = matchingCritical.find((i) => i.issueType === 'source_disagreement') || null;
      changes.push({
        family: line.systemFamily, systemKw: line.systemKw, systemType: line.systemType,
        section: line.section, itemCode: line.itemCode, description: line.description,
        equipmentRole: line.equipmentRole,
        currentApprovedValue: db ? { quantity: Number(db.quantity), unitCostMaterial: Number(db.unit_cost_material), unitCostLabor: Number(db.unit_cost_labor) } : null,
        sheetValue: { quantity: line.quantity, unitCostMaterial: line.unitCostMaterial, unitCostLabor: line.unitCostLabor },
        sourceTab: line.sourceTab, sourceCellOrRange: line.sourceCellOrRange,
        needsEngineerConfirmation: line.needsEngineerConfirmation,
        validationStatus: isBlocked(line) ? 'blocked' : 'ok',
        // Distinct from the generic "blocked" flag: this is specifically a SIZING-vs-BOQ
        // disagreement (e.g. the confirmed Huawei 3 kW SUN2000-3K-LB0 qty 1 vs 2 case), with the
        // two disputed values carried so the UI can show both rather than a generic warning.
        disagreementWarning: !!disagreement,
        disagreement: disagreement ? { boqValue: disagreement.boqValue, sizingValue: disagreement.sizingValue } : null,
      });
    }
    // Zero-line safety: a workbook the fetch reached successfully but that parsed to ZERO lines
    // must never be reported as "in sync" — that would look identical to a genuine zero-diff
    // state. Report it as its own distinct, non-approvable state instead. This cannot happen from
    // the change-count alone (an already-fully-approved workbook also legitimately shows changes:
    // []), so it is keyed on parsedLineCount specifically, before the diff is computed.
    const mappingError = parsed.lines.length === 0;
    return json({
      ok: true, source, spreadsheetId, changes, issues: parsed.issues,
      blockedCount: [...criticalIssuesByKey.keys()].length,
      parsedLineCount: parsed.lines.length,
      mappingError,
      mappingErrorMessage: mappingError
        ? 'No BOQ lines were parsed from this workbook. Verify the sheet mapping before approval.'
        : null,
    });
  }

  // ---- approve ----
  if (parsed.lines.length === 0) {
    return json({ ok: false, message: 'No BOQ lines were parsed from this workbook — refusing to approve. Verify the sheet mapping before approval.' }, 409);
  }
  const decisions = Array.isArray(payload.decisions) ? payload.decisions : [];
  const decisionByKey = new Map(decisions.map((d) => [lineKey(d), d.resolution]));

  const fromActiveRow = (row: Record<string, unknown>): NormalizedLine => ({
    systemFamily: row.system_family as NormalizedLine['systemFamily'],
    systemKw: Number(row.system_kw) as NormalizedLine['systemKw'],
    systemType: row.system_type as NormalizedLine['systemType'],
    criticalLoads: !!row.critical_loads,
    section: String(row.section), itemCode: String(row.item_code), description: String(row.description),
    quantity: Number(row.quantity), unit: row.unit == null ? null : String(row.unit),
    unitCostMaterial: Number(row.unit_cost_material), unitCostLabor: Number(row.unit_cost_labor),
    profitRate: Number(row.profit_rate), extendedMaterial: Number(row.extended_material), extendedLabor: Number(row.extended_labor),
    equipmentRole: row.equipment_role == null ? null : String(row.equipment_role),
    isHybridOnly: !!row.is_hybrid_only, sourceWorkbookId: String(row.source_workbook_id), sourceTab: String(row.source_tab),
    sourceCellOrRange: row.source_cell_or_range == null ? null : String(row.source_cell_or_range),
    sourceFormula: row.source_formula == null ? null : String(row.source_formula),
    sourceEffectiveValue: row.source_effective_value, needsEngineerConfirmation: !!row.needs_engineer_confirmation,
  });

  const replacementByKey = new Map<string, NormalizedLine>();
  const refused: string[] = [];
  for (const line of parsed.lines) {
    const key = lineKey(line);
    const resolution = decisionByKey.get(key);
    const active = activeByKey.get(key);
    const same = active && Number(active.quantity) === line.quantity
      && Number(active.unit_cost_material) === line.unitCostMaterial
      && Number(active.unit_cost_labor) === line.unitCostLabor;
    if (resolution === 'use_sheet' && isBlocked(line)) {
      refused.push(`${line.section} ${line.itemCode} (${line.systemKw} kW ${line.systemType}) — blocked by an unresolved critical validation issue or unconfirmed model.`);
      continue;
    }
    if ((resolution === 'use_sheet' || same) && !isBlocked(line)) replacementByKey.set(key, line);
    else if (active) replacementByKey.set(key, fromActiveRow(active));
  }
  for (const row of activeRows || []) {
    const key = lineKey({ systemKw: row.system_kw as number, systemType: row.system_type as string, section: row.section as string, itemCode: row.item_code as string });
    if (!replacementByKey.has(key)) replacementByKey.set(key, fromActiveRow(row));
  }
  const toInsert = [...replacementByKey.values()];

  if (!toInsert.length) {
    return json({ ok: false, message: 'No lines were approved (either none were selected, or all selected lines are blocked).', refused }, 400);
  }

  const { data: version, error: versionErr } = await admin.from('boq_snapshot_versions').insert({
    system_family: source, source_workbook_id: spreadsheetId, status: 'draft', label: payload.label || null, approved_by: userId,
  }).select('id').single();
  if (versionErr || !version) return json({ ok: false, message: 'Could not create snapshot version: ' + (versionErr?.message || 'unknown error') }, 500);

  const { error: insertErr } = await admin.from('boq_approved_lines').insert(
    toInsert.map((l) => ({
      system_family: l.systemFamily, system_kw: l.systemKw, system_type: l.systemType, critical_loads: l.criticalLoads,
      section: l.section, item_code: l.itemCode, description: l.description,
      quantity: l.quantity, unit: l.unit, unit_cost_material: l.unitCostMaterial, unit_cost_labor: l.unitCostLabor,
      profit_rate: l.profitRate, extended_material: l.extendedMaterial, extended_labor: l.extendedLabor,
      equipment_role: l.equipmentRole, is_hybrid_only: l.isHybridOnly,
      source_workbook_id: l.sourceWorkbookId, source_tab: l.sourceTab, source_cell_or_range: l.sourceCellOrRange,
      source_formula: l.sourceFormula, source_effective_value: l.sourceEffectiveValue,
      config_version: version.id, needs_engineer_confirmation: l.needsEngineerConfirmation,
    })),
  );
  if (insertErr) return json({ ok: false, message: 'Could not write snapshot lines: ' + insertErr.message }, 500);

  const { data: activation, error: activateErr } = await admin.rpc('boq_activate_snapshot_version', { p_version_id: version.id });
  if (activateErr) {
    // The version and its (inactive) lines remain in the database for inspection — not rolled
    // back — since the failure is exactly "this scope is blocked", which is the intended,
    // database-enforced refusal, not an unexpected error.
    return json({ ok: false, message: 'Snapshot recorded but not activated: ' + activateErr.message, versionId: version.id }, 409);
  }

  return json({
    ok: true, source, spreadsheetId, versionId: version.id,
    approved: toInsert.length, refused,
    activated: activation?.[0]?.activated_count ?? toInsert.length,
    superseded: activation?.[0]?.superseded_count ?? 0,
  });
});

