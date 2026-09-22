-- 0009_rls.sql
-- Row Level Security on every table, forced, with the policy set of PLAN.md section 1.6.
--
-- Decision C2: no hardcoded role name in any policy. Everything goes through
-- app.peut_voir(ecran) / app.peut_modifier(ecran), which read the `acces` table, so
-- editing the matrix on screen S takes effect on the next query with no deploy.
-- The only literal roles below are the three PLAN.md names explicitly:
--   * journal visibility, app.role() in ('Lukasz','Admin'),
--   * tache visibility, pour = app.role(),
--   * action_log and notification ownership.
-- The Admin short-circuit itself lives inside the two helpers (migration 0002).

alter table public.profil          enable row level security;
alter table public.profil          force  row level security;
alter table public.acces           enable row level security;
alter table public.acces           force  row level security;
alter table public.fournisseur     enable row level security;
alter table public.fournisseur     force  row level security;
alter table public.commande        enable row level security;
alter table public.commande        force  row level security;
alter table public.ligne           enable row level security;
alter table public.ligne           force  row level security;
alter table public.avoir           enable row level security;
alter table public.avoir           force  row level security;
alter table public.nom_propose     enable row level security;
alter table public.nom_propose     force  row level security;
alter table public.reception       enable row level security;
alter table public.reception       force  row level security;
alter table public.echantillon     enable row level security;
alter table public.echantillon     force  row level security;
alter table public.fiche_produit   enable row level security;
alter table public.fiche_produit   force  row level security;
alter table public.sachet          enable row level security;
alter table public.sachet          force  row level security;
alter table public.mouvement       enable row level security;
alter table public.mouvement       force  row level security;
alter table public.box_produit     enable row level security;
alter table public.box_produit     force  row level security;
alter table public.box_composition enable row level security;
alter table public.box_composition force  row level security;
alter table public.vente           enable row level security;
alter table public.vente           force  row level security;
alter table public.reference       enable row level security;
alter table public.reference       force  row level security;
alter table public.fin_de_sachet   enable row level security;
alter table public.fin_de_sachet   force  row level security;
alter table public.plan_box        enable row level security;
alter table public.plan_box        force  row level security;
alter table public.journal         enable row level security;
alter table public.journal         force  row level security;
alter table public.tache           enable row level security;
alter table public.tache           force  row level security;
alter table public.notification    enable row level security;
alter table public.notification    force  row level security;
alter table public.action_log      enable row level security;
alter table public.action_log      force  row level security;

-- ---------------------------------------------------------------------------
-- profil: readable by everyone signed in (the app needs the role chips), written
-- by nobody through the API.
-- ---------------------------------------------------------------------------

create policy profil_select on public.profil
  for select to authenticated
  using (true);

revoke insert, update, delete on public.profil from authenticated, anon;

-- ---------------------------------------------------------------------------
-- acces: screen S. Admin rows are additionally protected by the trigger of 0002.
-- ---------------------------------------------------------------------------

create policy acces_select on public.acces
  for select to authenticated
  using (app.peut_voir('S'));

-- Everyone reads their own 21 cells, and only their own. Without this, only Lukasz
-- and Admin could read the matrix at all (screen S is theirs), so nobody else could
-- compute the nav that PLAN.md section 2 says is filtered by peutVoir. Ownership,
-- not a role literal, so decision C2 still holds. Documented deviation from
-- PLAN.md section 1.6.
create policy acces_select_own on public.acces
  for select to authenticated
  using (role = app.role());

create policy acces_insert on public.acces
  for insert to authenticated
  with check (app.peut_modifier('S') and role <> 'Admin');

create policy acces_update on public.acces
  for update to authenticated
  using (app.peut_modifier('S') and role <> 'Admin')
  with check (app.peut_modifier('S') and role <> 'Admin');

create policy acces_delete on public.acces
  for delete to authenticated
  using (app.peut_modifier('S') and role <> 'Admin');

-- ---------------------------------------------------------------------------
-- fournisseur: screen D, also read from the order screens.
-- ---------------------------------------------------------------------------

create policy fournisseur_select on public.fournisseur
  for select to authenticated
  using (app.peut_voir('D') or app.peut_voir('C'));

create policy fournisseur_insert on public.fournisseur
  for insert to authenticated
  with check (app.peut_modifier('D'));

create policy fournisseur_update on public.fournisseur
  for update to authenticated
  using (app.peut_modifier('D'))
  with check (app.peut_modifier('D'));

create policy fournisseur_delete on public.fournisseur
  for delete to authenticated
  using (app.peut_modifier('D'));

-- ---------------------------------------------------------------------------
-- commande and ligne.
--
-- The attenteDe() redaction is column-level, row-dependent and role-dependent at
-- once, which no Postgres policy can express. LUMECAV and Gauthier therefore read
-- orders exclusively through the parcours_etapes RPC, which returns an already
-- redacted step bar. See PLAN.md section 1.6.
-- ---------------------------------------------------------------------------

create policy commande_select on public.commande
  for select to authenticated
  using (app.peut_voir('A') or app.peut_voir('C'));

create policy commande_insert on public.commande
  for insert to authenticated
  with check (app.peut_modifier('C'));

create policy commande_update on public.commande
  for update to authenticated
  using (app.peut_modifier('C'))
  with check (app.peut_modifier('C'));

create policy commande_delete on public.commande
  for delete to authenticated
  using (app.peut_modifier('C'));

create policy ligne_select on public.ligne
  for select to authenticated
  using (app.peut_voir('A') or app.peut_voir('C'));

create policy ligne_insert on public.ligne
  for insert to authenticated
  with check (app.peut_modifier('C') or app.peut_modifier('H'));

create policy ligne_update on public.ligne
  for update to authenticated
  using (app.peut_modifier('C') or app.peut_modifier('H'))
  with check (app.peut_modifier('C') or app.peut_modifier('H'));

create policy ligne_delete on public.ligne
  for delete to authenticated
  using (app.peut_modifier('C') or app.peut_modifier('H'));

-- ---------------------------------------------------------------------------
-- avoir: screen C only.
-- ---------------------------------------------------------------------------

create policy avoir_select on public.avoir
  for select to authenticated
  using (app.peut_voir('C'));

create policy avoir_insert on public.avoir
  for insert to authenticated
  with check (app.peut_modifier('C'));

create policy avoir_update on public.avoir
  for update to authenticated
  using (app.peut_modifier('C'))
  with check (app.peut_modifier('C'));

create policy avoir_delete on public.avoir
  for delete to authenticated
  using (app.peut_modifier('C'));

-- ---------------------------------------------------------------------------
-- nom_propose: screen O.
-- ---------------------------------------------------------------------------

create policy nom_propose_select on public.nom_propose
  for select to authenticated
  using (app.peut_voir('O'));

create policy nom_propose_insert on public.nom_propose
  for insert to authenticated
  with check (app.peut_modifier('O'));

create policy nom_propose_update on public.nom_propose
  for update to authenticated
  using (app.peut_modifier('O'))
  with check (app.peut_modifier('O'));

create policy nom_propose_delete on public.nom_propose
  for delete to authenticated
  using (app.peut_modifier('O'));

-- ---------------------------------------------------------------------------
-- reception: screens F and G.
-- ---------------------------------------------------------------------------

create policy reception_select on public.reception
  for select to authenticated
  using (app.peut_voir('F') or app.peut_voir('G'));

create policy reception_insert on public.reception
  for insert to authenticated
  with check (app.peut_modifier('F') or app.peut_modifier('G'));

create policy reception_update on public.reception
  for update to authenticated
  using (app.peut_modifier('F') or app.peut_modifier('G'))
  with check (app.peut_modifier('F') or app.peut_modifier('G'));

create policy reception_delete on public.reception
  for delete to authenticated
  using (app.peut_modifier('F') or app.peut_modifier('G'));

-- ---------------------------------------------------------------------------
-- echantillon: readable on screen G, but inserted only through the step 79 RPC,
-- which runs security definer. No insert policy on purpose.
-- ---------------------------------------------------------------------------

create policy echantillon_select on public.echantillon
  for select to authenticated
  using (app.peut_voir('G'));

create policy echantillon_update on public.echantillon
  for update to authenticated
  using (app.peut_modifier('G'))
  with check (app.peut_modifier('G'));

create policy echantillon_delete on public.echantillon
  for delete to authenticated
  using (app.peut_modifier('G'));

revoke insert on public.echantillon from authenticated, anon;

-- ---------------------------------------------------------------------------
-- fiche_produit: screen K.
-- ---------------------------------------------------------------------------

create policy fiche_produit_select on public.fiche_produit
  for select to authenticated
  using (app.peut_voir('K'));

create policy fiche_produit_insert on public.fiche_produit
  for insert to authenticated
  with check (app.peut_modifier('K'));

create policy fiche_produit_update on public.fiche_produit
  for update to authenticated
  using (app.peut_modifier('K'))
  with check (app.peut_modifier('K'));

create policy fiche_produit_delete on public.fiche_produit
  for delete to authenticated
  using (app.peut_modifier('K'));

-- ---------------------------------------------------------------------------
-- sachet: read on Stock, Scan and Etiquettes, written from Etiquettes and Scan.
-- ---------------------------------------------------------------------------

create policy sachet_select on public.sachet
  for select to authenticated
  using (app.peut_voir('L') or app.peut_voir('M') or app.peut_voir('J'));

create policy sachet_insert on public.sachet
  for insert to authenticated
  with check (app.peut_modifier('J') or app.peut_modifier('M'));

create policy sachet_update on public.sachet
  for update to authenticated
  using (app.peut_modifier('J') or app.peut_modifier('M'))
  with check (app.peut_modifier('J') or app.peut_modifier('M'));

create policy sachet_delete on public.sachet
  for delete to authenticated
  using (app.peut_modifier('J') or app.peut_modifier('M'));

-- ---------------------------------------------------------------------------
-- mouvement: the stock ledger. Scan writes go through RPCs under security definer;
-- the direct path is screen N.
-- ---------------------------------------------------------------------------

create policy mouvement_select on public.mouvement
  for select to authenticated
  using (app.peut_voir('N') or app.peut_voir('L'));

create policy mouvement_insert on public.mouvement
  for insert to authenticated
  with check (app.peut_modifier('N'));

create policy mouvement_update on public.mouvement
  for update to authenticated
  using (app.peut_modifier('N'))
  with check (app.peut_modifier('N'));

create policy mouvement_delete on public.mouvement
  for delete to authenticated
  using (app.peut_modifier('N'));

-- ---------------------------------------------------------------------------
-- vente: readable on Stock, written by the WooCommerce webhook only, which runs
-- as service_role and bypasses RLS.
-- ---------------------------------------------------------------------------

create policy vente_select on public.vente
  for select to authenticated
  using (app.peut_voir('L'));

revoke insert, update, delete on public.vente from authenticated, anon;

-- ---------------------------------------------------------------------------
-- reference, fin_de_sachet, plan_box: the Stock and Scan screens.
-- ---------------------------------------------------------------------------

create policy reference_select on public.reference
  for select to authenticated
  using (app.peut_voir('L'));

create policy reference_insert on public.reference
  for insert to authenticated
  with check (app.peut_modifier('L') or app.peut_modifier('M'));

create policy reference_update on public.reference
  for update to authenticated
  using (app.peut_modifier('L') or app.peut_modifier('M'))
  with check (app.peut_modifier('L') or app.peut_modifier('M'));

create policy reference_delete on public.reference
  for delete to authenticated
  using (app.peut_modifier('L') or app.peut_modifier('M'));

create policy fin_de_sachet_select on public.fin_de_sachet
  for select to authenticated
  using (app.peut_voir('L'));

create policy fin_de_sachet_insert on public.fin_de_sachet
  for insert to authenticated
  with check (app.peut_modifier('L') or app.peut_modifier('M'));

create policy fin_de_sachet_update on public.fin_de_sachet
  for update to authenticated
  using (app.peut_modifier('L') or app.peut_modifier('M'))
  with check (app.peut_modifier('L') or app.peut_modifier('M'));

create policy fin_de_sachet_delete on public.fin_de_sachet
  for delete to authenticated
  using (app.peut_modifier('L') or app.peut_modifier('M'));

create policy plan_box_select on public.plan_box
  for select to authenticated
  using (app.peut_voir('L'));

create policy plan_box_insert on public.plan_box
  for insert to authenticated
  with check (app.peut_modifier('L') or app.peut_modifier('M'));

create policy plan_box_update on public.plan_box
  for update to authenticated
  using (app.peut_modifier('L') or app.peut_modifier('M'))
  with check (app.peut_modifier('L') or app.peut_modifier('M'));

create policy plan_box_delete on public.plan_box
  for delete to authenticated
  using (app.peut_modifier('L') or app.peut_modifier('M'));

-- ---------------------------------------------------------------------------
-- box_produit and box_composition: screen P.
-- ---------------------------------------------------------------------------

create policy box_produit_select on public.box_produit
  for select to authenticated
  using (app.peut_voir('P'));

create policy box_produit_insert on public.box_produit
  for insert to authenticated
  with check (app.peut_modifier('P'));

create policy box_produit_update on public.box_produit
  for update to authenticated
  using (app.peut_modifier('P'))
  with check (app.peut_modifier('P'));

create policy box_produit_delete on public.box_produit
  for delete to authenticated
  using (app.peut_modifier('P'));

create policy box_composition_select on public.box_composition
  for select to authenticated
  using (app.peut_voir('P'));

create policy box_composition_insert on public.box_composition
  for insert to authenticated
  with check (app.peut_modifier('P'));

create policy box_composition_update on public.box_composition
  for update to authenticated
  using (app.peut_modifier('P'))
  with check (app.peut_modifier('P'));

create policy box_composition_delete on public.box_composition
  for delete to authenticated
  using (app.peut_modifier('P'));

-- ---------------------------------------------------------------------------
-- journal: append-only, and append happens only inside security definer code.
-- No insert policy, no update policy, no delete policy. Ever. This is what makes
-- "the Journal records every change" defensible rather than decorative.
-- ---------------------------------------------------------------------------

create policy journal_select on public.journal
  for select to authenticated
  using (app.role() in ('Lukasz', 'Admin'));

revoke insert, update, delete on public.journal from authenticated, anon;
revoke usage, select on sequence public.journal_id_seq from authenticated, anon;

-- ---------------------------------------------------------------------------
-- tache: your own inbox, plus Lukasz and Admin who supervise. Creation is RPC only;
-- the single field the client may write is the open flag and its two closure fields,
-- narrowed here by a column grant because a policy cannot restrict columns.
-- ---------------------------------------------------------------------------

create policy tache_select on public.tache
  for select to authenticated
  using (pour = app.role() or app.role() in ('Lukasz', 'Admin'));

create policy tache_update on public.tache
  for update to authenticated
  using (pour = app.role() or app.role() = 'Admin')
  with check (pour = app.role() or app.role() = 'Admin');

revoke insert, update, delete on public.tache from authenticated, anon;
grant update (ouverte, retiree_le, raison) on public.tache to authenticated;

-- ---------------------------------------------------------------------------
-- notification: the outbox is an operational object, not a business one.
-- ---------------------------------------------------------------------------

create policy notification_select on public.notification
  for select to authenticated
  using (app.role() = 'Admin');

revoke insert, update, delete on public.notification from authenticated, anon;

-- ---------------------------------------------------------------------------
-- action_log: your own undo stack. Written by the RPCs only.
-- ---------------------------------------------------------------------------

create policy action_log_select on public.action_log
  for select to authenticated
  using (acteur = auth.uid() or app.role() = 'Admin');

revoke insert, update, delete on public.action_log from authenticated, anon;
revoke usage, select on sequence public.action_log_id_seq from authenticated, anon;

-- ---------------------------------------------------------------------------
-- anon reaches nothing: it has no policy on any table above.
-- ---------------------------------------------------------------------------
