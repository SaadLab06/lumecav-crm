import { useLayoutEffect, useRef } from 'react';
import { NavLink, useLocation, matchPath } from 'react-router-dom';
import { ECRANS_NAV } from '@/domain/constants';
import { useAcces } from '@/lib/acces';
import { useSession } from '@/lib/session';
import { useCompteursTaches, useParcoursListe } from '@/hooks/transverse';
import { useFichesProduit } from '@/hooks/produits';
import { aFaireFiches } from '@/domain/prix';
import { positionMenu } from '@/lib/defilement';
import type { DernierePosition } from '@/lib/defilement';
import { ECRANS, cheminDe } from './ecrans';

/**
 * The left nav. Port of the mockup's `renderNav()`, line 1612.
 *
 * It walks `ECRANS_NAV`, the mockup's own `NAV` list, and keeps only the screens `peutVoir`
 * allows, so the menu each person gets falls out of the access matrix and never out of a
 * role name. Decision C2.
 *
 * One rule carries over verbatim: U is hidden from anyone who can see A, because Colis is
 * the entry point for the people who do not get the kanban. That test is on `peutVoir('A')`
 * and not on who the person is, so it survives a matrix edit on screen S.
 *
 * On a phone (under 760 px) the menu is one row that scrolls sideways, and a current entry
 * past the screen edge is scrolled into view (wave 14, W12-tel): only `#nav`'s own
 * `scrollLeft` is set, from `positionMenu` in src/lib/defilement.ts. On a desktop the menu
 * is a column that never overflows sideways, so nothing moves.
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

export function Nav() {
  const { peutVoir, peutModifier, entreeParLesColis } = useAcces();
  const { pathname } = useLocation();
  const role = useSession().data?.role;

  // `aFaire(k)`, mockup line 1597. Its Q, L, M and N branches count the person's own open
  // tasks by the screen their `lien` points at; its A and U branches count blocked orders
  // and parcels still to handle, which are derived from the Parcours, so they come off the
  // same list screen U lands on. Six of the seven badges never appeared before (wave 4 NAV3).
  const taches = useCompteursTaches(role);
  const parcours = useParcoursListe(peutVoir('U') || peutVoir('A') ? role : undefined);
  // K counts the sheets whose next forward step is the person's own, read off the actor
  // lists on `transitionsFiche`: the same data the Parcours uses, never a role branch.
  const fiches = useFichesProduit(peutVoir('K'));

  const parEcran = taches.data?.parEcran ?? {};
  const liste = parcours.data;

  function aFaire(lettre: string): number {
    switch (lettre) {
      case 'Q':
        return taches.data?.total ?? 0;
      case 'L':
        return (parEcran.L ?? 0) + (parEcran.P ?? 0);
      case 'M':
        return parEcran.M ?? 0;
      case 'N':
        return parEcran.N ?? 0;
      case 'K':
        return aFaireFiches(
          (fiches.data ?? []).map((f) => ({ statut: f.statut, prixEtat: f.prixEtat })),
          role,
        );
      case 'A':
        return peutModifier('A') ? (liste?.commandes.filter((c) => c.bloque).length ?? 0) : 0;
      case 'U':
        return entreeParLesColis || peutModifier('F')
          ? (liste?.colis.length ?? 0) + (liste?.commandes.filter((c) => c.courantLumecav).length ?? 0)
          : 0;
      default:
        return 0;
    }
  }

  const courante = lettreCourante(pathname);
  const actif = courante ? (GROUPE[courante] ?? courante) : null;

  const entrees = ECRANS_NAV.flatMap(([lettre, label]) => {
    if (!peutVoir(lettre)) return [];
    if (lettre === 'U' && peutVoir('A')) return [];
    // Mockup line 1616 relabels U to "Parcours" for Gauthier, who works on the product
    // sheets and never on a parcel. Among the people who reach this line at all,
    // "handles parcels" is what `entreeParLesColis` says (wave 4 NAV2).
    const texte = lettre === 'U' && !entreeParLesColis ? 'Parcours' : label;
    return [{ lettre, texte, compte: aFaire(lettre) }];
  });

  // The entries fill in once the access matrix resolves and the badges arrive later still,
  // each one moving the current link: every change re-measures, and `positionMenu` leaves
  // a row the person scrolled by hand where it is.
  const disposition = entrees.map((e) => e.lettre + ':' + (e.compte > 0 ? e.compte : '')).join(',');
  const navRef = useRef<HTMLElement>(null);
  const derniere = useRef<DernierePosition | null>(null);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const lien = nav.querySelector<HTMLElement>('a.cur');
    const boite = nav.getBoundingClientRect();
    const courant = lien ? lien.getBoundingClientRect() : null;
    const cible = positionMenu(
      { left: boite.left + nav.clientLeft, width: nav.clientWidth, scrollLeft: nav.scrollLeft, scrollWidth: nav.scrollWidth },
      courant ? { left: courant.left, width: courant.width } : null,
      actif,
      derniere.current,
    );
    if (cible === null) return;
    nav.scrollLeft = cible;
    derniere.current = { cle: actif, scrollLeft: nav.scrollLeft };
  }, [actif, disposition]);

  return (
    <nav id="nav" ref={navRef}>
      {entrees.map(({ lettre, texte, compte }) => (
        <NavLink key={lettre} to={cheminDe(lettre)} className={actif === lettre ? 'cur' : undefined}>
          {texte}
          {compte > 0 ? <span className="nbadge">{compte}</span> : null}
        </NavLink>
      ))}
    </nav>
  );
}
