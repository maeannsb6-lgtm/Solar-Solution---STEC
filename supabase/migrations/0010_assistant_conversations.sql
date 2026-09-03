-- Conversation storage for the floating "Solar Engineer Assistant" (assistant-chat Edge
-- Function). Same default-deny pattern as the other client-owned project tables in
-- 0003/0004: no anon/authenticated policy at all, so PostgREST direct access is a no-op.
-- The only writer/reader is assistant-chat's service-role client, which already re-derives
-- project_id itself from a verified access_token before ever touching this table — so there is
-- no RPC surface here to gate, unlike projects/client_information/etc.

create table if not exists assistant_messages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  session_id text not null,
  wizard_step text,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_assistant_messages_project on assistant_messages (project_id, created_at);

alter table assistant_messages enable row level security;

-- Admin read access only, for support/ops visibility — never through the public app UI.
drop policy if exists "admin can read assistant_messages" on assistant_messages;
create policy "admin can read assistant_messages" on assistant_messages
  for select to authenticated using (is_active_admin());
