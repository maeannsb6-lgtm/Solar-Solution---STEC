-- Phase 3 — makes a corrupt recommendation table impossible to write, from ANY source.
--
-- WHY THIS IS NOT ONLY A UI CONCERN
-- ---------------------------------
-- calculation_rules is the input to getSystemPackageFromAverageBill() -> getRecommendedKw() ->
-- the whole sizing chain. A bad row does not throw; it silently recommends the wrong system size
-- and that number flows into the configuration, the BOQ, the price, the proposal and the PDF.
--
-- index.html's admin form already validates. But it is not the only writer:
--   * adminImportRows('rules', ...) — the Excel import path, which inserts parsed spreadsheet
--     rows straight into this table;
--   * the Google Sheets sync (Phase 7);
--   * anyone with SQL access.
-- Validation that lives only in the form is validation three of those four paths skip. These
-- constraints are the backstop.
--
-- 0003 already enforces `min_value < max_value` (calculation_rules_min_lt_max). This adds what
-- was missing.
--
-- SAFETY: every CHECK below is added NOT VALID. That means Postgres enforces it on all future
-- INSERTs and UPDATEs but does NOT scan existing rows, so applying this migration cannot fail on
-- and cannot destroy pre-existing production data. Validate them later, once the existing rows
-- are known good — see the bottom of this file.

-- ============================================================================
-- 1. Column-level sanity.
-- ============================================================================
-- A rule recommending 0 kW (or a negative capacity) sizes the system at nothing while still
-- reporting a successful match, which is worse than no match at all — getRecommendedKw() treats
-- "no match" as an explicit invalid-range state the UI surfaces, but happily accepts a 0.
alter table calculation_rules
  add constraint calculation_rules_kw_positive
  check (recommended_kw > 0) not valid;

-- Bills are never negative; a negative floor makes the range meaningless.
alter table calculation_rules
  add constraint calculation_rules_min_nonnegative
  check (min_value >= 0) not valid;

-- priority orders the match search (data-service.js loadCalculationRules orders by it ascending).
alter table calculation_rules
  add constraint calculation_rules_priority_nonnegative
  check (priority >= 0) not valid;

-- ============================================================================
-- 2. Cross-row integrity: no two ACTIVE rules may overlap, and no two ACTIVE rules may share a
--    priority.
--
--    A trigger rather than an EXCLUDE constraint, deliberately:
--      * an EXCLUDE constraint would be validated against existing rows immediately and would
--        make this migration fail outright on a project whose current table already overlaps;
--      * a trigger checks only the row being written, so existing data is left exactly as it is
--        and only new/edited rows must be clean — the same "do not destroy production data"
--        rule the rest of this work follows.
--
--    Ranges are half-open [min_value, max_value), matching the runtime matcher in index.html
--    (`avgBill >= min_value && avgBill < max_value`), so 3000..4000 and 4000..6000 do NOT
--    overlap. Getting this boundary wrong in either direction would either reject the correct
--    seeded rule set or allow a genuine ambiguity.
-- ============================================================================
create or replace function fn_validate_calculation_rule() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_conflict record;
begin
  -- Inactive rules are history/drafts; they are never read by the matcher, so they are exempt.
  if NEW.active is not true then
    return NEW;
  end if;

  select id, min_value, max_value into v_conflict
  from public.calculation_rules
  where active is true
    and id is distinct from NEW.id
    and NEW.min_value < max_value
    and NEW.max_value > min_value
  limit 1;

  if found then
    raise exception
      'Recommendation rule %..% overlaps active rule % (%..%). Ranges of active rules must not intersect.',
      NEW.min_value, NEW.max_value, v_conflict.id, v_conflict.min_value, v_conflict.max_value
      using errcode = 'check_violation';
  end if;

  select id into v_conflict
  from public.calculation_rules
  where active is true
    and id is distinct from NEW.id
    and priority = NEW.priority
  limit 1;

  if found then
    raise exception
      'Another active recommendation rule (%) already uses priority %. Active priorities must be unique so the matching order is deterministic.',
      v_conflict.id, NEW.priority
      using errcode = 'check_violation';
  end if;

  return NEW;
end;
$$;

-- Not callable over the Data API — it is trigger machinery only. Mirrors
-- 0025_function_search_path_hardening.sql's treatment of fn_audit_log(), including undoing
-- Supabase's default EXECUTE grant to the client roles.
revoke all on function fn_validate_calculation_rule() from public;
revoke all on function fn_validate_calculation_rule() from anon, authenticated;

drop trigger if exists trg_validate_calculation_rules on calculation_rules;
create trigger trg_validate_calculation_rules
  before insert or update on calculation_rules
  for each row execute function fn_validate_calculation_rule();

-- ============================================================================
-- OPTIONAL FOLLOW-UP (run manually, only after reviewing existing rows)
--
-- 1. See whether the current table would satisfy the new CHECKs:
--      select * from calculation_rules
--      where recommended_kw <= 0 or min_value < 0 or priority < 0;
--    Expect zero rows for the seeded set (seed/0001_seed_current_values.sql).
--
-- 2. See whether any two ACTIVE rules currently overlap or share a priority:
--      select a.id, b.id, a.min_value, a.max_value, b.min_value, b.max_value
--      from calculation_rules a join calculation_rules b
--        on a.id < b.id and a.active and b.active
--       and a.min_value < b.max_value and a.max_value > b.min_value;
--
--      select priority, count(*) from calculation_rules
--      where active group by priority having count(*) > 1;
--
-- 3. If 1 and 2 both come back empty, promote the CHECKs from NOT VALID to fully enforced:
--      alter table calculation_rules validate constraint calculation_rules_kw_positive;
--      alter table calculation_rules validate constraint calculation_rules_min_nonnegative;
--      alter table calculation_rules validate constraint calculation_rules_priority_nonnegative;
--    If any come back non-empty, FIX THE DATA FIRST — do not drop the constraints.
-- ============================================================================
