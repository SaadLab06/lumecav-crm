-- 0005_produits.sql
-- Phase C: the WordPress product sheet, one per order line.

create table public.fiche_produit (
  ligne_id         uuid primary key references public.ligne (id) on delete cascade,
  statut           public.statut_fiche not null default 'Caractéristiques remplies',
  statut_depuis    date,
  thread           text,
  lien_wp          text,
  id_woo           text,
  prix             jsonb,
  prix_etat        text not null default 'à proposer'
                     check (prix_etat in ('à proposer', 'proposé', 'validé')),
  prix_propose_par public.role_app,
  prix_valide_par  public.role_app,
  prix_date        date,
  verif_ia         jsonb,
  controle2        jsonb,
  version          integer not null default 0,
  created_at       timestamptz not null default now()
);

comment on table public.fiche_produit is
  '1:1 with ligne, keyed on ligne_id so the relation is enforced. The mockup nests it inside the line.';
comment on column public.fiche_produit.prix is
  'Field 50. One key per VARIATIONS size: {"1":x,"4":x,"10":x,"20":x,"50":x,"100":x}. Hand-typed per step 87 while LU-17 is open.';
comment on column public.fiche_produit.thread is
  'Field 44. The product Slack thread every notification about this sheet lands in.';
comment on column public.fiche_produit.verif_ia is
  'Step 85, AI description check.';
comment on column public.fiche_produit.controle2 is
  'Step 92, the seven-point second AI control.';
