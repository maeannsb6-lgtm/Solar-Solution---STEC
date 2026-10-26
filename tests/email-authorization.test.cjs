const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const source = fs.readFileSync(path.join(__dirname,'../supabase/functions/send-proposal-email/index.ts'),'utf8')
  .replace(/^import \{ createClient \}[^\n]+\n/m,'');
const code = stripTypeScriptTypes(source);
function setup(options = {}) {
  const effects = [];
  const proposal = { id:'P1', project_uuid:'project-a', client_email:'client@example.test',
    pdf_storage_path:'proposals/P1.pdf', client_name:'<Client>', pricing:{finalProposalPrice:1234}, ...options.proposal };
  const admin = {
    from(table) {
      const filters = {};
      let operation = 'read';
      const query = {
        select(){return query;}, eq(k,v){filters[k]=v;return query;}, ilike(k,v){filters[k]=v;return query;}, order(){return query;}, limit(){return query;},gte(){return query;},
        insert(row){effects.push(['insert',table,row]);operation='insert';return query;},
        update(row){effects.push(['update',table,row]);operation='update';return query;},
        maybeSingle: async () => table === 'projects'
          ? {data:filters.access_token === 'valid-token' ? {id:'project-a'} : null,error:options.projectError}
          : table === 'proposal_email_logs'
            ? {data:options.alreadySent && filters.proposal_id===proposal.id && filters.project_uuid===proposal.project_uuid && filters.delivery_status==='sent' && filters.recipient_email.toLowerCase()===proposal.client_email.trim().replace(/[\\%_]/g,'\\$&').toLowerCase() ? {id:'prior-sent'} : null,error:options.sentLookupError}
            : {data:filters.id === proposal.id && filters.project_uuid === proposal.project_uuid ? proposal : null,error:options.proposalError},
        single: async () => ({data:{id:'log-1'},error:options.insertError}),
        then(resolve,reject){return Promise.resolve(operation === 'read'
          ? {count:options.count || 0,error:options.rateError} : {}).then(resolve,reject);}
      };
      return query;
    },
    storage:{from:()=>({
      createSignedUrl:async p=>{effects.push(['sign',p]);return {data:{signedUrl:'https://example.test/pdf'}};},
      download:async p=>{effects.push(['download',p]);return {data:new Blob(['test PDF'])};}
    })}
  };
  let handler;
  vm.runInNewContext(code, {
    createClient:()=>admin, Response, console, Uint8Array, btoa, AbortSignal,
    Deno:{env:{get:k=> k==='MONITORING_WORKER_SECRET' ? options.monitorSecret : k==='PROPOSAL_FROM_EMAIL' ? (options.fromEmail === undefined ? 'Solar Solutions <proposals@example.test>' : options.fromEmail) : 'test-only'}, serve:fn=>{handler=fn;}},
    fetch:async (url,args)=>{
      if(url.includes('/client-monitoring')){
        effects.push(['monitoring',JSON.parse(args.body)]);
        if(options.monitorFailure)throw new Error('Google offline');
        return new Response('{"ok":false,"queued":true}',{status:503});
      }
      effects.push(['email',JSON.parse(args.body)]);if (options.providerError) return new Response(JSON.stringify({message:options.providerError}),{status:403});return new Response('{"id":"sent-1"}');
    }
  });
  return { effects, call:async (payload,method='POST') => handler(new Request('https://example.test/email',{
    method, ...(method === 'POST' ? {body:JSON.stringify(payload)} : {})
  }))};
}
const valid = {proposal_id:'P1',recipient_email:'client@example.test',access_token:'valid-token'};
test('reject missing/invalid token, foreign proposal, malformed input and unsafe PDF without side effects', async () => {
  const cases = [
    [{...valid,access_token:undefined},{},401],
    [{...valid,access_token:'other-token'},{},401],
    [{...valid,proposal_id:'other-proposal'},{},403],
    [valid,{proposal:{project_uuid:'project-b'}},403],
    [null,{},400], [{...valid,proposal_id:123},{},400],
    [{...valid,recipient_email:'stranger@example.test'},{},400],
    [valid,{proposal:{pdf_storage_path:'proposals/other-proposal.pdf'}},409],
    [valid,{proposal:{pdf_storage_path:null}},409],
    [valid,{projectError:{message:'db detail'}},503],
    [valid,{proposalError:{message:'db detail'}},503],
    [valid,{sentLookupError:{message:'db detail'}},503],
    [valid,{rateError:{message:'db detail'}},503],
    [valid,{count:5},429]
  ];
  for (const [payload,options,status] of cases) {
    const s = setup(options);
    assert.equal((await s.call(payload)).status,status);
    assert.deepEqual(s.effects,[]);
  }
});
test('authorized request signs only its PDF and sends only the saved recipient', async () => {
  const s=setup();
  const response=await s.call(valid);
  assert.equal(response.status,200);
  assert.equal((await response.json()).ok,true);
  assert.deepEqual(s.effects.filter(e=>e[0]==='sign').map(e=>e[1]),['proposals/P1.pdf']);
  const mail=s.effects.find(e=>e[0]==='email')[1];
  assert.deepEqual(mail.to,['client@example.test']);
  assert.match(mail.html,/&lt;Client&gt;/);
  assert.equal(s.effects.find(e=>e[0]==='insert')[2].project_uuid,'project-a');
});
test('GET is rejected and OPTIONS does not access storage or send mail',async()=>{
  const s=setup();
  assert.equal((await s.call(null,'GET')).status,405);
  assert.equal((await s.call(null,'OPTIONS')).status,200);
  assert.deepEqual(s.effects,[]);
});
test('Google monitoring outage after successful email never changes delivery success or resends',async()=>{
  const s=setup({monitorSecret:'worker-only',monitorFailure:true});
  const response=await s.call(valid);
  assert.equal(response.status,200);
  assert.equal((await response.json()).ok,true);
  assert.equal(s.effects.filter(e=>e[0]==='email').length,1);
  assert.equal(s.effects.filter(e=>e[0]==='monitoring').length,1);
  assert.equal(s.effects.find(e=>e[0]==='monitoring')[1].mode,'worker');
  assert.equal(s.effects.filter(e=>e[0]==='update').at(-1)[2].delivery_status,'sent');
});
test('automatic delivery after reload returns already_sent without another log or provider call',async()=>{
  const s=setup({alreadySent:true,count:5});
  const response=await s.call(valid);
  assert.equal(response.status,200);
  const result=await response.json();assert.equal(result.ok,true);assert.equal(result.already_sent,true);
  assert.deepEqual(s.effects,[]);
  const foreign=setup({alreadySent:true});
  assert.equal((await foreign.call({...valid,access_token:'other-token'})).status,401);
  assert.deepEqual(foreign.effects,[]);
});
test('explicit manual resend still proves ownership, saves its recipient and obeys rate limits',async()=>{
  const s=setup({alreadySent:true});
  assert.equal((await s.call({...valid,resend:true})).status,200);
  assert.equal(s.effects.filter(e=>e[0]==='email').length,1);
  assert.equal(s.effects.filter(e=>e[0]==='insert').length,1);
  for(const [payload,options,status] of [
    [{...valid,resend:true},{alreadySent:true,count:5},429],
    [{...valid,resend:true,access_token:'other-token'},{alreadySent:true},401],
    [{...valid,resend:true,recipient_email:'other@example.test'},{alreadySent:true},400],
  ]){
    const guarded=setup(options);assert.equal((await guarded.call(payload)).status,status);assert.deepEqual(guarded.effects,[]);
  }
  const nonBoolean=setup({alreadySent:true});
  assert.equal((await (await nonBoolean.call({...valid,resend:'true'})).json()).already_sent,true);
  assert.deepEqual(nonBoolean.effects,[]);
});

test('Resend testing-domain restriction surfaces actionable guidance and logs a failed delivery', async () => {
  const s = setup({providerError:'You can only send testing emails to your own email address (verified@example.test). To send emails to other recipients, please verify a domain at resend.com/domains, and change the from address.'});
  const response = await s.call(valid);
  assert.equal(response.status,503);
  const result = await response.json();
  assert.equal(result.ok,false);
  assert.equal(result.code,'SENDER_DOMAIN_NOT_VERIFIED');
  assert.match(result.message,/verify its sending domain/i);
  assert.match(result.message,/download your proposal PDF/i);
  assert.doesNotMatch(result.message,/verified@example.test/);
  assert.equal(s.effects.filter(e=>e[0]==='email').length,1);
  assert.equal(s.effects.filter(e=>e[0]==='update').at(-1)[2].delivery_status,'failed');
});

test('sandbox sender blocks commercial delivery before provider and delivery log writes', async () => {
  for (const fromEmail of [null, 'Solar Solutions <onboarding@resend.dev>']) {
    const s = setup({fromEmail});
    const response = await s.call(valid);
    assert.equal(response.status,503);
    const result = await response.json();
    assert.equal(result.code,'SENDER_DOMAIN_NOT_VERIFIED');
    assert.match(result.message,/download your proposal PDF/i);
    assert.deepEqual(s.effects,[]);
  }
  const unauthorized=setup({fromEmail:null});
  assert.equal((await unauthorized.call({...valid,access_token:'wrong-token'})).status,401);
});

test('proposal email UI presents downloadable fallback instead of retrying an unverified sender', () => {
  const html=fs.readFileSync(path.join(__dirname,'../app.html'),'utf8');
  assert.match(html,/err && err\.code === 'SENDER_DOMAIN_NOT_VERIFIED' \? 'setup_required' : 'failed'/);
  assert.match(html,/Email delivery is temporarily unavailable while Solar Solutions completes setup/);
});
