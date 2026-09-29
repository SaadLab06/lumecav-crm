/**
 * The box plan sheet (spec step 111), as data: what `FeuillePlanBox` prints from one
 * `plan_box` row. Wave 14, P3-2.
 *
 * The server decides what is in a plan (`l_plan_box_impl`, migration 0739): `depots` the
 * ids of the bags at the box no earlier plan covered, `retraits` the varieties of
 * `v_stock.a_ramener` with their counts. This module only arranges them for paper: bags
 * grouped by Réf. CBDOO (by product, since LU-06, the box map, gives no slot order yet),
 * each group and each bag in a stable order, and the varieties to bring back by Réf. CBDOO.
 * It invents nothing: an id the bag list does not know stays as a bare row, a count the plan
 * does not carry (plans printed before 0739 only held `{ref_cbdoo}`) stays blank.
 *
 * Dependency-free, like every module in `src/domain/`.
 */

/** A bag as the sheet needs it (a `sachet` row read by its plan_id). */
export interface SachetPlan {
  id: string;
  ref_cbdoo: string | null;
  batch: string | null;
  poids_g: number | null;
}

export interface GroupeDepot {
  /** null: the bag has no Réf. CBDOO yet, or the bag list does not know the id. */
  ref: string | null;
  sachets: SachetPlan[];
  /** Grams of the group's known bags. */
  poidsG: number;
}

export interface RetraitPlan {
  ref: string;
  nbBox: number | null;
  nbLocal: number | null;
  /** The variety's slot at the local (reference.emplacement), when one is set. */
  emplacement: string | null;
}

export interface FeuillePlan {
  depots: GroupeDepot[];
  nbDepots: number;
  retraits: RetraitPlan[];
}

const FR = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });

function texte(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function nombre(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** The ids of `depots`: an array of ids, or of `{id}` objects. Anything else is skipped. */
export function idsDepots(depots: unknown): string[] {
  if (!Array.isArray(depots)) return [];
  const ids = new Set<string>();
  for (const d of depots) {
    const id = typeof d === 'string' ? texte(d) : d && typeof d === 'object' ? texte((d as { id?: unknown }).id) : null;
    if (id) ids.add(id);
  }
  return [...ids];
}

/** `retraits`, both shapes: `{ref_cbdoo}` (before 0739) and `{ref_cbdoo, nb_box, nb_local, emplacement}`. */
export function retraitsPlan(retraits: unknown): RetraitPlan[] {
  if (!Array.isArray(retraits)) return [];
  const liste: RetraitPlan[] = [];
  for (const r of retraits) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const ref = texte(o.ref_cbdoo);
    if (!ref) continue;
    liste.push({ ref, nbBox: nombre(o.nb_box), nbLocal: nombre(o.nb_local), emplacement: texte(o.emplacement) });
  }
  return liste.sort((a, b) => FR.compare(a.ref, b.ref));
}

/** The sheet of one plan: bags by Réf. CBDOO then id (no Réf. last), varieties by Réf. CBDOO. */
export function feuillePlanBox(
  plan: { depots: unknown; retraits: unknown },
  sachetsParId: ReadonlyMap<string, SachetPlan>,
): FeuillePlan {
  const ids = idsDepots(plan.depots);
  const groupes = new Map<string | null, GroupeDepot>();
  for (const id of ids) {
    const s = sachetsParId.get(id) ?? { id, ref_cbdoo: null, batch: null, poids_g: null };
    const ref = texte(s.ref_cbdoo);
    const g = groupes.get(ref) ?? { ref, sachets: [], poidsG: 0 };
    g.sachets.push(s);
    g.poidsG += s.poids_g ?? 0;
    groupes.set(ref, g);
  }
  const depots = [...groupes.values()]
    .map((g) => ({ ...g, sachets: [...g.sachets].sort((a, b) => FR.compare(a.id, b.id)) }))
    .sort((a, b) => (a.ref === null ? 1 : b.ref === null ? -1 : FR.compare(a.ref, b.ref)));
  return { depots, nbDepots: ids.length, retraits: retraitsPlan(plan.retraits) };
}
