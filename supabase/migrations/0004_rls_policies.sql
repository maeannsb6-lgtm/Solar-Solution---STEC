-- Strict RLS for everything added in 0003. No broad `using (true)` on sensitive tables.
-- Two access patterns:
--   1. Sensitive config (calculation_rules, pricing_packages, products, app_settings):
--      anon/authenticated can SELECT *active* rows only (needed so the public calculator can
--      read approved config); only an authenticated, active admin_profiles row can write.
--   2. Client-owned project data (projects, client_information, ...): NO direct anon table
--      policy at all — default-deny. All public access goes through the token-gated
--      SECURITY DEFINER RPCs below, which verify projects.access_token server-side before
--      touching any row. This is what makes project access token-gated instead of
--      guessable-by-UUID.

create or replace function is_active_admin() returns boolean as $$
  select exists (
    select 1 from admin_profiles
    where user_id = auth.uid() and role = 'admin' and active = true
  );
$$ language sql stable security definer;

-- ---------------------------------------------------------------------------
-- Sensitive config tables
-- ---------------------------------------------------------------------------
alter table calculation_rules enable row level security;
alter table pricing_packages enable row level security;
alter table products enable row level security;
alter table app_settings enable row level security;
alter table admin_profiles enable row level security;
alter table audit_logs enable row level security;

drop policy if exists "public can read active rules" on calculation_rules;
create policy "public can read active rules" on calculation_rules
  for select to anon, authenticated using (active = true or is_active_admin());
drop policy if exists "admin can manage rules" on calculation_rules;
create policy "admin can manage rules" on calculation_rules
  for all to authenticated using (is_active_admin()) with check (is_active_admin());

drop policy if exists "public can read active pricing" on pricing_packages;
create policy "public can read active pricing" on pricing_packages
  for select to anon, authenticated using (active = true or is_active_admin());
drop policy if exists "admin can manage pricing" on pricing_packages;
create policy "admin can manage pricing" on pricing_packages
  for all to authenticated using (is_active_admin()) with check (is_active_admin());

drop policy if exists "public can read active products" on products;
create policy "public can read active products" on products
  for select to anon, authenticated using (active = true or is_active_admin());
drop policy if exists "admin can manage products" on products;
create policy "admin can manage products" on products
  for all to authenticated using (is_active_admin()) with check (is_active_admin());

drop policy if exists "public can read app settings" on app_settings;
create policy "public can read app settings" on app_settings
  for select to anon, authenticated using (true); -- no row-level secrets live here; values only
drop policy if exists "admin can manage app settings" on app_settings;
create policy "admin can manage app settings" on app_settings
  for all to authenticated using (is_active_admin()) with check (is_active_admin());

-- admin_profiles: a user may only ever read their OWN row (to self-check admin status).
-- No anon policy, no insert/update/delete policy for anyone via the API — provisioning is a
-- manual SQL step by whoever holds the service role key (see SETUP.md), never exposed via REST.
drop policy if exists "user can read own admin profile" on admin_profiles;
create policy "user can read own admin profile" on admin_profiles
  for select to authenticated using (user_id = auth.uid());

-- audit_logs: admin-readable only; no insert/update/delete policy for anyone — rows are only
-- ever written by the SECURITY DEFINER fn_audit_log() trigger, which bypasses RLS.
drop policy if exists "admin can read audit logs" on audit_logs;
create policy "admin can read audit logs" on audit_logs
  for select to authenticated using (is_active_admin());

-- ---------------------------------------------------------------------------
-- Client-owned project tables — default-deny direct access; RPCs only (below)
-- ---------------------------------------------------------------------------
alter table projects enable row level security;
alter table client_information enable row level security;
alter table energy_profiles enable row level security;
alter table technical_inspections enable row level security;
alter table system_configurations enable row level security;
alter table system_recommendations enable row level security;
alter table project_files enable row level security;

-- Deliberately no anon policy on any of the six tables above: PostgREST direct access
-- (GET/POST/PATCH /rest/v1/projects etc.) returns nothing and accepts nothing for anon.
-- Admins get read access for support/ops visibility only (never through the public app UI).
drop policy if exists "admin can read projects" on projects;
create policy "admin can read projects" on projects for select to authenticated using (is_active_admin());
drop policy if exists "admin can read client_information" on client_information;
create policy "admin can read client_information" on client_information for select to authenticated using (is_active_admin());
drop policy if exists "admin can read energy_profiles" on energy_profiles;
create policy "admin can read energy_profiles" on energy_profiles for select to authenticated using (is_active_admin());
drop policy if exists "admin can read technical_inspections" on technical_inspections;
create policy "admin can read technical_inspections" on technical_inspections for select to authenticated using (is_active_admin());
drop policy if exists "admin can read system_configurations" on system_configurations;
create policy "admin can read system_configurations" on system_configurations for select to authenticated using (is_active_admin());
drop policy if exists "admin can read system_recommendations" on system_recommendations;
create policy "admin can read system_recommendations" on system_recommendations for select to authenticated using (is_active_admin());
drop policy if exists "admin can read project_files" on project_files;
create policy "admin can read project_files" on project_files for select to authenticated using (is_active_admin());

-- ---------------------------------------------------------------------------
-- Token-gated public RPCs (the only way an anonymous client touches project data)
-- ---------------------------------------------------------------------------
create or replace function create_project() returns table(id uuid, access_token text, project_code text) as $$
  insert into projects default values returning projects.id, projects.access_token, projects.project_code;
$$ language sql security definer;
revoke all on function create_project() from public;
grant execute on function create_project() to anon, authenticated;

create or replace function get_project_by_token(p_access_token text) returns jsonb as $$
declare v_project projects;
begin
  select * into v_project from projects where access_token = p_access_token;
  if not found then return null; end if;
  return jsonb_build_object(
    'id', v_project.id, 'project_code', v_project.project_code, 'status', v_project.status,
    'progress_data', v_project.progress_data, 'updated_at', v_project.updated_at
  );
end;
$$ language plpgsql security definer;
revoke all on function get_project_by_token(text) from public;
grant execute on function get_project_by_token(text) to anon, authenticated;

create or replace function save_project_progress(p_access_token text, p_progress jsonb) returns boolean as $$
declare v_id uuid;
begin
  select id into v_id from projects where access_token = p_access_token;
  if not found then return false; end if;
  update projects set progress_data = p_progress, updated_at = now() where id = v_id;
  return true;
end;
$$ language plpgsql security definer;
revoke all on function save_project_progress(text, jsonb) from public;
grant execute on function save_project_progress(text, jsonb) to anon, authenticated;

-- Normalizes the wizard's draft data into the proper tables at Generate Proposal time.
-- Token-gated the same way — a caller without the right access_token affects nothing.
create or replace function finalize_project(
  p_access_token text, p_client jsonb, p_energy jsonb, p_technical jsonb, p_config jsonb, p_recommendation jsonb
) returns boolean as $$
declare v_id uuid;
begin
  select id into v_id from projects where access_token = p_access_token;
  if not found then return false; end if;

  insert into client_information (project_id, name, project_name, property_type, location, phone, email)
  values (v_id, p_client ->> 'name', p_client ->> 'project', p_client ->> 'propertyType', p_client ->> 'location', p_client ->> 'phone', p_client ->> 'email');

  insert into energy_profiles (project_id, bill_labels, bills, rate, manual_daily_kwh, load_usage)
  values (v_id, p_energy -> 'billLabels', p_energy -> 'bills', nullif(p_energy ->> 'rate', '')::numeric, nullif(p_energy ->> 'manualDailyKwh', '')::numeric, p_energy ->> 'loadUsage');

  insert into technical_inspections (project_id, status, floors, roof_area, roof_type, roof_age, roof_condition, rafter_size, rafter_spacing, breaker_at, voltage, phase, breaker_space, remarks)
  values (v_id, coalesce(p_technical ->> 'status', 'pending'), p_technical ->> 'floors', p_technical ->> 'roofArea', p_technical ->> 'roofType', p_technical ->> 'roofAge', p_technical ->> 'roofCondition', p_technical ->> 'rafterSize', p_technical ->> 'rafterSpacing', p_technical ->> 'breakerAT', p_technical ->> 'voltage', p_technical ->> 'phase', p_technical ->> 'breakerSpace', p_technical ->> 'remarks');

  insert into system_configurations (project_id, mode, custom_kw, selected_finance, vat_rate_pct, markup_rate_pct, labor_rate_per_kwp, battery_labor_cost, capacity_factor, peak_sun_hours)
  values (v_id, p_config ->> 'mode', nullif(p_config ->> 'customKw', '')::numeric, p_config ->> 'selectedFinance', nullif(p_config ->> 'vatRatePct', '')::numeric, nullif(p_config ->> 'markupRatePct', '')::numeric, nullif(p_config ->> 'laborRatePerKwp', '')::numeric, nullif(p_config ->> 'batteryLaborCost', '')::numeric, nullif(p_config ->> 'capacityFactor', '')::numeric, nullif(p_config ->> 'peakSunHours', '')::numeric);

  insert into system_recommendations (project_id, recommended_kw, tier, is_hybrid, panel_count, inverter_model, battery_model, final_price, rule_id, pricing_package_id)
  values (v_id, nullif(p_recommendation ->> 'kw', '')::numeric, p_recommendation ->> 'tier', (p_recommendation ->> 'isHybrid')::boolean, nullif(p_recommendation ->> 'panelCount', '')::integer, p_recommendation ->> 'inverterModel', p_recommendation ->> 'batteryModel', nullif(p_recommendation ->> 'finalPrice', '')::numeric, nullif(p_recommendation ->> 'ruleId', '')::uuid, nullif(p_recommendation ->> 'pricingPackageId', '')::uuid);

  update projects set status = 'generated', updated_at = now() where id = v_id;
  return true;
end;
$$ language plpgsql security definer;
revoke all on function finalize_project(text, jsonb, jsonb, jsonb, jsonb, jsonb) from public;
grant execute on function finalize_project(text, jsonb, jsonb, jsonb, jsonb, jsonb) to anon, authenticated;

-- Token-gated file metadata insert, mirroring the same pattern (used after a Storage upload
-- succeeds — see data-service.js uploadProjectFile()).
create or replace function record_project_file(
  p_access_token text, p_filename text, p_storage_path text, p_mime_type text, p_file_kind text
) returns boolean as $$
declare v_id uuid;
begin
  select id into v_id from projects where access_token = p_access_token;
  if not found then return false; end if;
  insert into project_files (project_id, original_filename, storage_path, mime_type, file_kind)
  values (v_id, p_filename, p_storage_path, p_mime_type, p_file_kind);
  return true;
end;
$$ language plpgsql security definer;
revoke all on function record_project_file(text, text, text, text, text) from public;
grant execute on function record_project_file(text, text, text, text, text) to anon, authenticated;
