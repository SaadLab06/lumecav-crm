import { Fragment, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { quiSuite, suiteEtapes, texteSuite, titreSuite } from '@/domain/parcours';
import { useAcces } from '@/lib/acces';
import { useSession } from '@/lib/session';
import { useParcours } from '@/hooks/transverse';
import { messageCourant, toast } from './toastStore';
import { Who } from './Who';

// Deliberate addition beyond the 1:1 mockup, asked for by the user on 2026-09-26.

/** How long after this tab's own last successful click a finished part still toasts. */
const FENETRE_CLIC_MS = 30_000;

/** Did this tab itself just commit something? Read from the mutation cache, never a clock in render. */
function clicRecent(qc: QueryClient): boolean {
  const maintenant = Date.now();
  return qc
    .getMutationCache()
    .getAll()
    .some((m) => m.state.status === 'success' && maintenant - m.state.submittedAt < FENETRE_CLIC_MS);
}

/**
 * The pale green "who is next" block. It appears only once the connected person has no
 * yellow step left on this order (a "Facture reçue" that is not late does not count, it is
 * listed underneath instead), and only when the person has a step on this order at all. It
 * says "Votre partie est terminée" only when `suiteEtapes` can prove it, "Rien à faire pour
 * vous pour l'instant" otherwise, then which step comes next and who takes it. Built on the
 * derived Parcours as the server sent it (`useParcours`), so it never names more than the
 * payload carries. Since the user's decision of 2026-09-26 that includes, for every viewer,
 * the role(s) expected on a step still to do ("par Lukasz", "par Karol ou Lukasz"): never
 * Admin, and "automatiquement" for "Clôturée". Nothing else of someone else's step.
 *
 * When the person's last yellow step disappears right after one of their own clicks, the
 * same message is also toasted once. Never on first render, never when switching orders.
 */
export function SuiteEtapes({ id }: { id: string | null | undefined }) {
  const session = useSession();
  const role = session.data?.role;
  const { peutVoir } = useAcces();
  const visible = !!id && !!role && peutVoir('U');
  const vue = useParcours(visible ? (id ?? undefined) : undefined, role);
  const qc = useQueryClient();

  const d = vue.data;
  const suite = useMemo(
    () => (d && d.etapes.length ? suiteEtapes(d.etapes, role, d.statut) : null),
    [d, role],
  );
  const sujet = d?.type === 'reception' ? 'colis' : 'commande';

  const precedent = useRef<{ id: string; aMoi: boolean } | null>(null);
  useEffect(() => {
    if (!suite || !d) return;
    const avant = precedent.current;
    precedent.current = { id: d.id, aMoi: suite.aMoi };
    if (avant && avant.id === d.id && avant.aMoi && !suite.aMoi && clicRecent(qc)) {
      // Keep whatever the click itself just said ("Litige : Slack envoyé..."), then ours.
      const deja = messageCourant();
      const texte = texteSuite(suite, sujet);
      toast(deja ? deja + ' · ' + texte : texte);
    }
  }, [suite, d, qc, sujet]);

  if (!visible || !d || !suite || suite.aMoi || (!suite.participe && !suite.terminee)) return null;

  return (
    <div className="block suite" role="status">
      <h3>{titreSuite(suite, sujet)}</h3>
      {suite.prochaines.length ? (
        <>
          <div className="small muted">
            {suite.prochaines.length > 1 ? 'Étapes suivantes' : 'Étape suivante'} :
          </div>
          <ul>
            {suite.prochaines.map((p) => (
              <li key={p.index}>
                <Link to={`/parcours/${d.id}/etape/${p.index}`}>
                  {p.numero} &middot; {p.etape}
                </Link>
                {', '}
                {p.acteurs && p.acteurs.length ? (
                  <>
                    par{' '}
                    {p.acteurs.map((a, k) => (
                      <Fragment key={a}>
                        {k ? ' ou ' : null}
                        <Who role={a} />
                      </Fragment>
                    ))}
                  </>
                ) : (
                  // "automatiquement", or the bar's waiting label when nobody was named.
                  <>{quiSuite(p)}</>
                )}
                {p.dispo ? null : <span className="muted"> (pas encore ouverte)</span>}
              </li>
            ))}
          </ul>
        </>
      ) : suite.terminee ? null : (
        <div className="small muted">Aucune autre étape en attente pour l'instant.</div>
      )}
      {suite.secondaires.length ? (
        <>
          <div className="small muted">Sans urgence, il vous reste aussi :</div>
          <ul>
            {suite.secondaires.map((p) => (
              <li key={p.index}>
                <Link to={`/parcours/${d.id}/etape/${p.index}`}>
                  {p.numero} &middot; {p.etape}
                </Link>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
