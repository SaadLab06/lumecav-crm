-- 0713_vues_lisibles_qui_quand_fichiers.sql
-- SECURITY_AUDIT.md M-1.
--
-- 0705 made commande_lisible, ligne_lisible and avoir_lisible definer views on purpose:
-- Mon poste (Q, held by every role) needs the rows. They withheld the money and the
-- order desk's documents but still handed every role the who, the when and the other
-- files of every step (paye_par, verifie_par, date_paiement, tracking, analyse_fichier,
-- photo_produit...). The spec's rule for someone else's step is "no files, no who, no
-- when, no amounts".
--
-- Rule applied per column: a value is shown only if the caller can see a screen that
-- owns the step producing it (app.peut_voir). This is the same partition as redige() in
-- src/domain/parcours.ts, which the parcours Edge Function applies: the order desk steps
-- (devis, fournisseur, lignes, verif, paiement, expedition, facture, cloture; qui2 Lukasz
-- and Karol) belong to screen A and its B/C sub-screens, and the warehouse steps
-- (colis, presence, analyse, controle, etiquettes; qui2 LUMECAV) to E, F, G, H. A role
-- that owns a step keeps its columns, so the warehouse's own screens keep working:
--
--   commande.tracking, tracking_capture   A, E, F   (E "Commandes attendues" prints it;
--                                                   redige() also hands tracking to
--                                                   LUMECAV on its colis_attente step)
--   commande.date_reception               A, F, G   (the parcel reception step)
--   ligne.analyse_fichier                 A, G, H   (analyse step, G and H render it)
--   ligne.photo_produit                   A, H, K   (taken on H; K, Gauthier's product
--                                                   sheet, displays it)
--   ligne.controle_le                     A, H
--   ligne.nom_propose_date                A, H, O   (name proposed on H, read on O)
--   ligne.date_creation_ligne             A, L      (L sorts the stock list by it)
--   ligne.litige_tranche_le               A, I      (Lukasz's ruling, screen I)
--   every other who / when / file column  A
--
-- Out of the approved scope and therefore unchanged: livraison_attendue (screen E needs
-- it), the etiquettes_* and sachets_etiquetes dates (not named *_le / date_*), and jsonb
-- columns (cases, comparaisons, probleme). Row visibility, ids, statut, fournisseur_id and
-- fournisseur_lu (Mon poste task cards) are unchanged.
--
-- Review F1: the who / when also lived inside jsonb columns written by the RPCs:
--   commande.cases        {<case>: {coche, qui, quand}}                   c_cocher
--   commande.probleme     {enCours, caseEnCause, commentaire, date, par, resolu, corrige}
--   commande.comparaisons {prix: [{ligne_id, ref, prix, res}], fournisseur: {lu, fiche, res},
--                          iban: {lu, ref, res}}                          b3_valider_lignes
--   ligne.repartition     {local, box, par, quand}                         l_repartition, j_imprimer
--   ligne.trouve          {batch, ref_cbdoo}; checklist and caracteristiques are keyed by
--                          question, filled from the client (h_checklist, h_caracteristiques)
-- For a role outside the owning screens, app.sans_qui_quand() strips every who / when / file
-- key at any depth (qui, par, quand, date, resolu, *_par, *_le, date_*, *fichier*, photo*)
-- and keeps the rest (coche, enCours, local, box...). comparaisons carries the purchase
-- prices and the IBAN, so it follows the money rule and is withheld whole outside A.
--   cases, probleme, trouve    raw for A
--   comparaisons               A, else null
--   checklist                  raw for A, H
--   caracteristiques           raw for A, H, K
--   repartition                raw for A, L, M (screen L prints "par X le Y")
--
-- Same column list and order as 0705, so create or replace view is enough. The helper
-- calls are wrapped in scalar subqueries so they run once per statement, not per row.

create or replace function app.sans_qui_quand(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  k text;
  v jsonb;
  r jsonb;
begin
  if p is null then
    return null;
  end if;
  if jsonb_typeof(p) = 'object' then
    r := '{}'::jsonb;
    for k, v in select e.key, e.value from jsonb_each(p) e loop
      if not (k in ('qui', 'par', 'quand', 'date', 'resolu')
              or k like '%\_par' or k like '%\_le' or k like 'date\_%'
              or k like '%fichier%' or k like 'photo%') then
        r := r || jsonb_build_object(k, app.sans_qui_quand(v));
      end if;
    end loop;
    return r;
  elsif jsonb_typeof(p) = 'array' then
    select coalesce(jsonb_agg(app.sans_qui_quand(e.x) order by e.i), '[]'::jsonb)
      into r from jsonb_array_elements(p) with ordinality e(x, i);
    return r;
  end if;
  return p;
end;
$$;
-- Called by the views below as the caller: 0716 grants it to authenticated.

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
  c.livraison_attendue,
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
  c.version, c.created_at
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
  l.etiquettes_imprimees, l.sachets_etiquetes, l.etiquettes_sans_ref, l.attend_nom,
  l.carton_de_cote, l.etiquettes_recoller, l.etiquettes_recollees,
  case when (select app.peut_voir('A') or app.peut_voir('L') or app.peut_voir('M'))
       then l.repartition
       else app.sans_qui_quand(l.repartition) end                as repartition,
  l.pesee_rec_id, l.version, l.created_at
from public.ligne l;

-- An avoir is written on C by the order desk: its file, date and author are A's.
create or replace view public.avoir_lisible
with (security_invoker = false) as
select
  a.id, a.cmd_id,
  case when (select app.peut_voir('A')) then a.fichier end    as fichier,
  case when (select app.peut_voir('A')) then a.montant end    as montant,
  a.motif,
  case when (select app.peut_voir('A')) then a.date end       as date,
  case when (select app.peut_voir('A')) then a.ajoute_par end as ajoute_par,
  a.created_at
from public.avoir a;

revoke all on public.commande_lisible, public.ligne_lisible, public.avoir_lisible
  from public, anon, authenticated;
grant select on public.commande_lisible, public.ligne_lisible, public.avoir_lisible
  to authenticated;
