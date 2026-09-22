import { TitreEcran } from './Hdr';
import type { ScreenProps } from './types';

/**
 * What every route renders until its screen module exists.
 *
 * `src/router.tsx` declares all 21 routes up front and resolves each one against
 * `src/screens/**`. A screen whose module is not there yet falls back to this, which is
 * what lets `npm run dev` boot with every route reachable while four wave 2 agents work in
 * parallel, and what keeps them out of the router.
 */
export function Placeholder({
  lettre,
  nom,
  embedded,
}: { lettre: string; nom: string } & ScreenProps) {
  return (
    <>
      <TitreEcran lettre={lettre} nom={nom} embedded={embedded} />
      <div className="block">
        <p className="empty">
          Écran {lettre} · {nom}. Module pas encore écrit.
        </p>
      </div>
    </>
  );
}

export default Placeholder;
