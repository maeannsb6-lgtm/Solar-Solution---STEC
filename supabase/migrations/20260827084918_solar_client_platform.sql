-- Solar Solutions Client Platform
-- Explicit grants are intentional: new Supabase projects no longer auto-expose public tables.

create extension if not exists pgcrypto;
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create type public.app_role as enum ('client', 'engineer', 'admin');
create type public.project_status as enum ('draft', 'ready', 'proposal_generated', 'archived');
create type public.document_status as enum ('uploaded', 'processing', 'review', 'confirmed', 'failed');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  role public.app_role not null default 'client',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index single_admin_profile on public.profiles ((role)) where role = 'admin';

create table public.solar_projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  status public.project_status not null default 'draft',
  client_information jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index solar_projects_owner_id_idx on public.solar_projects(owner_id);

create table public.energy_profiles (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique references public.solar_projects(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table public.technical_site_information (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique references public.solar_projects(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  skipped boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.uploaded_documents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.solar_projects(id) on delete cascade,
  document_type text not null check (document_type in ('electricity_bill', 'technical_file')),
  storage_path text not null unique,
  original_filename text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 10485760),
  sha256 text,
  status public.document_status not null default 'uploaded',
  created_at timestamptz not null default now()
);
create index uploaded_documents_project_id_idx on public.uploaded_documents(project_id);
create unique index uploaded_documents_project_hash_idx on public.uploaded_documents(project_id, sha256) where sha256 is not null;

create table public.document_extractions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null unique references public.uploaded_documents(id) on delete cascade,
  extracted_data jsonb not null default '[]'::jsonb,
  confirmed_data jsonb,
  model text,
  error_message text,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.system_configurations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique references public.solar_projects(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table public.formula_versions (
  id uuid primary key default gen_random_uuid(),
  version_key text not null unique,
  change_reason text not null check (length(trim(change_reason)) >= 3),
  snapshot jsonb not null,
  active boolean not null default false,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create unique index one_active_formula_version on public.formula_versions ((active)) where active;

create table public.formula_rules (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.formula_versions(id) on delete restrict,
  max_monthly_bill_exclusive numeric(12,2) not null check (max_monthly_bill_exclusive > 0),
  recommended_kw numeric(8,2) not null check (recommended_kw > 0),
  source text not null,
  active boolean not null default false,
  created_at timestamptz not null default now()
);
create index formula_rules_version_id_idx on public.formula_rules(version_id);
create index formula_rules_active_threshold_idx on public.formula_rules(max_monthly_bill_exclusive) where active;

create table public.equipment (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('panel', 'inverter', 'battery', 'bos')),
  brand text not null,
  model text not null,
  specifications jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(category, brand, model)
);

create table public.pricing_rules (
  id uuid primary key default gen_random_uuid(),
  version_key text not null,
  system_kw numeric(8,2) not null check (system_kw > 0),
  system_type text not null check (system_type in ('hybrid', 'ongrid')),
  panel_count integer not null check (panel_count > 0),
  panel_wattage integer not null check (panel_wattage > 0),
  inverter_model text not null,
  inverter_rating_kw numeric(8,2) not null,
  battery_model text,
  price numeric(14,2) not null check (price > 0),
  verified boolean not null default false,
  source text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(version_key, system_kw, system_type)
);
create index pricing_rules_active_lookup_idx on public.pricing_rules(system_kw, system_type) where active;

create table public.calculation_results (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique references public.solar_projects(id) on delete cascade,
  result jsonb not null,
  formula_version_key text not null,
  pricing_version_key text not null,
  calculated_at timestamptz not null default now()
);

create table public.system_recommendations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique references public.solar_projects(id) on delete cascade,
  calculation_result_id uuid not null references public.calculation_results(id) on delete restrict,
  recommended_system_kw numeric(8,2) not null check (recommended_system_kw > 0),
  recommendation jsonb not null,
  created_at timestamptz not null default now()
);
create index system_recommendations_calculation_id_idx on public.system_recommendations(calculation_result_id);

create table public.proposals (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.solar_projects(id) on delete restrict,
  snapshot jsonb not null,
  formula_version_key text generated always as (snapshot #>> '{calculation,formulaVersion}') stored,
  pricing_version_key text generated always as (snapshot #>> '{calculation,pricingVersion}') stored,
  generated_by uuid not null default auth.uid() references public.profiles(id),
  generated_at timestamptz not null default now()
);
create index proposals_project_id_idx on public.proposals(project_id);

create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.solar_projects(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ai_conversations_project_id_idx on public.ai_conversations(project_id);
create index ai_conversations_user_id_idx on public.ai_conversations(user_id);

create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (length(content) between 1 and 12000),
  created_at timestamptz not null default now()
);
create index ai_messages_conversation_id_idx on public.ai_messages(conversation_id);

create table public.admin_audit_logs (
  id bigint generated always as identity primary key,
  admin_id uuid not null references public.profiles(id),
  action text not null,
  table_name text not null,
  record_id text,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default now()
);
create index admin_audit_logs_admin_id_idx on public.admin_audit_logs(admin_id);
create index admin_audit_logs_created_at_idx on public.admin_audit_logs(created_at desc);

create or replace function private.is_admin()
returns boolean language sql stable security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null and exists (
    select 1 from public.profiles where id = (select auth.uid()) and role = 'admin'
  );
$$;
revoke all on function private.is_admin() from public, anon;
grant execute on function private.is_admin() to authenticated;

create or replace function private.owns_project(p_project_id uuid)
returns boolean language sql stable security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null and (
    exists (select 1 from public.solar_projects where id = p_project_id and owner_id = (select auth.uid()))
    or private.is_admin()
  );
$$;
revoke all on function private.owns_project(uuid) from public, anon;
grant execute on function private.owns_project(uuid) to authenticated;

create or replace function private.handle_new_user()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.profiles(id, display_name) values (new.id, coalesce(new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)));
  return new;
end;
$$;
revoke all on function private.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users for each row execute function private.handle_new_user();

create or replace function private.audit_admin_change()
returns trigger language plpgsql security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then return coalesce(new, old); end if;
  insert into public.admin_audit_logs(admin_id, action, table_name, record_id, old_value, new_value)
  values ((select auth.uid()), tg_op, tg_table_name, coalesce(new.id, old.id)::text, to_jsonb(old), to_jsonb(new));
  return coalesce(new, old);
end;
$$;
revoke all on function private.audit_admin_change() from public, anon, authenticated;
create trigger audit_formula_rules after insert or update or delete on public.formula_rules for each row execute function private.audit_admin_change();
create trigger audit_pricing_rules after insert or update or delete on public.pricing_rules for each row execute function private.audit_admin_change();
create trigger audit_equipment after insert or update or delete on public.equipment for each row execute function private.audit_admin_change();

create or replace function public.publish_formula_version(p_rules jsonb, p_reason text)
returns uuid language plpgsql security invoker
set search_path = ''
as $$
declare
  v_version_id uuid := gen_random_uuid();
  v_version_key text := 'formula-' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISS');
begin
  if not private.is_admin() then raise exception 'admin authorization required' using errcode = '42501'; end if;
  if jsonb_typeof(p_rules) <> 'array' or jsonb_array_length(p_rules) = 0 then raise exception 'at least one rule is required'; end if;
  update public.formula_versions set active = false where active;
  update public.formula_rules set active = false where active;
  insert into public.formula_versions(id, version_key, change_reason, snapshot, active, created_by)
  values (v_version_id, v_version_key, trim(p_reason), p_rules, true, (select auth.uid()));
  insert into public.formula_rules(version_id, max_monthly_bill_exclusive, recommended_kw, source, active)
  select v_version_id,
    (item ->> 'maxMonthlyBillExclusive')::numeric,
    (item ->> 'recommendedKw')::numeric,
    coalesce(nullif(item ->> 'source', ''), 'Admin rule'), true
  from jsonb_array_elements(p_rules) item;
  return v_version_id;
end;
$$;
revoke all on function public.publish_formula_version(jsonb, text) from public, anon;
grant execute on function public.publish_formula_version(jsonb, text) to authenticated;

alter table public.profiles enable row level security;
alter table public.solar_projects enable row level security;
alter table public.energy_profiles enable row level security;
alter table public.technical_site_information enable row level security;
alter table public.uploaded_documents enable row level security;
alter table public.document_extractions enable row level security;
alter table public.system_configurations enable row level security;
alter table public.formula_versions enable row level security;
alter table public.formula_rules enable row level security;
alter table public.equipment enable row level security;
alter table public.pricing_rules enable row level security;
alter table public.calculation_results enable row level security;
alter table public.system_recommendations enable row level security;
alter table public.proposals enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.admin_audit_logs enable row level security;

create policy profiles_read on public.profiles for select to authenticated using ((select auth.uid()) = id or private.is_admin());
create policy profiles_update_self on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create policy projects_read on public.solar_projects for select to authenticated using (owner_id = (select auth.uid()) or private.is_admin());
create policy projects_insert on public.solar_projects for insert to authenticated with check (owner_id = (select auth.uid()));
create policy projects_update on public.solar_projects for update to authenticated using (owner_id = (select auth.uid()) or private.is_admin()) with check (owner_id = (select auth.uid()) or private.is_admin());
create policy projects_delete on public.solar_projects for delete to authenticated using (owner_id = (select auth.uid()) or private.is_admin());

create policy energy_owner_all on public.energy_profiles for all to authenticated using (private.owns_project(project_id)) with check (private.owns_project(project_id));
create policy technical_owner_all on public.technical_site_information for all to authenticated using (private.owns_project(project_id)) with check (private.owns_project(project_id));
create policy documents_owner_all on public.uploaded_documents for all to authenticated using (private.owns_project(project_id)) with check (private.owns_project(project_id));
create policy extractions_owner_all on public.document_extractions for all to authenticated using (exists (select 1 from public.uploaded_documents d where d.id = document_id and private.owns_project(d.project_id))) with check (exists (select 1 from public.uploaded_documents d where d.id = document_id and private.owns_project(d.project_id)));
create policy configuration_owner_all on public.system_configurations for all to authenticated using (private.owns_project(project_id)) with check (private.owns_project(project_id));
create policy calculations_owner_all on public.calculation_results for all to authenticated using (private.owns_project(project_id)) with check (private.owns_project(project_id));
create policy recommendations_owner_all on public.system_recommendations for all to authenticated using (private.owns_project(project_id)) with check (private.owns_project(project_id));
create policy proposals_owner_read on public.proposals for select to authenticated using (private.owns_project(project_id));
create policy proposals_owner_insert on public.proposals for insert to authenticated with check (private.owns_project(project_id) and generated_by = (select auth.uid()));

create policy formula_versions_read on public.formula_versions for select to authenticated using (active or private.is_admin());
create policy formula_versions_admin_all on public.formula_versions for all to authenticated using (private.is_admin()) with check (private.is_admin());
create policy formula_rules_read on public.formula_rules for select to authenticated using (active or private.is_admin());
create policy formula_rules_admin_all on public.formula_rules for all to authenticated using (private.is_admin()) with check (private.is_admin());
create policy equipment_read on public.equipment for select to authenticated using (active or private.is_admin());
create policy equipment_admin_all on public.equipment for all to authenticated using (private.is_admin()) with check (private.is_admin());
create policy pricing_read on public.pricing_rules for select to authenticated using (active or private.is_admin());
create policy pricing_admin_all on public.pricing_rules for all to authenticated using (private.is_admin()) with check (private.is_admin());

create policy conversations_owner_all on public.ai_conversations for all to authenticated using (private.owns_project(project_id) and user_id = (select auth.uid())) with check (private.owns_project(project_id) and user_id = (select auth.uid()));
create policy messages_owner_all on public.ai_messages for all to authenticated using (exists (select 1 from public.ai_conversations c where c.id = conversation_id and c.user_id = (select auth.uid()) and private.owns_project(c.project_id))) with check (exists (select 1 from public.ai_conversations c where c.id = conversation_id and c.user_id = (select auth.uid()) and private.owns_project(c.project_id)));
create policy audit_admin_read on public.admin_audit_logs for select to authenticated using (private.is_admin());

grant select on public.profiles to authenticated;
grant update(display_name, updated_at) on public.profiles to authenticated;
grant select, insert, update, delete on public.solar_projects, public.energy_profiles, public.technical_site_information, public.uploaded_documents, public.document_extractions, public.system_configurations, public.calculation_results, public.system_recommendations, public.ai_conversations, public.ai_messages to authenticated;
grant select, insert on public.proposals to authenticated;
grant select on public.formula_versions, public.formula_rules, public.equipment, public.pricing_rules, public.admin_audit_logs to authenticated;
grant insert, update, delete on public.formula_versions, public.formula_rules, public.equipment, public.pricing_rules to authenticated;
grant usage, select on sequence public.admin_audit_logs_id_seq to authenticated;

insert into public.formula_versions(id, version_key, change_reason, snapshot, active, created_by)
select gen_random_uuid(), 'excel-sizing-v1', 'Initial verified migration from V10 System Sizing Calculator D25', '[]'::jsonb, true, id
from public.profiles where role = 'admin' limit 1;

-- Seed formula rows are created after the first admin is designated by running scripts/bootstrap-admin.sql.
insert into public.equipment(category, brand, model, specifications) values
('panel','JA Solar','JAM66D45 LB','{"wattage":630,"type":"N-Type Double Glass Bifacial"}'),
('inverter','Solis','S6-EH1P5K-L-PLUS','{"rating_kw":5,"system_type":"hybrid"}'),
('inverter','Solis','S6-EH1P6K-L-PLUS','{"rating_kw":6,"system_type":"hybrid"}'),
('inverter','Solis','S6-EH1P10K-L-PLUS','{"rating_kw":10,"system_type":"hybrid"}'),
('battery','FOX ESS','5.76kWh Battery (100Ah) IP65','{"capacity_kwh":5.76}'),
('battery','Pylontech','FIDUS FB-L','{"capacity_kwh":16,"voltage":51.2}');

insert into public.pricing_rules(version_key, system_kw, system_type, panel_count, panel_wattage, inverter_model, inverter_rating_kw, battery_model, price, verified, source) values
('verified-packages-v1',3,'hybrid',5,630,'SOLIS S6-EH1P5K-L-PLUS',5,'FOX ESS 5.76kWh Battery (100Ah) IP65',323590.39,true,'Verified Solar Solutions 3 kW hybrid package'),
('verified-packages-v1',6,'hybrid',10,630,'SOLIS S6-EH1P6K-L-PLUS',6,'Pylontech FIDUS 16 kWh 51.2V FB-L',469608.89,true,'Verified Solar Solutions 6 kW hybrid package'),
('verified-packages-v1',10,'hybrid',16,630,'SOLIS S6-EH1P10K-L-PLUS',10,'Pylontech FIDUS 16 kWh 51.2V FB-L',593876.66,true,'Verified Solar Solutions 10 kW hybrid package'),
('excel-assumption-v1',3,'ongrid',5,630,'Goodwe 3kW Grid-Tied',3,null,81000,false,'V10 D36 assumed material cost ₱27/W'),
('excel-assumption-v1',6,'ongrid',10,630,'Goodwe 6kW Grid-Tied',6,null,162000,false,'V10 D36 assumed material cost ₱27/W'),
('excel-assumption-v1',10,'ongrid',16,630,'Skyworth 10kW On-Grid',10,null,270000,false,'V10 D36 assumed material cost ₱27/W');

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('solar-documents','solar-documents',false,10485760,array['application/pdf','image/jpeg','image/png','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','text/csv','text/plain'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy solar_documents_insert on storage.objects for insert to authenticated
with check (bucket_id = 'solar-documents' and private.owns_project(((storage.foldername(name))[1])::uuid));
create policy solar_documents_select on storage.objects for select to authenticated
using (bucket_id = 'solar-documents' and private.owns_project(((storage.foldername(name))[1])::uuid));
create policy solar_documents_update on storage.objects for update to authenticated
using (bucket_id = 'solar-documents' and private.owns_project(((storage.foldername(name))[1])::uuid))
with check (bucket_id = 'solar-documents' and private.owns_project(((storage.foldername(name))[1])::uuid));
create policy solar_documents_delete on storage.objects for delete to authenticated
using (bucket_id = 'solar-documents' and private.owns_project(((storage.foldername(name))[1])::uuid));
