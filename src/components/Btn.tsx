import { useId } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { Role } from '@/domain/constants';
import { peutAgir } from '@/domain/parcours';
import { useSession } from '@/lib/session';

/**
 * Port of the mockup's `B(o)` helper, line 616.
 *
 * Four looks, all from `index.css`: default (pale yellow, "do this now"), `sec`, `big`
 * and `danger`. On a desktop a disabled button keeps its reason in `title` and nowhere
 * else. The stylesheet carries a `.why` rule, but `class="why"` appears zero times in the
 * mockup's own markup, so rendering it added a grey line under every disabled control that
 * the mockup does not have (wave 4 finding X1).
 *
 * Phones never show a `title`, so a grey button there said nothing at all (wave 12, open
 * item W12-tel). Since wave 14 the reason is also rendered as a `.raison-tel` line under the
 * button: `display: none` above 760 px, so the desktop stays the mockup's, pixel for pixel,
 * and a grey line under 760 px. The line is also the button's `aria-describedby`, which
 * hands the reason to a screen reader on every width. A "Réservé à : ..." line carries the
 * extra class `reserve`, so hiding only those on a phone is one CSS rule if Lukasz prefers
 * (docs/wave12/telephone.md, option b).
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
  /** Roles allowed to press it. Admin and Lukasz (all access, 2026-10-20) always pass. */
  qui?: readonly Role[];
  /** `false` disables the button and gives `raison` as the reason. */
  actif?: boolean;
  raison?: string;
  /** Spec step number. Rendered hidden. */
  col?: number | string;
  /**
   * `false` leaves the phone reason line to the caller, which renders one `RaisonTel` for a
   * group of buttons that share the same reason (ChoixMedia's sources). `title` stays.
   */
  raisonTel?: boolean;
  children?: ReactNode;
}

type Etat = Pick<BtnProps, 'qui' | 'actif' | 'raison' | 'disabled'>;

/** Whether the button is disabled, and why: the one rule `Btn` and `RaisonTel` share. */
function useEtat({ qui, actif, raison, disabled }: Etat): { inactif: boolean; pourquoi: string; reserve: boolean } {
  const session = useSession();
  const role = session.data?.role;

  const restreint = Boolean(qui && qui.length > 0);
  // Until the session resolves there is no role to test the actor list against. Staying
  // enabled through that window let anyone press a restricted button on first paint, so a
  // button with a `qui` list starts disabled and is released once the role is known.
  if (restreint && !role) return { inactif: true, pourquoi: '', reserve: false };
  // peutAgir: the step's own actors, plus Admin and the owner (Lukasz, "all access").
  if (restreint && role && !peutAgir(qui, role)) {
    return { inactif: true, pourquoi: 'Réservé à : ' + qui!.join(' ou '), reserve: true };
  }
  if (actif === false) return { inactif: true, pourquoi: raison ?? '', reserve: false };
  return { inactif: Boolean(disabled), pourquoi: '', reserve: false };
}

function classeRaison(reserve: boolean): string {
  return reserve ? 'raison-tel reserve' : 'raison-tel';
}

export function Btn({
  kind,
  qui,
  actif,
  raison,
  col,
  raisonTel = true,
  className,
  disabled,
  children,
  ...rest
}: BtnProps) {
  const { inactif, pourquoi, reserve } = useEtat({ qui, actif, raison, disabled });
  const id = useId();
  const ligne = raisonTel && pourquoi !== '';

  const kinds = kind === undefined ? [] : Array.isArray(kind) ? [...kind] : [kind as BtnKind];
  const cls = ['btn', ...kinds, className].filter(Boolean).join(' ');

  return (
    <div>
      <button
        type="button"
        className={cls}
        disabled={inactif}
        title={pourquoi || undefined}
        aria-describedby={ligne ? id : undefined}
        {...rest}
      >
        {children}
        {col === undefined ? null : <span className="col">{col}</span>}
      </button>
      {ligne ? (
        <span id={id} className={classeRaison(reserve)}>
          {pourquoi}
        </span>
      ) : null}
    </div>
  );
}

/**
 * The phone reason line alone, for a group of `Btn` rendered with `raisonTel={false}` that
 * share `qui`, `actif` and `raison`: one line under the group instead of one per button.
 * Nothing when the group is enabled.
 */
export function RaisonTel(props: Etat) {
  const { pourquoi, reserve } = useEtat(props);
  return pourquoi ? <span className={classeRaison(reserve)}>{pourquoi}</span> : null;
}

/** `.actions`: the row a screen's buttons sit in, one column per button. */
export function Actions({ children }: { children?: ReactNode }) {
  return <div className="actions">{children}</div>;
}
