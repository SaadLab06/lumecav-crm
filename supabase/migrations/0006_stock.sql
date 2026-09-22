-- 0006_stock.sql
-- Phases D and E: bags, the stock ledger, sales, per-reference flags, bundles.
--
-- Stock in grams is never stored. It is always sum(mouvement.grammes) signed by
-- movement type, exposed through v_stock_ref (assumption A7). The only two numbers
-- the spec itself keeps as flags (rupture, derniers sachets) live on `reference`.

create table public.sachet (
  id            text primary key,
  ligne_id      uuid references public.ligne (id),
  batch         text,
  n             integer,
  total         integer,
  poids_g       integer not null,
  ref_cbdoo     text,
  qr            text unique,
  imprime_le    date,
  reimpressions integer not null default 0,
  lieu          text not null check (lieu in ('Au box', 'En stock local', 'Vide')),
  emplacement   text,
  plan_id       text,
  vide_le       date,
  ferme_oui     date,
  reste_pese    jsonb,
  special       text check (special in ('smallbud', 'trim')),
  version       integer not null default 0,
  created_at    timestamptz not null default now()
);

comment on column public.sachet.poids_g is
  'Field 40 frozen per bag: ligne.grammage_sachet at the moment the label was printed.';
comment on column public.sachet.emplacement is
  'Slot inside the rented box. Stays null while LU-06 (the box map) is open.';
comment on column public.sachet.special is
  'Set on the reconditioned small bud / trim bags produced at step 105. Those bags are excluded from the stock sums.';

create table public.mouvement (
  id          uuid primary key default gen_random_uuid(),
  date        date not null,
  ref_cbdoo   text not null,
  batch       text,
  sachet_id   text references public.sachet (id),
  type        text not null check (type in (
                'entrée local',
                'entrée box',
                'sortie vide',
                'sortie box',
                'sortie échantillon',
                'perte',
                'retour client',
                'reconditionnement small bud / trim',
                'remplacement',
                'entrée small bud')),
  lieu        text,
  grammes     integer not null,
  qui         public.acteur,
  commentaire text,
  col         text,
  special     boolean not null default false,
  created_at  timestamptz not null default now()
);

comment on table public.mouvement is
  'Append-only stock ledger. TYPES_MVT plus "entrée small bud", which the mockup adds at step 105.';
comment on column public.mouvement.col is
  'Spec step number, the traceability link back to phase-a-crm-horizontal-v2-58-2.html.';
comment on column public.mouvement.special is
  'Small bud / trim movement. Excluded from v_stock_ref so reconditioning never inflates the stock.';

create table public.box_produit (
  id         text primary key,
  nom        text,
  id_woo     text,
  type       text,
  created_at timestamptz not null default now()
);

comment on table public.box_produit is
  'Bundles sold on WooCommerce. A sale of one explodes into its composition at read time (step 109).';

create table public.vente (
  id             uuid primary key default gen_random_uuid(),
  date           date not null,
  num_site       text,
  ref_cbdoo      text not null,
  grammes        integer not null,
  etat           text,
  id_woo         text,
  box_produit_id text references public.box_produit (id),
  variation      integer,
  created_at     timestamptz not null default now()
);

create table public.reference (
  ref_cbdoo            text primary key,
  emplacement          text,
  derniers_sachets_le  date,
  rupture_le           date,
  coupee_le            date,
  remise_en_ligne_le   date,
  option_small_bud     text,
  promo                boolean not null default false,
  relance_ramener_le   date,
  a_recommander_le     date,
  dernier_oui_le       date,
  dernier_oui_seq      integer not null default 0,
  version              integer not null default 0,
  created_at           timestamptz not null default now()
);

comment on table public.reference is
  'One row per Ref. CBDOO, consolidating six loose maps of the mockup: emplacements, ruptures, derniersSachets, aRecommander, optionsSmallBud, promos.';
comment on column public.reference.dernier_oui_le is
  'S.dernierOui: date of the last "Oui" answer on screen M, which is what groups consecutive end-of-bag answers.';

create table public.fin_de_sachet (
  id         uuid primary key default gen_random_uuid(),
  ref_cbdoo  text,
  batch      text,
  sachet_id  text,
  date       date,
  qui        public.role_app,
  reponse    text check (reponse in ('Oui', 'Non')),
  small_g    integer,
  trim_g     integer,
  attendu_g  integer,
  ecart_g    integer,
  sachets    integer,
  created_at timestamptz not null default now()
);

comment on column public.fin_de_sachet.ecart_g is
  'Steps 101 and 102. Computed and logged at every "Oui", with no alert: the thresholds are LU-19 and still deferred.';

create table public.box_composition (
  id             uuid primary key default gen_random_uuid(),
  box_produit_id text not null references public.box_produit (id) on delete cascade,
  date           date,
  par            public.role_app,
  lignes         jsonb,
  created_at     timestamptz not null default now()
);

comment on column public.box_composition.lignes is
  'Step 109: [{ref_cbdoo, grammes}]. Dated, and the history is kept rather than overwritten.';

create table public.plan_box (
  id         uuid primary key default gen_random_uuid(),
  date       date,
  par        public.role_app,
  depots     jsonb,
  retraits   jsonb,
  created_at timestamptz not null default now()
);

comment on table public.plan_box is
  'Steps 97 and 111. Prints unsorted while LU-06 (the box map) is open.';

-- ---------------------------------------------------------------------------
-- Stock in grams, derived.
-- ---------------------------------------------------------------------------

create function app.signe_mouvement(p_type text)
  returns integer
  language sql
  immutable
as $$
  select case
    when p_type in ('entrée local', 'entrée box', 'retour client') then 1
    when p_type in ('sortie vide', 'sortie box', 'sortie échantillon', 'perte', 'remplacement') then -1
    else 0
  end
$$;

comment on function app.signe_mouvement(text) is
  'Port of signe() in the mockup. Types outside both lists (reconditionnement, entrée small bud) move nothing.';

create view public.v_stock_ref
  with (security_invoker = on)
as
  select
    m.ref_cbdoo,
    coalesce(sum(case when m.lieu = 'local'
                      then app.signe_mouvement(m.type) * m.grammes else 0 end), 0)::integer as local_g,
    coalesce(sum(case when m.lieu = 'box'
                      then app.signe_mouvement(m.type) * m.grammes else 0 end), 0)::integer as box_g,
    coalesce(sum(case when m.lieu in ('local', 'box')
                      then app.signe_mouvement(m.type) * m.grammes else 0 end), 0)::integer as total_g
  from public.mouvement m
  where m.special = false
  group by m.ref_cbdoo;

comment on view public.v_stock_ref is
  'Physical stock in grams per Ref. CBDOO. security_invoker so the caller RLS on mouvement still applies.';

grant execute on function app.signe_mouvement(text) to anon, authenticated, service_role;
grant select on public.v_stock_ref to authenticated, service_role;
