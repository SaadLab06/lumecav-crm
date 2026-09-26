import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { useSimulationsOuvertes } from '@/hooks/horloge';

/**
 * Port of the mockup's `SIM(label, act, a, dis)` helper, line 624: a stand-in for an event
 * that comes from outside the CRM (a WooCommerce sale, a CRM SAV webhook). `.sim` is the
 * dashed border in the simulation colour and `.tag` the filled "Simulation" label, both in
 * `index.css`.
 *
 * No `qui`, `col` or `actif`: `SIM()` takes none of them, only a disabled flag. Whether the
 * person may write is still checked by the RPC the click calls.
 *
 * Renders nothing unless the simulated clock is confirmed (`useSimulationsOuvertes`): on the
 * real clock one click would write fake data into real stock. Kept here so every SimBtn,
 * present or future, is covered; a call site only hides its own inputs and wrappers with the
 * same hook. Server side, 0724 refuses the same RPCs on the real clock.
 */
export interface SimBtnProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'type'> {
  children?: ReactNode;
}

export function SimBtn({ children, ...rest }: SimBtnProps) {
  const ouvertes = useSimulationsOuvertes();
  if (!ouvertes) return null;
  return (
    <button type="button" className="sim" {...rest}>
      <span className="tag">Simulation</span>
      {children}
    </button>
  );
}
