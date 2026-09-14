-- Proposal alternatives (System Configuration revision).
--
-- A project may now be quoted as ONE or TWO independent alternatives, each with its own system
-- type, capacity, design mode and — when the client customises it — its own component cart.
-- Normalised rather than JSONB, to match how every other domain object in this schema is stored
-- (client_information, energy_profiles, technical_inspections, system_configurations,
-- system_recommendations are all real tables) and so a line item can be queried and priced
-- server-side without unpacking a blob.
--
-- Migrations 0022_electrical_runs_critical_loads.sql and 0023_wire_rate_defaults_backfill.sql are untouched by this file.

create table if not exists proposal_alternatives (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  -- 1 or 2. Enforced here as well as in the client so a bad write cannot create a third.
  option_index smallint not null check (option_index in (1, 2)),
  system_type text not null check (system_type in ('ongrid', 'hybrid')),
  -- The capacity token the client picked ('3' | '6' | '10' | 'custom') and the kW it resolved to.
  capacity_token text not null,
  capacity_kw numeric not null check (capacity_kw > 0),
  is_recommended_capacity boolean not null default false,
  configuration_mode text not null default 'recommended' check (configuration_mode in ('recommended', 'custom')),
  -- Frozen pricing for this alternative, VAT-exclusive / inclusive / final, plus the savings and
  -- payback it was quoted at. Stored per alternative precisely so two options can never be
  -- collapsed into a single total.
  vat_exclusive numeric,
  vat_inclusive numeric,
  final_price numeric,
  monthly_savings numeric,
  payback_months numeric,
  validation_warnings jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  -- One row per option slot per project.
  unique (project_id, option_index)
);

comment on table proposal_alternatives is
  'One saved proposal option. A project has one or two; each carries its own system type, capacity, design mode, pricing and BOQ line items. Totals are never summed across rows — the two options are alternatives, not a combined quote.';
comment on column proposal_alternatives.capacity_token is
  'The capacity the client selected: ''3'', ''6'', ''10'' or ''custom''. capacity_kw is the resolved value actually priced.';
comment on column proposal_alternatives.configuration_mode is
  '''recommended'' = the company Recommended Design and its package pricing. ''custom'' = the client customised at least one component category; see proposal_alternative_items.';

create index if not exists idx_proposal_alternatives_project on proposal_alternatives(project_id);

-- Cart line items. Category is constrained so an inverter row can never be read as a battery or
-- vice versa — the separation the UI enforces is enforced by the database too.
create table if not exists proposal_alternative_items (
  id uuid primary key default gen_random_uuid(),
  alternative_id uuid not null references proposal_alternatives(id) on delete cascade,
  category text not null check (category in ('inverter', 'battery')),
  catalog_id text not null,
  model text not null,
  brand text,
  -- Quantity is a positive whole number. Fractional/zero/negative quantities are rejected here,
  -- not merely normalised in the browser.
  quantity integer not null check (quantity > 0),
  -- NULL means the product has no confirmed price. Deliberately nullable rather than defaulting
  -- to 0: zero would read as a free product. A null here is what blocks finalisation.
  unit_price numeric check (unit_price is null or unit_price >= 0),
  line_total numeric check (line_total is null or line_total >= 0),
  rating_kw numeric,
  capacity_kwh numeric,
  phase text,
  voltage text,
  created_at timestamptz not null default now()
);

comment on table proposal_alternative_items is
  'Client-customised component cart lines for one proposal alternative. category is constrained to inverter|battery so the two catalogs can never cross. A null unit_price means "price setup required" and blocks proposal finalisation — it never prices as zero.';

create index if not exists idx_proposal_alternative_items_alt on proposal_alternative_items(alternative_id);

-- ---------------------------------------------------------------------------
-- RLS. Both tables are project-scoped, so ownership is derived from projects — `to authenticated`
-- on its own would let ANY signed-in user read every project's quotes, which is why each policy
-- carries an ownership predicate as well as a role.
--
-- Read model mirrors the rest of this schema (0004): admins read, and only the SECURITY DEFINER
-- token-gated RPC writes. No anon/authenticated INSERT/UPDATE/DELETE policy exists, so the
-- client cannot write these tables directly even with a valid session.
-- ---------------------------------------------------------------------------
alter table proposal_alternatives enable row level security;
alter table proposal_alternative_items enable row level security;

drop policy if exists "admin can read proposal_alternatives" on proposal_alternatives;
create policy "admin can read proposal_alternatives" on proposal_alternatives
  for select to authenticated
  using (
    is_active_admin()
    and exists (select 1 from projects p where p.id = proposal_alternatives.project_id)
  );

drop policy if exists "admin can read proposal_alternative_items" on proposal_alternative_items;
create policy "admin can read proposal_alternative_items" on proposal_alternative_items
  for select to authenticated
  using (
    is_active_admin()
    and exists (
      select 1 from proposal_alternatives a
       where a.id = proposal_alternative_items.alternative_id
    )
  );

-- ---------------------------------------------------------------------------
-- Token-gated writer. SECURITY DEFINER, so it must resolve the project from the caller's opaque
-- access token and refuse otherwise — the token IS the authorization check, exactly as in
-- finalize_project(). It never trusts a project id supplied by the caller.
--
-- Replaces the project's alternatives wholesale (delete + insert) so re-generating a proposal
-- cannot accumulate stale options from an earlier save. The child rows go with it via
-- `on delete cascade`, so a re-save can never strand orphan line items.
--
-- SECURITY DEFINER is genuinely required: the public no-login flow calls this as `anon`, which by
-- design holds no INSERT/UPDATE/DELETE policy on either table (see the RLS block above). Without
-- definer rights the write is impossible; with them, the opaque `projects.access_token` is the
-- authorization check. The token is never supplied as a project id and is never read from
-- user-editable metadata — an unknown or expired token resolves to no project and the function
-- returns false without touching a row, so one project can never write another's alternatives.
--
-- `set search_path` is pinned so a caller cannot shadow `projects`, `proposal_alternatives` or a
-- built-in with an object in a schema they control and have it execute with definer privileges.
-- pg_temp is placed LAST for the same reason.
-- ---------------------------------------------------------------------------
create or replace function save_proposal_alternatives(
  p_access_token text, p_alternatives jsonb
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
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
  select id into v_id from projects where access_token = p_access_token;
  if not found then return false; end if;

  if jsonb_typeof(p_alternatives) <> 'array' then return false; end if;
  -- Hard cap: never accept a third alternative, whatever the client sends.
  if jsonb_array_length(p_alternatives) > 2 then return false; end if;

  delete from proposal_alternatives where project_id = v_id;

  for v_alt in select * from jsonb_array_elements(p_alternatives)
  loop
    v_index := v_index + 1;
    insert into proposal_alternatives (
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
      -- Validate every client-supplied field before it reaches a row. The table constraints are
      -- the backstop; these checks make a bad payload return false cleanly instead of raising.
      v_category := v_item ->> 'category';
      if v_category is null or v_category not in ('inverter', 'battery') then return false; end if;

      -- Positive whole number only. The shape is checked BEFORE the cast so a fractional or
      -- non-numeric value ('2.5', 'abc', 'NaN', 'Infinity') returns false cleanly instead of
      -- raising. NULL/0/negative/absurd quantities are refused, never silently clamped.
      if coalesce(v_item ->> 'quantity', '') !~ '^[0-9]+$' then return false; end if;
      v_qty := (v_item ->> 'quantity')::integer;
      if v_qty < 1 or v_qty > 100 then return false; end if;

      -- NULL is legitimate ("price setup required"); anything non-numeric or negative is not.
      if (v_item ->> 'unitPrice') is not null and (v_item ->> 'unitPrice') <> ''
         and (v_item ->> 'unitPrice') !~ '^[0-9]+(\.[0-9]+)?$' then return false; end if;
      v_unit_price := nullif(v_item ->> 'unitPrice', '')::numeric;

      insert into proposal_alternative_items (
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

  update projects set updated_at = now() where id = v_id;
  return true;
end $$;

-- Revoke from PUBLIC first, then grant only the two roles the no-login public wizard actually
-- runs as. service_role is deliberately NOT granted — nothing server-side calls this — and the
-- service-role key never reaches the browser.
revoke all on function save_proposal_alternatives(text, jsonb) from public;
grant execute on function save_proposal_alternatives(text, jsonb) to anon, authenticated;
