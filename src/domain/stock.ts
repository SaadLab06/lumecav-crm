/**
 * Pure stock helpers that the database does not compute: the forme a product's rows may
 * carry, the local/box split proposed for a freshly bagged batch (spec step 94) and the Box
 * produit composition active on a date (step 109).
 *
 * Every stock figure (théorique, physique, vendables, écart, local, box, small bud, trim,
 * rupture estimée, alert markers) comes from the `v_stock` view since wave 13 (stock
 * pipeline v10, plan decision 3). Nothing here may recompute one of them.
 *
 * Dependency-free, like every module in `src/domain/`: no React, no `supabase-js`, no
 * `@tanstack/react-query`, no node builtin. `eslint.config.js` enforces it. This file may
 * only import from `./constants`, another dependency-free domain module.
 */
import { GRAMMAGE, MAX_LOCAL } from './constants';
import type { Categorie } from './constants';

/* ---------- forme of a product (field 53) ---------- */

export type Forme = 'big bud' | 'small bud' | 'trim';

/** Same rule as `app.forme_produit` and `v_stock.forme`: the name decides. */
export function formeProduit(ref: string): Forme {
  const n = ref.trim().toUpperCase();
  if (n.startsWith('SMALL BUD')) return 'small bud';
  if (n.startsWith('TRIM')) return 'trim';
  return 'big bud';
}

/**
 * The formes a ledger row of this product may carry, the product's own first (the server
 * refuses the others): a big bud variety also holds its small bud option and its trim, a
 * SMALL BUD product its trim, a TRIM product only trim.
 */
export function formesPermises(ref: string): Forme[] {
  const f = formeProduit(ref);
  if (f === 'trim') return ['trim'];
  if (f === 'small bud') return ['small bud', 'trim'];
  return ['big bud', 'small bud', 'trim'];
}

/* ---------- local / box split proposal, spec step 94 ---------- */

export interface RepartitionProposee {
  local: number;
  box: number;
}

/**
 * How many bags of a freshly bagged batch stay in the local warehouse versus go to the
 * box: as many as fit under `MAX_LOCAL[categorie]` at that batch's bag weight, capped at
 * the batch's own bag count. At the spec's own bag weights this always resolves to 2 bags,
 * but the cap is computed from the weight, not hardcoded to 2, so a different `Grammage
 * sachet` still gets a sane split.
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

/* ---------- box produit (bundles), spec step 109 ---------- */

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
 * it, falling back to the earliest known composition for a date that predates all of them.
 */
export function compositionActive(
  compositions: readonly CompositionDatee[],
  date: string,
): CompositionDatee | null {
  if (compositions.length === 0) return null;
  const triees = [...compositions].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const eligibles = triees.filter((c) => c.date <= date);
  return eligibles.at(-1) ?? triees[0] ?? null;
}
