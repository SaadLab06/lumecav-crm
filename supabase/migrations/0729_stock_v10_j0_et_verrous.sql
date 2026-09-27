-- 0729_stock_v10_j0_et_verrous.sql
-- Wave 13.5 re-review of 0728 (docs/wave13/13.5-re-revue.md), database side. 0725 to 0728
-- are committed and stay untouched: create or replace, added functions only. Re-appliable
-- with psql. No column or RPC the front relies on is renamed.
--
--   HIGH   J0 counted a validated line a second time when the J0 import had inserted its
--          goods as bags without ligne_id (the tool copies the batch from the label sheet).
--          One rule, app.lignes_sans_sac(): a line is bagged when a non-special bag carries
--          its ligne_id, or carries no ligne_id and the same batch and Réf. CBDOO (trimmed,
--          case-insensitive). app.j0_stock and the mandatory pre-J0 listing of
--          deploy/stock-j0.md both read it.
--   MEDIUM No alert (rupture_le, Slack, couper, box_alerte, derniers sachets, à recommander)
--          before J0 or for a variety that has never had a non-special bag; the daily jobs
--          do nothing before J0; v_stock shows such a variety in no alert and with no
--          rupture date. After J0, for a bagged variety, nothing changes.
--   L1     m_corriger_dernier_oui locks the variety, then the bag, then re-reads the answer
--          and runs both checks under the locks.
--   L2     fermer_groupe counts and closes exactly the bags it locked; m_scan_vide and
--          m_scan_local lock the variety before the bag. Every lock on sachet in a stock
--          RPC now comes after the variety's reference row, or without it.
--   L4     m_scan_local on a bag without Réf. CBDOO: no reference, task or ceiling logic.
--   L5     the pre-J0 correction guard compares with the J0 itself (the first J0 row).
--   L7     vente_export and f_retour_client lock every variety they touch up front, sorted.
--   Also   Corriger a Oui takes the small bud / trim back from the bag the Oui filled (its
--          ledger row's sachet_id), not from every special bag of the kind.
--
-- Guards through app.peut_modifier(<screen>) only; search_path pinned. Never an em dash.

/* ---------- helpers ---------- */

-- The ledger has started: J0 has been written.
create or replace function app.stock_demarre()
  returns boolean
  language sql
  stable
  set search_path = public, pg_catalog
as $$
  select exists (select 1 from public.mouvement where reference like 'J0 %')
$$;

-- The variety has had at least one non-special bag, whatever its place today.
create or replace function app.deja_ensachee(p_ref text)
  returns boolean
  language sql
  stable
  set search_path = public, pg_catalog
as $$
  select exists (select 1 from public.sachet where ref_cbdoo = p_ref and special is null)
$$;

-- HIGH. The validated lines (Prêt à produire, weighed, with their Réf. CBDOO) that have no
-- bag yet. A line is bagged when a non-special bag carries its ligne_id, or carries no
-- ligne_id and the same batch and Réf. CBDOO, compared trimmed and case-insensitively: the
-- J0 import inserts the labelled bags with the batch of the label sheet and no ligne_id.
-- Batch alone is not enough: a batch number is not unique across products in the label
-- sheet's history. reception_ecrite: the line already has its active Réception row.
-- Read by app.j0_stock and by the pre-J0 listing of deploy/stock-j0.md, so the two agree.
create or replace function app.lignes_sans_sac()
  returns table (ligne_id uuid, cmd_id text, reception_id text, ref_cbdoo text, batch text,
                 quantite_recue_kg numeric, grammes integer, reception_ecrite boolean)
  language sql
  stable
  set search_path = public, pg_catalog
as $$
  select l.id, l.cmd_id, l.pesee_rec_id, l.ref_cbdoo, l.batch, l.quantite_recue_kg,
         round(l.quantite_recue_kg * 1000)::integer,
         exists (select 1 from public.mouvement m
                  where m.ligne_id = l.id and m.type = 'Réception' and m.inverse_de is null
                    and not exists (select 1 from public.mouvement i where i.inverse_de = m.n))
    from public.ligne l
   where l.pret_a_produire = 'Prêt à produire' and coalesce(l.quantite_recue_kg, 0) > 0
     and coalesce(btrim(l.ref_cbdoo), '') <> ''
     and not exists (
           select 1 from public.sachet s
            where s.special is null
              and (s.ligne_id = l.id
                   or (s.ligne_id is null
                       and coalesce(btrim(l.batch), '') <> ''
                       and upper(btrim(s.batch)) = upper(btrim(l.batch))
                       and upper(btrim(s.ref_cbdoo)) = upper(btrim(l.ref_cbdoo)))))
   order by l.ref_cbdoo, l.batch, l.id
$$;

comment on function app.lignes_sans_sac() is
  'Validated lines with no bag yet (0729). The one rule app.j0_stock and the pre-J0 listing '
  'of deploy/stock-j0.md use: bagged = a non-special bag with this ligne_id, or with no '
  'ligne_id and the same batch and Réf. CBDOO (trimmed, case-insensitive).';

-- L7. Every variety an export payload may write to: the variety of each ID produit
-- WooCommerce (reference, then fiche_produit), and the varieties of the current composition
-- of a Box produit ID. Sorted, without duplicates.
create or replace function app.refs_export(p_lignes jsonb)
  returns text[]
  language sql
  stable
  set search_path = public, pg_catalog
as $$
  select coalesce(array_agg(distinct y.ref order by y.ref), '{}'::text[])
    from (
      select coalesce(
               (select r.ref_cbdoo from public.reference r where r.id_woo = btrim(l ->> 'id_woo')),
               (select li.ref_cbdoo from public.fiche_produit f join public.ligne li on li.id = f.ligne_id
                 where f.id_woo = btrim(l ->> 'id_woo') and li.ref_cbdoo is not null
                 order by f.created_at desc limit 1)) as ref
        from jsonb_array_elements(p_lignes) l
      union all
      select c ->> 'ref_cbdoo'
        from jsonb_array_elements(p_lignes) l
        join public.box_produit b on b.id_woo = btrim(l ->> 'id_woo')
        cross join lateral jsonb_array_elements(
          coalesce((select bc.lignes from public.box_composition bc where bc.id = app.derniere_composition(b.id)), '[]'::jsonb)) c
    ) y
   where coalesce(btrim(y.ref), '') <> ''
$$;

-- L2, L4. A scanned label: found by id or qr without a lock, then its variety's reference
-- row locked (created if missing), then the bag locked and read again. Lock order is the
-- one every stock writer uses: reference first, then bags. Null for an unknown label.
create or replace function app.verrouiller_sachet(p_code text)
  returns public.sachet
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_sachet public.sachet%rowtype;
begin
  select * into v_sachet from public.sachet where id = p_code or qr = p_code
   order by (id = p_code) desc limit 1;
  if not found then
    return null;
  end if;
  if v_sachet.ref_cbdoo is not null then
    insert into public.reference (ref_cbdoo) values (v_sachet.ref_cbdoo) on conflict (ref_cbdoo) do nothing;
    perform 1 from public.reference where ref_cbdoo = v_sachet.ref_cbdoo for update;
  end if;
  select * into v_sachet from public.sachet where id = v_sachet.id for update;
  return v_sachet;
end;
$$;

/* ---------- MEDIUM: no alert before J0 or for a variety never bagged ---------- */

CREATE OR REPLACE FUNCTION app.verifier_fin_variete(p_ref text, p_batch text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_ref  public.reference%rowtype;
  v_non_vides integer;
  v_vendable integer;
  v_poids_lot integer;
  v_deja boolean;
begin
  -- 0729: no alert before J0, nor for a variety that has never had a bag (a product only
  -- named in a Box produit, a line not received yet): its "rupture" is not one.
  if not app.stock_demarre() or not app.deja_ensachee(p_ref) then
    return;
  end if;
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
     and batch = (select l.batch from public.ligne l
                   where l.ref_cbdoo = p_ref and l.batch is not null
                   order by coalesce(l.etiquettes_imprimees, l.date_creation_ligne) desc nulls last,
                            l.created_at desc
                   limit 1);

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
$function$;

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
  v_box   record;
begin
  -- 0729: no alert before J0, nor for a variety that has never had a bag (a product only
  -- named in a Box produit, a line not received yet): its "rupture" is not one.
  if not app.stock_demarre() or not app.deja_ensachee(p_ref) then
    return;
  end if;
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

  perform app.notifier('114', '#stock', array['@Karol', '@Lukasz'], 'Rupture de la variété',
    array['Réf. CBDOO : ' || p_ref, 'Dernier lot : Batch ' || coalesce(v_batch, ''),
          'Box produit concernés : ' || coalesce(v_boxes, 'aucun'), 'Karol, coupe la variété sur le site'],
    'Karol', 'Lukasz', 'Couper ' || p_ref || ' sur le site', 'couper', null, null, null, p_ref,
    jsonb_build_object('screen', 'L', 'arg', 'ref:' || p_ref), app.aujourd_hui());

  -- 0728 (col 16): every Box produit whose current composition holds the variety is in alert,
  -- a task for Karol and Lukasz (twins, closed together), no Slack beyond the one above.
  for v_box in
    select bp.id, bp.nom
      from public.box_produit bp
      join public.box_composition bc on bc.id = app.derniere_composition(bp.id)
     where exists (select 1 from jsonb_array_elements(bc.lignes) l where l ->> 'ref_cbdoo' = p_ref)
     order by bp.nom
  loop
    insert into public.tache (pour, titre, type, ref, lien, date, heure)
    select x.pour, v_box.nom || ' contient ' || p_ref || ', en rupture : retirer le Box du site ou changer sa composition',
           'box_alerte', v_box.id, jsonb_build_object('screen', 'P'), app.aujourd_hui(), (clock_timestamp())::time
      from (values ('Karol'::public.role_app), ('Lukasz'::public.role_app)) x(pour)
    on conflict do nothing;
  end loop;
end;
$$;

CREATE OR REPLACE FUNCTION app.job_a_ramener()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION app.job_a_recommander()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_ref record;
begin
  -- 0729: the daily stock jobs start with the ledger (J0).
  if not app.stock_demarre() then
    return;
  end if;
  for v_ref in
    select r.ref_cbdoo, s.total_g, ru.date_rupture, l.cmd_id, l.ref_fournisseur, l.prix_achat_g, c.fournisseur_id
      from public.reference r
      cross join lateral app.stock_ref(r.ref_cbdoo) s
      cross join lateral app.rupture_ref(r.ref_cbdoo, app.aujourd_hui()) ru
      left join lateral (select cmd_id, ref_fournisseur, prix_achat_g from public.ligne where ref_cbdoo = r.ref_cbdoo order by created_at desc limit 1) l on true
      left join public.commande c on c.id = l.cmd_id
     where ru.risque and s.box_g <= 0 and r.a_recommander_le is null
       and app.deja_ensachee(r.ref_cbdoo)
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
$function$;

CREATE OR REPLACE FUNCTION app.job_box_produit_touche()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
declare
  v_row record;
begin
  -- 0729: the daily stock jobs start with the ledger (J0).
  if not app.stock_demarre() then
    return;
  end if;
  for v_row in
    select distinct bp.id as box_id, bp.nom, (l.ligne ->> 'ref_cbdoo') as ref_cbdoo
      from public.box_produit bp
      join public.box_composition bc on bc.id = app.derniere_composition(bp.id)
      cross join lateral jsonb_array_elements(bc.lignes) l(ligne)
      cross join lateral app.rupture_ref((l.ligne ->> 'ref_cbdoo'), app.aujourd_hui()) ru
      cross join lateral app.stock_ref((l.ligne ->> 'ref_cbdoo')) s
     where (ru.risque or s.total_g <= 0)
       and app.deja_ensachee(l.ligne ->> 'ref_cbdoo')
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
$function$;

/* ---------- L2, L4: the two scans lock the variety before the bag ---------- */

-- Body of 0728 with app.verrouiller_sachet (reference, then bag) and, for a bag without
-- Réf. CBDOO, no reference, flag, task or ceiling logic (the bag just moves).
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
  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;

  v_sachet := app.verrouiller_sachet(p_sachet_id);
  if v_sachet.id is null then
    return jsonb_build_object('refus', true, 'message', 'Étiquette inconnue');
  end if;
  p_sachet_id := v_sachet.id;

  if v_sachet.lieu = 'Vide' then
    return jsonb_build_object('refus', true, 'message', 'Sachet vide : refusé');
  end if;
  if v_sachet.lieu = 'En stock local' then
    return jsonb_build_object('refus', true, 'message', 'déjà au local');
  end if;

  if v_sachet.ref_cbdoo is not null then
    select * into v_ref from public.reference where ref_cbdoo = v_sachet.ref_cbdoo;
    v_emplacement := v_ref.emplacement;
  end if;

  update public.sachet
     set lieu = 'En stock local',
         emplacement = v_emplacement,
         local_le = app.aujourd_hui(),
         version = version + 1
   where id = p_sachet_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Scan au local : Au box vers En stock local',
          'Au box', 'En stock local' || coalesce(' · ' || v_emplacement, ''), '95');

  if v_sachet.ref_cbdoo is not null then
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
      perform app.notifier('116', '#stock', array['@Karol', '@Lukasz'], 'Retour en stock',
        array['Réf. CBDOO : ' || v_sachet.ref_cbdoo, 'Nouveau lot : Batch ' || coalesce(v_sachet.batch, ''), 'Karol, remets la variété en ligne'],
        'Karol', 'Lukasz', 'Remettre ' || v_sachet.ref_cbdoo || ' en ligne', 'remettre', null, null, null, v_sachet.ref_cbdoo,
        jsonb_build_object('screen', 'L', 'arg', 'ref:' || v_sachet.ref_cbdoo), app.aujourd_hui());
    end if;

    select coalesce(local_g, 0) into v_local_g from app.stock_ref(v_sachet.ref_cbdoo);
    select categorie into v_categorie
      from public.ligne
     where ref_cbdoo = v_sachet.ref_cbdoo and batch is not null
     order by coalesce(etiquettes_imprimees, date_creation_ligne) desc nulls last, created_at desc
     limit 1;
    v_plafond := app.plein_sachet(coalesce(v_categorie, 'Cher')) * 2;
    if v_local_g > v_plafond then
      v_avertissement := 'plus de sachets au local que le maximum (' || v_plafond || ' g)';
    end if;
  end if;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'm_scan_local', 'sachet', p_sachet_id, v_sachet.version,
          jsonb_build_object('table', 'sachet', 'id', p_sachet_id,
            'set', jsonb_build_object('lieu', 'Au box', 'emplacement', v_sachet.emplacement, 'local_le', v_sachet.local_le)));

  return jsonb_build_object('refus', false, 'message', 'passé En stock local', 'avertissement', v_avertissement, 'emplacement', v_emplacement);
end;
$$;

-- Body of 0728 with app.verrouiller_sachet (reference, then bag).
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
  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;

  v_sachet := app.verrouiller_sachet(p_sachet_id);
  if v_sachet.id is null then
    return jsonb_build_object('refus', true, 'message', 'Étiquette inconnue');
  end if;
  p_sachet_id := v_sachet.id;

  if v_sachet.special is not null then
    return jsonb_build_object('refus', true, 'message', 'Sachet spécial : jamais vide');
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

  if v_sachet.ref_cbdoo is null then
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

/* ---------- L2: fermer_groupe counts and closes the bags it locked ---------- */

create or replace function app.fermer_groupe(p_sachet_id text, p_reponse text, p_small integer, p_trim integer)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_sachet    public.sachet%rowtype;
  v_ref       text;
  v_r         public.reference%rowtype;
  v_forme     text;
  v_small     integer := coalesce(p_small, 0);
  v_trim      integer := coalesce(p_trim, 0);
  v_poids     integer;
  v_groupe_n  integer;
  v_sorties   integer;
  v_attendu   integer;
  v_ecart     integer;
  v_demarrage boolean;
  v_commentaire text;
  v_auteur    public.acteur := coalesce(app.role()::text::public.acteur, 'Automatique');
  v_ns        bigint[] := '{}';
  v_n         bigint;
  v_special   text;
  v_auj       date := app.aujourd_hui();
  v_fermes    text[];
  v_ids       text[];
begin
  select * into v_sachet from public.sachet where id = p_sachet_id;
  v_ref := v_sachet.ref_cbdoo;

  if p_reponse = 'Non' then
    insert into public.fin_de_sachet (ref_cbdoo, batch, sachet_id, date, qui, reponse, created_at)
    values (v_ref, v_sachet.batch, p_sachet_id, v_auj, app.role(), 'Non', clock_timestamp());

    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values (app.role()::text::public.acteur, v_auj, (clock_timestamp())::time,
            'Sachet ' || p_sachet_id, 'Fin de sachet : Non', '', 'le fond passe dans le sachet suivant', '102');
    if v_ref is not null then
      perform app.verifier_fin_variete(v_ref, v_sachet.batch);
    end if;
    return;
  end if;

  if v_small < 0 or v_trim < 0 then
    raise exception 'Small bud et trim pesées : deux nombres, 0 ou plus' using errcode = '22023';
  end if;

  insert into public.reference (ref_cbdoo) values (v_ref) on conflict (ref_cbdoo) do nothing;
  select * into v_r from public.reference where ref_cbdoo = v_ref for update;
  -- 0728 (H1): the variety, then its open group, locked before anything is counted.
  -- 0729 (L2): the set locked is the set counted and the set closed.
  select coalesce(array_agg(x.id order by x.id), '{}'::text[]) into v_ids
    from (select s.id from public.sachet s
           where s.ref_cbdoo = v_ref and s.special is null and s.lieu = 'Vide' and s.ferme_oui is null
           order by s.id
           for update) x;

  v_forme := app.forme_produit(v_ref);
  if v_forme <> 'big bud' then v_small := 0; end if;
  if v_forme = 'trim' then v_trim := 0; end if;

  select coalesce(sum(s.poids_g), 0), count(*)
    into v_poids, v_groupe_n
    from public.sachet s
   where s.id = any(v_ids);

  v_sorties := app.sorties_depuis(v_ref, v_r.dernier_oui_seq, v_forme);
  v_attendu := v_poids - v_sorties;
  v_ecart := v_attendu - v_small - v_trim;
  v_demarrage := coalesce(v_r.dernier_oui_j0, true);
  v_commentaire := nullif(concat_ws(' · ',
    case when v_demarrage then 'premier Oui après J0, écart de démarrage' end,
    case when v_ecart < 0 then 'écart négatif' end), '');

  v_n := app.ecrire_mouvement(v_auj, v_ref, v_forme, -v_attendu, 'Fin de sachet', 'Scan', p_sachet_id,
                              v_auteur, v_commentaire, p_sachet_id);
  if v_n is not null then v_ns := v_ns || v_n; end if;

  if v_small > 0 then
    v_special := app.deposer_special(v_ref, 'smallbud', v_small);
    v_ns := v_ns || app.ecrire_mouvement(v_auj, v_ref, 'small bud', v_small, 'Small bud', 'Scan', p_sachet_id,
                                         v_auteur, null, v_special);
  end if;
  if v_trim > 0 then
    v_special := app.deposer_special(v_ref, 'trim', v_trim);
    v_ns := v_ns || app.ecrire_mouvement(v_auj, v_ref, 'trim', v_trim, 'Trim', 'Scan', p_sachet_id,
                                         v_auteur, null, v_special);
  end if;

  -- 0727: the ids of the bags this Oui closes, so Corriger reopens exactly them.
  with f as (
    update public.sachet set ferme_oui = v_auj
     where id = any(v_ids)
    returning id)
  select coalesce(array_agg(id order by id), '{}'::text[]) into v_fermes from f;

  update public.reference
     set dernier_oui_le = v_auj,
         dernier_oui_seq = (select coalesce(max(n), 0) from public.mouvement),
         dernier_oui_j0 = false,
         version = version + 1
   where ref_cbdoo = v_ref;

  -- created_at from clock_timestamp(): m_corriger_dernier_oui finds "the last answer" by it,
  -- and now() ties every answer of one transaction.
  insert into public.fin_de_sachet (ref_cbdoo, batch, sachet_id, date, qui, reponse, small_g, trim_g, attendu_g, ecart_g, sachets,
                                    demarrage, seq_avant, le_avant, j0_avant, mouvements, sachets_fermes, created_at)
  values (v_ref, v_sachet.batch, p_sachet_id, v_auj, app.role(), 'Oui', v_small, v_trim, v_attendu, v_ecart, v_groupe_n,
          v_demarrage, v_r.dernier_oui_seq, v_r.dernier_oui_le, v_r.dernier_oui_j0, v_ns, v_fermes, clock_timestamp());

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, v_auj, (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Fin de sachet : Oui', '',
          'small ' || v_small || ' g, trim ' || v_trim || ' g, attendu ' || v_attendu || ' g, écart ' || v_ecart || ' g'
            || case when v_demarrage then ' (démarrage, ne compte pas)' else '' end, '105');

  -- First small bud of the variety: the "small bud" choice goes on the product page. Slack
  -- to Karol and Lukasz, task for both (column 7).
  if v_small > 0 and v_r.option_small_bud is null then
    update public.reference set option_small_bud = 'demandée', version = version + 1 where ref_cbdoo = v_ref;
    perform app.notifier('105', '#stock', array['@Karol', '@Lukasz'], 'Option small bud à créer',
      array['Réf. CBDOO : ' || v_ref, 'Première small bud de fond de sachet pesée, ajouter le choix small bud sur la fiche produit du site'],
      'Karol', 'Lukasz', 'Ajouter le choix small bud sur ' || v_ref, 'option_sb', null, null, null, v_ref,
      jsonb_build_object('screen', 'L', 'arg', 'ref:' || v_ref), v_auj);
  end if;

  perform app.verifier_fin_variete(v_ref, v_sachet.batch);
end;
$$;

/* ---------- L1, L5: Corriger under the locks ---------- */

-- Body of 0728, reordered: read the answer to know the variety, lock the variety, lock the
-- bag, read the answer again and run both checks under the locks (a Oui and a Corriger on
-- one variety now queue on the same reference row instead of deadlocking, and the restored
-- dernier_oui_seq cannot be overwritten by a Oui that committed in between). The pre-J0
-- check compares with the J0 itself (L5). The special bag a Oui filled gives back its grams
-- (the ledger row's sachet_id), not every special bag of the kind.
create or replace function public.m_corriger_dernier_oui_impl(p_sachet_id text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_fin public.fin_de_sachet%rowtype;
  v_dernier_scan uuid;
  v_n bigint;
  v_auteur public.acteur := coalesce(app.role()::text::public.acteur, 'Automatique');
begin
  if not app.peut_modifier('M') then
    raise exception 'Réservé à Scan (M)' using errcode = '42501';
  end if;

  select * into v_fin from public.fin_de_sachet where sachet_id = p_sachet_id order by created_at desc limit 1;
  if not found then raise exception 'Aucune réponse à corriger pour ce sachet' using errcode = 'P0002'; end if;

  if v_fin.ref_cbdoo is not null then
    perform 1 from public.reference where ref_cbdoo = v_fin.ref_cbdoo for update;
  end if;
  perform 1 from public.sachet where id = p_sachet_id for update;

  select * into v_fin from public.fin_de_sachet where sachet_id = p_sachet_id order by created_at desc limit 1;
  if not found then raise exception 'Aucune réponse à corriger pour ce sachet' using errcode = 'P0002'; end if;

  -- "tant que rien d'autre n'est scanné sur la variété" (0728, col 7).
  select id into v_dernier_scan from public.fin_de_sachet
   where ref_cbdoo is not distinct from v_fin.ref_cbdoo
   order by created_at desc limit 1;
  if v_dernier_scan is distinct from v_fin.id then
    raise exception 'Impossible : un autre sachet de cette variété a été scanné depuis' using errcode = '55000';
  end if;

  -- 0729 (L5): an answer from before J0 is history, J0 counted its result.
  if v_fin.created_at < (select min(m.created_at) from public.mouvement m where m.reference like 'J0 %') then
    raise exception 'Impossible : cette réponse date d''avant le J0' using errcode = '55000';
  end if;

  if v_fin.reponse = 'Oui' then
    if v_fin.sachets_fermes is not null then
      update public.sachet set ferme_oui = null where id = any(v_fin.sachets_fermes);
    else
      update public.sachet set ferme_oui = null
       where ref_cbdoo = v_fin.ref_cbdoo and special is null and lieu = 'Vide' and ferme_oui = v_fin.date;
    end if;

    -- 0729: the grams go back out of the special bag each Small bud / Trim row names.
    if v_fin.mouvements is not null then
      update public.sachet s set poids_g = greatest(0, s.poids_g - m.quantite_g)
        from public.mouvement m
       where m.n = any(v_fin.mouvements) and m.type in ('Small bud', 'Trim') and s.id = m.sachet_id;
    else
      if coalesce(v_fin.small_g, 0) > 0 then
        update public.sachet set poids_g = greatest(0, poids_g - v_fin.small_g)
         where ref_cbdoo = v_fin.ref_cbdoo and special = 'smallbud';
      end if;
      if coalesce(v_fin.trim_g, 0) > 0 then
        update public.sachet set poids_g = greatest(0, poids_g - v_fin.trim_g)
         where ref_cbdoo = v_fin.ref_cbdoo and special = 'trim';
      end if;
    end if;

    foreach v_n in array coalesce(v_fin.mouvements, '{}'::bigint[]) loop
      perform app.inverser_mouvement(v_n, v_auteur, 'Oui du sachet ' || p_sachet_id || ' corrigé');
    end loop;

    -- A v2-58 answer (no seq_avant) never moved the new dernier Oui: leave it alone.
    if v_fin.seq_avant is not null then
      update public.reference
         set dernier_oui_le = v_fin.le_avant,
             dernier_oui_seq = v_fin.seq_avant,
             dernier_oui_j0 = coalesce(v_fin.j0_avant, true),
             version = version + 1
       where ref_cbdoo = v_fin.ref_cbdoo;
    end if;
  end if;

  delete from public.fin_de_sachet where id = v_fin.id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Fin de sachet corrigée', v_fin.reponse, 'question posée de nouveau', '102');
end;
$$;

/* ---------- L7: multi-variety writers lock sorted, up front ---------- */

create or replace function public.vente_export(p_commande text, p_lignes jsonb)
  returns jsonb
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_cmd     text := nullif(btrim(p_commande), '');
  v_auj     date := app.aujourd_hui();
  v_l       jsonb;
  v_c       jsonb;
  v_id_woo  text;
  v_var     integer;
  v_q       integer;
  v_opt     text;
  v_ref     text;
  v_box     public.box_produit%rowtype;
  v_ve      uuid;
  v_ecrites integer := 0;
  v_attente integer := 0;
  v_deja    integer := 0;
  v_refs    text[] := '{}';
  v_cref    text;
  v_verrou  text[];
begin
  perform app.refuser_simulation_en_production();

  if coalesce(auth.role(), '') <> 'service_role' and not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;
  if v_cmd is null then
    raise exception 'Numéro de commande obligatoire' using errcode = '22023';
  end if;
  if jsonb_typeof(p_lignes) is distinct from 'array' or jsonb_array_length(p_lignes) = 0 then
    raise exception 'Au moins une ligne' using errcode = '22023';
  end if;

  -- 0729 (L7): every variety this export may write to, locked up front in one sorted pass,
  -- so two exports touching the same varieties in another order cannot deadlock.
  v_verrou := app.refs_export(p_lignes);
  insert into public.reference (ref_cbdoo) select x from unnest(v_verrou) x order by x on conflict (ref_cbdoo) do nothing;
  perform 1 from public.reference where ref_cbdoo = any(v_verrou) order by ref_cbdoo for update;

  for v_l in select value from jsonb_array_elements(p_lignes) loop
    v_id_woo := nullif(btrim(v_l ->> 'id_woo'), '');
    v_var := (v_l ->> 'variation_g')::integer;
    v_q := coalesce((v_l ->> 'quantite')::integer, 1);
    v_opt := nullif(btrim(v_l ->> 'option'), '');
    if v_id_woo is null then
      raise exception 'Ligne sans ID produit WooCommerce' using errcode = '22023';
    end if;
    if v_q <= 0 then
      raise exception 'Quantité : plus de 0' using errcode = '22023';
    end if;
    if v_opt is not null and v_opt <> 'small bud' then
      raise exception 'Option : small bud ou rien' using errcode = '22023';
    end if;
    if v_var is not null and v_var <= 0 then
      raise exception 'Grammes de la variation : plus de 0' using errcode = '22023';
    end if;

    v_ref := null;
    v_box := null;
    select r.ref_cbdoo into v_ref from public.reference r where r.id_woo = v_id_woo;
    if v_ref is null then
      select l.ref_cbdoo into v_ref
        from public.fiche_produit f
        join public.ligne l on l.id = f.ligne_id
       where f.id_woo = v_id_woo and l.ref_cbdoo is not null
       order by f.created_at desc
       limit 1;
    end if;
    if v_ref is null then
      select * into v_box from public.box_produit b where b.id_woo = v_id_woo order by b.created_at limit 1;
    end if;

    -- Box produit (column 5): one row per contained variety, composition of the export day.
    if v_ref is null and v_box.id is not null then
      insert into public.vente_exportee (date, commande, id_woo, variation_g, quantite, option, box_produit_id, statut)
      values (v_auj, v_cmd, v_id_woo, v_var, v_q, v_opt, v_box.id, 'écrite')
      on conflict do nothing
      returning id into v_ve;
      if v_ve is null then v_deja := v_deja + 1; continue; end if;

      for v_c in
        select value from jsonb_array_elements(
          coalesce((select bc.lignes from public.box_composition bc where bc.id = app.derniere_composition(v_box.id)), '[]'::jsonb))
      loop
        v_cref := v_c ->> 'ref_cbdoo';
        perform app.ecrire_mouvement(v_auj, v_cref, app.forme_produit(v_cref), -((v_c ->> 'grammes')::integer * v_q),
                                     'Vente Box produit', 'Site', v_cmd || ' · ' || v_box.nom, 'Automatique');
        v_refs := v_refs || v_cref;
      end loop;
      v_ecrites := v_ecrites + 1;
      continue;
    end if;

    -- Unknown product (column 4): the line waits for its ID produit WooCommerce.
    if v_ref is null then
      insert into public.vente_exportee (date, commande, id_woo, variation_g, quantite, option, statut)
      values (v_auj, v_cmd, v_id_woo, v_var, v_q, v_opt, 'en attente')
      on conflict do nothing
      returning id into v_ve;
      if v_ve is null then v_deja := v_deja + 1; continue; end if;

      v_attente := v_attente + 1;
      perform app.notifier('100', '#stock', array['@Karol', '@Lukasz'], 'Produit exporté non reconnu',
        array['Commande : ' || v_cmd, 'ID produit WooCommerce : ' || v_id_woo,
              'Karol, colle l''ID produit WooCommerce sur la variété : la ligne Vente s''écrit alors'],
        'Karol', 'Lukasz', 'Coller l''ID produit WooCommerce ' || v_id_woo || ' sur sa variété', 'id_woo',
        null, null, null, v_id_woo, jsonb_build_object('screen', 'L'), v_auj);
      insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
      values ('Automatique', v_auj, (clock_timestamp())::time, 'Commande client ' || v_cmd,
              'Produit exporté non reconnu, ligne en attente', '', 'ID produit WooCommerce ' || v_id_woo, '100');
      continue;
    end if;

    -- A variety (column 4), or its small bud option (column 8).
    if v_var is null then
      raise exception 'Grammes de la variation obligatoires (ID produit WooCommerce %)', v_id_woo using errcode = '22023';
    end if;
    insert into public.vente_exportee (date, commande, id_woo, variation_g, quantite, option, ref_cbdoo, statut)
    values (v_auj, v_cmd, v_id_woo, v_var, v_q, v_opt, v_ref, 'écrite')
    on conflict do nothing
    returning id into v_ve;
    if v_ve is null then v_deja := v_deja + 1; continue; end if;

    perform app.ecrire_mouvement(v_auj, v_ref,
                                 case when v_opt = 'small bud' then 'small bud' else app.forme_produit(v_ref) end,
                                 -(v_var * v_q), 'Vente', 'Site', v_cmd, 'Automatique');
    v_refs := v_refs || v_ref;
    v_ecrites := v_ecrites + 1;
  end loop;

  if v_ecrites > 0 then
    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values ('Automatique', v_auj, (clock_timestamp())::time, 'Commande client ' || v_cmd,
            'Commande exportée : lignes Vente écrites', '', v_ecrites || ' ligne(s)', '100');
  end if;

  foreach v_cref in array coalesce((select array_agg(distinct x) from unnest(v_refs) x), '{}'::text[]) loop
    perform app.verifier_fin_variete(v_cref, null);
  end loop;

  if v_ecrites + v_attente > 0 then
    insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
    values (auth.uid(), app.role(), 'vente_export', null, v_cmd,
            'un mouvement de stock est écrit, corrigez par une ligne inverse');
  end if;

  return jsonb_build_object('ecrites', v_ecrites, 'en_attente', v_attente, 'deja', v_deja);
end;
$$;

create or replace function public.f_retour_client(p_commande text, p_lignes jsonb)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_cmd    text := nullif(btrim(p_commande), '');
  v_l      jsonb;
  v_ref    text;
  v_g      integer;
  v_oui    integer := 0;
  v_non    integer := 0;
  v_refs   text[] := '{}';
  v_resume text[] := '{}';
  v_auteur public.acteur := coalesce(app.role()::text::public.acteur, 'Automatique');
  v_etat   text;
  v_forme  text;
begin
  if not app.peut_modifier('F') then
    raise exception 'Réservé à Réceptions (F)' using errcode = '42501';
  end if;
  if v_cmd is null then
    raise exception 'Numéro de commande obligatoire' using errcode = '22023';
  end if;
  if jsonb_typeof(p_lignes) is distinct from 'array' or jsonb_array_length(p_lignes) = 0 then
    raise exception 'Au moins un produit' using errcode = '22023';
  end if;

  -- 0729 (L7): the varieties of the return, locked up front in sorted order.
  perform 1 from public.reference
   where ref_cbdoo = any(array(select btrim(l ->> 'ref_cbdoo') from jsonb_array_elements(p_lignes) l))
   order by ref_cbdoo
   for update;

  for v_l in select value from jsonb_array_elements(p_lignes) loop
    v_ref := nullif(btrim(v_l ->> 'ref_cbdoo'), '');
    v_g := (v_l ->> 'grammes')::integer;
    if v_ref is null or coalesce(v_g, 0) <= 0 or jsonb_typeof(v_l -> 'revendable') is distinct from 'boolean' then
      raise exception 'Chaque produit : Réf. CBDOO, grammes (plus de 0) et revendable oui / non' using errcode = '22023';
    end if;
    -- 0727: an optional forme per line (the variety's small bud option comes back as small bud).
    v_forme := coalesce(nullif(btrim(v_l ->> 'forme'), ''), app.forme_produit(v_ref));
    -- 0728 (M6): the variety must exist; a typo would create a phantom reference.
    if not exists (select 1 from public.reference where ref_cbdoo = v_ref) then
      raise exception 'Réf. CBDOO inconnue : %', v_ref using errcode = '22023';
    end if;
    perform app.exiger_forme(v_ref, v_forme);
    if (v_l ->> 'revendable')::boolean then
      perform app.ecrire_mouvement(app.aujourd_hui(), v_ref, v_forme, v_g, 'Retour', 'Réception',
                                   v_cmd, v_auteur);
      v_oui := v_oui + 1;
      v_refs := v_refs || v_ref;
    else
      v_non := v_non + 1;
    end if;
    v_resume := v_resume || (v_ref || ' ' || v_g || ' g, revendable ' || case when (v_l ->> 'revendable')::boolean then 'oui' else 'non' end);
  end loop;

  insert into public.retour_client (date, commande, lignes, par)
  values (app.aujourd_hui(), v_cmd, p_lignes, v_auteur);
  delete from public.retour_attendu where commande = v_cmd;

  v_etat := case when v_non = 0 then 'oui' when v_oui = 0 then 'non' else 'en partie' end;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (v_auteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Commande client ' || v_cmd, 'Retour client reçu', '', array_to_string(v_resume, ' · '), '104');

  perform app.notifier('104', '#stock', array['@Lukasz'], 'Retour client reçu',
    array['Commande : ' || v_cmd] || v_resume,
    'Jay', null, 'Retour reçu, commande ' || v_cmd || ', revendable ' || v_etat || ' : traiter le client',
    'retour_client', null, null, null, v_cmd, jsonb_build_object('screen', 'N'), app.aujourd_hui());

  foreach v_ref in array coalesce((select array_agg(distinct x) from unnest(v_refs) x), '{}'::text[]) loop
    perform app.verifier_fin_variete(v_ref, null);
  end loop;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'f_retour_client', null, v_cmd,
          'un mouvement de stock est écrit, corrigez par une ligne inverse');
end;
$$;

/* ---------- MEDIUM: the day-one display ---------- */

create or replace view public.v_stock
  with (security_invoker = on)
as
with refs as (
  select ref_cbdoo from public.reference
  union
  select ref_cbdoo from public.sachet where ref_cbdoo is not null
  union
  select ref_cbdoo from public.mouvement
),
base as (
  select
    x.ref_cbdoo,
    case when left(upper(x.ref_cbdoo), 9) = 'SMALL BUD' then 'small bud'
         when left(upper(x.ref_cbdoo), 4) = 'TRIM' then 'trim'
         else 'big bud' end as forme,
    coalesce(r.dernier_oui_seq, 0) as dernier_oui_seq,
    r.dernier_oui_le,
    coalesce(r.dernier_oui_j0, true) as dernier_oui_j0,
    r.rupture_le,
    r.derniers_sachets_le,
    r.option_small_bud,
    r.id_woo,
    app.aujourd_hui() as auj
  from refs x
  left join public.reference r on r.ref_cbdoo = x.ref_cbdoo
  -- 0727: the figures are for the screens that hold Stock (L). A role without it would read
  -- a ledger its RLS lets through next to bags it does not (Jay: N but not L).
  where app.role() is null or app.peut_voir('L')
),
calc as (
  select
    b.*,
    cat.categorie,
    coalesce(sa.batches, '{}'::text[]) as batches,
    coalesce(th.g, 0)::integer as theorique_g,
    coalesce(sa.physique_g, 0)::integer as physique_g,
    coalesce(sa.local_g, 0)::integer as local_g,
    coalesce(sa.box_g, 0)::integer as box_g,
    coalesce(sa.nb_local, 0)::integer as nb_local,
    coalesce(sa.nb_box, 0)::integer as nb_box,
    coalesce(sa.nb_vide, 0)::integer as nb_vide,
    coalesce(so.g, 0)::integer as sorties_depuis_oui_g,
    sp.small_bud_g,
    sp.trim_g,
    case when coalesce(vi.g, 0) > 0 then vi.g / 30.0 end as vitesse
  from base b
  cross join lateral (select app.categorie_ref(b.ref_cbdoo) as categorie) cat
  left join lateral (
    select
      array_agg(distinct s.batch order by s.batch) filter (where s.lieu <> 'Vide' and s.batch is not null) as batches,
      sum(s.poids_g) filter (where s.lieu <> 'Vide') as physique_g,
      sum(s.poids_g) filter (where s.lieu = 'En stock local') as local_g,
      sum(s.poids_g) filter (where s.lieu = 'Au box') as box_g,
      count(*) filter (where s.lieu = 'En stock local') as nb_local,
      count(*) filter (where s.lieu = 'Au box') as nb_box,
      count(*) filter (where s.lieu = 'Vide') as nb_vide
    from public.sachet s
    where s.ref_cbdoo = b.ref_cbdoo and s.special is null) sa on true
  left join lateral (
    select sum(m.quantite_g) as g from public.mouvement m
     where m.ref_cbdoo = b.ref_cbdoo and m.forme = b.forme) th on true
  left join lateral (
    select -sum(m.quantite_g) as g from public.mouvement m
     where m.ref_cbdoo = b.ref_cbdoo and m.forme = b.forme and m.n > b.dernier_oui_seq
       and m.type in ('Vente', 'Vente Box produit', 'Échantillon', 'Cadeau', 'Échange', 'Renvoi',
                      'Annulation vente', 'Retour')) so on true
  left join lateral (
    select
      case when b.forme = 'big bud' and bool_or(m.forme = 'small bud')
           then coalesce(sum(m.quantite_g) filter (where m.forme = 'small bud'), 0)::integer end as small_bud_g,
      case when b.forme <> 'trim' and bool_or(m.forme = 'trim')
           then coalesce(sum(m.quantite_g) filter (where m.forme = 'trim'), 0)::integer end as trim_g
    from public.mouvement m
    where m.ref_cbdoo = b.ref_cbdoo and m.forme <> b.forme) sp on true
  left join lateral (
    select -sum(m.quantite_g) as g from public.mouvement m
     where m.ref_cbdoo = b.ref_cbdoo and m.forme = b.forme and m.date > b.auj - 30
       and m.type in ('Vente', 'Vente Box produit', 'Annulation vente')) vi on true
),
fin as (
  select
    c.*,
    c.physique_g - c.sorties_depuis_oui_g as vendables_g,
    -- 0729: a variety that has never had a bag (before J0, or not received yet) is in no
    -- alert and has no rupture date; after its first bag nothing changes.
    (c.nb_local + c.nb_box + c.nb_vide) = 0 as jamais_ensachee,
    case when c.vitesse is not null and (c.nb_local + c.nb_box + c.nb_vide) > 0
         then floor(greatest(0, c.physique_g - c.sorties_depuis_oui_g) / c.vitesse)::integer end as jours_restants,
    (c.nb_local + c.nb_box + c.nb_vide) > 0
      and ((c.physique_g - c.sorties_depuis_oui_g) <= 0 or (c.nb_local + c.nb_box) = 0) as en_rupture
  from calc c
)
select
  f.ref_cbdoo,
  f.forme,
  f.categorie,
  f.batches,
  f.theorique_g,
  f.physique_g,
  f.vendables_g,
  f.theorique_g - f.vendables_g as ecart_g,
  f.local_g,
  f.box_g,
  f.nb_local,
  f.nb_box,
  f.nb_vide,
  f.small_bud_g,
  f.trim_g,
  f.sorties_depuis_oui_g,
  f.dernier_oui_le,
  f.dernier_oui_j0,
  round(f.vitesse, 1) as vitesse_g_jour,
  f.jours_restants,
  f.auj + f.jours_restants as rupture_estimee_le,
  coalesce(f.jours_restants <= 14, false) as a_risque,
  f.en_rupture,
  not f.jamais_ensachee and not f.en_rupture
    and ((f.nb_local + f.nb_box) <= 2 or f.derniers_sachets_le is not null) as derniers_sachets,
  f.nb_local <= 1 and f.nb_box > 0 as a_ramener,
  f.nb_box = 0 and (coalesce(f.jours_restants <= 14, false) or f.en_rupture) as a_recommander,
  f.rupture_le,
  f.option_small_bud,
  f.id_woo
from fin f;

create or replace view public.v_reachat
  with (security_invoker = on)
as
with p as (
  select app.aujourd_hui() as auj
)
select
  s.ref_cbdoo,
  s.categorie,
  coalesce(v.g, 0)::integer as vendus_mois_g,
  (13 - extract(month from p.auj))::integer as mois_restants,
  (coalesce(v.g, 0) * (13 - extract(month from p.auj)))::integer as necessaire_g,
  s.physique_g,
  coalesce(t.g, 0)::integer as transit_g,
  greatest(0, coalesce(v.g, 0) * (13 - extract(month from p.auj)) - s.physique_g - coalesce(t.g, 0))::integer as a_racheter_g,
  r.taux_recommande
from public.v_stock s
cross join p
left join public.reference r on r.ref_cbdoo = s.ref_cbdoo
left join lateral (
  select -sum(m.quantite_g) as g from public.mouvement m
   where m.ref_cbdoo = s.ref_cbdoo and m.forme = s.forme
     and m.type in ('Vente', 'Vente Box produit', 'Annulation vente')
     and m.date >= (date_trunc('month', p.auj) - interval '1 month')::date
     and m.date < date_trunc('month', p.auj)::date) v on true
cross join lateral (select app.transit_ref(s.ref_cbdoo) as g) t;

revoke all on public.v_stock, public.v_reachat from anon;
revoke insert, update, delete, truncate, references, trigger on public.v_stock, public.v_reachat from authenticated;
grant select on public.v_stock, public.v_reachat to authenticated, service_role;

/* ---------- HIGH: J0 reads app.lignes_sans_sac() ---------- */

create or replace function app.j0_stock(p_date date, p_auteur public.acteur)
  returns integer
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref_j0 text;
  v_r      record;
  v_n      integer := 0;
  v_seq    bigint;
  v_l      record;
begin
  if p_date is null or p_auteur is null then
    raise exception 'J0 : date et auteur obligatoires' using errcode = '22023';
  end if;
  -- 0728 (L1): the lock before the check, so two runs cannot both pass it.
  perform pg_advisory_xact_lock(hashtextextended('app.j0_stock', 0));
  if exists (select 1 from public.mouvement where reference like 'J0 %') then
    raise exception 'J0 déjà écrit : le stock de départ ne s''écrit qu''une fois' using errcode = '55000';
  end if;

  v_ref_j0 := 'J0 ' || to_char(p_date, 'DD/MM/YYYY');

  insert into public.reference (ref_cbdoo)
  select distinct s.ref_cbdoo from public.sachet s where s.ref_cbdoo is not null
  union
  select distinct l.ref_cbdoo from public.ligne l
   where l.pret_a_produire = 'Prêt à produire' and coalesce(btrim(l.ref_cbdoo), '') <> ''
  on conflict (ref_cbdoo) do nothing;

  -- 0728 (M1): a validated line without bags and without its Réception row (validated before
  -- the ledger) gets one now, tied to the line, so a later Corriger le contrôle or a
  -- re-validation inverts it like any other Réception.
  -- 0729: "without bags" is app.lignes_sans_sac(), the rule the pre-J0 listing
  -- (deploy/stock-j0.md) shows Lukasz, so what he approves is what J0 counts.
  for v_l in
    select x.* from app.lignes_sans_sac() x where not x.reception_ecrite
     order by x.ref_cbdoo, x.ligne_id
  loop
    if app.ecrire_mouvement(p_date, v_l.ref_cbdoo, app.forme_produit(v_l.ref_cbdoo), v_l.grammes,
                            'Réception', 'Réception',
                            v_ref_j0 || ' · ' || coalesce(v_l.reception_id || ' · ', '') || 'Batch ' || coalesce(v_l.batch, ''),
                            p_auteur, null, null, v_l.ligne_id) is not null then
      v_n := v_n + 1;
    end if;
  end loop;

  for v_r in
    with sacs as (
      -- 0727: a bag printed before its line had a Réf. CBDOO (new product) counts under the
      -- line's ref once the name is validated, even before the labels are reprinted.
      select coalesce(s.ref_cbdoo, l.ref_cbdoo) as ref_cbdoo,
             case s.special when 'smallbud' then 'small bud' when 'trim' then 'trim'
                            else app.forme_produit(coalesce(s.ref_cbdoo, l.ref_cbdoo)) end as forme,
             sum(s.poids_g) as g
        from public.sachet s
        left join public.ligne l on l.id = s.ligne_id
       where coalesce(s.ref_cbdoo, l.ref_cbdoo) is not null and s.lieu <> 'Vide'
         -- 0728 (M3): a special bag counts only when labelled and weighed at J0; an older one
         -- holds a cumulative deposit weight, not what is in it.
         and (s.special is null or s.imprime_le = p_date)
       group by 1, 2
    ),
    -- 0727: a line validated (Prêt à produire, weighed, Réf. CBDOO set) whose labels are
    -- not printed yet has no bag: its grams are stock all the same, and the bags catch up
    -- in physique when j_imprimer prints them.
    sans_sac as (
      select x.ref_cbdoo, app.forme_produit(x.ref_cbdoo) as forme, sum(x.grammes) as g
        from app.lignes_sans_sac() x
       group by 1, 2
    ),
    cible as (
      select ref_cbdoo, forme, sum(g) as g from (select * from sacs union all select * from sans_sac) x group by 1, 2
    ),
    lignes as (
      select m.ref_cbdoo, m.forme, sum(m.quantite_g) as g from public.mouvement m group by 1, 2
    )
    select coalesce(s.ref_cbdoo, l.ref_cbdoo) as ref_cbdoo, coalesce(s.forme, l.forme) as forme,
           coalesce(s.g, 0)::integer - coalesce(l.g, 0)::integer as ecart
      from cible s
      full join lignes l on l.ref_cbdoo = s.ref_cbdoo and l.forme = s.forme
     order by 1, 2
  loop
    if app.ecrire_mouvement(p_date, v_r.ref_cbdoo, v_r.forme, v_r.ecart, 'Inventaire', 'Inventaire', v_ref_j0,
                            p_auteur, 'stock de départ, sachets étiquetés') is not null then
      v_n := v_n + 1;
    end if;
  end loop;

  select coalesce(max(n), 0) into v_seq from public.mouvement;
  update public.reference
     set dernier_oui_le = p_date, dernier_oui_seq = v_seq, dernier_oui_j0 = true, version = version + 1;
  update public.sachet set ferme_oui = p_date
   where special is null and lieu = 'Vide' and ferme_oui is null;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (p_auteur, p_date, (clock_timestamp())::time, 'Stock', 'J0 : stock de départ', '',
          v_n || ' ligne(s) Inventaire ou Réception · ' || v_ref_j0, '104');
  return v_n;
end;
$$;

/* ---------- privileges (create or replace keeps them; restated for a first apply) ---------- */

revoke execute on function app.stock_demarre() from public, anon, authenticated;
revoke execute on function app.deja_ensachee(text) from public, anon, authenticated;
revoke execute on function app.lignes_sans_sac() from public, anon, authenticated;
revoke execute on function app.refs_export(jsonb) from public, anon, authenticated;
revoke execute on function app.verrouiller_sachet(text) from public, anon, authenticated;
grant execute on function app.lignes_sans_sac() to service_role;
revoke execute on function app.verifier_fin_variete(text, text) from public, anon, authenticated;
revoke execute on function app.declencher_rupture(text, text) from public, anon, authenticated;
revoke execute on function app.job_a_ramener() from public, anon, authenticated;
revoke execute on function app.job_a_recommander() from public, anon, authenticated;
revoke execute on function app.job_box_produit_touche() from public, anon, authenticated;
revoke execute on function app.fermer_groupe(text, text, integer, integer) from public, anon, authenticated;
revoke execute on function app.j0_stock(date, public.acteur) from public, anon, authenticated;
grant execute on function app.j0_stock(date, public.acteur) to service_role;
revoke all on function public.m_corriger_dernier_oui_impl(text) from public, anon, authenticated;

revoke execute on function public.m_scan_local(text) from public, anon;
revoke execute on function public.m_scan_vide(text) from public, anon;
revoke execute on function public.vente_export(text, jsonb) from public, anon;
revoke execute on function public.f_retour_client(text, jsonb) from public, anon;
grant execute on function public.m_scan_local(text) to authenticated;
grant execute on function public.m_scan_vide(text) to authenticated;
grant execute on function public.vente_export(text, jsonb) to authenticated, service_role;
grant execute on function public.f_retour_client(text, jsonb) to authenticated;
