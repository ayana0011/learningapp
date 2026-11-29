-- フレーズ暗記アプリのクラウド同期用（Supabase の SQL Editor に貼って Run）
-- 非公開の置き場所 sync を作り、ログインした本人のフォルダ（<ユーザーID>/...）だけ読み書きできるようにする

insert into storage.buckets (id, name, public)
values ('sync', 'sync', false)
on conflict (id) do nothing;

drop policy if exists "sync: own folder read" on storage.objects;
drop policy if exists "sync: own folder insert" on storage.objects;
drop policy if exists "sync: own folder update" on storage.objects;
drop policy if exists "sync: own folder delete" on storage.objects;

create policy "sync: own folder read" on storage.objects
  for select to authenticated
  using (bucket_id = 'sync' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "sync: own folder insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'sync' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "sync: own folder update" on storage.objects
  for update to authenticated
  using (bucket_id = 'sync' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'sync' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "sync: own folder delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'sync' and (storage.foldername(name))[1] = auth.uid()::text);
