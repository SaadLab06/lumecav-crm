-- supabase/tests/07_slack_test.sql
-- Wave 14, lane slack (docs/wave14/slack.md): catalog guards for the Slack drain (0730,
-- docs/gaps.md P0-1) and the weekly retention of the technical histories (0731, P3-5).
-- The behaviour itself (rendering, leases, threads, retries, purge) is exercised by
-- tests/slack-envoi.test.ts and tests/retention.test.ts; this file pins what must stay true
-- of the catalog whatever a later migration does. Everything is rolled back.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- Runs p_sql as the person holding p_role ('<sqlstate>:<message>' on error, else its value).
create function pg_temp.essai(p_role text, p_sql text)
returns text language plpgsql as $$
declare v_id uuid; v_res text;
begin
  select id into v_id from public.profil where role::text = p_role;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql into v_res;
  exception when others then
    v_res := sqlstate || ':' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end $$;

select no_plan();

-- ---------------------------------------------------------------- 0730: shape
select has_column('public', 'notification', c, format('notification.%s (0730)', c))
  from unnest(array['tentatives', 'reserve_jusqu_a', 'slack_ts', 'abandonne_le']) c;
select has_table('app', t, format('app.%s (0730)', t))
  from unnest(array['slack_reglage', 'slack_canal', 'slack_membre', 'slack_fil']) t;

-- No foreign key from app.slack_fil: deploy/nettoyage-test.sql refuses to delete a test
-- line a kept row still references.
select is((select count(*)::int from pg_constraint where conrelid = 'app.slack_fil'::regclass and contype = 'f'),
  0, 'app.slack_fil sans clé étrangère (nettoyage des données de test)');

-- The configuration is invisible to every client role and to the n8n role.
select is(has_table_privilege(r, format('app.%I', t), p), false, format('%s : pas de %s sur app.%s', r, p, t))
  from unnest(array['anon', 'authenticated', 'lumecav_notif']) r,
       unnest(array['slack_reglage', 'slack_canal', 'slack_membre', 'slack_fil']) t,
       unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p;

-- ---------------------------------------------------------------- 0730: the n8n role
select is((select rolcanlogin from pg_roles where rolname = 'lumecav_notif'), false,
  'lumecav_notif : aucune connexion directe (seulement par PostgREST)');
select ok(pg_has_role('authenticator', 'lumecav_notif', 'member'),
  'PostgREST (authenticator) peut prendre le rôle lumecav_notif');
select is((select rolsuper or rolcreaterole or rolcreatedb or rolbypassrls or rolreplication
             from pg_roles where rolname = 'lumecav_notif'), false,
  'lumecav_notif sans aucun attribut privilégié');
select is(has_schema_privilege('lumecav_notif', 'app', 'USAGE'), false, 'lumecav_notif sans USAGE sur app');

select is(
  (select array_agg(p.pronamespace::regnamespace || '.' || p.proname order by p.proname) from pg_proc p
    where p.pronamespace in ('public'::regnamespace, 'app'::regnamespace)
      and has_function_privilege('lumecav_notif', p.oid, 'EXECUTE')),
  array['public.notif_marquer', 'public.notif_reserver'],
  'lumecav_notif n exécute que les deux RPC du drain');
select is(
  (select count(*)::int from pg_class c
    where c.relnamespace in ('public'::regnamespace, 'app'::regnamespace, 'storage'::regnamespace)
      and c.relkind in ('r', 'v', 'm', 'p')
      and (has_table_privilege('lumecav_notif', c.oid, 'SELECT') or has_table_privilege('lumecav_notif', c.oid, 'INSERT')
           or has_table_privilege('lumecav_notif', c.oid, 'UPDATE') or has_table_privilege('lumecav_notif', c.oid, 'DELETE'))),
  0, 'lumecav_notif ne lit ni n écrit aucune table');

-- Nor anything a later migration creates (the default privileges name roles, not PUBLIC).
create function public.zz_sonde_slack() returns int language sql as 'select 1';
create table public.zz_sonde_slack(x int);
select is(has_function_privilege('lumecav_notif', 'public.zz_sonde_slack()', 'EXECUTE'), false,
  'lumecav_notif n exécute pas une nouvelle fonction de public');
select is(has_table_privilege('lumecav_notif', 'public.zz_sonde_slack', 'SELECT'), false,
  'lumecav_notif ne lit pas une nouvelle table de public');

-- ---------------------------------------------------------------- 0730: who calls what
select is(has_function_privilege(r, f, 'EXECUTE'), false, format('%s n exécute pas %s', r, f))
  from unnest(array['anon', 'authenticated', 'service_role']) r,
       unnest(array['public.notif_reserver(integer)', 'public.notif_marquer(uuid,boolean,text,text,text)',
                    'app.slack_activer(text)']) f;
select is(has_function_privilege('anon', 'public.slack_etat()', 'EXECUTE'), false, 'anon n exécute pas slack_etat');
select is(has_function_privilege('authenticated', 'public.slack_etat()', 'EXECUTE'), true,
  'authenticated exécute slack_etat (la garde R est dedans)');

select is(
  (select array_agg(x order by x)
     from pg_proc p,
          lateral (select p.oid::regprocedure::text || ':' || p.prosecdef || ':' || pg_get_userbyid(p.proowner)) v(x)
    where p.oid in ('public.notif_reserver(integer)'::regprocedure,
                    'public.notif_marquer(uuid,boolean,text,text,text)'::regprocedure,
                    'public.slack_etat()'::regprocedure, 'app.slack_activer(text)'::regprocedure,
                    'app.purger_historique(integer,integer)'::regprocedure)),
  array['app.purger_historique(integer,integer):true:postgres',
        'app.slack_activer(text):true:postgres',
        'notif_marquer(uuid,boolean,text,text,text):true:postgres',
        'notif_reserver(integer):true:postgres',
        'slack_etat():true:postgres'],
  'les fonctions du drain et de la purge : security definer, propriétaire postgres');

-- ---------------------------------------------------------------- 0730: off means off
-- Channel mapped and a message queued: only the switch stands between them and Slack.
delete from app.slack_reglage;
insert into app.slack_canal (canal, channel_id) values ('#stock', 'C0SONDE07')
  on conflict (canal) do update set channel_id = excluded.channel_id;
insert into public.notification (col, canal, titre) values ('0', '#stock', 'Sonde 07_slack');
create temp table _avant on commit drop as
  select md5(string_agg(to_jsonb(n)::text, '' order by id)) h from public.notification n;
select is((select count(*)::int from public.notif_reserver(100)), 0, 'Slack éteint : rien n est réservé');
select is((select md5(string_agg(to_jsonb(n)::text, '' order by id)) from public.notification n),
  (select h from _avant), 'Slack éteint : la file n a pas bougé');

-- Screen R only, failing closed for everyone else.
select is(pg_temp.essai('Jay', 'select public.slack_etat()::text'), '42501:Réservé au Journal (R)',
  'slack_etat refusé à Jay');
select is(pg_temp.essai('Gauthier', 'select public.slack_etat()::text'), '42501:Réservé au Journal (R)',
  'slack_etat refusé à Gauthier');
select is(pg_temp.essai('Lukasz', $$select (public.slack_etat() ->> 'actif')$$), 'false',
  'slack_etat répond à Lukasz : éteint');
select ok(pg_temp.essai('Admin', $$select (public.slack_etat() ->> 'en_attente')$$)::int >= 1,
  'slack_etat répond à Admin : la sonde est en attente');

-- The kill switch itself: a row with actif false after going live, not only "no row".
insert into app.slack_reglage (id, actif, active_le) values (true, false, now() - interval '1 day');
select is((select count(*)::int from public.notif_reserver(100)), 0, 'coupure d urgence (actif = false) : rien n est réservé');
select is((select md5(string_agg(to_jsonb(n)::text, '' order by id)) from public.notification n),
  (select h from _avant), 'coupure d urgence : la file n a pas bougé');
select is(pg_temp.essai('Lukasz', $$select (e ->> 'actif') || '|' || (e ->> 'active_le' is not null) from public.slack_etat() e$$),
  'false|true', 'slack_etat : coupé, avec la date de mise en service (pas « jamais branché »)');
-- And back on: what queued meanwhile leaves (the other #stock rows, the only mapped channel
-- here, set aside so the probe is the one reserved).
update public.notification set abandonne_le = now()
 where canal = '#stock' and sent_at is null and abandonne_le is null and titre is distinct from 'Sonde 07_slack';
update app.slack_reglage set actif = true;
select is((select string_agg(n.titre, ',') from public.notif_reserver(100) r join public.notification n on n.id = r.id),
  'Sonde 07_slack', 'reprise (actif = true) : la sonde part');

-- ---------------------------------------------------------------- 0731: retention
select is(has_function_privilege(r, 'app.purger_historique(integer,integer)', 'EXECUTE'), r = 'service_role',
  format('%s et app.purger_historique', r))
  from unnest(array['anon', 'authenticated', 'lumecav_notif', 'service_role']) r;
select ok(
  (select prosrc !~* 'delete\s+from\s+public\.(journal|tache)\M' and prosrc !~* 'truncate'
     from pg_proc where oid = 'app.purger_historique(integer,integer)'::regprocedure),
  'la purge ne supprime jamais dans le Journal ni dans les tâches');

create function pg_temp.job(p_nom text) returns text language plpgsql as $$
declare v text;
begin
  if to_regclass('cron.job') is null then
    return 'pas de pg_cron';
  end if;
  execute 'select schedule || '' '' || command from cron.job where jobname = $1' into v using p_nom;
  return v;
end $$;
select ok(pg_temp.job('lumecav_purge_historique') in ('30 4 * * 0 select app.purger_historique();', 'pas de pg_cron'),
  'job pg_cron lumecav_purge_historique : dimanche 04:30 UTC, à part des jobs quotidiens');
select ok(pg_temp.job('lumecav_jobs_quotidiens') in ('0 4 * * * select app.jobs_quotidiens();', 'pas de pg_cron'),
  'le job quotidien reste le sien');

select * from finish();
rollback;
