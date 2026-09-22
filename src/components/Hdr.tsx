import type { ReactNode } from 'react';
import { ecran } from './ecrans';

/** `.hdr`, the title row every standalone screen opens with. */
export function Hdr({ children }: { children?: ReactNode }) {
  return <div className="hdr">{children}</div>;
}

/**
 * The screen title. The spec letter is printed inside a `.let` span exactly as the mockup
 * does, and `h2 .let { display: none }` keeps it out of the UI while leaving it in the
 * markup, so a screen stays identifiable against the spec.
 *
 * `embedded` drops the whole header: screen U supplies its own when it renders a screen
 * inline.
 */
export function TitreEcran({
  lettre,
  nom,
  lead,
  embedded,
}: {
  lettre: string;
  nom?: ReactNode;
  lead?: ReactNode;
  embedded?: boolean;
}) {
  if (embedded) return null;
  const titre = nom ?? ecran(lettre)?.nom ?? lettre;
  return (
    <>
      <h2>
        <span className="let">{lettre} · </span>
        {titre}
      </h2>
      {lead === undefined ? null : <p className="lead">{lead}</p>}
    </>
  );
}
