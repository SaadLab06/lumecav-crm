-- 0712_ecritures_par_rpc_seulement.sql
-- SECURITY_AUDIT.md H-1 and H-2.
--
-- H-1. The write policies of 0009 (and 0703) gated a direct PostgREST write on "can this
-- role modify screen X" and nothing else, so Karol could PATCH commande to 'Clôturée' or
-- DELETE it, skipping the RPC state machine, the version check and the Journal. Every
-- business write already goes through a SECURITY DEFINER RPC owned by postgres (which
-- holds BYPASSRLS), so the table privileges of `authenticated` are only ever used by that
-- bypass. They are revoked here, and the write policies that only served them are dropped.
--
-- H-2. ligne_update held `peut_modifier('C') or peut_modifier('H')` while ligne_select
-- held `peut_voir('A')`, so LUMECAV (H, not A) could run a blind
-- `update public.ligne set prix_achat_g = 0.01` that touched every row it could not read.
--
-- The one direct write the app keeps on purpose is the B3 line draft
-- (src/hooks/commandes.ts useModifierLigneBrouillon, useAjouterLigneBrouillon,
-- useSupprimerLigneBrouillon, rendered by TableLignesEdit). It is narrowed to:
--   * the columns TableLignesEdit sends, and nothing else (column privileges);
--   * a role that reads A and modifies C;
--   * a parent commande still in draft, which is the exact precondition of
--     b3_valider_lignes: statut 'Devis reçu' and lignes_validees false. Once the lines are
--     validated the draft is closed; c_corriger_lignes ("Corriger cette étape") reopens it.
-- USING and WITH CHECK carry the same condition, so a row can neither be reached nor
-- written outside a draft, and cmd_id is not an updatable column at all.
--
-- Pre-checks done before writing this file (recorded in the fix report):
--   * no function executable by authenticated in public or app is SECURITY INVOKER and
--     writes a table; the three invoker writers (reception_jl, reception_action_log,
--     reception_next_id) are not executable by authenticated;
--   * the two trigger functions are invoker but never write a table
--     (acces_admin_immuable raises, ref_a_proposer_nulle edits NEW);
--   * src/ writes no table directly except the B3 draft above and a best effort
--     `notification` update that already affects zero rows (no grant since 0009);
--   * src/ never writes `tache` (reads only, src/hooks/transverse.ts).
--
-- TRUNCATE, REFERENCES and TRIGGER are revoked from authenticated on every public table
-- too: TRUNCATE ignores RLS, and the default privileges had handed it out on journal and
-- action_log, the append-only audit tables.

-- ---------------------------------------------------------------------------
-- 1. Table privileges.
-- ---------------------------------------------------------------------------

revoke insert, update, delete on
  public.acces, public.avoir, public.box_composition, public.box_produit, public.commande,
  public.echantillon, public.fiche_produit, public.fin_de_sachet, public.fournisseur,
  public.ligne, public.mouvement, public.nom_propose, public.plan_box, public.reception,
  public.reference, public.sachet, public.tache
from authenticated, anon;

-- The stock view is read only; its DML grants came from the default privileges.
revoke insert, update, delete on public.v_stock_ref from authenticated, anon;

do $$
declare t record;
begin
  for t in
    select c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p', 'f')
  loop
    execute format('revoke truncate, references, trigger on public.%I from authenticated', t.relname);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Dead write policies. No role can reach them any more; dropping them keeps
--    pg_policies an honest description of what the API allows.
-- ---------------------------------------------------------------------------

drop policy if exists acces_insert           on public.acces;
drop policy if exists acces_update           on public.acces;
drop policy if exists acces_delete           on public.acces;
drop policy if exists avoir_insert           on public.avoir;
drop policy if exists avoir_update           on public.avoir;
drop policy if exists avoir_delete           on public.avoir;
drop policy if exists box_composition_insert on public.box_composition;
drop policy if exists box_composition_update on public.box_composition;
drop policy if exists box_composition_delete on public.box_composition;
drop policy if exists box_produit_insert     on public.box_produit;
drop policy if exists box_produit_update     on public.box_produit;
drop policy if exists box_produit_delete     on public.box_produit;
drop policy if exists commande_insert        on public.commande;
drop policy if exists commande_update        on public.commande;
drop policy if exists commande_delete        on public.commande;
drop policy if exists echantillon_update     on public.echantillon;
drop policy if exists echantillon_delete     on public.echantillon;
drop policy if exists fiche_produit_insert   on public.fiche_produit;
drop policy if exists fiche_produit_update   on public.fiche_produit;
drop policy if exists fiche_produit_delete   on public.fiche_produit;
drop policy if exists fin_de_sachet_insert   on public.fin_de_sachet;
drop policy if exists fin_de_sachet_update   on public.fin_de_sachet;
drop policy if exists fin_de_sachet_delete   on public.fin_de_sachet;
drop policy if exists fournisseur_insert     on public.fournisseur;
drop policy if exists fournisseur_update     on public.fournisseur;
drop policy if exists fournisseur_delete     on public.fournisseur;
drop policy if exists mouvement_insert       on public.mouvement;
drop policy if exists mouvement_update       on public.mouvement;
drop policy if exists mouvement_delete       on public.mouvement;
drop policy if exists nom_propose_insert     on public.nom_propose;
drop policy if exists nom_propose_update     on public.nom_propose;
drop policy if exists nom_propose_delete     on public.nom_propose;
drop policy if exists plan_box_insert        on public.plan_box;
drop policy if exists plan_box_update        on public.plan_box;
drop policy if exists plan_box_delete        on public.plan_box;
drop policy if exists reception_insert       on public.reception;
drop policy if exists reception_update       on public.reception;
drop policy if exists reception_delete       on public.reception;
drop policy if exists reference_insert       on public.reference;
drop policy if exists reference_update       on public.reference;
drop policy if exists reference_delete       on public.reference;
drop policy if exists sachet_insert          on public.sachet;
drop policy if exists sachet_update          on public.sachet;
drop policy if exists sachet_delete          on public.sachet;
drop policy if exists tache_update           on public.tache;

-- ---------------------------------------------------------------------------
-- 3. ligne: the B3 draft, and nothing else.
-- ---------------------------------------------------------------------------

drop policy if exists ligne_insert on public.ligne;
drop policy if exists ligne_update on public.ligne;
drop policy if exists ligne_delete on public.ligne;

-- Columns sent by TableLignesEdit (onChamp) and by useAjouterLigneBrouillon.
grant insert (cmd_id, ref_fournisseur, categorie, type_produit, nouveau)
  on public.ligne to authenticated;
grant update (ref_fournisseur, quantite_kg, prix_achat_g, categorie, type_produit, nouveau)
  on public.ligne to authenticated;
grant delete on public.ligne to authenticated;

create policy ligne_brouillon_insert on public.ligne
  for insert to authenticated
  with check (
    (select app.peut_voir('A')) and (select app.peut_modifier('C'))
    and exists (
      select 1 from public.commande c
       where c.id = ligne.cmd_id and c.statut = 'Devis reçu' and not c.lignes_validees
    )
  );

create policy ligne_brouillon_update on public.ligne
  for update to authenticated
  using (
    (select app.peut_voir('A')) and (select app.peut_modifier('C'))
    and exists (
      select 1 from public.commande c
       where c.id = ligne.cmd_id and c.statut = 'Devis reçu' and not c.lignes_validees
    )
  )
  with check (
    (select app.peut_voir('A')) and (select app.peut_modifier('C'))
    and exists (
      select 1 from public.commande c
       where c.id = ligne.cmd_id and c.statut = 'Devis reçu' and not c.lignes_validees
    )
  );

create policy ligne_brouillon_delete on public.ligne
  for delete to authenticated
  using (
    (select app.peut_voir('A')) and (select app.peut_modifier('C'))
    and exists (
      select 1 from public.commande c
       where c.id = ligne.cmd_id and c.statut = 'Devis reçu' and not c.lignes_validees
    )
  );
