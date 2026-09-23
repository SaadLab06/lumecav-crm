-- 0709_storage_fichiers.sql
-- The `fichiers` bucket that src/adapters/storage.ts writes to was never created by a
-- migration, so every upload (devis, preuve de virement, photos, video) failed with
-- "Bucket not found", locally and on any fresh deploy. PLAN.md section 6: one private
-- bucket, paths `{entity}/{id}/{field}/{filename}`, reads through signed URLs.
--
-- ponytail: any signed-in staff account may read and write the bucket. The columns that
-- hold the paths are already guarded by RLS and the redacting views, so a path is only
-- known to someone allowed to see it. Per-screen storage policies (parse the entity out
-- of the path, map it to a screen, call app.peut_voir) if that stops being enough.

insert into storage.buckets (id, name, public)
values ('fichiers', 'fichiers', false)
on conflict (id) do update set public = false;

drop policy if exists fichiers_lecture on storage.objects;
create policy fichiers_lecture on storage.objects
  for select to authenticated
  using (bucket_id = 'fichiers');

drop policy if exists fichiers_ajout on storage.objects;
create policy fichiers_ajout on storage.objects
  for insert to authenticated
  with check (bucket_id = 'fichiers');

drop policy if exists fichiers_maj on storage.objects;
create policy fichiers_maj on storage.objects
  for update to authenticated
  using (bucket_id = 'fichiers')
  with check (bucket_id = 'fichiers');

drop policy if exists fichiers_retrait on storage.objects;
create policy fichiers_retrait on storage.objects
  for delete to authenticated
  using (bucket_id = 'fichiers');
