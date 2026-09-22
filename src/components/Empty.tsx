import type { ReactNode } from 'react';

/** `.empty`. The default wording is the mockup's, used everywhere a list has nothing in it. */
export function Empty({ children }: { children?: ReactNode }) {
  return <p className="empty">{children ?? "Rien pour l'instant."}</p>;
}
