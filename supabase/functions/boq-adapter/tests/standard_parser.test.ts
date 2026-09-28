import { assert, assertEquals } from './assert.ts';
import { STANDARD_BOQ, STANDARD_INVERTER_FORMULA, STANDARD_QUOTATION, STANDARD_SIZING } from './fixtures.ts';
import { parseStandardWorkbook, STANDARD_CONFIRMED_HYBRID } from '../parsers/standard.ts';

function parse(systemKw: 3 | 6 | 10 = 3) {
  return parseStandardWorkbook({
    workbookId: 'standard-test-workbook',
    sizing: STANDARD_SIZING,
    boq: STANDARD_BOQ,
    quotation: STANDARD_QUOTATION,
    inverterModelFormula: STANDARD_INVERTER_FORMULA,
    currentBoqScope: { systemKw, systemType: 'hybrid' },
  });
}

Deno.test('Standard 3 kW Hybrid — Major Components come from the authoritative BOQ tab', () => {
  const { lines } = parse();
  const majorComponents = lines.filter((l) => l.systemKw === 3 && l.systemType === 'hybrid' && l.section === 'H');

  const panel = majorComponents.find((l) => l.equipmentRole === 'panel')!;
  assert(panel, 'expected a panel line');
  assertEquals(panel.quantity, STANDARD_CONFIRMED_HYBRID.panelCount[3]);
  assertEquals(panel.unitCostMaterial, 6000);

  const inverter = majorComponents.find((l) => l.equipmentRole === 'hybrid_inverter')!;
  assert(inverter, 'expected an inverter line');
  assertEquals(inverter.description, STANDARD_CONFIRMED_HYBRID.inverterModel[3]);
  assertEquals(inverter.quantity, 1);
  assertEquals(inverter.unitCostMaterial, 41000);
  assertEquals(inverter.sourceTab, 'BOQ');
  assertEquals(inverter.sourceFormula, null);

  const battery = majorComponents.find((l) => l.equipmentRole === 'battery')!;
  assert(battery, 'expected a battery line');
  assertEquals(battery.quantity, 1);
  assertEquals(battery.unitCostMaterial, 113000);
});

Deno.test('Standard 6 kW Hybrid — Major Components come from the authoritative BOQ tab', () => {
  const { lines } = parse(6);
  const majorComponents = lines.filter((l) => l.systemKw === 6 && l.systemType === 'hybrid' && l.section === 'H');

  assertEquals(majorComponents.find((l) => l.equipmentRole === 'panel')!.quantity, STANDARD_CONFIRMED_HYBRID.panelCount[6]);
  const inverter = majorComponents.find((l) => l.equipmentRole === 'hybrid_inverter')!;
  assertEquals(inverter.description, STANDARD_CONFIRMED_HYBRID.inverterModel[6]);
  assertEquals(inverter.unitCostMaterial, 43000);
});

Deno.test('Standard 10 kW Hybrid — Major Components come from the authoritative BOQ tab', () => {
  const { lines } = parse(10);
  const majorComponents = lines.filter((l) => l.systemKw === 10 && l.systemType === 'hybrid' && l.section === 'H');

  assertEquals(majorComponents.find((l) => l.equipmentRole === 'panel')!.quantity, STANDARD_CONFIRMED_HYBRID.panelCount[10]);
  const inverter = majorComponents.find((l) => l.equipmentRole === 'hybrid_inverter')!;
  assertEquals(inverter.description, STANDARD_CONFIRMED_HYBRID.inverterModel[10]);
  assertEquals(inverter.unitCostMaterial, 68000);
});

Deno.test('Standard general sections (B, F) parse per-tier quantities and BOQ unit costs', () => {
  const { lines } = parse();

  const endClamp3 = lines.find((l) => l.section === 'B' && l.description === 'End Clamp (33mm)' && l.systemKw === 3)!;
  assert(endClamp3, 'expected an End Clamp line at 3 kW');
  assertEquals(endClamp3.quantity, 8);
  assertEquals(endClamp3.unitCostMaterial, 30);

  const { lines: tenKwLines } = parse(10);
  const endClamp10 = tenKwLines.find((l) => l.section === 'B' && l.description === 'End Clamp (33mm)' && l.systemKw === 10)!;
  assertEquals(endClamp10.quantity, 12);

  const { lines: sixKwLines } = parse(6);
  const distBox = sixKwLines.find((l) => l.section === 'F' && l.systemKw === 6)!;
  assertEquals(distBox.quantity, 2);
  assertEquals(distBox.unitCostMaterial, 320);
});

Deno.test('Standard parser never applies profit at parse time (profit applied exactly once, downstream)', () => {
  const { lines } = parse();
  for (const l of lines) {
    assertEquals(l.extendedMaterial, l.quantity * l.unitCostMaterial, `extendedMaterial must equal quantity*unitCost, unmultiplied by profit, for "${l.description}"`);
    assertEquals(l.profitRate, 0.35);
    assert(!('vat' in l) && !('vatRate' in l), 'NormalizedLine must carry no VAT field — no second VAT layer');
  }
});

Deno.test('Standard parser tags every line systemFamily "standard"', () => {
  const { lines } = parse();
  assert(lines.length > 0, 'expected at least one parsed line');
  for (const l of lines) assertEquals(l.systemFamily, 'standard');
});

Deno.test('Standard BOQ exposes only the active scope and does not synthesize other tiers from SIZING', () => {
  const { lines } = parse();
  const inverters = lines.filter((l) => l.section === 'H' && l.equipmentRole === 'hybrid_inverter');
  assertEquals(inverters.length, 1);
  assertEquals(inverters[0].systemKw, 3);
  assertEquals(inverters[0].sourceTab, 'BOQ');
});

Deno.test('Standard BOQ prices do not fall back to the Quotation tab', () => {
  const { lines } = parseStandardWorkbook({
    workbookId: 'standard-test-workbook',
    sizing: STANDARD_SIZING,
    boq: STANDARD_BOQ,
    quotation: { ...STANDARD_QUOTATION, rows: [] },
    inverterModelFormula: STANDARD_INVERTER_FORMULA,
    currentBoqScope: { systemKw: 3, systemType: 'hybrid' },
  });
  const panel = lines.find((l) => l.section === 'H' && l.equipmentRole === 'panel')!;
  const inverter = lines.find((l) => l.section === 'H' && l.equipmentRole === 'hybrid_inverter')!;
  assertEquals(panel.unitCostMaterial, 6000);
  assertEquals(inverter.unitCostMaterial, 41000);
});
