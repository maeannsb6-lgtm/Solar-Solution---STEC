-- Preserve Standard BOQ pricing separately for the BOQ!F2 Critical Load Installation choice.
-- Existing rows remain the legacy/default NO scope until refreshed from the workbook.
alter table public.boq_approved_lines
  add column if not exists critical_loads boolean not null default false;

-- Classify already-approved snapshots from their own BOQ line instead of assuming a value.
update public.boq_approved_lines l
set critical_loads = true
where exists (
  select 1 from public.boq_approved_lines marker
  where marker.system_family = l.system_family
    and marker.system_kw = l.system_kw
    and marker.system_type = l.system_type
    and marker.config_version = l.config_version
    and marker.quantity > 0
    and lower(marker.description) like '%critical load%'
);

create index if not exists boq_approved_lines_critical_scope_idx
  on public.boq_approved_lines (system_family, system_kw, system_type, critical_loads, active)
  where active;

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
  if v_previous.checked_at >= p_checked_at then return v_previous.result; end if;
  if exists (select 1 from jsonb_array_elements(p_rows) r
    where r->>'system_family' is distinct from p_family
       or r->>'source_workbook_id' is distinct from p_workbook
       or coalesce((r->>'needs_engineer_confirmation')::boolean, true)
       or not (p_scopes ? ((r->>'system_kw') || ':' || (r->>'system_type') || ':' ||
         case when coalesce((r->>'critical_loads')::boolean, false) then 'yes' else 'no' end))) then
    raise exception 'invalid_auto_boq_rows';
  end if;
  if jsonb_array_length(p_rows) > 0 and (p_fingerprint is distinct from v_previous.fingerprint
    or not exists (select 1 from public.boq_approved_lines
      where system_family=p_family and active and config_version=(v_previous.result->>'versionId')::uuid)) then
    insert into public.boq_snapshot_versions(system_family,source_workbook_id,status,label,approved_by)
      values(p_family,p_workbook,'draft','Automatically approved from BOQ',null)
      returning id into v_version;

    -- Replace only the exact capacity/type/Critical Loads scopes present in this validated read.
    -- The opposite YES/NO scope stays active so the client selector can switch prices immediately.
    update public.boq_approved_lines l set active=false, updated_at=clock_timestamp()
      where l.system_family=p_family and l.active
        and p_scopes ? (l.system_kw::text || ':' || l.system_type || ':' ||
          case when l.critical_loads then 'yes' else 'no' end);

    insert into public.boq_approved_lines (
      system_family,system_kw,system_type,critical_loads,section,item_code,description,quantity,unit,
      unit_cost_material,unit_cost_labor,profit_rate,extended_material,extended_labor,
      equipment_role,is_hybrid_only,source_workbook_id,source_tab,source_cell_or_range,
      source_formula,source_effective_value,needs_engineer_confirmation,config_version,active)
    select r.system_family,r.system_kw,r.system_type,r.critical_loads,r.section,r.item_code,r.description,r.quantity,r.unit,
      r.unit_cost_material,r.unit_cost_labor,r.profit_rate,r.extended_material,r.extended_labor,
      r.equipment_role,r.is_hybrid_only,r.source_workbook_id,r.source_tab,r.source_cell_or_range,
      r.source_formula,r.source_effective_value,false,v_version,true
    from jsonb_populate_recordset(null::public.boq_approved_lines,p_rows) r;
    update public.boq_snapshot_versions set status='approved' where id=v_version;
  elsif jsonb_array_length(p_rows) > 0 then
    v_version := (v_previous.result->>'versionId')::uuid;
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
