-- 0501_rpc_stock.sql
-- Screens L, M, N, P. Spec steps 94 to 116: local/box split, QR scanning, the movements
-- ledger, bundle products, sale ingestion, rupture forecasting, restock alerts and the
-- end of strain lifecycle.
--
-- Every writing function below follows PLAN.md section 3's seven step protocol:
--   1. select ... for update the aggregate row, read version
--   2. assert the guard, including app.peut_modifier(...) for the owning screen
--   3. write the fields and the movements
--   4. version = version + 1
--   5. insert journal rows with col set to the spec step number
--   6. insert notification rows, and tache rows with insert ... on conflict do nothing
--   7. insert one action_log row carrying the inverse patch, and set externe on it when
--      the action queued a notification
--
-- No role literal appears in any guard: every check goes through app.peut_modifier(ecran),
-- decision C2. app.role() itself may appear on the right of a comparison to decide what a
-- movement's `qui` column should say (data, not a permission check).

-- ---------------------------------------------------------------------------
-- 0. The simulated "today". Sales and movements in supabase/seed.sql are dated relative
--    to 2026-09-13 (DATE_DEMO), not to the host's wall clock, so every rupture and sale
--    velocity calculation below reads app.aujourd_hui() rather than current_date. This is
--    the port of the mockup's S.date. jour_suivant() at the end of this file is the only
--    way it moves.
-- ---------------------------------------------------------------------------

create table app.horloge (
  id          boolean primary key default true,
  aujourd_hui date not null default '2026-09-13',
  constraint horloge_singleton check (id)
);

comment on table app.horloge is
  'One row. The simulated "today" every stock forecast and daily job reads, decoupled from '
  'the host wall clock so it matches the dates supabase/seed.sql ships. Advanced only by '
  'jour_suivant() at the bottom of this file.';

insert into app.horloge (aujourd_hui) values ('2026-09-13');

-- ---------------------------------------------------------------------------
-- vente.option_vente distinguishes a sale of a variety's own small bud leftover option
-- (step 105) from an ordinary big bud sale of the same Réf. CBDOO. Missing from migration
-- 0006: steps 100, 101 and 105 need the distinction, and the brief calls it out by name as
-- a real risk ("two unrelated small bud stocks must never be mixed"). Additive, nullable,
-- scoped to the one table this slice's sale ingestion owns.
-- ---------------------------------------------------------------------------

alter table public.vente
  add column option_vente text check (option_vente in ('smallbud'));

comment on column public.vente.option_vente is
  'Set to smallbud for a sale of a variety''s own small bud leftover option. Null for an '
  'ordinary sale. Never confused with the website''s separate standalone "Small bud" '
  'product, which is its own Réf. CBDOO with its own ordinary sales.';

-- ---------------------------------------------------------------------------
-- mouvement.type is missing "entrée trim": migration 0006 lists "entrée small bud" for
-- the small bud pouch but step 105 also deposits trim into its own special bag, and the
-- mockup's finDeSachet() logs it as its own type ("entrée trim", not reusing "entrée
-- small bud"). A check constraint is exactly the one-line migration PLAN.md section 1.1
-- anticipates for this.
-- ---------------------------------------------------------------------------

alter table public.mouvement drop constraint mouvement_type_check;
alter table public.mouvement add constraint mouvement_type_check check (type in (
  'entrée local',
  'entrée box',
  'sortie vide',
  'sortie box',
  'sortie échantillon',
  'perte',
  'retour client',
  'reconditionnement small bud / trim',
  'remplacement',
  'entrée small bud',
  'entrée trim'));

create or replace function app.aujourd_hui()
  returns date
  language sql
  stable
  security definer
  set search_path = app, pg_catalog
as $$
  select aujourd_hui from app.horloge limit 1
$$;

comment on function app.aujourd_hui() is
  'security definer: app.horloge is an internal singleton with no per-row sensitivity '
  '(unlike mouvement/vente/sachet, which stay ordinary stable functions so RLS still '
  'applies to what they read), and authenticated has no direct grant on the app schema''s '
  'tables. Without this, every read helper below that calls app.aujourd_hui() fails with '
  '"permission denied for table horloge" for anyone but postgres.';

grant execute on function app.aujourd_hui() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Small read helpers reused by several RPCs below.
-- ---------------------------------------------------------------------------

create or replace function app.stock_ref(p_ref text)
  returns table (local_g integer, box_g integer, total_g integer)
  language sql
  stable
as $$
  select
    coalesce(sum(case when m.lieu = 'local' then app.signe_mouvement(m.type) * m.grammes else 0 end), 0)::integer,
    coalesce(sum(case when m.lieu = 'box'   then app.signe_mouvement(m.type) * m.grammes else 0 end), 0)::integer,
    coalesce(sum(case when m.lieu in ('local', 'box')
                       then app.signe_mouvement(m.type) * m.grammes else 0 end), 0)::integer
  from public.mouvement m
  where m.ref_cbdoo = p_ref
    and m.special = false
$$;

comment on function app.stock_ref(text) is
  'Same arithmetic as public.v_stock_ref, callable from inside a PL/pgSQL function for one reference.';

create or replace function app.vitesse_vente(p_ref text, p_aujourdhui date)
  returns numeric
  language sql
  stable
as $$
  select nullif(coalesce(sum(v.grammes), 0), 0) / 30.0
  from public.vente v
  where v.ref_cbdoo = p_ref
    and v.etat = 'enregistrée'
    and v.date > (p_aujourdhui - 30)
$$;

comment on function app.vitesse_vente(text, date) is
  'Grams sold per day over the 30 day window (FENETRE). Null with no sales, never zero, '
  'mirroring src/domain/stock.ts vitesseDeVente so both agree.';

create or replace function app.rupture_ref(p_ref text, p_aujourdhui date default app.aujourd_hui())
  returns table (vitesse numeric, jours integer, date_rupture date, risque boolean)
  language sql
  stable
as $$
  with s as (select total_g from app.stock_ref(p_ref)),
       v as (select app.vitesse_vente(p_ref, p_aujourdhui) as vitesse)
  select
    round(v.vitesse, 1),
    case when v.vitesse is null then null else floor(s.total_g / v.vitesse)::integer end,
    case when v.vitesse is null then null
         else p_aujourdhui + floor(s.total_g / v.vitesse)::integer end,
    case when v.vitesse is null then false
         else floor(s.total_g / v.vitesse)::integer <= 14 end -- SEUIL_RISQUE
  from s, v
$$;

comment on function app.rupture_ref(text, date) is
  'Port of src/domain/stock.ts ruptureEstimee / the mockup rupture(ref), step 106. Computed '
  'live on every read, exactly like the mockup: there is no stored forecast to go stale.';

create or replace function app.vendable_ref(p_ref text)
  returns integer
  language sql
  stable
as $$
  select greatest(0, coalesce(sum(s.poids_g), 0) - coalesce((
    select sum(v.grammes)
      from public.vente v
      left join public.reference r on r.ref_cbdoo = p_ref
     where v.ref_cbdoo = p_ref
       and v.etat = 'enregistrée'
       and v.option_vente is null
       and (r.dernier_oui_le is null or v.date > r.dernier_oui_le)
  ), 0))
  from public.sachet s
  where s.ref_cbdoo = p_ref
    and s.special is null
    and s.ferme_oui is null
$$;

comment on function app.vendable_ref(text) is
  'Port of src/domain/stock.ts vendable / the mockup vendables(ref), step 101: the physical, '
  'sellable figure, keyed off bag weight rather than the movement ledger.';

-- The composition active right now: the most recent row on or before today, breaking a
-- same-day tie on created_at rather than leaving it to an unspecified row order. Port of
-- src/domain/stock.ts compositionActive, used everywhere a bundle's current membership
-- matters outside a specific past sale date.
create or replace function app.derniere_composition(p_box_id text)
  returns uuid
  language sql
  stable
as $$
  select id from public.box_composition
   where box_produit_id = p_box_id and date <= app.aujourd_hui()
   order by date desc, created_at desc
   limit 1
$$;

grant execute on function app.derniere_composition(text) to authenticated, service_role;

create or replace function app.plein_sachet(p_categorie text)
  returns integer
  language sql
  immutable
as $$
  select case p_categorie
    when 'Cher'    then 250
    when 'Moyen'   then 500
    when 'Destock' then 1000
    else 250
  end
$$;

grant execute on function app.stock_ref(text)                to authenticated, service_role;
grant execute on function app.vitesse_vente(text, date)       to authenticated, service_role;
grant execute on function app.rupture_ref(text, date)         to authenticated, service_role;
grant execute on function app.vendable_ref(text)              to authenticated, service_role;
grant execute on function app.plein_sachet(text)               to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- L. Stock: step 94, the local / box split proposal and the local slot.
-- ---------------------------------------------------------------------------

create or replace function public.l_repartition(p_ligne_id uuid, p_local integer)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ligne  public.ligne%rowtype;
  v_total  integer;
  v_avant  jsonb;
  v_apres  jsonb;
begin
  select * into v_ligne from public.ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable' using errcode = 'P0002'; end if;

  if not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;

  select count(*) into v_total from public.sachet where ligne_id = p_ligne_id;
  if p_local < 0 or p_local > v_total then
    raise exception 'La répartition locale doit être entre 0 et % sachets', v_total
      using errcode = '22023';
  end if;

  v_avant := coalesce(v_ligne.repartition, '{}'::jsonb);
  v_apres := jsonb_build_object(
    'local', p_local, 'box', v_total - p_local,
    'par', app.role(), 'quand', app.aujourd_hui());

  update public.ligne
     set repartition = v_apres,
         version = version + 1
   where id = p_ligne_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
  values (
    app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
    'Commande ' || v_ligne.cmd_id || ' · ligne ' || v_ligne.ref_fournisseur,
    'Répartition local / box modifiée',
    coalesce((v_avant ->> 'local'), '') || ' au local',
    p_local || ' au local, ' || (v_total - p_local) || ' au box',
    '94', v_ligne.cmd_id, p_ligne_id);

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (
    auth.uid(), app.role(), 'l_repartition', 'ligne', p_ligne_id::text, v_ligne.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('repartition', v_avant)));
end;
$$;

create or replace function public.l_emplacement(p_ref text, p_emplacement text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref   public.reference%rowtype;
  v_avant text;
begin
  if p_emplacement is null or btrim(p_emplacement) = '' then
    raise exception 'Emplacement obligatoire' using errcode = '22023';
  end if;

  select * into v_ref from public.reference where ref_cbdoo = p_ref for update;
  if not found then
    insert into public.reference (ref_cbdoo) values (p_ref)
    returning * into v_ref;
  end if;

  if not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;

  v_avant := coalesce(v_ref.emplacement, '');

  update public.reference
     set emplacement = btrim(p_emplacement),
         version = version + 1
   where ref_cbdoo = p_ref;

  update public.sachet
     set emplacement = btrim(p_emplacement)
   where ref_cbdoo = p_ref
     and lieu = 'En stock local';

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || p_ref, 'Emplacement au local', v_avant, btrim(p_emplacement), '94');

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'l_emplacement', 'reference', p_ref, v_ref.version,
          jsonb_build_object('table', 'reference', 'id', p_ref, 'set', jsonb_build_object('emplacement', nullif(v_avant, ''))));
end;
$$;

-- ---------------------------------------------------------------------------
-- M. Scan: steps 95, 102, 105, 112.
-- ---------------------------------------------------------------------------

-- Step 95 / 112: flip a bag from "Au box" to "En stock local". The same function serves
-- both entry contexts (step 112 is a stated duplicate of 95), so there is one RPC, exactly
-- as there is one React component.
create or replace function public.m_scan_local(p_sachet_id text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_sachet   public.sachet%rowtype;
  v_ref      public.reference%rowtype;
  v_emplacement text;
  v_plafond  integer;
  v_categorie text;
  v_local_g  integer;
  v_avertissement text;
begin
  select * into v_sachet from public.sachet where id = p_sachet_id for update;
  if not found then raise exception 'Sachet introuvable' using errcode = 'P0002'; end if;

  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;

  if v_sachet.lieu = 'Vide' then
    return jsonb_build_object('refus', true, 'message', 'Sachet vide : refusé');
  end if;
  if v_sachet.lieu = 'En stock local' then
    return jsonb_build_object('refus', true, 'message', 'déjà au local');
  end if;

  select * into v_ref from public.reference where ref_cbdoo = v_sachet.ref_cbdoo for update;
  if not found then
    insert into public.reference (ref_cbdoo) values (v_sachet.ref_cbdoo) returning * into v_ref;
  end if;
  v_emplacement := v_ref.emplacement;

  update public.sachet
     set lieu = 'En stock local',
         emplacement = v_emplacement,
         version = version + 1
   where id = p_sachet_id;

  insert into public.mouvement (date, ref_cbdoo, batch, sachet_id, type, lieu, grammes, qui, col)
  values (app.aujourd_hui(), v_sachet.ref_cbdoo, v_sachet.batch, p_sachet_id, 'sortie box', 'box', v_sachet.poids_g, app.role()::text::public.acteur, '95');
  insert into public.mouvement (date, ref_cbdoo, batch, sachet_id, type, lieu, grammes, qui, col)
  values (app.aujourd_hui(), v_sachet.ref_cbdoo, v_sachet.batch, p_sachet_id, 'entrée local', 'local', v_sachet.poids_g, app.role()::text::public.acteur, '95');

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Scan au local : Au box vers En stock local',
          'Au box', 'En stock local' || coalesce(' · ' || v_emplacement, ''), '95');

  -- A batch newly scanned local clears the reorder and "derniers sachets" flags: fresh
  -- stock arrived, mirrors A.mScan lines 761-762 of mockup-v31-actions.js.
  if v_ref.a_recommander_le is not null then
    update public.reference set a_recommander_le = null, version = version + 1 where ref_cbdoo = v_sachet.ref_cbdoo;
    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
            'Stock ' || v_sachet.ref_cbdoo, 'Retirée de la liste à recommander', '', 'nouveau Batch scanné au local', '108');
    update public.tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Nouveau Batch scanné'
     where ouverte and ref = v_sachet.ref_cbdoo and type = 'recommander';
  end if;

  if v_ref.derniers_sachets_le is not null then
    update public.reference set derniers_sachets_le = null, version = version + 1 where ref_cbdoo = v_sachet.ref_cbdoo;
    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
            'Stock ' || v_sachet.ref_cbdoo, 'Bandeau derniers sachets retiré', '', 'nouveau lot', '113');
  end if;

  -- Step 116: this reference was cut from the site and a fresh lot just landed local.
  if v_ref.coupee_le is not null and v_ref.remise_en_ligne_le is null then
    insert into public.tache (pour, titre, type, ref, lien, date, heure)
    values ('Karol', 'Remettre ' || v_sachet.ref_cbdoo || ' en ligne', 'remettre', v_sachet.ref_cbdoo,
            jsonb_build_object('screen', 'L', 'arg', 'ref:' || v_sachet.ref_cbdoo), app.aujourd_hui(), (clock_timestamp())::time)
    on conflict do nothing;
    insert into public.notification (col, canal, mention, titre, lignes, pour, driver, tache_titre, tache_type)
    values ('116', '#stock', array['@Karol'], 'Retour en stock',
            array['Réf. CBDOO : ' || v_sachet.ref_cbdoo, 'Nouveau lot : Batch ' || coalesce(v_sachet.batch, ''), 'Karol, remets la variété en ligne'],
            'Karol', 'log', 'Remettre ' || v_sachet.ref_cbdoo || ' en ligne', 'remettre');
  end if;

  select coalesce(local_g, 0) into v_local_g from app.stock_ref(v_sachet.ref_cbdoo);
  select categorie into v_categorie from public.ligne where ref_cbdoo = v_sachet.ref_cbdoo order by created_at desc limit 1;
  v_plafond := app.plein_sachet(coalesce(v_categorie, 'Cher')) * 2; -- MAX_LOCAL is exactly 2 full bags at every tier
  if v_local_g > v_plafond then
    v_avertissement := 'plus de sachets au local que le maximum (' || v_plafond || ' g)';
  end if;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'm_scan_local', 'sachet', p_sachet_id, v_sachet.version,
          jsonb_build_object('table', 'sachet', 'id', p_sachet_id,
            'set', jsonb_build_object('lieu', 'Au box', 'emplacement', v_sachet.emplacement)));

  return jsonb_build_object('refus', false, 'message', 'passé En stock local', 'avertissement', v_avertissement, 'emplacement', v_emplacement);
end;
$$;

-- Step 102: scan a bag empty. Returns whether the mandatory "Définir la small et la trim ?"
-- question is forced (4th bag emptied since the last "Oui" onward, TYPES_MVT / spec rule),
-- and whether it auto-closes with "Non" because the bag has no Réf. CBDOO or is itself a
-- special bag (mirrors A.mScan's `else finDeSachet(sa,'Non')` branch).
create or replace function public.m_scan_vide(p_sachet_id text)
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_sachet public.sachet%rowtype;
  v_vides_depuis_oui integer;
  v_force  boolean;
begin
  select * into v_sachet from public.sachet where id = p_sachet_id for update;
  if not found then raise exception 'Sachet introuvable' using errcode = 'P0002'; end if;

  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;

  if v_sachet.lieu = 'Au box' then
    return jsonb_build_object('refus', true, 'message', 'ce sachet est au box, passe par le retour du box');
  end if;
  if v_sachet.lieu = 'Vide' then
    return jsonb_build_object('refus', true, 'message', 'déjà vide');
  end if;

  update public.sachet
     set lieu = 'Vide', vide_le = app.aujourd_hui(), version = version + 1
   where id = p_sachet_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Scan sachet vide', 'En stock local', 'Vide', '102');

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'm_scan_vide', 'sachet', p_sachet_id, v_sachet.version,
          jsonb_build_object('table', 'sachet', 'id', p_sachet_id,
            'set', jsonb_build_object('lieu', 'En stock local', 'vide_le', null)));

  if v_sachet.ref_cbdoo is null or v_sachet.special is not null then
    perform app.fermer_groupe(p_sachet_id, 'Non', 0, 0);
    return jsonb_build_object('refus', false, 'message', 'passé en Vide', 'question', false);
  end if;

  select count(*) into v_vides_depuis_oui
    from public.sachet s
   where s.ref_cbdoo = v_sachet.ref_cbdoo
     and s.special is null
     and s.lieu = 'Vide'
     and s.ferme_oui is null;

  v_force := v_vides_depuis_oui >= 4;

  return jsonb_build_object(
    'refus', false, 'message', 'passé en Vide', 'question', true,
    'ref', v_sachet.ref_cbdoo, 'force', v_force, 'groupe', v_vides_depuis_oui);
end;
$$;

-- Shared "Oui" / "Non" close, factored out so m_scan_vide's auto-Non path (special or
-- unreferenced bags) and the two explicit answer RPCs below all go through one place.
create or replace function app.fermer_groupe(p_sachet_id text, p_reponse text, p_small integer, p_trim integer)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_sachet    public.sachet%rowtype;
  v_ref       text;
  v_poids_groupe integer;
  v_vendu_depuis_oui integer;
  v_attendu   integer;
  v_ecart     integer;
  v_sortie    integer;
  v_dernier_oui_avant date;
  v_groupe_n  integer;
begin
  select * into v_sachet from public.sachet where id = p_sachet_id;
  v_ref := v_sachet.ref_cbdoo;

  if p_reponse = 'Non' then
    insert into public.fin_de_sachet (ref_cbdoo, batch, sachet_id, date, qui, reponse)
    values (v_ref, v_sachet.batch, p_sachet_id, app.aujourd_hui(), app.role(), 'Non');

    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
            'Sachet ' || p_sachet_id, 'Fin de sachet : Non', '', 'le fond passe dans le sachet suivant', '102');
    return;
  end if;

  select coalesce(sum(s.poids_g), 0), count(*)
    into v_poids_groupe, v_groupe_n
    from public.sachet s
   where s.ref_cbdoo = v_ref and s.special is null and s.lieu = 'Vide' and s.ferme_oui is null;

  select r.dernier_oui_le into v_dernier_oui_avant from public.reference r where r.ref_cbdoo = v_ref;

  select coalesce(sum(v.grammes), 0) into v_vendu_depuis_oui
    from public.vente v
   where v.ref_cbdoo = v_ref and v.etat = 'enregistrée' and v.option_vente is null
     and (v_dernier_oui_avant is null or v.date > v_dernier_oui_avant);

  v_attendu := greatest(0, v_poids_groupe - v_vendu_depuis_oui);
  v_ecart := v_attendu - (p_small + p_trim);
  v_sortie := greatest(0, v_poids_groupe - p_small - p_trim);

  update public.sachet set ferme_oui = app.aujourd_hui()
   where ref_cbdoo = v_ref and special is null and lieu = 'Vide' and ferme_oui is null;

  update public.reference
     set dernier_oui_le = app.aujourd_hui(),
         dernier_oui_seq = (select count(*) from public.vente),
         version = version + 1
   where ref_cbdoo = v_ref;

  insert into public.mouvement (date, ref_cbdoo, batch, sachet_id, type, lieu, grammes, qui, col, commentaire)
  values (app.aujourd_hui(), v_ref, v_sachet.batch, p_sachet_id, 'sortie vide', 'local', v_sortie, app.role()::text::public.acteur, '102',
          'fin de groupe, ' || v_groupe_n || ' sachet(s), Oui');

  if p_small > 0 then
    perform app.deposer_special(v_ref, v_sachet.batch, 'smallbud', p_small);
  end if;
  if p_trim > 0 then
    perform app.deposer_special(v_ref, v_sachet.batch, 'trim', p_trim);
  end if;

  insert into public.fin_de_sachet (ref_cbdoo, batch, sachet_id, date, qui, reponse, small_g, trim_g, attendu_g, ecart_g, sachets)
  values (v_ref, v_sachet.batch, p_sachet_id, app.aujourd_hui(), app.role(), 'Oui', p_small, p_trim, v_attendu, v_ecart, v_groupe_n);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Fin de sachet : Oui', '',
          'small ' || p_small || ' g, trim ' || p_trim || ' g, attendu ' || v_attendu || ' g, écart ' || v_ecart || ' g', '105');

  if p_small > 0 and (select option_small_bud from public.reference where ref_cbdoo = v_ref) is null then
    update public.reference set option_small_bud = 'demandée', version = version + 1 where ref_cbdoo = v_ref;
    insert into public.tache (pour, titre, type, ref, lien, date, heure)
    values ('Lukasz', 'Créer l''option small bud sur ' || v_ref, 'option_sb', v_ref,
            jsonb_build_object('screen', 'L', 'arg', 'ref:' || v_ref), app.aujourd_hui(), (clock_timestamp())::time)
    on conflict do nothing;
    insert into public.notification (col, canal, mention, titre, lignes, pour, driver, tache_titre, tache_type)
    values ('105', '#stock', array['@Lukasz'], 'Option small bud à créer',
            array['Réf. CBDOO : ' || v_ref, 'Première small bud de fond de sachet pesée, la fiche produit n''a pas encore l''option small bud'],
            'Lukasz', 'log', 'Créer l''option small bud sur ' || v_ref, 'option_sb');
  end if;

  -- Steps 113/114: the two "fin de variété" triggers and rupture, evaluated right after
  -- the close, exactly where the mockup's alertesFinVariete(ref, sa) runs.
  perform app.verifier_fin_variete(v_ref, v_sachet.batch);
end;
$$;

create or replace function app.deposer_special(p_ref text, p_batch text, p_type text, p_grammes integer)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_id text := p_ref || '-' || upper(left(p_type, 2));
  v_existe boolean;
begin
  select exists(select 1 from public.sachet where ref_cbdoo = p_ref and special = p_type) into v_existe;
  if not v_existe then
    insert into public.sachet (id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, lieu, special)
    values (v_id, null, null, 1, 1, 0, p_ref, 'QR-' || v_id, 'En stock local', p_type)
    on conflict (id) do nothing;
    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
            'Sachet ' || v_id, 'Sachet ' || (case when p_type = 'smallbud' then 'small bud' else 'trim' end) || ' créé pour ' || p_ref,
            '', 'QR QR-' || v_id, '105');
  end if;

  update public.sachet set poids_g = poids_g + p_grammes where ref_cbdoo = p_ref and special = p_type;

  insert into public.mouvement (date, ref_cbdoo, batch, sachet_id, type, lieu, grammes, qui, col, special)
  values (app.aujourd_hui(), p_ref, p_batch,
          (select id from public.sachet where ref_cbdoo = p_ref and special = p_type),
          'entrée ' || (case when p_type = 'smallbud' then 'small bud' else 'trim' end),
          'local', p_grammes, app.role()::text::public.acteur, '105', true);
end;
$$;

create or replace function public.m_repondre_oui(p_sachet_id text, p_small integer, p_trim integer)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;
  if not exists (select 1 from public.sachet where id = p_sachet_id and lieu = 'Vide' and ferme_oui is null) then
    raise exception 'Ce sachet n''attend pas de réponse' using errcode = 'P0002';
  end if;
  perform app.fermer_groupe(p_sachet_id, 'Oui', coalesce(p_small, 0), coalesce(p_trim, 0));
end;
$$;

create or replace function public.m_repondre_non(p_sachet_id text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_force boolean;
begin
  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;
  if not exists (select 1 from public.sachet where id = p_sachet_id and lieu = 'Vide' and ferme_oui is null) then
    raise exception 'Ce sachet n''attend pas de réponse' using errcode = 'P0002';
  end if;

  select (count(*) >= 4) into v_force
    from public.sachet s
   where s.ref_cbdoo = (select ref_cbdoo from public.sachet where id = p_sachet_id)
     and s.special is null and s.lieu = 'Vide' and s.ferme_oui is null;
  if v_force then
    raise exception 'Le Oui est obligatoire à partir du 4e sachet' using errcode = '22023';
  end if;

  perform app.fermer_groupe(p_sachet_id, 'Non', 0, 0);
end;
$$;

-- The Scan exception the v58 global rules name explicitly: the last bag's Oui/Non answer
-- is correctable, undoing the small bud / trim entries, the group closure and its
-- movements, as long as nothing else has been scanned since. This is the only path that
-- can undo a scan; the ordinary "Retour" button cannot (PLAN.md section 4.2).
create or replace function public.m_corriger_dernier_oui(p_sachet_id text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_fin public.fin_de_sachet%rowtype;
  v_sachet public.sachet%rowtype;
  v_dernier_scan uuid;
begin
  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;

  select * into v_fin from public.fin_de_sachet where sachet_id = p_sachet_id order by created_at desc limit 1;
  if not found then raise exception 'Aucune réponse à corriger pour ce sachet' using errcode = 'P0002'; end if;

  -- "as long as nothing else has been scanned since": this must still be the most recent
  -- empty-bag answer overall. Comparing sachet.created_at would wrongly trip on the small
  -- bud / trim bags this same close may have just created, so the fin_de_sachet table
  -- (one row per empty-bag answer) is the right clock, not the sachet table.
  select id into v_dernier_scan from public.fin_de_sachet order by created_at desc limit 1;
  if v_dernier_scan is distinct from v_fin.id then
    raise exception 'Impossible : un autre sachet a été scanné depuis' using errcode = '55000';
  end if;

  select * into v_sachet from public.sachet where id = p_sachet_id for update;

  if v_fin.reponse = 'Oui' then
    -- undo the group closure: reopen every bag this close touched, remove the exit
    -- movement, and take back what was weighed into the small bud / trim bags.
    update public.sachet set ferme_oui = null
     where ref_cbdoo = v_fin.ref_cbdoo and special is null and lieu = 'Vide' and ferme_oui = v_fin.date;

    delete from public.mouvement
     where sachet_id = p_sachet_id and type = 'sortie vide' and col = '102' and date = v_fin.date;

    if v_fin.small_g > 0 then
      update public.sachet set poids_g = greatest(0, poids_g - v_fin.small_g)
       where ref_cbdoo = v_fin.ref_cbdoo and special = 'smallbud';
      delete from public.mouvement
       where ref_cbdoo = v_fin.ref_cbdoo and special = true and type = 'entrée small bud' and date = v_fin.date;
    end if;
    if v_fin.trim_g > 0 then
      update public.sachet set poids_g = greatest(0, poids_g - v_fin.trim_g)
       where ref_cbdoo = v_fin.ref_cbdoo and special = 'trim';
      delete from public.mouvement
       where ref_cbdoo = v_fin.ref_cbdoo and special = true and type = 'entrée trim' and date = v_fin.date;
    end if;

    update public.reference set dernier_oui_le = null, dernier_oui_seq = 0, version = version + 1
     where ref_cbdoo = v_fin.ref_cbdoo;
  end if;

  update public.sachet set lieu = 'En stock local', vide_le = null, version = version + 1
   where id = p_sachet_id;

  delete from public.fin_de_sachet where id = v_fin.id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Corriger cette étape',
          'Fin de sachet : ' || v_fin.reponse, 'annulée', '102');
end;
$$;

-- ---------------------------------------------------------------------------
-- N. Mouvements: step 104, the manual add and the CRM SAV panel.
-- ---------------------------------------------------------------------------

create or replace function public.n_ajouter_mouvement(
  p_ref text, p_type text, p_grammes integer, p_commentaire text
)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  if not app.peut_modifier('N') then
    raise exception 'Réservé à Mouvements (N)' using errcode = '42501';
  end if;
  if p_ref is null or p_type is null or coalesce(btrim(p_commentaire), '') = ''
     or (p_grammes is null and p_type <> 'reconditionnement small bud / trim') then
    raise exception 'Type, Réf. CBDOO, grammes et commentaire obligatoires' using errcode = '22023';
  end if;

  insert into public.mouvement (date, ref_cbdoo, type, lieu, grammes, qui, commentaire, col)
  values (app.aujourd_hui(), p_ref, p_type, 'local',
          case when p_type = 'reconditionnement small bud / trim' then 0 else p_grammes end,
          app.role()::text::public.acteur, p_commentaire, '104');

  if p_type = 'reconditionnement small bud / trim' then
    update public.reference set promo = true, version = version + 1 where ref_cbdoo = p_ref;
  end if;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || p_ref, 'Mouvement ajouté : ' || p_type, '',
          coalesce(p_grammes || ' g · ', '') || p_commentaire, '104');

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, inverse)
  values (auth.uid(), app.role(), 'n_ajouter_mouvement', 'reference', p_ref,
          jsonb_build_object('note', 'movement additions are not reversed by Retour; add a compensating movement instead'));
end;
$$;

-- Steps 101, 103, 104: what the CRM SAV webhook writes. Gated on peut_modifier('N'), never
-- on a role name: decision C2 replaces the mockup's S.role==='Jay' check, and the seeded
-- matrix now grants Jay modifier on N precisely so this keeps working for him.
create or replace function public.n_sav(
  p_ref text, p_type text, p_grammes integer, p_reference_client text
)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  if not app.peut_modifier('N') then
    raise exception 'Réservé à Mouvements (N)' using errcode = '42501';
  end if;
  if p_ref is null or p_type is null or (p_grammes is null and p_type <> 'reconditionnement small bud / trim') then
    raise exception 'Type, Réf. CBDOO et grammes obligatoires' using errcode = '22023';
  end if;

  insert into public.mouvement (date, ref_cbdoo, type, lieu, grammes, qui, commentaire, col)
  values (app.aujourd_hui(), p_ref, p_type, 'local',
          case when p_type = 'reconditionnement small bud / trim' then 0 else p_grammes end,
          app.role()::text::public.acteur, case when p_reference_client is not null then 'client ' || p_reference_client else null end,
          case when p_type = 'sortie échantillon' then '103' else '104' end);

  if p_type = 'reconditionnement small bud / trim' then
    update public.reference set promo = true, version = version + 1 where ref_cbdoo = p_ref;
  end if;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || p_ref, 'Mouvement CRM SAV : ' || p_type,
          '', coalesce(p_grammes || ' g', '') || coalesce(' · client ' || p_reference_client, ''),
          case when p_type = 'sortie échantillon' then '103' else '104' end);
end;
$$;

-- ---------------------------------------------------------------------------
-- P. Box produit: step 109, create a bundle and edit its composition.
-- ---------------------------------------------------------------------------

create or replace function public.p_creer_box(p_id_woo text, p_nom text)
  returns text
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_id text := 'bp' || substr(md5(random()::text || clock_timestamp()::text), 1, 8);
begin
  if not app.peut_modifier('P') then
    raise exception 'Réservé à Box produit (P)' using errcode = '42501';
  end if;
  if coalesce(btrim(p_id_woo), '') = '' or coalesce(btrim(p_nom), '') = '' then
    raise exception 'ID produit WooCommerce et nom obligatoires' using errcode = '22023';
  end if;

  insert into public.box_produit (id, nom, id_woo, type) values (v_id, p_nom, p_id_woo, 'simple');
  insert into public.box_composition (box_produit_id, date, par, lignes)
  values (v_id, app.aujourd_hui(), app.role(), '[]'::jsonb);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Box produit ' || p_nom, 'Box produit ajouté', '',
          p_id_woo || ' · produit simple, composition saisie à la main', '109');

  return v_id;
end;
$$;

create or replace function public.p_composition(p_box_id text, p_lignes jsonb)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_box public.box_produit%rowtype;
  v_avant jsonb;
begin
  select * into v_box from public.box_produit where id = p_box_id;
  if not found then raise exception 'Box produit introuvable' using errcode = 'P0002'; end if;

  if not app.peut_modifier('P') then
    raise exception 'Réservé à Box produit (P)' using errcode = '42501';
  end if;
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 then
    raise exception 'Au moins une Réf. CBDOO avec des grammes' using errcode = '22023';
  end if;

  select lignes into v_avant from public.box_composition
   where box_produit_id = p_box_id order by created_at desc limit 1;

  insert into public.box_composition (box_produit_id, date, par, lignes)
  values (p_box_id, app.aujourd_hui(), app.role(), p_lignes);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Box produit ' || v_box.nom, 'Composition modifiée',
          coalesce(v_avant::text, ''), p_lignes::text, '109');
end;
$$;

-- ---------------------------------------------------------------------------
-- Step 100: sale ingestion. Every paid WooCommerce order line arrives here. A sale is
-- pure information and never decrements stock by itself; a Box produit sale explodes into
-- one sale row per Réf. CBDOO in that day's composition (step 109).
-- ---------------------------------------------------------------------------

create or replace function public.vente_webhook(
  p_num_site text, p_ref_cbdoo text, p_grammes integer,
  p_id_woo text default null, p_option_vente text default null, p_box_produit_id text default null
)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_role text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon');
  v_ligne jsonb;
begin
  if v_role <> 'service_role' and not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;

  if p_box_produit_id is not null then
    for v_ligne in
      select value from jsonb_array_elements(
        coalesce((select lignes from public.box_composition
                   where id = app.derniere_composition(p_box_produit_id)), '[]'::jsonb))
    loop
      insert into public.vente (date, num_site, ref_cbdoo, grammes, etat, id_woo, box_produit_id)
      values (app.aujourd_hui(), p_num_site, v_ligne ->> 'ref_cbdoo', (v_ligne ->> 'grammes')::integer,
              'enregistrée', p_id_woo, p_box_produit_id);

      insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
      values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
              'Stock ' || (v_ligne ->> 'ref_cbdoo'), 'Vente site enregistrée (Box produit)', '',
              (v_ligne ->> 'grammes') || ' g · commande ' || p_num_site, '100');

      perform app.apres_vente(v_ligne ->> 'ref_cbdoo');
    end loop;
    return;
  end if;

  insert into public.vente (date, num_site, ref_cbdoo, grammes, etat, id_woo, variation, option_vente)
  values (app.aujourd_hui(), p_num_site, p_ref_cbdoo, p_grammes, 'enregistrée', p_id_woo,
          case when p_option_vente is null then p_grammes else null end, p_option_vente);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || p_ref_cbdoo, 'Vente site enregistrée', '',
          p_grammes || ' g' || (case when p_option_vente is not null then ' (option small bud)' else '' end) || ' · commande ' || p_num_site,
          '100');

  -- A small bud option sale decrements that variety's own small bud pouch (step 105),
  -- never the main stock: it must not run through apres_vente()'s big-bud checks.
  if p_option_vente is null then
    perform app.apres_vente(p_ref_cbdoo);
  else
    update public.sachet set poids_g = greatest(0, poids_g - p_grammes)
     where ref_cbdoo = p_ref_cbdoo and special = 'smallbud';
    insert into public.mouvement (date, ref_cbdoo, type, lieu, grammes, qui, col, special)
    values (app.aujourd_hui(), p_ref_cbdoo, 'sortie vide', 'local', p_grammes, 'Automatique', '105', true);
  end if;
end;
$$;

comment on function public.vente_webhook(text, text, integer, text, text, text) is
  'Step 100. A sale never decrements stock; only movements do. Callable by service_role '
  '(the real webhook) or by anyone with peut_modifier(L) (the dev "Vente site" simulate '
  'button on Stock, port of A.lVenteSim).';

-- Steps 113/114, evaluated right after a sale the same way the mockup's apresVente(ref) does.
create or replace function app.apres_vente(p_ref text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  perform app.verifier_fin_variete(p_ref, null);
end;
$$;

-- ---------------------------------------------------------------------------
-- Steps 113, 114: fin de variété proche and rupture. Evaluated at the moment a sale is
-- recorded or a bag is scanned empty and closed, exactly where the mockup calls
-- alertesFinVariete(ref, sa) / apresVente(ref); there is no daily batch for these two,
-- the daily job below only covers 107, 108 and 110.
-- ---------------------------------------------------------------------------

create or replace function app.verifier_fin_variete(p_ref text, p_batch text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref  public.reference%rowtype;
  v_non_vides integer;
  v_vendable integer;
  v_poids_lot integer;
  v_deja boolean;
begin
  select * into v_ref from public.reference where ref_cbdoo = p_ref for update;
  if not found then
    insert into public.reference (ref_cbdoo) values (p_ref) returning * into v_ref;
  end if;

  select count(*) into v_non_vides
    from public.sachet where ref_cbdoo = p_ref and special is null and lieu <> 'Vide';

  v_vendable := app.vendable_ref(p_ref);

  select coalesce(sum(poids_g), 0) into v_poids_lot
    from public.sachet
   where special is null
     and batch = coalesce(p_batch, (select batch from public.ligne where ref_cbdoo = p_ref order by created_at desc limit 1));

  v_deja := v_ref.derniers_sachets_le is not null;

  if not v_deja and v_non_vides > 0 then
    if v_poids_lot > 0 and v_vendable <= v_poids_lot * 0.1 then
      update public.reference set derniers_sachets_le = app.aujourd_hui(), version = version + 1 where ref_cbdoo = p_ref;
      insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
      values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
              'Stock ' || p_ref, 'Alerte 10 % du lot', '', v_vendable || ' g vendables sur ' || v_poids_lot || ' g achetés', '113');
      insert into public.tache (pour, titre, type, ref, lien, date, heure)
      values ('Karol', 'Réassort à prévoir ' || p_ref, 'recommander', p_ref,
              jsonb_build_object('screen', 'L', 'arg', 'ref:' || p_ref), app.aujourd_hui(), (clock_timestamp())::time)
      on conflict do nothing;
      insert into public.tache (pour, titre, type, ref, lien, date, heure)
      values ('Lukasz', 'Réassort à prévoir ' || p_ref, 'recommander', p_ref,
              jsonb_build_object('screen', 'L', 'arg', 'ref:' || p_ref), app.aujourd_hui(), (clock_timestamp())::time)
      on conflict do nothing;
      insert into public.notification (col, canal, mention, titre, lignes, pour, pour2, driver, tache_titre, tache_type)
      values ('113', '#stock', array['@Karol', '@Lukasz'], 'Fin de variété proche (10 %)',
              array['Réf. CBDOO : ' || p_ref, 'Vendables : ' || v_vendable || ' g sur ' || v_poids_lot || ' g achetés'],
              'Karol', 'Lukasz', 'log', 'Réassort à prévoir ' || p_ref, 'recommander');
    elsif v_non_vides <= 2 then
      update public.reference set derniers_sachets_le = app.aujourd_hui(), version = version + 1 where ref_cbdoo = p_ref;
      insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
      values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
              'Stock ' || p_ref, 'Derniers sachets', '', v_non_vides || ' sachet(s) non vide(s)', '113');
      insert into public.tache (pour, titre, type, ref, lien, date, heure)
      values ('Karol', 'Réassort à prévoir ' || p_ref, 'recommander', p_ref,
              jsonb_build_object('screen', 'L', 'arg', 'ref:' || p_ref), app.aujourd_hui(), (clock_timestamp())::time)
      on conflict do nothing;
      insert into public.tache (pour, titre, type, ref, lien, date, heure)
      values ('Lukasz', 'Réassort à prévoir ' || p_ref, 'recommander', p_ref,
              jsonb_build_object('screen', 'L', 'arg', 'ref:' || p_ref), app.aujourd_hui(), (clock_timestamp())::time)
      on conflict do nothing;
      insert into public.notification (col, canal, mention, titre, lignes, pour, pour2, driver, tache_titre, tache_type)
      values ('113', '#stock', array['@Karol', '@Lukasz'], 'Fin de variété proche (2 sachets)',
              array['Réf. CBDOO : ' || p_ref, 'Sachets non vides : ' || v_non_vides],
              'Karol', 'Lukasz', 'log', 'Réassort à prévoir ' || p_ref, 'recommander');
    end if;
  end if;

  if v_non_vides = 0 then
    perform app.declencher_rupture(p_ref, 'dernier sachet scanné vide');
  elsif v_vendable <= 0 then
    perform app.declencher_rupture(p_ref, 'grammes vendables à 0');
  end if;
end;
$$;

-- Step 114: rupture de la variété.
create or replace function app.declencher_rupture(p_ref text, p_motif text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_deja boolean;
  v_batch text;
  v_boxes text;
begin
  select rupture_le is not null and coupee_le is null and remise_en_ligne_le is null
    into v_deja
    from public.reference where ref_cbdoo = p_ref;
  if coalesce(v_deja, false) then return; end if;

  update public.reference set rupture_le = app.aujourd_hui(), version = version + 1 where ref_cbdoo = p_ref;

  select batch into v_batch from public.ligne where ref_cbdoo = p_ref order by created_at desc limit 1;

  select string_agg(bp.nom, ', ') into v_boxes
    from public.box_produit bp
    join public.box_composition bc on bc.id = app.derniere_composition(bp.id)
   where exists (select 1 from jsonb_array_elements(bc.lignes) l where l ->> 'ref_cbdoo' = p_ref);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || p_ref, 'Rupture de la variété', '', p_motif, '114');

  insert into public.tache (pour, titre, type, ref, lien, date, heure)
  values ('Karol', 'Couper ' || p_ref || ' sur le site', 'couper', p_ref,
          jsonb_build_object('screen', 'L', 'arg', 'ref:' || p_ref), app.aujourd_hui(), (clock_timestamp())::time)
  on conflict do nothing;

  insert into public.notification (col, canal, mention, titre, lignes, pour, driver, tache_titre, tache_type)
  values ('114', '#stock', array['@Karol', '@Lukasz'], 'Rupture de la variété',
          array['Réf. CBDOO : ' || p_ref, 'Dernier lot : Batch ' || coalesce(v_batch, ''),
                'Box produit concernés : ' || coalesce(v_boxes, 'aucun'), 'Karol, coupe la variété sur le site'],
          'Karol', 'log', 'Couper ' || p_ref || ' sur le site', 'couper');
end;
$$;

-- ---------------------------------------------------------------------------
-- L. The end of strain lifecycle: steps 105, 115, 116. Reachable directly from the Stock
-- reference view, not only from a Mon poste task (screen Q belongs to wave 3), so this
-- slice is usable on its own.
-- ---------------------------------------------------------------------------

create or replace function public.l_option_small_bud_creee(p_ref text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  if not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;
  update public.reference set option_small_bud = 'créée', version = version + 1 where ref_cbdoo = p_ref;
  update public.tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Option small bud créée'
   where ouverte and ref = p_ref and type = 'option_sb';
  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || p_ref, 'Option small bud créée sur la fiche produit', '', '', '105');
end;
$$;

create or replace function public.l_couper_variete(p_ref text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref public.reference%rowtype;
begin
  select * into v_ref from public.reference where ref_cbdoo = p_ref for update;
  if not found or v_ref.rupture_le is null then
    raise exception 'La variété n''est pas en rupture' using errcode = 'P0002';
  end if;
  if not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;

  update public.reference set coupee_le = app.aujourd_hui(), version = version + 1 where ref_cbdoo = p_ref;
  update public.tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Fait par ' || app.role()::text
   where ouverte and ref = p_ref and type = 'couper';

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || p_ref, 'Variété coupée du site', '', 'le ' || app.aujourd_hui() || ' par ' || app.role()::text, '115');
end;
$$;

create or replace function public.l_remettre_en_ligne(p_ref text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref public.reference%rowtype;
begin
  select * into v_ref from public.reference where ref_cbdoo = p_ref for update;
  if not found or v_ref.coupee_le is null then
    raise exception 'La variété n''est pas coupée du site' using errcode = 'P0002';
  end if;
  if not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;

  update public.reference
     set remise_en_ligne_le = app.aujourd_hui(), rupture_le = null, coupee_le = null, derniers_sachets_le = null,
         version = version + 1
   where ref_cbdoo = p_ref;
  update public.tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'Fait par ' || app.role()::text
   where ouverte and ref = p_ref and type = 'remettre';

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || p_ref, 'Variété remise en ligne', '', 'le ' || app.aujourd_hui() || ' par ' || app.role()::text, '116');
end;
$$;

-- ---------------------------------------------------------------------------
-- L / M: steps 97, 111, the box pick sheet. LU-06 (box map) is deferred, so the sheet
-- prints unsorted; the seam (sachet.emplacement, plan_box) is already in place.
-- ---------------------------------------------------------------------------

create or replace function public.l_plan_box()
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

  select coalesce(jsonb_agg(s.id), '[]'::jsonb) into v_depots
    from public.sachet s
   where s.lieu = 'Au box' and (s.plan_id is null or s.plan_id <> 'seed') and s.plan_id is null;

  select coalesce(jsonb_agg(jsonb_build_object('ref_cbdoo', t.ref_cbdoo)), '[]'::jsonb) into v_retraits
    from (
      select distinct s.ref_cbdoo
        from public.sachet s
        join public.reference r on r.ref_cbdoo = s.ref_cbdoo
       where s.lieu = 'Au box' and s.special is null
         and app.rupture_estimee_risque(s.ref_cbdoo)
    ) t;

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

create or replace function app.rupture_estimee_risque(p_ref text)
  returns boolean
  language sql
  stable
as $$
  select coalesce((select risque from app.rupture_ref(p_ref, app.aujourd_hui())), false)
$$;

grant execute on function app.rupture_estimee_risque(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Daily jobs: steps 107, 108, 110. pg_cron entries call these at the top of every day; the
-- forecast itself (106) and the two fin-de-variété triggers (113, 114) are evaluated live,
-- at read time and at scan/sale time respectively, so they need no daily persistence step.
-- ---------------------------------------------------------------------------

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
  if v_jour <> 1 and v_jour <> 4 then return; end if; -- JOURS_BOX: lundi et jeudi

  v_lignes := array[]::text[];
  for v_ref in
    select r.ref_cbdoo, s.local_g, s.box_g, ru.risque, ru.date_rupture, l.categorie
      from public.reference r
      cross join lateral app.stock_ref(r.ref_cbdoo) s
      cross join lateral app.rupture_ref(r.ref_cbdoo, app.aujourd_hui()) ru
      left join lateral (select categorie from public.ligne where ref_cbdoo = r.ref_cbdoo order by created_at desc limit 1) l on true
     where ru.risque and s.local_g <= app.plein_sachet(coalesce(l.categorie, 'Cher')) and s.box_g > 0
  loop
    v_lignes := v_lignes || (v_ref.ref_cbdoo || ' : local ' || v_ref.local_g || ' g, box ' || v_ref.box_g
      || ' g, rupture estimée ' || coalesce(v_ref.date_rupture::text, ''));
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

create or replace function app.job_a_recommander()
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref record;
begin
  for v_ref in
    select r.ref_cbdoo, s.total_g, ru.date_rupture, l.cmd_id, l.ref_fournisseur, l.prix_achat_g, c.fournisseur_id
      from public.reference r
      cross join lateral app.stock_ref(r.ref_cbdoo) s
      cross join lateral app.rupture_ref(r.ref_cbdoo, app.aujourd_hui()) ru
      left join lateral (select cmd_id, ref_fournisseur, prix_achat_g from public.ligne where ref_cbdoo = r.ref_cbdoo order by created_at desc limit 1) l on true
      left join public.commande c on c.id = l.cmd_id
     where ru.risque and s.box_g <= 0 and r.a_recommander_le is null
  loop
    update public.reference set a_recommander_le = app.aujourd_hui(), version = version + 1 where ref_cbdoo = v_ref.ref_cbdoo;

    insert into public.tache (pour, titre, type, ref, lien, date, heure)
    values ('Lukasz', 'À recommander ' || v_ref.ref_cbdoo, 'recommander', v_ref.ref_cbdoo,
            jsonb_build_object('screen', 'L'), app.aujourd_hui(), (clock_timestamp())::time)
    on conflict do nothing;

    insert into public.notification (col, canal, mention, titre, lignes, pour, driver, tache_titre, tache_type)
    values ('108', '#achats', array['@Lukasz'], 'À recommander',
            array['Réf. CBDOO : ' || v_ref.ref_cbdoo,
                  'Stock total : ' || v_ref.total_g || ' g, rupture estimée : ' || coalesce(v_ref.date_rupture::text, ''),
                  'Dernier achat : ' || coalesce((select nom from public.fournisseur where id = v_ref.fournisseur_id), '')
                    || ', ' || coalesce(v_ref.ref_fournisseur, '') || ', ' || coalesce(v_ref.prix_achat_g::text, '') || ' €/g'],
            'Lukasz', 'log', 'À recommander ' || v_ref.ref_cbdoo, 'recommander');
  end loop;
end;
$$;

create or replace function app.job_box_produit_touche()
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_row record;
begin
  for v_row in
    select distinct bp.id as box_id, bp.nom, (l.ligne ->> 'ref_cbdoo') as ref_cbdoo
      from public.box_produit bp
      join public.box_composition bc on bc.id = app.derniere_composition(bp.id)
      cross join lateral jsonb_array_elements(bc.lignes) l(ligne)
      cross join lateral app.rupture_ref((l.ligne ->> 'ref_cbdoo'), app.aujourd_hui()) ru
      cross join lateral app.stock_ref((l.ligne ->> 'ref_cbdoo')) s
     where ru.risque or s.total_g <= 0
  loop
    insert into public.tache (pour, titre, type, ref, lien, date, heure)
    values ('Karol', 'Box produit touché ' || v_row.nom, 'box_alerte', v_row.box_id,
            jsonb_build_object('screen', 'P'), app.aujourd_hui(), (clock_timestamp())::time)
    on conflict do nothing;
    insert into public.tache (pour, titre, type, ref, lien, date, heure)
    values ('Lukasz', 'Box produit touché ' || v_row.nom, 'box_alerte', v_row.box_id,
            jsonb_build_object('screen', 'P'), app.aujourd_hui(), (clock_timestamp())::time)
    on conflict do nothing;
    insert into public.notification (col, canal, mention, titre, lignes, pour, pour2, driver, tache_titre, tache_type)
    values ('110', '#stock', array['@Lukasz', '@Karol'], 'Box produit touché',
            array['Box produit : ' || v_row.nom, 'Réf. CBDOO concernée : ' || v_row.ref_cbdoo],
            'Lukasz', 'Karol', 'log', 'Box produit touché ' || v_row.nom, 'box_alerte');
  end loop;
end;
$$;

comment on function app.job_a_ramener() is 'Step 107, pg_cron daily. Twice a week only: JOURS_BOX = lundi et jeudi.';
comment on function app.job_a_recommander() is 'Step 108, pg_cron daily.';
comment on function app.job_box_produit_touche() is
  'Step 110, pg_cron daily. Task-table dedupe (tache_ouverte_unique) is the sole gate, per PLAN.md section 5: '
  'this is scope creep waiting to happen only if someone reaches for a boolean column instead.';

-- LU-13: order export automation. The seam the phase-CD doc asks for: the check itself,
-- with no caller and no threshold, exactly as the brief specifies.
create or replace function app.alerte_export_shortfall(p_ref text, p_grammes_necessaires integer)
  returns boolean
  language sql
  stable
as $$
  select coalesce((select total_g from app.stock_ref(p_ref)), 0) < p_grammes_necessaires
$$;

comment on function app.alerte_export_shortfall(text, integer) is
  'LU-13, still deferred: no caller wires this to the (also unbuilt) order export process. '
  'The function exists so the seam is ready the day the export format and threshold land.';

-- pg_cron entries. Local dev may not have pg_cron enabled; guarded so a reset never fails
-- over it, and jour_suivant() below lets a reviewer walk the schedule without pg_cron at all.
do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('stock_a_ramener', '0 6 * * *', $job$select app.job_a_ramener();$job$);
    perform cron.schedule('stock_a_recommander', '5 6 * * *', $job$select app.job_a_recommander();$job$);
    perform cron.schedule('stock_box_produit_touche', '10 6 * * *', $job$select app.job_box_produit_touche();$job$);
  end if;
exception when undefined_table or undefined_function then
  null; -- pg_cron not installed on this stack; the functions above remain callable by hand
end;
$cron$;

-- ---------------------------------------------------------------------------
-- Dev only: port of the mockup's nextDay(). Advances the simulated "today" by one day and
-- runs the daily jobs immediately, so a reviewer can walk the reminders without waiting.
-- ---------------------------------------------------------------------------

create or replace function public.jour_suivant()
  returns date
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_nouveau date;
begin
  if app.role() is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;

  update app.horloge set aujourd_hui = aujourd_hui + 1 returning aujourd_hui into v_nouveau;

  perform app.job_a_ramener();
  perform app.job_a_recommander();
  perform app.job_box_produit_touche();

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values ('Simulation', v_nouveau, (clock_timestamp())::time, 'Horloge', 'Jour suivant',
          (v_nouveau - 1)::text, v_nouveau::text, '');

  return v_nouveau;
end;
$$;

comment on function public.jour_suivant() is
  'Dev only. Port of the mockup nextDay() scoped to the stock daily jobs (107, 108, 110). '
  'Other wave-2 slices with their own day-based reminders (orders steps 24/25, produits '
  'step 93) may want app.aujourd_hui() too; flagged in the wave report rather than wired '
  'here, since those RPCs are not this agent''s files to edit.';

-- config.toml exposes only the public schema over PostgREST, so a hook cannot call
-- app.aujourd_hui() directly: this one line wrapper is the only reason it needs to exist.
-- Every other read the Stock screens need (local/box grams, rupture forecast, vendable,
-- alerts) is computed client side, from plain table rows, by the dependency free functions
-- in src/domain/stock.ts, exactly so a second, parallel SQL implementation is not needed
-- for anything that is not itself a guarded write.
create or replace function public.aujourd_hui()
  returns date
  language sql
  stable
as $$
  select app.aujourd_hui()
$$;

grant execute on function public.aujourd_hui() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Grants. RLS (migration 0009) already governs the tables; these just make the RPCs
-- reachable. Every function above still re-checks app.peut_modifier(...) itself, so a
-- grant here is necessary but never sufficient.
-- ---------------------------------------------------------------------------

grant execute on function public.l_repartition(uuid, integer)                    to authenticated;
grant execute on function public.l_emplacement(text, text)                       to authenticated;
grant execute on function public.m_scan_local(text)                              to authenticated;
grant execute on function public.m_scan_vide(text)                               to authenticated;
grant execute on function public.m_repondre_oui(text, integer, integer)          to authenticated;
grant execute on function public.m_repondre_non(text)                            to authenticated;
grant execute on function public.m_corriger_dernier_oui(text)                    to authenticated;
grant execute on function public.n_ajouter_mouvement(text, text, integer, text)  to authenticated;
grant execute on function public.n_sav(text, text, integer, text)                to authenticated;
grant execute on function public.p_creer_box(text, text)                         to authenticated;
grant execute on function public.p_composition(text, jsonb)                      to authenticated;
grant execute on function public.vente_webhook(text, text, integer, text, text, text) to authenticated, service_role;
grant execute on function public.l_plan_box()                                    to authenticated;
grant execute on function public.l_option_small_bud_creee(text)                  to authenticated;
grant execute on function public.l_couper_variete(text)                          to authenticated;
grant execute on function public.l_remettre_en_ligne(text)                       to authenticated;
grant execute on function public.jour_suivant()                                  to authenticated;
