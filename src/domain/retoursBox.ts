/**
 * The bags brought back from the box (Lukasz, 2026-10-16, docs/wave15/lukasz-retours.md):
 * one row per scan on screen M, tab "Au local", as `m_retours_box()` returns it (migration
 * 0745), and the rule the screens use to offer "Annuler" on it. The server stays the
 * authority: `m_annuler_retour` checks the code and refuses on its own.
 *
 * Dependency-free, like every module in `src/domain/`.
 */

export interface RetourBox {
  /** The scan's action_log id: unique, the newest is the highest. */
  id: number;
  /** Paris date (ISO) and time (HH:MI) of the scan. */
  le: string;
  heure: string;
  qui: string;
  sachetId: string;
  ref: string | null;
  batch: string | null;
  /** The box slot the bag left; null while LU-06 (the box map) gives none. */
  emplacementBox: string | null;
  /** Where the bag is now. */
  lieu: string | null;
  annuleLe: string | null;
  annuleQui: string | null;
}

/**
 * Why "Annuler" is off on a row, or null when it may be tried. A cancelled row has no
 * button at all; a bag that left "En stock local" since (emptied, back at the box) would
 * only meet the server's refusal.
 */
export function raisonNonAnnulable(r: RetourBox): string | null {
  if (r.annuleLe) return 'Déjà annulé';
  if (r.lieu !== 'En stock local') return `Le sachet n'est plus En stock local (${r.lieu ?? 'introuvable'})`;
  return null;
}
