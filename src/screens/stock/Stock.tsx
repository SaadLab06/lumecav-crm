import { useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Actions, Badge, Block, Btn, EcranNonVisible, Empty, EnAttenteDeLukasz, Hdr, Kv, KvLigne, Pill, SimBtn, Table, Texte, TitreEcran, Tr, Who } from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import { useHorlogeReelle, useSimulationsOuvertes } from '@/hooks/horloge';
import { MAX_LOCAL } from '@/domain/constants';
import type { Categorie } from '@/domain/constants';
import {
  repartitionProposeePourBatch,
  useBatchsStock,
  useBoxProduits,
  useCouperVariete,
  useEmplacement,
  useFinsDeSachetListe,
  useJourSuivant,
  useLigneBatch,
  useListes,
  useMouvementsRef,
  useOptionSmallBudCreee,
  usePlanBox,
  useRemettreEnLigne,
  useRepartition,
  useSachetsBatch,
  useSachetsRef,
  useFondsDeSachet,
  useADeposer,
  useDernierPlanBox,
  useDerniersSachets,
  useStockRefs,
  useVenteAnnuler,
  useVenteWebhook,
  useVentes,
} from '@/hooks/stock';
import { toast } from '@/components/toastStore';
import BoxProduits from './BoxProduits';
import { TableMouvements } from './Mouvements';

/**
 * L. Stock. Port of `renderL` / `renderLRef` / `renderLBatch`, mockup-v31-renders.js lines
 * 668-729. Steps 94, 97, 99, 101, 105 to 108, 111, 113 to 116.
 *
 * "Box produit" is its own tab here, embedding screen P (`renderL` does the same: it calls
 * `renderP()` with `S.ui.dansParcours` forced true for the duration).
 */

type Onglet = 'stock' | 'ventes' | 'smallbud' | 'listes' | 'plan' | 'box';

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function prixGTxt(x: number | null): string {
  if (x == null) return '';
  return x.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €/g';
}

export default function Stock({ embedded }: ScreenProps) {
  const [params, setParams] = useSearchParams();
  const { peutVoir } = useAcces();
  const ref = params.get('ref');
  const batch = params.get('batch');
  const onglet = (params.get('onglet') as Onglet | null) ?? 'stock';

  if (!peutVoir('L')) {
    return (
      <>
        <EcranNonVisible nom="Stock" />
      </>
    );
  }

  if (ref) return <VueReference ref={ref} embedded={embedded} onRetour={() => setParams({})} />;
  if (batch) return <VueBatch ligneId={batch} embedded={embedded} onRetour={() => setParams({})} />;

  function choisirOnglet(o: Onglet) {
    setParams(o === 'stock' ? {} : { onglet: o });
  }

  return (
    <>
      <TitreEcran lettre="L" embedded={embedded} />
      <div className="tabs">
        {(
          [
            ['stock', 'Stock'],
            ['ventes', 'Ventes'],
            ['smallbud', 'Small bud'],
            ['listes', 'À ramener / à recommander'],
            ['plan', 'Plan du box'],
            ['box', 'Box produit'],
          ] as const
        ).map(([k, l]) => (
          <button key={k} className={onglet === k ? 'cur' : ''} onClick={() => choisirOnglet(k)} type="button">
            {l}
          </button>
        ))}
      </div>

      {/* Mockup renderL draws the banner under the tabs on every tab except Box produit,
          which returns before it (wave 6 W6-4). */}
      {onglet === 'box' ? null : <BandeauDerniers />}

      {onglet === 'box' ? (
        <BoxProduits embedded />
      ) : onglet === 'stock' ? (
        <OngletStock onOuvrirRef={(r) => setParams({ ref: r })} onOuvrirBatch={(id) => setParams({ batch: id })} />
      ) : onglet === 'ventes' ? (
        <OngletVentes />
      ) : onglet === 'smallbud' ? (
        <OngletSmallBud />
      ) : onglet === 'listes' ? (
        <OngletListes />
      ) : (
        <OngletPlan />
      )}
    </>
  );
}

/* ---------- the "Derniers sachets" banner, L and M ---------- */

/** `bandeauDerniers()`, mockup line 2277: the only visible surface of step 113's 2-bag
 * trigger (wave 6 W6-4). Nothing when no reference is in that state. */
export function BandeauDerniers() {
  const derniers = useDerniersSachets();
  if (!derniers.length) return null;
  return (
    <div className="note" style={{ borderLeftColor: 'var(--auto)' }}>
      <b>Derniers sachets</b> : {derniers.map((d) => `${d.ref} : ${d.restants} sachet(s) restant(s)`).join(' · ')}
    </div>
  );
}

/* ---------- Stock tab ---------- */

function OngletStock({
  onOuvrirRef,
  onOuvrirBatch,
}: {
  onOuvrirRef: (ref: string) => void;
  onOuvrirBatch: (ligneId: string) => void;
}) {
  const { peutModifier } = useAcces();
  const { data: refs, isPending } = useStockRefs();
  const emplacement = useEmplacement();
  const [saisie, setSaisie] = useState<Record<string, string>>({});

  if (isPending) return <p className="empty">Chargement...</p>;

  const risque = refs.filter((r) => r.risque);
  const rows = [...refs].sort((a, b) => {
    const da = a.dateRupture ?? '9999';
    const db = b.dateRupture ?? '9999';
    return da < db ? -1 : da > db ? 1 : a.ref < b.ref ? -1 : 1;
  });

  return (
    <>
      {risque.length ? (
        <div className="note">
          <b>À risque</b> :{' '}
          {risque.map((r) => `${r.ref} (rupture estimée ${fmtDate(r.dateRupture)})`).join(' · ')}
        </div>
      ) : null}

      <Block titre="Par Réf. CBDOO">
        <Table>
          <Tr>
            <th>Réf. CBDOO</th>
            <th>Total (g)</th>
            <th>Local (g)</th>
            <th>Box (g)</th>
            <th>Sachets</th>
            <th>Emplacement local</th>
            <th>Dernier Batch</th>
            <th>Catégorie</th>
            <th>Small bud (g)</th>
            <th>Rupture estimée</th>
            <th>Théorique (g)</th>
          </Tr>
          {rows.map((r) => {
            const marques: ReactNode[] = [];
            if (r.enRupture || r.totalG <= 0) {
              marques.push(
                <Badge key="rupture">
                  rupture{r.ruptureLe ? ' depuis le ' + fmtDate(r.ruptureLe) : ''}
                </Badge>,
              );
            }
            // Mockup line 2294: no fin-de-variété marker on the row (step 113 is a Slack and
            // the Derniers sachets banner, wave 6 W6-5), and both list markers are `.badge`
            // (W6-6).
            if (r.aRamener) marques.push(<Badge key="ramener">à ramener du box</Badge>);
            if (r.aRecommander) marques.push(<Badge key="recommander">à recommander</Badge>);
            if (r.promo) marques.push(<Pill key="promo">promo</Pill>);

            return (
              <Tr key={r.ref} etat={r.enRupture || r.totalG <= 0 ? 'orange' : undefined}>
                <td>
                  <a
                    style={{ cursor: 'pointer', textDecoration: 'underline', fontWeight: 700 }}
                    onClick={() => onOuvrirRef(r.ref)}
                  >
                    {r.ref}
                  </a>
                  {marques.length ? <div style={{ marginTop: 3 }}>{marques}</div> : null}
                </td>
                <td>
                  <b>{r.totalG}</b>
                </td>
                <td>{r.localG}</td>
                <td>{r.boxG}</td>
                <td className="small">
                  local {r.nbLocal} · box {r.nbBox} · vides {r.nbVides}
                </td>
                <td>
                  {r.emplacement ? (
                    r.emplacement
                  ) : peutModifier('L') ? (
                    <>
                      <Texte
                        value={saisie[r.ref] ?? ''}
                        onChange={(e) => setSaisie((s) => ({ ...s, [r.ref]: e.target.value }))}
                        placeholder="A-05"
                        style={{ maxWidth: 80 }}
                      />{' '}
                      <Btn
                        col={94}
                        qui={['LUMECAV']}
                        onClick={() => {
                          const v = (saisie[r.ref] ?? '').trim();
                          if (!v) return;
                          void emplacement.mutateAsync({ ref: r.ref, emplacement: v });
                        }}
                      >
                        Enregistrer
                      </Btn>
                    </>
                  ) : (
                    <span className="muted">à saisir</span>
                  )}
                </td>
                <td>{r.dernierBatch}</td>
                <td>{r.categorie}</td>
                <td>{r.smallBudG ?? ''}</td>
                <td className={r.risque ? 'orange' : undefined}>
                  {r.dateRupture ? (
                    <>
                      {fmtDate(r.dateRupture)}{' '}
                      <span className="small muted">
                        ({r.jours} j, {r.vitesse} g/j)
                      </span>
                    </>
                  ) : (
                    <span className="muted">pas de vitesse</span>
                  )}
                </td>
                <td>
                  {r.theoriqueG}
                  {r.theoriqueG !== r.totalG ? (
                    <span className="small muted"> écart {r.totalG - r.theoriqueG}</span>
                  ) : null}
                </td>
              </Tr>
            );
          })}
        </Table>
      </Block>

      <BatchsBlock onOuvrirBatch={onOuvrirBatch} />
    </>
  );
}

function BatchsBlock({ onOuvrirBatch }: { onOuvrirBatch: (ligneId: string) => void }) {
  const batchs = useBatchsStock();

  return (
    <Block titre="Batchs">
      {batchs.length === 0 ? (
        <Empty>Aucun batch.</Empty>
      ) : (
        batchs.map((b) => (
          <div
            key={b.ligneId}
            className="rrow"
            style={{ cursor: 'pointer' }}
            onClick={() => onOuvrirBatch(b.ligneId)}
          >
            <span className="rid">{b.batch}</span>
            <span>{b.refAffiche}</span>
            <span className="muted">{b.nbSachets} sachet(s)</span>
            <span className="cid">{b.range ? 'rangé' : 'à ranger'}</span>
          </div>
        ))
      )}
    </Block>
  );
}

/* ---------- Ventes tab ---------- */

function OngletVentes() {
  const { peutModifier } = useAcces();
  const ventes = useVentes();
  const { data: refs } = useStockRefs();
  const { data: boxes } = useBoxProduits();
  const venteWebhook = useVenteWebhook();
  const venteAnnuler = useVenteAnnuler();
  // Both "Vente site" and "Annulée sur le site" stand in for WooCommerce: on the real clock
  // SimBtn renders nothing, so the inputs feeding it and the button column go too (0724).
  const simulations = useSimulationsOuvertes();
  const [prod, setProd] = useState('');
  const [g, setG] = useState(1);
  const [opt, setOpt] = useState<'big' | 'smallbud'>('big');

  const vs = [...(ventes.data ?? [])].sort((a, b) => (a.date < b.date ? 1 : -1));

  async function simuler() {
    if (!prod) return;
    const num = String(31000 + vs.length + 1);
    if (prod.startsWith('box:')) {
      await venteWebhook.mutateAsync({ numSite: num, ref: null, grammes: null, boxProduitId: prod.slice(4) });
    } else {
      await venteWebhook.mutateAsync({ numSite: num, ref: prod, grammes: g, option: opt === 'smallbud' ? 'smallbud' : null });
    }
  }

  return (
    <Block titre="Ventes">
      {peutModifier('L') && simulations ? (
        <div className="actions" style={{ marginTop: 0 }}>
          <select value={prod} onChange={(e) => setProd(e.target.value)}>
            <option value="">choisir...</option>
            {refs.map((r) => (
              <option key={r.ref} value={r.ref}>
                {r.ref}
              </option>
            ))}
            {(boxes ?? []).map((b) => (
              <option key={b.id} value={'box:' + b.id}>
                {b.nom} (Box produit)
              </option>
            ))}
          </select>
          <select value={g} onChange={(e) => setG(Number(e.target.value))}>
            {[1, 4, 10, 20, 50, 100].map((v) => (
              <option key={v} value={v}>
                {v} g
              </option>
            ))}
          </select>
          <select value={opt} onChange={(e) => setOpt(e.target.value as 'big' | 'smallbud')}>
            <option value="big">big bud</option>
            <option value="smallbud">option small bud</option>
          </select>
          <SimBtn onClick={() => void simuler()}>Vente site (WooCommerce)</SimBtn>
        </div>
      ) : null}
      <Table className="small">
        <Tr>
          <th>Date</th>
          <th>N° commande site</th>
          <th>Réf. CBDOO</th>
          <th>Grammes</th>
          <th>État</th>
          {simulations ? <th></th> : null}
        </Tr>
        {vs.map((v) => (
          <Tr key={v.id}>
            <td>{fmtDate(v.date)}</td>
            <td>{v.num_site}</td>
            <td>
              {v.ref_cbdoo}
              {v.box_produit_id ? <span className="small muted"> (Box produit)</span> : null}
              {v.option_vente ? <span className="small muted"> (option small bud)</span> : null}
            </td>
            <td>{v.grammes} g</td>
            <td className={v.etat === 'annulée' ? 'muted' : undefined}>{v.etat}</td>
            {/* Mockup line 2304 (wave 6 W6-7). Gated like the "Vente site" row above; the
                RPC checks the same right. */}
            {simulations ? (
              <td>
                {v.etat === 'enregistrée' && peutModifier('L') ? (
                  <SimBtn
                    onClick={() => {
                      venteAnnuler.mutateAsync(v.id).catch((e: unknown) => toast(e instanceof Error ? e.message : 'Annulation impossible'));
                    }}
                  >
                    Annulée sur le site
                  </SimBtn>
                ) : null}
              </td>
            ) : null}
          </Tr>
        ))}
      </Table>
    </Block>
  );
}

/* ---------- Small bud tab ---------- */

function OngletSmallBud() {
  const fonds = useFondsDeSachet();
  const fins = useFinsDeSachetListe();

  return (
    <>
      {/* Mockup line 2308: eight columns. "Vendus (option)", "Stock option small bud (g)"
          and "Option small bud sur la fiche" were missing, and the third carried the
          créée / demandée à Lukasz state (wave 4 L1). */}
      <Block titre="Fonds de sachet par variété">
        <Table>
          <Tr>
            <th>Réf. CBDOO</th>
            <th>Sachet small bud</th>
            <th>Small bud (g)</th>
            <th>Vendus (option)</th>
            <th>Stock option small bud (g)</th>
            <th>Sachet trim</th>
            <th>Trim (g)</th>
            <th>Option small bud sur la fiche</th>
          </Tr>
          {fonds.length === 0 ? (
            <tr>
              <td colSpan={8} className="muted">
                Aucun fond de sachet pesé.
              </td>
            </tr>
          ) : (
            fonds.map((f) => (
              <Tr key={f.ref}>
                <td>
                  <b>{f.ref}</b>
                </td>
                <td>{f.sachetSmall ?? ''}</td>
                <td>{f.smallG ?? ''}</td>
                <td>{f.sachetSmall ? f.vendusOption : ''}</td>
                <td>
                  <b>{f.sachetSmall ? f.stockOptionG : ''}</b>
                </td>
                <td>{f.sachetTrim ?? ''}</td>
                <td>{f.trimG ?? ''}</td>
                <td>
                  {f.option === 'créée' ? (
                    <span className="ok">créée</span>
                  ) : f.option ? (
                    <span className="orange">demandée à Lukasz</span>
                  ) : (
                    ''
                  )}
                </td>
              </Tr>
            ))
          )}
        </Table>
      </Block>
      <Block ro titre="Fins de sachet">
        <EnAttenteDeLukasz code="LU-19" />
        <Table>
          <Tr>
            <th>Date</th>
            <th>Sachet</th>
            <th>Réf. CBDOO</th>
            <th>Réponse</th>
            <th>Small (g)</th>
            <th>Trim (g)</th>
            <th>Attendu (g)</th>
            <th>Écart (g)</th>
            <th>Qui</th>
          </Tr>
          {(fins.data ?? []).length === 0 ? (
            <tr>
              <td colSpan={9} className="muted">
                Aucune fin de sachet.
              </td>
            </tr>
          ) : (
            (fins.data ?? []).map((f) => (
              <Tr key={f.id}>
                <td>{fmtDate(f.date)}</td>
                <td>{f.sachet_id}</td>
                <td>{f.ref_cbdoo}</td>
                <td>{f.reponse === 'Oui' ? <b>Oui</b> : 'Non'}</td>
                <td>{f.reponse === 'Oui' ? f.small_g : ''}</td>
                <td>{f.reponse === 'Oui' ? f.trim_g : ''}</td>
                <td>{f.reponse === 'Oui' ? f.attendu_g : ''}</td>
                <td>{f.reponse === 'Oui' ? f.ecart_g : ''}</td>
                <td>{f.qui ? <Who role={f.qui} /> : null}</td>
              </Tr>
            ))
          )}
        </Table>
      </Block>
    </>
  );
}

/* ---------- Listes tab ---------- */

function OngletListes() {
  const navigate = useNavigate();
  const { aRamener, aRecommander } = useListes();

  return (
    <>
      <Block titre="À ramener du box">
        {aRamener.length ? (
          <Table>
            <Tr>
              <th>Réf. CBDOO</th>
              <th>Local (g)</th>
              <th>Box (g)</th>
              <th>Rupture estimée</th>
              <th>Sachets au box</th>
              <th>Emplacement</th>
            </Tr>
            {aRamener.map((x) => (
              <Tr key={x.ref}>
                <td>
                  <b>{x.ref}</b>
                </td>
                <td className="orange">{x.localG}</td>
                <td>{x.boxG}</td>
                <td>{fmtDate(x.dateRupture)}</td>
                <td>{x.nbBox}</td>
                <td>
                  <EnAttenteDeLukasz code="LU-06" />
                </td>
              </Tr>
            ))}
          </Table>
        ) : (
          <Empty>Rien à ramener.</Empty>
        )}
      </Block>
      <Block titre="À recommander">
        {aRecommander.length ? (
          <Table>
            <Tr>
              <th>Réf. CBDOO</th>
              <th>Stock total (g)</th>
              <th>Rupture estimée</th>
              {/* Mockup line 2313 (wave 4 L2). */}
              <th>Dernier achat</th>
              <th></th>
            </Tr>
            {aRecommander.map((x) => (
              <Tr key={x.ref}>
                <td>
                  <b>{x.ref}</b>
                </td>
                <td>{x.totalG}</td>
                <td className="orange">{fmtDate(x.dateRupture)}</td>
                <td>
                  {x.dernierAchat
                    ? `${x.dernierAchat.fournisseur} · ${x.dernierAchat.refFournisseur} · ${prixGTxt(x.dernierAchat.prixG)} · Batch ${x.dernierAchat.batch}`
                    : ''}
                </td>
                <td>
                  <Btn kind="sec" col={108} qui={['Lukasz']} onClick={() => navigate('/parcours/nouvelle')}>
                    Nouvelle commande chez ce fournisseur
                  </Btn>
                </td>
              </Tr>
            ))}
          </Table>
        ) : (
          <Empty>Rien à recommander.</Empty>
        )}
      </Block>
      <Block>
        <EnAttenteDeLukasz code="LU-13" />
      </Block>
    </>
  );
}

/* ---------- Plan tab ---------- */

function OngletPlan() {
  const { aRamener } = useListes();
  const aDeposer = useADeposer();
  const dernierPlan = useDernierPlanBox();
  const planBox = usePlanBox();
  const jourSuivant = useJourSuivant();
  const horlogeReelle = useHorlogeReelle();

  return (
    <Block titre="Plan du box">
      <EnAttenteDeLukasz code="LU-06" />
      {/* Mockup line 2319 prints the last plan's date, then "À déposer", then "À ramener".
          The whole "À déposer" half was missing (wave 4 L3). */}
      {dernierPlan.data?.date ? (
        <div className="small muted">Dernier plan imprimé le {fmtDate(dernierPlan.data.date)}</div>
      ) : null}
      <h3 className="small" style={{ marginTop: 8 }}>
        À déposer
      </h3>
      {aDeposer.length ? (
        <Table>
          <Tr>
            <th>Sachet</th>
            <th>Réf. CBDOO</th>
            <th>Poids</th>
            <th>Emplacement au box</th>
          </Tr>
          {aDeposer.map((x) => (
            <Tr key={x.id}>
              <td>{x.id}</td>
              <td>{x.ref_cbdoo || 'Batch ' + (x.batch ?? '')}</td>
              <td>{x.poids_g} g</td>
              <td>
                <EnAttenteDeLukasz code="LU-06" />
              </td>
            </Tr>
          ))}
        </Table>
      ) : (
        <Empty>Rien à déposer.</Empty>
      )}
      <h3 className="small" style={{ marginTop: 8 }}>
        À ramener
      </h3>
      {aRamener.length ? (
        <Table>
          <Tr>
            <th>Réf. CBDOO</th>
            <th>Sachets</th>
            <th>Emplacement</th>
          </Tr>
          {aRamener.map((x) => (
            <Tr key={x.ref}>
              <td>{x.ref}</td>
              <td>{x.nbBox}</td>
              <td>
                <EnAttenteDeLukasz code="LU-06" />
              </td>
            </Tr>
          ))}
        </Table>
      ) : (
        <Empty>Rien à ramener.</Empty>
      )}
      <Actions>
        <Btn
          col={111}
          qui={['LUMECAV']}
          actif={aDeposer.length > 0 || aRamener.length > 0}
          raison="Actif s'il y a au moins un sachet à déposer ou à ramener"
          onClick={() => void planBox.mutateAsync()}
        >
          Imprimer le plan du box
        </Btn>
        {/* 0720: on the real clock the date follows the calendar and jour_suivant() refuses. */}
        {horlogeReelle.data === false ? (
          <Btn kind="sec" onClick={() => void jourSuivant.mutateAsync()}>
            Jour suivant (dev)
          </Btn>
        ) : null}
      </Actions>
    </Block>
  );
}

/* ---------- reference detail ---------- */

function VueReference({ ref, onRetour }: { ref: string; embedded?: boolean; onRetour: () => void }) {
  const { data: refs } = useStockRefs();
  const ligne = refs.find((r) => r.ref === ref) ?? null;
  const sachets = useSachetsRef(ref);
  const mouvements = useMouvementsRef(ref);
  const optionSmallBud = useOptionSmallBudCreee();
  const couperVariete = useCouperVariete();
  const remettreEnLigne = useRemettreEnLigne();
  const { peutModifier } = useAcces();

  const sachetsRef = sachets.filter((s) => !s.special).sort((a, b) => (a.id < b.id ? -1 : 1));

  return (
    <>
      <Hdr>
        <div>
          <h2>
            <span className="let">L · </span>
            {ref}
          </h2>
        </div>
        <Actions>
          <Btn kind="sec" onClick={onRetour}>
            Retour au stock
          </Btn>
        </Actions>
      </Hdr>

      <Block ro>
        <Kv>
          <KvLigne k="Stock">
            <b>{ligne?.totalG ?? 0} g</b> · local {ligne?.localG ?? 0} g · box {ligne?.boxG ?? 0} g
          </KvLigne>
          <KvLigne k="Vendables">{ligne?.vendableG ?? 0} g</KvLigne>
          <KvLigne k="Stock théorique">{ligne?.theoriqueG ?? 0} g</KvLigne>
          <KvLigne k="Emplacement local">{ligne?.emplacement ?? ''}</KvLigne>
          {ligne?.enRupture ? (
            <KvLigne k="Rupture">
              <span className="orange">
                depuis le {fmtDate(ligne.ruptureLe)}
                {ligne.coupeeLe ? ' · coupée du site le ' + fmtDate(ligne.coupeeLe) : ''}
              </span>
            </KvLigne>
          ) : null}
        </Kv>
        {ligne?.enRupture && !ligne.coupeeLe && peutModifier('L') ? (
          <Actions>
            <Btn col={115} qui={['Karol']} onClick={() => void couperVariete.mutateAsync(ref)}>
              Fait, coupée du site
            </Btn>
          </Actions>
        ) : null}
        {ligne?.coupeeLe && peutModifier('L') ? (
          <Actions>
            <Btn col={116} qui={['Karol']} onClick={() => void remettreEnLigne.mutateAsync(ref)}>
              Fait, remise en ligne
            </Btn>
          </Actions>
        ) : null}
        {/* Mockup line 2327: the label is "Option créée sur la fiche" and it only shows while
            the option has been asked for and not yet created (wave 4 L4). */}
        {peutModifier('L') && ligne?.optionSmallBud && ligne.optionSmallBud !== 'créée' ? (
          <Actions>
            <Btn kind="sec" col={105} qui={['Lukasz']} onClick={() => void optionSmallBud.mutateAsync(ref)}>
              Option créée sur la fiche
            </Btn>
          </Actions>
        ) : null}
      </Block>

      <Block ro titre="Sachets">
        <Table>
          <Tr>
            <th>Sachet</th>
            <th>Batch</th>
            <th>Poids</th>
            <th>Statut</th>
            <th>Emplacement</th>
          </Tr>
          {sachetsRef.map((s) => (
            <Tr key={s.id}>
              <td>{s.id}</td>
              <td>{s.batch}</td>
              <td>
                {s.poids_g} g{s.reste_pese ? <span className="small muted"> (reste pesé)</span> : null}
              </td>
              <td>{s.lieu}</td>
              <td>{s.emplacement ?? ''}</td>
            </Tr>
          ))}
        </Table>
      </Block>

      {/* Mockup renderLRef calls the shared tableMouvements(ms), the same table as N
          (wave 6 W6-13). */}
      <Block ro titre="Mouvements">
        <TableMouvements mouvements={mouvements} />
      </Block>
    </>
  );
}

/* ---------- batch detail ---------- */

function VueBatch({ ligneId, onRetour }: { ligneId: string; embedded?: boolean; onRetour: () => void }) {
  const navigate = useNavigate();
  const { data: ligne, isPending } = useLigneBatch(ligneId);
  const { data: sachets } = useSachetsBatch(ligneId);
  const repartition = useRepartition();
  const { peutModifier } = useAcces();
  const [enEdition, setEnEdition] = useState(false);
  const [local, setLocal] = useState(0);

  if (isPending || !ligne) return <p className="empty">Chargement...</p>;

  const sa = sachets ?? [];
  const proposee = repartitionProposeePourBatch(ligne.categorie, ligne.grammageSachet, sa.length);
  const rep = ligne.repartition ?? { local: proposee.local, box: proposee.box };
  const plafond = MAX_LOCAL[(ligne.categorie as Categorie) ?? 'Cher'];
  const sommeLocal = sa.filter((s) => s.lieu === 'En stock local').reduce((s, x) => s + x.poids_g, 0);
  const sommeBox = sa.filter((s) => s.lieu === 'Au box').reduce((s, x) => s + x.poids_g, 0);

  return (
    <>
      <Hdr>
        <div>
          <h2>
            <span className="let">L · </span>Batch <b>{ligne.batch}</b>
          </h2>
        </div>
        <Actions>
          {/* Mockup line 2338 (wave 4 L5). */}
          {ligne.pretAProduire === 'Prêt à produire' && ligne.grammageSachet ? (
            <Btn kind="sec" col={75} qui={['LUMECAV', 'Karol']} onClick={() => navigate(`/etiquettes/${ligneId}?batch=${encodeURIComponent(ligne.batch ?? '')}`)}>
              Étiquettes
            </Btn>
          ) : null}
          <Btn kind="sec" onClick={onRetour}>
            Retour au stock
          </Btn>
        </Actions>
      </Hdr>

      <Block ro>
        <Kv>
          <KvLigne k="Réf. CBDOO">{ligne.refCbdoo ? <b>{ligne.refCbdoo}</b> : <span className="orange">en attente de la Réf. CBDOO</span>}</KvLigne>
          <KvLigne k="Fournisseur">
            {ligne.fournisseurNom} · {ligne.cmdId}
          </KvLigne>
          <KvLigne k="Catégorie de prix">{ligne.categorie}</KvLigne>
          <KvLigne k="Grammage sachet">
            {ligne.grammageSachet} g · {sa.length} sachets
          </KvLigne>
        </Kv>
      </Block>

      <Block titre="Répartition local / box">
        <Kv>
          <KvLigne k="À garder au local">
            {enEdition ? (
              <Texte
                type="number"
                value={local}
                min={0}
                max={sa.length}
                onChange={(e) => setLocal(Number(e.target.value))}
                style={{ maxWidth: 80 }}
              />
            ) : (
              <b>{rep.local ?? proposee.local}</b>
            )}{' '}
            sachet(s) <span className="small muted">(maximum {plafond} g)</span>
          </KvLigne>
          <KvLigne k="Pour le box">
            <b>{enEdition ? '' : rep.box ?? proposee.box}</b>
          </KvLigne>
          {/* Mockup 2336 keys this on the emplacement itself, not on the reference: the
              stored value when there is one, the muted prompt otherwise (wave 6 W6-10). */}
          <KvLigne k="Emplacement au local">
            {ligne.emplacement ?? <span className="muted">à saisir sur L · Stock</span>}
          </KvLigne>
          {rep.par && rep.par !== 'Automatique' ? (
            <KvLigne k="Modifiée">
              <span className="small muted">
                par {rep.par} le {fmtDate(rep.quand)}
              </span>
            </KvLigne>
          ) : null}
        </Kv>
        {peutModifier('L') ? (
          <Actions>
            {/* Mockup line 2341 puts "Scanner" first in this row, so LUMECAV can go from a
                batch straight into a scan of it (wave 4 L5). */}
            <Btn col={94} qui={['LUMECAV']} onClick={() => navigate(`/scan?batch=${encodeURIComponent(ligne.batch ?? '')}`)}>
              Scanner
            </Btn>
            {enEdition ? (
              <>
                <Btn
                  col={94}
                  qui={['LUMECAV', 'Lukasz']}
                  onClick={() => {
                    void repartition.mutateAsync({ ligneId, local });
                    setEnEdition(false);
                  }}
                >
                  Valider
                </Btn>
                <Btn kind="sec" onClick={() => setEnEdition(false)}>
                  Annuler
                </Btn>
              </>
            ) : (
              <Btn
                kind="sec"
                col={94}
                qui={['LUMECAV', 'Lukasz']}
                onClick={() => {
                  setLocal(rep.local ?? proposee.local ?? 0);
                  setEnEdition(true);
                }}
              >
                Modifier la répartition
              </Btn>
            )}
          </Actions>
        ) : null}
      </Block>

      <Block ro titre="Sachets">
        <div className="small" style={{ marginBottom: 6 }}>
          Local {sommeLocal} g · box {sommeBox} g
        </div>
        <Table>
          <Tr>
            <th>Sachet</th>
            <th>Poids</th>
            <th>Statut</th>
            <th>Emplacement</th>
          </Tr>
          {sa.map((s) => (
            <Tr key={s.id}>
              <td>
                {s.n}/{s.total}
              </td>
              <td>{s.poids_g} g</td>
              <td>{s.lieu}</td>
              <td>{s.emplacement ?? ''}</td>
            </Tr>
          ))}
        </Table>
      </Block>
    </>
  );
}
