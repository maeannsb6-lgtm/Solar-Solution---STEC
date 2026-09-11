-- Phase 8 — foundation for AUTOMATIC Google Sheets sync (Apps Script trigger -> webhook).
--
-- DEFAULT IS OFF, DELIBERATELY.
-- The manual flow (Phase 7) shows an admin every difference and asks what to do with each. An
-- automatic flow by definition cannot. Turning auto-apply on is therefore an explicit decision
-- and not a consequence of deploying this migration: auto_apply defaults to false, and while it
-- is false the webhook records that the Sheet changed and marks the sync 'needs_review' without
-- writing a single configuration row. That is the safe half of Phase 8 and it is what ships
-- enabled.
--
-- WHY A SYNC LOOP CANNOT HAPPEN HERE
-- ----------------------------------
-- Structurally, not by convention: the sheets-sync Edge Function requests the Google
-- `spreadsheets.readonly` scope and there is no code path anywhere in this project that writes
-- to Google. Data moves Sheet -> Supabase only, so Supabase can never trigger a Sheet edit that
-- triggers another Supabase write.
--
-- If write-back is ever added, the guard is already in place and must be used: every config row
-- carries updated_source (0019). A webhook must ignore an incoming change whose value matches
-- what Supabase last wrote with source='google_sheets', because that is its own echo rather than
-- a human edit.

alter table sheet_sync_state
  add column if not exists auto_apply boolean not null default false;
comment on column sheet_sync_state.auto_apply is
  'When false (the default), the sheets-webhook function records that the Sheet changed and flags the sync for review WITHOUT writing any configuration row. When true, validated changes are applied automatically. Turning this on trades the per-row admin confirmation for immediacy; leave it off unless the Sheet is a trusted, controlled document.';

alter table sheet_sync_state
  add column if not exists pending_since timestamptz;
comment on column sheet_sync_state.pending_since is
  'When the webhook first observed an unreviewed Sheet edit. Cleared by a successful manual sync. Drives the "Needs Review" state in the Admin panel.';

-- 'needs_review' joins the existing statuses: the Sheet has changed and nobody has looked yet.
alter table sheet_sync_state drop constraint if exists sheet_sync_state_last_sync_status_check;
alter table sheet_sync_state
  add constraint sheet_sync_state_last_sync_status_check
  check (last_sync_status in ('never', 'ok', 'partial', 'error', 'needs_review'));

-- The webhook records what it saw even when it applies nothing, so "the Sheet changed at 10:02"
-- is on the record regardless of whether anyone acted on it.
alter table sheet_sync_changes drop constraint if exists sheet_sync_changes_resolution_check;
alter table sheet_sync_changes
  add constraint sheet_sync_changes_resolution_check
  check (resolution in ('use_sheet', 'keep_database', 'skip', 'created', 'auto_applied', 'pending_review'));

-- synced_by is null for webhook-originated rows: no human was involved. The column stays
-- nullable rather than being given a placeholder user, because inventing an actor in an audit
-- trail is worse than recording that there wasn't one.

-- ============================================================================
-- REQUIRED ADDITIONAL SECRET (server-side only)
--
--   supabase secrets set GOOGLE_SYNC_SECRET=<a long random string>
--
-- The same value goes into the Apps Script's Script Properties (see
-- supabase/functions/sheets-webhook/apps-script-template.gs). It is a shared secret between
-- Google and the Edge Function and MUST NOT appear in index.html, runtime-config.js, or any
-- other file the browser downloads. Generate one with, e.g.:
--   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
--
-- To enable automatic application after the manual flow has been proven:
--   update sheet_sync_state set auto_apply = true where id;
-- ============================================================================
