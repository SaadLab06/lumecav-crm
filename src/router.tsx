import { lazy } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';
import { createBrowserRouter } from 'react-router-dom';
import type { RouteObject } from 'react-router-dom';
import { ECRANS } from '@/components/ecrans';
import type { EcranCRM } from '@/components/ecrans';
import { AuthGate, EcranParDefaut, Introuvable, Layout } from '@/components/Layout';
import { Login } from '@/components/Login';
import { Placeholder } from '@/components/Placeholder';
import type { ScreenProps } from '@/components/types';

/**
 * All 21 screens, all 24 paths, declared up front. PLAN.md section 2.
 *
 * Declaring every route in wave 1 is what keeps four wave 2 agents out of this file: a
 * screen module appearing at `src/screens/<module>.tsx` with a default export is the
 * entire handover. Until it exists, the route renders `Placeholder`.
 *
 * The resolution goes through `import.meta.glob` rather than a literal `import()` per
 * screen on purpose. A literal import of a module that does not exist yet fails `tsc`, so
 * the router could not be written ahead of the screens at all; the glob is evaluated by
 * Vite against whatever is on disk and resolves to an empty record while `src/screens` is
 * empty. No stub files, no placeholder modules, nothing for wave 2 to delete.
 */

type ModuleEcran = { default: ComponentType<ScreenProps> };

const MODULES = import.meta.glob('/src/screens/**/*.tsx') as Record<
  string,
  () => Promise<ModuleEcran>
>;

/**
 * The loader a route resolves through. Exported so a smoke check can await it directly
 * rather than going through Suspense.
 */
export function chargeurEcran(e: EcranCRM): () => Promise<ModuleEcran> {
  const cle = '/src/screens/' + e.module + '.tsx';
  const charger = MODULES[cle];
  if (charger) return charger;
  const remplacant: ModuleEcran = {
    default: ({ embedded }: ScreenProps) => (
      <Placeholder lettre={e.lettre} nom={e.nom} embedded={embedded} />
    ),
  };
  return () => Promise.resolve(remplacant);
}

function composant(e: EcranCRM): LazyExoticComponent<ComponentType<ScreenProps>> {
  return lazy(chargeurEcran(e));
}

/** One route object per path, in `ECRANS` order. */
export const routesEcrans: RouteObject[] = ECRANS.flatMap((e) => {
  const Ecran = composant(e);
  return e.chemins.map((chemin) => ({ path: chemin, element: <Ecran /> }));
});

export const routes: RouteObject[] = [
  { path: '/login', element: <Login /> },
  {
    element: <AuthGate />,
    children: [
      {
        element: <Layout />,
        children: [
          { index: true, element: <EcranParDefaut /> },
          ...routesEcrans,
          { path: '*', element: <Introuvable /> },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
