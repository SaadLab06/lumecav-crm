-- 0746_renommer_variete.sql
-- Saad, 2026-10-19 (Lukasz's requests: "Watermelon haze -> Tangerine Dream", "Lokal ->
-- Cannadiesel"): the variety page can rename a variety and change a batch.
--
-- The Réf. CBDOO is a plain text key copied into every table that names a variety (no
-- foreign key), so a rename rewrites it everywhere: every public table with a ref_cbdoo
-- column, found at run time so a table added later is covered too, plus tache.ref. A batch
-- change rewrites every public table that has both ref_cbdoo and batch, for that variety.
-- The journal and action_log keep the old name: they are history.
--
-- The ledger stays append-only for everything else. The trigger lets an UPDATE through only
-- when the transaction set app.renommer = 'on' (only l_renommer_variete does) and the row
-- differs from the old one by ref_cbdoo alone: grams, dates and types cannot move.
--
-- Labels: the QR holds the bag ID alone, so it does not change. The printed name and batch
-- do; the variety page reprints its bags' labels.
-- Never an em dash.

create or replace function app.mouvement_append_only()
  returns trigger
  language plpgsql
  set search_path = pg_catalog
as $$
begin
  if coalesce(current_setting('app.purge', true), '') = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'UPDATE'
     and coalesce(current_setting('app.renommer', true), '') = 'on'
     and (to_jsonb(new) - 'ref_cbdoo') = (to_jsonb(old) - 'ref_cbdoo') then
    return new;
  end if;
  raise exception 'Mouvements : une ligne ne se modifie pas et ne s''efface pas, corrigez par une ligne inverse'
    using errcode = '55000';
end;
$$;

create or replace function public.l_renommer_variete(p_ref text, p_nouveau text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref    text := nullif(btrim(p_ref), '');
  v_nouv   text := nullif(regexp_replace(btrim(coalesce(p_nouveau, '')), '\s+', ' ', 'g'), '');
  v_auteur public.acteur := coalesce(app.role()::text::public.acteur, 'Automatique');
  v_t      record;
  v_existe boolean;
begin
  if not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;
  if v_ref is null or v_nouv is null then
    raise exception 'Ancien et nouveau nom obligatoires' using errcode = '22023';
  end if;
  if v_nouv = v_ref then
    raise exception 'Le nouveau nom est le même' using errcode = '22023';
  end if;
  -- The forme (big bud, small bud, trim) is read from the name (app.forme_produit).
  if app.forme_produit(v_nouv) <> app.forme_produit(v_ref) then
    raise exception 'Le nouveau nom change la forme (%, %) : refusé', app.forme_produit(v_ref), app.forme_produit(v_nouv)
      using errcode = '22023';
  end if;

  -- One variety at a time: a second rename of the same name waits here.
  perform pg_advisory_xact_lock(hashtext('renommer:' || v_ref));
  perform pg_advisory_xact_lock(hashtext('renommer:' || v_nouv));

  -- Two varieties under one name would add up their stock: refuse any name already used,
  -- case aside.
  select exists (select 1 from public.reference where lower(ref_cbdoo) = lower(v_nouv) and ref_cbdoo <> v_ref)
      or exists (select 1 from public.sachet    where lower(ref_cbdoo) = lower(v_nouv) and ref_cbdoo <> v_ref)
      or exists (select 1 from public.mouvement where lower(ref_cbdoo) = lower(v_nouv) and ref_cbdoo <> v_ref)
    into v_existe;
  if v_existe then
    raise exception 'Le nom % est déjà pris par une autre variété', v_nouv using errcode = '23505';
  end if;
  if not exists (select 1 from public.sachet where ref_cbdoo = v_ref)
     and not exists (select 1 from public.mouvement where ref_cbdoo = v_ref)
     and not exists (select 1 from public.reference where ref_cbdoo = v_ref) then
    raise exception 'Variété % inconnue', v_ref using errcode = '22023';
  end if;

  perform set_config('app.renommer', 'on', true);
  for v_t in
    select c.table_name
      from information_schema.columns c
      join information_schema.tables t
        on t.table_schema = c.table_schema and t.table_name = c.table_name
     where c.table_schema = 'public' and c.column_name = 'ref_cbdoo' and t.table_type = 'BASE TABLE'
     -- The ledger first: ligne's trigger (ligne_stock_reception) then finds its Réception
     -- already under the new name and writes nothing.
     order by c.table_name <> 'mouvement', c.table_name
  loop
    execute format('update public.%I set ref_cbdoo = $1 where ref_cbdoo = $2', v_t.table_name)
      using v_nouv, v_ref;
  end loop;
  update public.tache set ref = v_nouv where ref = v_ref;
  update public.reference set version = version + 1 where ref_cbdoo = v_nouv;
  perform set_config('app.renommer', 'off', true);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (v_auteur, app.aujourd_hui(), (clock_timestamp())::time, 'Stock ' || v_nouv, 'Nom de la variété',
          v_ref, v_nouv, '100');
  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'l_renommer_variete', 'reference', v_nouv,
          'renommée partout, renommez-la à nouveau pour revenir');
end;
$$;

revoke all on function public.l_renommer_variete(text, text) from public, anon;
grant execute on function public.l_renommer_variete(text, text) to authenticated;

create or replace function public.l_changer_batch(p_ref text, p_ancien text, p_nouveau text)
  returns integer
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref    text := nullif(btrim(p_ref), '');
  v_anc    text := nullif(btrim(p_ancien), '');
  v_nouv   text := nullif(btrim(p_nouveau), '');
  v_auteur public.acteur := coalesce(app.role()::text::public.acteur, 'Automatique');
  v_t      record;
  v_n      integer;
begin
  if not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;
  if v_ref is null or v_anc is null or v_nouv is null then
    raise exception 'Variété, ancien et nouveau batch obligatoires' using errcode = '22023';
  end if;
  if v_nouv = v_anc then
    raise exception 'Le nouveau batch est le même' using errcode = '22023';
  end if;

  select count(*) into v_n from public.sachet where ref_cbdoo = v_ref and batch = v_anc;
  if v_n = 0 then
    raise exception 'Aucun sachet % au batch %', v_ref, v_anc using errcode = '22023';
  end if;

  for v_t in
    select c.table_name
      from information_schema.columns c
      join information_schema.tables t
        on t.table_schema = c.table_schema and t.table_name = c.table_name
     where c.table_schema = 'public' and c.column_name = 'batch' and t.table_type = 'BASE TABLE'
       and exists (select 1 from information_schema.columns r
                    where r.table_schema = 'public' and r.table_name = c.table_name and r.column_name = 'ref_cbdoo')
  loop
    execute format('update public.%I set batch = $1 where ref_cbdoo = $2 and batch = $3', v_t.table_name)
      using v_nouv, v_ref, v_anc;
  end loop;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (v_auteur, app.aujourd_hui(), (clock_timestamp())::time, 'Stock ' || v_ref, 'Batch',
          v_anc, v_nouv || ' · ' || v_n || ' sachet(s)', '100');
  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'l_changer_batch', 'reference', v_ref,
          'batch changé partout, changez-le à nouveau pour revenir');
  return v_n;
end;
$$;

revoke all on function public.l_changer_batch(text, text, text) from public, anon;
grant execute on function public.l_changer_batch(text, text, text) to authenticated;
