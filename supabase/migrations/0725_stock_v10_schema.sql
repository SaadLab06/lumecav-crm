-- 0725_stock_v10_schema.sql
-- Wave 13, lane 13.1: the stock model of the stock pipeline v10 (pipeline-stock-v1-10.html),
-- schema half. docs/wave13/plan.md sections 1 and 2 are the contract; 0726 holds the
-- functions that write and read what this file creates.
--
-- 1. The v2-58 ledger and sales tables are renamed mouvement_v58 and vente_v58, kept
--    read-only for the record (nothing reads them), and v_stock_ref / app.signe_mouvement,
--    which only served them, are dropped. No history is imported (pipeline column 20).
-- 2. A new append-only public.mouvement: one row per event, signed grams, 13 types, each
--    tied to its one source by a check constraint. UPDATE, DELETE and TRUNCATE are refused
--    by trigger for everyone, service role and Admin included, unless the transaction has
--    set app.purge = 'on' (deploy/nettoyage-test.sql and deploy/mise-en-service.sql only).
--    A mistake is fixed by an inverse row (inverse_de).
-- 3. reference gains id_woo (field 74), taux_recommande and dernier_oui_j0; fin_de_sachet
--    gains what a correction needs to restore the previous dernier Oui.
-- 4. New tables: vente_exportee (the LU-13 export lines, including the ones waiting for an
--    ID produit WooCommerce), instruction_expedition (what the SAV sends to the future CRM
--    Expédition), retour_attendu and retour_client (pipeline column 13).
-- 5. Views v_stock and v_reachat: every stock figure the screens show, computed once, in
--    SQL, security_invoker so the caller's RLS still applies.
--
-- RLS: SELECT only, the 0009 pattern; no write privilege for authenticated or anon on any
-- of these tables (0712 pattern). Every write goes through a SECURITY DEFINER RPC in 0726.
-- Never an em dash.

/* ---------- 1. the v2-58 stock tables step aside ---------- */

drop view if exists public.v_stock_ref;
drop function if exists app.signe_mouvement(text);

alter table public.mouvement rename to mouvement_v58;
alter table public.mouvement_v58 rename constraint mouvement_pkey to mouvement_v58_pkey;
alter table public.mouvement_v58 rename constraint mouvement_sachet_id_fkey to mouvement_v58_sachet_id_fkey;
alter table public.mouvement_v58 rename constraint mouvement_type_check to mouvement_v58_type_check;
alter index public.mouvement_ref_date_idx rename to mouvement_v58_ref_date_idx;
alter index public.mouvement_sachet_id_idx rename to mouvement_v58_sachet_id_idx;

alter table public.vente rename to vente_v58;
alter table public.vente_v58 rename constraint vente_pkey to vente_v58_pkey;
alter table public.vente_v58 rename constraint vente_box_produit_id_fkey to vente_v58_box_produit_id_fkey;
alter table public.vente_v58 rename constraint vente_option_vente_check to vente_v58_option_vente_check;
alter index public.vente_ref_date_idx rename to vente_v58_ref_date_idx;
alter index public.vente_box_produit_id_idx rename to vente_v58_box_produit_id_idx;

comment on table public.mouvement_v58 is
  'The v2-58 stock ledger, frozen by wave 13 (0725). Read by nothing; kept for the record.';
comment on table public.vente_v58 is
  'The v2-58 sales table (written at payment), frozen by wave 13 (0725). Read by nothing; kept for the record.';

drop policy if exists mouvement_select on public.mouvement_v58;
drop policy if exists vente_select on public.vente_v58;
revoke all on public.mouvement_v58, public.vente_v58 from authenticated, anon;

/* ---------- 2. the ledger ---------- */

create table public.mouvement (
  n            bigint generated always as identity primary key,
  date         date not null,
  ref_cbdoo    text not null,
  forme        text not null check (forme in ('big bud', 'small bud', 'trim')),
  quantite_g   integer not null check (quantite_g <> 0),
  type         text not null check (type in (
                 'Réception', 'Vente', 'Vente Box produit', 'Fin de sachet', 'Small bud', 'Trim',
                 'Annulation vente', 'Échantillon', 'Cadeau', 'Échange', 'Renvoi', 'Retour',
                 'Inventaire')),
  source       text not null check (source in ('Réception', 'Site', 'Scan', 'SAV', 'Inventaire')),
  reference    text,
  auteur       public.acteur not null,
  commentaire  text,
  sachet_id    text references public.sachet (id),
  ligne_id     uuid references public.ligne (id),
  inverse_de   bigint unique references public.mouvement (n),
  created_at   timestamptz not null default now(),
  -- "Le CRM refuse une ligne dont le type ne va pas avec la source" (column 15).
  constraint mouvement_type_source check (
    case type
      when 'Réception'         then source = 'Réception'
      when 'Retour'            then source = 'Réception'
      when 'Vente'             then source = 'Site'
      when 'Vente Box produit' then source = 'Site'
      when 'Fin de sachet'     then source = 'Scan'
      when 'Small bud'         then source = 'Scan'
      when 'Trim'              then source = 'Scan'
      when 'Annulation vente'  then source = 'SAV'
      when 'Échantillon'       then source = 'SAV'
      when 'Cadeau'            then source = 'SAV'
      when 'Échange'           then source = 'SAV'
      when 'Renvoi'            then source = 'SAV'
      when 'Inventaire'        then source = 'Inventaire'
      else false
    end),
  -- Column 18: "Commentaire 17 obligatoire".
  constraint mouvement_inventaire_commentaire check (
    type <> 'Inventaire' or coalesce(btrim(commentaire), '') <> ''),
  -- ligne_id is the Réception's order line, and only that.
  constraint mouvement_ligne_reception check (ligne_id is null or type = 'Réception')
);

comment on table public.mouvement is
  'Stock pipeline v10 ledger (fields 52 to 59, 6, 17). Append-only: every event adds a row, '
  'a mistake is corrected by an inverse row (inverse_de). The stock of a variety is the sum '
  'of its rows per forme. Written only through app.ecrire_mouvement (0726).';
comment on column public.mouvement.n is 'Field 52, N° mouvement. dernier_oui_seq points at it.';
comment on column public.mouvement.quantite_g is 'Field 54, signed grams: + in, - out.';
comment on column public.mouvement.inverse_de is
  'The row this one cancels (same Réf. CBDOO, forme, type and source, opposite grams). A row is inverted at most once.';

create index mouvement_ref_forme_n_idx on public.mouvement (ref_cbdoo, forme, n);
create index mouvement_sachet_id_idx   on public.mouvement (sachet_id);
create index mouvement_ligne_id_idx    on public.mouvement (ligne_id);
create index mouvement_date_idx        on public.mouvement (date);

-- Append-only. The only bypass is a transaction-local app.purge = 'on', which the two test
-- data scripts in deploy/ set and nothing else does.
create function app.mouvement_append_only()
  returns trigger
  language plpgsql
  set search_path = pg_catalog
as $$
begin
  if coalesce(current_setting('app.purge', true), '') = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  raise exception 'Mouvements : une ligne ne se modifie pas et ne s''efface pas, corrigez par une ligne inverse'
    using errcode = '55000';
end;
$$;

comment on function app.mouvement_append_only() is
  'Refuses UPDATE, DELETE and TRUNCATE on public.mouvement for every role, unless the '
  'transaction set app.purge = ''on'' (deploy/nettoyage-test.sql, deploy/mise-en-service.sql).';

create trigger mouvement_append_only
  before update or delete on public.mouvement
  for each row execute function app.mouvement_append_only();

create trigger mouvement_append_only_truncate
  before truncate on public.mouvement
  for each statement execute function app.mouvement_append_only();

-- Structural checks a CHECK constraint cannot express, on every insert whoever the writer.
--   * an inverse row mirrors the row it cancels, which is not itself an inverse;
--   * one active Réception per order line (decision 5). The plan's partial unique index on
--     ligne_id cannot hold once a corrected quality control is validated again (the
--     original row stays, its inverse is a second row, the re-validation a third), so the
--     rule is enforced here: no new Réception while an un-inverted one exists for the line.
create function app.mouvement_verifier()
  returns trigger
  language plpgsql
  set search_path = public, pg_catalog
as $$
declare
  v_orig public.mouvement%rowtype;
begin
  if new.inverse_de is not null then
    select * into v_orig from public.mouvement where n = new.inverse_de;
    if not found then
      raise exception 'Ligne inverse : le mouvement % n''existe pas', new.inverse_de using errcode = '23503';
    end if;
    if v_orig.inverse_de is not null then
      raise exception 'Une ligne inverse ne s''inverse pas (mouvement %)', v_orig.n using errcode = '23514';
    end if;
    if new.ref_cbdoo <> v_orig.ref_cbdoo or new.forme <> v_orig.forme or new.type <> v_orig.type
       or new.source <> v_orig.source or new.quantite_g <> -v_orig.quantite_g
       or new.ligne_id is distinct from v_orig.ligne_id then
      raise exception 'Ligne inverse : elle doit reprendre la Réf. CBDOO, la forme, le type et la source du mouvement %, en grammes opposés', v_orig.n
        using errcode = '23514';
    end if;
    return new;
  end if;

  if new.type = 'Réception' then
    if new.ligne_id is null then
      raise exception 'Une ligne Réception porte sa ligne de commande' using errcode = '23514';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('mouvement_reception:' || new.ligne_id::text, 0));
    if exists (select 1 from public.mouvement m
                where m.ligne_id = new.ligne_id and m.type = 'Réception' and m.inverse_de is null
                  and not exists (select 1 from public.mouvement i where i.inverse_de = m.n)) then
      raise exception 'Réception déjà écrite pour cette ligne : corrigez-la par une ligne inverse d''abord'
        using errcode = '23505';
    end if;
  end if;
  return new;
end;
$$;

create trigger mouvement_verifier
  before insert on public.mouvement
  for each row execute function app.mouvement_verifier();

/* ---------- 3. columns on reference and fin_de_sachet ---------- */

alter table public.reference
  add column id_woo text unique,
  add column taux_recommande numeric,
  add column dernier_oui_j0 boolean not null default true;

-- dernier_oui_seq was a count of v2-58 sales; it is now the ledger's N° mouvement (bigint).
-- No history is imported, so every reference starts from the beginning of the new ledger.
alter table public.reference alter column dernier_oui_seq type bigint;
update public.reference set dernier_oui_seq = 0, dernier_oui_j0 = true;

comment on column public.reference.id_woo is
  'Field 74, ID produit WooCommerce of the variety, pasted by Karol. vente_export matches on it first.';
comment on column public.reference.taux_recommande is 'Réachat (column 17): taux de recommande, edited by Karol and Lukasz.';
comment on column public.reference.dernier_oui_seq is
  'N° mouvement (field 52) at the last Oui, J0 or sac entamé: exits after it count against the open bag.';
comment on column public.reference.dernier_oui_j0 is
  'True while the dernier Oui is J0 (or no Oui yet): the next Oui''s écart is marked démarrage and does not count.';

alter table public.fin_de_sachet
  add column demarrage boolean not null default false,
  add column seq_avant bigint,
  add column le_avant date,
  add column j0_avant boolean,
  add column mouvements bigint[];

comment on column public.fin_de_sachet.mouvements is
  'N° mouvement of the rows this Oui wrote (Fin de sachet, Small bud, Trim). Corriger writes their inverses.';
comment on column public.fin_de_sachet.seq_avant is
  'reference.dernier_oui_seq before this Oui, restored by m_corriger_dernier_oui (with le_avant and j0_avant).';

/* ---------- 4. new tables ---------- */

create table public.vente_exportee (
  id             uuid primary key default gen_random_uuid(),
  date           date not null,
  commande       text not null,
  id_woo         text not null,
  variation_g    integer check (variation_g > 0),
  quantite       integer not null default 1 check (quantite > 0),
  option         text check (option in ('small bud')),
  ref_cbdoo      text,
  box_produit_id text references public.box_produit (id),
  statut         text not null check (statut in ('écrite', 'en attente')),
  created_at     timestamptz not null default now()
);

create unique index vente_exportee_unique
  on public.vente_exportee (commande, id_woo, (coalesce(option, '')));
create index vente_exportee_box_produit_id_idx on public.vente_exportee (box_produit_id);
create index vente_exportee_attente_idx on public.vente_exportee (id_woo) where statut = 'en attente';

comment on table public.vente_exportee is
  'One row per product line of the LU-13 order export (columns 4, 5, 8). écrite: its Vente or '
  'Vente Box produit rows are in the ledger. en attente: the ID produit WooCommerce matched no '
  'variety; l_id_woo writes it. Box produit rows are the "Box produit exportés" block.';

create table public.instruction_expedition (
  id         uuid primary key default gen_random_uuid(),
  date       date not null,
  commande   text,
  message    text not null,
  created_at timestamptz not null default now()
);

comment on table public.instruction_expedition is
  'What the CRM SAV sends to the future CRM Expédition (columns 9 to 12), shown on the Ventes tab as "Vers le CRM Expédition".';

create table public.retour_attendu (
  commande   text primary key,
  date       date not null,
  par        public.acteur
);

comment on table public.retour_attendu is
  'Column 13: Jay''s announcement that a parcel is coming back. Information only, no stock row.';

create table public.retour_client (
  id         uuid primary key default gen_random_uuid(),
  date       date not null,
  commande   text not null,
  lignes     jsonb not null,
  par        public.acteur,
  created_at timestamptz not null default now()
);

comment on table public.retour_client is
  'Column 13: a customer parcel received by LUMECAV ("Retour client"), [{ref_cbdoo, grammes, revendable}].';

/* ---------- 5. RLS and privileges ---------- */

alter table public.mouvement              enable row level security;
alter table public.mouvement              force  row level security;
alter table public.vente_exportee         enable row level security;
alter table public.vente_exportee         force  row level security;
alter table public.instruction_expedition enable row level security;
alter table public.instruction_expedition force  row level security;
alter table public.retour_attendu         enable row level security;
alter table public.retour_attendu         force  row level security;
alter table public.retour_client          enable row level security;
alter table public.retour_client          force  row level security;

create policy mouvement_select on public.mouvement
  for select to authenticated
  using (app.peut_voir('N') or app.peut_voir('L'));

create policy vente_exportee_select on public.vente_exportee
  for select to authenticated
  using (app.peut_voir('L'));

create policy instruction_expedition_select on public.instruction_expedition
  for select to authenticated
  using (app.peut_voir('L'));

create policy retour_attendu_select on public.retour_attendu
  for select to authenticated
  using (app.peut_voir('F') or app.peut_voir('N'));

create policy retour_client_select on public.retour_client
  for select to authenticated
  using (app.peut_voir('F') or app.peut_voir('N'));

revoke all on public.mouvement, public.vente_exportee, public.instruction_expedition,
              public.retour_attendu, public.retour_client
  from anon;
revoke insert, update, delete, truncate, references, trigger
  on public.mouvement, public.vente_exportee, public.instruction_expedition,
     public.retour_attendu, public.retour_client
  from authenticated;
grant select on public.mouvement, public.vente_exportee, public.instruction_expedition,
                public.retour_attendu, public.retour_client
  to authenticated;
revoke all on sequence public.mouvement_n_seq from anon, authenticated;

-- Trigger functions: nobody calls them directly.
revoke execute on function app.mouvement_append_only() from public, anon, authenticated;
revoke execute on function app.mouvement_verifier()    from public, anon, authenticated;

/* ---------- 6. views ---------- */

-- Every per-variety figure of the Stock screen (pipeline column 14, mockup 06), computed
-- once. Forme 53 is deduced from the name (Small bud..., Trim..., else big bud) inline, so
-- the view needs no app function beyond app.aujourd_hui(). Théorique is per forme of the
-- product; the variety's own small bud and trim stocks are small_bud_g and trim_g.
create view public.v_stock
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
  left join lateral (
    select l.categorie from public.ligne l
     where l.ref_cbdoo = b.ref_cbdoo and l.batch is not null
     order by coalesce(l.etiquettes_imprimees, l.date_creation_ligne) desc nulls last, l.created_at desc
     limit 1) cat on true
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

comment on view public.v_stock is
  'Stock pipeline v10, column 14: one row per Réf. CBDOO. théorique (70) = sum of ledger rows of '
  'the product''s forme; physique (71) = non-empty, non-special bags; vendables (72) = physique '
  'minus the exits since the dernier Oui plus Annulations and Retours; écart = théorique - '
  'vendables. Alerts follow mockup 06. security_invoker: the caller''s RLS applies.';

-- Column 17, Réachat, live. Vendus = last calendar month's Vente and Vente Box produit minus
-- Annulation vente (product forme); nécessaire = vendus x months left to December (mockup 06:
-- 12 - current month); en transit = kg of paid supplier lines not received yet.
create view public.v_reachat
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
left join lateral (
  select sum(l.quantite_kg * 1000) as g
    from public.ligne l
    join public.commande c on c.id = l.cmd_id
   where l.ref_cbdoo = s.ref_cbdoo
     and c.statut in ('Payé', 'Expédié', 'Réception en cours')
     and l.quantite_recue_kg is null
     and coalesce(l.pret_a_produire, '') <> 'Pas reçu') t on true;

comment on view public.v_reachat is
  'Stock pipeline v10, column 17: réachat per Réf. CBDOO, recomputed live. Totals by catégorie are summed by the screen.';

revoke all on public.v_stock, public.v_reachat from anon;
revoke insert, update, delete, truncate, references, trigger on public.v_stock, public.v_reachat from authenticated;
grant select on public.v_stock, public.v_reachat to authenticated, service_role;
