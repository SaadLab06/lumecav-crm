import { useState } from 'react';
import { DATE_DEMO, ROLE_COLOR } from '@/domain/constants';
import type { Role } from '@/domain/constants';
import { COMPTES_DEV, changerDeRole, seDeconnecter, useSession } from '@/lib/session';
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
 * "Retour" is wired here and its handler is deliberately a stub. Undo is server side, one
 * `action_log` row at a time with a reverse patch and a concurrency check, and it belongs
 * to wave 3 along with the rest of the correction system.
 */

const DEV = import.meta.env.DEV;

export function TopBar() {
  const session = useSession();
  const role = session.data?.role;
  const [enCours, setEnCours] = useState(false);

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

  function retour() {
    // Wave 3 replaces this with the `retour()` RPC: it undoes the connected person's last
    // click, one at a time, and refuses with a stated reason when something already left
    // the building or when someone else has acted on the same order since.
    toast('Retour : branché en vague 3.');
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
        <label>Date simulée</label>
        <b>{DATE_DEMO}</b>
      </div>

      <div className="ctl" style={{ marginLeft: 'auto' }}>
        <button
          type="button"
          className="tool"
          title="Annule la dernière action"
          onClick={retour}
        >
          Retour
        </button>
        <button type="button" className="tool danger" onClick={() => void seDeconnecter()}>
          Se déconnecter
        </button>
      </div>
    </header>
  );
}
