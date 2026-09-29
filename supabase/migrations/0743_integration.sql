-- 0743_integration.sql
-- Wave 14 integration: the database half of the lanes' hand-offs that target functions
-- older than wave 14 (docs/wave14/integration.md). Each function is redefined from its
-- latest body, checked against the live one, and differs only where marked. CREATE OR
-- REPLACE keeps owner, grants and comments; the search_path matches what the live
-- functions carry (public, pg_catalog). Re-appliable.
--
-- 1. app.retour_refus (0601, never redefined since): the refusal text while Slack is off
--    (docs/wave14/slack.md, F12, option A, the owner's default: wording only). Every RPC
--    that queues a Slack message writes externe = 'un message Slack est parti' in
--    action_log, and Retour answered "Impossible: un message Slack est parti" although,
--    until the drain of 0730 is switched on, nothing has left. Both tables default
--    created_at to now(), the transaction timestamp, so the rows an action queued share its
--    created_at. While none of them is sent, the refusal now says the message waits, or,
--    once the drain gave every one of them up (abandonne_le, which includes the backlog
--    app.slack_activer skips), that it was planned and will not leave. The undo stays
--    refused either way (option B, withdrawing the queued message, needs Lukasz's yes). public.retour() (0601, never redefined since) had its own copy of the
--    externe refusal: it now raises app.retour_refus's text, so the RPC and the button
--    (retour_etat) always say the same thing.
-- 2. public.h_proposer_nom (0300, never redefined since), step 63 Journal row: "thread Slack
--    produit demandé" instead of "créé". The thread only exists once Slack is live and the
--    first #produits message of the line is delivered (app.slack_fil, 0730).
--
-- Never an em dash.

-- ---------------------------------------------------------------------------
-- 1. app.retour_refus: body of 0601, the externe line only.
-- ---------------------------------------------------------------------------

create or replace function app.retour_refus(p_action public.action_log)
  returns text
  language plpgsql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_table   text;
  v_version integer;
  v_role    public.role_app := app.role();
  v_parti   boolean;
  v_attend  boolean;
  v_trace   boolean;
begin
  if p_action.id is null then return 'Rien à annuler'; end if;
  -- Wave 14 (0743): a queued Slack message is not "parti" until the drain delivered it. The
  -- rows the action queued share its created_at. One sent: "est parti", as before. Else one
  -- still pending: it waits. Else every row was given up (abandonne_le: the backlog skipped
  -- by app.slack_activer, 8 failed tries, a channel never mapped): it will never leave. Else
  -- no row at all: purged 90 days after being sent or given up (0731; a pending row is never
  -- purged), so only "était prévu" is known to be true.
  if p_action.externe = 'un message Slack est parti' then
    select coalesce(bool_or(n.sent_at is not null), false),
           coalesce(bool_or(n.sent_at is null and n.abandonne_le is null), false),
           count(*) > 0
      into v_parti, v_attend, v_trace
      from public.notification n
     where n.created_at = p_action.created_at;
    if not v_parti and v_attend then
      return 'Impossible: un message Slack attend l''envoi';
    elsif not v_parti and v_trace then
      return 'Impossible: un message Slack était prévu, il ne partira pas';
    elsif not v_parti then
      return 'Impossible: un message Slack était prévu';
    end if;
  end if;
  if p_action.externe is not null then
    return 'Impossible: ' || p_action.externe;
  end if;

  v_table := app.scope_table(p_action.scope_type);
  if v_table is null then return 'Impossible: portée inconnue'; end if;

  -- Same compare as retour(), without the lock: this one only paints a button.
  if app.scope_versionne(v_table) then
    execute format('select version from public.%I where %I::text = $1', v_table, app.scope_cle(v_table))
      into v_version using p_action.scope_id;
    if v_version is null then return 'Impossible: la ligne visée n''existe plus'; end if;
    if v_version <> coalesce(p_action.scope_version, -1) + 1 then
      return 'Impossible: quelqu''un d''autre a agi depuis';
    end if;
  end if;

  if exists (
    select 1 from public.journal j
     where j.created_at > p_action.created_at
       and j.qui is not null
       and j.qui::text <> v_role::text
       and j.qui::text <> 'Automatique'
       and (
         (p_action.scope_type = 'commande'      and j.cmd_id = p_action.scope_id) or
         (p_action.scope_type = 'reception'     and j.reception_id = p_action.scope_id) or
         (p_action.scope_type in ('ligne', 'fiche_produit') and j.ligne_id::text = p_action.scope_id)
       )
  ) then
    return 'Impossible: quelqu''un d''autre a agi depuis';
  end if;

  return null;
end;
$$;

-- public.retour(): body of 0601, the externe refusal only.

create or replace function public.retour()
  returns text
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_a       public.action_log;
  v_role    public.role_app := app.role();
  v_version integer;
  v_table   text;
  v_date    date := app.aujourd_hui();
  v_resume  text;
begin
  if v_role is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;

  select * into v_a
    from public.action_log
   where acteur = auth.uid() and annule_le is null
   order by id desc
   limit 1;
  if not found then
    raise exception 'Rien à annuler';
  end if;

  -- Wave 14 (0743): the refusal text comes from app.retour_refus, as the button's does, so a
  -- queued Slack message that has not left says so here too.
  if v_a.externe is not null then
    raise exception '%', app.retour_refus(v_a);
  end if;

  v_table := app.scope_table(v_a.scope_type);
  if v_table is null then
    raise exception 'Impossible: portée inconnue (%)', v_a.scope_type;
  end if;

  -- Locks the row, then compares. Skipped for the three aggregates with no version column,
  -- which fall back to the journal check below.
  v_version := app.scope_lock(v_a.scope_type, v_a.scope_id);
  if v_version is not null and v_version <> coalesce(v_a.scope_version, -1) + 1 then
    raise exception 'Impossible: quelqu''un d''autre a agi depuis';
  end if;

  if exists (
    select 1 from public.journal j
     where j.created_at > v_a.created_at
       and j.qui is not null
       and j.qui::text <> v_role::text
       and j.qui::text <> 'Automatique'
       and (
         (v_a.scope_type = 'commande'  and j.cmd_id = v_a.scope_id) or
         (v_a.scope_type = 'reception' and j.reception_id = v_a.scope_id) or
         (v_a.scope_type in ('ligne', 'fiche_produit') and j.ligne_id::text = v_a.scope_id)
       )
  ) then
    raise exception 'Impossible: quelqu''un d''autre a agi depuis';
  end if;

  perform app.appliquer_inverse(v_a.inverse);
  perform app.scope_bump(v_a.scope_type, v_a.scope_id);

  v_resume := app.retour_libelle(v_a.action);

  -- Undo is itself journaled, as the spec requires.
  perform app.jl(
    'Retour', 'Dernière action annulée', '', v_resume, '', v_date, null,
    case when v_a.scope_type = 'commande' then v_a.scope_id else null end,
    case when v_a.scope_type = 'reception' then v_a.scope_id else null end,
    case when v_a.scope_type in ('ligne', 'fiche_produit') then v_a.scope_id::uuid else null end
  );

  update public.action_log
     set annule_le = now(), annule_par = auth.uid()
   where id = v_a.id;

  return v_resume;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. public.h_proposer_nom: body of 0300, the step 63 Journal text only.
-- ---------------------------------------------------------------------------

create or replace function public.h_proposer_nom(p_ligne_id uuid) returns void
language plpgsql security definer set search_path = public, pg_catalog as $$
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
    'Caractéristiques remplies, thread Slack produit demandé', '63', 'Automatique', v_c.id, null, p_ligne_id);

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

notify pgrst, 'reload schema';
