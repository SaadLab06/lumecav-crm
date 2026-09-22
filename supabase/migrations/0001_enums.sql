-- 0001_enums.sql
-- Native enums, the `app` helper schema and the extensions the seed needs.
--
-- Every enumerated business value below is the exact French string the mockup
-- (crm-lumecav-maquette-31.html) stores. No ASCII folding, no translation layer,
-- no mapping table: what the UI shows is what the column holds.

create schema if not exists app;

comment on schema app is
  'Helper functions used by RLS policies and RPCs. Never exposed through PostgREST.';

-- pgcrypto supplies crypt()/gen_salt() for the seeded auth accounts.
create extension if not exists pgcrypto with schema extensions;

-- Order status ladder: STATUTS (mockup line 242) plus the out-of-band 'Annulée',
-- which is a value the column actually holds, so it belongs in the type.
create type public.statut_commande as enum (
  'Devis reçu',
  'Vérifié',
  'Payé',
  'Expédié',
  'Réception en cours',
  'Clôturée',
  'Annulée'
);

-- Product sheet status ladder: STATUTS_FICHE (mockup line 276).
create type public.statut_fiche as enum (
  'Caractéristiques remplies',
  'Nom validé',
  'Fiche rédigée',
  'Photos OK',
  'En ligne',
  'Terminé'
);

-- ROLES (mockup line 239). One human role, one seeded account (assumption A3).
create type public.role_app as enum (
  'Lukasz',
  'Karol',
  'LUMECAV',
  'Gauthier',
  'Jay',
  'Admin'
);

-- NIVEAUX (mockup line 313).
create type public.niveau_acces as enum ('rien', 'voir', 'modifier');

-- The journal and the stock ledger attribute writes to two non-human actors,
-- 'Automatique' and 'Simulation' (mockup ROLE_COLOR line 241, jl(...,'Automatique'),
-- mvt({qui:'Automatique'})). role_app cannot carry them because profil.role is unique
-- and must stay a person, so those two columns use this wider type instead.
create type public.acteur as enum (
  'Lukasz',
  'Karol',
  'LUMECAV',
  'Gauthier',
  'Jay',
  'Admin',
  'Automatique',
  'Simulation'
);
