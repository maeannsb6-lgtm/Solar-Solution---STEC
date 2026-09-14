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
  /**
   * Only meaningful on a keyField. A blank cell normally makes rowKey() refuse the row
   * ("incomplete identifier"). An optional key field instead contributes a fixed '*' token,
   * so a blank means "applies to every value of this field" rather than "unidentifiable row".
   * Used by cable_rules.system_size: the AC allowance is the same at every capacity, and a
   * single row with a blank System Size cell (matching the database's NULL system_size) is
   * safer than asking an engineer to keep three duplicate per-tier rows in sync by hand.
   */
  optional?: boolean;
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

  // Cable rules are keyed by (system_family, cable_type, system_size). system_size is optional —
  // see FieldMap.optional above — because the AC allowance applies at every capacity today
  // (migration 0016 seeds it as a single system_size=NULL row) while DC has one row per tier.
  // allowCreate is true, unlike calculation_rules: a new capacity tier, or eventually a new
  // HUAWEI-family row, is a legitimate Sheet edit that this project's own spec expects engineers
  // to make without touching code — see 0016_cable_rules.sql's header comment.
  cable_rules: {
    tab: 'Cable Rules',
    table: 'cable_rules',
    keyFields: [
      { sheet: 'System Family', column: 'system_family', type: 'text', validate: (v) => v === 'STANDARD' || v === 'HUAWEI' },
      { sheet: 'Cable Type', column: 'cable_type', type: 'text', validate: (v) => v === 'AC' || v === 'DC' },
      { sheet: 'System Size', column: 'system_size', type: 'number', validate: isPositiveNumber, optional: true },
    ],
    fields: [
      { sheet: 'Included Length', column: 'included_length', type: 'number', validate: isNonNegativeNumber },
      { sheet: 'Extra Rate', column: 'extra_rate', type: 'number', validate: isNonNegativeNumber },
      { sheet: 'Active', column: 'active', type: 'boolean' },
    ],
    allowCreate: true,
  },
};

// ---------------------------------------------------------------------------
// The CONFIG tab is a different shape from everything above: one Supabase row
// (app_settings.engineering_config) holds MANY sync-able sub-keys as a single jsonb blob, rather
// than one row per record. It is handled by a separate, smaller code path in index.ts
// (see CONFIG_KEYS / syncConfigTab) that reuses the same preview/apply/history machinery but
// diffs individual jsonb keys instead of ENTITY_MAPS rows. Declared here, next to ENTITY_MAPS,
// so the full set of what this integration can touch is visible in one file.
// ---------------------------------------------------------------------------
export interface ConfigKeyMap {
  /** Row identity in the CONFIG tab's KEY column. */
  key: string;
  /** Sub-key inside app_settings.engineering_config's jsonb value. */
  field: string;
  type: 'number' | 'boolean';
  validate?: (v: number) => boolean;
}

const isVatOrMarkupPct = (v: number) => isFinite(v) && v >= 0 && v <= 100;

export const CONFIG_KEYS: ConfigKeyMap[] = [
  { key: 'vat_rate',                  field: 'vatRatePct',          type: 'number', validate: isVatOrMarkupPct },
  { key: 'markup_rate',               field: 'markupRatePct',       type: 'number', validate: isVatOrMarkupPct },
  { key: 'labor_rate_per_kwp',        field: 'laborRatePerKwp',     type: 'number', validate: isNonNegativeNumber },
  { key: 'battery_labor_cost',        field: 'batteryLaborCost',    type: 'number', validate: isNonNegativeNumber },
  { key: 'capacity_factor',           field: 'capacityFactor',      type: 'number', validate: (v) => isFinite(v) && v > 0 && v <= 100 },
  { key: 'peak_sun_hours',            field: 'peakSunHours',        type: 'number', validate: (v) => isFinite(v) && v > 0 && v <= 24 },
  { key: 'general_requirements_base', field: 'generalRequirementsBase', type: 'number', validate: isNonNegativeNumber },
  { key: 'ac_wire_rate_per_meter',    field: 'acWireRatePerMeter',  type: 'number', validate: isNonNegativeNumber },
  { key: 'dc_wire_rate_per_meter',    field: 'dcWireRatePerMeter',  type: 'number', validate: isNonNegativeNumber },
];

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
    if (v === undefined || v === null || v === '') {
      // An optional key field left blank means "applies to every value of this field", not
      // "unidentifiable row" — contributes a fixed token so every such row (Sheet or DB) lands
      // on the same key instead of being dropped as incomplete.
      if (kf.optional) { parts.push('*'); continue; }
      return null;
    }
    if (kf.validate && !kf.validate(kf.type === 'number' ? Number(v) : v)) return null;
    parts.push(String(kf.type === 'number' ? Number(v) : v).toLowerCase());
  }
  return parts.join('::');
}
