// Huawei workbook (WEB-STEC-BOQ-Huawei) read-only parser — Phase 1C.
//
// Unlike parsers/standard.ts, this does NOT route through Standard's buildCustomPackage-style
// fixed-target/residual model (HUAWEI_BOQ_PROFILES) — that model is explicitly retained only as
// rollback/fallback, never as this adapter's primary path. This parser reads the Huawei
// workbook's own itemized BOQ tab directly, section by section (A1-H, same shared contract as
// Standard), each line carrying its own unit cost and the same 35% profit rate applied once
// line-by-line — never a residual "plug" line forced to hit a fixed target.
//
// Huawei's Major Components (Section H) model cells are STATIC PASTED TEXT in this workbook
// (confirmed: no working SIZING!AD10-equivalent formula exists here) — so, unlike Standard,
// Section H is parsed exactly like every other section: directly from the BOQ tab's own text
// rows, not synthesized from SIZING. SIZING!B:I is read purely for cross-validation (drift
// detection against the live BOQ row) via validation.ts's detectSourceDisagreements — this is
// exactly the mechanism that surfaces the confirmed Hybrid 3 kW SUN2000-3K-LB0 disagreement
// (SIZING qty 1 vs live BOQ qty 2) without this parser silently picking a side.

import type { NormalizedLine, SheetTable, SheetTableRow, Tier, ValidationIssue } from '../types.ts';
import { TIERS } from '../types.ts';
import { cellNumber, cellText, classifyEquipmentRole, colLetter, findColumn, findTierColumns, isBlankRow } from '../table-helpers.ts';
import { splitIntoSections } from '../boq-sections.ts';
import type { SizingEquipmentRow } from '../validation.ts';

export const HUAWEI_PROFIT_RATE = 0.35; // confirmed: "line-by-line 35% profit logic, no additional website VAT layer"

// Confirmed reference facts (approved architecture message) — cross-check only, never the
// primary stored source. See parsers/standard.ts's STANDARD_CONFIRMED_HYBRID for the same pattern.
export const HUAWEI_CONFIRMED_HYBRID = {
  panelModel: 'JA Solar 630W',
  panelCount: { 3: 5, 6: 10, 10: 16 } as Record<Tier, number>,
  // "use more of the same small 3K-LB0 inverter as capacity grows" — SIZING's own quantities.
  inverterModel: 'SUN2000-3K-LB0',
  inverterSizingQty: { 3: 1, 6: 2, 10: 3 } as Record<Tier, number>,
  controllerModel: 'LUNA2000-5KW-C0',
  controllerQty: { 3: 1, 6: 1, 10: 1 } as Record<Tier, number>,
  batteryModel: 'LUNA2000-5-E0',
  batteryQty: { 3: 1, 6: 3, 10: 3 } as Record<Tier, number>,
  smartGuardQty: { 3: 1, 6: 1, 10: 1 } as Record<Tier, number>, // Hybrid only, 0 on Grid-Tied
  backupBoxQty: { 3: 1, 6: 1, 10: 1 } as Record<Tier, number>, // Hybrid only, 0 on Grid-Tied
};

export const KNOWN_EQUIPMENT_ROLES = ['panel', 'hybrid_inverter', 'grid_inverter', 'battery', 'controller', 'backup', 'smartguard'] as const;

/** Same header-driven approach as parsers/standard.ts's parseStandardSizingTable — duplicated
 *  rather than shared, since the two workbooks' SIZING tabs are independent documents and this
 *  keeps the Huawei path free of any Standard-specific assumption drifting in later. */
export function parseHuaweiSizingTable(sizing: SheetTable): SizingEquipmentRow[] {
  const modelCol = findColumn(sizing.header, ['model']) >= 0 ? findColumn(sizing.header, ['model']) : findColumn(sizing.header, ['equipment']);
  if (modelCol < 0) return [];
  const hybridCols = findTierColumns(sizing.header, 'hybrid');
  const gridCols = findTierColumns(sizing.header, 'grid');

  const out: SizingEquipmentRow[] = [];
  for (const row of sizing.rows) {
    if (isBlankRow(row)) continue;
    const model = cellText(row, modelCol);
    if (!model) continue;
    out.push({
      systemFamily: 'huawei',
      model,
      equipmentRole: classifyEquipmentRole(model),
      hybridQty: {
        3: hybridCols[3] >= 0 ? cellNumber(row, hybridCols[3]) : null,
        6: hybridCols[6] >= 0 ? cellNumber(row, hybridCols[6]) : null,
        10: hybridCols[10] >= 0 ? cellNumber(row, hybridCols[10]) : null,
      },
      gridTiedQty: {
        3: gridCols[3] >= 0 ? cellNumber(row, gridCols[3]) : null,
        6: gridCols[6] >= 0 ? cellNumber(row, gridCols[6]) : null,
        10: gridCols[10] >= 0 ? cellNumber(row, gridCols[10]) : null,
      },
      sourceCell: `${sizing.tab}!${colLetter(modelCol)}${row.rowNumber}`,
    });
  }
  return out;
}

function tierQtyColumns(header: string[], keyword: 'hybrid' | 'grid') {
  const withKeyword = findTierColumns(header, keyword);
  const qtyOnly = findTierColumns(header, 'qty');
  return {
    3: withKeyword[3] >= 0 ? withKeyword[3] : qtyOnly[3],
    6: withKeyword[6] >= 0 ? withKeyword[6] : qtyOnly[6],
    10: withKeyword[10] >= 0 ? withKeyword[10] : qtyOnly[10],
  } as Record<Tier, number>;
}

function unitCostColumn(header: string[]): number {
  const c = findColumn(header, ['unit', 'cost']);
  return c >= 0 ? c : findColumn(header, ['unit', 'price']);
}

export interface HuaweiWorkbookInput {
  workbookId: string;
  sizing: SheetTable; // tab "SIZING"
  hybridBoq: SheetTable; // tab "BOQ" (or equivalent) — Hybrid quantity columns, sections A1-H
  gridTiedBoq: SheetTable | null; // separate Grid-Tied BOQ tab, if present — partially resolved only
}

function parseItemizedTab(
  workbookId: string,
  table: SheetTable,
  systemType: 'hybrid' | 'ongrid',
  needsConfirmationDefault: boolean,
): { lines: NormalizedLine[]; issues: ValidationIssue[] } {
  const lines: NormalizedLine[] = [];
  const issues: ValidationIssue[] = [];

  const descCol = findColumn(table.header, ['item']) >= 0 ? findColumn(table.header, ['item']) : findColumn(table.header, ['description']);
  const unitCol = findColumn(table.header, ['unit']);
  const costCol = unitCostColumn(table.header);
  const qtyCols = tierQtyColumns(table.header, systemType === 'hybrid' ? 'hybrid' : 'grid');
  const sections = splitIntoSections(table.rows, descCol >= 0 ? descCol : 0);

  for (const [code, rows] of sections) {
    for (const row of rows) {
      const description = cellText(row, descCol);
      if (!description) continue;
      // Grid-Tied inverter descriptions in this workbook don't reliably say "grid" (e.g. "HUAWEI
      // SUN2000-3KTL-L1 Inverter") — the systemType this table was fetched for already tells us
      // which family of inverter it is, so that context overrides the text-only classifier.
      let role = classifyEquipmentRole(description);
      if (systemType === 'ongrid' && role === 'hybrid_inverter') role = 'grid_inverter';
      const isHybridOnlyBackup = code === 'H' && (role === 'backup' || role === 'smartguard') && systemType === 'hybrid';

      for (const tier of TIERS) {
        const qty = cellNumber(row, qtyCols[tier]);
        if (qty == null || qty === 0) continue;
        const unitCost = costCol >= 0 ? cellNumber(row, costCol) : null;

        if (unitCost == null || unitCost <= 0) {
          issues.push({
            systemFamily: 'huawei',
            systemKw: tier,
            systemType,
            issueType: 'missing_unit_cost',
            equipmentRole: role,
            description: `"${description}" (${code}, ${tier} kW ${systemType}) has quantity ${qty} but no readable unit cost column.`,
            boqValue: { quantity: qty },
            sizingValue: null,
            sourceCells: { boq: `${table.tab}!${colLetter(descCol)}${row.rowNumber}` },
            severity: 'critical',
          });
        }

        lines.push({
          systemFamily: 'huawei',
          systemKw: tier,
          systemType,
          section: code,
          itemCode: description.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
          description,
          quantity: qty,
          unit: unitCol >= 0 ? cellText(row, unitCol) || null : null,
          unitCostMaterial: unitCost ?? 0,
          unitCostLabor: 0, // No labor/material split exists in the source workbook.
          profitRate: HUAWEI_PROFIT_RATE,
          extendedMaterial: qty * (unitCost ?? 0),
          extendedLabor: 0,
          equipmentRole: role,
          isHybridOnly: isHybridOnlyBackup,
          sourceWorkbookId: workbookId,
          sourceTab: table.tab,
          sourceCellOrRange: `${table.tab}!${colLetter(descCol)}${row.rowNumber}`,
          sourceFormula: null,
          sourceEffectiveValue: null,
          needsEngineerConfirmation: needsConfirmationDefault,
        });
      }
    }
  }

  return { lines, issues };
}

export function parseHuaweiWorkbook(input: HuaweiWorkbookInput): { lines: NormalizedLine[]; issues: ValidationIssue[] } {
  const hybrid = parseItemizedTab(input.workbookId, input.hybridBoq, 'hybrid', false);

  // Grid-Tied: parsed (so the work is not lost) but every line is flagged
  // needsEngineerConfirmation = true — the Grid-Tied inverter model is not formula-derived in
  // this workbook either, and must not be guessed (explicit operator instruction). Absent
  // entirely if no Grid-Tied tab was supplied, which is a valid "not resolved yet" state.
  const gridTied = input.gridTiedBoq
    ? parseItemizedTab(input.workbookId, input.gridTiedBoq, 'ongrid', true)
    : { lines: [] as NormalizedLine[], issues: [] as ValidationIssue[] };

  if (input.gridTiedBoq) {
    const tiersSeen = new Set(gridTied.lines.map((l) => l.systemKw));
    for (const tier of tiersSeen) {
      gridTied.issues.push({
        systemFamily: 'huawei',
        systemKw: tier,
        systemType: 'ongrid',
        issueType: 'unresolved_model_mapping',
        equipmentRole: 'grid_inverter',
        description: `Huawei Grid-Tied ${tier} kW inverter model is not formula-derived in this workbook and has not been engineer-confirmed. Grid-Tied activation for this tier remains blocked.`,
        boqValue: null,
        sizingValue: null,
        sourceCells: null,
        severity: 'critical',
      });
    }
  }

  return {
    lines: [...hybrid.lines, ...gridTied.lines],
    issues: [...hybrid.issues, ...gridTied.issues],
  };
}
