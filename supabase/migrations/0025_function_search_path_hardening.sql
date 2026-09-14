-- Security hardening: pin search_path on every SECURITY DEFINER function.
--
-- RENUMBERED FROM 0012 TO 0025
-- This file originally shipped as 0012_function_search_path_hardening.sql. It was renumbered
-- (content otherwise unchanged, aside from the fn_audit_log() removal noted further below) because
-- version 0012 collided with an out-of-band migration ("grant_admin_profiles_select") that had
-- already been applied directly to the remote database outside of this repository's migration
-- history — the version number was taken, but the content it recorded does not exist in git.
-- Comments below that cite bare migration numbers (0022/0023/0024) refer to this file's siblings
-- at their current, post-renumbering names: 0022_electrical_runs_critical_loads.sql,
-- 0023_wire_rate_defaults_backfill.sql, 0024_proposal_alternatives.sql.
--
-- WHY A NEW MIGRATION (in its original sense — additive rather than editing an applied one)
-- 0003, 0004, 0006, 0008 (the real, remote-applied migrations of those numbers), plus
-- 0022_electrical_runs_critical_loads.sql and 0024_proposal_alternatives.sql, are (or may be)
-- already applied by the time this runs. An applied migration is
-- never edited — that would create migration-history drift between this repository and the remote
-- database. Everything below is therefore additive and idempotent: it only re-declares function
-- bodies with CREATE OR REPLACE and re-asserts grants. No table is created, altered or dropped, no
-- row is written, read or deleted, and no policy semantics change — so this is data-preserving by
-- construction and safe to run against a database at any of those migration states.
--
-- WHAT WAS WRONG
-- Every SECURITY DEFINER function in this schema except save_proposal_alternatives() ran with an
-- INHERITED, caller-controlled search_path, and save_proposal_alternatives() pinned it to the
-- writable `public, pg_temp` rather than to empty. A SECURITY DEFINER function executes with the
-- privileges of its OWNER, so an unqualified name inside its body is resolved using whatever
-- search_path the CALLER supplied. A caller who can create objects in any schema on their own
-- search_path can shadow an unqualified `projects`, `admin_profiles` or `audit_logs` and have the
-- function operate on their object with owner privileges. This is Supabase database-advisor lint
-- 0011_function_search_path_mutable.
--
-- THE FIX, per current Supabase guidance (verified against
-- https://supabase.com/docs/guides/database/database-advisors and
-- https://supabase.com/docs/guides/database/postgres/row-level-security, September 2026):
-- "We recommend pinning functions' search_path to an empty string, search_path = '', which forces
-- all references within the function's body to be fully qualified." Every body below is therefore
-- schema-qualified (public.table_name, auth.uid()). pg_catalog is always searched implicitly and
-- is not user-writable, so built-ins (now(), coalesce(), to_jsonb(), the type names) need no
-- qualification.
--
-- SECURITY DEFINER vs SECURITY INVOKER — each retained definer right is justified, not inherited
-- by habit:
--   is_active_admin()                  definer REQUIRED. It reads public.admin_profiles, which has
--                                      RLS enabled. As invoker it would consult the very policies
--                                      that call it, producing infinite recursion.
--   fn_audit_log()                     definer REQUIRED. Writes public.audit_logs, which has no
--                                      INSERT policy by design, so the audit trail cannot be
--                                      forged or suppressed by the writing client.
--   create_project(), get_project_by_token(), save_project_progress(), finalize_project(),
--   record_project_file(), save_proposal_alternatives()
--                                      definer REQUIRED. The public no-login wizard runs as `anon`,
--                                      which deliberately holds NO table policy on project data.
--                                      The opaque projects.access_token IS the authorization
--                                      check, verified inside each function; an unknown token
--                                      resolves to no project and the function returns
--                                      false/null without touching a row. Definer rights are not
--                                      being used here to paper over a broken RLS policy — the
--                                      default-deny is the intended model.
--   assistant_*()                      definer REQUIRED, and granted to service_role ONLY, so they
--                                      are unreachable from the browser at all.
-- No function is switched to SECURITY DEFINER by this migration, and none is granted to a role it
-- did not already have.
--
-- GRANTS: every function re-asserts `revoke all ... from public` before granting the exact roles
-- it already had. EXECUTE on a new function is granted to PUBLIC by default in PostgreSQL, and
-- CREATE OR REPLACE preserves existing grants — the revoke is re-stated so the intended set is
-- explicit and verifiable rather than assumed.
--
-- PRIVILEGE ESCALATION FOUND AND FIXED HERE (verified by execution against a local database):
-- Supabase ships `alter default privileges in schema public grant execute on functions to anon,
-- authenticated, service_role`. That default fires on every function CREATED in public and grants
-- anon/authenticated an EXPLICIT, per-role EXECUTE privilege. `revoke all ... from public` does
-- NOT remove an explicit role grant — PUBLIC and `anon` are different grantees — so migration
-- 0008's "service_role only" intent was silently defeated: pg_proc.proacl showed
-- `anon=X/postgres` on all three assistant_* functions.
--
-- The consequence was live and reachable over the Data API. assistant_touch_conversation() is
-- SECURITY DEFINER and takes a RAW project_id rather than an access token (it was only ever meant
-- to be called by the Edge Function as service_role), and it DELETES the conversation's messages
-- whenever the row it finds has expired. An unauthenticated caller holding a project id could
-- therefore destroy that project's assistant history. Reproduced locally: as `anon`,
-- `select public.assistant_touch_conversation('<project id>', 'victim-session')` returned a row
-- id and assistant_messages went from 1 row to 0.
--
-- The fix is an explicit revoke from the two browser-facing roles. It is stated for every
-- service_role-only function and for the trigger function, and it is idempotent.

-- ---------------------------------------------------------------------------
-- 0003 — audit trigger
--
-- fn_audit_log() is intentionally NOT redeclared here. This migration was renumbered from its
-- original slot (0012) to 0025 to resolve a version collision with an out-of-band remote
-- migration (see the renumbering note at the top of this file). In its new position it runs
-- AFTER 0019_audit_provenance.sql, which already redeclares fn_audit_log() with this exact same
-- hardening (SECURITY DEFINER, search_path = '', identical revoke/grant pair) PLUS the
-- audit_logs.source column write. If this migration still redeclared fn_audit_log() with its
-- original (pre-0019) body, it would silently clobber 0019's version and revert the source
-- column back to unset on every future audit row. The hardening goal for this one function is
-- therefore already fully satisfied by 0019 and is deliberately left to it alone.
-- ---------------------------------------------------------------------------
-- 0004 — admin predicate
-- ---------------------------------------------------------------------------
create or replace function public.is_active_admin() returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admin_profiles
    where user_id = auth.uid() and role = 'admin' and active = true
  );
$$;
-- Read by RLS policies for both roles, so both must retain EXECUTE; PUBLIC must not.
revoke all on function public.is_active_admin() from public;
grant execute on function public.is_active_admin() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 0004 — token-gated public RPCs
-- ---------------------------------------------------------------------------
create or replace function public.create_project() returns table(id uuid, access_token text, project_code text)
language sql
security definer
set search_path = ''
as $$
  insert into public.projects default values returning projects.id, projects.access_token, projects.project_code;
$$;
revoke all on function public.create_project() from public;
grant execute on function public.create_project() to anon, authenticated;

create or replace function public.get_project_by_token(p_access_token text) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_project public.projects;
begin
  select * into v_project from public.projects where access_token = p_access_token;
  if not found then return null; end if;
  return jsonb_build_object(
    'id', v_project.id, 'project_code', v_project.project_code, 'status', v_project.status,
    'progress_data', v_project.progress_data, 'updated_at', v_project.updated_at
  );
end;
$$;
revoke all on function public.get_project_by_token(text) from public;
grant execute on function public.get_project_by_token(text) to anon, authenticated;

create or replace function public.save_project_progress(p_access_token text, p_progress jsonb) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  select id into v_id from public.projects where access_token = p_access_token;
  if not found then return false; end if;
  update public.projects set progress_data = p_progress, updated_at = now() where id = v_id;
  return true;
end;
$$;
revoke all on function public.save_project_progress(text, jsonb) from public;
grant execute on function public.save_project_progress(text, jsonb) to anon, authenticated;

-- Body is 0022_electrical_runs_critical_loads.sql's current form verbatim (client location
-- columns from 0006 + the electrical-run and wire-rate columns from 0022), only schema-qualified.
-- No column list changes here.
create or replace function public.finalize_project(
  p_access_token text, p_client jsonb, p_energy jsonb, p_technical jsonb, p_config jsonb, p_recommendation jsonb
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  select id into v_id from public.projects where access_token = p_access_token;
  if not found then return false; end if;

  insert into public.client_information (
    project_id, name, project_name, property_type, location, phone, email,
    location_lat, location_lng, google_place_id, location_notes
  )
  values (
    v_id, p_client ->> 'name', p_client ->> 'project', p_client ->> 'propertyType', p_client ->> 'location', p_client ->> 'phone', p_client ->> 'email',
    nullif(p_client ->> 'locationLat', '')::double precision, nullif(p_client ->> 'locationLng', '')::double precision,
    p_client ->> 'googlePlaceId', p_client ->> 'locationNotes'
  );

  insert into public.energy_profiles (project_id, bill_labels, bills, rate, manual_daily_kwh, load_usage)
  values (v_id, p_energy -> 'billLabels', p_energy -> 'bills', nullif(p_energy ->> 'rate', '')::numeric, nullif(p_energy ->> 'manualDailyKwh', '')::numeric, p_energy ->> 'loadUsage');

  insert into public.technical_inspections (project_id, status, floors, roof_area, roof_type, roof_age, roof_condition, rafter_size, rafter_spacing, breaker_at, voltage, phase, breaker_space, ac_wire_distance_m, dc_wire_distance_m, total_critical_loads_w, remarks)
  values (v_id, coalesce(p_technical ->> 'status', 'pending'), p_technical ->> 'floors', p_technical ->> 'roofArea', p_technical ->> 'roofType', p_technical ->> 'roofAge', p_technical ->> 'roofCondition', p_technical ->> 'rafterSize', p_technical ->> 'rafterSpacing', p_technical ->> 'breakerAT', p_technical ->> 'voltage', p_technical ->> 'phase', p_technical ->> 'breakerSpace', nullif(p_technical ->> 'acWireDistanceM', '')::numeric, nullif(p_technical ->> 'dcWireDistanceM', '')::numeric, nullif(p_technical ->> 'totalCriticalLoadsW', '')::numeric, p_technical ->> 'remarks');

  -- The two wire rates are COALESCEd to the shipped material rates rather than passed through as
  -- a bare NULL. 0022_electrical_runs_critical_loads.sql gave these columns `default 180` /
  -- `default 150` precisely so a row written without them still records a sane rate basis, but an
  -- INSERT that supplies the column explicitly — which this one always does — overrides the
  -- DEFAULT with the NULL it supplies, so the default could never actually fire here. An older
  -- cached client build that omits the keys therefore stored a null rate basis against a real
  -- quoted proposal. Verified locally: before this coalesce, finalize_project() with no rate keys
  -- wrote ac_wire_rate_per_meter = null. A deliberate 0 is NOT affected: '0' is not '', so
  -- nullif() passes it through and coalesce() keeps it, preserving
  -- 0023_wire_rate_defaults_backfill.sql's rule that a stored 0 is an admin override and is never
  -- reset.
  insert into public.system_configurations (project_id, mode, custom_kw, selected_finance, vat_rate_pct, markup_rate_pct, labor_rate_per_kwp, battery_labor_cost, ac_wire_rate_per_meter, dc_wire_rate_per_meter, capacity_factor, peak_sun_hours)
  values (v_id, p_config ->> 'mode', nullif(p_config ->> 'customKw', '')::numeric, p_config ->> 'selectedFinance', nullif(p_config ->> 'vatRatePct', '')::numeric, nullif(p_config ->> 'markupRatePct', '')::numeric, nullif(p_config ->> 'laborRatePerKwp', '')::numeric, nullif(p_config ->> 'batteryLaborCost', '')::numeric, coalesce(nullif(p_config ->> 'acWireRatePerMeter', '')::numeric, 180), coalesce(nullif(p_config ->> 'dcWireRatePerMeter', '')::numeric, 150), nullif(p_config ->> 'capacityFactor', '')::numeric, nullif(p_config ->> 'peakSunHours', '')::numeric);

  insert into public.system_recommendations (project_id, recommended_kw, tier, is_hybrid, panel_count, inverter_model, battery_model, final_price, rule_id, pricing_package_id)
  values (v_id, nullif(p_recommendation ->> 'kw', '')::numeric, p_recommendation ->> 'tier', (p_recommendation ->> 'isHybrid')::boolean, nullif(p_recommendation ->> 'panelCount', '')::integer, p_recommendation ->> 'inverterModel', p_recommendation ->> 'batteryModel', nullif(p_recommendation ->> 'finalPrice', '')::numeric, nullif(p_recommendation ->> 'ruleId', '')::uuid, nullif(p_recommendation ->> 'pricingPackageId', '')::uuid);

  update public.projects set status = 'generated', updated_at = now() where id = v_id;
  return true;
end;
$$;
revoke all on function public.finalize_project(text, jsonb, jsonb, jsonb, jsonb, jsonb) from public;
grant execute on function public.finalize_project(text, jsonb, jsonb, jsonb, jsonb, jsonb) to anon, authenticated;

create or replace function public.record_project_file(
  p_access_token text, p_filename text, p_storage_path text, p_mime_type text, p_file_kind text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  select id into v_id from public.projects where access_token = p_access_token;
  if not found then return false; end if;
  insert into public.project_files (project_id, original_filename, storage_path, mime_type, file_kind)
  values (v_id, p_filename, p_storage_path, p_mime_type, p_file_kind);
  return true;
end;
$$;
revoke all on function public.record_project_file(text, text, text, text, text) from public;
grant execute on function public.record_project_file(text, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 0008 — assistant retention (service_role only; never reachable from the browser)
-- ---------------------------------------------------------------------------
create or replace function public.assistant_touch_conversation(p_project_id uuid, p_session_id text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_prev_expires_at timestamptz;
  v_attempts int := 0;
begin
  loop
    v_attempts := v_attempts + 1;
    insert into public.assistant_conversations (project_id, session_id, created_at, last_activity_at, expires_at)
    values (p_project_id, p_session_id, now(), now(), now() + interval '1 hour')
    on conflict (project_id, session_id) do nothing;

    select id, expires_at into v_id, v_prev_expires_at
      from public.assistant_conversations
      where project_id = p_project_id and session_id = p_session_id
      for update;

    exit when v_id is not null or v_attempts >= 3;
  end loop;

  if v_id is null then
    raise exception 'assistant_touch_conversation: could not resolve a conversation for this project/session';
  end if;

  if v_prev_expires_at <= now() then
    delete from public.assistant_messages where conversation_id = v_id;
    update public.assistant_conversations
      set created_at = now(), last_activity_at = now(), expires_at = now() + interval '1 hour'
      where id = v_id;
  else
    update public.assistant_conversations
      set last_activity_at = now(), expires_at = now() + interval '1 hour'
      where id = v_id;
  end if;

  return v_id;
end;
$$;
revoke all on function public.assistant_touch_conversation(uuid, text) from public;
-- The escalation fix: strip the EXECUTE that Supabase's default privileges granted to the two
-- browser-facing roles. Without this line an unauthenticated caller can wipe a project's
-- assistant messages (see the header note).
revoke all on function public.assistant_touch_conversation(uuid, text) from anon, authenticated;
grant execute on function public.assistant_touch_conversation(uuid, text) to service_role;

create or replace function public.assistant_get_active_conversation(p_project_id uuid, p_session_id text)
returns table(id uuid, created_at timestamptz, last_activity_at timestamptz, expires_at timestamptz)
language sql
security definer
set search_path = ''
as $$
  select id, created_at, last_activity_at, expires_at
  from public.assistant_conversations
  where project_id = p_project_id and session_id = p_session_id and expires_at > now()
  limit 1;
$$;
revoke all on function public.assistant_get_active_conversation(uuid, text) from public;
-- Reads another project's conversation metadata by raw project id — service_role only.
revoke all on function public.assistant_get_active_conversation(uuid, text) from anon, authenticated;
grant execute on function public.assistant_get_active_conversation(uuid, text) to service_role;

create or replace function public.assistant_cleanup_expired() returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.assistant_conversations where expires_at <= now();
$$;
revoke all on function public.assistant_cleanup_expired() from public;
-- A bulk DELETE primitive — must never be reachable from a browser role.
revoke all on function public.assistant_cleanup_expired() from anon, authenticated;
grant execute on function public.assistant_cleanup_expired() to service_role;

-- ---------------------------------------------------------------------------
-- 0024_proposal_alternatives.sql — proposal alternatives writer
--
-- Same body and same validation as 0024_proposal_alternatives.sql, with search_path tightened from the writable
-- `public, pg_temp` to `''` and every object schema-qualified. `public, pg_temp` still let a
-- caller who can create objects in public (or in their temp schema, which precedes nothing here
-- but is user-writable) influence name resolution inside a definer function; an empty search_path
-- removes that surface entirely.
-- ---------------------------------------------------------------------------
create or replace function public.save_proposal_alternatives(
  p_access_token text, p_alternatives jsonb
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_alt jsonb;
  v_alt_id uuid;
  v_item jsonb;
  v_index smallint := 0;
  v_category text;
  v_qty integer;
  v_unit_price numeric;
begin
  -- Authorization: an unknown or expired token resolves to no project and the function refuses.
  select id into v_id from public.projects where access_token = p_access_token;
  if not found then return false; end if;

  if jsonb_typeof(p_alternatives) <> 'array' then return false; end if;
  -- Hard cap: never accept a third alternative, whatever the client sends.
  if jsonb_array_length(p_alternatives) > 2 then return false; end if;

  delete from public.proposal_alternatives where project_id = v_id;

  for v_alt in select * from jsonb_array_elements(p_alternatives)
  loop
    v_index := v_index + 1;
    insert into public.proposal_alternatives (
      project_id, option_index, system_type, capacity_token, capacity_kw,
      is_recommended_capacity, configuration_mode,
      vat_exclusive, vat_inclusive, final_price, monthly_savings, payback_months, validation_warnings
    ) values (
      v_id, v_index,
      coalesce(v_alt ->> 'systemType', 'hybrid'),
      coalesce(v_alt ->> 'capacity', 'custom'),
      nullif(v_alt ->> 'capacityKw', '')::numeric,
      coalesce((v_alt ->> 'isRecommendedCapacity')::boolean, false),
      coalesce(v_alt ->> 'configurationMode', 'recommended'),
      nullif(v_alt ->> 'vatExclusive', '')::numeric,
      nullif(v_alt ->> 'vatInclusive', '')::numeric,
      nullif(v_alt ->> 'finalPrice', '')::numeric,
      nullif(v_alt ->> 'monthlySavings', '')::numeric,
      nullif(v_alt ->> 'paybackMonths', '')::numeric,
      coalesce(v_alt -> 'validationWarnings', '[]'::jsonb)
    ) returning id into v_alt_id;

    for v_item in select * from jsonb_array_elements(coalesce(v_alt -> 'items', '[]'::jsonb))
    loop
      v_category := v_item ->> 'category';
      if v_category is null or v_category not in ('inverter', 'battery') then return false; end if;

      if coalesce(v_item ->> 'quantity', '') !~ '^[0-9]+$' then return false; end if;
      v_qty := (v_item ->> 'quantity')::integer;
      if v_qty < 1 or v_qty > 100 then return false; end if;

      if (v_item ->> 'unitPrice') is not null and (v_item ->> 'unitPrice') <> ''
         and (v_item ->> 'unitPrice') !~ '^[0-9]+(\.[0-9]+)?$' then return false; end if;
      v_unit_price := nullif(v_item ->> 'unitPrice', '')::numeric;

      insert into public.proposal_alternative_items (
        alternative_id, category, catalog_id, model, brand, quantity, unit_price, line_total,
        rating_kw, capacity_kwh, phase, voltage
      ) values (
        v_alt_id, v_category,
        coalesce(v_item ->> 'catalogId', ''),
        coalesce(v_item ->> 'model', ''),
        v_item ->> 'brand',
        v_qty, v_unit_price,
        nullif(v_item ->> 'lineTotal', '')::numeric,
        nullif(v_item ->> 'ratingKw', '')::numeric,
        nullif(v_item ->> 'capacityKwh', '')::numeric,
        v_item ->> 'phase',
        v_item ->> 'voltage'
      );
    end loop;
  end loop;

  update public.projects set updated_at = now() where id = v_id;
  return true;
end;
$$;
revoke all on function public.save_proposal_alternatives(text, jsonb) from public;
grant execute on function public.save_proposal_alternatives(text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- RLS is deliberately NOT changed here.
--
-- The read model stays exactly as 0004_rls_policies.sql / 0024_proposal_alternatives.sql defined it: admins read via is_active_admin(), and no
-- anon/authenticated INSERT/UPDATE/DELETE policy exists on any project-scoped table, so a signed-in
-- user cannot reach another user's project or proposal alternatives by any direct route — the only
-- writer is the token-gated SECURITY DEFINER RPC above. There are consequently no UPDATE policies
-- needing USING/WITH CHECK pairs on these tables, because there are no UPDATE policies at all;
-- adding one would widen access rather than restrict it.
--
-- No policy anywhere in this schema reads auth.jwt() -> 'user_metadata'. Admin authorization is a
-- server-side public.admin_profiles row keyed on auth.uid(), which the user cannot edit.
-- ---------------------------------------------------------------------------
