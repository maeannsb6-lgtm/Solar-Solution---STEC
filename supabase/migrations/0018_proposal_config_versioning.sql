-- Phase 5 — separates LIVE CURRENT CONFIGURATION from HISTORICAL PROPOSAL SNAPSHOT.
--
-- WHAT ALREADY WORKED
-- -------------------
-- proposals.snapshot (0003) already freezes the full proposal state, and 0003's own comment is
-- explicit that it must be read back rather than recomputed. proposals.rule_id /
-- pricing_package_id already record which config ROWS drove the recommendation. So an old
-- proposal already does not re-price itself when an admin edits a product.
--
-- WHAT WAS MISSING
-- ----------------
--   1. No way to answer "which VERSION of the engineering configuration produced this quote?".
--      rule_id/pricing_package_id name two rows, but a proposal also depends on products,
--      app_settings (the rates and BOQ anchors added in 0015) and cable_rules (0016), and on the
--      rest of the pricing table. If a price is disputed months later there is nothing recording
--      the state of the configuration as a whole at generation time.
--   2. proposals.created_at is the row's insert time. finalize_proposal() upserts, so a proposal
--      that is generated, then re-sent with a corrected recipient email, keeps its original
--      created_at — which is right — but there was no separate, explicit "this is the moment the
--      commercial document was generated" field, which is what a quote's validity period should
--      be measured from.
--   3. Nothing recorded WHY a given proposal id was reused vs. a new one minted, so a duplicate
--      row and a legitimate re-save were indistinguishable after the fact.
--
-- The snapshot remains the authority for REPRODUCING an old proposal. The columns added here are
-- provenance: they explain which configuration generation the snapshot was taken from. They are
-- never read back to recompute a price.

-- ============================================================================
-- 1. Provenance columns on proposals.
-- ============================================================================
alter table proposals add column if not exists generated_at timestamptz;
comment on column proposals.generated_at is
  'The moment the commercial document was generated client-side, as opposed to created_at (when this row was first written). Set once on insert and deliberately NOT updated by finalize_proposal''s upsert branch, so re-sending or correcting a proposal never moves its generation date or its validity window.';

alter table proposals add column if not exists config_version jsonb;
comment on column proposals.config_version is
  'Fingerprint of the engineering configuration in force when this proposal was generated: the latest updated_at of calculation_rules, pricing_packages, products, cable_rules and app_settings, plus the moment it was captured. Answers "which configuration version produced this quote?" for a later price dispute. Provenance only — reproducing the proposal uses snapshot, never this.';

alter table proposals add column if not exists input_fingerprint text;
comment on column proposals.input_fingerprint is
  'Hash of the client inputs the quotation depends on, computed in generateProposal(). Two Generate actions with the same fingerprint are the same proposal and reuse the same id (a double-click or a retry); a different fingerprint is a genuinely new version and mints a new id. Stored so a reused id and a duplicate can be told apart afterwards.';

-- ============================================================================
-- 2. engineering_config_version() — what the browser stamps into config_version.
--    Returns only aggregate timestamps and row counts. No prices, no product names, no client
--    data, so exposing it to anon is safe; it is the same information a client could already
--    infer from the config tables it is allowed to read.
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
    'capturedAt', now()
  );
$$;
revoke all on function engineering_config_version() from public;
grant execute on function engineering_config_version() to anon, authenticated;

-- ============================================================================
-- 3. finalize_proposal — same contract as 0007 (this branch's current 11-argument version, see
--    supabase/migrations/0007_secure_proposal_finalization.sql), plus the two provenance
--    arguments.
--
--    The old 11-argument signature is dropped rather than left in place: leaving both would give
--    PostgREST two candidates and make which one runs depend on exactly which keys the client
--    happened to send. The new parameters have defaults, so a caller that omits them still works.
--
--    generated_at uses `coalesce(proposals.generated_at, excluded.generated_at)` in the update
--    branch — first write wins, so the generation date is immutable once set even though every
--    other field is refreshed.
-- ============================================================================
drop function if exists finalize_proposal(text, text, text, text, text, jsonb, jsonb, jsonb, uuid, uuid, jsonb);

create or replace function finalize_proposal(
  p_access_token text,
  p_id text,
  p_client_name text,
  p_client_email text,
  p_project_name text,
  p_recommended_system jsonb,
  p_pricing jsonb,
  p_financial_analysis jsonb,
  p_rule_id uuid,
  p_pricing_package_id uuid,
  p_snapshot jsonb,
  p_config_version jsonb default null,
  p_input_fingerprint text default null
) returns table(proposal_number text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project_id uuid;
  v_existing_owner uuid;
  v_price numeric;
begin
  select id into v_project_id from public.projects where access_token = p_access_token;
  if not found then
    raise exception 'invalid_access_token' using errcode = '28000';
  end if;

  if p_id is null or length(trim(p_id)) = 0 or length(p_id) > 128 then
    raise exception 'invalid_proposal_id' using errcode = '22023';
  end if;
  if p_client_name is null or length(trim(p_client_name)) = 0 then
    raise exception 'invalid_client_name' using errcode = '22023';
  end if;
  if p_client_email is null or p_client_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'invalid_client_email' using errcode = '22023';
  end if;
  if p_recommended_system is null
     or not (p_recommended_system ? 'kw') or not (p_recommended_system ? 'isHybrid') then
    raise exception 'invalid_recommended_system' using errcode = '22023';
  end if;
  v_price := nullif(p_pricing ->> 'finalProposalPrice', '')::numeric;
  if p_pricing is null or v_price is null or v_price <= 0 then
    raise exception 'invalid_pricing' using errcode = '22023';
  end if;

  select project_uuid into v_existing_owner from public.proposals where id = p_id;
  if found and v_existing_owner is distinct from v_project_id then
    raise exception 'proposal_id_owned_by_another_project' using errcode = '28000';
  end if;

  -- Aliased as `p` deliberately. Inside ON CONFLICT DO UPDATE the pre-existing row is referenced
  -- through the result relation, and a schema-qualified `public.proposals.col` there is not a
  -- reliably valid reference. This function runs with `set search_path = ''`, so the bare
  -- `proposals.` form 0007 used is unavailable here. An explicit alias is correct under both
  -- constraints and is the documented form.
  insert into public.proposals as p (
    id, project_uuid, client_name, client_email, project_name,
    recommended_system, pricing, financial_analysis, rule_id, pricing_package_id, snapshot,
    config_version, input_fingerprint, generated_at
  ) values (
    p_id, v_project_id, trim(p_client_name), lower(trim(p_client_email)), p_project_name,
    p_recommended_system, p_pricing, p_financial_analysis, p_rule_id, p_pricing_package_id, p_snapshot,
    p_config_version, p_input_fingerprint, now()
  )
  on conflict (id) do update set
    client_name = excluded.client_name,
    client_email = excluded.client_email,
    project_name = excluded.project_name,
    recommended_system = excluded.recommended_system,
    pricing = excluded.pricing,
    financial_analysis = excluded.financial_analysis,
    rule_id = excluded.rule_id,
    pricing_package_id = excluded.pricing_package_id,
    snapshot = excluded.snapshot,
    -- All three describe the GENERATION EVENT, so all three are first-write-wins. This matters
    -- concretely: uploadAndSendProposal() re-finalizes the same id at email time and does not
    -- resend the provenance arguments, so a plain assignment here would null out the stamp that
    -- generateProposal() recorded moments earlier.
    config_version    = coalesce(p.config_version, excluded.config_version),
    input_fingerprint = coalesce(p.input_fingerprint, excluded.input_fingerprint),
    generated_at      = coalesce(p.generated_at, excluded.generated_at)
  where p.project_uuid = v_project_id;

  return query
    select pr.proposal_number from public.proposals pr where pr.id = p_id;
end;
$$;

revoke all on function finalize_proposal(text, text, text, text, text, jsonb, jsonb, jsonb, uuid, uuid, jsonb, jsonb, text) from public;
grant execute on function finalize_proposal(text, text, text, text, text, jsonb, jsonb, jsonb, uuid, uuid, jsonb, jsonb, text) to anon, authenticated;

-- Existing rows predate generated_at. Backfill from created_at so the column is meaningful for
-- historical proposals rather than null — created_at is the closest true record of when they
-- were produced, since before this migration the row was written at generation/send time.
update proposals set generated_at = created_at where generated_at is null;

-- ============================================================================
-- VERIFICATION (manual)
--   select id, generated_at, created_at, input_fingerprint, jsonb_pretty(config_version)
--   from proposals order by created_at desc limit 5;
--
--   select engineering_config_version();
--
-- Immutability check — generate a proposal, note its price, change the matching pricing_packages
-- row in Admin, then re-open the SAME proposal:
--   select id, pricing ->> 'finalProposalPrice' as price, generated_at from proposals where id = '<id>';
-- The stored price and generated_at must be unchanged, and snapshot must still contain the old
-- figures. A NEW proposal generated afterwards must show the new price.
-- ============================================================================
