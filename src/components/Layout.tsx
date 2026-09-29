import { Suspense } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { useAcces } from '@/lib/acces';
import { useSession } from '@/lib/session';
import { AlertesServeur } from './AlertesServeur';
import { cheminDe } from './ecrans';
import { MfaPortail } from './MfaPortail';
import { Nav } from './Nav';
import { TopBar } from './TopBar';

/**
 * Redirects to `/login` when nobody is signed in, and holds the render until the session
 * query has answered so a signed-in reload never flashes the login form.
 */
export function AuthGate() {
  const session = useSession();

  if (session.isPending) return <div id="main" className="empty" />;
  if (!session.data) return <Navigate to="/login" replace />;

  return <Outlet />;
}

/**
 * `#top` + `#layout` + `#main > #screen`, the mockup's shell. Between the top bar and the
 * layout, the server alert band (wave 14), which renders nothing unless the connected person
 * may modify screen S and the watchdog reported something open.
 */
export function Layout() {
  return (
    <>
      <TopBar />
      <AlertesServeur />
      <div id="layout">
        <Nav />
        <main id="main">
          <div id="screen">
            <Suspense fallback={<p className="empty">Chargement...</p>}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
      <MfaPortail />
    </>
  );
}

/**
 * The mockup's `ecranParDefaut()`: the first of Q, A, U, R, S the connected person can
 * see. It is what `/` resolves to, so everyone lands on a screen that is theirs.
 */
export function EcranParDefaut() {
  const { ecranParDefaut, chargement } = useAcces();
  if (chargement) return <p className="empty">Chargement...</p>;
  return <Navigate to={cheminDe(ecranParDefaut())} replace />;
}

/** Any unknown path. */
export function Introuvable() {
  return (
    <>
      <h2>Page introuvable</h2>
      <p className="empty">Cette adresse ne correspond à aucun écran.</p>
    </>
  );
}
