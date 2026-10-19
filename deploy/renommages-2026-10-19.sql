-- deploy/renommages-2026-10-19.sql
-- Lukasz, 2026-10-19 (WhatsApp, 11:47 and 11:48): "Watermelon haze -> Tangerine Dream",
-- "Lokal -> Cannadiesel". Done through public.l_renommer_variete (0746) as Admin, so the
-- Journal records it. Rehearsed first, rolled back: deploy/rehearsal-0746.out.
--   ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 "docker exec -i supabase-db psql -U postgres -P pager=off -v ON_ERROR_STOP=1" < deploy/renommages-2026-10-19.sql > deploy/renommages-2026-10-19.out 2>&1
-- Ends with the non-empty bags of both varieties, which need a new label (same QR).

begin;

create function pg_temp.comme_admin(p_sql text) returns void language plpgsql as $$
declare v_id uuid;
begin
  select id into strict v_id from public.profil where role::text = 'Admin';
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_id, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  perform set_config('role', 'authenticated', true);
  execute 'select ' || p_sql;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

select pg_temp.comme_admin($$public.l_renommer_variete('Watermelon Haze', 'Tangerine Dream')$$);
select pg_temp.comme_admin($$public.l_renommer_variete('Lokal', 'Cannadiesel')$$);

do $$ begin
  if exists (select 1 from public.sachet where ref_cbdoo in ('Watermelon Haze', 'Lokal'))
     or exists (select 1 from public.mouvement where ref_cbdoo in ('Watermelon Haze', 'Lokal')) then
    raise exception 'FAIL des lignes portent encore un ancien nom';
  end if;
end $$;

commit;

select ref_cbdoo, batch, count(*) as sachets, sum(poids_g) as grammes
  from public.sachet where ref_cbdoo in ('Tangerine Dream', 'Cannadiesel') and lieu <> 'Vide'
 group by 1, 2 order by 1, 2;
select 'IDS ' || ref_cbdoo || ' ' || string_agg(id, ',' order by id)
  from public.sachet where ref_cbdoo in ('Tangerine Dream', 'Cannadiesel') and lieu <> 'Vide' and special is null
 group by ref_cbdoo;
select quand, heure, qui, objet, quoi, ancienne, nouvelle from public.journal
 where quoi = 'Nom de la variété' order by quand desc, heure desc limit 2;
