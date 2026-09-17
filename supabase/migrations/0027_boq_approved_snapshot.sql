-- Phase 1A (dual-sheet BOQ integration) — family-isolated APPROVED BOQ SNAPSHOT schema.
--
-- ARCHITECTURE THIS SCHEMA SERVES (see docs/dual-sheet-boq-continuation.md for the inspection
-- that led here):
--
--   Google Sheet (Standard or Huawei workbook, READ-ONLY)
--     -> boq-adapter Edge Function, mode=preview   (parse + validate + diff, writes nothing)
--     -> ADMIN REVIEWS per line: Use Sheet / Keep Database / Skip
--     -> boq-adapter Edge Function, mode=approve   (writes ONLY approved lines, into this schema)
--     -> boq_approved_lines (this migration)        <- APPROVED / VERSIONED RUNTIME SNAPSHOT
--     -> (Phase 2, not this migration) proposal engine consumes active snapshot lines
--
-- Google Sheets remain the ENGINEERING SOURCE OF TRUTH. This schema is the APPROVED snapshot of
-- that source, not a live mirror of it — a row only exists here after a human admin explicitly
-- approved it. Nothing in this migration is read by the existing proposal engine yet (Phase 1F:
-- no runtime cutover). Existing generated proposals are unaffected — they already read
-- proposals.snapshot (0003) and config_version (0018), never these tables.
--
-- WHY NEW TABLES AND NOT A REUSE OF sheet_sync_state / sheet_sync_changes (0020)
-- ------------------------------------------------------------------------------
-- Those tables record ROW-LEVEL sync decisions against existing entity tables (products,
-- pricing_packages, calculation_rules, cable_rules) keyed one column at a time. A BOQ snapshot is
-- a different shape entirely: many LINE ITEMS per (family, system_kw, system_type), each carrying
-- its own quantity/unit-cost/profit-rate/provenance, that must be swapped in and out together as
-- one coherent, versioned bundle — never partially applied mid-tier. That needs its own tables.
--
-- FAMILY ISOLATION
-- ----------------
-- STANDARD and HUAWEI must never mix accidentally (explicit operator instruction). Every table
-- below carries `system_family` with a hard CHECK constraint, and it is part of every uniqueness
-- key and every lookup index, so a query that forgets to filter by family fails loudly (wrong row
-- count) rather than silently blending the two workbooks' figures.
--
-- GRID-TIED CAVEAT (see boq_approved_lines.needs_engineer_confirmation below)
-- ----------------------------------------------------------------------------
-- Grid-Tied inverter MODEL identity is not formula-derived in either workbook and must not be
-- guessed. Grid-Tied lines can still be stored here (so parsing work is not thrown away), but any
-- row flagged needs_engineer_confirmation = true can never be part of an `active = true` approved
-- snapshot — enforced by boq_activate_snapshot_version() below, not just convention.

-- ============================================================================
-- 1. boq_snapshot_versions — one row per admin-approved batch ("this is what Approve wrote").
-- ============================================================================
create table if not exists boq_snapshot_versions (
  id uuid primary key default gen_random_uuid(),
  system_family text not null check (system_family in ('standard', 'huawei')),
  source_workbook_id text not null,
  -- 'draft' rows are never produced by this migration's RPCs (preview never persists a version);
  -- reserved for a future staged-approval workflow. 'approved' is the only status the current
  -- boq-adapter Edge Function writes. 'superseded' marks a version whose lines were replaced by a
  -- later approval for the same family/kw/systemType/section/item_code scope.
  status text not null default 'approved' check (status in ('draft', 'approved', 'superseded')),
  label text,
  approved_by uuid references auth.users(id),
  approved_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

comment on table boq_snapshot_versions is
  'One row per admin-approved BOQ snapshot batch for one family. boq_approved_lines.config_version points here. Google Sheets remain the engineering source of truth; a version only exists after explicit admin approval via boq-adapter mode=approve.';

alter table boq_snapshot_versions enable row level security;

drop policy if exists "admin can read boq snapshot versions" on boq_snapshot_versions;
create policy "admin can read boq snapshot versions" on boq_snapshot_versions
  for select to authenticated using (is_active_admin());

grant select on boq_snapshot_versions to authenticated;
grant select, insert, update on boq_snapshot_versions to service_role;

create index if not exists boq_snapshot_versions_family_idx
  on boq_snapshot_versions (system_family, approved_at desc);

-- ============================================================================
-- 2. boq_approved_lines — the approved / versioned runtime snapshot itself.
--    Columns exactly as specified by the approved architecture (Phase 1A), plus
--    needs_engineer_confirmation to carry the Grid-Tied-model caveat and `active` to mark which
--    version's lines are currently the approved snapshot for their scope.
-- ============================================================================
create table if not exists boq_approved_lines (
  id uuid primary key default gen_random_uuid(),

  system_family text not null check (system_family in ('standard', 'huawei')),
  system_kw numeric not null check (system_kw > 0),
  system_type text not null check (system_type in ('hybrid', 'ongrid')),
  section text not null,
  item_code text not null,
  description text not null,

  quantity numeric not null check (quantity >= 0),
  unit text,
  unit_cost_material numeric not null default 0 check (unit_cost_material >= 0),
  unit_cost_labor numeric not null default 0 check (unit_cost_labor >= 0),
  -- 0.35 = STEC's confirmed 35% profit rate (U2 / line-by-line Huawei profit). Stored per line
  -- rather than assumed globally so a future family/section with a different rate is representable
  -- without a schema change, and so "profit applied exactly once" (Phase 1 test requirement) is
  -- something a query can verify directly against this column rather than trusting call-site logic.
  profit_rate numeric not null default 0.35 check (profit_rate >= 0 and profit_rate < 5),
  extended_material numeric not null default 0,
  extended_labor numeric not null default 0,

  -- Free-text role tag ('panel', 'hybrid_inverter', 'grid_inverter', 'battery', 'controller',
  -- 'backup', 'protective', 'mounting', 'labor', ...) used by validation to compare like-for-like
  -- equipment across SIZING vs BOQ and across families, without depending on description text.
  equipment_role text,
  is_hybrid_only boolean not null default false,

  -- Provenance — required so a price can be traced back to the exact workbook cell it came from.
  source_workbook_id text not null,
  source_tab text not null,
  source_cell_or_range text,
  source_formula text,
  source_effective_value jsonb,
  source_checked_at timestamptz not null default now(),

  config_version uuid not null references boq_snapshot_versions(id),

  -- Grid-Tied inverter model is not formula-derived in either workbook (explicit operator
  -- instruction: do not guess it, do not infer it from catalog rows, do not use a temporary D2
  -- write). A row landing here with this flag true has been parsed but NOT engineer-confirmed;
  -- boq_activate_snapshot_version() below refuses to activate any scope containing such a row.
  needs_engineer_confirmation boolean not null default false,

  -- Only one version's lines are the CURRENT approved snapshot for a given
  -- (family, kw, systemType, section, item_code) scope at a time. Older versions' matching rows
  -- are flipped to false by boq_activate_snapshot_version() rather than deleted, so history and
  -- provenance survive re-approval.
  active boolean not null default false,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Prevents the same logical item existing twice inside one version — one of the explicit
  -- Phase 1A drift categories ("duplicate logical item") is enforced structurally here rather than
  -- only being caught by application validation.
  unique (system_family, system_kw, system_type, section, item_code, config_version)
);

comment on table boq_approved_lines is
  'Approved / versioned runtime BOQ snapshot, one row per line item per (family, system_kw, system_type, section, item_code, config_version). Family-isolated by CHECK + composite uniqueness. Rows with needs_engineer_confirmation=true can never be part of an active snapshot (see boq_activate_snapshot_version). Not yet read by the proposal engine (Phase 1F).';

alter table boq_approved_lines enable row level security;

drop policy if exists "admin can read boq approved lines" on boq_approved_lines;
create policy "admin can read boq approved lines" on boq_approved_lines
  for select to authenticated using (is_active_admin());

grant select on boq_approved_lines to authenticated;
grant select, insert, update on boq_approved_lines to service_role;

create index if not exists boq_approved_lines_active_idx
  on boq_approved_lines (system_family, system_kw, system_type, active)
  where active;

create index if not exists boq_approved_lines_version_idx
  on boq_approved_lines (config_version);

-- No fn_touch_updated() trigger here: that function (0019) also stamps updated_by/updated_source,
-- columns this table intentionally does not have — its only writers are the boq-adapter Edge
-- Function (service_role) and boq_activate_snapshot_version() below, both of which set
-- updated_at = now() explicitly on every write.

-- ============================================================================
-- 3. boq_validation_issues — drift / validation tracking, per Phase 1A's explicit list:
--    source disagreement, unresolved model mapping, missing unit cost, invalid quantity,
--    duplicate logical item, unknown equipment, formula/output mismatch.
--
--    Persisted (not only returned in a preview response) so drift has a durable audit trail — an
--    admin can see that the same SOURCE_DISAGREEMENT has been open since a given date rather than
--    re-discovering it fresh on every preview run. boq-adapter mode=preview upserts these keyed by
--    (system_family, system_kw, system_type, equipment_role, issue_type) so re-running preview
--    updates an existing open issue instead of duplicating it, and auto-resolves one that no
--    longer reproduces.
-- ============================================================================
create table if not exists boq_validation_issues (
  id uuid primary key default gen_random_uuid(),

  system_family text not null check (system_family in ('standard', 'huawei')),
  system_kw numeric,
  system_type text check (system_type is null or system_type in ('hybrid', 'ongrid')),

  issue_type text not null check (issue_type in (
    'source_disagreement',
    'unresolved_model_mapping',
    'missing_unit_cost',
    'invalid_quantity',
    'duplicate_logical_item',
    'unknown_equipment',
    'formula_output_mismatch'
  )),
  equipment_role text,
  description text not null,

  -- Provenance of the disagreement itself, e.g. { family, tier, systemType, equipment, boqValue,
  -- sizingValue, sourceCells } — boq_value/sizing_value/source_cells kept as separate columns
  -- (below) for queryability; this jsonb carries anything else worth keeping.
  boq_value jsonb,
  sizing_value jsonb,
  source_cells jsonb,

  severity text not null default 'warning' check (severity in ('info', 'warning', 'critical')),
  -- A 'critical' issue is what blocks boq_activate_snapshot_version() (see below) — e.g. the
  -- confirmed Huawei Hybrid 3 kW SUN2000-3K-LB0 SIZING qty=1 vs BOQ qty=2 disagreement.
  review_status text not null default 'open' check (review_status in ('open', 'acknowledged', 'resolved')),

  config_version uuid references boq_snapshot_versions(id),

  detected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id)
);

comment on table boq_validation_issues is
  'Drift/validation findings from boq-adapter parsing (source disagreements, unresolved model mappings, missing prices, etc). A critical, unresolved issue for a given (family, kw, systemType) scope blocks that scope from being activated into the approved runtime snapshot — see boq_activate_snapshot_version().';

alter table boq_validation_issues enable row level security;

drop policy if exists "admin can read boq validation issues" on boq_validation_issues;
create policy "admin can read boq validation issues" on boq_validation_issues
  for select to authenticated using (is_active_admin());

grant select on boq_validation_issues to authenticated;
grant select, insert, update on boq_validation_issues to service_role;

create index if not exists boq_validation_issues_open_idx
  on boq_validation_issues (system_family, system_kw, system_type, severity)
  where review_status <> 'resolved';

-- Same reasoning as boq_approved_lines above: writers (boq-adapter, service_role) set
-- updated_at = now() explicitly rather than via a shared trigger tied to unrelated columns.

-- ============================================================================
-- 4. boq_activate_snapshot_version() — the ONLY path that flips a version's lines to active=true.
--
--    service_role only (called from boq-adapter's mode=approve, after the admin's per-line
--    decisions have already been validated). Refuses, as a whole, to activate any scope that:
--      (a) has an open 'critical' validation issue for that (family, kw, systemType), or
--      (b) contains a needs_engineer_confirmation=true line (unresolved Grid-Tied model mapping).
--    This is enforced here, in the database, rather than only in the Edge Function, so a future
--    caller of this RPC cannot accidentally bypass the "no unresolved critical disagreement enters
--    the approved snapshot" rule the architecture requires.
-- ============================================================================
create or replace function boq_activate_snapshot_version(p_version_id uuid)
returns table(activated_count integer, superseded_count integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_family text;
  v_blocking_confirmation integer;
  v_blocking_critical integer;
  v_activated integer := 0;
  v_superseded integer := 0;
begin
  select system_family into v_family from public.boq_snapshot_versions where id = p_version_id;
  if not found then
    raise exception 'unknown_boq_snapshot_version' using errcode = '22023';
  end if;

  select count(*) into v_blocking_confirmation
  from public.boq_approved_lines
  where config_version = p_version_id and needs_engineer_confirmation;
  if v_blocking_confirmation > 0 then
    raise exception 'grid_tied_model_not_confirmed' using errcode = '22023';
  end if;

  select count(*) into v_blocking_critical
  from public.boq_approved_lines l
  where l.config_version = p_version_id
    and exists (
      select 1 from public.boq_validation_issues i
      where i.system_family = l.system_family
        and i.system_kw = l.system_kw
        and (i.system_type = l.system_type or i.system_type is null)
        and i.severity = 'critical'
        and i.review_status <> 'resolved'
    );
  if v_blocking_critical > 0 then
    raise exception 'unresolved_critical_validation_issue' using errcode = '22023';
  end if;

  -- Supersede the previously active row for each (family, kw, systemType, section, item_code)
  -- scope this version touches, then activate this version's own lines. Both are scoped to
  -- system_family = v_family as a belt-and-suspenders guard against family bleed.
  with touched as (
    select distinct system_family, system_kw, system_type, section, item_code
    from public.boq_approved_lines
    where config_version = p_version_id
  )
  update public.boq_approved_lines old
  set active = false, updated_at = now()
  from touched t
  where old.system_family = v_family
    and old.active
    and old.config_version <> p_version_id
    and old.system_family = t.system_family
    and old.system_kw = t.system_kw
    and old.system_type = t.system_type
    and old.section = t.section
    and old.item_code = t.item_code;
  get diagnostics v_superseded = row_count;

  update public.boq_approved_lines
  set active = true, updated_at = now()
  where config_version = p_version_id;
  get diagnostics v_activated = row_count;

  update public.boq_snapshot_versions set status = 'approved' where id = p_version_id;

  return query select v_activated, v_superseded;
end;
$$;

revoke all on function boq_activate_snapshot_version(uuid) from public;
revoke all on function boq_activate_snapshot_version(uuid) from anon, authenticated;
grant execute on function boq_activate_snapshot_version(uuid) to service_role;

-- ============================================================================
-- VERIFICATION (manual)
--   select system_family, count(*) filter (where active) as active_lines,
--          count(*) filter (where needs_engineer_confirmation) as unconfirmed
--   from boq_approved_lines group by system_family;
--
--   select system_family, system_kw, system_type, issue_type, severity, review_status, description
--   from boq_validation_issues where review_status <> 'resolved' order by severity desc;
--
-- Isolation check — this must return zero rows:
--   select * from boq_approved_lines a join boq_approved_lines b
--     on a.id <> b.id and a.system_family <> b.system_family
--     and a.section = b.section and a.item_code = b.item_code and a.config_version = b.config_version;
-- ============================================================================
