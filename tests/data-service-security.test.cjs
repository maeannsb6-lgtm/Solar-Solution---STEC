const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { automaticScopes } = require('../supabase/functions/boq-adapter/automatic.ts');
function load(client) {
  const window = { STECSupabaseConfigured: true, STECSupabase: client };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../data-service.js'), 'utf8'), { window, console });
  return window.DataService;
}
function scope(criticalLoads) {
  const lines = ['A1','B','C','D','E','F','G','H'].flatMap(section =>
    (section === 'H' ? ['panel','hybrid_inverter','battery'] : [null]).map((equipmentRole, i) => ({
      systemFamily: 'standard', systemKw: 6, systemType: 'hybrid', criticalLoads, section,
      itemCode: equipmentRole || section, equipmentRole, quantity: 1, unitCostMaterial: 100,
      unitCostLabor: 10, profitRate: 0.35, extendedMaterial: 100, extendedLabor: 10,
      needsEngineerConfirmation: false
    })));
  return automaticScopes(lines, []).availableScopes;
}
test('service accepts actual adapter YES/NO keys and rejects stale/unapproved scopes', async () => {
  const rows = [false, true].map(critical_loads => ({
    system_family:'standard', system_kw:6, system_type:'hybrid', critical_loads, config_version:'v2'
  }));
  rows.push({ ...rows[0], config_version:'v1' }, { ...rows[0], system_kw:10 },
    { ...rows[0], system_family:'huawei' });
  let calls = 0;
  const service = load({
    functions: { invoke: async (_, { body }) => {
      calls++;
      return { data: body.source === 'standard'
        ? { ok:true, versionId:'v2', availableScopes:[...scope(false), ...scope(true)] }
        : { ok:false } };
    }},
    from: () => ({ select: () => ({ eq: async () => ({ data: rows }) }) })
  });
  const [a,b] = await Promise.all([service.syncBoqPricing(), service.syncBoqPricing()]);
  assert.equal(calls, 2, 'concurrent refreshes must share the two source requests');
  assert.equal(a.rows.length, 2);
  assert.equal(b.rows.length, 2);
  assert.deepEqual(Array.from(a.rows, r => r.critical_loads), [false,true]);
});
test('malformed scope response fails closed instead of throwing', async () => {
  const service = load({
    functions: { invoke: async () => ({ data:{ok:true,versionId:'v2'} }) },
    from: () => ({ select: () => ({ eq: async () => ({ data:[{
      system_family:'standard',config_version:'v2',system_kw:6,system_type:'hybrid'
    }] }) }) })
  });
  assert.equal((await service.syncBoqPricing()).rows.length, 0);
});
test('email requires the current project token and preserves structured errors', async () => {
  let invocation;
  const service = load({ functions: { invoke: async (name, args) => {
    invocation = {name,...args};
    return { error:{ context: new Response(JSON.stringify({message:'Not authorized for this proposal.'}),{status:403}) } };
  }}});
  assert.equal((await service.sendProposalEmail('P1','client@example.test')).ok, false);
  assert.equal(invocation, undefined);
  const result = await service.sendProposalEmail('P1','client@example.test','test-project-token');
  assert.equal(invocation.body.access_token,'test-project-token');
  assert.equal(result.message,'Not authorized for this proposal.');
});
test('email automatic calls preserve the three-argument body; only explicit manual options request resend',async()=>{
  const calls=[];
  const service=load({functions:{invoke:async(name,args)=>{calls.push({name,...args});return {data:{ok:false}};}}});
  await service.sendProposalEmail('P1','client@example.test','test-project-token');
  assert.equal(calls.at(-1).body.resend,undefined);
  await service.sendProposalEmail('P1','client@example.test','test-project-token',{resend:true});
  assert.equal(calls.at(-1).body.resend,true);
  await service.sendProposalEmail('P1','client@example.test','test-project-token',{resend:false});
  assert.equal(calls.at(-1).body.resend,undefined);
});
