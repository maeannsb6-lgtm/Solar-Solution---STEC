// Separate write integration: never widen the existing engineering/pricing reader's scopes.
import { createHash } from 'node:crypto';
export type MonitoringConfig = {
  sheetId: string; folderId: string; tab: string; serviceAccount: string;
  clientId: string; clientSecret: string; refreshToken: string;
};
export function monitoringConfig(env = Deno.env): MonitoringConfig {
  return {
    sheetId: env.get('GOOGLE_MONITORING_SHEET_ID') || '',
    folderId: env.get('GOOGLE_PROPOSALS_FOLDER_ID') || '1JkQ-N2I1qUexZFNqhzE2U9U-hDYvq7jO',
    tab: 'Monitoring',
    serviceAccount: env.get('GOOGLE_MONITORING_SERVICE_ACCOUNT_JSON') || env.get('GOOGLE_SERVICE_ACCOUNT_JSON') || '',
    clientId: env.get('GOOGLE_MONITORING_CLIENT_ID') || '',
    clientSecret: env.get('GOOGLE_MONITORING_CLIENT_SECRET') || '',
    refreshToken: env.get('GOOGLE_MONITORING_REFRESH_TOKEN') || '',
  };
}
export function missingMonitoringConfig(c: MonitoringConfig, requireSheet = true): string[] {
  const missing: string[] = [];
  if (requireSheet && !/^[\w-]+$/.test(c.sheetId)) missing.push('GOOGLE_MONITORING_SHEET_ID');
  if (!/^[\w-]+$/.test(c.folderId)) missing.push('GOOGLE_PROPOSALS_FOLDER_ID');
  if (!(c.clientId && c.clientSecret && c.refreshToken) && !c.serviceAccount) missing.push('Google monitoring OAuth or service account credential');
  return missing;
}
export class MonitoringError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}
const authScopes = 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive';
function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function monitoringGoogleToken(c: MonitoringConfig): Promise<string> {
  let form: URLSearchParams;
  if (c.clientId && c.clientSecret && c.refreshToken) {
    form = new URLSearchParams({ grant_type: 'refresh_token', client_id: c.clientId, client_secret: c.clientSecret, refresh_token: c.refreshToken });
  } else {
    let sa;
    try { sa = JSON.parse(c.serviceAccount); } catch { throw new MonitoringError('GOOGLE_AUTH', 'The Google monitoring credential is invalid.'); }
    if (!sa.client_email || !sa.private_key) throw new MonitoringError('GOOGLE_AUTH', 'The Google monitoring credential is incomplete.');
    const now = Math.floor(Date.now() / 1000);
    const encode = (v: unknown) => b64url(new TextEncoder().encode(JSON.stringify(v)));
    const unsigned = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({ iss: sa.client_email, scope: authScopes, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
    const der = Uint8Array.from(atob(sa.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '')), c => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
    const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)));
    form = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + b64url(signature) });
  }
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: form, signal: AbortSignal.timeout(20000) });
  const data = await response.json().catch(() => ({}));
  // Never expose response bodies/assertions/secrets in logs or UI.
  if (!response.ok || !data.access_token) throw new MonitoringError('GOOGLE_AUTH', 'Google monitoring authorization needs attention (' + response.status + ').');
  return data.access_token;
}
async function google(token: string, url: string, init: RequestInit = {}): Promise<Response> {
  let response;
  try { response = await fetch(url, { ...init, headers: { Authorization: 'Bearer ' + token, ...init.headers }, signal: AbortSignal.timeout(25000) }); }
  catch { throw new MonitoringError('GOOGLE_UNAVAILABLE', 'Google monitoring could not be reached. Saved records will retry.'); }
  if (!response.ok) throw new MonitoringError('GOOGLE_' + response.status, 'Google monitoring returned ' + response.status + '. Check access and retry.');
  return response;
}
export const MONITORING_HEADERS = [
  'Record ID', 'Record type', 'Project code', 'Client name', 'Email', 'Phone', 'Project name', 'Location',
  'Stage', 'Assessment step', 'Capacity kW', 'Proposal total PHP', 'Proposal number', 'Generated at',
  'Email status', 'Email sent at', 'Email failed at', 'Email failure', 'Proposal PDF in Drive', 'Last synced at',
];
export function monitoringValues(row: Record<string, any>, syncedAt: string): unknown[] {
  // Values are written RAW. Client text such as =IMPORTXML(...) never becomes a Sheet formula.
  return [row.record_key, row.proposal_id ? 'Proposal' : 'Assessment', row.project_code || '', row.client_name || '',
    row.client_email || '', row.phone || '', row.project_name || '', row.location || '', row.stage || '', row.form_step || '',
    row.system_kw ?? '', row.proposal_total ?? '', row.proposal_number || '', row.generated_at || '', row.email_status || 'not_sent',
    row.email_sent_at || '', row.email_failed_at || '', row.email_error || '', row.drive_file_url || (row.proposal_id ? 'PDF pending' : ''), syncedAt];
}
export async function prepareMonitoringDestination(c: MonitoringConfig, token: string, createTab = false): Promise<void> {
  const sheetAccess = await (await google(token, 'https://www.googleapis.com/drive/v3/files/' + c.sheetId + '?supportsAllDrives=true&fields=id,mimeType,capabilities(canEdit)')).json();
  if (sheetAccess.mimeType !== 'application/vnd.google-apps.spreadsheet' || !sheetAccess.capabilities?.canEdit) throw new MonitoringError('MONITORING_SHEET_ACCESS', 'Allow the monitoring Google account to edit the monitoring spreadsheet.');
  const sheet = await (await google(token, 'https://sheets.googleapis.com/v4/spreadsheets/' + c.sheetId + '?fields=sheets.properties')).json();
  const existing = (sheet.sheets || []).find((s: any) => s.properties.title === c.tab);
  if (!existing && !createTab) throw new MonitoringError('MONITORING_TAB', 'Initialize the Monitoring tab from the staff panel.');
  if (!existing && createTab) {
    await google(token, 'https://sheets.googleapis.com/v4/spreadsheets/' + c.sheetId + ':batchUpdate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requests: [{ addSheet: { properties: { title: c.tab, gridProperties: { rowCount: 1000, columnCount: 20, frozenRowCount: 1 } } } }] }),
    });
  }
  const folder = await (await google(token, 'https://www.googleapis.com/drive/v3/files/' + c.folderId + '?supportsAllDrives=true&fields=id,mimeType,driveId,capabilities(canAddChildren)')).json();
  if (folder.mimeType !== 'application/vnd.google-apps.folder' || !folder.capabilities?.canAddChildren) throw new MonitoringError('DRIVE_FOLDER_ACCESS', 'The proposal folder must allow the Google monitoring account to add files.');
  if (!(c.clientId && c.clientSecret && c.refreshToken) && !folder.driveId) throw new MonitoringError('DRIVE_AUTH_MODE', 'For this My Drive folder, connect a Google user OAuth credential. Service accounts require a Shared Drive folder.');
  if (createTab) await writeRange(c, token, 'A1:T1', [MONITORING_HEADERS]);
}
export async function createMonitoringSpreadsheet(c: MonitoringConfig, token: string, projectKey: string): Promise<string> {
  const folder = await (await google(token, 'https://www.googleapis.com/drive/v3/files/' + c.folderId + '?supportsAllDrives=true&fields=id,mimeType,driveId,capabilities(canAddChildren)')).json();
  if (folder.mimeType !== 'application/vnd.google-apps.folder' || !folder.capabilities?.canAddChildren) throw new MonitoringError('DRIVE_FOLDER_ACCESS', 'Allow the monitoring Google account to add files to the proposal folder.');
  if (!(c.clientId && c.clientSecret && c.refreshToken) && !folder.driveId) throw new MonitoringError('DRIVE_AUTH_MODE', 'Connect a Google user OAuth credential for this My Drive folder.');
  // Reconcile a previous create whose HTTP response was lost before persisting the Sheet ID.
  const escapedKey = projectKey.replace(/'/g, "\\'");
  const q = "'" + c.folderId + "' in parents and trashed=false and appProperties has { key='stecMonitoring' and value='" + escapedKey + "' }";
  const found = await (await google(token, 'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&q=' + encodeURIComponent(q) + '&fields=files(id,mimeType)')).json();
  const existing = (found.files || []).find((f: any) => f.mimeType === 'application/vnd.google-apps.spreadsheet');
  if (existing) return existing.id;
  const created = await (await google(token, 'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'STEC Client & Proposal Monitoring', mimeType: 'application/vnd.google-apps.spreadsheet', parents: [c.folderId], appProperties: { stecMonitoring: projectKey } }),
  })).json();
  if (!created.id) throw new MonitoringError('MONITORING_CREATE', 'Could not create the monitoring spreadsheet.');
  return created.id;
}
export async function styleMonitoringSpreadsheet(c: MonitoringConfig, token: string): Promise<void> {
  const data = await (await google(token, 'https://sheets.googleapis.com/v4/spreadsheets/' + c.sheetId + '?fields=sheets(properties,tables(tableId,range))')).json();
  const sheet = (data.sheets || []).find((s: any) => s.properties.title === c.tab);
  const tab = sheet?.properties;
  if (!tab) throw new MonitoringError('MONITORING_TAB', 'The Monitoring tab is missing.');
  // Imported workbooks can retain a native table with its own filter controls.
  // Back the filter by that table and preserve its fitted column widths.
  const table = (sheet.tables || []).find((t: any) => t.tableId && t.range?.sheetId === tab.sheetId
    && (t.range.startRowIndex || 0) === 0 && (t.range.startColumnIndex || 0) === 0
    && t.range.endColumnIndex === 20 && t.range.endRowIndex >= 2);
  const headerRange = { sheetId: tab.sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 20 };
  await google(token, 'https://sheets.googleapis.com/v4/spreadsheets/' + c.sheetId + ':batchUpdate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requests: [
      { updateSheetProperties: { properties: { sheetId: tab.sheetId, gridProperties: { frozenRowCount: 1 } }, fields: 'gridProperties.frozenRowCount' } },
      { repeatCell: { range: headerRange, cell: { userEnteredFormat: { backgroundColor: { red: 0.043, green: 0.106, blue: 0.169 }, textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true }, wrapStrategy: 'WRAP' } }, fields: 'userEnteredFormat' } },
      { setBasicFilter: { filter: table ? { tableId: table.tableId } : { range: { sheetId: tab.sheetId, startRowIndex: 0, startColumnIndex: 0, endColumnIndex: 20 } } } },
      ...(!table ? [{ updateDimensionProperties: { range: { sheetId: tab.sheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: 20 }, properties: { pixelSize: 170 }, fields: 'pixelSize' } }] : []),
    ] }),
  });
}
async function writeRange(c: MonitoringConfig, token: string, range: string, values: unknown[][]): Promise<void> {
  await google(token, 'https://sheets.googleapis.com/v4/spreadsheets/' + c.sheetId + '/values/' + encodeURIComponent("'" + c.tab + "'!" + range) + '?valueInputOption=RAW', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ majorDimension: 'ROWS', values }),
  });
}
export async function writeMonitoringRow(c: MonitoringConfig, token: string, row: Record<string, any>, syncedAt: string): Promise<void> {
  const n = Number(row.sheet_row);
  if (!Number.isSafeInteger(n) || n < 2) throw new MonitoringError('INVALID_ROW', 'The monitoring row is invalid.');
  // Fixed allocated rows make retries idempotent. Append is never used.
  const properties = await (await google(token, 'https://sheets.googleapis.com/v4/spreadsheets/' + c.sheetId + '?fields=sheets.properties')).json();
  const tab = (properties.sheets || []).find((s: any) => s.properties.title === c.tab)?.properties;
  if (!tab) throw new MonitoringError('MONITORING_TAB', 'Initialize the Monitoring tab from the staff panel.');
  if ((tab.gridProperties?.rowCount || 0) < n) await google(token, 'https://sheets.googleapis.com/v4/spreadsheets/' + c.sheetId + ':batchUpdate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requests: [{ appendDimension: { sheetId: tab.sheetId, dimension: 'ROWS', length: n - (tab.gridProperties?.rowCount || 0) + 100 } }] }),
  });
  await writeRange(c, token, 'A' + n + ':T' + n, [monitoringValues(row, syncedAt)]);
}
export async function reserveDriveId(token: string): Promise<string> {
  const body = await (await google(token, 'https://www.googleapis.com/drive/v3/files/generateIds?count=1&space=drive&type=files')).json();
  if (!body.ids?.[0]) throw new MonitoringError('DRIVE_ID', 'Could not reserve the proposal file.');
  return body.ids[0];
}
// MD5 is used only to compare Google's binary file checksum with the saved PDF. This is
// an integrity check, never a credential, signature, password hash or authorization check.
export function monitoringMd5(bytes: Uint8Array): string {
  return createHash('md5').update(bytes).digest('hex');
}
export async function validateProposalPdf(pdf: Blob): Promise<Uint8Array> {
  if (pdf.type && pdf.type !== 'application/pdf') throw new MonitoringError('PDF_TYPE', 'Only the saved proposal PDF can be archived.');
  const bytes = new Uint8Array(await pdf.arrayBuffer());
  const text = new TextDecoder('latin1');
  const header = text.decode(bytes.subarray(0,8));
  const tail = text.decode(bytes.subarray(Math.max(0,bytes.length-1024)));
  if (!/^%PDF-\d\.\d/.test(header) || !/%%EOF[\x00\x09\x0A\x0C\x0D\x20]*$/.test(tail)) throw new MonitoringError('PDF_INCOMPLETE', 'The saved proposal PDF is incomplete. Generate the PDF again before archiving.');
  return bytes;
}
export function proposalDriveFilename(row: Record<string, any>): string {
  // Lead with client name for alphabetical Drive navigation, preserving the proposal number.
  // Control characters, separators, and reserved filename punctuation are replaced.
  const client = String(row.client_name || '').normalize('NFKC')
    .replace(/[\\/<>:"|?*\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ').trim().replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 80);
  const number = String(row.proposal_number || row.proposal_id || 'unknown')
    .replace(/[^\p{L}\p{N}._-]/gu, '_').slice(0, 72);
  return (client || 'Client') + ' - STEC-' + number + '.pdf';
}
export async function saveProposalInDrive(c: MonitoringConfig, token: string, row: Record<string, any>, pdf: Blob): Promise<string> {
  const id = row.drive_file_id;
  if (!/^[\w-]+$/.test(id || '')) throw new MonitoringError('DRIVE_ID', 'The proposal file has no reserved identifier.');
  const bytes = await validateProposalPdf(pdf), md5 = monitoringMd5(bytes);
  const metadataUrl = 'https://www.googleapis.com/drive/v3/files/' + id + '?supportsAllDrives=true&fields=id,size,mimeType,trashed,parents,appProperties,md5Checksum';
  async function verifyFile(file: any) {
    if (file.id !== id || file.trashed || file.mimeType !== 'application/pdf' || Number(file.size) !== pdf.size || !file.parents?.includes(c.folderId) || file.appProperties?.stecRecord !== row.record_key) throw new MonitoringError('DRIVE_FILE_CONFLICT', 'The reserved proposal file changed or is incomplete. Staff review is needed.');
    if (file.md5Checksum) {
      if (file.md5Checksum.toLowerCase() !== md5) throw new MonitoringError('DRIVE_FILE_CONFLICT', 'The saved proposal and Drive PDF contents do not match. Staff review is needed.');
    } else {
      // Google can omit a not-yet-calculated checksum. Verify the actual bytes instead of
      // treating matching length as proof that the entire correct file arrived.
      const stored = new Uint8Array(await (await google(token, 'https://www.googleapis.com/drive/v3/files/' + id + '?alt=media&supportsAllDrives=true')).arrayBuffer());
      if (stored.length !== bytes.length || !stored.every((value,i)=>value===bytes[i])) throw new MonitoringError('DRIVE_FILE_CONFLICT', 'The saved proposal and Drive PDF contents do not match. Staff review is needed.');
    }
  }
  const lookup = await fetch(metadataUrl, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(25000) });
  if (lookup.ok) {
    const file = await lookup.json();
    await verifyFile(file);
    return 'https://drive.google.com/file/d/' + id + '/view';
  }
  if (lookup.status !== 404) throw new MonitoringError('DRIVE_LOOKUP', 'Could not verify the reserved proposal file.');
  const metadata = { id, name: proposalDriveFilename(row), parents: [c.folderId], mimeType: 'application/pdf', appProperties: { stecRecord: row.record_key } };
  const response = await google(token, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Upload-Content-Type': 'application/pdf', 'X-Upload-Content-Length': String(pdf.size) }, body: JSON.stringify(metadata),
  });
  const location = response.headers.get('Location');
  // Google supplies this URL. Never follow an arbitrary untrusted redirect with bearer credentials.
  if (!location || !location.startsWith('https://www.googleapis.com/upload/drive/')) throw new MonitoringError('DRIVE_UPLOAD', 'Google did not prepare a secure proposal upload.');
  const uploaded = await (await google(token, location, { method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: pdf })).json().catch(()=>({}));
  if (uploaded.id !== id) throw new MonitoringError('DRIVE_UPLOAD_VERIFY', 'Google did not confirm the expected proposal file. The saved record will retry.');
  await verifyFile(await (await google(token, metadataUrl)).json());
  return 'https://drive.google.com/file/d/' + id + '/view';
}
