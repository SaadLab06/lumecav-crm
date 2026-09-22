/**
 * The toast store. Port of the mockup's `toast(m)`, line 342: one message at a time, at
 * the bottom, for 2600 ms. A second call replaces the first and restarts the clock rather
 * than queueing, which is exactly what the mockup does with its single `clearTimeout`.
 *
 * It lives at module scope, outside the React tree, so any code can call `toast(...)`
 * without a hook, a context or a prop drill. It is a separate module from `Toast.tsx` so
 * that the component file exports nothing but a component and fast refresh keeps working.
 */

const DUREE = 2600;

type Abonne = (m: string | null) => void;

const abonnes = new Set<Abonne>();
let minuteur: ReturnType<typeof setTimeout> | null = null;
let courant: string | null = null;

function diffuser(m: string | null) {
  courant = m;
  for (const a of abonnes) a(m);
}

export function messageCourant(): string | null {
  return courant;
}

export function abonner(a: Abonne): () => void {
  abonnes.add(a);
  return () => {
    abonnes.delete(a);
  };
}

export function toast(m: string): void {
  if (minuteur) clearTimeout(minuteur);
  diffuser(m);
  minuteur = setTimeout(() => {
    minuteur = null;
    diffuser(null);
  }, DUREE);
}
