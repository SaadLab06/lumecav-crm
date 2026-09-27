-- 0727_stock_v10_suite.sql
-- Wave 13, lane 13.1 follow-up: closes the open items of docs/wave13/13.1-sql.md section 6
-- and what else was found half done in the stock v10 database layer. 0725 and 0726 are
-- committed and stay untouched: every change here is create or replace, an added column, or
-- an added function. No column or RPC the front relies on is renamed (plan section 2 and the
-- report's section 3 are frozen).
--
--   1. app.j0_stock counts a validated line without bags yet (labels not printed) in its
--      variety's J0 Inventaire, and a bag printed before its new product was named under the
--      line's Réf. CBDOO.
--   2. v_stock.categorie and v_reachat.transit_g read public.ligne through two narrow
--      SECURITY DEFINER helpers (app.categorie_ref, app.transit_ref), so LUMECAV (L without
--      A) reads what Lukasz reads. Both views now return rows only to a caller holding L, or
--      to a caller with no profile (postgres, the service role).
--   3. The retour_client task for Jay carries lien {"screen": "N"}, the shape of the other
--      stock tasks; open ones written by 0726 are patched.
--   4. m_scan_vide refuses a special bag: "Sachet spécial : jamais vide".
--   5. fin_de_sachet.sachets_fermes: the bags a Oui closed; Corriger reopens exactly those.
--   6. (deploy/nettoyage-test.sql, not here.)
--   7. box_composition.seq: app.derniere_composition breaks a same-transaction tie on
--      insertion order.
--   8. Also: "Fait" on a stock task closes the other person's open task of the same type and
--      Réf. CBDOO whatever its title (a job and an alert may title them differently);
--      f_retour_client takes an optional forme per line; app.apres_vente, dead since 0726,
--      is dropped.
--
-- Guards through app.peut_modifier(<screen>) only, search_path pinned on every function
-- (0704, pgTAP 05). Re-appliable with psql. Never an em dash.

/* ---------- 1. columns ---------- */

alter table public.fin_de_sachet add column if not exists sachets_fermes text[];
comment on column public.fin_de_sachet.sachets_fermes is
  'Ids of the bags this Oui closed (ferme_oui). m_corriger_dernier_oui reopens exactly these (0727).';

alter table public.box_composition add column if not exists seq bigint generated always as identity;
comment on column public.box_composition.seq is
  'Insertion order. Breaks the (date, created_at) tie of two compositions written in one transaction (0727).';
revoke all on sequence public.box_composition_seq_seq from anon, authenticated;

/* ---------- 7. the composition of the day, deterministic ---------- */

create or replace function app.derniere_composition(p_box_id text)
  returns uuid
  language sql
  stable
  set search_path = public, pg_catalog
as $$
  select id from public.box_composition
   where box_produit_id = p_box_id and date <= app.aujourd_hui()
   order by date desc, created_at desc, seq desc
   limit 1
$$;

/* ---------- 2. categorie and transit for every reader of the views ---------- */

-- The catégorie of the variety's latest batched line (dernierBatchRef, same ordering as
-- m_scan_local and verifier_fin_variete). Reads ligne as the owner: ligne is readable only
-- with screen A, the Stock screen is L.
create or replace function app.categorie_ref(p_ref text)
  returns text
  language sql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
  select l.categorie from public.ligne l
   where l.ref_cbdoo = p_ref and l.batch is not null
   order by coalesce(l.etiquettes_imprimees, l.date_creation_ligne) desc nulls last, l.created_at desc
   limit 1
$$;

-- En transit (column 17): grams of supplier lines paid and not received yet.
create or replace function app.transit_ref(p_ref text)
  returns integer
  language sql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
  select coalesce(sum(l.quantite_kg * 1000), 0)::integer
    from public.ligne l
    join public.commande c on c.id = l.cmd_id
   where l.ref_cbdoo = p_ref
     and c.statut in ('Payé', 'Expédié', 'Réception en cours')
     and l.quantite_recue_kg is null
     and coalesce(l.pret_a_produire, '') <> 'Pas reçu'
$$;

comment on function app.categorie_ref(text) is
  'SECURITY DEFINER on purpose: v_stock (security_invoker) shows the catégorie to Stock (L) readers who cannot read ligne (A). One text, nothing else of the line.';
comment on function app.transit_ref(text) is
  'SECURITY DEFINER on purpose: v_reachat shows the grams in transit to Stock (L) readers who cannot read ligne (A). One number per Réf. CBDOO.';

revoke execute on function app.categorie_ref(text) from public, anon;
revoke execute on function app.transit_ref(text) from public, anon;
grant execute on function app.categorie_ref(text) to authenticated, service_role;
grant execute on function app.transit_ref(text) to authenticated, service_role;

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
    case when c.vitesse is not null
         then floor(greatest(0, c.physique_g - c.sorties_depuis_oui_g) / c.vitesse)::integer end as jours_restants,
    (c.physique_g - c.sorties_depuis_oui_g) <= 0 or (c.nb_local + c.nb_box) = 0 as en_rupture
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
  not f.en_rupture and (f.nb_local + f.nb_box) <= 2 as derniers_sachets,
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
  (12 - extract(month from p.auj))::integer as mois_restants,
  (coalesce(v.g, 0) * (12 - extract(month from p.auj)))::integer as necessaire_g,
  s.physique_g,
  coalesce(t.g, 0)::integer as transit_g,
  greatest(0, coalesce(v.g, 0) * (12 - extract(month from p.auj)) - s.physique_g - coalesce(t.g, 0))::integer as a_racheter_g,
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

/* ---------- 4. a special bag is never empty ---------- */

-- Body of 0501; a special bag (small bud or trim of a variety, sachet spécial 63) is refused
-- before anything is written (it used to be closed with an automatic Non).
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

/* ---------- 5. the Oui remembers the bags it closed ---------- */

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

  -- 0727: the ids of the bags this Oui closes, so Corriger reopens exactly them.
  with f as (
    update public.sachet set ferme_oui = v_auj
     where ref_cbdoo = v_ref and special is null and lieu = 'Vide' and ferme_oui is null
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
    -- 0727: exactly the bags this Oui closed. A row written before 0727 has no list and
    -- falls back to the bags closed that day.
    if v_fin.sachets_fermes is not null then
      update public.sachet set ferme_oui = null where id = any(v_fin.sachets_fermes);
    else
      update public.sachet set ferme_oui = null
       where ref_cbdoo = v_fin.ref_cbdoo and special is null and lieu = 'Vide' and ferme_oui = v_fin.date;
    end if;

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

/* ---------- 3 and 8. customer return: lien to screen N, optional forme ---------- */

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

  for v_l in select value from jsonb_array_elements(p_lignes) loop
    v_ref := nullif(btrim(v_l ->> 'ref_cbdoo'), '');
    v_g := (v_l ->> 'grammes')::integer;
    if v_ref is null or coalesce(v_g, 0) <= 0 or jsonb_typeof(v_l -> 'revendable') is distinct from 'boolean' then
      raise exception 'Chaque produit : Réf. CBDOO, grammes (plus de 0) et revendable oui / non' using errcode = '22023';
    end if;
    -- 0727: an optional forme per line (the variety's small bud option comes back as small bud).
    v_forme := coalesce(nullif(btrim(v_l ->> 'forme'), ''), app.forme_produit(v_ref));
    if v_forme not in ('big bud', 'small bud', 'trim') then
      raise exception 'Forme : big bud, small bud ou trim' using errcode = '22023';
    end if;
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

-- The retour_client tasks 0726 wrote without a lien.
update public.tache set lien = jsonb_build_object('screen', 'N')
 where type = 'retour_client' and lien is null;

/* ---------- 8. "Fait" closes the twin whatever its title ---------- */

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
       and coalesce(ref, '') = coalesce(v_t.ref, '');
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

/* ---------- 1. J0 counts validated lines that have no bag yet ---------- */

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
  union
  select distinct l.ref_cbdoo from public.ligne l
   where l.pret_a_produire = 'Prêt à produire' and coalesce(btrim(l.ref_cbdoo), '') <> ''
  on conflict (ref_cbdoo) do nothing;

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
       group by 1, 2
    ),
    -- 0727: a line validated (Prêt à produire, weighed, Réf. CBDOO set) whose labels are
    -- not printed yet has no bag: its grams are stock all the same, and the bags catch up
    -- in physique when j_imprimer prints them.
    sans_sac as (
      select l.ref_cbdoo, app.forme_produit(l.ref_cbdoo) as forme,
             sum(round(l.quantite_recue_kg * 1000)) as g
        from public.ligne l
       where l.pret_a_produire = 'Prêt à produire' and coalesce(l.quantite_recue_kg, 0) > 0
         and coalesce(btrim(l.ref_cbdoo), '') <> ''
         and not exists (select 1 from public.sachet s where s.ligne_id = l.id)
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
          v_n || ' ligne(s) Inventaire · ' || v_ref_j0, '104');
  return v_n;
end;
$$;

/* ---------- 8. dead code ---------- */

-- 0501's hook after a sale; its only caller (vente_webhook_impl) was dropped by 0726.
drop function if exists app.apres_vente(text);

/* ---------- privileges (create or replace keeps them; restated for a first apply) ---------- */

revoke all on function public.m_corriger_dernier_oui_impl(text) from public, anon, authenticated;
revoke all on function public.q_tache_fait_impl(uuid) from public, anon, authenticated;
revoke execute on function app.j0_stock(date, public.acteur) from public, anon, authenticated;
grant execute on function app.j0_stock(date, public.acteur) to service_role;
revoke execute on function app.derniere_composition(text) from public, anon;
revoke execute on function public.f_retour_client(text, jsonb) from public, anon;
grant execute on function public.f_retour_client(text, jsonb) to authenticated;
revoke execute on function public.m_scan_vide(text) from public, anon;
grant execute on function public.m_scan_vide(text) to authenticated;
