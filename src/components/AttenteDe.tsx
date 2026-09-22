import { attenteDe } from './attente';

/**
 * The collapsed "En attente de {LUMECAV | LUMECAV ou CBDOO | CBDOO}" bar, shown in place
 * of a step's detail to anyone who cannot act on it.
 */
export function AttenteDe({ qui2 }: { qui2: readonly string[] | null | undefined }) {
  return <span className="attente">En attente de {attenteDe(qui2)}</span>;
}
