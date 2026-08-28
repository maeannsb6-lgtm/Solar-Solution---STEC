-- Core schema for the admin-managed backend (formulas, pricing, products, projects,
-- historical proposals, audit log). Builds on 0001_proposal_email.sql (proposals,
-- proposal_email_logs) and 0002_proposal_pdf_storage.sql (proposal-pdfs bucket) — this
-- migration does not touch those, only extends `proposals` at the bottom.

-- pgcrypto ships in the `extensions` schema on Supabase, not `public` — `with schema
-- extensions` here is a no-op if it's already there (as it almost always is on a fresh
-- Supabase project) and harmless either way. The line below alone does NOT guarantee
-- `extensions` is on the executing role's search_path, which is exactly what caused
-- `gen_random_bytes` to fail below — so that call is schema-qualified explicitly instead
-- of relying on search_path.
create extension if not exists pgcrypto with schema extensions;

-- ============================================================================
-- PROJECTS (no client login — token-gated public access, see 0004 RPCs)
-- ============================================================================
create table if not exists projects (
  id uuid primary key default gen_random_uuid(),
  access_token text unique not null default encode(extensions.gen_random_bytes(24), 'base64'),
  project_code text unique not null default ('STEC-' || upper(substr(md5(random()::text), 1, 8))),
  status text not null default 'in_progress' check (status in ('in_progress', 'generated', 'abandoned')),
  progress_data jsonb not null default '{}'::jsonb, -- live wizard autosave blob (client/energy/technical/config draft)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists client_information (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  name text, project_name text, property_type text, location text, phone text, email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists energy_profiles (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  bill_labels jsonb, bills jsonb, rate numeric, manual_daily_kwh numeric, load_usage text,
  created_at timestamptz not null default now()
);

create table if not exists technical_inspections (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'completed', 'skipped')),
  floors text, roof_area text, roof_type text, roof_age text, roof_condition text,
  rafter_size text, rafter_spacing text, breaker_at text, voltage text, phase text,
  breaker_space text, remarks text,
  created_at timestamptz not null default now()
);

create table if not exists system_configurations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  mode text, custom_kw numeric, selected_finance text,
  vat_rate_pct numeric, markup_rate_pct numeric, labor_rate_per_kwp numeric, battery_labor_cost numeric,
  capacity_factor numeric, peak_sun_hours numeric,
  created_at timestamptz not null default now()
);

create table if not exists system_recommendations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  recommended_kw numeric, tier text, is_hybrid boolean,
  panel_count integer, inverter_model text, battery_model text,
  final_price numeric,
  rule_id uuid,            -- calculation_rules row that produced the recommendation, for history
  pricing_package_id uuid, -- pricing_packages row used, for history
  created_at timestamptz not null default now()
);

create table if not exists project_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  original_filename text not null,
  storage_path text not null,
  mime_type text,
  file_kind text check (file_kind in ('utility_bill', 'site_image', 'excel_import', 'other')),
  uploaded_at timestamptz not null default now()
);

-- ============================================================================
-- ADMIN-MANAGED CONFIGURATION (the tables Fix-2/Fix-1 work didn't need, this spec does)
-- ============================================================================
create table if not exists calculation_rules (
  id uuid primary key default gen_random_uuid(),
  min_value numeric not null,
  max_value numeric not null,
  recommended_kw numeric not null,
  priority integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint calculation_rules_min_lt_max check (min_value < max_value)
);

create table if not exists pricing_packages (
  id uuid primary key default gen_random_uuid(),
  system_kw numeric not null,
  base_price numeric not null,
  installation_price numeric not null default 0,
  additional_costs numeric not null default 0,
  total_price numeric not null,
  active boolean not null default true,
  effective_date date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  category text not null check (category in ('panel', 'inverter', 'battery')),
  brand text,
  model text not null,
  wattage_or_capacity numeric,
  specifications jsonb not null default '{}'::jsonb,
  unit_price numeric not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- ADMIN AUTH + AUDIT
-- ============================================================================
create table if not exists admin_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  role text not null default 'admin' check (role in ('admin')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists audit_logs (
  id uuid primary key default gen_random_uuid(),
  admin_user uuid references auth.users(id),
  entity_type text not null,
  entity_id text not null,
  action text not null check (action in ('insert', 'update', 'delete')),
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default now()
);

-- Generic audit trigger — captures OLD/NEW automatically so admin writes can't omit
-- logging or falsify old/new values from the client. Handles both `id` and `key` (app_settings)
-- primary keys.
create or replace function fn_audit_log() returns trigger as $$
declare
  v_entity_id text;
  v_new jsonb := case when TG_OP in ('UPDATE', 'INSERT') then to_jsonb(NEW) else null end;
  v_old jsonb := case when TG_OP in ('UPDATE', 'DELETE') then to_jsonb(OLD) else null end;
begin
  v_entity_id := coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'key', v_old ->> 'key');
  insert into audit_logs (admin_user, entity_type, entity_id, action, old_value, new_value)
  values (auth.uid(), TG_TABLE_NAME, v_entity_id, lower(TG_OP), v_old, v_new);
  return coalesce(NEW, OLD);
end;
$$ language plpgsql security definer;

drop trigger if exists trg_audit_calculation_rules on calculation_rules;
create trigger trg_audit_calculation_rules after insert or update or delete on calculation_rules for each row execute function fn_audit_log();
drop trigger if exists trg_audit_pricing_packages on pricing_packages;
create trigger trg_audit_pricing_packages after insert or update or delete on pricing_packages for each row execute function fn_audit_log();
drop trigger if exists trg_audit_products on products;
create trigger trg_audit_products after insert or update or delete on products for each row execute function fn_audit_log();
drop trigger if exists trg_audit_app_settings on app_settings;
create trigger trg_audit_app_settings after insert or update or delete on app_settings for each row execute function fn_audit_log();

-- ============================================================================
-- EXTEND EXISTING `proposals` TABLE (from 0001) FOR HISTORY
-- ============================================================================
-- project_id there is a plain text id from the pre-Supabase localStorage session (Phase 1).
-- project_uuid is added alongside it (not a replacement) once projects are Supabase-backed.
alter table proposals add column if not exists project_uuid uuid references projects(id);
alter table proposals add column if not exists snapshot jsonb;
alter table proposals add column if not exists rule_id uuid references calculation_rules(id);
alter table proposals add column if not exists pricing_package_id uuid references pricing_packages(id);

comment on column proposals.snapshot is
  'Full frozen proposal state at generation time (client, energy, technical, configuration, recommendation, products, prices, financials, rule/pricing IDs used). Read this — never recompute from current admin config — when redisplaying an old proposal, so price/formula changes never alter history.';
