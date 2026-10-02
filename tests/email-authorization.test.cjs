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
        select(){return query;}, eq(k,v){filters[k]=v;return query;}, gte(){return query;},
        insert(row){effects.push(['insert',table,row]);operation='insert';return query;},
        update(row){effects.push(['update',table,row]);operation='update';return query;},
        maybeSingle: async () => table === 'projects'
          ? {data:filters.access_token === 'valid-token' ? {id:'project-a'} : null,error:options.projectError}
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
    createClient:()=>admin, Response, console, Uint8Array, btoa,
    Deno:{env:{get:()=> 'test-only'}, serve:fn=>{handler=fn;}},
    fetch:async (url,args)=>{effects.push(['email',JSON.parse(args.body)]);return new Response('{"id":"sent-1"}');}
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
