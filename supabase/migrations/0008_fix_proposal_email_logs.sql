-- Fixes a pre-existing bug (found during read-only review, independent of 0007): every call
-- to send-proposal-email's very first write —
--   insert into proposal_email_logs (project_id, ...) values (null, ...)
-- — violates proposal_email_logs.project_id's `not null` constraint from 0001, so the email
-- attempt is never even logged, let alone sent. This predates 0007, but 0007 makes the
-- *backfill* on the same column (line 108 of the function: `update ... set project_id =
-- proposal.project_id`) permanently a no-op too, since finalize_proposal() always leaves
-- proposals.project_id NULL by design (see 0007 part 3 — project_id is the legacy localStorage
-- field; project_uuid is authoritative). Both problems trace to the same root cause: nothing
-- written through the new flow ever has a non-null legacy project_id to log.
--
-- Fix: make the legacy column nullable (matches the precedent 0007 already set for
-- proposals.project_id itself), and add project_uuid — the column that actually IS populated
-- for every proposal created via finalize_proposal() — so the log stays genuinely traceable to
-- a project instead of silently going blank. supabase/functions/send-proposal-email/index.ts
-- is updated in the same change to write project_uuid instead of the always-null project_id.

alter table proposal_email_logs alter column project_id drop not null;
comment on column proposal_email_logs.project_id is
  'Legacy pre-Supabase localStorage session id from the original Phase 1 (email-only) flow — see proposals.project_id (0007). Always NULL for logs written against a proposal created via finalize_proposal(); kept nullable rather than dropped so it still means something for any pre-existing rows. project_uuid is authoritative going forward.';

alter table proposal_email_logs add column if not exists project_uuid uuid references projects(id);
comment on column proposal_email_logs.project_uuid is
  'The project this email log belongs to, resolved server-side from the proposals row being emailed (proposals.project_uuid) — never client-supplied. NULL only for legacy pre-Supabase rows.';

-- No RLS change needed: proposal_email_logs already has no anon policy at all (0001) — only
-- the Edge Function's service-role key reads/writes it, which bypasses RLS entirely.
