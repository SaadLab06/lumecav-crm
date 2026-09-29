/**
 * Waiting times and reminder cadences, spec steps 24, 25, 29, 35 and 93.
 *
 * Dependency free like the rest of `src/domain/**` (PLAN.md risk R2): the parcours Edge
 * Function imports this folder, so nothing here reaches for React, supabase-js or a node
 * builtin, and nothing reads a clock. "Today" is always passed in, from app.aujourd_hui().
 *
 * The reminder cadence is the one rule `app.relance_due()` (migration 0732) applies on the
 * server, and `tests/relances.test.ts` holds the two to the same answers day by day.
 */

import { SEUIL_COLIS_ATTENDU_JOURS, TRANSPORTEURS } from './constants';

/**
 * Whole calendar days from `depuis` to `aujourdhui`, both ISO dates (`YYYY-MM-DD`). UTC
 * midnight on both sides, so a daylight saving change never shifts the count. `null` when
 * either date is missing or unreadable.
 */
export function joursEntre(depuis: string | null | undefined, aujourdhui: string | null | undefined): number | null {
  if (!depuis || !aujourdhui) return null;
  const a = Date.parse(aujourdhui.slice(0, 10) + 'T00:00:00Z');
  const b = Date.parse(depuis.slice(0, 10) + 'T00:00:00Z');
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((a - b) / 86_400_000);
}

/**
 * Is today a reminder day? The day after `depuis`, then every 2 days, never the other days.
 * One rule for the three reminders the daily check sends:
 *   - step 24, `depuis` = Livraison attendue ("le lendemain de Livraison attendue, puis tous
 *     les 2 jours");
 *   - step 25, `depuis` = Date réception ("J+1 après réception puis tous les 2 jours");
 *   - step 93, `depuis` = the day the sheet reached its status ("Relance 1 jour", "le
 *     lendemain puis tous les 2 jours"; the automatic card's "12 h" cannot be represented on
 *     a date column, and the kanban already turns orange at 1 day).
 */
export function relanceDue(depuis: string | null | undefined, aujourdhui: string | null | undefined): boolean {
  const d = joursEntre(depuis, aujourdhui);
  return d !== null && d >= 1 && (d - 1) % 2 === 0;
}

/* ---------- step 35: how long a line has been waiting for its parcel ---------- */

export interface AgeColisAttendu {
  jours: number;
  /** Orange past `SEUIL_COLIS_ATTENDU_JOURS` days (from day 15): time for Lukasz to decide on Pas reçu. */
  orange: boolean;
  texte: string;
}

/**
 * "colis attendu depuis N jours", counted from the Présent / absent click that marked the
 * line absent. `null` when that date is unknown, so the screen prints the bare "colis
 * attendu" rather than an invented age.
 */
export function ageColisAttendu(depuis: string | null | undefined, aujourdhui: string | null | undefined): AgeColisAttendu | null {
  const jours = joursEntre(depuis, aujourdhui);
  if (jours === null || jours < 0) return null;
  const texte =
    jours === 0 ? "colis attendu depuis aujourd'hui" : `colis attendu depuis ${jours} jour${jours > 1 ? 's' : ''}`;
  return { jours, orange: jours > SEUIL_COLIS_ATTENDU_JOURS, texte };
}

/* ---------- step 29: the carrier read on the shipping label ---------- */

/** One of `TRANSPORTEURS`, whatever the case and spacing the reading returned, or null. */
export function transporteurReconnu(valeur: string | null | undefined): string | null {
  const v = (valeur ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  return (TRANSPORTEURS as readonly string[]).includes(v) ? v : null;
}

/**
 * What the "Transporteur" key prints. Nothing before the label is read or when it was
 * unreadable (the Expéditeur key already says "étiquette illisible"); the carrier when it
 * is one of the list; "non reconnu" when the label was read but the carrier is not one of
 * the list, instead of a blank that looks like nothing happened.
 */
export function transporteurAffiche(r: { lecture: unknown; transporteur: string | null | undefined }): string {
  if (r.lecture !== 'ok') return r.transporteur ?? '';
  return transporteurReconnu(r.transporteur) ?? 'non reconnu';
}
