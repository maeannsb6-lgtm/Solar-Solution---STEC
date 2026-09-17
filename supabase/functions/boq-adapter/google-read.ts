// Read-only Google Sheets access for boq-adapter. Duplicated (not imported) from
// sheets-sync/sheets-inspect's equivalent code, per this repo's established isolation
// convention for this family of Edge Functions (see sheets-inspect/index.ts's file header): this
// pipeline must not be able to break the load-bearing sheets-sync path, or vice versa, by editing
// a file they share.
//
// This module makes exactly one kind of Google API call — spreadsheets.get with
// includeGridData=true, scoped to one explicit tab/range — and NEVER values.update, batchUpdate,
// or append. The OAuth token requested is scoped to spreadsheets.readonly, so even a
// misconfigured share level on a workbook cannot let this module write anything.

import type { SheetTable, SheetTableRow } from './types.ts';

function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlStr(s: string): string {
  return b64url(new TextEncoder().encode(s));
}

export async function getGoogleAccessToken(serviceAccountJson: string): Promise<string> {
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
  const der = Uint8Array.from(atob(pem), (c: string) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)));
  const assertion = unsigned + '.' + b64url(sig);

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const body = await res.json();
  if (!res.ok || !body.access_token) throw new Error('Google rejected the service-account credential (' + res.status + ')');
  return body.access_token as string;
}

/**
 * Reads one tab/range as a header-driven SheetTable: row 1 is the header, every subsequent
 * non-blank row becomes a SheetTableRow carrying each cell's effective value (falling back to the
 * raw entered value) AND its formula text when the cell is a formula — the same "grid" read
 * sheets-inspect/index.ts already validated for this exact purpose (spreadsheets.get with
 * includeGridData=true, never values.update/batchUpdate/append).
 */
export async function fetchTabAsTable(token: string, spreadsheetId: string, tab: string, range = 'A1:BZ500'): Promise<SheetTable> {
  const a1 = tab + '!' + range;
  const fields = 'sheets(data(rowData(values(userEnteredValue,effectiveValue,formattedValue))))';
  const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(spreadsheetId) +
    '?ranges=' + encodeURIComponent(a1) + '&includeGridData=true&fields=' + encodeURIComponent(fields);
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  const body = await res.json();
  if (!res.ok) throw new Error('Google Sheets API returned ' + res.status + ' for ' + a1);

  const sheet = (body.sheets || [])[0];
  const rowData = (sheet && sheet.data && sheet.data[0] && sheet.data[0].rowData) || [];

  const readRow = (row: { values?: Array<Record<string, unknown>> }) =>
    (row.values || []).map((cell) => {
      const uev = cell.userEnteredValue as Record<string, unknown> | undefined;
      const eff = cell.effectiveValue as Record<string, unknown> | undefined;
      const formula = uev && typeof uev.formulaValue === 'string' ? uev.formulaValue : null;
      const rawValue = uev ? (uev.stringValue ?? uev.numberValue ?? uev.boolValue ?? null) : null;
      const effectiveValue = eff ? (eff.stringValue ?? eff.numberValue ?? eff.boolValue ?? null) : null;
      return { value: (effectiveValue ?? rawValue) as string | number | boolean | null, formula };
    });

  const header = rowData.length ? readRow(rowData[0]).map((c) => String(c.value ?? '')) : [];
  const rows: SheetTableRow[] = rowData.slice(1).map((row: { values?: Array<Record<string, unknown>> }, i: number) => ({
    rowNumber: i + 2, // 1-based sheet row, header is row 1
    cells: readRow(row),
  }));

  return { tab, header: header.map((h) => h.trim().toLowerCase()), rows };
}

/** Reads a single cell's formula + effective value (e.g. SIZING!AD10) without evaluating or
 *  changing anything else in the workbook — used to statically extract Standard's IFS inverter
 *  model formula (parsers/standard.ts's parseIfsModelFormula). */
export async function fetchCellFormula(
  token: string,
  spreadsheetId: string,
  tab: string,
  cellA1: string,
): Promise<{ cell: string; formula: string } | null> {
  const a1 = tab + '!' + cellA1;
  const fields = 'sheets(data(rowData(values(userEnteredValue))))';
  const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(spreadsheetId) +
    '?ranges=' + encodeURIComponent(a1) + '&includeGridData=true&fields=' + encodeURIComponent(fields);
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  const body = await res.json();
  if (!res.ok) throw new Error('Google Sheets API returned ' + res.status + ' for ' + a1);
  const cell = body.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values?.[0];
  const uev = cell?.userEnteredValue as Record<string, unknown> | undefined;
  const formula = uev && typeof uev.formulaValue === 'string' ? uev.formulaValue : null;
  if (!formula) return null;
  return { cell: a1, formula };
}
