import type { ReactNode } from 'react';

/**
 * `.rrow`, the one line clickable record used by the reception, litige and label lists.
 * Inside it, `.rid` is the bold identifier on the left and `.cid` the muted one pushed to
 * the right edge.
 */
export function Row({ onClick, children }: { onClick?: () => void; children?: ReactNode }) {
  if (!onClick) return <div className="rrow">{children}</div>;
  return (
    <div
      className="rrow"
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
