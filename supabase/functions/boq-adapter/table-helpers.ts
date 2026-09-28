// Small, pure helpers shared by parsers/standard.ts and parsers/huawei.ts for turning a
// SheetTable (types.ts) into typed rows. No Google/Deno dependency — safe to unit test directly.

import type { SheetTable, SheetTableRow, Tier } from './types.ts';

/** Finds a header column whose lower-cased text contains every one of `mustContain`. Returns -1
 *  if none matches. Header-text matching (rather than fixed column letters) is deliberate: the
 *  live workbook's exact column layout was not independently re-verified for every tab, and a
 *  parser that breaks loudly ("column not found" -> a validation issue) on a renamed header is
 *  far safer than one that silently reads the wrong column after a layout change upstream. */
export function findColumn(header: string[], mustContain: string[]): number {
  return header.findIndex((h) => mustContain.every((needle) => h.includes(needle)));
}

/** Locates the three tier-quantity columns (3/6/10 kW) for a given system-type keyword
 *  ("hybrid" or "grid") among the header row. Returns null for a tier whose column is absent
 *  rather than throwing, so a caller can report exactly which tier is unresolved. */
export function findTierColumns(header: string[], systemTypeKeyword: string): Record<Tier, number> {
  return {
    3: findColumn(header, [systemTypeKeyword, '3']),
    6: findColumn(header, [systemTypeKeyword, '6']),
    10: findColumn(header, [systemTypeKeyword, '10']),
  };
}

export function cellText(row: SheetTableRow, col: number): string {
  if (col < 0) return '';
  const c = row.cells[col];
  if (!c || c.value == null) return '';
  return String(c.value).trim();
}

export function cellNumber(row: SheetTableRow, col: number): number | null {
  if (col < 0) return null;
  const c = row.cells[col];
  if (!c || c.value == null || c.value === '') return null;
  const n = typeof c.value === 'number' ? c.value : Number(c.value);
  return Number.isFinite(n) ? n : null;
}

export function cellFormula(row: SheetTableRow, col: number): string | null {
  if (col < 0) return null;
  return row.cells[col]?.formula ?? null;
}

/** True for a row every cell of which is blank — the spacer-row convention sheets-sync's
 *  parseTab() already uses (index.ts of that function), repeated here for the same reason. */
export function isBlankRow(row: SheetTableRow): boolean {
  return row.cells.every((c) => c.value == null || String(c.value).trim() === '');
}

export function buildTable(tab: string, header: string[], rows: SheetTableRow[]): SheetTable {
  return { tab, header: header.map((h) => String(h || '').trim().toLowerCase()), rows };
}

/** 0-based column index -> A1 column letters ("A", "Z", "AA", ...). Same algorithm as
 *  sheets-inspect/index.ts's idxToCol, reimplemented locally per this function's isolation rule. */
export function colLetter(index: number): string {
  let s = '';
  let x = index + 1;
  while (x > 0) {
    const r = (x - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
}

/** Lowercased-substring equipment-role classifier shared by both families' parsers. Returns null
 *  for text that doesn't clearly identify a role — callers treat that as "unknown equipment"
 *  territory (validation.ts's detectUnknownEquipment) rather than guessing. */
export function classifyEquipmentRole(description: string): string | null {
  const d = description.toLowerCase();
  if (d.includes('batt') || d.includes('pylontech') || d.includes('fidus') || d.includes('luna2000-5-e0') || d.includes('luna 2000-5-e0')) return 'battery';
  if (d.includes('luna') && (d.includes('controller') || d.includes('c0'))) return 'controller';
  // SmartGuard and Backup Box are two distinct physical items (both confirmed Hybrid-only,
  // qty 1/1/1) — kept as separate roles so a source-disagreement check on one can never be
  // cross-matched against the other's quantity.
  if (d.includes('smartguard')) return 'smartguard';
  if (d.includes('backup box')) return 'backup';
  if (d.includes('inverter')) return d.includes('grid') || d.includes('ongrid') || d.includes('on-grid') ? 'grid_inverter' : 'hybrid_inverter';
  // Panel descriptions in these workbooks don't reliably contain the literal word "panel" (e.g.
  // "JA Solar 630W JAM66D45 LB N-Type Double Glass Bifacial") — matched instead by the module
  // vocabulary that co-occurs with a wattage figure.
  if (/\d{3,4}\s*w\b/.test(d) && (d.includes('panel') || d.includes('bifacial') || d.includes('mono') || d.includes('n-type') || d.includes('glass'))) {
    return 'panel';
  }
  return null;
}
