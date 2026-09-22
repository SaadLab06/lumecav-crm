-- 0701_inverses_completes.sql
-- Wave 5, finding 4 of docs/review-wave4.md: lossy inverses wedge an order.
--
-- The property every correction RPC must hold, and the one tests/inverses.test.ts now
-- asserts: after the forward call, applying the recorded `inverse` patch restores the
-- aggregate row to exactly the state it had before. A correction that nulls five columns
-- and records a one key inverse leaves the row in a state no screen can advance, because
-- the status says one thing and the dates that gate the step say another. `Expédié` with
-- `expedie_le` null is neither `fait` nor `sautee` in src/domain/parcours.ts, and
-- c_expedier refuses because the status is already `Expédié`: a dead end with no in-app
-- exit.
--
-- c_corriger_fournisseur (0200:482) and c_corriger_lignes (0200:602) were already correct,
-- one column in and one column out. They are the shape everything below is brought to.
--
-- Tasks are part of "what the forward call touched" as well. A correction that closed a
-- task records `taches_rouvrir`, and one that opened a task records `taches_fermer`, both
-- built at runtime from what was actually open at the time, so an undo can never reopen a
-- task this correction did not close.
--
-- Forward only: no existing migration is edited. Never an em dash. PLAN.md decision C2:
-- no role literal in a permission check; every guard below is carried over verbatim.

-- ---------------------------------------------------------------------------
-- 1. c_corriger_verif (0200:693). Was: statut only.
--    Nulls verifie_le and verifie_par as well.
-- ---------------------------------------------------------------------------

create or replace function public.c_corriger_verif(p_cmd_id text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_statut public.statut_commande;
  v_version integer;
  v_verifie_le date;
  v_verifie_par public.role_app;
begin
  if not app.peut_modifier('C') or not app.role_in('Karol', 'Lukasz') then
    raise exception 'Réservé à Karol ou Lukasz' using errcode = '42501';
  end if;
  select statut, version, verifie_le, verifie_par
    into v_statut, v_version, v_verifie_le, v_verifie_par
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Vérifié' then raise exception 'Corrigible seulement sur Vérifié'; end if;

  update public.commande set statut = 'Devis reçu', verifie_le = null, verifie_par = null, version = version + 1 where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Statut commande (Passer en Vérifié corrigé)', 'Vérifié', 'Devis reçu', '9', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.tracer('c_corriger_verif', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id,
      'set', jsonb_build_object('statut', 'Vérifié', 'verifie_le', v_verifie_le, 'verifie_par', v_verifie_par)));
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. c_corriger_paiement (0200:918). Was: statut only.
--    Nulls four more commande columns, two ligne columns per line, and closes the colis
--    and retard tasks. The per line values differ (facture_presente is Oui or Non per
--    line), so the inverse carries one patch element per line rather than one blanket
--    `where cmd_id` patch.
-- ---------------------------------------------------------------------------

create or replace function public.c_corriger_paiement(p_cmd_id text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_c public.commande%rowtype;
  v_aussi jsonb;
  v_rouvrir jsonb;
begin
  if not app.peut_modifier('C') or not app.role_in('Karol', 'Lukasz') then
    raise exception 'Réservé à Karol ou Lukasz' using errcode = '42501';
  end if;
  select * into v_c from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_c.statut <> 'Payé' then raise exception 'Corrigible seulement sur Payé'; end if;
  if exists (select 1 from public.reception where cmd_id = p_cmd_id) then
    raise exception 'Impossible : un colis est déjà relié';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'table', 'ligne', 'id', l.id,
           'set', jsonb_build_object(
             'date_creation_ligne', l.date_creation_ligne,
             'facture_presente', l.facture_presente))), '[]'::jsonb)
    into v_aussi
    from public.ligne l where l.cmd_id = p_cmd_id;

  -- Only the task types actually open right now, so the undo cannot resurrect a colis or
  -- retard task that was closed earlier for an unrelated reason.
  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', t.type, 'cmd_id', p_cmd_id)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour, type from public.tache
           where ouverte and cmd_id = p_cmd_id and type = any(array['colis', 'retard'])) t;

  update public.commande
     set statut = 'Vérifié', date_paiement = null, paye_par = null, preuve_virement = null, livraison_attendue = null,
         version = version + 1
   where id = p_cmd_id;

  update public.ligne set date_creation_ligne = null, facture_presente = null, version = version + 1 where cmd_id = p_cmd_id;

  perform app.fermer_taches(p_cmd_id, array['colis', 'retard'], 'Paiement corrigé', p_aujourdhui);
  perform app.jl('Commande ' || p_cmd_id, 'Paiement corrigé (Marquer comme payé annulé)', 'Payé', 'Vérifié, preuve gardée à déposer de nouveau', '13', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  perform app.tracer('c_corriger_paiement', 'commande', p_cmd_id, v_c.version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id,
      'set', jsonb_build_object(
        'statut', v_c.statut, 'date_paiement', v_c.date_paiement, 'paye_par', v_c.paye_par,
        'preuve_virement', v_c.preuve_virement, 'livraison_attendue', v_c.livraison_attendue),
      'aussi', v_aussi,
      'taches_rouvrir', v_rouvrir));
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. c_corriger_expedition (0200:997). Was: statut only.
--    Nulls expedie_le and expedie_par, and closes the colis task. This is the case the
--    review reproduced: Expédié with expedie_le null is unreachable from every direction.
-- ---------------------------------------------------------------------------

create or replace function public.c_corriger_expedition(p_cmd_id text, p_aujourdhui date) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_c public.commande%rowtype;
  v_rouvrir jsonb;
begin
  if not app.peut_modifier('C') or not app.role_in('Karol', 'Lukasz') then
    raise exception 'Réservé à Karol ou Lukasz' using errcode = '42501';
  end if;
  select * into v_c from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_c.statut <> 'Expédié' then raise exception 'Corrigible seulement sur Expédié'; end if;
  if exists (select 1 from public.reception where cmd_id = p_cmd_id) then
    raise exception 'Impossible : un colis est déjà relié';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', t.type, 'cmd_id', p_cmd_id)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour, type from public.tache
           where ouverte and cmd_id = p_cmd_id and type = 'colis') t;

  update public.commande set statut = 'Payé', expedie_le = null, expedie_par = null, version = version + 1 where id = p_cmd_id;
  perform app.fermer_taches(p_cmd_id, array['colis'], 'Expédition corrigée', p_aujourdhui);
  perform app.jl('Commande ' || p_cmd_id, 'Expédition corrigée (Marquer comme expédié annulé)', 'Expédié', 'Payé', '18', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  perform app.tracer('c_corriger_expedition', 'commande', p_cmd_id, v_c.version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id,
      'set', jsonb_build_object('statut', v_c.statut, 'expedie_le', v_c.expedie_le, 'expedie_par', v_c.expedie_par),
      'taches_rouvrir', v_rouvrir));
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. relier_corriger (0300:368). Same bug in the reception slice, not named in the review.
--    Was: reception.cmd_id only. It also walks the order back from Réception en cours and
--    nulls date_reception, and closes the nouveau_recu task, so undoing it left the order
--    detached in status while the reception pointed at it again.
-- ---------------------------------------------------------------------------

create or replace function public.relier_corriger(p_reception_id text) returns void
language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_r reception;
  v_c commande;
  v_avant_statut statut_commande;
  v_autres int;
  v_aussi jsonb := '[]'::jsonb;
  v_rouvrir jsonb;
begin
  select * into v_r from reception where id = p_reception_id for update;
  if not found then raise exception 'Réception introuvable'; end if;
  if v_r.cmd_id is null then raise exception 'Réception pas reliée'; end if;
  if v_r.ech_colis is not null then raise exception 'Échantillons déjà répondu'; end if;
  if exists (select 1 from ligne where cmd_id = v_r.cmd_id and (presence is not null or pret_a_produire is not null)) then
    raise exception 'Une ligne a déjà été traitée';
  end if;
  if not (app.peut_modifier('E') or app.peut_modifier('G')) then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_r.cmd_id for update;
  select count(*) into v_autres from reception where cmd_id = v_r.cmd_id and id <> p_reception_id;

  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', t.type, 'cmd_id', v_c.id)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour, type from tache
           where ouverte and cmd_id = v_c.id and type = 'nouveau_recu') t;

  update reception set cmd_id = null, version = version + 1 where id = p_reception_id;

  v_avant_statut := v_c.statut;
  if v_autres = 0 then
    -- The explicit cast is new: the CASE resolves to text and plpgsql refuses to assign
    -- text to a statut_commande column. The original statement had the same shape and had
    -- simply never executed, because nothing in the seed and no test reached this branch.
    -- tests/inverses.test.ts reaches it now.
    update commande set statut = (case when v_c.expedie_le is not null then 'Expédié' else 'Payé' end)::statut_commande,
      date_reception = null, version = version + 1
    where id = v_c.id;
    perform reception_jl('Commande ' || v_c.id, 'Statut commande', v_avant_statut::text,
      case when v_c.expedie_le is not null then 'Expédié' else 'Payé' end, '31', 'Automatique', v_c.id);

    v_aussi := jsonb_build_array(jsonb_build_object(
      'table', 'commande', 'id', v_c.id,
      'set', jsonb_build_object('statut', v_avant_statut, 'date_reception', v_c.date_reception)));
  end if;

  perform reception_jl('Réception ' || p_reception_id, 'Relier corrigé (réception détachée de la commande)', v_c.id, '', '31', null, v_c.id, p_reception_id);

  update tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Relier corrigé'
  where ouverte and cmd_id = v_c.id and type = 'nouveau_recu';

  perform reception_action_log('relier_corriger', 'reception', p_reception_id, v_r.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id,
      'set', jsonb_build_object('cmd_id', v_r.cmd_id),
      'aussi', v_aussi,
      'taches_rouvrir', v_rouvrir));
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. h_corriger_controle (0300:1003). Columns were already complete; the two tasks it
--    closes were not carried into the inverse.
-- ---------------------------------------------------------------------------

create or replace function public.h_corriger_controle(p_ligne_id uuid) returns void
language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_avant ligne;
  v_c commande;
  v_rouvrir jsonb;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.controle_le is null or v_avant.etiquettes_imprimees is not null or v_avant.litige_tranche_le is not null then
    raise exception 'Rien à corriger';
  end if;
  if exists (select 1 from fiche_produit where ligne_id = p_ligne_id) then raise exception 'Fiche produit déjà créée'; end if;
  if not app.peut_modifier('H') then raise exception 'Pas les droits'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', t.type, 'ligne_id', p_ligne_id)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour, type from tache
           where ouverte and ligne_id = p_ligne_id and type in ('litige', 'pret')) t;

  select * into v_c from commande where id = v_avant.cmd_id;
  update ligne set pret_a_produire = null, controle_le = null, motifs = '{}', version = version + 1 where id = p_ligne_id;

  update tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Contrôle corrigé'
  where ouverte and ligne_id = p_ligne_id and type in ('litige', 'pret');

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Contrôle qualité corrigé (verdict annulé)',
    coalesce(v_avant.pret_a_produire, ''), 'à valider de nouveau, réponses gardées', '46', null, v_c.id, null, p_ligne_id);

  perform reception_action_log('h_corriger_controle', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id,
      'set', jsonb_build_object('pret_a_produire', v_avant.pret_a_produire, 'controle_le', v_avant.controle_le, 'motifs', v_avant.motifs),
      'taches_rouvrir', v_rouvrir));
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. i_corriger (0300:1147). Columns were already complete. It closes the litige_tranche
--    task and, when none is open, opens a fresh litige task; the inverse now closes the
--    one it opened and reopens the one it closed, and only when it actually did either.
-- ---------------------------------------------------------------------------

create or replace function public.i_corriger(p_ligne_id uuid) returns void
language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_avant ligne;
  v_c commande;
  v_rouvrir jsonb;
  v_fermer jsonb := '[]'::jsonb;
  v_litige_ouvert boolean;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.litige_tranche_le is null or v_avant.etiquettes_imprimees is not null then raise exception 'Rien à corriger'; end if;
  select * into v_c from commande where id = v_avant.cmd_id;
  if v_c.statut = 'Clôturée' then raise exception 'Commande clôturée'; end if;
  if not app.peut_modifier('I') then raise exception 'Pas les droits'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', t.type, 'ligne_id', p_ligne_id)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour, type from tache
           where ouverte and type = 'litige_tranche' and ligne_id = p_ligne_id) t;

  select exists (select 1 from tache where ouverte and type = 'litige' and ligne_id = p_ligne_id) into v_litige_ouvert;

  update ligne set pret_a_produire = 'Litige', litige_tranche_le = null, commentaire_lukasz = null, version = version + 1
  where id = p_ligne_id;

  update tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Décision corrigée'
  where ouverte and type = 'litige_tranche' and ligne_id = p_ligne_id;

  if not v_litige_ouvert then
    insert into tache (id, pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values (gen_random_uuid(), 'Lukasz', 'Litige ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'litige', v_c.id, p_ligne_id,
      jsonb_build_object('route', '/litiges'), app.aujourd_hui(), current_time, true)
    on conflict do nothing;
    v_fermer := jsonb_build_array(jsonb_build_object('type', 'litige', 'ligne_id', p_ligne_id));
  end if;

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Décision de litige corrigée', v_avant.pret_a_produire,
    'Litige à trancher de nouveau', case when v_avant.nouveau = 'oui' then '67' else '48' end, null, v_c.id, null, p_ligne_id);

  perform reception_action_log('i_corriger', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id,
      'set', jsonb_build_object(
        'pret_a_produire', v_avant.pret_a_produire, 'litige_tranche_le', v_avant.litige_tranche_le,
        'commentaire_lukasz', v_avant.commentaire_lukasz),
      'taches_fermer', v_fermer,
      'taches_rouvrir', v_rouvrir));
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. k_corriger_fiche (0401:157). Same bug in the produits slice, not named in the review.
--    Was: statut, prix, prix_etat. It also rewrites statut_depuis, which drives the orange
--    ageing threshold of src/domain/prix.ts, and on the Nom validé branch it frees the
--    Réf. CBDOO the batch had claimed on public.ligne. Neither was in the inverse.
-- ---------------------------------------------------------------------------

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
  if app.role() <> 'Admin' and app.role() not in ('Gauthier', 'Karol', 'Lukasz') then
    raise exception 'Réservé à : Gauthier, Karol ou Lukasz';
  end if;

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
         statut_depuis = current_date,
         prix = case when v_avant = 'Photos OK' then null else prix end,
         prix_etat = case when v_avant = 'Photos OK' then 'à proposer' else prix_etat end,
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, current_date, current_time,
          'Fiche produit ' || coalesce(nullif(v_ligne.ref_cbdoo, ''), v_ligne.batch, v_ligne.ref_fournisseur),
          'Statut fiche produit corrigé', v_avant::text, p_cible::text, v_col, v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = current_date, raison = v_raison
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

-- ---------------------------------------------------------------------------
-- 8. k_corriger_prix_valides (0401:782). Columns were already complete. It closes the
--    prix_valides task and reopens Lukasz's prix_valider task, and neither was in the
--    inverse, so an undo left Lukasz with a task for a validation that had been restored.
--
--    k_corriger_prix_proposes (0401:630) needed nothing: one column in, one column out,
--    with its taches_rouvrir already recorded.
-- ---------------------------------------------------------------------------

create or replace function public.k_corriger_prix_valides(p_ligne_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ligne   public.ligne%rowtype;
  v_fiche   public.fiche_produit%rowtype;
  v_rouvrir jsonb;
  v_fermer  jsonb := '[]'::jsonb;
  v_valider_ouvert boolean;
begin
  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if app.role() <> 'Admin' and app.role() <> 'Lukasz' then
    raise exception 'Réservé à : Lukasz';
  end if;

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.prix_etat <> 'validé' or v_fiche.statut in ('En ligne', 'Terminé') then
    raise exception 'Correction impossible : validation déjà dépassée';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', t.type, 'ligne_id', p_ligne_id)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour, type from public.tache
           where ouverte and ligne_id = p_ligne_id and type = 'prix_valides') t;

  select exists (select 1 from public.tache where ouverte and ligne_id = p_ligne_id and type = 'prix_valider')
    into v_valider_ouvert;

  update public.fiche_produit
     set prix_etat = 'proposé', prix_valide_par = null, prix_date = null, version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (app.role()::text::public.acteur, current_date, current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_ligne.ref_fournisseur),
          'Validation des prix corrigée', 'validés', 'en attente', '88', v_ligne.cmd_id, p_ligne_id);

  update public.tache
     set ouverte = false, retiree_le = current_date, raison = 'Validation des prix corrigée'
   where ouverte and ligne_id = p_ligne_id and type = 'prix_valides';

  insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values ('Lukasz', 'Prix à valider ' || coalesce(v_ligne.ref_cbdoo, v_ligne.ref_fournisseur), 'prix_valider',
          v_ligne.cmd_id, p_ligne_id,
          jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
          current_date, current_time, true)
  on conflict do nothing;

  if not v_valider_ouvert then
    v_fermer := jsonb_build_array(jsonb_build_object('type', 'prix_valider', 'ligne_id', p_ligne_id));
  end if;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'k_corriger_prix_valides', 'fiche_produit', p_ligne_id::text, v_fiche.version,
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('prix_etat', 'validé', 'prix_valide_par', v_fiche.prix_valide_par,
                                       'prix_date', v_fiche.prix_date),
            'taches_fermer', v_fermer,
            'taches_rouvrir', v_rouvrir
          ));
end;
$$;
