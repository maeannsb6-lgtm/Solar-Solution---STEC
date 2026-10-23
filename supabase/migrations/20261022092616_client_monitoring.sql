-- Additive migration source. Run `supabase migration new client_monitoring`, copy this
-- into the generated migration, then apply only to the verified STEC project.
-- Requires the repository's existing 0001-0033 schema. Never applies itself to a remote DB.
begin;
create schema if not exists stec_monitoring;
revoke all on schema stec_monitoring from public, anon, authenticated;

create table public.client_monitoring_settings (
  id boolean primary key default true check (id),
  sheet_id text, folder_id text not null default '1JkQ-N2I1qUexZFNqhzE2U9U-hDYvq7jO',
  initialize_token uuid, initialize_until timestamptz, updated_at timestamptz not null default now()
);
insert into public.client_monitoring_settings(id) values(true);
alter table public.client_monitoring_settings enable row level security;
revoke all on public.client_monitoring_settings from public, anon, authenticated;
grant all on public.client_monitoring_settings to service_role;
create function public.claim_monitoring_initialize() returns uuid language sql security invoker set search_path = '' as $$
  update public.client_monitoring_settings set initialize_token=gen_random_uuid(),initialize_until=now()+interval '5 minutes'
  where id and (initialize_until is null or initialize_until<=now()) returning initialize_token;
$$;
create function public.finish_monitoring_initialize(p_token uuid,p_sheet_id text,p_folder_id text) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  update public.client_monitoring_settings set sheet_id=coalesce(p_sheet_id,sheet_id),folder_id=coalesce(p_folder_id,folder_id),
    initialize_token=null,initialize_until=null,updated_at=now() where id and initialize_token=p_token;
  return found;
end;
$$;
revoke all on function public.claim_monitoring_initialize() from public,anon,authenticated;
revoke all on function public.finish_monitoring_initialize(uuid,text,text) from public,anon,authenticated;
grant execute on function public.claim_monitoring_initialize() to service_role;
grant execute on function public.finish_monitoring_initialize(uuid,text,text) to service_role;

create table public.client_monitoring (
  id bigint generated always as identity primary key,
  sheet_row bigint generated always as (id + 1) stored,
  record_key text unique not null,
  project_id uuid not null references public.projects(id) on delete cascade,
  project_code text not null,
  proposal_id text unique references public.proposals(id) on delete cascade,
  proposal_number text, client_name text, client_email text, phone text,
  project_name text, location text, stage text not null,
  form_step text, system_kw numeric, proposal_total numeric, generated_at timestamptz,
  pdf_storage_path text,
  email_status text not null default 'not_sent',
  email_sent_at timestamptz, email_failed_at timestamptz, email_error text,
  drive_file_id text unique, drive_file_url text,
  version bigint not null default 1,
  sync_status text not null default 'pending' check (sync_status in ('pending','processing','synced','failed')),
  attempts integer not null default 0,
  claim_token uuid, lease_until timestamptz,
  next_attempt_at timestamptz not null default now(),
  last_error_code text, last_error text, last_synced_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
comment on table public.client_monitoring is 'Private lead/proposal monitoring outbox. Fixed Sheet rows and reserved Drive IDs make retries idempotent. Never includes project access tokens.';
alter table public.client_monitoring enable row level security;
revoke all on public.client_monitoring from public, anon, authenticated;
grant select on public.client_monitoring to authenticated;
grant all on public.client_monitoring to service_role;
grant usage, select on sequence public.client_monitoring_id_seq to service_role;
create policy monitoring_admin_read on public.client_monitoring for select to authenticated
  using ((select public.is_active_admin()));
create index client_monitoring_due_idx on public.client_monitoring(next_attempt_at)
  where sync_status in ('pending','failed','processing');

create function stec_monitoring.refresh(p_project uuid, p_proposal text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p public.projects%rowtype; c public.client_information%rowtype;
  proposal public.proposals%rowtype; last_mail public.proposal_email_logs%rowtype;
  draft jsonb; key text; name text; email text; phone text; project_name text; location text; row_id bigint;
begin
  select * into p from public.projects where id = p_project;
  if not found then return; end if;
  select * into c from public.client_information where project_id = p_project limit 1;
  draft := coalesce(p.progress_data -> 'customer', '{}'::jsonb);
  if p_proposal is not null then
    select * into proposal from public.proposals where id = p_proposal and project_uuid = p_project;
    if not found then return; end if;
    select * into last_mail from public.proposal_email_logs where proposal_id = p_proposal order by created_at desc, id desc limit 1;
  end if;
  name := coalesce(nullif(proposal.client_name,''), nullif(c.name,''), draft ->> 'name');
  email := coalesce(nullif(proposal.client_email,''), nullif(c.email,''), draft ->> 'email');
  phone := coalesce(nullif(c.phone,''), draft ->> 'phone');
  project_name := coalesce(nullif(proposal.project_name,''), nullif(c.project_name,''), draft ->> 'project', draft ->> 'projectName');
  location := coalesce(nullif(c.location,''), draft ->> 'location');
  -- A page visitor with an empty session isn't a lead/sign-up. Only submitted client details count.
  if p_proposal is null and coalesce(nullif(name,''),nullif(email,''),nullif(phone,'')) is null then return; end if;
  key := case when p_proposal is null then 'project:' || p_project::text else 'proposal:' || p_proposal end;
  -- Reuse the row's identity during autosave. INSERT ON CONFLICT alone consumes a sequence
  -- number on every keystroke-save, eventually producing needlessly huge Sheet row ranges.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(key,0));
  select id into row_id from public.client_monitoring where record_key=key;
  if row_id is null then row_id := pg_catalog.nextval('public.client_monitoring_id_seq'::regclass); end if;
  insert into public.client_monitoring(id, record_key, project_id, project_code, proposal_id, proposal_number,
    client_name, client_email, phone, project_name, location, stage, form_step, system_kw, proposal_total,
    generated_at, pdf_storage_path, email_status, email_sent_at, email_failed_at, email_error)
  overriding system value values(row_id, key, p.id, p.project_code, p_proposal, proposal.proposal_number, name, email, phone, project_name, location,
    case when last_mail.delivery_status = 'sent' then 'emailed' when p_proposal is not null then 'proposal_generated'
      when p.status = 'generated' then 'assessment_completed' else 'assessment_started' end,
    p.progress_data ->> 'activeStep',
    case when jsonb_typeof(proposal.recommended_system -> 'kw') = 'number' then (proposal.recommended_system ->> 'kw')::numeric end,
    case when jsonb_typeof(proposal.pricing -> 'finalProposalPrice') = 'number' then (proposal.pricing ->> 'finalProposalPrice')::numeric end,
    proposal.created_at, proposal.pdf_storage_path, coalesce(last_mail.delivery_status, 'not_sent'),
    (select max(sent_at) from public.proposal_email_logs where proposal_id = p_proposal and delivery_status = 'sent'),
    (select max(created_at) from public.proposal_email_logs where proposal_id = p_proposal and delivery_status = 'failed'),
    case when last_mail.delivery_status = 'failed' then last_mail.failure_reason end)
  on conflict (record_key) do update set
    proposal_number=excluded.proposal_number, client_name=excluded.client_name, client_email=excluded.client_email,
    phone=excluded.phone, project_name=excluded.project_name, location=excluded.location, stage=excluded.stage,
    form_step=excluded.form_step, system_kw=excluded.system_kw, proposal_total=excluded.proposal_total,
    generated_at=excluded.generated_at, pdf_storage_path=excluded.pdf_storage_path,
    email_status=excluded.email_status, email_sent_at=excluded.email_sent_at, email_failed_at=excluded.email_failed_at, email_error=excluded.email_error,
    version=public.client_monitoring.version+1,
    sync_status=case when public.client_monitoring.lease_until > now() then 'processing' else 'pending' end,
    next_attempt_at=now(), updated_at=now();
end;
$$;
revoke all on function stec_monitoring.refresh(uuid,text) from public, anon, authenticated;

create function stec_monitoring.capture() returns trigger language plpgsql security definer set search_path = '' as $$
declare proposal record;
begin
  if tg_table_name = 'projects' then
    perform stec_monitoring.refresh(new.id);
  elsif tg_table_name = 'client_information' then
    perform stec_monitoring.refresh(new.project_id);
  elsif tg_table_name = 'proposals' then
    perform stec_monitoring.refresh(new.project_uuid, new.id);
  elsif tg_table_name = 'proposal_email_logs' then
    select project_uuid into proposal from public.proposals where id = new.proposal_id;
    perform stec_monitoring.refresh(proposal.project_uuid, new.proposal_id);
  end if;
  return new;
end;
$$;
revoke all on function stec_monitoring.capture() from public, anon, authenticated;
create trigger monitoring_project after insert or update of progress_data,status on public.projects for each row execute function stec_monitoring.capture();
create trigger monitoring_client after insert or update on public.client_information for each row execute function stec_monitoring.capture();
create trigger monitoring_proposal after insert or update on public.proposals for each row execute function stec_monitoring.capture();
create trigger monitoring_email after insert or update on public.proposal_email_logs for each row execute function stec_monitoring.capture();

-- Service-only RPCs. Browser calls cannot claim another client's records or mark one synced.
create function public.claim_client_monitoring(p_project_id uuid default null, p_limit integer default 10)
returns setof public.client_monitoring language sql security invoker set search_path = '' as $$
  with due as (
    select id from public.client_monitoring
    where (p_project_id is null or project_id = p_project_id)
      and sync_status <> 'synced' and next_attempt_at <= now()
      and (lease_until is null or lease_until <= now())
    order by next_attempt_at,id for update skip locked limit greatest(1,least(p_limit,20))
  )
  update public.client_monitoring m set sync_status='processing', attempts=m.attempts+1,
    claim_token=gen_random_uuid(), lease_until=now()+interval '10 minutes'
  from due where m.id=due.id returning m.*;
$$;
create function public.reserve_monitoring_drive_file(p_id bigint, p_claim_token uuid, p_file_id text)
returns text language sql security invoker set search_path = '' as $$
  update public.client_monitoring set drive_file_id=coalesce(drive_file_id,p_file_id)
  where id=p_id and claim_token=p_claim_token and lease_until > now() returning drive_file_id;
$$;
create function public.finish_client_monitoring(p_id bigint,p_claim_token uuid,p_version bigint,p_drive_url text,p_error_code text,p_error text)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  update public.client_monitoring set
    drive_file_url=coalesce(p_drive_url,drive_file_url),
    sync_status=case when version<>p_version then 'pending' when p_error is null then 'synced' else 'failed' end,
    next_attempt_at=case when version<>p_version then now() else now()+least(interval '1 hour',interval '1 minute'*power(2,least(attempts,6))) end,
    last_error_code=p_error_code, last_error=p_error,
    last_synced_at=case when p_error is null then now() else last_synced_at end,
    claim_token=null,lease_until=null
  where id=p_id and claim_token=p_claim_token;
  return found;
end;
$$;
revoke all on function public.claim_client_monitoring(uuid,integer) from public,anon,authenticated;
revoke all on function public.reserve_monitoring_drive_file(bigint,uuid,text) from public,anon,authenticated;
revoke all on function public.finish_client_monitoring(bigint,uuid,bigint,text,text,text) from public,anon,authenticated;
grant execute on function public.claim_client_monitoring(uuid,integer) to service_role;
grant execute on function public.reserve_monitoring_drive_file(bigint,uuid,text) to service_role;
grant execute on function public.finish_client_monitoring(bigint,uuid,bigint,text,text,text) to service_role;

-- Queue existing clients/proposals once, so monitoring does not start with an empty history.
do $$ declare p record; begin
  for p in select id from public.projects loop perform stec_monitoring.refresh(p.id); end loop;
  for p in select id,project_uuid from public.proposals where project_uuid is not null loop perform stec_monitoring.refresh(p.project_uuid,p.id); end loop;
end $$;
commit;
