import { assert, assertEquals } from './assert.ts';
import { HUAWEI_HYBRID_BOQ, HUAWEI_SIZING, STANDARD_BOQ, STANDARD_INVERTER_FORMULA, STANDARD_QUOTATION, STANDARD_SIZING } from './fixtures.ts';
import { parseHuaweiSizingTable, parseHuaweiWorkbook } from '../parsers/huawei.ts';
import { parseStandardSizingTable, parseStandardWorkbook } from '../parsers/standard.ts';
import {
  detectDuplicateLogicalItems,
  detectInvalidQuantity,
  detectMissingUnitCost,
  detectSourceDisagreements,
  detectUnknownEquipment,
  runCommonValidation,
} from '../validation.ts';
import type { NormalizedLine } from '../types.ts';

function baseLine(overrides: Partial<NormalizedLine>): NormalizedLine {
  return {
    systemFamily: 'huawei', systemKw: 3, systemType: 'hybrid', section: 'H', itemCode: 'x', description: 'x',
    quantity: 1, unit: 'pc', unitCostMaterial: 100, unitCostLabor: 0, profitRate: 0.35,
    extendedMaterial: 100, extendedLabor: 0, equipmentRole: null, isHybridOnly: false,
    sourceWorkbookId: 'wb', sourceTab: 'BOQ', sourceCellOrRange: 'BOQ!A1', sourceFormula: null,
    sourceEffectiveValue: null, needsEngineerConfirmation: false,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// The confirmed Huawei SIZING-vs-BOQ disagreement (Phase 1 required test).
// ---------------------------------------------------------------------------
Deno.test('SOURCE_DISAGREEMENT: Huawei Hybrid 3 kW SIZING qty 1 vs live BOQ qty 2 is surfaced, not silently resolved', () => {
  const { lines } = parseHuaweiWorkbook({ workbookId: 'wb', sizing: HUAWEI_SIZING, hybridBoq: HUAWEI_HYBRID_BOQ, gridTiedBoq: null, currentBoqScope: { systemKw: 3, systemType: 'hybrid' } });
  const sizing = parseHuaweiSizingTable(HUAWEI_SIZING);
  const issues = detectSourceDisagreements(sizing, lines);

  const disagreement = issues.find((i) => i.systemKw === 3 && i.systemType === 'hybrid' && i.equipmentRole === 'hybrid_inverter');
  assert(disagreement, 'expected a source_disagreement issue for the 3 kW Hybrid inverter');
  assertEquals(disagreement!.issueType, 'source_disagreement');
  assertEquals(disagreement!.severity, 'critical');
  assertEquals((disagreement!.sizingValue as { quantity: number }).quantity, 1);
  assertEquals((disagreement!.boqValue as { quantity: number }).quantity, 2);

  // 6 kW and 10 kW agree in this fixture (both sources say 2 and 3 respectively) — must NOT
  // produce a disagreement, proving the check is comparing actual values, not just firing always.
  assert(!issues.some((i) => i.systemKw === 6 && i.equipmentRole === 'hybrid_inverter'));
  assert(!issues.some((i) => i.systemKw === 10 && i.equipmentRole === 'hybrid_inverter'));
});

Deno.test('detectMissingUnitCost flags a priced-at-zero line with positive quantity, ignores a correctly zero-quantity line', () => {
  const unpriced = baseLine({ quantity: 2, unitCostMaterial: 0, unitCostLabor: 0 });
  const priced = baseLine({ quantity: 2, unitCostMaterial: 50 });
  const zeroQty = baseLine({ quantity: 0, unitCostMaterial: 0 });
  const issues = detectMissingUnitCost([unpriced, priced, zeroQty]);
  assertEquals(issues.length, 1);
  assertEquals(issues[0].severity, 'critical');
});

Deno.test('detectInvalidQuantity flags negative and non-finite quantities', () => {
  const negative = baseLine({ quantity: -1 });
  const nan = baseLine({ quantity: NaN });
  const ok = baseLine({ quantity: 3 });
  const issues = detectInvalidQuantity([negative, nan, ok]);
  assertEquals(issues.length, 2);
});

Deno.test('detectDuplicateLogicalItems flags a repeated (family, kw, systemType, section, itemCode) tuple', () => {
  const a = baseLine({ itemCode: 'dup-item', sourceCellOrRange: 'BOQ!A5' });
  const b = baseLine({ itemCode: 'dup-item', sourceCellOrRange: 'BOQ!A9' });
  const c = baseLine({ itemCode: 'unique-item' });
  const issues = detectDuplicateLogicalItems([a, b, c]);
  assertEquals(issues.length, 1);
  assertEquals(issues[0].issueType, 'duplicate_logical_item');
});

Deno.test('detectUnknownEquipment only flags unrecognised roles inside Section H', () => {
  const unknownInH = baseLine({ section: 'H', equipmentRole: 'mystery_widget' });
  const knownInH = baseLine({ section: 'H', equipmentRole: 'panel' });
  const unknownOutsideH = baseLine({ section: 'B', equipmentRole: 'mystery_widget' });
  const issues = detectUnknownEquipment([unknownInH, knownInH, unknownOutsideH], ['panel', 'battery']);
  assertEquals(issues.length, 1);
  assertEquals(issues[0].equipmentRole, 'mystery_widget');
});

// ---------------------------------------------------------------------------
// Standard/Huawei isolation.
// ---------------------------------------------------------------------------
Deno.test('Standard and Huawei parses never cross-contaminate: identical section/itemCode stays family-scoped', () => {
  const standard = parseStandardWorkbook({
    workbookId: 'standard-wb', sizing: STANDARD_SIZING, boq: STANDARD_BOQ, quotation: STANDARD_QUOTATION,
    inverterModelFormula: STANDARD_INVERTER_FORMULA,
    currentBoqScope: { systemKw: 3, systemType: 'hybrid' },
  });
  const huawei = parseHuaweiWorkbook({ workbookId: 'huawei-wb', sizing: HUAWEI_SIZING, hybridBoq: HUAWEI_HYBRID_BOQ, gridTiedBoq: null, currentBoqScope: { systemKw: 3, systemType: 'hybrid' } });

  assert(standard.lines.every((l) => l.systemFamily === 'standard'));
  assert(huawei.lines.every((l) => l.systemFamily === 'huawei'));

  // Both families legitimately have a Section H "panel" line — the point of family isolation is
  // that a (systemKw, systemType, section, itemCode) collision across families must still be
  // resolvable to the right workbook via systemFamily, never merged.
  const standardPanel3 = standard.lines.find((l) => l.section === 'H' && l.equipmentRole === 'panel' && l.systemKw === 3)!;
  const huaweiPanel3 = huawei.lines.find((l) => l.section === 'H' && l.equipmentRole === 'panel' && l.systemKw === 3)!;
  assert(standardPanel3 && huaweiPanel3, 'expected both families to independently resolve a 3 kW panel line');
  assertEquals(standardPanel3.systemFamily, 'standard');
  assertEquals(huaweiPanel3.systemFamily, 'huawei');
  assertEquals(standardPanel3.sourceWorkbookId, 'standard-wb');
  assertEquals(huaweiPanel3.sourceWorkbookId, 'huawei-wb');
});

Deno.test('runCommonValidation on a clean Huawei parse still surfaces the known inverter disagreement, and nothing else spurious', () => {
  const { lines } = parseHuaweiWorkbook({ workbookId: 'wb', sizing: HUAWEI_SIZING, hybridBoq: HUAWEI_HYBRID_BOQ, gridTiedBoq: null, currentBoqScope: { systemKw: 3, systemType: 'hybrid' } });
  const sizing = parseHuaweiSizingTable(HUAWEI_SIZING);
  const knownRoles = ['panel', 'hybrid_inverter', 'grid_inverter', 'battery', 'controller', 'backup', 'smartguard'];
  const issues = runCommonValidation(lines, sizing, knownRoles);
  const disagreements = issues.filter((i) => i.issueType === 'source_disagreement');
  assertEquals(disagreements.length, 1, 'expected exactly the one confirmed 3 kW inverter disagreement');
  const missingPrice = issues.filter((i) => i.issueType === 'missing_unit_cost');
  assertEquals(missingPrice.length, 0, 'every fixture line is priced — no missing_unit_cost expected');
});
