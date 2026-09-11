-- Fixes "permission denied for table products" (and the identical latent failure on
-- calculation_rules / pricing_packages / audit_logs / admin_profiles / app_settings) surfaced by
-- the Engineering Control Center.
--
-- ROOT CAUSE
-- ----------
-- PostgreSQL checks TABLE-LEVEL GRANTS *before* it ever evaluates a row-level security policy.
-- A table can have a perfectly correct `for all to authenticated using (is_active_admin())`
-- policy and still raise `permission denied for table <t>` if the `authenticated` role holds no
-- base privilege for that command on that table. RLS narrows what an already-granted privilege
-- may touch; it never supplies the privilege itself.
--
-- 0009_fix_role_privileges.sql discovered that this project was provisioned without base table
-- GRANTs for anon/authenticated on ANY public table, and repaired exactly one line of it:
--
--     grant select on calculation_rules, pricing_packages, products to anon, authenticated;
--
-- That restored the public/read path (which is all 0009 was chasing), so the calculator and the
-- proposal wizard work. It deliberately did not grant INSERT/UPDATE/DELETE, on the reasoning that
-- "write access stays admin-only via is_active_admin()". But is_active_admin() is an RLS
-- predicate, and an RLS predicate is never reached without the base grant — so the admin write
-- path (adminProducts().save/remove -> PostgREST POST/PATCH/DELETE /rest/v1/products) fails at
-- the privilege check, before RLS runs, for admins and non-admins alike. Same for
-- calculation_rules and pricing_packages. The three admin-readable tables 0009 never mentioned
-- (admin_profiles, audit_logs, app_settings) are missing even SELECT.
--
-- WHAT THIS MIGRATION DOES
-- ------------------------
-- Grants exactly the base privileges the policies written in 0004_rls_policies.sql already
-- assume, and nothing more. Every statement below is the privilege half of a policy that already
-- exists; no policy is created, altered or dropped here, and RLS stays enabled on every table.
--
-- WHAT IT DELIBERATELY DOES NOT DO
-- --------------------------------
--   * does not disable or bypass RLS anywhere;
--   * does not grant any write privilege to `anon` — the browser's unauthenticated role keeps
--     read-only access to active config rows, exactly as before;
--   * does not touch service_role, storage, or any function grant;
--   * does not make product/pricing/rule data publicly writable: after this migration an
--     authenticated non-admin issuing an UPDATE on products passes the privilege check and is
--     then rejected by the `admin can manage products` policy's is_active_admin() predicate,
--     returning zero affected rows — which is the security model 0004 intended all along.
--
-- Idempotent: GRANT is a no-op when the privilege is already held, so this is safe to re-run and
-- safe to apply to a project where Supabase's default provisioning already covered some of it.

-- ============================================================================
-- 1. Admin-managed configuration tables.
--    SELECT was already granted by 0009. The write privileges below are what the
--    `admin can manage {rules,pricing,products}` policies (0004, lines 32-48) need in order to
--    ever be evaluated. Granted to `authenticated` only — never to `anon`.
-- ============================================================================
grant insert, update, delete on calculation_rules to authenticated;
grant insert, update, delete on pricing_packages  to authenticated;
grant insert, update, delete on products          to authenticated;

-- ============================================================================
-- 2. app_settings — 0004 gives anon+authenticated a `using (true)` SELECT policy and admins a
--    manage policy, but no base grant was ever issued. Mirrors the pattern above.
-- ============================================================================
grant select                   on app_settings to anon, authenticated;
grant insert, update, delete   on app_settings to authenticated;

-- ============================================================================
-- 3. admin_profiles — SELECT only, and only for `authenticated`.
--    This is what getAdminSession() (data-service.js) reads to decide whether a signed-in user is
--    an active admin. The 0004 policy `user can read own admin profile` restricts the rows to
--    `user_id = auth.uid()`, so this grant lets a user check their OWN admin status and nothing
--    else — it does not expose the admin roster.
--    No INSERT/UPDATE/DELETE grant: admin provisioning stays a manual service-role SQL step
--    (SETUP.md 1.4) and is never reachable over the REST API, exactly as 0004 intended.
-- ============================================================================
grant select on admin_profiles to authenticated;

-- ============================================================================
-- 4. audit_logs — SELECT only, and only for `authenticated`.
--    The 0004 policy `admin can read audit logs` already restricts every row to is_active_admin(),
--    so a signed-in non-admin sees an empty result set rather than an error.
--    No write grant: rows are only ever produced by the SECURITY DEFINER fn_audit_log() trigger
--    (0003), which bypasses RLS and does not need a caller-side privilege. Keeping INSERT/UPDATE/
--    DELETE ungranted is what makes the audit trail append-only from the client's point of view.
-- ============================================================================
grant select on audit_logs to authenticated;
