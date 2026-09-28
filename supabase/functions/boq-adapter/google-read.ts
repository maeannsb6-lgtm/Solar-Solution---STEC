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

/**
 * Reads one tab as a table whose header is MERGED from several sheet rows rather than assumed to
 * be row 1. Confirmed by live inspection (boq-sheet-diagnostic, 2026-09-18) that both the Standard
 * and Huawei SIZING tabs share this exact structure: row 1 is blank, and the real per-column
 * header is split across two rows — a group-label row (e.g. "Hybrid" / "Grid Tie", present only in
 * each group's leftmost cell) followed by a specific-value row (e.g. "3 kW" / "6.3 kW" / "10 kW"
 * under each group). Google's API only returns a merged cell's value in its top-left cell, so the
 * group-label row must be forward-filled across the blanks before merging with the row beneath it
 * (this is what row/column "grouping" convention means in Sheets' own API — the covered cells to
 * the right of a merge report no value at all).
 *
 * headerRowNumbers must be given in ascending sheet-row order (e.g. [6, 7]); every row before the
 * first one is ignored, and data rows start immediately after the last one.
 */
export async function fetchTabWithMergedHeader(
  token: string,
  spreadsheetId: string,
  tab: string,
  headerRowNumbers: number[],
  range = 'A1:BZ500',
): Promise<SheetTable> {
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

  // rowData is 0-indexed relative to the fetched range's first row (= sheet row 1 here, since the
  // range always starts at A1); sheet row N is rowData[N-1].
  const getSheetRowCells = (sheetRowNumber: number) => readRow(rowData[sheetRowNumber - 1] || {});

  let mergedHeader: string[] = [];
  for (const rowNum of headerRowNumbers) {
    const cells = getSheetRowCells(rowNum);
    const width = Math.max(mergedHeader.length, cells.length);
    const next: string[] = [];
    let lastForwardFilled = '';
    for (let i = 0; i < width; i++) {
      const raw = cells[i]?.value;
      if (raw != null && String(raw).trim() !== '') lastForwardFilled = String(raw).trim();
      const thisRowPart = lastForwardFilled; // forward-filled across this row's own blanks
      const prior = mergedHeader[i] || '';
      next[i] = (prior + ' ' + thisRowPart).trim();
    }
    mergedHeader = next;
  }

  const lastHeaderRow = headerRowNumbers[headerRowNumbers.length - 1];
  const rows: SheetTableRow[] = rowData.slice(lastHeaderRow).map((row: { values?: Array<Record<string, unknown>> }, i: number) => ({
    rowNumber: lastHeaderRow + i + 1,
    cells: readRow(row),
  }));

  return { tab, header: mergedHeader.map((h) => h.trim().toLowerCase()), rows };
}

/**
 * Reads a single cell's EFFECTIVE VALUE only (no formula) — e.g. BOQ!C2 / BOQ!D2, the workbook's
 * already-documented "scenario switch" cells (see docs/dual-sheet-boq-continuation.md). Confirmed
 * by live inspection (2026-09-18) that the BOQ tab's row 2 holds exactly this: current capacity in
 * column C, current system type in column D. This is a READ, never a write — same
 * spreadsheets.readonly-scoped call as every other function in this file — so reading it carries
 * none of the risk the architecture's "no C2/D2 writes" rule was written to avoid.
 */
export async function fetchCellValue(
  token: string,
  spreadsheetId: string,
  tab: string,
  cellA1: string,
): Promise<string | number | boolean | null> {
  const a1 = tab + '!' + cellA1;
  const fields = 'sheets(data(rowData(values(effectiveValue,userEnteredValue))))';
  const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(spreadsheetId) +
    '?ranges=' + encodeURIComponent(a1) + '&includeGridData=true&fields=' + encodeURIComponent(fields);
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  const body = await res.json();
  if (!res.ok) throw new Error('Google Sheets API returned ' + res.status + ' for ' + a1);
  const cell = body.sheets?.[0]?.data?.[0]?.rowData?.[0]?.values?.[0];
  const eff = cell?.effectiveValue as Record<string, unknown> | undefined;
  const uev = cell?.userEnteredValue as Record<string, unknown> | undefined;
  const effVal = eff ? (eff.stringValue ?? eff.numberValue ?? eff.boolValue ?? null) : null;
  const rawVal = uev ? (uev.stringValue ?? uev.numberValue ?? uev.boolValue ?? null) : null;
  return (effVal ?? rawVal ?? null) as string | number | boolean | null;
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
