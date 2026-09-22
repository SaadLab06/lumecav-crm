/**
 * Pure stock domain functions: local/box split, movements, sales, rupture forecasting,
 * end of bag closure, bundle explosion and the two restock alert triggers. Steps 94 to
 * 116 of `phase-a-crm-horizontal-v2-58-2.html`.
 *
 * Dependency-free, like every module in `src/domain/`: a Supabase Edge Function running on
 * Deno imports this later (PLAN.md risk R2), so no React, no `supabase-js`, no
 * `@tanstack/react-query`, no node builtin. `eslint.config.js` enforces it. This file may
 * only import from `./constants`, another dependency-free domain module.
 *
 * `stockParRef` is the one place that says stock is a sum of movements and not a stored
 * number (PLAN.md assumption A7): callers must always feed it every relevant movement,
 * never read a running total from anywhere else.
 */
import { FENETRE, GRAMMAGE, MAX_LOCAL, SEUIL_RISQUE } from './constants';
import type { Categorie } from './constants';

/* ---------- dates, no timezone (assumption A9: plain calendar dates) ---------- */

function addDays(iso: string, k: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + k);
  return d.toISOString().slice(0, 10);
}

/* ---------- movements: stock is always sum(mouvement), never a stored number ---------- */

/** The shape `stockParRef` needs from a `mouvement` row. */
export interface MouvementStock {
  ref_cbdoo: string;
  /** `'local' | 'box'`, or null for a movement type that does not touch a place. */
  lieu: string | null;
  type: string;
  grammes: number;
  /** Small bud / trim movements. Excluded: they are a separate stock, never mixed in. */
  special?: boolean;
}

export interface StockRef {
  local: number;
  box: number;
  total: number;
}

const TYPES_ENTREE = new Set(['entrée local', 'entrée box', 'retour client']);
const TYPES_SORTIE = new Set([
  'sortie vide',
  'sortie box',
  'sortie échantillon',
  'perte',
  'remplacement',
]);

/** Port of the mockup's `signe(m)`, line 84 of `mockup-v31-helpers.js`. */
export function signeMouvement(type: string): 1 | -1 | 0 {
  if (TYPES_ENTREE.has(type)) return 1;
  if (TYPES_SORTIE.has(type)) return -1;
  return 0;
}

/**
 * Grams per Réf. CBDOO, split local and box, from a flat list of movements. Mirrors
 * `v_stock_ref` (migration 0006) exactly, so the browser, the domain tests and the SQL
 * view always agree.
 */
export function stockParRef(mouvements: readonly MouvementStock[]): Record<string, StockRef> {
  const out: Record<string, StockRef> = {};
  for (const m of mouvements) {
    if (m.special) continue;
    const signe = signeMouvement(m.type);
    if (signe === 0) continue;
    const entree = (out[m.ref_cbdoo] ??= { local: 0, box: 0, total: 0 });
    const delta = signe * m.grammes;
    if (m.lieu === 'local') entree.local += delta;
    else if (m.lieu === 'box') entree.box += delta;
    entree.total += delta;
  }
  return out;
}

/* ---------- sellable stock: bags not yet closed by a "Oui", minus sales since ---------- */

export interface SachetVendable {
  poids_g: number;
  /** Set once the group this bag belongs to has been closed by a "Oui" answer. */
  ferme_oui: string | null;
  /** Small bud / trim bags never count toward the main reference's sellable grams. */
  special?: string | null;
}

export interface VenteStock {
  grammes: number;
  etat: string | null;
  date: string;
  /** `'smallbud'` for a sale of the small bud option, absent/null for the main product. */
  option?: string | null;
  /** Sale order on its date, used to break a same-day tie against `dernierOui.seq`. */
  seq?: number;
}

export interface DernierOui {
  date: string;
  seq: number;
}

/**
 * Grams sold since the last "Oui" close, for the main product (`option` absent) or for one
 * option (`'smallbud'`). Port of `ventesDepuisOui(ref, option)`.
 */
export function ventesDepuisOui(
  ventes: readonly VenteStock[],
  dernierOui: DernierOui | null,
  option?: string | null,
): number {
  return ventes
    .filter((v) => v.etat === 'enregistrée')
    .filter((v) => (option ? v.option === option : !v.option))
    .filter((v) => {
      if (option) return true; // the mockup never gates the option total on dernierOui
      if (!dernierOui) return true;
      if (v.date > dernierOui.date) return true;
      return v.date === dernierOui.date && (v.seq ?? 0) > dernierOui.seq;
    })
    .reduce((s, v) => s + v.grammes, 0);
}

/**
 * The physical/sellable figure (spec step 101): the weight of bags not yet closed by a
 * "Oui" answer, minus grams sold since the last "Oui". Special bags never contribute.
 */
export function vendable(
  sachets: readonly SachetVendable[],
  ventes: readonly VenteStock[],
  dernierOui: DernierOui | null,
): number {
  const poidsOuvert = sachets
    .filter((s) => !s.special && s.ferme_oui === null)
    .reduce((sum, s) => sum + s.poids_g, 0);
  return Math.max(0, poidsOuvert - ventesDepuisOui(ventes, dernierOui));
}

/* ---------- sale velocity and rupture forecasting, spec step 106 ---------- */

/** Grams sold in the `fenetreJours` days before `today`. Port of `ventesG(ref, jours)`. */
export function grammesVendus(
  ventes: readonly VenteStock[],
  today: string,
  fenetreJours: number = FENETRE,
): number {
  const depuis = addDays(today, -fenetreJours);
  return ventes
    .filter((v) => v.etat === 'enregistrée' && v.date > depuis)
    .reduce((s, v) => s + v.grammes, 0);
}

/**
 * Grams sold per day over the last `FENETRE` days. No sales in the window means no
 * velocity: `null`, never zero, so a caller cannot divide by it by mistake.
 */
export function vitesseDeVente(ventes: readonly VenteStock[], today: string): number | null {
  const g = grammesVendus(ventes, today);
  return g > 0 ? g / FENETRE : null;
}

/** Combined local + box stock divided by the sale velocity. `null` with no velocity. */
export function joursRestants(stockTotalG: number, vitesse: number | null): number | null {
  if (!vitesse) return null;
  return Math.floor(stockTotalG / vitesse);
}

/** A reference is at risk once its estimated days remaining drops to `SEUIL_RISQUE` or under. */
export function estARisque(jours: number | null): boolean {
  return jours !== null && jours <= SEUIL_RISQUE;
}

export interface RuptureEstimee {
  /** Grams per day, rounded to one decimal like the mockup. `null` with no sales. */
  vitesse: number | null;
  jours: number | null;
  /** Estimated rupture date, `null` with no velocity. */
  date: string | null;
  risque: boolean;
}

/** Port of the mockup's `rupture(ref)`, line 101 of `mockup-v31-helpers.js`. */
export function ruptureEstimee(
  stockTotalG: number,
  ventes: readonly VenteStock[],
  today: string,
): RuptureEstimee {
  const vitesseBrute = vitesseDeVente(ventes, today);
  const jours = joursRestants(stockTotalG, vitesseBrute);
  return {
    vitesse: vitesseBrute === null ? null : Math.round(vitesseBrute * 10) / 10,
    jours,
    date: jours === null ? null : addDays(today, jours),
    risque: estARisque(jours),
  };
}

/* ---------- local / box split proposal, spec step 94 ---------- */

export interface RepartitionProposee {
  local: number;
  box: number;
}

/**
 * How many bags of a freshly bagged batch stay in the local warehouse versus go to the
 * box: as many as fit under `MAX_LOCAL[categorie]` at that batch's bag weight, capped at
 * the batch's own bag count. At the spec's own bag weights this always resolves to 2 bags
 * (phase-CD doc, open question: weight tier vs. "two bags"), but the cap is computed from
 * the weight, not hardcoded to 2, so a different `Grammage sachet` still gets a sane split.
 */
export function repartitionProposee(
  categorie: Categorie,
  grammageSachetG: number,
  nombreSachets: number,
): RepartitionProposee {
  const plafond = MAX_LOCAL[categorie] ?? MAX_LOCAL.Cher;
  const poids = grammageSachetG > 0 ? grammageSachetG : (GRAMMAGE[categorie] ?? GRAMMAGE.Cher);
  const local = Math.max(0, Math.min(nombreSachets, Math.floor(plafond / poids)));
  return { local, box: nombreSachets - local };
}

/* ---------- fin de variété proche, spec step 113 ---------- */

export type MotifAlerteFinVariete = 'dix_pourcent' | 'deux_sachets';

export interface ResultatAlerteFinVariete {
  declenchee: boolean;
  motif: MotifAlerteFinVariete | null;
}

/**
 * The two independent triggers of "Fin de variété proche": sellable grams at or under 10
 * percent of the last lot's bagged weight, or 2 or fewer non-empty bags remaining (special
 * small bud / trim bags already excluded by the caller). Both feed the same banner and the
 * same `reference.derniers_sachets_le` flag (PLAN.md section 1.4), so the cap is one shared
 * "already alerted" flag rather than two: once either trigger has fired for a reference, no
 * more fire until a new lot is scanned local (step 95), which is what clears the flag.
 */
export function alertesFinVariete(
  vendableG: number,
  poidsLotG: number,
  sachetsNonVides: number,
  dejaAlerte: boolean,
): ResultatAlerteFinVariete {
  if (dejaAlerte) return { declenchee: false, motif: null };
  if (sachetsNonVides <= 0) return { declenchee: false, motif: null };
  if (poidsLotG > 0 && vendableG <= poidsLotG * 0.1) {
    return { declenchee: true, motif: 'dix_pourcent' };
  }
  if (sachetsNonVides <= 2) {
    return { declenchee: true, motif: 'deux_sachets' };
  }
  return { declenchee: false, motif: null };
}

/* ---------- end of bag, spec steps 101, 102, 105 ---------- */

export interface ResultatFermetureGroupe {
  /** The exit movement fired for the whole group, the "sortie vide" grams. */
  grammesSortie: number;
  /** What the group's weight should have been, sales since the last "Oui" already removed. */
  attenduG: number;
  /**
   * Expected minus weighed (small + trim). Logged always, never alerted: the thresholds
   * are task LU-19, still deferred (PLAN.md section 9).
   */
  ecartG: number;
}

/**
 * The group of bags emptied since the last "Oui" closes together. Port of `finDeSachet`'s
 * "Oui" branch, line 778 of `mockup-v31-actions.js`, minus the small bud / trim bag
 * bookkeeping, which is a database concern (creating the special bags), not a pure
 * calculation.
 */
export function fermetureGroupe(
  sachetsGroupe: readonly { poidsG: number }[],
  ventesDepuisOuiG: number,
  smallG: number,
  trimG: number,
): ResultatFermetureGroupe {
  const poidsGroupe = sachetsGroupe.reduce((s, x) => s + x.poidsG, 0);
  const attenduG = Math.max(0, poidsGroupe - ventesDepuisOuiG);
  const ecartG = Math.round((attenduG - (smallG + trimG)) * 10) / 10;
  const grammesSortie = Math.max(0, poidsGroupe - smallG - trimG);
  return { grammesSortie, attenduG, ecartG };
}

/* ---------- box produit (bundles), spec steps 100, 109 ---------- */

export interface LigneComposition {
  ref_cbdoo: string;
  grammes: number;
}

export interface CompositionDatee {
  date: string;
  lignes: readonly LigneComposition[];
}

/**
 * The composition that was active on a given date: the most recent one dated on or before
 * it, falling back to the earliest known composition for a sale that predates all of them.
 * Past sales keep whatever composition was active when they happened, never the current one.
 */
export function compositionActive(
  compositions: readonly CompositionDatee[],
  dateVente: string,
): CompositionDatee | null {
  if (compositions.length === 0) return null;
  const triees = [...compositions].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const eligibles = triees.filter((c) => c.date <= dateVente);
  const derniereEligible = eligibles.at(-1);
  return derniereEligible ?? triees[0] ?? null;
}

/** A Box produit sale explodes into one sale line per Réf. CBDOO in that day's composition. */
export function exploserBoxProduit(
  dateVente: string,
  compositions: readonly CompositionDatee[],
): readonly LigneComposition[] {
  return compositionActive(compositions, dateVente)?.lignes ?? [];
}

/* ---------- à ramener du box, spec step 107 ---------- */

/** Grams in one full bag for a price category: `GRAMMAGE`, the same cap Phase B bags at. */
export function grammesPleinSachet(categorie: Categorie): number {
  return GRAMMAGE[categorie] ?? GRAMMAGE.Cher;
}

/**
 * A reference belongs on the "à ramener du box" list once it is at risk, local stock is
 * down to one full bag or fewer, and there is still something in the box to bring back.
 */
export function aRamener(
  risque: boolean,
  localG: number,
  boxG: number,
  categorie: Categorie,
): boolean {
  return risque && localG <= grammesPleinSachet(categorie) && boxG > 0;
}
