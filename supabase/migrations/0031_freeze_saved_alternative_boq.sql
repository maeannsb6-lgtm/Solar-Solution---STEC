-- Persist the exact approved Google Sheets BOQ used by each saved proposal option.
-- Existing proposal rows remain readable (new provenance columns are nullable); every new write
-- through save_proposal_alternatives() must carry one complete, family-matched Hybrid snapshot.

alter table public.proposal_alternatives
  add column if not exists system_family text,
  add column if not exists boq_source text,
  add column if not exists boq_snapshot_version uuid references public.boq_snapshot_versions(id),
  add column if not exists boq_snapshot_approved_at timestamptz,
  add column if not exists boq_lines jsonb not null default '[]'::jsonb,
  add column if not exists boq_payload jsonb not null default '{}'::jsonb;

alter table public.proposal_alternatives
  drop constraint if exists proposal_alternatives_system_family_check;
alter table public.proposal_alternatives
  add constraint proposal_alternatives_system_family_check
  check (system_family is null or system_family in ('standard', 'huawei'));

alter table public.proposal_alternatives
  drop constraint if exists proposal_alternatives_boq_source_check;
alter table public.proposal_alternatives
  add constraint proposal_alternatives_boq_source_check
  check (boq_source is null or boq_source in ('google_sheets', 'legacy'));

alter table public.proposal_alternatives
  drop constraint if exists proposal_alternatives_google_boq_complete;
alter table public.proposal_alternatives
  add constraint proposal_alternatives_google_boq_complete
  check (
    boq_source is distinct from 'google_sheets'
    or (
      system_family in ('standard', 'huawei')
      and boq_snapshot_version is not null
      and jsonb_typeof(boq_lines) = 'array'
      and jsonb_array_length(boq_lines) > 0
      and jsonb_typeof(boq_payload) = 'object'
    )
  );

comment on column public.proposal_alternatives.system_family is
  'Frozen BOQ family (standard|huawei). Stored explicitly so saved alternatives cannot cross families.';
comment on column public.proposal_alternatives.boq_snapshot_version is
  'The approved boq_snapshot_versions.id used when this option was frozen. Never re-derived from the current active snapshot.';
comment on column public.proposal_alternatives.boq_lines is
  'Exact client proposal BOQ lines frozen at option-save time; Proposal Review, proposal payload and PDF use this same line set.';
comment on column public.proposal_alternatives.boq_payload is
  'Complete frozen BOQ object, including engineering provenance, components, wiring, VAT/markup totals and Excel sections.';

create index if not exists idx_proposal_alternatives_boq_snapshot
  on public.proposal_alternatives (boq_snapshot_version)
  where boq_snapshot_version is not null;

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
  v_family text;
  v_snapshot_text text;
begin
  select id into v_id from public.projects where access_token = p_access_token;
  if not found then return false; end if;

  if jsonb_typeof(p_alternatives) <> 'array' then return false; end if;
  if jsonb_array_length(p_alternatives) < 1 or jsonb_array_length(p_alternatives) > 3 then return false; end if;

  -- Validate the entire payload BEFORE replacement. A malformed later option therefore cannot
  -- delete or partially replace a project's previously saved alternatives.
  for v_alt in select * from jsonb_array_elements(p_alternatives)
  loop
    if coalesce(v_alt ->> 'systemType', '') <> 'hybrid' then return false; end if;
    if coalesce(v_alt ->> 'capacityKw', '') !~ '^(3|6|10)(\.0+)?$' then return false; end if;

    v_family := v_alt ->> 'systemFamily';
    if v_family not in ('standard', 'huawei') then return false; end if;
    if coalesce(v_alt ->> 'boqSource', '') <> 'google_sheets' then return false; end if;
    v_snapshot_text := coalesce(v_alt ->> 'boqSnapshotVersion', '');
    if v_snapshot_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then return false; end if;
    if jsonb_typeof(v_alt -> 'boqLines') <> 'array' or jsonb_array_length(v_alt -> 'boqLines') = 0 then return false; end if;
    if jsonb_typeof(v_alt -> 'boqPayload') <> 'object' then return false; end if;
    if coalesce(v_alt #>> '{boqPayload,engineeringBoq,family}', '') <> v_family then return false; end if;
    if coalesce(v_alt #>> '{boqPayload,engineeringBoq,source}', '') <> 'google_sheets' then return false; end if;
    if coalesce(v_alt #>> '{boqPayload,engineeringBoq,version}', '') <> v_snapshot_text then return false; end if;

    for v_item in select * from jsonb_array_elements(coalesce(v_alt -> 'items', '[]'::jsonb))
    loop
      v_category := v_item ->> 'category';
      if v_category is null or v_category not in ('inverter', 'battery') then return false; end if;
      if coalesce(v_item ->> 'quantity', '') !~ '^[0-9]+$' then return false; end if;
      v_qty := (v_item ->> 'quantity')::integer;
      if v_qty < 1 or v_qty > 100 then return false; end if;
      if (v_item ->> 'unitPrice') is not null and (v_item ->> 'unitPrice') <> ''
         and (v_item ->> 'unitPrice') !~ '^[0-9]+(\.[0-9]+)?$' then return false; end if;
      if (v_item ->> 'lineTotal') is not null and (v_item ->> 'lineTotal') <> ''
         and (v_item ->> 'lineTotal') !~ '^[0-9]+(\.[0-9]+)?$' then return false; end if;
    end loop;
  end loop;

  delete from public.proposal_alternatives where project_id = v_id;

  for v_alt in select * from jsonb_array_elements(p_alternatives)
  loop
    v_index := v_index + 1;
    insert into public.proposal_alternatives (
      project_id, option_index, system_type, capacity_token, capacity_kw,
      is_recommended_capacity, configuration_mode,
      vat_exclusive, vat_inclusive, final_price, monthly_savings, payback_months,
      validation_warnings, system_family, boq_source, boq_snapshot_version,
      boq_snapshot_approved_at, boq_lines, boq_payload
    ) values (
      v_id, v_index,
      v_alt ->> 'systemType',
      coalesce(v_alt ->> 'capacity', 'custom'),
      (v_alt ->> 'capacityKw')::numeric,
      coalesce((v_alt ->> 'isRecommendedCapacity')::boolean, false),
      coalesce(v_alt ->> 'configurationMode', 'recommended'),
      nullif(v_alt ->> 'vatExclusive', '')::numeric,
      nullif(v_alt ->> 'vatInclusive', '')::numeric,
      nullif(v_alt ->> 'finalPrice', '')::numeric,
      nullif(v_alt ->> 'monthlySavings', '')::numeric,
      nullif(v_alt ->> 'paybackMonths', '')::numeric,
      coalesce(v_alt -> 'validationWarnings', '[]'::jsonb),
      v_alt ->> 'systemFamily',
      v_alt ->> 'boqSource',
      (v_alt ->> 'boqSnapshotVersion')::uuid,
      nullif(v_alt ->> 'boqSnapshotApprovedAt', '')::timestamptz,
      v_alt -> 'boqLines',
      v_alt -> 'boqPayload'
    ) returning id into v_alt_id;

    for v_item in select * from jsonb_array_elements(coalesce(v_alt -> 'items', '[]'::jsonb))
    loop
      v_category := v_item ->> 'category';
      v_qty := (v_item ->> 'quantity')::integer;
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

