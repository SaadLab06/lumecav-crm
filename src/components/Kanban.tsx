import type { ReactNode } from 'react';

/**
 * `.kanban`, one column per status. Screen A boards `STATUTS`, screen K boards
 * `STATUTS_FICHE`. The columns scroll horizontally rather than wrapping, which is what
 * keeps the status order readable as a pipeline.
 */
export function Kanban({ children }: { children?: ReactNode }) {
  return <div className="kanban">{children}</div>;
}

export function KanbanCol({
  titre,
  compte,
  children,
}: {
  titre: ReactNode;
  compte?: number;
  children?: ReactNode;
}) {
  return (
    <div className="kcol">
      <h4>
        {titre}
        {compte === undefined ? null : <span>{compte}</span>}
      </h4>
      {children}
    </div>
  );
}

export function KanbanCard({ onClick, children }: { onClick?: () => void; children?: ReactNode }) {
  if (!onClick) return <div className="kcard">{children}</div>;
  return (
    <div
      className="kcard"
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
    >
      {children}
    </div>
  );
}
