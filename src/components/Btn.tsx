import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { Role } from '@/domain/constants';
import { estAdmin, useSession } from '@/lib/session';

/**
 * Port of the mockup's `B(o)` helper, line 616.
 *
 * Four looks, all from `index.css`: default (pale yellow, "do this now"), `sec`, `big`
 * and `danger`. A disabled button keeps its reason in `title` and nowhere else. The
 * stylesheet carries a `.why` rule, but `class="why"` appears zero times in the mockup's
 * own markup, so rendering it added a grey line under every disabled control that the
 * mockup does not have (wave 4 finding X1).
 *
 * `qui` takes precedence over `actif` when both would disable, and the actor list is the
 * reason shown. That is `B(o)`'s own `if / else if` at mockup line 618 to 619, kept on
 * purpose: "réservé à" is the more useful of the two answers.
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

  const restreint = Boolean(qui && qui.length > 0);
  // Until the session resolves there is no role to test the actor list against. Staying
  // enabled through that window let anyone press a restricted button on first paint, so a
  // button with a `qui` list starts disabled and is released once the role is known.
  if (restreint && !role) {
    inactif = true;
  } else if (restreint && role && !qui!.includes(role) && !estAdmin(role)) {
    inactif = true;
    pourquoi = 'Réservé à : ' + qui!.join(' ou ');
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
    </div>
  );
}

/** `.actions`: the row a screen's buttons sit in, one column per button. */
export function Actions({ children }: { children?: ReactNode }) {
  return <div className="actions">{children}</div>;
}
