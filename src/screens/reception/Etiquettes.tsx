import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Actions, Block, Btn, EcranNonVisible, Empty, Hdr, Kv, KvLigne, Table, Tr, toast } from '@/components';
import type { ScreenProps } from '@/components';
import { grammageTxt, repartitionSachets, sachetsTxt } from '@/domain/verdict';
import { useAcces } from '@/lib/acces';
import {
  useEtiquettes,
  useJAttendreNom,
  useJEtiquettesCollees,
  useJImprimer,
  useJReimprimer,
} from '@/hooks/reception';
import type { LigneEtiquette, Sachet } from '@/hooks/reception';

/**
 * J. Étiquettes. Port of `renderJ` / `etiquette()`, mockup-v31-renders.js lines 567 to 602.
 */

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function poidsTxt(g: number): string {
  return g >= 1000 ? (g / 1000).toLocaleString('fr-FR') + ' kg' : g + ' g';
}

function EtiquetteApercu({ refCbdoo, batch, poids, n, total }: { refCbdoo: string | null; batch: string | null; poids: number; n: number; total: number }) {
  const sansRef = !refCbdoo;
  return (
    <div className="etq">
      <div className={sansRef ? 'muted' : undefined}>{sansRef ? 'Réf. CBDOO à venir' : refCbdoo}</div>
      <div>
        Batch <b>{batch ?? ''}</b>
      </div>
      <div>{poidsTxt(poids)}</div>
      <div>
        {n}/{total}
      </div>
      <div className="qr">QR</div>
    </div>
  );
}

export default function Etiquettes({ embedded }: ScreenProps) {
  const { ligneId } = useParams<{ ligneId: string }>();
  const [recherche] = useSearchParams();
  const navigate = useNavigate();
  const retourL = recherche.get('batch');
  const retourG = recherche.get('reception');
  const { peutVoir } = useAcces();
  const { data } = useEtiquettes(ligneId);

  if (!peutVoir('J')) {
    return (
      <>
        <EcranNonVisible nom="Étiquettes" />
      </>
    );
  }

  const lignes = data ?? [];

  return (
    <>
      {!embedded ? (
        <Hdr>
          <div>
            <h2>
              <span className="let">J &middot; </span>Étiquettes
            </h2>
          </div>
          {/* Mockup line 2189: one back button per place J can be opened from, `S.ui.jRetourL`
              (a batch on L) and `S.ui.jRetourG` (a reception on G), here carried in the query
              string. "Retour au contrôle" was invented (wave 4 J1). */}
          <div className="actions" style={{ margin: 0 }}>
            {retourL ? (
              <Btn kind="sec" onClick={() => navigate('/stock?batch=' + encodeURIComponent(retourL))}>
                Retour au batch
              </Btn>
            ) : null}
            {retourG ? (
              <Btn kind="sec" onClick={() => navigate('/receptions/' + retourG)}>
                Retour à la réception
              </Btn>
            ) : null}
          </div>
        </Hdr>
      ) : null}
      {lignes.length === 0 ? <Empty>Aucun batch Prêt à produire.</Empty> : null}
      {lignes.map((x) => (
        <CarteEtiquette key={x.ligne.id} x={x} />
      ))}
    </>
  );
}

function CarteEtiquette({ x }: { x: LigneEtiquette }) {
  const { ligne: l, commande: c, sachets } = x;
  const imprimer = useJImprimer();
  const collees = useJEtiquettesCollees();
  const attendreNom = useJAttendreNom();
  const reimprimer = useJReimprimer();

  const split = repartitionSachets(l.quantite_recue_kg, l.grammage_sachet);
  const total = split ? split.n + (split.reste ? 1 : 0) : 0;
  const sansRef = l.nouveau === 'oui' && !l.ref_cbdoo;

  async function imprimerAction() {
    try {
      await imprimer.mutateAsync({ ligneId: l.id });
      toast(`${total} étiquettes imprimées${sansRef ? ', sans Réf. CBDOO' : ''}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Impossible');
    }
  }

  return (
    <Block ro={!!l.etiquettes_imprimees} titre={
      <>
        {l.ref_fournisseur} &middot; Batch {l.batch ?? ''} {l.nouveau === 'oui' ? <span className="tagnew">Nouveau produit</span> : null}
      </>
    }>
      <Kv>
        <KvLigne k="Réf. CBDOO">
          {sansRef ? <span className="orange">en attente de la Réf. CBDOO</span> : <b>{l.ref_cbdoo}</b>}
        </KvLigne>
        <KvLigne k="Grammage sachet">{l.grammage_sachet ? grammageTxt(l.grammage_sachet) : ''}</KvLigne>
        <KvLigne k="Sachets">{sachetsTxt(l.quantite_recue_kg, l.grammage_sachet)}</KvLigne>
        <KvLigne k="N° commande">
          {c.id} &middot; {c.fournisseur_lu ?? ''}
        </KvLigne>
      </Kv>

      {!l.etiquettes_imprimees && split ? (
        <div style={{ marginTop: 10, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <EtiquetteApercu refCbdoo={sansRef ? null : l.ref_cbdoo} batch={l.batch} poids={l.grammage_sachet ?? 0} n={1} total={total} />
          {split.reste ? (
            <EtiquetteApercu refCbdoo={sansRef ? null : l.ref_cbdoo} batch={l.batch} poids={split.reste} n={total} total={total} />
          ) : null}
        </div>
      ) : null}

      {!l.etiquettes_imprimees && sansRef ? (
        <>
          {l.attend_nom ? (
            <div className="note">
              <b>En attente du nom.</b> CBDOO est prévenu : dès que le nom est validé, tu imprimes une seule fois, avec
              la Réf. CBDOO.
            </div>
          ) : (
            <div className="note">
              <b>Le nom n&apos;est pas encore choisi.</b> Appelle CBDOO : s&apos;il peut l&apos;être maintenant, tu
              imprimes une seule fois et tu n&apos;as rien à recoller.
            </div>
          )}
          <Actions>
            {!l.attend_nom ? (
              <Btn
                col={69}
                qui={['LUMECAV']}
                onClick={() =>
                  void attendreNom.mutateAsync({ ligneId: l.id }).catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'))
                }
              >
                Attendre le nom
              </Btn>
            ) : null}
            <Btn col={69} qui={['LUMECAV']} kind={l.attend_nom ? 'sec' : undefined} onClick={() => void imprimerAction()}>
              Imprimer sans nom
            </Btn>
          </Actions>
        </>
      ) : !l.etiquettes_imprimees ? (
        <Actions>
          <Btn col={l.nouveau === 'oui' ? 69 : 50} qui={['LUMECAV']} onClick={() => void imprimerAction()}>
            Imprimer
          </Btn>
        </Actions>
      ) : (
        <>
          <div className="small" style={{ marginTop: 8 }}>
            Imprimées le {fmtDate(l.etiquettes_imprimees)}
            {l.etiquettes_sans_ref
              ? l.etiquettes_recoller
                ? ' · réimprimées avec la Réf. CBDOO, étiquettes à recoller'
                : ' · sans Réf. CBDOO, Batch mis de côté dans un carton'
              : ''}
          </div>
          {!l.sachets_etiquetes ? (
            <>
              <div className="note" style={{ marginTop: 10 }}>
                <b>Colle une étiquette sur chaque sachet.</b> Confirme quand c&apos;est fait pour passer au produit
                suivant.
              </div>
              <Actions>
                <Btn
                  col={l.nouveau === 'oui' ? 69 : 51}
                  qui={['LUMECAV']}
                  onClick={() =>
                    void collees.mutateAsync({ ligneId: l.id }).then(() => toast('Étiquetage confirmé'))
                      .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'))
                  }
                >
                  Tous les sachets sont étiquetés
                </Btn>
              </Actions>
            </>
          ) : (
            <div className="small ok" style={{ marginTop: 6 }}>
              Tous les sachets étiquetés le {fmtDate(l.sachets_etiquetes)}
            </div>
          )}
          {l.etiquettes_sans_ref ? (
            <Actions>
              <Btn
                col={75}
                qui={['LUMECAV']}
                actif={!sansRef && !l.etiquettes_recoller}
                raison={l.etiquettes_recoller ? 'Rien à réimprimer' : 'Actif seulement à Nom validé'}
                onClick={() =>
                  void reimprimer.mutateAsync({ ligneId: l.id }).catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'))
                }
              >
                Imprimer
              </Btn>
            </Actions>
          ) : null}
          <TableauSachets sachets={sachets} onReimprimer={(id) => void reimprimer.mutateAsync({ sachetId: id })} />
        </>
      )}

    </Block>
  );
}

function TableauSachets({ sachets, onReimprimer }: { sachets: Sachet[]; onReimprimer: (id: string) => void }) {
  const { peutModifier } = useAcces();
  const peut = peutModifier('J');
  return (
    <Table className="small" >
      <Tr>
        <th>Sachet</th>
        <th>Poids</th>
        <th>Réf. CBDOO</th>
        <th>QR code</th>
        <th>Lieu</th>
        <th />
      </Tr>
      {sachets.map((s) => (
        <Tr key={s.id}>
          <td>
            <b>
              {s.n}/{s.total}
            </b>
          </td>
          <td>{poidsTxt(s.poids_g)}</td>
          <td>{s.ref_cbdoo ? s.ref_cbdoo : <span className="muted">à venir</span>}</td>
          <td className="small muted">{s.qr}</td>
          <td>{s.lieu}</td>
          <td>
            {peut ? (
              <Btn kind="sec" col={50} qui={['LUMECAV']} onClick={() => onReimprimer(s.id)}>
                Réimprimer
              </Btn>
            ) : null}
            {s.reimpressions ? <span className="small muted"> &times;{s.reimpressions}</span> : null}
          </td>
        </Tr>
      ))}
    </Table>
  );
}
