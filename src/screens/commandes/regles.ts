/**
 * Pure predicates and calculations for phase A (spec steps 1 to 25), ported from the
 * mockup's `A.cPayer`, `dernierAchat`, `montantNet`, `enRetard` and the button guards
 * scattered across `renderC1` / `renderC2` / `renderC3`.
 *
 * No React, no supabase-js: `tests/commandes.test.ts` imports this module directly and
 * exercises it with plain data. Screens import it too, so a button's enabled state and its
 * test are backed by the same function.
 *
 * This lives in `src/screens/commandes/`, not `src/domain/`, because the executor brief for
 * this slice asks for the pure predicates here and reserves `src/domain/` for the
 * cross-cutting modules owned by other waves.
 */

import { CASES } from '@/domain/constants';
import type { StatutCommande } from '@/domain/constants';

/**
 * `Statut` (from `src/domain/constants.ts`) lists only the 6 pipeline states. `Annulée` is
 * a 7th value the `statut_commande` column actually holds (PLAN.md section 1.1: "inside
 * statut_commande even though the mockup treats it as out-of-band").
 *
 * It now lives in `@/domain/constants` next to `STATUTS` rather than here, because every
 * predicate below reads `commande.statut` and so needs the wider type, not just
 * `estArchivee`. Re-exported so existing imports from this module keep working.
 */
export type { StatutCommande } from '@/domain/constants';

/* ---------------------------------------------------------------------------
 * Dates: addDays/diffDays on plain YYYY-MM-DD strings, UTC so no timezone drift.
 * Port of the mockup's addDays/diffDays, mockup-v31-helpers.js lines 3-4.
 * ------------------------------------------------------------------------- */

export function addDays(iso: string, jours: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + jours);
  return d.toISOString().slice(0, 10);
}

export function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86_400_000);
}

/**
 * Step 14. "Livraison attendue" = date paiement + 7 fixed days, never manually
 * adjustable (16/09 decision).
 */
export function livraisonAttendue(datePaiement: string): string {
  return addDays(datePaiement, 7);
}

/** enRetard(c): a Payé/Expédié order whose expected delivery date has passed. */
export function enRetard(
  statut: StatutCommande,
  livraisonAttendueDate: string | null,
  dateDuJour: string,
): boolean {
  return (
    (statut === 'Payé' || statut === 'Expédié') &&
    livraisonAttendueDate !== null &&
    livraisonAttendueDate < dateDuJour
  );
}

export function joursRetard(livraisonAttendueDate: string, dateDuJour: string): number {
  return diffDays(dateDuJour, livraisonAttendueDate);
}

/* ---------------------------------------------------------------------------
 * Step 16: Batch and Réf. CBDOO generation.
 * ------------------------------------------------------------------------- */

export interface DernierAchatBatch {
  batch: string;
  refCbdoo: string;
}

/**
 * The next batch label after `dernier`: same numeric base, letter suffix bumped one step
 * ("142" -> "142A", "137B" -> "137C"). Port of the regex in `A.cPayer`.
 */
export function batchSuivant(dernier: string): string {
  const m = /^(\d+)([A-Z]*)$/.exec(dernier);
  const base = m ? m[1] : dernier;
  const lettres = m && m[2] ? m[2] : '';
  const suivante = lettres
    ? lettres.slice(0, -1) + String.fromCharCode(lettres.charCodeAt(lettres.length - 1) + 1)
    : 'A';
  return base + suivante;
}

export interface GenerationBatch {
  batch: string;
  refCbdoo: string;
}

/**
 * A new sequence number for a genuinely new product, or the existing batch number plus the
 * next letter for a known one; Réf. CBDOO is reused from the last batch of that product, or
 * set to "Nom à proposer" for a new product (or when `nouveau === 'non'` but no prior
 * purchase of the same Réf. Fournisseur under the same supplier is on file, matching the
 * mockup's `l.batchNote` branch).
 */
export function genererBatchRefCbdoo(
  nouveau: 'oui' | 'non',
  dernierAchat: DernierAchatBatch | null,
  prochaineSeqBatch: string,
): GenerationBatch {
  if (nouveau === 'oui' || !dernierAchat) {
    return { batch: prochaineSeqBatch, refCbdoo: 'Nom à proposer' };
  }
  return { batch: batchSuivant(dernierAchat.batch), refCbdoo: dernierAchat.refCbdoo };
}

export interface LigneBatch {
  batch: string | null;
  nouveau: string | null;
  trouve: unknown;
}

/**
 * The Batch each draft line would get at payment if left empty (Lukasz, 2026-10-20: "I
 * should be able to decide of the batch at first step, but it should propose me first
 * number available"). A known product: its last batch plus a letter. Otherwise the next
 * numbers after `dernierNumero` (the counter) and after any number already typed on the
 * order, in line order. A typed batch is kept as typed, even when two lines share it (big
 * and small buds of one batch). Mirrors public.c_payer (0752).
 */
export function batchsProposes(lignes: readonly LigneBatch[], dernierNumero: number): (string | null)[] {
  let n = Math.max(
    dernierNumero,
    ...lignes.map((l) => (l.batch && /^\d+$/.test(l.batch.trim()) ? Number(l.batch.trim()) : 0)),
  );
  return lignes.map((l) => {
    if (l.batch?.trim()) return null;
    const dernier = (l.trouve as { batch?: string } | null)?.batch;
    if (l.nouveau === 'non' && dernier) return batchSuivant(dernier);
    n += 1;
    return String(n);
  });
}

/* ---------------------------------------------------------------------------
 * Step 23: montant net after avoirs.
 * ------------------------------------------------------------------------- */

export function montantNet(montant: number | null, avoirs: readonly number[]): number | null {
  if (montant === null) return null;
  const total = avoirs.reduce((s, x) => s + x, 0);
  return montant - total;
}

/* ---------------------------------------------------------------------------
 * Step 21: invoice / quote double check, per line. Zero tolerance: quantity checked
 * first, then price, matching A.cUploaderFacture's single-field-per-line flagging.
 * ------------------------------------------------------------------------- */

export type ResultatDoubleCheck =
  | { ecart: false }
  | {
      ecart: true;
      champ: 'Quantité commandée (kg)' | "Prix d'achat / g";
      devis: number;
      facture: number;
    };

export function comparerLigneFacture(
  quantiteDevis: number,
  quantiteFacture: number,
  prixDevis: number,
  prixFacture: number,
): ResultatDoubleCheck {
  if (quantiteDevis !== quantiteFacture) {
    return {
      ecart: true,
      champ: 'Quantité commandée (kg)',
      devis: quantiteDevis,
      facture: quantiteFacture,
    };
  }
  if (prixDevis !== prixFacture) {
    return { ecart: true, champ: "Prix d'achat / g", devis: prixDevis, facture: prixFacture };
  }
  return { ecart: false };
}

/* ---------------------------------------------------------------------------
 * The 4 verification checkboxes, step 8.
 * ------------------------------------------------------------------------- */

export interface CaseCochee {
  coche?: boolean;
}

export type CasesVerification = Partial<Record<string, CaseCochee>>;

export function casesToutesCochees(cases: CasesVerification | null | undefined): boolean {
  if (!cases) return false;
  return CASES.every(([cle]) => cases[cle]?.coche === true);
}

/* ---------------------------------------------------------------------------
 * Button guards. Each one is intentionally a single small predicate so the test file and
 * a screen's `actif={...}` prop read the same expression. Decision in the phase A doc:
 * cancellation and correction use genuinely different anchors, never conflated.
 * ------------------------------------------------------------------------- */

/** "Passer en Vérifié" (step 9): only from Devis reçu, all 4 boxes checked, no problem. */
export function peutPasserVerifie(
  statut: StatutCommande,
  casesOk: boolean,
  problemeEnCours: boolean,
  lignesValidees: boolean,
): boolean {
  return statut === 'Devis reçu' && casesOk && !problemeEnCours && lignesValidees;
}

/** "Marquer comme payé" (step 13): only from Vérifié, with a transfer proof loaded. */
export function peutMarquerPaye(statut: StatutCommande, preuveVirementChargee: boolean): boolean {
  return statut === 'Vérifié' && preuveVirementChargee;
}

/**
 * "Annuler la commande" (step 10): only up through Vérifié, never once Payé or later.
 * This is the cancellation guard: statut based, independent of any reception.
 */
export function peutAnnuler(statut: StatutCommande): boolean {
  return statut === 'Devis reçu' || statut === 'Vérifié';
}

/**
 * "Corriger le paiement" (step 13 reverse): only from Payé, and only while no reception
 * is linked yet. This is the correction guard: reception based, a genuinely different
 * anchor from `peutAnnuler`. Never conflate the two.
 */
export function peutCorrigerPaiement(statut: StatutCommande, receptionLiee: boolean): boolean {
  return statut === 'Payé' && !receptionLiee;
}

/** "Corriger l'expédition" (step 18 reverse): same shape as the payment correction. */
export function peutCorrigerExpedition(statut: StatutCommande, receptionLiee: boolean): boolean {
  return statut === 'Expédié' && !receptionLiee;
}

/** "Signaler un problème" (step 9, else branch): active while at least one box is unchecked. */
export function peutSignalerProbleme(
  statut: StatutCommande,
  casesOk: boolean,
  problemeEnCours: boolean,
  lignesValidees: boolean,
): boolean {
  return statut === 'Devis reçu' && !casesOk && !problemeEnCours && lignesValidees;
}

/** "Débloquer" (step 10): only while a problem is currently flagged. */
export function peutDebloquer(problemeEnCours: boolean): boolean {
  return problemeEnCours;
}

/** "Marquer comme expédié" (step 18): only from Payé. Expédié is optional and never yellow. */
export function peutExpedier(statut: StatutCommande): boolean {
  return statut === 'Payé';
}

/** Facture upload/replace (step 20): from Payé through Clôturée, never before or Annulée. */
export function peutUploaderFacture(statut: StatutCommande): boolean {
  return (
    statut === 'Payé' ||
    statut === 'Expédié' ||
    statut === 'Réception en cours' ||
    statut === 'Clôturée'
  );
}

/** Ajouter un avoir (step 23): from Payé onward, same window as the invoice. */
export function peutAjouterAvoir(statut: StatutCommande): boolean {
  return peutUploaderFacture(statut);
}

/** The 4 checkboxes of step 8 are clickable only while Devis reçu and no problem flagged. */
export function casesActives(
  statut: StatutCommande,
  problemeEnCours: boolean,
  lignesValidees: boolean,
): boolean {
  return statut === 'Devis reçu' && !problemeEnCours && lignesValidees;
}

/** estArchivee(c): Annulée, or Clôturée for more than 30 days. */
export function estArchivee(
  statut: StatutCommande,
  dateCloture: string | null,
  dateDuJour: string,
): boolean {
  if (statut === 'Annulée') return true;
  if (statut === 'Clôturée' && dateCloture) return diffDays(dateDuJour, dateCloture) > 30;
  return false;
}
