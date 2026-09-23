-- 0708_pas_recu_et_scan.sql
-- Wave 8, fix lane D: the items the three wave 8 lanes left open.
--   docs/fix-laneA-wave8.md "Left undone" 1: public.c_pas_recu and public.f_ech_nombre.
--   docs/fix-laneB-wave8.md "Not done": m_corriger_dernier_oui, fermer_groupe's Non branch,
--     m_scan_local's category.
--   docs/fix-laneC-wave8.md "Not done": the 21 app.role_in(...) literals of the 0200 RPCs.
--
-- Every statement is idempotent (create or replace, or a guarded drop when a return type
-- changes), so the file re-applies cleanly against a live stack and replays from scratch.
-- Sections 3 to 6 copy the live definitions (pg_get_functiondef at the time of writing) and
-- change only what a `0708:` comment marks, for the reason 0707's header gives: 0701, 0702
-- and 0707 already re-authored several of these bodies.
--
-- Decision C2 (no role literal in a permission check) holds for everything below. The only
-- role literal left in a server side guard is still decision C1 (o_choisir, o_proposer).
--
-- Forward only: no existing migration is edited. Never an em dash.


-- ---------------------------------------------------------------------------
-- 1. c_pas_recu. Port of A.cPasRecu (mockup-v31-actions.js 582-588), step 35.
--
-- The button sits on screen C (renderCLignes, recap table) and on screen U (the
-- presence step), `qui: ['Lukasz']`. Setting `pret_a_produire` is the line's ruling, the
-- same column i_trancher writes under `peut_modifier('I')`, so the guard is the C edit
-- right (the screen the button lives on) and the I edit right (the ruling desk). Against
-- the seeded matrix that resolves to Lukasz and Admin, exactly the mockup's actor list.
--
-- Returns the order's status after the call, so the client can append the mockup's
-- ". Commande Clôturée" to its toast.
--
-- Retour: the action_log row is written before verifier_cloture runs. When the click
-- closes the order, verifier_cloture's own row (externe "la commande est clôturée
-- automatiquement") is then the caller's latest, and Retour refuses, which is right: the
-- closure has no reverse RPC (PLAN.md section 3). Otherwise Retour puts the line back to
-- "colis attendu" and reopens the absent task this call closed.
-- ---------------------------------------------------------------------------

create or replace function public.c_pas_recu(p_ligne_id uuid)
  returns text
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_avant   public.ligne;
  v_statut  text;
  v_rouvrir jsonb;
  r         record;
begin
  if not (app.peut_modifier('C') and app.peut_modifier('I')) then
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;

  select * into v_avant from public.ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable' using errcode = 'P0002'; end if;

  -- colisAttendu(l): presence 'absent' and no pret_a_produire yet (helpers 47).
  if v_avant.presence is distinct from 'absent' or v_avant.pret_a_produire is not null then
    raise exception 'Aucun colis attendu pour cette ligne' using errcode = '55000';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('pour', t.pour, 'type', 'absent', 'ligne_id', p_ligne_id)), '[]'::jsonb)
    into v_rouvrir
    from (select distinct pour from public.tache
           where ouverte and type = 'absent' and ligne_id = p_ligne_id) t;

  update public.ligne set pret_a_produire = 'Pas reçu', version = version + 1 where id = p_ligne_id;

  perform public.reception_jl('Commande ' || v_avant.cmd_id || ' · ligne ' || v_avant.ref_fournisseur,
    'Prêt à produire ?', '', 'Pas reçu', '35', null, v_avant.cmd_id, null, p_ligne_id);

  for r in
    select * from public.tache where ouverte and type = 'absent' and ligne_id = p_ligne_id
  loop
    update public.tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Pas reçu' where id = r.id;
    perform public.reception_jl('Mon poste de ' || r.pour::text, 'Tâche retirée : ' || r.titre,
      'ouverte', 'Pas reçu', '', 'Automatique', v_avant.cmd_id, null, p_ligne_id);
  end loop;

  perform public.reception_action_log('c_pas_recu', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id,
      'set', jsonb_build_object('pret_a_produire', null),
      'taches_rouvrir', v_rouvrir));

  perform public.verifier_cloture(v_avant.cmd_id);

  select statut::text into v_statut from public.commande where id = v_avant.cmd_id;
  return v_statut;
end;
$$;

revoke execute on function public.c_pas_recu(uuid) from public, anon;
grant execute on function public.c_pas_recu(uuid) to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 2. f_ech_nombre. Port of A.fEchNombre (mockup-v31-actions.js 429), step 32.
--
-- The "Nombre d'échantillons" input of a samples-only parcel (screen F, and U's photos_ech
-- step). Frozen once the sample photos are taken. ech_evaluer already reads ech_nombre;
-- until now nothing wrote it.
-- ---------------------------------------------------------------------------

create or replace function public.f_ech_nombre(p_reception_id text, p_nombre integer)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_avant public.reception;
begin
  if not app.peut_modifier('F') then
    raise exception 'Réservé à Réceptions (F)' using errcode = '42501';
  end if;

  select * into v_avant from public.reception where id = p_reception_id for update;
  if not found then raise exception 'Réception introuvable' using errcode = 'P0002'; end if;

  if v_avant.photos_echantillons is not null then
    raise exception 'Impossible : les photos des échantillons sont déjà prises' using errcode = '55000';
  end if;
  if p_nombre is null or p_nombre < 1 then
    raise exception 'Nombre d''échantillons invalide' using errcode = '22023';
  end if;
  if v_avant.ech_nombre is not distinct from p_nombre then return; end if;

  update public.reception set ech_nombre = p_nombre, version = version + 1 where id = p_reception_id;

  perform public.reception_jl('Réception ' || p_reception_id, 'Nombre d''échantillons',
    coalesce(v_avant.ech_nombre::text, ''), p_nombre::text, '32', null, null, p_reception_id);

  perform public.reception_action_log('f_ech_nombre', 'reception', p_reception_id, v_avant.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id,
      'set', jsonb_build_object('ech_nombre', v_avant.ech_nombre)));
end;
$$;

revoke execute on function public.f_ech_nombre(text, integer) from public, anon;
grant execute on function public.f_ech_nombre(text, integer) to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 3. m_corriger_dernier_oui. Brought to A.mCorrigerFin (mockup-v31-actions.js 273-275).
--
-- Was (0501, wrapped by 0702): undo the answer AND put the bag back to "En stock local",
-- journal "Corriger cette étape", and the screen toasted "Scan annulé". The mockup only
-- takes the answer back: the bag stays Vide, the Oui/Non question is asked again, journal
-- "Fin de sachet corrigée" (answer, "question posée de nouveau", col 102), toast
-- "Réponse annulée, réponds de nouveau". Putting the bag back is "Annuler le dernier
-- scan" (m_annuler_dernier, 0706), a separate button.
--
-- The bag's version is deliberately left alone: m_annuler_dernier compares it with the
-- version its scan left, and the mockup keeps "Annuler le dernier scan" active after a
-- correction (S.ui.mDernier is not cleared).
--
-- 0708 also restores `dernier_oui_le` to the previous Oui of the reference instead of
-- null (the mockup restores f.dernierOuiAvant). The sales sequence of that previous Oui
-- is not stored anywhere, so dernier_oui_seq is only reset when there is no previous Oui.
--
-- The wrapper now returns the question to ask again, in m_scan_vide's shape, so its return
-- type changes from void to jsonb: dropped and re-created, guarded on the old type.
-- ---------------------------------------------------------------------------

create or replace function public.m_corriger_dernier_oui_impl(p_sachet_id text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_fin public.fin_de_sachet%rowtype;
  v_dernier_scan uuid;
  v_oui_avant date;
begin
  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;

  select * into v_fin from public.fin_de_sachet where sachet_id = p_sachet_id order by created_at desc limit 1;
  if not found then raise exception 'Aucune réponse à corriger pour ce sachet' using errcode = 'P0002'; end if;

  -- "as long as nothing else has been scanned since": this must still be the most recent
  -- empty-bag answer overall (fin_de_sachet is the clock, see 0501).
  select id into v_dernier_scan from public.fin_de_sachet order by created_at desc limit 1;
  if v_dernier_scan is distinct from v_fin.id then
    raise exception 'Impossible : un autre sachet a été scanné depuis' using errcode = '55000';
  end if;

  perform 1 from public.sachet where id = p_sachet_id for update;

  if v_fin.reponse = 'Oui' then
    -- undo the group closure: reopen every bag this close touched, remove the exit
    -- movement, and take back what was weighed into the small bud / trim bags.
    update public.sachet set ferme_oui = null
     where ref_cbdoo = v_fin.ref_cbdoo and special is null and lieu = 'Vide' and ferme_oui = v_fin.date;

    delete from public.mouvement
     where sachet_id = p_sachet_id and type = 'sortie vide' and col = '102' and date = v_fin.date;

    if v_fin.small_g > 0 then
      update public.sachet set poids_g = greatest(0, poids_g - v_fin.small_g)
       where ref_cbdoo = v_fin.ref_cbdoo and special = 'smallbud';
      delete from public.mouvement
       where ref_cbdoo = v_fin.ref_cbdoo and special = true and type = 'entrée small bud' and date = v_fin.date;
    end if;
    if v_fin.trim_g > 0 then
      update public.sachet set poids_g = greatest(0, poids_g - v_fin.trim_g)
       where ref_cbdoo = v_fin.ref_cbdoo and special = 'trim';
      delete from public.mouvement
       where ref_cbdoo = v_fin.ref_cbdoo and special = true and type = 'entrée trim' and date = v_fin.date;
    end if;

    -- 0708: back to the previous Oui (mockup f.dernierOuiAvant), not to null.
    select max(f.date) into v_oui_avant
      from public.fin_de_sachet f
     where f.ref_cbdoo = v_fin.ref_cbdoo and f.reponse = 'Oui' and f.id <> v_fin.id;

    update public.reference
       set dernier_oui_le = v_oui_avant,
           dernier_oui_seq = case when v_oui_avant is null then 0 else dernier_oui_seq end,
           version = version + 1
     where ref_cbdoo = v_fin.ref_cbdoo;
  end if;

  -- 0708: the bag stays Vide (was: back to 'En stock local', vide_le null, version + 1).
  delete from public.fin_de_sachet where id = v_fin.id;

  -- 0708: the mockup's journal row (was 'Corriger cette étape', 'Fin de sachet : X', 'annulée').
  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Fin de sachet corrigée', v_fin.reponse, 'question posée de nouveau', '102');
end;
$$;

revoke all on function public.m_corriger_dernier_oui_impl(text) from public, anon, authenticated;

do $drop$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'm_corriger_dernier_oui'
                and p.prorettype = 'void'::regtype) then
    drop function public.m_corriger_dernier_oui(text);
  end if;
end;
$drop$;

create or replace function public.m_corriger_dernier_oui(p_sachet_id text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_sachet public.sachet%rowtype;
  v_groupe integer := 0;
begin
  perform public.m_corriger_dernier_oui_impl(p_sachet_id);
  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'm_corriger_dernier_oui', 'sachet', p_sachet_id,
          'une correction de fin de sachet ne se réannule pas');

  -- The question asked again (mockup: S.ui.mQuestion = {sachetId, ref, force, reponse: null},
  -- force when videsDepuisOui(ref) holds 4 bags or more).
  select * into v_sachet from public.sachet where id = p_sachet_id;
  if v_sachet.ref_cbdoo is not null then
    select count(*) into v_groupe
      from public.sachet s
     where s.ref_cbdoo = v_sachet.ref_cbdoo and s.special is null and s.lieu = 'Vide' and s.ferme_oui is null;
  end if;

  return jsonb_build_object(
    'refus', false, 'message', 'passé en Vide', 'question', true,
    'ref', v_sachet.ref_cbdoo, 'force', v_groupe >= 4, 'groupe', v_groupe);
end;
$$;

revoke execute on function public.m_corriger_dernier_oui(text) from public, anon;
grant execute on function public.m_corriger_dernier_oui(text) to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 4. app.fermer_groupe: the Non branch runs the fin-de-variété triggers too.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION app.fermer_groupe(p_sachet_id text, p_reponse text, p_small integer, p_trim integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_sachet    public.sachet%rowtype;
  v_ref       text;
  v_poids_groupe integer;
  v_vendu_depuis_oui integer;
  v_attendu   integer;
  v_ecart     integer;
  v_sortie    integer;
  v_dernier_oui_avant date;
  v_groupe_n  integer;
begin
  select * into v_sachet from public.sachet where id = p_sachet_id;
  v_ref := v_sachet.ref_cbdoo;

  if p_reponse = 'Non' then
    insert into public.fin_de_sachet (ref_cbdoo, batch, sachet_id, date, qui, reponse)
    values (v_ref, v_sachet.batch, p_sachet_id, app.aujourd_hui(), app.role(), 'Non');

    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
            'Sachet ' || p_sachet_id, 'Fin de sachet : Non', '', 'le fond passe dans le sachet suivant', '102');
    -- 0708: the mockup's finDeSachet runs alertesFinVariete(ref, sa) after a Non as well
    -- (actions 805), so a Non on the second-to-last bag raises the 2-bag alert. The
    -- mockup returns early when the bag has no Réf. CBDOO; so does this.
    if v_ref is not null then
      perform app.verifier_fin_variete(v_ref, v_sachet.batch);
    end if;
    return;
  end if;

  select coalesce(sum(s.poids_g), 0), count(*)
    into v_poids_groupe, v_groupe_n
    from public.sachet s
   where s.ref_cbdoo = v_ref and s.special is null and s.lieu = 'Vide' and s.ferme_oui is null;

  select r.dernier_oui_le into v_dernier_oui_avant from public.reference r where r.ref_cbdoo = v_ref;

  select coalesce(sum(v.grammes), 0) into v_vendu_depuis_oui
    from public.vente v
   where v.ref_cbdoo = v_ref and v.etat = 'enregistrée' and v.option_vente is null
     and (v_dernier_oui_avant is null or v.date > v_dernier_oui_avant);

  v_attendu := greatest(0, v_poids_groupe - v_vendu_depuis_oui);
  v_ecart := v_attendu - (p_small + p_trim);
  v_sortie := greatest(0, v_poids_groupe - p_small - p_trim);

  update public.sachet set ferme_oui = app.aujourd_hui()
   where ref_cbdoo = v_ref and special is null and lieu = 'Vide' and ferme_oui is null;

  update public.reference
     set dernier_oui_le = app.aujourd_hui(),
         dernier_oui_seq = (select count(*) from public.vente),
         version = version + 1
   where ref_cbdoo = v_ref;

  insert into public.mouvement (date, ref_cbdoo, batch, sachet_id, type, lieu, grammes, qui, col, commentaire)
  values (app.aujourd_hui(), v_ref, v_sachet.batch, p_sachet_id, 'sortie vide', 'local', v_sortie, app.role()::text::public.acteur, '102',
          'fin de groupe, ' || v_groupe_n || ' sachet(s), Oui');

  if p_small > 0 then
    perform app.deposer_special(v_ref, v_sachet.batch, 'smallbud', p_small);
  end if;
  if p_trim > 0 then
    perform app.deposer_special(v_ref, v_sachet.batch, 'trim', p_trim);
  end if;

  insert into public.fin_de_sachet (ref_cbdoo, batch, sachet_id, date, qui, reponse, small_g, trim_g, attendu_g, ecart_g, sachets)
  values (v_ref, v_sachet.batch, p_sachet_id, app.aujourd_hui(), app.role(), 'Oui', p_small, p_trim, v_attendu, v_ecart, v_groupe_n);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Fin de sachet : Oui', '',
          'small ' || p_small || ' g, trim ' || p_trim || ' g, attendu ' || v_attendu || ' g, écart ' || v_ecart || ' g', '105');

  if p_small > 0 and (select option_small_bud from public.reference where ref_cbdoo = v_ref) is null then
    update public.reference set option_small_bud = 'demandée', version = version + 1 where ref_cbdoo = v_ref;
    insert into public.tache (pour, titre, type, ref, lien, date, heure)
    values ('Lukasz', 'Créer l''option small bud sur ' || v_ref, 'option_sb', v_ref,
            jsonb_build_object('screen', 'L', 'arg', 'ref:' || v_ref), app.aujourd_hui(), (clock_timestamp())::time)
    on conflict do nothing;
    insert into public.notification (col, canal, mention, titre, lignes, pour, driver, tache_titre, tache_type)
    values ('105', '#stock', array['@Lukasz'], 'Option small bud à créer',
            array['Réf. CBDOO : ' || v_ref, 'Première small bud de fond de sachet pesée, la fiche produit n''a pas encore l''option small bud'],
            'Lukasz', 'log', 'Créer l''option small bud sur ' || v_ref, 'option_sb');
  end if;

  -- Steps 113/114: the two "fin de variété" triggers and rupture, evaluated right after
  -- the close, exactly where the mockup's alertesFinVariete(ref, sa) runs.
  perform app.verifier_fin_variete(v_ref, v_sachet.batch);
end;
$function$
;


-- ---------------------------------------------------------------------------
-- 5. m_scan_local: the local maximum reads the category of dernierBatchRef(ref).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.m_scan_local(p_sachet_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_sachet   public.sachet%rowtype;
  v_ref      public.reference%rowtype;
  v_emplacement text;
  v_plafond  integer;
  v_categorie text;
  v_local_g  integer;
  v_avertissement text;
begin
  select * into v_sachet from public.sachet where id = p_sachet_id for update;
  if not found then raise exception 'Sachet introuvable' using errcode = 'P0002'; end if;

  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;

  if v_sachet.lieu = 'Vide' then
    return jsonb_build_object('refus', true, 'message', 'Sachet vide : refusé');
  end if;
  if v_sachet.lieu = 'En stock local' then
    return jsonb_build_object('refus', true, 'message', 'déjà au local');
  end if;

  select * into v_ref from public.reference where ref_cbdoo = v_sachet.ref_cbdoo for update;
  if not found then
    insert into public.reference (ref_cbdoo) values (v_sachet.ref_cbdoo) returning * into v_ref;
  end if;
  v_emplacement := v_ref.emplacement;

  update public.sachet
     set lieu = 'En stock local',
         emplacement = v_emplacement,
         version = version + 1
   where id = p_sachet_id;

  insert into public.mouvement (date, ref_cbdoo, batch, sachet_id, type, lieu, grammes, qui, col)
  values (app.aujourd_hui(), v_sachet.ref_cbdoo, v_sachet.batch, p_sachet_id, 'sortie box', 'box', v_sachet.poids_g, app.role()::text::public.acteur, '95');
  insert into public.mouvement (date, ref_cbdoo, batch, sachet_id, type, lieu, grammes, qui, col)
  values (app.aujourd_hui(), v_sachet.ref_cbdoo, v_sachet.batch, p_sachet_id, 'entrée local', 'local', v_sachet.poids_g, app.role()::text::public.acteur, '95');

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Scan au local : Au box vers En stock local',
          'Au box', 'En stock local' || coalesce(' · ' || v_emplacement, ''), '95');

  -- A batch newly scanned local clears the reorder and "derniers sachets" flags: fresh
  -- stock arrived, mirrors A.mScan lines 761-762 of mockup-v31-actions.js.
  if v_ref.a_recommander_le is not null then
    update public.reference set a_recommander_le = null, version = version + 1 where ref_cbdoo = v_sachet.ref_cbdoo;
    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
            'Stock ' || v_sachet.ref_cbdoo, 'Retirée de la liste à recommander', '', 'nouveau Batch scanné au local', '108');
    update public.tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Nouveau Batch scanné'
     where ouverte and ref = v_sachet.ref_cbdoo and type = 'recommander';
  end if;

  if v_ref.derniers_sachets_le is not null then
    update public.reference set derniers_sachets_le = null, version = version + 1 where ref_cbdoo = v_sachet.ref_cbdoo;
    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
            'Stock ' || v_sachet.ref_cbdoo, 'Bandeau derniers sachets retiré', '', 'nouveau lot', '113');
  end if;

  -- Step 116: this reference was cut from the site and a fresh lot just landed local.
  if v_ref.coupee_le is not null and v_ref.remise_en_ligne_le is null then
    insert into public.tache (pour, titre, type, ref, lien, date, heure)
    values ('Karol', 'Remettre ' || v_sachet.ref_cbdoo || ' en ligne', 'remettre', v_sachet.ref_cbdoo,
            jsonb_build_object('screen', 'L', 'arg', 'ref:' || v_sachet.ref_cbdoo), app.aujourd_hui(), (clock_timestamp())::time)
    on conflict do nothing;
    insert into public.notification (col, canal, mention, titre, lignes, pour, driver, tache_titre, tache_type)
    values ('116', '#stock', array['@Karol'], 'Retour en stock',
            array['Réf. CBDOO : ' || v_sachet.ref_cbdoo, 'Nouveau lot : Batch ' || coalesce(v_sachet.batch, ''), 'Karol, remets la variété en ligne'],
            'Karol', 'log', 'Remettre ' || v_sachet.ref_cbdoo || ' en ligne', 'remettre');
  end if;

  select coalesce(local_g, 0) into v_local_g from app.stock_ref(v_sachet.ref_cbdoo);
  -- 0708: categorieRef(ref) reads dernierBatchRef(ref) (helpers 97-98): the reference's
  -- lines with a batch, newest by etiquettes_imprimees, else date_creation_ligne. Same
  -- ordering and tie-break as app.verifier_fin_variete since 0706.
  select categorie into v_categorie
    from public.ligne
   where ref_cbdoo = v_sachet.ref_cbdoo and batch is not null
   order by coalesce(etiquettes_imprimees, date_creation_ligne) desc nulls last, created_at desc
   limit 1;
  v_plafond := app.plein_sachet(coalesce(v_categorie, 'Cher')) * 2; -- MAX_LOCAL is exactly 2 full bags at every tier
  if v_local_g > v_plafond then
    v_avertissement := 'plus de sachets au local que le maximum (' || v_plafond || ' g)';
  end if;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'm_scan_local', 'sachet', p_sachet_id, v_sachet.version,
          jsonb_build_object('table', 'sachet', 'id', p_sachet_id,
            'set', jsonb_build_object('lieu', 'Au box', 'emplacement', v_sachet.emplacement)));

  return jsonb_build_object('refus', false, 'message', 'passé En stock local', 'avertissement', v_avertissement, 'emplacement', v_emplacement);
end;
$function$
;


-- ---------------------------------------------------------------------------
-- 6. Decision C2 on the 0200 RPCs: the 21 app.role_in(...) literals become matrix reads,
--    with the technique 0707 section 1 used for screen K. Each narrowing is either dropped,
--    when the screen right the guard already asserts resolves to exactly the same set, or
--    replaced by a second screen that does:
--
--    guard was                                   now                                  resolves to
--    peut_modifier('C') and role_in('Lukasz')    peut_modifier('C') and               Lukasz, Admin
--      b1_creer_impl, b2_fournisseur,              peut_modifier('B')
--      b3_valider_lignes, c_corriger_fournisseur,
--      c_corriger_lignes, c_annuler, c_debloquer
--    peut_modifier('C') and role_in(Lukasz,      peut_modifier('C')                   Lukasz, Karol, Admin
--      Karol) in either order: c_avoir, c_cocher,
--      c_corriger_expedition, c_corriger_paiement,
--      c_corriger_verif, c_date_facture_manuelle,
--      c_expedier, c_facture, c_payer, c_signaler,
--      c_verifie
--    peut_modifier('C') and role_in(Lukasz,      peut_modifier('C')                   Lukasz, Karol, Admin
--      Karol, LUMECAV): c_ligne_corriger           (LUMECAV holds C = voir, so the
--                                                  literal never widened anything)
--    peut_modifier('D') and role_in('Lukasz')    peut_modifier('D')                   Lukasz, Admin
--      d_creer_fournisseur, d_modifier_fournisseur
--
--    Why B: screen B (Nouvelle commande) is the ordering desk, held by Lukasz alone. The
--    seven Lukasz-only RPCs are the order's creation (steps 1 to 6 and their corrections)
--    and the two owner decisions on it (cancel, unblock). Error messages are unchanged.
--    Against the seeded matrix every allow set is identical to the literal's.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.b1_creer_impl(p_mode text, p_devis_fichier text, p_facture_fichier text, p_fournisseur_lu text, p_montant numeric, p_iban_lu text, p_date_facture date, p_illisible boolean, p_lignes jsonb, p_aujourdhui date)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_id           text;
  v_fournisseur_id text;
  v_ligne        jsonb;
  v_qualif       record;
begin
  if not app.peut_modifier('C') or not app.peut_modifier('B') then  -- 0708: was role_in('Lukasz')
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  if p_mode not in ('Devis', 'Facture') then
    raise exception 'Mode invalide';
  end if;

  v_id := app.next_cmd_id(p_aujourdhui);

  if not p_illisible then
    select id into v_fournisseur_id from public.fournisseur where nom = p_fournisseur_lu limit 1;
  end if;

  insert into public.commande (
    id, date_creation, cree_par, mode, statut,
    fournisseur_id, fournisseur_lu, fournisseur_valide, lignes_validees, illisible,
    montant, iban_lu, devis_fichier, facture_fichier, date_facture,
    facture_presente, cases, comparaisons, probleme,
    double_check, version
  ) values (
    v_id, p_aujourdhui, app.role(), p_mode, 'Devis reçu',
    v_fournisseur_id, case when p_illisible then '' else p_fournisseur_lu end, false, false, coalesce(p_illisible, false),
    p_montant, case when p_illisible then '' else p_iban_lu end,
    case when p_mode = 'Facture' then null else p_devis_fichier end,
    case when p_mode = 'Facture' then p_facture_fichier else null end,
    case when p_mode = 'Facture' then p_date_facture else null end,
    case when p_mode = 'Facture' then 'Oui' else null end,
    '{}'::jsonb, null, null,
    case when p_mode = 'Facture' then 'sans devis' else null end, 0
  );

  for v_ligne in select * from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb))
  loop
    select * into v_qualif
      from app.qualifier_ligne(v_fournisseur_id, v_ligne ->> 'ref_fournisseur', null);

    insert into public.ligne (
      cmd_id, ref_fournisseur, quantite_kg, prix_achat_g, categorie, type_produit, nouveau,
      facture_presente, trouve, version
    ) values (
      v_id,
      coalesce(v_ligne ->> 'ref_fournisseur', ''),
      nullif(v_ligne ->> 'quantite_kg', '')::numeric,
      nullif(v_ligne ->> 'prix_achat_g', '')::numeric,
      'Cher', v_qualif.type_produit, v_qualif.nouveau,
      case when p_mode = 'Facture' then 'Oui' else null end,
      v_qualif.trouve, 0
    );
  end loop;

  perform app.jl(
    'Commande ' || v_id,
    'Commande créée' || case when p_mode = 'Facture' then ' avec la facture, sans devis' else '' end,
    '', 'Statut commande = Devis reçu',
    case when p_mode = 'Facture' then '4' else '3' end,
    p_aujourdhui, app.role()::text::public.acteur, v_id
  );

  if p_illisible then
    perform app.jl('Commande ' || v_id, 'Lecture IA : lecture impossible', '', '', '3', p_aujourdhui, 'Automatique'::public.acteur, v_id);
  else
    perform app.jl(
      'Commande ' || v_id,
      'Lecture IA du ' || case when p_mode = 'Facture' then 'fichier facture' else 'devis' end
        || ' : fournisseur ' || case when v_fournisseur_id is not null then 'trouvé' else 'pas trouvé (' || coalesce(p_fournisseur_lu, '') || ')' end
        || ', Montant = ' || coalesce(p_montant::text, ''),
      '', '', case when p_mode = 'Facture' then '4' else '3' end,
      p_aujourdhui, 'Automatique'::public.acteur, v_id
    );
  end if;

  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.b2_fournisseur(p_cmd_id text, p_fournisseur_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande;
  v_version integer;
  v_avant text;
  v_avant_nom text;
  v_nom text;
  v_ligne record;
  v_qualif record;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') or not app.peut_modifier('B') then  -- 0708: was role_in('Lukasz')
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  if p_fournisseur_id is null then
    raise exception 'Fournisseur obligatoire';
  end if;

  select statut, version, fournisseur_id into v_statut, v_version, v_avant
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' then
    raise exception 'Actif seulement si Statut commande = Devis reçu';
  end if;

  select nom into v_avant_nom from public.fournisseur where id = v_avant;
  select nom into v_nom from public.fournisseur where id = p_fournisseur_id;
  if v_nom is null then raise exception 'Fournisseur introuvable'; end if;

  update public.commande
     set fournisseur_id = p_fournisseur_id, fournisseur_valide = true, version = version + 1
   where id = p_cmd_id;

  perform app.jl(
    'Commande ' || p_cmd_id, 'Fournisseur validé',
    coalesce(v_avant_nom, '(aucun)'), v_nom, '5', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id
  );

  if v_avant is distinct from p_fournisseur_id then
    for v_ligne in select id, ref_fournisseur from public.ligne where cmd_id = p_cmd_id loop
      select * into v_qualif from app.qualifier_ligne(p_fournisseur_id, v_ligne.ref_fournisseur, p_cmd_id);
      update public.ligne
         set categorie = 'Cher', type_produit = v_qualif.type_produit, nouveau = v_qualif.nouveau,
             trouve = v_qualif.trouve, version = version + 1
       where id = v_ligne.id;
    end loop;
  end if;

  perform app.tracer(
    'b2_fournisseur', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id,
      'set', jsonb_build_object('fournisseur_id', v_avant, 'fournisseur_valide', false))
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.b3_valider_lignes(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande;
  v_version integer;
  v_fournisseur_id text;
  v_fournisseur_lu text;
  v_iban_lu text;
  v_iban_ref text;
  v_nom text;
  v_prix jsonb := '[]'::jsonb;
  v_ligne record;
  v_dernier record;
  v_res text;
  v_resume text[] := '{}';
  v_slack_lignes text[] := '{}';
  v_fournisseur_res text;
  v_iban_res text;
  v_illisible boolean;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') or not app.peut_modifier('B') then  -- 0708: was role_in('Lukasz')
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;

  select statut, version, fournisseur_id, fournisseur_lu, iban_lu, illisible
    into v_statut, v_version, v_fournisseur_id, v_fournisseur_lu, v_iban_lu, v_illisible
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' then raise exception 'Actif seulement sur Devis reçu'; end if;

  select nom, iban into v_nom, v_iban_ref from public.fournisseur where id = v_fournisseur_id;

  for v_ligne in select id, ref_fournisseur, quantite_kg, prix_achat_g from public.ligne where cmd_id = p_cmd_id loop
    select * into v_dernier from app.dernier_achat(v_fournisseur_id, v_ligne.ref_fournisseur, p_cmd_id);
    v_res := case
      when v_dernier.batch is null then 'jamais acheté'
      else (
        select case when exists (
          select 1 from public.ligne l2
            join public.commande c2 on c2.id = l2.cmd_id
           where c2.fournisseur_id = v_fournisseur_id and l2.ref_fournisseur = v_ligne.ref_fournisseur
             and l2.batch = v_dernier.batch and l2.prix_achat_g = v_ligne.prix_achat_g
        ) then 'OK' else 'écart' end
      )
    end;
    v_prix := v_prix || jsonb_build_object(
      'ligne_id', v_ligne.id, 'ref', v_ligne.ref_fournisseur,
      'prix', v_ligne.prix_achat_g, 'res', v_res
    );
    v_resume := v_resume || (v_ligne.ref_fournisseur || ' : ' || v_res);
    v_slack_lignes := v_slack_lignes || ('  ' || v_ligne.ref_fournisseur || ' · ' || coalesce(v_ligne.quantite_kg::text, '') || ' kg · ' || coalesce(v_ligne.prix_achat_g::text, '') || ' €/g');
  end loop;

  v_fournisseur_res := case
    when v_illisible then 'à définir'
    when v_nom is not null and v_fournisseur_lu = v_nom then 'OK'
    else 'écart'
  end;
  v_iban_res := case
    when v_illisible then 'à définir'
    when v_iban_ref is not null and v_iban_lu = v_iban_ref then 'OK'
    else 'écart'
  end;

  update public.commande
     set lignes_validees = true,
         comparaisons = jsonb_build_object(
           'prix', v_prix,
           'fournisseur', jsonb_build_object('lu', v_fournisseur_lu, 'fiche', coalesce(v_nom, ''), 'res', v_fournisseur_res),
           'iban', jsonb_build_object('lu', v_iban_lu, 'ref', coalesce(v_iban_ref, ''), 'res', v_iban_res)
         ),
         version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Lignes produits validées', '', array_to_string(v_resume, ' ; '), '6', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, '3 comparaisons calculées', '',
    'prix : ' || array_to_string(v_resume, ', ') || ' · fournisseur : ' || v_fournisseur_res || ' · IBAN : ' || v_iban_res,
    '8', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);

  perform app.notifier(
    '7', '#achats', array['@Karol'], 'Nouvelle commande à vérifier', v_slack_lignes,
    'Karol', null, 'Commande ' || p_cmd_id || ' à vérifier', 'a_verifier',
    p_cmd_id, null, null, null, jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
  );

  perform app.tracer('b3_valider_lignes', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('lignes_validees', false, 'comparaisons', null),
      'taches_fermer', jsonb_build_array(jsonb_build_object('type', 'a_verifier', 'cmd_id', p_cmd_id))),
    'un message Slack est parti'
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.c_annuler(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_statut public.statut_commande; v_version integer; r record;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') or not app.peut_modifier('B') then  -- 0708: was role_in('Lukasz')
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  select statut, version into v_statut, v_version from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut not in ('Devis reçu', 'Vérifié') then raise exception 'Annulation impossible après Payé'; end if;

  update public.commande set statut = 'Annulée', annulee_le = p_aujourdhui, version = version + 1 where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Statut commande', v_statut::text, 'Annulée', '10', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  for r in select id, pour, titre from public.tache where ouverte and cmd_id = p_cmd_id loop
    update public.tache set ouverte = false, retiree_le = p_aujourdhui, raison = 'Commande annulée' where id = r.id;
    perform app.jl('Mon poste de ' || r.pour::text, 'Tâche retirée', r.titre, 'commande annulée', '10', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);
  end loop;

  perform app.notifier(
    '10', '#achats', array['@Karol'], 'Commande annulée', array['Annulée par ' || app.role()::text || ' le ' || p_aujourdhui::text],
    'Karol', null, 'Commande annulée ' || p_cmd_id, 'annulee', p_cmd_id, null, null, null,
    jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
  );

  perform app.tracer('c_annuler', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('statut', v_statut, 'annulee_le', null)),
    'un message Slack est parti'
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.c_avoir(p_cmd_id text, p_fichier text, p_montant numeric, p_motif text, p_date date, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer; v_montant numeric; v_avoir_id uuid; v_net_avant numeric; v_net_apres numeric;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol') dropped, C alone is exact
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_fichier is null or btrim(p_fichier) = '' or p_montant is null then
    raise exception 'Fichier et montant obligatoires';
  end if;
  if p_motif not in ('écart facture', 'litige', 'retour fournisseur', 'autre') then
    raise exception 'Motif inconnu';
  end if;

  select statut, version, montant into v_statut, v_version, v_montant from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut not in ('Payé', 'Expédié', 'Réception en cours', 'Clôturée') then
    raise exception 'Actif dès Statut commande = Payé';
  end if;

  select coalesce(v_montant, 0) - coalesce(sum(montant), 0) into v_net_avant from public.avoir where cmd_id = p_cmd_id;

  insert into public.avoir (cmd_id, fichier, montant, motif, date, ajoute_par)
  values (p_cmd_id, p_fichier, p_montant, p_motif, coalesce(p_date, p_aujourdhui), app.role())
  returning id into v_avoir_id;

  v_net_apres := v_net_avant - p_montant;

  perform app.jl('Commande ' || p_cmd_id, 'Avoir (fichier) ajouté', '', p_fichier || ', ' || p_montant::text || ', ' || p_motif, '23', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, 'Montant net recalculé', v_net_avant::text, v_net_apres::text, '23', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);

  perform app.notifier(
    '23', '#achats', '{}'::text[], 'Avoir reçu',
    array['Avoir : ' || p_montant::text || ', motif : ' || p_motif, 'Montant net : ' || v_net_apres::text],
    null, null, null, null, p_cmd_id, null, null, null, jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
  );

  perform app.tracer('c_avoir', 'avoir', v_avoir_id::text, 0,
    jsonb_build_object('table', 'avoir', 'id', v_avoir_id::text, 'delete', true),
    'un message Slack est parti'
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.c_cocher(p_cmd_id text, p_cle text, p_val boolean, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer; v_lignes_validees boolean; v_probleme jsonb;
  v_label text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol') dropped, C alone is exact
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_cle not in ('prix', 'tva', 'fournisseur', 'iban') then raise exception 'Case inconnue'; end if;

  select statut, version, lignes_validees, probleme into v_statut, v_version, v_lignes_validees, v_probleme
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' or not v_lignes_validees or coalesce((v_probleme ->> 'enCours')::boolean, false) then
    raise exception 'Case non modifiable dans cet état';
  end if;

  v_label := case p_cle when 'prix' then 'Prix d''achat / g' when 'tva' then 'TVA' when 'fournisseur' then 'Fournisseur' else 'IBAN' end;

  update public.commande
     set cases = jsonb_set(cases, array[p_cle], jsonb_build_object('coche', p_val, 'qui', app.role(), 'quand', p_aujourdhui)),
         version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Case ' || v_label || ' ' || case when p_val then 'cochée' else 'décochée' end,
    case when p_val then 'non' else 'oui' end, case when p_val then 'oui' else 'non' end, '8', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  perform app.tracer('c_cocher', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('cases', jsonb_set('{}'::jsonb, array[p_cle], jsonb_build_object('coche', not p_val)))));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.c_corriger_expedition(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_c public.commande%rowtype;
  v_rouvrir jsonb;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Karol', 'Lukasz') dropped, C alone is exact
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
$function$
;

CREATE OR REPLACE FUNCTION public.c_corriger_fournisseur(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer; v_nom text; v_fid text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') or not app.peut_modifier('B') then  -- 0708: was role_in('Lukasz')
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  select statut, version, fournisseur_id into v_statut, v_version, v_fid
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' then raise exception 'Corrigible seulement sur Devis reçu'; end if;

  select nom into v_nom from public.fournisseur where id = v_fid;

  update public.commande set fournisseur_valide = false, version = version + 1 where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Fournisseur validé corrigé', coalesce(v_nom, ''), 'à choisir de nouveau', '5', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.tracer('c_corriger_fournisseur', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('fournisseur_valide', true)));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.c_corriger_lignes(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_statut public.statut_commande; v_version integer;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') or not app.peut_modifier('B') then  -- 0708: was role_in('Lukasz')
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  select statut, version into v_statut, v_version from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' then raise exception 'Corrigible seulement sur Devis reçu'; end if;

  update public.commande set lignes_validees = false, version = version + 1 where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Lignes validées corrigé', 'validées', 'à valider de nouveau', '6', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.tracer('c_corriger_lignes', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('lignes_validees', true)));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.c_corriger_paiement(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_c public.commande%rowtype;
  v_aussi jsonb;
  v_rouvrir jsonb;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Karol', 'Lukasz') dropped, C alone is exact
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
$function$
;

CREATE OR REPLACE FUNCTION public.c_corriger_verif(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande;
  v_version integer;
  v_verifie_le date;
  v_verifie_par public.role_app;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Karol', 'Lukasz') dropped, C alone is exact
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
$function$
;

CREATE OR REPLACE FUNCTION public.c_date_facture_manuelle(p_cmd_id text, p_date date, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_version integer; v_double_check text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol') dropped, C alone is exact
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_date is null then raise exception 'Date obligatoire'; end if;

  select version, double_check into v_version, v_double_check from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_double_check <> 'illisible' then raise exception 'Saisie manuelle réservée à une facture illisible'; end if;

  update public.commande set date_facture = p_date, version = version + 1 where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Date facture saisie à la main', '', p_date::text, '21', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.tracer('c_date_facture_manuelle', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('date_facture', null)));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.c_debloquer(p_cmd_id text, p_corrige text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_statut public.statut_commande; v_version integer; v_probleme jsonb;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') or not app.peut_modifier('B') then  -- 0708: was role_in('Lukasz')
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  select statut, version, probleme into v_statut, v_version, v_probleme from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if not coalesce((v_probleme ->> 'enCours')::boolean, false) then raise exception 'Actif seulement si un problème est signalé'; end if;

  update public.commande
     set probleme = v_probleme || jsonb_build_object('enCours', false, 'resolu', p_aujourdhui, 'corrige', coalesce(p_corrige, '')),
         cases = '{}'::jsonb,
         version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Problème résolu (Débloquer)', 'en cours', 'résolu le ' || p_aujourdhui::text, '10', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, '4 cases décochées', '', '', '10', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);
  perform app.fermer_taches(p_cmd_id, array['probleme'], 'Débloquer', p_aujourdhui);

  perform app.notifier(
    '10', '#achats', array['@Karol'], 'Commande à re-vérifier',
    array['Ce qui a été corrigé : ' || coalesce(nullif(p_corrige, ''), '(vide)')],
    'Karol', null, 'Commande ' || p_cmd_id || ' à re-vérifier', 'a_reverifier', p_cmd_id, null, null, null,
    jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
  );

  perform app.tracer('c_debloquer', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('probleme', v_probleme)),
    'un message Slack est parti'
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.c_expedier(p_cmd_id text, p_tracking text, p_tracking_capture text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer;
  v_fournisseur_nom text; v_livraison date;
  v_lignes text[] := '{}'; v_ligne record;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol') dropped, C alone is exact
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  select statut, version, livraison_attendue into v_statut, v_version, v_livraison from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Payé' then raise exception 'Actif seulement si Statut commande = Payé'; end if;

  select f.nom into v_fournisseur_nom from public.commande c join public.fournisseur f on f.id = c.fournisseur_id where c.id = p_cmd_id;

  update public.commande
     set statut = 'Expédié', expedie_le = p_aujourdhui, expedie_par = app.role(),
         tracking = coalesce(p_tracking, tracking), tracking_capture = coalesce(p_tracking_capture, tracking_capture),
         version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Statut commande', 'Payé', 'Expédié', '18', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  for v_ligne in select ref_fournisseur, quantite_kg from public.ligne where cmd_id = p_cmd_id loop
    v_lignes := v_lignes || ('  ' || v_ligne.ref_fournisseur || ' · ' || coalesce(v_ligne.quantite_kg::text, '') || ' kg');
  end loop;

  perform app.notifier(
    '18', '#reception', array['@LUMECAV'], 'Colis en route',
    array['Fournisseur : ' || coalesce(v_fournisseur_nom, ''), 'Livraison attendue : ' || coalesce(v_livraison::text, '')] || v_lignes,
    null, null, null, null, p_cmd_id, null, null, null, null, p_aujourdhui
  );

  perform app.tracer('c_expedier', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('statut', 'Payé', 'expedie_le', null, 'expedie_par', null)),
    'un message Slack est parti'
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.c_facture(p_cmd_id text, p_variante text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer; v_mode text; v_fournisseur_nom text;
  v_nom_fichier text; v_ancien text;
  v_ligne record; v_i integer := 0;
  v_ecart_trouve boolean := false;
  v_double_check text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol') dropped, C alone is exact
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_variante not in ('conforme', 'ecart', 'illisible') then raise exception 'Variante inconnue'; end if;

  select statut, version, mode, facture_fichier into v_statut, v_version, v_mode, v_ancien from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut not in ('Payé', 'Expédié', 'Réception en cours', 'Clôturée') then
    raise exception 'Actif dès Statut commande = Payé, jusqu''à Clôturée';
  end if;

  select f.nom into v_fournisseur_nom from public.commande c join public.fournisseur f on f.id = c.fournisseur_id where c.id = p_cmd_id;
  v_nom_fichier := case p_variante
    when 'conforme' then 'Facture_' || regexp_replace(coalesce(v_fournisseur_nom, ''), '\s+', '', 'g') || '.pdf'
    when 'ecart'    then 'Facture_' || regexp_replace(coalesce(v_fournisseur_nom, ''), '\s+', '', 'g') || '_ecart.pdf'
    else 'facture_floue.jpg'
  end;

  update public.commande set facture_fichier = v_nom_fichier, version = version + 1 where id = p_cmd_id;

  if v_mode <> 'Facture' then
    update public.ligne set facture_presente = 'Oui', version = version + 1 where cmd_id = p_cmd_id;
  end if;

  perform app.jl('Commande ' || p_cmd_id, case when v_ancien is not null then 'Facture (fichier) remplacée' else 'Facture (fichier) uploadée, Facture présente = Oui' end,
    coalesce(v_ancien, ''), v_nom_fichier, '20', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.fermer_taches(p_cmd_id, array['facture_manquante'], 'Facture uploadée', p_aujourdhui);

  if p_variante = 'illisible' then
    update public.commande set double_check = 'illisible', date_facture = null, version = version + 1 where id = p_cmd_id;
    update public.ligne set double_check = null, version = version + 1 where cmd_id = p_cmd_id;
    perform app.jl('Commande ' || p_cmd_id, 'Lecture IA de la facture : lecture impossible', '', '', '21', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);
    perform app.tracer('c_facture', 'commande', p_cmd_id, v_version,
      jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('facture_fichier', v_ancien, 'double_check', null, 'date_facture', null)));
    return;
  end if;

  update public.commande set date_facture = p_aujourdhui, version = version + 1 where id = p_cmd_id;

  for v_ligne in select id, ref_fournisseur, quantite_kg, prix_achat_g from public.ligne where cmd_id = p_cmd_id order by id loop
    if p_variante = 'ecart' and v_i = 0 then
      v_double_check := jsonb_build_object(
        'champ', 'Quantité commandée (kg)', 'devis', v_ligne.quantite_kg, 'facture', v_ligne.quantite_kg - 0.5
      )::text;
      update public.ligne set double_check = v_double_check, version = version + 1 where id = v_ligne.id;
      v_ecart_trouve := true;

      perform app.notifier(
        '22', '#achats', array['@Karol', '@Lukasz'], 'Écart facture / devis',
        array['Ligne : ' || v_ligne.ref_fournisseur],
        'Karol', 'Lukasz', 'Écart facture ' || coalesce(v_fournisseur_nom, ''), 'ecart', p_cmd_id, v_ligne.id, null, null,
        jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
      );
    elsif p_variante = 'ecart' and v_i = 1 then
      v_double_check := jsonb_build_object(
        'champ', 'Prix d''achat / g', 'devis', v_ligne.prix_achat_g, 'facture', v_ligne.prix_achat_g + 0.02
      )::text;
      update public.ligne set double_check = v_double_check, version = version + 1 where id = v_ligne.id;
      v_ecart_trouve := true;

      perform app.notifier(
        '22', '#achats', array['@Karol', '@Lukasz'], 'Écart facture / devis',
        array['Ligne : ' || v_ligne.ref_fournisseur],
        'Karol', 'Lukasz', 'Écart facture ' || coalesce(v_fournisseur_nom, ''), 'ecart', p_cmd_id, v_ligne.id, null, null,
        jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
      );
    else
      update public.ligne set double_check = 'OK', version = version + 1 where id = v_ligne.id;
    end if;

    v_i := v_i + 1;
  end loop;

  update public.commande set double_check = case when v_ecart_trouve then 'écart' else 'OK' end, version = version + 1 where id = p_cmd_id;
  perform app.jl('Commande ' || p_cmd_id, 'Lecture IA : Date facture, double check facture / devis', '', p_aujourdhui::text, '21', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);

  if not v_ecart_trouve then
    perform app.fermer_taches(p_cmd_id, array['ecart'], 'Facture sans écart re-uploadée', p_aujourdhui);
  end if;

  perform app.tracer('c_facture', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('facture_fichier', v_ancien, 'double_check', null, 'date_facture', null)),
    case when v_ecart_trouve then 'un message Slack est parti' else null end
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.c_ligne_corriger(p_ligne_id uuid, p_champ text, p_valeur text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_cmd_id text; v_statut public.statut_commande; v_ref text; v_avant text; v_version integer;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol', 'LUMECAV') dropped, C alone is exact
    raise exception 'Réservé à Lukasz, Karol ou LUMECAV' using errcode = '42501';
  end if;
  if p_champ not in ('batch', 'ref_cbdoo') then raise exception 'Champ inconnu'; end if;

  select l.cmd_id, l.ref_fournisseur, l.version into v_cmd_id, v_ref, v_version from public.ligne l where l.id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  select statut into v_statut from public.commande where id = v_cmd_id;
  if v_statut not in ('Payé', 'Expédié') then raise exception 'Corrigible seulement sur Payé ou Expédié'; end if;

  if p_champ = 'batch' then
    select batch into v_avant from public.ligne where id = p_ligne_id;
    update public.ligne set batch = p_valeur, version = version + 1 where id = p_ligne_id;
  else
    select ref_cbdoo into v_avant from public.ligne where id = p_ligne_id;
    update public.ligne set ref_cbdoo = p_valeur, version = version + 1 where id = p_ligne_id;
  end if;

  perform app.jl('Commande ' || v_cmd_id || ' · ligne ' || v_ref, case when p_champ = 'batch' then 'Batch corrigé' else 'Réf. CBDOO corrigé' end,
    coalesce(v_avant, ''), coalesce(p_valeur, ''), '16', p_aujourdhui, app.role()::text::public.acteur, v_cmd_id, null, p_ligne_id);

  perform app.tracer('c_ligne_corriger', 'ligne', p_ligne_id::text, v_version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id::text, 'set', jsonb_build_object(p_champ, v_avant)));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.c_payer(p_cmd_id text, p_date_paiement date, p_preuve_virement text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer; v_mode text;
  v_livraison date;
  v_ligne record;
  v_gen_batch text;
  v_gen_ref_cbdoo text;
  v_dernier_batch text;
  v_dernier_ref_cbdoo text;
  v_m text[];
  v_base text;
  v_lettres text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol') dropped, C alone is exact
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_preuve_virement is null or btrim(p_preuve_virement) = '' then
    raise exception 'Actif seulement si la Preuve de virement est chargée';
  end if;

  select statut, version, mode into v_statut, v_version, v_mode from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Vérifié' then raise exception 'Actif seulement si Statut commande = Vérifié'; end if;

  v_livraison := p_date_paiement + 7;

  update public.commande
     set date_paiement = p_date_paiement, paye_par = app.role(), preuve_virement = p_preuve_virement,
         statut = 'Payé', livraison_attendue = v_livraison, version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Marquer comme payé : Date paiement, Preuve de virement', '', p_date_paiement::text || ', ' || p_preuve_virement, '13', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, 'Statut commande', 'Vérifié', 'Payé', '13', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.jl('Commande ' || p_cmd_id, 'Livraison attendue = Date paiement + 7 jours', '', v_livraison::text, '14', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id);

  for v_ligne in select id, ref_fournisseur, nouveau, cmd_id from public.ligne where cmd_id = p_cmd_id loop
    v_dernier_batch := null;
    v_dernier_ref_cbdoo := null;

    if v_ligne.nouveau = 'oui' then
      v_gen_batch := app.next_batch();
      v_gen_ref_cbdoo := 'Nom à proposer';
    else
      select d.batch, d.ref_cbdoo into v_dernier_batch, v_dernier_ref_cbdoo from app.dernier_achat(
        (select fournisseur_id from public.commande where id = p_cmd_id), v_ligne.ref_fournisseur, p_cmd_id
      ) d;
      if v_dernier_batch is null then
        v_gen_batch := app.next_batch();
        v_gen_ref_cbdoo := 'Nom à proposer';
      else
        -- batchSuivant(): same numeric base, letter suffix bumped one step
        -- ("142" -> "142A", "137B" -> "137C"). Mirrors src/screens/commandes/regles.ts.
        v_m := regexp_match(v_dernier_batch, '^(\d+)([A-Z]*)$');
        if v_m is null then
          v_base := v_dernier_batch;
          v_lettres := '';
        else
          v_base := v_m[1];
          v_lettres := coalesce(v_m[2], '');
        end if;
        if v_lettres = '' then
          v_gen_batch := v_base || 'A';
        else
          v_gen_batch := v_base || left(v_lettres, length(v_lettres) - 1)
                        || chr(ascii(right(v_lettres, 1)) + 1);
        end if;
        v_gen_ref_cbdoo := v_dernier_ref_cbdoo;
      end if;
    end if;

    update public.ligne
       set date_creation_ligne = p_aujourdhui,
           facture_presente = case when v_mode <> 'Facture' then 'Non' else facture_presente end,
           batch = v_gen_batch, ref_cbdoo = v_gen_ref_cbdoo,
           version = version + 1
     where id = v_ligne.id;

    perform app.jl('Commande ' || p_cmd_id || ' · ligne ' || v_ligne.ref_fournisseur, 'Batch et Réf. CBDOO générés', '', v_gen_batch || ' / ' || v_gen_ref_cbdoo, '16', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id, null, v_ligne.id);
    perform app.jl('Commande ' || p_cmd_id || ' · ligne ' || v_ligne.ref_fournisseur, 'Date création ligne, Facture présente', '', p_aujourdhui::text, '14', p_aujourdhui, 'Automatique'::public.acteur, p_cmd_id, null, v_ligne.id);
  end loop;

  perform app.tracer('c_payer', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id,
      'set', jsonb_build_object('statut', 'Vérifié', 'date_paiement', null, 'paye_par', null, 'preuve_virement', null, 'livraison_attendue', null),
      'aussi', jsonb_build_array(jsonb_build_object('table', 'ligne', 'where', jsonb_build_object('cmd_id', p_cmd_id),
        'set', jsonb_build_object('date_creation_ligne', null, 'facture_presente', null))))
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.c_signaler(p_cmd_id text, p_case_en_cause text, p_commentaire text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_statut public.statut_commande; v_version integer; v_lignes_validees boolean; v_probleme jsonb;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol') dropped, C alone is exact
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;
  if p_commentaire is null or btrim(p_commentaire) = '' then raise exception 'Commentaire obligatoire'; end if;

  select statut, version, lignes_validees, probleme into v_statut, v_version, v_lignes_validees, v_probleme
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' or not v_lignes_validees or coalesce((v_probleme ->> 'enCours')::boolean, false) then
    raise exception 'Signalement impossible dans cet état';
  end if;

  update public.commande
     set probleme = jsonb_build_object(
           'enCours', true, 'caseEnCause', p_case_en_cause, 'commentaire', p_commentaire,
           'date', p_aujourdhui, 'par', app.role(), 'resolu', null, 'corrige', ''
         ),
         version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Problème signalé', '', 'case ' || p_case_en_cause || ' : ' || p_commentaire, '9', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);

  perform app.notifier(
    '10', '#achats', array['@Lukasz'], 'Problème sur une commande',
    array['Case en cause : ' || p_case_en_cause, 'Commentaire de ' || app.role()::text || ' : ' || p_commentaire],
    'Lukasz', null, 'Problème sur ' || p_cmd_id, 'probleme', p_cmd_id, null, null, null,
    jsonb_build_object('screen', 'C', 'arg', p_cmd_id), p_aujourdhui
  );

  perform app.tracer('c_signaler', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('probleme', v_probleme)),
    'un message Slack est parti'
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.c_verifie(p_cmd_id text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_statut public.statut_commande; v_version integer; v_cases jsonb; v_lignes_validees boolean; v_probleme jsonb;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('C') then  -- 0708: role_in('Lukasz', 'Karol') dropped, C alone is exact
    raise exception 'Réservé à Lukasz ou Karol' using errcode = '42501';
  end if;

  select statut, version, cases, lignes_validees, probleme into v_statut, v_version, v_cases, v_lignes_validees, v_probleme
    from public.commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if v_statut <> 'Devis reçu' then raise exception 'Actif seulement sur Devis reçu'; end if;
  if not v_lignes_validees then raise exception 'Lignes pas encore validées'; end if;
  if coalesce((v_probleme ->> 'enCours')::boolean, false) then raise exception 'Désactivé jusqu''à Débloquer'; end if;
  if not (
    coalesce((v_cases -> 'prix' ->> 'coche')::boolean, false) and
    coalesce((v_cases -> 'tva' ->> 'coche')::boolean, false) and
    coalesce((v_cases -> 'fournisseur' ->> 'coche')::boolean, false) and
    coalesce((v_cases -> 'iban' ->> 'coche')::boolean, false)
  ) then
    raise exception 'Actif seulement si les 4 cases sont cochées';
  end if;

  update public.commande
     set statut = 'Vérifié', verifie_le = p_aujourdhui, verifie_par = app.role(), version = version + 1
   where id = p_cmd_id;

  perform app.jl('Commande ' || p_cmd_id, 'Statut commande', 'Devis reçu', 'Vérifié', '9', p_aujourdhui, app.role()::text::public.acteur, p_cmd_id);
  perform app.fermer_taches(p_cmd_id, array['a_verifier', 'a_reverifier'], 'Passer en Vérifié', p_aujourdhui);

  perform app.tracer('c_verifie', 'commande', p_cmd_id, v_version,
    jsonb_build_object('table', 'commande', 'id', p_cmd_id, 'set', jsonb_build_object('statut', 'Devis reçu', 'verifie_le', null, 'verifie_par', null)));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.d_creer_fournisseur(p_nom text, p_iban text, p_tel text, p_commentaire text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_id text;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('D') then  -- 0708: role_in('Lukasz') dropped, D alone is exact
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;
  if p_nom is null or btrim(p_nom) = '' or p_iban is null or btrim(p_iban) = '' then
    raise exception 'Nom et IBAN de référence obligatoires';
  end if;

  v_id := app.next_fournisseur_id();
  insert into public.fournisseur (id, nom, iban, tel, commentaire, expediteurs)
  values (v_id, p_nom, p_iban, p_tel, p_commentaire, '{}');

  perform app.jl('Fournisseur ' || p_nom, 'Fiche fournisseur créée', '', p_nom || ', IBAN ' || p_iban, '5', p_aujourdhui, app.role()::text::public.acteur);

  perform app.tracer('d_creer_fournisseur', 'fournisseur', v_id, 0,
    jsonb_build_object('table', 'fournisseur', 'id', v_id, 'delete', true));

  return v_id;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.d_modifier_fournisseur(p_id text, p_nom text, p_iban text, p_tel text, p_commentaire text, p_aujourdhui date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare v_avant public.fournisseur%rowtype; v_inverse jsonb := '{}'::jsonb; v_change boolean := false;
begin
  -- 0707: the business date is the server's. p_aujourdhui stays accepted so existing
  -- callers keep working, and is overwritten before anything reads it.
  p_aujourdhui := app.aujourd_hui();
  if not app.peut_modifier('D') then  -- 0708: role_in('Lukasz') dropped, D alone is exact
    raise exception 'Réservé à Lukasz' using errcode = '42501';
  end if;

  select * into v_avant from public.fournisseur where id = p_id for update;
  if not found then raise exception 'Fournisseur introuvable'; end if;

  if p_nom is distinct from v_avant.nom then
    perform app.jl('Fournisseur ' || v_avant.nom, 'Nom modifié', v_avant.nom, p_nom, '10', p_aujourdhui, app.role()::text::public.acteur);
    v_inverse := v_inverse || jsonb_build_object('nom', v_avant.nom); v_change := true;
  end if;
  if p_iban is distinct from v_avant.iban then
    perform app.jl('Fournisseur ' || v_avant.nom, 'IBAN de référence modifié', coalesce(v_avant.iban, ''), coalesce(p_iban, ''), '10', p_aujourdhui, app.role()::text::public.acteur);
    v_inverse := v_inverse || jsonb_build_object('iban', v_avant.iban); v_change := true;
  end if;
  if p_tel is distinct from v_avant.tel then
    perform app.jl('Fournisseur ' || v_avant.nom, 'Téléphone WhatsApp modifié', coalesce(v_avant.tel, ''), coalesce(p_tel, ''), '10', p_aujourdhui, app.role()::text::public.acteur);
    v_inverse := v_inverse || jsonb_build_object('tel', v_avant.tel); v_change := true;
  end if;
  if p_commentaire is distinct from v_avant.commentaire then
    perform app.jl('Fournisseur ' || v_avant.nom, 'Commentaire modifié', coalesce(v_avant.commentaire, ''), coalesce(p_commentaire, ''), '10', p_aujourdhui, app.role()::text::public.acteur);
    v_inverse := v_inverse || jsonb_build_object('commentaire', v_avant.commentaire); v_change := true;
  end if;

  update public.fournisseur set nom = p_nom, iban = p_iban, tel = p_tel, commentaire = p_commentaire where id = p_id;

  if v_change then
    perform app.tracer('d_modifier_fournisseur', 'fournisseur', p_id, 0,
      jsonb_build_object('table', 'fournisseur', 'id', p_id, 'set', v_inverse));
  end if;
end;
$function$
;


-- ---------------------------------------------------------------------------
-- 7. Proof, in the migration itself.
-- ---------------------------------------------------------------------------

do $verif$
declare
  v_reste int;
begin
  -- No role literal left in the 0200 guards.
  select count(*) into v_reste
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.prokind = 'f'
     and p.prosrc like '%app.role_in(''%';
  if v_reste > 0 then
    raise exception '% fonction(s) de public testent encore un nom de rôle littéral', v_reste;
  end if;

  -- 0707 NEW-10 still holds with the functions this file created or re-created.
  select count(*) into v_reste
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.prokind = 'f'
     and has_function_privilege('anon', p.oid, 'execute')
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');
  if v_reste > 0 then
    raise exception '% fonction(s) de public encore exécutable(s) par anon', v_reste;
  end if;

  -- 0704 still holds: every function pins its search_path.
  select count(*) into v_reste
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'app')
     and p.prokind = 'f'
     and not exists (
       select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c
        where c in ('search_path=public, pg_catalog', 'search_path=app, pg_catalog')
     );
  if v_reste > 0 then
    raise exception '% fonction(s) sans search_path épinglé', v_reste;
  end if;

  if not has_function_privilege('authenticated', 'public.c_pas_recu(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.f_ech_nombre(text, integer)', 'execute')
     or not has_function_privilege('authenticated', 'public.m_corriger_dernier_oui(text)', 'execute') then
    raise exception 'une RPC de 0708 n''est pas exécutable par authenticated';
  end if;
end;
$verif$;
