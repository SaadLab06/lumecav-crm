-- Reception and quality control RPCs, spec steps 26 to 80 (screens E, F, G, H, I, J, O).
-- PLAN.md section 3: every RPC runs in one transaction, in this order:
--   1. select ... for update the aggregate row, read version
--   2. assert the guard, including app.peut_modifier(...) for the owning screen
--   3. write the fields
--   4. version = version + 1
--   5. insert journal rows with col set to the spec step number
--   6. insert notification rows, and tache rows with insert ... on conflict do nothing
--   7. insert one action_log row carrying the inverse patch, and externe when the action
--      queued a notification or created printed labels
--
-- Never an em dash. PLAN.md decision C2: no role literal in a permission check, with the
-- single documented exception of o_choisir/o_proposer below (decision C1).

-- ============================================================================
-- Helpers local to this migration
-- ============================================================================

-- REC-YYYY-NNN, one counter per calendar year, allocated atomically.
create table if not exists reception_seq (
  annee int primary key,
  n int not null default 0
);

create or replace function public.reception_next_id() returns text
language plpgsql as $$
declare
  v_annee int := extract(year from app.aujourd_hui());
  v_n int;
begin
  insert into reception_seq (annee, n) values (v_annee, 1)
  on conflict (annee) do update set n = reception_seq.n + 1
  returning n into v_n;
  return 'REC-' || v_annee || '-' || lpad(v_n::text, 3, '0');
end;
$$;

-- One journal row. `p_qui` null means "the connected person", cast from app.role().
create or replace function public.reception_jl(
  p_objet text, p_quoi text, p_ancienne text, p_nouvelle text, p_col text,
  p_qui acteur default null, p_cmd_id text default null,
  p_reception_id text default null, p_ligne_id uuid default null
) returns void language sql as $$
  insert into journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, reception_id, ligne_id)
  values (
    coalesce(p_qui, app.role()::text::acteur), app.aujourd_hui(), current_time,
    p_objet, p_quoi, p_ancienne, p_nouvelle, p_col, p_cmd_id, p_reception_id, p_ligne_id
  );
$$;

-- One action_log row for the calling user, carrying the inverse patch. `p_externe` is the
-- reason string when the action queued a notification or printed labels, null otherwise.
create or replace function public.reception_action_log(
  p_action text, p_scope_type text, p_scope_id text, p_scope_version int,
  p_inverse jsonb, p_externe text default null
) returns void language sql as $$
  insert into action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (auth.uid(), app.role(), p_action, p_scope_type, p_scope_id, p_scope_version, p_inverse, p_externe);
$$;

-- ============================================================================
-- E / F, steps 26 to 32 : parcel intake, before it is linked to an order
-- ============================================================================

-- Step 26. "+ Réception". Creates the reception shell and opens its own Parcours.
create or replace function public.f_nouvelle() returns text
language plpgsql security definer set search_path = public as $$
declare
  v_id text;
begin
  if not app.peut_modifier('F') then
    raise exception 'Pas les droits pour créer une réception';
  end if;

  v_id := reception_next_id();
  insert into reception (id, date_reception, cree_par, colis_abime, echantillons, version)
  values (v_id, app.aujourd_hui(), app.role(), false, false, 0);

  perform reception_jl('Réception ' || v_id, 'Réception créée', '', 'Date réception ' || to_char(app.aujourd_hui(), 'DD/MM/YYYY'), '26', null, null, v_id);
  perform reception_action_log('f_nouvelle', 'reception', v_id, 0, jsonb_build_object('table', 'reception', 'id', v_id, 'delete', true));

  return v_id;
end;
$$;

-- Step 27. Mandatory shipping label photo, plus the step 29 AI read of Expéditeur,
-- Transporteur and the Fournisseur match. `p_lecture` is 'ok' or 'illisible', resolved
-- client side by the AI adapter fixture before this call, since src/domain stays free of
-- both react and supabase-js and cannot itself decide which fixture matched.
create or replace function public.f_photo_etiquette(
  p_reception_id text, p_photo text, p_lecture text,
  p_expediteur text default null, p_transporteur text default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_avant reception;
  v_fournisseur_id text;
begin
  select * into v_avant from reception where id = p_reception_id for update;
  if not found then raise exception 'Réception introuvable'; end if;
  if not app.peut_modifier('F') then raise exception 'Pas les droits sur la fiche colis'; end if;
  if v_avant.cmd_id is not null or v_avant.echantillons then
    raise exception 'Réception déjà reliée ou marquée Échantillons';
  end if;

  if p_lecture = 'illisible' then
    update reception set
      photo_etiquette = p_photo, lecture = to_jsonb('illisible'::text), expediteur = null, transporteur = null,
      fournisseur_id = null, version = version + 1
    where id = p_reception_id;
    perform reception_jl('Réception ' || p_reception_id,
      case when v_avant.photo_etiquette is null then 'Photo étiquette d''expédition prise' else 'Photo étiquette d''expédition reprise' end,
      coalesce(v_avant.photo_etiquette, ''), p_photo, '27', null, null, p_reception_id);
    perform reception_jl('Réception ' || p_reception_id, 'Lecture IA de l''étiquette : illisible', '', 'fournisseur inconnu', '29', 'Automatique', null, p_reception_id);
  else
    select id into v_fournisseur_id from fournisseur where p_expediteur = any(expediteurs) limit 1;
    update reception set
      photo_etiquette = p_photo, lecture = to_jsonb('ok'::text), expediteur = p_expediteur, transporteur = p_transporteur,
      fournisseur_id = v_fournisseur_id, version = version + 1
    where id = p_reception_id;
    perform reception_jl('Réception ' || p_reception_id,
      case when v_avant.photo_etiquette is null then 'Photo étiquette d''expédition prise' else 'Photo étiquette d''expédition reprise' end,
      coalesce(v_avant.photo_etiquette, ''), p_photo, '27', null, null, p_reception_id);
    perform reception_jl('Réception ' || p_reception_id, 'Lecture IA de l''étiquette : Expéditeur, Transporteur', '',
      p_expediteur || ' · ' || coalesce(p_transporteur, '') || ' · ' || coalesce((select nom from fournisseur where id = v_fournisseur_id), 'fournisseur inconnu'),
      '29', 'Automatique', null, p_reception_id);
  end if;

  perform reception_action_log('f_photo_etiquette', 'reception', p_reception_id, v_avant.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id, 'set', jsonb_build_object(
      'photo_etiquette', v_avant.photo_etiquette, 'lecture', v_avant.lecture, 'expediteur', v_avant.expediteur,
      'transporteur', v_avant.transporteur, 'fournisseur_id', v_avant.fournisseur_id)));
end;
$$;

-- Step 28. Colis abîmé, with its mandatory carton photo when checked.
create or replace function public.f_colis_abime(p_reception_id text, p_abime boolean, p_photo_carton text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_avant reception;
begin
  select * into v_avant from reception where id = p_reception_id for update;
  if not found then raise exception 'Réception introuvable'; end if;
  if not app.peut_modifier('F') then raise exception 'Pas les droits sur la fiche colis'; end if;
  if v_avant.cmd_id is not null or v_avant.echantillons then
    raise exception 'Réception déjà reliée ou marquée Échantillons';
  end if;
  if p_abime and p_photo_carton is null then
    raise exception 'Photo du carton obligatoire';
  end if;

  update reception set
    colis_abime = p_abime,
    photo_carton = case when p_abime then p_photo_carton else null end,
    version = version + 1
  where id = p_reception_id;

  perform reception_jl('Réception ' || p_reception_id, 'Colis abîmé',
    case when v_avant.colis_abime then 'oui' else 'non' end,
    case when p_abime then 'oui' else 'non' end, '28', null, null, p_reception_id);
  if p_abime then
    perform reception_jl('Réception ' || p_reception_id, 'Photo du carton prise', '', p_photo_carton, '28', null, null, p_reception_id);
  end if;

  perform reception_action_log('f_colis_abime', 'reception', p_reception_id, v_avant.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id, 'set',
      jsonb_build_object('colis_abime', v_avant.colis_abime, 'photo_carton', v_avant.photo_carton)));
end;
$$;

-- Step 33. Opening video, mandatory before Relier or Aucune commande. Reachable from the
-- fiche colis (F, before linking) and from the order's own Parcours (G, after linking).
create or replace function public.f_video(p_reception_id text, p_demarrer boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_avant reception;
  v_fichier text;
begin
  select * into v_avant from reception where id = p_reception_id for update;
  if not found then raise exception 'Réception introuvable'; end if;
  if not (app.peut_modifier('F') or app.peut_modifier('G')) then
    raise exception 'Pas les droits pour la vidéo d''ouverture';
  end if;
  if v_avant.video is not null then raise exception 'Vidéo déjà enregistrée'; end if;

  if p_demarrer then
    if v_avant.enregistrement is not null then raise exception 'Enregistrement déjà en cours'; end if;
    if v_avant.cmd_id is not null then
      if (select statut from commande where id = v_avant.cmd_id) <> 'Réception en cours' then
        raise exception 'Actif tant que Statut commande = Réception en cours';
      end if;
    end if;
    update reception set enregistrement = jsonb_build_object('depuis', now()), version = version + 1
    where id = p_reception_id;
  else
    if v_avant.enregistrement is null then raise exception 'Aucun enregistrement en cours'; end if;
    v_fichier := 'video_' || p_reception_id || '.mp4';
    update reception set video = v_fichier, enregistrement = null, version = version + 1
    where id = p_reception_id;
    perform reception_jl('Réception ' || p_reception_id, 'Vidéo d''ouverture enregistrée', '', v_fichier, '33', null, null, p_reception_id);
    if v_avant.cmd_id is not null then
      perform reception_jl('Commande ' || v_avant.cmd_id, 'Vidéo d''ouverture enregistrée (' || p_reception_id || ')', '', v_fichier, '33', 'Automatique', v_avant.cmd_id);
    end if;
  end if;

  perform reception_action_log('f_video', 'reception', p_reception_id, v_avant.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id, 'set',
      jsonb_build_object('video', v_avant.video, 'enregistrement', v_avant.enregistrement)));
end;
$$;

-- Step 32. No matching order: mark Échantillons and take the samples photo.
create or replace function public.f_aucune_commande(p_reception_id text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant reception;
begin
  select * into v_avant from reception where id = p_reception_id for update;
  if not found then raise exception 'Réception introuvable'; end if;
  if not (app.peut_modifier('E') or app.peut_modifier('F')) then raise exception 'Pas les droits'; end if;
  if v_avant.cmd_id is not null or v_avant.echantillons then raise exception 'Déjà reliée ou déjà Échantillons'; end if;
  if v_avant.video is null then raise exception 'Vidéo d''ouverture d''abord'; end if;

  update reception set echantillons = true, version = version + 1 where id = p_reception_id;

  perform reception_jl('Réception ' || p_reception_id, 'Aucune commande : réception marquée Échantillons', '', 'Échantillons', '32', null, null, p_reception_id);
  perform reception_action_log('f_aucune_commande', 'reception', p_reception_id, v_avant.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id, 'set', jsonb_build_object('echantillons', false)));
end;
$$;

-- Correction for f_aucune_commande, as long as the samples photo has not been taken yet.
create or replace function public.f_aucune_commande_corriger(p_reception_id text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant reception;
begin
  select * into v_avant from reception where id = p_reception_id for update;
  if not found then raise exception 'Réception introuvable'; end if;
  if not (app.peut_modifier('E') or app.peut_modifier('F')) then raise exception 'Pas les droits'; end if;
  if not v_avant.echantillons or v_avant.photos_echantillons is not null then
    raise exception 'Rien à corriger';
  end if;

  update reception set echantillons = false, version = version + 1 where id = p_reception_id;
  perform reception_jl('Réception ' || p_reception_id, 'Aucune commande corrigé', 'Échantillons', 'à relier', '32', null, null, p_reception_id);
  perform reception_action_log('f_aucune_commande_corriger', 'reception', p_reception_id, v_avant.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id, 'set', jsonb_build_object('echantillons', true)));
end;
$$;

-- Step 32 (no-order path). Samples photo for a sample-only parcel: creates LUMECAV's own
-- step 79 task directly, since this package has no order and no step 37 to fire it later.
create or replace function public.f_photos_ech(p_reception_id text, p_photo text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant reception;
  v_fournisseur text;
  v_notif_id uuid;
begin
  select * into v_avant from reception where id = p_reception_id for update;
  if not found then raise exception 'Réception introuvable'; end if;
  if not app.peut_modifier('F') then raise exception 'Pas les droits'; end if;
  if not v_avant.echantillons then raise exception 'Réception pas marquée Échantillons'; end if;

  update reception set photos_echantillons = p_photo, version = version + 1 where id = p_reception_id;
  perform reception_jl('Réception ' || p_reception_id, 'Photos échantillons prises', '', p_photo, '32', null, null, p_reception_id);

  insert into tache (id, pour, titre, type, reception_id, lien, date, heure, ouverte)
  values (gen_random_uuid(), 'LUMECAV', 'Évaluer les échantillons · ' || p_reception_id, 'ech_eval', p_reception_id,
    jsonb_build_object('route', '/parcours', 'params', jsonb_build_object('id', p_reception_id)), app.aujourd_hui(), current_time, true)
  on conflict do nothing;

  select nom into v_fournisseur from fournisseur where id = v_avant.fournisseur_id;
  insert into notification (id, col, canal, mention, titre, lignes, reception_id, pour, tache_titre, tache_type, driver)
  values (gen_random_uuid(), '32', '#reception', array['@Lukasz'], 'Colis sans commande (échantillons)',
    array['N° réception : ' || p_reception_id,
      'Expéditeur : ' || coalesce(v_avant.expediteur, '(non lu)') || ', Fournisseur : ' || coalesce(v_fournisseur, 'inconnu'),
      'Date réception : ' || to_char(v_avant.date_reception, 'DD/MM/YYYY'),
      'Photos échantillons : ' || p_photo],
    p_reception_id, 'Lukasz', 'Colis sans commande (échantillons) ' || coalesce(v_fournisseur || ' · ', '') || p_reception_id, 'ech_sans_cmd', 'log')
  returning id into v_notif_id;

  insert into tache (id, pour, titre, type, reception_id, lien, date, heure, ouverte)
  values (gen_random_uuid(), 'Lukasz', 'Colis sans commande (échantillons) ' || coalesce(v_fournisseur || ' · ', '') || p_reception_id, 'ech_sans_cmd', p_reception_id,
    jsonb_build_object('route', '/receptions', 'params', jsonb_build_object('recId', p_reception_id)), app.aujourd_hui(), current_time, true)
  on conflict do nothing;

  perform reception_action_log('f_photos_ech', 'reception', p_reception_id, v_avant.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id, 'set', jsonb_build_object('photos_echantillons', null)),
    'un message Slack est parti');
end;
$$;

-- Step 31. Relier à la commande. Requires the photo étiquette, the damaged-carton photo if
-- damaged, and the video (mandatory before either Relier or Aucune commande, per the 21/09
-- rule). Writes N° commande and Transporteur onto the reception, moves the order to
-- Réception en cours, clears the "Colis en route" task, reopens any "colis attendu" lines,
-- and fires the step 31 informational Slack (no task) when the order has a new product.
create or replace function public.relier(p_reception_id text, p_cmd_id text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_r reception;
  v_c commande;
  v_avant_statut statut_commande;
  v_fournisseur fournisseur;
  v_nouveaux text;
  v_ligne_id uuid;
  v_ref text;
begin
  select * into v_r from reception where id = p_reception_id for update;
  if not found then raise exception 'Réception introuvable'; end if;
  select * into v_c from commande where id = p_cmd_id for update;
  if not found then raise exception 'Commande introuvable'; end if;
  if not app.peut_modifier('E') then raise exception 'Pas les droits pour relier'; end if;
  if v_r.cmd_id is not null or v_r.echantillons then raise exception 'Réception déjà reliée ou Échantillons'; end if;
  if v_r.video is null then raise exception 'Vidéo d''ouverture d''abord'; end if;
  if v_c.statut not in ('Payé', 'Expédié', 'Réception en cours') then
    raise exception 'Commande pas au bon statut pour recevoir un colis';
  end if;

  update reception set cmd_id = p_cmd_id, fournisseur_id = v_c.fournisseur_id, version = version + 1
  where id = p_reception_id;

  perform reception_jl('Réception ' || p_reception_id, 'Reliée à la commande', '',
    p_cmd_id || case when v_r.transporteur is not null then ' · Transporteur ' || v_r.transporteur else '' end,
    '31', null, p_cmd_id, p_reception_id);

  select * into v_fournisseur from fournisseur where id = v_c.fournisseur_id;
  if v_fournisseur.id is not null and v_r.expediteur is not null and not (v_r.expediteur = any(v_fournisseur.expediteurs)) then
    update fournisseur set expediteurs = expediteurs || v_r.expediteur where id = v_fournisseur.id;
    perform reception_jl('Fournisseur ' || v_fournisseur.nom, 'Expéditeur ajouté à la fiche', '', v_r.expediteur, '29', 'Automatique');
  end if;

  v_avant_statut := v_c.statut;
  if v_avant_statut <> 'Réception en cours' then
    update commande set statut = 'Réception en cours', version = version + 1,
      date_reception = coalesce(date_reception, v_r.date_reception)
    where id = p_cmd_id;
    perform reception_jl('Commande ' || p_cmd_id, 'Statut commande', v_avant_statut::text, 'Réception en cours', '31', 'Automatique', p_cmd_id);
  end if;

  -- Lines waiting for a further parcel ("colis attendu") get their présence reopened.
  for v_ligne_id, v_ref in select id, ref_fournisseur from ligne where cmd_id = p_cmd_id and presence = 'absent' and pret_a_produire is null loop
    update ligne set presence = null, version = version + 1 where id = v_ligne_id;
    perform reception_jl('Commande ' || p_cmd_id || ' · ligne ' || v_ref, 'Ligne colis attendu : à cocher de nouveau', 'colis attendu', '', '31', 'Automatique', p_cmd_id, null, v_ligne_id);
  end loop;

  update tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Réception reliée'
  where ouverte and cmd_id = p_cmd_id and type = 'colis';

  select string_agg(ref_fournisseur || ' · ' || coalesce(batch, ''), chr(10))
    into v_nouveaux from ligne where cmd_id = p_cmd_id and nouveau = 'oui' and pret_a_produire is null;
  if v_nouveaux is not null and v_avant_statut <> 'Réception en cours' then
    insert into notification (id, col, canal, mention, titre, lignes, cmd_id, driver)
    values (gen_random_uuid(), '31', '#reception', array['@Lukasz'], 'Nouveau produit reçu',
      array['N° commande : ' || p_cmd_id, 'N° réception : ' || p_reception_id, 'Fournisseur : ' || coalesce(v_fournisseur.nom, ''), 'Lignes : ' || v_nouveaux],
      p_cmd_id, 'log');
    -- No `pour`: information only, no task (the 21/09 rule).
  end if;

  perform reception_action_log('relier', 'reception', p_reception_id, v_r.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id, 'set', jsonb_build_object('cmd_id', null)));
end;
$$;

-- Correctable only before the samples question is answered and before any line has been
-- processed, per the card text at step 31.
create or replace function public.relier_corriger(p_reception_id text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_r reception;
  v_c commande;
  v_avant_statut statut_commande;
  v_autres int;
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

  update reception set cmd_id = null, version = version + 1 where id = p_reception_id;

  v_avant_statut := v_c.statut;
  if v_autres = 0 then
    update commande set statut = case when v_c.expedie_le is not null then 'Expédié' else 'Payé' end,
      date_reception = null, version = version + 1
    where id = v_c.id;
    perform reception_jl('Commande ' || v_c.id, 'Statut commande', v_avant_statut::text,
      case when v_c.expedie_le is not null then 'Expédié' else 'Payé' end, '31', 'Automatique', v_c.id);
  end if;

  perform reception_jl('Réception ' || p_reception_id, 'Relier corrigé (réception détachée de la commande)', v_c.id, '', '31', null, v_c.id, p_reception_id);

  update tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Relier corrigé'
  where ouverte and cmd_id = v_c.id and type = 'nouveau_recu';

  perform reception_action_log('relier_corriger', 'reception', p_reception_id, v_r.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id, 'set', jsonb_build_object('cmd_id', v_r.cmd_id)));
end;
$$;

-- ============================================================================
-- G, steps 33 to 39 : samples in the parcel, présence, analyse
-- ============================================================================

-- Step 37. Échantillons dans le colis ? then, once oui, the count and the samples photo.
create or replace function public.g_ech(p_reception_id text, p_oui boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant reception;
begin
  select * into v_avant from reception where id = p_reception_id for update;
  if not found then raise exception 'Réception introuvable'; end if;
  if v_avant.cmd_id is null then raise exception 'Réception pas reliée'; end if;
  if not app.peut_modifier('G') then raise exception 'Pas les droits sur la réception de commande'; end if;
  if v_avant.ech_colis is not null and (v_avant.ech_colis ->> 'oui')::boolean = p_oui then return; end if;

  update reception set ech_colis = jsonb_build_object('oui', p_oui, 'nombre', null, 'photo', null), version = version + 1
  where id = p_reception_id;

  perform reception_jl('Commande ' || v_avant.cmd_id, 'Échantillons dans le colis (' || p_reception_id || ')', '',
    case when p_oui then 'oui' else 'non' end, '37', null, v_avant.cmd_id, p_reception_id);

  perform reception_action_log('g_ech', 'reception', p_reception_id, v_avant.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id, 'set', jsonb_build_object('ech_colis', v_avant.ech_colis)));
end;
$$;

create or replace function public.g_ech_nombre(p_reception_id text, p_nombre int) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant reception;
begin
  select * into v_avant from reception where id = p_reception_id for update;
  if not found or v_avant.ech_colis is null then raise exception 'Échantillons pas encore répondu'; end if;
  if not app.peut_modifier('G') then raise exception 'Pas les droits'; end if;

  update reception set ech_colis = jsonb_set(ech_colis, '{nombre}', to_jsonb(p_nombre)), version = version + 1
  where id = p_reception_id;

  perform reception_jl('Commande ' || v_avant.cmd_id, 'Nombre d''échantillons (' || p_reception_id || ')',
    coalesce(v_avant.ech_colis ->> 'nombre', ''), p_nombre::text, '37', null, v_avant.cmd_id, p_reception_id);
  perform reception_action_log('g_ech_nombre', 'reception', p_reception_id, v_avant.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id, 'set', jsonb_build_object('ech_colis', v_avant.ech_colis)));
end;
$$;

-- The samples photo inside an order's own parcel: fires the Lukasz Slack/task pair and,
-- unlike the mockup, also creates LUMECAV's step 79 task right here rather than waiting.
create or replace function public.g_ech_photo(p_reception_id text, p_photo text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant reception;
  v_fournisseur text;
begin
  select * into v_avant from reception where id = p_reception_id for update;
  if not found then raise exception 'Réception introuvable'; end if;
  if v_avant.ech_colis is null or not (v_avant.ech_colis ->> 'oui')::boolean then raise exception 'Échantillons pas oui'; end if;
  if coalesce((v_avant.ech_colis ->> 'nombre')::int, 0) <= 0 then raise exception 'Nombre d''échantillons obligatoire'; end if;
  if v_avant.ech_colis ->> 'photo' is not null then raise exception 'Photo déjà prise'; end if;
  if not app.peut_modifier('G') then raise exception 'Pas les droits'; end if;

  update reception set ech_colis = jsonb_set(ech_colis, '{photo}', to_jsonb(p_photo)), version = version + 1
  where id = p_reception_id;

  perform reception_jl('Commande ' || v_avant.cmd_id, 'Photos échantillons prises (' || p_reception_id || ')', '', p_photo, '37', null, v_avant.cmd_id, p_reception_id);

  select fournNom.nom into v_fournisseur from fournisseur fournNom where fournNom.id = v_avant.fournisseur_id;

  insert into tache (id, pour, titre, type, cmd_id, reception_id, lien, date, heure, ouverte)
  values (gen_random_uuid(), 'LUMECAV', 'Évaluer les échantillons ' || coalesce(v_fournisseur, '') || ' · ' || p_reception_id, 'ech_eval', v_avant.cmd_id, p_reception_id,
    jsonb_build_object('route', '/parcours', 'params', jsonb_build_object('id', v_avant.cmd_id)), app.aujourd_hui(), current_time, true)
  on conflict do nothing;

  insert into notification (id, col, canal, mention, titre, lignes, cmd_id, reception_id, pour, tache_titre, tache_type, driver)
  values (gen_random_uuid(), '37', '#reception', array['@Lukasz'], 'Échantillons dans le colis',
    array['N° commande : ' || v_avant.cmd_id, 'N° réception : ' || p_reception_id, 'Fournisseur : ' || coalesce(v_fournisseur, ''),
      'Nombre d''échantillons : ' || coalesce(v_avant.ech_colis ->> 'nombre', '(à saisir)'), 'Photos échantillons : ' || p_photo],
    v_avant.cmd_id, p_reception_id, 'Lukasz', 'Échantillons dans le colis ' || coalesce(v_fournisseur, '') || ' · ' || v_avant.cmd_id, 'ech_colis', 'log');

  insert into tache (id, pour, titre, type, cmd_id, reception_id, lien, date, heure, ouverte)
  values (gen_random_uuid(), 'Lukasz', 'Échantillons dans le colis ' || coalesce(v_fournisseur, '') || ' · ' || v_avant.cmd_id, 'ech_colis', v_avant.cmd_id, p_reception_id,
    jsonb_build_object('route', '/commandes', 'params', jsonb_build_object('cmdId', v_avant.cmd_id)), app.aujourd_hui(), current_time, true)
  on conflict do nothing;

  perform reception_action_log('g_ech_photo', 'reception', p_reception_id, v_avant.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id, 'set', jsonb_build_object('ech_colis', v_avant.ech_colis)),
    'un message Slack est parti');
end;
$$;

-- Step 35. Présent / absent, per product line.
create or replace function public.g_presence(p_ligne_id uuid, p_valeur text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
  v_r reception;
  v_ech_ok boolean;
begin
  if p_valeur not in ('présent', 'absent') then raise exception 'Valeur invalide'; end if;
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.pret_a_produire is not null then raise exception 'Ligne déjà close'; end if;
  if not app.peut_modifier('G') then raise exception 'Pas les droits'; end if;
  if v_avant.presence = p_valeur then return; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  select * into v_r from reception where cmd_id = v_avant.cmd_id order by id desc limit 1;
  v_ech_ok := v_r.id is not null and v_r.ech_colis is not null and (
    not (v_r.ech_colis ->> 'oui')::boolean
    or (v_r.ech_colis ->> 'photo' is not null and coalesce((v_r.ech_colis ->> 'nombre')::int, 0) > 0)
  );
  if v_r.id is not null and not v_ech_ok then
    raise exception 'Réponds d''abord à Échantillons dans le colis';
  end if;

  update ligne set presence = p_valeur, version = version + 1 where id = p_ligne_id;
  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Présent / absent',
    coalesce(v_avant.presence, ''), p_valeur, '35', null, v_c.id, null, p_ligne_id);

  if p_valeur = 'absent' then
    insert into notification (id, col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type, driver)
    values (gen_random_uuid(), '36', '#reception', array['@Lukasz'], 'Produit absent, un autre colis est attendu',
      array['N° commande : ' || v_c.id, 'Fournisseur : ' || coalesce((select nom from fournisseur where id = v_c.fournisseur_id), ''),
        'Réf. Fournisseur : ' || v_avant.ref_fournisseur, 'Batch : ' || coalesce(v_avant.batch, ''),
        'Colis abîmé : ' || case when v_r.colis_abime then 'oui' else 'non' end],
      v_c.id, p_ligne_id, 'Lukasz', 'Produit absent ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'absent', 'log');
    insert into tache (id, pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values (gen_random_uuid(), 'Lukasz', 'Produit absent ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'absent', v_c.id, p_ligne_id,
      jsonb_build_object('route', '/commandes/' || v_c.id), app.aujourd_hui(), current_time, true)
    on conflict do nothing;
  else
    update tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Produit présent dans un colis suivant'
    where ouverte and type = 'absent' and ligne_id = p_ligne_id;
  end if;

  perform reception_action_log('g_presence', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('presence', v_avant.presence)),
    case when p_valeur = 'absent' then 'un message Slack est parti' else null end);
end;
$$;

-- Step 38. Analyse Fournisseur OK ?
create or replace function public.g_analyse(p_ligne_id uuid, p_valeur text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
begin
  if p_valeur not in ('Reçue OK', 'Manquante') then raise exception 'Valeur invalide'; end if;
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if not app.peut_modifier('G') then raise exception 'Pas les droits'; end if;
  if v_avant."analyse" = p_valeur then return; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  update ligne set "analyse" = p_valeur, version = version + 1 where id = p_ligne_id;
  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Analyse Fournisseur OK ?',
    coalesce(v_avant."analyse", ''), p_valeur, '38', null, v_c.id, null, p_ligne_id);

  if p_valeur = 'Manquante' then
    insert into notification (id, col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type, driver)
    values (gen_random_uuid(), '38', '#achats', array['@Karol'], 'Analyse manquante',
      array['N° commande : ' || v_c.id, 'Fournisseur : ' || coalesce((select nom from fournisseur where id = v_c.fournisseur_id), ''),
        'Réf. Fournisseur : ' || v_avant.ref_fournisseur, 'Batch : ' || coalesce(v_avant.batch, ''), 'À demander au fournisseur'],
      v_c.id, p_ligne_id, 'Karol', 'Analyse manquante ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'analyse', 'log');
    insert into tache (id, pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values (gen_random_uuid(), 'Karol', 'Analyse manquante ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'analyse', v_c.id, p_ligne_id,
      jsonb_build_object('route', '/commandes/' || v_c.id), app.aujourd_hui(), current_time, true)
    on conflict do nothing;
  else
    update tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Analyse reçue'
    where ouverte and type = 'analyse' and ligne_id = p_ligne_id;
  end if;

  perform reception_action_log('g_analyse', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('analyse', v_avant."analyse")),
    case when p_valeur = 'Manquante' then 'un message Slack est parti' else null end);
end;
$$;

-- Step 39. Upload de l'analyse.
create or replace function public.g_analyse_fichier(p_ligne_id uuid, p_fichier text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant."analyse" <> 'Reçue OK' then raise exception 'Actif si Analyse Fournisseur OK ? = Reçue OK'; end if;
  if not app.peut_modifier('G') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  update ligne set analyse_fichier = p_fichier, version = version + 1 where id = p_ligne_id;
  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur,
    case when v_avant.analyse_fichier is null then 'Analyse fournisseur (fichier) chargée' else 'Analyse fournisseur (fichier) remplacée' end,
    coalesce(v_avant.analyse_fichier, ''), p_fichier, '39', null, v_c.id, null, p_ligne_id);

  perform reception_action_log('g_analyse_fichier', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('analyse_fichier', v_avant.analyse_fichier)));
end;
$$;

-- ============================================================================
-- H, steps 40 to 47 (déjà en ligne) / 53 to 58, 65 to 67 (nouveau produit) : quality control
-- Same screen, same components: a `nouveau` branch inside each function, never two
-- parallel sets of RPCs.
-- ============================================================================

-- Step 40 / 53. Pesée. A second parcel for the same batch adds its weight to the first.
create or replace function public.h_pesee(p_ligne_id uuid, p_reception_id text, p_quantite_kg numeric, p_correction boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
  v_nouvelle numeric;
  v_manquante numeric;
  v_col text;
begin
  if p_quantite_kg is null or p_quantite_kg <= 0 then raise exception 'Quantité reçue obligatoire'; end if;
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.pret_a_produire is not null then raise exception 'Ligne déjà close'; end if;
  if not app.peut_modifier('H') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  v_col := case when v_avant.nouveau = 'oui' then '53' else '40' end;

  if p_correction then
    v_nouvelle := p_quantite_kg;
    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Quantité reçue (kg) corrigée',
      coalesce(v_avant.quantite_recue_kg::text, ''), v_nouvelle::text, v_col, null, v_c.id, null, p_ligne_id);
  elsif v_avant.quantite_recue_kg is not null and v_avant.pesee_rec_id is not null and v_avant.pesee_rec_id <> p_reception_id then
    v_nouvelle := round((coalesce(v_avant.quantite_recue_kg, 0) + p_quantite_kg)::numeric, 3);
    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Quantité reçue (kg), pesée additionnée (2e colis)',
      v_avant.quantite_recue_kg::text, v_nouvelle::text, '40', null, v_c.id, null, p_ligne_id);
  else
    v_nouvelle := p_quantite_kg;
    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Quantité reçue (kg)',
      coalesce(v_avant.quantite_recue_kg::text, ''), v_nouvelle::text, v_col, null, v_c.id, null, p_ligne_id);
  end if;

  update ligne set quantite_recue_kg = v_nouvelle, pesee_rec_id = p_reception_id, version = version + 1
  where id = p_ligne_id;

  v_manquante := round((coalesce(v_avant.quantite_kg, 0) - v_nouvelle)::numeric, 3);
  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Quantité manquante (kg)', '', v_manquante::text,
    case when v_avant.nouveau = 'oui' then '54' else '41' end, 'Automatique', v_c.id, null, p_ligne_id);

  if v_manquante < 0 then
    insert into notification (id, col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type, driver)
    values (gen_random_uuid(), case when v_avant.nouveau = 'oui' then '55' else '42' end, '#reception', array['@Lukasz'], 'Quantité en plus',
      array['N° commande : ' || v_c.id, 'Fournisseur : ' || coalesce((select nom from fournisseur where id = v_c.fournisseur_id), ''),
        'Réf. Fournisseur : ' || v_avant.ref_fournisseur, 'Batch : ' || coalesce(v_avant.batch, ''),
        'Commandé : ' || v_avant.quantite_kg::text, 'Reçu : ' || v_nouvelle::text, 'En plus : ' || (-v_manquante)::text],
      v_c.id, p_ligne_id, 'Lukasz', 'Quantité en plus ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'qte_plus', 'log');
    insert into tache (id, pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values (gen_random_uuid(), 'Lukasz', 'Quantité en plus ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'qte_plus', v_c.id, p_ligne_id,
      jsonb_build_object('route', '/commandes/' || v_c.id), app.aujourd_hui(), current_time, true)
    on conflict do nothing;
  end if;

  perform reception_action_log('h_pesee', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set',
      jsonb_build_object('quantite_recue_kg', v_avant.quantite_recue_kg, 'pesee_rec_id', v_avant.pesee_rec_id)),
    case when v_manquante < 0 then 'un message Slack est parti' else null end);
end;
$$;

-- Step 43 / 56. Checklist qualité, 12 questions déjà en ligne, 11 for a new product (the
-- `identique` question is simply absent from `p_reponses`; nothing branches on `nouveau`
-- here beyond the journal column, because the verdict function does the real filtering).
create or replace function public.h_checklist(p_ligne_id uuid, p_reponses jsonb, p_correction boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
  v_mauvaises text;
  v_col text;
  v_cles text[];
  v_cle text;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.pret_a_produire is not null then raise exception 'Ligne déjà close'; end if;
  if not app.peut_modifier('H') then raise exception 'Pas les droits'; end if;

  -- Every expected question (12, or 11 for a new product) must be answered.
  v_cles := case when v_avant.nouveau = 'oui'
      then array['graines','moisi','humidite','nettoyer','branches','odeur','odeurEcrasee','desagregent','couleur','smallbud','trim']
      else array['graines','moisi','humidite','nettoyer','branches','odeur','odeurEcrasee','desagregent','couleur','identique','smallbud','trim']
    end;
  foreach v_cle in array v_cles loop
    if not (p_reponses ? v_cle) then raise exception 'Actif si toutes les questions ont une réponse'; end if;
  end loop;

  select * into v_c from commande where id = v_avant.cmd_id;
  v_col := case when v_avant.nouveau = 'oui' then '56' else '43' end;

  update ligne set checklist = p_reponses, version = version + 1 where id = p_ligne_id;

  select string_agg(lbl, ', ') into v_mauvaises from (
    select case cle
        when 'graines' then 'graines' when 'moisi' then 'moisi' when 'humidite' then 'humidité'
        when 'nettoyer' then 'à nettoyer' when 'branches' then 'branches' when 'odeur' then 'odeur ok'
        when 'odeurEcrasee' then 'même odeur tête écrasée' when 'desagregent' then 'têtes qui se désagrègent'
        when 'couleur' then 'couleur ok' when 'identique' then 'identique au lot précédent'
        when 'smallbud' then 'présence de small bud' when 'trim' then 'présence de trim' end as lbl
    from jsonb_each_text(p_reponses) as t(cle, valeur)
    where cle = any(v_cles) and valeur <> case cle
        when 'graines' then 'non' when 'moisi' then 'non' when 'humidite' then 'OK' when 'nettoyer' then 'non'
        when 'branches' then 'non' when 'odeur' then 'oui' when 'odeurEcrasee' then 'oui' when 'desagregent' then 'non'
        when 'couleur' then 'oui' when 'identique' then 'oui' when 'smallbud' then 'non' when 'trim' then 'non' end
  ) x;

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur,
    case when p_correction then 'Checklist qualité corrigée' else 'Checklist qualité enregistrée' end,
    '', coalesce(v_mauvaises, 'tout OK') , v_col, null, v_c.id, null, p_ligne_id);

  perform reception_action_log('h_checklist', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('checklist', v_avant.checklist)));
end;
$$;

-- Step 44 / 57. Sachet par sachet: any difference between supplier bags.
create or replace function public.h_sachets(p_ligne_id uuid, p_diff text, p_commentaire text default null, p_correction boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
  v_col text;
  v_avant_txt text;
begin
  if p_diff not in ('oui', 'non') then raise exception 'Valeur invalide'; end if;
  if p_diff = 'oui' and coalesce(trim(p_commentaire), '') = '' then raise exception 'Commentaire obligatoire'; end if;

  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.pret_a_produire is not null then raise exception 'Ligne déjà close'; end if;
  if not app.peut_modifier('H') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  v_col := case when v_avant.nouveau = 'oui' then '57' else '44' end;
  v_avant_txt := coalesce(v_avant.sachets_diff, '') || case when v_avant.sachets_com is not null then ' · ' || v_avant.sachets_com else '' end;

  update ligne set sachets_diff = p_diff, sachets_com = p_commentaire, version = version + 1 where id = p_ligne_id;

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur,
    case when p_correction then 'Différence entre sachets fournisseur corrigée' else 'Différence entre sachets fournisseur' end,
    case when p_correction then v_avant_txt else '' end,
    p_diff || case when p_commentaire is not null then ' · ' || p_commentaire else '' end,
    v_col, null, v_c.id, null, p_ligne_id);

  perform reception_action_log('h_sachets', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set',
      jsonb_build_object('sachets_diff', v_avant.sachets_diff, 'sachets_com', v_avant.sachets_com)));
end;
$$;

-- Step 45 / 58. Photo produit ouvert.
create or replace function public.h_photo(p_ligne_id uuid, p_photo text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.pret_a_produire is not null then raise exception 'Ligne déjà close'; end if;
  if not app.peut_modifier('H') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  update ligne set photo_produit = p_photo, version = version + 1 where id = p_ligne_id;
  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Photo produit ouvert prise', '', p_photo,
    case when v_avant.nouveau = 'oui' then '58' else '45' end, null, v_c.id, null, p_ligne_id);

  perform reception_action_log('h_photo', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('photo_produit', v_avant.photo_produit)));
end;
$$;

-- Step 59. Caractéristiques (new product only). The real fiche_produit row is not created
-- here: the phase doc is explicit that it waits for step 62 (h_proposer_nom below).
create or replace function public.h_caracteristiques(p_ligne_id uuid, p_caracteristiques jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
  v_resume text;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.nouveau <> 'oui' then raise exception 'Réservé aux nouveaux produits'; end if;
  if v_avant.caracteristiques is not null or v_avant.pret_a_produire is not null then raise exception 'Déjà enregistrées'; end if;
  if not (p_caracteristiques ? 'odeur' and p_caracteristiques ? 'aspect' and p_caracteristiques ? 'gout'
    and p_caracteristiques ? 'couleur' and p_caracteristiques ? 'taille'
    and length(trim(p_caracteristiques ->> 'odeur')) > 0 and length(trim(p_caracteristiques ->> 'aspect')) > 0
    and length(trim(p_caracteristiques ->> 'gout')) > 0 and length(trim(p_caracteristiques ->> 'couleur')) > 0
    and length(trim(p_caracteristiques ->> 'taille')) > 0) then
    raise exception 'Les 5 champs sont obligatoires';
  end if;
  if not app.peut_modifier('H') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  update ligne set caracteristiques = p_caracteristiques, version = version + 1 where id = p_ligne_id;

  select string_agg(lbl || ' : ' || (p_caracteristiques ->> cle), ' · ') into v_resume from (
    values ('odeur','Odeur'),('aspect','Aspect'),('gout','Goût'),('couleur','Couleur'),('taille','Taille des fleurs')
  ) as c(cle, lbl);

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur,
    'Caractéristiques enregistrées, fiche produit créée', '', v_resume, '59', null, v_c.id, null, p_ligne_id);

  perform reception_action_log('h_caracteristiques', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('caracteristiques', null)));
end;
$$;

-- Step 46/47 (déjà en ligne). "Valider le contrôle qualité": computes the verdict, the
-- same conditions as domain/verdict.ts `verdict()`. Zero tolerance on a shortfall.
create or replace function public.h_valider_controle(p_ligne_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
  v_motifs text[] := '{}';
  v_grammage int;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.nouveau = 'oui' then raise exception 'Réservé aux produits déjà en ligne'; end if;
  if v_avant.pret_a_produire is not null then raise exception 'Ligne déjà close'; end if;
  if v_avant.photo_produit is null then raise exception 'Actif seulement si pesée, checklist, question sachets et photo sont faites'; end if;
  if not app.peut_modifier('H') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;

  select coalesce(array_agg(lbl order by lbl), '{}') into v_motifs from (
    select case cle
        when 'graines' then 'graines' when 'moisi' then 'moisi' when 'humidite' then 'humidité'
        when 'nettoyer' then 'à nettoyer' when 'branches' then 'branches' when 'odeur' then 'odeur ok'
        when 'odeurEcrasee' then 'même odeur tête écrasée' when 'desagregent' then 'têtes qui se désagrègent'
        when 'couleur' then 'couleur ok' when 'identique' then 'identique au lot précédent'
        when 'smallbud' then 'présence de small bud' when 'trim' then 'présence de trim' end as lbl
    from jsonb_each_text(coalesce(v_avant.checklist, '{}'::jsonb)) as t(cle, valeur)
    where valeur <> case cle
        when 'graines' then 'non' when 'moisi' then 'non' when 'humidite' then 'OK' when 'nettoyer' then 'non'
        when 'branches' then 'non' when 'odeur' then 'oui' when 'odeurEcrasee' then 'oui' when 'desagregent' then 'non'
        when 'couleur' then 'oui' when 'identique' then 'oui' when 'smallbud' then 'non' when 'trim' then 'non' end
  ) x;
  if coalesce(v_avant.quantite_recue_kg, 0) < coalesce(v_avant.quantite_kg, 0) then
    v_motifs := array_append(v_motifs, 'quantité');
  end if;
  if v_avant.sachets_diff = 'oui' then
    v_motifs := array_append(v_motifs, 'différence entre sachets fournisseur');
  end if;

  if array_length(v_motifs, 1) is null then
    v_grammage := case v_avant.categorie when 'Cher' then 250 when 'Moyen' then 500 when 'Destock' then 1000 else 250 end;
    update ligne set pret_a_produire = 'Prêt à produire', motifs = '{}', controle_le = app.aujourd_hui(),
      grammage_sachet = v_grammage, version = version + 1
    where id = p_ligne_id;
    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Prêt à produire ?', '', 'Prêt à produire', '46', 'Automatique', v_c.id, null, p_ligne_id);
    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Grammage sachet', '', v_grammage::text || ' g', '49', 'Automatique', v_c.id, null, p_ligne_id);
  else
    update ligne set pret_a_produire = 'Litige', motifs = v_motifs, controle_le = app.aujourd_hui(), version = version + 1
    where id = p_ligne_id;
    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Prêt à produire ?', '', 'Litige : ' || array_to_string(v_motifs, ', '), '47', 'Automatique', v_c.id, null, p_ligne_id);
    insert into notification (id, col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type, driver)
    values (gen_random_uuid(), '47', '#reception', array['@Lukasz'], 'Litige',
      array['N° commande : ' || v_c.id, 'Fournisseur : ' || coalesce((select nom from fournisseur where id = v_c.fournisseur_id), ''),
        'Réf. Fournisseur : ' || v_avant.ref_fournisseur, 'Batch : ' || coalesce(v_avant.batch, ''), 'Motif(s) : ' || array_to_string(v_motifs, ', ')],
      v_c.id, p_ligne_id, 'Lukasz', 'Litige ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'litige', 'log');
    insert into tache (id, pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values (gen_random_uuid(), 'Lukasz', 'Litige ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'litige', v_c.id, p_ligne_id,
      jsonb_build_object('route', '/litiges'), app.aujourd_hui(), current_time, true)
    on conflict do nothing;
  end if;

  perform verifier_cloture(v_c.id);

  perform reception_action_log('h_valider_controle', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('pret_a_produire', null, 'motifs', null, 'controle_le', null, 'grammage_sachet', v_avant.grammage_sachet)),
    case when array_length(v_motifs, 1) is not null then 'un message Slack est parti' else null end);
end;
$$;

-- Step 62 (nouveau produit). "Valider le contrôle qualité" once naming is done: this is
-- where the real fiche_produit row and the Thread Slack produit are created (step 63), and
-- the same verdict computation as h_valider_controle runs, journalled at 65/66/68 (the
-- phase doc's own field-number table, trusted over the mockup's literal 46/47/49 reuse).
create or replace function public.h_proposer_nom(p_ligne_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
  v_nom text;
  v_motifs text[] := '{}';
  v_grammage int;
  v_carac text;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.nouveau <> 'oui' then raise exception 'Réservé aux nouveaux produits'; end if;
  if v_avant.pret_a_produire is not null then raise exception 'Ligne déjà close'; end if;
  if v_avant.caracteristiques is null then raise exception 'Caractéristiques d''abord'; end if;
  if v_avant.nom_propose_id is null then raise exception 'Nom proposé d''abord'; end if;
  if not app.peut_modifier('H') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  select nom into v_nom from nom_propose where id = v_avant.nom_propose_id;

  update ligne set nom_propose_date = app.aujourd_hui(), controle_le = app.aujourd_hui(), version = version + 1
  where id = p_ligne_id;

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Nom proposé à Lukasz', '',
    v_nom || ' · ' || to_char(app.aujourd_hui(), 'DD/MM/YYYY'), '62', null, v_c.id, null, p_ligne_id);

  insert into fiche_produit (ligne_id, statut, statut_depuis, thread, version)
  values (p_ligne_id, 'Caractéristiques remplies', app.aujourd_hui(), '#produits · ' || v_nom, 0);

  perform reception_jl('Fiche produit ' || coalesce(v_avant.batch, ''), 'Statut fiche produit', '',
    'Caractéristiques remplies, thread Slack produit créé', '63', 'Automatique', v_c.id, null, p_ligne_id);

  select string_agg(lower(lbl) || ' : ' || (v_avant.caracteristiques ->> cle), ', ') into v_carac from (
    values ('odeur','Odeur'),('aspect','Aspect'),('gout','Goût'),('couleur','Couleur'),('taille','Taille des fleurs')
  ) as c(cle, lbl);

  insert into notification (id, col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, pour2, tache_titre, tache_type, driver)
  values (gen_random_uuid(), '63', '#produits', array['@Lukasz', '@Gauthier'], 'Nouveau produit',
    array['N° commande : ' || v_c.id, 'Réf. Fournisseur : ' || v_avant.ref_fournisseur, 'Batch : ' || coalesce(v_avant.batch, ''),
      'Caractéristiques : ' || coalesce(v_carac, ''), 'Nom proposé : ' || v_nom, 'Photo produit ouvert : ' || coalesce(v_avant.photo_produit, '')],
    v_c.id, p_ligne_id, null, null, 'Nouveau produit, choisir le nom ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'nom', 'log');

  insert into tache (id, pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values (gen_random_uuid(), 'Gauthier', 'Nouveau produit, choisir le nom ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'nom', v_c.id, p_ligne_id,
    jsonb_build_object('route', '/noms'), app.aujourd_hui(), current_time, true)
  on conflict do nothing;

  -- Verdict, same rules as the déjà-en-ligne branch, journalled at 65/66/68 per the phase
  -- doc's field-number table (the mockup's own verdict() helper hardcodes 46/47/49 here,
  -- which the B2 phase doc itself flags as stale after the v56 to v58 renumbering).
  select coalesce(array_agg(lbl order by lbl), '{}') into v_motifs from (
    select case cle
        when 'graines' then 'graines' when 'moisi' then 'moisi' when 'humidite' then 'humidité'
        when 'nettoyer' then 'à nettoyer' when 'branches' then 'branches' when 'odeur' then 'odeur ok'
        when 'odeurEcrasee' then 'même odeur tête écrasée' when 'desagregent' then 'têtes qui se désagrègent'
        when 'couleur' then 'couleur ok' when 'smallbud' then 'présence de small bud' when 'trim' then 'présence de trim' end as lbl
    from jsonb_each_text(coalesce(v_avant.checklist, '{}'::jsonb)) as t(cle, valeur)
    where cle <> 'identique' and valeur <> case cle
        when 'graines' then 'non' when 'moisi' then 'non' when 'humidite' then 'OK' when 'nettoyer' then 'non'
        when 'branches' then 'non' when 'odeur' then 'oui' when 'odeurEcrasee' then 'oui' when 'desagregent' then 'non'
        when 'couleur' then 'oui' when 'smallbud' then 'non' when 'trim' then 'non' end
  ) x;
  if coalesce(v_avant.quantite_recue_kg, 0) < coalesce(v_avant.quantite_kg, 0) then
    v_motifs := array_append(v_motifs, 'quantité');
  end if;
  if v_avant.sachets_diff = 'oui' then
    v_motifs := array_append(v_motifs, 'différence entre sachets fournisseur');
  end if;

  if array_length(v_motifs, 1) is null then
    v_grammage := case v_avant.categorie when 'Cher' then 250 when 'Moyen' then 500 when 'Destock' then 1000 else 250 end;
    update ligne set pret_a_produire = 'Prêt à produire', motifs = '{}', grammage_sachet = v_grammage, version = version + 1
    where id = p_ligne_id;
    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Prêt à produire ?', '', 'Prêt à produire', '65', 'Automatique', v_c.id, null, p_ligne_id);
    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Grammage sachet', '', v_grammage::text || ' g', '68', 'Automatique', v_c.id, null, p_ligne_id);
  else
    update ligne set pret_a_produire = 'Litige', motifs = v_motifs, version = version + 1 where id = p_ligne_id;
    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Prêt à produire ?', '', 'Litige : ' || array_to_string(v_motifs, ', '), '66', 'Automatique', v_c.id, null, p_ligne_id);
    insert into notification (id, col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type, driver)
    values (gen_random_uuid(), '66', '#reception', array['@Lukasz'], 'Litige',
      array['N° commande : ' || v_c.id, 'Réf. Fournisseur : ' || v_avant.ref_fournisseur, 'Batch : ' || coalesce(v_avant.batch, ''), 'Motif(s) : ' || array_to_string(v_motifs, ', ')],
      v_c.id, p_ligne_id, 'Lukasz', 'Litige ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'litige', 'log');
    insert into tache (id, pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values (gen_random_uuid(), 'Lukasz', 'Litige ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'litige', v_c.id, p_ligne_id,
      jsonb_build_object('route', '/litiges'), app.aujourd_hui(), current_time, true)
    on conflict do nothing;
  end if;

  perform verifier_cloture(v_c.id);

  perform reception_action_log('h_proposer_nom', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object(
      'nom_propose_date', v_avant.nom_propose_date, 'controle_le', v_avant.controle_le,
      'pret_a_produire', null, 'motifs', null, 'grammage_sachet', v_avant.grammage_sachet)),
    'un message Slack est parti');
end;
$$;

-- Correction for a verdict already set, as long as no labels have printed, no litige has
-- been settled and no fiche_produit exists (Wave 3 also evaluates this guard client side
-- through correction_pour(step); this is its server side twin).
create or replace function public.h_corriger_controle(p_ligne_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.controle_le is null or v_avant.etiquettes_imprimees is not null or v_avant.litige_tranche_le is not null then
    raise exception 'Rien à corriger';
  end if;
  if exists (select 1 from fiche_produit where ligne_id = p_ligne_id) then raise exception 'Fiche produit déjà créée'; end if;
  if not app.peut_modifier('H') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  update ligne set pret_a_produire = null, controle_le = null, motifs = '{}', version = version + 1 where id = p_ligne_id;

  update tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Contrôle corrigé'
  where ouverte and ligne_id = p_ligne_id and type in ('litige', 'pret');

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Contrôle qualité corrigé (verdict annulé)',
    coalesce(v_avant.pret_a_produire, ''), 'à valider de nouveau, réponses gardées', '46', null, v_c.id, null, p_ligne_id);

  perform reception_action_log('h_corriger_controle', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set',
      jsonb_build_object('pret_a_produire', v_avant.pret_a_produire, 'controle_le', v_avant.controle_le, 'motifs', v_avant.motifs)));
end;
$$;

-- Grammage sachet override, steps 49 / 68. Correctable by Lukasz or LUMECAV until labels
-- are printed.
create or replace function public.h_grammage(p_ligne_id uuid, p_grammage int) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
begin
  if p_grammage is null or p_grammage <= 0 then raise exception 'Grammage invalide'; end if;
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.pret_a_produire <> 'Prêt à produire' then raise exception 'Ligne pas Prête à produire'; end if;
  if v_avant.etiquettes_imprimees is not null then raise exception 'Actif avant l''impression des étiquettes'; end if;
  if not app.peut_modifier('H') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  update ligne set grammage_sachet = p_grammage, version = version + 1 where id = p_ligne_id;

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Grammage sachet modifié',
    coalesce(v_avant.grammage_sachet::text, ''), p_grammage::text, case when v_avant.nouveau = 'oui' then '68' else '49' end,
    null, v_c.id, null, p_ligne_id);

  perform reception_action_log('h_grammage', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('grammage_sachet', v_avant.grammage_sachet)));
end;
$$;

create or replace function public.h_commentaire(p_ligne_id uuid, p_commentaire text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if not app.peut_modifier('H') then raise exception 'Pas les droits'; end if;
  if coalesce(v_avant.commentaire, '') = coalesce(p_commentaire, '') then return; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  update ligne set commentaire = p_commentaire, version = version + 1 where id = p_ligne_id;
  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Commentaire', coalesce(v_avant.commentaire, ''), coalesce(p_commentaire, ''), '17', null, v_c.id, null, p_ligne_id);
  perform reception_action_log('h_commentaire', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('commentaire', v_avant.commentaire)));
end;
$$;

-- ============================================================================
-- I, step 48 / 67 : Litiges, Lukasz tranche
-- ============================================================================

create or replace function public.i_trancher(p_ligne_id uuid, p_decision text, p_commentaire text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
  v_grammage int;
  v_col text;
begin
  if p_decision not in ('Prêt à produire', 'Problème fournisseur', 'Retour fournisseur') then raise exception 'Décision invalide'; end if;
  if p_decision <> 'Prêt à produire' and coalesce(trim(p_commentaire), '') = '' then raise exception 'Commentaire obligatoire'; end if;

  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.pret_a_produire not in ('Litige', 'Problème fournisseur') then raise exception 'Pas en litige'; end if;
  if not app.peut_modifier('I') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  v_col := case when v_avant.nouveau = 'oui' then '67' else '48' end;

  update ligne set pret_a_produire = p_decision, commentaire_lukasz = p_commentaire, litige_tranche_le = app.aujourd_hui(), version = version + 1
  where id = p_ligne_id;

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Litige tranché', v_avant.pret_a_produire,
    p_decision || case when p_commentaire is not null then ' · ' || p_commentaire else '' end, v_col, null, v_c.id, null, p_ligne_id);

  if p_decision = 'Prêt à produire' then
    v_grammage := coalesce(v_avant.grammage_sachet, case v_avant.categorie when 'Cher' then 250 when 'Moyen' then 500 when 'Destock' then 1000 else 250 end);
    update ligne set grammage_sachet = v_grammage where id = p_ligne_id;
    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Grammage sachet', '', v_grammage::text || ' g',
      case when v_avant.nouveau = 'oui' then '68' else '49' end, 'Automatique', v_c.id, null, p_ligne_id);
  end if;

  update tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Litige tranché'
  where ouverte and type = 'litige' and ligne_id = p_ligne_id;

  insert into notification (id, col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, pour2, tache_titre, tache_type, driver)
  values (gen_random_uuid(), v_col, '#reception', case when p_decision = 'Retour fournisseur' then array['@LUMECAV', '@Karol'] else array['@LUMECAV'] end,
    'Litige tranché',
    array['N° commande : ' || v_c.id, 'Fournisseur : ' || coalesce((select nom from fournisseur where id = v_c.fournisseur_id), ''),
      'Réf. Fournisseur : ' || v_avant.ref_fournisseur, 'Batch : ' || coalesce(v_avant.batch, ''), 'Décision : ' || p_decision,
      'Commentaire : ' || coalesce(p_commentaire, '(vide)')],
    v_c.id, p_ligne_id, 'LUMECAV', case when p_decision = 'Retour fournisseur' then 'Karol'::role_app else null::role_app end,
    'Litige tranché ' || p_decision || ' ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'litige_tranche', 'log');

  insert into tache (id, pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
  values (gen_random_uuid(), 'LUMECAV', 'Litige tranché ' || p_decision || ' ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'litige_tranche', v_c.id, p_ligne_id,
    jsonb_build_object('route', '/receptions'), app.aujourd_hui(), current_time, true)
  on conflict do nothing;
  if p_decision = 'Retour fournisseur' then
    insert into tache (id, pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values (gen_random_uuid(), 'Karol', 'Litige tranché ' || p_decision || ' ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'litige_tranche', v_c.id, p_ligne_id,
      jsonb_build_object('route', '/receptions'), app.aujourd_hui(), current_time, true)
    on conflict do nothing;
  end if;

  perform verifier_cloture(v_c.id);

  perform reception_action_log('i_trancher', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object(
      'pret_a_produire', v_avant.pret_a_produire, 'commentaire_lukasz', v_avant.commentaire_lukasz, 'litige_tranche_le', v_avant.litige_tranche_le)),
    'un message Slack est parti');
end;
$$;

-- Correctable until labels are printed.
create or replace function public.i_corriger(p_ligne_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.litige_tranche_le is null or v_avant.etiquettes_imprimees is not null then raise exception 'Rien à corriger'; end if;
  select * into v_c from commande where id = v_avant.cmd_id;
  if v_c.statut = 'Clôturée' then raise exception 'Commande clôturée'; end if;
  if not app.peut_modifier('I') then raise exception 'Pas les droits'; end if;

  update ligne set pret_a_produire = 'Litige', litige_tranche_le = null, commentaire_lukasz = null, version = version + 1
  where id = p_ligne_id;

  update tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Décision corrigée'
  where ouverte and type = 'litige_tranche' and ligne_id = p_ligne_id;

  if not exists (select 1 from tache where ouverte and type = 'litige' and ligne_id = p_ligne_id) then
    insert into tache (id, pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values (gen_random_uuid(), 'Lukasz', 'Litige ' || v_avant.ref_fournisseur || ' · ' || v_c.id, 'litige', v_c.id, p_ligne_id,
      jsonb_build_object('route', '/litiges'), app.aujourd_hui(), current_time, true)
    on conflict do nothing;
  end if;

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Décision de litige corrigée', v_avant.pret_a_produire,
    'Litige à trancher de nouveau', case when v_avant.nouveau = 'oui' then '67' else '48' end, null, v_c.id, null, p_ligne_id);

  perform reception_action_log('i_corriger', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object(
      'pret_a_produire', v_avant.pret_a_produire, 'litige_tranche_le', v_avant.litige_tranche_le, 'commentaire_lukasz', v_avant.commentaire_lukasz)));
end;
$$;

-- ============================================================================
-- J, steps 50 to 52 / 69 to 76 : labels
-- ============================================================================

-- Prints one label per bag, creating one `sachet` row each (déjà en ligne: step 50; new
-- product: step 69, either with the Réf. CBDOO already validated or, when not, with the
-- "Réf. CBDOO à venir" placeholder, the batch set aside per step 72).
create or replace function public.j_imprimer(p_ligne_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
  v_total_g int;
  v_n int;
  v_reste int;
  v_i int;
  v_poids int;
  v_sans_ref boolean;
  v_local int;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.pret_a_produire <> 'Prêt à produire' then raise exception 'Ligne pas Prête à produire'; end if;
  if v_avant.etiquettes_imprimees is not null then raise exception 'Étiquettes déjà imprimées'; end if;
  if v_avant.grammage_sachet is null or v_avant.quantite_recue_kg is null then raise exception 'Grammage ou quantité manquant'; end if;
  if not app.peut_modifier('J') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;

  v_sans_ref := v_avant.nouveau = 'oui' and v_avant.ref_cbdoo is null;
  v_total_g := round(v_avant.quantite_recue_kg * 1000);
  v_n := floor(v_total_g::numeric / v_avant.grammage_sachet);
  v_reste := v_total_g - v_n * v_avant.grammage_sachet;

  for v_i in 1..v_n loop
    insert into sachet (id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, imprime_le, reimpressions, lieu, version)
    values (v_avant.batch || '-' || v_i, p_ligne_id, v_avant.batch, v_i, v_n + case when v_reste > 0 then 1 else 0 end,
      v_avant.grammage_sachet, case when v_sans_ref then null else v_avant.ref_cbdoo end, 'QR-' || v_avant.batch || '-' || v_i,
      app.aujourd_hui(), 0, 'Au box', 0);
    insert into mouvement (id, date, ref_cbdoo, batch, sachet_id, type, lieu, grammes, qui, col)
    values (gen_random_uuid(), app.aujourd_hui(), coalesce(case when v_sans_ref then null else v_avant.ref_cbdoo end, 'Batch ' || v_avant.batch),
      v_avant.batch, v_avant.batch || '-' || v_i, 'entrée box', 'box', v_avant.grammage_sachet, 'Automatique', '96');
  end loop;
  if v_reste > 0 then
    v_i := v_n + 1;
    insert into sachet (id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, imprime_le, reimpressions, lieu, version)
    values (v_avant.batch || '-' || v_i, p_ligne_id, v_avant.batch, v_i, v_n + 1, v_reste,
      case when v_sans_ref then null else v_avant.ref_cbdoo end, 'QR-' || v_avant.batch || '-' || v_i, app.aujourd_hui(), 0, 'Au box', 0);
    insert into mouvement (id, date, ref_cbdoo, batch, sachet_id, type, lieu, grammes, qui, col)
    values (gen_random_uuid(), app.aujourd_hui(), coalesce(case when v_sans_ref then null else v_avant.ref_cbdoo end, 'Batch ' || v_avant.batch),
      v_avant.batch, v_avant.batch || '-' || v_i, 'entrée box', 'box', v_reste, 'Automatique', '96');
  end if;

  if v_avant.repartition is null then
    v_local := least(2, v_n + case when v_reste > 0 then 1 else 0 end);
    update ligne set repartition = jsonb_build_object('local', v_local, 'box', (v_n + case when v_reste > 0 then 1 else 0 end) - v_local, 'par', 'Automatique', 'quand', app.aujourd_hui())
    where id = p_ligne_id;
  end if;

  update ligne set etiquettes_imprimees = app.aujourd_hui(), etiquettes_sans_ref = v_sans_ref,
    carton_de_cote = carton_de_cote or v_sans_ref, version = version + 1
  where id = p_ligne_id;

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur,
    'Étiquettes imprimées, ' || (v_n + case when v_reste > 0 then 1 else 0 end) || ' Sachet créés (Au box)', '',
    case when v_sans_ref then 'sans Réf. CBDOO, Batch mis de côté dans un carton' else 'avec Réf. CBDOO ' || v_avant.ref_cbdoo end,
    case when v_sans_ref then '69' else (case when v_avant.nouveau = 'oui' then '69' else '50' end) end, null, v_c.id, null, p_ligne_id);
  if v_sans_ref then
    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Batch mis de côté, en attente de la Réf. CBDOO', '', 'carton de côté', '72', null, v_c.id, null, p_ligne_id);
  end if;

  perform reception_action_log('j_imprimer', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object(
      'etiquettes_imprimees', null, 'etiquettes_sans_ref', v_avant.etiquettes_sans_ref, 'carton_de_cote', v_avant.carton_de_cote)),
    'des étiquettes sont imprimées');
end;
$$;

-- Steps 51 / 69, 52 / 71. "Tous les sachets sont étiquetés" confirms both the ensachage
-- and the physical Étiquettes collées step in one click, matching the mockup's single
-- confirmation button.
create or replace function public.j_etiquettes_collees(p_ligne_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
  v_n int;
  v_txt text;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.etiquettes_imprimees is null or v_avant.sachets_etiquetes is not null then raise exception 'Rien à confirmer'; end if;
  if not app.peut_modifier('J') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  select count(*) into v_n from sachet where ligne_id = p_ligne_id;
  v_txt := v_n || ' sachet' || case when v_n > 1 then 's' else '' end || ' de ' ||
    (case when v_avant.grammage_sachet >= 1000 then round(v_avant.grammage_sachet / 1000.0, 2)::text || ' kg' else v_avant.grammage_sachet::text || ' g' end);

  update ligne set sachets_etiquetes = app.aujourd_hui(), version = version + 1 where id = p_ligne_id;

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Tous les sachets étiquetés', '', v_txt,
    case when v_avant.nouveau = 'oui' then '69' else '51' end, null, v_c.id, null, p_ligne_id);

  perform reception_action_log('j_etiquettes_collees', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('sachets_etiquetes', null)));
end;
$$;

-- Step 69, "Attendre le nom": informational Slack only, Gauthier's task already exists
-- from step 62.
create or replace function public.j_attendre_nom(p_ligne_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.nouveau <> 'oui' or v_avant.etiquettes_imprimees is not null or v_avant.attend_nom then raise exception 'Rien à faire'; end if;
  if not app.peut_modifier('J') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  update ligne set attend_nom = true, version = version + 1 where id = p_ligne_id;

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur,
    'LUMECAV attend le nom pour imprimer les étiquettes', '', 'en attente du nom', '69', null, v_c.id, null, p_ligne_id);

  insert into notification (id, col, canal, mention, titre, lignes, cmd_id, ligne_id, driver)
  values (gen_random_uuid(), '69', '#produits', array['@Gauthier', '@Lukasz'], 'LUMECAV attend le nom pour imprimer',
    array['N° commande : ' || v_c.id, 'Réf. Fournisseur : ' || v_avant.ref_fournisseur || ' · Batch ' || coalesce(v_avant.batch, ''),
      'Nom proposé : ' || coalesce((select nom from nom_propose where id = v_avant.nom_propose_id), '(aucun)'),
      'Valider le nom sur la fiche produit : LUMECAV imprime avec la Réf. CBDOO, rien à recoller'],
    v_c.id, p_ligne_id, 'log');
  -- No `pour`: Gauthier's task already exists from step 62, this is information only.

  perform reception_action_log('j_attendre_nom', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('attend_nom', false)),
    'un message Slack est parti');
end;
$$;

-- Step 50 (single damaged label) or step 75 (whole batch, real Réf. CBDOO). Exactly one of
-- p_sachet_id / p_ligne_id must be given.
create or replace function public.j_reimprimer(p_sachet_id text default null, p_ligne_id uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_sachet sachet;
  v_ligne ligne;
  v_c commande;
begin
  if not app.peut_modifier('J') then raise exception 'Pas les droits'; end if;

  if p_sachet_id is not null and p_ligne_id is null then
    select * into v_sachet from sachet where id = p_sachet_id for update;
    if not found then raise exception 'Sachet introuvable'; end if;
    select * into v_ligne from ligne where id = v_sachet.ligne_id;
    update sachet set reimpressions = reimpressions + 1, version = version + 1 where id = p_sachet_id;
    perform reception_jl('Commande ' || v_ligne.cmd_id || ' · ligne ' || v_ligne.ref_fournisseur, 'Étiquette réimprimée (abîmée)', '',
      'Sachet ' || v_sachet.n || '/' || v_sachet.total || ', même QR code', '50', null, v_ligne.cmd_id, null, v_ligne.id);
    perform reception_action_log('j_reimprimer', 'sachet', p_sachet_id, v_sachet.version,
      jsonb_build_object('table', 'sachet', 'id', p_sachet_id, 'set', jsonb_build_object('reimpressions', v_sachet.reimpressions)),
      'des étiquettes sont imprimées');

  elsif p_ligne_id is not null and p_sachet_id is null then
    select * into v_ligne from ligne where id = p_ligne_id for update;
    if not found then raise exception 'Ligne introuvable'; end if;
    if not v_ligne.etiquettes_sans_ref or v_ligne.ref_cbdoo is null or v_ligne.etiquettes_recoller then
      raise exception 'Actif seulement à Nom validé';
    end if;
    select * into v_c from commande where id = v_ligne.cmd_id;

    update sachet set ref_cbdoo = v_ligne.ref_cbdoo, version = version + 1 where ligne_id = p_ligne_id;
    update mouvement set ref_cbdoo = v_ligne.ref_cbdoo where batch = v_ligne.batch and ref_cbdoo = 'Batch ' || v_ligne.batch;
    update ligne set etiquettes_recoller = true, version = version + 1 where id = p_ligne_id;

    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_ligne.ref_fournisseur,
      'Étiquettes réimprimées avec la Réf. CBDOO, mêmes Sachet, même QR code', '', v_ligne.ref_cbdoo || ' · étiquettes à recoller',
      '75', null, v_c.id, null, p_ligne_id);

    insert into tache (id, pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values (gen_random_uuid(), 'LUMECAV', 'Recoller les étiquettes ' || v_ligne.ref_cbdoo || ' · Batch ' || v_ligne.batch, 'recoller', v_c.id, p_ligne_id,
      jsonb_build_object('route', '/etiquettes/' || p_ligne_id), app.aujourd_hui(), current_time, true)
    on conflict do nothing;

    perform reception_action_log('j_reimprimer', 'ligne', p_ligne_id::text, v_ligne.version,
      jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('etiquettes_recoller', false)),
      'des étiquettes sont imprimées');
  else
    raise exception 'Fournir exactement un sachet ou une ligne';
  end if;
end;
$$;

-- Step 76. Étiquettes recollées, closes the "recoller" task.
create or replace function public.j_recolle_faite(p_ligne_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant ligne;
  v_c commande;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if not v_avant.etiquettes_recoller or v_avant.etiquettes_recollees is not null then raise exception 'Rien à confirmer'; end if;
  if not app.peut_modifier('J') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;
  update ligne set etiquettes_recollees = app.aujourd_hui(), carton_de_cote = false, version = version + 1 where id = p_ligne_id;

  update tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Fait'
  where ouverte and ligne_id = p_ligne_id and type = 'recoller';

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Étiquettes recollées', '', to_char(app.aujourd_hui(), 'DD/MM/YYYY'), '76', null, v_c.id, null, p_ligne_id);

  perform reception_action_log('j_recolle_faite', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('etiquettes_recollees', null, 'carton_de_cote', true)));
end;
$$;

-- ============================================================================
-- O, steps 60 to 61 : proposed names registry
-- ============================================================================

create or replace function public.o_ajouter_nom(p_nom text, p_origine text) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_id text;
begin
  if coalesce(trim(p_nom), '') = '' then raise exception 'Nom obligatoire'; end if;
  if not app.peut_modifier('O') then raise exception 'Pas les droits'; end if;

  v_id := 'n' || replace(gen_random_uuid()::text, '-', '');
  insert into nom_propose (id, nom, origine, ajoute_par, date, batch)
  values (v_id, p_nom, p_origine, app.role(), app.aujourd_hui(), null);

  perform reception_jl('Noms proposés', 'Nom ajouté', '', p_nom || ' (' || coalesce(p_origine, '') || ')', '60');
  perform reception_action_log('o_ajouter_nom', 'nom_propose', v_id, 0,
    jsonb_build_object('table', 'nom_propose', 'id', v_id, 'delete', true));

  return v_id;
end;
$$;

-- Not in the required RPC list by name, but "add and remove" is explicit in this screen's
-- deliverable text; a name can only be removed while it is still free.
create or replace function public.o_retirer_nom(p_nom_id text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant nom_propose;
begin
  select * into v_avant from nom_propose where id = p_nom_id for update;
  if not found then raise exception 'Nom introuvable'; end if;
  if v_avant.batch is not null then raise exception 'Nom déjà choisi'; end if;
  if not app.peut_modifier('O') then raise exception 'Pas les droits'; end if;

  delete from nom_propose where id = p_nom_id;
  perform reception_jl('Noms proposés', 'Nom retiré', v_avant.nom, '', '60');
  perform reception_action_log('o_retirer_nom', 'nom_propose', p_nom_id, 0,
    jsonb_build_object('table', 'nom_propose', 'id', p_nom_id, 'insert', jsonb_build_object(
      'id', v_avant.id, 'nom', v_avant.nom, 'origine', v_avant.origine, 'ajoute_par', v_avant.ajoute_par, 'date', v_avant.date, 'batch', v_avant.batch)));
end;
$$;

-- Step 61. Decision C1: the commit buttons stay LUMECAV only, even though screen O is
-- visible to Lukasz and Gauthier and the task goes to Gauthier. PLAN.md section 9, C1.
-- This is the one place a role literal legitimately appears in a server side assertion.
create or replace function public.o_choisir(p_ligne_id uuid, p_nom_id text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ligne ligne;
  v_nom nom_propose;
  v_c commande;
begin
  -- Decision C1 (PLAN.md section 9): mockup gates "Choisir ce nom" to LUMECAV only.
  if app.role() not in ('LUMECAV', 'Admin') then raise exception 'Réservé à : LUMECAV'; end if;

  select * into v_ligne from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  select * into v_nom from nom_propose where id = p_nom_id for update;
  if not found then raise exception 'Nom introuvable'; end if;
  if v_nom.batch is not null then raise exception 'Nom déjà choisi'; end if;
  if v_ligne.nom_propose_id is not null then raise exception 'Nom déjà proposé pour cette ligne'; end if;

  update nom_propose set batch = v_ligne.batch where id = p_nom_id;
  update ligne set nom_propose_id = p_nom_id, version = version + 1 where id = p_ligne_id;

  select * into v_c from commande where id = v_ligne.cmd_id;
  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_ligne.ref_fournisseur, 'Nom proposé', '',
    v_nom.nom || ' (' || coalesce(v_nom.origine, '') || ')', '61', null, v_c.id, null, p_ligne_id);

  perform reception_action_log('o_choisir', 'ligne', p_ligne_id::text, v_ligne.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('nom_propose_id', null),
      'aussi', jsonb_build_array(jsonb_build_object('table', 'nom_propose', 'where', jsonb_build_object('id', p_nom_id), 'set', jsonb_build_object('batch', null)))));
end;
$$;

-- Decision C1, same as o_choisir.
create or replace function public.o_proposer(p_ligne_id uuid, p_nom text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ligne ligne;
  v_id text;
  v_c commande;
begin
  if app.role() not in ('LUMECAV', 'Admin') then raise exception 'Réservé à : LUMECAV'; end if;
  if coalesce(trim(p_nom), '') = '' then raise exception 'Nom obligatoire'; end if;

  select * into v_ligne from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_ligne.nom_propose_id is not null then raise exception 'Nom déjà proposé pour cette ligne'; end if;

  v_id := 'n' || replace(gen_random_uuid()::text, '-', '');
  insert into nom_propose (id, nom, origine, ajoute_par, date, batch)
  values (v_id, p_nom, 'proposé par LUMECAV', app.role(), app.aujourd_hui(), v_ligne.batch);

  update ligne set nom_propose_id = v_id, version = version + 1 where id = p_ligne_id;

  select * into v_c from commande where id = v_ligne.cmd_id;
  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_ligne.ref_fournisseur, 'Nom proposé (saisi par LUMECAV)', '', p_nom, '61', null, v_c.id, null, p_ligne_id);

  perform reception_action_log('o_proposer', 'ligne', p_ligne_id::text, v_ligne.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('nom_propose_id', null),
      'aussi', jsonb_build_array(jsonb_build_object('table', 'nom_propose', 'where', jsonb_build_object('id', v_id), 'delete', true))));
end;
$$;

-- ============================================================================
-- Step 79 : sample evaluation. Exported to the client as `EvaluationEchantillons`, mounted
-- inside screen U and from a Mon poste task, not its own lettered screen.
-- ============================================================================

create or replace function public.ech_evaluer(p_reception_id text, p_lignes jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_avant reception;
  v_c commande;
  v_fournisseur text;
  v_objet text;
  v_n int;
  v_attendu int;
  v_ligne jsonb;
  v_rang int := 0;
  v_resume text;
  v_oui int;
begin
  select * into v_avant from reception where id = p_reception_id for update;
  if not found then raise exception 'Réception introuvable'; end if;
  if v_avant.ech_eval_le is not null then raise exception 'Déjà évalué'; end if;
  if not (
    (v_avant.ech_colis is not null and (v_avant.ech_colis ->> 'oui')::boolean and v_avant.ech_colis ->> 'photo' is not null)
    or (v_avant.echantillons and v_avant.photos_echantillons is not null)
  ) then
    raise exception 'Aucune évaluation attendue pour cette réception';
  end if;
  if not app.peut_modifier('G') then raise exception 'Pas les droits'; end if;

  v_attendu := greatest(1, coalesce((v_avant.ech_colis ->> 'nombre')::int, v_avant.ech_nombre, 1));
  select jsonb_array_length(p_lignes) into v_n;
  if v_n <> v_attendu then raise exception 'Nombre d''échantillons incohérent'; end if;

  for v_ligne in select * from jsonb_array_elements(p_lignes) loop
    if not (v_ligne ? 'type' and v_ligne ? 'taille' and v_ligne ? 'note' and v_ligne ? 'menu'
      and length(coalesce(v_ligne ->> 'type', '')) > 0 and length(coalesce(v_ligne ->> 'taille', '')) > 0
      and (v_ligne ->> 'note') is not null and length(coalesce(v_ligne ->> 'menu', '')) > 0) then
      raise exception 'Type, taille, note et menu pour chaque échantillon.';
    end if;
    v_rang := v_rang + 1;
    insert into echantillon (id, reception_id, rang, nom, type, taille, aspect, odeur, gout, note, menu, commentaire)
    values (gen_random_uuid(), p_reception_id, v_rang, v_ligne ->> 'nom', v_ligne ->> 'type', v_ligne ->> 'taille',
      v_ligne ->> 'aspect', v_ligne ->> 'odeur', v_ligne ->> 'gout', (v_ligne ->> 'note')::int, v_ligne ->> 'menu', v_ligne ->> 'commentaire');
  end loop;

  update reception set ech_eval_le = app.aujourd_hui(), ech_eval_par = app.role(), version = version + 1
  where id = p_reception_id;

  v_c := null;
  if v_avant.cmd_id is not null then select * into v_c from commande where id = v_avant.cmd_id; end if;
  v_objet := case when v_c.id is not null then 'Commande ' || v_c.id else 'Réception ' || p_reception_id end;
  select nom into v_fournisseur from fournisseur where id = v_avant.fournisseur_id;

  select string_agg(e.rang || '. ' || coalesce(e.nom, 'sans nom') || ' · ' || e.type || ' · ' || e.taille || ' · ' || e.note || '/10 · menu ' || e.menu, ' ; ' order by e.rang)
    into v_resume from echantillon e where e.reception_id = p_reception_id;
  perform reception_jl(v_objet, 'Échantillons évalués (' || p_reception_id || ')', '', v_resume, '79', null, v_c.id, p_reception_id);

  update tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Échantillons évalués'
  where ouverte and type = 'ech_eval' and (reception_id = p_reception_id or titre like '%· ' || p_reception_id);

  select count(*) into v_oui from echantillon where reception_id = p_reception_id and menu = 'Oui';

  insert into notification (id, col, canal, mention, titre, lignes, cmd_id, reception_id, pour, tache_titre, tache_type, driver)
  select gen_random_uuid(), '79', '#reception', array['@Lukasz'], 'Échantillons évalués',
    array['Fournisseur : ' || coalesce(v_fournisseur, ''), 'N° réception : ' || p_reception_id || coalesce(' · N° commande : ' || v_c.id, ''),
      'Échantillons : ' || v_n || ', à rajouter au menu : ' || v_oui],
    v_c.id, p_reception_id, 'Lukasz', 'Échantillons ' || coalesce(v_fournisseur, '') || ' : décider · ' || p_reception_id, 'ech_decision', 'log';

  -- Step 79 is the positive example of the task rule: Lukasz has a real decision to make.
  insert into tache (id, pour, titre, type, cmd_id, reception_id, lien, date, heure, ouverte)
  values (gen_random_uuid(), 'Lukasz', 'Échantillons ' || coalesce(v_fournisseur, '') || ' : décider · ' || p_reception_id, 'ech_decision', v_c.id, p_reception_id,
    jsonb_build_object('route', '/parcours', 'params', jsonb_build_object('id', coalesce(v_c.id, p_reception_id))), app.aujourd_hui(), current_time, true)
  on conflict do nothing;

  if v_c.id is not null then perform verifier_cloture(v_c.id); end if;

  -- Step 79 has no "Corriger cette étape": a known, documented gap, not an oversight.
  perform reception_action_log('ech_evaluer', 'reception', p_reception_id, v_avant.version,
    jsonb_build_object('table', 'reception', 'id', p_reception_id, 'set', jsonb_build_object('ech_eval_le', null, 'ech_eval_par', null)),
    'un message Slack est parti');
end;
$$;

-- ============================================================================
-- Step 80 : order closure, automatic, gated on peutCloturer (domain/verdict.ts's SQL twin)
-- ============================================================================

create or replace function public.verifier_cloture(p_cmd_id text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_c commande;
  v_ok boolean;
begin
  select * into v_c from commande where id = p_cmd_id for update;
  if not found then return; end if;
  if v_c.statut <> 'Réception en cours' then return; end if;

  if exists (
    select 1 from reception r
    where r.cmd_id = p_cmd_id and r.ech_eval_le is null
      and ((r.ech_colis is not null and (r.ech_colis ->> 'oui')::boolean and r.ech_colis ->> 'photo' is not null)
        or (r.echantillons and r.photos_echantillons is not null))
  ) then
    return; -- step 79 is a hard gate
  end if;

  select bool_and(
      l.pret_a_produire in ('Prêt à produire', 'Retour fournisseur', 'Pas reçu')
      and (l.pret_a_produire = 'Pas reçu' or l.ref_cbdoo is not null)
      and (l.nouveau <> 'oui' or l.pret_a_produire <> 'Prêt à produire' or exists (
        select 1 from fiche_produit f where f.ligne_id = l.id and f.statut in ('En ligne', 'Terminé')
      ))
    ) into v_ok
  from ligne l where l.cmd_id = p_cmd_id;

  if v_ok is not true then return; end if;

  update commande set statut = 'Clôturée', date_cloture = app.aujourd_hui(), version = version + 1 where id = p_cmd_id;
  perform reception_jl('Commande ' || p_cmd_id, 'Statut commande', 'Réception en cours', 'Clôturée', '80', 'Automatique', p_cmd_id);
end;
$$;

grant execute on function public.f_nouvelle() to authenticated;
grant execute on function public.f_photo_etiquette(text, text, text, text, text) to authenticated;
grant execute on function public.f_colis_abime(text, boolean, text) to authenticated;
grant execute on function public.f_video(text, boolean) to authenticated;
grant execute on function public.f_aucune_commande(text) to authenticated;
grant execute on function public.f_aucune_commande_corriger(text) to authenticated;
grant execute on function public.f_photos_ech(text, text) to authenticated;
grant execute on function public.relier(text, text) to authenticated;
grant execute on function public.relier_corriger(text) to authenticated;
grant execute on function public.g_ech(text, boolean) to authenticated;
grant execute on function public.g_ech_nombre(text, int) to authenticated;
grant execute on function public.g_ech_photo(text, text) to authenticated;
grant execute on function public.g_presence(uuid, text) to authenticated;
grant execute on function public.g_analyse(uuid, text) to authenticated;
grant execute on function public.g_analyse_fichier(uuid, text) to authenticated;
grant execute on function public.h_pesee(uuid, text, numeric, boolean) to authenticated;
grant execute on function public.h_checklist(uuid, jsonb, boolean) to authenticated;
grant execute on function public.h_sachets(uuid, text, text, boolean) to authenticated;
grant execute on function public.h_photo(uuid, text) to authenticated;
grant execute on function public.h_caracteristiques(uuid, jsonb) to authenticated;
grant execute on function public.h_valider_controle(uuid) to authenticated;
grant execute on function public.h_proposer_nom(uuid) to authenticated;
grant execute on function public.h_corriger_controle(uuid) to authenticated;
grant execute on function public.h_grammage(uuid, int) to authenticated;
grant execute on function public.h_commentaire(uuid, text) to authenticated;
grant execute on function public.i_trancher(uuid, text, text) to authenticated;
grant execute on function public.i_corriger(uuid) to authenticated;
grant execute on function public.j_imprimer(uuid) to authenticated;
grant execute on function public.j_etiquettes_collees(uuid) to authenticated;
grant execute on function public.j_attendre_nom(uuid) to authenticated;
grant execute on function public.j_reimprimer(text, uuid) to authenticated;
grant execute on function public.j_recolle_faite(uuid) to authenticated;
grant execute on function public.o_ajouter_nom(text, text) to authenticated;
grant execute on function public.o_retirer_nom(text) to authenticated;
grant execute on function public.o_choisir(uuid, text) to authenticated;
grant execute on function public.o_proposer(uuid, text) to authenticated;
grant execute on function public.ech_evaluer(text, jsonb) to authenticated;
grant execute on function public.verifier_cloture(text) to authenticated;
