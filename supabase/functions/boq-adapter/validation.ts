// Generic, family-agnostic drift/validation checks over already-parsed data. Pure functions only
// (no fetch, no Supabase client) so they are directly unit-testable against fixtures.
//
// These implement the Phase 1A drift categories from the approved architecture:
//   source disagreement, unresolved model mapping, missing unit cost, invalid quantity,
//   duplicate logical item, unknown equipment, formula/output mismatch.

import type { NormalizedLine, SystemFamily, SystemType, Tier, ValidationIssue } from './types.ts';

/** One row of the SIZING master table (SIZING!B:I) for one equipment model: six simultaneous
 *  quantity columns (Hybrid 3/6/10, Grid-Tied 3/6/10), all present at once — per the confirmed
 *  read-only source mechanism documented in docs/dual-sheet-boq-continuation.md. */
export interface SizingEquipmentRow {
  systemFamily: SystemFamily;
  model: string;
  equipmentRole: string | null;
  hybridQty: Partial<Record<Tier, number | null>>;
  gridTiedQty: Partial<Record<Tier, number | null>>;
  sourceCell: string | null;
}

/**
 * Compares the SIZING master table's quantity for an equipment model against the live BOQ tab's
 * quantity for what should be the same logical item (same equipmentRole, same tier, same
 * systemType). A mismatch is exactly the documented Huawei case: SIZING says the Hybrid 3 kW
 * SUN2000-3K-LB0 quantity is 1, the live BOQ row for that same inverter shows 2. Matching is by
 * equipmentRole (not free-text model string) because a description can legitimately differ in
 * punctuation/casing between the two tables while still meaning the same physical line.
 */
export function detectSourceDisagreements(
  sizing: SizingEquipmentRow[],
  boqLines: NormalizedLine[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const s of sizing) {
    if (!s.equipmentRole) continue;
    for (const systemType of ['hybrid', 'ongrid'] as SystemType[]) {
      const qtyByTier = systemType === 'hybrid' ? s.hybridQty : s.gridTiedQty;
      for (const tierKey of Object.keys(qtyByTier)) {
        const tier = Number(tierKey) as Tier;
        const sizingQty = qtyByTier[tier];
        if (sizingQty == null) continue;

        const matches = boqLines.filter(
          (l) =>
            l.systemFamily === s.systemFamily &&
            l.systemKw === tier &&
            l.systemType === systemType &&
            l.equipmentRole === s.equipmentRole,
        );
        for (const boqLine of matches) {
          if (boqLine.quantity === sizingQty) continue;
          issues.push({
            systemFamily: s.systemFamily,
            systemKw: tier,
            systemType,
            issueType: 'source_disagreement',
            equipmentRole: s.equipmentRole,
            description:
              `SIZING master table gives ${s.model} (${s.equipmentRole}) a ${systemType} ${tier} kW quantity of ${sizingQty}, ` +
              `but the live BOQ row for the same equipment shows ${boqLine.quantity}. Not auto-resolved — needs engineer review.`,
            boqValue: { quantity: boqLine.quantity, cell: boqLine.sourceCellOrRange },
            sizingValue: { quantity: sizingQty, cell: s.sourceCell },
            sourceCells: { boq: boqLine.sourceCellOrRange, sizing: s.sourceCell },
            severity: 'critical',
          });
        }
      }
    }
  }
  return issues;
}

export function detectMissingUnitCost(lines: NormalizedLine[]): ValidationIssue[] {
  return lines
    .filter((l) => l.unitCostMaterial <= 0 && l.unitCostLabor <= 0 && l.quantity > 0)
    .map((l) => ({
      systemFamily: l.systemFamily,
      systemKw: l.systemKw,
      systemType: l.systemType,
      issueType: 'missing_unit_cost',
      equipmentRole: l.equipmentRole,
      description: `"${l.description}" (${l.section} ${l.itemCode}) has quantity ${l.quantity} but no material or labor unit cost.`,
      boqValue: { unitCostMaterial: l.unitCostMaterial, unitCostLabor: l.unitCostLabor },
      sizingValue: null,
      sourceCells: { boq: l.sourceCellOrRange },
      severity: 'critical',
    }));
}

export function detectInvalidQuantity(lines: NormalizedLine[]): ValidationIssue[] {
  return lines
    .filter((l) => !Number.isFinite(l.quantity) || l.quantity < 0)
    .map((l) => ({
      systemFamily: l.systemFamily,
      systemKw: l.systemKw,
      systemType: l.systemType,
      issueType: 'invalid_quantity',
      equipmentRole: l.equipmentRole,
      description: `"${l.description}" (${l.section} ${l.itemCode}) has an invalid quantity (${l.quantity}).`,
      boqValue: { quantity: l.quantity },
      sizingValue: null,
      sourceCells: { boq: l.sourceCellOrRange },
      severity: 'critical',
    }));
}

export function detectDuplicateLogicalItems(lines: NormalizedLine[]): ValidationIssue[] {
  const seen = new Map<string, NormalizedLine>();
  const issues: ValidationIssue[] = [];
  for (const l of lines) {
    const key = [l.systemFamily, l.systemKw, l.systemType, l.section, l.itemCode].join('::');
    const prior = seen.get(key);
    if (prior) {
      issues.push({
        systemFamily: l.systemFamily,
        systemKw: l.systemKw,
        systemType: l.systemType,
        issueType: 'duplicate_logical_item',
        equipmentRole: l.equipmentRole,
        description: `Duplicate entry for ${l.section} ${l.itemCode} ("${l.description}") — appears more than once for the same tier/system type.`,
        boqValue: { cell: l.sourceCellOrRange },
        sizingValue: { cell: prior.sourceCellOrRange },
        sourceCells: { boq: l.sourceCellOrRange, duplicateOf: prior.sourceCellOrRange },
        severity: 'warning',
      });
    } else {
      seen.set(key, l);
    }
  }
  return issues;
}

export function detectUnknownEquipment(lines: NormalizedLine[], knownRoles: readonly string[]): ValidationIssue[] {
  return lines
    .filter((l) => l.section === 'H' && l.equipmentRole && !knownRoles.includes(l.equipmentRole))
    .map((l) => ({
      systemFamily: l.systemFamily,
      systemKw: l.systemKw,
      systemType: l.systemType,
      issueType: 'unknown_equipment',
      equipmentRole: l.equipmentRole,
      description: `"${l.description}" has equipment role "${l.equipmentRole}", which is not one of the recognised Major Components roles.`,
      boqValue: { equipmentRole: l.equipmentRole },
      sizingValue: null,
      sourceCells: { boq: l.sourceCellOrRange },
      severity: 'warning',
    }));
}

/**
 * A formula cell (e.g. Standard's SIZING!AD10 IFS keyed off BOQ!C2) whose Sheets-computed
 * effectiveValue does not match the architecture's explicitly confirmed reference value for that
 * tier. Flagged as a warning (not critical): the confirmed facts are the trusted baseline, but a
 * live formula legitimately outranks a stale hand-transcribed reference if the workbook itself
 * changed since confirmation — an engineer needs to look, not have the run auto-blocked.
 */
export function detectFormulaOutputMismatches(
  lines: NormalizedLine[],
  confirmedByTier: Partial<Record<Tier, string>>,
  equipmentRole: string,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const l of lines) {
    if (l.equipmentRole !== equipmentRole || !l.sourceFormula) continue;
    const expected = confirmedByTier[l.systemKw];
    if (!expected) continue;
    const actual = String(l.sourceEffectiveValue ?? '').trim();
    if (actual && actual !== expected) {
      issues.push({
        systemFamily: l.systemFamily,
        systemKw: l.systemKw,
        systemType: l.systemType,
        issueType: 'formula_output_mismatch',
        equipmentRole,
        description: `Formula ${l.sourceFormula} at ${l.sourceCellOrRange} evaluates to "${actual}", but the confirmed model for ${l.systemKw} kW ${l.systemType} is "${expected}".`,
        boqValue: { effectiveValue: actual, formula: l.sourceFormula, cell: l.sourceCellOrRange },
        sizingValue: { confirmed: expected },
        sourceCells: { boq: l.sourceCellOrRange },
        severity: 'warning',
      });
    }
  }
  return issues;
}

export function runCommonValidation(
  lines: NormalizedLine[],
  sizing: SizingEquipmentRow[],
  knownEquipmentRoles: readonly string[],
): ValidationIssue[] {
  return [
    ...detectSourceDisagreements(sizing, lines),
    ...detectMissingUnitCost(lines),
    ...detectInvalidQuantity(lines),
    ...detectDuplicateLogicalItems(lines),
    ...detectUnknownEquipment(lines, knownEquipmentRoles),
  ];
}
