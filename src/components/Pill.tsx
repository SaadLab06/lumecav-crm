import type { ReactNode } from 'react';

/** `.pill`. `st` is the blue status variant. */
export function Pill({ st, children }: { st?: boolean; children?: ReactNode }) {
  return <span className={st ? 'pill st' : 'pill'}>{children}</span>;
}

/** `.badge`, the orange outlined marker used for "Litige" and "Problème fournisseur". */
export function Badge({ children }: { children?: ReactNode }) {
  return <span className="badge">{children}</span>;
}
