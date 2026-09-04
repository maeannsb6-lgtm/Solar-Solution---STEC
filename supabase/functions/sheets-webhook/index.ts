// Supabase Edge Function: sheets-webhook
//
// Receives a notification from the Google Apps Script installable trigger when the connected
// spreadsheet is edited (see apps-script-template.gs in this folder).
//
//   Sheet edit -> Apps Script onEdit trigger -> POST here (shared secret) -> validate
//              -> [auto_apply=false] flag for review, write nothing
//              -> [auto_apply=true]  apply via the same RPCs the manual sync uses
//
// AUTHENTICATION is a shared secret in the `x-sync-secret` header, compared in constant time,
// NOT a Supabase JWT — Apps Script has no Supabase session. This function must therefore be
// deployed with verify_jwt = false, which makes the secret the only gate: it is checked before
// the body is read and before anything touches the database.
//
// DEFAULT BEHAVIOUR IS TO WRITE NOTHING. auto_apply is false unless an operator explicitly turns
// it on (migration 0020), so out of the box this endpoint only records that the Sheet changed
// and flags it for review in the Admin panel.
//
// Secrets (server-side only):
//   GOOGLE_SYNC_SECRET   shared with the Apps Script's Script Properties
//   GOOGLE_SHEET_ID / GOOGLE_SERVICE_ACCOUNT_JSON   (used by sheets-sync; read here only to
//                                                    confirm the notification is for our Sheet)
//
// Deploy: supabase functions deploy sheets-webhook --no-verify-jwt

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { ENTITY_MAPS, coerce, rowKey } from '../sheets-sync/mapping.ts';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Length-independent, constant-time comparison — a plain `===` on a secret leaks its length
 *  and its matching prefix through timing. */
function secretsMatch(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  // Compare a fixed-size digest so differing lengths cost the same as differing content.
  if (ea.length !== eb.length) {
    let diff = 1;
    for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 1);
    return diff === 0;
  }
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ ok: false, message: 'Method not allowed' }, 405);

  const SYNC_SECRET = Deno.env.get('GOOGLE_SYNC_SECRET');
  const SHEET_ID = Deno.env.get('GOOGLE_SHEET_ID');
  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
  const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  // Refuse rather than run unauthenticated if the secret was never configured. An unset secret
  // must never degrade into "allow everyone".
  if (!SYNC_SECRET) return json({ ok: false, message: 'Sync webhook is not configured.' }, 501);

  const presented = req.headers.get('x-sync-secret') || '';
  if (!presented || !secretsMatch(presented, SYNC_SECRET)) {
    // Deliberately vague: never reveal whether the secret was absent, wrong length, or close.
    return json({ ok: false, message: 'Not authorized.' }, 401);
  }

  let payload: { spreadsheetId?: string; tab?: string; rows?: Array<Record<string, unknown>> };
  try { payload = await req.json(); } catch { return json({ ok: false, message: 'Invalid JSON body.' }, 400); }

  // A valid secret pointed at someone else's spreadsheet is still not our data.
  if (SHEET_ID && payload.spreadsheetId && payload.spreadsheetId !== SHEET_ID) {
    return json({ ok: false, message: 'Notification is for a different spreadsheet.' }, 400);
  }

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const nowIso = new Date().toISOString();

  const { data: state } = await admin.from('sheet_sync_state').select('auto_apply, pending_since').eq('id', true).maybeSingle();
  const autoApply = !!state?.auto_apply;

  // Resolve which entity the notified tab belongs to. An edit to an unrelated tab is a no-op,
  // not an error — the spreadsheet may well contain working sheets this integration ignores.
  const tab = String(payload.tab || '');
  const entry = Object.entries(ENTITY_MAPS).find(([, m]) => m.tab.toLowerCase() === tab.toLowerCase());
  if (!entry) return json({ ok: true, ignored: true, message: 'Tab "' + tab + '" is not a synced tab.' });
  const [entityType, map] = entry;

  // ---- Validate the incoming rows against the SAME mapping the manual sync uses. A record that
  // fails validation is rejected here and never becomes a pending change, so an unreviewable
  // proposal cannot accumulate. ----
  const incoming: Array<{ key: string; values: Record<string, unknown> }> = [];
  const rejected: string[] = [];
  for (const raw of payload.rows || []) {
    const values: Record<string, unknown> = {};
    let bad = false;
    for (const f of [...map.keyFields, ...map.fields]) {
      if (!(f.sheet in raw) && !(f.column in raw)) continue;
      const v = coerce(raw[f.sheet] ?? raw[f.column], f.type);
      if (v === undefined) continue;
      if ((typeof v === 'number' && Number.isNaN(v)) || (f.validate && !f.validate(v))) {
        rejected.push('"' + f.sheet + '" = ' + JSON.stringify(raw[f.sheet] ?? raw[f.column]));
        bad = true; break;
      }
      values[f.column] = v;
    }
    if (bad) continue;
    const key = rowKey(map, (col) => values[col]);
    if (!key) { rejected.push('row with an incomplete identifier'); continue; }
    incoming.push({ key, values });
  }

  if (!incoming.length) {
    return json({ ok: true, applied: 0, pending: 0, rejected: rejected.length, message: rejected.length ? 'All notified rows failed validation.' : 'Nothing to do.' });
  }

  // ---- Diff against the database. Needed in both modes: auto-apply writes it, review mode
  // records it. ----
  const { data: dbRows, error: dbErr } = await admin.from(map.table).select('*');
  if (dbErr) return json({ ok: false, message: 'Could not read ' + map.table + '.' }, 500);

  const dbByKey = new Map<string, Record<string, unknown>>();
  for (const row of dbRows || []) {
    const k = rowKey(map, (col) => row[col]);
    if (k) dbByKey.set(k, row);
  }

  let applied = 0, pending = 0;
  const history: Array<Record<string, unknown>> = [];

  for (const rec of incoming) {
    const dbRow = dbByKey.get(rec.key);
    if (!dbRow) continue;   // creation is never automatic — the manual flow handles new records
    for (const f of map.fields) {
      if (!(f.column in rec.values)) continue;
      const sheetValue = rec.values[f.column];
      const dbValue = dbRow[f.column];
      const same = f.type === 'number'
        ? Number(dbValue) === Number(sheetValue)
        : String(dbValue ?? '') === String(sheetValue ?? '');
      if (same) continue;

      if (autoApply) {
        const { error } = await admin.rpc('sync_apply_sheet_update', {
          p_table: map.table, p_id: dbRow.id, p_field: f.column, p_value: sheetValue,
        });
        if (error) { rejected.push(rec.key + '.' + f.column + ': ' + error.message); continue; }
        applied++;
        history.push({ synced_by: null, entity_type: entityType, entity_key: rec.key, field: f.column, db_value: dbValue ?? null, sheet_value: sheetValue ?? null, resolution: 'auto_applied' });
      } else {
        pending++;
        history.push({ synced_by: null, entity_type: entityType, entity_key: rec.key, field: f.column, db_value: dbValue ?? null, sheet_value: sheetValue ?? null, resolution: 'pending_review' });
      }
    }
  }

  if (history.length) await admin.from('sheet_sync_changes').insert(history);

  if (autoApply) {
    await admin.from('sheet_sync_state').update({
      last_sync_at: nowIso, last_sync_by: null,
      last_sync_status: rejected.length ? 'partial' : 'ok',
      last_sync_summary: applied + ' applied automatically from the Sheet',
      last_error: rejected.length ? rejected.slice(0, 10).join(' | ') : null,
      updated_at: nowIso,
    }).eq('id', true);
  } else if (pending) {
    await admin.from('sheet_sync_state').update({
      last_sync_status: 'needs_review',
      last_sync_summary: pending + ' change(s) waiting in the Sheet — open Admin → Google Sheets and press Sync Now to review them',
      // First unreviewed edit wins, so the age of the backlog stays visible.
      pending_since: state?.pending_since || nowIso,
      updated_at: nowIso,
    }).eq('id', true);
  }

  return json({ ok: true, applied, pending, rejected: rejected.length, autoApply });
});
