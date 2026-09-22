import type { ReactNode } from 'react';

/**
 * `.block`, the card every screen groups content into. `ro` is the read only grey
 * variant, `centre` the narrow centred one used by the single question screens.
 */
export interface BlockProps {
  titre?: ReactNode;
  /** Rendered on the right of the title row, `.bt`. */
  extra?: ReactNode;
  ro?: boolean;
  centre?: boolean;
  className?: string;
  children?: ReactNode;
}

export function Block({ titre, extra, ro, centre, className, children }: BlockProps) {
  const cls = ['block', ro ? 'ro' : '', centre ? 'centre' : '', className].filter(Boolean).join(' ');
  return (
    <div className={cls}>
      {titre === undefined && extra === undefined ? null : (
        <div className="bt">
          <h3>{titre}</h3>
          {extra}
        </div>
      )}
      {children}
    </div>
  );
}

/** `.kv`, the two column key/value grid used inside a block. */
export function Kv({ children }: { children?: ReactNode }) {
  return <div className="kv">{children}</div>;
}

export function KvLigne({ k, children }: { k: ReactNode; children?: ReactNode }) {
  return (
    <>
      <div className="k">{k}</div>
      <div>{children}</div>
    </>
  );
}
