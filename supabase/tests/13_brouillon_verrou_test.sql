-- supabase/tests/13_brouillon_verrou_test.sql
-- SECURITY_AUDIT.md F8 (migration 0735): the B3 line draft and Valider les lignes.
--
-- The race itself needs two sessions: tests/rls.test.ts runs it with two real psql sessions
-- (a draft write started during a validation waits, then is refused; in the other order the
-- validation waits and counts the write). dblink cannot stand in here: the local postgres
-- role is not a superuser, so dblink wants a password in the test file. What one session
-- can prove is below: the trigger's shape, that it names the refusal where RLS alone gave a
-- generic one, and that nothing but a direct write by authenticated ever meets it.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- Returns the statement's value, 'ok' when it has none, or '<sqlstate>:<message>'.
create function pg_temp.essai(p_role text, p_sql text)
returns text language plpgsql as $$
declare v_id uuid; v_res text; v_etat text; v_msg text;
begin
  if p_role <> 'postgres' then
    select id into v_id from public.profil where role::text = p_role;
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_id, 'role', 'authenticated', 'aal', 'aal2')::text, true);
    perform set_config('role', 'authenticated', true);
  end if;
  begin
    execute p_sql into v_res;
    v_res := coalesce(nullif(v_res, ''), 'ok');
  exception when others then
    get stacked diagnostics v_etat = returned_sqlstate, v_msg = message_text;
    v_res := v_etat || ':' || v_msg;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end $$;

select no_plan();

-- The shape.
select is((select pg_get_triggerdef(t.oid) from pg_trigger t where t.tgname = 'ligne_brouillon_verrou'),
  'CREATE TRIGGER ligne_brouillon_verrou BEFORE INSERT OR DELETE OR UPDATE ON public.ligne FOR EACH ROW '
  || 'WHEN ((CURRENT_USER = ''authenticated''::name)) EXECUTE FUNCTION app.ligne_brouillon_verrou()',
  'ligne_brouillon_verrou : avant chaque écriture, seulement pour authenticated');
select ok((select prosecdef from pg_proc where oid = 'app.ligne_brouillon_verrou()'::regprocedure),
  'le verrou est security definer (FOR SHARE sur commande)');
select is(has_function_privilege(r, 'app.ligne_brouillon_verrou()', 'execute'), false,
          format('%s n exécute pas app.ligne_brouillon_verrou', r))
  from unnest(array['anon', 'authenticated']) r;
select is((select count(*)::int from pg_proc where proname = 'brouillon_lignes_ouvert'), 0,
  'aucune fonction du verrou n est exposée à authenticated');

-- A draft order.
insert into public.commande (id, date_creation, statut, fournisseur_id, mode, fournisseur_lu, fournisseur_valide)
values ('CMD-ZZ-0735', '2026-09-13', 'Devis reçu', 'f1', 'Devis', 'Green Valley', true);
insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, prix_achat_g, categorie, type_produit, nouveau)
values ('07350000-0000-4000-8000-000000000001', 'CMD-ZZ-0735', 'ZZ F8', 1, 0.5, 'Cher', 'Fleur', 'oui');

-- Before validation the draft works, in all three directions.
select is(pg_temp.essai('Karol', $$update public.ligne set quantite_kg = 2
  where id = '07350000-0000-4000-8000-000000000001' returning quantite_kg::text$$), '2.000',
  'brouillon : Karol modifie une ligne');
select is(pg_temp.essai('Karol', $$insert into public.ligne (cmd_id, ref_fournisseur, categorie, type_produit, nouveau)
  values ('CMD-ZZ-0735', 'ZZ F8 bis', 'Cher', 'Fleur', 'oui') returning ref_fournisseur$$), 'ZZ F8 bis',
  'brouillon : Karol ajoute une ligne');
select is(pg_temp.essai('Karol', $$delete from public.ligne where cmd_id = 'CMD-ZZ-0735' and ref_fournisseur = 'ZZ F8 bis'
  returning ref_fournisseur$$), 'ZZ F8 bis', 'brouillon : Karol supprime une ligne');

select is(pg_temp.essai('Lukasz', $$select public.b3_valider_lignes('CMD-ZZ-0735')::text$$), 'ok',
  'Lukasz valide les lignes');

-- After it: the insert is refused by name (RLS alone said "violates row-level security
-- policy"), the update and delete touch nothing (the client then says the same words).
select is(pg_temp.essai('Karol', $$insert into public.ligne (cmd_id, ref_fournisseur, categorie, type_produit, nouveau)
  values ('CMD-ZZ-0735', 'ZZ F8 ter', 'Cher', 'Fleur', 'oui') returning ref_fournisseur$$),
  '42501:Lignes déjà validées : rechargez la commande', 'validé : un ajout est refusé avec la raison');
select is(pg_temp.essai('Karol', $$update public.ligne set quantite_kg = 3
  where id = '07350000-0000-4000-8000-000000000001' returning quantite_kg::text$$), 'ok',
  'validé : une modification ne touche aucune ligne');
select is(pg_temp.essai('Karol', $$delete from public.ligne where id = '07350000-0000-4000-8000-000000000001'
  returning ref_fournisseur$$), 'ok', 'validé : une suppression ne touche aucune ligne');
select is((select quantite_kg::text from public.ligne where id = '07350000-0000-4000-8000-000000000001'), '2.000',
  'la ligne validée est intacte');

-- Writes that are not the draft never meet the trigger: an RPC (owner postgres), a service
-- script (service_role), a deploy script (postgres).
select is(pg_temp.essai('postgres', $$update public.ligne set quantite_kg = 4
  where id = '07350000-0000-4000-8000-000000000001' returning quantite_kg::text$$), '4.000',
  'postgres écrit sur une commande validée');
set local role service_role;
update public.ligne set quantite_kg = 5 where id = '07350000-0000-4000-8000-000000000001';
reset role;
select is((select quantite_kg::text from public.ligne where id = '07350000-0000-4000-8000-000000000001'), '5.000',
  'service_role écrit sur une commande validée');

select * from finish();
rollback;
