import { Block, EcranNonVisible, Empty, Table, TitreEcran, Tr, Who, toast } from '@/components';
import type { ScreenProps } from '@/components';
import { ECRANS_ACCES, NIVEAUX, ROLES } from '@/domain/constants';
import type { Niveau, Role } from '@/domain/constants';
import { estAdmin } from '@/lib/session';
import { useAcces } from '@/lib/acces';
import { useDefinirAcces, useMatriceComplete } from '@/hooks/transverse';

/**
 * S. Accès. Port of `renderS` and `A.acces`, mockup-v31-renders.js lines 1135 to 1152.
 *
 * The matrix is data, not a compile time constant: a cell changed here takes effect on the
 * next query with no deploy, which is exactly what makes every other screen's
 * `peutVoir` / `peutModifier` gate meaningful (PLAN.md section 1.6).
 *
 * The Admin column is immutable, and is guarded three times over: this screen never renders
 * a control for it, `s_acces` refuses it, and a trigger on the table refuses it again. The
 * one place in the app outside `src/lib/` where a role is named is that column test, and it
 * goes through `estAdmin` for exactly that reason.
 */
export default function Acces({ embedded }: ScreenProps) {
  const { peutVoir, peutModifier } = useAcces();
  const { data, isPending } = useMatriceComplete();
  const definir = useDefinirAcces();

  if (!peutVoir('S')) {
    return (
      <>
        <EcranNonVisible nom="Accès" />
      </>
    );
  }

  const modifiable = peutModifier('S');
  const matrice = new Map((data ?? []).map((c) => [c.ecran + '|' + c.role, c.niveau]));
  const niveauDe = (ecran: string, role: Role): Niveau => matrice.get(ecran + '|' + role) ?? 'rien';

  async function changer(ecran: string, role: Role, niveau: Niveau) {
    try {
      await definir.mutateAsync({ ecran, role, niveau });
      toast('Accès mis à jour');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Modification refusée');
    }
  }

  return (
    <>
      <TitreEcran lettre="S" embedded={embedded} />
      {isPending ? <Empty>Chargement...</Empty> : null}

      <Block>
        <Table>
          <tbody>
            <tr>
              <th>Écran</th>
              {ROLES.map((r) => (
                <th key={r}>
                  <Who role={r} />
                </th>
              ))}
            </tr>
            {ECRANS_ACCES.map(([cle, label]) => (
              <Tr key={cle}>
                <td>
                  <b>{label}</b>
                </td>
                {ROLES.map((r) => {
                  const valeur = niveauDe(cle, r);
                  // Mockup line 2712: `k==='S' && r==='Admin'`, one cell, so an admin cannot
                  // lock themselves out of this screen. Locking the whole Admin column made
                  // the other twenty cells read-only too (wave 4 S1).
                  const verrouille = cle === 'S' && estAdmin(r);
                  return (
                    <td key={r}>
                      {modifiable && !verrouille ? (
                        <select
                          value={valeur}
                          disabled={definir.isPending}
                          onChange={(e) => void changer(cle, r, e.target.value as Niveau)}
                        >
                          {NIVEAUX.map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className={valeur === 'rien' ? 'muted' : ''}>{valeur}</span>
                      )}
                    </td>
                  );
                })}
              </Tr>
            ))}
          </tbody>
        </Table>
      </Block>
    </>
  );
}
