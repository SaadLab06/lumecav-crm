import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { Role } from '@/domain/constants';
import { estAdmin, useSession } from '@/lib/session';

/**
 * Port of the mockup's `B(o)` helper, line 616.
 *
 * Four looks, all from `index.css`: default (pale yellow, "do this now"), `sec`, `big`
 * and `danger`. A disabled button keeps its reason: the mockup puts it in `title`, and the
 * stylesheet also carries a `.why` line under the button, so this renders both.
 *
 * `qui` is the step's own actor list. Checking membership in that list is how "is this
 * step mine" is answered, which is different from gating a screen on a person's name:
 * screens and panels go through `peutVoir` / `peutModifier`. PLAN.md decision C2.
 *
 * `col` is the spec step number. `.btn .col { display: none }` hides it exactly as the
 * mockup does, where `n(x)` returns an empty string; it stays in the markup so a future
 * debug mode can reveal every control's column without touching a call site.
 */

export type BtnKind = 'sec' | 'big' | 'danger';

export interface BtnProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'title'> {
  kind?: BtnKind | readonly BtnKind[];
  /** Roles allowed to press it. Admin always passes. */
  qui?: readonly Role[];
  /** `false` disables the button and shows `raison` under it. */
  actif?: boolean;
  raison?: string;
  /** Spec step number. Rendered hidden. */
  col?: number | string;
  children?: ReactNode;
}

export function Btn({
  kind,
  qui,
  actif,
  raison,
  col,
  className,
  disabled,
  children,
  ...rest
}: BtnProps) {
  const session = useSession();
  const role = session.data?.role;

  let inactif = Boolean(disabled);
  let pourquoi = '';

  if (qui && qui.length > 0 && role && !qui.includes(role) && !estAdmin(role)) {
    inactif = true;
    pourquoi = 'Réservé à : ' + qui.join(' ou ');
  } else if (actif === false) {
    inactif = true;
    pourquoi = raison ?? '';
  }

  const kinds = kind === undefined ? [] : Array.isArray(kind) ? [...kind] : [kind as BtnKind];
  const cls = ['btn', ...kinds, className].filter(Boolean).join(' ');

  return (
    <div>
      <button
        type="button"
        className={cls}
        disabled={inactif}
        title={pourquoi || undefined}
        {...rest}
      >
        {children}
        {col === undefined ? null : <span className="col">{col}</span>}
      </button>
      {inactif && pourquoi ? <span className="why">{pourquoi}</span> : null}
    </div>
  );
}

/** `.actions`: the row a screen's buttons sit in, one column per button so `.why` fits. */
export function Actions({ children }: { children?: ReactNode }) {
  return <div className="actions">{children}</div>;
}
