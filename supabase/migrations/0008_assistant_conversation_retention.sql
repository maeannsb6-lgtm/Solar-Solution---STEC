-- Fixes the Solar Engineer Assistant chat-retention gap left by 0007: chat history must exist
-- only for 1 hour after the most recent activity on that conversation, never longer, and must
-- never be treated as permanent project data or reusable company knowledge.
--
-- BOOTSTRAP MIGRATION ASSUMPTION (one-time only, not a pattern to repeat): this migration has
-- not shipped to a real deployment yet, and this app has never carried real assistant chat
-- traffic, so it TRUNCATEs the interim assistant_messages rows from 0007 below rather than
-- backfilling a conversation_id for them. Chat logs are explicitly NOT project data (see VERY
-- IMPORTANT DATA SEPARATION in the implementation report). Future migrations touching
-- assistant_messages/assistant_conversations MUST NOT default to TRUNCATE once real
-- conversations exist — that one-time justification does not carry forward. No table other
-- than assistant_messages/assistant_conversations is ever touched by this file; client/energy/
-- technical/config/finance/recommendation/proposal/project data is never in scope here.

-- ============================================================================
-- assistant_conversations — one row per (project, browser session), conversation-level expiry
-- ============================================================================
create table if not exists assistant_conversations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  session_id text not null,
  created_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '1 hour'),
  -- Exactly one conversation row per (project, browser session), ever. This is what makes
  -- assistant_touch_conversation()'s INSERT ... ON CONFLICT concurrency-safe: simultaneous
  -- requests for the same project+session converge on this one row instead of racing to create
  -- duplicates. An expired session is reactivated by resetting THIS row (and wiping its old
  -- messages) rather than by inserting a second row — see assistant_touch_conversation() below.
  constraint assistant_conversations_project_session_unique unique (project_id, session_id)
);

-- Fast expiry-based cleanup scans. The UNIQUE constraint above already provides an index
-- covering (project_id, session_id) lookups, so no separate lookup index is needed here.
create index if not exists idx_assistant_conversations_expiry on assistant_conversations (expires_at);

alter table assistant_conversations enable row level security;
-- Deliberately NO anon/authenticated/admin policy at all — default-deny, same as
-- projects/client_information/etc. Only the assistant-chat Edge Function's service-role client
-- (which bypasses RLS entirely) ever touches this table. Per the privacy requirement, ordinary
-- client conversations are not made permanently visible to admins either — there is no
-- documented operational need for that, so no admin read policy is granted here (0007 granted
-- one on assistant_messages; that policy is dropped below).

-- ============================================================================
-- assistant_messages — now belongs to a conversation, not a bare session string
-- ============================================================================
truncate table assistant_messages;

drop policy if exists "admin can read assistant_messages" on assistant_messages; -- privacy: no standing admin read access

alter table assistant_messages add column if not exists conversation_id uuid references assistant_conversations(id) on delete cascade;
alter table assistant_messages alter column conversation_id set not null;
alter table assistant_messages drop column if exists session_id; -- now implied by conversation_id -> assistant_conversations.session_id

create index if not exists idx_assistant_messages_conversation on assistant_messages (conversation_id, created_at);
-- idx_assistant_messages_project (from 0007) already covers the project_id + created_at
-- rate-limit query in assistant-chat; project_id itself is kept on this table for that
-- authorization/indexing use even though it's also reachable via conversation_id -> project_id.

-- ============================================================================
-- Server-side retention functions — all timestamps are DATABASE now(), never a value computed
-- in the browser or passed in from the Edge Function's own clock. service_role only: none of
-- these take a raw access_token, so they must never be reachable by anon/authenticated.
-- ============================================================================

-- Finds (or creates) the ONE conversation row for (project_id, session_id) — see the unique
-- constraint above — locks it, and either:
--   * extends it another full hour from now, if it was still active, or
--   * wipes its prior messages and restarts it as a clean conversation, if it had expired.
-- The INSERT ... ON CONFLICT DO NOTHING + SELECT ... FOR UPDATE pattern is what makes this
-- concurrency-safe: two simultaneous requests for the same project+session both attempt the
-- insert, the unique constraint lets exactly one succeed, and the FOR UPDATE lock serializes the
-- rest of the function so they converge on the same row/id instead of racing — one waits for the
-- other's transaction to commit, then proceeds against the now-committed row. This also means
-- "over 1 hour inactivity -> old messages cannot be loaded" holds even before any cleanup job
-- has run: the wipe happens synchronously, in the same transaction that reactivates the row, not
-- on a best-effort schedule.
create or replace function assistant_touch_conversation(p_project_id uuid, p_session_id text)
returns uuid as $$
declare
  v_id uuid;
  v_prev_expires_at timestamptz;
  v_attempts int := 0;
begin
  -- Bounded retry: covers the rare window where assistant_cleanup_expired() deletes this exact
  -- row between our INSERT ... ON CONFLICT DO NOTHING (which saw a conflict and did nothing) and
  -- our SELECT ... FOR UPDATE (which would then find no row) — re-running the insert simply
  -- recreates it. Not a normal path; just closes the race instead of surfacing a transient error.
  loop
    v_attempts := v_attempts + 1;
    insert into assistant_conversations (project_id, session_id, created_at, last_activity_at, expires_at)
    values (p_project_id, p_session_id, now(), now(), now() + interval '1 hour')
    on conflict (project_id, session_id) do nothing;

    select id, expires_at into v_id, v_prev_expires_at
      from assistant_conversations
      where project_id = p_project_id and session_id = p_session_id
      for update;

    exit when v_id is not null or v_attempts >= 3;
  end loop;

  if v_id is null then
    raise exception 'assistant_touch_conversation: could not resolve a conversation for this project/session';
  end if;

  if v_prev_expires_at <= now() then
    -- Row already existed but had expired: this is logically a brand-new conversation reusing
    -- the same id, so its old (now-inaccessible) messages must never resurface — delete them
    -- before anything can read or extend this row further.
    delete from assistant_messages where conversation_id = v_id;
    update assistant_conversations
      set created_at = now(), last_activity_at = now(), expires_at = now() + interval '1 hour'
      where id = v_id;
  else
    update assistant_conversations
      set last_activity_at = now(), expires_at = now() + interval '1 hour'
      where id = v_id;
  end if;

  return v_id;
end;
$$ language plpgsql security definer;
revoke all on function assistant_touch_conversation(uuid, text) from public;
grant execute on function assistant_touch_conversation(uuid, text) to service_role;

-- Read path for restoring chat on reopen. Requires expires_at > now() in the query itself (not
-- "assume cleanup already deleted it") so an expired-but-not-yet-swept row is never returned.
create or replace function assistant_get_active_conversation(p_project_id uuid, p_session_id text)
returns table(id uuid, created_at timestamptz, last_activity_at timestamptz, expires_at timestamptz) as $$
  select id, created_at, last_activity_at, expires_at
  from assistant_conversations
  where project_id = p_project_id and session_id = p_session_id and expires_at > now()
  limit 1;
$$ language sql security definer;
revoke all on function assistant_get_active_conversation(uuid, text) from public;
grant execute on function assistant_get_active_conversation(uuid, text) to service_role;

-- Automatic cleanup: deletes every expired conversation; ON DELETE CASCADE on
-- assistant_messages.conversation_id removes their messages in the same statement. Never
-- touches any other table, so it can never delete client/energy/technical/config/finance/
-- recommendation/proposal/project data.
create or replace function assistant_cleanup_expired() returns void as $$
  delete from assistant_conversations where expires_at <= now();
$$ language sql security definer;
revoke all on function assistant_cleanup_expired() from public;
grant execute on function assistant_cleanup_expired() to service_role;

-- Scheduled sweep every 15 minutes via pg_cron, if the extension is available on this Supabase
-- project/plan. Wrapped defensively so the migration still succeeds (falling back to
-- assistant-chat's own opportunistic cleanup, see index.ts) on projects where pg_cron isn't
-- available — this is the "most appropriate mechanism in the existing architecture" when it
-- exists, not a hard dependency.
do $$
begin
  create extension if not exists pg_cron;
exception when others then
  raise notice 'pg_cron extension not available — relying on assistant-chat opportunistic cleanup only. See SETUP.md for an alternative scheduled trigger.';
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'assistant-cleanup-expired') then
      perform cron.unschedule('assistant-cleanup-expired');
    end if;
    perform cron.schedule('assistant-cleanup-expired', '*/15 * * * *', $cron$select assistant_cleanup_expired();$cron$);
  end if;
exception when others then
  raise notice 'Could not schedule the pg_cron cleanup job — relying on assistant-chat opportunistic cleanup only.';
end $$;

comment on table assistant_conversations is
  'Solar Engineer Assistant chat sessions. Chat-only: expires 1 hour after last activity (expires_at, enforced by every read query and swept by assistant_cleanup_expired()). Never holds client/project data — see VERY IMPORTANT DATA SEPARATION in the implementation report.';
