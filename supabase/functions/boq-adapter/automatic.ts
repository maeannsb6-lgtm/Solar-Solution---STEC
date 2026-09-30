import type { NormalizedLine, ValidationIssue } from './types.ts';

const sections = ['A1', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
export const scopeKey = (kw: number, type: string, criticalLoads: boolean) => `${kw}:${type}:${criticalLoads ? 'yes' : 'no'}`;

// Approve complete, priced scopes from the server-read workbook only. A problem in one
// scope must neither approve bad prices nor prevent a different valid scope being used.
export function automaticScopes(lines: NormalizedLine[], issues: ValidationIssue[]) {
  const groups = new Map<string, NormalizedLine[]>();
  for (const line of lines) {
    const key = scopeKey(line.systemKw, line.systemType, Boolean(line.criticalLoads));
    groups.set(key, [...(groups.get(key) || []), line]);
  }
  const accepted: NormalizedLine[] = [];
  const availableScopes: string[] = [];
  for (const [key, rows] of groups) {
    const first = rows[0];
    const critical = issues.some(i => i.severity === 'critical'
      && i.systemFamily === first.systemFamily
      && (i.systemKw == null || i.systemKw === first.systemKw)
      && (i.systemType == null || i.systemType === first.systemType));
    const requiredRoles = first.systemType === 'hybrid'
      ? ['panel', 'hybrid_inverter', 'battery'] : ['panel', 'grid_inverter'];
    if (critical || rows.some(r => r.needsEngineerConfirmation)) continue;
    if (!sections.every(section => rows.some(r => r.section === section))) continue;
    if (!requiredRoles.every(role => rows.some(r => r.equipmentRole === role && r.quantity > 0 && r.unitCostMaterial > 0))) continue;
    if (rows.some(r => ![r.quantity, r.unitCostMaterial, r.unitCostLabor, r.profitRate, r.extendedMaterial, r.extendedLabor].every(Number.isFinite)
      || r.quantity < 0 || r.unitCostMaterial < 0 || r.unitCostLabor < 0 || r.profitRate < 0 || r.profitRate >= 5
      || (r.quantity > 0 && r.unitCostMaterial + r.unitCostLabor <= 0))) continue;
    if (new Set(rows.map(r => `${r.section}:${r.itemCode}`)).size !== rows.length) continue;
    availableScopes.push(key);
    accepted.push(...rows);
  }
  return { lines: accepted, availableScopes };
}

export function snapshotRow(l: NormalizedLine) {
  return {
    system_family: l.systemFamily, system_kw: l.systemKw, system_type: l.systemType, critical_loads: Boolean(l.criticalLoads),
    section: l.section, item_code: l.itemCode, description: l.description,
    quantity: l.quantity, unit: l.unit, unit_cost_material: l.unitCostMaterial,
    unit_cost_labor: l.unitCostLabor, profit_rate: l.profitRate,
    extended_material: l.extendedMaterial, extended_labor: l.extendedLabor,
    equipment_role: l.equipmentRole, is_hybrid_only: l.isHybridOnly,
    source_workbook_id: l.sourceWorkbookId, source_tab: l.sourceTab,
    source_cell_or_range: l.sourceCellOrRange, source_formula: l.sourceFormula,
    source_effective_value: l.sourceEffectiveValue, needs_engineer_confirmation: false,
  };
}
