-- Phase 1E — makes the engineering/proposal version fingerprint BOQ-snapshot-aware.
--
-- WHAT THIS DOES
-- --------------
-- engineering_config_version() (0018) is what generateProposal() stamps into a NEW proposal's
-- config_version column at generation time — pure provenance, never read back to recompute a
-- price (0018's own comment is explicit about this, and finalize_proposal's snapshot column,
-- also 0018/0003, remains the sole source for reproducing an old proposal's figures).
--
-- This migration extends that same jsonb return shape with one new key, `boqSnapshot`, carrying
-- each family's CURRENTLY ACTIVE approved BOQ snapshot version metadata (version id, approver,
-- approved-at, source workbook id, active line count, most recent source_checked_at). It is
-- purely additive:
--   - Existing keys (rules/pricing/products/cableRules/settings/capturedAt) are unchanged.
--   - A proposal generated BEFORE this migration already has its config_version jsonb frozen —
--     this migration does not touch existing proposals.rows at all, so old proposals' stored
--     config_version is exactly what it always was (no boqSnapshot key, which is correct: no BOQ
--     approved snapshot existed at generation time either).
--   - A proposal generated AFTER this migration gets a config_version that additionally records
--     which BOQ snapshot version(s) existed (if any) at that moment — useful provenance for a
--     later Phase 2 cutover audit, but still not consumed by pricing logic anywhere.
--
-- WHAT THIS DELIBERATELY DOES NOT DO
-- -----------------------------------
-- It does NOT change what a proposal is PRICED from. BOQ_EXCEL_SECTIONS / PACKAGES /
-- HUAWEI_BOQ_PROFILES / HUAWEI_GRID_TIED_BOQ_PROFILES and the rest of the existing proposal
-- engine are untouched, and nothing here is invoked by that engine. This is "make the versioning
-- infrastructure aware of BOQ snapshots", not "make proposals consume BOQ snapshots" — that
-- remains Phase 2 and requires separate approval, per the approved architecture.

-- ============================================================================
-- 1. boq_snapshot_fingerprint(text) — one family's currently-active approved snapshot summary.
--    SQL/stable/security definer, same shape discipline as engineering_config_version(): only
--    aggregate metadata (ids, timestamps, counts), never a price, a quantity, or a description —
--    so exposing it to anon/authenticated (same grants as engineering_config_version) discloses
--    nothing an anonymous visitor couldn't already infer from the fact that some proposal exists.
-- ============================================================================
create or replace function boq_snapshot_fingerprint(p_family text) returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when count(*) = 0 then null else jsonb_build_object(
    -- uuid has no max() aggregate — the most-recently-approved version's id is what "versionId"
    -- means here, so it is picked via an order-by array_agg rather than a (nonexistent) max(uuid).
    'versionId',            (array_agg(v.id::text order by v.approved_at desc))[1],
    'sourceWorkbookId',     max(l.source_workbook_id),
    'approvedAt',           max(v.approved_at),
    'activeLineCount',      count(*),
    'latestSourceCheckedAt', max(l.source_checked_at),
    'hasUnconfirmedLines',  bool_or(l.needs_engineer_confirmation)
  ) end
  from public.boq_approved_lines l
  join public.boq_snapshot_versions v on v.id = l.config_version
  where l.system_family = p_family and l.active;
$$;
revoke all on function boq_snapshot_fingerprint(text) from public;
grant execute on function boq_snapshot_fingerprint(text) to anon, authenticated;

-- ============================================================================
-- 2. engineering_config_version() — same 0018 contract, plus the new `boqSnapshot` key.
--    `create or replace` in a NEW migration (this file), never editing 0018 itself.
-- ============================================================================
create or replace function engineering_config_version() returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'rules',       (select jsonb_build_object('updatedAt', max(updated_at), 'activeCount', count(*) filter (where active)) from public.calculation_rules),
    'pricing',     (select jsonb_build_object('updatedAt', max(updated_at), 'activeCount', count(*) filter (where active)) from public.pricing_packages),
    'products',    (select jsonb_build_object('updatedAt', max(updated_at), 'activeCount', count(*) filter (where active)) from public.products),
    'cableRules',  (select jsonb_build_object('updatedAt', max(updated_at), 'activeCount', count(*) filter (where active)) from public.cable_rules),
    'settings',    (select jsonb_build_object('updatedAt', max(updated_at), 'keyCount',    count(*))                        from public.app_settings),
    -- Phase 1E addition. null for a family with no approved snapshot yet (true today, before any
    -- live approval has happened) — absence is meaningful, not an error, and matches
    -- boq_snapshot_fingerprint's own null-when-empty contract above.
    'boqSnapshot', jsonb_build_object(
      'standard', public.boq_snapshot_fingerprint('standard'),
      'huawei',   public.boq_snapshot_fingerprint('huawei')
    ),
    'capturedAt', now()
  );
$$;
revoke all on function engineering_config_version() from public;
grant execute on function engineering_config_version() to anon, authenticated;

-- ============================================================================
-- VERIFICATION (manual)
--   select engineering_config_version();
--   -- boqSnapshot.standard / boqSnapshot.huawei should both be null until a live approval exists.
--
--   select boq_snapshot_fingerprint('standard');
--   select boq_snapshot_fingerprint('huawei');
--
-- Backward compatibility check — an OLD proposal's stored config_version must be completely
-- unaffected by this migration (no boqSnapshot key retroactively added, no other key changed):
--   select id, jsonb_pretty(config_version) from proposals order by created_at asc limit 3;
-- ============================================================================
