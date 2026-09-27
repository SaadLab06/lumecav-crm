-- supabase/tests/01_ecritures_directes_test.sql
-- H-1 and H-2 (migration 0712): no role writes a business table directly; the only
-- direct write left is the B3 line draft on a commande still in draft.
--
-- pg_temp.essai(role, sql, aal) runs one statement as that seeded user, the way
-- PostgREST would (role authenticated, request.jwt.claims carrying sub), and returns
-- 'ok:<rows>' or '<sqlstate>:<message>'. Everything rolls back at the end.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

create function pg_temp.essai(p_role text, p_sql text, p_aal text default 'aal1')
returns text language plpgsql as $$
declare v_id uuid; v_n bigint; v_res text;
begin
  if p_role = 'anon' then
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    perform set_config('role', 'anon', true);
  else
    select id into v_id from public.profil where role::text = p_role;
    if v_id is null then raise exception 'profil inconnu %', p_role; end if;
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_id, 'role', 'authenticated', 'aal', p_aal)::text, true);
    perform set_config('role', 'authenticated', true);
  end if;
  begin
    execute p_sql;
    get diagnostics v_n = row_count;
    v_res := 'ok:' || v_n;
  exception when others then
    v_res := sqlstate || ':' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end $$;

select no_plan();

-- ---------------------------------------------------------------------------
-- 1. Every business table (except ligne) and every audit table: INSERT, UPDATE and
--    DELETE are refused by privilege (42501) for every role.
-- ---------------------------------------------------------------------------

create temp table cas_ecriture as
with tables(t) as (
  values ('acces'), ('avoir'), ('box_composition'), ('box_produit'), ('commande'),
         ('echantillon'), ('fiche_produit'), ('fin_de_sachet'), ('fournisseur'),
         ('mouvement'), ('nom_propose'), ('plan_box'), ('reception'), ('reference'),
         ('sachet'), ('tache'),
         ('journal'), ('action_log'), ('notification'), ('profil'),
         ('mouvement_v58'), ('vente_v58'), ('vente_exportee'), ('instruction_expedition'),
         ('retour_attendu'), ('retour_client')
),
col as (
  select t.t, (select c.column_name from information_schema.columns c
                where c.table_schema = 'public' and c.table_name = t.t
                order by c.ordinal_position offset 1 limit 1) as c
    from tables t
)
select col.t, op.o,
       case op.o
         when 'insert' then format('insert into public.%I default values', col.t)
         when 'update' then format('update public.%I set %I = %I', col.t, col.c, col.c)
         when 'delete' then format('delete from public.%I where false', col.t)
       end as sql
  from col cross join (values ('insert'), ('update'), ('delete')) op(o);

select is(
         split_part(pg_temp.essai(r.role, k.sql), ':', 1), '42501',
         format('%s : %s direct sur %s refusé', r.role, k.o, k.t))
  from (values ('Lukasz'), ('Karol'), ('LUMECAV'), ('Gauthier'), ('Jay'), ('Admin')) r(role)
  cross join cas_ecriture k;

-- The PATCH of the audit, verbatim: Karol closes an order behind the RPCs' back.
select is(
  split_part(pg_temp.essai('Karol',
    $$update public.commande set statut = 'Clôturée', montant = 1 where id = 'CMD-2026-013'$$), ':', 1),
  '42501', 'H-1 : Karol ne clôt pas CMD-2026-013 par un PATCH direct');
select is((select statut::text from public.commande where id = 'CMD-2026-013'), 'Expédié',
  'H-1 : CMD-2026-013 est toujours Expédié');
select is(
  split_part(pg_temp.essai('Karol', $$delete from public.commande where id = 'CMD-2026-013'$$), ':', 1),
  '42501', 'H-1 : Karol ne supprime pas CMD-2026-013 en direct');

-- Self escalation.
select is(
         split_part(pg_temp.essai(r.role,
           $$update public.profil set role = 'Admin' where id = auth.uid()$$), ':', 1),
         '42501', format('%s : ne se donne pas le rôle Admin', r.role))
  from (values ('Lukasz'), ('Karol'), ('LUMECAV'), ('Gauthier'), ('Jay')) r(role);
select is(
         split_part(pg_temp.essai(r.role,
           $$insert into public.acces (ecran, role, niveau) values ('S', 'Jay', 'modifier')$$), ':', 1),
         '42501', format('%s : n écrit pas dans acces', r.role))
  from (values ('Lukasz'), ('Karol'), ('LUMECAV'), ('Gauthier'), ('Jay'), ('Admin')) r(role);
select is(
         split_part(pg_temp.essai(r.role,
           $$update public.acces set niveau = 'modifier' where ecran = 'S'$$), ':', 1),
         '42501', format('%s : ne modifie pas acces en direct', r.role))
  from (values ('Lukasz'), ('Karol'), ('LUMECAV'), ('Gauthier'), ('Jay'), ('Admin')) r(role);
select is((select niveau::text from public.acces where ecran = 'S' and role = 'Jay'), 'rien',
  'acces S pour Jay inchangé');

-- ---------------------------------------------------------------------------
-- 2. ligne outside a draft: nothing reaches it.
-- ---------------------------------------------------------------------------

-- H-2, the audit's repro verbatim: LUMECAV's blind update of every purchase price.
select is(pg_temp.essai('LUMECAV', $$update public.ligne set prix_achat_g = 0.01$$), 'ok:0',
  'H-2 : la mise à jour aveugle de LUMECAV ne touche aucune ligne');
select is((select count(*)::int from public.ligne where prix_achat_g = 0.01), 0,
  'H-2 : aucun prix d achat n a changé');

select ok(
         pg_temp.essai(r.role,
           $$update public.ligne set prix_achat_g = 0.01 where cmd_id = 'CMD-2026-013'$$)
           ~ '^(ok:0|42501:)',
         format('%s : ne modifie pas une ligne de CMD-2026-013 (validée)', r.role))
  from (values ('Lukasz'), ('Karol'), ('LUMECAV'), ('Gauthier'), ('Jay'), ('Admin')) r(role);
select is((select count(*)::int from public.ligne where prix_achat_g = 0.01), 0,
  'aucune ligne validée n a changé de prix');

select is(
         split_part(pg_temp.essai(r.role,
           $$insert into public.ligne (cmd_id, ref_fournisseur, categorie, type_produit, nouveau)
             values ('CMD-2026-013', 'INTRUS', 'Cher', 'Fleur', 'oui')$$), ':', 1),
         '42501', format('%s : n ajoute pas de ligne à une commande validée', r.role))
  from (values ('Lukasz'), ('Karol'), ('LUMECAV'), ('Gauthier'), ('Jay'), ('Admin')) r(role);

select ok(
         pg_temp.essai(r.role, $$delete from public.ligne where cmd_id = 'CMD-2026-013'$$)
           ~ '^(ok:0|42501:)',
         format('%s : ne supprime pas une ligne validée', r.role))
  from (values ('Lukasz'), ('Karol'), ('LUMECAV'), ('Gauthier'), ('Jay'), ('Admin')) r(role);
select is((select count(*)::int from public.ligne where cmd_id = 'CMD-2026-013'), 1,
  'la ligne de CMD-2026-013 est toujours là');

select is(
         split_part(pg_temp.essai(r.role, $$update public.ligne set batch = batch$$), ':', 1),
         '42501', format('%s : batch n est pas une colonne du brouillon', r.role))
  from (values ('Lukasz'), ('Karol'), ('LUMECAV'), ('Gauthier'), ('Jay'), ('Admin')) r(role);

-- ---------------------------------------------------------------------------
-- 3. The B3 draft still works, for the roles holding A and modifying C.
-- ---------------------------------------------------------------------------

insert into public.commande (id, date_creation, statut, cree_par, mode)
values ('CMD-TEST-BROUILLON', current_date, 'Devis reçu', 'Lukasz', 'Devis');
insert into public.ligne (id, cmd_id, ref_fournisseur, prix_achat_g, categorie, type_produit, nouveau)
values ('b0000000-0000-4000-8000-000000000001', 'CMD-TEST-BROUILLON', 'BROUILLON', 1, 'Cher', 'Fleur', 'oui');

select is(pg_temp.essai('Karol',
  $$update public.ligne set prix_achat_g = 0.5, quantite_kg = 2 where id = 'b0000000-0000-4000-8000-000000000001'$$),
  'ok:1', 'Karol modifie une ligne de brouillon en direct');
select is((select prix_achat_g from public.ligne where id = 'b0000000-0000-4000-8000-000000000001'), 0.5::numeric,
  'le prix du brouillon vaut 0.5');
select is(pg_temp.essai(r.role,
  $$update public.ligne set ref_fournisseur = 'BROUILLON' where id = 'b0000000-0000-4000-8000-000000000001'$$),
  'ok:1', format('%s modifie une ligne de brouillon', r.role))
  from (values ('Lukasz'), ('Admin')) r(role);
select is(pg_temp.essai(r.role,
  $$update public.ligne set prix_achat_g = 0.01 where id = 'b0000000-0000-4000-8000-000000000001'$$),
  'ok:0', format('%s ne touche pas au brouillon (pas A ni C)', r.role))
  from (values ('LUMECAV'), ('Gauthier'), ('Jay')) r(role);
select is(pg_temp.essai('Karol',
  $$insert into public.ligne (cmd_id, ref_fournisseur, categorie, type_produit, nouveau)
    values ('CMD-TEST-BROUILLON', 'AJOUT', 'Cher', 'Fleur', 'oui')$$),
  'ok:1', 'Karol ajoute une ligne au brouillon');
select is(split_part(pg_temp.essai('Karol',
  $$insert into public.ligne (cmd_id, ref_fournisseur, batch) values ('CMD-TEST-BROUILLON', 'X', 'B-1')$$), ':', 1),
  '42501', 'Karol ne peut pas fixer batch à l insertion');
select is(split_part(pg_temp.essai('Karol',
  $$update public.ligne set cmd_id = 'CMD-2026-013' where id = 'b0000000-0000-4000-8000-000000000001'$$), ':', 1),
  '42501', 'Karol ne déplace pas une ligne vers une autre commande');
select is(pg_temp.essai('Karol',
  $$delete from public.ligne where cmd_id = 'CMD-TEST-BROUILLON' and ref_fournisseur = 'AJOUT'$$),
  'ok:1', 'Karol supprime une ligne du brouillon');
select is(split_part(pg_temp.essai('LUMECAV',
  $$insert into public.ligne (cmd_id, ref_fournisseur, categorie, type_produit, nouveau)
    values ('CMD-TEST-BROUILLON', 'X', 'Cher', 'Fleur', 'oui')$$), ':', 1),
  '42501', 'LUMECAV n ajoute pas de ligne au brouillon');

-- Once the lines are validated, the draft is closed.
update public.commande set lignes_validees = true where id = 'CMD-TEST-BROUILLON';
select is(pg_temp.essai('Karol',
  $$update public.ligne set prix_achat_g = 9 where id = 'b0000000-0000-4000-8000-000000000001'$$),
  'ok:0', 'Karol ne modifie plus la ligne une fois les lignes validées');
select is((select prix_achat_g from public.ligne where id = 'b0000000-0000-4000-8000-000000000001'), 0.5::numeric,
  'le prix validé est resté à 0.5');
select is(split_part(pg_temp.essai('Karol',
  $$insert into public.ligne (cmd_id, ref_fournisseur, categorie, type_produit, nouveau)
    values ('CMD-TEST-BROUILLON', 'TARD', 'Cher', 'Fleur', 'oui')$$), ':', 1),
  '42501', 'Karol n ajoute plus de ligne une fois validée');
select is(pg_temp.essai('Karol',
  $$delete from public.ligne where id = 'b0000000-0000-4000-8000-000000000001'$$),
  'ok:0', 'Karol ne supprime plus la ligne une fois validée');

-- And past Devis reçu, even with lignes_validees reset, it stays closed.
update public.commande set lignes_validees = false, statut = 'Vérifié' where id = 'CMD-TEST-BROUILLON';
select is(pg_temp.essai('Karol',
  $$update public.ligne set prix_achat_g = 9 where id = 'b0000000-0000-4000-8000-000000000001'$$),
  'ok:0', 'Karol ne modifie pas la ligne d une commande Vérifiée');

select * from finish();
rollback;
