-- Phase 2 — makes the last block of EDITABLE engineering/business configuration canonical in
-- Supabase instead of existing only as hardcoded constants in index.html.
--
-- WHAT WAS STILL DUPLICATED
-- -------------------------
-- calculation_rules / pricing_packages / products already had a Supabase source, and index.html
-- already prefers them via getEffective*() with the hardcoded constants as an offline fallback.
-- Two groups had NO database path at all — they were reachable only by editing index.html and
-- redeploying, which is exactly the "Admin change does not reach the website" problem:
--
--   1. The commercial/engineering rate block (state defaults, index.html):
--        capacityFactor 80, peakSunHours 4, vatRatePct 12, markupRatePct 35,
--        laborRatePerKwp 5000, batteryLaborCost 5000,
--        acWireRatePerMeter 180, dcWireRatePerMeter 150
--   2. The BOQ interpolation anchors ANCHOR_6 / ANCHOR_10 — the per-line material costs
--      (mounting, DC/AC cables, conduits, grounding, protective devices) that buildCustomPackage()
--      lerps between for any non-verified capacity. These are supplier prices; they move.
--
-- The app_settings table (0003) already existed for exactly this and was never populated.
--
-- VALUES BELOW ARE TRANSCRIBED, NOT INVENTED
-- ------------------------------------------
-- Every number here is copied verbatim from the current constants in index.html so that seeding
-- this table changes NOTHING about the app's output. The database simply becomes the place those
-- same numbers now come from. Cross-check before applying if index.html has since moved:
--   state defaults       -> index.html:3057-3062 `capacityFactor: 80,` .. `batteryLaborCost: 5000,`
--   wire rate defaults   -> index.html:3919-3930 WIRE_RATE_SOURCES.ac.rate / .dc.rate
--   generalRequirements  -> index.html:4293 `4500 + 5000 + 10000 + 5000 + ...`
--   ANCHOR_6 / ANCHOR_10 -> index.html:3617-3618
--
-- `on conflict (key) do nothing` — this seeds a value only when the key is absent. Re-running the
-- migration, or applying it to a project where an admin has already tuned these numbers, must
-- never silently revert an admin's edit back to the shipped default.
--
-- What stays in CODE (deliberately not moved here): the algorithms themselves — the lerp
-- interpolation in buildCustomPackage(), selectPackageTier()'s 3/6/10 banding, pickInverter()'s
-- first-fit-by-rating search, ceilToHalf(), MAX_SELECTABLE_INVERTER_QTY, and the entire Huawei
-- BOQ profile system (HUAWEI_BOQ_PROFILES / HUAWEI_GRID_TIED_BOQ_PROFILES / buildHuaweiBoq()),
-- which is out of scope for this migration. Those are engineering logic, not business
-- configuration; putting them in a table would make the calculation unreviewable without buying
-- anything.

-- ============================================================================
-- 1. Commercial + system-performance rates.
--    These act as the DEFAULTS a new project starts from. A per-project override made in
--    Advanced Settings still lives on that project's own state/snapshot and is NOT written
--    back here — one client's negotiated markup must never become the company default.
-- ============================================================================
insert into app_settings (key, value) values (
  'engineering_config',
  jsonb_build_object(
    'capacityFactor',     80,
    'peakSunHours',        4,
    'vatRatePct',         12,
    'markupRatePct',      35,
    'laborRatePerKwp',  5000,
    'batteryLaborCost', 5000,
    'acWireRatePerMeter', 180,
    'dcWireRatePerMeter', 150,
    -- Flat general-requirements allowance for a non-verified (custom-capacity) system, added to
    -- the VAT-exclusive subtotal before VAT and markup. Inline in buildBoq() (index.html:4293) as
    -- the unnamed expression `4500 + 5000 + 10000 + 5000`, which the BOQ line description
    -- ("mobilisation, permits, testing and commissioning") identifies as four cost items.
    -- Stored as the TOTAL rather than four fields: the four figures are only ever summed, and
    -- the code carries no mapping saying which figure is which item — splitting them would mean
    -- inventing that mapping and risking mislabeled amounts. 4500+5000+10000+5000 = 24500.
    'generalRequirementsBase', 24500
  )
)
on conflict (key) do nothing;

-- ============================================================================
-- 2. BOQ interpolation anchors.
--    designKwp is the anchor's own design capacity and is part of the interpolation geometry —
--    it is stored with the anchor so an admin who re-costs a package cannot accidentally leave
--    the cost and the capacity it was measured at out of sync.
-- ============================================================================
insert into app_settings (key, value) values (
  'boq_anchor_6',
  jsonb_build_object(
    'designKwp',          6.3,
    'mounting',          8988,
    'dcCables',          5506,
    'acCables',          4170,
    'conduits',       9524.25,
    'grounding',       2937.4,
    'protectiveHybrid', 20640,
    'protectiveGrid',    3180
  )
)
on conflict (key) do nothing;

insert into app_settings (key, value) values (
  'boq_anchor_10',
  jsonb_build_object(
    'designKwp',        10.08,
    'mounting',         14802,
    'dcCables',        6691.2,
    'acCables',          9030,
    'conduits',       9524.25,
    'grounding',       2937.4,
    'protectiveHybrid', 20340,
    'protectiveGrid',    3340
  )
)
on conflict (key) do nothing;

-- ============================================================================
-- VERIFICATION (manual; nothing below runs as part of the migration)
--
--   select key, jsonb_pretty(value), updated_at from app_settings
--   where key in ('engineering_config', 'boq_anchor_6', 'boq_anchor_10') order by key;
--
-- Expect three rows whose numbers match index.html's constants exactly. If they do, seeding is
-- a no-op behaviourally: getEffectiveEngineeringConfig() / getEffectiveAnchors() in index.html
-- will resolve to the same figures the hardcoded fallback produced before this migration.
--
-- Writes to this table are gated by 0004's `admin can manage app settings` policy
-- (is_active_admin()) plus the base grants added in 0014; reads are public by design — these are
-- published commercial rates, not secrets. Never put an API key or credential in app_settings:
-- the anon role can SELECT every row in this table.
-- ============================================================================
