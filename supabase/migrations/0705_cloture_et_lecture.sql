-- ---------------------------------------------------------------------------
-- Wave 7. Two wave 6 findings on the order closure.
--
-- NEW-3: verifier_cloture closes an order before every line has been controlled.
-- NEW-4: the 0702 wrapper silently re-pointed the four internal callers.
--
-- Both live in the same pair of functions, so they are fixed together.
-- ---------------------------------------------------------------------------


-- ---------------------------------------------------------------------------
-- NEW-4. Give the assertion its own name, and give the four internal callers
-- back the name they were written against.
--
-- 0702 closed finding 9 by renaming the original to verifier_cloture_impl and
-- creating an asserting wrapper under the old name. The wrapper is right for a
-- direct client call: reception.ts exposes verifier_cloture as a dev escape
-- hatch, so a security definer function that writes a status does need a
-- permission assertion in front of it.
--
-- What 0702 did not account for is that `perform verifier_cloture(...)` inside
-- h_valider_controle, h_proposer_nom, i_trancher and ech_evaluer resolves by
-- name at runtime. Those four began running the wrapper, which made the G-and-H
-- assertion a hidden second gate on all four RPCs. It happens to hold against
-- the seeded matrix, but the matrix is runtime editable by design: grant
-- somebody I without G or H and i_trancher performs its whole ruling and then
-- aborts with 42501, rolling the ruling back.
--
-- Rather than re-author four large function bodies to say _impl, the assertion
-- moves to a name of its own and the shared path goes back to being called
-- verifier_cloture. The tracing moves down into the shared path with it, so a
-- closure is recorded in action_log however it was triggered, which is what
-- 0702 wanted and is not what its placement achieved.
-- ---------------------------------------------------------------------------

-- Guarded so this file stays re-appliable, which is how an agent verifies its own
-- migration against a live stack without a db reset (HANDOFF rule 1). A bare
-- `alter function ... rename` fails on the second run and takes the rest of the
-- file down with it under ON_ERROR_STOP.
do $$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname = 'verifier_cloture_impl') then
    -- First run: the 0702 wrapper still owns the bare name. Swap them.
    alter function public.verifier_cloture(text) rename to verifier_cloture_client;
    alter function public.verifier_cloture_impl(text) rename to verifier_cloture;
  end if;
end $$;


-- ---------------------------------------------------------------------------
-- NEW-3. bool_and skips NULL inputs.
--
-- The per-line expression is NULL, not false, for a line nobody has controlled
-- yet, because `l.pret_a_produire in (...)` over a null column is NULL. bool_and
-- drops those rows instead of failing on them, so an order with three lines
-- closed as soon as the first one was validated, and every later action on it
-- then refused with "Commande clôturée". The existing `v_ok is not true` guard
-- only catches the case where *every* line is null, which is why this survived.
--
-- coalesce(..., false) per row makes an uncontrolled line block the closure,
-- which is what src/domain/verdict.ts peutCloturer() has always done: its
-- `if (!reglee) return false` treats an unset pret_a_produire as not settled.
-- PLAN 4.2's "same code" property is restored on the predicate that ends an order.
--
-- bool_and over zero rows still returns NULL and `v_ok is not true` still
-- refuses, which matches peutCloturer's `if (lignes.length === 0) return false`.
-- ---------------------------------------------------------------------------

create or replace function public.verifier_cloture(p_cmd_id text) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
declare
  v_c commande;
  v_ok boolean;
  v_version integer;
begin
  select * into v_c from commande where id = p_cmd_id for update;
  if not found then return; end if;
  if v_c.statut <> 'Réception en cours' then return; end if;

  if exists (
    select 1 from reception r
    where r.cmd_id = p_cmd_id and r.ech_eval_le is null
      and ((r.ech_colis is not null and (r.ech_colis ->> 'oui')::boolean and r.ech_colis ->> 'photo' is not null)
        or (r.echantillons and r.photos_echantillons is not null))
  ) then
    return; -- step 79 is a hard gate
  end if;

  select bool_and(coalesce(
      l.pret_a_produire in ('Prêt à produire', 'Retour fournisseur', 'Pas reçu')
      and (l.pret_a_produire = 'Pas reçu' or l.ref_cbdoo is not null)
      and (l.nouveau <> 'oui' or l.pret_a_produire <> 'Prêt à produire' or exists (
        select 1 from fiche_produit f where f.ligne_id = l.id and f.statut in ('En ligne', 'Terminé')
      )), false)
    ) into v_ok
  from ligne l where l.cmd_id = p_cmd_id;

  if v_ok is not true then return; end if;

  v_version := v_c.version;
  update commande set statut = 'Clôturée', date_cloture = app.aujourd_hui(), version = version + 1 where id = p_cmd_id;
  perform reception_jl('Commande ' || p_cmd_id, 'Statut commande', 'Réception en cours', 'Clôturée', '80', 'Automatique', p_cmd_id);

  -- The row carries externe because PLAN.md section 3 gives Réception en cours to
  -- Clôturée no reverse RPC. It is written only when the closure actually happened,
  -- so the many no-op calls this function receives leave the undo stack alone.
  perform app.tracer('verifier_cloture', 'commande', p_cmd_id, v_version, null::jsonb,
    'la commande est clôturée automatiquement');
end;
$$;

revoke all on function public.verifier_cloture(text) from public, anon, authenticated;


create or replace function public.verifier_cloture_client(p_cmd_id text) returns void
  language plpgsql security definer set search_path = public, pg_catalog as $$
begin
  if not (app.peut_modifier('G') or app.peut_modifier('H')) then
    raise exception 'Réservé à la réception de commande' using errcode = '42501';
  end if;
  perform public.verifier_cloture(p_cmd_id);
end;
$$;

revoke all on function public.verifier_cloture_client(text) from public, anon;
grant execute on function public.verifier_cloture_client(text) to authenticated;


-- ---------------------------------------------------------------------------
-- NEW-1. The redacted read path the three SELECT policies assumed existed.
--
-- 0703 closed wave 4 finding 2 by moving commande_select, ligne_select and
-- avoir_select to app.peut_voir('A'). The rule is right and the finding is real,
-- but finding 2 was a COLUMN level complaint: it named montant, iban_lu,
-- preuve_virement, devis_fichier, facture_fichier and prix_achat_g. 0703
-- answered it by denying the whole row, and its header claims "LUMECAV's
-- Parcours, Colis, Scan and Stock screens are unaffected". They were not: every
-- one of them reads commande or ligne through plain PostgREST, so LUMECAV read
-- zero rows and the whole of phase B went dark. Wave 6 NEW-1.
--
-- Row visibility is not the sensitive axis. Screen Q, Mon poste, is held by all
-- six roles and useTaches() reads commande for the supplier name each task card
-- prints, so every role legitimately needs the row. What no role outside screen
-- A may see is the money and the documents.
--
-- Postgres column privileges cannot express that, because Supabase puts every
-- logged in user on the single `authenticated` role (PLAN 1.6). A view can: it
-- runs as its owner, so it reaches past the base table policy, and it can call
-- app.peut_voir() per column at runtime. PostgREST resolves embedded joins
-- through these views, so `commande_lisible?select=...,fournisseur(nom)` works
-- exactly as the table did.
--
-- The base table policies stay as 0703 left them. Reads go through the views,
-- writes keep going to the tables under their own policies, which is why these
-- are granted select and nothing else.
-- ---------------------------------------------------------------------------

create or replace view public.commande_lisible
with (security_invoker = false) as
select
  c.id, c.date_creation, c.cree_par, c.mode, c.statut, c.fournisseur_id,
  c.fournisseur_lu, c.fournisseur_valide, c.lignes_validees, c.illisible,
  case when app.peut_voir('A') then c.montant end         as montant,
  case when app.peut_voir('A') then c.iban_lu end         as iban_lu,
  case when app.peut_voir('A') then c.devis_fichier end   as devis_fichier,
  case when app.peut_voir('A') then c.facture_fichier end as facture_fichier,
  case when app.peut_voir('A') then c.preuve_virement end as preuve_virement,
  c.date_facture, c.facture_presente, c.cases, c.comparaisons, c.probleme,
  c.verifie_le, c.verifie_par, c.date_paiement, c.paye_par,
  c.livraison_attendue, c.tracking, c.tracking_capture, c.expedie_le, c.expedie_par,
  c.date_reception, c.double_check, c.date_cloture, c.annulee_le, c.version, c.created_at
from public.commande c;

create or replace view public.ligne_lisible
with (security_invoker = false) as
select
  l.id, l.cmd_id, l.ref_fournisseur, l.quantite_kg,
  case when app.peut_voir('A') then l.prix_achat_g end as prix_achat_g,
  l.categorie, l.type_produit, l.nouveau, l.batch, l.ref_cbdoo,
  l.date_creation_ligne, l.facture_presente, l.double_check, l.trouve, l.presence,
  l.analyse, l.analyse_fichier, l.quantite_recue_kg, l.quantite_manquante_kg,
  l.checklist, l.sachets_diff, l.sachets_com, l.photo_produit, l.pret_a_produire,
  l.motifs, l.controle_le, l.litige_tranche_le, l.commentaire, l.commentaire_lukasz,
  l.caracteristiques, l.nom_propose_id, l.nom_propose_date, l.grammage_sachet,
  l.etiquettes_imprimees, l.sachets_etiquetes, l.etiquettes_sans_ref, l.attend_nom,
  l.carton_de_cote, l.etiquettes_recoller, l.etiquettes_recollees, l.repartition,
  l.pesee_rec_id, l.version, l.created_at
from public.ligne l;

-- An avoir is a credit note, so montant is the whole of it. The rows stay
-- visible because screen C grants LUMECAV `voir` and a C that renders no avoir
-- block at all looks broken; the amount is what gets withheld.
create or replace view public.avoir_lisible
with (security_invoker = false) as
select
  a.id, a.cmd_id, a.fichier,
  case when app.peut_voir('A') then a.montant end as montant,
  a.motif, a.date, a.ajoute_par, a.created_at
from public.avoir a;

revoke all on public.commande_lisible, public.ligne_lisible, public.avoir_lisible
  from public, anon, authenticated;
grant select on public.commande_lisible, public.ligne_lisible, public.avoir_lisible
  to authenticated;
