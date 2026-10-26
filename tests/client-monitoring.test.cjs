const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const { createHash } = require('node:crypto');
const root = path.join(__dirname, '..');
const validPdf = '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n';
const pdfBlob = () => new Blob([validPdf],{type:'application/pdf'});
const pdfChecksum = createHash('md5').update(validPdf).digest('hex');
function driveMetadata(overrides={}) { return {id:'reserved-1',mimeType:'application/pdf',size:String(Buffer.byteLength(validPdf)),parents:['folder-1'],appProperties:{stecRecord:'proposal:P1'},md5Checksum:pdfChecksum,...overrides}; }
function helper(fetch) {
  const code = stripTypeScriptTypes(fs.readFileSync(path.join(root, 'supabase/functions/_shared/google-monitoring.ts'), 'utf8').replace(/^import [^\n]+\n/gm,'').replace(/^export /gm, ''));
  const ctx = { fetch, createHash, console, Response, URLSearchParams, TextEncoder, TextDecoder, Uint8Array, btoa, atob, crypto: require('node:crypto').webcrypto, AbortSignal, Deno: { env: { get: () => undefined } } };
  vm.runInNewContext(code + '\nglobalThis.api={monitoringConfig,missingMonitoringConfig,monitoringGoogleToken,monitoringValues,prepareMonitoringDestination,createMonitoringSpreadsheet,styleMonitoringSpreadsheet,writeMonitoringRow,reserveDriveId,saveProposalInDrive,proposalDriveFilename,monitoringMd5,validateProposalPdf};',ctx);
  return ctx.api;
}
const configuration = { sheetId:'sheet-1', folderId:'folder-1', tab:'Monitoring', clientId:'oauth-client',clientSecret:'server-only',refreshToken:'server-only' };
test('My Drive requires user OAuth; incomplete Google setup never reports connected', async () => {
  const h=helper(async(url)=>new Response(JSON.stringify(url.includes('sheets.googleapis.com') ? {sheets:[{properties:{title:'Monitoring'}}]} : url.includes('/files/sheet-1') ? {mimeType:'application/vnd.google-apps.spreadsheet',capabilities:{canEdit:true}} : {mimeType:'application/vnd.google-apps.folder',capabilities:{canAddChildren:true}})));
  assert(h.missingMonitoringConfig(h.monitoringConfig()).includes('Google monitoring OAuth or service account credential'));
  await assert.rejects(h.prepareMonitoringDestination({...configuration,clientId:'',clientSecret:'',refreshToken:'',serviceAccount:'{}'},'token'), /My Drive/);
  await assert.doesNotReject(h.prepareMonitoringDestination(configuration,'token'));
});
test('connection status requires the Monitoring tab and actual Sheet edit access',async()=>{
  const readOnly=helper(async()=>new Response(JSON.stringify({mimeType:'application/vnd.google-apps.spreadsheet',capabilities:{canEdit:false}})));
  await assert.rejects(readOnly.prepareMonitoringDestination(configuration,'token'),error=>error.code==='MONITORING_SHEET_ACCESS');
  const missingTab=helper(async url=>new Response(JSON.stringify(url.includes('sheets.googleapis.com')?{sheets:[]}:{mimeType:'application/vnd.google-apps.spreadsheet',capabilities:{canEdit:true}})));
  await assert.rejects(missingTab.prepareMonitoringDestination(configuration,'token'),error=>error.code==='MONITORING_TAB');
});
test('imported native monitoring tables use their table filter and retain fitted widths on repeated setup',async()=>{
  const calls=[],table={tableId:'native-table-7',range:{sheetId:7,startRowIndex:0,endRowIndex:1001,startColumnIndex:0,endColumnIndex:20}};
  const h=helper(async(url,init={})=>{
    calls.push({url,init});
    return new Response(JSON.stringify(init.method?{}:{sheets:[
      {properties:{title:'Other',sheetId:8},tables:[{...table,tableId:'other-table',range:{...table.range,sheetId:8}}]},
      {properties:{title:'Monitoring',sheetId:7},tables:[table]},
    ]}));
  });
  await h.styleMonitoringSpreadsheet(configuration,'token');
  await h.styleMonitoringSpreadsheet(configuration,'token');
  assert(calls.filter(c=>!c.init.method).every(c=>c.url.includes('tables(tableId,range)')));
  const batches=calls.filter(c=>c.init.method==='POST').map(c=>JSON.parse(c.init.body).requests);
  assert.equal(batches.length,2);
  for(const requests of batches){
    assert.deepEqual(requests.find(r=>r.setBasicFilter).setBasicFilter.filter,{tableId:'native-table-7'});
    assert(!requests.some(r=>r.updateDimensionProperties),'native imported widths must remain intact');
    assert(!requests.some(r=>r.deleteTable||r.updateTable||r.insertDimension||r.sortRange),'setup must not resize, replace or reorder native table data');
    assert.equal(requests.find(r=>r.updateSheetProperties).updateSheetProperties.properties.gridProperties.frozenRowCount,1);
  }
});
test('plain monitoring sheets retain range filters and ignore unrelated native tables',async()=>{
  for(const tables of [[],[{tableId:'unrelated',range:{sheetId:7,startRowIndex:3,endRowIndex:20,startColumnIndex:21,endColumnIndex:24}}]]){
    const calls=[],h=helper(async(url,init={})=>{calls.push({url,init});return new Response(JSON.stringify(init.method?{}:{sheets:[{properties:{title:'Monitoring',sheetId:7},tables}]}));});
    await h.styleMonitoringSpreadsheet(configuration,'token');
    const requests=JSON.parse(calls.find(c=>c.init.method==='POST').init.body).requests;
    assert.deepEqual(requests.find(r=>r.setBasicFilter).setBasicFilter.filter,{range:{sheetId:7,startRowIndex:0,startColumnIndex:0,endColumnIndex:20}});
    assert.equal(requests.find(r=>r.updateDimensionProperties).updateDimensionProperties.properties.pixelSize,170);
  }
});
test('Sheet writes allocate fixed RAW rows, preserve literal client formulas, and only grow grids', async () => {
  const calls=[];
  const h=helper(async(url,init={})=>{calls.push({url,init});return new Response(JSON.stringify(url.includes('?fields=')?{sheets:[{properties:{title:'Monitoring',sheetId:7,gridProperties:{rowCount:10}}}]}:{}));});
  const row={sheet_row:12,record_key:'project:1',client_name:'=IMPORTXML("unsafe")',proposal_total:1234,system_kw:6};
  await h.writeMonitoringRow(configuration,'token',row,'2026-10-22T00:00:00.000Z');
  await h.writeMonitoringRow(configuration,'token',row,'2026-10-22T00:00:00.000Z');
  const writes=calls.filter(c=>c.init.method==='PUT');
  assert.equal(writes.length,2);
  assert.equal(writes[0].url,writes[1].url);
  assert.match(writes[0].url,/A12%3AT12\?valueInputOption=RAW/);
  const values=JSON.parse(writes[0].init.body).values[0];
  assert.equal(values[3],row.client_name);
  assert.equal(values[11],1234);
  const resize=JSON.parse(calls.find(c=>c.init.method==='POST').init.body).requests[0];
  assert(resize.appendDimension);
  assert.equal(resize.updateSheetProperties,undefined,'concurrent workers must never shrink another worker\'s rows');
});
test('reserved Drive ID retries reconcile the existing PDF without creating a duplicate or sharing it publicly', async () => {
  const calls=[],row={record_key:'proposal:P1',proposal_id:'P1',drive_file_id:'reserved-1'};
  const h=helper(async(url,init={})=>{calls.push({url,init});return new Response(JSON.stringify(driveMetadata()));});
  const pdf=pdfBlob();
  const url=await h.saveProposalInDrive(configuration,'token',row,pdf);
  assert.equal(url,'https://drive.google.com/file/d/reserved-1/view');
  assert.equal(calls.length,1);
  assert.equal(calls[0].init.method,undefined);
  await assert.rejects(h.saveProposalInDrive(configuration,'token',{...row,record_key:'proposal:foreign'},pdf),/changed/);
  assert(!calls.some(c=>/permissions/.test(c.url)));
});
test('Drive receives exact saved bytes; upload errors retry the same reserved ID', async () => {
  const calls=[],pdf=pdfBlob();let lookups=0;
  const h=helper(async(url,init={})=>{
    calls.push({url,init});
    if(!init.method)return lookups++ ? new Response(JSON.stringify(driveMetadata())) : new Response('{}',{status:404});
    if(init.method==='POST')return new Response('{}',{headers:{Location:'https://www.googleapis.com/upload/drive/v3/files?upload_id=one'}});
    return new Response('{"id":"reserved-1"}');
  });
  await h.saveProposalInDrive(configuration,'token',{record_key:'proposal:P1',proposal_id:'P1',drive_file_id:'reserved-1'},pdf);
  const metadata=JSON.parse(calls.find(c=>c.init.method==='POST').init.body);
  assert.equal(metadata.id,'reserved-1');
  assert.deepEqual(metadata.parents,['folder-1']);
  assert.strictEqual(calls.find(c=>c.init.method==='PUT').init.body,pdf);
  assert(!calls.some(c=>/permissions|resend/.test(c.url)));
});
test('MD5 binary checksums match independent standard vectors across PDF and block boundaries',()=>{
  const h=helper(()=>{});
  for(const value of ['', 'a', 'abc', validPdf, 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'x'.repeat(1000), '\u0000\u00ffUnicode\u20ac']) {
    const bytes=new TextEncoder().encode(value);
    assert.equal(h.monitoringMd5(bytes),createHash('md5').update(bytes).digest('hex'));
  }
});
test('truncated or non-PDF storage objects are rejected before any Google file operation',async()=>{
  const calls=[],h=helper(async url=>{calls.push(url);return new Response('{}');});
  for(const value of ['pdf','%PDF-1.4\ntruncated',validPdf.replace('%PDF-','NOT!-')]) {
    await assert.rejects(h.saveProposalInDrive(configuration,'token',{proposal_id:'P1',drive_file_id:'reserved-1'},new Blob([value],{type:'application/pdf'})),error=>error.code==='PDF_INCOMPLETE');
  }
  assert.deepEqual(calls,[]);
});
test('same-size different-content PDFs never reconcile as the saved proposal',async()=>{
  const corrupted=validPdf.replace('Catalog','Changed');
  assert.equal(Buffer.byteLength(corrupted),Buffer.byteLength(validPdf));
  const h=helper(async()=>new Response(JSON.stringify(driveMetadata({md5Checksum:createHash('md5').update(corrupted).digest('hex')}))));
  await assert.rejects(h.saveProposalInDrive(configuration,'token',{record_key:'proposal:P1',proposal_id:'P1',drive_file_id:'reserved-1'},pdfBlob()),error=>error.code==='DRIVE_FILE_CONFLICT');
});
test('a completed upload must confirm expected ID and final stored checksum',async()=>{
  for(const wrongId of [false,true]) {
    let lookups=0;
    const h=helper(async(url,init={})=>{
      if(!init.method)return lookups++ ? new Response(JSON.stringify(driveMetadata({md5Checksum:'0'.repeat(32)}))) : new Response('{}',{status:404});
      if(init.method==='POST')return new Response('{}',{headers:{Location:'https://www.googleapis.com/upload/drive/v3/files?upload_id=one'}});
      return new Response(JSON.stringify({id:wrongId?'other-file':'reserved-1'}));
    });
    await assert.rejects(h.saveProposalInDrive(configuration,'token',{record_key:'proposal:P1',proposal_id:'P1',drive_file_id:'reserved-1'},pdfBlob()),error=>error.code===(wrongId?'DRIVE_UPLOAD_VERIFY':'DRIVE_FILE_CONFLICT'));
  }
});
test('missing Drive checksum requires exact byte comparison before reporting sync success',async()=>{
  for(const corrupted of [false,true]) {
    const calls=[],h=helper(async url=>{calls.push(url);return url.includes('alt=media')?new Response(corrupted?validPdf.replace('Catalog','Changed'):validPdf):new Response(JSON.stringify(driveMetadata({md5Checksum:undefined})));});
    const operation=h.saveProposalInDrive(configuration,'token',{record_key:'proposal:P1',proposal_id:'P1',drive_file_id:'reserved-1'},pdfBlob());
    if(corrupted)await assert.rejects(operation,error=>error.code==='DRIVE_FILE_CONFLICT');else await assert.doesNotReject(operation);
    assert(calls.some(url=>url.includes('alt=media')));
  }
});
test('initialize reconciles a created Sheet after response loss and requests Google credentials only server-side', async () => {
  const calls=[];
  const h=helper(async(url,init={})=>{calls.push({url,init});return new Response(JSON.stringify(url.includes('/files/folder-1')?{mimeType:'application/vnd.google-apps.folder',capabilities:{canAddChildren:true}}:{files:[{id:'already-created',mimeType:'application/vnd.google-apps.spreadsheet'}]}));});
  assert.equal(await h.createMonitoringSpreadsheet({...configuration,sheetId:''},'token','project-url'),'already-created');
  assert(!calls.some(c=>c.init.method==='POST'));
});

function endpoint(options={}) {
  const calls=[],rows=options.jobs||[];
  const admin={
    auth:{getUser:async jwt=>({data:{user:jwt==='staff'?{id:'u1'}:null}})},
    from(table){
      const filters={}; const q={select(columns,opts){if(table==='client_monitoring')calls.push({kind:'list-select',options:opts});return q;},eq(k,v){filters[k]=v;return q;},order(column,opts){if(table==='client_monitoring')calls.push({kind:'list-order',column,options:opts});return q;},range:async(start,end)=>{calls.push({kind:'list-range',start,end});return {data:rows.slice(start,end+1),count:rows.length};},
        maybeSingle:async()=> {
          if(table==='projects')return {data:filters.access_token==='own-token'?{id:'project-1'}:null};
          if(table==='proposals')return {data:filters.project_uuid==='project-1'&&filters.id==='P1'?{id:'P1'}:null};
          if(table==='admin_profiles')return {data:options.admin?{user_id:'u1'}:null};
          if(table==='client_monitoring_settings')return {data:{sheet_id:'sheet-1',folder_id:'folder-1'}};
          return {data:null};
        }}; return q;
    },
    rpc:async(name,args)=>{calls.push({kind:'rpc',name,args});return {data:name==='claim_client_monitoring'?rows:name==='reserve_monitoring_drive_file'?'reserved-1':true};},
    storage:{from:()=>({download:async p=>{calls.push({kind:'download',p});return {data:new Blob(['pdf'],{type:'application/pdf'})};}})},
  };
  const source=fs.readFileSync(path.join(root,'supabase/functions/client-monitoring/index.ts'),'utf8').replace(/^import[\s\S]*?from [^;]+;\s*/gm,'').replace(/^export /gm,'');
  let handler;
  class MonitoringError extends Error{constructor(code,message){super(message);this.code=code;}}
  const ctx={createClient:()=>admin,Response,TextEncoder,console,Date,MonitoringError,
    monitoringConfig:()=>configuration, missingMonitoringConfig:()=>options.missing||[],
    monitoringGoogleToken:async()=>{calls.push({kind:'google-auth'});return 'token';},
    prepareMonitoringDestination:async()=>{calls.push({kind:'prepare'});},
    reserveDriveId:async()=> 'reserved-1',saveProposalInDrive:async()=>{calls.push({kind:'drive'});if(options.driveFailure)throw new MonitoringError('GOOGLE_503','Google unavailable');return 'https://drive.google.com/file/d/reserved-1/view';},
    writeMonitoringRow:async(c,t,row)=>{calls.push({kind:'sheet',row:{...row}});},
    Deno:{env:{get:k=>k==='MONITORING_WORKER_SECRET'?'worker-secret':'server-only'},serve:fn=>handler=fn},
  };
  vm.runInNewContext(stripTypeScriptTypes(source)+'\nglobalThis.process=processMonitoring;',ctx);
  return {calls,process:()=>ctx.process(admin,null,10),call:(body,headers={})=>handler(new Request('https://example.test/monitoring',{method:'POST',headers,body:JSON.stringify(body)}))};
}
test('project-token, foreign-proposal, admin and scheduler authorization gate every privileged operation',async()=>{
  for(const [body,headers,status] of [
    [{mode:'sync'}, {},401], [{mode:'sync',access_token:'foreign'}, {},401],
    [{mode:'sync',access_token:'own-token',proposal_id:'foreign'}, {},403],
    [{mode:'list'}, {},401], [{mode:'list'}, {Authorization:'Bearer staff'},403],
    [{mode:'worker'}, {'x-monitoring-secret':'wrong'},401],
  ]){
    const e=endpoint();assert.equal((await e.call(body,headers)).status,status);assert.deepEqual(e.calls,[]);
  }
  const e=endpoint({admin:true});assert.equal((await e.call({mode:'list'},{Authorization:'Bearer staff'})).status,200);
  assert(!e.calls.some(call=>call.kind==='rpc'||call.kind.startsWith('google')||call.kind==='prepare'),'listing must not contact Google or process unrelated jobs');
});
test('admin monitoring pages include exact total, stable tie order and all records beyond the first 100',async()=>{
  const e=endpoint({admin:true,jobs:Array.from({length:109},(_,id)=>({id:id+1,record_key:'project:'+id}))});
  const first=await (await e.call({mode:'list'},{Authorization:'Bearer staff'})).json();
  assert.equal(first.data.length,100);assert.equal(first.total,109);assert.equal(first.hasMore,true);assert.equal(first.nextOffset,100);
  assert.deepEqual(e.calls.find(c=>c.kind==='list-range'),{kind:'list-range',start:0,end:99});
  assert.equal(e.calls.find(c=>c.kind==='list-select').options.count,'exact');
  assert.deepEqual(e.calls.filter(c=>c.kind==='list-order').map(c=>c.column),['updated_at','id']);
  assert(e.calls.filter(c=>c.kind==='list-order').every(c=>c.options.ascending===false));
  const second=await (await e.call({mode:'list',limit:100,offset:first.nextOffset},{Authorization:'Bearer staff'})).json();
  assert.equal(second.data.length,9);assert.equal(second.total,109);assert.equal(second.hasMore,false);assert.equal(second.nextOffset,null);
  assert.equal(new Set([...first.data,...second.data].map(row=>row.id)).size,109);
  for(const offset of [-1,1.5,'not-a-number'])assert.equal((await e.call({mode:'list',offset},{Authorization:'Bearer staff'})).status,400);
  for(const limit of [0,201,Infinity])assert.equal((await e.call({mode:'list',limit},{Authorization:'Bearer staff'})).status,400);
});
test('a missing Google connection preserves the durable queue and reports setup required',async()=>{
  const e=endpoint({missing:['Google credential']});
  const result=await e.process();
  assert.equal(result.ok,false);assert.equal(result.connected,false);assert.equal(result.queued,true);
  assert.deepEqual(e.calls,[]);
});
const job={id:1,sheet_row:2,record_key:'proposal:P1',project_id:'project-1',proposal_id:'P1',pdf_storage_path:'proposals/P1.pdf',claim_token:'claim-1',version:3};
test('worker reserves a durable file ID before upload, writes its stable link, and completes only its lease/version',async()=>{
  const e=endpoint({jobs:[{...job}]});const result=await e.process();
  assert.equal(result.synced,1);
  const reserve=e.calls.findIndex(c=>c.name==='reserve_monitoring_drive_file'),upload=e.calls.findIndex(c=>c.kind==='drive');
  assert(reserve>=0&&reserve<upload);
  assert.equal(e.calls.find(c=>c.kind==='sheet').row.drive_file_url,'https://drive.google.com/file/d/reserved-1/view');
  const finish=e.calls.find(c=>c.name==='finish_client_monitoring').args;
  assert.equal(finish.p_claim_token,job.claim_token);assert.equal(finish.p_version,3);assert.equal(finish.p_error,null);
});
test('foreign PDF paths and Google failures stay queued; retries cannot invoke an email provider',async()=>{
  for(const options of [{jobs:[{...job,pdf_storage_path:'proposals/foreign.pdf'}]},{jobs:[{...job}],driveFailure:true}]){
    const e=endpoint(options);const result=await e.process();
    assert.equal(result.failed,1);assert.equal(result.queued,true);
    assert(e.calls.find(c=>c.name==='finish_client_monitoring').args.p_error_code);
    if(options.jobs[0].pdf_storage_path.includes('foreign'))assert(!e.calls.some(c=>c.kind==='download'||c.kind==='drive'));
    assert(!e.calls.some(c=>/email/.test(c.name||c.kind)));
  }
});

test('older proposals without stored PDFs remain visible in Sheets and queued without a fabricated archive',async()=>{
  const e=endpoint({jobs:[{...job,pdf_storage_path:null}]});
  const result=await e.process();
  assert.equal(result.failed,1); assert.equal(result.synced,0); assert.equal(result.queued,true);
  const row=e.calls.find(c=>c.kind==='sheet').row;
  assert.equal(row.record_key,job.record_key); assert.equal(row.drive_file_url,null);
  const values=helper(()=>{}).monitoringValues(row,'2026-10-23T00:00:00Z');
  assert.equal(values[18],'PDF pending');
  assert.equal(e.calls.find(c=>c.name==='finish_client_monitoring').args.p_error_code,'PDF_PENDING');
  assert(!e.calls.some(c=>c.kind==='download'||c.kind==='drive'||/email/.test(c.name||c.kind)));
});
test('browser monitoring carries project ownership, saves survive monitor failure, and staff modes omit project tokens',async()=>{
  const calls=[],window={STECSupabaseConfigured:true,STECSupabase:{rpc:async()=>({data:true}),functions:{invoke:async(name,{body})=>{calls.push({name,body});return {error:new Error('offline')};}}}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'data-service.js'),'utf8'),{window,console});
  assert.equal(await window.DataService.saveProgress('own-token',{customer:{name:'Client'}}),true);
  await new Promise(resolve=>setImmediate(resolve));
  assert(calls.some(c=>c.body.mode==='sync'&&c.body.access_token==='own-token'));
  const count=calls.length;await window.DataService.syncProjectMonitoring();assert.equal(calls.length,count);
  await window.DataService.monitoringStatus();
  assert.equal(calls.at(-1).body.access_token,undefined);
  await window.DataService.adminListMonitoring(50,100);
  assert.equal(calls.at(-1).body.limit,50);assert.equal(calls.at(-1).body.offset,100);
});

test('Drive names start with sanitized client and retain the unique proposal number',()=>{
 const h=helper(()=>{});
 assert.equal(h.proposalDriveFilename({client_name:'Juan Dela Cruz',proposal_number:'SPG-2026-0072'}),'Juan Dela Cruz - STEC-SPG-2026-0072.pdf');
 assert.equal(h.proposalDriveFilename({client_name:' ../Ana/Marie\\\\Test:?',proposal_number:'SPG-2026-0073'}),'Ana Marie Test - STEC-SPG-2026-0073.pdf');
 assert.equal(h.proposalDriveFilename({client_name:'',proposal_number:'SPG-2026-0074'}),'Client - STEC-SPG-2026-0074.pdf');
});
