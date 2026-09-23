-- 0710_storage_redaction.sql
-- docs/review-wave8-final.md F-1 and F-2.
--
-- F-2. 0709 let every signed-in account read, list and delete the whole `fichiers`
-- bucket. The `*_lisible` views hide the order's file columns (devis, facture, preuve de
-- virement) from anyone without A, but storage.objects would hand the same paths to
-- LUMECAV and Gauthier through a plain listing. Paths are `{entity}/{id}/{field}/...`
-- (src/adapters/storage.ts), and everything under `commande/` belongs to the order desk,
-- so that prefix now follows the same rule as the views: app.peut_voir('A').
-- Reception and ligne files stay open to staff: LUMECAV takes those photos.
--
-- F-1. m_annuler_dernier and l_vente_annuler (0706) were the only RPCs without the
-- service_role grant the NEW-10 sweep gives every other one.

create or replace function app.fichier_lisible(p_nom text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select split_part(p_nom, '/', 1) <> 'commande' or app.peut_voir('A')
$$;
revoke execute on function app.fichier_lisible(text) from public, anon;
grant execute on function app.fichier_lisible(text) to authenticated, service_role;

drop policy if exists fichiers_lecture on storage.objects;
create policy fichiers_lecture on storage.objects
  for select to authenticated
  using (bucket_id = 'fichiers' and app.fichier_lisible(name));

drop policy if exists fichiers_ajout on storage.objects;
create policy fichiers_ajout on storage.objects
  for insert to authenticated
  with check (bucket_id = 'fichiers' and app.fichier_lisible(name));

drop policy if exists fichiers_maj on storage.objects;
create policy fichiers_maj on storage.objects
  for update to authenticated
  using (bucket_id = 'fichiers' and app.fichier_lisible(name))
  with check (bucket_id = 'fichiers' and app.fichier_lisible(name));

drop policy if exists fichiers_retrait on storage.objects;
create policy fichiers_retrait on storage.objects
  for delete to authenticated
  using (bucket_id = 'fichiers' and app.fichier_lisible(name));

grant execute on function public.m_annuler_dernier(text) to service_role;
grant execute on function public.l_vente_annuler(uuid) to service_role;
