import { useContext, useMemo } from 'react';
import type { ReactNode } from 'react';
import { UNSAFE_LocationContext, UNSAFE_RouteContext } from 'react-router-dom';

/**
 * Renders a wave 2 screen inside screen U with the route parameters that screen expects.
 *
 * The mockup does this by assigning `S.arg` before calling `renderC()` / `renderG()` /
 * `renderH()` and restoring it afterwards. Here the equivalent state is the URL: screen C
 * reads `useParams().cmdId`, G reads `recId`, H and J read `ligneId`, K reads
 * `?ligne=<uuid>`. While U is mounted the URL says `/parcours/:id/etape/:idx`, so none of
 * those are present.
 *
 * React Router v6 offers no supported way to hand a child a different set of parameters,
 * and nesting a second `<Router>` is refused outright by an invariant. What it does offer
 * is the two contexts those hooks read, exported as `UNSAFE_*` precisely so an application
 * that needs this can reach them. `useParams()` returns the `params` of the last entry in
 * `RouteContext.matches`; `useSearchParams()` reads `LocationContext.location.search`.
 * Overriding exactly those two, for exactly the subtree of the embedded screen, is the
 * smallest thing that makes the mockup's dispatch work without editing ten screens this
 * slice does not own.
 *
 * Navigation is deliberately left alone: `useNavigate` still drives the real router, so a
 * link inside an embedded screen leaves the Parcours rather than silently moving a private
 * history nobody can see.
 */
export function Embarque({
  params,
  search,
  children,
}: {
  /** Route parameters to add or override for the subtree. */
  params?: Record<string, string | undefined>;
  /** Query string, leading `?` included, for a screen that reads `useSearchParams()`. */
  search?: string;
  children: ReactNode;
}) {
  const route = useContext(UNSAFE_RouteContext);
  const emplacement = useContext(UNSAFE_LocationContext);

  const valeurRoute = useMemo(() => {
    if (!params) return route;
    const matches = route.matches;
    const dernier = matches[matches.length - 1];
    if (!dernier) return route;
    return {
      ...route,
      matches: [...matches.slice(0, -1), { ...dernier, params: { ...dernier.params, ...params } }],
    };
    // `params` is an object literal at every call site, so it is listed by value.
  }, [route, params]);

  const valeurEmplacement = useMemo(() => {
    if (search === undefined) return emplacement;
    return { ...emplacement, location: { ...emplacement.location, search } };
  }, [emplacement, search]);

  return (
    <UNSAFE_RouteContext.Provider value={valeurRoute}>
      <UNSAFE_LocationContext.Provider value={valeurEmplacement}>
        {children}
      </UNSAFE_LocationContext.Provider>
    </UNSAFE_RouteContext.Provider>
  );
}
