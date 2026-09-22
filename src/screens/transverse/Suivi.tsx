import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Block, Btn, Dot, EcranNonVisible, Empty, Hdr, Pill, Row, Table, TitreEcran, Tr, Who, cheminDe } from '@/components';
import type { ScreenProps } from '@/components';
import { SEUIL_RETARD } from '@/domain/parcours';
import { useAcces } from '@/lib/acces';
import { useSession } from '@/lib/session';
import { useParcours, useSuiviListe } from '@/hooks/transverse';

/**
 * T. Suivi. Port of `renderT`, `renderTListe` and `renderTCommande`,
 * mockup-v31-renders.js lines 883 to 913.
 *
 * Read only: it never writes, and every row's "Ouvrir" hands over to the Parcours, which
 * is where acting on a step happens. Opened from a Parcours (`?de=parcours`) it returns to
 * that Parcours rather than to the order list, exactly as the cross-cutting rules require.
 */

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export default function Suivi({ embedded }: ScreenProps) {
  const { cmdId } = useParams<{ cmdId: string }>();
  const { peutVoir } = useAcces();

  if (!peutVoir('T')) {
    return (
      <>
        <EcranNonVisible nom="Suivi" />
      </>
    );
  }

  if (cmdId) return <SuiviCommande cmdId={cmdId} />;
  return <ListeSuivi embedded={embedded} />;
}

function ListeSuivi({ embedded }: ScreenProps) {
  return (
    <>
      <TitreEcran lettre="T" embedded={embedded} />
      <LignesSuivi />
    </>
  );
}

/**
 * `renderTListe()` on its own. The mockup calls it from two places: screen T, and screen
 * A's "Blocages" tab (line 1641), which is why it is a component rather than part of
 * `ListeSuivi` (wave 4 A4).
 */
export function LignesSuivi() {
  const navigate = useNavigate();
  const { data, isPending } = useSuiviListe();

  return (
    <>
      {isPending ? <Empty>Chargement...</Empty> : null}
      {!isPending && (data ?? []).length === 0 ? <Empty>Aucune commande en cours.</Empty> : null}
      {(data ?? []).map((c) => (
        <Row key={c.id} onClick={() => navigate('/suivi/' + c.id)}>
          <span className="rid">{c.fournisseur}</span>
          <span>{c.id}</span>
          <Pill st>{c.statut}</Pill>
          <span className="muted">
            {c.faites}/{c.total} étapes
          </span>
          {c.courant ? (
            <span className={c.bloque ? 'orange' : ''}>
              {c.bloque ? 'bloqué : ' : 'en cours : '}
              {c.courant}
              {c.attente
                ? c.retard
                  ? ' · livraison en retard'
                  : ''
                : c.jours > SEUIL_RETARD
                  ? ' · depuis ' + c.jours + ' jours'
                  : ''}
            </span>
          ) : c.factureManquante ? (
            <span className="orange">clôturée, facture manquante</span>
          ) : (
            <span className="ok">terminée</span>
          )}
        </Row>
      ))}
    </>
  );
}

function SuiviCommande({ cmdId }: { cmdId: string }) {
  const navigate = useNavigate();
  const [recherche] = useSearchParams();
  const session = useSession();
  const { peutVoir } = useAcces();
  const vue = useParcours(cmdId, session.data?.role);

  const depuisParcours = recherche.get('de') === 'parcours';

  if (vue.isPending) return <Empty>Chargement...</Empty>;
  if (!vue.data) return <Empty>Commande introuvable.</Empty>;
  const d = vue.data;

  function ouvrir(i: number, lien: { screen: string; arg?: string | null } | null | undefined) {
    if (peutVoir('U')) {
      navigate(`/parcours/${cmdId}/etape/${i}`);
      return;
    }
    if (!lien) return;
    const chemin = cheminDe(lien.screen);
    navigate(lien.arg ? chemin.replace(/:[A-Za-z]+/, encodeURIComponent(lien.arg)) : chemin);
  }

  return (
    <>
      <Hdr>
        <div>
          <h2>
            <span className="let">T &middot; </span>Suivi {d.titre}{' '}
            <span className="muted small">{d.id}</span> <Pill st>{d.statut}</Pill>
          </h2>
        </div>
        <div className="actions" style={{ margin: 0 }}>
          <Btn
            kind="sec"
            onClick={() => navigate(depuisParcours ? '/parcours/' + cmdId : '/commandes')}
          >
            {depuisParcours ? 'Retour au parcours' : 'Retour aux commandes'}
          </Btn>
        </div>
      </Hdr>

      <Block>
        <Table>
          <tbody>
            <tr>
              <th />
              <th>Étape</th>
              <th>Qui</th>
              <th>Quand</th>
              <th>Détail</th>
              <th />
            </tr>
            {d.etapes.map((x) => {
              const bloque = !!x.bloque || !!x.retard;
              return (
                <Tr key={x.numero} etat={bloque && !x.fait ? 'orange' : undefined}>
                  <td>
                    {x.fait ? (
                      <Dot etat="ok" />
                    ) : bloque ? (
                      <Dot etat="warn" />
                    ) : x.dispo ? (
                      <Dot etat="cur" />
                    ) : (
                      <Dot />
                    )}
                  </td>
                  <td>
                    <b>{x.etape}</b>
                    {x.dispo && !x.fait ? (
                      <span className="small orange"> {bloque ? 'bloqué' : 'en cours'}</span>
                    ) : null}
                  </td>
                  <td>{x.qui ? <Who role={x.qui} /> : null}</td>
                  <td className="small">{fmtDate(x.quand)}</td>
                  <td className="small">{x.detail ?? ''}</td>
                  <td>
                    <Btn kind="sec" onClick={() => ouvrir(x.numero, x.lien)}>
                      Ouvrir
                    </Btn>
                  </td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      </Block>
    </>
  );
}
