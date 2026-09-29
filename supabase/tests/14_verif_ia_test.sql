-- supabase/tests/14_verif_ia_test.sql
-- Wave 14, lane woo (migration 0737): docs/wave14/woo.md, gap P1-2.
--
-- The two AI page checks (steps 85 and 92) store `verifie`. A report that was not made is
-- "Non vérifié": no Slack, no task, an open task stays open. A verified report with no point
-- but some sub-checks not made ("partiel") sends no Slack and closes an open task: what is
-- left unchecked is not the person's to fix (review fix). On the real clock a verified
-- report only comes from the service key naming a person who holds K; a signed-in person can
-- still record "non vérifié". The points path and the OK path are unchanged. The stored date
-- is the CRM's own day whatever p_date says. Everything rolls back.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

create function pg_temp.entrer(p_role text) returns void language plpgsql as $$
declare v_id uuid;
begin
  if p_role = 'service_role' then
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    perform set_config('role', 'service_role', true);
  else
    select id into v_id from public.profil where role::text = p_role;
    if v_id is null then raise exception 'profil inconnu %', p_role; end if;
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
    perform set_config('role', 'authenticated', true);
  end if;
end $$;

create function pg_temp.comme(p_role text, p_sql text) returns text language plpgsql as $$
declare v_res text;
begin
  perform pg_temp.entrer(p_role);
  execute 'select ' || p_sql into v_res;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end $$;

create function pg_temp.essai(p_role text, p_sql text) returns text language plpgsql as $$
declare v_res text;
begin
  perform pg_temp.entrer(p_role);
  begin
    execute p_sql;
    v_res := 'ok';
  exception when others then
    v_res := sqlstate || ':' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end $$;

create function pg_temp.uid(p_role text) returns uuid language sql as $$
  select id from public.profil where role::text = p_role
$$;

-- The last Journal value of a check for a line.
create function pg_temp.journal(p_ligne uuid, p_col text) returns text language sql as $$
  select nouvelle from public.journal where ligne_id = p_ligne and col = p_col order by id desc limit 1
$$;

select no_plan();

update app.horloge set aujourd_hui = '2026-09-20', reel = false;

insert into public.commande (id, date_creation, statut, cree_par, mode, fournisseur_id)
values ('CMD-TEST-VIA', '2026-09-15', 'Réception en cours', 'Lukasz', 'Devis', 'f1');
insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, quantite_recue_kg, prix_achat_g, categorie,
                          type_produit, nouveau, batch, ref_cbdoo, photo_produit)
values
  ('e0000000-0000-4000-8000-000000000001', 'CMD-TEST-VIA', 'Verif',    1, 1, 0.4, 'Cher', 'Fleur', 'oui', 'V01', 'ZZV VERIF', 'p.jpg'),
  ('e0000000-0000-4000-8000-000000000002', 'CMD-TEST-VIA', 'Controle', 1, 1, 0.4, 'Cher', 'Fleur', 'oui', 'V02', 'ZZV CONTROLE', 'p.jpg');
insert into public.fiche_produit (ligne_id, statut, statut_depuis, lien_wp, id_woo)
values
  ('e0000000-0000-4000-8000-000000000001', 'Fiche rédigée', '2026-09-18', 'https://cbdoo.fr/produit/zzv-verif/', null),
  ('e0000000-0000-4000-8000-000000000002', 'Terminé',       '2026-09-18', 'https://cbdoo.fr/produit/zzv-controle/', null);

-- ===========================================================================================
-- 1. Simulated clock: the demo drivers may still post a verified report.
-- ===========================================================================================

-- Points (verified): unchanged path, Slack and a task for Gauthier.
select is(pg_temp.comme('Gauthier',
  $$public.k_verif_ia('e0000000-0000-4000-8000-000000000001', array['orthographe : 2 fautes'], p_verifie => true)$$)::jsonb,
  '{"points":["orthographe : 2 fautes"],"date":"2026-09-20","verifie":true}'::jsonb,
  'step 85: a verified report with points is stored and returned');
select is(pg_temp.journal('e0000000-0000-4000-8000-000000000001', '85'), 'orthographe : 2 fautes',
  'step 85: the Journal lists the points');
select is((select count(*)::int from public.notification where ligne_id = 'e0000000-0000-4000-8000-000000000001' and col = '85'), 1,
  'step 85: points send the Slack');
select is((select count(*)::int from public.tache where ligne_id = 'e0000000-0000-4000-8000-000000000001' and type = 'verif' and ouverte), 1,
  'step 85: points open the verif task for Gauthier');

-- Non vérifié: stored as such, no Slack, the open task stays open, Retour stays possible.
select is(pg_temp.comme('Gauthier',
  $$public.k_verif_ia('e0000000-0000-4000-8000-000000000001', array['ignoré'], p_verifie => false,
                      p_raison => 'service de vérification indisponible')$$)::jsonb,
  '{"points":[],"date":"2026-09-20","verifie":false,"raison":"service de vérification indisponible"}'::jsonb,
  'non vérifié: stored with its reason and no points');
select is(pg_temp.journal('e0000000-0000-4000-8000-000000000001', '85'), 'Non vérifié : service de vérification indisponible',
  'non vérifié: the Journal says so');
select is((select count(*)::int from public.notification where ligne_id = 'e0000000-0000-4000-8000-000000000001' and col = '85'), 1,
  'non vérifié: no new Slack');
select is((select count(*)::int from public.tache where ligne_id = 'e0000000-0000-4000-8000-000000000001' and type = 'verif' and ouverte), 1,
  'non vérifié: the open verif task stays open');
select is((select externe from public.action_log where action = 'k_verif_ia'
            and scope_id = 'e0000000-0000-4000-8000-000000000001' order by id desc limit 1), null,
  'non vérifié: nothing left the building, Retour allowed');

-- An old client (p_ligne_id, p_points, p_date) can no longer store a green OK.
select is(pg_temp.comme('Gauthier',
  $$public.k_verif_ia(p_ligne_id => 'e0000000-0000-4000-8000-000000000001', p_points => array[]::text[], p_date => '2020-01-01')$$)::jsonb,
  '{"points":[],"date":"2026-09-20","verifie":false,"raison":"vérification non faite"}'::jsonb,
  'old call shape: recorded non vérifié, and the date is the CRM day, not p_date');

-- Verified with some checks not made: not OK, no Slack, but nothing left for Gauthier to fix.
select is(pg_temp.comme('Gauthier',
  $$public.k_verif_ia('e0000000-0000-4000-8000-000000000001', array[]::text[], p_verifie => true,
                      p_non_verifies => array['cohérence : caractéristiques absentes'])$$)::jsonb ->> 'non_verifies',
  '["cohérence : caractéristiques absentes"]', 'partial: the sub-checks not made are stored');
select is(pg_temp.journal('e0000000-0000-4000-8000-000000000001', '85'), 'OK sauf, non vérifié : cohérence : caractéristiques absentes',
  'partial: the Journal does not say OK');
select is((select count(*)::int from public.tache where ligne_id = 'e0000000-0000-4000-8000-000000000001' and type = 'verif' and ouverte), 0,
  'partial: no point left, the open verif task closes (the unchecked items are not Gauthier''s to fix)');
select is((select raison from public.tache where ligne_id = 'e0000000-0000-4000-8000-000000000001' and type = 'verif'
            order by created_at desc limit 1), 'Vérification relancée : plus de point', 'partial: the task says why it closed');
select is((select count(*)::int from public.notification where ligne_id = 'e0000000-0000-4000-8000-000000000001' and col = '85'), 1,
  'partial: no new Slack');

-- Points again: the task comes back.
select pg_temp.comme('Gauthier',
  $$public.k_verif_ia('e0000000-0000-4000-8000-000000000001', array['orthographe : 1 faute'], p_verifie => true)$$);
select is((select count(*)::int from public.tache where ligne_id = 'e0000000-0000-4000-8000-000000000001' and type = 'verif' and ouverte), 1,
  'points again: the verif task reopens');

-- Verified and clean: OK, the task closes.
select is(pg_temp.comme('Gauthier',
  $$public.k_verif_ia('e0000000-0000-4000-8000-000000000001', array[]::text[], p_verifie => true)$$)::jsonb,
  '{"points":[],"date":"2026-09-20","verifie":true}'::jsonb, 'OK: a verified report without points');
select is(pg_temp.journal('e0000000-0000-4000-8000-000000000001', '85'), 'OK', 'OK: the Journal says OK');
select is((select count(*)::int from public.tache where ligne_id = 'e0000000-0000-4000-8000-000000000001' and type = 'verif' and ouverte), 0,
  'OK: the verif task closes');

-- Step 92 follows the same rules.
select is(pg_temp.comme('Karol',
  $$public.k_controle2('e0000000-0000-4000-8000-000000000002', array['produit absent du carrousel'], p_verifie => true)$$)::jsonb ->> 'verifie',
  'true', 'step 92: a verified report with points');
select is((select count(*)::int from public.tache where ligne_id = 'e0000000-0000-4000-8000-000000000002' and type = 'controle2' and ouverte), 1,
  'step 92: points open the controle2 task for Karol');
select is(pg_temp.comme('Karol',
  $$public.k_controle2('e0000000-0000-4000-8000-000000000002', array[]::text[], p_raison => 'page pas encore publiée')$$)::jsonb ->> 'raison',
  'page pas encore publiée', 'step 92: non vérifié with its reason');
select is(pg_temp.journal('e0000000-0000-4000-8000-000000000002', '92'), 'Non vérifié : page pas encore publiée',
  'step 92: the Journal says non vérifié');
select is((select count(*)::int from public.tache where ligne_id = 'e0000000-0000-4000-8000-000000000002' and type = 'controle2' and ouverte), 1,
  'step 92: non vérifié leaves the controle2 task open');
select is((select count(*)::int from public.notification where ligne_id = 'e0000000-0000-4000-8000-000000000002' and col = '92'), 1,
  'step 92: non vérifié sends no Slack');
select is(pg_temp.comme('Karol',
  $$public.k_controle2('e0000000-0000-4000-8000-000000000002', array[]::text[], p_verifie => true,
                       p_non_verifies => array['photos : origine Drive du batch (LU-20)'])$$)::jsonb ->> 'verifie',
  'true', 'step 92: partial report');
select is(pg_temp.journal('e0000000-0000-4000-8000-000000000002', '92'), 'OK sauf, non vérifié : photos : origine Drive du batch (LU-20)',
  'step 92: partial, the Journal does not say OK');
select is((select count(*)::int from public.tache where ligne_id = 'e0000000-0000-4000-8000-000000000002' and type = 'controle2' and ouverte), 0,
  'step 92: partial with no point closes the controle2 task (LU-20 and the carousel are not Karol''s to fix)');
select is((select count(*)::int from public.notification where ligne_id = 'e0000000-0000-4000-8000-000000000002' and col = '92'), 1,
  'step 92: partial sends no Slack');
select pg_temp.comme('Karol',
  $$public.k_controle2('e0000000-0000-4000-8000-000000000002', array['produit absent du carrousel'], p_verifie => true)$$);
select is((select count(*)::int from public.tache where ligne_id = 'e0000000-0000-4000-8000-000000000002' and type = 'controle2' and ouverte), 1,
  'step 92: points again reopen the controle2 task');

-- ===========================================================================================
-- 2. The real clock: only the service key, naming a person with K, stores a verified report.
-- ===========================================================================================

update app.horloge set reel = true;

select is(split_part(pg_temp.essai('Gauthier',
  $$select public.k_verif_ia('e0000000-0000-4000-8000-000000000001', array[]::text[], p_verifie => true)$$), ':', 1),
  '42501', 'real clock: a signed-in person cannot store a verified report');
select is(split_part(pg_temp.essai('Gauthier',
  $$select public.k_verif_ia('e0000000-0000-4000-8000-000000000001', array['x'], p_verifie => true)$$), ':', 1),
  '42501', 'real clock: nor verified points');
select is(pg_temp.journal('e0000000-0000-4000-8000-000000000001', '85'), 'OK', 'real clock: the refusals wrote nothing');
select is(pg_temp.essai('Gauthier',
  $$select public.k_verif_ia('e0000000-0000-4000-8000-000000000001', array[]::text[], p_raison => 'service de vérification indisponible')$$),
  'ok', 'real clock: a signed-in person can record non vérifié');
select is((select (verif_ia ->> 'verifie') || ' ' || (verif_ia ->> 'date') from public.fiche_produit
            where ligne_id = 'e0000000-0000-4000-8000-000000000001'),
  'false ' || (now() at time zone 'Europe/Paris')::date, 'real clock: stored non vérifié, dated the real day');
select is(split_part(pg_temp.essai('Gauthier',
  format($$select public.k_verif_ia('e0000000-0000-4000-8000-000000000001', array[]::text[], p_acteur => %L)$$, pg_temp.uid('Karol'))), ':', 1),
  '42501', 'a signed-in person signs only for themself');

select is(pg_temp.essai('service_role',
  format($$select public.k_verif_ia('e0000000-0000-4000-8000-000000000001', array[]::text[], p_verifie => true, p_acteur => %L)$$,
         pg_temp.uid('Gauthier'))),
  'ok', 'real clock: the service key naming Gauthier stores a verified report');
select is((select acteur::text || ' ' || acteur_role::text from public.action_log
            where action = 'k_verif_ia' and scope_id = 'e0000000-0000-4000-8000-000000000001' order by id desc limit 1),
  pg_temp.uid('Gauthier')::text || ' Gauthier', 'real clock: the action is Gauthier''s, so his Retour can undo it');
select is((select verif_ia ->> 'verifie' from public.fiche_produit where ligne_id = 'e0000000-0000-4000-8000-000000000001'),
  'true', 'real clock: verified');
select is(split_part(pg_temp.essai('service_role',
  format($$select public.k_verif_ia('e0000000-0000-4000-8000-000000000001', array[]::text[], p_verifie => true, p_acteur => %L)$$,
         pg_temp.uid('Jay'))), ':', 1),
  '42501', 'real clock: the service key cannot sign for someone without K');
select is(split_part(pg_temp.essai('service_role',
  $$select public.k_verif_ia('e0000000-0000-4000-8000-000000000001', array[]::text[], p_verifie => true)$$), ':', 1),
  '22023', 'real clock: the service key must name the person');
select is(pg_temp.essai('service_role',
  format($$select public.k_controle2('e0000000-0000-4000-8000-000000000002', array[]::text[], p_verifie => true, p_acteur => %L)$$,
         pg_temp.uid('Karol'))),
  'ok', 'real clock: step 92 through the service key naming Karol');
select is((select count(*)::int from public.tache where ligne_id = 'e0000000-0000-4000-8000-000000000002' and type = 'controle2' and ouverte), 0,
  'real clock: a verified OK closes the controle2 task');
select is(split_part(pg_temp.essai('Karol',
  $$select public.k_controle2('e0000000-0000-4000-8000-000000000002', array[]::text[], p_verifie => true)$$), ':', 1),
  '42501', 'real clock: Karol cannot store a verified step 92 himself');

-- ===========================================================================================
-- 3. Grants.
-- ===========================================================================================

select is(has_function_privilege(r, f, 'execute'), e, format('%s %s %s', r, case when e then 'executes' else 'does not execute' end, f))
  from (values
    ('authenticated', 'public.k_verif_ia(uuid,text[],date,boolean,text,uuid,text[])', true),
    ('service_role',  'public.k_verif_ia(uuid,text[],date,boolean,text,uuid,text[])', true),
    ('anon',          'public.k_verif_ia(uuid,text[],date,boolean,text,uuid,text[])', false),
    ('authenticated', 'public.k_controle2(uuid,text[],date,boolean,text,uuid,text[])', true),
    ('anon',          'public.k_controle2(uuid,text[],date,boolean,text,uuid,text[])', false),
    ('authenticated', 'app.peut_modifier_role(public.role_app,character)', false),
    ('authenticated', 'app.auteur_verification(boolean,uuid)', false),
    ('authenticated', 'app.rapport_verification(text[],boolean,text,text[])', false)) v(r, f, e);
select is((select count(*)::int from pg_proc where proname in ('k_verif_ia', 'k_controle2')), 2,
  'one k_verif_ia and one k_controle2, no overload left behind');

select * from finish();
rollback;
