-- Public (anon + authenticated) read access to ACTIVE approved BOQ lines only — required for the
-- client-facing proposal builder to load the Google-Sheets-approved BOQ for a selected
-- (system_family, system_kw, system_type), per the same "anon may SELECT active=true rows only"
-- pattern already used for calculation_rules/pricing_packages/products/cable_rules (0004/0014).
--
-- This is not a new class of exposure: the same panel/inverter/battery models, quantities, and
-- prices this exposes are already fully public today via the hardcoded PACKAGES/
-- HUAWEI_BOQ_PROFILES/BOQ_EXCEL_SECTIONS constants shipped in index.html's own source. Only
-- inactive/draft/superseded snapshot rows and the full boq_validation_issues/boq_snapshot_versions
-- provenance detail (admin-only, unchanged) stay behind is_active_admin().
--
-- 0027's existing "admin can read boq approved lines" policy is untouched — this adds a second,
-- narrower policy alongside it rather than replacing anything.

drop policy if exists "public can read active approved boq lines" on boq_approved_lines;
create policy "public can read active approved boq lines" on boq_approved_lines
  for select to anon, authenticated using (active = true);

grant select on boq_approved_lines to anon;

comment on policy "public can read active approved boq lines" on boq_approved_lines is
  'Client-facing proposal builder read path: only active=true rows, matching the public-read pattern already used for calculation_rules/pricing_packages/products/cable_rules. Draft/superseded/inactive rows remain admin-only via the existing is_active_admin() policy.';
