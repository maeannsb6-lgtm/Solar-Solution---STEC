// Supabase Edge Function: sheets-inspect
//
// READ-ONLY diagnostic tool for inspecting a configured engineering workbook's structure and
// values (tabs, dimensions, merges, raw/formula/effective/formatted cell data) — built to unblock
// Phase 1 of the Standard/Huawei workbook migration analysis, BEFORE any adapter or pricing
// change exists. This function makes NO write call to Google (no values.update, no batchUpdate,
// no append, no formatting change) and NO write call to Supabase — it only reads and returns.
//
// It is intentionally a SEPARATE function from sheets-sync/sheets-webhook rather than a new mode
// bolted onto either: those two are the load-bearing, already-proven sync path (preview/apply,
// auto_apply-gated) and are not touched by this file at all. This is purely additive.
//
// AUTHENTICATION is a shared secret in the `x-inspect-secret` header, compared in constant time —
// same pattern as sheets-webhook's `x-sync-secret`, chosen because the caller here is a
// server-to-server/tooling client, not a browser holding a human admin's Supabase session. This
// function must therefore be deployed with verify_jwt = false, exactly like sheets-webhook.
//
// SOURCE RESOLUTION IS SERVER-SIDE ONLY. The caller names a configured `source` — 'legacy',
// 'standard', or 'huawei' — never a raw spreadsheet id. This function maps that name to a secret
// env var itself:
//   legacy   -> GOOGLE_SHEET_ID                  (the existing, already-integrated Engineering
//                                                  Master Sheet — unchanged, still the live
//                                                  sync source for sheets-sync/sheets-webhook)
//   standard -> GOOGLE_STANDARD_SHEET_ID          (candidate workbook, provisional — see below)
//   huawei   -> GOOGLE_HUAWEI_SHEET_ID            (candidate workbook, provisional — see below)
// An arbitrary spreadsheet id supplied by a caller is never accepted or reachable.
//
// PROVISIONAL ASSIGNMENT: GOOGLE_STANDARD_SHEET_ID/GOOGLE_HUAWEI_SHEET_ID are a best-guess slot
// assignment of the two candidate workbook ids pending inspection (per the operator's explicit
// instruction not to permanently assign identity before content is examined). If inspection shows
// they are swapped, only the two secret VALUES need to change — nothing in this file's logic
// depends on which physical workbook currently sits in which slot.
//
// Secrets (server-side only):
//   SHEETS_INSPECT_SECRET         shared secret for the x-inspect-secret header, unrelated to and
//                                 independently rotatable from GOOGLE_SYNC_SECRET (webhook) —
//                                 keeping them separate means rotating one never breaks the other.
//   GOOGLE_SERVICE_ACCOUNT_JSON   same credential sheets-sync already uses (Viewer-only access to
//                                 every configured workbook). Never returned, never logged, never
//                                 echoed in any response — only its derived OAuth access token is
//                                 used, in memory, for the lifetime of one Google API call.
//   GOOGLE_SHEET_ID / GOOGLE_STANDARD_SHEET_ID / GOOGLE_HUAWEI_SHEET_ID   the three configured ids.
//
// Deploy: supabase functions deploy sheets-inspect --no-verify-jwt

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Length-independent, constant-time comparison — copied from sheets-webhook/index.ts rather than
 *  imported, so this function has zero code dependency on the sync path it must not affect. */
function secretsMatch(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) {
    let diff = 1;
    for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 1);
    return diff === 0;
  }
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}

function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlStr(s: string): string {
  return b64url(new TextEncoder().encode(s));
}

/** Same read-only-scoped service-account token exchange as sheets-sync/index.ts's
 *  getGoogleAccessToken — duplicated rather than imported for the same isolation reason as
 *  secretsMatch above. Scope is spreadsheets.readonly: even a misconfigured share level on a
 *  workbook cannot let this token write anything. */
async function getGoogleAccessToken(serviceAccountJson: string): Promise<string> {
  const sa = JSON.parse(serviceAccountJson);
  if (!sa.client_email || !sa.private_key) throw new Error('service account JSON is missing client_email or private_key');

  const now = Math.floor(Date.now() / 1000);
  const claim = {
    iss: sa.client_email,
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
  // Deliberately does not echo the response body: it can contain the assertion back.
  if (!res.ok || !body.access_token) throw new Error('Google rejected the service-account credential (' + res.status + ')');
  return body.access_token as string;
}

const SOURCE_ENV: Record<string, string> = {
  legacy: 'GOOGLE_SHEET_ID',
  standard: 'GOOGLE_STANDARD_SHEET_ID',
  huawei: 'GOOGLE_HUAWEI_SHEET_ID',
};

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ ok: false, message: 'Method not allowed' }, 405);

  const INSPECT_SECRET = Deno.env.get('SHEETS_INSPECT_SECRET');
  if (!INSPECT_SECRET) return json({ ok: false, message: 'Inspection endpoint is not configured.' }, 501);

  const presented = req.headers.get('x-inspect-secret') || '';
  if (!presented || !secretsMatch(presented, INSPECT_SECRET)) {
    return json({ ok: false, message: 'Not authorized.' }, 401);
  }

  let payload: { source?: string; mode?: string; tab?: string; range?: string };
  try { payload = await req.json(); } catch { return json({ ok: false, message: 'Invalid JSON body.' }, 400); }

  const source = String(payload.source || '');
  const envVar = SOURCE_ENV[source];
  if (!envVar) return json({ ok: false, message: 'source must be one of: legacy, standard, huawei.' }, 400);

  const spreadsheetId = Deno.env.get(envVar);
  if (!spreadsheetId) return json({ ok: false, message: envVar + ' is not configured.' }, 501);

  const SA_JSON = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_JSON');
  if (!SA_JSON) return json({ ok: false, message: 'GOOGLE_SERVICE_ACCOUNT_JSON is not configured.' }, 501);

  let token: string;
  try {
    token = await getGoogleAccessToken(SA_JSON);
  } catch (e) {
    return json({ ok: false, message: e instanceof Error ? e.message : 'Google authentication failed.' }, 502);
  }

  const mode = payload.mode === 'grid' ? 'grid' : 'overview';

  if (mode === 'overview') {
    // Cheap first call: title, every tab's name/gid/dimensions, and merged ranges. No cell
    // values or formulas at all yet — this is the orientation pass before any targeted grid read.
    const fields = 'spreadsheetId,properties.title,namedRanges,sheets(properties(sheetId,title,index,gridProperties),merges)';
    const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(spreadsheetId) +
      '?fields=' + encodeURIComponent(fields);
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
    const body = await res.json();
    if (!res.ok) return json({ ok: false, message: 'Google Sheets API returned ' + res.status, detail: body }, 502);
    const idxToCol = (n: number) => { let s = '', x = n + 1; while (x > 0) { const r = (x - 1) % 26; s = String.fromCharCode(65 + r) + s; x = Math.floor((x - 1) / 26); } return s; };
    const titleBySheetId = new Map<number, string>();
    for (const sh of body.sheets || []) {
      const props = (sh as Record<string, unknown>).properties as Record<string, unknown>;
      titleBySheetId.set(props.sheetId as number, props.title as string);
    }
    return json({
      ok: true, source, mode: 'overview',
      spreadsheetId: body.spreadsheetId,
      title: body.properties && body.properties.title,
      namedRanges: (body.namedRanges || []).map((nr: Record<string, unknown>) => {
        const r = nr.range as Record<string, number> | undefined;
        const a1 = r
          ? (titleBySheetId.get(r.sheetId ?? 0) || '?') + '!' +
            idxToCol(r.startColumnIndex ?? 0) + ((r.startRowIndex ?? 0) + 1) + ':' +
            idxToCol((r.endColumnIndex ?? 1) - 1) + (r.endRowIndex ?? 1)
          : null;
        return { name: nr.name, a1 };
      }),
      tabs: (body.sheets || []).map((sh: Record<string, unknown>) => {
        const props = sh.properties as Record<string, unknown>;
        const grid = props.gridProperties as Record<string, unknown> | undefined;
        return {
          title: props.title, sheetId: props.sheetId, index: props.index,
          rowCount: grid && grid.rowCount, columnCount: grid && grid.columnCount,
          mergeCount: Array.isArray(sh.merges) ? (sh.merges as unknown[]).length : 0,
        };
      }),
    });
  }

  // mode === 'grid': one bounded tab/range, full cell detail — raw (userEnteredValue), formula
  // expression (also userEnteredValue for a formula cell), effective/calculated value, formatted
  // display string, and number format. This is the expensive call, so it is always scoped to one
  // explicit tab and range — never "the whole workbook" in one shot.
  const tab = String(payload.tab || '');
  if (!tab) return json({ ok: false, message: 'mode "grid" requires a tab name.' }, 400);
  const range = String(payload.range || 'A1:Z100');
  const a1 = tab + '!' + range;

  const fields = 'sheets(properties(sheetId,title),merges,' +
    'data(rowData(values(userEnteredValue,effectiveValue,formattedValue,userEnteredFormat.numberFormat))))';
  const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(spreadsheetId) +
    '?ranges=' + encodeURIComponent(a1) + '&includeGridData=true&fields=' + encodeURIComponent(fields);
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  const body = await res.json();
  if (!res.ok) return json({ ok: false, message: 'Google Sheets API returned ' + res.status, detail: body }, 502);

  const sheet = (body.sheets || [])[0];
  if (!sheet) return json({ ok: true, source, mode: 'grid', tab, range, cells: [], message: 'Tab not found or range empty.' });

  const startCol = range.match(/^([A-Z]+)/)?.[1] || 'A';
  const startRow = Number(range.match(/(\d+)/)?.[1] || '1');
  const colToIndex = (col: string) => col.split('').reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0) - 1;
  const indexToCol = (n: number) => { let s = '', x = n + 1; while (x > 0) { const r = (x - 1) % 26; s = String.fromCharCode(65 + r) + s; x = Math.floor((x - 1) / 26); } return s; };
  const startColIndex = colToIndex(startCol);

  const cells: Array<Record<string, unknown>> = [];
  const rowData = (sheet.data && sheet.data[0] && sheet.data[0].rowData) || [];
  rowData.forEach((row: { values?: Array<Record<string, unknown>> }, r: number) => {
    (row.values || []).forEach((cell, c) => {
      const uev = cell.userEnteredValue as Record<string, unknown> | undefined;
      const eff = cell.effectiveValue as Record<string, unknown> | undefined;
      const formattedValue = cell.formattedValue as string | undefined;
      const formula = uev && typeof uev.formulaValue === 'string' ? uev.formulaValue : null;
      const rawValue = uev ? (uev.stringValue ?? uev.numberValue ?? uev.boolValue ?? null) : null;
      const effectiveValue = eff ? (eff.stringValue ?? eff.numberValue ?? eff.boolValue ?? null) : null;
      // Skip genuinely empty cells so the response isn't dominated by blank grid padding.
      if (formula == null && rawValue == null && effectiveValue == null && formattedValue == null) return;
      cells.push({
        cell: indexToCol(startColIndex + c) + (startRow + r),
        type: formula != null ? 'formula' : 'value',
        rawValue: formula != null ? null : rawValue,
        formula,
        effectiveValue,
        formattedValue: formattedValue ?? null,
        numberFormat: (cell.userEnteredFormat as Record<string, unknown> | undefined)?.numberFormat ?? null,
      });
    });
  });

  return json({
    ok: true, source, mode: 'grid', tab, range,
    sheetId: sheet.properties && sheet.properties.sheetId,
    merges: sheet.merges || [],
    cells,
  });
});
