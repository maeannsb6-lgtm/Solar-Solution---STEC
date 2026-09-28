// Fixture builders for boq-adapter tests. Every parser function under test is pure (no
// fetch/Supabase dependency — see the file headers of parsers/standard.ts and parsers/huawei.ts),
// so these fixtures stand in for what google-read.ts's fetchTabAsTable() would have returned from
// a real Google Sheets response, without needing live credentials or network access.

import type { SheetTable, SheetTableRow } from '../types.ts';

type Cell = string | number | null | { value: string | number | null; formula: string | null };

function normalizeCell(c: Cell) {
  if (c !== null && typeof c === 'object') return c;
  return { value: c, formula: null };
}

/** Builds a SheetTable from a plain array-of-arrays: first row is the header, every following
 *  row is data. rowNumber starts at 2 (row 1 is the header), matching fetchTabAsTable's contract. */
export function table(tab: string, rows: Cell[][]): SheetTable {
  const [headerRow, ...dataRows] = rows;
  const header = headerRow.map((h) => String(normalizeCell(h).value ?? '').trim().toLowerCase());
  const tableRows: SheetTableRow[] = dataRows.map((row, i) => ({
    rowNumber: i + 2,
    cells: row.map(normalizeCell),
  }));
  return { tab, header, rows: tableRows };
}

// ---------------------------------------------------------------------------
// STANDARD fixtures
// ---------------------------------------------------------------------------

export const STANDARD_SIZING = table('SIZING', [
  ['Model', 'Hybrid 3kW Qty', 'Hybrid 6kW Qty', 'Hybrid 10kW Qty', 'Grid 3kW Qty', 'Grid 6kW Qty', 'Grid 10kW Qty'],
  ['JA Solar 630W JAM66D45 LB N-Type Double Glass Bifacial', 5, 10, 16, 5, 10, 16],
  ['Pylontech FIDUS 16 kWH 51.2V FB-L', 1, 1, 1, 0, 0, 0],
]);

export const STANDARD_INVERTER_FORMULA = {
  cell: 'SIZING!AD10',
  formula: 'IFS(BOQ!C2=3,"SOLIS S6-EH1P5K-L-PLUS",BOQ!C2=6,"SOLIS S6-EH1P6K-L-PLUS",BOQ!C2=10,"SOLIS S6-EH1P10K-L-PLUS")',
};

export const STANDARD_BOQ = table('BOQ', [
  ['Item', 'Unit', 'Unit Cost Materials', 'Unit Cost Labor', 'Qty 3kW', 'Qty 6kW', 'Qty 10kW'],
  ['PV MOUNTING STRUCTURE', null, null, null, null, null, null],
  ['End Clamp (33mm)', 'pc', 30, 0, 8, 8, 12],
  ['Mid Clamp (33mm)', 'pc', 30, 0, 8, 20, 30],
  ['PANELBOARDS & PROTECTIVE DEVICES', null, null, null, null, null, null],
  ['12 Ways Surface Mounted Distribution box', 'pc', 320, 0, 2, 2, 2],
  ['MAJOR COMPONENTS', null, null, null, null, null, null],
  ['JA Solar 630W JAM66D45 LB N-Type Double Glass Bifacial', 'pc', 6000, 0, 5, 10, 16],
  ['SOLIS S6-EH1P5K-L-PLUS', 'pc', 41000, 0, 1, 0, 0],
  ['SOLIS S6-EH1P6K-L-PLUS', 'pc', 43000, 0, 0, 1, 0],
  ['SOLIS S6-EH1P10K-L-PLUS', 'pc', 68000, 0, 0, 0, 1],
  ['Pylontech FIDUS 16 kWH 51.2V FB-L', 'pc', 113000, 0, 1, 1, 1],
]);

export const STANDARD_QUOTATION = table('Quotation', [
  ['Item', 'STEC Actual', 'STEC Previous', 'Average'],
  ['End Clamp (33mm)', 30, 28, 29],
  ['Mid Clamp (33mm)', 30, null, null],
  ['12 Ways Surface Mounted Distribution box', 320, null, null],
  ['JA Solar 630W JAM66D45 LB N-Type Double Glass Bifacial', 6000, null, null],
  ['SOLIS S6-EH1P5K-L-PLUS', 41000, null, null],
  ['SOLIS S6-EH1P6K-L-PLUS', 43000, null, null],
  ['SOLIS S6-EH1P10K-L-PLUS', 68000, null, null],
  ['Pylontech FIDUS 16 kWH 51.2V FB-L', 113000, null, null],
]);

// ---------------------------------------------------------------------------
// HUAWEI fixtures
// ---------------------------------------------------------------------------

export const HUAWEI_SIZING = table('SIZING', [
  ['Model', 'Hybrid 3kW Qty', 'Hybrid 6kW Qty', 'Hybrid 10kW Qty', 'Grid 3kW Qty', 'Grid 6kW Qty', 'Grid 10kW Qty'],
  ['JA Solar 630W JAM66D45 LB N-Type Double Glass Bifacial', 5, 10, 16, 5, 10, 16],
  // Confirmed disagreement source: SIZING says 1/2/3 across 3/6/10 kW.
  ['HUAWEI SUN2000-3K-LB0 Inverter', 1, 2, 3, 0, 0, 0],
  ['Huawei LUNA2000-5KW-C0', 1, 1, 1, 0, 0, 0],
  ['Huawei LUNA2000-5-E0', 1, 3, 3, 0, 0, 0],
  ['Huawei SmartGuard', 1, 1, 1, 0, 0, 0],
  ['Huawei Backup Box B0 5000 VA', 1, 1, 1, 0, 0, 0],
]);

// Live BOQ tab deliberately disagrees with SIZING at 3 kW (qty 2 vs SIZING's qty 1) — this is the
// exact confirmed-in-the-workbook discrepancy from docs/dual-sheet-boq-continuation.md, reproduced
// here as a fixture rather than hardcoded in application code so the generic
// detectSourceDisagreements check is what catches it.
export const HUAWEI_HYBRID_BOQ = table('BOQ', [
  ['Item', 'Unit', 'Unit Cost', 'Hybrid Qty 3kW', 'Hybrid Qty 6kW', 'Hybrid Qty 10kW'],
  ['MAJOR COMPONENTS', null, null, null, null, null],
  ['HUAWEI SUN2000-3K-LB0 Inverter', 'pc', 35477.32, 2, 2, 3],
  ['Huawei LUNA2000-5KW-C0', 'pc', 35783.38, 1, 1, 1],
  ['Huawei LUNA2000-5-E0', 'pc', 91524.37, 1, 3, 3],
  ['Huawei SmartGuard', 'pc', 33199.69, 1, 1, 1],
  ['Huawei Backup Box B0 5000 VA', 'pc', 6447.10, 1, 1, 1],
  ['JA Solar 630W JAM66D45 LB N-Type Double Glass Bifacial', 'pc', 6000, 5, 10, 16],
  ['GROUNDING SYSTEM', null, null, null, null, null],
  ['Gnd Rod Cu Clad Steel 20mm Dia. x 3m L', 'pc', 500, 1, 1, 1],
]);

export const HUAWEI_GRID_TIED_BOQ = table('BOQ-GRIDTIE', [
  ['Item', 'Unit', 'Unit Cost', 'Grid Qty 3kW', 'Grid Qty 6kW', 'Grid Qty 10kW'],
  ['MAJOR COMPONENTS', null, null, null, null, null],
  ['HUAWEI SUN2000-3KTL-L1 Inverter', 'pc', 24500, 2, 2, 0],
  ['JA Solar 630W JAM66D45 LB N-Type Double Glass Bifacial', 'pc', 6000, 5, 10, 16],
]);
