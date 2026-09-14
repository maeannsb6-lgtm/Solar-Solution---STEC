-- Moves the cable route allowance/surcharge parameters out of the hardcoded CABLE_ROUTE_RULES
-- constant (index.html:3958-3966) into Supabase, the same way 0015 did for the commercial rate
-- block and BOQ anchors.
--
-- WHY A NEW TABLE RATHER THAN ANOTHER app_settings KEY
-- -----------------------------------------------------
-- CABLE_ROUTE_RULES is not one scalar per key — it's a set of RULES, each with its own identity
-- (which system family, which cable type, which capacity tier) and its own two numbers (an
-- included/free length and an excess rate). That is exactly the shape calculation_rules and
-- pricing_packages already have: one row per rule, syncable/auditable/versionable per row. A
-- single jsonb blob would force the Google Sheets sync (added in a later migration) to diff and
-- write whole nested objects atomically instead of one field at a time, and would make "who
-- changed the 6kW DC allowance and when" unanswerable per-rule the way it already is for
-- calculation_rules.
--
-- system_family EXISTS FROM DAY ONE, HUAWEI IS NOT WIRED UP YET
-- ---------------------------------------------------------------
-- The app already has a complete Standard/Huawei split (altConfig.equipmentPackage, buildBoq()'s
-- branch to buildHuaweiBoq(), index.html:4243) but Huawei pricing runs entirely off the hardcoded
-- HUAWEI_BOQ_PROFILES/HUAWEI_GRID_TIED_BOQ_PROFILES flat per-tier packages (index.html:5353-5362)
-- and never touches CABLE_ROUTE_RULES — buildHuaweiBoq() returns a zeroed wiring object with
-- acBasis/dcBasis:'profile'. So every row this migration seeds is system_family='STANDARD'.
-- The column exists so a future HUAWEI cable-rule row is a plain insert, not a schema change —
-- consistent with the rest of this project's "never mix Standard and Huawei configuration" rule.
--
-- VALUES BELOW ARE TRANSCRIBED, NOT INVENTED — copied verbatim from index.html:3958-3966:
--   CABLE_ROUTE_RULES = {
--     ac: { includedMeters: 30, excessRate: 80 },
--     dc: { excessRate: 42, tiers: [{maxKw:3,includedMeters:60},{maxKw:6,includedMeters:80},{maxKw:10,includedMeters:120}] }
--   }
-- system_size is null for the AC rule (index.html applies the same 30m/₱80 allowance at every
-- capacity); DC has one row per tier, matched by computeWiringCost() on the requested kW bucketed
-- to 3/6/10, same as today.

create table if not exists cable_rules (
  id uuid primary key default gen_random_uuid(),
  system_family text not null default 'STANDARD' check (system_family in ('STANDARD', 'HUAWEI')),
  -- kW tier this row applies to. null = applies at every capacity (AC's rule today).
  system_size numeric,
  cable_type text not null check (cable_type in ('AC', 'DC')),
  included_length numeric not null check (included_length >= 0),
  extra_rate numeric not null check (extra_rate >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Mirrors calculation_rules_min_lt_max-style row identity guards: no two ACTIVE rows may claim
-- the same (family, size, type) — that would make computeWiringCost()'s lookup ambiguous. NULLS
-- NOT DISTINCT (system_size is null for the AC "applies at every capacity" row) so two active
-- STANDARD/AC rows without a system_size collide exactly like two rows that did specify the same
-- size would.
create unique index if not exists cable_rules_family_size_type_active_uidx
  on cable_rules (system_family, cable_type, coalesce(system_size, -1))
  where active;

alter table cable_rules enable row level security;

drop policy if exists "public can read active cable rules" on cable_rules;
create policy "public can read active cable rules" on cable_rules
  for select to anon, authenticated using (active = true or is_active_admin());

drop policy if exists "admin can manage cable rules" on cable_rules;
create policy "admin can manage cable rules" on cable_rules
  for all to authenticated using (is_active_admin()) with check (is_active_admin());

-- Base table-level grants — see 0014's comment for why RLS alone is not enough. Mirrors exactly
-- what 0014 did for calculation_rules/pricing_packages/products.
grant select on cable_rules to anon, authenticated;
grant insert, update, delete on cable_rules to authenticated;

insert into cable_rules (system_family, system_size, cable_type, included_length, extra_rate) values
  ('STANDARD', null, 'AC', 30,  80),
  ('STANDARD', 3,    'DC', 60,  42),
  ('STANDARD', 6,    'DC', 80,  42),
  ('STANDARD', 10,   'DC', 120, 42)
on conflict do nothing;

-- ============================================================================
-- VERIFICATION (manual)
--   select system_family, system_size, cable_type, included_length, extra_rate, active
--   from cable_rules order by cable_type, system_size nulls first;
-- Expect exactly the four STANDARD rows above. getEffectiveCableRule() in index.html will resolve
-- to these same figures the hardcoded CABLE_ROUTE_RULES fallback produced before this migration.
-- ============================================================================
