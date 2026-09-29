import { useAcces } from '@/lib/acces';
import { libelleDepuis, titreAlertes, useAlertesServeur } from '@/hooks/veille';
import './alertes.css';

/**
 * `#alertes-serveur`, the band under the top bar that tells Admin the server needs a look
 * (wave 14, docs/gaps.md P1-7): a backup too old, a disk filling up, a container down, the
 * certificate about to expire, the watchdog itself silent. It lists what
 * deploy/veille/lumecav-veille.sh reported (migration 0741), each with since when.
 *
 * Shown only to whoever may modify screen S (the matrix, never a role name: decision C2),
 * and only while there is something open. Nothing while loading, and nothing when the read
 * fails: an absent band claims nothing, whereas a guessed one would. Not a task, so Mon
 * poste is untouched (Admin never owns a task).
 */
export function AlertesServeur() {
  const { peutModifier, chargement } = useAcces();
  const autorise = !chargement && peutModifier('S');
  const alertes = useAlertesServeur(autorise);

  if (!autorise || !alertes.data || alertes.data.length === 0) return null;

  const liste = alertes.data;
  const critique = liste.some((a) => a.etat === 'critique');

  return (
    <section
      id="alertes-serveur"
      className={critique ? 'critique' : undefined}
      role="alert"
      aria-label="Alertes du serveur"
    >
      <b className="as-titre">{titreAlertes(liste)}</b>
      <ul>
        {liste.map((a) => (
          <li key={a.cle} className={a.etat}>
            <span className="as-etat">{a.etat === 'critique' ? 'Critique' : 'Alerte'}</span>
            <span className="as-quoi">{a.titre}</span>
            {a.detail ? <span className="as-detail">{a.detail}</span> : null}
            {a.depuis ? <span className="as-depuis">{libelleDepuis(a.depuis)}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
