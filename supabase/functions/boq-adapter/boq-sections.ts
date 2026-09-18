// Shared BOQ section-splitting and unit-cost lookup helpers used by both parsers/standard.ts and
// parsers/huawei.ts. Both workbooks share the same A1-H section contract (confirmed in
// docs/dual-sheet-boq-continuation.md: "Huawei uses the same client-facing A1-H summary contract
// as Standard").

import type { SheetTable, SheetTableRow } from './types.ts';
import { cellText, isBlankRow } from './table-helpers.ts';

export interface SectionDef {
  code: string;
  title: string;
}

// Section codes/titles only — reference metadata for locating section-header rows inside a BOQ
// tab, never pricing. Transcribed from the already-reconciled BOQ_EXCEL_SECTIONS structure
// (index.html), which docs/dual-sheet-boq-continuation.md confirms matches the live Standard
// sheet section-for-section outside of Section F.
export const SECTION_DEFS: SectionDef[] = [
  { code: 'A1', title: 'GENERAL REQUIREMENTS' },
  { code: 'B', title: 'PV MOUNTING STRUCTURE' },
  { code: 'C', title: 'DC CABLES AND ACCESSORIES' },
  { code: 'D', title: 'AC CABLES & ACCESSORIES' },
  { code: 'E', title: 'CONDUITS, PULLBOXES & CABLETRAYS' },
  { code: 'F', title: 'PANELBOARDS & PROTECTIVE DEVICES' },
  { code: 'G', title: 'GROUNDING SYSTEM' },
  { code: 'H', title: 'MAJOR COMPONENTS' },
];

function matchSectionHeader(text: string): SectionDef | null {
  if (!text) return null;
  const up = text.toUpperCase();
  return SECTION_DEFS.find((s) => up.includes(s.title)) ?? null;
}

/**
 * Splits a BOQ tab's rows into per-section item rows by locating section-header marker rows
 * (rows whose lookup column contains one of SECTION_DEFS' titles) and collecting the non-blank
 * rows that follow until the next marker. A row before the first marker or after the last
 * section's rows is not assigned to any section.
 */
export function splitIntoSections(rows: SheetTableRow[], markerCol = 0): Map<string, SheetTableRow[]> {
  const sections = new Map<string, SheetTableRow[]>();
  let current: string | null = null;
  for (const row of rows) {
    const marker = matchSectionHeader(cellText(row, markerCol));
    if (marker) {
      current = marker.code;
      if (!sections.has(current)) sections.set(current, []);
      continue;
    }
    if (current && !isBlankRow(row)) sections.get(current)!.push(row);
  }
  return sections;
}

export interface UnitCostLookupResult {
  value: number;
  columnUsed: string;
  cell: string | null;
}

/**
 * Resolves a BOQ item's unit cost from the Quotation tab by matching its description against the
 * Quotation tab's item/description column, preferring the "STEC ACTUAL" column and falling back
 * to "STEC PREVIOUS" / an "AVERAGE" column exactly as index.html's PANEL_CATALOG comment already
 * documents the live workbook doing ("Where that formula returns 0 because the current
 * supplier-tabulation row is blank, the catalog uses the same workbook's STEC previous/average
 * cost instead"). Returns null (never 0) when no match is found at all, so a genuinely-unpriced
 * item is reported by validation.ts's detectMissingUnitCost rather than silently priced at zero.
 */
export function lookupUnitCost(quotation: SheetTable, description: string): UnitCostLookupResult | null {
  const descCol = quotation.header.findIndex((h) => h.includes('item') || h.includes('description') || h.includes('model'));
  if (descCol < 0) return null;

  // Confirmed by live inspection (2026-09-18): the real Quotation header abbreviates this column
  // "STEC (Prev)", not "STEC Previous" — matching only the full word would never resolve it.
  const priceCols: Array<{ label: string; idx: number }> = [
    { label: 'stec actual', idx: quotation.header.findIndex((h) => h.includes('stec') && h.includes('actual')) },
    { label: 'stec previous', idx: quotation.header.findIndex((h) => h.includes('stec') && (h.includes('prev'))) },
    { label: 'average', idx: quotation.header.findIndex((h) => h.includes('average')) },
  ].filter((c) => c.idx >= 0);
  if (!priceCols.length) return null;

  // Confirmed by live inspection (2026-09-18): the live sheet's spacing between a number and its
  // unit can differ from the reference text (e.g. "51.2 V" vs "51.2V") with no other difference —
  // collapsing all whitespace before comparing is a safe, generic normalization (not a per-product
  // alias) that absorbs this without loosening the match in any other way.
  const normalize = (s: string) => s.trim().toLowerCase().replace(/\s+/g, '');
  const needle = description.trim().toLowerCase();
  const needleNormalized = normalize(description);
  const row = quotation.rows.find((r) => {
    const t = cellText(r, descCol).toLowerCase();
    if (t && (t === needle || t.includes(needle) || needle.includes(t))) return true;
    const tNormalized = normalize(t);
    return !!tNormalized && (tNormalized === needleNormalized || tNormalized.includes(needleNormalized) || needleNormalized.includes(tNormalized));
  });
  if (!row) return null;

  for (const col of priceCols) {
    const cell = row.cells[col.idx];
    const n = cell && cell.value != null && cell.value !== '' ? Number(cell.value) : NaN;
    if (Number.isFinite(n) && n > 0) {
      return { value: n, columnUsed: col.label, cell: null };
    }
  }
  return null;
}
