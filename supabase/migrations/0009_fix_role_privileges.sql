-- Fixes a project-provisioning gap found during the Solar Solutions v2 end-to-end test and
-- read-only audit: anon/authenticated/service_role never received base table-level GRANTs on
-- ANY public-schema table on this project (information_schema.role_table_grants showed only
-- REFERENCES/TRIGGER/TRUNCATE for all three roles, on every table -- never SELECT/INSERT/
-- UPDATE/DELETE), and storage.buckets has RLS enabled with zero policies (total lockout,
-- independent of any grant). No migration in this repo ever issued a REVOKE on a table or
-- touched storage.buckets policies (grepped 0001-0008: every revoke/grant statement targets a
-- function, never a table) -- this is a gap in how the project was provisioned, not something
-- 0001-0008 caused, which is why this is a new migration rather than an edit to them.
--
-- Impact was contained by the RPC architecture: every client-owned table (projects,
-- client_information, proposals, ...) is reached exclusively through SECURITY DEFINER RPCs
-- (0004/0006/0007), which run with the function owner's privileges regardless of the caller's
-- own table grants -- confirmed working in testing despite this gap. Only the three tables read
-- directly via PostgREST (.from(table).select(), no RPC), and the proposal-pdfs upload path,
-- actually surfaced the problem.

-- ============================================================================
-- 1. calculation_rules / pricing_packages / products -- read-only, and only as much as the
--    existing RLS policies from 0004 already restrict this to (active rows, or admin). No
--    INSERT/UPDATE/DELETE for anon/authenticated; write access stays admin-only via
--    is_active_admin(), unchanged.
-- ============================================================================
grant select on calculation_rules, pricing_packages, products to anon, authenticated;

-- ============================================================================
-- 2. storage.buckets -- RLS is enabled with NO policy at all, which blocks every role from
--    seeing any bucket row, independent of any table grant. This is almost certainly why the
--    proposal-pdfs upload was rejected even though storage.objects itself (grants and the
--    "anon can upload proposal pdfs" INSERT policy from 0002) is already exactly correct: the
--    Storage API needs to resolve the bucket's own row (existence, size/MIME limits) before it
--    ever reaches the objects INSERT check. Bucket metadata (id/name/public flag/limits) is not
--    customer data -- every bucket in this schema is already private (public = false), and
--    actual file access stays fully gated by each bucket's own storage.objects policies,
--    unchanged by this migration. storage.objects itself needs no change here.
-- ============================================================================
create policy "buckets are visible to anon and authenticated" on storage.buckets
  for select to anon, authenticated using (true);

-- ============================================================================
-- 3. service_role -- same missing-grant pattern found above, but project-wide (every public
--    table, not just the three above). service_role is the send-proposal-email Edge Function's
--    credential and is architecturally meant to bypass RLS entirely as a fully trusted
--    server-side key (every migration's own comments describe it this way, e.g. 0001: "The
--    Edge Function itself uses the service-role key, which bypasses RLS entirely"). Without
--    this, send-proposal-email fails at its very first proposal_email_logs insert, since
--    service_role currently has no base INSERT grant there either. This restores the intended
--    behavior project-wide rather than table-by-table, and applies to tables added later too.
-- ============================================================================
grant all on all tables in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
