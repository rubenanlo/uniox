-- Files the phone attaches to an email. The phone uploads each file to its own
-- folder (<user id>/...) in this private bucket; the mail function reads them
-- back when it sends, then deletes them. Nobody can read another user's files.
insert into storage.buckets (id, name, public, file_size_limit)
values ('outgoing', 'outgoing', false, 26214400)
on conflict (id) do nothing;

create policy "outgoing: own uploads"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'outgoing' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "outgoing: own reads"
  on storage.objects for select to authenticated
  using (bucket_id = 'outgoing' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "outgoing: own deletes"
  on storage.objects for delete to authenticated
  using (bucket_id = 'outgoing' and (storage.foldername(name))[1] = auth.uid()::text);
