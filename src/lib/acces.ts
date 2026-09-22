import { useQuery } from '@tanstack/react-query';
import { supabase } from './supabase';
import { estAdmin, useSession } from './session';
import type { Niveau, Role } from '@/domain/constants';

/**
 * The permission matrix, read from the `acces` table.
 *
 * Screen S edits this table at runtime, which is why the matrix is an ordinary query and
 * never a constant, never a build time table and never cached beyond a normal query
 * lifetime. Lukasz changing a cell on S and the nav reflecting it one invalidation later
 * is the point.
 *
 * This file and `src/lib/session.ts` are the only two places where a role name may be
 * written as a literal, and here it happens only through `estAdmin`. Decision C2 in
 * PLAN.md section 9: no screen and no panel is ever gated on a person's name.
 */

export const CLE_ACCES = ['acces'] as const;

export type MatriceAcces = Record<string, Partial<Record<Role, Niveau>>>;

async function chargerAcces(): Promise<MatriceAcces> {
  const { data, error } = await supabase.from('acces').select('ecran, role, niveau');
  if (error) throw error;

  const matrice: MatriceAcces = {};
  for (const ligne of data ?? []) {
    const ecran = ligne.ecran as string;
    const ligneEcran = matrice[ecran] ?? {};
    ligneEcran[ligne.role as Role] = ligne.niveau as Niveau;
    matrice[ecran] = ligneEcran;
  }
  return matrice;
}

export interface Acces {
  /** `rien` until the matrix and the session have both loaded. */
  niveau: (ecran: string) => Niveau;
  peutVoir: (ecran: string) => boolean;
  peutModifier: (ecran: string) => boolean;
  /** The mockup's `ecranParDefaut()`: first of Q, A, U, R, S the person can see. */
  ecranParDefaut: () => string;
  /**
   * The person whose entry point is the parcels rather than the order kanban: they work on
   * M (Scan) and have no access to A (Commandes) at all.
   *
   * The mockup tests `S.role==='LUMECAV'` in three places (the nav label at line 1616, the
   * U list title at 2580 and the "Litige en cours" panel at 2609). Decision C2 forbids a
   * role literal outside this file and `session.ts`, so the same distinction is derived
   * from the matrix: with the seeded matrix "sees M and not A" is LUMECAV and nobody else,
   * Admin included, which is exactly what those three tests mean.
   */
  entreeParLesColis: boolean;
  matrice: MatriceAcces;
  chargement: boolean;
}

const ORDRE_DEFAUT = ['Q', 'A', 'U', 'R', 'S'];

export function useAcces(): Acces {
  const session = useSession();
  const role = session.data?.role;

  const requete = useQuery({
    queryKey: CLE_ACCES,
    queryFn: chargerAcces,
    enabled: Boolean(role),
  });

  const matrice = requete.data ?? {};
  const admin = estAdmin(role);

  const niveau = (ecran: string): Niveau => {
    if (admin) return 'modifier';
    if (!role) return 'rien';
    return matrice[ecran]?.[role] ?? 'rien';
  };

  const peutVoir = (ecran: string) => niveau(ecran) !== 'rien';
  const peutModifier = (ecran: string) => niveau(ecran) === 'modifier';

  const ecranParDefaut = () => ORDRE_DEFAUT.find((e) => peutVoir(e)) ?? 'Q';

  return {
    niveau,
    peutVoir,
    peutModifier,
    ecranParDefaut,
    entreeParLesColis: peutVoir('M') && !peutVoir('A'),
    matrice,
    chargement: session.isPending || (Boolean(role) && requete.isPending),
  };
}
