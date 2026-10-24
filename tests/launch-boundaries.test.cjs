const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { PUBLIC_FILES } = require('../build-static.cjs');
const root = path.join(__dirname,'..');
const html = fs.readFileSync(path.join(root,'app.html'),'utf8');
const code = html.match(/<script type="text\/x-dc" data-dc-script>([\s\S]*?)<\/script>/)[1];
function app(service={isConfigured:()=>false}) {
  class DCLogic {
    setState(update, done) { this.state={...this.state,...(typeof update==='function'?update(this.state):update)};if(done)done(); }
  }
  const context={DCLogic,window:{DataService:service,ApprovedBoqRuntime:require('../approved-boq-runtime.js')},console,setTimeout,clearTimeout};
  vm.runInNewContext(code+'\nglobalThis.App=Component;',context);
  return new context.App({});
}
test('public navigation cannot open advanced settings; authenticated staff retains access',()=>{
  const a=app();
  a.toggleAdvanced();
  assert.equal(a.state.showAdvanced,false);
  a.state.showAdvanced=true;
  assert.equal(a.renderVals().showAdvanced,false,'restored drawer state must not bypass role check');
  a.state.showAdvanced=false;
  a.state.adminSession={isAdmin:true};
  a.toggleAdvanced();
  assert.equal(a.state.showAdvanced,true);
  assert.equal(a.renderVals().showAdvanced,true);
  assert(!html.includes('tel:+639000000000'));
  assert(!html.includes('>SOON</span>'));
});
test('PDF reference failure prevents email; successful flow passes the same project token',async()=>{
  let recorded=false, sent;
  const a=app({
    finalizeProposal:async()=>({ok:true}),uploadProposalPdf:async()=>({ok:true,path:'proposals/P1.pdf'}),
    recordProposalPdf:async()=>recorded,sendProposalEmail:async(...args)=>{sent=args;return {ok:true};}
  });
  a.state.proposalId='P1';a.state.supabaseAccessToken='test-token';
  a.getSnapshotPackage=()=>({});
  await assert.rejects(a.uploadAndSendProposal(new Blob(['pdf']),'client@example.test'),/attach the PDF/);
  assert.equal(sent,undefined);
  recorded=true;
  await a.uploadAndSendProposal(new Blob(['pdf']),'client@example.test');
  assert.deepEqual(sent,['P1','client@example.test','test-token']);
});
test('assistant remains available beside desktop navigation and clears mobile drawers',()=>{
  const a=app();
  a.state.sidebarOpen=true;a.state.isMobile=false;
  assert.equal(a.renderVals().assistantClosed,true);
  a.state.isMobile=true;
  assert.equal(a.renderVals().assistantClosed,false);
  a.state.sidebarOpen=false;
  assert.equal(a.renderVals().assistantClosed,true);
  assert.match(a.renderVals().sidebarStyle,/visibility:hidden/);
});
test('PDF export reports failures and retries through the shared document builder',async()=>{
  const a=app();
  a.buildProposalPdf=async()=>{throw new Error('Renderer unavailable');};
  await a.downloadPdf();
  assert.match(a.state.exportError,/Renderer unavailable/);
  let filename;
  a.buildProposalPdf=async()=>({save:name=>{filename=name;}});
  await a.downloadPdf();
  assert.equal(a.state.exportError,'');
  assert.equal(filename,'solar-proposal.pdf');
});
test('deployment includes every literal local browser asset and excludes internal files',()=>{
  const config=JSON.parse(fs.readFileSync(path.join(root,'vercel.json'),'utf8'));
  assert.equal(config.outputDirectory,'dist');
  assert.equal(config.buildCommand,'node build-static.cjs');
  for(const page of ['index.html','app.html']) {
    const source=fs.readFileSync(path.join(root,page),'utf8');
    for(const match of source.matchAll(/(?:src|href)=["']([^"'#]+)["']/g)) {
      const ref=match[1];
      if(/^(https?:|data:|tel:|mailto:|\{)/.test(ref))continue;
      const assetPath=ref.replace(/[?#].*$/,'').replace(/^\.\//,'');
      assert(PUBLIC_FILES.includes(assetPath),page+' references unpublished asset '+ref);
    }
  }
  assert(!PUBLIC_FILES.some(f=>/backup|Standalone|\.dc\.html|\.sql|\.ts$|\.xlsx|^supabase\/|^uploads\/|^graphify-out\//.test(f)));
  const output=path.join(root,'dist');
  if(fs.existsSync(output)) {
    const actual=fs.readdirSync(output,{recursive:true}).filter(f=>fs.statSync(path.join(output,f)).isFile())
      .map(f=>f.replaceAll('\\','/')).sort();
    assert.deepEqual(actual,[...PUBLIC_FILES].sort());
  }
});

test('dynamically injected browser scripts are published',()=>{
  for(const file of PUBLIC_FILES.filter(f=>f.endsWith('.js') && f !== 'runtime-config.js')) {
    const source=fs.readFileSync(path.join(root,file),'utf8');
    for(const match of source.matchAll(/\.src\s*=\s*['"]\.\/([^'"]+\.js)['"]/g))
      assert(PUBLIC_FILES.includes(match[1]),file+' injects unpublished script '+match[1]);
  }
});
