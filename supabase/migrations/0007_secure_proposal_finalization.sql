-- Closes the one real security gap left in the 0001-0006 design, adds a human-readable
-- server-issued proposal number, and makes proposal persistence unconditional (not gated
-- behind the customer choosing to email it) plus regeneration-safe (no duplicate rows from
-- a double-click or an "edit inputs, then Generate again" cycle).
--
-- PREREQUISITE FOR RUNNING THIS (do not run until true): the frontend's uploadAndSendProposal()
-- must be updated to call finalize_proposal() below instead of DataService.createProposalRecord()'s
-- raw `.from('proposals').upsert(...)`, and generateProposal() should call finalize_proposal()
-- itself (see architecture plan) rather than only at email time. That frontend change is
-- intentionally NOT part of this migration — this file only prepares the backend so that
-- change has something correct to call. Run 0001-0006 then this file, in order, against a
-- fresh project only (see architecture plan section 10) — never against the live project,
-- which still has the old customers/proposals schema under a different design entirely.

-- ============================================================================
-- 1. Close the anon-insert gap on `proposals`
-- ============================================================================
-- 0001 granted anon a blanket `insert ... with check (true)` on proposals so the browser
-- could persist its own proposal record directly. That means today ANY caller holding the
-- public anon key (by design, not a leak) can insert an arbitrary proposals row - fabricated
-- price, fabricated recipient email, arbitrary id - and then call the send-proposal-email
-- Edge Function against it, which trusts that row's contents into the outgoing email. That's
-- an open relay for attacker-authored "STEC Solar Proposal" emails via STEC's own Resend
-- sender, to an arbitrary recipient. Every other client-owned table already uses the
-- "default-deny + token-gated SECURITY DEFINER RPC" pattern from 0004; proposals is the one
-- table that never got moved onto it. This drops the hole; finalize_proposal() below is the
-- replacement write path.
drop policy if exists "anon can insert own proposal" on proposals;
-- No replacement anon policy on proposals — same default-deny posture as projects,
-- client_information, energy_profiles, etc. All writes go through finalize_proposal()
-- (insert) and record_proposal_pdf() (the one field that legitimately still needs a
-- post-insert update, see part 4 below).

-- ============================================================================
-- 2. Server-issued, human-readable proposal number
-- ============================================================================
-- proposals.id stays exactly what it is today (a client-minted opaque string, e.g.
-- 'SPG-<ts36>-<rand4>') - that's a fine, cheap idempotency key for threading one generation
-- through snapshot -> PDF -> finalize -> email, and it lets the frontend show *something*
-- instantly without a round trip. It was never meant to be customer-facing or filed-by
-- though. proposal_number is the new column that IS: sequential, unglamorous to guess, and
-- assigned only once a proposal is actually, successfully persisted server-side.
create sequence if not exists proposal_number_seq start with 1;

create or replace function next_proposal_number() returns text
language sql as $$
  select 'SPG-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('proposal_number_seq')::text, 4, '0');
$$;

alter table proposals add column if not exists proposal_number text;
alter table proposals alter column proposal_number set default next_proposal_number();
-- Backfills nothing on a fresh project (there are no existing rows yet) - this UPDATE exists
-- only so re-running this migration file against a project that already has this column is
-- still safe and idempotent, matching the defensive style of 0001-0006.
update proposals set proposal_number = next_proposal_number() where proposal_number is null;
alter table proposals alter column proposal_number set not null;
do $$ begin
  if not exists (
    select 1 from pg_constraint where conname = 'proposals_proposal_number_key'
  ) then
    alter table proposals add constraint proposals_proposal_number_key unique (proposal_number);
  end if;
end $$;

-- ============================================================================
-- 3. proposals.project_id / pdf_storage_path no longer required at insert time
-- ============================================================================
-- project_id (text, not null) was the pre-Supabase localStorage session id from the Phase 1
-- (email-only) flow - see 0001's own comment. finalize_proposal() below only ever knows the
-- real project via project_uuid (resolved server-side from access_token, never client-
-- supplied), so project_id is left NULL for every proposal created through it. Kept nullable
-- rather than dropped so the column still means something for any pre-existing rows from the
-- original Phase 1 flow, if this is ever run against a project that has them.
alter table proposals alter column project_id drop not null;
comment on column proposals.project_id is
  'Legacy pre-Supabase localStorage session id from the original Phase 1 (email-only) flow. NULL for every proposal created via finalize_proposal() - project_uuid is authoritative there.';

-- pdf_storage_path (text, not null) forced the old flow to upload a PDF before a proposals
-- row could exist at all, which is *why* persistence used to only happen if the customer
-- chose to email (see architecture plan). finalize_proposal() creates the row immediately at
-- Generate Proposal time, before any PDF necessarily exists; record_proposal_pdf() (part 4)
-- attaches the path once the client-side PDF build + upload finishes, same as today, just no
-- longer a precondition for the row existing.
alter table proposals alter column pdf_storage_path drop not null;

-- ============================================================================
-- 4. finalize_proposal() - the validated replacement for the client's raw table write
-- ============================================================================
-- Mirrors the request-shape validation the earlier submit-proposal Edge Function did (see
-- wip/submit-proposal-integration commit 819e9d6) - required-field and basic-type checks
-- before anything is written, since this is now the ONLY way a proposals row gets created and
-- the only gate standing between "public anon key" and "content that gets emailed as STEC".
-- Ownership is proven the same way every other RPC here proves it: p_access_token must
-- resolve to a real projects row - never trust a client-supplied project id directly.
--
-- Idempotent by id (matches the frontend's existing "one proposalId per generation, reused
-- through Preview -> PDF -> Email" behavior): a second call with the same id from the SAME
-- project updates that row in place; a second call with an id that already belongs to a
-- DIFFERENT project's proposal is rejected outright rather than allowed to overwrite it.
create or replace function finalize_proposal(
  p_access_token text,
  p_id text,
  p_client_name text,
  p_client_email text,
  p_project_name text,
  p_recommended_system jsonb,
  p_pricing jsonb,
  p_financial_analysis jsonb,
  p_rule_id uuid,
  p_pricing_package_id uuid,
  p_snapshot jsonb
) returns table(proposal_number text) as $$
declare
  v_project_id uuid;
  v_existing_owner uuid;
  v_price numeric;
begin
  select id into v_project_id from projects where access_token = p_access_token;
  if not found then
    raise exception 'invalid_access_token' using errcode = '28000';
  end if;

  if p_id is null or length(trim(p_id)) = 0 or length(p_id) > 128 then
    raise exception 'invalid_proposal_id' using errcode = '22023';
  end if;
  if p_client_name is null or length(trim(p_client_name)) = 0 then
    raise exception 'invalid_client_name' using errcode = '22023';
  end if;
  if p_client_email is null or p_client_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'invalid_client_email' using errcode = '22023';
  end if;
  if p_recommended_system is null
     or not (p_recommended_system ? 'kw') or not (p_recommended_system ? 'isHybrid') then
    raise exception 'invalid_recommended_system' using errcode = '22023';
  end if;
  v_price := nullif(p_pricing ->> 'finalProposalPrice', '')::numeric;
  if p_pricing is null or v_price is null or v_price <= 0 then
    raise exception 'invalid_pricing' using errcode = '22023';
  end if;

  select project_uuid into v_existing_owner from proposals where id = p_id;
  if found and v_existing_owner is distinct from v_project_id then
    raise exception 'proposal_id_owned_by_another_project' using errcode = '28000';
  end if;

  insert into proposals (
    id, project_uuid, client_name, client_email, project_name,
    recommended_system, pricing, financial_analysis, rule_id, pricing_package_id, snapshot
  ) values (
    p_id, v_project_id, trim(p_client_name), lower(trim(p_client_email)), p_project_name,
    p_recommended_system, p_pricing, p_financial_analysis, p_rule_id, p_pricing_package_id, p_snapshot
  )
  on conflict (id) do update set
    client_name = excluded.client_name,
    client_email = excluded.client_email,
    project_name = excluded.project_name,
    recommended_system = excluded.recommended_system,
    pricing = excluded.pricing,
    financial_analysis = excluded.financial_analysis,
    rule_id = excluded.rule_id,
    pricing_package_id = excluded.pricing_package_id,
    snapshot = excluded.snapshot
  where proposals.project_uuid = v_project_id;

  return query select proposals.proposal_number from proposals where proposals.id = p_id;
end;
$$ language plpgsql security definer;
revoke all on function finalize_proposal(text, text, text, text, text, jsonb, jsonb, jsonb, uuid, uuid, jsonb) from public;
grant execute on function finalize_proposal(text, text, text, text, text, jsonb, jsonb, jsonb, uuid, uuid, jsonb) to anon, authenticated;

-- Attaches the PDF's storage path after the fact (client-side PDF build + upload still
-- happens after the proposal view renders, same as today - this just decouples it from row
-- creation). Token-gated and ownership-checked the same way as everything above; a caller
-- who doesn't hold the right access_token, or names a proposal id that isn't theirs,
-- silently affects nothing (returns false), matching the rest of this RPC family.
create or replace function record_proposal_pdf(
  p_access_token text, p_proposal_id text, p_pdf_storage_path text
) returns boolean as $$
declare v_project_id uuid;
begin
  select id into v_project_id from projects where access_token = p_access_token;
  if not found then return false; end if;
  update proposals set pdf_storage_path = p_pdf_storage_path
  where id = p_proposal_id and project_uuid = v_project_id;
  return found;
end;
$$ language plpgsql security definer;
revoke all on function record_proposal_pdf(text, text, text) from public;
grant execute on function record_proposal_pdf(text, text, text) to anon, authenticated;

-- ============================================================================
-- 5. Regeneration-safe finalize_project(): upsert instead of blind insert
-- ============================================================================
-- Today's finalize_project() (0004, extended by 0006) does a plain INSERT into each of the
-- four 1:1 draft tables every time it's called, with no unique constraint on project_id - so
-- either a double-click on Generate Proposal, or a customer going back to "Edit Inputs" and
-- generating again, silently creates duplicate client_information/energy_profiles/
-- technical_inspections/system_configurations rows for the same project. A unique index on
-- project_id plus ON CONFLICT DO UPDATE makes a regeneration overwrite the previous draft
-- data instead (matching "last generation wins" for draft/config data), while
-- system_recommendations stays append-only below (one new row per generation is the actual
-- history worth keeping).
create unique index if not exists client_information_project_id_key on client_information(project_id);
create unique index if not exists energy_profiles_project_id_key on energy_profiles(project_id);
create unique index if not exists technical_inspections_project_id_key on technical_inspections(project_id);
create unique index if not exists system_configurations_project_id_key on system_configurations(project_id);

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
  )
  on conflict (project_id) do update set
    name = excluded.name, project_name = excluded.project_name, property_type = excluded.property_type,
    location = excluded.location, phone = excluded.phone, email = excluded.email,
    location_lat = excluded.location_lat, location_lng = excluded.location_lng,
    google_place_id = excluded.google_place_id, location_notes = excluded.location_notes,
    updated_at = now();

  insert into energy_profiles (project_id, bill_labels, bills, rate, manual_daily_kwh, load_usage)
  values (v_id, p_energy -> 'billLabels', p_energy -> 'bills', nullif(p_energy ->> 'rate', '')::numeric, nullif(p_energy ->> 'manualDailyKwh', '')::numeric, p_energy ->> 'loadUsage')
  on conflict (project_id) do update set
    bill_labels = excluded.bill_labels, bills = excluded.bills, rate = excluded.rate,
    manual_daily_kwh = excluded.manual_daily_kwh, load_usage = excluded.load_usage;

  -- status is deliberately NOT overwritten once an admin has moved it past 'pending' - a
  -- customer regenerating their proposal after a site visit was already completed must not
  -- silently reset that work back to 'pending'. Every other field still reflects the latest
  -- wizard submission.
  insert into technical_inspections (project_id, status, floors, roof_area, roof_type, roof_age, roof_condition, rafter_size, rafter_spacing, breaker_at, voltage, phase, breaker_space, remarks)
  values (v_id, coalesce(p_technical ->> 'status', 'pending'), p_technical ->> 'floors', p_technical ->> 'roofArea', p_technical ->> 'roofType', p_technical ->> 'roofAge', p_technical ->> 'roofCondition', p_technical ->> 'rafterSize', p_technical ->> 'rafterSpacing', p_technical ->> 'breakerAT', p_technical ->> 'voltage', p_technical ->> 'phase', p_technical ->> 'breakerSpace', p_technical ->> 'remarks')
  on conflict (project_id) do update set
    status = case when technical_inspections.status = 'completed' then technical_inspections.status else excluded.status end,
    floors = excluded.floors, roof_area = excluded.roof_area, roof_type = excluded.roof_type,
    roof_age = excluded.roof_age, roof_condition = excluded.roof_condition, rafter_size = excluded.rafter_size,
    rafter_spacing = excluded.rafter_spacing, breaker_at = excluded.breaker_at, voltage = excluded.voltage,
    phase = excluded.phase, breaker_space = excluded.breaker_space, remarks = excluded.remarks;

  insert into system_configurations (project_id, mode, custom_kw, selected_finance, vat_rate_pct, markup_rate_pct, labor_rate_per_kwp, battery_labor_cost, capacity_factor, peak_sun_hours)
  values (v_id, p_config ->> 'mode', nullif(p_config ->> 'customKw', '')::numeric, p_config ->> 'selectedFinance', nullif(p_config ->> 'vatRatePct', '')::numeric, nullif(p_config ->> 'markupRatePct', '')::numeric, nullif(p_config ->> 'laborRatePerKwp', '')::numeric, nullif(p_config ->> 'batteryLaborCost', '')::numeric, nullif(p_config ->> 'capacityFactor', '')::numeric, nullif(p_config ->> 'peakSunHours', '')::numeric)
  on conflict (project_id) do update set
    mode = excluded.mode, custom_kw = excluded.custom_kw, selected_finance = excluded.selected_finance,
    vat_rate_pct = excluded.vat_rate_pct, markup_rate_pct = excluded.markup_rate_pct,
    labor_rate_per_kwp = excluded.labor_rate_per_kwp, battery_labor_cost = excluded.battery_labor_cost,
    capacity_factor = excluded.capacity_factor, peak_sun_hours = excluded.peak_sun_hours;

  -- Unchanged: append-only. Every Generate Proposal click is a new recommendation worth
  -- keeping in history, unlike the draft tables above.
  insert into system_recommendations (project_id, recommended_kw, tier, is_hybrid, panel_count, inverter_model, battery_model, final_price, rule_id, pricing_package_id)
  values (v_id, nullif(p_recommendation ->> 'kw', '')::numeric, p_recommendation ->> 'tier', (p_recommendation ->> 'isHybrid')::boolean, nullif(p_recommendation ->> 'panelCount', '')::integer, p_recommendation ->> 'inverterModel', p_recommendation ->> 'batteryModel', nullif(p_recommendation ->> 'finalPrice', '')::numeric, nullif(p_recommendation ->> 'ruleId', '')::uuid, nullif(p_recommendation ->> 'pricingPackageId', '')::uuid);

  update projects set status = 'generated', updated_at = now() where id = v_id;
  return true;
end;
$$ language plpgsql security definer;
-- Signature is unchanged from 0004/0006, so the existing grant already covers this
-- replacement body; re-asserted defensively, same as 0006 did for the same reason.
revoke all on function finalize_project(text, jsonb, jsonb, jsonb, jsonb, jsonb) from public;
grant execute on function finalize_project(text, jsonb, jsonb, jsonb, jsonb, jsonb) to anon, authenticated;

-- ============================================================================
-- Deliberately NOT in this migration
-- ============================================================================
-- - Any change to send-proposal-email: it already only ever reads proposals by id via the
--   service-role key, so it automatically starts reading validated data the moment
--   finalize_proposal() is the only write path - no code change needed there.
-- - Any change to the client_information/energy_profiles/... RLS policies: the existing
--   "admin can read X" policies already cover every column added here (0006 already noted
--   the same for its own new columns).
-- - Any frontend change: index.html still calls DataService.createProposalRecord()'s raw
--   table write today. Wiring generateProposal()/uploadAndSendProposal() to call
--   finalize_proposal() / record_proposal_pdf() instead is the next phase, done together with
--   standing up the fresh Supabase project this migration set targets - not before.
