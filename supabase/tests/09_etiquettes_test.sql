-- supabase/tests/09_etiquettes_test.sql
-- Wave 14, P0-3 (migration 0738): bag IDs printed by the CRM.
--
-- 1. j_imprimer numbers every new bag from the S- counter, in n order, with qr = id (the QR
--    holds the ID alone, like the J0 labels); n/N, the weights and the no-ledger rule are
--    unchanged; the Journal row names the range.
-- 2. A second line with the same batch gets the next numbers (the old batch-n IDs failed on
--    the primary key); an ID already taken, as id or as qr, is skipped.
-- 3. app.nouvel_id_sachet: never below S-1401 even if the counter is set lower, an upward
--    move is honoured, never truncated past S-9999, a missing counter restarts at S-1401, a
--    rolled-back print gives its numbers back, and nobody but the definer RPCs may call it.
-- 4. A new bag is found by the scan (m_scan_local) through its ID.
--
-- Never hard-codes S-1401 for a print: the counter moves whenever the vitest suites print.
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

create function pg_temp.faire(p_role text, p_sql text) returns void language plpgsql as $$
begin
  perform pg_temp.comme(p_role, p_sql);
end $$;

-- Like pg_temp.comme, but returns 'ok' or '<sqlstate>:<message>' instead of raising.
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

-- The bag ID with number p_n, as the counter formats it.
create function pg_temp.sid(p_n integer) returns text language sql as $$
  select 'S-' || lpad(p_n::text, greatest(4, length(p_n::text)), '0')
$$;

-- The numeric part of an S- ID.
create function pg_temp.num(p_id text) returns integer language sql as $$
  select substring(p_id from '^S-([0-9]+)$')::integer
$$;

select no_plan();

update app.horloge set aujourd_hui = '2026-09-20', reel = false;

-- Fixtures: one order, four ready lines. Lines A and B share batch T90 on purpose.
insert into public.commande (id, date_creation, statut, cree_par, mode, fournisseur_id)
values ('CMD-TEST-ETQ', '2026-09-15', 'Réception en cours', 'Lukasz', 'Devis', 'f1');
insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, quantite_recue_kg, prix_achat_g, categorie,
                          type_produit, nouveau, batch, ref_cbdoo, photo_produit)
values
  ('e9000000-0000-4000-8000-000000000001', 'CMD-TEST-ETQ', 'Etq A', 1.1, 1.1, 0.4, 'Moyen', 'Fleur', 'non', 'T90', 'ZZ ETQ A', 'p.jpg'),
  ('e9000000-0000-4000-8000-000000000002', 'CMD-TEST-ETQ', 'Etq B', 0.5, 0.5, 0.4, 'Moyen', 'Fleur', 'non', 'T90', 'ZZ ETQ B', 'p.jpg'),
  ('e9000000-0000-4000-8000-000000000003', 'CMD-TEST-ETQ', 'Etq C', 0.5, 0.5, 0.4, 'Moyen', 'Fleur', 'non', 'T91', 'ZZ ETQ C', 'p.jpg'),
  ('e9000000-0000-4000-8000-000000000004', 'CMD-TEST-ETQ', 'Etq D', 0.25, 0.25, 0.4, 'Moyen', 'Fleur', 'non', 'T92', 'ZZ ETQ D', 'p.jpg');
update public.ligne set pret_a_produire = 'Prêt à produire', controle_le = '2026-09-20', grammage_sachet = 500
 where cmd_id = 'CMD-TEST-ETQ';
update public.ligne set grammage_sachet = 250 where id = 'e9000000-0000-4000-8000-000000000004';

create temp table depart as select valeur from public._compteur where cle = 'sachet';
create temp table mouvements_avant as select count(*)::int as n from public.mouvement;

select ok((select valeur from depart) >= 1400, 'counter: at or past the pre-printed range (last number >= 1400)');

-- ===========================================================================================
-- 1. j_imprimer numbers the bags from the counter.
-- ===========================================================================================

select pg_temp.faire('LUMECAV', $$public.j_imprimer('e9000000-0000-4000-8000-000000000001')$$);

select is((select array_agg(id order by n) from public.sachet where ligne_id = 'e9000000-0000-4000-8000-000000000001'),
  array[pg_temp.sid((select valeur from depart) + 1), pg_temp.sid((select valeur from depart) + 2),
        pg_temp.sid((select valeur from depart) + 3)],
  'j_imprimer: three consecutive S- IDs after the counter, in n order');
select ok((select bool_and(pg_temp.num(id) >= 1401) from public.sachet where ligne_id = 'e9000000-0000-4000-8000-000000000001'),
  'j_imprimer: every new ID is S-1401 or above, never in the J0 range S-0001 to S-1393');
select is((select count(*)::int from public.sachet where ligne_id = 'e9000000-0000-4000-8000-000000000001' and qr = id), 3,
  'j_imprimer: qr = id, the QR holds the bag ID alone');
select is((select count(*)::int from public.sachet where ligne_id = 'e9000000-0000-4000-8000-000000000001' and qr like 'QR-%'), 0,
  'j_imprimer: no QR- prefix any more');
select is((select array_agg(n || '/' || total || ' ' || poids_g order by n) from public.sachet
            where ligne_id = 'e9000000-0000-4000-8000-000000000001'),
  array['1/3 500', '2/3 500', '3/3 100'], 'j_imprimer: n/N and the remainder weight unchanged');
select is((select count(distinct batch)::int || ' ' || min(batch) || ' ' || min(lieu) from public.sachet
            where ligne_id = 'e9000000-0000-4000-8000-000000000001'),
  '1 T90 Au box', 'j_imprimer: the batch stays on the bag, every bag Au box');
select is((select count(*)::int from public.mouvement), (select n from mouvements_avant),
  'j_imprimer: still no ledger row');
select is((select valeur from public._compteur where cle = 'sachet'), (select valeur from depart) + 3,
  'counter: advanced by exactly the number of bags');
select is((select nouvelle from public.journal where ligne_id = 'e9000000-0000-4000-8000-000000000001'
            and quoi like 'Étiquettes imprimées%' order by created_at desc limit 1),
  'avec Réf. CBDOO ZZ ETQ A · ' || pg_temp.sid((select valeur from depart) + 1) || ' à ' || pg_temp.sid((select valeur from depart) + 3),
  'Journal: the row names the ID range');

-- ===========================================================================================
-- 2. The same batch on a second line, and IDs already taken.
-- ===========================================================================================

select is(pg_temp.essai('LUMECAV', $$select public.j_imprimer('e9000000-0000-4000-8000-000000000002')$$), 'ok',
  'same batch T90 on a second line: printed, no primary key error');
select is((select array_agg(id order by n) from public.sachet where ligne_id = 'e9000000-0000-4000-8000-000000000002'),
  array[pg_temp.sid((select valeur from depart) + 4)], 'same batch: the next number');
select is((select nouvelle from public.journal where ligne_id = 'e9000000-0000-4000-8000-000000000002'
            and quoi like 'Étiquettes imprimées%' order by created_at desc limit 1),
  'avec Réf. CBDOO ZZ ETQ B · ' || pg_temp.sid((select valeur from depart) + 4),
  'Journal: a single bag names its ID alone');

-- A bag already carries the next number as its id (a sac entamé typed by hand), and the one
-- after as its qr: both are skipped.
insert into public.sachet (id, ref_cbdoo, poids_g, lieu, qr)
values (pg_temp.sid((select valeur from depart) + 5), 'ZZ ETQ X', 130, 'En stock local', pg_temp.sid((select valeur from depart) + 5)),
       ('ZZ-ETQ-QR', 'ZZ ETQ X', 130, 'En stock local', pg_temp.sid((select valeur from depart) + 6));
select is(pg_temp.essai('LUMECAV', $$select public.j_imprimer('e9000000-0000-4000-8000-000000000003')$$), 'ok',
  'a print over IDs already taken still succeeds');
select is((select array_agg(id order by n) from public.sachet where ligne_id = 'e9000000-0000-4000-8000-000000000003'),
  array[pg_temp.sid((select valeur from depart) + 7)], 'an ID taken as id or as qr is skipped, never reused');

-- ===========================================================================================
-- 3. app.nouvel_id_sachet itself.
-- ===========================================================================================

savepoint compteur;
-- Review fix: a counter set below the floor must never hand out a pre-printed number. Before
-- the J0 import no bag row says S-0006 is taken, so skipping taken IDs alone would reuse it.
update public._compteur set valeur = 5 where cle = 'sachet';
select ok(pg_temp.num(app.nouvel_id_sachet()) >= 1401,
  'floor: a counter set below 1400 still gives S-1401 or above, never a J0 number');
update public._compteur set valeur = 4999 where cle = 'sachet';
select is(app.nouvel_id_sachet(), 'S-5000', 'an upward move of the counter is honoured');
update public._compteur set valeur = 9999 where cle = 'sachet';
select is(app.nouvel_id_sachet(), 'S-10000', 'format: never truncated after S-9999');
delete from public._compteur where cle = 'sachet';
-- The bags this file printed already hold S-1401 upward when the stack is fresh, so the
-- expected ID is the first one from S-1401 that no bag carries.
select is(app.nouvel_id_sachet(),
  (select pg_temp.sid(min(g)) from generate_series(1401, 1401 + 100000) g
    where not exists (select 1 from public.sachet where id = pg_temp.sid(g) or qr = pg_temp.sid(g))),
  'a missing counter restarts at the S-1401 floor, skipping the IDs taken');
rollback to savepoint compteur;

savepoint annule;
select pg_temp.faire('LUMECAV', $$public.j_imprimer('e9000000-0000-4000-8000-000000000004')$$);
rollback to savepoint annule;
select is((select valeur from public._compteur where cle = 'sachet'), (select valeur from depart) + 7,
  'a rolled-back print gives its numbers back');

select is(has_function_privilege('authenticated', 'app.nouvel_id_sachet()', 'execute'), false,
  'app.nouvel_id_sachet: not callable by authenticated');
select is(has_function_privilege('anon', 'app.nouvel_id_sachet()', 'execute'), false,
  'app.nouvel_id_sachet: not callable by anon');
select is(has_function_privilege('authenticated', 'public.j_imprimer(uuid)', 'execute'), true,
  'j_imprimer: still callable by authenticated (the screen J button)');

-- ===========================================================================================
-- 4. The scan finds a new bag by the ID its QR holds.
-- ===========================================================================================

select is(pg_temp.comme('LUMECAV', format('public.m_scan_local(%L)', pg_temp.sid((select valeur from depart) + 1)))::jsonb ->> 'refus',
  'false', 'scan: the new ID is a known label');
select is((select lieu from public.sachet where id = pg_temp.sid((select valeur from depart) + 1)), 'En stock local',
  'scan: the bag moved to the local');

select * from finish();
rollback;
