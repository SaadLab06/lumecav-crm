/**
 * Reception and quality control domain logic, spec steps 26 to 80.
 *
 * Dependency-free on purpose: PLAN.md risk R2. A Supabase Edge Function running on Deno
 * imports `src/domain/**` later, so nothing here reaches for react, react-dom,
 * @supabase/supabase-js, @tanstack/react-query or a node builtin. `eslint.config.js`
 * enforces this with a `no-restricted-imports` rule scoped to this folder. Importing from
 * `@/domain/constants` is fine: that module is dependency-free too.
 *
 * Every function is pure: it takes plain data shaped like the database rows (snake_case,
 * matching `src/lib/types.generated.ts`) and returns a plain result. The client, the RPC
 * guards and `tests/verdict.test.ts` all call the same code, so the button and the server
 * can never disagree (PLAN.md section 4.2).
 */

import { CHECKLIST, GRAMMAGE } from './constants';
import type { Categorie, LigneChecklist } from './constants';

/* ---------- the quality checklist, 12 questions for an existing product, 11 for a new one ---------- */

/**
 * Step 43 asks all 12 `CHECKLIST` questions. Step 56, its new-product twin, drops
 * `identique` ("identique au lot précédent") because there is no previous batch to compare
 * against yet. Ported from the mockup's `questions(l)`.
 */
export function questionsPour(nouveau: string | null | undefined): readonly LigneChecklist[] {
  return CHECKLIST.filter((q) => nouveau !== 'oui' || q[0] !== 'identique');
}

/* ---------- grammage, steps 49 / 68 ---------- */

/** Cher 250 g, Moyen 500 g, Destock 1000 g. Unknown or missing category defaults to Cher. */
export function grammageDe(categorie: string | null | undefined): number {
  return GRAMMAGE[(categorie ?? 'Cher') as Categorie] ?? GRAMMAGE.Cher;
}

/** `250 g` under 1000, `1 kg` and above, French thousands separator. */
export function grammageTxt(grammes: number): string {
  return grammes >= 1000 ? (grammes / 1000).toLocaleString('fr-FR') + ' kg' : grammes + ' g';
}

/**
 * How many full bags a received weight splits into at a given bag size, plus the leftover
 * remainder bag. `null` until both the weight and the bag size are known. Ported from the
 * mockup's `sachets(l)`; `supabase/migrations/03*.sql` reproduces this same arithmetic in
 * SQL when `j_imprimer` creates the `sachet` rows, so the two must be kept in step by hand.
 */
export interface RepartitionSachets {
  n: number;
  reste: number;
}

export function repartitionSachets(
  quantiteRecueKg: number | null | undefined,
  grammage: number | null | undefined,
): RepartitionSachets | null {
  if (quantiteRecueKg == null || !grammage) return null;
  const totalG = Math.round(Number(quantiteRecueKg) * 1000);
  const n = Math.floor(totalG / grammage);
  const reste = totalG - n * grammage;
  return { n, reste };
}

/** `3 sachets de 250 g + 1 sachet de 40 g`, or `''` while the split is not known yet. */
export function sachetsTxt(
  quantiteRecueKg: number | null | undefined,
  grammage: number | null | undefined,
): string {
  const s = repartitionSachets(quantiteRecueKg, grammage);
  if (!s) return '';
  const base = `${s.n} sachet${s.n > 1 ? 's' : ''} de ${grammageTxt(grammage ?? 0)}`;
  return s.reste ? `${base} + 1 sachet de ${s.reste} g` : base;
}

/* ---------- quantité manquante, steps 41 / 54 ---------- */

/**
 * Positive is a shortfall (commandée > reçue), negative is a surplus, which triggers the
 * step 42 / 55 Slack. Zero tolerance: the verdict treats any shortfall, however small, as a
 * failing condition. `ligne.quantite_manquante_kg` is a generated column in Postgres with
 * this same formula; this function exists for the client and for `peutCloturer` below,
 * which both need the value before or without a round trip through the database.
 */
export function quantiteManquante(ligne: {
  quantite_kg: number | null;
  quantite_recue_kg: number | null;
}): number {
  const commandee = Number(ligne.quantite_kg ?? 0);
  const recue = Number(ligne.quantite_recue_kg ?? 0);
  return Math.round((commandee - recue) * 1000) / 1000;
}

/* ---------- the verdict, steps 46/47 (déjà en ligne) and 65/66 (nouveau produit) ---------- */

export interface LigneControle {
  presence: string | null;
  quantite_kg: number | null;
  quantite_recue_kg: number | null;
  checklist: Record<string, string> | null;
  sachets_diff: string | null;
  nouveau: string | null;
}

export type PretAProduireVerdict = 'Prêt à produire' | 'Litige';

export interface ResultatVerdict {
  pretAProduire: PretAProduireVerdict;
  motifs: string[];
}

/**
 * All of: present, `quantite_recue >= quantite` with zero tolerance for a shortfall, every
 * checklist answer at its expected value, and no difference between supplier bags. Any one
 * false gives `Litige` with the failing conditions named in `motifs`, lowercase, exactly as
 * the mockup's `verdict(l,r)` builds them (steps 46/47, 65/66).
 */
export function verdict(ligne: LigneControle): ResultatVerdict {
  const motifs: string[] = [];

  if (ligne.presence !== 'présent') motifs.push('présence');

  const commandee = Number(ligne.quantite_kg ?? 0);
  const recue = ligne.quantite_recue_kg == null ? null : Number(ligne.quantite_recue_kg);
  if (recue === null || recue < commandee) motifs.push('quantité');

  for (const [cle, label, , attendu] of questionsPour(ligne.nouveau)) {
    const reponse = ligne.checklist ? ligne.checklist[cle] : undefined;
    if (reponse !== attendu) motifs.push(label.toLowerCase());
  }

  if (ligne.sachets_diff === 'oui') motifs.push('différence entre sachets fournisseur');

  if (motifs.length === 0) return { pretAProduire: 'Prêt à produire', motifs: [] };
  return { pretAProduire: 'Litige', motifs };
}

/* ---------- where a line sits in the H · Contrôle qualité page, ported from etapeH(l) ---------- */

export interface LigneEtape {
  pret_a_produire: string | null;
  quantite_recue_kg: number | null;
  checklist: Record<string, string> | null;
  sachets_diff: string | null;
  photo_produit: string | null;
  nouveau: string | null;
  caracteristiques: Record<string, string> | null;
  nom_propose_id: string | null;
}

/** `'fin'` once a verdict is set, `'O'` while a new product waits at the naming step. */
export type EtapeControle = 'fin' | 1 | 2 | 3 | 4 | 5 | 'O' | 6;

export function etapeH(ligne: LigneEtape): EtapeControle {
  if (ligne.pret_a_produire) return 'fin';
  if (ligne.quantite_recue_kg == null) return 1;
  if (!ligne.checklist) return 2;
  if (!ligne.sachets_diff) return 3;
  if (!ligne.photo_produit) return 4;
  if (ligne.nouveau !== 'oui') return 4;
  if (!ligne.caracteristiques) return 5;
  if (!ligne.nom_propose_id) return 'O';
  return 6;
}

/* ---------- sample evaluation, step 79 ---------- */

export interface ReceptionEchEval {
  ech_colis: { oui?: boolean; nombre?: number | string | null; photo?: string | null } | null;
  echantillons: boolean;
  photos_echantillons: string | null;
}

/**
 * True when a reception carries samples that need evaluating: either the in-order path
 * (step 37, `ech_colis.oui` with its photo taken) or the order-less path (step 32,
 * `echantillons` with `photos_echantillons`). Ported from the mockup's `echEvalAttendue(r)`.
 */
export function echEvalAttendue(reception: ReceptionEchEval | null | undefined): boolean {
  if (!reception) return false;
  const colis = reception.ech_colis;
  if (colis && colis.oui && colis.photo) return true;
  if (reception.echantillons && reception.photos_echantillons) return true;
  return false;
}

export interface ReceptionEchNombre {
  ech_colis: { nombre?: number | string | null } | null;
  ech_nombre: number | null;
}

function nombrePositif(valeur: unknown): number {
  const n = Number(valeur);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** How many sample rows the step 79 form needs: at least 1. Ported from `echNombre(r)`. */
export function echNombre(reception: ReceptionEchNombre): number {
  const parColis = nombrePositif(reception.ech_colis?.nombre);
  const parReception = nombrePositif(reception.ech_nombre);
  return Math.max(1, parColis || parReception || 1);
}

export interface LigneEvaluationEchantillon {
  type?: string | null;
  taille?: string | null;
  note?: number | string | null;
  menu?: string | null;
}

/**
 * `type`, `taille`, `note` and `menu` mandatory on every row. Ported from `echEvalComplet`.
 * `note` may legitimately be `0`, so it is checked against `''`/`null`/`undefined` rather
 * than truthiness.
 */
export function echEvalComplet(rows: readonly LigneEvaluationEchantillon[]): boolean {
  return rows.every(
    (x) => !!x.type && !!x.taille && x.note !== '' && x.note !== null && x.note !== undefined && !!x.menu,
  );
}

/* ---------- can the order close, step 80, ported from verifierCloture(c) ---------- */

export interface CommandePourCloture {
  id: string;
  statut: string;
}

export interface LignePourCloture {
  pret_a_produire: string | null;
  ref_cbdoo: string | null;
  nouveau: string | null;
  /** `fiche_produit.statut` for this line, or `null` when the line has no sheet yet. */
  fiche_statut: string | null;
}

export interface ReceptionPourCloture extends ReceptionEchEval {
  cmd_id: string | null;
  ech_eval_le: string | null;
}

/**
 * Every line settled (`Prêt à produire`, `Retour fournisseur` or `Pas reçu`, none left in
 * `Problème fournisseur`), no batch missing its Réf. CBDOO, every new product that is
 * `Prêt à produire` at `En ligne` or `Terminé`, and every reception with `echEvalAttendue`
 * having its evaluation recorded (step 79, a hard gate). Ported from `verifierCloture(c)`,
 * minus the actual status write, which the `verifier_cloture` RPC performs after checking
 * this predicate under a row lock.
 */
export function peutCloturer(
  commande: CommandePourCloture,
  lignes: readonly LignePourCloture[],
  receptions: readonly ReceptionPourCloture[],
): boolean {
  if (commande.statut !== 'Réception en cours') return false;

  const echantillonEnAttente = receptions.some(
    (r) => r.cmd_id === commande.id && echEvalAttendue(r) && !r.ech_eval_le,
  );
  if (echantillonEnAttente) return false;

  if (lignes.length === 0) return false;

  return lignes.every((l) => {
    const reglee =
      l.pret_a_produire === 'Prêt à produire' ||
      l.pret_a_produire === 'Retour fournisseur' ||
      l.pret_a_produire === 'Pas reçu';
    if (!reglee) return false;

    const refOk = l.pret_a_produire === 'Pas reçu' || !!l.ref_cbdoo;
    if (!refOk) return false;

    if (l.nouveau === 'oui' && l.pret_a_produire === 'Prêt à produire') {
      return l.fiche_statut === 'En ligne' || l.fiche_statut === 'Terminé';
    }
    return true;
  });
}
