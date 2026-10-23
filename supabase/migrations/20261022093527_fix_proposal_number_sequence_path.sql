-- Proposal finalization runs with an empty search_path. Qualify its number sequence so creating a proposal works in that context.
create or replace function public.next_proposal_number() returns text language sql set search_path = '' as $$
  select 'SPG-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.proposal_number_seq'::regclass)::text, 4, '0');
$$;
