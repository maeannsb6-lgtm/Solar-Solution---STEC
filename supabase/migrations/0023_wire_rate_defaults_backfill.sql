-- Finalises the AC/DC wire material rates introduced in 0022_electrical_runs_critical_loads.sql.
--
-- WHY A SECOND MIGRATION INSTEAD OF EDITING 0022_electrical_runs_critical_loads.sql
-- 0022_electrical_runs_critical_loads.sql was authored in two stages. Its first form added
-- system_configurations.ac_wire_rate_per_meter / dc_wire_rate_per_meter with NO column default,
-- matching an app build whose in-memory rates were 0 ("not configured yet"). Rows written during
-- that window therefore hold NULL (never supplied) or 0 (supplied by the uninitialised build).
-- Its current form ships `default 180` / `default 150`.
--
-- If 0022 has NOT yet run anywhere, it alone is sufficient: PostgreSQL 11+ (this project is on
-- 17.6) materialises a non-volatile DEFAULT onto existing rows as part of ADD COLUMN, so every
-- pre-existing system_configurations row is created holding 180 / 150. This migration is then a
-- no-op beyond re-asserting the defaults.
--
-- If 0022 HAS already run in its first form, `add column if not exists` in it can never
-- retro-fit the default, and the applied migration must not be edited or re-run. Everything
-- below repairs exactly that case, and is written to be harmless in either.

-- ---------------------------------------------------------------------------
-- 1. Guarantee the columns exist and carry the shipped material-rate defaults.
--    ALTER ... SET DEFAULT is idempotent and, unlike ADD COLUMN, still applies when the column
--    was created earlier without one. It affects FUTURE inserts only — existing rows are handled
--    by the guarded backfill in step 2.
-- ---------------------------------------------------------------------------
alter table system_configurations add column if not exists ac_wire_rate_per_meter numeric default 180;
alter table system_configurations add column if not exists dc_wire_rate_per_meter numeric default 150;

alter table system_configurations alter column ac_wire_rate_per_meter set default 180;
alter table system_configurations alter column dc_wire_rate_per_meter set default 150;

-- ---------------------------------------------------------------------------
-- 2. ONE-TIME backfill of rates left behind by the uninitialised implementation.
--
--    Guarded by an app_settings marker rather than by the data itself, because the data cannot
--    distinguish "0 because the old build never configured a rate" from "0 because an admin
--    deliberately zeroed this conductor". Before the marker exists, every 0 is the former; after
--    it exists, a 0 must be respected as the latter. The guard is what makes "one-time" true
--    even if this migration is replayed against an already-migrated database.
--
--    NULL and 0 are both treated as uninitialised, per the two shapes the previous build could
--    leave behind. Any positive rate — including a custom one an admin had already set — is
--    matched by neither predicate and is left exactly as it is.
--
--    This rewrites only the recorded RATE BASIS on historical config rows. It does not touch any
--    quoted figure: prices live in system_recommendations.final_price and proposals.snapshot,
--    neither of which is read or written here, so no past proposal changes value.
-- ---------------------------------------------------------------------------
do $$
declare
  v_ac_updated integer := 0;
  v_dc_updated integer := 0;
begin
  if exists (select 1 from app_settings where key = 'wire_rate_backfill_0023') then
    raise notice '0023: wire-rate backfill already performed, skipping (zero is now a respected admin override).';
    return;
  end if;

  update system_configurations
     set ac_wire_rate_per_meter = 180
   where ac_wire_rate_per_meter is null or ac_wire_rate_per_meter = 0;
  get diagnostics v_ac_updated = row_count;

  update system_configurations
     set dc_wire_rate_per_meter = 150
   where dc_wire_rate_per_meter is null or dc_wire_rate_per_meter = 0;
  get diagnostics v_dc_updated = row_count;

  insert into app_settings (key, value)
  values ('wire_rate_backfill_0023', jsonb_build_object(
    'migration', '0023_wire_rate_defaults_backfill',
    'performed_at', now(),
    'ac_rows_updated', v_ac_updated,
    'dc_rows_updated', v_dc_updated,
    'ac_rate', 180,
    'dc_rate', 150,
    'note', 'One-time repair of rates left null/zero by the uninitialised implementation. From this point a 0 rate is a deliberate admin override and must never be auto-reset.'
  ));

  raise notice '0023: backfilled % AC and % DC wire rates.', v_ac_updated, v_dc_updated;
end $$;

-- ---------------------------------------------------------------------------
-- 3. No function change, and no RLS change.
--
--    finalize_project() already writes both columns — 0022_electrical_runs_critical_loads.sql
--    added them to its INSERT column list in its very first form, so the function is correct
--    whichever form of 0022 is live. Its signature is unchanged here, so the existing
--    revoke/grant from 0022 (and 0006, and 0004) still stands and is deliberately not repeated.
--
--    RLS: system_configurations has RLS enabled (0004) with a single table-level policy,
--    "admin can read system_configurations" ... for select to authenticated using
--    (is_active_admin()). It is column-agnostic, so it already covers both rate columns with no
--    edit. There is no INSERT/UPDATE policy on the table by design — writes happen only through
--    the SECURITY DEFINER, token-gated finalize_project(). The UPDATE in step 2 runs as the
--    migration owner during deployment, which bypasses RLS as table owner; it is not reachable
--    by anon or authenticated at runtime.
--
--    app_settings likewise keeps its existing policies and its fn_audit_log() trigger, so the
--    marker row inserted above is recorded in audit_logs like any other settings write.
-- ---------------------------------------------------------------------------

comment on column system_configurations.ac_wire_rate_per_meter is
  'Per-ROUTE-metre AC wire MATERIAL rate in effect when this proposal was generated (default 180). Basis: 3 x 5.5 sqmm THHN/THWN copper conductors (line, neutral, protective earth) at ~PHP 60 per conductor-metre = PHP 180 per route-metre. Excludes labor, conduit, connectors, delivery, wastage, VAT and markup — those are applied once by the pricing pipeline. Rows created before migration 0023 that held null or 0 were backfilled to 180 once; a 0 stored after that point is a deliberate admin override and is never reset. Sources verified September 2, 2026: https://www.ricahardware.com/products/phelps-dodge-thhn-thwn-2-2-0mm-str-blue ; https://www.topmosthardware.ph/product/royu-thhn-wire-3-5mm/';
comment on column system_configurations.dc_wire_rate_per_meter is
  'Per-ROUTE-metre DC wire MATERIAL rate in effect when this proposal was generated (default 150). Basis: one 6 sqmm dual-core PV solar cable carrying both positive and negative in a single jacket = PHP 150 per route-metre; NOT doubled for the two cores. Excludes labor, conduit, connectors, delivery, wastage, VAT and markup. Rows created before migration 0023 that held null or 0 were backfilled to 150 once; a 0 stored after that point is a deliberate admin override and is never reset. Sources verified September 2, 2026: https://letovo.com.ph/products/6mm2-dual-core-solar-cable-red-black ; https://store.bolinao.solar/products/suntree-pv-cable-twin-solar-cable-4mm-6mm-per-meter';
