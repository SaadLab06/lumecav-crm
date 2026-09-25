-- supabase/tests/02_anon_test.sql
-- L-1 and L-2 (migrations 0716, 0717): anon reads nothing, executes nothing.
--
-- pg_temp.valeur(role, sql) runs a one-value query as that role and returns the value as
-- text, or 'ERR:<sqlstate>:<message>'.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

create function pg_temp.valeur(p_role text, p_sql text, p_aal text default 'aal1')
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
    v_res := 'ERR:' || sqlstate || ':' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v_res;
end $$;

select no_plan();

-- Every table and view in public: denied, or at worst zero rows.
select ok(
         pg_temp.valeur('anon', format('select count(*)::text from public.%I', c.relname))
           ~ '^(0|ERR:42501:)',
         format('anon ne lit rien dans %s', c.relname))
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p');

-- And by privilege, not only by RLS (L-2).
select is(
         pg_temp.valeur('anon', format('select count(*)::text from public.%I', c.relname)) like 'ERR:42501:%',
         true,
         format('anon n a aucun privilège sur %s', c.relname))
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p');

-- The audit's L-1 probe: app.jl as anon wrote a Journal row. Schema app is now closed.
select alike(
  pg_temp.valeur('anon', $$select app.jl('x', 'x', 'x', 'x', '0', current_date)::text$$),
  'ERR:42501:%', 'anon ne peut pas appeler app.jl');
select alike(
  pg_temp.valeur('anon', $$select app.notifier('0', '#x', array['@x'], 'x', array['x'], 'Karol',
    null, 'x', 'x', null, null, null, null, null, current_date)::text$$),
  'ERR:42501:%', 'anon ne peut pas appeler app.notifier');
select alike(pg_temp.valeur('anon', $$select app.role()::text$$), 'ERR:42501:%',
  'anon ne peut pas appeler app.role');
select alike(pg_temp.valeur('anon', $$select app.peut_voir('A')::text$$), 'ERR:42501:%',
  'anon ne peut pas appeler app.peut_voir');
select alike(pg_temp.valeur('anon', $$select app.next_cmd_id(current_date)::text$$), 'ERR:42501:%',
  'anon ne peut pas appeler app.next_cmd_id');
select is((select count(*)::int from public.journal where objet = 'x'), 0,
  'aucune ligne de Journal écrite par anon');

-- Public RPCs.
select alike(pg_temp.valeur('anon', $$select public.c_annuler('CMD-0000-000')::text$$), 'ERR:42501:%',
  'anon ne peut pas appeler c_annuler');
select alike(pg_temp.valeur('anon', $$select public.s_acces('K', 'Jay', 'voir')::text$$), 'ERR:42501:%',
  'anon ne peut pas appeler s_acces');
select alike(pg_temp.valeur('anon', $$select public.retour()::text$$), 'ERR:42501:%',
  'anon ne peut pas appeler retour');
select alike(pg_temp.valeur('anon', $$select public.aujourd_hui()::text$$), 'ERR:42501:%',
  'anon ne peut pas appeler aujourd_hui');
select alike(pg_temp.valeur('anon', $$select public.peut_voir_ecran('U')::text$$), 'ERR:42501:%',
  'anon ne peut pas appeler peut_voir_ecran');

-- Catalog: no function in public or app executable by anon, no anon grant anywhere.
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app') and has_function_privilege('anon', p.oid, 'execute')),
  0, 'aucune fonction de public ou app exécutable par anon');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')),
  0, 'aucune fonction SECURITY DEFINER de app exécutable par anon');
select is(has_schema_privilege('anon', 'app', 'usage'), false, 'anon n a pas USAGE sur app');
select is(
  (select count(*)::int from information_schema.role_table_grants
    where table_schema = 'public' and grantee = 'anon'),
  0, 'aucun privilège de table accordé à anon dans public');
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'S'
      and (has_sequence_privilege('anon', c.oid, 'usage') or has_sequence_privilege('anon', c.oid, 'select'))),
  0, 'aucune séquence de public utilisable par anon');
select is(
  (select count(*)::int from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace
    where n.nspname = 'public' and pg_get_userbyid(d.defaclrole) = 'postgres'
      and exists (select 1 from aclexplode(d.defaclacl) a where a.grantee = 'anon'::regrole)),
  0, 'les privilèges par défaut de postgres dans public ne donnent rien à anon');

select * from finish();
rollback;
