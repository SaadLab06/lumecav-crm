/**
 * `.dot`. Colour is state in this app, not decoration:
 * `cur` is the pale yellow "someone can act on this now", `ok` the green "already done",
 * `warn` the orange dispute, and no state at all is "not reached yet".
 *
 * Several steps can be `cur` at the same time. That is a rule, not an accident.
 */
export function Dot({ etat }: { etat?: 'ok' | 'cur' | 'warn' }) {
  return <span className={etat ? 'dot ' + etat : 'dot'} />;
}
