-- supabase/tests/06_stock_v10_test.sql
-- Stock pipeline v10 (wave 13, migrations 0725 and 0726).
--
-- 1. The ledger's own guards: append-only (UPDATE, DELETE, TRUNCATE refused, the app.purge
--    bypass), type / source, Inventaire comment, inverse rows, one active Réception per line.
-- 2. Réception: validated quality control, corrected then validated again, dispute ruled,
--    Réf. CBDOO assigned later; labels and box to local scans write nothing; the last bag
--    takes the remainder.
-- 3. Acceptance: the pipeline's own worked example (Amnesia Haze, columns 1 to 14) replayed
--    through the RPCs under a scratch variety name: théorique 9 175, physique 9 250,
--    vendables 9 175, écart 0, then Retour +50: 9 225, 9 225, 0.
-- 4. vente_export idempotent, an unknown ID produit WooCommerce waits and l_id_woo writes it,
--    a Box produit writes one row per variety, Corriger a Oui writes the inverse rows and
--    restores the dernier Oui, Annulation refused on a non-exported order, J0 refused twice,
--    stock task twins closed together, the real clock refuses the simulation callers.
-- 5. 0727: J0 counts validated lines without bags, categorie and transit for LUMECAV, the
--    views hidden without Stock (L), the retour_client task lien, a special bag never empty,
--    Corriger reopens exactly the Oui's bags, the composition of the day is deterministic,
--    the twin task closed whatever its title, a Retour of the QC writes the inverse row.
-- 6. 0728 (wave 13.4 reviews): one answer per bag, two variations of one product, J0
--    Réception rows, the variety lock, special bags at J0, formes per product, the SAV
--    ticket and the Annulation cap, J0 lock order, pre-J0 answers, Réachat months, per
--    variety correction, special label tasks, the 10 % banner, Box produit rupture tasks,
--    unknown labels, the Box produit ID, the date a bag came local.
-- 7. 0729 (re-review): J0 matches imported bags without ligne_id, no alert before J0 or
--    for a variety never bagged, lock order of Corriger and the scans, a bag without Réf.
--    CBDOO scanned local, the global pre-J0 guard, sorted locks of the multi-variety
--    writers, Corriger takes grams back from the bag the Oui filled.
--
-- pg_temp.comme(role, sql) runs one statement as that seeded user (or the service role), the
-- way PostgREST would, and returns its result as text; errors propagate. pg_temp.essai does
-- the same and returns '<sqlstate>:<message>' instead of raising. Everything rolls back.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

create function pg_temp.entrer(p_role text) returns void language plpgsql as $$
declare v_id uuid;
begin
  if p_role = 'service_role' then
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    perform set_config('role', 'service_role', true);
  elsif p_role = 'anon' then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    perform set_config('role', 'anon', true);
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

create function pg_temp.faire(p_role text, p_sql text) returns void language plpgsql as $$
begin
  perform pg_temp.comme(p_role, p_sql);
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

create function pg_temp.essai(p_role text, p_sql text) returns text language plpgsql as $$
declare v_res text;
begin
  if p_role is not null then perform pg_temp.entrer(p_role); end if;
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

-- Grams of one variety as the screens read them.
create function pg_temp.st(p_ref text) returns public.v_stock language sql as $$
  select * from public.v_stock where ref_cbdoo = p_ref
$$;

-- Bag n of the two printed lines. 0738: j_imprimer numbers bags from the S- counter, so the
-- ID is read back instead of assumed (it was batch || '-' || n before).
create function pg_temp.t10(p_n integer) returns text language sql as $$
  select id from public.sachet where ligne_id = 'c0000000-0000-4000-8000-000000000001' and n = p_n
$$;
create function pg_temp.t11(p_n integer) returns text language sql as $$
  select id from public.sachet where ligne_id = 'c0000000-0000-4000-8000-000000000002' and n = p_n
$$;

select no_plan();

-- The simulated clock, a week after the seed's demo date.
update app.horloge set aujourd_hui = '2026-09-20', reel = false;

-- Fixtures: one supplier order, five lines. Scratch Réf. CBDOO, all prefixed ZZ.
insert into public.commande (id, date_creation, statut, cree_par, mode, fournisseur_id)
values ('CMD-TEST-V10', '2026-09-15', 'Réception en cours', 'Lukasz', 'Devis', 'f1');
insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, quantite_recue_kg, prix_achat_g, categorie,
                          type_produit, nouveau, batch, ref_cbdoo, photo_produit)
values
  ('c0000000-0000-4000-8000-000000000001', 'CMD-TEST-V10', 'Amnesia Haze', 10, 10, 0.4, 'Cher', 'Fleur', 'non', 'T10', 'ZZ AMNESIA HAZE', 'p.jpg'),
  ('c0000000-0000-4000-8000-000000000002', 'CMD-TEST-V10', 'Reste',       1.1, 1.1, 0.4, 'Moyen', 'Fleur', 'non', 'T11', 'ZZ RESTE', 'p.jpg'),
  ('c0000000-0000-4000-8000-000000000003', 'CMD-TEST-V10', 'Nouveau',       2,   2, 0.4, 'Cher', 'Fleur', 'non', 'T12', null, 'p.jpg'),
  ('c0000000-0000-4000-8000-000000000004', 'CMD-TEST-V10', 'Litige',        3,   3, 0.4, 'Cher', 'Fleur', 'non', 'T13', 'ZZ LITIGE', 'p.jpg'),
  ('c0000000-0000-4000-8000-000000000005', 'CMD-TEST-V10', 'Autre',         1,   1, 0.4, 'Cher', 'Fleur', 'non', 'T14', 'ZZ AUTRE', 'p.jpg'),
  ('c0000000-0000-4000-8000-000000000006', 'CMD-TEST-V10', 'Retour',        1,   1, 0.4, 'Cher', 'Fleur', 'non', 'T15', 'ZZ RETOUR', 'p.jpg');
update public.ligne set checklist = '{"graines":"oui"}'::jsonb where id = 'c0000000-0000-4000-8000-000000000004';

-- ===========================================================================================
-- 1. The ledger's own guards.
-- ===========================================================================================

select ok(app.ecrire_mouvement('2026-09-20', 'ZZ GARDE', 'big bud', 100, 'Inventaire', 'Inventaire', 'test',
                               'Lukasz', 'comptage de test') is not null,
          'ledger: an insert through app.ecrire_mouvement works');
select is(app.ecrire_mouvement('2026-09-20', 'ZZ GARDE', 'big bud', 0, 'Inventaire', 'Inventaire', 'test',
                               'Lukasz', 'rien'), null, 'ledger: a row of 0 g is not written');

select is(split_part(pg_temp.essai(null,
  $$update public.mouvement set commentaire = 'modifié' where ref_cbdoo = 'ZZ GARDE'$$), ':', 1),
  '55000', 'append-only: UPDATE refused, even for postgres');
select is(split_part(pg_temp.essai(null,
  $$delete from public.mouvement where ref_cbdoo = 'ZZ GARDE'$$), ':', 1),
  '55000', 'append-only: DELETE refused, even for postgres');
select is(split_part(pg_temp.essai(null, $$truncate public.mouvement$$), ':', 1),
  '55000', 'append-only: TRUNCATE refused, even for postgres');
select is(split_part(pg_temp.essai('service_role',
  $$delete from public.mouvement where ref_cbdoo = 'ZZ GARDE'$$), ':', 1),
  '55000', 'append-only: DELETE refused for the service role too');
select is(split_part(pg_temp.essai('service_role',
  $$update public.mouvement set quantite_g = 1 where ref_cbdoo = 'ZZ GARDE'$$), ':', 1),
  '55000', 'append-only: UPDATE refused for the service role too');
select is((select count(*)::int from public.mouvement where ref_cbdoo = 'ZZ GARDE'), 1,
  'append-only: the row is still there');

-- The one bypass: a transaction-local app.purge = 'on' (deploy/ cleanup scripts).
select is(pg_temp.essai(null,
  $q$do $p$ begin
      perform set_config('app.purge', 'on', true);
      delete from public.mouvement where ref_cbdoo = 'ZZ GARDE';
      perform set_config('app.purge', '', true);
      raise exception using errcode = 'P0099', message = 'purgé';
    end $p$$q$), 'P0099:purgé', 'append-only: app.purge = on lets the cleanup delete');

select is(split_part(pg_temp.essai(null,
  $$select app.ecrire_mouvement('2026-09-20', 'ZZ GARDE', 'big bud', -10, 'Vente', 'Scan', 'x', 'Lukasz')$$), ':', 1),
  '23514', 'type / source: a Vente from the Scan source is refused');
select is(split_part(pg_temp.essai(null,
  $$select app.ecrire_mouvement('2026-09-20', 'ZZ GARDE', 'big bud', -10, 'Retour', 'SAV', 'x', 'Jay')$$), ':', 1),
  '23514', 'type / source: a Retour from the SAV source is refused (Retour is Réception now)');
select is(split_part(pg_temp.essai(null,
  $$select app.ecrire_mouvement('2026-09-20', 'ZZ GARDE', 'big bud', 10, 'Inventaire', 'Inventaire', 'x', 'Lukasz', '  ')$$), ':', 1),
  '23514', 'Inventaire without a comment is refused');
select is(split_part(pg_temp.essai(null,
  $$select app.ecrire_mouvement('2026-09-20', 'ZZ GARDE', 'big bud', 10, 'Inventaire', 'Inventaire', 'x', 'Lukasz', 'ok', null,
                                'c0000000-0000-4000-8000-000000000005')$$), ':', 1),
  '23514', 'ligne_id is for Réception rows only');
select is(split_part(pg_temp.essai(null,
  $$select app.ecrire_mouvement('2026-09-20', 'ZZ GARDE', 'big bud', 5, 'Inventaire', 'Inventaire', 'x', 'Lukasz', 'inverse faux', null, null,
                                (select min(n) from public.mouvement where ref_cbdoo = 'ZZ GARDE'))$$), ':', 1),
  '23514', 'an inverse row must carry the opposite grams');
select is(split_part(pg_temp.essai('Karol',
  $$insert into public.mouvement (date, ref_cbdoo, forme, quantite_g, type, source, auteur, commentaire)
    values ('2026-09-20', 'ZZ GARDE', 'big bud', 10, 'Inventaire', 'Inventaire', 'Karol', 'direct')$$), ':', 1),
  '42501', 'Karol cannot insert a ledger row directly');

-- ===========================================================================================
-- 2. Réception.
-- ===========================================================================================

-- 2a. Quality control validated: one Réception row, quantite_recue_kg x 1000.
select pg_temp.faire('LUMECAV', $$public.h_valider_controle('c0000000-0000-4000-8000-000000000002')$$);
select is((select array_agg(quantite_g order by n) from public.mouvement where ligne_id = 'c0000000-0000-4000-8000-000000000002'),
  array[1100], 'Réception: QC validated writes +1100 g for 1.1 kg');
select is((select type || '/' || source || '/' || forme || '/' || auteur::text from public.mouvement
            where ligne_id = 'c0000000-0000-4000-8000-000000000002'),
  'Réception/Réception/big bud/LUMECAV', 'Réception: type, source, forme, auteur');

-- 2b. Corrected, then validated again: the inverse row, then a new row. Counted once.
select pg_temp.faire('LUMECAV', $$public.h_corriger_controle('c0000000-0000-4000-8000-000000000002')$$);
select is((select array_agg(quantite_g order by n) from public.mouvement where ligne_id = 'c0000000-0000-4000-8000-000000000002'),
  array[1100, -1100], 'Réception: Corriger le contrôle writes the inverse row');
select is((pg_temp.st('ZZ RESTE')).theorique_g, 0, 'Réception: théorique back to 0 after the correction');
select pg_temp.faire('LUMECAV', $$public.h_valider_controle('c0000000-0000-4000-8000-000000000002')$$);
select is((select array_agg(quantite_g order by n) from public.mouvement where ligne_id = 'c0000000-0000-4000-8000-000000000002'),
  array[1100, -1100, 1100], 'Réception: validated again, one new row');
select is((pg_temp.st('ZZ RESTE')).theorique_g, 1100, 'Réception: the line counts once');
select is((select inverse_de from public.mouvement where ligne_id = 'c0000000-0000-4000-8000-000000000002' and quantite_g < 0),
  (select min(n) from public.mouvement where ligne_id = 'c0000000-0000-4000-8000-000000000002'),
  'Réception: the inverse row points at the row it cancels');

-- The one-active-Réception guard, whoever the writer.
select is(split_part(pg_temp.essai(null,
  $$select app.ecrire_mouvement('2026-09-20', 'ZZ RESTE', 'big bud', 1100, 'Réception', 'Réception', 'x', 'Lukasz', null, null,
                                'c0000000-0000-4000-8000-000000000002')$$), ':', 1),
  '23505', 'Réception: a second active row for the same line is refused');

-- 2c. Labels: no ledger row, the last bag takes the remainder, n/N labels.
select pg_temp.faire('LUMECAV', $$public.j_imprimer('c0000000-0000-4000-8000-000000000002')$$);
select is((select array_agg(poids_g order by n) from public.sachet where ligne_id = 'c0000000-0000-4000-8000-000000000002'),
  array[500, 500, 100], 'labels: 2 bags of 500 g and the last one at the 100 g remainder');
select is((select array_agg(n || '/' || total order by n) from public.sachet where ligne_id = 'c0000000-0000-4000-8000-000000000002'),
  array['1/3', '2/3', '3/3'], 'labels: n/N numbering');
select is((select count(*)::int from public.mouvement where ref_cbdoo = 'ZZ RESTE'), 3,
  'labels: j_imprimer writes no ledger row');

-- 2d. A dispute: nothing while it lasts, the row when Lukasz rules it accepted.
select pg_temp.faire('LUMECAV', $$public.h_valider_controle('c0000000-0000-4000-8000-000000000004')$$);
select is((select pret_a_produire from public.ligne where id = 'c0000000-0000-4000-8000-000000000004'), 'Litige',
  'dispute: the checklist sends the line to Litige');
select is((select count(*)::int from public.mouvement where ligne_id = 'c0000000-0000-4000-8000-000000000004'), 0,
  'dispute: no Réception row while it is open');
select pg_temp.faire('Lukasz', $$public.i_trancher('c0000000-0000-4000-8000-000000000004', 'Prêt à produire', null)$$);
select is((select array_agg(quantite_g) from public.mouvement where ligne_id = 'c0000000-0000-4000-8000-000000000004'),
  array[3000], 'dispute: ruled accepted, the Réception row is written');

-- 2e. A new product: validated without a Réf. CBDOO, the row comes with the ref.
update public.ligne set pret_a_produire = 'Prêt à produire', controle_le = '2026-09-20'
 where id = 'c0000000-0000-4000-8000-000000000003';
select is((select count(*)::int from public.mouvement where ligne_id = 'c0000000-0000-4000-8000-000000000003'), 0,
  'new product: no row before the Réf. CBDOO');
update public.ligne set ref_cbdoo = 'ZZ NOUVEAU' where id = 'c0000000-0000-4000-8000-000000000003';
select is((select ref_cbdoo || ' ' || quantite_g from public.mouvement where ligne_id = 'c0000000-0000-4000-8000-000000000003'),
  'ZZ NOUVEAU 2000', 'new product: the row is written when the ref is assigned');

-- ===========================================================================================
-- 3. Acceptance: the pipeline's worked example, columns 1 to 14.
-- ===========================================================================================

-- Column 1: 10 kg weighed, QC validated: + 10 000 g.
select pg_temp.faire('LUMECAV', $$public.h_valider_controle('c0000000-0000-4000-8000-000000000001')$$);
select is((pg_temp.st('ZZ AMNESIA HAZE')).theorique_g, 10000, 'col 1: Réception + 10 000 g');

-- Column 2: 40 bags of 250 g, no row.
select pg_temp.faire('LUMECAV', $$public.j_imprimer('c0000000-0000-4000-8000-000000000001')$$);
select is((select count(*)::int || ' x ' || min(poids_g) || ' = ' || sum(poids_g) from public.sachet
            where ligne_id = 'c0000000-0000-4000-8000-000000000001'),
  '40 x 250 = 10000', 'col 2: 40 bags of 250 g, all at the box');

-- Column 3: 4 bags brought to the local warehouse, no row.
select pg_temp.faire('LUMECAV', format('public.m_scan_local(%L)', pg_temp.t10(i))) from generate_series(37, 40) i;
select is((select count(*)::int from public.mouvement where ref_cbdoo = 'ZZ AMNESIA HAZE'), 1,
  'col 2 and 3: labels and box to local scans write nothing');
select is((select nb_local || ' local, ' || nb_box || ' box, ' || physique_g || ' g' from public.v_stock
            where ref_cbdoo = 'ZZ AMNESIA HAZE'),
  '4 local, 36 box, 10000 g', 'col 3: 36 at the box, 4 local, still 10 000 g');

-- Column 4: Karol pastes the ID produit WooCommerce, then 720 g exported (service role).
select is(pg_temp.comme('Karol', $$public.l_id_woo('ZZ AMNESIA HAZE', 'T5102')$$), '0', 'l_id_woo: no waiting line');
select is(pg_temp.comme('service_role', $$public.vente_export('T48211', '[{"id_woo":"T5102","variation_g":20,"quantite":1}]')$$)::jsonb,
  '{"ecrites":1,"en_attente":0,"deja":0}'::jsonb, 'col 4: order T48211 exported');
select is(pg_temp.comme('service_role', $$public.vente_export('T48211', '[{"id_woo":"T5102","variation_g":20,"quantite":1}]')$$)::jsonb,
  '{"ecrites":0,"en_attente":0,"deja":1}'::jsonb, 'vente_export: the same export twice writes once');
select is((select count(*)::int from public.mouvement where ref_cbdoo = 'ZZ AMNESIA HAZE' and type = 'Vente'), 1,
  'vente_export: idempotent, one Vente row for T48211');
select pg_temp.faire('service_role', $$public.vente_export('T48212', '[{"id_woo":"T5102","variation_g":50,"quantite":10}]')$$);
select pg_temp.faire('service_role', $$public.vente_export('T48213', '[{"id_woo":"T5102","variation_g":100,"quantite":2}]')$$);
select is((select -sum(quantite_g)::int from public.mouvement where ref_cbdoo = 'ZZ AMNESIA HAZE' and type = 'Vente'), 720,
  'col 4: 720 g exported, grams = variation x quantity');
select is((select source || '/' || forme || '/' || auteur::text from public.mouvement
            where ref_cbdoo = 'ZZ AMNESIA HAZE' and reference = 'T48212'),
  'Site/big bud/Automatique', 'col 4: Vente, source Site');

-- Columns 6 and 7: 3 bags emptied (Non, Non, Oui), small 20 g, trim 5 g.
select pg_temp.faire('LUMECAV', format('public.m_scan_vide(%L)', pg_temp.t10(37)));
select pg_temp.faire('LUMECAV', format('public.m_repondre_non(%L)', pg_temp.t10(37)));
select is(split_part(pg_temp.essai('LUMECAV', format('select public.m_repondre_non(%L)', pg_temp.t10(37))), ':', 1), 'P0002',
  'H1: a second answer on the same bag is refused (Non twice)');
select is((select count(*)::int from public.fin_de_sachet where sachet_id = pg_temp.t10(37)), 1, 'H1: one answer recorded');
select pg_temp.faire('LUMECAV', format('public.m_scan_vide(%L)', pg_temp.t10(38)));
select pg_temp.faire('LUMECAV', format('public.m_repondre_non(%L)', pg_temp.t10(38)));
select is((select count(*)::int from public.mouvement where ref_cbdoo = 'ZZ AMNESIA HAZE' and source = 'Scan'), 0,
  'col 6: Non writes no row');
select pg_temp.faire('LUMECAV', format('public.m_scan_vide(%L)', pg_temp.t10(39)));
select pg_temp.faire('LUMECAV', format('public.m_repondre_oui(%L, 20, 5)', pg_temp.t10(39)));
select is(split_part(pg_temp.essai('LUMECAV', format('select public.m_repondre_oui(%L, 20, 5)', pg_temp.t10(39))), ':', 1), 'P0002',
  'H1: a second Oui on the same bag is refused');
select is((select count(*)::int from public.mouvement where ref_cbdoo = 'ZZ AMNESIA HAZE' and source = 'Scan'), 3,
  'H1: Small bud and Trim written once');
select is((select array_agg(titre || ' | ' || ref || ' | ' || lien::text order by ref) from public.tache
            where ouverte and pour = 'LUMECAV' and type = 'etiquette_speciale' and ref like 'ZZ AMNESIA HAZE-%'),
  array['Imprimer et coller l''étiquette QR du sachet small bud de ZZ AMNESIA HAZE | ZZ AMNESIA HAZE-SM | {"arg": "ref:ZZ AMNESIA HAZE", "screen": "L"}',
        'Imprimer et coller l''étiquette QR du sachet trim de ZZ AMNESIA HAZE | ZZ AMNESIA HAZE-TR | {"arg": "ref:ZZ AMNESIA HAZE", "screen": "L"}'],
  'F4: a new special bag gives LUMECAV a label task');
select pg_temp.faire('LUMECAV', format('public.q_tache_fait(%L)',
  (select id from public.tache where ouverte and type = 'etiquette_speciale' and ref = 'ZZ AMNESIA HAZE-SM')));
select is((select array_agg(ref::text) from public.tache where ouverte and type = 'etiquette_speciale' and ref like 'ZZ AMNESIA HAZE-%'),
  array['ZZ AMNESIA HAZE-TR'], 'F4: Fait closes the label task');
select is((select array_agg(type || ' ' || quantite_g || ' ' || forme order by n) from public.mouvement
            where ref_cbdoo = 'ZZ AMNESIA HAZE' and source = 'Scan'),
  array['Fin de sachet -30 big bud', 'Small bud 20 small bud', 'Trim 5 trim'],
  'col 7: Fin de sachet -30, Small bud +20, Trim +5');
select is((select attendu_g || ' ' || ecart_g || ' ' || demarrage || ' ' || sachets from public.fin_de_sachet
            where sachet_id = pg_temp.t10(39) and reponse = 'Oui'),
  '30 5 true 3', 'col 7: Attendu 30, Écart 5 marked démarrage, 3 bags');
select is((select commentaire from public.mouvement where ref_cbdoo = 'ZZ AMNESIA HAZE' and type = 'Fin de sachet'),
  'premier Oui après J0, écart de démarrage', 'col 7: the écart is on the Fin de sachet row');
select is((select dernier_oui_seq from public.reference where ref_cbdoo = 'ZZ AMNESIA HAZE'),
  (select max(n) from public.mouvement where ref_cbdoo = 'ZZ AMNESIA HAZE'),
  'col 7: dernier_oui_seq is the N° mouvement of the Oui');
select is((select dernier_oui_j0 from public.reference where ref_cbdoo = 'ZZ AMNESIA HAZE'), false,
  'col 7: the next écart counts');

-- Columns 9 to 12: 20 g exported and cancelled, 5 g gift, 20 g exchange, 50 g resend.
select pg_temp.faire('service_role', $$public.vente_export('T48260', '[{"id_woo":"T5102","variation_g":20,"quantite":1}]')$$);
select pg_temp.faire('Jay', $$public.n_sav('Annulation vente', 'ZZ AMNESIA HAZE', 20, 'T48260')$$);
select pg_temp.faire('service_role', $$public.n_sav('Cadeau', 'ZZ AMNESIA HAZE', 5, 'T48250')$$);
select pg_temp.faire('service_role', $$public.n_sav('Échange', 'ZZ AMNESIA HAZE', 20, 'SAV-T1')$$);
select pg_temp.faire('service_role', $$public.n_sav('Renvoi', 'ZZ AMNESIA HAZE', 50, 'T48213')$$);
select is((select array_agg(type || ' ' || quantite_g || ' ' || auteur::text order by n) from public.mouvement
            where ref_cbdoo = 'ZZ AMNESIA HAZE' and source = 'SAV'),
  array['Annulation vente 20 Jay', 'Cadeau -5 Jay', 'Échange -20 Jay', 'Renvoi -50 Jay'],
  'col 9 to 12: SAV rows, signed, auteur Jay');
select is((select message from public.instruction_expedition where commande = 'T48260'),
  'Commande annulée, ne pas envoyer', 'col 9: the CRM Expédition instruction');

-- Column 14.
select is((pg_temp.st('ZZ AMNESIA HAZE')).theorique_g, 9175, 'col 14: théorique 9 175');
select is((pg_temp.st('ZZ AMNESIA HAZE')).physique_g, 9250, 'col 14: physique 37 x 250 = 9 250');
select is((pg_temp.st('ZZ AMNESIA HAZE')).vendables_g, 9175, 'col 14: vendables 9 175');
select is((pg_temp.st('ZZ AMNESIA HAZE')).ecart_g, 0, 'col 14: écart 0');
select is((pg_temp.st('ZZ AMNESIA HAZE')).sorties_depuis_oui_g, 75, 'col 14: 75 g out since the Oui');
select is((pg_temp.st('ZZ AMNESIA HAZE')).small_bud_g, 20, 'col 14: small bud of the variety 20 g');
select is((pg_temp.st('ZZ AMNESIA HAZE')).trim_g, 5, 'col 14: trim of the variety 5 g');

-- Column 13: Jay announces, LUMECAV receives, 50 g resellable.
select pg_temp.faire('Jay', $$public.n_annoncer_retour('T48230')$$);
select is((select count(*)::int from public.retour_attendu where commande = 'T48230'), 1, 'col 13: retour attendu');
select is((select count(*)::int from public.mouvement where ref_cbdoo = 'ZZ AMNESIA HAZE' and type = 'Retour'), 0,
  'col 13: the announcement writes no row');
select pg_temp.faire('LUMECAV', $$public.f_retour_client('T48230',
  '[{"ref_cbdoo":"ZZ AMNESIA HAZE","grammes":50,"revendable":true},{"ref_cbdoo":"ZZ AMNESIA HAZE","grammes":10,"revendable":false}]')$$);
select is((select array_agg(quantite_g || ' ' || source) from public.mouvement where ref_cbdoo = 'ZZ AMNESIA HAZE' and type = 'Retour'),
  array['50 Réception'], 'col 13: one Retour row for the resellable product, source Réception');
select is((select count(*)::int from public.retour_attendu where commande = 'T48230'), 0, 'col 13: the announcement is removed');
select is((select count(*)::int from public.tache where ouverte and pour = 'Jay' and type = 'retour_client' and ref = 'T48230'), 1,
  'col 13: a task for Jay');
select is((select lien from public.tache where ouverte and pour = 'Jay' and type = 'retour_client' and ref = 'T48230'),
  '{"screen": "N"}'::jsonb, 'col 13: the task opens Mouvements (N), the lien shape of the stock tasks');
select is((pg_temp.st('ZZ AMNESIA HAZE')).theorique_g, 9225, 'col 13: théorique 9 225');
select is((pg_temp.st('ZZ AMNESIA HAZE')).vendables_g, 9225, 'col 13: vendables 9 225');
select is((pg_temp.st('ZZ AMNESIA HAZE')).ecart_g, 0, 'col 13: écart still 0');

-- The alert inputs read the same figures as the view.
select is(app.vendable_ref(s.ref_cbdoo), greatest(0, s.vendables_g), format('app.vendable_ref = v_stock for %s', s.ref_cbdoo))
  from public.v_stock s;
select is((select total_g from app.stock_ref(s.ref_cbdoo)), s.physique_g, format('app.stock_ref = v_stock for %s', s.ref_cbdoo))
  from public.v_stock s;

-- ===========================================================================================
-- 4. The other rules.
-- ===========================================================================================

-- Annulation vente only on an exported order.
select is(split_part(pg_temp.essai('service_role',
  $$select public.n_sav('Annulation vente', 'ZZ AMNESIA HAZE', 10, 'T99999')$$), ':', 1),
  '55000', 'Annulation vente refused for an order that was never exported');

-- An unknown ID produit WooCommerce waits; Karol pastes it; the line is written.
select is(pg_temp.comme('service_role', $$public.vente_export('T48300', '[{"id_woo":"TZZ999","variation_g":10,"quantite":3}]')$$)::jsonb,
  '{"ecrites":0,"en_attente":1,"deja":0}'::jsonb, 'unknown ID: the line waits');
select is((select statut from public.vente_exportee where commande = 'T48300'), 'en attente', 'unknown ID: statut en attente');
select is((select count(*)::int from public.mouvement where reference = 'T48300'), 0, 'unknown ID: no ledger row yet');
select is((select array_agg(pour::text order by pour::text) from public.tache where ouverte and type = 'id_woo' and ref = 'TZZ999'),
  array['Karol', 'Lukasz'], 'unknown ID: a task for Karol and for Lukasz');
select is(pg_temp.comme('Karol', $$public.l_id_woo('ZZ AUTRE', 'TZZ999')$$), '1', 'l_id_woo writes the waiting line');
select is((select ref_cbdoo || ' ' || quantite_g || ' ' || type from public.mouvement where reference = 'T48300'),
  'ZZ AUTRE -30 Vente', 'l_id_woo: Vente -30 g on the variety');
select is((select statut || ' ' || ref_cbdoo from public.vente_exportee where commande = 'T48300'), 'écrite ZZ AUTRE',
  'l_id_woo: the line is écrite');
select is((select count(*)::int from public.tache where ouverte and type = 'id_woo' and ref = 'TZZ999'), 0,
  'l_id_woo: both tasks closed');
select is(split_part(pg_temp.essai('Karol', $$select public.l_id_woo('ZZ RESTE', 'TZZ999')$$), ':', 1), '23505',
  'l_id_woo: an ID already on another variety is refused');

-- A Box produit export: one row per contained variety, plus the exported box.
select pg_temp.faire('Karol', $$public.p_composition(public.p_creer_box('TBOX1', 'ZZ Box'),
  '[{"ref_cbdoo":"ZZ AMNESIA HAZE","grammes":10},{"ref_cbdoo":"ZZ AUTRE","grammes":10}]')$$);
-- p_creer_box writes an empty composition and p_composition the real one, in one
-- transaction here: same date, same created_at. The later one wins (box_composition.seq, 0727).
select is((select jsonb_array_length(lignes) from public.box_composition
            where id = app.derniere_composition((select id from public.box_produit where id_woo = 'TBOX1'))), 2,
  'derniere_composition: the composition written last, even in the same transaction');
select pg_temp.faire('service_role', $$public.vente_export('T48400', '[{"id_woo":"TBOX1","quantite":2}]')$$);
select is((select array_agg(ref_cbdoo || ' ' || quantite_g || ' ' || type order by ref_cbdoo) from public.mouvement
            where reference = 'T48400 · ZZ Box'),
  array['ZZ AMNESIA HAZE -20 Vente Box produit', 'ZZ AUTRE -20 Vente Box produit'],
  'Box produit: one Vente Box produit row per variety, grams x quantity');
select is((select count(*)::int from public.vente_exportee where commande = 'T48400' and box_produit_id is not null), 1,
  'Box produit: one exported box row');

-- Corriger a Oui: the inverse rows, the dernier Oui restored.
create temp table avant_oui as
  select r.dernier_oui_seq, r.dernier_oui_le, r.dernier_oui_j0, (pg_temp.st('ZZ AMNESIA HAZE')).theorique_g as theorique
    from public.reference r where r.ref_cbdoo = 'ZZ AMNESIA HAZE';
-- 0729: a newer small bud bag of the variety (labelled at J0 by the tool) takes the Oui's grams.
insert into public.sachet (id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, imprime_le, lieu, special)
values ('S-T4000', null, null, null, null, 0, 'ZZ AMNESIA HAZE', 'S-T4000', '2026-09-20', 'En stock local', 'smallbud');
select pg_temp.faire('LUMECAV', format('public.m_scan_vide(%L)', pg_temp.t10(40)));
select pg_temp.faire('LUMECAV', format('public.m_repondre_oui(%L, 10, 2)', pg_temp.t10(40)));
select is((select poids_g from public.sachet where id = 'S-T4000'), 10, 'the Oui fills the latest labelled small bud bag');
-- F3: another variety's bag is answered in between; the correction is per variety.
select pg_temp.faire('LUMECAV', format('public.m_scan_local(%L)', pg_temp.t11(1)));
select pg_temp.faire('LUMECAV', format('public.m_scan_vide(%L)', pg_temp.t11(1)));
select pg_temp.faire('LUMECAV', format('public.m_repondre_non(%L)', pg_temp.t11(1)));
create temp table oui as select mouvements from public.fin_de_sachet where sachet_id = pg_temp.t10(40) and reponse = 'Oui';
select is((select cardinality(mouvements) from oui), 3, 'Oui on bag 40 of T10: three rows written');
select is(pg_temp.essai('LUMECAV', format('select public.m_corriger_dernier_oui(%L)', pg_temp.t10(40))), 'ok',
  'F3: the Oui is corrected although another variety''s bag was answered since');
select is((select count(*)::int from public.mouvement where inverse_de in (select unnest(mouvements) from oui)), 3,
  'Corriger: one inverse row per row of the Oui');
select is((select count(*)::int from public.mouvement where n in (select unnest(mouvements) from oui)), 3,
  'Corriger: the Oui''s rows are still there (never a DELETE)');
select is((select row(r.dernier_oui_seq, r.dernier_oui_le, r.dernier_oui_j0)::text from public.reference r where r.ref_cbdoo = 'ZZ AMNESIA HAZE'),
  (select row(dernier_oui_seq, dernier_oui_le, dernier_oui_j0)::text from avant_oui), 'Corriger: the previous dernier Oui is restored');
select is((pg_temp.st('ZZ AMNESIA HAZE')).theorique_g, (select theorique from avant_oui), 'Corriger: théorique back to before the Oui');
select is((select count(*)::int from public.fin_de_sachet where sachet_id = pg_temp.t10(40)), 0, 'Corriger: the answer is taken back');
select is((select lieu from public.sachet where id = pg_temp.t10(40)), 'Vide', 'Corriger: the bag stays Vide, the question is asked again');
select is((select array_agg(n || ':' || (ferme_oui is not null) order by n) from public.sachet
            where ligne_id = 'c0000000-0000-4000-8000-000000000001' and n between 37 and 40),
  array['37:true', '38:true', '39:true', '40:false'],
  'Corriger: only the bags this Oui closed reopen, not the earlier Oui''s of the same day');
select is((select array_agg(id || ':' || poids_g order by id) from public.sachet where id in ('S-T4000', 'ZZ AMNESIA HAZE-SM')),
  array['S-T4000:0', 'ZZ AMNESIA HAZE-SM:20'], 'Corriger: the grams leave the bag the Oui filled, not the other small bud bag');

-- Mouvements screen: Inventaire only, comment required, screen N.
select ok(pg_temp.comme('Karol', $$public.n_ajouter_mouvement('ZZ AMNESIA HAZE', 'big bud', -250, 'sachet manquant au box')$$) is not null,
  'n_ajouter_mouvement: Karol writes an Inventaire row');
select is((select type || ' ' || source || ' ' || quantite_g || ' ' || auteur::text from public.mouvement
            where ref_cbdoo = 'ZZ AMNESIA HAZE' and commentaire = 'sachet manquant au box'),
  'Inventaire Inventaire -250 Karol', 'n_ajouter_mouvement: type and source Inventaire');
select is(split_part(pg_temp.essai('Karol', $$select public.n_ajouter_mouvement('ZZ AMNESIA HAZE', 'big bud', 10, '')$$), ':', 1),
  '22023', 'n_ajouter_mouvement: a comment is required');
select is(split_part(pg_temp.essai('LUMECAV', $$select public.n_ajouter_mouvement('ZZ AMNESIA HAZE', 'big bud', 10, 'x')$$), ':', 1),
  '42501', 'n_ajouter_mouvement: refused without Mouvements (N)');

-- Column 22: an opened bag weighed and labelled.
select pg_temp.faire('Lukasz', $$public.l_sac_entame('ZZ AUTRE', 130, 'S-T1394')$$);
select is((select lieu || ' ' || poids_g || ' ' || coalesce(special, '-') from public.sachet where id = 'S-T1394'),
  'En stock local 130 -', 'l_sac_entame: the bag, local, at its weight');
select is((select type || ' ' || quantite_g || ' ' || reference from public.mouvement where sachet_id = 'S-T1394'),
  'Inventaire 130 sachets entamés', 'l_sac_entame: an Inventaire row of the same weight');
select is((select dernier_oui_seq = (select n from public.mouvement where sachet_id = 'S-T1394') and not dernier_oui_j0
             from public.reference where ref_cbdoo = 'ZZ AUTRE'), true,
  'l_sac_entame: the dernier Oui moves to it, the next écart counts');

-- The views are readable through RLS, by the screens that hold L.
select ok(pg_temp.comme('Lukasz', $$(select count(*) from public.v_stock)$$)::int > 0, 'v_stock readable by Lukasz');
select ok(pg_temp.comme('Karol', $$(select count(*) from public.v_reachat)$$)::int > 0, 'v_reachat readable by Karol');
select is(split_part(pg_temp.essai('anon', $$select * from public.v_stock$$), ':', 1), '42501', 'v_stock closed to anon');

-- J0 once.
select is(split_part(pg_temp.essai(null, $$select app.j0_stock('2026-09-20', 'Lukasz')$$), ':', 1),
  '55000', 'j0_stock refuses a second J0');

-- A stock task for Karol has a twin for Lukasz; Fait on one closes both.
select pg_temp.faire('service_role', $$public.vente_export('T48500', '[{"id_woo":"TZZ777","variation_g":10}]')$$);
select pg_temp.faire('Karol', format('public.q_tache_fait(%L)',
  (select id from public.tache where ouverte and pour = 'Karol' and type = 'id_woo' and ref = 'TZZ777')));
select is((select count(*)::int from public.tache where ouverte and type = 'id_woo' and ref = 'TZZ777'), 0,
  'Fait on Karol''s stock task closes Lukasz''s twin');

-- ===========================================================================================
-- 5. 0727.
-- ===========================================================================================

-- A special bag is never empty.
select is(pg_temp.comme('LUMECAV', $$public.m_scan_vide('ZZ AMNESIA HAZE-SM')$$)::jsonb,
  '{"refus": true, "message": "Sachet spécial : jamais vide"}'::jsonb, 'm_scan_vide refuses a special bag');
select is((select lieu from public.sachet where id = 'ZZ AMNESIA HAZE-SM'), 'En stock local', 'the special bag is untouched');

-- LUMECAV holds L but not A: the same categorie and transit as Lukasz.
select is(pg_temp.comme('LUMECAV', $$(select string_agg(ref_cbdoo || '=' || coalesce(categorie, '?'), ' ' order by ref_cbdoo) from public.v_stock)$$),
          pg_temp.comme('Lukasz',  $$(select string_agg(ref_cbdoo || '=' || coalesce(categorie, '?'), ' ' order by ref_cbdoo) from public.v_stock)$$),
  'v_stock: LUMECAV reads the categories Lukasz reads');
select is(pg_temp.comme('LUMECAV', $$(select categorie from public.v_stock where ref_cbdoo = 'TARMAC')$$), 'Cher',
  'v_stock: LUMECAV reads the catégorie of TARMAC');
select is(pg_temp.comme('LUMECAV', $$(select string_agg(ref_cbdoo || '=' || transit_g, ' ' order by ref_cbdoo) from public.v_reachat)$$),
          pg_temp.comme('Lukasz',  $$(select string_agg(ref_cbdoo || '=' || transit_g, ' ' order by ref_cbdoo) from public.v_reachat)$$),
  'v_reachat: LUMECAV reads the transit Lukasz reads');
select is(pg_temp.comme('LUMECAV', $$(select transit_g from public.v_reachat where ref_cbdoo = 'TARMAC')$$), '8000',
  'v_reachat: LUMECAV sees the 8 kg of TARMAC in transit');
select is(pg_temp.comme('Jay', $$(select count(*) from public.v_stock)$$), '0',
  'v_stock: no rows without Stock (L) (Jay holds N only)');

-- A stock task twin is closed whatever its title (the job and the alert title differently).
insert into public.tache (pour, titre, type, ref, lien, date) values
  ('Karol',  'Réassort à prévoir ZZ JUMEAU', 'recommander', 'ZZ JUMEAU', '{"screen": "L"}', '2026-09-20'),
  ('Lukasz', 'À recommander ZZ JUMEAU',      'recommander', 'ZZ JUMEAU', '{"screen": "L"}', '2026-09-20');
select pg_temp.faire('Karol', format('public.q_tache_fait(%L)',
  (select id from public.tache where ouverte and pour = 'Karol' and ref = 'ZZ JUMEAU')));
select is((select count(*)::int from public.tache where ouverte and ref = 'ZZ JUMEAU'), 0,
  'Fait closes the twin of the same type and ref under another title');

-- A customer return of the variety's small bud option comes back as small bud.
select pg_temp.faire('LUMECAV', $$public.f_retour_client('T48231',
  '[{"ref_cbdoo":"ZZ AMNESIA HAZE","grammes":5,"revendable":true,"forme":"small bud"}]')$$);
select is((select forme || ' ' || quantite_g from public.mouvement where type = 'Retour' and reference = 'T48231'),
  'small bud 5', 'f_retour_client: optional forme per line');

-- Retour of a validated QC: the ligne patch goes back, the trigger writes the inverse row.
select pg_temp.faire('LUMECAV', $$public.h_valider_controle('c0000000-0000-4000-8000-000000000006')$$);
select pg_temp.faire('LUMECAV', $$public.retour()$$);
select is((select array_agg(quantite_g order by n) from public.mouvement where ligne_id = 'c0000000-0000-4000-8000-000000000006'),
  array[1000, -1000], 'Retour of h_valider_controle writes the inverse Réception row');
select is((select pret_a_produire from public.ligne where id = 'c0000000-0000-4000-8000-000000000006'), null,
  'Retour of h_valider_controle: the line is back before its QC');

-- J0 with lines validated but not labelled yet. Replayed under a savepoint: the seed's J0 rows
-- are purged, then j0_stock runs again, then everything goes back.
savepoint j0_bis;
select set_config('app.purge', 'on', true);
delete from public.mouvement where reference like 'J0 %';
select set_config('app.purge', '', true);
-- validated before the ledger (inserted as is: no Réception row), no bag yet
insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, quantite_recue_kg, prix_achat_g, categorie,
                          type_produit, nouveau, batch, ref_cbdoo, pret_a_produire)
values ('c0000000-0000-4000-8000-000000000007', 'CMD-TEST-V10', 'Sans sac', 2.5, 2.5, 0.4, 'Cher', 'Fleur', 'non', 'T16', 'ZZ SANS SAC', 'Prêt à produire'),
       ('c0000000-0000-4000-8000-000000000008', 'CMD-TEST-V10', 'Nommé',    0.5, 0.5, 0.4, 'Cher', 'Fleur', 'oui', 'T17', 'ZZ NOMME', 'Prêt à produire');
-- a new product labelled before its name: its bag still carries no Réf. CBDOO
insert into public.sachet (id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, lieu)
values ('T17-1', 'c0000000-0000-4000-8000-000000000008', 'T17', 1, 1, 500, null, 'QR-T17-1', 'Au box');
update public.ligne set controle_le = '2026-09-19', photo_produit = 'p.jpg' where id = 'c0000000-0000-4000-8000-000000000007';
-- M3: a special bag labelled and weighed at J0 (the J0 tool's contract) counts its weight.
insert into public.sachet (id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, imprime_le, lieu, special)
values ('S-T2000', null, null, null, null, 42, 'ZZ AUTRE', 'S-T2000', '2026-09-20', 'En stock local', 'smallbud');
-- HIGH: a validated line whose goods the J0 import inserted as bags, with the label sheet's
-- batch (spacing and case differ) and no ligne_id; and a line of another product whose
-- batch number happens to be the same, with no bag of its own.
insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, quantite_recue_kg, prix_achat_g, categorie,
                          type_produit, nouveau, batch, ref_cbdoo, pret_a_produire)
values ('c0000000-0000-4000-8000-000000000009', 'CMD-TEST-V10', 'Importé', 1, 1, 0.4, 'Cher', 'Fleur', 'non', 'T18', 'ZZ IMPORTE', 'Prêt à produire'),
       ('c0000000-0000-4000-8000-000000000010', 'CMD-TEST-V10', 'Collision', 1, 1, 0.4, 'Cher', 'Fleur', 'non', 'T18', 'ZZ COLLISION', 'Prêt à produire');
insert into public.sachet (id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, imprime_le, lieu)
values ('S-T3001', null, ' t18 ', null, null, 500, 'ZZ IMPORTE', 'S-T3001', '2026-09-20', 'Au box'),
       ('S-T3002', null, 'T18', null, null, 500, 'zz importe', 'S-T3002', '2026-09-20', 'Au box');
select is((select array_agg(ref_cbdoo order by ref_cbdoo) from app.lignes_sans_sac()
            where ligne_id in ('c0000000-0000-4000-8000-000000000009', 'c0000000-0000-4000-8000-000000000010')),
  array['ZZ COLLISION'], 'HIGH: imported bags (batch and ref, trimmed, any case) make the line bagged; the same batch on another product does not');
select ok(app.j0_stock('2026-09-20', 'Lukasz') > 0, 'J0 replayed');
select is((pg_temp.st('ZZ IMPORTE')).theorique_g, 500, 'HIGH: J0 counts the imported bags of the line once, not the line again');
select is((select count(*)::int from public.mouvement where ligne_id = 'c0000000-0000-4000-8000-000000000009'), 0,
  'HIGH: no J0 Réception row for a line whose bags were imported');
select is((pg_temp.st('ZZ COLLISION')).theorique_g, 1000, 'HIGH: a batch number shared with another product does not hide a line');
select is((pg_temp.st('ZZ SANS SAC')).theorique_g, 2500, 'J0: a validated line without bags counts its 2.5 kg');
select is((pg_temp.st('ZZ SANS SAC')).physique_g, 0, 'J0: no bag yet, physique catches up at the labels');
select is((pg_temp.st('ZZ NOUVEAU')).theorique_g, 2000, 'J0: a line with its Réception row and no bag keeps its grams');
select is((pg_temp.st('ZZ NOMME')).theorique_g, 500, 'J0: a bag printed before the name counts under the line''s ref, once');
select is((select count(*)::int from public.v_stock where theorique_g <> physique_g
             and ref_cbdoo not in ('ZZ SANS SAC', 'ZZ NOUVEAU', 'ZZ NOMME', 'ZZ LITIGE', 'ZZ COLLISION', 'zz importe')), 0,
  'J0: théorique = physique for every variety whose bags are all printed with their ref');
select is((select type || ' ' || quantite_g || ' ' || reference from public.mouvement
            where ligne_id = 'c0000000-0000-4000-8000-000000000007'),
  'Réception 2500 J0 20/09/2026 · Batch T16', 'M1: J0 writes a Réception row tied to the line without bags');
select pg_temp.faire('LUMECAV', $$public.h_corriger_controle('c0000000-0000-4000-8000-000000000007')$$);
select is((pg_temp.st('ZZ SANS SAC')).theorique_g, 0, 'M1: Corriger le contrôle inverts the J0 Réception');
select pg_temp.faire('LUMECAV', $$public.h_valider_controle('c0000000-0000-4000-8000-000000000007')$$);
select is((pg_temp.st('ZZ SANS SAC')).theorique_g, 2500, 'M1: validated again, the line counts once');
select is((pg_temp.st('ZZ AUTRE')).small_bud_g, 42, 'M3: a special bag labelled at J0 counts its weighed grams');
select is((pg_temp.st('ZZ AMNESIA HAZE')).small_bud_g, 0,
  'M3: an older special bag (cumulative deposit weight) is not counted at J0');
rollback to savepoint j0_bis;
release savepoint j0_bis;

-- ===========================================================================================
-- 6. 0728.
-- ===========================================================================================

-- H2: two variations of one product in one order both write; the same call twice writes once.
select is(pg_temp.comme('service_role', $$public.vente_export('T48700',
  '[{"id_woo":"T5102","variation_g":10,"quantite":1},{"id_woo":"T5102","variation_g":20,"quantite":1}]')$$)::jsonb,
  '{"ecrites":2,"en_attente":0,"deja":0}'::jsonb, 'H2: two variations of one product, two lines');
select is(pg_temp.comme('service_role', $$public.vente_export('T48700',
  '[{"id_woo":"T5102","variation_g":10,"quantite":1},{"id_woo":"T5102","variation_g":20,"quantite":1}]')$$)::jsonb,
  '{"ecrites":0,"en_attente":0,"deja":2}'::jsonb, 'H2: the same export twice writes once');
select is((select -sum(quantite_g)::int from public.mouvement where reference = 'T48700'), 30, 'H2: 10 g + 20 g exported');

-- M2: the single writer locks the variety's row until the end of the transaction.
select ok(app.ecrire_mouvement('2026-09-20', 'ZZ VERROU', 'big bud', 5, 'Inventaire', 'Inventaire', 'x', 'Lukasz', 'verrou') is not null,
  'M2: a row for ZZ VERROU');
select is((select xmax::text from public.reference where ref_cbdoo = 'ZZ VERROU'), (txid_current() % 4294967296)::text,
  'M2: the reference row is locked by this transaction');

-- L1: the J0 lock is taken before the "already written" check.
select ok((select strpos(prosrc, 'pg_advisory_xact_lock') < strpos(prosrc, 'J0 déjà écrit') from pg_proc
            where oid = 'app.j0_stock'::regproc), 'L1: j0_stock locks before it checks');

-- M6: an unknown Réf. CBDOO on a customer return.
select is(split_part(pg_temp.essai('LUMECAV', $$select public.f_retour_client('T49000',
  '[{"ref_cbdoo":"ZZ FANTOME","grammes":5,"revendable":true}]')$$), ':', 1), '22023', 'M6: unknown Réf. CBDOO refused');
select is((select count(*)::int from public.reference where ref_cbdoo = 'ZZ FANTOME'), 0, 'M6: no phantom reference');

-- M7: the formes a product holds.
insert into public.reference (ref_cbdoo) values ('SMALL BUD ZZ'), ('TRIM ZZ');
select is(pg_temp.essai('Karol', $$select public.n_ajouter_mouvement('TRIM ZZ', 'big bud', 10, 'x')$$),
  '22023:Forme big bud impossible pour TRIM ZZ : un produit trim n''a que du trim', 'M7: Inventaire big bud on a Trim product refused');
select is(pg_temp.essai('Karol', $$select public.n_ajouter_mouvement('SMALL BUD ZZ', 'trim', 10, 'fond')$$), 'ok',
  'M7: trim on a Small bud product accepted');
select is(pg_temp.essai('Karol', $$select public.n_ajouter_mouvement('ZZ AMNESIA HAZE', 'trim', 1, 'fond')$$), 'ok',
  'M7: trim on a big bud variety accepted');
select is(split_part(pg_temp.essai('service_role', $$select public.n_sav('Cadeau', 'SMALL BUD ZZ', 5, 'x', 'big bud')$$), ':', 1),
  '22023', 'M7: SAV big bud on a Small bud product refused');
select is(split_part(pg_temp.essai('LUMECAV', $$select public.f_retour_client('T49001',
  '[{"ref_cbdoo":"TRIM ZZ","grammes":5,"revendable":true,"forme":"small bud"}]')$$), ':', 1), '22023',
  'M7: a small bud return on a Trim product refused');

-- M8: the SAV ticket writes once.
create temp table tk as select pg_temp.comme('service_role', $$public.n_sav('Cadeau', 'ZZ AUTRE', 5, 'T-TK', null, 'TK-1')$$) as n1;
select is(pg_temp.valeur('service_role', $$public.n_sav('Cadeau', 'ZZ AUTRE', 5, 'T-TK', null, 'TK-1')$$), (select n1 from tk),
  'M8: a repeated ticket returns the same N° mouvement');
select is((select count(*)::int from public.mouvement where ticket_sav = 'TK-1'), 1, 'M8: one row for the ticket');
select is((select count(*)::int from public.instruction_expedition where commande = 'T-TK'), 1, 'M8: one CRM Expédition instruction');

-- M8: an Annulation vente never exceeds what the order exported.
select pg_temp.faire('service_role', $$public.vente_export('T48800', '[{"id_woo":"TZZ999","variation_g":30,"quantite":1}]')$$);
select is(pg_temp.essai('service_role', $$select public.n_sav('Annulation vente', 'ZZ AUTRE', 20, 'T48800')$$), 'ok',
  'M8: 20 g of 30 g cancelled');
select is(split_part(pg_temp.essai('service_role', $$select public.n_sav('Annulation vente', 'ZZ AUTRE', 15, 'T48800')$$), ':', 1),
  '55000', 'M8: 15 g more would exceed the 30 g exported');
select is(pg_temp.essai('service_role', $$select public.n_sav('Annulation vente', 'ZZ AUTRE', 10, 'T48800')$$), 'ok',
  'M8: the last 10 g are accepted');

-- L2: an answer from before the variety's J0 cannot be corrected.
insert into public.fin_de_sachet (ref_cbdoo, batch, sachet_id, date, qui, reponse, created_at)
values ('GELATO', '137C', '137C-1', '2026-08-20', 'LUMECAV', 'Non', timestamptz '2026-08-20 08:00:00+00');
select is(pg_temp.essai('LUMECAV', $$select public.m_corriger_dernier_oui('137C-1')$$),
  '55000:Impossible : cette réponse date d''avant le J0', 'L2: a pre-J0 answer is not corrected');

-- F1: Réachat, months left to December counted with the current one (13 - month).
select is((select distinct mois_restants from public.v_reachat), 4, 'F1: read on 20 September, 4 months left');

-- F5: the 10 % rule shows in the Derniers sachets banner.
select is((pg_temp.st('GELATO')).derniers_sachets, false, 'F5: GELATO, 10 bags, no banner');
update public.reference set derniers_sachets_le = '2026-09-19' where ref_cbdoo = 'GELATO';
select is((pg_temp.st('GELATO')).derniers_sachets, true, 'F5: the 10 % alert raises the banner');

-- F6: a rupture puts every Box produit holding the variety in alert, for Karol and Lukasz.
update public.reference set rupture_le = null, coupee_le = null where ref_cbdoo = 'ZZ AUTRE';
select app.declencher_rupture('ZZ AUTRE', 'test');
select is((select array_agg(pour::text || ' | ' || titre || ' | ' || lien::text order by pour::text) from public.tache
            where ouverte and type = 'box_alerte' and ref = (select id from public.box_produit where id_woo = 'TBOX1')),
  array['Karol | ZZ Box contient ZZ AUTRE, en rupture : retirer le Box du site ou changer sa composition | {"screen": "P"}',
        'Lukasz | ZZ Box contient ZZ AUTRE, en rupture : retirer le Box du site ou changer sa composition | {"screen": "P"}'],
  'F6: box_alerte for Karol and Lukasz');
select pg_temp.faire('Karol', format('public.q_tache_fait(%L)',
  (select id from public.tache where ouverte and pour = 'Karol' and type = 'box_alerte'
    and ref = (select id from public.box_produit where id_woo = 'TBOX1'))));
select is((select count(*)::int from public.tache where ouverte and type = 'box_alerte'
            and ref = (select id from public.box_produit where id_woo = 'TBOX1')), 0, 'F6: the twins close together');

-- F8: an unknown label is answered.
select is(pg_temp.comme('LUMECAV', $$public.m_scan_local('INCONNU-1')$$)::jsonb,
  '{"refus": true, "message": "Étiquette inconnue"}'::jsonb, 'F8: Au local, unknown label');
select is(pg_temp.comme('LUMECAV', $$public.m_scan_vide('INCONNU-1')$$)::jsonb,
  '{"refus": true, "message": "Étiquette inconnue"}'::jsonb, 'F8: Sachet vide, unknown label');

-- F10: the ID produit WooCommerce of a Box produit.
select is(split_part(pg_temp.essai('Karol', format('select public.p_box_id_woo(%L, %L)',
  (select id from public.box_produit where id_woo = 'TBOX1'), 'T5102')), ':', 1), '23505', 'F10: an ID a variety carries is refused');
select pg_temp.faire('Karol', format('public.p_box_id_woo(%L, %L)', (select id from public.box_produit where id_woo = 'TBOX1'), 'TBOX2'));
select is((select count(*)::int from public.box_produit where id_woo = 'TBOX2'), 1, 'F10: the Box produit carries the new ID');
select pg_temp.faire('Karol', 'public.retour()');
select is((select count(*)::int from public.box_produit where id_woo = 'TBOX1'), 1, 'F10: Retour puts the previous ID back');
select is(split_part(pg_temp.essai('Karol', $$select public.l_id_woo('ZZ RESTE', 'TBOX1')$$), ':', 1), '23505',
  'l_id_woo refuses an ID a Box produit carries');

-- F11: the date a bag came local, and its undo.
select pg_temp.faire('LUMECAV', format('public.m_scan_local(%L)', pg_temp.t11(2)));
select is((select lieu || ' ' || local_le from public.sachet where id = pg_temp.t11(2)), 'En stock local 2026-09-20', 'F11: local_le set');
select pg_temp.faire('LUMECAV', 'public.retour()');
select is((select lieu || ' ' || coalesce(local_le::text, '-') from public.sachet where id = pg_temp.t11(2)), 'Au box -',
  'F11: Retour clears local_le');

-- ===========================================================================================
-- 7. 0729.
-- ===========================================================================================

-- MEDIUM: a variety that has never had a bag raises no alert and shows none.
select pg_temp.faire('Karol', $$public.n_ajouter_mouvement('ZZ JAMAIS', 'big bud', 100, 'fiche créée, pas encore reçue')$$);
select pg_temp.faire('Karol', $$public.n_ajouter_mouvement('ZZ JAMAIS', 'big bud', -150, 'correction')$$);
select is((select rupture_le from public.reference where ref_cbdoo = 'ZZ JAMAIS'), null, 'MEDIUM: no rupture_le for a variety never bagged');
select is((select count(*)::int from public.tache where ref = 'ZZ JAMAIS'), 0, 'MEDIUM: no task for a variety never bagged');
select is((select en_rupture::text || derniers_sachets || a_ramener || a_recommander || a_risque || coalesce(rupture_estimee_le::text, '-')
             from public.v_stock where ref_cbdoo = 'ZZ JAMAIS'),
  'falsefalsefalsefalsefalse-', 'MEDIUM: v_stock shows no alert and no rupture date for it');
select is((pg_temp.st('ZZ JAMAIS')).theorique_g, -50, 'MEDIUM: its figures are still shown');

-- MEDIUM: before J0, nothing fires, even for a bagged variety; the daily jobs do nothing.
savepoint avant_j0;
select set_config('app.purge', 'on', true);
delete from public.mouvement where reference like 'J0 %';
select set_config('app.purge', '', true);
update public.reference set rupture_le = null, coupee_le = null, remise_en_ligne_le = null where ref_cbdoo = 'AMNESIA';
-- ZZ AUTRE (in ZZ Box) with no grams left: after J0 the daily job would put ZZ Box in alert.
update public.sachet set lieu = 'Vide' where ref_cbdoo = 'ZZ AUTRE' and special is null;
select app.declencher_rupture('AMNESIA', 'test avant J0');
select app.job_box_produit_touche();
select app.job_a_recommander();
select is((select rupture_le from public.reference where ref_cbdoo = 'AMNESIA'), null, 'MEDIUM: no rupture before J0');
select is((select count(*)::int from public.tache where ouverte and type in ('couper', 'box_alerte')
             and ref in ('AMNESIA', 'bp1', (select id from public.box_produit where id_woo = 'TBOX1'))), 0,
  'MEDIUM: no couper or box_alerte task before J0, from the rupture or the daily job');
rollback to savepoint avant_j0;
release savepoint avant_j0;
select app.declencher_rupture('AMNESIA', 'test après J0');
select ok((select rupture_le is not null from public.reference where ref_cbdoo = 'AMNESIA'), 'MEDIUM: after J0 a bagged variety still goes to rupture');

-- L1, L2, L7: lock order, read from the function bodies.
select ok((select strpos(prosrc, 'from public.reference where ref_cbdoo = v_fin.ref_cbdoo for update') > 0
             and strpos(prosrc, 'from public.reference where ref_cbdoo = v_fin.ref_cbdoo for update')
                  < strpos(prosrc, 'from public.sachet where id = p_sachet_id for update')
             and strpos(prosrc, 'from public.sachet where id = p_sachet_id for update')
                  < strpos(prosrc, 'raise exception ''Impossible : un autre sachet')
             from pg_proc where oid = 'public.m_corriger_dernier_oui_impl'::regproc),
  'L1: Corriger locks the variety, then the bag, then checks');
select is((select (length(prosrc) - length(replace(prosrc, 'id = any(v_ids)', ''))) / length('id = any(v_ids)')
             from pg_proc where oid = 'app.fermer_groupe'::regproc), 2,
  'L2: fermer_groupe counts and closes the set of bags it locked');
select ok((select bool_and(strpos(prosrc, 'app.verrouiller_sachet(') > 0) from pg_proc
            where oid in ('public.m_scan_local'::regproc, 'public.m_scan_vide'::regproc)),
  'L2: both scans lock the variety before the bag');
select ok((select strpos(prosrc, 'app.refs_export(') between 1 and strpos(prosrc, 'app.ecrire_mouvement(') from pg_proc
            where oid = 'public.vente_export'::regproc), 'L7: vente_export locks its varieties before writing');
select ok((select strpos(prosrc, 'order by ref_cbdoo') between 1 and strpos(prosrc, 'app.ecrire_mouvement(') from pg_proc
            where oid = 'public.f_retour_client'::regproc), 'L7: f_retour_client locks its varieties before writing');
select is(app.refs_export('[{"id_woo":"TBOX1","quantite":1},{"id_woo":"T5102","variation_g":10},{"id_woo":"inconnu"}]'),
  array['ZZ AMNESIA HAZE', 'ZZ AUTRE'], 'L7: the varieties of an export, box contents included, sorted and distinct');

-- L4: a bag without Réf. CBDOO scanned to local just moves.
insert into public.sachet (id, ligne_id, batch, poids_g, ref_cbdoo, qr, lieu)
values ('T-SANSREF', null, 'T19', 250, null, 'T-SANSREF', 'Au box');
select is(pg_temp.valeur('LUMECAV', $$(public.m_scan_local('T-SANSREF') ->> 'refus')$$), 'false', 'L4: a bag without Réf. CBDOO goes local');
select is((select lieu from public.sachet where id = 'T-SANSREF'), 'En stock local', 'L4: it is local');

-- L5: the pre-J0 guard is the J0 itself, not the variety's own J0 row (ZZ AUTRE has none).
insert into public.fin_de_sachet (ref_cbdoo, batch, sachet_id, date, qui, reponse, created_at)
values ('ZZ AUTRE', null, 'S-T1394', '2026-08-20', 'LUMECAV', 'Non', timestamptz '2026-08-20 08:00:00+00');
select is(pg_temp.essai('LUMECAV', $$select public.m_corriger_dernier_oui('S-T1394')$$),
  '55000:Impossible : cette réponse date d''avant le J0', 'L5: an answer older than J0 is refused on any variety');

-- The real clock refuses the simulation callers, never the service role.
update app.horloge set reel = true;
select is(split_part(pg_temp.essai('Karol',
  $$select public.vente_export('T48600', '[{"id_woo":"T5102","variation_g":10}]')$$), ':', 1),
  '42501', 'real clock: vente_export refused for a signed-in person');
select is(split_part(pg_temp.essai('Jay', $$select public.n_sav('Cadeau', 'ZZ AMNESIA HAZE', 5, 'T48601')$$), ':', 1),
  '42501', 'real clock: n_sav refused for a signed-in person');
select is(pg_temp.essai('service_role',
  $$select public.vente_export('T48600', '[{"id_woo":"T5102","variation_g":10}]')$$), 'ok',
  'real clock: vente_export passes for the service role');
select is(pg_temp.essai('service_role', $$select public.n_sav('Cadeau', 'ZZ AMNESIA HAZE', 5, 'T48601')$$), 'ok',
  'real clock: n_sav passes for the service role');
select is(split_part(pg_temp.essai('Lukasz',
  $$select public.vente_export('T48602', '[{"id_woo":"T5102","variation_g":10}]')$$), ':', 1),
  '42501', 'real clock: even Stock (L) cannot simulate an export');

select * from finish();
rollback;
