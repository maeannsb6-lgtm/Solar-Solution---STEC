const assert = require('node:assert/strict');
const runtime = require('../approved-boq-runtime.js');

const sections = ['A1', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function rows(family, kw, version, inverterQty) {
  return sections.map((section, index) => ({
    active: true, system_family: family, system_kw: kw, system_type: 'hybrid',
    section, item_code: `${family}-${kw}-${section}`, description: `${family} ${kw} ${section}`,
    quantity: section === 'H' && family === 'huawei' ? inverterQty : 1,
    unit: 'unit', unit_cost_material: 100 + index, unit_cost_labor: 10,
    profit_rate: 0.35, extended_material: null, extended_labor: null,
    equipment_role: section === 'H' ? 'hybrid_inverter' : null,
    source_workbook_id: `${family}-fixture-workbook`, source_tab: 'BOQ',
    source_cell_or_range: `${section}!A1`, config_version: version,
    updated_at: `2026-09-28T00:00:0${index}.000Z`,
  }));
}

const scopes = [['standard', 3], ['standard', 6], ['standard', 10], ['huawei', 3], ['huawei', 6], ['huawei', 10]];
const all = scopes.flatMap(([family, kw]) => rows(family, kw, `${family}-v1`, family === 'huawei' ? 2 : 1));
for (const [family, kw] of scopes) {
  const snapshot = runtime.getScope(all, family, kw, 'hybrid');
  assert(snapshot, `${family} ${kw} kW should form a complete local snapshot`);
  assert.equal(snapshot.versions.length, 1);
  assert.equal(runtime.buildSections(snapshot).length, 8);
  assert.equal(runtime.freezeRows(snapshot).length, 8);
}

const standard = runtime.getScope(all, 'standard', 6, 'hybrid');
const huawei = runtime.getScope(all, 'huawei', 10, 'hybrid');
const frozenStandard = runtime.freezeRows(standard);
const frozenHuawei = runtime.freezeRows(huawei);
frozenStandard[0].description = 'edited Standard option';
assert.notEqual(frozenStandard[0].description, frozenHuawei[0].description);
assert.equal(frozenHuawei[0].systemFamily, 'huawei');

const versionB = rows('standard', 6, 'standard-v2', 1);
const reopened = runtime.getScope([...versionB, ...rows('huawei', 10, 'huawei-v1', 2)], 'standard', 6, 'hybrid');
assert.equal(reopened.versions[0], 'standard-v2');
assert.equal(frozenStandard[0].configVersion, 'standard-v1');

const disagreement = rows('huawei', 3, 'huawei-v1', 2);
assert.notEqual(disagreement.find(row => row.section === 'H').quantity, 1);
assert.equal(runtime.getScope(disagreement, 'huawei', 3, 'hybrid').rows.find(row => row.section === 'H').quantity, 2);

console.log('local BOQ snapshot, two-option, sheet-change freeze, and Huawei disagreement guards passed');
