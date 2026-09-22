import { NavLink, useLocation, matchPath } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ECRANS_ACCES } from '@/domain/constants';
import { useAcces } from '@/lib/acces';
import { useSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';
import { ECRANS, cheminDe } from './ecrans';

/**
 * The left nav. Port of the mockup's `renderNav()`, line 1621.
 *
 * It walks `ECRANS_ACCES` in the mockup's order and keeps only the screens `peutVoir`
 * allows, so the menu each person gets falls out of the access matrix and never out of a
 * role name. Decision C2.
 *
 * One rule carries over verbatim: U is hidden from anyone who can see A, because Colis is
 * the entry point for the people who do not get the kanban. That test is on `peutVoir('A')`
 * and not on who the person is, so it survives a matrix edit on screen S.
 */

/**
 * Which nav entry lights up for a screen that has no entry of its own. The mockup groups
 * the detail screens under the list they were opened from.
 */
const GROUPE: Record<string, string> = {
  B: 'A',
  C: 'A',
  T: 'A',
  E: 'U',
  F: 'U',
  G: 'U',
  H: 'U',
  I: 'U',
  J: 'U',
  O: 'K',
  P: 'L',
};

function lettreCourante(pathname: string): string | null {
  for (const e of ECRANS) {
    for (const chemin of e.chemins) {
      if (matchPath({ path: chemin, end: true }, pathname)) return e.lettre;
    }
  }
  return null;
}

function useNombreTaches() {
  const session = useSession();
  const role = session.data?.role;

  return useQuery({
    queryKey: ['taches-ouvertes', role],
    queryFn: async () => {
      if (!role) return 0;
      const { count, error } = await supabase
        .from('tache')
        .select('id', { count: 'exact', head: true })
        .eq('ouverte', true)
        .eq('pour', role);
      if (error) throw error;
      return count ?? 0;
    },
    enabled: Boolean(role),
  });
}

export function Nav() {
  const { peutVoir } = useAcces();
  const { pathname } = useLocation();
  const taches = useNombreTaches();

  const courante = lettreCourante(pathname);
  const actif = courante ? (GROUPE[courante] ?? courante) : null;

  return (
    <nav id="nav">
      {ECRANS_ACCES.map(([lettre, label]) => {
        if (!peutVoir(lettre)) return null;
        if (lettre === 'U' && peutVoir('A')) return null;

        const compte = lettre === 'Q' ? (taches.data ?? 0) : 0;

        return (
          <NavLink
            key={lettre}
            to={cheminDe(lettre)}
            className={actif === lettre ? 'cur' : undefined}
          >
            {label}
            {compte > 0 ? <span className="nbadge">{compte}</span> : null}
          </NavLink>
        );
      })}
    </nav>
  );
}
