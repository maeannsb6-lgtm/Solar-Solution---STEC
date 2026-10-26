const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '../supabase/gmail-bridge');
const source = fs.readFileSync(path.join(root, 'Code.gs'), 'utf8');
function setup() {
  const deliveries = [], values = new Map([['SOLAR_EMAIL_SHARED_SECRET', 'long-bridge-secret-for-test-only-1234567890']]);
  const mail = { getRemainingDailyQuota: () => 100, sendEmail: (...args) => deliveries.push(args) };
  const props = {getProperty: key => values.get(key)||null,setProperty:(key,value)=>values.set(key,value)};
  const sandbox = {
    ContentService:{MimeType:{JSON:'json'},createTextOutput:s=>({setMimeType:()=>JSON.parse(s)})},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},
    PropertiesService:{getScriptProperties:()=>props}, MailApp:mail,
    Utilities:{DigestAlgorithm:{SHA_256:'sha256'},computeDigest:(_type,input)=>Array.from(require('node:crypto').createHash('sha256').update(input).digest()),base64EncodeWebSafe:bytes=>Buffer.from(bytes).toString('base64url'),base64Decode:s=>Array.from(Buffer.from(s,'base64')),newBlob:(bytes,mime,name)=>({bytes,mime,name})},
    console,
  };
  vm.runInNewContext(source,sandbox);
  const secret=values.get('SOLAR_EMAIL_SHARED_SECRET');
  const request=(body)=>sandbox.doPost({postData:{contents:JSON.stringify(body)}});
  const valid={shared_secret:secret,recipient:'client@example.com',delivery_key:'auto:SPG1:client@example.com',subject:'Your Proposal',html:'<p>Quote</p>',text:'Quote'};
  return {valid,deliveries,request,mail,values};
}
test('Gmail bridge denies untrusted requests and validates recipients',()=>{
  const s=setup();
  assert.equal(s.request({...s.valid,shared_secret:'wrong'}).code,'UNAUTHORIZED');
  assert.equal(s.request({...s.valid,recipient:'invalid'}).code,'INVALID_REQUEST');
  assert.equal(s.deliveries.length,0);
});
test('Gmail bridge sends once, deduplicates automatic retries',()=>{
  const s=setup();
  assert.equal(s.request(s.valid).ok,true);
  assert.equal(s.request(s.valid).already_sent,true);
  assert.equal(s.deliveries.length,1);
  assert.equal(s.deliveries[0][0],s.valid.recipient);
});
test('Gmail bridge respects daily quota',()=>{
  const s=setup();s.mail.getRemainingDailyQuota=()=>0;
  assert.equal(s.request(s.valid).code,'DAILY_EMAIL_QUOTA_EXCEEDED');
  assert.equal(s.deliveries.length,0);
});
test('Gmail bridge keeps its OAuth permissions narrow',()=>{
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'appsscript.json'),'utf8'));
  assert.deepEqual(manifest.oauthScopes.sort(),[
    'https://www.googleapis.com/auth/script.send_mail',
    'https://www.googleapis.com/auth/script.storage',
  ]);
});
