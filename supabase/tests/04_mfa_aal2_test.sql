-- supabase/tests/04_mfa_aal2_test.sql
-- M-4 (migration 0715): Admin and Lukasz need an aal2 session to change the access
-- matrix or cancel an order. Other roles are not affected by the gate.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

-- Returns 'ok', or '<sqlstate>:<message>:<hint>'.
create function pg_temp.essai(p_role text, p_sql text, p_aal text default 'aal1')
returns text language plpgsql as $$
declare v_id uuid; v_res text; v_etat text; v_msg text; v_hint text;
begin
  select id into v_id from public.profil where role::text = p_role;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_id, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql;
    v_res := 'ok';
  exception when others then
    get stacked diagnostics v_etat = returned_sqlstate, v_msg = message_text, v_hint = pg_exception_hint;
    v_res := v_etat || ':' || v_msg || ':' || coalesce(v_hint, '');
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end $$;

select no_plan();

insert into public.commande (id, date_creation, statut, cree_par, mode)
values ('CMD-TEST-MFA', current_date, 'Devis reçu', 'Lukasz', 'Devis');

-- The gate, exactly as the frontend matches it.
select is(pg_temp.essai('Lukasz', $$select public.c_annuler('CMD-TEST-MFA')$$, 'aal1'),
  '42501:MFA requise:aal2', 'Lukasz en aal1 : c_annuler demande la MFA');
select is(pg_temp.essai('Admin', $$select public.c_annuler('CMD-TEST-MFA')$$, 'aal1'),
  '42501:MFA requise:aal2', 'Admin en aal1 : c_annuler demande la MFA');
select is(pg_temp.essai('Lukasz', $$select public.c_annuler('CMD-TEST-MFA')$$, null),
  '42501:MFA requise:aal2', 'Lukasz sans claim aal : traité comme aal1');
select is((select statut::text from public.commande where id = 'CMD-TEST-MFA'), 'Devis reçu',
  'la commande n est pas annulée sans MFA');

select is(pg_temp.essai('Admin', $$select public.s_acces('K', 'Jay', 'voir')$$, 'aal1'),
  '42501:MFA requise:aal2', 'Admin en aal1 : s_acces demande la MFA');
-- Lukasz holds S in voir only: the screen refusal comes before the MFA gate (review F6).
select is(pg_temp.essai('Lukasz', $$select public.s_acces('K', 'Jay', 'voir')$$, 'aal1'),
  '42501:Non autorisé sur l''écran S:', 'Lukasz en aal1 sans S modifier : refus d écran, pas de MFA');
select is((select niveau::text from public.acces where ecran = 'K' and role = 'Jay'), 'rien',
  'la matrice n a pas bougé sans MFA');

-- With aal2 the gate opens and the RPC's own rules take over.
select is(pg_temp.essai('Admin', $$select public.s_acces('K', 'Jay', 'voir')$$, 'aal2'),
  'ok', 'Admin en aal2 : s_acces passe');
select is((select niveau::text from public.acces where ecran = 'K' and role = 'Jay'), 'voir',
  'la matrice a changé en aal2');
select is(pg_temp.essai('Lukasz', $$select public.s_acces('K', 'Jay', 'rien')$$, 'aal2'),
  '42501:Non autorisé sur l''écran S:', 'Lukasz en aal2 : S reste réservé à qui le modifie');
select is(pg_temp.essai('Lukasz', $$select public.c_annuler('CMD-TEST-MFA')$$, 'aal2'),
  'ok', 'Lukasz en aal2 : c_annuler passe');
select is((select statut::text from public.commande where id = 'CMD-TEST-MFA'), 'Annulée',
  'la commande est annulée en aal2');

-- Review F6. The permission check comes first: a role without the screen keeps its usual
-- refusal and is never sent to MFA.
select is(pg_temp.essai(r.role, $$select public.c_annuler('CMD-2026-013')$$, 'aal1'),
  '42501:Réservé à Lukasz:', format('%s sans B et C : refus d écran avant la MFA sur c_annuler', r.role))
  from (values ('Karol'), ('LUMECAV'), ('Gauthier'), ('Jay')) r(role);
select is(pg_temp.essai(r.role, $$select public.s_acces('K', 'Jay', 'voir')$$, 'aal1'),
  '42501:Non autorisé sur l''écran S:', format('%s sans S : refus d écran avant la MFA sur s_acces', r.role))
  from (values ('Karol'), ('LUMECAV'), ('Gauthier'), ('Jay')) r(role);

-- The gate is on the operation, not on the role name: Karol granted S, B and C modifier
-- through the matrix still needs aal2.
update public.acces set niveau = 'modifier' where role = 'Karol' and ecran in ('S', 'B', 'C');
insert into public.commande (id, date_creation, statut, cree_par, mode)
values ('CMD-TEST-MFA-2', current_date, 'Devis reçu', 'Lukasz', 'Devis');
select is(pg_temp.essai('Karol', $$select public.s_acces('K', 'Jay', 'rien')$$, 'aal1'),
  '42501:MFA requise:aal2', 'Karol avec S en aal1 : s_acces demande la MFA');
select is(pg_temp.essai('Karol', $$select public.c_annuler('CMD-TEST-MFA-2')$$, 'aal1'),
  '42501:MFA requise:aal2', 'Karol avec B et C en aal1 : c_annuler demande la MFA');
select is(pg_temp.essai('Karol', $$select public.c_annuler('CMD-TEST-MFA-2')$$, null),
  '42501:MFA requise:aal2', 'Karol sans claim aal : traité comme aal1');
select is(pg_temp.essai('Karol', $$select public.s_acces('K', 'Jay', 'rien')$$, 'aal2'),
  'ok', 'Karol avec S en aal2 : s_acces passe');
select is(pg_temp.essai('Karol', $$select public.c_annuler('CMD-TEST-MFA-2')$$, 'aal2'),
  'ok', 'Karol avec B et C en aal2 : c_annuler passe');

-- The helper itself.
select is((select prosecdef from pg_proc where oid = 'app.exiger_aal2()'::regprocedure), true,
  'app.exiger_aal2 est SECURITY DEFINER');
select ok((select proconfig::text like '%search_path=%' from pg_proc where oid = 'app.exiger_aal2()'::regprocedure),
  'app.exiger_aal2 a un search_path fixé');
select is(has_function_privilege('authenticated', 'app.exiger_aal2()', 'execute'), false,
  'authenticated n appelle pas app.exiger_aal2 directement');

select * from finish();
rollback;
