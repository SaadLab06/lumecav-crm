import type { ReactNode } from 'react';

/**
 * `table.t`. The stylesheet does all the work, so this is only here to stop twenty-one
 * screens each remembering to write `className="t"`, and to give the two row highlights
 * the spec uses a name: `orange` for a dispute, `vert` for a settled line.
 */
export function Table({ children, className }: { children?: ReactNode; className?: string }) {
  return <table className={['t', className].filter(Boolean).join(' ')}>{children}</table>;
}

export function Tr({
  etat,
  onClick,
  children,
}: {
  etat?: 'orange' | 'vert';
  onClick?: () => void;
  children?: ReactNode;
}) {
  return (
    <tr className={etat} onClick={onClick} style={onClick ? { cursor: 'pointer' } : undefined}>
      {children}
    </tr>
  );
}
