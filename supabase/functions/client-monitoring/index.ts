// Private Google monitoring writer. Public callers prove their existing project token;
// staff modes verify an active admin; scheduled calls require a separate server secret.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { monitoringConfig, missingMonitoringConfig, monitoringGoogleToken, prepareMonitoringDestination,
  reserveDriveId, saveProposalInDrive, writeMonitoringRow, createMonitoringSpreadsheet, styleMonitoringSpreadsheet, MonitoringError } from '../_shared/google-monitoring.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-monitoring-secret', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } }); }
function sameSecret(a: string, b: string): boolean {
  if (!a || !b) return false;
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}
function safeFailure(error: unknown) {
  return error instanceof MonitoringError ? { code: error.code, message: error.message }
    : { code: 'MONITORING_UNAVAILABLE', message: 'Monitoring is temporarily unavailable. Saved records will retry.' };
}
async function resolvedConfig(admin: any) {
  const config = monitoringConfig();
  const { data, error } = await admin.from('client_monitoring_settings').select('sheet_id,folder_id').eq('id', true).maybeSingle();
  if (error) throw new MonitoringError('MONITORING_DATABASE', 'Monitoring database setup is incomplete.');
  if (!config.sheetId) config.sheetId = data?.sheet_id || '';
  if (!Deno.env.get('GOOGLE_PROPOSALS_FOLDER_ID') && data?.folder_id) config.folderId = data.folder_id;
  return config;
}
export async function processMonitoring(admin: any, projectId: string | null, limit: number) {
  const config = await resolvedConfig(admin);
  const missing = missingMonitoringConfig(config);
  if (missing.length) return { ok: false, configured: false, connected: false, queued: true, code: 'MONITORING_SETUP_REQUIRED', message: 'Google monitoring is not connected yet. Saved records remain queued.', missing };
  const token = await monitoringGoogleToken(config);
  await prepareMonitoringDestination(config, token, true);
  const { data: jobs, error } = await admin.rpc('claim_client_monitoring', { p_project_id: projectId, p_limit: limit });
  if (error) throw new MonitoringError('MONITORING_DATABASE', 'Monitoring database setup is incomplete.');
  let synced = 0, failed = 0;
  for (const job of jobs || []) {
    let driveUrl = job.drive_file_url || null;
    try {
      if (job.proposal_id) {
        const expected = 'proposals/' + job.proposal_id + '.pdf';
        if (!/^[\w-]+$/.test(job.proposal_id) || job.pdf_storage_path !== expected) throw new MonitoringError('PDF_PENDING', 'The generated proposal PDF is not uploaded yet. It will retry automatically.');
        if (!job.drive_file_id) {
          const id = await reserveDriveId(token);
          const { data: reserved, error: reserveError } = await admin.rpc('reserve_monitoring_drive_file', { p_id: job.id, p_claim_token: job.claim_token, p_file_id: id });
          if (reserveError || !reserved) throw new MonitoringError('MONITORING_LEASE', 'Monitoring work was rescheduled.');
          job.drive_file_id = reserved;
        }
        const { data: pdf, error: downloadError } = await admin.storage.from('proposal-pdfs').download(expected);
        if (downloadError || !pdf || !pdf.size) throw new MonitoringError('PDF_PENDING', 'The saved proposal PDF is not available yet. It will retry automatically.');
        driveUrl = await saveProposalInDrive(config, token, job, pdf);
      }
      const syncedAt = new Date().toISOString();
      job.drive_file_url = driveUrl;
      await writeMonitoringRow(config, token, job, syncedAt);
      const { data: completed, error: completeError } = await admin.rpc('finish_client_monitoring', {
        p_id: job.id, p_claim_token: job.claim_token, p_version: job.version, p_drive_url: driveUrl, p_error_code: null, p_error: null,
      });
      if (completeError || !completed) throw new MonitoringError('MONITORING_LEASE', 'Monitoring completion will be verified on the next retry.');
      synced++;
    } catch (error) {
      let failure = safeFailure(error);
      // Older proposals may predate PDF storage. Keep their actual metadata visible
      // while the missing original document remains queued for a future upload.
      if (job.proposal_id && failure.code === 'PDF_PENDING') {
        try {
          await writeMonitoringRow(config, token, { ...job, drive_file_url: null }, new Date().toISOString());
        } catch (sheetError) { failure = safeFailure(sheetError); }
      }
      await admin.rpc('finish_client_monitoring', { p_id: job.id, p_claim_token: job.claim_token, p_version: job.version, p_drive_url: driveUrl, p_error_code: failure.code, p_error: failure.message });
      failed++;
    }
  }
  return { ok: failed === 0, configured: true, connected: true, synced, failed, queued: failed > 0, message: failed ? 'Some saved records are queued for retry.' : 'Monitoring updated.' };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ ok: false, message: 'Method not allowed.' }, 405);
  let body;
  try { body = await req.json(); } catch { return json({ ok: false, message: 'Invalid request.' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ ok: false, message: 'Invalid request.' }, 400);
  const mode = body.mode || 'sync';
  if (!['sync', 'status', 'list', 'retry', 'initialize', 'worker'].includes(mode)) return json({ ok: false, message: 'Invalid monitoring action.' }, 400);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  let projectId: string | null = null;
  if (mode === 'sync') {
    const accessToken = typeof body.access_token === 'string' ? body.access_token.trim() : '';
    if (!accessToken || accessToken.length > 256) return json({ ok: false, code: 'UNAUTHORIZED', message: 'Your assessment session is required.' }, 401);
    const { data: project, error } = await admin.from('projects').select('id').eq('access_token', accessToken).maybeSingle();
    if (error) return json({ ok: false, code: 'MONITORING_UNAVAILABLE', message: 'Could not verify the assessment session.' }, 503);
    if (!project) return json({ ok: false, code: 'UNAUTHORIZED', message: 'Your assessment session is required.' }, 401);
    projectId = project.id;
    if (body.proposal_id) {
      if (typeof body.proposal_id !== 'string' || body.proposal_id.length > 128) return json({ ok: false, message: 'Invalid proposal.' }, 400);
      const { data: proposal, error } = await admin.from('proposals').select('id').eq('id', body.proposal_id).eq('project_uuid', projectId).maybeSingle();
      if (error || !proposal) return json({ ok: false, code: 'UNAUTHORIZED', message: 'Not authorized for this proposal.' }, 403);
    }
  } else if (mode === 'worker') {
    if (!sameSecret(req.headers.get('x-monitoring-secret') || '', Deno.env.get('MONITORING_WORKER_SECRET') || '')) return json({ ok: false, message: 'Not authorized.' }, 401);
  } else {
    const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!jwt) return json({ ok: false, message: 'Staff sign-in is required.' }, 401);
    const { data: userData, error: authError } = await admin.auth.getUser(jwt);
    if (authError || !userData?.user) return json({ ok: false, message: 'Staff sign-in is required.' }, 401);
    const { data: profile, error } = await admin.from('admin_profiles').select('user_id').eq('user_id', userData.user.id).eq('active', true).eq('role', 'admin').maybeSingle();
    if (error || !profile) return json({ ok: false, message: 'Administrator access is required.' }, 403);
  }
  try {
    if (mode === 'list') {
      const requestedLimit = body.limit === undefined ? 100 : Number(body.limit);
      const requestedOffset = body.offset === undefined ? 0 : Number(body.offset);
      if (!Number.isSafeInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 200
        || !Number.isSafeInteger(requestedOffset) || requestedOffset < 0 || requestedOffset > Number.MAX_SAFE_INTEGER - requestedLimit) {
        return json({ ok: false, data: [], code: 'INVALID_PAGING', message: 'Invalid monitoring page.' }, 400);
      }
      const { data, count, error } = await admin.from('client_monitoring').select('id,record_key,project_code,proposal_id,proposal_number,client_name,client_email,phone,project_name,location,stage,form_step,system_kw,proposal_total,email_status,email_sent_at,email_failed_at,email_error,generated_at,drive_file_url,sync_status,attempts,last_error_code,last_error,last_synced_at,next_attempt_at,updated_at', { count: 'exact' })
        .order('updated_at', { ascending: false }).order('id', { ascending: false }).range(requestedOffset, requestedOffset + requestedLimit - 1);
      if (error) return json({ ok: false, data: [], code: 'MONITORING_DATABASE', message: 'Monitoring database setup is incomplete.' }, 503);
      const total = typeof count === 'number' ? count : requestedOffset + (data || []).length;
      const nextOffset = requestedOffset + (data || []).length;
      const hasMore = nextOffset < total;
      return json({ ok: true, data: data || [], total, hasMore, nextOffset: hasMore ? nextOffset : null });
    }
    if (mode === 'status' || mode === 'initialize') {
      const config = await resolvedConfig(admin), missing = missingMonitoringConfig(config, mode !== 'initialize');
      if (missing.length) return json({ ok: false, configured: false, connected: false, code: missing.includes('Google monitoring OAuth or service account credential') ? 'GOOGLE_AUTH_REQUIRED' : 'MONITORING_SHEET_REQUIRED', missing, folderUrl: 'https://drive.google.com/drive/folders/' + config.folderId, message: missing.includes('Google monitoring OAuth or service account credential') ? 'Connect a Google account on the server to save proposals and monitor clients.' : 'Create the monitoring spreadsheet from the staff panel.' });
      const token = await monitoringGoogleToken(config);
      if (mode === 'initialize') {
        const { data: lock, error } = await admin.rpc('claim_monitoring_initialize');
        if (error || !lock) return json({ ok: false, code: 'MONITORING_BUSY', message: 'Monitoring setup is already in progress. Please refresh shortly.' }, 409);
        try {
          if (!config.sheetId) config.sheetId = await createMonitoringSpreadsheet(config, token, Deno.env.get('SUPABASE_URL') || 'stec');
          const { data: saved, error: saveError } = await admin.rpc('finish_monitoring_initialize', { p_token: lock, p_sheet_id: config.sheetId, p_folder_id: config.folderId });
          if (saveError || !saved) throw new MonitoringError('MONITORING_DATABASE', 'The spreadsheet was created but its connection is queued for setup retry.');
        } catch (error) {
          await admin.rpc('finish_monitoring_initialize', { p_token: lock, p_sheet_id: null, p_folder_id: null });
          throw error;
        }
      }
      await prepareMonitoringDestination(config, token, mode === 'initialize');
      if (mode === 'initialize') await styleMonitoringSpreadsheet(config, token);
      return json({ ok: true, configured: true, connected: true, spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/' + config.sheetId + '/edit', folderUrl: 'https://drive.google.com/drive/folders/' + config.folderId, message: 'Google monitoring connection verified.' });
    }
    return json(await processMonitoring(admin, projectId, mode === 'sync' ? 5 : Math.max(1, Math.min(20, Number(body.limit) || 10))));
  } catch (error) { return json({ ok: false, connected: false, queued: true, ...safeFailure(error) }, 503); }
});
