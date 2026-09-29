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

import { CHECKLIST, GRAMMAGE, RELANCE_FICHE, STATUTS_FICHE } from './constants';
import type { Categorie, LigneChecklist, StatutFiche } from './constants';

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
  /** Only for the wording of `raisonsNonCloture`; the predicate never reads it. */
  ref_fournisseur?: string | null;
  /** Only for the wording: `absent` is a line still waiting for a parcel (step 35). */
  presence?: string | null;
}

export interface ReceptionPourCloture extends ReceptionEchEval {
  cmd_id: string | null;
  ech_eval_le: string | null;
}

/** One thing the order still waits for before step 80 closes it, and whose turn it is. */
export interface RaisonNonCloture {
  /** Spec step (column) that removes this blocker. */
  etape: number;
  texte: string;
  /** Who acts next, in the spec's own actor names. Empty when nobody clicks. */
  qui: readonly string[];
}

function estStatutFiche(s: string | null): s is StatutFiche {
  return (STATUTS_FICHE as readonly (string | null)[]).includes(s);
}

/**
 * Every reason the order cannot close yet, in the order the spec lists them (step 80, Saad
 * lane): samples still to evaluate (step 79), then line by line a parcel still expected
 * (35), a quality control not finished, a dispute or a Problème fournisseur still to rule
 * (48, 67), a Réf. CBDOO still missing (74), a new product's sheet not yet En ligne (89).
 * One reason per line, the first that blocks it. Empty when nothing blocks.
 *
 * Mirrors `verifier_cloture` (migrations 0300, 0705) condition by condition, which is why
 * `peutCloturer` is defined from it: the reasons the screen prints and the predicate the
 * server applies cannot drift apart. Reading the order's status is left to the caller.
 */
export function raisonsNonCloture(
  commande: CommandePourCloture,
  lignes: readonly LignePourCloture[],
  receptions: readonly ReceptionPourCloture[],
): RaisonNonCloture[] {
  const raisons: RaisonNonCloture[] = [];

  const echantillons = receptions.filter((r) => r.cmd_id === commande.id && echEvalAttendue(r) && !r.ech_eval_le);
  if (echantillons.length) {
    raisons.push({ etape: 79, texte: 'Échantillons à évaluer', qui: ['LUMECAV'] });
  }

  if (lignes.length === 0) {
    raisons.push({ etape: 6, texte: 'Aucune ligne produit', qui: [] });
  }

  for (const l of lignes) {
    const ref = (l.ref_fournisseur ?? '').trim() || 'Ligne';
    const pap = l.pret_a_produire;
    const nouveau = l.nouveau === 'oui';

    if (pap === null || pap === '') {
      if (l.presence === 'absent') {
        raisons.push({ etape: 35, texte: `${ref} : colis attendu, ou Pas reçu`, qui: ['Lukasz'] });
      } else if (!l.presence) {
        raisons.push({ etape: 35, texte: `${ref} : Présent / absent à cocher`, qui: ['LUMECAV'] });
      } else {
        raisons.push({ etape: nouveau ? 65 : 46, texte: `${ref} : contrôle qualité à terminer`, qui: ['LUMECAV'] });
      }
      continue;
    }
    if (pap === 'Litige') {
      raisons.push({ etape: nouveau ? 67 : 48, texte: `${ref} : litige à trancher`, qui: ['Lukasz'] });
      continue;
    }
    if (pap === 'Problème fournisseur') {
      raisons.push({ etape: nouveau ? 67 : 48, texte: `${ref} : Problème fournisseur, à retrancher`, qui: ['Lukasz'] });
      continue;
    }
    if (pap !== 'Prêt à produire' && pap !== 'Retour fournisseur' && pap !== 'Pas reçu') {
      raisons.push({ etape: 48, texte: `${ref} : ${pap}`, qui: [] });
      continue;
    }
    if (pap === 'Pas reçu') continue;

    if (!l.ref_cbdoo) {
      if (!nouveau) {
        // An existing product takes its Réf. CBDOO from the previous batch (step 3); a gap
        // here is a data problem, not anyone's step.
        raisons.push({ etape: 16, texte: `${ref} : Réf. CBDOO manquante`, qui: [] });
        continue;
      }
      const quiNom = RELANCE_FICHE['Caractéristiques remplies'];
      const texte =
        pap === 'Retour fournisseur'
          ? `${ref} : Retour fournisseur, nom du nouveau produit à valider`
          : `${ref} : nom du nouveau produit à valider`;
      raisons.push({ etape: 74, texte, qui: quiNom ? [quiNom] : [] });
      continue;
    }

    // verifier_cloture spares a line its sheet only when `l.nouveau <> 'oui'` is true: a null
    // `nouveau` makes that null in SQL, so an unknown line waits for its sheet like a new one.
    const ficheRequise = l.nouveau == null || l.nouveau === 'oui';
    if (ficheRequise && pap === 'Prêt à produire' && l.fiche_statut !== 'En ligne' && l.fiche_statut !== 'Terminé') {
      const qui = estStatutFiche(l.fiche_statut) ? RELANCE_FICHE[l.fiche_statut] : null;
      raisons.push({
        etape: 89,
        texte: `${ref} : fiche produit pas encore En ligne` + (l.fiche_statut ? ` (${l.fiche_statut})` : ''),
        qui: qui ? [qui] : [],
      });
    }
  }

  return raisons;
}

/**
 * Every line settled (`Prêt à produire`, `Retour fournisseur` or `Pas reçu`, none left in
 * `Problème fournisseur`), no batch missing its Réf. CBDOO, every new product (or line whose
 * `nouveau` is unknown) that is `Prêt à produire` at `En ligne` or `Terminé`, and every
 * reception with `echEvalAttendue`
 * having its evaluation recorded (step 79, a hard gate). Ported from `verifierCloture(c)`,
 * minus the actual status write, which the `verifier_cloture` RPC performs after checking
 * this predicate under a row lock. Defined as "no reason left" so the list the Clôturée
 * step prints and this predicate are one piece of code.
 */
export function peutCloturer(
  commande: CommandePourCloture,
  lignes: readonly LignePourCloture[],
  receptions: readonly ReceptionPourCloture[],
): boolean {
  if (commande.statut !== 'Réception en cours') return false;
  return raisonsNonCloture(commande, lignes, receptions).length === 0;
}
