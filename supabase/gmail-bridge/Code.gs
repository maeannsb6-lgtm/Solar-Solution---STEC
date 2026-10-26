/**
 * Solar Solutions PH — free Gmail delivery bridge.
 * Deploy as Apps Script Web App: Execute as Me, Who has access: Anyone.
 * The URL may be public; requests require a 32+ character secret.
 * In Script Properties set SOLAR_EMAIL_SHARED_SECRET to the same
 * value held in the Supabase GOOGLE_EMAIL_SCRIPT_SECRET secret.
 * Do not publish or log either secret.
 *
 * Personal Google accounts have a daily Apps Script email-recipient quota
 * (normally 100/day); check MailApp.getRemainingDailyQuota() for live capacity.
 */
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const ADDRESS_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function respond_(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
function doPost(e) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return respond_({ok:false,code:'BRIDGE_BUSY'});
  try {
    const expected = PropertiesService.getScriptProperties().getProperty('SOLAR_EMAIL_SHARED_SECRET') || '';
    if (expected.length < 32) return respond_({ok:false,code:'BRIDGE_NOT_CONFIGURED'});
    let body;
    try { body = JSON.parse(e.postData.contents || '{}'); }
    catch (_) { return respond_({ok:false,code:'INVALID_REQUEST'}); }
    if (!body || typeof body !== 'object' || Array.isArray(body)
        || typeof body.shared_secret !== 'string'
        || body.shared_secret.length !== expected.length
        || !constantTimeEqual_(body.shared_secret, expected)) return respond_({ok:false,code:'UNAUTHORIZED'});
    const recipient = String(body.recipient || '').trim();
    const key = String(body.delivery_key || '');
    const subject = String(body.subject || '');
    const html = String(body.html || '');
    const plain = String(body.text || '');
    if (!ADDRESS_RE.test(recipient) || recipient.length > 254
        || !/^(auto|manual):[A-Za-z0-9._:@+-]{1,350}$/.test(key)
        || subject.length < 1 || subject.length > 200
        || html.length < 1 || html.length > 150000
        || plain.length > 15000) return respond_({ok:false,code:'INVALID_REQUEST'});
    const props = PropertiesService.getScriptProperties();
    const id = 'delivery_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key)).replace(/=+$/,'');
    if (props.getProperty(id)) return respond_({ok:true,already_sent:true,id:id});
    if (MailApp.getRemainingDailyQuota() < 1) return respond_({ok:false,code:'DAILY_EMAIL_QUOTA_EXCEEDED'});
    const options = { name: 'Solar Solutions PH', htmlBody: html };
    if (body.attachment_base64) {
      const b64 = String(body.attachment_base64);
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length > Math.ceil(MAX_ATTACHMENT_BYTES * 4 / 3) + 4)
        return respond_({ok:false,code:'ATTACHMENT_TOO_LARGE'});
      const bytes = Utilities.base64Decode(b64);
      if (bytes.length > MAX_ATTACHMENT_BYTES) return respond_({ok:false,code:'ATTACHMENT_TOO_LARGE'});
      options.attachments = [Utilities.newBlob(bytes, 'application/pdf', 'solar-proposal.pdf')];
    }
    MailApp.sendEmail(recipient, subject, plain || 'Your Solar Solutions proposal is ready.', options);
    props.setProperty(id, new Date().toISOString());
    return respond_({ok:true,id:id});
  } catch (err) {
    console.error('Solar email bridge error category:', String(err && err.name || 'Error'));
    return respond_({ok:false,code:'DELIVERY_FAILED'});
  } finally { lock.releaseLock(); }
}
function constantTimeEqual_(a,b) {
  let diff=0;
  for (let i=0;i<a.length;i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
