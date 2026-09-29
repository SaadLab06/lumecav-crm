-- supabase/tests/12_veille_test.sql
-- P1-7 (migration 0741): the server watchdog's table, writer and reader.
--   app.veille_noter    upsert, `depuis` kept while the state holds, transition flag,
--                       validation, one-day purge; postgres and service_role only.
--   veille_alertes()    open alerts only, critique first, stale rows hidden, one synthetic
--                       'veille' row when no run reported for 30 minutes, or none ever on the
--                       real clock; screen S modifiers only, through the matrix (not a role
--                       name), and only at aal2 (review fix: the rows name server internals).
-- Everything runs in one transaction that is rolled back.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- Returns the query's single value as text, or '<sqlstate>:<message>', run as p_role in a
-- session at assurance level p_aal.
create function pg_temp.en_aal(p_role text, p_aal text, p_sql text)
returns text language plpgsql as $$
declare v_id uuid; v_res text;
begin
  if p_role = 'anon' then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    perform set_config('role', 'anon', true);
  else
    select id into v_id from public.profil where role::text = p_role;
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_id, 'role', 'authenticated', 'aal', p_aal)::text, true);
    perform set_config('role', 'authenticated', true);
  end if;
  begin
    execute p_sql into v_res;
  exception when others then
    v_res := sqlstate || ':' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end $$;
create function pg_temp.en(p_role text, p_sql text)
returns text language sql as $$ select pg_temp.en_aal(p_role, 'aal2', p_sql) $$;

select no_plan();

delete from app.veille;

-- Privileges: the writer is not reachable by any client role, the table neither.
select is(has_function_privilege('authenticated', 'app.veille_noter(text,text,text,text)', 'execute'), false,
  'authenticated n exécute pas app.veille_noter');
select is(has_function_privilege('anon', 'app.veille_noter(text,text,text,text)', 'execute'), false,
  'anon n exécute pas app.veille_noter');
select is(has_function_privilege('service_role', 'app.veille_noter(text,text,text,text)', 'execute'), true,
  'service_role exécute app.veille_noter');
select is(has_table_privilege(r, 'app.veille', p), false, format('%s : pas de %s sur app.veille', r, p))
  from unnest(array['authenticated', 'anon']) r, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p;
select is(has_function_privilege('anon', 'public.veille_alertes()', 'execute'), false,
  'anon n exécute pas veille_alertes');
select is(has_function_privilege('authenticated', 'public.veille_alertes()', 'execute'), true,
  'authenticated exécute veille_alertes (la matrice décide)');
select alike(pg_temp.en('Admin', $$select app.veille_noter('disque', 'ok', 'x', '')::text$$), '42501:%',
  'Admin connecté ne peut pas écrire dans la veille');

-- The writer: first report, same state, new state.
select is(app.veille_noter('disque', 'ok', 'Disque', '41 % utilisé'), true, 'premier passage : transition');
update app.veille set depuis = now() - interval '3 hours' where cle = 'disque';
select is(app.veille_noter('disque', 'ok', 'Disque', '42 % utilisé'), false, 'même état : pas de transition');
select is((select depuis from app.veille where cle = 'disque'), now() - interval '3 hours',
  'même état : depuis est gardé');
select is((select detail from app.veille where cle = 'disque'), '42 % utilisé', 'même état : le détail suit');
select is(app.veille_noter('disque', 'alerte', 'Disque presque plein', '87 % utilisé'), true,
  'ok vers alerte : transition');
select is((select depuis from app.veille where cle = 'disque'), now(), 'nouvel état : depuis repart');
select is((select count(*)::int from app.veille), 1, 'une seule ligne par vérification');

-- Validation.
select throws_ok($$select app.veille_noter('Disque!', 'ok', 'x', '')$$, '22023', 'veille : clé invalide',
  'clé hors format refusée');
select throws_ok($$select app.veille_noter('disque', 'rouge', 'x', '')$$, '22023',
  'veille : état invalide (ok, alerte ou critique)', 'état inconnu refusé');
select lives_ok($$select app.veille_noter('long', 'ok', '', repeat('x', 5000))$$, 'un détail trop long passe');
select is((select length(detail) from app.veille where cle = 'long'), 1000, 'le détail est coupé à 1000');
select is((select titre from app.veille where cle = 'long'), 'long', 'un titre vide prend la clé');

-- The reader: only open alerts, critique first, for S modifiers.
select lives_ok($$select app.veille_noter('site', 'critique', 'Site injoignable', 'HTTP 000')$$, 'alerte critique notée');
select lives_ok($$select app.veille_noter('sauvegarde_db', 'alerte', 'Sauvegarde ancienne', '30 h')$$, 'alerte notée');
update app.veille set depuis = now() - interval '2 hours' where cle = 'sauvegarde_db';
select is(pg_temp.en('Admin', $$select string_agg(cle || ':' || etat, ',') from public.veille_alertes()$$),
  'site:critique,sauvegarde_db:alerte,disque:alerte',
  'Admin : les alertes ouvertes, critique d abord, puis la plus ancienne d abord');
select is(pg_temp.en('Admin', $$select count(*)::text from public.veille_alertes() where etat = 'ok'$$), '0',
  'aucune ligne ok n est renvoyée');
select is(pg_temp.en(r, $$select count(*)::text from public.veille_alertes()$$),
  '42501:Non autorisé sur l''écran S', format('%s sans S modifier : refusé', r))
  from unnest(array['Lukasz', 'Karol', 'LUMECAV', 'Gauthier', 'Jay']) r;
select alike(pg_temp.en('anon', $$select count(*)::text from public.veille_alertes()$$), '42501:%',
  'anon : refusé');

-- Second factor: Admin at aal1 (a password alone) reads nothing; a role without S keeps its
-- usual refusal and is never sent to MFA.
select is(pg_temp.en_aal('Admin', 'aal1', $$select count(*)::text from public.veille_alertes()$$),
  '42501:MFA requise', 'Admin en aal1 : MFA requise');
select is(pg_temp.en_aal('Lukasz', 'aal1', $$select count(*)::text from public.veille_alertes()$$),
  '42501:Non autorisé sur l''écran S', 'Lukasz en aal1 : refus de l écran S, pas de MFA');
select is(pg_temp.en_aal('Admin', 'aal2', $$select count(*)::text from public.veille_alertes()$$),
  '3', 'Admin en aal2 : lit les alertes');

-- The gate is the matrix, not the name: Karol given S modifier reads the alerts.
update public.acces set niveau = 'modifier' where ecran = 'S' and role = 'Karol';
select is(pg_temp.en('Karol', $$select count(*)::text from public.veille_alertes()$$), '3',
  'Karol avec S modifier : voit les alertes');
update public.acces set niveau = 'rien' where ecran = 'S' and role = 'Karol';

-- A dead watchdog: rows not refreshed for 40 minutes are still shown, with the synthetic
-- 'veille' row first; after two hours only the synthetic row remains.
update app.veille set maj_le = now() - interval '40 minutes';
select is(pg_temp.en('Admin', $$select string_agg(cle, ',') from public.veille_alertes()$$),
  'veille,site,sauvegarde_db,disque', '40 min sans passage : alerte veille en tête, les autres restent');
select ok(pg_temp.en('Admin', $$select detail from public.veille_alertes() where cle = 'veille'$$)
            like 'Dernier passage le __/__/____ à __:__.%', 'l alerte veille donne le dernier passage');
update app.veille set maj_le = now() - interval '2 hours';
select is(pg_temp.en('Admin', $$select string_agg(cle || ':' || etat, ',') from public.veille_alertes()$$),
  'veille:alerte', '2 h sans passage : seule l alerte veille reste');

-- A fresh run clears the synthetic row.
update app.veille set maj_le = now();
select is(pg_temp.en('Admin', $$select count(*)::text from public.veille_alertes() where cle = 'veille'$$), '0',
  'un passage récent : pas d alerte veille');

-- Purge: a check no run refreshed for a day is dropped by the next report.
update app.veille set maj_le = now() - interval '25 hours' where cle = 'long';
select lives_ok($$select app.veille_noter('disque', 'ok', 'Disque', '40 %')$$, 'passage suivant noté');
select is((select count(*)::int from app.veille where cle = 'long'), 0, 'une vérification muette depuis un jour disparaît');
select is((select count(*)::int from app.veille where cle = 'site'), 1, 'les autres restent');

-- Empty table. Simulated clock (local dev, no watchdog): nothing to show. Real clock: the
-- watchdog never reported (cron file missing, every write failing), which must not look
-- like all is well.
delete from app.veille;
update app.horloge set reel = false;
select is(pg_temp.en('Admin', $$select count(*)::text from public.veille_alertes()$$), '0',
  'horloge simulée, aucune vérification : rien à afficher');
update app.horloge set reel = true;
select is(pg_temp.en('Admin', $$select string_agg(cle || ':' || etat || ':' || titre, ',') from public.veille_alertes()$$),
  'veille:alerte:La veille du serveur n''a jamais rendu compte',
  'horloge réelle, aucune vérification : la veille n a jamais rendu compte');
select is(pg_temp.en('Admin', $$select coalesce(depuis::text, 'null') from public.veille_alertes()$$), 'null',
  'jamais rendu compte : pas de date inventée');
select lives_ok($$select app.veille_noter('disque', 'ok', 'Disque', '40 %')$$, 'un premier passage sur l horloge réelle');
select is(pg_temp.en('Admin', $$select count(*)::text from public.veille_alertes()$$), '0',
  'horloge réelle, un passage tout ok : rien à afficher');

select * from finish();
rollback;
