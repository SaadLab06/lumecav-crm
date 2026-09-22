/**
 * Port of the mockup's `attenteDe(qui2)`, line 2530.
 *
 * Everyone sees every step, but not every detail. A step's real actor list collapses into
 * one of three coarse labels, and that label is all LUMECAV and Gauthier ever see of
 * someone else's step: no files, no who, no when, no amounts. CBDOO here means "someone at
 * the company other than LUMECAV and Gauthier", the CRM's own domain being cbdoo.fr.
 *
 * `src/domain/parcours.ts` is wave 3 and will own the step derivation. When it exports its
 * own `attenteDe`, this should become a re-export rather than a second copy.
 */
export function attenteDe(qui2: readonly string[] | null | undefined): string {
  const q = qui2 ?? [];
  if (q.includes('LUMECAV') && q.length === 1) return 'LUMECAV';
  if (q.includes('LUMECAV')) return 'LUMECAV ou CBDOO';
  return 'CBDOO';
}
