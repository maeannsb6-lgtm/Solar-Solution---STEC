const assert = require('node:assert/strict');
const runtime = require('../approved-boq-runtime.js');
const sections = ['A1', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const fixture = (family, kw, type, unconfirmed = false) => sections.flatMap((section, index) => {
  const base = { active: true, system_family: family, system_kw: kw, system_type: type, section,
    item_code: section.toLowerCase(), description: section + ' item', quantity: 1, unit: 'pc',
    unit_cost_material: 100 + index, unit_cost_labor: 0, extended_material: 100 + index,
    extended_labor: 0, profit_rate: 0.35, config_version: 'v1',
    updated_at: '2026-09-21T00:00:00Z', needs_engineer_confirmation: false };
  if (section !== 'H') return [base];
  return [
    { ...base, item_code: 'panel', equipment_role: 'panel', description: 'Panel', quantity: kw === 3 ? 5 : kw === 6 ? 10 : 16 },
    { ...base, item_code: type === 'hybrid' ? 'hybrid_inverter' : 'grid_inverter', equipment_role: type === 'hybrid' ? 'hybrid_inverter' : 'grid_inverter', description: 'Engineer-confirmed inverter', needs_engineer_confirmation: unconfirmed },
    ...(type === 'hybrid' ? [{ ...base, item_code: 'battery', equipment_role: 'battery', description: 'Battery' }] : []),
  ];
});
for (const family of ['standard', 'huawei']) for (const type of ['hybrid', 'ongrid']) for (const kw of [3, 6, 10]) {
  const snapshot = runtime.getScope(fixture(family, kw, type), family, kw, type);
  assert(snapshot, `${family} ${kw} kW ${type} should resolve`);
  assert.deepEqual(snapshot.versions, ['v1']);
  assert(runtime.getComponents(snapshot));
  const built = runtime.buildSections(snapshot);
  assert.equal(built.length, 8);
  assert(runtime.freezeRows(snapshot).every(row => row.configVersion === 'v1'));
  assert(!JSON.stringify(built).toLowerCase().includes('vat'));
  assert(!JSON.stringify(built).toLowerCase().includes('residual'));
}
assert.equal(runtime.lineTotal({ quantity: 2, unit_cost_material: 100, unit_cost_labor: 0, extended_material: 200, extended_labor: 0, profit_rate: 0.35 }), 270);
assert.equal(runtime.getScope(fixture('huawei', 3, 'ongrid', true), 'huawei', 3, 'ongrid'), null);
assert.equal(runtime.getScope(fixture('standard', 3, 'hybrid').filter(row => row.section !== 'F'), 'standard', 3, 'hybrid'), null);
assert.equal(runtime.getScope(fixture('standard', 3, 'hybrid').map((row, i) => ({ ...row, config_version: i ? 'v1' : 'v2' })), 'standard', 3, 'hybrid'), null);
assert.equal(runtime.getScope([...fixture('standard', 6, 'hybrid'), ...fixture('huawei', 10, 'hybrid')], 'standard', 10, 'hybrid'), null);
const twoOptionRows = [
  ...fixture('standard', 6, 'hybrid').map(row => ({ ...row, config_version: 'standard-v6' })),
  ...fixture('huawei', 10, 'hybrid').map(row => ({ ...row, config_version: 'huawei-v10' })),
];
const standardSix = runtime.getScope(twoOptionRows, 'standard', 6, 'hybrid');
const huaweiTen = runtime.getScope(twoOptionRows, 'huawei', 10, 'hybrid');
assert(standardSix && huaweiTen, 'two-option Standard 6 / Huawei 10 scopes should resolve independently');
const frozenStandardSix = runtime.freezeRows(standardSix);
const frozenHuaweiTen = runtime.freezeRows(huaweiTen);
assert(frozenStandardSix.every(row => row.systemFamily === 'standard' && row.systemKw === 6));
assert(frozenHuaweiTen.every(row => row.systemFamily === 'huawei' && row.systemKw === 10));
frozenStandardSix[0].description = 'mutated option one';
assert.notEqual(frozenHuaweiTen[0].description, 'mutated option one', 'one frozen option must not mutate the other');
console.log('approved BOQ runtime: 12/12 scopes passed');
