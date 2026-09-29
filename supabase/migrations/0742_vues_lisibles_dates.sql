-- 0742_vues_lisibles_dates.sql
-- SECURITY_AUDIT.md section 6, "dates still visible" (wave 14, P3-4/dates-visibles).
--
-- 0713 masked the who / when / file columns of commande_lisible, ligne_lisible and
-- avoir_lisible, but left four kinds of "when" raw for every signed-in role, Gauthier and
-- Jay included, against the spec's rule for someone else's step ("no who, no when"):
--
--   ligne.etiquettes_imprimees, sachets_etiquetes, etiquettes_recollees
--       the label step's dates (j_imprimer, j_sachets_etiquetes, j_recolle_faite, step J).
--       0713 left them out because they are not named *_le / date_*.
--   commande.livraison_attendue
--       set by the order desk at payment; 0713 kept it for screen E.
--   commande.created_at, ligne.created_at, avoir.created_at
--       the insert timestamps, with the time of day. They carry the same information as
--       date_creation, date_creation_ligne and avoir.date, which 0713 already masks.
--
-- Same rule as 0713: a value is shown only if the caller can see a screen that owns the
-- step producing it, or a screen that reads it. The readers were found by grep of src/:
--
--   etiquettes_imprimees,    A, G, H, I, J, L  J produces them (Etiquettes.tsx); G prints the
--   sachets_etiquetes,                         "étiquettes imprimées" pill
--   etiquettes_recollees                       (ReceptionCommande.tsx); H locks the quality
--                                              check once printed (ControleQualite.tsx); I's
--                                              "Corriger cette étape" guard reads it
--                                              (peutCorrigerLitige); L lists the labelled
--                                              batches (useBatchsStock).
--   commande.livraison_attendue  A, E, F      same partition as tracking: E lists and sorts
--                                              the expected parcels by it, F is the parcel desk.
--   commande.created_at          A            same as date_creation. No screen reads it.
--   ligne.created_at             A, C, G, L   C and G list an order's lines in creation order
--                                              (useCommande, useReception); L is the
--                                              date_creation_ligne partition.
--   avoir.created_at             A            same as avoir.date.
--
-- With the seeded access matrix Gauthier (K O Q U) and Jay (N Q) lose every value masked
-- here. LUMECAV (no screen A) also loses commande.created_at and avoir.created_at, which
-- are A only like date_creation and avoir.date; it keeps the other five. Lukasz,
-- Karol and Admin keep every value they had. No Gauthier or Jay screen reads any of these
-- columns, and no LUMECAV screen reads the two insert timestamps it loses (the one reader
-- is the avoir list's sort in useCommande, which then needs a tie-break on id). The
-- Parcours is derived on live by the parcours Edge Function from the raw rows (service
-- role), so this view change does not move a step; only the browser fallback, which
-- already degrades for Gauthier (controle_le since 0713), sees the nulls.
--
-- The booleans next to the label dates (etiquettes_sans_ref, etiquettes_recoller,
-- carton_de_cote, attend_nom) stay raw: they are state, not a when.
--
-- Everything else is 0713 verbatim: same column list, same order and same types, so
-- create or replace view is enough and the migration can be re-applied. Nothing depends on
-- these views. The helper calls stay wrapped in scalar subqueries so they run once per
-- statement, not once per row.

create or replace view public.commande_lisible
with (security_invoker = false) as
select
  c.id,
  case when (select app.peut_voir('A')) then c.date_creation end   as date_creation,
  case when (select app.peut_voir('A')) then c.cree_par end        as cree_par,
  c.mode, c.statut, c.fournisseur_id,
  c.fournisseur_lu, c.fournisseur_valide, c.lignes_validees, c.illisible,
  case when (select app.peut_voir('A')) then c.montant end         as montant,
  case when (select app.peut_voir('A')) then c.iban_lu end         as iban_lu,
  case when (select app.peut_voir('A')) then c.devis_fichier end   as devis_fichier,
  case when (select app.peut_voir('A')) then c.facture_fichier end as facture_fichier,
  case when (select app.peut_voir('A')) then c.preuve_virement end as preuve_virement,
  case when (select app.peut_voir('A')) then c.date_facture end    as date_facture,
  c.facture_presente,
  case when (select app.peut_voir('A')) then c.cases
       else app.sans_qui_quand(c.cases) end                      as cases,
  case when (select app.peut_voir('A')) then c.comparaisons end    as comparaisons,
  case when (select app.peut_voir('A')) then c.probleme
       else app.sans_qui_quand(c.probleme) end                   as probleme,
  case when (select app.peut_voir('A')) then c.verifie_le end      as verifie_le,
  case when (select app.peut_voir('A')) then c.verifie_par end     as verifie_par,
  case when (select app.peut_voir('A')) then c.date_paiement end   as date_paiement,
  case when (select app.peut_voir('A')) then c.paye_par end        as paye_par,
  case when (select app.peut_voir('A') or app.peut_voir('E') or app.peut_voir('F'))
       then c.livraison_attendue end                              as livraison_attendue,
  case when (select app.peut_voir('A') or app.peut_voir('E') or app.peut_voir('F'))
       then c.tracking end                                        as tracking,
  case when (select app.peut_voir('A') or app.peut_voir('E') or app.peut_voir('F'))
       then c.tracking_capture end                                as tracking_capture,
  case when (select app.peut_voir('A')) then c.expedie_le end      as expedie_le,
  case when (select app.peut_voir('A')) then c.expedie_par end     as expedie_par,
  case when (select app.peut_voir('A') or app.peut_voir('F') or app.peut_voir('G'))
       then c.date_reception end                                  as date_reception,
  c.double_check,
  case when (select app.peut_voir('A')) then c.date_cloture end    as date_cloture,
  case when (select app.peut_voir('A')) then c.annulee_le end      as annulee_le,
  c.version,
  case when (select app.peut_voir('A')) then c.created_at end      as created_at
from public.commande c;

create or replace view public.ligne_lisible
with (security_invoker = false) as
select
  l.id, l.cmd_id, l.ref_fournisseur, l.quantite_kg,
  case when (select app.peut_voir('A')) then l.prix_achat_g end as prix_achat_g,
  l.categorie, l.type_produit, l.nouveau, l.batch, l.ref_cbdoo,
  case when (select app.peut_voir('A') or app.peut_voir('L'))
       then l.date_creation_ligne end                          as date_creation_ligne,
  l.facture_presente, l.double_check,
  case when (select app.peut_voir('A')) then l.trouve
       else app.sans_qui_quand(l.trouve) end                     as trouve,
  l.presence,
  l.analyse,
  case when (select app.peut_voir('A') or app.peut_voir('G') or app.peut_voir('H'))
       then l.analyse_fichier end                              as analyse_fichier,
  l.quantite_recue_kg, l.quantite_manquante_kg,
  case when (select app.peut_voir('A') or app.peut_voir('H')) then l.checklist
       else app.sans_qui_quand(l.checklist) end                  as checklist,
  l.sachets_diff, l.sachets_com,
  case when (select app.peut_voir('A') or app.peut_voir('H') or app.peut_voir('K'))
       then l.photo_produit end                                as photo_produit,
  l.pret_a_produire,
  l.motifs,
  case when (select app.peut_voir('A') or app.peut_voir('H'))
       then l.controle_le end                                  as controle_le,
  case when (select app.peut_voir('A') or app.peut_voir('I'))
       then l.litige_tranche_le end                            as litige_tranche_le,
  l.commentaire, l.commentaire_lukasz,
  case when (select app.peut_voir('A') or app.peut_voir('H') or app.peut_voir('K'))
       then l.caracteristiques
       else app.sans_qui_quand(l.caracteristiques) end           as caracteristiques,
  l.nom_propose_id,
  case when (select app.peut_voir('A') or app.peut_voir('H') or app.peut_voir('O'))
       then l.nom_propose_date end                             as nom_propose_date,
  l.grammage_sachet,
  case when (select app.peut_voir('A') or app.peut_voir('G') or app.peut_voir('H')
                 or app.peut_voir('I') or app.peut_voir('J') or app.peut_voir('L'))
       then l.etiquettes_imprimees end                         as etiquettes_imprimees,
  case when (select app.peut_voir('A') or app.peut_voir('G') or app.peut_voir('H')
                 or app.peut_voir('I') or app.peut_voir('J') or app.peut_voir('L'))
       then l.sachets_etiquetes end                            as sachets_etiquetes,
  l.etiquettes_sans_ref, l.attend_nom,
  l.carton_de_cote, l.etiquettes_recoller,
  case when (select app.peut_voir('A') or app.peut_voir('G') or app.peut_voir('H')
                 or app.peut_voir('I') or app.peut_voir('J') or app.peut_voir('L'))
       then l.etiquettes_recollees end                         as etiquettes_recollees,
  case when (select app.peut_voir('A') or app.peut_voir('L') or app.peut_voir('M'))
       then l.repartition
       else app.sans_qui_quand(l.repartition) end                as repartition,
  l.pesee_rec_id, l.version,
  case when (select app.peut_voir('A') or app.peut_voir('C') or app.peut_voir('G')
                 or app.peut_voir('L'))
       then l.created_at end                                   as created_at
from public.ligne l;

-- An avoir is written on C by the order desk: its file, date, author and insert time are A's.
create or replace view public.avoir_lisible
with (security_invoker = false) as
select
  a.id, a.cmd_id,
  case when (select app.peut_voir('A')) then a.fichier end    as fichier,
  case when (select app.peut_voir('A')) then a.montant end    as montant,
  a.motif,
  case when (select app.peut_voir('A')) then a.date end       as date,
  case when (select app.peut_voir('A')) then a.ajoute_par end as ajoute_par,
  case when (select app.peut_voir('A')) then a.created_at end as created_at
from public.avoir a;

revoke all on public.commande_lisible, public.ligne_lisible, public.avoir_lisible
  from public, anon, authenticated;
grant select on public.commande_lisible, public.ligne_lisible, public.avoir_lisible
  to authenticated;
