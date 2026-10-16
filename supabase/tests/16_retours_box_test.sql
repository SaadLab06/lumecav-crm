-- supabase/tests/16_retours_box_test.sql
-- Migration 0745 (wave 15, docs/wave15/lukasz-retours.md): the history of the bags brought
-- back from the box (public.m_retours_box) and its "Annuler" behind a code
-- (public.m_annuler_retour, app.reglage_retour_box).
--
-- 1. Catalog: definer, search_path, grants, the code stored as a bcrypt hash only.
-- 2. The history: one row per scan to local, newest first, with the box slot the bag left;
--    readable with Stock (L) or Scan (M), refused to Gauthier and Jay.
-- 3. The cancel: every refusal in order (screen, code, bag, no scan, already cancelled, no
--    longer local, changed since), then the success as Lukasz (L) and as LUMECAV (M): bag
--    back Au box with its slot and local_le, one version bump, the flag the scan cleared
--    restored, scan marked annulé, Journal row, externe action so Retour does not undo it.
-- 4. Admin's one-line code change.
--
-- pg_temp.valeur(role, sql) runs one expression as that seeded user, the way PostgREST would,
-- and returns its text, or '<sqlstate>:<message>' on an error. Everything rolls back.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

create function pg_temp.valeur(p_role text, p_sql text) returns text language plpgsql as $$
declare v_id uuid; v_res text;
begin
  select id into v_id from public.profil where role::text = p_role;
  if v_id is null then raise exception 'profil inconnu %', p_role; end if;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute 'select ' || p_sql into v_res;
  exception when others then
    v_res := sqlstate || ':' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return coalesce(nullif(v_res, ''), 'ok');
end $$;

-- One history row of a bag, as one line.
create function pg_temp.ligne(p_role text, p_sachet text) returns text language sql as $$
  select pg_temp.valeur(p_role, format(
    $f$(select concat_ws('|', qui, ref_cbdoo, batch, coalesce(emplacement_box, '-'), lieu,
                         coalesce(annule_qui, '-'), (annule_le is not null)::text)
          from public.m_retours_box() where sachet_id = %L order by id desc limit 1)$f$, p_sachet))
$$;

select no_plan();

/* ---------- 1. catalog ---------- */

select ok((select prosecdef from pg_proc where oid = to_regprocedure(f)), format('%s est security definer', f))
  from unnest(array['public.m_retours_box()', 'public.m_annuler_retour(text,text)']) f;
select ok((select exists (select 1 from unnest(proconfig) c where c like 'search_path=public%')
             from pg_proc where oid = to_regprocedure(f)), format('%s fixe son search_path', f))
  from unnest(array['public.m_retours_box()', 'public.m_annuler_retour(text,text)']) f;
select is(has_function_privilege(r, f, 'execute'), r <> 'anon', format('%s : execute pour %s', f, r))
  from unnest(array['public.m_retours_box()', 'public.m_annuler_retour(text,text)']) f,
       unnest(array['anon', 'authenticated', 'service_role']) r;
select is(has_table_privilege(r, 'app.reglage_retour_box', 'select'), false, format('%s ne lit pas le code', r))
  from unnest(array['anon', 'authenticated']) r;
select is((select count(*)::int from app.reglage_retour_box), 1, 'une seule ligne de réglage');
select ok((select code_hash <> '123' and code_hash = extensions.crypt('123', code_hash) from app.reglage_retour_box),
  'le code par défaut 123 est stocké haché (bcrypt), jamais en clair');

/* ---------- fixtures: one variety, five bags at the box ---------- */

insert into public.reference (ref_cbdoo, emplacement, a_recommander_le)
values ('ZZ RETOUR 0745', 'L-45', '2026-01-01');
insert into public.sachet (id, batch, n, total, poids_g, ref_cbdoo, qr, imprime_le, lieu, emplacement)
select 'ZZ-0745-' || i, 'Z745', i, 5, 250, 'ZZ RETOUR 0745', 'QR-ZZ-0745-' || i, '2026-02-01', 'Au box', 'B-0' || i
  from generate_series(1, 5) i;

/* ---------- 2. the history ---------- */

select is(pg_temp.valeur('LUMECAV', $$public.m_scan_local('ZZ-0745-1') ->> 'refus'$$), 'false', 'LUMECAV ramène ZZ-0745-1');
select is((select a_recommander_le from public.reference where ref_cbdoo = 'ZZ RETOUR 0745'), null::date,
  'le scan d un nouveau lot a retiré la variété de la liste à recommander');
select is(pg_temp.valeur('LUMECAV', $$public.m_scan_local('ZZ-0745-2') ->> 'refus'$$), 'false', 'LUMECAV ramène ZZ-0745-2');

select is(pg_temp.ligne('LUMECAV', 'ZZ-0745-1'), 'LUMECAV|ZZ RETOUR 0745|Z745|B-01|En stock local|-|false',
  'historique : qui, Réf. CBDOO, batch, emplacement au box quitté, lieu actuel, pas annulé');
select is(pg_temp.ligne('Lukasz', 'ZZ-0745-1'), 'LUMECAV|ZZ RETOUR 0745|Z745|B-01|En stock local|-|false',
  'Lukasz (Stock voir) lit le même historique');
select is(pg_temp.valeur('LUMECAV', $$(select le = (now() at time zone 'Europe/Paris')::date and heure ~ '^\d\d:\d\d$'
                                         from public.m_retours_box() where sachet_id = 'ZZ-0745-1')::text$$), 'true',
  'historique : date et heure de Paris (HH:MI)');
select is(pg_temp.valeur('LUMECAV', $$(select string_agg(sachet_id, ',' order by n)
                                         from (select sachet_id, row_number() over () n from public.m_retours_box()
                                                where sachet_id like 'ZZ-0745-%') x)$$),
  'ZZ-0745-2,ZZ-0745-1', 'historique : le plus récent d abord');
select is(pg_temp.valeur(r, $$(select count(*) from public.m_retours_box())::text$$),
  '42501:Réservé à Stock (L) ou Scan (M)', format('%s ne lit pas l historique', r))
  from unnest(array['Gauthier', 'Jay']) r;

/* ---------- 3. the cancel: refusals ---------- */

select is(pg_temp.valeur(r, $$public.m_annuler_retour('ZZ-0745-1', '123')::text$$),
  '42501:Réservé à Scan (M) ou Stock (L)', format('%s ne peut pas annuler', r))
  from unnest(array['Gauthier', 'Jay']) r;
select is(pg_temp.valeur('Lukasz', $$public.m_annuler_retour('ZZ-0745-1', '999')::text$$), '28P01:Code incorrect',
  'mauvais code refusé');
select is(pg_temp.valeur('Lukasz', $$public.m_annuler_retour('ZZ-0745-1', null)::text$$), '28P01:Code incorrect',
  'code vide refusé');
select is(pg_temp.valeur('Lukasz', $$public.m_annuler_retour('ZZ-INCONNU-0745', '123')::text$$), 'P0002:Sachet introuvable',
  'sachet inconnu refusé');
select is(pg_temp.valeur('Lukasz', $$public.m_annuler_retour('ZZ-0745-5', '123')::text$$),
  'P0002:Aucun retour du box à annuler pour ce sachet', 'sachet jamais ramené refusé');
select is((select lieu from public.sachet where id = 'ZZ-0745-1'), 'En stock local', 'les refus ne touchent pas au sachet');

-- Emptied since (a fixture write as postgres: the bag is Vide).
update public.sachet set lieu = 'Vide', vide_le = '2026-10-16' where id = 'ZZ-0745-2';
select is(pg_temp.valeur('Lukasz', $$public.m_annuler_retour('ZZ-0745-2', '123')::text$$),
  '55000:Impossible : ce sachet n''est plus En stock local (maintenant Vide)', 'sachet vidé depuis : refusé');

-- Changed since (someone else wrote the bag: its version moved on).
select is(pg_temp.valeur('LUMECAV', $$public.m_scan_local('QR-ZZ-0745-3') ->> 'refus'$$), 'false', 'LUMECAV ramène ZZ-0745-3 par son QR');
update public.sachet set version = version + 1 where id = 'ZZ-0745-3';
select is(pg_temp.valeur('Lukasz', $$public.m_annuler_retour('ZZ-0745-3', '123')::text$$),
  '55000:Impossible : le sachet a changé depuis ce scan', 'sachet modifié depuis le scan : refusé');

/* ---------- 3. the cancel: success, Lukasz (L) ---------- */

create temp table avant as select version from public.sachet where id = 'ZZ-0745-1';
select is(pg_temp.valeur('Lukasz', $$public.m_annuler_retour('QR-ZZ-0745-1', '123')::text$$), 'ok',
  'Lukasz annule le retour de ZZ-0745-1 avec le code (par son QR)');
select is((select concat_ws('|', lieu, emplacement, coalesce(local_le::text, '-')) from public.sachet where id = 'ZZ-0745-1'),
  'Au box|B-01|-', 'sachet remis Au box, à son emplacement, sans date de passage au local');
select is((select version from public.sachet where id = 'ZZ-0745-1'), (select version + 1 from avant),
  'une seule montée de version, comme Retour');
select is((select a_recommander_le from public.reference where ref_cbdoo = 'ZZ RETOUR 0745'), '2026-01-01'::date,
  'le drapeau à recommander que le scan avait retiré est rétabli');
select is((select (annule_le is not null)::text || '|' || (annule_par = (select id from public.profil where role = 'Lukasz'))::text
             from public.action_log where action = 'm_scan_local' and scope_id = 'ZZ-0745-1' order by id desc limit 1),
  'true|true', 'la ligne action_log du scan est marquée annulée par Lukasz');
select is((select count(*)::int from public.journal
            where objet = 'Sachet ZZ-0745-1' and quoi = 'Retour du box annulé' and qui = 'Lukasz'
              and ancienne = 'En stock local · L-45' and nouvelle = 'Au box · B-01' and col = '95'),
  1, 'une ligne Journal "Retour du box annulé"');
select is((select externe from public.action_log where action = 'm_annuler_retour' and scope_id = 'ZZ-0745-1'),
  'un retour annulé se refait en scannant le sachet de nouveau', 'l annulation est externe : Retour ne la défait pas');
select is(pg_temp.valeur('Lukasz', $$public.retour()$$),
  'P0001:Impossible: un retour annulé se refait en scannant le sachet de nouveau', 'Retour de Lukasz refusé avec la raison');
select is(pg_temp.ligne('LUMECAV', 'ZZ-0745-1'), 'LUMECAV|ZZ RETOUR 0745|Z745|B-01|Au box|Lukasz|true',
  'historique : la ligne dit annulé, par qui, et où est le sachet maintenant');
select is(pg_temp.valeur('Lukasz', $$public.m_annuler_retour('ZZ-0745-1', '123')::text$$),
  '55000:Ce retour du box est déjà annulé', 'deuxième annulation refusée');

-- Scanned again: a new row, the cancelled one stays in the history.
select is(pg_temp.valeur('LUMECAV', $$public.m_scan_local('ZZ-0745-1') ->> 'refus'$$), 'false', 'ZZ-0745-1 ramené de nouveau');
select is(pg_temp.valeur('LUMECAV', $$(select string_agg((annule_le is not null)::text, ',' order by id desc)
                                         from public.m_retours_box() where sachet_id = 'ZZ-0745-1')$$),
  'false,true', 'deux lignes pour ce sachet : la nouvelle, puis l annulée');

/* ---------- 4. the code changed by Admin, the cancel by LUMECAV (M) ---------- */

update app.reglage_retour_box set code_hash = extensions.crypt('4567', extensions.gen_salt('bf'));
select is(pg_temp.valeur('LUMECAV', $$public.m_scan_local('ZZ-0745-4') ->> 'refus'$$), 'false', 'LUMECAV ramène ZZ-0745-4');
select is(pg_temp.valeur('LUMECAV', $$public.m_annuler_retour('ZZ-0745-4', '123')::text$$), '28P01:Code incorrect',
  'après le changement, 123 est refusé');
select is(pg_temp.valeur('LUMECAV', $$public.m_annuler_retour('ZZ-0745-4', '4567')::text$$), 'ok',
  'LUMECAV (Scan modifier) annule avec le nouveau code');
select is((select lieu || '|' || emplacement from public.sachet where id = 'ZZ-0745-4'), 'Au box|B-04', 'ZZ-0745-4 remis Au box');

select * from finish();
rollback;
