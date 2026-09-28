-- Automatically publish validated Google Sheets prices; client writes remain prohibited.
create table if not exists public.boq_auto_sync_state (
  system_family text primary key check (system_family in ('standard', 'huawei')),
  checked_at timestamptz not null,
  fingerprint text not null,
  result jsonb not null
);
alter table public.boq_auto_sync_state enable row level security;
revoke all on public.boq_auto_sync_state from anon, authenticated;
grant select, insert, update on public.boq_auto_sync_state to service_role;

create or replace function public.boq_auto_publish(
  p_family text, p_workbook text, p_rows jsonb, p_scopes jsonb,
  p_fingerprint text, p_checked_at timestamptz
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_previous public.boq_auto_sync_state;
  v_version uuid;
  v_result jsonb;
begin
  if p_family not in ('standard', 'huawei') or nullif(p_workbook, '') is null
     or jsonb_typeof(p_rows) <> 'array' or jsonb_typeof(p_scopes) <> 'array' then
    raise exception 'invalid_auto_boq_source';
  end if;
  perform pg_advisory_xact_lock(hashtext('boq-auto-' || p_family));
  select * into v_previous from public.boq_auto_sync_state where system_family = p_family;
  -- A slower, older Google read must not overwrite a newer read.
  if v_previous.checked_at >= p_checked_at then return v_previous.result; end if;
  if exists (select 1 from jsonb_array_elements(p_rows) r
    where r->>'system_family' is distinct from p_family
       or r->>'source_workbook_id' is distinct from p_workbook
       or coalesce((r->>'needs_engineer_confirmation')::boolean, true)
       or not (p_scopes ? ((r->>'system_kw') || ':' || (r->>'system_type')))) then
    raise exception 'invalid_auto_boq_rows';
  end if;
  if jsonb_array_length(p_rows) > 0 and (p_fingerprint is distinct from v_previous.fingerprint
    or not exists (select 1 from public.boq_approved_lines
      where system_family=p_family and active and config_version=(v_previous.result->>'versionId')::uuid)) then
    -- All rows and the publication marker commit together. A failed insert leaves the
    -- previous version intact. Saved proposals keep their original version and prices.
    insert into public.boq_snapshot_versions(system_family,source_workbook_id,status,label,approved_by)
      values(p_family,p_workbook,'draft','Automatically approved from Google Sheets',null)
      returning id into v_version;
    update public.boq_approved_lines set active=false, updated_at=clock_timestamp()
      where system_family=p_family and active;
    insert into public.boq_approved_lines (
      system_family,system_kw,system_type,section,item_code,description,quantity,unit,
      unit_cost_material,unit_cost_labor,profit_rate,extended_material,extended_labor,
      equipment_role,is_hybrid_only,source_workbook_id,source_tab,source_cell_or_range,
      source_formula,source_effective_value,needs_engineer_confirmation,config_version,active)
    select r.system_family,r.system_kw,r.system_type,r.section,r.item_code,r.description,r.quantity,r.unit,
      r.unit_cost_material,r.unit_cost_labor,r.profit_rate,r.extended_material,r.extended_labor,
      r.equipment_role,r.is_hybrid_only,r.source_workbook_id,r.source_tab,r.source_cell_or_range,
      r.source_formula,r.source_effective_value,false,v_version,true
    from jsonb_populate_recordset(null::public.boq_approved_lines,p_rows) r;
    update public.boq_snapshot_versions set status='approved' where id=v_version;
  elsif jsonb_array_length(p_rows) > 0 then
    v_version := (v_previous.result->>'versionId')::uuid;
  else
    -- A successfully read but invalid/empty sheet must not advertise stale prices as live.
    update public.boq_approved_lines set active=false, updated_at=clock_timestamp()
      where system_family=p_family and active;
  end if;
  v_result := jsonb_build_object(
    'ok',true,'source',p_family,'spreadsheetId',p_workbook,
    'sourceUrl','https://docs.google.com/spreadsheets/d/' || p_workbook || '/edit',
    'checkedAt',p_checked_at,'versionId',v_version,'availableScopes',p_scopes,
    'approvalMode','automatic','refreshSeconds',60);
  insert into public.boq_auto_sync_state(system_family,checked_at,fingerprint,result)
    values(p_family,p_checked_at,p_fingerprint,v_result)
    on conflict(system_family) do update set checked_at=excluded.checked_at,
      fingerprint=excluded.fingerprint,result=excluded.result;
  return v_result;
end $$;
revoke all on function public.boq_auto_publish(text,text,jsonb,jsonb,text,timestamptz) from public,anon,authenticated;
grant execute on function public.boq_auto_publish(text,text,jsonb,jsonb,text,timestamptz) to service_role;

-- Accept confirmed on-grid scopes under the same frozen-source contract.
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
    if coalesce(v_alt ->> 'systemType', '') not in ('hybrid', 'ongrid') then return false; end if;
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


