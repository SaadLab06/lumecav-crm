-- 0726_stock_v10_fonctions.sql
-- Wave 13, lane 13.1: the functions of the stock pipeline v10 (docs/wave13/plan.md sections
-- 1 and 2). 0725 created the tables and views this file writes and reads.
--
-- One writer: every ledger row goes through app.ecrire_mouvement. Nothing updates or deletes
-- a row; a correction writes an inverse row through app.inverser_mouvement.
--
--   Réception (decision 5)   trigger app.ligne_stock_reception on ligne: the line reaches
--                            "Prêt à produire" with its weighing and its Réf. CBDOO (QC
--                            validated, dispute ruled accepted, or the new product's name
--                            validated later), one Réception row; it leaves that state
--                            (Corriger le contrôle, Corriger la décision, Retour), the
--                            inverse row. j_imprimer and j_reimprimer write nothing.
--   Scan (decisions 4, 8, 9) m_scan_local writes nothing; the Oui writes Fin de sachet,
--                            Small bud, Trim; Corriger writes their inverses.
--   Site (decisions 6, 7)    vente_export, idempotent on (commande, id_woo, option);
--                            l_id_woo writes the lines that waited for their ID.
--   SAV (decision 10)        n_sav; n_annoncer_retour and f_retour_client (decision 11).
--   Inventaire (decision 12) n_ajouter_mouvement, app.j0_stock, l_sac_entame.
--
-- Alerts keep their rules (decision 13); only their inputs change: app.stock_ref reads the
-- bags, app.vendable_ref and app.vitesse_vente the ledger. Every stock task for Karol is
-- created for Lukasz too, and "Fait" on one closes both.
--
-- Guards: app.peut_modifier(<screen>) only, never a role literal (decision C2). The two
-- webhook RPCs (vente_export, n_sav) also let the service role through, read with
-- auth.role() (the legacy GUC 0501 read is gone since PostgREST 12, wave 12 note), and
-- still start with app.refuser_simulation_en_production() (0724). search_path pinned on
-- every function (0704, pgTAP 05). Never an em dash.

/* ======================================================================================
   0. Drops: what the plan retires, and the functions whose signature changes.
   ====================================================================================== */

drop function if exists public.vente_webhook(text, text, integer, text, text, text);
drop function if exists public.vente_webhook_impl(text, text, integer, text, text, text);
drop function if exists public.l_vente_annuler(uuid);
drop function if exists public.n_sav(text, text, integer, text);
drop function if exists public.n_sav_impl(text, text, integer, text);
drop function if exists public.n_ajouter_mouvement(text, text, integer, text);
drop function if exists app.deposer_special(text, text, text, integer);

-- The ledger is not a table an undo patch may touch: a Retour that needs to take a stock
-- row back writes an inverse row through the function that owns it.
create or replace function app.patch_table_permise(p_table text)
  returns boolean
  language sql
  immutable
  set search_path = public, pg_catalog
as $$
  select p_table in (
    'commande', 'ligne', 'avoir', 'fournisseur',
    'reception', 'echantillon', 'nom_propose', 'fiche_produit',
    'sachet', 'reference', 'fin_de_sachet',
    'plan_box', 'box_produit', 'box_composition', 'tache'
  )
$$;

/* ======================================================================================
   1. The ledger primitives.
   ====================================================================================== */

-- Forme 53: nobody types it, the CRM deduces it from the product name.
create or replace function app.forme_produit(p_ref text)
  returns text
  language sql
  immutable
  set search_path = pg_catalog
as $$
  select case
    when left(upper(coalesce(p_ref, '')), 9) = 'SMALL BUD' then 'small bud'
    when left(upper(coalesce(p_ref, '')), 4) = 'TRIM' then 'trim'
    else 'big bud'
  end
$$;

-- The single writer. Returns the N° mouvement, or null when the grams are 0 (a row of 0 g
-- is never written: "skipped if 0"). Creates the reference row a variety needs.
create or replace function app.ecrire_mouvement(
  p_date        date,
  p_ref         text,
  p_forme       text,
  p_quantite_g  integer,
  p_type        text,
  p_source      text,
  p_reference   text,
  p_auteur      public.acteur,
  p_commentaire text default null,
  p_sachet_id   text default null,
  p_ligne_id    uuid default null,
  p_inverse_de  bigint default null
)
  returns bigint
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_n bigint;
begin
  if coalesce(p_quantite_g, 0) = 0 then
    return null;
  end if;
  if coalesce(btrim(p_ref), '') = '' then
    raise exception 'Mouvement : Réf. CBDOO obligatoire' using errcode = '22023';
  end if;

  insert into public.reference (ref_cbdoo) values (p_ref) on conflict (ref_cbdoo) do nothing;

  insert into public.mouvement (date, ref_cbdoo, forme, quantite_g, type, source, reference, auteur,
                                commentaire, sachet_id, ligne_id, inverse_de)
  values (coalesce(p_date, app.aujourd_hui()), p_ref, p_forme, p_quantite_g, p_type, p_source, p_reference,
          coalesce(p_auteur, 'Automatique'), nullif(btrim(p_commentaire), ''), p_sachet_id, p_ligne_id, p_inverse_de)
  returning n into v_n;

  return v_n;
end;
$$;

comment on function app.ecrire_mouvement(date, text, text, integer, text, text, text, public.acteur, text, text, uuid, bigint) is
  'The one writer of public.mouvement (0725). Null and nothing written for 0 g.';

-- The inverse row of one mouvement, dated today.
create or replace function app.inverser_mouvement(p_n bigint, p_auteur public.acteur, p_commentaire text default null)
  returns bigint
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_m public.mouvement%rowtype;
begin
  select * into v_m from public.mouvement where n = p_n;
  if not found then
    raise exception 'Mouvement % introuvable', p_n using errcode = 'P0002';
  end if;
  return app.ecrire_mouvement(app.aujourd_hui(), v_m.ref_cbdoo, v_m.forme, -v_m.quantite_g, v_m.type, v_m.source,
                              v_m.reference, p_auteur, coalesce(nullif(btrim(p_commentaire), ''), v_m.commentaire),
                              v_m.sachet_id, v_m.ligne_id, v_m.n);
end;
$$;

-- What left the open bag since a N° mouvement, for one forme: Vente, Vente Box produit,
-- Échantillon, Cadeau, Échange, Renvoi, minus what came back (Annulation vente, Retour).
-- Port of the mockup's sortiesDepuis(ref, seq, forme).
create or replace function app.sorties_depuis(p_ref text, p_seq bigint, p_forme text)
  returns integer
  language sql
  stable
  set search_path = public, pg_catalog
as $$
  select coalesce(-sum(m.quantite_g), 0)::integer
    from public.mouvement m
   where m.ref_cbdoo = p_ref and m.forme = p_forme and m.n > coalesce(p_seq, 0)
     and m.type in ('Vente', 'Vente Box produit', 'Échantillon', 'Cadeau', 'Échange', 'Renvoi',
                    'Annulation vente', 'Retour')
$$;

/* ======================================================================================
   2. The alert inputs, same signatures as 0501.
   ====================================================================================== */

-- Local, box and total grams from the bags (decision 4): non-special bags, not Vide.
create or replace function app.stock_ref(p_ref text)
  returns table (local_g integer, box_g integer, total_g integer)
  language sql
  stable
  set search_path = public, pg_catalog
as $$
  select
    coalesce(sum(s.poids_g) filter (where s.lieu = 'En stock local'), 0)::integer,
    coalesce(sum(s.poids_g) filter (where s.lieu = 'Au box'), 0)::integer,
    coalesce(sum(s.poids_g) filter (where s.lieu <> 'Vide'), 0)::integer
  from public.sachet s
  where s.ref_cbdoo = p_ref and s.special is null
$$;

comment on function app.stock_ref(text) is
  'Stock pipeline v10: physique (71) split local / box, read from the bags. Same figures as public.v_stock.';

-- Vendables (72): physique minus the exits since the dernier Oui. Never below 0, as in 0501.
create or replace function app.vendable_ref(p_ref text)
  returns integer
  language sql
  stable
  set search_path = public, pg_catalog
as $$
  select greatest(0,
    (select total_g from app.stock_ref(p_ref))
    - app.sorties_depuis(p_ref,
        coalesce((select r.dernier_oui_seq from public.reference r where r.ref_cbdoo = p_ref), 0),
        app.forme_produit(p_ref)))
$$;

comment on function app.vendable_ref(text) is
  'Stock pipeline v10: vendables (72) = physique - exits since the dernier Oui, floored at 0. Same figure as public.v_stock.vendables_g.';

-- Grams sold per day over 30 days: Vente and Vente Box produit minus Annulation vente, for
-- the product's forme. Null with no sales, as in 0501.
create or replace function app.vitesse_vente(p_ref text, p_aujourdhui date)
  returns numeric
  language sql
  stable
  set search_path = public, pg_catalog
as $$
  select case when x.g > 0 then x.g / 30.0 end
    from (select -sum(m.quantite_g) as g
            from public.mouvement m
           where m.ref_cbdoo = p_ref and m.forme = app.forme_produit(p_ref)
             and m.date > p_aujourdhui - 30
             and m.type in ('Vente', 'Vente Box produit', 'Annulation vente')) x
$$;

-- Rupture estimée: vendables / vitesse (mockup rupture(ref)), at risk within 14 days.
create or replace function app.rupture_ref(p_ref text, p_aujourdhui date default app.aujourd_hui())
  returns table (vitesse numeric, jours integer, date_rupture date, risque boolean)
  language sql
  stable
  set search_path = public, pg_catalog
as $$
  with v as (select app.vitesse_vente(p_ref, p_aujourdhui) as vitesse,
                    app.vendable_ref(p_ref) as vendables)
  select
    round(v.vitesse, 1),
    case when v.vitesse is null then null else floor(v.vendables / v.vitesse)::integer end,
    case when v.vitesse is null then null else p_aujourdhui + floor(v.vendables / v.vitesse)::integer end,
    case when v.vitesse is null then false else floor(v.vendables / v.vitesse)::integer <= 14 end
  from v
$$;

/* ======================================================================================
   3. Réception (decision 5): the ledger follows the order line.
   ====================================================================================== */

-- A line counts in stock when it is "Prêt à produire" (quality control validated, or a
-- dispute ruled accepted), weighed, and carries its Réf. CBDOO (a new product gets it when
-- its name is validated, k_nom_valide, possibly after the labels). Transitions only:
--   not counted -> counted       one Réception row, quantite_recue_kg x 1000;
--   counted     -> not counted   the inverse of the active row (Corriger le contrôle,
--                                Corriger la décision, a Retour that restores the line);
--   counted, ref or weight changed while a row is active: inverse, then a new row.
-- A line counted before the ledger existed (no active row) gets nothing: its bags were
-- counted by J0.
create or replace function app.ligne_stock_reception()
  returns trigger
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_avant    boolean;
  v_apres    boolean;
  v_actif    public.mouvement%rowtype;
  v_g        integer;
  v_remplace boolean := false;
  v_auteur   public.acteur := coalesce(app.role()::text::public.acteur, 'Automatique');
begin
  v_avant := coalesce(old.pret_a_produire = 'Prêt à produire', false) and coalesce(old.quantite_recue_kg, 0) > 0
             and coalesce(btrim(old.ref_cbdoo), '') <> '';
  v_apres := coalesce(new.pret_a_produire = 'Prêt à produire', false) and coalesce(new.quantite_recue_kg, 0) > 0
             and coalesce(btrim(new.ref_cbdoo), '') <> '';
  if not v_avant and not v_apres then
    return null;
  end if;
  v_g := round(coalesce(new.quantite_recue_kg, 0) * 1000);

  select m.* into v_actif
    from public.mouvement m
   where m.ligne_id = new.id and m.type = 'Réception' and m.inverse_de is null
     and not exists (select 1 from public.mouvement i where i.inverse_de = m.n)
   order by m.n desc
   limit 1;

  if v_actif.n is not null then
    if v_apres and v_actif.ref_cbdoo = new.ref_cbdoo and v_actif.quantite_g = v_g then
      return null;
    end if;
    perform app.inverser_mouvement(v_actif.n, v_auteur,
      case when v_apres then 'Réception corrigée' else 'contrôle qualité corrigé, la ligne ne compte plus' end);
    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
    values (v_auteur, app.aujourd_hui(), (clock_timestamp())::time, 'Stock ' || v_actif.ref_cbdoo,
            'Mouvement inverse : Réception', v_actif.quantite_g || ' g', (-v_actif.quantite_g) || ' g', '96',
            new.cmd_id, new.id);
    v_remplace := true;
  end if;

  if v_apres and (not v_avant or v_remplace) then
    perform app.ecrire_mouvement(app.aujourd_hui(), new.ref_cbdoo, app.forme_produit(new.ref_cbdoo), v_g,
                                 'Réception', 'Réception',
                                 coalesce(new.pesee_rec_id || ' · ', '') || 'Batch ' || coalesce(new.batch, ''),
                                 v_auteur, null, null, new.id);
    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col, cmd_id, ligne_id)
    values (v_auteur, app.aujourd_hui(), (clock_timestamp())::time, 'Stock ' || new.ref_cbdoo,
            'Mouvement : Réception', '', '+' || v_g || ' g · Batch ' || coalesce(new.batch, ''), '96',
            new.cmd_id, new.id);
  end if;

  return null;
end;
$$;

revoke execute on function app.ligne_stock_reception() from public, anon, authenticated;

drop trigger if exists ligne_stock_reception on public.ligne;
create trigger ligne_stock_reception
  after update of pret_a_produire, ref_cbdoo, quantite_recue_kg on public.ligne
  for each row execute function app.ligne_stock_reception();

-- J. Labels: one bag per label, the last one at the remainder, so the bags always add up to
-- the weighing. No ledger row (the grams entered at the quality control). Body of 0300
-- without the two 'entrée box' inserts.
create or replace function public.j_imprimer(p_ligne_id uuid) returns void
language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_avant ligne;
  v_c commande;
  v_total_g int;
  v_n int;
  v_reste int;
  v_i int;
  v_sans_ref boolean;
  v_local int;
begin
  select * into v_avant from ligne where id = p_ligne_id for update;
  if not found then raise exception 'Ligne introuvable'; end if;
  if v_avant.pret_a_produire <> 'Prêt à produire' then raise exception 'Ligne pas Prête à produire'; end if;
  if v_avant.etiquettes_imprimees is not null then raise exception 'Étiquettes déjà imprimées'; end if;
  if v_avant.grammage_sachet is null or v_avant.quantite_recue_kg is null then raise exception 'Grammage ou quantité manquant'; end if;
  if not app.peut_modifier('J') then raise exception 'Pas les droits'; end if;

  select * into v_c from commande where id = v_avant.cmd_id;

  v_sans_ref := v_avant.nouveau = 'oui' and v_avant.ref_cbdoo is null;
  v_total_g := round(v_avant.quantite_recue_kg * 1000);
  v_n := floor(v_total_g::numeric / v_avant.grammage_sachet);
  v_reste := v_total_g - v_n * v_avant.grammage_sachet;

  for v_i in 1..v_n loop
    insert into sachet (id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, imprime_le, reimpressions, lieu, version)
    values (v_avant.batch || '-' || v_i, p_ligne_id, v_avant.batch, v_i, v_n + case when v_reste > 0 then 1 else 0 end,
      v_avant.grammage_sachet, case when v_sans_ref then null else v_avant.ref_cbdoo end, 'QR-' || v_avant.batch || '-' || v_i,
      app.aujourd_hui(), 0, 'Au box', 0);
  end loop;
  if v_reste > 0 then
    v_i := v_n + 1;
    insert into sachet (id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, imprime_le, reimpressions, lieu, version)
    values (v_avant.batch || '-' || v_i, p_ligne_id, v_avant.batch, v_i, v_n + 1, v_reste,
      case when v_sans_ref then null else v_avant.ref_cbdoo end, 'QR-' || v_avant.batch || '-' || v_i, app.aujourd_hui(), 0, 'Au box', 0);
  end if;

  if v_avant.repartition is null then
    v_local := least(2, v_n + case when v_reste > 0 then 1 else 0 end);
    update ligne set repartition = jsonb_build_object('local', v_local, 'box', (v_n + case when v_reste > 0 then 1 else 0 end) - v_local, 'par', 'Automatique', 'quand', app.aujourd_hui())
    where id = p_ligne_id;
  end if;

  update ligne set etiquettes_imprimees = app.aujourd_hui(), etiquettes_sans_ref = v_sans_ref,
    carton_de_cote = carton_de_cote or v_sans_ref, version = version + 1
  where id = p_ligne_id;

  perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur,
    'Étiquettes imprimées, ' || (v_n + case when v_reste > 0 then 1 else 0 end) || ' Sachet créés (Au box)', '',
    case when v_sans_ref then 'sans Réf. CBDOO, Batch mis de côté dans un carton' else 'avec Réf. CBDOO ' || v_avant.ref_cbdoo end,
    case when v_sans_ref then '69' else (case when v_avant.nouveau = 'oui' then '69' else '50' end) end, null, v_c.id, null, p_ligne_id);
  if v_sans_ref then
    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_avant.ref_fournisseur, 'Batch mis de côté, en attente de la Réf. CBDOO', '', 'carton de côté', '72', null, v_c.id, null, p_ligne_id);
  end if;

  perform reception_action_log('j_imprimer', 'ligne', p_ligne_id::text, v_avant.version,
    jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object(
      'etiquettes_imprimees', null, 'etiquettes_sans_ref', v_avant.etiquettes_sans_ref, 'carton_de_cote', v_avant.carton_de_cote)),
    'des étiquettes sont imprimées');
end;
$$;

-- Body of 0300 without the ledger update (there is no placeholder 'Batch X' row any more:
-- the Réception is written under the real Réf. CBDOO when the name is validated).
create or replace function public.j_reimprimer(p_sachet_id text default null, p_ligne_id uuid default null) returns void
language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_sachet sachet;
  v_ligne ligne;
  v_c commande;
begin
  if not app.peut_modifier('J') then raise exception 'Pas les droits'; end if;

  if p_sachet_id is not null and p_ligne_id is null then
    select * into v_sachet from sachet where id = p_sachet_id for update;
    if not found then raise exception 'Sachet introuvable'; end if;
    select * into v_ligne from ligne where id = v_sachet.ligne_id;
    update sachet set reimpressions = reimpressions + 1, version = version + 1 where id = p_sachet_id;
    perform reception_jl('Commande ' || v_ligne.cmd_id || ' · ligne ' || v_ligne.ref_fournisseur, 'Étiquette réimprimée (abîmée)', '',
      'Sachet ' || v_sachet.n || '/' || v_sachet.total || ', même QR code', '50', null, v_ligne.cmd_id, null, v_ligne.id);
    perform reception_action_log('j_reimprimer', 'sachet', p_sachet_id, v_sachet.version,
      jsonb_build_object('table', 'sachet', 'id', p_sachet_id, 'set', jsonb_build_object('reimpressions', v_sachet.reimpressions)),
      'des étiquettes sont imprimées');

  elsif p_ligne_id is not null and p_sachet_id is null then
    select * into v_ligne from ligne where id = p_ligne_id for update;
    if not found then raise exception 'Ligne introuvable'; end if;
    if not v_ligne.etiquettes_sans_ref or v_ligne.ref_cbdoo is null or v_ligne.etiquettes_recoller then
      raise exception 'Actif seulement à Nom validé';
    end if;
    select * into v_c from commande where id = v_ligne.cmd_id;

    update sachet set ref_cbdoo = v_ligne.ref_cbdoo, version = version + 1 where ligne_id = p_ligne_id;
    update ligne set etiquettes_recoller = true, version = version + 1 where id = p_ligne_id;

    perform reception_jl('Commande ' || v_c.id || ' · ligne ' || v_ligne.ref_fournisseur,
      'Étiquettes réimprimées avec la Réf. CBDOO, mêmes Sachet, même QR code', '', v_ligne.ref_cbdoo || ' · étiquettes à recoller',
      '75', null, v_c.id, null, p_ligne_id);

    insert into tache (id, pour, titre, type, cmd_id, ligne_id, lien, date, heure, ouverte)
    values (gen_random_uuid(), 'LUMECAV', 'Recoller les étiquettes ' || v_ligne.ref_cbdoo || ' · Batch ' || v_ligne.batch, 'recoller', v_c.id, p_ligne_id,
      jsonb_build_object('route', '/etiquettes/' || p_ligne_id), app.aujourd_hui(), current_time, true)
    on conflict do nothing;

    perform reception_action_log('j_reimprimer', 'ligne', p_ligne_id::text, v_ligne.version,
      jsonb_build_object('table', 'ligne', 'id', p_ligne_id, 'set', jsonb_build_object('etiquettes_recoller', false)),
      'des étiquettes sont imprimées');
  else
    raise exception 'Fournir exactement un sachet ou une ligne';
  end if;
end;
$$;

/* ======================================================================================
   4. Scan (decisions 4, 8, 9).
   ====================================================================================== */

-- Box to local: the bag says where it is, no ledger row (column 3). Body of 0708 without the
-- two movements; the 116 task is created for Lukasz too (decision 13).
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

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Sachet ' || p_sachet_id, 'Scan au local : Au box vers En stock local',
          'Au box', 'En stock local' || coalesce(' · ' || v_emplacement, ''), '95');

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

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'm_scan_local', 'sachet', p_sachet_id, v_sachet.version,
          jsonb_build_object('table', 'sachet', 'id', p_sachet_id,
            'set', jsonb_build_object('lieu', 'Au box', 'emplacement', v_sachet.emplacement)));

  return jsonb_build_object('refus', false, 'message', 'passé En stock local', 'avertissement', v_avertissement, 'emplacement', v_emplacement);
end;
$$;

-- The variety's special bag (small bud or trim, sachet spécial 63): created on the first Oui
-- that weighs some, then its poids_g adds up what was put in ("cumulés"). A location marker
-- only: the stock of that forme is the ledger. Returns the bag id.
create or replace function app.deposer_special(p_ref text, p_type text, p_grammes integer)
  returns text
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_id text;
begin
  select id into v_id from public.sachet where ref_cbdoo = p_ref and special = p_type limit 1;
  if v_id is null then
    v_id := p_ref || '-' || upper(left(p_type, 2));
    insert into public.sachet (id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, lieu, special)
    values (v_id, null, null, 1, 1, 0, p_ref, 'QR-' || v_id, 'En stock local', p_type)
    on conflict (id) do nothing;
    insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
    values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
            'Sachet ' || v_id, 'Sachet ' || (case when p_type = 'smallbud' then 'small bud' else 'trim' end) || ' créé pour ' || p_ref,
            '', 'QR QR-' || v_id, '105');
  end if;

  update public.sachet set poids_g = poids_g + p_grammes where id = v_id;
  return v_id;
end;
$$;

-- End of bag, Oui / Non (columns 6 and 7). The Non branch is 0708's. The Oui branch:
--   Attendu 68 = grams of the bags emptied since the dernier Oui - exits since (Vente, Vente
--   Box produit, Échantillon, Cadeau, Échange, Renvoi) + Annulation vente and Retour, for
--   the product's forme. Rows: Fin de sachet -Attendu (none if 0), Small bud +small, Trim
--   +trim. A Small bud product ignores the small, a Trim product both. Écart 69 = Attendu -
--   small - trim, negative allowed ("écart négatif"), never blocking; démarrage while the
--   dernier Oui is J0. dernier_oui_seq becomes the ledger's N° mouvement.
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

  v_forme := app.forme_produit(v_ref);
  if v_forme <> 'big bud' then v_small := 0; end if;
  if v_forme = 'trim' then v_trim := 0; end if;

  select coalesce(sum(s.poids_g), 0), count(*)
    into v_poids, v_groupe_n
    from public.sachet s
   where s.ref_cbdoo = v_ref and s.special is null and s.lieu = 'Vide' and s.ferme_oui is null;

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

  update public.sachet set ferme_oui = v_auj
   where ref_cbdoo = v_ref and special is null and lieu = 'Vide' and ferme_oui is null;

  update public.reference
     set dernier_oui_le = v_auj,
         dernier_oui_seq = (select coalesce(max(n), 0) from public.mouvement),
         dernier_oui_j0 = false,
         version = version + 1
   where ref_cbdoo = v_ref;

  -- created_at from clock_timestamp(): m_corriger_dernier_oui finds "the last answer" by it,
  -- and now() ties every answer of one transaction.
  insert into public.fin_de_sachet (ref_cbdoo, batch, sachet_id, date, qui, reponse, small_g, trim_g, attendu_g, ecart_g, sachets,
                                    demarrage, seq_avant, le_avant, j0_avant, mouvements, created_at)
  values (v_ref, v_sachet.batch, p_sachet_id, v_auj, app.role(), 'Oui', v_small, v_trim, v_attendu, v_ecart, v_groupe_n,
          v_demarrage, v_r.dernier_oui_seq, v_r.dernier_oui_le, v_r.dernier_oui_j0, v_ns, clock_timestamp());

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

-- Corriger the last Oui / Non (decision 9): the Oui's rows get their inverse rows, the
-- special bags give back what was put in, the group reopens and the previous dernier Oui
-- comes back. Never a DELETE on the ledger. Guards and journal as 0708.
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

  select id into v_dernier_scan from public.fin_de_sachet order by created_at desc limit 1;
  if v_dernier_scan is distinct from v_fin.id then
    raise exception 'Impossible : un autre sachet a été scanné depuis' using errcode = '55000';
  end if;

  perform 1 from public.sachet where id = p_sachet_id for update;

  if v_fin.reponse = 'Oui' then
    update public.sachet set ferme_oui = null
     where ref_cbdoo = v_fin.ref_cbdoo and special is null and lieu = 'Vide' and ferme_oui = v_fin.date;

    foreach v_n in array coalesce(v_fin.mouvements, '{}'::bigint[]) loop
      perform app.inverser_mouvement(v_n, v_auteur, 'Oui du sachet ' || p_sachet_id || ' corrigé');
    end loop;

    if coalesce(v_fin.small_g, 0) > 0 then
      update public.sachet set poids_g = greatest(0, poids_g - v_fin.small_g)
       where ref_cbdoo = v_fin.ref_cbdoo and special = 'smallbud';
    end if;
    if coalesce(v_fin.trim_g, 0) > 0 then
      update public.sachet set poids_g = greatest(0, poids_g - v_fin.trim_g)
       where ref_cbdoo = v_fin.ref_cbdoo and special = 'trim';
    end if;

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

revoke all on function public.m_corriger_dernier_oui_impl(text) from public, anon, authenticated;

/* ======================================================================================
   5. Alerts: the rupture task goes to Lukasz too, "Fait" closes both.
   ====================================================================================== */

-- Step 114. Body of 0501; the couper task is created for Karol and Lukasz (decision 13).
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

  perform app.notifier('114', '#stock', array['@Karol', '@Lukasz'], 'Rupture de la variété',
    array['Réf. CBDOO : ' || p_ref, 'Dernier lot : Batch ' || coalesce(v_batch, ''),
          'Box produit concernés : ' || coalesce(v_boxes, 'aucun'), 'Karol, coupe la variété sur le site'],
    'Karol', 'Lukasz', 'Couper ' || p_ref || ' sur le site', 'couper', null, null, null, p_ref,
    jsonb_build_object('screen', 'L', 'arg', 'ref:' || p_ref), app.aujourd_hui());
end;
$$;

-- Mon poste "Fait". Body of the live q_tache_fait_impl (0601); a stock task has a twin for
-- the other of Karol and Lukasz (same type, ref and title), closed with it (decision 13).
create or replace function public.q_tache_fait_impl(p_tache_id uuid)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_t    public.tache;
  v_role public.role_app := app.role();
  v_date date := app.aujourd_hui();
begin
  if not app.peut_modifier('Q') then
    raise exception 'Non autorisé sur l''écran Q' using errcode = '42501';
  end if;

  select * into v_t from public.tache where id = p_tache_id for update;
  if not found then raise exception 'Tâche introuvable'; end if;
  if not v_t.ouverte then raise exception 'Tâche déjà faite'; end if;

  if not app.role_in(v_t.pour) then
    raise exception 'Cette tâche est celle de %', v_t.pour using errcode = '42501';
  end if;

  update public.tache
     set ouverte = false, retiree_le = v_date, raison = 'Fait par ' || v_role::text
   where id = p_tache_id;

  perform app.jl(
    'Mon poste de ' || v_t.pour::text, 'Fait : ' || v_t.titre, 'ouverte', 'faite', '7',
    v_date, null, v_t.cmd_id, v_t.reception_id, v_t.ligne_id
  );

  if v_t.type in ('couper', 'remettre', 'recommander', 'box_alerte', 'option_sb', 'id_woo') then
    update public.tache
       set ouverte = false, retiree_le = v_date, raison = 'Fait par ' || v_role::text
     where ouverte and id <> v_t.id and type = v_t.type
       and coalesce(ref, '') = coalesce(v_t.ref, '') and titre = v_t.titre;
  end if;

  if v_t.type = 'recoller' and v_t.ligne_id is not null then
    perform public.j_recolle_faite(v_t.ligne_id);
  elsif v_t.type = 'couper' and v_t.ref is not null then
    perform public.l_couper_variete(v_t.ref);
  elsif v_t.type = 'remettre' and v_t.ref is not null then
    perform public.l_remettre_en_ligne(v_t.ref);
  end if;
end;
$$;

revoke all on function public.q_tache_fait_impl(uuid) from public, anon, authenticated;

/* ======================================================================================
   6. Mouvements screen: Inventaire only (decision 12, column 18).
   ====================================================================================== */

create or replace function public.n_ajouter_mouvement(p_ref text, p_forme text, p_grammes integer, p_commentaire text)
  returns bigint
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_n bigint;
  v_ref text := nullif(btrim(p_ref), '');
begin
  if not app.peut_modifier('N') then
    raise exception 'Réservé à Mouvements (N)' using errcode = '42501';
  end if;
  if v_ref is null or coalesce(p_grammes, 0) = 0 or coalesce(btrim(p_commentaire), '') = '' then
    raise exception 'Réf. CBDOO, quantité (différente de 0) et commentaire obligatoires' using errcode = '22023';
  end if;
  if p_forme is null or p_forme not in ('big bud', 'small bud', 'trim') then
    raise exception 'Forme : big bud, small bud ou trim' using errcode = '22023';
  end if;

  v_n := app.ecrire_mouvement(app.aujourd_hui(), v_ref, p_forme, p_grammes, 'Inventaire', 'Inventaire',
                              'inventaire ' || to_char(app.aujourd_hui(), 'DD/MM/YYYY'),
                              app.role()::text::public.acteur, p_commentaire);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || v_ref, 'Mouvement ajouté : Inventaire', '',
          p_grammes || ' g ' || p_forme || ' · ' || btrim(p_commentaire), '104');

  perform app.verifier_fin_variete(v_ref, null);

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'n_ajouter_mouvement', 'reference', v_ref,
          'un mouvement de stock est écrit, corrigez par une ligne inverse');
  return v_n;
end;
$$;

/* ======================================================================================
   7. SAV (decisions 10 and 11).
   ====================================================================================== */

-- Columns 9 to 12. What the CRM SAV webhook writes: one row (source SAV, auteur Jay) and one
-- instruction for the future CRM Expédition. Annulation vente only on an exported order.
create or replace function public.n_sav(
  p_type      text,
  p_ref       text,
  p_grammes   integer,
  p_reference text,
  p_forme     text default null
)
  returns bigint
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref   text := nullif(btrim(p_ref), '');
  v_cmd   text := nullif(btrim(p_reference), '');
  v_forme text := coalesce(nullif(btrim(p_forme), ''), app.forme_produit(p_ref));
  v_n     bigint;
  v_msg   text;
begin
  perform app.refuser_simulation_en_production();

  if coalesce(auth.role(), '') <> 'service_role' and not app.peut_modifier('N') then
    raise exception 'Réservé à Mouvements (N)' using errcode = '42501';
  end if;
  if p_type is null or p_type not in ('Annulation vente', 'Échantillon', 'Cadeau', 'Échange', 'Renvoi') then
    raise exception 'Type SAV : Annulation vente, Échantillon, Cadeau, Échange ou Renvoi' using errcode = '22023';
  end if;
  if v_ref is null or coalesce(p_grammes, 0) <= 0 then
    raise exception 'Réf. CBDOO et grammes (plus de 0) obligatoires' using errcode = '22023';
  end if;
  if v_forme not in ('big bud', 'small bud', 'trim') then
    raise exception 'Forme : big bud, small bud ou trim' using errcode = '22023';
  end if;

  -- "Seulement pour une commande déjà exportée" (column 9): a Vente or Vente Box produit row
  -- of this variety carries the order.
  if p_type = 'Annulation vente' then
    if v_cmd is null or not exists (
         select 1 from public.mouvement m
          where m.ref_cbdoo = v_ref and m.type in ('Vente', 'Vente Box produit')
            and split_part(m.reference, ' · ', 1) = v_cmd) then
      raise exception 'Annulation refusée : la commande % n''a pas été exportée pour %', coalesce(v_cmd, '(vide)'), v_ref
        using errcode = '55000';
    end if;
  end if;

  v_n := app.ecrire_mouvement(app.aujourd_hui(), v_ref, v_forme,
                              case when p_type = 'Annulation vente' then p_grammes else -p_grammes end,
                              p_type, 'SAV', v_cmd, 'Jay');

  v_msg := case p_type
    when 'Annulation vente' then 'Commande annulée, ne pas envoyer'
    when 'Cadeau'           then 'Ajouter ' || p_grammes || ' g de ' || v_ref || ' en cadeau'
    when 'Échantillon'      then 'Commande SAV à préparer : ' || p_grammes || ' g de ' || v_ref || ' (échantillon)'
    when 'Échange'          then 'Commande SAV à préparer : ' || p_grammes || ' g de ' || v_ref || ' (remplacement)'
    when 'Renvoi'           then 'Commande SAV à préparer : ' || p_grammes || ' g de ' || v_ref || ' (renvoi colis perdu)'
  end;
  insert into public.instruction_expedition (date, commande, message) values (app.aujourd_hui(), v_cmd, v_msg);

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values ('Automatique', app.aujourd_hui(), (clock_timestamp())::time,
          'Stock ' || v_ref, 'Mouvement CRM SAV : ' || p_type, '',
          p_grammes || ' g ' || v_forme || coalesce(' · ' || v_cmd, ''),
          case when p_type = 'Échantillon' then '103' else '104' end);

  perform app.verifier_fin_variete(v_ref, null);

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'n_sav', 'reference', v_ref,
          'un mouvement de stock est écrit, corrigez par une ligne inverse');
  return v_n;
end;
$$;

comment on function public.n_sav(text, text, integer, text, text) is
  'Stock pipeline v10, columns 9 to 12. The future n8n webhook calls it with the service role; '
  'the simulation panel calls it as the signed-in person, simulated clock only (0724).';

-- Column 13, Jay's side: "colis retour attendu" on the order, no stock row.
create or replace function public.n_annoncer_retour(p_commande text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_cmd text := nullif(btrim(p_commande), '');
begin
  perform app.refuser_simulation_en_production();

  if coalesce(auth.role(), '') <> 'service_role' and not app.peut_modifier('N') then
    raise exception 'Réservé à Mouvements (N)' using errcode = '42501';
  end if;
  if v_cmd is null then
    raise exception 'Numéro de commande obligatoire' using errcode = '22023';
  end if;

  insert into public.retour_attendu (commande, date, par)
  values (v_cmd, app.aujourd_hui(), coalesce(app.role()::text::public.acteur, 'Jay'))
  on conflict (commande) do nothing;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (coalesce(app.role()::text::public.acteur, 'Jay'), app.aujourd_hui(), (clock_timestamp())::time,
          'Commande client ' || v_cmd, 'Retour client annoncé', '', 'colis retour attendu', '104');

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'n_annoncer_retour', null, v_cmd,
          'un retour annoncé se retire à la réception du colis');
end;
$$;

-- Column 13, LUMECAV's side (screen F, "Retour client"): one Retour row per resellable
-- product (source Réception), nothing for the others, the announcement removed, a task for
-- Jay and a Slack #stock @Lukasz.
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

  for v_l in select value from jsonb_array_elements(p_lignes) loop
    v_ref := nullif(btrim(v_l ->> 'ref_cbdoo'), '');
    v_g := (v_l ->> 'grammes')::integer;
    if v_ref is null or coalesce(v_g, 0) <= 0 or jsonb_typeof(v_l -> 'revendable') is distinct from 'boolean' then
      raise exception 'Chaque produit : Réf. CBDOO, grammes (plus de 0) et revendable oui / non' using errcode = '22023';
    end if;
    if (v_l ->> 'revendable')::boolean then
      perform app.ecrire_mouvement(app.aujourd_hui(), v_ref, app.forme_produit(v_ref), v_g, 'Retour', 'Réception',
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
    'retour_client', null, null, null, v_cmd, null, app.aujourd_hui());

  foreach v_ref in array coalesce((select array_agg(distinct x) from unnest(v_refs) x), '{}'::text[]) loop
    perform app.verifier_fin_variete(v_ref, null);
  end loop;

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'f_retour_client', null, v_cmd,
          'un mouvement de stock est écrit, corrigez par une ligne inverse');
end;
$$;

/* ======================================================================================
   8. Site (decisions 6 and 7): the LU-13 order export.
   ====================================================================================== */

-- One call per exported order. Lines [{id_woo, variation_g, quantite, option}]. Grams =
-- variation grams x quantity. Matched by reference.id_woo, then fiche_produit.id_woo, then
-- box_produit.id_woo (one Vente Box produit row per variety of that day's composition).
-- Unmatched: the line waits in vente_exportee, Slack #stock @Karol @Lukasz, task for both;
-- l_id_woo writes it. Idempotent on (commande, id_woo, option): a line already exported is
-- counted in "deja" and writes nothing.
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

comment on function public.vente_export(text, jsonb) is
  'Stock pipeline v10, columns 4, 5, 8 (LU-13). The future n8n export calls it with the service '
  'role; the simulation button calls it as the signed-in person, simulated clock only (0724).';

-- Field 74 pasted on the variety page: sets reference.id_woo and writes every export line
-- that was waiting for it. Returns how many lines it wrote.
create or replace function public.l_id_woo(p_ref text, p_id_woo text)
  returns integer
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref    text := nullif(btrim(p_ref), '');
  v_id     text := nullif(btrim(p_id_woo), '');
  v_avant  public.reference%rowtype;
  v_autre  text;
  v_v      public.vente_exportee%rowtype;
  v_n      integer := 0;
  v_auteur public.acteur := coalesce(app.role()::text::public.acteur, 'Automatique');
begin
  if not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;
  if v_ref is null or v_id is null then
    raise exception 'Réf. CBDOO et ID produit WooCommerce obligatoires' using errcode = '22023';
  end if;

  select ref_cbdoo into v_autre from public.reference where id_woo = v_id and ref_cbdoo <> v_ref;
  if v_autre is not null then
    raise exception 'ID produit WooCommerce % déjà collé sur %', v_id, v_autre using errcode = '23505';
  end if;

  insert into public.reference (ref_cbdoo) values (v_ref) on conflict (ref_cbdoo) do nothing;
  select * into v_avant from public.reference where ref_cbdoo = v_ref for update;
  update public.reference set id_woo = v_id, version = version + 1 where ref_cbdoo = v_ref;

  for v_v in
    select * from public.vente_exportee
     where id_woo = v_id and statut = 'en attente'
     order by created_at
     for update
  loop
    if v_v.variation_g is not null then
      perform app.ecrire_mouvement(v_v.date, v_ref,
                                   case when v_v.option = 'small bud' then 'small bud' else app.forme_produit(v_ref) end,
                                   -(v_v.variation_g * v_v.quantite), 'Vente', 'Site', v_v.commande, 'Automatique',
                                   'écrite à la saisie de l''ID produit WooCommerce');
      update public.vente_exportee set statut = 'écrite', ref_cbdoo = v_ref where id = v_v.id;
      v_n := v_n + 1;
    end if;
  end loop;

  update public.tache set ouverte = false, retiree_le = app.aujourd_hui(), raison = 'ID produit WooCommerce collé'
   where ouverte and type = 'id_woo' and ref = v_id;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (v_auteur, app.aujourd_hui(), (clock_timestamp())::time, 'Stock ' || v_ref, 'ID produit WooCommerce',
          coalesce(v_avant.id_woo, ''), v_id || case when v_n > 0 then ' · ' || v_n || ' ligne(s) Vente écrite(s)' else '' end, '100');

  if v_n > 0 then
    perform app.verifier_fin_variete(v_ref, null);
    insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
    values (auth.uid(), app.role(), 'l_id_woo', 'reference', v_ref,
            'un mouvement de stock est écrit, corrigez par une ligne inverse');
  else
    insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
    values (auth.uid(), app.role(), 'l_id_woo', 'reference', v_ref, v_avant.version,
            jsonb_build_object('table', 'reference', 'id', v_ref, 'set', jsonb_build_object('id_woo', v_avant.id_woo)));
  end if;
  return v_n;
end;
$$;

-- Réachat: the taux de recommande of a variety (column 17).
create or replace function public.l_taux_recommande(p_ref text, p_taux numeric)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref   text := nullif(btrim(p_ref), '');
  v_avant public.reference%rowtype;
begin
  if not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;
  if v_ref is null or (p_taux is not null and p_taux < 0) then
    raise exception 'Réf. CBDOO obligatoire, taux de recommande de 0 ou plus' using errcode = '22023';
  end if;

  insert into public.reference (ref_cbdoo) values (v_ref) on conflict (ref_cbdoo) do nothing;
  select * into v_avant from public.reference where ref_cbdoo = v_ref for update;
  update public.reference set taux_recommande = p_taux, version = version + 1 where ref_cbdoo = v_ref;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (app.role()::text::public.acteur, app.aujourd_hui(), (clock_timestamp())::time, 'Stock ' || v_ref,
          'Taux de recommande', coalesce(v_avant.taux_recommande::text, ''), coalesce(p_taux::text, ''), '');

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, scope_version, inverse)
  values (auth.uid(), app.role(), 'l_taux_recommande', 'reference', v_ref, v_avant.version,
          jsonb_build_object('table', 'reference', 'id', v_ref, 'set', jsonb_build_object('taux_recommande', v_avant.taux_recommande)));
end;
$$;

/* ======================================================================================
   9. Inventaire: J0 (column 20) and the opened bags (column 22).
   ====================================================================================== */

-- J0, once: one Inventaire row per variety and forme so that théorique = physique that day
-- (non-empty, non-special bags for the product's forme; the variety's special small bud and
-- trim bags, weighed and written on their label at column 19, for those formes). Rows written
-- before J0 are compensated, so the day's théorique is the bags whatever came earlier. The
-- dernier Oui of every variety becomes J0 (dernier_oui_j0 true: the first Oui is a
-- démarrage) and bags already emptied are closed. Refuses if a J0 row exists.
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
begin
  if p_date is null or p_auteur is null then
    raise exception 'J0 : date et auteur obligatoires' using errcode = '22023';
  end if;
  if exists (select 1 from public.mouvement where type = 'Inventaire' and reference like 'J0 %') then
    raise exception 'J0 déjà écrit : le stock de départ ne s''écrit qu''une fois' using errcode = '55000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('app.j0_stock', 0));

  v_ref_j0 := 'J0 ' || to_char(p_date, 'DD/MM/YYYY');

  insert into public.reference (ref_cbdoo)
  select distinct s.ref_cbdoo from public.sachet s where s.ref_cbdoo is not null
  on conflict (ref_cbdoo) do nothing;

  for v_r in
    with sacs as (
      select s.ref_cbdoo,
             case s.special when 'smallbud' then 'small bud' when 'trim' then 'trim'
                            else app.forme_produit(s.ref_cbdoo) end as forme,
             sum(s.poids_g) as g
        from public.sachet s
       where s.ref_cbdoo is not null and s.lieu <> 'Vide'
       group by 1, 2
    ),
    lignes as (
      select m.ref_cbdoo, m.forme, sum(m.quantite_g) as g from public.mouvement m group by 1, 2
    )
    select coalesce(s.ref_cbdoo, l.ref_cbdoo) as ref_cbdoo, coalesce(s.forme, l.forme) as forme,
           coalesce(s.g, 0)::integer - coalesce(l.g, 0)::integer as ecart
      from sacs s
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
          v_n || ' ligne(s) Inventaire · ' || v_ref_j0, '104');
  return v_n;
end;
$$;

comment on function app.j0_stock(date, public.acteur) is
  'Stock pipeline v10, column 20: the one-off starting stock. Called by the go-live tool (deploy/stock-j0.*) and the seed.';

-- Column 22: an opened bag is weighed and labelled. The bag (En stock local, at its weight),
-- an Inventaire row of the same weight, and the dernier Oui of the variety moves to today
-- (from now on every écart counts, so dernier_oui_j0 goes false).
create or replace function public.l_sac_entame(p_ref text, p_poids integer, p_sachet_id text)
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_ref    text := nullif(btrim(p_ref), '');
  v_id     text := nullif(btrim(p_sachet_id), '');
  v_auj    date := app.aujourd_hui();
  v_auteur public.acteur := coalesce(app.role()::text::public.acteur, 'Automatique');
  v_batch  text;
  v_empl   text;
begin
  if not app.peut_modifier('L') then
    raise exception 'Réservé à Stock (L)' using errcode = '42501';
  end if;
  if v_ref is null or v_id is null or coalesce(p_poids, 0) <= 0 then
    raise exception 'Réf. CBDOO, sachet et poids (plus de 0) obligatoires' using errcode = '22023';
  end if;
  if exists (select 1 from public.sachet where id = v_id or qr = v_id) then
    raise exception 'Sachet % déjà connu', v_id using errcode = '23505';
  end if;

  insert into public.reference (ref_cbdoo) values (v_ref) on conflict (ref_cbdoo) do nothing;
  perform 1 from public.reference where ref_cbdoo = v_ref for update;
  select emplacement into v_empl from public.reference where ref_cbdoo = v_ref;
  select batch into v_batch from public.sachet
   where ref_cbdoo = v_ref and special is null and batch is not null
   order by imprime_le desc nulls last, created_at desc limit 1;

  insert into public.sachet (id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, imprime_le, lieu, emplacement)
  values (v_id, null, v_batch, null, null, p_poids, v_ref, v_id, v_auj, 'En stock local', v_empl);

  perform app.ecrire_mouvement(v_auj, v_ref, app.forme_produit(v_ref), p_poids, 'Inventaire', 'Inventaire',
                               'sachets entamés', v_auteur, 'sac entamé pesé le ' || to_char(v_auj, 'DD/MM/YYYY'), v_id);

  update public.sachet set ferme_oui = v_auj
   where ref_cbdoo = v_ref and special is null and lieu = 'Vide' and ferme_oui is null;
  update public.reference
     set dernier_oui_le = v_auj,
         dernier_oui_seq = (select coalesce(max(n), 0) from public.mouvement),
         dernier_oui_j0 = false,
         version = version + 1
   where ref_cbdoo = v_ref;

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values (v_auteur, v_auj, (clock_timestamp())::time, 'Sachet ' || v_id, 'Sac entamé pesé et étiqueté', '',
          v_ref || ' · ' || p_poids || ' g · En stock local', '104');

  insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, externe)
  values (auth.uid(), app.role(), 'l_sac_entame', 'sachet', v_id,
          'un mouvement de stock est écrit, corrigez par une ligne inverse');
end;
$$;

/* ======================================================================================
   10. Privileges. app functions: owner only (0716 convention), none is called by a policy
       or a view (v_stock inlines its arithmetic). Public RPCs: authenticated, plus the
       service role for the webhooks.
   ====================================================================================== */

revoke execute on function app.forme_produit(text) from public, anon, authenticated;
revoke execute on function app.ecrire_mouvement(date, text, text, integer, text, text, text, public.acteur, text, text, uuid, bigint) from public, anon, authenticated;
revoke execute on function app.inverser_mouvement(bigint, public.acteur, text) from public, anon, authenticated;
revoke execute on function app.sorties_depuis(text, bigint, text) from public, anon, authenticated;
revoke execute on function app.deposer_special(text, text, integer) from public, anon, authenticated;
revoke execute on function app.j0_stock(date, public.acteur) from public, anon, authenticated;
revoke execute on function app.stock_ref(text) from public, anon, authenticated;
revoke execute on function app.vendable_ref(text) from public, anon, authenticated;
revoke execute on function app.vitesse_vente(text, date) from public, anon, authenticated;
revoke execute on function app.rupture_ref(text, date) from public, anon, authenticated;
grant execute on function app.j0_stock(date, public.acteur) to service_role;

revoke execute on function public.n_ajouter_mouvement(text, text, integer, text) from public, anon;
revoke execute on function public.n_sav(text, text, integer, text, text)          from public, anon;
revoke execute on function public.n_annoncer_retour(text)                         from public, anon;
revoke execute on function public.f_retour_client(text, jsonb)                    from public, anon;
revoke execute on function public.vente_export(text, jsonb)                       from public, anon;
revoke execute on function public.l_id_woo(text, text)                            from public, anon;
revoke execute on function public.l_taux_recommande(text, numeric)                from public, anon;
revoke execute on function public.l_sac_entame(text, integer, text)               from public, anon;

grant execute on function public.n_ajouter_mouvement(text, text, integer, text) to authenticated;
grant execute on function public.n_sav(text, text, integer, text, text)          to authenticated, service_role;
grant execute on function public.n_annoncer_retour(text)                         to authenticated, service_role;
grant execute on function public.f_retour_client(text, jsonb)                    to authenticated;
grant execute on function public.vente_export(text, jsonb)                       to authenticated, service_role;
grant execute on function public.l_id_woo(text, text)                            to authenticated;
grant execute on function public.l_taux_recommande(text, numeric)                to authenticated;
grant execute on function public.l_sac_entame(text, integer, text)               to authenticated;
