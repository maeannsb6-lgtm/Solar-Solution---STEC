// Shared types for the boq-adapter Edge Function (Phase 1: read-only Standard/Huawei BOQ
// snapshot pipeline). Deliberately has zero dependency on sheets-sync/sheets-inspect — same
// isolation reasoning those two already use against each other (see their file headers): this is
// a new, additive pipeline and must not be able to break the load-bearing sync path by editing a
// shared file.

export type SystemFamily = 'standard' | 'huawei';
export type SystemType = 'hybrid' | 'ongrid';
export type Tier = 3 | 6 | 10;

export const TIERS: Tier[] = [3, 6, 10];

// One cell as read back from the Google Sheets API in "grid" form (raw/formula/effective/
// formatted all present) — same shape sheets-inspect/index.ts already proved out for this exact
// purpose. Kept independent here rather than imported, per the isolation note above.
export interface SheetCell {
  cell: string; // e.g. "C14"
  row: number; // 0-based, relative to the read range
  col: number; // 0-based, relative to the read range
  rawValue: string | number | boolean | null;
  formula: string | null;
  effectiveValue: string | number | boolean | null;
  formattedValue: string | null;
}

// A tab reduced to a simple header-driven table: header row (lower-cased, trimmed) + data rows,
// each cell carrying its effective value AND (when present) its formula/provenance. This is the
// shape every parser function in parsers/*.ts actually consumes — deliberately NOT the raw Google
// API response — so parsing logic is pure, fixture-testable, and has no fetch/auth dependency.
export interface SheetTable {
  tab: string;
  header: string[]; // lower-cased, trimmed
  rows: SheetTableRow[];
}
export interface SheetTableRow {
  rowNumber: number; // 1-based sheet row number, for provenance (source_cell_or_range)
  cells: Array<{
    value: string | number | boolean | null;
    formula: string | null;
  }>;
}

// The normalized shape every parser produces — the direct precursor of a boq_approved_lines row
// (0027 migration), minus the columns the database itself assigns (id, config_version, active,
// created_at, updated_at).
export interface NormalizedLine {
  systemFamily: SystemFamily;
  systemKw: Tier;
  systemType: SystemType;
  criticalLoads?: boolean;
  section: string;
  itemCode: string;
  description: string;
  quantity: number;
  unit: string | null;
  unitCostMaterial: number;
  unitCostLabor: number;
  profitRate: number;
  extendedMaterial: number;
  extendedLabor: number;
  equipmentRole: string | null;
  isHybridOnly: boolean;
  sourceWorkbookId: string;
  sourceTab: string;
  sourceCellOrRange: string | null;
  sourceFormula: string | null;
  sourceEffectiveValue: unknown;
  needsEngineerConfirmation: boolean;
}

export type ValidationIssueType =
  | 'source_disagreement'
  | 'unresolved_model_mapping'
  | 'missing_unit_cost'
  | 'invalid_quantity'
  | 'duplicate_logical_item'
  | 'unknown_equipment'
  | 'formula_output_mismatch';

export type ValidationSeverity = 'info' | 'warning' | 'critical';

export interface ValidationIssue {
  systemFamily: SystemFamily;
  systemKw: Tier | null;
  systemType: SystemType | null;
  issueType: ValidationIssueType;
  equipmentRole: string | null;
  description: string;
  boqValue: unknown;
  sizingValue: unknown;
  sourceCells: unknown;
  severity: ValidationSeverity;
}

// The full result of parsing one family's workbook for one systemType (hybrid or ongrid),
// across whichever tiers were resolvable. Both parsers (standard.ts, huawei.ts) return this shape
// so index.ts's preview/diff/approve orchestration is family-agnostic.
export interface ParsedWorkbookResult {
  lines: NormalizedLine[];
  issues: ValidationIssue[];
}
