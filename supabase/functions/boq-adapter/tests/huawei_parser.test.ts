import { assert, assertEquals } from './assert.ts';
import { HUAWEI_GRID_TIED_BOQ, HUAWEI_HYBRID_BOQ, HUAWEI_SIZING } from './fixtures.ts';
import { parseHuaweiWorkbook } from '../parsers/huawei.ts';

function parseHybridOnly(systemKw: 3 | 6 | 10 = 3) {
  return parseHuaweiWorkbook({
    workbookId: 'huawei-test-workbook', sizing: HUAWEI_SIZING,
    hybridBoq: HUAWEI_HYBRID_BOQ, gridTiedBoq: null,
    currentBoqScope: { systemKw, systemType: 'hybrid' },
  });
}

Deno.test('Huawei 3 kW Hybrid — itemized quantities and unit costs read directly from the BOQ tab (no fixed-target/residual model)', () => {
  const { lines } = parseHybridOnly(3);
  const tier3 = lines.filter((l) => l.systemKw === 3 && l.systemType === 'hybrid');

  const inverter = tier3.find((l) => l.equipmentRole === 'hybrid_inverter')!;
  assert(inverter, 'expected an inverter line at 3 kW');
  assertEquals(inverter.quantity, 2); // live BOQ value — deliberately not "corrected" to SIZING's 1
  assertEquals(inverter.unitCostMaterial, 35477.32);
  assertEquals(inverter.profitRate, 0.35);

  const controller = tier3.find((l) => l.equipmentRole === 'controller')!;
  assertEquals(controller.quantity, 1);
  const battery = tier3.find((l) => l.equipmentRole === 'battery')!;
  assertEquals(battery.quantity, 1);
  const smartguard = tier3.find((l) => l.equipmentRole === 'smartguard')!;
  assertEquals(smartguard.quantity, 1);
  assertEquals(smartguard.isHybridOnly, true);
  const backup = tier3.find((l) => l.equipmentRole === 'backup')!;
  assertEquals(backup.quantity, 1);
  assertEquals(backup.isHybridOnly, true);
  const panel = tier3.find((l) => l.equipmentRole === 'panel')!;
  assertEquals(panel.quantity, 5);
});

Deno.test('Huawei 6 kW Hybrid — battery quantity steps up (LUNA2000-5-E0 qty 3), inverter qty steps to 2', () => {
  const { lines } = parseHybridOnly(6);
  const tier6 = lines.filter((l) => l.systemKw === 6 && l.systemType === 'hybrid');
  assertEquals(tier6.find((l) => l.equipmentRole === 'battery')!.quantity, 3);
  assertEquals(tier6.find((l) => l.equipmentRole === 'hybrid_inverter')!.quantity, 2);
  assertEquals(tier6.find((l) => l.equipmentRole === 'panel')!.quantity, 10);
});

Deno.test('Huawei 10 kW Hybrid — inverter qty steps to 3, panel qty 16', () => {
  const { lines } = parseHybridOnly(10);
  const tier10 = lines.filter((l) => l.systemKw === 10 && l.systemType === 'hybrid');
  assertEquals(tier10.find((l) => l.equipmentRole === 'hybrid_inverter')!.quantity, 3);
  assertEquals(tier10.find((l) => l.equipmentRole === 'battery')!.quantity, 3);
  assertEquals(tier10.find((l) => l.equipmentRole === 'panel')!.quantity, 16);
});

Deno.test('Huawei Grid-Tied lines are parsed but always flagged needsEngineerConfirmation, and raise a critical unresolved_model_mapping issue per tier', () => {
  const { lines, issues } = parseHuaweiWorkbook({
    workbookId: 'huawei-test-workbook', sizing: HUAWEI_SIZING, hybridBoq: HUAWEI_HYBRID_BOQ, gridTiedBoq: HUAWEI_GRID_TIED_BOQ,
    currentBoqScope: { systemKw: 3, systemType: 'hybrid' },
  });
  const gridLines = lines.filter((l) => l.systemType === 'ongrid');
  assert(gridLines.length > 0, 'expected Grid-Tied lines to be parsed, not dropped');
  for (const l of gridLines) assert(l.needsEngineerConfirmation, `Grid-Tied line "${l.description}" (${l.systemKw} kW) must be needsEngineerConfirmation=true`);

  const inverterLine = gridLines.find((l) => l.equipmentRole === 'grid_inverter')!;
  assert(inverterLine, 'expected the Grid-Tied inverter to be classified as grid_inverter via systemType context');

  const unresolved = issues.filter((i) => i.issueType === 'unresolved_model_mapping' && i.severity === 'critical');
  assert(unresolved.length >= 1, 'expected at least one critical unresolved_model_mapping issue for Grid-Tied');
});

Deno.test('Huawei parser never applies profit at parse time and stores no VAT field', () => {
  const { lines } = parseHybridOnly();
  for (const l of lines) {
    assertEquals(l.extendedMaterial, l.quantity * l.unitCostMaterial);
    assertEquals(l.profitRate, 0.35);
    assert(!('vat' in l) && !('vatRate' in l));
  }
});

Deno.test('Huawei parser tags every line systemFamily "huawei"', () => {
  const { lines } = parseHybridOnly();
  assert(lines.length > 0);
  for (const l of lines) assertEquals(l.systemFamily, 'huawei');
});
