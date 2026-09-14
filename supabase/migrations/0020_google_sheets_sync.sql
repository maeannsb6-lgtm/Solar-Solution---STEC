-- Phase 7 — server-side state for the Google Sheets manual sync.
--
-- ARCHITECTURE (unchanged by this migration, stated here because the schema only makes sense
-- against it):
--
--   Google Sheet -> Apps Script / Sheets API -> sheets-sync Edge Function -> validate
--                -> diff against Supabase -> ADMIN CONFIRMS -> Supabase -> audit_logs
--
-- Supabase stays canonical. The Sheet is a secondary editing surface whose values only become
-- real after an admin approves them. The browser never talks to Google: it calls the Edge
-- Function, which holds the Google credential server-side. Nothing in this migration, and
-- nothing in the frontend, ever contains a Google secret or the service-role key.
--
-- WHY A TABLE AND NOT app_settings
-- --------------------------------
-- app_settings is world-readable by design (0004: `using (true)`) because it holds published
-- commercial rates. Sync state is operational metadata — it records a spreadsheet id and the
-- text of upstream errors, neither of which should be visible to anonymous site visitors. It
-- therefore gets its own admin-only table rather than another app_settings key.

create table if not exists sheet_sync_state (
  -- Single-row table; the constant primary key makes that structural rather than a convention
  -- someone has to remember.
  id boolean primary key default true,
  constraint sheet_sync_state_singleton check (id),

  -- Which Sheet is authoritative for this project. Stored (not just held as a function secret)
  -- so the Admin screen can show WHICH document it is about to sync from. Not a credential —
  -- a spreadsheet id grants nothing without the service-account key, which never leaves the
  -- Edge Function environment.
  spreadsheet_id text,

  last_sync_at timestamptz,
  last_sync_by uuid references auth.users(id),
  -- 'never' until a first sync; then the outcome of the most recent attempt.
  last_sync_status text not null default 'never'
    check (last_sync_status in ('never', 'ok', 'partial', 'error')),
  -- Operator-facing summary of the last run, e.g. '4 applied, 1 skipped, 2 conflicts kept'.
  last_sync_summary text,
  -- Upstream failure text (Google API error, parse failure). Admin-only by RLS below; never
  -- surfaced to anonymous users, and the Edge Function must not write a credential into it.
  last_error text,
  updated_at timestamptz not null default now()
);

alter table sheet_sync_state enable row level security;

-- Admin-readable only. No client write policy at all: every mutation goes through the
-- sheets-sync Edge Function using the service-role key, which bypasses RLS. That keeps
-- "when did we last sync, and did it work" something the server asserts rather than something
-- the browser can claim.
drop policy if exists "admin can read sheet sync state" on sheet_sync_state;
create policy "admin can read sheet sync state" on sheet_sync_state
  for select to authenticated using (is_active_admin());

grant select on sheet_sync_state to authenticated;

insert into sheet_sync_state (id) values (true) on conflict (id) do nothing;

-- ============================================================================
-- Per-change history of what a sync actually did. Separate from audit_logs on purpose:
-- audit_logs records the resulting row mutation (and already gains source='google_sheets' from
-- migration 0019), while this records the DECISION — including the ones that changed nothing,
-- which audit_logs by definition cannot contain. "The admin chose Keep Database on the 6 kW
-- price" is exactly the fact you need when reconstructing why the Sheet and the site disagree.
-- ============================================================================
create table if not exists sheet_sync_changes (
  id uuid primary key default gen_random_uuid(),
  synced_at timestamptz not null default now(),
  synced_by uuid references auth.users(id),
  entity_type text not null,          -- 'products' | 'pricing_packages' | 'calculation_rules' | 'cable_rules' | 'app_settings'
  entity_key text not null,           -- the STABLE identifier used for matching, never a row number
  field text,
  db_value jsonb,
  sheet_value jsonb,
  -- What the admin decided for this row in the confirmation step.
  resolution text not null check (resolution in ('use_sheet', 'keep_database', 'skip', 'created')),
  created_at timestamptz not null default now()
);

alter table sheet_sync_changes enable row level security;
drop policy if exists "admin can read sheet sync changes" on sheet_sync_changes;
create policy "admin can read sheet sync changes" on sheet_sync_changes
  for select to authenticated using (is_active_admin());
grant select on sheet_sync_changes to authenticated;

create index if not exists sheet_sync_changes_synced_at_idx on sheet_sync_changes (synced_at desc);

grant select, insert, update on sheet_sync_state, sheet_sync_changes to service_role;

-- ============================================================================
-- Write RPCs for the sync.
--
-- WHY THESE EXIST rather than the Edge Function updating the tables directly:
-- migration 0019's triggers stamp updated_source / audit_logs.source from the transaction-local
-- `app.audit_source` GUC. PostgREST gives every request its own transaction, so a separately
-- issued set_config() call would be rolled back before the next request's UPDATE ever ran — the
-- write would be recorded as 'admin_ui' and a later sync could not tell its own writes apart
-- from a human's. Setting the GUC and performing the write inside ONE function body is what
-- makes the attribution correct, exactly as admin_import_rows() does for the Excel path.
--
-- service_role only. The Edge Function has already verified the caller is an active admin
-- before it reaches these; anon and authenticated must never be able to write configuration
-- while claiming it came from Google Sheets.
-- ============================================================================
create or replace function sync_apply_sheet_update(
  p_table text, p_id uuid, p_field text, p_value jsonb
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Allow-list, not interpolation: p_table and p_field reach a dynamic statement, so they are
  -- validated against a fixed set first. Anything else is refused rather than executed.
  -- cable_rules added here (not present in the original version of this migration) so the
  -- Cable Rules Sheet tab can update included_length/extra_rate/active per row the same way
  -- products/pricing_packages/calculation_rules already do.
  if p_table not in ('products', 'pricing_packages', 'calculation_rules', 'cable_rules') then
    raise exception 'unsupported_sync_table' using errcode = '22023';
  end if;
  if p_field !~ '^[a-z_]{1,40}$' then
    raise exception 'unsupported_sync_field' using errcode = '22023';
  end if;

  perform set_config('app.audit_source', 'google_sheets', true);

  -- The incoming value is jsonb but the target column is numeric/text/boolean, so it has to be
  -- coerced to the column's ACTUAL type — assigning jsonb (or its text form) directly fails with
  -- "column is of type numeric but expression is of type text".
  --
  -- jsonb_populate_record against a null row of the target table does the coercion using the
  -- table's own definition, so this one statement is correct for every column type without this
  -- function needing a type map that could drift from the schema.
  execute format(
    'update public.%I set %I = (jsonb_populate_record(null::public.%I, jsonb_build_object(%L, $1))).%I where id = $2',
    p_table, p_field, p_table, p_field, p_field
  ) using p_value, p_id;
  return true;
end;
$$;
revoke all on function sync_apply_sheet_update(text, uuid, text, jsonb) from public;
revoke all on function sync_apply_sheet_update(text, uuid, text, jsonb) from anon, authenticated;
grant execute on function sync_apply_sheet_update(text, uuid, text, jsonb) to service_role;

create or replace function sync_create_sheet_row(p_table text, p_row jsonb)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- calculation_rules is deliberately absent: the Sheet may edit existing sizing bands but
  -- must not invent new ones. See supabase/functions/sheets-sync/mapping.ts (allowCreate).
  -- cable_rules IS allowed to create: a genuinely new capacity tier or system_family row is a
  -- legitimate Sheet edit (mapping.ts sets allowCreate:true for it), unlike a new recommendation
  -- band.
  if p_table not in ('products', 'pricing_packages', 'cable_rules') then
    raise exception 'unsupported_sync_table' using errcode = '22023';
  end if;

  perform set_config('app.audit_source', 'google_sheets', true);

  if p_table = 'products' then
    insert into public.products (category, brand, model, wattage_or_capacity, unit_price, active)
    values (p_row ->> 'category', p_row ->> 'brand', p_row ->> 'model',
            nullif(p_row ->> 'wattage_or_capacity', '')::numeric,
            (p_row ->> 'unit_price')::numeric,
            coalesce((p_row ->> 'active')::boolean, true));
  elsif p_table = 'pricing_packages' then
    insert into public.pricing_packages (system_kw, base_price, installation_price, additional_costs, total_price, active)
    values ((p_row ->> 'system_kw')::numeric, (p_row ->> 'base_price')::numeric,
            coalesce((p_row ->> 'installation_price')::numeric, 0),
            coalesce((p_row ->> 'additional_costs')::numeric, 0),
            (p_row ->> 'total_price')::numeric,
            coalesce((p_row ->> 'active')::boolean, true));
  else
    insert into public.cable_rules (system_family, system_size, cable_type, included_length, extra_rate, active)
    values (coalesce(p_row ->> 'system_family', 'STANDARD'),
            nullif(p_row ->> 'system_size', '')::numeric,
            p_row ->> 'cable_type',
            (p_row ->> 'included_length')::numeric,
            (p_row ->> 'extra_rate')::numeric,
            coalesce((p_row ->> 'active')::boolean, true));
  end if;
  return true;
end;
$$;
revoke all on function sync_create_sheet_row(text, jsonb) from public;
revoke all on function sync_create_sheet_row(text, jsonb) from anon, authenticated;
grant execute on function sync_create_sheet_row(text, jsonb) to service_role;

-- ============================================================================
-- sync_apply_config_update — the CONFIG-tab equivalent of sync_apply_sheet_update, for
-- app_settings. Not present in the original version of this migration: app_settings is keyed by
-- a text `key`, not a uuid `id`, and one row holds a jsonb blob of many sub-keys
-- (app_settings.engineering_config.vatRatePct, .markupRatePct, ...) rather than one column per
-- field, so the generic jsonb_populate_record coercion above does not apply — this updates one
-- JSON PATH inside the row's `value` column instead of one column.
--
-- p_json_type selects how p_raw_value (always passed as text from the Sheet) is cast before it
-- is written into the jsonb tree, so a numeric Sheet cell lands as a jsonb number (matching what
-- getEffectiveEngineeringConfig() expects with Number(cfg[key])) and not a jsonb string.
-- ============================================================================
create or replace function sync_apply_config_update(
  p_key text, p_field text, p_raw_value text, p_json_type text default 'number'
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_value jsonb;
begin
  if p_key !~ '^[a-z_]{1,60}$' then
    raise exception 'unsupported_config_key' using errcode = '22023';
  end if;
  if p_field !~ '^[a-zA-Z_]{1,60}$' then
    raise exception 'unsupported_config_field' using errcode = '22023';
  end if;

  if p_json_type = 'number' then
    v_value := to_jsonb(p_raw_value::numeric);
  elsif p_json_type = 'boolean' then
    v_value := to_jsonb(p_raw_value::boolean);
  else
    v_value := to_jsonb(p_raw_value);
  end if;

  perform set_config('app.audit_source', 'google_sheets', true);

  update public.app_settings
  set value = jsonb_set(value, array[p_field], v_value, true)
  where key = p_key;

  return found;
end;
$$;
revoke all on function sync_apply_config_update(text, text, text, text) from public;
revoke all on function sync_apply_config_update(text, text, text, text) from anon, authenticated;
grant execute on function sync_apply_config_update(text, text, text, text) to service_role;

-- ============================================================================
-- REQUIRED EDGE FUNCTION SECRETS (set these; never put them in frontend code)
--
--   supabase secrets set GOOGLE_SHEET_ID=<the spreadsheet id from its URL>
--   supabase secrets set GOOGLE_SERVICE_ACCOUNT_JSON='<the full service-account JSON key>'
--
-- SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected into every Edge Function
-- automatically and must NOT be set by hand.
--
-- The Google service account's email must be given VIEWER access to the spreadsheet (Share ->
-- add <name>@<project>.iam.gserviceaccount.com as Viewer). Viewer is sufficient and correct:
-- this integration only ever READS the Sheet. Supabase is the source of truth, so the sync must
-- not be able to write back to Google.
-- ============================================================================
