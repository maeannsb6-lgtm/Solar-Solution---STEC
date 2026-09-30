const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const runtime = require('../approved-boq-runtime.js');
const { automaticScopes } = require('../supabase/functions/boq-adapter/automatic.ts');
const html = fs.readFileSync(path.join(__dirname, '../app.html'), 'utf8');
const code = html.match(/<script type="text\/x-dc" data-dc-script>([\s\S]*?)<\/script>/)[1];
class DCLogic {
  setState(update, done) { this.state = { ...this.state, ...(typeof update === 'function' ? update(this.state) : update) }; if (done) done(); }
}
const context = { DCLogic, window: { ApprovedBoqRuntime: runtime }, console, setTimeout, clearTimeout };
vm.createContext(context);
vm.runInContext(code + '\nglobalThis.App = Component;', context);
function fixture(family, kw = 6, criticalLoads = false) {
  return ['A1', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].flatMap(section =>
    (section === 'H' ? ['panel', 'hybrid_inverter', 'battery'] : [null]).map((role, i) => ({
      active: true, system_family: family, system_kw: kw, system_type: 'hybrid', critical_loads: criticalLoads,
      section, item_code: role || section, description: role || section,
      quantity: role === 'panel' ? 10 : 1, unit: 'pc', unit_cost_material: 100 + i,
      unit_cost_labor: 10, extended_material: (role === 'panel' ? 10 : 1) * (100 + i),
      extended_labor: (role === 'panel' ? 10 : 1) * 10, profit_rate: 0.35,
      equipment_role: role, source_workbook_id: family + '-workbook', source_tab: 'BOQ',
      config_version: family + '-v1', updated_at: '2026-09-29T01:00:00Z', needs_engineer_confirmation: false,
    })));
}
function normalize(r) {
  return { systemFamily: r.system_family, systemKw: r.system_kw, systemType: r.system_type,
    criticalLoads: Boolean(r.critical_loads),
    section: r.section, itemCode: r.item_code, equipmentRole: r.equipment_role, quantity: r.quantity,
    unitCostMaterial: r.unit_cost_material, unitCostLabor: r.unit_cost_labor, profitRate: r.profit_rate,
    extendedMaterial: r.extended_material, extendedLabor: r.extended_labor, needsEngineerConfirmation: false };
}
async function main() {
  for (const family of ['standard', 'huawei']) {
    const rows = fixture(family);
    assert.equal(automaticScopes(rows.map(normalize), []).availableScopes[0], '6:hybrid:no');
    assert.equal(automaticScopes(rows.filter(r => r.section !== 'F').map(normalize), []).lines.length, 0);
    assert.equal(automaticScopes(rows.map(normalize), [{ systemFamily: family, systemKw: null, systemType: null, severity: 'critical' }]).lines.length, 0);
    assert.equal(automaticScopes(rows.map(r => ({ ...normalize(r), unitCostMaterial: NaN })), []).lines.length, 0);
    assert.equal(automaticScopes([...rows, rows[0]].map(normalize), []).lines.length, 0);
    const app = new context.App({});
    app.state.approvedBoqLines = rows;
    app.state.boqSources = { [family]: { ok: true, spreadsheetId: family + '-workbook', checkedAt: '2026-09-29T01:00:00Z' } };
    const cfg = { ...app.emptyAltConfig(), equipmentPackage: family === 'huawei' ? 'huawei' : 'classic' };
    const boq = app.buildBoq(6, 'hybrid', 6, app.state, null, cfg);
    const expected = rows.reduce((sum, r) => sum + runtime.lineTotal(r), 0);
    assert.equal(boq.finalProposalPrice, Math.round(expected * 100) / 100, family + ' must use sheet totals');
    assert.equal(app.validateAlternative('hybrid', 6, 6, cfg, boq, app.state).hasBlocking, false);
    const increased = app.buildBoq(6, 'hybrid', 6, app.state, 2, cfg);
    assert(increased.finalProposalPrice > boq.finalProposalPrice);
    const customCfg = { ...cfg, mode: 'custom', panels: [{ id: 'custom-panel', model: 'New panel', qty: 10, unitPrice: 150 }], inverters: [], batteries: [] };
    const customized = app.buildBoq(6, 'hybrid', 6, app.state, null, customCfg);
    assert.equal(customized.finalProposalPrice, Math.round((expected + 10 * 50 * 1.35) * 100) / 100);
    app.state.optionDraft = { systemType: 'hybrid', capacity: 6, equipmentPackage: cfg.equipmentPackage };
    app.state.selectedCapacities = [6]; app.state.selectedFinance = 'hybrid';
    app.state.altConfigs = { 'hybrid_6': cfg, 'hybrid-6': cfg };
    // Use the application's canonical draft key.
    app.state.altConfigs[app.altKey('hybrid', 6)] = cfg;
    app.state.optionEditorOpen = true; app.state.optionEditorStep = 4;
    const view = app.renderVals();
    assert.equal(view.activeAltEngineeringBoqStatus, '✓ Automatically approved');
    assert(view.activeAltSourceUrl.includes(family + '-workbook'));
    await app.saveCurrentOption();
    assert.equal(app.state.configuredOptions.length, 1, app.state.capacitySelectionNotice);
    assert.equal(app.state.savedAlternatives.length, 1);
    let persisted;
    context.window.DataService = { isConfigured: () => true, saveProposalAlternatives: async (_, rows) => { persisted = rows; return true; } };
    app.state.supabaseAccessToken = 'test-only-token';
    app.pushSavedAlternatives();
    assert.equal(persisted[0].systemFamily, family);
    assert.equal(persisted[0].boqSnapshotVersion, family + '-v1');
    assert.equal(persisted[0].boqLines.length, rows.length);
    app.saveProposalSelection();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(app.state.savedSelectionSyncState, 'synced');
    assert.match(app.state.savedSelectionNotice, /updated just now/i);
    delete context.window.DataService;
    // Saving returns to the System Configuration overview so the client can compare or edit
    // options before continuing; it no longer jumps directly to a separate review screen.
    assert.equal(app.state.activeStep, 'configuration');
    const frozen = JSON.stringify(app.state.savedAlternatives);
    app.state.approvedBoqLines = [];
    assert.equal(app.validateSavedSelection(app.state).ok, true, 'saved prices survive a sync outage');
    assert.equal(JSON.stringify(app.state.savedAlternatives), frozen);
    app.state.approvedBoqLines = rows.map(r => ({ ...r, config_version: family + '-v2', extended_material: r.extended_material * 2 }));
    assert.equal(JSON.stringify(app.state.savedAlternatives), frozen);
    assert.equal(app.validateSavedSelection(app.state).ok, true);
    app.renderVals();
  }
  const standard = new context.App({});
  const noRows = fixture('standard').map(r => ({ ...r, config_version: 'standard-no' }));
  const yesRows = fixture('standard', 6, true).map(r => ({ ...r, config_version: 'standard-yes',
    extended_material: r.section === 'F' ? r.extended_material + 500 : r.extended_material }));
  standard.state.approvedBoqLines = [...noRows, ...yesRows];
  const noCfg = { ...standard.emptyAltConfig(), criticalLoads: false };
  const yesCfg = { ...standard.emptyAltConfig(), criticalLoads: true };
  const noPrice = standard.buildBoq(6, 'hybrid', 6, standard.state, null, noCfg).finalProposalPrice;
  const yesPrice = standard.buildBoq(6, 'hybrid', 6, standard.state, null, yesCfg).finalProposalPrice;
  assert.notEqual(yesPrice, noPrice, 'approved YES and NO snapshots must select different BOQ totals');

  standard.state.approvedBoqLines = [];
  for (const systemType of ['hybrid', 'ongrid']) {
    const fallbackNo = standard.buildBoq(6, systemType, 6, standard.state, null, noCfg).finalProposalPrice;
    const fallbackYes = standard.buildBoq(6, systemType, 6, standard.state, null, yesCfg).finalProposalPrice;
    assert.equal(Math.round((fallbackYes - fallbackNo) * 100) / 100, 13500,
      `Standard ${systemType} must use the existing Critical Loads Installation BOQ line`);
  }
  standard.state.optionEditorStep = 1;
  standard.state.optionDraft = { systemType: 'hybrid', capacity: null, equipmentPackage: 'classic', criticalLoads: null };
  standard.optionEditorNext();
  assert.equal(standard.state.optionEditorStep, 1);
  assert.match(standard.state.capacitySelectionNotice, /Critical Loads/);
  standard.selectDraftCriticalLoads(true);
  standard.optionEditorNext();
  assert.equal(standard.state.optionEditorStep, 2, 'Standard requires an explicit Yes/No choice');
  console.log('Automatic approval, Critical Loads YES/NO pricing, real sheet totals, invalid-data rejection, save/continue and frozen proposals passed.');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
