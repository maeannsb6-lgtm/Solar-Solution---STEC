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
  // Confirmed by live inspection (2026-09-18): the real SIZING header (merged from rows 6+7 by
  // google-read.ts's fetchTabWithMergedHeader) labels the identity column "Item", not "Model" or
  // "Equipment" — those two are kept as a fallback in case a future sheet revision renames it.
  const modelCol = findColumn(sizing.header, ['item']) >= 0 ? findColumn(sizing.header, ['item'])
    : findColumn(sizing.header, ['model']) >= 0 ? findColumn(sizing.header, ['model']) : findColumn(sizing.header, ['equipment']);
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
  hybridBoq: SheetTable; // tab "BOQ" (or equivalent) — sections A1-H
  gridTiedBoq: SheetTable | null; // separate Grid-Tied BOQ tab, if present — partially resolved only
  // Confirmed by live inspection (2026-09-18): the live "BOQ" tab is a single current client
  // quote (real client name/project number/GPS coordinates were found on it), frozen at whichever
  // one (systemKw, systemType) scenario BOQ!C2/BOQ!D2 currently hold — not a static multi-tier
  // reference table. Read-only (never written), same principle as parsers/standard.ts's identical
  // field. See that file's StandardWorkbookInput.currentBoqScope comment for the full reasoning.
  currentBoqScope: { systemKw: Tier; systemType: 'hybrid' | 'ongrid' } | null;
}

function parseItemizedTab(
  workbookId: string,
  table: SheetTable,
  scope: { systemKw: Tier; systemType: 'hybrid' | 'ongrid' },
  needsConfirmationOverride: boolean,
): { lines: NormalizedLine[]; issues: ValidationIssue[] } {
  const lines: NormalizedLine[] = [];
  const issues: ValidationIssue[] = [];
  const systemType = scope.systemType;
  // Grid-Tied policy: every Grid-Tied line is always needsEngineerConfirmation=true, regardless of
  // which tab it came from — the inverter model is not formula-derived in this workbook and must
  // not be guessed (explicit operator instruction).
  const needsConfirmation = needsConfirmationOverride || systemType === 'ongrid';

  // Real header labels the row-numbering column "Item No." and the text column "Description" —
  // "description" must be tried first, or "item" would wrongly match "Item No." instead.
  const descCol = findColumn(table.header, ['description']) >= 0 ? findColumn(table.header, ['description']) : findColumn(table.header, ['item']);
  const unitCol = findColumn(table.header, ['unit']);
  const costCol = unitCostColumn(table.header);
  const scopedQtyCols = tierQtyColumns(table.header, systemType === 'hybrid' ? 'hybrid' : 'grid');
  const qtyCol = scopedQtyCols[scope.systemKw] >= 0
    ? scopedQtyCols[scope.systemKw]
    : findColumn(table.header, ['qty']);
  const sections = splitIntoSections(table.rows, descCol >= 0 ? descCol : 0);

  for (const [code, rows] of sections) {
    for (const row of rows) {
      const description = cellText(row, descCol);
      if (!description) continue;
      let role = classifyEquipmentRole(description);
      if (systemType === 'ongrid' && role === 'hybrid_inverter') role = 'grid_inverter';
      const isHybridOnlyBackup = code === 'H' && (role === 'backup' || role === 'smartguard') && systemType === 'hybrid';

      const qty = cellNumber(row, qtyCol);
      if (qty == null || qty === 0) continue;
      const unitCost = costCol >= 0 ? cellNumber(row, costCol) : null;
      const tier = scope.systemKw;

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
        criticalLoads: false,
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
        needsEngineerConfirmation: needsConfirmation,
      });
    }
  }

  return { lines, issues };
}

export function parseHuaweiWorkbook(input: HuaweiWorkbookInput): { lines: NormalizedLine[]; issues: ValidationIssue[] } {
  const scope = input.currentBoqScope;
  const primary = scope
    ? parseItemizedTab(input.workbookId, input.hybridBoq, scope, false)
    : { lines: [] as NormalizedLine[], issues: [] as ValidationIssue[] };

  if (!scope) {
    primary.issues.push({
      systemFamily: 'huawei', systemKw: null, systemType: 'hybrid',
      issueType: 'unresolved_model_mapping', equipmentRole: null,
      description: 'BOQ!C2/D2 (the live quote scenario cells) could not be read — the BOQ tab could not be attributed to any tier this run.',
      boqValue: null, sizingValue: null, sourceCells: null, severity: 'warning',
    });
  } else {
    // The other two tiers of the SAME systemType genuinely have no BOQ-tab data available from
    // this read — say so explicitly (warning, not critical).
    for (const tier of TIERS) {
      if (tier === scope.systemKw) continue;
      primary.issues.push({
        systemFamily: 'huawei', systemKw: tier, systemType: scope.systemType,
        issueType: 'unresolved_model_mapping', equipmentRole: null,
        description: `BOQ data is not available for ${tier} kW ${scope.systemType === 'hybrid' ? 'Hybrid' : 'Grid-Tied'} from this read — the live BOQ tab currently reflects a ${scope.systemKw} kW ${scope.systemType === 'hybrid' ? 'Hybrid' : 'Grid-Tied'} quote (BOQ!C2/D2).`,
        boqValue: null, sizingValue: null, sourceCells: null, severity: 'warning',
      });
    }
  }

  // Optional separate Grid-Tied tab, if one is ever explicitly configured — parsed so the work
  // isn't lost, always needsEngineerConfirmation=true per Grid-Tied policy.
  const gridTied = input.gridTiedBoq
    ? parseItemizedTab(input.workbookId, input.gridTiedBoq, { systemKw: scope?.systemKw ?? 3, systemType: 'ongrid' }, true)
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
    lines: [...primary.lines, ...gridTied.lines],
    issues: [...primary.issues, ...gridTied.issues],
  };
}
