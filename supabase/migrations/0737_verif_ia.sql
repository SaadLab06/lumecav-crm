-- 0737_verif_ia.sql
-- Wave 14, lane woo: docs/wave14/woo.md, gap P1-2 (the two AI page checks never show a
-- fake green).
--
-- Steps 85 (Vérification IA de la description) and 92 (Second contrôle IA de la fiche) were
-- computed in the browser by a canned driver and posted as they were: an empty list of points
-- was stored and shown as a green OK although nothing had read the page. From here:
--
--   * The stored report carries `verifie`. Only a verified report can be OK or list points.
--     A report that could not be made is stored `{verifie: false, raison}` and shows orange
--     "Non vérifié" on the sheet; it sends no Slack, opens no task and leaves any open verif
--     or controle2 task open.
--   * On the real clock a verified report comes only from the server (the service key, used
--     by supabase/functions/verifier-fiche). A signed-in person may still record
--     "non vérifié", never "vérifié". The simulated clock keeps the demo drivers working.
--   * The service key must name the person who clicked (p_acteur), and that person must hold
--     modifier on K: action_log.acteur is that person, so Retour keeps working per person.
--   * `non_verifies` lists the sub-checks the service could not make (Drive origin of the
--     photos, the homepage carousel, while Lukasz has not said how). A report with such items
--     and no points is not OK either: the sheet says what was not checked. It sends no Slack
--     but closes an open verif or controle2 task (review fix): what is left unchecked is not
--     Gauthier's or Karol's to fix, and a task no CRM click resolves must not stay in Mon poste.
--   * The stored date is always app.aujourd_hui(); p_date is kept in the signature for old
--     callers and ignored, as 0707 did with p_aujourdhui.
--
-- Both functions are dropped and recreated because the signature grows (named arguments
-- through PostgREST: an old client sending p_ligne_id, p_points, p_date still resolves, and
-- records "non vérifié" since p_verifie defaults to false). Bodies are copied from
-- 0707_c2_et_qualite.sql (equal to the live definitions) and changed where a `0737:` comment
-- says so. Re-appliable. Never an em dash.

-- Who may act on a screen, for a given role rather than the caller's. The service key has no
-- profile of its own: the RPCs below ask it about the person the Edge Function names.
-- 0740_comptes_2fa.sql creates the same function (who must use a second factor). Body, grants
-- and comment are identical in both files, character for character, so whichever runs last
-- leaves the same object.
create or replace function app.peut_modifier_role(p_role public.role_app, p_ecran character)
returns boolean
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select coalesce(
    p_role = 'Admin'::public.role_app
      or exists (select 1 from public.acces a
                  where a.ecran = p_ecran and a.role = p_role and a.niveau = 'modifier'::public.niveau_acces),
    false)
$$;

revoke all on function app.peut_modifier_role(public.role_app, character) from public, anon, authenticated;
grant execute on function app.peut_modifier_role(public.role_app, character) to service_role;

comment on function app.peut_modifier_role(public.role_app, character) is
  'app.peut_modifier for a named role, same Admin short-circuit (C2 exception). 0737: the service key writing on behalf of a person (verifier-fiche). 0740: who must use a second factor (app.mfa_obligatoire).';

-- The shared part of the two checks: who is writing, and is a verified report allowed.
-- Returns the actor (uuid) and role; raises when refused.
create or replace function app.auteur_verification(p_verifie boolean, p_acteur uuid,
                                                   out o_acteur uuid, out o_role public.role_app)
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
begin
  if coalesce(auth.jwt() ->> 'role', '') = 'service_role' then
    if p_acteur is null then
      raise exception 'Vérification : la personne qui a cliqué est obligatoire' using errcode = '22023';
    end if;
    select p.role into o_role from public.profil p where p.id = p_acteur;
    if o_role is null or not app.peut_modifier_role(o_role, 'K') then
      raise exception 'Non autorisé sur l''écran K' using errcode = '42501';
    end if;
    o_acteur := p_acteur;
    return;
  end if;

  if not app.peut_modifier('K') then
    raise exception 'Non autorisé sur l''écran K';
  end if;
  if p_acteur is not null and p_acteur is distinct from auth.uid() then
    raise exception 'Vérification : on ne signe que pour soi' using errcode = '42501';
  end if;
  if p_verifie and public.horloge_reelle() then
    raise exception 'Vérification IA : seul le service de vérification enregistre un résultat vérifié'
      using errcode = '42501',
            hint = 'Sur l''horloge réelle, un résultat vérifié vient de la fonction verifier-fiche (clé service).';
  end if;
  o_acteur := auth.uid();
  o_role := app.role();
end;
$$;

revoke all on function app.auteur_verification(boolean, uuid) from public, anon, authenticated;
grant execute on function app.auteur_verification(boolean, uuid) to service_role;

-- The jsonb both RPCs store, and the Journal wording.
create or replace function app.rapport_verification(p_points text[], p_verifie boolean, p_raison text,
                                                    p_non_verifies text[])
returns jsonb
language sql
stable
set search_path = public, pg_catalog
as $$
  select case
    when p_verifie then
      jsonb_build_object(
        'points', to_jsonb(coalesce(p_points, array[]::text[])),
        'date', app.aujourd_hui(),
        'verifie', true)
      || case when coalesce(array_length(p_non_verifies, 1), 0) > 0
              then jsonb_build_object('non_verifies', to_jsonb(p_non_verifies)) else '{}'::jsonb end
    else
      jsonb_build_object(
        'points', '[]'::jsonb,
        'date', app.aujourd_hui(),
        'verifie', false,
        'raison', coalesce(nullif(btrim(coalesce(p_raison, '')), ''), 'vérification non faite'))
  end
$$;

revoke all on function app.rapport_verification(text[], boolean, text, text[]) from public, anon, authenticated;
grant execute on function app.rapport_verification(text[], boolean, text, text[]) to service_role;

drop function if exists public.k_verif_ia(uuid, text[], date);
drop function if exists public.k_verif_ia(uuid, text[], date, boolean, text, uuid, text[]);

create function public.k_verif_ia(p_ligne_id uuid, p_points text[], p_date date default null,
                                  p_verifie boolean default false, p_raison text default null,
                                  p_acteur uuid default null, p_non_verifies text[] default null)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_ligne   public.ligne%rowtype;
  v_fiche   public.fiche_produit%rowtype;
  v_thread  text;
  v_liste   text;
  v_titre   text;
  v_auteur  record;
  v_rapport jsonb;
  v_points  text[];
  v_nv      text[];
begin
  -- 0737: who writes, and whether a verified report is allowed (see the header).
  select * into v_auteur from app.auteur_verification(coalesce(p_verifie, false), p_acteur);

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.lien_wp is null then
    raise exception 'Fiche produit introuvable ou pas encore rédigée';
  end if;

  select coalesce(np.nom, v_ligne.ref_fournisseur) into v_thread
    from public.nom_propose np where np.id = v_ligne.nom_propose_id;
  v_thread := coalesce(v_thread, v_ligne.ref_fournisseur);

  -- 0737: a report that was not made carries no points.
  v_rapport := app.rapport_verification(p_points, coalesce(p_verifie, false), p_raison, p_non_verifies);
  v_points := case when coalesce(p_verifie, false) then coalesce(p_points, array[]::text[]) else array[]::text[] end;
  v_nv := case when coalesce(p_verifie, false) then coalesce(p_non_verifies, array[]::text[]) else array[]::text[] end;
  v_liste := array_to_string(v_points, ', ');

  update public.fiche_produit
     set verif_ia = v_rapport,
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values ('Automatique', app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Vérification IA de la description', '',
          case when not coalesce(p_verifie, false) then 'Non vérifié : ' || (v_rapport ->> 'raison')  -- 0737
               when v_liste <> '' then v_liste
               when coalesce(array_length(v_nv, 1), 0) > 0 then 'OK sauf, non vérifié : ' || array_to_string(v_nv, ', ')
               else 'OK' end,
          '85', v_ligne.cmd_id, p_ligne_id);

  if not coalesce(p_verifie, false) then
    -- 0737: nothing was checked. No Slack, no new task, an open task stays open.
    null;
  elsif v_liste = '' then
    -- 0737: no point left. A partial report closes the task too, with its own reason.
    update public.tache
       set ouverte = false, retiree_le = app.aujourd_hui(),
           raison = case when coalesce(array_length(v_nv, 1), 0) > 0 then 'Vérification relancée : plus de point'
                         else 'Vérification relancée OK' end
     where ouverte and ligne_id = p_ligne_id and type = 'verif';
  else
    v_titre := 'Description à corriger ' || coalesce(v_ligne.ref_cbdoo, v_thread);

    insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
    values ('85', '#produits', array['@Gauthier'], 'Thread ' || v_thread,
            array['Vérification IA : ' || v_liste || '. Gauthier, à corriger'],
            v_ligne.cmd_id, p_ligne_id, 'Gauthier', v_titre, 'verif');

    insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values ('Gauthier', v_titre, 'verif', v_ligne.cmd_id, p_ligne_id,
            jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
            app.aujourd_hui(), current_time, true)
    on conflict do nothing;
  end if;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (v_auteur.o_acteur, v_auteur.o_role, 'k_verif_ia', 'fiche_produit', p_ligne_id::text, v_fiche.version,  -- 0737
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('verif_ia', v_fiche.verif_ia)
          ),
          case when v_liste = '' then null else 'un message Slack est parti' end);

  return v_rapport;
end;
$function$;

drop function if exists public.k_controle2(uuid, text[], date);
drop function if exists public.k_controle2(uuid, text[], date, boolean, text, uuid, text[]);

create function public.k_controle2(p_ligne_id uuid, p_points text[], p_date date default null,
                                   p_verifie boolean default false, p_raison text default null,
                                   p_acteur uuid default null, p_non_verifies text[] default null)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_ligne   public.ligne%rowtype;
  v_fiche   public.fiche_produit%rowtype;
  v_thread  text;
  v_liste   text;
  v_titre   text;
  v_auteur  record;
  v_rapport jsonb;
  v_points  text[];
  v_nv      text[];
begin
  -- 0737: who writes, and whether a verified report is allowed (see the header).
  select * into v_auteur from app.auteur_verification(coalesce(p_verifie, false), p_acteur);

  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then
    raise exception 'Ligne introuvable';
  end if;

  select * into v_fiche from public.fiche_produit where ligne_id = p_ligne_id for update;
  if not found or v_fiche.statut <> 'Terminé' then
    raise exception 'Fiche pas encore terminée';
  end if;

  select coalesce(np.nom, v_ligne.ref_fournisseur) into v_thread
    from public.nom_propose np where np.id = v_ligne.nom_propose_id;
  v_thread := coalesce(v_thread, v_ligne.ref_fournisseur);

  v_rapport := app.rapport_verification(p_points, coalesce(p_verifie, false), p_raison, p_non_verifies);
  v_points := case when coalesce(p_verifie, false) then coalesce(p_points, array[]::text[]) else array[]::text[] end;
  v_nv := case when coalesce(p_verifie, false) then coalesce(p_non_verifies, array[]::text[]) else array[]::text[] end;
  v_liste := array_to_string(v_points, ', ');

  update public.fiche_produit
     set controle2 = v_rapport,
         version = version + 1
   where ligne_id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values ('Automatique', app.aujourd_hui(), current_time,
          'Fiche produit ' || coalesce(v_ligne.ref_cbdoo, v_thread),
          'Second contrôle IA de la fiche', '',
          case when not coalesce(p_verifie, false) then 'Non vérifié : ' || (v_rapport ->> 'raison')  -- 0737
               when v_liste <> '' then v_liste
               when coalesce(array_length(v_nv, 1), 0) > 0 then 'OK sauf, non vérifié : ' || array_to_string(v_nv, ', ')
               else 'OK' end,
          '92', v_ligne.cmd_id, p_ligne_id);

  if not coalesce(p_verifie, false) then
    -- 0737: nothing was checked. No Slack, no new task, an open task stays open.
    null;
  elsif v_liste = '' then
    -- 0737: no point left. A partial report closes the task too, with its own reason.
    update public.tache
       set ouverte = false, retiree_le = app.aujourd_hui(),
           raison = case when coalesce(array_length(v_nv, 1), 0) > 0 then 'Contrôle relancé : plus de point'
                         else 'Contrôle relancé OK' end
     where ouverte and ligne_id = p_ligne_id and type = 'controle2';
  else
    v_titre := 'Fiche à corriger ' || coalesce(v_ligne.ref_cbdoo, v_thread);

    insert into public.notification (col, canal, mention, titre, lignes, cmd_id, ligne_id, pour, tache_titre, tache_type)
    values ('92', '#produits', array['@Karol'], 'Thread ' || v_thread,
            array['Second contrôle : ' || v_liste || '. Karol, à corriger'],
            v_ligne.cmd_id, p_ligne_id, 'Karol', v_titre, 'controle2');

    insert into public.tache (pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values ('Karol', v_titre, 'controle2', v_ligne.cmd_id, p_ligne_id,
            jsonb_build_object('route', '/produits', 'params', jsonb_build_object('ligne', p_ligne_id)),
            app.aujourd_hui(), current_time, true)
    on conflict do nothing;
  end if;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse, externe)
  values (v_auteur.o_acteur, v_auteur.o_role, 'k_controle2', 'fiche_produit', p_ligne_id::text, v_fiche.version,  -- 0737
          jsonb_build_object(
            'table', 'fiche_produit', 'id', p_ligne_id,
            'set', jsonb_build_object('controle2', v_fiche.controle2)
          ),
          case when v_liste = '' then null else 'un message Slack est parti' end);

  return v_rapport;
end;
$function$;

comment on function public.k_verif_ia(uuid, text[], date, boolean, text, uuid, text[]) is
  '0737: step 85 report. verifie false = Non vérifié (no Slack, no task). On the real clock a verified report comes only from the service key naming p_acteur (verifier-fiche).';
comment on function public.k_controle2(uuid, text[], date, boolean, text, uuid, text[]) is
  '0737: step 92 report, same rules as k_verif_ia.';

revoke all on function public.k_verif_ia(uuid, text[], date, boolean, text, uuid, text[]) from public, anon;
revoke all on function public.k_controle2(uuid, text[], date, boolean, text, uuid, text[]) from public, anon;
grant execute on function public.k_verif_ia(uuid, text[], date, boolean, text, uuid, text[]) to authenticated, service_role;
grant execute on function public.k_controle2(uuid, text[], date, boolean, text, uuid, text[]) to authenticated, service_role;
