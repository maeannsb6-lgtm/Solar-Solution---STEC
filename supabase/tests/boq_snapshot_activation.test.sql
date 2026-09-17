-- Regression test for migrations 0027 (boq_approved_snapshot) and 0028
-- (boq_snapshot_config_version) — Phase 1D/1E requirement:
--   "Standard data cannot activate as Huawei / Huawei data cannot activate as Standard"
--   "critical issue blocks approval"
--   "Grid-Tied confirmation requirement"
--   "snapshot version fingerprint changes when approved BOQ version changes"
--   "old config-version behavior remains backward-compatible"
--
-- SAFE TO RUN AGAINST A LIVE DATABASE: everything happens inside one transaction that is always
-- rolled back at the end (see `rollback;` at the bottom) — no row from this script is ever left
-- behind in boq_approved_lines / boq_snapshot_versions / boq_validation_issues.
--
-- Run: supabase db query --linked --file supabase/tests/boq_snapshot_activation.test.sql
--   (or --local against a local dev database)
--
-- Each assertion raises an exception (aborting with a non-zero exit / visible ERROR) on failure,
-- and a NOTICE line per passing test — read the NOTICE output for a pass/fail summary.

begin;

do $$
declare
  v_standard_version uuid := gen_random_uuid();
  v_huawei_version uuid := gen_random_uuid();
  v_blocked_version uuid := gen_random_uuid();
  v_gridtied_version uuid := gen_random_uuid();
  v_active_family text;
  v_active_count integer;
  v_fp jsonb;
  v_error_caught boolean;
begin
  -- ===== Setup: one Standard line, one Huawei line, same (kw, systemType, section, itemCode) —
  -- the exact shape a family-isolation bug would need to slip through. =====
  insert into boq_snapshot_versions (id, system_family, source_workbook_id, status, label)
  values (v_standard_version, 'standard', 'TEST-STANDARD-WB', 'draft', 'regression-test');
  insert into boq_snapshot_versions (id, system_family, source_workbook_id, status, label)
  values (v_huawei_version, 'huawei', 'TEST-HUAWEI-WB', 'draft', 'regression-test');

  insert into boq_approved_lines
    (system_family, system_kw, system_type, section, item_code, description, quantity, unit_cost_material, source_workbook_id, source_tab, config_version, needs_engineer_confirmation)
  values
    ('standard', 3, 'hybrid', 'H', 'panel', 'Test Panel (Standard)', 5, 6000, 'TEST-STANDARD-WB', 'BOQ', v_standard_version, false);
  insert into boq_approved_lines
    (system_family, system_kw, system_type, section, item_code, description, quantity, unit_cost_material, source_workbook_id, source_tab, config_version, needs_engineer_confirmation)
  values
    ('huawei', 3, 'hybrid', 'H', 'panel', 'Test Panel (Huawei)', 5, 6000, 'TEST-HUAWEI-WB', 'BOQ', v_huawei_version, false);

  -- ===== Test 1/2: activation is family-scoped; Standard cannot activate as Huawei or vice versa =====
  perform boq_activate_snapshot_version(v_standard_version);
  perform boq_activate_snapshot_version(v_huawei_version);

  select count(*) into v_active_count from boq_approved_lines
    where item_code = 'panel' and system_kw = 3 and system_type = 'hybrid' and section = 'H' and active
      and config_version in (v_standard_version, v_huawei_version);
  if v_active_count <> 2 then
    raise exception 'FAIL: expected both family-scoped lines active independently, got %', v_active_count;
  end if;

  select system_family into v_active_family from boq_approved_lines where config_version = v_standard_version and active;
  if v_active_family <> 'standard' then
    raise exception 'FAIL: standard version activated a non-standard row (got %)', v_active_family;
  end if;
  select system_family into v_active_family from boq_approved_lines where config_version = v_huawei_version and active;
  if v_active_family <> 'huawei' then
    raise exception 'FAIL: huawei version activated a non-huawei row (got %)', v_active_family;
  end if;
  raise notice 'PASS: Standard and Huawei activate independently; neither can activate as the other (tests 1-2)';

  -- ===== Test 3: an open critical validation issue blocks activation =====
  insert into boq_snapshot_versions (id, system_family, source_workbook_id, status, label)
  values (v_blocked_version, 'huawei', 'TEST-HUAWEI-WB', 'draft', 'regression-test-blocked');
  insert into boq_approved_lines
    (system_family, system_kw, system_type, section, item_code, description, quantity, unit_cost_material, equipment_role, source_workbook_id, source_tab, config_version, needs_engineer_confirmation)
  values
    ('huawei', 6, 'hybrid', 'H', 'hybrid_inverter', 'Test Inverter', 2, 40000, 'hybrid_inverter', 'TEST-HUAWEI-WB', 'BOQ', v_blocked_version, false);
  insert into boq_validation_issues (system_family, system_kw, system_type, issue_type, equipment_role, description, severity, review_status)
  values ('huawei', 6, 'hybrid', 'source_disagreement', 'hybrid_inverter', 'regression test disagreement', 'critical', 'open');

  v_error_caught := false;
  begin
    perform boq_activate_snapshot_version(v_blocked_version);
  exception when others then
    v_error_caught := true;
    if sqlerrm <> 'unresolved_critical_validation_issue' then
      raise exception 'FAIL: expected unresolved_critical_validation_issue, got %', sqlerrm;
    end if;
  end;
  if not v_error_caught then
    raise exception 'FAIL: activation with an open critical issue should have been refused';
  end if;
  raise notice 'PASS: open critical validation issue blocks approval/activation (test 3)';

  -- ===== Test 4: needs_engineer_confirmation (Grid-Tied) blocks activation =====
  insert into boq_snapshot_versions (id, system_family, source_workbook_id, status, label)
  values (v_gridtied_version, 'standard', 'TEST-STANDARD-WB', 'draft', 'regression-test-gridtied');
  insert into boq_approved_lines
    (system_family, system_kw, system_type, section, item_code, description, quantity, unit_cost_material, equipment_role, source_workbook_id, source_tab, config_version, needs_engineer_confirmation)
  values
    ('standard', 6, 'ongrid', 'H', 'grid_inverter', 'Unconfirmed Grid-Tied Inverter', 1, 30000, 'grid_inverter', 'TEST-STANDARD-WB', 'BOQ', v_gridtied_version, true);

  v_error_caught := false;
  begin
    perform boq_activate_snapshot_version(v_gridtied_version);
  exception when others then
    v_error_caught := true;
    if sqlerrm <> 'grid_tied_model_not_confirmed' then
      raise exception 'FAIL: expected grid_tied_model_not_confirmed, got %', sqlerrm;
    end if;
  end;
  if not v_error_caught then
    raise exception 'FAIL: activation with an unconfirmed Grid-Tied model should have been refused';
  end if;
  raise notice 'PASS: unconfirmed Grid-Tied model blocks approval/activation (test 4)';

  -- ===== Test 5: engineering_config_version()'s boqSnapshot fingerprint reflects the active
  -- version, and CHANGES when a different version is activated ("snapshot version fingerprint
  -- changes when approved BOQ version changes"). =====
  v_fp := engineering_config_version();
  if (v_fp -> 'boqSnapshot' -> 'standard' ->> 'versionId') <> v_standard_version::text then
    raise exception 'FAIL: boqSnapshot.standard.versionId should be %, got %', v_standard_version, (v_fp -> 'boqSnapshot' -> 'standard' ->> 'versionId');
  end if;
  if (v_fp -> 'boqSnapshot' -> 'huawei' ->> 'versionId') <> v_huawei_version::text then
    raise exception 'FAIL: boqSnapshot.huawei.versionId should be %, got %', v_huawei_version, (v_fp -> 'boqSnapshot' -> 'huawei' ->> 'versionId');
  end if;

  -- Activating a NEW standard version for a DIFFERENT scope (9 kW, so it does not collide with
  -- the 3 kW row already active) must change the fingerprint's activeLineCount/versionId.
  declare
    v_standard_version_2 uuid := gen_random_uuid();
    v_fp2 jsonb;
  begin
    -- Tiny delay so this version's clock_timestamp()-based approved_at (see migration 0029)
    -- is unambiguously later than v_standard_version's, even on a very fast connection.
    perform pg_sleep(0.02);
    insert into boq_snapshot_versions (id, system_family, source_workbook_id, status, label)
    values (v_standard_version_2, 'standard', 'TEST-STANDARD-WB', 'draft', 'regression-test-v2');
    insert into boq_approved_lines
      (system_family, system_kw, system_type, section, item_code, description, quantity, unit_cost_material, source_workbook_id, source_tab, config_version, needs_engineer_confirmation)
    values
      ('standard', 9, 'hybrid', 'H', 'panel', 'Test Panel v2', 14, 6000, 'TEST-STANDARD-WB', 'BOQ', v_standard_version_2, false);
    perform boq_activate_snapshot_version(v_standard_version_2);

    v_fp2 := engineering_config_version();
    if (v_fp2 -> 'boqSnapshot' -> 'standard' ->> 'versionId') = (v_fp -> 'boqSnapshot' -> 'standard' ->> 'versionId') then
      raise exception 'FAIL: boqSnapshot.standard.versionId should change after activating a new version';
    end if;
    if (v_fp2 -> 'boqSnapshot' -> 'standard' ->> 'activeLineCount')::int <> 2 then
      raise exception 'FAIL: expected 2 active standard lines after the second activation, got %', (v_fp2 -> 'boqSnapshot' -> 'standard' ->> 'activeLineCount');
    end if;
  end;
  raise notice 'PASS: engineering_config_version() boqSnapshot fingerprint reflects and changes with the active BOQ snapshot version (test 5)';

  -- Existing keys from 0018 must still be present (backward compatibility — old callers reading
  -- rules/pricing/products/cableRules/settings/capturedAt keep working unchanged).
  if not (v_fp ? 'rules' and v_fp ? 'pricing' and v_fp ? 'products' and v_fp ? 'cableRules' and v_fp ? 'settings' and v_fp ? 'capturedAt') then
    raise exception 'FAIL: engineering_config_version() lost a pre-existing (0018) key: %', v_fp;
  end if;
  raise notice 'PASS: engineering_config_version() remains backward compatible with 0018''s original keys (test 6)';

  -- ===== Test 7: family CHECK constraint rejects an invalid system_family =====
  v_error_caught := false;
  begin
    insert into boq_approved_lines (system_family, system_kw, system_type, section, item_code, description, quantity, source_workbook_id, source_tab, config_version)
    values ('bogus_family', 3, 'hybrid', 'H', 'panel', 'x', 1, 'TEST-STANDARD-WB', 'BOQ', v_standard_version);
  exception when others then
    v_error_caught := true;
  end;
  if not v_error_caught then
    raise exception 'FAIL: an invalid system_family should have been rejected by the CHECK constraint';
  end if;
  raise notice 'PASS: system_family CHECK constraint rejects an unknown family (test 7)';

  -- ===== Test 8: duplicate logical item (same family/kw/type/section/itemCode/version) rejected =====
  v_error_caught := false;
  begin
    insert into boq_approved_lines (system_family, system_kw, system_type, section, item_code, description, quantity, source_workbook_id, source_tab, config_version)
    values ('standard', 3, 'hybrid', 'H', 'panel', 'duplicate', 1, 'TEST-STANDARD-WB', 'BOQ', v_standard_version);
  exception when others then
    v_error_caught := true;
  end;
  if not v_error_caught then
    raise exception 'FAIL: a duplicate logical item within the same version should have been rejected by the unique constraint';
  end if;
  raise notice 'PASS: duplicate logical item within one version is rejected (test 8)';

  raise notice 'ALL BOQ SNAPSHOT REGRESSION TESTS PASSED';
end $$;

-- Always rolled back — this script never leaves data behind in the real tables, regardless of
-- pass/fail (a failing assertion raises, which also aborts the transaction; this rollback is the
-- normal-path cleanup for the success case).
rollback;
