-- 0733_cloture_retour.sql
-- Wave 14, P1-10: an order whose new product Lukasz sends back to the supplier.
--
-- The rule stays the spec's. Step 80, Saad lane: "un Retour fournisseur d'un nouveau
-- produit sans Réf. CBDOO bloque la clôture"; step 74: after Nom validé, "clôture possible
-- (colonne 80)". So the order waits for Gauthier's Nom validé. What this file fixes is
-- around that rule:
--
-- 1. Nothing closed the order once the name was validated. verifier_cloture (0705) is run by
--    h_valider_controle, h_proposer_nom, i_trancher, ech_evaluer and c_pas_recu, never by
--    the product sheet RPCs. The same gap left every order with a new product Prêt à
--    produire open for good after its sheet went En ligne (step 80: "Nouveau produit Prêt à
--    produire : la fiche produit doit être En ligne ou Terminé"; step 89). A deferred
--    constraint trigger on fiche_produit now runs verifier_cloture when a sheet reaches Nom
--    validé, En ligne or Terminé: the three statuses that can complete the closure
--    conditions. It is deferred to the end of the transaction so the closure is journaled
--    after the RPC that moved the sheet, whichever RPC it was (k_nom_valide, k_en_ligne,
--    k_termine), and verifier_cloture stays a no-op while any condition is missing.
-- 2. Once the order is closed that way, "Corriger le nom" (k_corriger_fiche, Nom validé back
--    to Caractéristiques remplies) could still run on it and clear the Réf. CBDOO the closure
--    was granted on, leaving a Clôturée order in the very state step 80 says blocks it. It
--    is now refused on a closed order, with the words the other post-closure refusals use
--    (i_trancher, i_corriger: "Commande clôturée"). The other two corrections (Fiche rédigée,
--    Photos OK) touch nothing step 80 reads and stay open.
--
-- Review fix (wave 14): an earlier draft of this file also made k_nom_valide open no "Fiche
-- à rédiger" task for a returned product. Spec card 74 makes no such exception ("tâche
-- « Fiche à rédiger » chez Gauthier") and the rest of the chain (Parcours yellow step,
-- kanban, K badge) still presented the page as work to do, so that change was withdrawn
-- until Lukasz answers (docs/wave14/flow.md, question 2). k_nom_valide keeps its 0707 body
-- and is not redefined here. The step 93 reminder of the line is closed on every status
-- change by the 0732 trigger fiche_relance_fin.
--
-- Redefines public.k_corriger_fiche(uuid, statut_fiche): body copied from the live
-- definition (0707), the only change is marked 0733. Idempotent: create or replace keeps the
-- grant to authenticated; the trigger is dropped then created. Never an em dash.

/* ---------- 1. the closure follows the product sheet ---------- */

create or replace function app.fiche_cloture()
  returns trigger
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_cmd text;
begin
  select cmd_id into v_cmd from public.ligne where id = new.ligne_id;
  if v_cmd is not null then
    perform public.verifier_cloture(v_cmd);
  end if;
  return null;
end;
$$;

comment on function app.fiche_cloture() is
  'Step 80 after steps 74, 89, 91: runs verifier_cloture for the order of a product sheet that '
  'reached Nom validé, En ligne or Terminé. Deferred constraint trigger fiche_cloture (0733).';

revoke execute on function app.fiche_cloture() from public, anon, authenticated;

drop trigger if exists fiche_cloture on public.fiche_produit;
create constraint trigger fiche_cloture
  after update of statut on public.fiche_produit
  deferrable initially deferred
  for each row
  when (old.statut is distinct from new.statut and new.statut in ('Nom validé', 'En ligne', 'Terminé'))
  execute function app.fiche_cloture();

/* ---------- 2. the validated name of a closed order stays ---------- */

create or replace function public.k_corriger_fiche(p_ligne_id uuid, p_cible public.statut_fiche)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ligne   public.ligne%rowtype;
  v_fiche   public.fiche_produit%rowtype;
  v_avant   public.statut_fiche;
  v_col     text;
  v_type    text;
  v_raison  text;
  v_aussi   jsonb := '[]'::jsonb;
  v_rouvrir jsonb;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  -- 0707: peut_modifier('K') above already is the step's actor set.

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found then
    raise exception 'Fiche produit introuvable';
  end if;

  v_avant := v_fiche.statut;

  -- The guard table `transitionsFiche` (src/domain/prix.ts) mirrors this exactly.
  if v_avant = 'Nom validé' and p_cible = 'Caractéristiques remplies' then
    -- 0733: the order may have closed on this very name (step 80, fiche_cloture above).
    if exists (select 1 from public.commande c where c.id = v_ligne.cmd_id and c.statut = 'Clôturée') then
      raise exception 'Commande clôturée : correction impossible';
    end if;
    v_col := '74'; v_type := 'fiche'; v_raison := 'Nom corrigé';
  elsif v_avant = 'Fiche rédigée' and p_cible = 'Nom validé' then
    v_col := '84'; v_type := 'photos'; v_raison := 'Fiche rédigée corrigé';
  elsif v_avant = 'Photos OK' and p_cible = 'Fiche rédigée' then
    if v_fiche.prix_etat <> 'à proposer' then
      raise exception 'Correction impossible : les prix ont déjà été proposés';
    end if;
    v_col := '86'; v_type := 'prix'; v_raison := 'Photos OK corrigé';
  else
    raise exception 'Correction impossible depuis % vers %', v_avant, p_cible;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', t.type, 'ligne_id', p_ligne_id)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour, type from public.tache
           where ouverte and ligne_id = p_ligne_id and type = v_type) t;

  if v_avant = 'Nom validé' then
    -- kCorrigerNom also frees the Réf. CBDOO the batch had claimed.
    v_aussi := jsonb_build_array(jsonb_build_object(
      'table', 'ligne', 'id', p_ligne_id,
      'set', jsonb_build_object('ref_cbdoo', v_ligne.ref_cbdoo)));
    update public.ligne set ref_cbdoo = 'Nom à proposer', version = version + 1 where id = p_ligne_id;
  end if;

  update public.fiche_produit
     set statut = p_cible,
         statut_depuis = app.aujourd_hui(),
         prix = case when v_avant = 'Photos OK' then null else prix end,
         prix_etat = case when v_avant = 'Photos OK' then 'à proposer' else prix_etat end,
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(nullif(v_ligne.ref_cbdoo, ''), v_ligne.batch, v_ligne.ref_fournisseur),
          'Statut fiche produit corrigé', v_avant::text, p_cible::text, v_col, v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = app.aujourd_hui(), raison = v_raison
   where ouverte and ligne_id = p_ligne_id and type = v_type;

  -- Corrections never queue a notification: PLAN.md section 4.2, "externe for corrections".
  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'k_corriger_fiche', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object(
              'statut', v_avant, 'statut_depuis', v_fiche.statut_depuis,
              'prix', v_fiche.prix, 'prix_etat', v_fiche.prix_etat),
            'aussi', v_aussi,
            'taches_rouvrir', v_rouvrir
          ));
end;
$$;

revoke all on function public.k_corriger_fiche(uuid, public.statut_fiche) from public, anon;
grant execute on function public.k_corriger_fiche(uuid, public.statut_fiche) to authenticated;
