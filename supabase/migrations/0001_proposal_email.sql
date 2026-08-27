-- Fix 1 (Email My Proposal): minimal schema to support real proposal email delivery.
-- Scope is intentionally narrow — just what send-proposal-email and index.html's
-- uploadAndSendProposal() need. The full 13-table Phase 2 schema (client_information,
-- energy_profiles, technical_inspections, etc.) is a separate, later migration.

create table if not exists proposals (
  id text primary key,                 -- e.g. 'SPG-<ts>-<rand>', minted client-side in generateProposal()
  project_id text not null,            -- localStorage-generated session/project id (no login)
  client_name text not null,
  client_email text not null,
  project_name text,
  recommended_system jsonb not null,   -- { kw, isHybrid, panelCount, inverterModel }
  pricing jsonb not null,              -- { finalProposalPrice }
  financial_analysis jsonb,            -- { monthlySavings }
  pdf_storage_path text not null,      -- path inside the proposal-pdfs storage bucket
  created_at timestamptz not null default now()
);

create table if not exists proposal_email_logs (
  id uuid primary key default gen_random_uuid(),
  project_id text not null,
  proposal_id text not null references proposals(id),
  recipient_email text not null,
  delivery_status text not null check (delivery_status in ('pending', 'sent', 'failed')),
  sent_at timestamptz,
  provider_message_id text,
  failure_reason text,
  created_at timestamptz not null default now()
);

alter table proposals enable row level security;
alter table proposal_email_logs enable row level security;

-- No client login (public flow) — the anon key is allowed to INSERT its own proposal
-- record (needed so uploadAndSendProposal() can persist the authoritative snapshot before
-- calling the Edge Function) but never to SELECT/UPDATE/DELETE proposals from the browser.
-- The Edge Function itself uses the service-role key, which bypasses RLS entirely, so it can
-- always read proposals/write logs regardless of these policies.
create policy "anon can insert own proposal" on proposals
  for insert to anon
  with check (true);

-- Deliberately no anon SELECT/UPDATE/DELETE policy on proposals or proposal_email_logs —
-- only the service-role key (Edge Function) can read them back. Tighten `with check` further
-- (e.g. rate limiting via a Postgres function) before production traffic if abuse is a concern.
