// THE mapping layer between the Google Sheet and Supabase. One file, deliberately.
//
// The rule this file exists to enforce: a row is identified by a STABLE BUSINESS KEY, never by
// its position in the sheet. If matching were positional, inserting a row at the top of the
// Products tab would silently re-point every product at the wrong database record and the sync
// would confidently overwrite correct prices with the neighbouring product's. Row order in the
// Sheet is therefore irrelevant here; only the key column matters.
//
// Adding a syncable field is a change to SHEETS ONLY — the Edge Function reads this table and
// has no per-field knowledge of its own.

export type FieldType = 'number' | 'text' | 'boolean';

export interface FieldMap {
  /** Column header as it appears in row 1 of the sheet tab. Matched case-insensitively. */
  sheet: string;
  /** Column name in the Supabase table. */
  column: string;
  type: FieldType;
  /** Rejected if false. Runs before anything is compared or written. */
  validate?: (v: unknown) => boolean;
}

export interface EntityMap {
  /** Sheet tab name. */
  tab: string;
  /** Supabase table. */
  table: string;
  /**
   * Column(s) forming the stable identity of a row, in BOTH systems. Matching is by these
   * values, never by row index.
   */
  keyFields: FieldMap[];
  /** Fields the sync is allowed to compare and update. Anything not listed is never touched. */
  fields: FieldMap[];
  /** Whether a key present in the Sheet but absent from Supabase may be created. */
  allowCreate: boolean;
}

const isPositiveNumber = (v: unknown) => typeof v === 'number' && isFinite(v) && v > 0;
const isNonNegativeNumber = (v: unknown) => typeof v === 'number' && isFinite(v) && v >= 0;
const isNonEmptyText = (v: unknown) => typeof v === 'string' && v.trim().length > 0;

export const ENTITY_MAPS: Record<string, EntityMap> = {
  // Products are keyed by category+model. `model` alone is not safe: nothing in the schema stops
  // a panel and an inverter sharing a model string, and 0003's category CHECK means the pair is
  // what actually identifies a catalogue entry.
  products: {
    tab: 'Products',
    table: 'products',
    keyFields: [
      { sheet: 'Category', column: 'category', type: 'text', validate: (v) => v === 'panel' || v === 'inverter' || v === 'battery' },
      { sheet: 'Model', column: 'model', type: 'text', validate: isNonEmptyText },
    ],
    fields: [
      { sheet: 'Brand', column: 'brand', type: 'text' },
      { sheet: 'Wattage/Capacity', column: 'wattage_or_capacity', type: 'number', validate: isNonNegativeNumber },
      { sheet: 'Unit Price', column: 'unit_price', type: 'number', validate: isNonNegativeNumber },
      { sheet: 'Active', column: 'active', type: 'boolean' },
    ],
    allowCreate: true,
  },

  // Pricing packages are keyed by their capacity — the tier IS the identity, and
  // getEffectivePackages() looks them up by `Number(system_kw) === tier`.
  pricing_packages: {
    tab: 'Pricing',
    table: 'pricing_packages',
    keyFields: [
      { sheet: 'System kW', column: 'system_kw', type: 'number', validate: isPositiveNumber },
    ],
    fields: [
      { sheet: 'Base Price', column: 'base_price', type: 'number', validate: isNonNegativeNumber },
      { sheet: 'Installation Price', column: 'installation_price', type: 'number', validate: isNonNegativeNumber },
      { sheet: 'Additional Costs', column: 'additional_costs', type: 'number', validate: isNonNegativeNumber },
      { sheet: 'Total Price', column: 'total_price', type: 'number', validate: isNonNegativeNumber },
      { sheet: 'Active', column: 'active', type: 'boolean' },
    ],
    allowCreate: true,
  },

  // Recommendation rules are keyed by their lower bound, which is unique across a valid rule set
  // (migration 0016 forbids overlapping active ranges, so two active rules cannot share a floor).
  //
  // allowCreate is false, and that is a deliberate asymmetry. A partially-filled or
  // wrongly-sorted Recommendation tab would otherwise introduce brand-new sizing bands that
  // silently change what the site quotes. Editing an existing threshold from the Sheet is
  // reversible and visible; inventing bands is not. New rules are added in the Admin UI, where
  // the overlap and priority checks run against the live set in front of the person adding them.
  calculation_rules: {
    tab: 'Recommendation Rules',
    table: 'calculation_rules',
    keyFields: [
      { sheet: 'Min Bill', column: 'min_value', type: 'number', validate: isNonNegativeNumber },
    ],
    fields: [
      { sheet: 'Max Bill', column: 'max_value', type: 'number', validate: isPositiveNumber },
      { sheet: 'Recommended kW', column: 'recommended_kw', type: 'number', validate: isPositiveNumber },
      { sheet: 'Priority', column: 'priority', type: 'number', validate: isNonNegativeNumber },
      { sheet: 'Active', column: 'active', type: 'boolean' },
    ],
    allowCreate: false,
  },
};

/** Sheet cell -> typed JS value. Returns undefined for "blank", which the caller treats as
 *  "the Sheet is not expressing an opinion about this field" rather than as a null to write. */
export function coerce(raw: unknown, type: FieldType): unknown {
  if (raw === null || raw === undefined) return undefined;
  const s = String(raw).trim();
  if (s === '') return undefined;
  if (type === 'number') {
    // Tolerates the currency and thousands separators a real pricing spreadsheet contains
    // ("₱ 469,608.89"). A value that is not a number after that is left as NaN so validate()
    // rejects it loudly, rather than being coerced to 0 and quietly zeroing a price.
    const n = Number(s.replace(/[₱$,\s]/g, ''));
    return isFinite(n) ? n : NaN;
  }
  if (type === 'boolean') {
    const t = s.toLowerCase();
    if (['true', 'yes', 'y', '1', 'active'].includes(t)) return true;
    if (['false', 'no', 'n', '0', 'inactive'].includes(t)) return false;
    return undefined;
  }
  return s;
}

/** Stable identity string for a row, from either side. Order follows keyFields, so both sides
 *  always produce the same key for the same logical record. */
export function rowKey(map: EntityMap, get: (column: string) => unknown): string | null {
  const parts: string[] = [];
  for (const kf of map.keyFields) {
    const v = get(kf.column);
    if (v === undefined || v === null || v === '') return null;
    if (kf.validate && !kf.validate(kf.type === 'number' ? Number(v) : v)) return null;
    parts.push(String(kf.type === 'number' ? Number(v) : v).toLowerCase());
  }
  return parts.join('::');
}
