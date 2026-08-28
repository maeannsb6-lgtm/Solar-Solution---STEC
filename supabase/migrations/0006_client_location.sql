-- Client Location + Google Maps feature. Adds the property/installation location fields to
-- the EXISTING client_information row for a project — no new table, since a location is
-- inherently 1:1 with the client/project it belongs to (client_information already is that
-- 1:1 row, keyed by project_id). `location` (existing text column, populated since 0003) is
-- reused as the formatted/selected address rather than duplicated into a second column.

alter table client_information add column if not exists location_lat double precision;
alter table client_information add column if not exists location_lng double precision;
alter table client_information add column if not exists google_place_id text;
alter table client_information add column if not exists location_notes text;

comment on column client_information.location is
  'Formatted property/installation address — either typed manually or selected via Google Places autocomplete / reverse geocode. Not duplicated into a separate client_address column.';
comment on column client_information.location_lat is 'Property/installation marker latitude (Google Maps), if the location picker was used.';
comment on column client_information.location_lng is 'Property/installation marker longitude (Google Maps), if the location picker was used.';
comment on column client_information.google_place_id is 'Google Places place_id for the selected address, if selected via autocomplete rather than manual entry/marker drag.';
comment on column client_information.location_notes is 'Optional landmark / access notes for the property (e.g. "blue gate, near the water tank").';

-- finalize_project() (defined in 0004_rls_policies.sql) already inserts client_information
-- from the same p_client jsonb blob the wizard already sends (`customer` client-side, which
-- now also carries locationLat/locationLng/googlePlaceId/locationNotes) — only the function
-- body changes, to also read/write those four keys. Signature is unchanged, so grants below
-- are re-asserted defensively but are not strictly required to change.
create or replace function finalize_project(
  p_access_token text, p_client jsonb, p_energy jsonb, p_technical jsonb, p_config jsonb, p_recommendation jsonb
) returns boolean as $$
declare v_id uuid;
begin
  select id into v_id from projects where access_token = p_access_token;
  if not found then return false; end if;

  insert into client_information (
    project_id, name, project_name, property_type, location, phone, email,
    location_lat, location_lng, google_place_id, location_notes
  )
  values (
    v_id, p_client ->> 'name', p_client ->> 'project', p_client ->> 'propertyType', p_client ->> 'location', p_client ->> 'phone', p_client ->> 'email',
    nullif(p_client ->> 'locationLat', '')::double precision, nullif(p_client ->> 'locationLng', '')::double precision,
    p_client ->> 'googlePlaceId', p_client ->> 'locationNotes'
  );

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

-- No RLS changes: client_information's existing policy ("admin can read client_information",
-- 0004_rls_policies.sql) is a table-level `select *` for is_active_admin(), which already
-- covers these new columns with no edit needed. Inserts still only ever happen through this
-- SECURITY DEFINER function (token-gated), same as every other client_information column.
