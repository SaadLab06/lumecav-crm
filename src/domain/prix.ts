/**
 * Pure pricing and product sheet state-machine logic for screen K, Fiches produit.
 *
 * Dependency free, like `constants.ts`: a Supabase Edge Function running on Deno imports
 * this module later, so it must stay free of React, `react-dom`, `@supabase/supabase-js`,
 * `@tanstack/react-query` and every node builtin. PLAN.md risk R2, enforced by the
 * `no-restricted-imports` rule in `eslint.config.js` scoped to `src/domain/**`.
 *
 * `COEF_PRIX` and any price-suggestion formula are deliberately absent. Pricing logic is
 * task LU-17, deferred, owned by "Pépé" (not in the actor list). The six `Prix de vente`
 * fields stay hand-typed forever until that decision lands: PLAN.md decision C3.
 */

import { STATUTS_FICHE, VARIATIONS } from './constants';
import type { Role, StatutFiche } from './constants';
import { estSonEtape } from './parcours';

/** One of the six sale sizes in grams, from `VARIATIONS`. */
export type TaillePrix = (typeof VARIATIONS)[number];

/**
 * `fiche_produit.prix`: one key per `VARIATIONS` size, stored as jsonb so the keys read
 * back as strings (`"1"`, `"4"`, ... `"100"`). Missing or non positive means "not filled".
 */
export type Prix = Partial<Record<`${TaillePrix}`, number | null>>;

/** `fiche_produit.prix_etat`. */
export const ETATS_PRIX = ['à proposer', 'proposé', 'validé'] as const;
export type EtatPrix = (typeof ETATS_PRIX)[number];

function valeurTaille(prix: Prix | null | undefined, taille: TaillePrix): number | null {
  const v = prix?.[String(taille) as keyof Prix];
  return typeof v === 'number' && v > 0 ? v : null;
}

/**
 * The live price-per-gram figure the screen shows under each `Prix de vente` field.
 * `null` while that size has no positive price yet.
 */
export function prixParGramme(prix: Prix | null | undefined, taille: TaillePrix): number | null {
  const v = valeurTaille(prix, taille);
  return v === null ? null : v / taille;
}

/** True only once every one of the six sizes has a positive price. Gates step 87. */
export function prixComplets(prix: Prix | null | undefined): boolean {
  return VARIATIONS.every((taille) => valeurTaille(prix, taille) !== null);
}

/** The slice of `fiche_produit` that `peutMettreEnLigne` needs. */
export interface FicheEnLigne {
  statut: StatutFiche;
  prix_etat: string | null;
}

/** Step 89's guard: status is `Photos OK` and the prices are `validé`. Nothing more. */
export function peutMettreEnLigne(fiche: FicheEnLigne): boolean {
  return fiche.statut === 'Photos OK' && fiche.prix_etat === 'validé';
}

/* ---------- transitionsFiche: the one guard table both the client and the RPCs read ---------- */

/** The state `transitionsFiche` guards are evaluated against. */
export interface EtatFiche {
  statut: StatutFiche;
  prixEtat: EtatPrix;
}

export type SensArc = 'avant' | 'arriere';
export type AxeArc = 'statut' | 'prix';

/**
 * One edge of the product sheet state machine: either a `statut_fiche` transition or a
 * `prix_etat` transition. `id` is the RPC/action name the edge is wired to, so a screen and
 * a test can both ask "is `k_corriger_photos` legal right now" without hand rolling the
 * condition twice.
 *
 * The three `arriere` edges on the `statut` axis (`k_corriger_nom`, `k_corriger_fiche`,
 * `k_corriger_photos` in the mockup) are driven by exactly one SQL function,
 * `k_corriger_fiche(ligne_id, cible)`, called with a different `cible` for each: PLAN.md
 * section 3, "write one generic k_corriger_fiche driven by a guard table, not five
 * hand-copied reversers." This array is that guard table.
 *
 * `acteurs` is whose step the edge is, as data rather than as a permission check. On an
 * `avant` edge it is the Parcours' own `qui2` for the step that edge completes (the `QF`
 * table in `parcours.ts`, plus `['Karol']` and `['Lukasz']` on the two price steps); on an
 * `arriere` edge it is the `qui` `correctionPour` returns for that correction. Both twins
 * are held equal by tests. What the server lets through is still the access matrix:
 * migration 0707 maps each step to a screen of it.
 */
export interface ArcFiche {
  id: string;
  /** Spec step number. */
  col: number;
  sens: SensArc;
  axe: AxeArc;
  de: StatutFiche | EtatPrix;
  a: StatutFiche | EtatPrix;
  /** Whose step this is. See above: data, never a screen permission. */
  acteurs: readonly Role[];
  /** Legal to fire from this state right now? */
  guard: (etat: EtatFiche) => boolean;
}

export const transitionsFiche: readonly ArcFiche[] = [
  {
    id: 'k_nom_valide',
    col: 74,
    sens: 'avant',
    axe: 'statut',
    de: 'Caractéristiques remplies',
    a: 'Nom validé',
    acteurs: ['Gauthier'],
    guard: (e) => e.statut === 'Caractéristiques remplies',
  },
  {
    id: 'k_corriger_fiche', // called as k_corriger_fiche(ligne_id, 'Caractéristiques remplies')
    col: 74,
    sens: 'arriere',
    axe: 'statut',
    de: 'Nom validé',
    a: 'Caractéristiques remplies',
    acteurs: ['Gauthier', 'Lukasz'],
    // "sheet not yet written": the next step (Fiche rédigée) must not have started.
    guard: (e) => e.statut === 'Nom validé',
  },
  {
    id: 'k_fiche_redigee',
    col: 84,
    sens: 'avant',
    axe: 'statut',
    de: 'Nom validé',
    a: 'Fiche rédigée',
    acteurs: ['Gauthier'],
    guard: (e) => e.statut === 'Nom validé',
  },
  {
    id: 'k_corriger_fiche', // called as k_corriger_fiche(ligne_id, 'Nom validé')
    col: 84,
    sens: 'arriere',
    axe: 'statut',
    de: 'Fiche rédigée',
    a: 'Nom validé',
    acteurs: ['Gauthier', 'Lukasz'],
    // "exact status match".
    guard: (e) => e.statut === 'Fiche rédigée',
  },
  {
    id: 'k_photos_ok',
    col: 86,
    sens: 'avant',
    axe: 'statut',
    de: 'Fiche rédigée',
    a: 'Photos OK',
    acteurs: ['Karol'],
    guard: (e) => e.statut === 'Fiche rédigée',
  },
  {
    id: 'k_corriger_fiche', // called as k_corriger_fiche(ligne_id, 'Fiche rédigée')
    col: 86,
    sens: 'arriere',
    axe: 'statut',
    de: 'Photos OK',
    a: 'Fiche rédigée',
    acteurs: ['Karol', 'Lukasz'],
    // Only while the price proposal has not started: prix_etat = 'à proposer'.
    guard: (e) => e.statut === 'Photos OK' && e.prixEtat === 'à proposer',
  },
  {
    id: 'k_en_ligne',
    col: 89,
    sens: 'avant',
    axe: 'statut',
    de: 'Photos OK',
    a: 'En ligne',
    acteurs: ['Karol'],
    guard: (e) => e.statut === 'Photos OK' && e.prixEtat === 'validé',
  },
  {
    id: 'k_termine',
    col: 91,
    sens: 'avant',
    axe: 'statut',
    de: 'En ligne',
    a: 'Terminé',
    acteurs: ['Karol'],
    guard: (e) => e.statut === 'En ligne',
  },
  {
    id: 'k_proposer_prix',
    col: 87,
    sens: 'avant',
    axe: 'prix',
    de: 'à proposer',
    a: 'proposé',
    acteurs: ['Karol'],
    // `prix_etat` is 'à proposer' from the sheet's creation, so the status is what says the
    // price step has actually been reached. Same guard as k_proposer_prix since 0707.
    guard: (e) => e.statut === 'Photos OK' && e.prixEtat === 'à proposer',
  },
  {
    id: 'k_corriger_prix_proposes',
    col: 87,
    sens: 'arriere',
    axe: 'prix',
    de: 'proposé',
    a: 'à proposer',
    acteurs: ['Karol', 'Lukasz'],
    guard: (e) => e.prixEtat === 'proposé',
  },
  {
    id: 'k_valider_prix',
    col: 88,
    sens: 'avant',
    axe: 'prix',
    de: 'proposé',
    a: 'validé',
    acteurs: ['Lukasz'],
    guard: (e) => e.prixEtat === 'proposé',
  },
  {
    id: 'k_corriger_prix_valides',
    col: 88,
    sens: 'arriere',
    axe: 'prix',
    de: 'validé',
    a: 'proposé',
    acteurs: ['Lukasz'],
    // "not yet live": statut has not reached En ligne or Terminé.
    guard: (e) => e.prixEtat === 'validé' && e.statut !== 'En ligne' && e.statut !== 'Terminé',
  },
];

/* ---------- the K nav badge ---------- */

/**
 * Port of the mockup's `aFaire('K')` (line 1603), from `transitionsFiche` instead of from
 * role names: a sheet counts for a person when a forward edge is legal from its state right
 * now and the step is theirs. Against the mockup's three role branches this gives the same
 * numbers: Gauthier on Caractéristiques remplies and Nom validé, Karol on Fiche rédigée,
 * En ligne and Photos OK with prices not proposed, Lukasz on proposed prices, and Admin the
 * sum (`estSonEtape` gives Admin every step, and no state enables two forward edges).
 *
 * `fiches` should be the kanban's own list; a Terminé sheet counts for nobody, so the
 * mockup's 30-day archive filter does not change the result.
 */
export function aFaireFiches(fiches: readonly EtatFiche[], role: string | null | undefined): number {
  return fiches.filter((e) =>
    // estSonEtape, not peutAgir: Lukasz may act on every sheet (0751) but counts only his own.
    transitionsFiche.some((arc) => arc.sens === 'avant' && arc.guard(e) && estSonEtape(arc.acteurs, role)),
  ).length;
}

/** Re-exported so a caller only needs this module to walk the ladder in order. */
export { STATUTS_FICHE };

/* ---------- statut depuis N jours, step 93 ---------- */

/** Days unchanged in the current status before a kanban card's badge turns orange. */
export const SEUIL_STATUT_ORANGE = 1;

/** The slice of `fiche_produit` `joursDepuisStatut` needs. */
export interface FicheStatutDepuis {
  statut_depuis: string | null;
}

/** Port of the mockup's `diffDays(S.date, f.statutDepuis)`. Calendar days, UTC, no DST. */
export function joursDepuisStatut(fiche: FicheStatutDepuis, today: string): number {
  if (!fiche.statut_depuis) return 0;
  const a = Date.parse(today + 'T00:00:00Z');
  const b = Date.parse(fiche.statut_depuis + 'T00:00:00Z');
  return Math.round((a - b) / 86_400_000);
}

/* ---------- step 8, the last known purchase price, wave 14 P3-3 (a) ---------- */

/** One `commande.comparaisons.prix` item. `dernier` exists only on orders validated since 0734. */
export interface ComparaisonPrix {
  ligne_id: string;
  ref: string;
  prix: number | null;
  dernier?: number | null;
  res: string;
}

/**
 * What the "dernier Prix d'achat / g connu" cell prints for one comparisons item.
 * Since migration 0734 the Valider des lignes click freezes `dernier` in the item, the
 * mockup's `calcComparaisons`: that frozen value wins, `null` meaning never bought, and a
 * later correction of an old purchase no longer changes what the verification was based on.
 * An order validated before 0734 has no `dernier` key: `derniers` (the old re-derivation,
 * `useDerniersPrix`) answers for it, `undefined` while it loads.
 *
 * `undefined` = nothing to print yet; `{ prix: null }` = "jamais acheté".
 */
export function dernierPrixConnu(
  item: ComparaisonPrix,
  derniers: Readonly<Record<string, number | null>> | undefined,
): { prix: number | null } | undefined {
  if (Object.prototype.hasOwnProperty.call(item, 'dernier')) return { prix: item.dernier ?? null };
  if (derniers === undefined) return undefined;
  return { prix: derniers[item.ref] ?? null };
}

/** True when some item predates 0734 and needs the old re-derivation. */
export function comparaisonsSansDernier(items: readonly ComparaisonPrix[]): boolean {
  return items.some((p) => !Object.prototype.hasOwnProperty.call(p, 'dernier'));
}
