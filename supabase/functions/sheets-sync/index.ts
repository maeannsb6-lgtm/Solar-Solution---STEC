// Supabase Edge Function: sheets-sync
//
// Manual, admin-approved Google Sheets -> Supabase synchronisation.
//
//   Google Sheet -> (this function, holding the Google credential) -> parse -> validate
//                -> diff against Supabase -> return the diff -> ADMIN CONFIRMS PER ROW
//                -> apply -> audit_logs (source='google_sheets') + sheet_sync_changes
//
// Supabase remains the source of truth. Two modes, and the split is the whole safety property:
//   mode 'preview' — READ ONLY. Never writes a configuration row. Returns what WOULD change.
//   mode 'apply'   — writes only the rows the admin explicitly approved, by key, with the
//                    db_value they were shown. A row whose database value moved since the
//                    preview is refused rather than overwritten (see STALE PREVIEW below).
//
// The browser never contacts Google and never sees a Google credential. It calls this function
// with the admin's own Supabase JWT; the function verifies that JWT belongs to an ACTIVE ADMIN
// before doing anything at all.
//
// Secrets (server-side only — `supabase secrets set ...`, never in frontend JS):
//   GOOGLE_SHEET_ID                the spreadsheet id from its URL
//   GOOGLE_SERVICE_ACCOUNT_JSON    full service-account JSON key; share the Sheet with its
//                                  client_email as VIEWER (read-only is sufficient and correct —
//                                  this integration must never write back to Google)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected automatically by the runtime.
//
// Deploy: supabase functions deploy sheets-sync

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { ENTITY_MAPS, CONFIG_KEYS, coerce, rowKey, type EntityMap, type FieldMap } from './mapping.ts';

// The app_settings row every CONFIG tab entry targets. Fixed rather than Sheet-supplied: the
// CONFIG tab only ever edits sub-keys of this one existing row (seeded by migration 0015), it
// never creates a new app_settings row — see sync_apply_config_update (migration 0020).
const CONFIG_SETTINGS_KEY = 'engineering_config';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

// ---------------------------------------------------------------------------
// Google auth: service-account JWT -> access token. Implemented directly against WebCrypto
// rather than pulling in googleapis, which does not run cleanly on Deno Edge and would be a
// large dependency for one signed assertion.
// ---------------------------------------------------------------------------
function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlStr(s: string): string {
  return b64url(new TextEncoder().encode(s));
}

async function getGoogleAccessToken(serviceAccountJson: string): Promise<string> {
  const sa = JSON.parse(serviceAccountJson);
  if (!sa.client_email || !sa.private_key) throw new Error('service account JSON is missing client_email or private_key');

  const now = Math.floor(Date.now() / 1000);
  const claim = {
    iss: sa.client_email,
    // Read-only scope. Even if the Sheet were shared with Editor rights by mistake, this token
    // cannot modify it.
    scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now,
  };
  const unsigned = b64urlStr(JSON.stringify({ alg: 'RS256', typ: 'JWT' })) + '.' + b64urlStr(JSON.stringify(claim));

  const pem = sa.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)));
  const assertion = unsigned + '.' + b64url(sig);

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const body = await res.json();
  // Deliberately does not echo the response body: it can contain the assertion back. Only the
  // coarse reason is surfaced.
  if (!res.ok || !body.access_token) throw new Error('Google rejected the service-account credential (' + res.status + ')');
  return body.access_token as string;
}

async function fetchTab(token: string, sheetId: string, tab: string): Promise<string[][]> {
  const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(sheetId) +
    '/values/' + encodeURIComponent(tab) + '?majorDimension=ROWS';
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  if (res.status === 400 || res.status === 404) return [];   // tab absent — not an error, just nothing to sync
  if (!res.ok) throw new Error('Google Sheets API returned ' + res.status + ' for tab "' + tab + '"');
  const body = await res.json();
  return (body.values || []) as string[][];
}

// ---------------------------------------------------------------------------
// Sheet -> normalised records, keyed by the stable business key from mapping.ts.
// ---------------------------------------------------------------------------
interface ParsedRow { key: string; values: Record<string, unknown>; sheetRow: number; }

function parseTab(map: EntityMap, rows: string[][], errors: string[]): Map<string, ParsedRow> {
  const out = new Map<string, ParsedRow>();
  if (!rows.length) return out;

  const header = rows[0].map((h) => String(h || '').trim().toLowerCase());
  const colOf = (f: FieldMap) => header.indexOf(f.sheet.toLowerCase());

  const allFields = [...map.keyFields, ...map.fields];
  for (const f of map.keyFields) {
    if (colOf(f) < 0) {
      errors.push('Tab "' + map.tab + '": required key column "' + f.sheet + '" is missing. This tab was skipped.');
      return out;
    }
  }

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((c) => String(c ?? '').trim() === '')) continue;   // blank spacer row

    const values: Record<string, unknown> = {};
    let rowInvalid = false;

    for (const f of allFields) {
      const idx = colOf(f);
      if (idx < 0) continue;                                   // column absent -> field not synced
      const v = coerce(row[idx], f.type);
      if (v === undefined) continue;                           // blank cell -> no opinion
      if (typeof v === 'number' && Number.isNaN(v)) {
        errors.push('Tab "' + map.tab + '" row ' + (r + 1) + ': "' + f.sheet + '" is not a number. Row skipped.');
        rowInvalid = true;
        break;
      }
      if (f.validate && !f.validate(v)) {
        errors.push('Tab "' + map.tab + '" row ' + (r + 1) + ': "' + f.sheet + '" value ' + JSON.stringify(v) + ' is out of range. Row skipped.');
        rowInvalid = true;
        break;
      }
      values[f.column] = v;
    }
    if (rowInvalid) continue;

    const key = rowKey(map, (col) => values[col]);
    if (!key) {
      errors.push('Tab "' + map.tab + '" row ' + (r + 1) + ': incomplete identifier — row skipped.');
      continue;
    }
    if (out.has(key)) {
      // Two sheet rows claiming the same record. Applying either would be a guess.
      errors.push('Tab "' + map.tab + '" row ' + (r + 1) + ': duplicate entry for "' + key + '". Both rows skipped.');
      out.delete(key);
      continue;
    }
    out.set(key, { key, values, sheetRow: r + 1 });
  }
  return out;
}

// ---------------------------------------------------------------------------
// CONFIG tab parsing — a different shape from parseTab() above: one row per KEY, and only rows
// whose KEY matches a known ConfigKeyMap (mapping.ts CONFIG_KEYS) are meaningful. An unrecognised
// KEY is not an error — the tab may carry descriptive/reference rows this integration ignores —
// but a recognised KEY with a bad VALUE is reported exactly like a bad cell in any other tab.
// ---------------------------------------------------------------------------
interface ParsedConfigRow { key: string; field: string; value: number; active: boolean; }

function parseConfigTab(rows: string[][], errors: string[]): Map<string, ParsedConfigRow> {
  const out = new Map<string, ParsedConfigRow>();
  if (!rows.length) return out;

  const header = rows[0].map((h) => String(h || '').trim().toLowerCase());
  const idxKey = header.indexOf('key');
  const idxValue = header.indexOf('value');
  const idxActive = header.indexOf('active');
  if (idxKey < 0 || idxValue < 0) {
    errors.push('Tab "CONFIG": required columns "KEY"/"VALUE" are missing. This tab was skipped.');
    return out;
  }

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((c) => String(c ?? '').trim() === '')) continue;   // blank spacer row

    const keyRaw = String(row[idxKey] ?? '').trim();
    if (!keyRaw) continue;
    const known = CONFIG_KEYS.find((k) => k.key.toLowerCase() === keyRaw.toLowerCase());
    if (!known) continue;   // not a key this integration syncs — ignored, not an error

    const v = coerce(row[idxValue], 'number');
    if (v === undefined) continue;                                          // blank VALUE -> no opinion
    if (typeof v !== 'number' || Number.isNaN(v)) {
      errors.push('Tab "CONFIG" row ' + (r + 1) + ': "' + known.key + '" value is not a number. Row skipped.');
      continue;
    }
    if (known.validate && !known.validate(v)) {
      errors.push('Tab "CONFIG" row ' + (r + 1) + ': "' + known.key + '" value ' + v + ' is out of range. Row skipped.');
      continue;
    }

    const activeCoerced = idxActive >= 0 ? coerce(row[idxActive], 'boolean') : undefined;
    const active = activeCoerced === undefined ? true : !!activeCoerced;

    if (out.has(known.key)) {
      errors.push('Tab "CONFIG" row ' + (r + 1) + ': duplicate entry for "' + known.key + '". Both rows skipped.');
      out.delete(known.key);
      continue;
    }
    out.set(known.key, { key: known.key, field: known.field, value: v, active });
  }
  return out;
}

// ---------------------------------------------------------------------------
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ ok: false, message: 'Method not allowed' }, 405);

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
  const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const SHEET_ID = Deno.env.get('GOOGLE_SHEET_ID');
  const SA_JSON = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON');

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  // ---- Authorization. Service-role rights are about to be used, so this gate is the only
  // thing standing between a signed-in non-admin and the configuration tables. It is checked
  // before the connection status is even reported. ----
  const authHeader = req.headers.get('Authorization') || '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '');
  if (!jwt) return json({ ok: false, message: 'Not authorized.' }, 401);

  const { data: userData, error: userErr } = await admin.auth.getUser(jwt);
  if (userErr || !userData?.user) return json({ ok: false, message: 'Not authorized.' }, 401);
  const userId = userData.user.id;

  const { data: profile } = await admin
    .from('admin_profiles').select('user_id')
    .eq('user_id', userId).eq('active', true).eq('role', 'admin').maybeSingle();
  if (!profile) return json({ ok: false, message: 'This action requires an active administrator account.' }, 403);

  let payload: { mode?: string; decisions?: Array<Record<string, unknown>> };
  try { payload = await req.json(); } catch { return json({ ok: false, message: 'Invalid JSON body.' }, 400); }
  const mode = payload.mode || 'status';

  // ---- status: what the Admin panel shows before anyone presses Sync Now. ----
  const { data: state } = await admin.from('sheet_sync_state').select('*').eq('id', true).maybeSingle();
  const connected = !!(SHEET_ID && SA_JSON);

  if (mode === 'status') {
    return json({
      ok: true, connected,
      // Honest about WHY it is not connected, without naming a value — just which secret is absent.
      setupMessage: connected ? null
        : 'Google Sheets is not connected yet. Set the GOOGLE_SHEET_ID and GOOGLE_SERVICE_ACCOUNT_JSON secrets on the sheets-sync function, and share the spreadsheet with the service account as Viewer.',
      lastSyncAt: state?.last_sync_at || null,
      lastSyncStatus: state?.last_sync_status || 'never',
      lastSyncSummary: state?.last_sync_summary || null,
      lastError: state?.last_error || null,
    });
  }

  if (!connected) {
    return json({ ok: false, connected: false, message: 'Google Sheets is not configured on the server. Set GOOGLE_SHEET_ID and GOOGLE_SERVICE_ACCOUNT_JSON.' }, 501);
  }

  // ---- Load and diff. Both preview and apply need this, and apply recomputes it rather than
  // trusting the browser's copy — the browser sends decisions, never data. ----
  const parseErrors: string[] = [];
  let token: string;
  try {
    token = await getGoogleAccessToken(SA_JSON!);
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Google authentication failed.';
    await admin.from('sheet_sync_state').update({ last_sync_status: 'error', last_error: msg, updated_at: new Date().toISOString() }).eq('id', true);
    return json({ ok: false, message: msg }, 502);
  }

  interface Change {
    entityType: string; key: string; field: string;
    dbValue: unknown; sheetValue: unknown;
    kind: 'update' | 'create';
    dbUpdatedAt: string | null; dbUpdatedSource: string | null;
    rowId: string | null;
  }
  const changes: Change[] = [];

  for (const [entityType, map] of Object.entries(ENTITY_MAPS)) {
    let sheetRows: Map<string, ParsedRow>;
    try {
      sheetRows = parseTab(map, await fetchTab(token, SHEET_ID!, map.tab), parseErrors);
    } catch (e) {
      parseErrors.push(e instanceof Error ? e.message : 'Failed to read tab "' + map.tab + '".');
      continue;
    }
    if (!sheetRows.size) continue;

    const { data: dbRows, error: dbErr } = await admin.from(map.table).select('*');
    if (dbErr) { parseErrors.push('Could not read ' + map.table + ': ' + dbErr.message); continue; }

    const dbByKey = new Map<string, Record<string, unknown>>();
    for (const row of dbRows || []) {
      const k = rowKey(map, (col) => row[col]);
      if (k) dbByKey.set(k, row);
    }

    for (const [key, parsed] of sheetRows) {
      const dbRow = dbByKey.get(key);
      if (!dbRow) {
        if (!map.allowCreate) continue;      // see mapping.ts on why rules cannot be created here
        changes.push({
          entityType, key, field: '(new record)', dbValue: null, sheetValue: parsed.values,
          kind: 'create', dbUpdatedAt: null, dbUpdatedSource: null, rowId: null,
        });
        continue;
      }
      for (const f of map.fields) {
        if (!(f.column in parsed.values)) continue;            // Sheet left this blank
        const sheetValue = parsed.values[f.column];
        const dbValue = dbRow[f.column];
        // Numeric comparison is by value, not by string, so 6 and "6.0" are not a false diff.
        const same = f.type === 'number'
          ? Number(dbValue) === Number(sheetValue)
          : String(dbValue ?? '') === String(sheetValue ?? '');
        if (same) continue;
        changes.push({
          entityType, key, field: f.column, dbValue, sheetValue, kind: 'update',
          // Carried so the admin can see WHEN and by WHICH path the database value was last set.
          // This is the conflict signal: a db row updated more recently than the sheet edit, or
          // one last written by 'admin_ui', is very likely a deliberate change the sheet would
          // clobber. Surfaced rather than auto-resolved — the human decides.
          dbUpdatedAt: (dbRow.updated_at as string) || null,
          dbUpdatedSource: (dbRow.updated_source as string) || null,
          rowId: (dbRow.id as string) || null,
        });
      }
    }
  }

  // ---- CONFIG tab: app_settings.engineering_config's individual jsonb sub-keys. Handled
  // separately from the ENTITY_MAPS loop above because it diffs fields inside ONE row rather
  // than rows across a table — see mapping.ts's CONFIG_KEYS comment. ----
  try {
    const configRows = parseConfigTab(await fetchTab(token, SHEET_ID!, 'CONFIG'), parseErrors);
    if (configRows.size) {
      const { data: settingsRow, error: settingsErr } = await admin
        .from('app_settings').select('*').eq('key', CONFIG_SETTINGS_KEY).maybeSingle();
      if (settingsErr) {
        parseErrors.push('Could not read app_settings.' + CONFIG_SETTINGS_KEY + ': ' + settingsErr.message);
      } else if (settingsRow) {
        const cfg = (settingsRow.value || {}) as Record<string, unknown>;
        for (const parsed of configRows.values()) {
          if (!parsed.active) continue;   // inactive CONFIG row -> no opinion, same as other tabs
          const dbValue = cfg[parsed.field];
          if (Number(dbValue) === parsed.value) continue;
          changes.push({
            entityType: 'config', key: parsed.key, field: parsed.field,
            dbValue: dbValue ?? null, sheetValue: parsed.value, kind: 'update',
            dbUpdatedAt: (settingsRow.updated_at as string) || null,
            dbUpdatedSource: (settingsRow.updated_source as string) || null,
            rowId: CONFIG_SETTINGS_KEY,
          });
        }
      }
    }
  } catch (e) {
    parseErrors.push(e instanceof Error ? e.message : 'Failed to read tab "CONFIG".');
  }

  if (mode === 'preview') {
    // READ ONLY. Nothing above wrote a configuration row, and nothing below runs.
    return json({ ok: true, connected: true, changes, errors: parseErrors, spreadsheetId: SHEET_ID });
  }

  if (mode !== 'apply') return json({ ok: false, message: 'Unknown mode.' }, 400);

  // ---- apply: only what the admin approved. ----
  const decisions = Array.isArray(payload.decisions) ? payload.decisions : [];
  const approved = new Map<string, Record<string, unknown>>();
  for (const d of decisions) {
    approved.set(String(d.entityType) + '::' + String(d.key) + '::' + String(d.field), d);
  }

  // Writes go through sync_apply_sheet_update / sync_create_sheet_row (migration 0019) rather
  // than direct table updates. Those RPCs set app.audit_source='google_sheets' and perform the
  // write in the SAME transaction, which is the only way migration 0018's triggers can observe
  // it — PostgREST gives each request its own transaction, so setting the GUC in a separate call
  // would be rolled back before the write ran, and the sync's own edits would be recorded as
  // 'admin_ui'. That mis-attribution is also what would let a later sync mistake its own writes
  // for fresh third-party Sheet edits.
  let applied = 0, skipped = 0, kept = 0, stale = 0;
  const history: Array<Record<string, unknown>> = [];

  for (const change of changes) {
    const decision = approved.get(change.entityType + '::' + change.key + '::' + change.field);
    if (!decision) { skipped++; continue; }
    const resolution = String(decision.resolution || 'skip');

    if (resolution === 'keep_database') { kept++; }
    else if (resolution === 'use_sheet' || (resolution === 'created' && change.kind === 'create')) {
      // STALE PREVIEW GUARD. The admin approved a change against a specific db_value they were
      // shown. If the database has moved since — another admin saved, or an earlier row in this
      // same batch touched it — applying anyway would silently overwrite a value nobody reviewed.
      // Such a row is reported as stale and left untouched; re-running Sync Now re-previews it.
      if (change.kind === 'update' && 'dbValue' in decision) {
        const shown = decision.dbValue;
        const matches = JSON.stringify(shown ?? null) === JSON.stringify(change.dbValue ?? null);
        if (!matches) { stale++; continue; }
      }

      if (change.entityType === 'config') {
        // CONFIG tab targets one jsonb sub-key of app_settings.engineering_config, not a table
        // column — sync_apply_config_update (migration 0020), never sync_apply_sheet_update.
        // Every CONFIG_KEYS entry is numeric today (mapping.ts), so p_json_type is fixed here.
        const { error } = await admin.rpc('sync_apply_config_update', {
          p_key: change.rowId, p_field: change.field, p_raw_value: String(change.sheetValue), p_json_type: 'number',
        });
        if (error) { parseErrors.push('Could not update config.' + change.key + ': ' + error.message); skipped++; continue; }
        applied++;
      } else {
        const map = ENTITY_MAPS[change.entityType];
        if (!map) { skipped++; continue; }

        if (change.kind === 'create') {
          const { error } = await admin.rpc('sync_create_sheet_row', {
            p_table: map.table, p_row: change.sheetValue,
          });
          if (error) { parseErrors.push('Could not create ' + change.key + ': ' + error.message); skipped++; continue; }
        } else {
          const { error } = await admin.rpc('sync_apply_sheet_update', {
            p_table: map.table, p_id: change.rowId, p_field: change.field, p_value: change.sheetValue,
          });
          if (error) { parseErrors.push('Could not update ' + change.key + '.' + change.field + ': ' + error.message); skipped++; continue; }
        }
        applied++;
      }
    } else { skipped++; }

    history.push({
      synced_by: userId,
      entity_type: change.entityType,
      entity_key: change.key,
      field: change.field,
      db_value: change.dbValue ?? null,
      sheet_value: change.sheetValue ?? null,
      resolution,
    });
  }

  if (history.length) await admin.from('sheet_sync_changes').insert(history);

  if (stale) parseErrors.push(stale + ' change(s) were not applied because the database value changed after the preview was taken. Run Sync Now again to review them against the current values.');

  const summary = applied + ' applied, ' + kept + ' kept from database, ' + skipped + ' skipped' + (stale ? ', ' + stale + ' stale' : '');
  await admin.from('sheet_sync_state').update({
    spreadsheet_id: SHEET_ID,
    last_sync_at: new Date().toISOString(),
    last_sync_by: userId,
    last_sync_status: parseErrors.length ? 'partial' : 'ok',
    last_sync_summary: summary,
    last_error: parseErrors.length ? parseErrors.slice(0, 10).join(' | ') : null,
    updated_at: new Date().toISOString(),
  }).eq('id', true);

  return json({ ok: true, connected: true, applied, kept, skipped, stale, summary, errors: parseErrors });
});
