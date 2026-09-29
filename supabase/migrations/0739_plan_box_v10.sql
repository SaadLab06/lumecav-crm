-- 0739_plan_box_v10.sql
-- Wave 14, P3-2: the box plan (spec step 111) records what the screen shows, on the v10
-- "à ramener" rule, so the printed sheet and the Plan tab can never disagree.
--
-- Before this file, public.l_plan_box_impl (0501 body, wrapped by 0702 for the action_log)
-- took its "à ramener" list from app.rupture_estimee_risque, the v2-58 risk rule, which is
-- false for every variety without sales (0726: no vitesse, no risque). The Plan tab shows
-- v_stock.a_ramener instead, the v10 rule "un sachet plein ou moins au local et des sachets
-- au box" (0729: nb_local <= 1 and nb_box > 0). So the recorded plan contradicted the
-- screen, and with only "à ramener" rows the enabled button raised "Rien à déposer ni à
-- ramener". The twice-weekly job app.job_a_ramener (column 107, v10 "Liste, Slack deux
-- fois par semaine") had the same v2-58 rule and is aligned here too.
--
-- depots: the ids of the bags at the box that no plan covers yet (not special, plan_id
-- null: the seed's 'seed' and the J0 import's 'J0' bags are already in place), sorted by
-- Réf. CBDOO then id, since LU-06 (the box map) gives no slot order yet.
-- retraits: one object per variety of v_stock where a_ramener, with the counts the sheet
-- prints and the variety's local slot: {ref_cbdoo, nb_box, nb_local, emplacement}.
-- Everything else is the 0501 body unchanged: the L guard, the plan_box row, the plan_id
-- stamp, the Journal row. Same signature, so the 0702 wrapper, its action_log row and the
-- grants stay as they are.
--
-- Objects: public.l_plan_box_impl() and app.job_a_ramener() (both redefined). Re-runnable.

create or replace function public.l_plan_box_impl()
  returns uuid
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_depots  jsonb;
  v_retraits jsonb;
  v_id uuid;
begin
  if not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(s.id order by s.ref_cbdoo nulls last, s.id), '[]'::jsonb) into v_depots
    from public.sachet s
   where s.lieu = 'Au box' and s.special is null and s.plan_id is null;

  -- v_stock filters on the caller's Stock (L) access, which the guard above guarantees.
  select coalesce(jsonb_agg(jsonb_build_object(
           'ref_cbdoo', v.ref_cbdoo, 'nb_box', v.nb_box, 'nb_local', v.nb_local, 'emplacement', r.emplacement)
           order by v.ref_cbdoo), '[]'::jsonb) into v_retraits
    from public.v_stock v
    left join public.reference r on r.ref_cbdoo = v.ref_cbdoo
   where v.a_ramener;

  if jsonb_array_length(v_depots) = 0 and jsonb_array_length(v_retraits) = 0 then
    raise exception 'Rien à déposer ni à ramener' using errcode = '22023';
  end if;

  insert into public.plan_box (date, par, depots, retraits)
  values (app.aujourd_hui(), app.role(), v_depots, v_retraits)
  returning id into v_id;

  update public.sachet set plan_id = v_id::text
   where lieu = 'Au box' and id in (select jsonb_array_elements_text(v_depots));

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Stock', 'Plan du box imprimé', '',
          jsonb_array_length(v_depots) || ' sachet(s) à déposer, ' || jsonb_array_length(v_retraits) || ' référence(s) à ramener',
          '111');

  return v_id;
end;
$$;

revoke all on function public.l_plan_box_impl() from public, anon, authenticated;

-- Column 107, Monday and Thursday: the "À ramener du box" list, now the same rows as the
-- Plan tab and the box plan (v_stock.a_ramener). Body of 0729 with only the selection and
-- the line text changed; the J0 gate, the day test, the reference stamp, the task and the
-- notification row are unchanged.
-- The rule is computed from the bags, not read from v_stock: v_stock hides every row from a
-- caller without Stock (L), and the job runs either from cron (no JWT) or from jour_suivant
-- on the simulated clock (0732), with the JWT of whoever clicked, Jay included (no L). Same
-- counts as v_stock (non-special bags, by Réf. CBDOO: nb_local <= 1 and nb_box > 0), and the
-- rupture date from app.rupture_ref, which v_stock's rupture_estimee_le equals for a bagged
-- variety (10_plan_box_test.sql pins both).
create or replace function app.job_a_ramener()
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_jour integer := extract(dow from app.aujourd_hui())::integer; -- 0=dimanche ... 4=jeudi
  v_lignes text[];
  v_ref record;
begin
  -- 0729: the daily stock jobs start with the ledger (J0).
  if not app.stock_demarre() then
    return;
  end if;
  if v_jour <> 1 and v_jour <> 4 then return; end if; -- JOURS_BOX: lundi et jeudi

  v_lignes := array[]::text[];
  for v_ref in
    select s.ref_cbdoo,
           count(*) filter (where s.lieu = 'En stock local')::integer as nb_local,
           count(*) filter (where s.lieu = 'Au box')::integer as nb_box,
           coalesce(sum(s.poids_g) filter (where s.lieu = 'En stock local'), 0)::integer as local_g,
           coalesce(sum(s.poids_g) filter (where s.lieu = 'Au box'), 0)::integer as box_g,
           (select r.date_rupture from app.rupture_ref(s.ref_cbdoo, app.aujourd_hui()) r) as rupture_estimee_le
      from public.sachet s
     where s.special is null and s.ref_cbdoo is not null
     group by s.ref_cbdoo
    having count(*) filter (where s.lieu = 'En stock local') <= 1
       and count(*) filter (where s.lieu = 'Au box') > 0
     order by s.ref_cbdoo
  loop
    v_lignes := v_lignes || (v_ref.ref_cbdoo || ' : local ' || v_ref.nb_local || ' sachet(s), ' || v_ref.local_g
      || ' g, box ' || v_ref.nb_box || ' sachet(s), ' || v_ref.box_g || ' g'
      || coalesce(', rupture estimée ' || v_ref.rupture_estimee_le::text, ''));
    update public.reference set relance_ramener_le = app.aujourd_hui() where ref_cbdoo = v_ref.ref_cbdoo;
  end loop;

  if array_length(v_lignes, 1) is null then return; end if;

  insert into public.tache (pour, titre, type, lien, date, heure)
  values ('Lukasz', 'À ramener du box', 'ramener', jsonb_build_object('screen', 'L'), app.aujourd_hui(), (clock_timestamp())::time)
  on conflict do nothing;

  insert into public.notification (col, canal, mention, titre, lignes, pour, driver, tache_titre, tache_type)
  values ('107', '#stock', array['@Lukasz'], 'À ramener du box', v_lignes, 'Lukasz', 'log', 'À ramener du box', 'ramener');
end;
$$;

revoke execute on function app.job_a_ramener() from public, anon, authenticated;
grant execute on function app.job_a_ramener() to service_role;
