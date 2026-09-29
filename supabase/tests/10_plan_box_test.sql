-- supabase/tests/10_plan_box_test.sql
-- Wave 14, P3-2 (migration 0739): the box plan (step 111) records what the Plan tab shows.
--
-- 1. retraits is exactly v_stock where a_ramener (v10: one full bag or fewer at the local
--    and bags at the box), with nb_box, nb_local and the variety's slot, even with no sale.
-- 2. depots is every bag at the box not yet covered by a plan, sorted by Réf. CBDOO then
--    id: special bags, the seed's and the J0 import's bags and already stamped bags stay out.
-- 3. The plan stamps its bags, writes the Journal row and the action_log row.
-- 4. With nothing to drop but a variety to bring back, the call succeeds (it raised before);
--    with both lists empty it still refuses; callers without Stock (L) are refused.
-- 5. app.job_a_ramener (column 107, Monday and Thursday) lists the same varieties.
--
-- Everything rolls back.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

create function pg_temp.entrer(p_role text) returns void language plpgsql as $$
declare v_id uuid;
begin
  select id into v_id from public.profil where role::text = p_role;
  if v_id is null then raise exception 'profil inconnu %', p_role; end if;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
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

-- Returns 'ok' or '<sqlstate>:<message>' instead of raising.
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

-- Like pg_temp.comme, but an error comes back as '<sqlstate>:<message>' instead of raising.
create function pg_temp.valeur(p_role text, p_sql text) returns text language plpgsql as $$
declare v_res text;
begin
  perform pg_temp.entrer(p_role);
  begin
    execute 'select ' || p_sql into v_res;
  exception when others then
    v_res := sqlstate || ':' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end $$;

select no_plan();

-- A Monday on the simulated clock (JOURS_BOX: lundi et jeudi).
update app.horloge set aujourd_hui = '2026-09-21', reel = false;

-- Fixtures, scratch Réf. CBDOO ZZ PLAN ..., no sale anywhere:
--   A: 1 bag local, 3 at the box already placed           -> à ramener
--   B: 2 local, 1 at the box already placed               -> not à ramener
--   C: 2 local, 2 at the box not placed (ids out of order)-> à déposer, not à ramener
--   D: 1 at the box not placed, none local                -> à déposer and à ramener
--   E: a special bag at the box, a J0 bag, a seed bag     -> never à déposer
--   a bag without Réf. CBDOO at the box, not placed      -> à déposer, listed last
insert into public.reference (ref_cbdoo, emplacement) values ('ZZ PLAN A', 'Étagère 3')
on conflict (ref_cbdoo) do update set emplacement = excluded.emplacement;
insert into public.sachet (id, ref_cbdoo, poids_g, lieu, plan_id, special, qr) values
  ('ZZPA-1', 'ZZ PLAN A', 250, 'En stock local', 'seed', null, 'ZZPA-1'),
  ('ZZPA-2', 'ZZ PLAN A', 250, 'Au box', 'seed', null, 'ZZPA-2'),
  ('ZZPA-3', 'ZZ PLAN A', 250, 'Au box', 'seed', null, 'ZZPA-3'),
  ('ZZPA-4', 'ZZ PLAN A', 250, 'Au box', 'seed', null, 'ZZPA-4'),
  ('ZZPB-1', 'ZZ PLAN B', 250, 'En stock local', 'seed', null, 'ZZPB-1'),
  ('ZZPB-2', 'ZZ PLAN B', 250, 'En stock local', 'seed', null, 'ZZPB-2'),
  ('ZZPB-3', 'ZZ PLAN B', 250, 'Au box', 'seed', null, 'ZZPB-3'),
  ('ZZPC-3', 'ZZ PLAN C', 250, 'En stock local', null, null, 'ZZPC-3'),
  ('ZZPC-4', 'ZZ PLAN C', 250, 'En stock local', null, null, 'ZZPC-4'),
  ('ZZPC-2', 'ZZ PLAN C', 250, 'Au box', null, null, 'ZZPC-2'),
  ('ZZPC-1', 'ZZ PLAN C', 250, 'Au box', null, null, 'ZZPC-1'),
  ('ZZPD-1', 'ZZ PLAN D', 500, 'Au box', null, null, 'ZZPD-1'),
  ('ZZPE-SM', 'ZZ PLAN E', 0, 'Au box', null, 'smallbud', 'ZZPE-SM'),
  ('ZZPE-J0', 'ZZ PLAN E', 250, 'Au box', 'J0', null, 'ZZPE-J0'),
  ('ZZPE-SEED', 'ZZ PLAN E', 250, 'Au box', 'seed', null, 'ZZPE-SEED'),
  ('ZZPZ-SANSREF', null, 250, 'Au box', null, null, 'ZZPZ-SANSREF');

-- What the Plan tab shows, read as LUMECAV the way the screen reads it, before the click.
create temp table ecran_ramener as
  select pg_temp.comme('LUMECAV',
    $$(select jsonb_agg(ref_cbdoo order by ref_cbdoo) from public.v_stock where a_ramener)$$)::jsonb as refs;
create temp table ecran_deposer as
  select jsonb_agg(id order by ref_cbdoo nulls last, id) as ids
    from public.sachet where lieu = 'Au box' and special is null and plan_id is null;

select ok((select refs from ecran_ramener) @> '["ZZ PLAN A", "ZZ PLAN D"]'::jsonb
      and not (select refs from ecran_ramener) @> '["ZZ PLAN B"]'::jsonb
      and not (select refs from ecran_ramener) @> '["ZZ PLAN C"]'::jsonb,
  'fixture: the screen lists A and D à ramener, not B nor C');

-- ===========================================================================================
-- 1 to 3. The first plan.
-- ===========================================================================================

create temp table plan1 as select pg_temp.comme('LUMECAV', 'public.l_plan_box()')::uuid as id;
create temp table p1 as select p.* from public.plan_box p where p.id = (select id from plan1);

select is((select count(*)::int from p1), 1, 'plan: one plan_box row');
select is((select jsonb_agg(r ->> 'ref_cbdoo' order by r ->> 'ref_cbdoo') from p1, jsonb_array_elements(p1.retraits) r),
  (select refs from ecran_ramener), 'retraits: exactly the varieties the screen shows à ramener');
select is((select r from p1, jsonb_array_elements(p1.retraits) r where r ->> 'ref_cbdoo' = 'ZZ PLAN A'),
  '{"ref_cbdoo": "ZZ PLAN A", "nb_box": 3, "nb_local": 1, "emplacement": "Étagère 3"}'::jsonb,
  'retraits: counts at the box and the local, and the local slot, with no sale at all');
select is((select r ->> 'emplacement' from p1, jsonb_array_elements(p1.retraits) r where r ->> 'ref_cbdoo' = 'ZZ PLAN D'),
  null, 'retraits: no slot invented for a variety without one');

select is((select depots from p1), (select ids from ecran_deposer),
  'depots: exactly the bags at the box no plan covers, by Réf. CBDOO then id');
select ok((select depots from p1) @> '["ZZPC-1", "ZZPC-2", "ZZPD-1", "ZZPZ-SANSREF"]'::jsonb,
  'depots: the new bags of C and D and the bag without Réf. CBDOO');
select is((select jsonb_agg(x order by o) from p1, jsonb_array_elements_text(p1.depots) with ordinality e(x, o)
            where x in ('ZZPC-1', 'ZZPC-2', 'ZZPD-1', 'ZZPZ-SANSREF')),
  '["ZZPC-1", "ZZPC-2", "ZZPD-1", "ZZPZ-SANSREF"]'::jsonb, 'depots: sorted by Réf. CBDOO, then id, no Réf. last');
select is((select count(*)::int from p1, jsonb_array_elements_text(p1.depots) x
            where x in ('ZZPE-SM', 'ZZPE-J0', 'ZZPE-SEED', 'ZZPA-2', 'ZZPB-3', 'ZZPC-3')), 0,
  'depots: never a special bag, a J0 or seed bag, or a bag at the local');

select is((select count(*)::int from public.sachet s, p1 where s.plan_id = p1.id::text), (select jsonb_array_length(depots) from p1),
  'the plan stamps every bag it lists, and only those');
select is((select plan_id from public.sachet where id = 'ZZPE-J0'), 'J0', 'a J0 bag keeps its plan_id');
select is((select nouvelle from public.journal where objet = 'Stock' and quoi = 'Plan du box imprimé' and col = '111'
            order by id desc limit 1),
  (select jsonb_array_length(depots) || ' sachet(s) à déposer, ' || jsonb_array_length(retraits) || ' référence(s) à ramener' from p1),
  'Journal: the plan row with both counts');
select is((select externe from public.action_log where action = 'l_plan_box' order by id desc limit 1),
  'la feuille du box est imprimée', 'action_log: the sheet left the building, Retour refuses it');

-- ===========================================================================================
-- 4. Nothing left to drop, varieties to bring back: a second plan is still printed.
-- ===========================================================================================

create temp table plan2 as select pg_temp.valeur('LUMECAV', 'public.l_plan_box()') as res;
select ok((select res from plan2) ~ '^[0-9a-f-]{36}$',
  'only à ramener: the plan is printed (it raised "Rien à déposer ni à ramener" before 0739)');
select is((select depots from public.plan_box where id::text = (select res from plan2)), '[]'::jsonb,
  'only à ramener: no bag listed twice');
select ok(jsonb_array_length((select retraits from public.plan_box where id::text = (select res from plan2))) > 0,
  'only à ramener: the varieties to bring back are recorded');

savepoint vide;
update public.sachet set lieu = 'En stock local' where lieu = 'Au box';
select is(pg_temp.essai('Lukasz', 'select public.l_plan_box()'), '22023:Rien à déposer ni à ramener',
  'both lists empty: still refused');
rollback to savepoint vide;

select is(split_part(pg_temp.essai('Gauthier', 'select public.l_plan_box()'), ':', 1), '42501', 'Gauthier (no Stock) refused');
select is(split_part(pg_temp.essai('Jay', 'select public.l_plan_box()'), ':', 1), '42501', 'Jay (no Stock) refused');
select is(pg_temp.essai('Karol', 'select public.l_plan_box()'), 'ok', 'Karol (Stock) may print it');
select is(has_function_privilege('authenticated', 'public.l_plan_box_impl()', 'execute'), false,
  'l_plan_box_impl stays behind the logging wrapper');

-- ===========================================================================================
-- 5. The twice-weekly list, as cron runs it (no JWT).
-- ===========================================================================================

select ok(app.stock_demarre(), 'precondition: the ledger has started (J0)');

select app.job_a_ramener();
create temp table notif as
  select n.* from public.notification n where n.col = '107' and n.created_at = now();
select is((select jsonb_agg(split_part(l, ' : ', 1) order by split_part(l, ' : ', 1)) from notif, unnest(notif.lignes) l),
  (select jsonb_agg(ref_cbdoo order by ref_cbdoo) from public.v_stock where a_ramener),
  'job_a_ramener: the same varieties as the Plan tab, with no sale anywhere');
select ok((select 'ZZ PLAN A : local 1 sachet(s), 250 g, box 3 sachet(s), 750 g' = any(lignes) from notif),
  'job_a_ramener: one line per variety with both counts');
select is((select relance_ramener_le from public.reference where ref_cbdoo = 'ZZ PLAN A'), '2026-09-21'::date,
  'job_a_ramener: the variety is stamped');
select is((select count(*)::int from public.tache where pour = 'Lukasz' and type = 'ramener' and ouverte), 1,
  'job_a_ramener: one open task for Lukasz');

update app.horloge set aujourd_hui = '2026-09-22';
create temp table avant_mardi as select count(*)::int as n from public.notification where col = '107';
select app.job_a_ramener();
select is((select count(*)::int from public.notification where col = '107'), (select n from avant_mardi),
  'job_a_ramener: nothing on a Tuesday');

-- Review fix: on the simulated clock jour_suivant (0732) runs the job inside a definer
-- function with the JWT of whoever clicked. v_stock hides every row from a caller without
-- Stock (L), so the list must not depend on the caller: Jay (no L) gets the cron's list.
update app.horloge set aujourd_hui = '2026-09-24'; -- a Thursday
create temp table avant_cron as select id from public.notification where col = '107';
select app.job_a_ramener();
create temp table notif_cron as
  select n.* from public.notification n where n.col = '107' and n.id not in (select id from avant_cron);
update public.reference set relance_ramener_le = null where ref_cbdoo like 'ZZ PLAN %';

create temp table avant_jay as select id from public.notification where col = '107';
select set_config('request.jwt.claims',
  json_build_object('sub', (select id from public.profil where role::text = 'Jay'), 'role', 'authenticated', 'aal', 'aal2')::text, true);
select ok(app.role()::text = 'Jay' and not app.peut_voir('L'), 'precondition: the JWT is Jay''s, and Jay has no Stock (L)');
select app.job_a_ramener();
select set_config('request.jwt.claims', '', true);
create temp table notif_jay as
  select n.* from public.notification n where n.col = '107' and n.id not in (select id from avant_jay);

select is((select lignes from notif_jay), (select lignes from notif_cron),
  'job_a_ramener: run with Jay''s JWT (jour_suivant), the very lines cron writes the same day, not an empty list');
select is((select relance_ramener_le from public.reference where ref_cbdoo = 'ZZ PLAN A'), '2026-09-24'::date,
  'job_a_ramener: with Jay''s JWT the variety is stamped too');
-- Computed from the bags (no v_stock), the list and its rupture dates still match v_stock.
select is((select jsonb_agg(x order by x) from (
             select split_part(l, ' : ', 1) || '|' || coalesce(substring(l from 'rupture estimée ([0-9-]+)$'), '') as x
               from notif_cron, unnest(notif_cron.lignes) l) t),
  (select jsonb_agg(ref_cbdoo || '|' || coalesce(rupture_estimee_le::text, '') order by ref_cbdoo || '|' || coalesce(rupture_estimee_le::text, ''))
     from public.v_stock where a_ramener),
  'job_a_ramener: the varieties and rupture dates of v_stock where a_ramener');

select * from finish();
rollback;
