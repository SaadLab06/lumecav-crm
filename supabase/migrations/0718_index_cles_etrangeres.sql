-- 0718_index_cles_etrangeres.sql
-- SECURITY_AUDIT.md L-7.
--
-- The seven foreign keys the unindexed_foreign_keys lint lists, and the one policy the
-- auth_rls_initplan lint flags: auth.uid() and app.role() are constant for a statement,
-- so wrapping them in a scalar subquery lets the planner evaluate them once instead of
-- once per row.

create index if not exists commande_fournisseur_id_idx      on public.commande (fournisseur_id);
create index if not exists reception_fournisseur_id_idx     on public.reception (fournisseur_id);
create index if not exists ligne_nom_propose_id_idx         on public.ligne (nom_propose_id);
create index if not exists ligne_pesee_rec_id_idx           on public.ligne (pesee_rec_id);
create index if not exists vente_box_produit_id_idx         on public.vente (box_produit_id);
create index if not exists box_composition_box_produit_id_idx on public.box_composition (box_produit_id);
create index if not exists action_log_annule_par_idx        on public.action_log (annule_par);

drop policy if exists action_log_select on public.action_log;
create policy action_log_select on public.action_log
  for select to authenticated
  using (acteur = (select auth.uid()) or (select app.role()) = 'Admin'::public.role_app);
