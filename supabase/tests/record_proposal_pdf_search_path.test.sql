-- Live regression test. All fixture and proposal/outbox changes are rolled back.
begin;
create temporary table projects (id uuid, access_token text);
create temporary table proposals (id text, project_uuid uuid, pdf_storage_path text);
insert into pg_temp.projects values ('00000000-0000-0000-0000-000000000001', 'stec-shadow-regression-token');
insert into pg_temp.proposals values ('STEC-SHADOW-REGRESSION', '00000000-0000-0000-0000-000000000001', null);
set local search_path = pg_temp, public;
do $test$
declare
  v_id text;
  v_project_id uuid;
  v_path text;
  v_token text;
  v_foreign_token text;
begin
  if public.record_proposal_pdf('stec-shadow-regression-token', 'STEC-SHADOW-REGRESSION', 'proposals/shadow.pdf') then
    raise exception 'Untrusted search_path shadowed the real project tables';
  end if;
  if exists(select 1 from pg_temp.proposals where pdf_storage_path is not null) then
    raise exception 'Shadow table was modified';
  end if;
  if public.record_proposal_pdf(null, 'STEC-SHADOW-REGRESSION', 'proposals/shadow.pdf') then
    raise exception 'Missing token was accepted';
  end if;

  select p.id,p.project_uuid,p.pdf_storage_path,j.access_token
    into v_id,v_project_id,v_path,v_token
    from public.proposals p join public.projects j on j.id=p.project_uuid
    where p.pdf_storage_path is not null and j.access_token is not null
    order by p.created_at,p.id limit 1;
  if v_id is null then raise exception 'Need an existing proposal PDF to exercise the owner path'; end if;
  if not public.record_proposal_pdf(v_token,v_id,v_path) then
    raise exception 'Authorized original project could not record its unchanged PDF path';
  end if;

  select access_token into v_foreign_token from public.projects
    where id<>v_project_id and access_token is not null limit 1;
  if v_foreign_token is null then raise exception 'Need a different project to exercise ownership isolation'; end if;
  if public.record_proposal_pdf(v_foreign_token,v_id,v_path) then
    raise exception 'Another project could record this proposal PDF';
  end if;
end;
$test$;
rollback;
select 'passed: table-shadowing, missing-token, owner-token, foreign-project; fixtures rolled back' as regression;
