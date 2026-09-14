-- Electrical Runs & Critical Loads. Adds the three site-survey measurements to the EXISTING
-- technical_inspections row (1:1 with the project, same as every other inspection field — no
-- new table), plus the two per-meter wire rates to the EXISTING system_configurations row,
-- which is already where every other pricing rate for a project is frozen (vat_rate_pct,
-- markup_rate_pct, labor_rate_per_kwp, battery_labor_cost).
--
-- numeric, not text: unlike the free-form inspection fields ('e.g. 2x4 in', 'e.g. 100A') these
-- three are true quantities that pricing reads, so they are stored as numbers. The wizard keeps
-- the raw input as a string for the form only and normalizes before it ever reaches here.

alter table technical_inspections add column if not exists ac_wire_distance_m numeric;
alter table technical_inspections add column if not exists dc_wire_distance_m numeric;
alter table technical_inspections add column if not exists total_critical_loads_w numeric;

comment on column technical_inspections.ac_wire_distance_m is
  'Measured AC ROUTE distance in metres — the physical one-way run, NOT the summed length of the three individual conductors (the per-route rate already accounts for all three). Optional (the whole inspection step is optional); null means not surveyed, which prices as the existing kWp-interpolated cabling allowance rather than as zero.';
comment on column technical_inspections.dc_wire_distance_m is
  'Measured DC ROUTE distance in metres — the physical one-way run for a single dual-core positive/negative PV cable, NOT the combined conductor length and never doubled for the two cores. Optional; null means not surveyed — see ac_wire_distance_m.';
comment on column technical_inspections.total_critical_loads_w is
  'Total critical load in watts — the portion of load that must stay powered during an outage/backup operation. Recorded for engineering review and the proposal; no automatic sizing formula consumes it, and it is deliberately NOT added to energy_profiles consumption (that would double-count the Energy Profile step).';

-- Column DEFAULTs mirror the app's shipped material rates, so a row inserted without them (an
-- older client, a manual insert) still records a sane basis instead of null. Deliberately NOT
-- backfilled onto existing rows: those record what was actually in force when their proposal was
-- generated, and rewriting them would falsify quoted history.
alter table system_configurations add column if not exists ac_wire_rate_per_meter numeric default 180;
alter table system_configurations add column if not exists dc_wire_rate_per_meter numeric default 150;

comment on column system_configurations.ac_wire_rate_per_meter is
  'Per-ROUTE-metre AC wire MATERIAL rate in effect when this proposal was generated (default 180). Basis: 3 x 5.5 sqmm THHN/THWN copper conductors (line, neutral, protective earth) at ~PHP 60 per conductor-metre = PHP 180 per route-metre. Excludes labor, conduit, connectors, delivery, wastage, VAT and markup — those are applied once by the pricing pipeline. Separate from the DC rate: AC and DC conductors are not priced identically. Sources verified September 2, 2026: https://www.ricahardware.com/products/phelps-dodge-thhn-thwn-2-2-0mm-str-blue ; https://www.topmosthardware.ph/product/royu-thhn-wire-3-5mm/';
comment on column system_configurations.dc_wire_rate_per_meter is
  'Per-ROUTE-metre DC wire MATERIAL rate in effect when this proposal was generated (default 150). Basis: one 6 sqmm dual-core PV solar cable carrying both positive and negative in a single jacket = PHP 150 per route-metre; NOT doubled for the two cores. Excludes labor, conduit, connectors, delivery, wastage, VAT and markup. Sources verified September 2, 2026: https://letovo.com.ph/products/6mm2-dual-core-solar-cable-red-black ; https://store.bolinao.solar/products/suntree-pv-cable-twin-solar-cable-4mm-6mm-per-meter';

-- finalize_project() (0004_rls_policies.sql, last replaced in 0006_client_location.sql) already
-- receives the whole technicalInspection object as p_technical and the whole pricing config as
-- p_config, so only the two INSERT column lists change. Signature is unchanged; the grants below
-- are re-asserted defensively, exactly as 0006 does.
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

  insert into technical_inspections (project_id, status, floors, roof_area, roof_type, roof_age, roof_condition, rafter_size, rafter_spacing, breaker_at, voltage, phase, breaker_space, ac_wire_distance_m, dc_wire_distance_m, total_critical_loads_w, remarks)
  values (v_id, coalesce(p_technical ->> 'status', 'pending'), p_technical ->> 'floors', p_technical ->> 'roofArea', p_technical ->> 'roofType', p_technical ->> 'roofAge', p_technical ->> 'roofCondition', p_technical ->> 'rafterSize', p_technical ->> 'rafterSpacing', p_technical ->> 'breakerAT', p_technical ->> 'voltage', p_technical ->> 'phase', p_technical ->> 'breakerSpace', nullif(p_technical ->> 'acWireDistanceM', '')::numeric, nullif(p_technical ->> 'dcWireDistanceM', '')::numeric, nullif(p_technical ->> 'totalCriticalLoadsW', '')::numeric, p_technical ->> 'remarks');

  insert into system_configurations (project_id, mode, custom_kw, selected_finance, vat_rate_pct, markup_rate_pct, labor_rate_per_kwp, battery_labor_cost, ac_wire_rate_per_meter, dc_wire_rate_per_meter, capacity_factor, peak_sun_hours)
  values (v_id, p_config ->> 'mode', nullif(p_config ->> 'customKw', '')::numeric, p_config ->> 'selectedFinance', nullif(p_config ->> 'vatRatePct', '')::numeric, nullif(p_config ->> 'markupRatePct', '')::numeric, nullif(p_config ->> 'laborRatePerKwp', '')::numeric, nullif(p_config ->> 'batteryLaborCost', '')::numeric, nullif(p_config ->> 'acWireRatePerMeter', '')::numeric, nullif(p_config ->> 'dcWireRatePerMeter', '')::numeric, nullif(p_config ->> 'capacityFactor', '')::numeric, nullif(p_config ->> 'peakSunHours', '')::numeric);

  insert into system_recommendations (project_id, recommended_kw, tier, is_hybrid, panel_count, inverter_model, battery_model, final_price, rule_id, pricing_package_id)
  values (v_id, nullif(p_recommendation ->> 'kw', '')::numeric, p_recommendation ->> 'tier', (p_recommendation ->> 'isHybrid')::boolean, nullif(p_recommendation ->> 'panelCount', '')::integer, p_recommendation ->> 'inverterModel', p_recommendation ->> 'batteryModel', nullif(p_recommendation ->> 'finalPrice', '')::numeric, nullif(p_recommendation ->> 'ruleId', '')::uuid, nullif(p_recommendation ->> 'pricingPackageId', '')::uuid);

  update projects set status = 'generated', updated_at = now() where id = v_id;
  return true;
end;
$$ language plpgsql security definer;
revoke all on function finalize_project(text, jsonb, jsonb, jsonb, jsonb, jsonb) from public;
grant execute on function finalize_project(text, jsonb, jsonb, jsonb, jsonb, jsonb) to anon, authenticated;

-- No RLS changes needed: technical_inspections and system_configurations both already carry
-- table-level `select *` admin policies (0004_rls_policies.sql) that cover new columns, and
-- inserts still only ever happen through this SECURITY DEFINER, token-gated function.
