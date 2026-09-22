-- 0008_indexes.sql
-- Every index of PLAN.md section 1.3, named explicitly so a later migration can drop
-- one by name rather than guessing what the server called it.

create index ligne_cmd_id_idx        on public.ligne (cmd_id);
create index reception_cmd_id_idx    on public.reception (cmd_id);
create index avoir_cmd_id_idx        on public.avoir (cmd_id);
create index mouvement_ref_date_idx  on public.mouvement (ref_cbdoo, date);
create index mouvement_sachet_id_idx on public.mouvement (sachet_id);
create index vente_ref_date_idx      on public.vente (ref_cbdoo, date);
create index sachet_ligne_id_idx     on public.sachet (ligne_id);
create index sachet_ref_lieu_idx     on public.sachet (ref_cbdoo, lieu);
create index journal_cmd_id_idx      on public.journal (cmd_id, id desc);
create index journal_qui_idx         on public.journal (qui, id desc);
create index echantillon_rec_id_idx  on public.echantillon (reception_id);

create index action_log_acteur_idx
  on public.action_log (acteur, id desc)
  where annule_le is null;

create index commande_statut_ouvertes_idx
  on public.commande (statut)
  where statut <> 'Clôturée';

-- The structural task dedupe, enforced by the database rather than by a string
-- comparison on the rendered title. Task creation becomes
-- `insert ... on conflict do nothing`, so "never two identical open tasks for one
-- person" stops being a convention and becomes an invariant.
create unique index tache_ouverte_unique
  on public.tache (
    pour,
    type,
    coalesce(cmd_id, ''),
    coalesce(ligne_id::text, ''),
    coalesce(reception_id, ''),
    coalesce(ref, '')
  )
  where ouverte;

-- Supporting index for the Mon poste query, which always filters on the connected role.
create index tache_pour_ouverte_idx
  on public.tache (pour, id desc)
  where ouverte;
