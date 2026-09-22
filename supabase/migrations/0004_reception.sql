-- 0004_reception.sql
-- Phase B: proposed product names, parcels, sample evaluation rows.

create table public.nom_propose (
  id         text primary key,
  nom        text not null,
  origine    text,
  ajoute_par public.role_app,
  date       date,
  batch      text,
  created_at timestamptz not null default now()
);

comment on column public.nom_propose.batch is
  'Null while the name is still free. Set to the batch that took it (step 73).';

create table public.reception (
  id                  text primary key,
  date_reception      date not null,
  cree_par            public.role_app,
  cmd_id              text references public.commande (id),
  fournisseur_id      text references public.fournisseur (id),
  expediteur          text,
  transporteur        text check (transporteur in ('CHRONOPOST', 'COLISSIMO', 'GLS')),
  photo_etiquette     text,
  colis_abime         boolean not null default false,
  photo_carton        text,
  video               text,
  lecture             jsonb,
  enregistrement      jsonb,
  echantillons        boolean not null default false,
  photos_echantillons text,
  ech_nombre          integer,
  ech_colis           jsonb,
  ech_eval_le         date,
  ech_eval_par        public.role_app,
  version             integer not null default 0,
  created_at          timestamptz not null default now()
);

comment on column public.reception.transporteur is
  'Nullable on purpose (risk R7): the spec fixes three carriers and says nothing about a fourth, so an unknown carrier stays empty rather than blocking a reception.';
comment on column public.reception.ech_eval_le is
  'Step 79. A hard gate on closing the order: verifier_cloture refuses while a reception that expects a sample evaluation has this null.';

create table public.echantillon (
  id           uuid primary key default gen_random_uuid(),
  reception_id text not null references public.reception (id) on delete cascade,
  rang         integer,
  nom          text,
  type         text check (type in ('Fleur', 'Résine')),
  taille       text check (taille in ('Grande', 'Small bud')),
  aspect       text,
  odeur        text,
  gout         text,
  note         integer check (note between 0 and 10),
  menu         text check (menu in ('Oui', 'Non')),
  commentaire  text,
  created_at   timestamptz not null default now()
);

comment on table public.echantillon is
  'Step 79 sample rows, committed. The mockup keeps draft rows in S.ui.echEval; those stay client-side transient state and are never persisted here.';

-- Deferred foreign keys from `ligne`, declared now that their targets exist.
alter table public.ligne
  add constraint ligne_nom_propose_id_fkey
    foreign key (nom_propose_id) references public.nom_propose (id);

alter table public.ligne
  add constraint ligne_pesee_rec_id_fkey
    foreign key (pesee_rec_id) references public.reception (id);
