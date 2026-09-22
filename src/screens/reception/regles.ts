import type { StatutCommande } from '@/domain/constants';

/**
 * Pure UI predicates for screens E, F, G, H, I, J, O. Kept separate from
 * `src/domain/verdict.ts` because that module is the dependency-free contract a Deno Edge
 * Function also imports (PLAN.md risk R2); these are screen-local reads that never need to
 * run outside the browser, so they stay ordinary TypeScript with no such constraint, ported
 * from the mockup's own small helpers (`colisAttendu`, `attendueParE`, `analyseFaite`,
 * `echOK`, `etapeH`'s sibling `recDeH`).
 */

export interface LigneColisAttendu {
  presence: string | null;
  pret_a_produire: string | null;
}

/** A line marked absent, with no verdict yet: the order stays open, waiting on a further
 *  parcel. Ported from `colisAttendu(l)`. */
export function colisAttendu(l: LigneColisAttendu): boolean {
  return l.presence === 'absent' && !l.pret_a_produire;
}

export interface CommandeAttendueParE {
  statut: StatutCommande;
}

/** Screen E's list: Payé or Expédié orders waiting for their first parcel, plus a
 *  Réception en cours order that still has a line waiting for a further one. Ported from
 *  `attendueParE(c)`. */
export function attendueParE(c: CommandeAttendueParE, lignes: readonly LigneColisAttendu[]): boolean {
  if (c.statut === 'Payé' || c.statut === 'Expédié') return true;
  return c.statut === 'Réception en cours' && lignes.some(colisAttendu);
}

export interface LigneAnalyse {
  analyse: string | null;
  analyse_fichier: string | null;
}

/** "Manquante" alone is enough to unlock Contrôler: the physical control does not wait for
 *  the supplier's paperwork. Ported from `analyseFaite(l)`. */
export function analyseFaite(l: LigneAnalyse): boolean {
  return l.analyse === 'Manquante' || (l.analyse === 'Reçue OK' && !!l.analyse_fichier);
}

export interface EchColis {
  oui?: boolean;
  nombre?: number | string | null;
  photo?: string | null;
}

export interface ReceptionEchOk {
  /** `jsonb` from the database: shaped like `EchColis` at runtime, typed loosely because
   *  Supabase's generated `Json` type carries no structure. */
  ech_colis: unknown;
}

/** Whether the "Échantillons dans le colis ?" question (step 37) is resolved: either not
 *  yet answered is NOT ok, answered "non" is ok, answered "oui" needs its count and photo
 *  too. Nothing on individual product lines can be touched until this is true. Ported from
 *  `echOK(r)`. */
export function echOK(r: ReceptionEchOk | null | undefined): boolean {
  const e = (r?.ech_colis ?? null) as EchColis | null;
  if (!e) return false;
  if (!e.oui) return true;
  return !!e.photo && Number(e.nombre) > 0;
}

/** Sort order for screen G's product list: already-online products first, new products
 *  last. Ported from `lignesG`'s sort. */
export function comparerLignesG(a: { nouveau: string | null }, b: { nouveau: string | null }): number {
  return (a.nouveau === 'oui' ? 1 : 0) - (b.nouveau === 'oui' ? 1 : 0);
}
