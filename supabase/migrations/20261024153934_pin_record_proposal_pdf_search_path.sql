-- Pin the existing token-gated PDF-recording RPC to explicitly qualified tables.
-- Same signature, authorization, update semantics and ACLs; no data changes.
-- CREATE OR REPLACE preserves existing grants and the function owner.
create or replace function public.record_proposal_pdf(
  p_access_token text,
  p_proposal_id text,
  p_pdf_storage_path text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare v_project_id uuid;
begin
  select id into v_project_id
  from public.projects
  where access_token = p_access_token;
  if not found then return false; end if;

  update public.proposals
  set pdf_storage_path = p_pdf_storage_path
  where id = p_proposal_id and project_uuid = v_project_id;
  return found;
end;
$function$;
