import { useState } from 'react';
import { ROLE_COLOR } from '@/domain/constants';
import type { Role } from '@/domain/constants';
import { COMPTES_DEV, changerDeRole, seDeconnecter, useSession } from '@/lib/session';
import { useRetour, useRetourEtat } from '@/hooks/transverse';
import { useAujourdhui, useHorlogeReelle } from '@/hooks/horloge';
import { ouvrirGestionMfa } from '@/hooks/mfa';
import { toast } from './toastStore';

/**
 * `#top`. Port of the mockup's header, with three differences that follow from this being
 * a real multi-user app rather than a single file demo.
 *
 * The "Je suis" select is the mockup's role dropdown, but it signs out and signs back in
 * as another seeded account instead of mutating a field, and it only exists in a dev
 * build. Role is an authenticated identity: assumption A2, and the reason the mockup's own
 * developer map flags its dropdown as a hole in the undo ownership check.
 *
 * "Retour" calls the `retour()` RPC. Everything that decides whether the undo is possible
 * lives in `retour_etat()`, which runs the same checks `retour()` runs: the actor's own
 * newest un-annulled `action_log` row, the `externe` reason when something already left the
 * building, and the version compare under the row lock when someone else has acted since
 * (PLAN.md section 4.1). The button's enabled state and the reason it prints both come from
 * that answer and are never guessed here, which is also what keeps it safe while the lossy
 * inverses of `0200_rpc_commandes.sql` are being fixed: the server decides, not the client.
 */

const DEV = import.meta.env.DEV;

export function TopBar() {
  const session = useSession();
  const role = session.data?.role;
  const [enCours, setEnCours] = useState(false);
  const etat = useRetourEtat();
  const annuler = useRetour();
  const jour = useAujourdhui();
  const reelle = useHorlogeReelle();

  // `retour_etat()` is the only source of both halves: never disabled without its reason,
  // never enabled on a guess. Disabled until it has answered.
  const peutAnnuler = Boolean(etat.data?.actif) && !annuler.isPending;
  const raisonRetour = etat.isPending
    ? 'Vérification en cours'
    : etat.isError
      ? (etat.error instanceof Error ? etat.error.message : 'État du retour inconnu')
      : (etat.data?.raison ?? '');
  const libelleRetour = etat.data?.label ?? 'Retour';

  async function basculer(cible: Role) {
    setEnCours(true);
    try {
      await changerDeRole(cible);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Changement de rôle impossible');
    } finally {
      setEnCours(false);
    }
  }

  async function retour() {
    try {
      const resume = await annuler.mutateAsync();
      toast(resume || 'Dernière action annulée');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Retour impossible');
    }
  }

  return (
    <header id="top">
      <h1>
        CRM LUMECAV <span>colonnes 1 à 116</span>
      </h1>

      {DEV ? (
        <div className="ctl">
          <label htmlFor="selRole">Je suis</label>
          <span className="role-dot" style={{ background: ROLE_COLOR[role ?? ''] ?? '#666' }} />
          <select
            id="selRole"
            value={role ?? ''}
            disabled={enCours}
            onChange={(e) => void basculer(e.target.value as Role)}
          >
            {COMPTES_DEV.map((c) => (
              <option key={c.role} value={c.role}>
                {c.role}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <div className="ctl">
          <span className="role-dot" style={{ background: ROLE_COLOR[role ?? ''] ?? '#666' }} />
          <b>{role ?? ''}</b>
        </div>
      )}

      <div className="ctl">
        <label>{reelle.data ? 'Date' : 'Date simulée'}</label>
        <b>{jour.data ?? ''}</b>
      </div>

      <div className="ctl" style={{ marginLeft: 'auto' }}>
        <button
          type="button"
          className="tool"
          disabled={!peutAnnuler}
          title={peutAnnuler ? libelleRetour : raisonRetour || libelleRetour}
          onClick={() => void retour()}
        >
          Retour
        </button>
        <button type="button" className="tool" onClick={ouvrirGestionMfa}>
          Double authentification
        </button>
        <button type="button" className="tool danger" onClick={() => void seDeconnecter()}>
          Se déconnecter
        </button>
      </div>
    </header>
  );
}
