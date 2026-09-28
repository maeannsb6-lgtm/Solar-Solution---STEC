-- Small correctness fix found by supabase/tests/boq_snapshot_activation.test.sql while verifying
-- Phase 1E: engineering_config_version()'s boqSnapshot fingerprint must change when a NEW BOQ
-- snapshot version is activated for the same family.
--
-- boq_snapshot_versions.approved_at (0027) defaulted to `now()`, which in Postgres is the
-- TRANSACTION start time — frozen for the whole transaction, not the actual wall-clock moment
-- each row is inserted. Two versions for the same family created in the same transaction (as the
-- regression test does, and as a future batch-approval script legitimately could) would get an
-- IDENTICAL approved_at, making boq_snapshot_fingerprint's "most recently approved version" pick
-- (0028, ordered by approved_at desc) ambiguous between them.
--
-- clock_timestamp() returns the actual current time and advances on every call, even within one
-- transaction, which is what a "when was this approved" and "which one is most recent" fingerprint
-- genuinely needs. This does not change any other behavior: approved_at is provenance metadata
-- only, never read by pricing logic, and existing rows (none exist yet — no live approval has
-- happened) are unaffected by a column default change.

alter table boq_snapshot_versions
  alter column approved_at set default clock_timestamp();

comment on column boq_snapshot_versions.approved_at is
  'Wall-clock moment this version was approved (clock_timestamp(), not now()/transaction time) — see this migration''s header for why the distinction matters for boq_snapshot_fingerprint''s "most recent version" ordering.';
