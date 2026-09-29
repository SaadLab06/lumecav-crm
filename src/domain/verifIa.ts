/**
 * Steps 85 (Vérification IA de la description) and 92 (Second contrôle IA de la fiche): what
 * the product sheet may say about a stored report. Gap P1-2, wave 14 (docs/wave14/woo.md).
 *
 * Dependency free like the rest of `src/domain`: a Supabase Edge Function may import it.
 *
 * The spec's two states are "OK en vert" and "points signalés en orange". A check that could
 * not run is neither: before wave 14 the canned driver stored an empty list, which the sheet
 * showed as a green OK although nothing had read the page. Migration 0737 stores `verifie`,
 * and this module is the only place that decides the colour:
 *
 *   ok           verifie true, no point, nothing left unchecked     green OK
 *   points       verifie true, at least one point                   orange list, Relancer
 *   partiel      verifie true, no point, some checks not made       orange, Relancer
 *   non_verifie  anything else, legacy rows without `verifie`       orange, Relancer
 */

/** `fiche_produit.verif_ia` and `controle2` as stored (0737). Older rows carry no `verifie`. */
export interface RapportVerif {
  points: string[];
  date: string;
  verifie?: boolean;
  raison?: string;
  non_verifies?: string[];
  relance?: boolean;
}

export type EtatVerif = 'ok' | 'points' | 'partiel' | 'non_verifie';

const liste = (x: unknown): string[] =>
  Array.isArray(x) ? x.filter((p): p is string => typeof p === 'string' && p.trim() !== '') : [];

/** `null` while no check has been recorded yet (the block is not shown). */
export function etatVerif(r: RapportVerif | null | undefined): EtatVerif | null {
  if (!r) return null;
  if (r.verifie !== true) return 'non_verifie';
  if (liste(r.points).length > 0) return 'points';
  if (liste(r.non_verifies).length > 0) return 'partiel';
  return 'ok';
}

/** "Relancer" is active whenever the report is not a plain OK (spec: "actif si des points"). */
export function relancePossible(r: RapportVerif | null | undefined): boolean {
  const e = etatVerif(r);
  return e !== null && e !== 'ok';
}

/** The orange line's text for the three non-OK states; `''` for OK. */
export function texteVerif(r: RapportVerif | null | undefined): string {
  switch (etatVerif(r)) {
    case 'points':
      return 'Points signalés : ' + liste(r?.points).join(', ');
    case 'partiel':
      return 'Non vérifié : ' + liste(r?.non_verifies).join(', ') + '. À vérifier sur la page.';
    case 'non_verifie':
      return 'Non vérifié : ' + (r?.raison?.trim() || 'vérification non faite') + '. À vérifier sur la page.';
    default:
      return '';
  }
}

/** The reasons the CRM itself records when the check could not run. */
export const RAISON_NON_BRANCHEE = 'vérification automatique pas encore branchée';
export const RAISON_NON_CONFIGUREE = 'vérification automatique non configurée';
export const RAISON_INDISPONIBLE = 'service de vérification indisponible';
