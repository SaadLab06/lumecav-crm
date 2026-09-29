-- supabase/tests/08_ventes_woo_test.sql
-- Wave 14, lane woo (migration 0736): docs/wave14/woo.md.
--
-- 1. P1-1: fiche_produit.id_woo_verifie. Step 84 saves a link without an ID ("à retrouver")
--    instead of an invented one, k_lien_modifier the same, k_id_woo_retrouve completes a fiche
--    at any status, and Retour restores the ID and the flag. Review fix: an ID is verified only
--    when the caller says the lookup found it (p_id_verifie); the pre-wave-14 call shape (a tab
--    left open across the deploy, sending the slug hash) stores its ID non vérifié. An edit link
--    (post.php?post=, ?p=) can be replaced by the page's address after En ligne.
-- 2. P0-6: a sale never matches an unverified fiche ID (vente_export and app.refs_export), and
--    matches it once verified; k_id_woo_retrouve writes the sales that were waiting on the ID.
-- 3. P0-6: the webhook_ventes role executes vente_export_lot and nothing else in public, holds
--    no table privilege, passes the real clock, and the lot isolates a failing order. A token
--    issued before the rotation floor (app.webhook_ventes_jeton) is refused; an order already
--    recorded line for line is not processed again.
--
-- pg_temp.comme(role, sql) runs one statement as that seeded user, the service role or the
-- webhook_ventes role, the way PostgREST would; pg_temp.essai returns '<sqlstate>:<message>'
-- or 'ok'. Everything rolls back.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- The test session (postgres) plays PostgREST's authenticator: it must be allowed to become
-- the role. Named on purpose: `grant ... to current_user` crashes this Postgres build (the
-- supautils hook dereferences the missing role name, signal 11, every session dropped).
grant webhook_ventes to postgres;

create function pg_temp.entrer(p_role text) returns void language plpgsql as $$
declare v_id uuid;
begin
  if p_role in ('service_role', 'webhook_ventes') then
    perform set_config('request.jwt.claims', json_build_object('role', p_role)::text, true);
    perform set_config('role', p_role, true);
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

-- One statement as the webhook_ventes role with a token issued at p_iat (null: no iat claim).
create function pg_temp.essai_jeton(p_iat bigint, p_sql text) returns text language plpgsql as $$
declare v_res text;
begin
  perform set_config('request.jwt.claims',
    (jsonb_build_object('role', 'webhook_ventes') || coalesce(jsonb_build_object('iat', p_iat), '{}'::jsonb))::text, true);
  perform set_config('role', 'webhook_ventes', true);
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

select no_plan();

update app.horloge set aujourd_hui = '2026-09-20', reel = false;

-- Fixtures: one order, four lines with a product sheet each. Scratch refs prefixed ZZW.
insert into public.commande (id, date_creation, statut, cree_par, mode, fournisseur_id)
values ('CMD-TEST-WOO', '2026-09-15', 'Réception en cours', 'Lukasz', 'Devis', 'f1');
insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, quantite_recue_kg, prix_achat_g, categorie,
                          type_produit, nouveau, batch, ref_cbdoo, photo_produit)
values
  ('d0000000-0000-4000-8000-000000000001', 'CMD-TEST-WOO', 'Redigee', 1, 1, 0.4, 'Cher', 'Fleur', 'oui', 'W01', 'ZZW REDIGEE', 'p.jpg'),
  ('d0000000-0000-4000-8000-000000000002', 'CMD-TEST-WOO', 'EnLigne', 1, 1, 0.4, 'Cher', 'Fleur', 'oui', 'W02', 'ZZW EN LIGNE', 'p.jpg'),
  ('d0000000-0000-4000-8000-000000000003', 'CMD-TEST-WOO', 'Termine', 1, 1, 0.4, 'Cher', 'Fleur', 'oui', 'W03', 'ZZW TERMINE', 'p.jpg'),
  ('d0000000-0000-4000-8000-000000000004', 'CMD-TEST-WOO', 'Lien',    1, 1, 0.4, 'Cher', 'Fleur', 'oui', 'W04', 'ZZW LIEN', 'p.jpg'),
  ('d0000000-0000-4000-8000-000000000005', 'CMD-TEST-WOO', 'Edition', 1, 1, 0.4, 'Cher', 'Fleur', 'oui', 'W05', 'ZZW EDITION', 'p.jpg'),
  ('d0000000-0000-4000-8000-000000000006', 'CMD-TEST-WOO', 'Grammes', 1, 1, 0.4, 'Cher', 'Fleur', 'oui', 'W06', 'ZZW SANS GRAMMES', 'p.jpg');
-- Written the way every pre-wave-14 row was: an ID and no flag.
insert into public.fiche_produit (ligne_id, statut, statut_depuis, lien_wp, id_woo)
values
  ('d0000000-0000-4000-8000-000000000001', 'Nom validé',    '2026-09-18', null, null),
  ('d0000000-0000-4000-8000-000000000002', 'En ligne',      '2026-09-18', 'https://cbdoo.fr/produit/zzw-en-ligne/', 'W7001'),
  ('d0000000-0000-4000-8000-000000000003', 'Terminé',       '2026-09-18', 'https://cbdoo.fr/produit/zzw-termine/', null),
  ('d0000000-0000-4000-8000-000000000004', 'Fiche rédigée', '2026-09-18', 'https://cbdoo.fr/produit/zzw-lien/', 'W7004'),
  ('d0000000-0000-4000-8000-000000000005', 'En ligne',      '2026-09-18', 'https://cbdoo.fr/wp-admin/post.php?post=7005&action=edit', null),
  ('d0000000-0000-4000-8000-000000000006', 'Terminé',       '2026-09-18', 'https://cbdoo.fr/produit/zzw-sans-grammes/', null);

-- ===========================================================================================
-- 1. The flag and the step 84 RPCs.
-- ===========================================================================================

select is((select column_default || ' ' || is_nullable from information_schema.columns
            where table_schema = 'public' and table_name = 'fiche_produit' and column_name = 'id_woo_verifie'),
  'false NO', 'id_woo_verifie: not null, default false');
select is((select id_woo || ' ' || id_woo_verifie from public.fiche_produit where ligne_id = 'd0000000-0000-4000-8000-000000000002'),
  'W7001 false', 'a row written before 0736 keeps its ID and reads non vérifié');

-- k_fiche_redigee without an ID: saved "à retrouver", never refused, never invented.
select is(pg_temp.essai('Gauthier',
  $$select public.k_fiche_redigee('d0000000-0000-4000-8000-000000000001', ' https://cbdoo.fr/produit/zzw-redigee/ ', null)$$),
  'ok', 'k_fiche_redigee: a link without an ID is accepted');
select is((select statut::text || '|' || lien_wp || '|' || coalesce(id_woo, 'null') || '|' || id_woo_verifie
             from public.fiche_produit where ligne_id = 'd0000000-0000-4000-8000-000000000001'),
  'Fiche rédigée|https://cbdoo.fr/produit/zzw-redigee/|null|false', 'k_fiche_redigee: statut moves, ID null, non vérifié');
select is((select nouvelle from public.journal where ligne_id = 'd0000000-0000-4000-8000-000000000001'
            and quoi = 'Lien fiche WordPress et ID produit WooCommerce' order by id desc limit 1),
  'https://cbdoo.fr/produit/zzw-redigee/ · ID produit WooCommerce à retrouver', 'k_fiche_redigee: the Journal says the ID is still to find');

-- Review fix: the pre-wave-14 call shape (p_ligne_id, p_lien_wp, p_id_woo), what a tab left
-- open across the deploy sends with its slug hash, stores the ID non vérifié.
select pg_temp.faire('Gauthier', $$public.k_corriger_fiche('d0000000-0000-4000-8000-000000000001', 'Nom validé')$$);
select is(pg_temp.essai('Gauthier',
  $$select public.k_fiche_redigee(p_ligne_id => 'd0000000-0000-4000-8000-000000000001',
                                  p_lien_wp => 'https://cbdoo.fr/produit/zzw-redigee/', p_id_woo => '4821')$$),
  'ok', 'k_fiche_redigee: the old call shape still saves the step');
select is((select id_woo || ' ' || id_woo_verifie from public.fiche_produit where ligne_id = 'd0000000-0000-4000-8000-000000000001'),
  '4821 false', 'k_fiche_redigee: an ID the caller does not say was found is stored non vérifié');
select is((select nouvelle from public.journal where ligne_id = 'd0000000-0000-4000-8000-000000000001'
            and quoi = 'Lien fiche WordPress et ID produit WooCommerce' order by id desc limit 1),
  'https://cbdoo.fr/produit/zzw-redigee/ · 4821 (non vérifié)', 'k_fiche_redigee: the Journal says the ID is not verified');

-- Back to Nom validé, then with the ID the lookup found: verified.
select pg_temp.faire('Gauthier', $$public.k_corriger_fiche('d0000000-0000-4000-8000-000000000001', 'Nom validé')$$);
select is(pg_temp.essai('Gauthier',
  $$select public.k_fiche_redigee('d0000000-0000-4000-8000-000000000001', 'https://cbdoo.fr/produit/zzw-redigee/', ' 9001 ', p_id_verifie => true)$$),
  'ok', 'k_fiche_redigee: a link with an ID is accepted');
select is((select id_woo || ' ' || id_woo_verifie from public.fiche_produit where ligne_id = 'd0000000-0000-4000-8000-000000000001'),
  '9001 true', 'k_fiche_redigee: an ID from the lookup is stored verified');
select is((select inverse -> 'set' ->> 'id_woo_verifie' from public.action_log
            where action = 'k_fiche_redigee' and scope_id = 'd0000000-0000-4000-8000-000000000001' order by id desc limit 1),
  'false', 'k_fiche_redigee: the inverse carries the previous flag');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace
            and proname in ('k_fiche_redigee', 'k_lien_modifier')), 2,
  'one k_fiche_redigee and one k_lien_modifier: no 3-argument overload left for PostgREST to pick');

-- Refusals are unchanged, except the empty link now says what is missing.
select is(pg_temp.essai('Gauthier',
  $$select public.k_fiche_redigee('d0000000-0000-4000-8000-000000000003', '  ', '1')$$),
  'P0001:Lien fiche WordPress obligatoire', 'k_fiche_redigee: an empty link is refused');
select is(pg_temp.essai('Karol',
  $$select public.k_fiche_redigee('d0000000-0000-4000-8000-000000000003', 'https://cbdoo.fr/produit/x/', '1')$$),
  'P0001:Réservé à : Gauthier ou Lukasz', 'k_fiche_redigee: Karol is refused');

-- k_lien_modifier: blank ID gives null and non vérifié, a found ID gives verified, Retour undoes.
select is(pg_temp.essai('Gauthier',
  $$select public.k_lien_modifier('d0000000-0000-4000-8000-000000000004', 'https://cbdoo.fr/produit/zzw-lien-2/', '')$$),
  'ok', 'k_lien_modifier: a link without an ID is accepted');
select is((select lien_wp || '|' || coalesce(id_woo, 'null') || '|' || id_woo_verifie
             from public.fiche_produit where ligne_id = 'd0000000-0000-4000-8000-000000000004'),
  'https://cbdoo.fr/produit/zzw-lien-2/|null|false', 'k_lien_modifier: the invented W7004 is gone, nothing replaces it');
select is(pg_temp.essai('Gauthier',
  $$select public.k_lien_modifier(p_ligne_id => 'd0000000-0000-4000-8000-000000000004',
                                  p_lien_wp => 'https://cbdoo.fr/produit/zzw-lien-3/', p_id_woo => '8004')$$),
  'ok', 'k_lien_modifier: the old call shape is accepted');
select is((select id_woo || ' ' || id_woo_verifie from public.fiche_produit where ligne_id = 'd0000000-0000-4000-8000-000000000004'),
  '8004 false', 'k_lien_modifier: the old call shape stores its ID non vérifié');
select pg_temp.faire('Gauthier', 'public.retour()');
select is(pg_temp.essai('Gauthier',
  $$select public.k_lien_modifier('d0000000-0000-4000-8000-000000000004', 'https://cbdoo.fr/produit/zzw-lien-3/', '8004', true)$$),
  'ok', 'k_lien_modifier: a link with an ID is accepted');
select is((select id_woo || ' ' || id_woo_verifie from public.fiche_produit where ligne_id = 'd0000000-0000-4000-8000-000000000004'),
  '8004 true', 'k_lien_modifier: the ID the lookup found is stored verified');
select pg_temp.faire('Gauthier', 'public.retour()');
select is(pg_temp.essai('Gauthier',
  $$select public.k_lien_modifier('d0000000-0000-4000-8000-000000000004', 'https://cbdoo.fr/produit/zzw-lien-4/', '  ', true)$$),
  'ok', 'k_lien_modifier: p_id_verifie without an ID');
select is((select coalesce(id_woo, 'null') || ' ' || id_woo_verifie from public.fiche_produit where ligne_id = 'd0000000-0000-4000-8000-000000000004'),
  'null false', 'k_lien_modifier: no ID is never verified');
select pg_temp.faire('Gauthier', 'public.retour()');
select is((select lien_wp || '|' || coalesce(id_woo, 'null') || '|' || id_woo_verifie
             from public.fiche_produit where ligne_id = 'd0000000-0000-4000-8000-000000000004'),
  'https://cbdoo.fr/produit/zzw-lien-2/|null|false', 'k_lien_modifier: Retour restores the link, the ID and the flag');

-- After En ligne the link stays fixed, except an edit link, which only the page's address replaces.
select is(pg_temp.essai('Gauthier',
  $$select public.k_lien_modifier('d0000000-0000-4000-8000-000000000002', 'https://cbdoo.fr/produit/zzw-autre/', null)$$),
  'P0001:Lien non modifiable', 'k_lien_modifier: a page address is not changed after En ligne');
select is(pg_temp.essai('Gauthier',
  $$select public.k_lien_modifier('d0000000-0000-4000-8000-000000000005', 'https://cbdoo.fr/?p=7005', null)$$),
  'P0001:Lien non modifiable', 'k_lien_modifier: after En ligne an edit link is not replaced by another edit link');
select is(pg_temp.essai('Gauthier',
  $$select public.k_lien_modifier('d0000000-0000-4000-8000-000000000005', 'https://cbdoo.fr/produit/zzw-edition/', null)$$),
  'ok', 'k_lien_modifier: after En ligne an edit link is replaced by the page address');
select is((select lien_wp || '|' || statut::text from public.fiche_produit where ligne_id = 'd0000000-0000-4000-8000-000000000005'),
  'https://cbdoo.fr/produit/zzw-edition/|En ligne', 'k_lien_modifier: the link is the page address, the status stays En ligne');
select is(pg_temp.essai('Gauthier',
  $$select public.k_lien_modifier('d0000000-0000-4000-8000-000000000005', 'https://cbdoo.fr/produit/zzw-edition-2/', null)$$),
  'P0001:Lien non modifiable', 'k_lien_modifier: once replaced, the page address is fixed again');

-- k_id_woo_retrouve: any status, K and O, Journal col 84, Retour.
select is(split_part(pg_temp.essai('Karol',
  $$select public.k_id_woo_retrouve('d0000000-0000-4000-8000-000000000002', 'W9002')$$), ':', 1),
  '42501', 'k_id_woo_retrouve: Karol (K without O) is refused');
select is(split_part(pg_temp.essai('Jay',
  $$select public.k_id_woo_retrouve('d0000000-0000-4000-8000-000000000002', 'W9002')$$), ':', 1),
  '42501', 'k_id_woo_retrouve: Jay (no K) is refused');
select is(split_part(pg_temp.essai('Gauthier',
  $$select public.k_id_woo_retrouve('d0000000-0000-4000-8000-000000000002', '  ')$$), ':', 1),
  '22023', 'k_id_woo_retrouve: a blank ID is refused');
select is((select id_woo || ' ' || id_woo_verifie from public.fiche_produit where ligne_id = 'd0000000-0000-4000-8000-000000000002'),
  'W7001 false', 'k_id_woo_retrouve: the refusals wrote nothing');
select is(pg_temp.essai('Gauthier',
  $$select public.k_id_woo_retrouve('d0000000-0000-4000-8000-000000000002', ' W9002 ')$$),
  'ok', 'k_id_woo_retrouve: Gauthier completes a fiche that is already En ligne');
select is((select id_woo || ' ' || id_woo_verifie || ' ' || statut::text
             from public.fiche_produit where ligne_id = 'd0000000-0000-4000-8000-000000000002'),
  'W9002 true En ligne', 'k_id_woo_retrouve: verified ID, status unchanged');
select is((select qui::text || '|' || col || '|' || ancienne || '|' || nouvelle from public.journal
            where ligne_id = 'd0000000-0000-4000-8000-000000000002' and quoi = 'ID produit WooCommerce retrouvé'),
  'Gauthier|84|W7001 (non vérifié)|W9002', 'k_id_woo_retrouve: Journal col 84, old ID marked non vérifié');
select pg_temp.faire('Gauthier', 'public.retour()');
select is((select id_woo || ' ' || id_woo_verifie from public.fiche_produit where ligne_id = 'd0000000-0000-4000-8000-000000000002'),
  'W7001 false', 'k_id_woo_retrouve: Retour restores the old ID and the flag');
select is(pg_temp.essai('Lukasz',
  $$select public.k_id_woo_retrouve('d0000000-0000-4000-8000-000000000003', '9003')$$),
  'ok', 'k_id_woo_retrouve: Lukasz completes a Terminé fiche that had no ID');
select is(pg_temp.essai('Lukasz',
  $$select public.k_id_woo_retrouve('d0000000-0000-4000-8000-000000000003', '9003')$$),
  'ok', 'k_id_woo_retrouve: the same ID again is accepted');
select is((select count(*)::int from public.journal
            where ligne_id = 'd0000000-0000-4000-8000-000000000003' and quoi = 'ID produit WooCommerce retrouvé'),
  1, 'k_id_woo_retrouve: the same ID again writes no second Journal row');

-- ===========================================================================================
-- 2. Sales match only a verified fiche ID.
-- ===========================================================================================

select is(app.refs_export('[{"id_woo":"W7001","variation_g":10}]'), '{}'::text[],
  'refs_export: an unverified fiche ID locks nothing');
select is(pg_temp.comme('service_role', $$public.vente_export('TW1', '[{"id_woo":"W7001","variation_g":10,"quantite":1}]')$$)::jsonb,
  '{"ecrites":0,"en_attente":1,"deja":0}'::jsonb, 'vente_export: an unverified fiche ID waits, like an unknown product');
select is((select count(*)::int from public.mouvement where ref_cbdoo = 'ZZW EN LIGNE' and type = 'Vente'), 0,
  'vente_export: no Vente row on the variety the invented ID pointed at');

select is((select string_agg(pour::text, ',' order by pour::text) from public.tache where ouverte and type = 'id_woo' and ref = 'W7001'),
  'Karol,Lukasz', 'vente_export: the waiting line opens the paste-the-ID task (Karol, Lukasz)');

-- Retrouver: the ID is verified and the sale that waited on it is written at once (review fix).
select pg_temp.faire('Gauthier', $$public.k_id_woo_retrouve('d0000000-0000-4000-8000-000000000002', 'W7001')$$);
select is((select statut || ' ' || ref_cbdoo from public.vente_exportee where commande = 'TW1'), 'écrite ZZW EN LIGNE',
  'k_id_woo_retrouve: the line waiting on that ID is written to its variety');
select is((select sum(quantite_g)::int from public.mouvement where ref_cbdoo = 'ZZW EN LIGNE' and type = 'Vente' and reference = 'TW1'), -10,
  'k_id_woo_retrouve: Vente -10 g for the waiting order');
select is((select count(*)::int from public.tache where ouverte and type = 'id_woo' and ref = 'W7001'), 0,
  'k_id_woo_retrouve: the paste-the-ID tasks close');
select is((select nouvelle from public.journal where ligne_id = 'd0000000-0000-4000-8000-000000000002'
            and quoi = 'ID produit WooCommerce retrouvé' order by id desc limit 1),
  'W7001 · 1 ligne(s) Vente écrite(s)', 'k_id_woo_retrouve: the Journal says which sales it wrote');
select is(pg_temp.essai('Gauthier', 'select public.retour()'),
  'P0001:Impossible: un mouvement de stock est écrit, corrigez par une ligne inverse',
  'k_id_woo_retrouve: once a sale is written, Retour refuses (a stock line is corrected by an inverse line)');
select is(app.refs_export('[{"id_woo":"W7001","variation_g":10}]'), array['ZZW EN LIGNE'],
  'refs_export: the same ID, verified, locks its variety');
select is(pg_temp.comme('service_role', $$public.vente_export('TW2', '[{"id_woo":"W7001","variation_g":10,"quantite":2}]')$$)::jsonb,
  '{"ecrites":1,"en_attente":0,"deja":0}'::jsonb, 'vente_export: a verified fiche ID matches');
select is((select sum(quantite_g)::int from public.mouvement where ref_cbdoo = 'ZZW EN LIGNE' and type = 'Vente' and reference = 'TW2'), -20,
  'vente_export: Vente -20 g on the variety');

-- ===========================================================================================
-- 3. The webhook_ventes role and vente_export_lot.
-- ===========================================================================================

select ok(pg_has_role('authenticator', 'webhook_ventes', 'member'), 'webhook_ventes: PostgREST can switch to it');
select is((select rolcanlogin from pg_roles where rolname = 'webhook_ventes'), false, 'webhook_ventes: cannot log in');
select is(
  (select array_agg(p.oid::regprocedure::text order by 1) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and has_function_privilege('webhook_ventes', p.oid, 'execute')),
  array['vente_export_lot(jsonb)'], 'webhook_ventes: executes vente_export_lot and nothing else in public');
select is(
  (select count(*)::int from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p')
      and has_table_privilege('webhook_ventes', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')),
  0, 'webhook_ventes: no privilege on any table or view of public');
select is(has_function_privilege('authenticated', 'public.vente_export_lot(jsonb)', 'execute'), false,
  'vente_export_lot: not for a signed-in person');
select is(has_function_privilege('anon', 'public.vente_export_lot(jsonb)', 'execute'), false,
  'vente_export_lot: not for anon');
select is(has_function_privilege('authenticated', 'app.est_webhook()', 'execute'), false,
  'app.est_webhook: not for a signed-in person');
select is(has_function_privilege('authenticated', 'public.k_id_woo_retrouve(uuid,text)', 'execute')
       and not has_function_privilege('anon', 'public.k_id_woo_retrouve(uuid,text)', 'execute'), true,
  'k_id_woo_retrouve: authenticated yes, anon no');

-- Simulated clock: one good order written, one bad order rolled back alone and reported.
select is(pg_temp.comme('webhook_ventes', $$public.vente_export_lot('[
    {"commande":"TW3","lignes":[{"id_woo":"W7001","variation_g":20,"quantite":1}]},
    {"commande":"TW4","lignes":[{"id_woo":"W7001","variation_g":10,"quantite":1},{"id_woo":"W7001","variation_g":0}]}]')$$)::jsonb
    - 'erreurs',
  '{"commandes":1,"ecrites":1,"en_attente":0,"deja":0}'::jsonb, 'vente_export_lot: one order written, one failed');
select is((select count(*)::int from public.vente_exportee where commande = 'TW4'), 0,
  'vente_export_lot: the failed order wrote nothing, not even its good line');
select is((select count(*)::int from public.vente_exportee where commande = 'TW3'), 1,
  'vente_export_lot: the good order is written');
select is(pg_temp.comme('webhook_ventes', $$public.vente_export_lot('[
    {"commande":"TW3","lignes":[{"id_woo":"W7001","variation_g":20,"quantite":1}]}]')$$)::jsonb ->> 'deja',
  '1', 'vente_export_lot: a poll that sends an order again only counts it as deja');

-- An order recorded line for line is not processed again (review fix): a line that waited
-- without grams, whose ID then became a known variety, used to fail the order every poll.
select is(pg_temp.comme('webhook_ventes', $$public.vente_export_lot('[
    {"commande":"TW11","lignes":[{"id_woo":"W7011","quantite":1}]}]')$$)::jsonb - 'erreurs',
  '{"commandes":1,"ecrites":0,"en_attente":1,"deja":0}'::jsonb, 'vente_export_lot: an unknown product without grams waits');
select pg_temp.faire('Lukasz', $$public.k_id_woo_retrouve('d0000000-0000-4000-8000-000000000006', 'W7011')$$);
select is((select statut from public.vente_exportee where commande = 'TW11'), 'en attente',
  'k_id_woo_retrouve: a waiting line without grams stays waiting (as l_id_woo does)');
select is(pg_temp.comme('webhook_ventes', $$public.vente_export_lot('[
    {"commande":"TW11","lignes":[{"id_woo":"W7011","quantite":1}]},
    {"commande":"TW12","lignes":[{"id_woo":"W7011","variation_g":5,"quantite":1}]}]')$$)::jsonb,
  '{"commandes":2,"ecrites":1,"en_attente":0,"deja":1,"erreurs":[]}'::jsonb,
  'vente_export_lot: the recorded order counts as deja, not an error; the new one is written');
select is((select string_agg(x ->> 'commande' || ':' || (x ->> 'code'), ',') from jsonb_array_elements(
    pg_temp.comme('webhook_ventes', $$public.vente_export_lot('[{"commande":" ","lignes":[{"id_woo":"W7001","variation_g":1}]}]')$$)::jsonb
      -> 'erreurs') x),
  ' :22023', 'vente_export_lot: the error lists the order and its SQL state');
select is(split_part(pg_temp.essai('webhook_ventes', $$select public.vente_export_lot('{}')$$), ':', 1),
  '22023', 'vente_export_lot: anything but a list is refused');
select is(split_part(pg_temp.essai('webhook_ventes',
  $$select public.vente_export('TW5', '[{"id_woo":"W7001","variation_g":10}]')$$), ':', 1),
  '42501', 'webhook_ventes cannot call vente_export itself');
select is(split_part(pg_temp.essai('webhook_ventes', $$select count(*) from public.journal$$), ':', 1),
  '42501', 'webhook_ventes cannot read a table');
select is(split_part(pg_temp.essai('Lukasz', $$select public.vente_export_lot('[]')$$), ':', 1),
  '42501', 'vente_export_lot: Lukasz (Stock L) has no EXECUTE on it');

-- Rotation (review fix): a token issued before app.webhook_ventes_jeton.iat_min is refused.
select is((select count(*)::int || ' ' || min(iat_min) from app.webhook_ventes_jeton), '1 0',
  'webhook_ventes_jeton: one row, no floor until the first rotation');
select is(has_table_privilege('webhook_ventes', 'app.webhook_ventes_jeton', 'SELECT')
       or has_table_privilege('authenticated', 'app.webhook_ventes_jeton', 'SELECT'), false,
  'webhook_ventes_jeton: read by nobody but the definer functions');
update app.webhook_ventes_jeton set iat_min = 2000000000;
select is(split_part(pg_temp.essai_jeton(1999999999, $$select public.vente_export_lot('[]')$$), ':', 1), '42501',
  'rotation: a token issued before the floor is refused');
select is(split_part(pg_temp.essai_jeton(null, $$select public.vente_export_lot('[]')$$), ':', 1), '42501',
  'rotation: a token without iat is refused once a floor is set');
select is(pg_temp.essai_jeton(2000000000, $$select public.vente_export_lot('[]')$$), 'ok',
  'rotation: the token issued at the floor passes');
select is(pg_temp.essai('service_role', $$select public.vente_export_lot('[]')$$), 'ok',
  'rotation: the service key is not affected');
update app.webhook_ventes_jeton set iat_min = 0;

-- The real clock: the webhook role and the service key pass, a person does not.
update app.horloge set reel = true;
select is(pg_temp.comme('webhook_ventes', $$public.vente_export_lot('[
    {"commande":"TW6","lignes":[{"id_woo":"W7001","variation_g":10,"quantite":1}]}]')$$)::jsonb - 'erreurs',
  '{"commandes":1,"ecrites":1,"en_attente":0,"deja":0}'::jsonb, 'real clock: vente_export_lot passes for webhook_ventes');
select is(pg_temp.comme('service_role', $$public.vente_export_lot('[]')$$)::jsonb - 'erreurs',
  '{"commandes":0,"ecrites":0,"en_attente":0,"deja":0}'::jsonb, 'real clock: vente_export_lot passes for the service role');
update app.webhook_ventes_jeton set iat_min = 2000000000;
select is(split_part(pg_temp.essai_jeton(1999999999, $$select public.vente_export_lot('[]')$$), ':', 1), '42501',
  'real clock: a token issued before the floor is refused too');
update app.webhook_ventes_jeton set iat_min = 0;
select is(pg_temp.essai('service_role',
  $$select public.vente_export('TW7', '[{"id_woo":"W7001","variation_g":10}]')$$), 'ok',
  'real clock: vente_export still passes for the service role');
select is(pg_temp.essai('Karol',
  $$select public.vente_export('TW8', '[{"id_woo":"W7001","variation_g":10}]')$$),
  '42501:Simulation désactivée en production', 'real clock: vente_export still refused for a signed-in person');
select is((select count(*)::int from public.vente_exportee where commande = 'TW8'), 0,
  'real clock: the refused export wrote nothing');

select * from finish();
rollback;
