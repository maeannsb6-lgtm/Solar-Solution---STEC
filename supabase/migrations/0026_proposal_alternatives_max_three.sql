-- Raise the proposal-alternative ceiling from TWO to THREE.
--
-- WHY
-- A client may now be quoted three options side by side (3 kW + 6 kW + 10 kW). The browser limit
-- (Component.MAX_PROPOSAL_ALTERNATIVES) was raised to 3, but the server refused a third write in
-- TWO independent places, so without this migration a third option saved fine locally and was
-- silently dropped by the database:
--
--   1. proposal_alternatives.option_index  CHECK (option_index in (1, 2))
--                                          — 0024_proposal_alternatives.sql wrote this inline. option_index 3 violates it,
--                                            which aborts save_proposal_alternatives() AFTER its
--                                            `delete`, so a re-save could lose the two options the
--                                            project already had.
--   2. save_proposal_alternatives()        `if jsonb_array_length(p_alternatives) > 2 then return
--                                            false; end if;`
--
-- Both are lifted to 3 here. The ceiling is kept — it is not removed — so a malformed or hostile
-- payload still cannot create a fourth row.
--
-- SAFETY / SCOPE
-- Additive and data-preserving. 0024_proposal_alternatives.sql and 0025_function_search_path_hardening.sql are NOT edited; this file only widens one CHECK
-- constraint and re-declares one function body with CREATE OR REPLACE. No table is created or
-- dropped, no column is added or removed, no row is written, read or deleted, and no policy is
-- touched. Widening a CHECK can never invalidate an existing row: every row that satisfied
-- `in (1, 2)` also satisfies `in (1, 2, 3)`.
--
-- Idempotent: re-running it drops and re-adds the same constraint and replaces the same function.

-- ---------------------------------------------------------------------------
-- 1. Widen the option_index domain to three slots.
--
-- 0024_proposal_alternatives.sql created the constraint inline, so PostgreSQL named it with its
-- usual `<table>_<column>_check` convention. Both that generated name and the explicit name used
-- below are dropped IF EXISTS, so this runs cleanly whether the database is at
-- 0024_proposal_alternatives.sql/0025_function_search_path_hardening.sql or has already had this
-- migration applied once.
--
-- The constraint is re-added under an explicit name and is deliberately NOT created as NOT VALID:
-- the table is small, the check is widening, and every existing row already passes, so a full
-- validation scan is correct and cheap.
-- ---------------------------------------------------------------------------
alter table public.proposal_alternatives
  drop constraint if exists proposal_alternatives_option_index_check;
alter table public.proposal_alternatives
  drop constraint if exists proposal_alternatives_option_index_max3;

alter table public.proposal_alternatives
  add constraint proposal_alternatives_option_index_max3
  check (option_index in (1, 2, 3));

comment on column public.proposal_alternatives.option_index is
  'Proposal option slot, 1..3. The client may save one, two or three alternatives; the ceiling is enforced here and again in save_proposal_alternatives(), so neither a direct write nor an oversized RPC payload can create a fourth.';

comment on table public.proposal_alternatives is
  'One saved proposal option. A project has one, two or three; each carries its own system type, capacity, design mode, pricing and BOQ line items. Totals are never summed across rows — the options are alternatives, not a combined quote.';

-- ---------------------------------------------------------------------------
-- 2. Re-declare the writer with the cap raised to 3.
--
-- This is 0025_function_search_path_hardening.sql's hardened body verbatim — same authorization,
-- same validation, same replacement semantics — with ONE line changed (`> 2` becomes `> 3`).
-- Every security property of 0025 is carried over deliberately and none is relaxed:
--
--   * SECURITY DEFINER is retained. The public no-login wizard runs as `anon`, which by design
--     holds no INSERT/UPDATE/DELETE policy on either table; the opaque projects.access_token IS
--     the authorization check, verified inside the function. An unknown or expired token resolves
--     to no project and the function returns false without touching a row.
--   * `set search_path = ''` is retained and every object stays schema-qualified, so a caller
--     cannot shadow `projects`, `proposal_alternatives` or a built-in and have it execute with
--     owner privileges (Supabase lint 0011_function_search_path_mutable).
--   * The project id is still never accepted from the caller.
--   * Numeric, category and quantity validation are unchanged: category must be inverter|battery,
--     quantity must match ^[0-9]+$ and fall in 1..100, unit_price must be null or a non-negative
--     decimal. Bad payloads still return false cleanly rather than raising.
--   * Replacement semantics are unchanged: the project's alternatives are deleted and re-inserted
--     wholesale, so a re-save cannot accumulate stale options. Child rows follow via
--     `on delete cascade`, so no orphan line item can survive a re-save.
--   * Grants are unchanged: revoked from PUBLIC, executable only by anon and authenticated.
--     service_role is still deliberately not granted.
--
-- The array-length guard runs BEFORE the delete, so an oversized payload is refused without
-- destroying the options the project already had.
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
  -- Hard cap: three options is the maximum, whatever the client sends. Checked before the delete
  -- below so a rejected payload leaves the existing options intact.
  if jsonb_array_length(p_alternatives) > 3 then return false; end if;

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

-- Re-asserted after CREATE OR REPLACE, matching 0024_proposal_alternatives.sql and
-- 0025_function_search_path_hardening.sql. service_role is deliberately not
-- granted — nothing server-side calls this, and the service-role key never reaches the browser.
revoke all on function public.save_proposal_alternatives(text, jsonb) from public;
grant execute on function public.save_proposal_alternatives(text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- RLS is deliberately NOT changed here.
--
-- The read model stays exactly as 0004_rls_policies.sql / 0024_proposal_alternatives.sql defined
-- it: admins read via is_active_admin(), and no
-- anon/authenticated INSERT/UPDATE/DELETE policy exists on either table, so the browser still
-- cannot write proposal_alternatives directly even with a valid session. Allowing a third option
-- required widening a value domain, not widening who may write.
-- ---------------------------------------------------------------------------
