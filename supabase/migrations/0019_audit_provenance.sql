-- Phase 6 — makes the audit trail answer "who changed this, from where, and when", and fixes a
-- staleness bug in updated_at that Phases 5 and 7 both depend on.
--
-- BUG FIXED HERE (found while implementing config versioning)
-- -----------------------------------------------------------
-- 0003 declares `updated_at timestamptz not null default now()` on calculation_rules,
-- pricing_packages, products and app_settings (and 0016 declared the same default on
-- cable_rules) — but a DEFAULT only applies on INSERT. No migration ever added a trigger to
-- maintain it, and neither the admin upsert in data-service.js nor the Excel import sets it
-- explicitly. So updated_at on those tables has been recording the CREATION time and silently
-- never moving, no matter how many times an admin edits a price.
--
-- That is not cosmetic once Phase 5 and Phase 7 exist:
--   * engineering_config_version() (0018) fingerprints the configuration by max(updated_at). With
--     a frozen updated_at, every proposal would stamp the same "version" forever and the column
--     would be worthless for a price dispute.
--   * The Google Sheets conflict rule (Phase 7) compares the database's updated_at against the
--     Sheet's edit time to decide whether an incoming value is newer. A frozen timestamp makes
--     the database always look older, so a stale Sheet would silently win every conflict.
--
-- WHAT ELSE IS ADDED
-- ------------------
-- `source` on audit_logs and on each config table (calculation_rules, pricing_packages, products,
-- app_settings, cable_rules), so a change made in the Admin UI, imported from Excel, or synced
-- from Google Sheets is distinguishable after the fact — required both by the audit spec and by
-- the sync-conflict rule, which must not treat a value it wrote itself as an incoming third-party
-- edit (that is how sync loops start).

-- ============================================================================
-- 1. Allowed provenance values, in one place.
-- ============================================================================
do $$
begin
  if not exists (select 1 from pg_type where typname = 'config_change_source') then
    create type config_change_source as enum ('admin_ui', 'excel_import', 'google_sheets', 'system');
  end if;
end $$;

-- ============================================================================
-- 2. Per-row provenance on the config tables.
--    Nullable: existing rows genuinely have no recorded author, and inventing one would be worse
--    than admitting it is unknown.
-- ============================================================================
alter table calculation_rules add column if not exists updated_by uuid references auth.users(id);
alter table pricing_packages  add column if not exists updated_by uuid references auth.users(id);
alter table products          add column if not exists updated_by uuid references auth.users(id);
alter table app_settings      add column if not exists updated_by uuid references auth.users(id);
alter table cable_rules       add column if not exists updated_by uuid references auth.users(id);

alter table calculation_rules add column if not exists updated_source config_change_source;
alter table pricing_packages  add column if not exists updated_source config_change_source;
alter table products          add column if not exists updated_source config_change_source;
alter table app_settings      add column if not exists updated_source config_change_source;
alter table cable_rules       add column if not exists updated_source config_change_source;

-- ============================================================================
-- 3. The trigger that actually maintains updated_at / updated_by / updated_source.
--
--    Reads the transaction-local `app.audit_source` GUC, defaulting to 'admin_ui' — the source
--    of any write that did not deliberately declare otherwise, which is exactly what a direct
--    PostgREST call from the admin screen is. Import and sync paths announce themselves by
--    calling set_config('app.audit_source', ..., true) inside their own transaction.
--
--    `true` as set_config's third argument makes it transaction-local, so a source declared by
--    one request can never leak into the next request on the same pooled connection.
-- ============================================================================
create or replace function fn_touch_updated() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source text := coalesce(nullif(current_setting('app.audit_source', true), ''), 'admin_ui');
begin
  NEW.updated_at := now();
  NEW.updated_by := auth.uid();
  begin
    NEW.updated_source := v_source::public.config_change_source;
  exception when invalid_text_representation then
    -- An unrecognised source must not abort a legitimate configuration write; record it as
    -- 'system' and let the audit row carry the raw string.
    NEW.updated_source := 'system';
  end;
  return NEW;
end;
$$;
revoke all on function fn_touch_updated() from public;
revoke all on function fn_touch_updated() from anon, authenticated;

drop trigger if exists trg_touch_calculation_rules on calculation_rules;
create trigger trg_touch_calculation_rules before insert or update on calculation_rules
  for each row execute function fn_touch_updated();
drop trigger if exists trg_touch_pricing_packages on pricing_packages;
create trigger trg_touch_pricing_packages before insert or update on pricing_packages
  for each row execute function fn_touch_updated();
drop trigger if exists trg_touch_products on products;
create trigger trg_touch_products before insert or update on products
  for each row execute function fn_touch_updated();
drop trigger if exists trg_touch_app_settings on app_settings;
create trigger trg_touch_app_settings before insert or update on app_settings
  for each row execute function fn_touch_updated();
drop trigger if exists trg_touch_cable_rules on cable_rules;
create trigger trg_touch_cable_rules before insert or update on cable_rules
  for each row execute function fn_touch_updated();

-- ============================================================================
-- 4. audit_logs.source — same provenance, recorded per change rather than per row, so the
--    history survives even after the row itself is edited again or deactivated.
-- ============================================================================
alter table audit_logs add column if not exists source text;

-- fn_audit_log() gains the source; everything else is byte-for-byte
-- 0025_function_search_path_hardening.sql's hardened version (this migration deliberately runs
-- before 0025 in version order, and 0025 does not redeclare fn_audit_log() for exactly that
-- reason — see the note in 0025_function_search_path_hardening.sql).
-- Still SECURITY DEFINER with an empty search_path, still writing rows no client role may
-- INSERT/UPDATE/DELETE (0014 grants SELECT only), so the trail stays append-only and unforgeable
-- from the browser: a client cannot choose what its own audit row says beyond the data it wrote.
create or replace function fn_audit_log() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity_id text;
  v_new jsonb := case when TG_OP in ('UPDATE', 'INSERT') then to_jsonb(NEW) else null end;
  v_old jsonb := case when TG_OP in ('UPDATE', 'DELETE') then to_jsonb(OLD) else null end;
begin
  v_entity_id := coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'key', v_old ->> 'key');
  insert into public.audit_logs (admin_user, entity_type, entity_id, action, old_value, new_value, source)
  values (
    auth.uid(), TG_TABLE_NAME, v_entity_id, lower(TG_OP), v_old, v_new,
    coalesce(nullif(current_setting('app.audit_source', true), ''), 'admin_ui')
  );
  return coalesce(NEW, OLD);
end;
$$;
revoke all on function fn_audit_log() from public;
revoke all on function fn_audit_log() from anon, authenticated;

-- Extend the audit trigger to cable_rules (0016 did not attach one — fn_audit_log() didn't
-- support `source` yet at that point in the migration sequence).
drop trigger if exists trg_audit_cable_rules on cable_rules;
create trigger trg_audit_cable_rules after insert or update or delete on cable_rules
  for each row execute function fn_audit_log();

-- ============================================================================
-- 5. admin_import_rows() — the Excel import path, moved behind an RPC so it can declare its own
--    provenance. A plain PostgREST insert cannot: the GUC must be set inside the SAME
--    transaction as the write for the triggers above to observe it, and PostgREST gives each
--    request its own transaction.
--
--    Authorization is unchanged and still server-side: this is SECURITY DEFINER, so it checks
--    is_active_admin() itself rather than relying on the RLS that definer rights bypass. A
--    non-admin calling it gets the same refusal a direct insert would have produced.
--
--    Extended with a `cable_rules` kind (not present in the original wip version of this
--    migration) so cable-rule Excel imports are attributable the same way rules/pricing/products
--    already are.
-- ============================================================================
create or replace function admin_import_rows(p_kind text, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
begin
  if not public.is_active_admin() then
    raise exception 'not_an_active_admin' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows_must_be_an_array' using errcode = '22023';
  end if;

  perform set_config('app.audit_source', 'excel_import', true);

  if p_kind = 'rules' then
    insert into public.calculation_rules (min_value, max_value, recommended_kw, priority, active)
    select (r ->> 'min_value')::numeric, (r ->> 'max_value')::numeric, (r ->> 'recommended_kw')::numeric,
           coalesce((r ->> 'priority')::integer, 0), coalesce((r ->> 'active')::boolean, true)
    from jsonb_array_elements(p_rows) r;
  elsif p_kind = 'pricing' then
    insert into public.pricing_packages (system_kw, base_price, installation_price, additional_costs, total_price, active)
    select (r ->> 'system_kw')::numeric, (r ->> 'base_price')::numeric,
           coalesce((r ->> 'installation_price')::numeric, 0), coalesce((r ->> 'additional_costs')::numeric, 0),
           (r ->> 'total_price')::numeric, coalesce((r ->> 'active')::boolean, true)
    from jsonb_array_elements(p_rows) r;
  elsif p_kind = 'products' then
    insert into public.products (category, brand, model, wattage_or_capacity, specifications, unit_price, active)
    select r ->> 'category', r ->> 'brand', r ->> 'model',
           nullif(r ->> 'wattage_or_capacity', '')::numeric,
           coalesce(r -> 'specifications', '{}'::jsonb),
           (r ->> 'unit_price')::numeric, coalesce((r ->> 'active')::boolean, true)
    from jsonb_array_elements(p_rows) r;
  elsif p_kind = 'cable_rules' then
    insert into public.cable_rules (system_family, system_size, cable_type, included_length, extra_rate, active)
    select coalesce(r ->> 'system_family', 'STANDARD'),
           nullif(r ->> 'system_size', '')::numeric,
           r ->> 'cable_type',
           (r ->> 'included_length')::numeric,
           (r ->> 'extra_rate')::numeric,
           coalesce((r ->> 'active')::boolean, true)
    from jsonb_array_elements(p_rows) r;
  else
    raise exception 'unknown_import_kind' using errcode = '22023';
  end if;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function admin_import_rows(text, jsonb) from public;
revoke all on function admin_import_rows(text, jsonb) from anon;
grant execute on function admin_import_rows(text, jsonb) to authenticated;

-- ============================================================================
-- VERIFICATION (manual)
--
-- 1. updated_at now actually moves:
--      select id, unit_price, updated_at, updated_source from products limit 1;
--      -- edit that product in Admin, then re-run. updated_at must have advanced and
--      -- updated_source must read 'admin_ui'.
--
-- 2. The audit row records the same provenance:
--      select created_at, entity_type, action, source, admin_user
--      from audit_logs order by created_at desc limit 5;
--
-- 3. An Excel import is distinguishable from a hand edit:
--      -- run an import from Admin -> Excel Import, then:
--      select source, count(*) from audit_logs group by source;
--      -- expect both 'admin_ui' and 'excel_import' present.
--
-- 4. The trail is still append-only from the browser (0014 grants SELECT only) — as a signed-in
--    admin, this must fail with a permission error, not succeed:
--      delete from audit_logs where true;
-- ============================================================================
