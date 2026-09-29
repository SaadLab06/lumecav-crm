-- supabase/tests/11_comptes_2fa_test.sql
-- Wave 14, lane comptes (migration 0740): who must use a second factor, the caller's own
-- account state, and the Admin actions on another person's account (S modifier AND aal2,
-- never a role name, never on one's own account).
--
-- pg_temp.v(role, sql, aal) runs a one-value query as that role and returns the value as
-- text, or 'ERR:<sqlstate>:<message>'. Everything is rolled back.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

create function pg_temp.v(p_role text, p_sql text, p_aal text default 'aal1')
returns text language plpgsql as $$
declare v_id uuid; v_res text;
begin
  select id into v_id from public.profil where role::text = p_role;
  if v_id is null then v_id := p_role::uuid; end if;  -- a raw uuid: an account with no profil
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_id, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql into v_res;
    v_res := coalesce(nullif(v_res, ''), 'ok');
  exception when others then
    v_res := 'ERR:' || sqlstate || ':' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end $$;

create function pg_temp.id(p_role text) returns uuid language sql as
  $$ select id from public.profil where role::text = p_role $$;

select no_plan();

-- Rows this transaction writes all carry created_at = now() (its start time), which keeps
-- the counts below exact while other sessions write to the same tables.
create temp table depart as
  select (select coalesce(max(id), 0) from public.journal) as journal,
         (select coalesce(max(id), 0) from public.action_log) as action_log;

/* ---------- who must use a second factor ---------- */

-- 0744: the rule is behind a switch, off by default. Off, nobody is forced, not even the
-- roles the matrix names; the rest of this file runs with it on.
select is((select obligatoire from app.reglage_2fa), false, '0744 : la 2FA obligatoire est coupée par défaut');
select is(app.mfa_obligatoire(r.role::public.role_app), false,
          format('interrupteur coupé : mfa_obligatoire(%s) = false', r.role))
  from (values ('Admin'), ('Lukasz'), ('Karol')) r(role);
update app.reglage_2fa set obligatoire = true;

select is(app.mfa_obligatoire(r.role::public.role_app), r.attendu,
          format('mfa_obligatoire(%s) = %s avec la matrice du seed', r.role, r.attendu))
  from (values ('Admin', true), ('Lukasz', true), ('Karol', false), ('LUMECAV', false),
               ('Gauthier', false), ('Jay', false)) r(role, attendu);
select is(app.mfa_obligatoire(null), false, 'mfa_obligatoire(NULL) = false, jamais NULL');

-- It follows the operation, not the name: Karol becomes obligatoire the moment the matrix
-- lets him reach an aal2-gated RPC, and only then.
update public.acces set niveau = 'modifier' where role = 'Karol' and ecran = 'B';
select is(app.mfa_obligatoire('Karol'), true, 'Karol avec B et C modifier : 2FA obligatoire (c_annuler)');
update public.acces set niveau = 'rien' where role = 'Karol' and ecran = 'B';
update public.acces set niveau = 'modifier' where role = 'Karol' and ecran = 'S';
select is(app.mfa_obligatoire('Karol'), true, 'Karol avec S modifier : 2FA obligatoire (s_acces, comptes)');
update public.acces set niveau = 'voir' where role = 'Karol' and ecran = 'S';
select is(app.mfa_obligatoire('Karol'), false, 'Karol avec S en voir seulement : pas obligatoire');

/* ---------- the caller's own state ---------- */

select is(pg_temp.v('Lukasz', $$select public.mon_compte_etat()::text$$),
  '{"obligatoire": true, "mdp_a_changer": false}', 'mon_compte_etat : Lukasz doit avoir la 2FA');
select is(pg_temp.v('Jay', $$select public.mon_compte_etat()::text$$),
  '{"obligatoire": false, "mdp_a_changer": false}', 'mon_compte_etat : Jay n est pas obligé');
select is(pg_temp.v('00000000-0000-4000-8000-00000000abcd', $$select public.mon_compte_etat()::text$$),
  'ERR:42501:Connexion requise', 'mon_compte_etat : un compte sans profil est refusé');

/* ---------- comptes_etat: S modifier, then aal2 ---------- */

select is(pg_temp.v('Lukasz', $$select count(*)::text from public.comptes_etat()$$, 'aal2'),
  'ERR:42501:Non autorisé sur l''écran S', 'comptes_etat : Lukasz (S en voir) refusé même en aal2');
select is(pg_temp.v(r, $$select count(*)::text from public.comptes_etat()$$, 'aal2'),
  'ERR:42501:Non autorisé sur l''écran S', format('comptes_etat : %s refusé', r))
  from unnest(array['Karol', 'LUMECAV', 'Gauthier', 'Jay']) r;
select is(pg_temp.v('Admin', $$select count(*)::text from public.comptes_etat()$$, 'aal1'),
  'ERR:42501:MFA requise', 'comptes_etat : Admin en aal1 doit passer la 2FA');
select is(pg_temp.v('Admin', $$select count(*)::text from public.comptes_etat()$$, null),
  'ERR:42501:MFA requise', 'comptes_etat : sans claim aal, traité comme aal1');
select is(pg_temp.v('Admin', $$select count(*)::text from public.comptes_etat()$$, 'aal2'),
  '6', 'comptes_etat : Admin en aal2 voit les six comptes');

-- Factors: only a verified one counts.
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
values (gen_random_uuid(), pg_temp.id('Jay'), 'test-11-verifie', 'totp', 'verified', now(), now()),
       (gen_random_uuid(), pg_temp.id('Karol'), 'test-11-non-verifie', 'totp', 'unverified', now(), now());
select is(pg_temp.v('Admin',
  $$select string_agg(role::text || '=' || facteurs || '/' || obligatoire, ' ' order by role) from public.comptes_etat()$$, 'aal2'),
  'Lukasz=0/true Karol=0/false LUMECAV=0/false Gauthier=0/false Jay=1/false Admin=0/true',
  'comptes_etat : facteurs vérifiés seulement, et qui est obligé');
select is(pg_temp.v('Admin',
  $$select (dernier_facteur is not null)::text from public.comptes_etat() where role = 'Jay'$$, 'aal2'),
  'true', 'comptes_etat : date du facteur de Jay');

/* ---------- s_compte_cible: the edge function's authorisation ---------- */

select is(pg_temp.v('Lukasz', format($$select public.s_compte_cible(%L, 'reinitialiser_mdp')$$, pg_temp.id('Jay')), 'aal2'),
  'ERR:42501:Non autorisé sur l''écran S', 's_compte_cible : Lukasz refusé même en aal2');
select is(pg_temp.v('Jay', format($$select public.s_compte_cible(%L, 'retirer_2fa')$$, pg_temp.id('Karol')), 'aal2'),
  'ERR:42501:Non autorisé sur l''écran S', 's_compte_cible : Jay refusé');
select is(pg_temp.v('Admin', format($$select public.s_compte_cible(%L, 'reinitialiser_mdp')$$, pg_temp.id('Jay')), 'aal1'),
  'ERR:42501:MFA requise', 's_compte_cible : Admin en aal1 doit passer la 2FA');
select is(pg_temp.v('Admin', format($$select public.s_compte_cible(%L, 'reinitialiser_mdp')$$, pg_temp.id('Jay')), 'aal2'),
  'Jay', 's_compte_cible : Admin en aal2 vise Jay');
select is(pg_temp.v('Admin', format($$select public.s_compte_cible(%L, 'retirer_2fa')$$, pg_temp.id('Lukasz')), 'aal2'),
  'Lukasz', 's_compte_cible : Admin en aal2 peut retirer la 2FA de Lukasz (défaut du propriétaire)');
select is(pg_temp.v('Admin', format($$select public.s_compte_cible(%L, 'reinitialiser_mdp')$$, pg_temp.id('Admin')), 'aal2'),
  'ERR:42501:Pas sur votre propre compte : utilisez les boutons Mot de passe et Double authentification en haut',
  's_compte_cible : jamais sur son propre compte');
select is(pg_temp.v('Admin', $$select public.s_compte_cible('00000000-0000-4000-8000-00000000abcd', 'reinitialiser_mdp')$$, 'aal2'),
  'ERR:P0002:Compte introuvable', 's_compte_cible : compte inconnu');
select is(pg_temp.v('Admin', format($$select public.s_compte_cible(%L, 'supprimer')$$, pg_temp.id('Jay')), 'aal2'),
  'ERR:22023:Action inconnue', 's_compte_cible : action inconnue');
select is(pg_temp.v('Admin', format($$select public.s_compte_cible(%L, null)$$, pg_temp.id('Jay')), 'aal2'),
  'ERR:22023:Action inconnue', 's_compte_cible : action absente');

-- The gate is on the operation: Karol granted S modifier gets through at aal2 only.
update public.acces set niveau = 'modifier' where role = 'Karol' and ecran = 'S';
select is(pg_temp.v('Karol', format($$select public.s_compte_cible(%L, 'reinitialiser_mdp')$$, pg_temp.id('Jay')), 'aal1'),
  'ERR:42501:MFA requise', 's_compte_cible : Karol avec S modifier en aal1 doit passer la 2FA');
select is(pg_temp.v('Karol', format($$select public.s_compte_cible(%L, 'reinitialiser_mdp')$$, pg_temp.id('Jay')), 'aal2'),
  'Jay', 's_compte_cible : Karol avec S modifier en aal2 passe');
update public.acces set niveau = 'rien' where role = 'Karol' and ecran = 'S';

-- 'retirer_2fa_partiel' is a Journal wording only (s_compte_journal), never an action the
-- authorisation step accepts.
select is(pg_temp.v('Admin', format($$select public.s_compte_cible(%L, 'retirer_2fa_partiel')$$, pg_temp.id('Jay')), 'aal2'),
  'ERR:22023:Action inconnue', 's_compte_cible : retirer_2fa_partiel n est pas une action');

/* ---------- a caller with no profil row (the P1-13 fail-open class) ---------- */

-- Even with an aal2 session. Safe today because app.peut_modifier wraps its answer in
-- coalesce (0723); without it NULL would slip past every `if not app.peut_modifier('S')`.
select is(pg_temp.v('00000000-0000-4000-8000-00000000abcd', r.sql, 'aal2'), r.attendu, 'sans profil, aal2 : ' || r.nom)
  from (values
    ('s_compte_cible', format($$select public.s_compte_cible(%L, 'reinitialiser_mdp')$$, pg_temp.id('Jay')),
     'ERR:42501:Non autorisé sur l''écran S'),
    ('comptes_etat', $$select count(*)::text from public.comptes_etat()$$,
     'ERR:42501:Non autorisé sur l''écran S'),
    ('s_compte_exiger_mdp', format($$select public.s_compte_exiger_mdp(%L)$$, pg_temp.id('Jay')),
     'ERR:42501:Non autorisé sur l''écran S'),
    ('s_compte_journal', format($$select public.s_compte_journal(%L, 'reinitialiser_mdp')$$, pg_temp.id('Jay')),
     'ERR:42501:Non autorisé sur l''écran S'),
    ('mot_de_passe_change', $$select public.mot_de_passe_change()$$, 'ERR:42501:Connexion requise'),
    ('mfa_journal', $$select public.mfa_journal('retrait')$$, 'ERR:42501:Connexion requise')
  ) r(nom, sql, attendu);

/* ---------- nothing written by a refusal ---------- */

select is(pg_temp.v('Admin', format($$select public.s_compte_journal(%L, 'reinitialiser_mdp')$$, pg_temp.id('Jay')), 'aal1'),
  'ERR:42501:MFA requise', 's_compte_journal : Admin en aal1 refusé');
select is(pg_temp.v('Lukasz', format($$select public.s_compte_exiger_mdp(%L)$$, pg_temp.id('Jay')), 'aal2'),
  'ERR:42501:Non autorisé sur l''écran S', 's_compte_exiger_mdp : Lukasz refusé');
select is(pg_temp.v('Admin', format($$select public.s_compte_journal(%L, 'exiger_mdp')$$, pg_temp.id('Jay')), 'aal2'),
  'ERR:22023:Action inconnue', 's_compte_journal : seulement ce que la fonction edge fait');
select is((select count(*)::int from public.journal where id > (select journal from depart) and created_at = now()), 0,
  'aucun refus n a écrit au Journal');
select is((select count(*)::int from app.mdp_a_changer where id = pg_temp.id('Jay')), 0,
  'aucun refus n a posé de demande de mot de passe');

/* ---------- s_compte_journal after a reset ---------- */

select is(pg_temp.v('Admin', format($$select public.s_compte_journal(%L, 'reinitialiser_mdp')$$, pg_temp.id('Jay')), 'aal2'),
  'ok', 's_compte_journal : Admin en aal2 note la réinitialisation de Jay');
select is(
  (select array_agg(qui::text || '|' || objet || '|' || quoi order by id) from public.journal
    where id > (select journal from depart) and created_at = now()),
  array['Admin|Accès|Mot de passe réinitialisé pour Jay'],
  'exactement une ligne de Journal, qui = Admin, sans mot de passe');
select is(
  (select array_agg(acteur_role::text || '|' || action || '|' || coalesce(externe, '<null>') order by id)
     from public.action_log where id > (select action_log from depart) and created_at = now()),
  array['Admin|s_compte_reinitialiser_mdp|un mot de passe a été remis'],
  'une ligne action_log avec externe');
select is(pg_temp.v('Admin', $$select public.retour_etat() ->> 'raison'$$, 'aal2'),
  'Impossible: un mot de passe a été remis', 'Retour s arrête sur la réinitialisation, avec la raison');
select is(pg_temp.v('Jay', $$select public.mon_compte_etat() ->> 'mdp_a_changer'$$),
  'true', 'Jay doit choisir un nouveau mot de passe à sa prochaine connexion');

/* ---------- mot_de_passe_change: the flag clears only on a real change ---------- */

select is(pg_temp.v('Jay', $$select public.mot_de_passe_change()$$),
  'ERR:22023:Mot de passe inchangé', 'mot_de_passe_change : refusé tant que le mot de passe n a pas changé');
select is(pg_temp.v('Jay', $$select public.mon_compte_etat() ->> 'mdp_a_changer'$$),
  'true', 'la demande reste posée');
update auth.users set encrypted_password = extensions.crypt('Nouveau-Jay-2026', extensions.gen_salt('bf', 4))
 where id = pg_temp.id('Jay');
select is(pg_temp.v('Jay', $$select public.mot_de_passe_change()$$), 'ok',
  'mot_de_passe_change : accepté une fois le mot de passe changé');
select is(pg_temp.v('Jay', $$select public.mon_compte_etat() ->> 'mdp_a_changer'$$),
  'false', 'la demande est levée');
select is(
  (select qui::text || '|' || quoi from public.journal where id > (select journal from depart) and created_at = now() order by id desc limit 1),
  'Jay|Mot de passe changé', 'le changement est au Journal, au nom de Jay');
select is(pg_temp.v('Jay', $$select public.retour_etat() ->> 'raison'$$),
  'Impossible: un mot de passe a changé', 'Retour de Jay s arrête sur son changement de mot de passe');
-- Without a request pending it simply journals.
select is(pg_temp.v('Karol', $$select public.mot_de_passe_change()$$), 'ok',
  'mot_de_passe_change sans demande en cours : journalisé seulement');

/* ---------- s_compte_exiger_mdp and the 2FA removal note ---------- */

select is(pg_temp.v('Admin', format($$select public.s_compte_exiger_mdp(%L)$$, pg_temp.id('Lukasz')), 'aal2'),
  'ok', 's_compte_exiger_mdp : Admin en aal2 demande un nouveau mot de passe à Lukasz');
select is(pg_temp.v('Lukasz', $$select public.mon_compte_etat() ->> 'mdp_a_changer'$$),
  'true', 'Lukasz voit la demande');
select is(pg_temp.v('Admin', format($$select public.s_compte_exiger_mdp(%L)$$, pg_temp.id('Admin')), 'aal2'),
  'ERR:42501:Pas sur votre propre compte : utilisez les boutons Mot de passe et Double authentification en haut',
  's_compte_exiger_mdp : jamais sur son propre compte');
select is(pg_temp.v('Admin', format($$select public.s_compte_journal(%L, 'retirer_2fa')$$, pg_temp.id('Jay')), 'aal2'),
  'ok', 's_compte_journal : retrait de 2FA noté');
select is(
  (select array_agg(quoi order by id) from public.journal
    where id > (select journal from depart) and created_at = now() and qui = 'Admin'),
  array['Mot de passe réinitialisé pour Jay', 'Nouveau mot de passe demandé pour Lukasz',
        'Double authentification retirée pour Jay'],
  'les trois actions d Admin sont au Journal, dans l ordre');

-- A removal GoTrue refused half-way is journaled as such (the comptes function sends it).
select is(pg_temp.v('Admin', format($$select public.s_compte_journal(%L, 'retirer_2fa_partiel')$$, pg_temp.id('Jay')), 'aal1'),
  'ERR:42501:MFA requise', 's_compte_journal partiel : Admin en aal1 refusé');
select is(pg_temp.v('Lukasz', format($$select public.s_compte_journal(%L, 'retirer_2fa_partiel')$$, pg_temp.id('Jay')), 'aal2'),
  'ERR:42501:Non autorisé sur l''écran S', 's_compte_journal partiel : Lukasz refusé');
select is(pg_temp.v('Admin', format($$select public.s_compte_journal(%L, 'retirer_2fa_partiel')$$, pg_temp.id('Jay')), 'aal2'),
  'ok', 's_compte_journal partiel : Admin en aal2');
select is(
  (select qui::text || '|' || quoi from public.journal
    where id > (select journal from depart) and created_at = now() order by id desc limit 1),
  'Admin|Double authentification retirée en partie pour Jay (un téléphone au moins reste actif)',
  'le Journal dit que le retrait est partiel, jamais que la 2FA est retirée');

/* ---------- mfa_journal: one's own 2FA changes ---------- */

-- Jay holds one verified factor (inserted above), Karol only an unverified one.
create function pg_temp.dernier() returns text language sql as $$
  select qui::text || '|' || quoi || '|' || nouvelle from public.journal
   where id > (select journal from depart) and created_at = now() order by id desc limit 1 $$;

select is(pg_temp.v('Jay', $$select public.mfa_journal('inscription')$$), 'ok', 'mfa_journal : Jay a inscrit un téléphone');
select is(pg_temp.dernier(), 'Jay|Double authentification activée|1 téléphone actif',
  'mfa_journal : le Journal le dit, au nom de Jay, avec le compte de GoTrue');
select is(pg_temp.v('Jay', $$select public.retour_etat() ->> 'raison'$$),
  'Impossible: la double authentification a changé', 'Retour de Jay s arrête sur son changement de 2FA');
select is(pg_temp.v('Karol', $$select public.mfa_journal('inscription')$$),
  'ERR:22023:Changement de double authentification inconnu, ou sans téléphone vérifié',
  'mfa_journal : pas d inscription notée sans téléphone vérifié');
select is(pg_temp.v('Karol', $$select public.mfa_journal('changement')$$),
  'ERR:22023:Changement de double authentification inconnu, ou sans téléphone vérifié',
  'mfa_journal : pas de changement noté sans téléphone vérifié');
select is(pg_temp.v('Jay', $$select public.mfa_journal('supprimer_tout')$$),
  'ERR:22023:Changement de double authentification inconnu, ou sans téléphone vérifié',
  'mfa_journal : changement inconnu refusé');
select is(pg_temp.v('Karol', $$select public.mfa_journal('retrait')$$), 'ok', 'mfa_journal : Karol a retiré son téléphone');
select is(pg_temp.dernier(), 'Karol|Double authentification désactivée|0 téléphone actif',
  'mfa_journal : sans téléphone vérifié, désactivée');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
values (gen_random_uuid(), pg_temp.id('Jay'), 'test-11-second', 'totp', 'verified', now(), now());
select is(pg_temp.v('Jay', $$select public.mfa_journal('inscription')$$), 'ok', 'mfa_journal : Jay ajoute un second téléphone');
select is(pg_temp.dernier(), 'Jay|Téléphone ajouté à la double authentification|2 téléphones actifs',
  'mfa_journal : un second téléphone est un ajout, pas une activation');
select is(pg_temp.v('Jay', $$select public.mfa_journal('changement')$$), 'ok', 'mfa_journal : Jay change de téléphone');
select is(pg_temp.dernier(), 'Jay|Téléphone de double authentification changé|2 téléphones actifs',
  'mfa_journal : changement noté');

/* ---------- catalog ---------- */

select is(has_function_privilege('anon', f, 'execute'), false, format('anon n exécute pas %s', f))
  from unnest(array['public.mon_compte_etat()', 'public.mot_de_passe_change()', 'public.mfa_journal(text)',
                    'public.s_compte_cible(uuid, text)', 'public.s_compte_journal(uuid, text)',
                    'public.s_compte_exiger_mdp(uuid)', 'public.comptes_etat()']) f;
select is(has_function_privilege('authenticated', f, 'execute'), true, format('authenticated exécute %s', f))
  from unnest(array['public.mon_compte_etat()', 'public.mot_de_passe_change()', 'public.mfa_journal(text)',
                    'public.s_compte_cible(uuid, text)', 'public.s_compte_journal(uuid, text)',
                    'public.s_compte_exiger_mdp(uuid)', 'public.comptes_etat()']) f;
select is(has_function_privilege('authenticated', f, 'execute'), false, format('authenticated n exécute pas %s', f))
  from unnest(array['app.peut_modifier_role(public.role_app, character)', 'app.mfa_obligatoire(public.role_app)',
                    'app.compte_cible(uuid, text)', 'app.empreinte_mdp(uuid)', 'app.exiger_nouveau_mdp(uuid)']) f;
select is(has_table_privilege(r, 'app.mdp_a_changer', p), false, format('%s : pas de %s sur app.mdp_a_changer', r, p))
  from unnest(array['anon', 'authenticated']) r, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p;
select is(
  (select count(*)::int from pg_proc p
    where p.oid in ('public.mon_compte_etat()'::regprocedure, 'public.mot_de_passe_change()'::regprocedure,
                    'public.mfa_journal(text)'::regprocedure,
                    'public.s_compte_cible(uuid, text)'::regprocedure, 'public.s_compte_journal(uuid, text)'::regprocedure,
                    'public.s_compte_exiger_mdp(uuid)'::regprocedure, 'public.comptes_etat()'::regprocedure,
                    'app.mfa_obligatoire(public.role_app)'::regprocedure, 'app.compte_cible(uuid, text)'::regprocedure)
      and p.prosecdef
      and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')),
  9, 'les neuf fonctions sont SECURITY DEFINER avec un search_path fixé');

select * from finish();
rollback;
