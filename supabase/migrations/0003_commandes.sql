-- 0003_commandes.sql
-- Phase A: suppliers, orders, order lines, credit notes.
--
-- Money is numeric, never float: numeric(12,2) euros, numeric(8,4) prix d'achat per gram.
-- Weights are numeric(10,3) kg and integer grams.

create table public.fournisseur (
  id           text primary key,
  nom          text not null,
  iban         text,
  tel          text,
  commentaire  text,
  expediteurs  text[] not null default '{}',
  created_at   timestamptz not null default now()
);

comment on column public.fournisseur.expediteurs is
  'Shipper names printed on parcels, matched against reception.expediteur (field 33).';

create table public.commande (
  id                 text primary key,
  date_creation      date not null,
  cree_par           public.role_app,
  mode               text check (mode in ('Devis', 'Facture')),
  statut             public.statut_commande not null,
  fournisseur_id     text references public.fournisseur (id),
  fournisseur_lu     text,
  fournisseur_valide boolean not null default false,
  lignes_validees    boolean not null default false,
  illisible          boolean not null default false,
  montant            numeric(12,2),
  iban_lu            text,
  devis_fichier      text,
  facture_fichier    text,
  date_facture       date,
  facture_presente   text,
  cases              jsonb not null default '{}'::jsonb,
  comparaisons       jsonb,
  probleme           jsonb,
  verifie_le         date,
  verifie_par        public.role_app,
  date_paiement      date,
  paye_par           public.role_app,
  preuve_virement    text,
  livraison_attendue date,
  tracking           text,
  tracking_capture   text,
  expedie_le         date,
  expedie_par        public.role_app,
  date_reception     date,
  double_check       text,
  date_cloture       date,
  annulee_le         date,
  version            integer not null default 0,
  created_at         timestamptz not null default now()
);

comment on column public.commande.cases is
  'The four verification checkboxes of step 8: {prix:{coche,qui,quand}, tva:{...}, fournisseur:{...}, iban:{...}}.';
comment on column public.commande.comparaisons is
  'The three automatic comparisons of step 6, recomputed at step 10.';
comment on column public.commande.probleme is
  'Reported problem of steps 9 and 10: {case, commentaire, date, par, enCours}.';
comment on column public.commande.illisible is
  'The AI could not read the quote or invoice. Drives the "a definir" branch of calcComparaisons.';
comment on column public.commande.verifie_le is
  'Step 11. Read by suivi() to date the "Verifiee" step of the Parcours.';
comment on column public.commande.version is
  'Optimistic concurrency token for the undo system (PLAN.md section 4).';

create table public.ligne (
  id                    uuid primary key default gen_random_uuid(),
  cmd_id                text not null references public.commande (id) on delete cascade,
  ref_fournisseur       text not null,
  quantite_kg           numeric(10,3),
  prix_achat_g          numeric(8,4),
  categorie             text check (categorie in ('Cher', 'Moyen', 'Destock')),
  type_produit          text check (type_produit in ('Fleur', 'Résine', 'Autres')),
  nouveau               text check (nouveau in ('oui', 'non')),
  batch                 text,
  ref_cbdoo             text,
  date_creation_ligne   date,
  facture_presente      text,
  double_check          text,
  trouve                jsonb,
  presence              text check (presence in ('présent', 'absent')),
  -- ANALYSE is a reserved keyword in PostgreSQL, so this one column has to be
  -- double quoted in every hand-written SQL statement that names it. The column
  -- name itself stays `analyse`, as PLAN.md section 1.4 maps field 21, so nothing
  -- changes for PostgREST or supabase-js.
  "analyse"             text check ("analyse" in ('Reçue OK', 'Manquante')),
  analyse_fichier       text,
  quantite_recue_kg     numeric(10,3),
  quantite_manquante_kg numeric(10,3)
    generated always as (quantite_kg - quantite_recue_kg) stored,
  checklist             jsonb,
  sachets_diff          text,
  sachets_com           text,
  photo_produit         text,
  pret_a_produire       text check (pret_a_produire in (
                          'Prêt à produire',
                          'Litige',
                          'Problème fournisseur',
                          'Retour fournisseur',
                          'Pas reçu')),
  motifs                text[],
  controle_le           date,
  litige_tranche_le     date,
  commentaire           text,
  commentaire_lukasz    text,
  caracteristiques      jsonb,
  nom_propose_id        text,
  nom_propose_date      date,
  grammage_sachet       integer,
  etiquettes_imprimees  date,
  sachets_etiquetes     date,
  etiquettes_sans_ref   boolean not null default false,
  attend_nom            boolean not null default false,
  carton_de_cote        boolean not null default false,
  etiquettes_recoller   boolean not null default false,
  etiquettes_recollees  date,
  repartition           jsonb,
  pesee_rec_id          text,
  version               integer not null default 0,
  created_at            timestamptz not null default now()
);

comment on column public.ligne.quantite_manquante_kg is
  'Field 15. Generated stored, never written by hand.';
comment on column public.ligne.checklist is
  'Quality checklist of steps 43 and 56: one key per CHECKLIST entry. A new product has 11 answers, the "identique" key is simply absent.';
comment on column public.ligne.caracteristiques is
  'Field 42. Five keys from CARACS: odeur, aspect, gout, couleur, taille.';
comment on column public.ligne.repartition is
  'Step 94 split between the local warehouse and the rented box: {local, box, par, quand}.';
comment on column public.ligne.nom_propose_id is
  'Field 43. Foreign key added in migration 0004, after nom_propose exists.';
comment on column public.ligne.pesee_rec_id is
  'Reception the weighing was done under. Foreign key added in migration 0004.';

create table public.avoir (
  id         uuid primary key default gen_random_uuid(),
  cmd_id     text not null references public.commande (id),
  fichier    text,
  montant    numeric(12,2),
  motif      text check (motif in ('écart facture', 'litige', 'retour fournisseur', 'autre')),
  date       date,
  ajoute_par public.role_app,
  created_at timestamptz not null default now()
);

comment on table public.avoir is
  'Field 51. Montant net of an order is montant - sum(avoir.montant), derived at read time (step 23).';
