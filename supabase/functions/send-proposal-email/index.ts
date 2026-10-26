// Supabase Edge Function: send-proposal-email
// The public client proves project ownership with its existing opaque access token.
// Authorize before privileged reads, storage signing, logs or email delivery.
// Prices and recipient are read from the saved proposal; provider secrets stay server-side.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ ok: false, message: 'Method not allowed' }, 405);

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
  const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  // Free Gmail transport. The authenticated Apps Script executes only for its owner;
  // this Supabase function remains the authorization, rate-limit, and PDF trust boundary.
  // Keep both secrets exclusively in Supabase Edge Function secrets, never browser JS.
  const GOOGLE_SCRIPT_URL = (Deno.env.get('GOOGLE_EMAIL_SCRIPT_URL') || '').trim();
  const GOOGLE_SCRIPT_SECRET = Deno.env.get('GOOGLE_EMAIL_SCRIPT_SECRET') || '';
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(GOOGLE_SCRIPT_URL)
      || GOOGLE_SCRIPT_SECRET.length < 32) {
    return json({
      ok: false,
      code: 'EMAIL_SENDER_SETUP_REQUIRED',
      message: 'Email delivery is not active yet. Please download your proposal PDF while Solar Solutions finishes Gmail authorization.',
    }, 503);
  }

  let payload: { proposal_id?: unknown; recipient_email?: unknown; access_token?: unknown; resend?: unknown } | null;
  try {
    payload = await req.json();
  } catch {
    return json({ ok: false, message: 'Invalid JSON body.' }, 400);
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return json({ ok: false, message: 'Invalid request body.' }, 400);
  }
  const proposalId = typeof payload.proposal_id === 'string' ? payload.proposal_id.trim() : '';
  const recipientEmail = typeof payload.recipient_email === 'string' ? payload.recipient_email.trim() : '';
  const accessToken = typeof payload.access_token === 'string' ? payload.access_token.trim() : '';
  if (!proposalId || proposalId.length > 128 || !recipientEmail || recipientEmail.length > 254 || !EMAIL_RE.test(recipientEmail)) {
    return json({ ok: false, message: 'proposal_id and a valid recipient_email are required.' }, 400);
  }
  if (!accessToken || accessToken.length > 256) {
    return json({ ok: false, message: 'Not authorized for this proposal.' }, 401);
  }

  // Service-role client: bypasses RLS, used ONLY server-side, never exposed to the browser.
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const { data: project, error: projectError } = await admin.from('projects')
    .select('id').eq('access_token', accessToken).maybeSingle();
  if (projectError) return json({ ok: false, message: 'Could not verify the project. Please try again.' }, 503);
  if (!project) return json({ ok: false, message: 'Not authorized for this proposal.' }, 401);

  const { data: proposal, error: proposalError } = await admin.from('proposals')
    .select('*').eq('id', proposalId).eq('project_uuid', project.id).maybeSingle();
  if (proposalError) return json({ ok: false, message: 'Could not verify the proposal. Please try again.' }, 503);
  // Unknown IDs and other projects return the same response.
  if (!proposal) return json({ ok: false, message: 'Not authorized for this proposal.' }, 403);
  if (typeof proposal.client_email !== 'string' || proposal.client_email.trim().toLowerCase() !== recipientEmail.toLowerCase()) {
    return json({ ok: false, message: 'Save this recipient on the proposal before sending.' }, 400);
  }
  if (payload.resend !== true) {
    // Automatic preview delivery survives a reload. Only an explicit manual resend opts out.
    // Escape ILIKE wildcards so email addresses containing % or _ remain literal addresses.
    const savedRecipient = proposal.client_email.trim().replace(/[\\%_]/g, '\\$&');
    const { data: alreadySent, error: sentLookupError } = await admin.from('proposal_email_logs')
      .select('id').eq('proposal_id', proposalId).eq('project_uuid', project.id)
      .eq('delivery_status', 'sent').ilike('recipient_email', savedRecipient)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (sentLookupError) return json({ ok: false, message: 'Could not check previous email delivery. Please try again.' }, 503);
    if (alreadySent) return json({ ok: true, already_sent: true, message: 'This proposal has already been emailed to this recipient.' });
  }
  // record_proposal_pdf currently accepts arbitrary paths. Never sign another proposal's
  // object, even if the caller has written that path into their own proposal row.
  if (!/^[a-zA-Z0-9_-]+$/.test(proposalId) || proposal.pdf_storage_path !== 'proposals/' + proposalId + '.pdf') {
    return json({ ok: false, message: 'The proposal PDF is not ready. Please generate it again.' }, 409);
  }

  // Practical abuse guard (section 23): a proposal_id is not an open invitation to relay
  // unlimited mail. Reject once a proposal has already been sent 5+ times in the last 24h.
  // This is intentionally simple (no external rate-limit service) — tighten with a Postgres
  // function + IP/device fingerprint if abuse is observed in production.
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { count: recentSendCount, error: rateLimitError } = await admin
    .from('proposal_email_logs')
    .select('id', { count: 'exact', head: true })
    .eq('proposal_id', proposalId)
    .gte('created_at', since);
  if (rateLimitError) return json({ ok: false, message: 'Could not check email availability. Please try again.' }, 503);
  if ((recentSendCount || 0) >= 5) {
    return json({ ok: false, message: 'This proposal has already been emailed several times recently. Please try again later.' }, 429);
  }

  // Log the attempt as 'pending' before doing anything else, so there is always a record
  // even if a later step throws. project_id (legacy) is left unset here rather than passed as
  // an explicit null — proposals created via finalize_proposal() (migration 0007) never have a
  // legacy project_id to inherit; project_uuid (verified by the ownership check above) is
  // the real linkage now. See migration 0008.
  const { data: logRow, error: logInsertErr } = await admin
    .from('proposal_email_logs')
    .insert({ proposal_id: proposalId, project_uuid: project.id, recipient_email: proposal.client_email.trim(), delivery_status: 'pending' })
    .select()
    .single();
  if (logInsertErr) {
    return json({ ok: false, message: 'Could not prepare email delivery. Please try again.' }, 500);
  }

  const markLog = async (status: 'sent' | 'failed', extra: Record<string, unknown>) => {
    await admin.from('proposal_email_logs').update({ delivery_status: status, sent_at: status === 'sent' ? new Date().toISOString() : null, ...extra }).eq('id', logRow.id);
    // The database trigger queued this state durably. Wake the worker without coupling email
    // delivery to Google availability: retrying monitoring must never send this email again.
    const secret = Deno.env.get('MONITORING_WORKER_SECRET');
    if (!secret) return;
    try {
      await fetch(SUPABASE_URL + '/functions/v1/client-monitoring', { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-monitoring-secret': secret },
        body: JSON.stringify({ mode: 'worker', limit: 5 }), signal: AbortSignal.timeout(12000) });
    } catch { /* Automatic scheduler retries the saved outbox. Email result stays unchanged. */ }
  };

  // 2. Signed URL for the exact PDF the frontend uploaded in Storage — never publicly
  //    accessible, expires in 7 days.
  const { data: signedUrlData, error: signErr } = await admin.storage
    .from('proposal-pdfs')
    .createSignedUrl(proposal.pdf_storage_path, 60 * 60 * 24 * 7);
  if (signErr || !signedUrlData) {
    await markLog('failed', { failure_reason: 'Could not create signed PDF link: ' + (signErr?.message || 'unknown error') });
    return json({ ok: false, message: 'Could not prepare the proposal PDF link.' }, 500);
  }

  // 3. Try to attach the PDF bytes directly (works well for typical proposal sizes); if that
  //    download fails for any reason, fall back to the signed link only rather than failing
  //    the whole send.
  let attachmentBase64: string | null = null;
  try {
    const { data: pdfBlob } = await admin.storage.from('proposal-pdfs').download(proposal.pdf_storage_path);
    if (pdfBlob) {
      const buf = new Uint8Array(await pdfBlob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i]);
      attachmentBase64 = btoa(binary);
    }
  } catch {
    attachmentBase64 = null; // signed link in the email body still works
  }

  const recommended = proposal.recommended_system || {};
  const price = proposal.pricing?.finalProposalPrice;
  const priceDisplay = typeof price === 'number' ? price.toLocaleString('en-PH', { maximumFractionDigits: 0 }) : 'N/A';

  const html = `
    <div style="font-family:Inter,Arial,sans-serif;background:#F7F5EF;padding:32px">
      <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden">
        <div style="background:#0B1B2B;padding:28px 32px">
          <div style="color:#E3A73B;font:700 11px Inter,Arial,sans-serif;letter-spacing:.1em">STEC SOLAR SOLUTIONS</div>
          <div style="color:#fff;font:800 20px 'Plus Jakarta Sans',Arial,sans-serif;margin-top:6px">Your Solar Proposal is Ready</div>
        </div>
        <div style="padding:28px 32px">
          <p style="font:400 14px Inter,Arial,sans-serif;color:#3A4756;line-height:1.6">Hi ${escapeHtml(proposal.client_name || 'there')},</p>
          <p style="font:400 14px Inter,Arial,sans-serif;color:#3A4756;line-height:1.6">Thank you for your interest in going solar${proposal.project_name ? ' for ' + escapeHtml(proposal.project_name) : ''}. Here is a summary of your recommended system:</p>
          <div style="background:#F7F5EF;border-radius:12px;padding:18px 20px;margin:18px 0">
            <div style="font:600 12px Inter,Arial,sans-serif;color:#667485">Recommended System</div>
            <div style="font:800 18px 'Plus Jakarta Sans',Arial,sans-serif;color:#16232F;margin:4px 0 10px">${escapeHtml(String(recommended.kw ?? '—'))} kW ${recommended.isHybrid ? 'Hybrid' : 'Grid-Tied'} Solar PV System</div>
            <div style="font:600 12px Inter,Arial,sans-serif;color:#667485">Estimated Investment</div>
            <div style="font:800 18px 'Plus Jakarta Sans',Arial,sans-serif;color:#16232F">₱${priceDisplay}</div>
          </div>
          <p style="font:400 14px Inter,Arial,sans-serif;color:#3A4756;line-height:1.6">Your full proposal is attached${attachmentBase64 ? '' : ' — if the attachment does not come through,'} you can also view it securely here:</p>
          <p style="margin:14px 0"><a href="${signedUrlData.signedUrl}" style="background:linear-gradient(135deg,#E3A73B,#B9822A);color:#16232F;font:700 13px Inter,Arial,sans-serif;text-decoration:none;padding:12px 22px;border-radius:10px;display:inline-block">View Proposal</a></p>
          <p style="font:400 12px Inter,Arial,sans-serif;color:#98A3AD;line-height:1.6">This link expires in 7 days. Final configuration and pricing are subject to engineering/site validation. Proposal #${escapeHtml(proposalId)}.</p>
        </div>
      </div>
    </div>`;

  // Exactly one client recipient. The server—not the public website—builds the
  // message, supplies the PDF, and authenticates to the Google Apps Script bridge.
  // The bridge deduplicates automatic delivery; explicit manual resend has its own ID.
  const bridgeBody: Record<string, unknown> = {
    shared_secret: GOOGLE_SCRIPT_SECRET,
    delivery_key: payload.resend === true ? 'manual:' + logRow.id : 'auto:' + proposalId + ':' + proposal.client_email.trim().toLowerCase(),
    recipient: proposal.client_email.trim(),
    subject: 'Your Solar Solutions Proposal is Ready',
    html,
    text: 'Your Solar Solutions proposal is ready. View it securely: ' + signedUrlData.signedUrl,
  };
  if (attachmentBase64) {
    bridgeBody.attachment_base64 = attachmentBase64;
    bridgeBody.attachment_name = 'solar-proposal-' + proposalId + '.pdf';
  }

  let bridgeResponse: { ok?: boolean; code?: string; message?: string; id?: string; already_sent?: boolean } = {};
  try {
    const response = await fetch(GOOGLE_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bridgeBody),
      signal: AbortSignal.timeout(30000),
    });
    bridgeResponse = await response.json().catch(() => ({}));
    if (!response.ok) bridgeResponse = { ok: false, code: 'GMAIL_BRIDGE_HTTP_ERROR' };
  } catch {
    bridgeResponse = { ok: false, code: 'GMAIL_BRIDGE_UNREACHABLE' };
  }

  if (bridgeResponse.ok !== true) {
    // Avoid returning private credential/provider internals to the public customer.
    const quota = bridgeResponse.code === 'DAILY_EMAIL_QUOTA_EXCEEDED';
    const setup = bridgeResponse.code === 'BRIDGE_NOT_CONFIGURED';
    await markLog('failed', { failure_reason: 'Gmail bridge: ' + (bridgeResponse.code || 'UNKNOWN_ERROR') });
    return json({
      ok: false,
      code: quota ? 'EMAIL_DAILY_QUOTA_REACHED' : setup ? 'EMAIL_SENDER_SETUP_REQUIRED' : 'EMAIL_DELIVERY_FAILED',
      message: quota
        ? 'Today’s email limit has been reached. Please download the proposal PDF and try again later.'
        : setup
        ? 'Email delivery is not active yet. Please download the proposal PDF.'
        : 'Email delivery could not be confirmed. Please download your proposal PDF or contact Solar Solutions.',
    }, quota ? 429 : 503);
  }

  await markLog('sent', { provider_message_id: bridgeResponse.id || null, failure_reason: null });
  return json({ ok: true, message: bridgeResponse.already_sent ? 'Already sent' : 'Sent',
    already_sent: bridgeResponse.already_sent === true, provider_message_id: bridgeResponse.id || null });
});

function escapeHtml(str: string): string {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}
