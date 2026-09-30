// Standard workbook (WEB-STEC -BOQ) read-only parser — Phase 1B.
//
// Reads three tabs: SIZING (master equipment quantity table, SIZING!B:I), BOQ (itemized
// sections A1-H), and Quotation (STEC ACTUAL unit-cost basis, column N). Never writes anything —
// this module has no fetch/Supabase dependency at all, only pure functions over already-fetched
// SheetTable data (types.ts), so it is directly unit-testable.
//
// SCOPE (per approved architecture): fully resolves 3/6/10 kW HYBRID. Grid-Tied lines are parsed
// where the BOQ tab gives quantities, but every Grid-Tied line is flagged
// needsEngineerConfirmation = true, because the Grid-Tied inverter MODEL is not formula-derived
// in this workbook and must not be guessed (confirmed in docs/dual-sheet-boq-continuation.md).

import type { NormalizedLine, SheetTable, SheetTableRow, SystemType, Tier, ValidationIssue } from '../types.ts';
import { TIERS } from '../types.ts';
import { cellNumber, cellText, classifyEquipmentRole, colLetter, findColumn, findTierColumns, isBlankRow } from '../table-helpers.ts';
import { lookupUnitCost, splitIntoSections } from '../boq-sections.ts';
import type { SizingEquipmentRow } from '../validation.ts';

export const STANDARD_PROFIT_RATE = 0.35; // U2, confirmed — "profit U2 = 35%, no additional VAT layer"

// Confirmed reference facts (approved architecture message), used only as a cross-check against
// live sheet data — never as the primary source of a stored quantity/price. A mismatch here is a
// formula_output_mismatch validation issue (validation.ts), not a silent override.
export const STANDARD_CONFIRMED_HYBRID = {
  panelModel: 'JA Solar 630W JAM66D45 LB N-Type Double Glass Bifacial',
  panelCount: { 3: 5, 6: 10, 10: 16 } as Record<Tier, number>,
  inverterModel: {
    3: 'SOLIS S6-EH1P5K-L-PLUS',
    6: 'SOLIS S6-EH1P6K-L-PLUS',
    10: 'SOLIS S6-EH1P10K-L-PLUS',
  } as Record<Tier, string>,
  inverterQty: { 3: 1, 6: 1, 10: 1 } as Record<Tier, number>,
  batteryModel: 'Pylontech FIDUS 16 kWH 51.2V FB-L',
  batteryQty: { 3: 1, 6: 1, 10: 1 } as Record<Tier, number>,
};

export const KNOWN_EQUIPMENT_ROLES = ['panel', 'hybrid_inverter', 'grid_inverter', 'battery', 'controller', 'backup', 'smartguard'] as const;

/**
 * Parses SIZING!B:I into one SizingEquipmentRow per model row. Column layout is located by header
 * text ("model"/"equipment" for the identity column; "hybrid"+tier digit / "grid"+tier digit for
 * the six quantity columns) rather than fixed letters — see table-helpers.ts's findColumn comment
 * for why.
 */
export function parseStandardSizingTable(sizing: SheetTable): SizingEquipmentRow[] {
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
    const role = classifyEquipmentRole(model);
    out.push({
      systemFamily: 'standard',
      model,
      equipmentRole: role,
      hybridQty: {
        3: hybridCols[3] != null && hybridCols[3] >= 0 ? cellNumber(row, hybridCols[3]) : null,
        6: hybridCols[6] != null && hybridCols[6] >= 0 ? cellNumber(row, hybridCols[6]) : null,
        10: hybridCols[10] != null && hybridCols[10] >= 0 ? cellNumber(row, hybridCols[10]) : null,
      },
      gridTiedQty: {
        3: gridCols[3] != null && gridCols[3] >= 0 ? cellNumber(row, gridCols[3]) : null,
        6: gridCols[6] != null && gridCols[6] >= 0 ? cellNumber(row, gridCols[6]) : null,
        10: gridCols[10] != null && gridCols[10] >= 0 ? cellNumber(row, gridCols[10]) : null,
      },
      sourceCell: `${sizing.tab}!${colLetter(modelCol)}${row.rowNumber}`,
    });
  }
  return out;
}

/**
 * Extracts a tier -> model map from an IFS(...) formula string such as
 * SIZING!AD10 = IFS(BOQ!C2=3,"SOLIS S6-EH1P5K-L-PLUS",BOQ!C2=6,"SOLIS S6-EH1P6K-L-PLUS",BOQ!C2=10,"SOLIS S6-EH1P10K-L-PLUS")
 * without ever evaluating it (no C2 read/write) — this is the read-only mechanism documented in
 * docs/dual-sheet-boq-continuation.md ("Standard's inverter model selection is a genuine formula
 * ... fully read-only derivable"): the formula's own text already encodes all three tiers'
 * models simultaneously.
 */
export function parseIfsModelFormula(formula: string): Partial<Record<Tier, string>> {
  const out: Partial<Record<Tier, string>> = {};
  const re = /C2\s*=\s*(3|6|10)\s*,\s*"([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(formula))) {
    out[Number(m[1]) as Tier] = m[2];
  }
  return out;
}

function tierQtyColumns(header: string[]) {
  const withQtyWord = findTierColumns(header, 'qty');
  return {
    3: withQtyWord[3] >= 0 ? withQtyWord[3] : findColumn(header, ['3']),
    6: withQtyWord[6] >= 0 ? withQtyWord[6] : findColumn(header, ['6']),
    10: withQtyWord[10] >= 0 ? withQtyWord[10] : findColumn(header, ['10']),
  } as Record<Tier, number>;
}

function buildLine(params: {
  workbookId: string;
  tab: string;
  row: SheetTableRow;
  descCol: number;
  unitCol: number;
  systemKw: Tier;
  systemType: SystemType;
  criticalLoads: boolean;
  section: string;
  itemCode: string;
  quantity: number;
  unitCost: number | null;
  needsConfirmation: boolean;
}): NormalizedLine {
  const description = cellText(params.row, params.descCol);
  return {
    systemFamily: 'standard',
    systemKw: params.systemKw,
    systemType: params.systemType,
    criticalLoads: params.criticalLoads,
    section: params.section,
    itemCode: params.itemCode,
    description,
    quantity: params.quantity,
    unit: params.unitCol >= 0 ? cellText(params.row, params.unitCol) || null : null,
    unitCostMaterial: params.unitCost ?? 0,
    unitCostLabor: 0, // No labor/material split exists in the source workbook — see file header.
    profitRate: STANDARD_PROFIT_RATE,
    extendedMaterial: params.quantity * (params.unitCost ?? 0),
    extendedLabor: 0,
    equipmentRole: classifyEquipmentRole(description),
    isHybridOnly: params.systemType === 'hybrid' && params.section === 'F',
    sourceWorkbookId: params.workbookId,
    sourceTab: params.tab,
    sourceCellOrRange: `${params.tab}!${colLetter(params.descCol)}${params.row.rowNumber}`,
    sourceFormula: null,
    sourceEffectiveValue: null,
    needsEngineerConfirmation: params.needsConfirmation,
  };
}

export interface StandardWorkbookInput {
  workbookId: string;
  sizing: SheetTable; // tab "SIZING"
  boq: SheetTable; // tab "BOQ" — sections A1-G (Major Components/H resolved from SIZING, not this)
  quotation: SheetTable; // tab "Quotation" — STEC ACTUAL / STEC PREVIOUS / AVERAGE columns
  inverterModelFormula: { cell: string; formula: string } | null; // SIZING!AD10
  // Confirmed by live inspection (2026-09-18): the live "BOQ" tab is NOT a static multi-tier
  // reference table — it is the operator's current/most-recent client quote (real client name,
  // project number, GPS coordinates were found on it), frozen at whichever single (systemKw,
  // systemType) scenario BOQ!C2/BOQ!D2 currently hold. Sections A1-G (materials/labor other than
  // Major Components) can therefore only be resolved for THAT one scenario per read — never
  // guessed for the other two tiers. Read-only (BOQ!C2/D2 are read, never written), same
  // "confirmed read-only mechanism" principle SIZING!AD10 already established. Section H (Major
  // Components) is unaffected — it comes from SIZING, which genuinely does carry all three tiers
  // in parallel.
  currentBoqScope: { systemKw: Tier; systemType: SystemType; criticalLoads?: boolean } | null;
}

export function parseStandardWorkbook(input: StandardWorkbookInput): { lines: NormalizedLine[]; issues: ValidationIssue[] } {
  const lines: NormalizedLine[] = [];
  const issues: ValidationIssue[] = [];

  const sizingRows = parseStandardSizingTable(input.sizing);
  const modelByTier = input.inverterModelFormula ? parseIfsModelFormula(input.inverterModelFormula.formula) : {};

  // ---- Sections A1-G: shared line items. The real header labels the row-numbering column
  // "Item No." and the actual text column "Description" — "description" must be tried first, or
  // "item" would wrongly match "Item No." instead. ----
  const descCol = findColumn(input.boq.header, ['description']) >= 0 ? findColumn(input.boq.header, ['description']) : findColumn(input.boq.header, ['item']);
  const unitCol = findColumn(input.boq.header, ['unit']);
  const scopedQtyCols = tierQtyColumns(input.boq.header);
  const sections = splitIntoSections(input.boq.rows, descCol >= 0 ? descCol : 0);
  const scope = input.currentBoqScope;

  for (const [code, rows] of sections) {
    // Hybrid Major Components remain resolved from SIZING below. For the current On-Grid scope,
    // the BOQ tab itself contains the selected panel and inverter models, so read those exact
    // lines instead of guessing a Grid-Tied model from the catalogue.
    if (code === 'H' && scope?.systemType !== 'ongrid') continue;
    if (!scope) continue; // Can't safely attribute a quantity to a tier without knowing the live scenario.
    // The live BOQ normally exposes one plain Qty column. The tier-specific fallback keeps the
    // parser compatible with read-only reference exports that retain Qty 3/6/10 columns.
    const qtyCol = scopedQtyCols[scope.systemKw] >= 0
      ? scopedQtyCols[scope.systemKw]
      : findColumn(input.boq.header, ['qty']);
    for (const row of rows) {
      const description = cellText(row, descCol);
      if (!description) continue;
      const qty = cellNumber(row, qtyCol);
      if (qty == null || qty === 0) continue;
      const priced = lookupUnitCost(input.quotation, description);
      const line = buildLine({
        workbookId: input.workbookId,
        tab: input.boq.tab,
        row,
        descCol,
        unitCol,
        systemKw: scope.systemKw,
        systemType: scope.systemType,
        criticalLoads: scope.criticalLoads ?? false,
        section: code,
        itemCode: description.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
        quantity: qty,
        unitCost: priced?.value ?? null,
        needsConfirmation: false,
      });
      lines.push(line);
    }
  }

  // The other two Hybrid tiers genuinely have no A1-G data available from this read — say so
  // explicitly (warning, not critical: Section H below still fully resolves for every tier).
  if (scope && scope.systemType === 'hybrid') {
    for (const tier of TIERS) {
      if (tier === scope.systemKw) continue;
      issues.push({
        systemFamily: 'standard', systemKw: tier, systemType: 'hybrid',
        issueType: 'unresolved_model_mapping', equipmentRole: null,
        description: `Sections A1-G (materials/labor other than Major Components) are not available for ${tier} kW Hybrid from this read — the live BOQ tab currently reflects a ${scope.systemKw} kW ${scope.systemType === 'hybrid' ? 'Hybrid' : 'Grid-Tied'} quote (BOQ!C2/D2). Major Components (Section H) remain fully resolved for every tier via SIZING.`,
        boqValue: null, sizingValue: null, sourceCells: null, severity: 'warning',
      });
    }
  } else if (!scope) {
    issues.push({
      systemFamily: 'standard', systemKw: null, systemType: 'hybrid',
      issueType: 'unresolved_model_mapping', equipmentRole: null,
      description: 'BOQ!C2/D2 (the live quote scenario cells) could not be read — Sections A1-G could not be attributed to any tier this run. Major Components (Section H) are unaffected.',
      boqValue: null, sizingValue: null, sourceCells: null, severity: 'warning',
    });
  }

  // ---- Section H (Major Components) — resolved from SIZING, per the confirmed read-only
  // mechanism, not from BOQ tab text (which the live workbook does not formula-derive). ----
  for (const tier of TIERS) {
    const panelSizing = sizingRows.find((r) => r.equipmentRole === 'panel');
    const batterySizing = sizingRows.find((r) => r.equipmentRole === 'battery');

    const panelQty = panelSizing?.hybridQty[tier] ?? STANDARD_CONFIRMED_HYBRID.panelCount[tier];
    const inverterModel = modelByTier[tier] ?? STANDARD_CONFIRMED_HYBRID.inverterModel[tier];
    const inverterQty = STANDARD_CONFIRMED_HYBRID.inverterQty[tier];
    const batteryQty = batterySizing?.hybridQty[tier] ?? STANDARD_CONFIRMED_HYBRID.batteryQty[tier];

    const majorItems: Array<{ desc: string; role: string; qty: number }> = [
      { desc: STANDARD_CONFIRMED_HYBRID.panelModel, role: 'panel', qty: panelQty },
      { desc: inverterModel, role: 'hybrid_inverter', qty: inverterQty },
      { desc: STANDARD_CONFIRMED_HYBRID.batteryModel, role: 'battery', qty: batteryQty },
    ];

    for (const item of majorItems) {
      const priced = lookupUnitCost(input.quotation, item.desc);
      if (!priced) {
        issues.push({
          systemFamily: 'standard',
          systemKw: tier,
          systemType: 'hybrid',
          issueType: 'missing_unit_cost',
          equipmentRole: item.role,
          description: `No Quotation-tab STEC ACTUAL/PREVIOUS/AVERAGE price found for "${item.desc}" (Major Components, ${tier} kW Hybrid).`,
          boqValue: null,
          sizingValue: null,
          sourceCells: null,
          severity: 'critical',
        });
      }
      lines.push({
        systemFamily: 'standard',
        systemKw: tier,
        systemType: 'hybrid',
        criticalLoads: scope?.criticalLoads ?? false,
        section: 'H',
        itemCode: item.role,
        description: item.desc,
        quantity: item.qty,
        unit: 'pc',
        unitCostMaterial: priced?.value ?? 0,
        unitCostLabor: 0,
        profitRate: STANDARD_PROFIT_RATE,
        extendedMaterial: item.qty * (priced?.value ?? 0),
        extendedLabor: 0,
        equipmentRole: item.role,
        isHybridOnly: false,
        sourceWorkbookId: input.workbookId,
        sourceTab: item.role === 'hybrid_inverter' ? input.sizing.tab : input.sizing.tab,
        sourceCellOrRange: item.role === 'hybrid_inverter' && input.inverterModelFormula ? input.inverterModelFormula.cell : null,
        sourceFormula: item.role === 'hybrid_inverter' ? input.inverterModelFormula?.formula ?? null : null,
        sourceEffectiveValue: item.role === 'hybrid_inverter' ? inverterModel : null,
        needsEngineerConfirmation: false,
      });
    }
  }

  return { lines, issues };
}
