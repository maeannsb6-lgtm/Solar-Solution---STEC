(function (root) {
  'use strict';
  const REQUIRED_SECTIONS = ['A1', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const SECTION_ORDER = ['A1', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const money = value => Math.round((Number(value) + 1e-8) * 100) / 100;
  const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;

  function lineTotal(row) {
    const quantity = number(row.quantity);
    const material = row.extended_material != null && Number.isFinite(Number(row.extended_material)) ? Number(row.extended_material) : quantity * number(row.unit_cost_material);
    const labor = row.extended_labor != null && Number.isFinite(Number(row.extended_labor)) ? Number(row.extended_labor) : quantity * number(row.unit_cost_labor);
    return money((material + labor) * (1 + number(row.profit_rate)));
  }

  function getScope(rows, family, systemKw, systemType, criticalLoads) {
    if (!Array.isArray(rows)) return null;
    const scoped = rows.filter(row => row.active !== false && row.system_family === family
      && Number(row.system_kw) === Number(systemKw) && row.system_type === systemType
      && Boolean(row.critical_loads) === Boolean(criticalLoads));
    if (!scoped.length || scoped.some(row => row.needs_engineer_confirmation)) return null;
    const sections = new Set(scoped.map(row => String(row.section || '').toUpperCase()));
    if (!REQUIRED_SECTIONS.every(section => sections.has(section))) return null;
    const versions = [...new Set(scoped.map(row => row.config_version).filter(Boolean))].sort();
    // A proposal option is frozen against exactly one approved snapshot. Mixing active rows from
    // different approval batches would make the version provenance ambiguous and is rejected.
    if (versions.length !== 1) return null;
    const approvedAt = scoped.map(row => row.updated_at).filter(Boolean).sort().pop() || null;
    return { family, systemKw: Number(systemKw), systemType, criticalLoads: Boolean(criticalLoads), rows: scoped, versions, approvedAt };
  }

  function getComponents(snapshot) {
    if (!snapshot) return null;
    const byRole = role => snapshot.rows.find(row => row.equipment_role === role || row.item_code === role);
    const panel = byRole('panel');
    const inverter = byRole(snapshot.systemType === 'hybrid' ? 'hybrid_inverter' : 'grid_inverter');
    const battery = byRole('battery');
    if (!panel || !inverter || (snapshot.systemType === 'hybrid' && !battery)) return null;
    return { panel, inverter, battery: battery || null };
  }

  function buildSections(snapshot) {
    if (!snapshot) return [];
    const grouped = new Map();
    for (const row of snapshot.rows) {
      const code = String(row.section || 'OTHER').toUpperCase();
      if (!grouped.has(code)) grouped.set(code, []);
      const totalAmount = lineTotal(row);
      grouped.get(code).push({
        itemNo: grouped.get(code).length + 1, description: row.description,
        qty: number(row.quantity), qtyDisplay: String(number(row.quantity)), unit: row.unit || 'unit',
        materialUnitCost: number(row.unit_cost_material), laborUnitCost: number(row.unit_cost_labor),
        materialUnitCostDisplay: number(row.unit_cost_material).toFixed(2),
        laborUnitCostDisplay: number(row.unit_cost_labor) ? number(row.unit_cost_labor).toFixed(2) : 'â€”',
        materialTotal: totalAmount, laborTotal: 0, materialTotalDisplay: totalAmount.toFixed(2),
        laborTotalDisplay: 'â€”', totalAmount, amountDisplay: totalAmount.toFixed(2),
        sourceTab: row.source_tab || null, sourceCellOrRange: row.source_cell_or_range || null,
        configVersion: row.config_version || null,
      });
    }
    return [...grouped.entries()].sort((a, b) => {
      const ai = SECTION_ORDER.indexOf(a[0]), bi = SECTION_ORDER.indexOf(b[0]);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    }).map(([code, lines]) => {
      const subtotal = money(lines.reduce((sum, line) => sum + line.totalAmount, 0));
      return { code, title: code === 'H' ? 'MAJOR COMPONENTS' : 'APPROVED BOQ SECTION ' + code,
        summary: 'Approved Google Sheets snapshot', lines, subtotal,
        subtotalLabel: 'SUB TOTAL ' + code, subtotalDisplay: subtotal.toFixed(2) };
    });
  }

  function freezeRows(snapshot) {
    if (!snapshot) return [];
    return snapshot.rows.map(row => ({
      systemFamily: row.system_family,
      systemKw: number(row.system_kw),
      systemType: row.system_type,
      criticalLoads: Boolean(row.critical_loads),
      section: String(row.section || '').toUpperCase(),
      itemCode: row.item_code,
      description: row.description,
      quantity: number(row.quantity),
      unit: row.unit || null,
      unitCostMaterial: number(row.unit_cost_material),
      unitCostLabor: number(row.unit_cost_labor),
      profitRate: number(row.profit_rate),
      extendedMaterial: number(row.extended_material),
      extendedLabor: number(row.extended_labor),
      equipmentRole: row.equipment_role || null,
      sourceWorkbookId: row.source_workbook_id || null,
      sourceTab: row.source_tab || null,
      sourceCellOrRange: row.source_cell_or_range || null,
      configVersion: row.config_version,
      totalAmount: lineTotal(row),
    }));
  }

  const api = { REQUIRED_SECTIONS, lineTotal, getScope, getComponents, buildSections, freezeRows };
  root.ApprovedBoqRuntime = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
