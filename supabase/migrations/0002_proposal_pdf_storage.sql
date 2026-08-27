-- Private storage bucket for generated proposal PDFs. Not public — "Do not expose a
-- permanently public proposal file" — the Edge Function hands out short-lived signed URLs
-- instead (see supabase/functions/send-proposal-email).

insert into storage.buckets (id, name, public)
values ('proposal-pdfs', 'proposal-pdfs', false)
on conflict (id) do nothing;

-- The anon key uploads the PDF from the browser (uploadAndSendProposal() in index.html,
-- same bytes downloadPdf() would have saved) but cannot read/list/overwrite existing files —
-- only the service-role key (Edge Function) can generate signed URLs against this bucket.
create policy "anon can upload proposal pdfs" on storage.objects
  for insert to anon
  with check (bucket_id = 'proposal-pdfs');
