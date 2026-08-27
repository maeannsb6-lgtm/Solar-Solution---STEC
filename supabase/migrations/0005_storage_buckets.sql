-- Additional private storage buckets (proposal-pdfs already exists from 0002).
-- All private — no public bucket flag anywhere; the frontend uploads via the anon key
-- (insert-only) and never reads these back directly. Admin/service-role reads them via
-- signed URLs (excel-imports, for the admin Excel-import review flow) or not at all
-- (project-uploads/site-images are informational attachments to a project, not re-served
-- to the browser in this pass).

insert into storage.buckets (id, name, public)
values
  ('project-uploads', 'project-uploads', false),
  ('site-images', 'site-images', false),
  ('excel-imports', 'excel-imports', false)
on conflict (id) do nothing;

-- Anon may upload (insert) into all three, gated by RLS to insert-only — matches the
-- proposal-pdfs bucket policy in 0002. No anon read/list/update/delete policy, so an
-- uploaded file cannot be enumerated or re-downloaded by another anonymous client.
create policy "anon can upload project files" on storage.objects
  for insert to anon
  with check (bucket_id = 'project-uploads');

create policy "anon can upload site images" on storage.objects
  for insert to anon
  with check (bucket_id = 'site-images');

-- excel-imports: admin-only bucket (Excel import review flow requires an authenticated,
-- active admin — see section 20). No anon insert policy at all here, unlike the other two.
create policy "admin can upload excel imports" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'excel-imports' and is_active_admin());

create policy "admin can read excel imports" on storage.objects
  for select to authenticated
  using (bucket_id = 'excel-imports' and is_active_admin());
