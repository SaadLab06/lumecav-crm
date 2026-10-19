import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Actions,
  Badge,
  Block,
  Btn,
  EcranNonVisible,
  Empty,
  EnAttenteDeLukasz,
  EtiquetteZebra,
  Hdr,
  Kv,
  KvLigne,
  NoteImprimante,
  Select,
  SimBtn,
  Table,
  Texte,
  TitreEcran,
  Tr,
  Who,
  useImpression,
} from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import { useHorlogeReelle, useSimulationsOuvertes } from '@/hooks/horloge';
import { MAX_LOCAL } from '@/domain/constants';
import type { Categorie } from '@/domain/constants';
import {
  alertesTableau,
  compositionDuJour,
  lirePlanBox,
  lireSachetsPlan,
  repartitionProposeePourBatch,
  useADeposer,
  useAujourdhui,
  useBatchsStock,
  useBoxProduits,
  useChangerBatch,
  useCouperVariete,
  useDernierPlanBox,
  useEmplacement,
  useFinsDeSachet,
  useIdWoo,
  useInstructionsExpedition,
  useJ0Ecrit,
  useJourSuivant,
  useLigneBatch,
  useOptionSmallBudCreee,
  usePlanBox,
  useReachat,
  useReferences,
  useRemettreEnLigne,
  useRenommerVariete,
  useRepartition,
  useSacEntame,
  useSachetsBatch,
  useSachetsRef,
  useSachetsSpeciaux,
  useStock,
  useTauxRecommande,
  useVenteExport,
  useVentesExportees,
} from '@/hooks/stock';
import type { PlanBoxRow, SachetRow, StockVariete, VenteExporteeRow } from '@/hooks/stock';
import { toast } from '@/components/toastStore';
import BoxProduits from './BoxProduits';
import { MouvementsPagines } from './Mouvements';
import { OngletRetoursBox } from './RetoursBox';
import { fmtDate, g, sg } from './format';
import FeuillePlanBox from './FeuillePlanBox';
import { feuillePlanBox } from '@/domain/planBox';
import { qrChemin } from '@/lib/qr';
import { codeEtiquette } from '@/lib/etiquette';
import { normaliserCode } from '@/lib/scan';

/**
 * L. Stock. Port of `renderStock` and `renderRef`, crm-stock-maquette-06 (stock pipeline
 * v10, columns 4 to 17), plus the Plan tab (spec step 111, not contradicted by v10) and the
 * batch page (step 94).
 *
 * Every figure comes from `v_stock` / `v_reachat` (plan decision 3): nothing on this screen
 * recomputes stock.
 */

type Onglet = 'stock' | 'ventes' | 'smallbud' | 'box' | 'reachat' | 'retours' | 'derniers' | 'plan';

const ONGLETS_GAUCHE: readonly (readonly [Onglet, string])[] = [
  ['stock', 'Stock'],
  ['ventes', 'Ventes'],
  ['smallbud', 'Small bud'],
  ['box', 'Box produit'],
  ['reachat', 'Réachat'],
  ['retours', 'Retours du box'],
];

const MUET = <span className="muted">·</span>;

function erreur(e: unknown, defaut: string) {
  toast(e instanceof Error ? e.message : defaut);
}

export default function Stock({ embedded }: ScreenProps) {
  const [params, setParams] = useSearchParams();
  const { peutVoir } = useAcces();
  const { data: stock } = useStock();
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

  if (ref) return <VueReference refCbdoo={ref} onRetour={() => setParams({})} onRenommee={(r) => setParams({ ref: r })} />;
  if (batch) return <VueBatch ligneId={batch} onRetour={() => setParams({})} />;

  const dern = (stock ?? []).filter((v) => v.derniersSachets || v.enRupture);

  function choisirOnglet(o: Onglet) {
    setParams(o === 'stock' ? {} : { onglet: o });
  }

  return (
    <>
      <TitreEcran lettre="L" embedded={embedded} />
      <div className="tabs">
        {ONGLETS_GAUCHE.map(([k, l]) => (
          <button key={k} className={onglet === k ? 'cur' : ''} onClick={() => choisirOnglet(k)} type="button">
            {l}
          </button>
        ))}
        <button
          className={onglet === 'derniers' ? 'cur' : ''}
          style={{ marginLeft: 'auto' }}
          onClick={() => choisirOnglet('derniers')}
          type="button"
        >
          Derniers sachets{dern.length ? ` (${dern.length})` : ''}
        </button>
        <button className={onglet === 'plan' ? 'cur' : ''} onClick={() => choisirOnglet('plan')} type="button">
          Plan du box
        </button>
      </div>

      <Bandeau avecDerniers={false} />

      {onglet === 'derniers' ? (
        <OngletDerniers liste={dern} onOuvrirRef={(r) => setParams({ ref: r })} />
      ) : onglet === 'ventes' ? (
        <OngletVentes />
      ) : onglet === 'smallbud' ? (
        <OngletSmallBud />
      ) : onglet === 'box' ? (
        <BoxProduits embedded />
      ) : onglet === 'reachat' ? (
        <OngletReachat />
      ) : onglet === 'retours' ? (
        <OngletRetoursBox />
      ) : onglet === 'plan' ? (
        <OngletPlan />
      ) : (
        <OngletStock onOuvrirRef={(r) => setParams({ ref: r })} onOuvrirBatch={(id) => setParams({ batch: id })} />
      )}
    </>
  );
}

/* ---------- the banner, L and M (mockup `bandeau(avecDerniers)`) ---------- */

export function Bandeau({ avecDerniers }: { avecDerniers: boolean }) {
  const { data: stock } = useStock();
  const d = (stock ?? []).filter((v) => v.derniersSachets).map((v) => v.ref);
  const ru = (stock ?? []).filter((v) => v.enRupture);
  return (
    <>
      {avecDerniers && d.length ? (
        <div className="note">
          <b>Derniers sachets</b> : {d.join(' · ')}. Il reste 2 sachets non vides ou moins.
        </div>
      ) : null}
      {ru.length ? (
        <div className="note" style={{ borderColor: '#8a3b1a', background: '#f6d3c4' }}>
          <b>Rupture</b> : {ru.map((v) => v.ref + (v.ruptureLe ? ' depuis le ' + fmtDate(v.ruptureLe) : '')).join(' · ')}
        </div>
      ) : null}
    </>
  );
}

function Marqueurs({ m }: { m: readonly string[] }) {
  if (!m.length) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-start' }}>
      {m.map((x) =>
        x === 'rupture' ? (
          <span key={x} className="badge" style={{ background: '#f6d3c4', color: '#8a3b1a', borderColor: '#c26a3b' }}>
            rupture
          </span>
        ) : (
          <Badge key={x}>{x}</Badge>
        ),
      )}
    </div>
  );
}

function LienRef({ nom, onOuvrir }: { nom: string; onOuvrir: (ref: string) => void }) {
  return (
    <a style={{ cursor: 'pointer', textDecoration: 'underline', fontWeight: 700 }} onClick={() => onOuvrir(nom)}>
      {nom}
    </a>
  );
}

/* ---------- Stock tab ---------- */

type CleTri = 'ref' | 'batch' | 'alertes' | 'th' | 'ph' | 've' | 'ec' | 'loc' | 'box' | 'so' | 'st' | 'rupt';

const CLES_TRI: Record<CleTri, (v: StockVariete) => string | number> = {
  ref: (v) => v.ref,
  batch: (v) => v.batches.join(','),
  alertes: (v) => (alertesTableau(v).length ? alertesTableau(v).join(',') : 'zz'),
  th: (v) => v.theoriqueG,
  ph: (v) => v.physiqueG,
  ve: (v) => v.vendablesG,
  ec: (v) => v.ecartG,
  loc: (v) => v.localG,
  box: (v) => v.boxG,
  so: (v) => v.smallBudG ?? -1,
  st: (v) => v.trimG ?? -1,
  rupt: (v) => v.ruptureEstimeeLe ?? '9999-99-99',
};

function OngletStock({ onOuvrirRef, onOuvrirBatch }: { onOuvrirRef: (ref: string) => void; onOuvrirBatch: (ligneId: string) => void }) {
  const navigate = useNavigate();
  const { data: stock, isPending } = useStock();
  const reachat = useReachat();
  const j0 = useJ0Ecrit();
  const [tri, setTri] = useState<{ k: CleTri; d: 1 | -1 }>({ k: 'rupt', d: 1 });
  const [recherche, setRecherche] = useState('');

  if (isPending) return <p className="empty">Chargement...</p>;
  const lignes = stock ?? [];
  // Name or batch, case and accents aside.
  const plat = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const cherche = plat(recherche.trim());

  const risque = lignes.filter((v) => v.aRisque && !v.enRupture);
  const cle = CLES_TRI[tri.k];
  const rows = [...lignes].filter((v) => !cherche || plat(v.ref).includes(cherche) || v.batches.some((b) => b.includes(cherche))).sort((a, b) => {
    const va = cle(a);
    const vb = cle(b);
    return (va < vb ? -1 : va > vb ? 1 : a.ref < b.ref ? -1 : 1) * tri.d;
  });
  const ram = lignes.filter((v) => v.aRamener);
  const rec = lignes.filter((v) => v.aRecommander);
  const enTransit = new Set((reachat.data ?? []).filter((r) => r.transitG > 0).map((r) => r.ref));
  // Plan decision 2: until the J0 Inventaire rows exist, théorique is 0 and the screen says so.
  const avantJ0 = j0.data === false;

  function trier(k: CleTri) {
    setTri((t) => (t.k === k ? { k, d: t.d === 1 ? -1 : 1 } : { k, d: 1 }));
  }

  const th = (k: CleTri, label: string) => (
    <th key={k} onClick={() => trier(k)} style={{ cursor: 'pointer', whiteSpace: 'nowrap' }} title="Trier">
      {label}
      {tri.k === k ? (tri.d === 1 ? ' ▲' : ' ▼') : ''}
    </th>
  );

  return (
    <>
      {avantJ0 ? (
        <div className="info">
          Inventaire J0 pas encore écrit : le stock théorique reste à 0 jusqu&apos;à ce que les sachets soient étiquetés et comptés.
        </div>
      ) : null}
      {risque.length ? (
        <div className="note">
          <b>À risque</b> : {risque.map((v) => `${v.ref} (rupture estimée le ${fmtDate(v.ruptureEstimeeLe)})`).join(' · ')}
        </div>
      ) : null}

      <Block
        titre="Par variété"
        extra={<Texte value={recherche} onChange={(e) => setRecherche(e.target.value)} placeholder="Chercher une variété ou un batch" style={{ maxWidth: 260 }} />}
      >
        <Table>
          <Tr>
            {th('ref', 'Réf. CBDOO')}
            {th('batch', 'Batch')}
            {th('alertes', 'Alertes')}
            {th('th', 'Théorique')}
            {th('ph', 'Physique')}
            {th('ve', 'Vendables')}
            {th('ec', 'Écart')}
            {th('loc', 'Local')}
            {th('box', 'Box')}
            <th>Sachets</th>
            {th('so', 'Small bud')}
            {th('st', 'Trim')}
            {th('rupt', 'Rupture estimée')}
          </Tr>
          {rows.map((v) => (
            <Tr key={v.ref} etat={v.enRupture ? 'orange' : undefined}>
              <td>
                <LienRef nom={v.ref} onOuvrir={onOuvrirRef} />
              </td>
              <td>
                {v.batches.length
                  ? v.batches.map((b, i) => (
                      <span key={b}>
                        {i ? <br /> : null}
                        {b}
                      </span>
                    ))
                  : MUET}
              </td>
              <td>{alertesTableau(v).length ? <Marqueurs m={alertesTableau(v)} /> : MUET}</td>
              <td>
                <b>{g(v.theoriqueG)}</b>
              </td>
              <td>{g(v.physiqueG)}</td>
              <td>
                <b>{g(v.vendablesG)}</b>
              </td>
              <td className={v.ecartG ? 'ecart' : 'ok'}>{v.ecartG ? sg(v.ecartG) + ' g' : '0'}</td>
              <td>{g(v.localG)}</td>
              <td>{g(v.boxG)}</td>
              <td className="small">
                local {v.nbLocal} · box {v.nbBox} · vides {v.nbVide}
              </td>
              <td>{v.smallBudG == null ? MUET : g(v.smallBudG)}</td>
              <td>{v.trimG == null ? MUET : g(v.trimG)}</td>
              <td>
                {v.ruptureEstimeeLe ? (
                  <span className={v.aRisque ? 'orange' : undefined}>
                    {fmtDate(v.ruptureEstimeeLe)} ({v.joursRestants} j)
                  </span>
                ) : (
                  <span className="muted">pas de vitesse</span>
                )}
              </td>
            </Tr>
          ))}
        </Table>
      </Block>

      <Block ro titre="À ramener du box" extra={<span className="small muted">un sachet plein ou moins au local, et des sachets au box</span>}>
        {ram.length ? (
          ram.map((v) => (
            <div key={v.ref}>
              {v.ref} : {v.nbLocal} au local, {v.nbBox} au box
            </div>
          ))
        ) : (
          <p className="empty">Rien à ramener.</p>
        )}
      </Block>
      <Block ro titre="À recommander" extra={<span className="small muted">à risque ou en rupture, et plus rien au box</span>}>
        {rec.length ? (
          <>
            {rec.map((v) => (
              <div key={v.ref}>
                {v.ref}
                {enTransit.has(v.ref) ? <span className="small muted"> (commande en transit)</span> : null}
              </div>
            ))}
            <Actions>
              <Btn kind="sec" col={108} qui={['Lukasz']} onClick={() => navigate('/parcours/nouvelle')}>
                Nouvelle commande
              </Btn>
            </Actions>
          </>
        ) : (
          <p className="empty">Rien à recommander.</p>
        )}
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
          <div key={b.ligneId} className="rrow" style={{ cursor: 'pointer' }} onClick={() => onOuvrirBatch(b.ligneId)}>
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

/* ---------- Derniers sachets tab ---------- */

function OngletDerniers({ liste, onOuvrirRef }: { liste: readonly StockVariete[]; onOuvrirRef: (ref: string) => void }) {
  return (
    <Block titre="Derniers sachets" extra={<span className="small muted">2 sachets non vides ou moins, ou en rupture</span>}>
      {liste.length ? (
        <Table>
          <Tr>
            <th>Variété</th>
            <th>Sachets non vides</th>
            <th>Vendables</th>
            <th>État</th>
          </Tr>
          {liste.map((v) => (
            <Tr key={v.ref} etat={v.enRupture ? 'orange' : undefined}>
              <td>
                <LienRef nom={v.ref} onOuvrir={onOuvrirRef} />
              </td>
              <td>{v.nbLocal + v.nbBox}</td>
              <td>{g(v.vendablesG)}</td>
              <td>
                {v.enRupture ? (
                  <span className="orange">rupture{v.ruptureLe ? ' depuis le ' + fmtDate(v.ruptureLe) : ''}</span>
                ) : (
                  'derniers sachets'
                )}
              </td>
            </Tr>
          ))}
        </Table>
      ) : (
        <p className="empty">Aucune variété en fin de stock.</p>
      )}
    </Block>
  );
}

/* ---------- Ventes tab ---------- */

/** The last working day before `iso` (Monday gives Friday). */
function dernierJourOuvre(iso: string): string {
  const d = new Date(iso + 'T12:00:00Z');
  do {
    d.setUTCDate(d.getUTCDate() - 1);
  } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

/**
 * LU-13 health line (wave 14, docs/wave14/woo.md): the most recent exported sale, orange
 * once it is older than the last working day. `useVentesExportees` orders by created_at desc.
 */
function DernierExport({ liste }: { liste: readonly VenteExporteeRow[] }) {
  const aujourdhui = useAujourdhui().data ?? '';
  const dernier = liste[0];
  if (!dernier) return <p className="small muted">Aucun export reçu</p>;
  const ancien = aujourdhui !== '' && dernier.date < dernierJourOuvre(aujourdhui);
  return (
    <p className={ancien ? 'small orange' : 'small muted'}>
      Dernier export reçu : {fmtDate(dernier.date)} (commande {dernier.commande})
    </p>
  );
}

const FILTRE_VENTES = { types: ['Vente', 'Vente Box produit', 'Annulation vente'] } as const;

function OngletVentes() {
  const ventes = useVentesExportees();
  const expedition = useInstructionsExpedition();
  const { data: boxes } = useBoxProduits();

  const liste = ventes.data ?? [];
  const bv = liste.filter((x) => x.box_produit_id);
  const attente = liste.filter((x) => x.statut === 'en attente');
  const nomBox = new Map((boxes ?? []).map((b) => [b.id, b]));
  const parBox = new Map<string, number>();
  for (const x of bv) {
    const nom = nomBox.get(x.box_produit_id ?? '')?.nom ?? x.id_woo;
    parBox.set(nom, (parBox.get(nom) ?? 0) + x.quantite);
  }
  const ex = expedition.data ?? [];

  return (
    <>
      <EnAttenteDeLukasz code="LU-13" />
      {ventes.isSuccess ? <DernierExport liste={liste} /> : null}
      <SimulationExport />

      {attente.length ? (
        <Block titre="Lignes en attente d'un ID produit WooCommerce" extra={<span className="small muted">aucune ligne Vente tant que la variété n&apos;a pas son ID</span>}>
          <Table>
            <Tr>
              <th>Date</th>
              <th>Commande</th>
              <th>ID produit WooCommerce</th>
              <th>Grammes</th>
              <th>Option</th>
            </Tr>
            {attente.map((x) => (
              <Tr key={x.id} etat="orange">
                <td className="small">{fmtDate(x.date)}</td>
                <td>{x.commande}</td>
                <td>
                  <b>{x.id_woo}</b>
                </td>
                <td>{x.variation_g == null ? '' : `${x.variation_g} g × ${x.quantite}`}</td>
                <td className="small">{x.option ?? ''}</td>
              </Tr>
            ))}
          </Table>
          <div className="info">Collez l&apos;ID produit WooCommerce sur la fiche de la variété : les lignes Vente en attente s&apos;écrivent alors.</div>
        </Block>
      ) : null}

      <Block ro titre="Box produit exportés" extra={<span className="small muted">pour croiser avec les lignes par variété ci-dessous</span>}>
        {bv.length ? (
          <>
            <div className="small" style={{ marginBottom: 6 }}>
              {[...parBox.entries()].map(([b, q], i) => (
                <span key={b}>
                  {i ? ' · ' : ''}
                  <b>{b}</b> : {q}
                </span>
              ))}
            </div>
            <Table>
              <Tr>
                <th>Date</th>
                <th>Commande</th>
                <th>Box produit</th>
                <th>Quantité</th>
                <th>Composition du jour</th>
              </Tr>
              {bv.map((x) => {
                const b = nomBox.get(x.box_produit_id ?? '');
                const comp = b ? compositionDuJour(b.historique, x.date) : null;
                return (
                  <Tr key={x.id}>
                    <td className="small">{fmtDate(x.date)}</td>
                    <td>{x.commande}</td>
                    <td>{b?.nom ?? x.id_woo}</td>
                    <td>
                      <b>{x.quantite}</b>
                    </td>
                    <td className="small">{comp ? comp.lignes.map((c) => `${c.ref_cbdoo} ${c.grammes} g`).join(' + ') : ''}</td>
                  </Tr>
                );
              })}
            </Table>
          </>
        ) : (
          <p className="empty">Aucun Box produit exporté.</p>
        )}
      </Block>

      <Block ro titre="Vers le CRM Expédition" extra={<span className="small muted">ce que le SAV envoie à la station d&apos;expédition de LUMECAV</span>}>
        {ex.length ? (
          <Table>
            <Tr>
              <th>Date</th>
              <th>Commande</th>
              <th>Instruction</th>
            </Tr>
            {ex.map((x) => (
              <Tr key={x.id}>
                <td className="small">{fmtDate(x.date)}</td>
                <td>{x.commande ?? ''}</td>
                <td>{x.message}</td>
              </Tr>
            ))}
          </Table>
        ) : (
          <p className="empty">Rien envoyé.</p>
        )}
      </Block>

      <Block
        titre="Lignes Vente, Vente Box produit, Annulation vente"
        extra={<span className="small muted">écrites à l&apos;export des commandes (LU-13), jamais au paiement · moment de la ligne à confirmer par Karol</span>}
      >
        <MouvementsPagines filtres={FILTRE_VENTES} />
      </Block>
    </>
  );
}

/**
 * The two export buttons of the mockup's `renderSim` (columns 4, 5, 8), inline on the Ventes
 * tab (plan decision 15). They call `vente_export` exactly as the future n8n export will,
 * simulated clock only: SimBtn and this whole block render nothing on the real clock. An ID
 * produit WooCommerce no variety carries lands "en attente", visible in the block above.
 */
function SimulationExport() {
  const { peutModifier } = useAcces();
  const simulations = useSimulationsOuvertes();
  const { data: stock } = useStock();
  const { data: boxes } = useBoxProduits();
  const ventes = useVentesExportees();
  const exporter = useVenteExport();
  const [idWoo, setIdWoo] = useState('');
  const [variation, setVariation] = useState('20');
  const [quantite, setQuantite] = useState('1');
  const [option, setOption] = useState(false);
  const [boxId, setBoxId] = useState('');
  const [boxQ, setBoxQ] = useState('1');

  if (!simulations || !peutModifier('L')) return null;

  const produits = (stock ?? []).filter((v) => v.idWoo);
  const boxesAvecId = (boxes ?? []).filter((b) => b.idWoo);

  function prochaineCommande(): string {
    const nums = (ventes.data ?? []).map((v) => Number(v.commande)).filter((n) => Number.isFinite(n));
    return String(nums.length ? Math.max(...nums) + 1 : 48300);
  }

  async function exporterCommande() {
    const id = (idWoo || produits[0]?.idWoo || '').trim();
    const v = Number(variation);
    const q = Number(quantite) || 1;
    if (!id) {
      toast('ID produit WooCommerce obligatoire');
      return;
    }
    if (!v || v <= 0) {
      toast('Grammes de la variation obligatoires');
      return;
    }
    const cmd = prochaineCommande();
    try {
      const r = await exporter.mutateAsync({
        commande: cmd,
        lignes: [{ id_woo: id, variation_g: v, quantite: q, option: option ? 'small bud' : null }],
      });
      const nom = produits.find((p) => p.idWoo === id)?.ref;
      toast(
        r.en_attente
          ? `Export : commande ${cmd}, ID produit WooCommerce ${id} inconnu : ligne en attente, tâche pour Karol`
          : `Export : commande ${cmd}, moins ${v * q} g ${nom ?? id}${option ? ' (option small bud)' : ''}`,
      );
    } catch (e) {
      erreur(e, 'Export impossible');
    }
  }

  async function exporterBox() {
    const b = boxesAvecId.find((x) => x.id === boxId) ?? boxesAvecId[0];
    const q = Number(boxQ) || 1;
    if (!b?.idWoo) return;
    const cmd = prochaineCommande();
    try {
      await exporter.mutateAsync({ commande: cmd, lignes: [{ id_woo: b.idWoo, variation_g: null, quantite: q, option: null }] });
      toast(`Export : ${b.nom} × ${q}, une ligne par variété contenue`);
    } catch (e) {
      erreur(e, 'Export impossible');
    }
  }

  return (
    <div className="block" style={{ background: 'var(--sim-bg)' }}>
      <div className="bt">
        <h3>Export des commandes (LU-13) : la fleur part</h3>
        <span className="small muted">colonnes 4, 5, 8 · Source Site</span>
      </div>
      <div className="actions" style={{ marginTop: 0 }}>
        <input
          list="idsWoo"
          placeholder="ID produit WooCommerce"
          style={{ maxWidth: 190 }}
          value={idWoo}
          onChange={(e) => setIdWoo(e.target.value)}
        />
        <datalist id="idsWoo">
          {produits.map((p) => (
            <option key={p.ref} value={p.idWoo ?? ''}>
              {p.ref}
            </option>
          ))}
        </datalist>
        <input
          type="number"
          min={1}
          style={{ maxWidth: 110 }}
          title="grammes de la variation, lus sur la commande WooCommerce"
          value={variation}
          onChange={(e) => setVariation(e.target.value)}
        />
        <span className="small muted">g par unité</span>
        <input type="number" min={1} style={{ maxWidth: 70 }} value={quantite} onChange={(e) => setQuantite(e.target.value)} />
        <label className="check" style={{ padding: 0 }}>
          <input type="checkbox" checked={option} onChange={(e) => setOption(e.target.checked)} /> option small bud de la variété
        </label>
        <SimBtn disabled={exporter.isPending} onClick={() => void exporterCommande()}>
          Exporter une commande
        </SimBtn>
      </div>
      <div className="actions">
        <select value={boxId || boxesAvecId[0]?.id || ''} onChange={(e) => setBoxId(e.target.value)}>
          {boxesAvecId.map((b) => (
            <option key={b.id} value={b.id}>
              {b.nom}
            </option>
          ))}
        </select>
        <input type="number" min={1} style={{ maxWidth: 70 }} value={boxQ} onChange={(e) => setBoxQ(e.target.value)} />
        <SimBtn onClick={() => void exporterBox()} disabled={!boxesAvecId.length || exporter.isPending}>
          Exporter un Box produit
        </SimBtn>
      </div>
      <div className="why">Une ligne Vente par produit exporté. Pas au paiement : les virements sont validés à la main.</div>
    </div>
  );
}

/* ---------- Small bud tab ---------- */

function OngletSmallBud() {
  const { data: stock } = useStock();
  const speciaux = useSachetsSpeciaux();
  const bigBud = (stock ?? []).filter((v) => v.forme === 'big bud');

  return (
    <Block titre="Small bud et trim des variétés" extra={<span className="small muted">sachets à part, remplis à chaque Oui, jamais scannés vides</span>}>
      <Table>
        <Tr>
          <th>Variété</th>
          <th>Sachet small bud</th>
          <th>Stock option small bud</th>
          <th>Option sur la fiche</th>
          <th>Sachet trim</th>
          <th>Stock trim</th>
        </Tr>
        {bigBud.map((v) => {
          const sb = speciaux.find((s) => s.ref_cbdoo === v.ref && s.special === 'smallbud');
          const tr = speciaux.find((s) => s.ref_cbdoo === v.ref && s.special === 'trim');
          return (
            <Tr key={v.ref}>
              <td>
                <b>{v.ref}</b>
              </td>
              <td>{sb ? `${sb.id} · ${g(sb.poids_g)} cumulés` : <span className="muted">pas encore</span>}</td>
              <td>{sb ? g(v.smallBudG) : '·'}</td>
              <td>
                {v.optionSmallBud === 'créée' ? (
                  <span className="ok">créée</span>
                ) : sb ? (
                  <span className="orange">à ajouter par Karol</span>
                ) : (
                  MUET
                )}
              </td>
              <td>{tr ? `${tr.id} · ${g(tr.poids_g)} cumulés` : <span className="muted">pas encore</span>}</td>
              <td>{tr ? g(v.trimG) : '·'}</td>
            </Tr>
          );
        })}
      </Table>
      <div className="info">
        Le produit « Small bud OG » du site n&apos;est pas ici : c&apos;est un produit à part, avec ses propres sachets, dans l&apos;onglet Stock.
      </div>
    </Block>
  );
}

/* ---------- Réachat tab (column 17) ---------- */

function OngletReachat() {
  const { peutModifier } = useAcces();
  const { data, isPending } = useReachat();
  const taux = useTauxRecommande();
  const [saisie, setSaisie] = useState<Record<string, string>>({});

  if (isPending) return <p className="empty">Chargement...</p>;
  const lignes = data ?? [];
  const mois = lignes[0]?.moisRestants ?? 0;
  const tot = lignes.reduce((s, r) => s + r.aRacheterG, 0);
  const parCategorie = new Map<string, number>();
  for (const r of lignes) {
    const c = r.categorie ?? 'sans catégorie';
    parCategorie.set(c, (parCategorie.get(c) ?? 0) + r.aRacheterG);
  }

  async function enregistrer(ref: string) {
    const brut = (saisie[ref] ?? '').trim().replace(',', '.');
    const valeur = brut === '' ? null : Number(brut);
    if (valeur !== null && (!Number.isFinite(valeur) || valeur < 0)) {
      toast('Taux de recommande : un nombre, 0 ou plus');
      return;
    }
    try {
      await taux.mutateAsync({ ref, taux: valeur });
      setSaisie((s) => {
        const suite = { ...s };
        delete suite[ref];
        return suite;
      });
      toast('Taux de recommande enregistré : ' + ref);
    } catch (e) {
      erreur(e, 'Enregistrement impossible');
    }
  }

  return (
    <Block
      titre="Réachat"
      extra={<span className="small muted">généré le 1er du mois, ici recalculé en direct · {mois} mois restants jusqu&apos;à décembre</span>}
    >
      <Table>
        <Tr>
          <th>Variété</th>
          <th>Vendus (mois dernier)</th>
          <th>Nécessaire jusqu&apos;à décembre</th>
          <th>Stock physique</th>
          <th>En transit (payé)</th>
          <th>À racheter</th>
          <th>Taux de recommande</th>
        </Tr>
        {lignes.map((r) => (
          <Tr key={r.ref} etat={r.aRacheterG > 0 ? 'orange' : undefined}>
            <td>
              <b>{r.ref}</b>
            </td>
            <td>{g(r.vendusMoisG)}</td>
            <td>{g(r.necessaireG)}</td>
            <td>{g(r.physiqueG)}</td>
            <td>{r.transitG ? g(r.transitG) : '·'}</td>
            <td>
              <b>{g(r.aRacheterG)}</b>
            </td>
            <td>
              {peutModifier('L') ? (
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <Texte
                    type="number"
                    step="0.1"
                    min={0}
                    style={{ maxWidth: 70 }}
                    value={saisie[r.ref] ?? (r.tauxRecommande == null ? '' : String(r.tauxRecommande))}
                    onChange={(e) => setSaisie((s) => ({ ...s, [r.ref]: e.target.value }))}
                  />
                  {saisie[r.ref] !== undefined ? (
                    <Btn kind="sec" col={17} qui={['Karol', 'Lukasz']} actif={!taux.isPending} raison="Enregistrement en cours" onClick={() => void enregistrer(r.ref)}>
                      Enregistrer
                    </Btn>
                  ) : null}
                </div>
              ) : (
                (r.tauxRecommande ?? '')
              )}
            </td>
          </Tr>
        ))}
        {parCategorie.size > 1
          ? [...parCategorie.entries()].map(([c, total]) => (
              <tr key={c}>
                <td colSpan={5} className="small">
                  Total {c}
                </td>
                <td className="small">{g(total)}</td>
                <td></td>
              </tr>
            ))
          : null}
        <tr>
          <td colSpan={5}>
            <b>Total à racheter</b>
          </td>
          <td>
            <b>{g(tot)}</b>
          </td>
          <td></td>
        </tr>
      </Table>
      <div className="info">
        Remplace les 16 étapes du début de mois : plus d&apos;export WooCommerce à la main, plus de sheet « vendus en … » ni « estimation fin … ».
      </div>
    </Block>
  );
}

/* ---------- Plan tab (step 111) ---------- */

/**
 * Prints one recorded plan on A4: the bags it stamped (read by plan_id, paged) and the
 * varieties it lists, arranged by src/domain/planBox.ts. Writes nothing.
 */
async function imprimerPlan(plan: PlanBoxRow, imprimer: ReturnType<typeof useImpression>['imprimer']) {
  const sachets = await lireSachetsPlan(plan.id);
  const feuille = feuillePlanBox(plan, new Map(sachets.map((s) => [s.id, s])));
  await imprimer(<FeuillePlanBox feuille={feuille} date={plan.date} par={plan.par} />, 'a4');
}

function OngletPlan() {
  const { data: stock } = useStock();
  const aRamener = (stock ?? []).filter((v) => v.aRamener);
  const aDeposer = useADeposer();
  const dernierPlan = useDernierPlanBox();
  const planBox = usePlanBox();
  const jourSuivant = useJourSuivant();
  const horlogeReelle = useHorlogeReelle();
  const impression = useImpression();
  const occupe = planBox.isPending || impression.enCours;

  // Col 111: the plan is recorded (the bags stamped), read back, then printed. The first
  // click is irreversible, so a cancelled dialog is recovered with the reprint below. Both run
  // inside `impression.tenir`, the RPC included: no second plan from a click in between, and
  // usePlanBox resolves only once the lists are fresh.
  async function imprimerNouveau() {
    await impression.tenir(async () => {
      try {
        const id = await planBox.mutateAsync();
        await imprimerPlan(await lirePlanBox(id), impression.imprimer);
        toast("Plan du box envoyé à l'impression. Rien n'est sorti ? « Réimprimer le dernier plan ».");
      } catch (e) {
        erreur(e, 'Impression impossible');
      }
    });
  }

  async function reimprimerDernier() {
    await impression.tenir(async () => {
      try {
        if (!dernierPlan.data) throw new Error('Aucun plan imprimé');
        await imprimerPlan(dernierPlan.data, impression.imprimer);
      } catch (e) {
        erreur(e, 'Impression impossible');
      }
    });
  }

  return (
    <Block titre="Plan du box">
      <EnAttenteDeLukasz code="LU-06" />
      {dernierPlan.data?.date ? <div className="small muted">Dernier plan imprimé le {fmtDate(dernierPlan.data.date)}</div> : null}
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
              <td>{g(x.poids_g)}</td>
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
          actif={(aDeposer.length > 0 || aRamener.length > 0) && !occupe}
          raison={occupe ? 'Impression en cours' : "Actif s'il y a au moins un sachet à déposer ou à ramener"}
          onClick={() => void imprimerNouveau()}
        >
          Imprimer le plan du box
        </Btn>
        {/* Print only, no write: the last recorded plan, for a cancelled dialog or a lost sheet. */}
        <Btn
          kind="sec"
          qui={['LUMECAV']}
          actif={Boolean(dernierPlan.data) && !occupe}
          raison={occupe ? 'Impression en cours' : 'Aucun plan imprimé'}
          onClick={() => void reimprimerDernier()}
        >
          Réimprimer le dernier plan
        </Btn>
        {/* 0720: on the real clock the date follows the calendar and jour_suivant() refuses. */}
        {horlogeReelle.data === false ? (
          <Btn kind="sec" onClick={() => void jourSuivant.mutateAsync()}>
            Jour suivant (dev)
          </Btn>
        ) : null}
      </Actions>
      <NoteImprimante format="a4" />
    </Block>
  );
}

/* ---------- variety page (mockup `renderRef`) ---------- */

// `ref` is reserved by React: a prop of that name never reaches the component and a string
// ref on a function component throws, so the Réf. CBDOO travels as `refCbdoo`.
function VueReference({ refCbdoo: ref, onRetour, onRenommee }: { refCbdoo: string; onRetour: () => void; onRenommee: (ref: string) => void }) {
  const { peutModifier } = useAcces();
  const { data: stock, isPending } = useStock();
  const references = useReferences();
  const sachets = useSachetsRef(ref);
  const fins = useFinsDeSachet(ref);
  const aujourdhui = useAujourdhui();
  const optionSmallBud = useOptionSmallBudCreee();
  const couperVariete = useCouperVariete();
  const remettreEnLigne = useRemettreEnLigne();
  const emplacement = useEmplacement();
  const idWoo = useIdWoo();
  const sacEntame = useSacEntame();
  const [saisieEmpl, setSaisieEmpl] = useState('');
  const [saisieId, setSaisieId] = useState<string | null>(null);
  const [ecrites, setEcrites] = useState<number | null>(null);
  const [entame, setEntame] = useState({ id: '', poids: '' });

  if (isPending) return <p className="empty">Chargement...</p>;
  const v = (stock ?? []).find((x) => x.ref === ref);
  if (!v) return <p className="empty">Variété inconnue.</p>;
  const reference = (references.data ?? []).find((r) => r.ref_cbdoo === ref) ?? null;

  const normaux = sachets.filter((s) => !s.special).sort((a, b) => (a.id < b.id ? -1 : 1));
  const sb = sachets.find((s) => s.special === 'smallbud') ?? null;
  const tr = sachets.find((s) => s.special === 'trim') ?? null;
  const finsRef = fins.data ?? [];
  const nonVides = normaux.filter((s) => s.lieu !== 'Vide').length;
  const idCourant = saisieId ?? v.idWoo ?? '';

  async function enregistrerId() {
    const id = idCourant.trim();
    if (!id) return;
    try {
      const n = await idWoo.mutateAsync({ ref, idWoo: id });
      setSaisieId(null);
      setEcrites(n);
      toast(`ID produit WooCommerce ${id} collé sur ${ref} : ${n} ligne(s) Vente en attente écrite(s)`);
    } catch (e) {
      erreur(e, 'Enregistrement impossible');
    }
  }

  async function enregistrerEntame() {
    const poids = Number(entame.poids);
    // A scanned label: control characters dropped, "s-1450" or a US scanner's AZERTY text read
    // as S-1450 (same rule as screen M; a legacy ID is kept as typed).
    const sachetId = normaliserCode(entame.id);
    if (!sachetId || !poids || poids <= 0) {
      toast('Sachet et poids (plus de 0) obligatoires');
      return;
    }
    try {
      await sacEntame.mutateAsync({ ref, poids, sachetId });
      setEntame({ id: '', poids: '' });
      toast(`Sac entamé ${sachetId} : + ${poids} g ${ref}, ligne Inventaire écrite`);
    } catch (e) {
      erreur(e, 'Enregistrement impossible');
    }
  }

  return (
    <>
      <Hdr>
        <div>
          <h2>
            <span className="let">L · </span>
            {ref}
          </h2>
          <div className="small muted">
            {v.forme}
            {v.categorie ? ' · ' + v.categorie : ''} · Batch {v.batches.join(', ')} · ID produit WooCommerce {v.idWoo ?? ''}
          </div>
        </div>
        <Actions>
          <Btn kind="sec" onClick={onRetour}>
            Retour au stock
          </Btn>
        </Actions>
      </Hdr>

      <Block ro>
        <Kv>
          <KvLigne k="Stock théorique">
            <b>{g(v.theoriqueG)}</b> <span className="small muted">addition des lignes</span>
          </KvLigne>
          <KvLigne k="Stock physique">
            {g(v.physiqueG)}{' '}
            <span className="small muted">
              {nonVides} sachets non vides · local {g(v.localG)} · box {g(v.boxG)}
            </span>
          </KvLigne>
          <KvLigne k="Vendables">
            <b>{g(v.vendablesG)}</b>{' '}
            <span className="small muted">
              physique moins {g(v.sortiesDepuisOuiG)} sortis depuis le dernier Oui ({fmtDate(v.dernierOuiLe)}
              {v.dernierOuiJ0 ? ', J0' : ''})
            </span>
          </KvLigne>
          <KvLigne k="Écart">
            <span className={v.ecartG ? 'ecart' : 'ok'}>{v.ecartG ? sg(v.ecartG) + ' g' : '0'}</span>{' '}
            <span className="small muted">
              {v.ecartG ? "ce que personne n'a écrit, ou de la fleur gardée à part" : 'tout le monde a écrit sa ligne'}
            </span>
          </KvLigne>
          {sb ? (
            <KvLigne k="Option small bud">
              {g(v.smallBudG)}{' '}
              <span className="small muted">
                ({sb.id}, {g(sb.poids_g)} cumulés)
              </span>{' '}
              {v.optionSmallBud === 'créée' ? (
                <span className="ok">option créée sur la fiche</span>
              ) : peutModifier('L') ? (
                <Btn col={105} qui={['Karol', 'Lukasz']} onClick={() => void optionSmallBud.mutateAsync(ref).catch((e: unknown) => erreur(e, 'Impossible'))}>
                  Option créée sur la fiche
                </Btn>
              ) : null}
            </KvLigne>
          ) : null}
          {tr ? (
            <KvLigne k="Trim">
              {g(v.trimG)} <span className="small muted">({tr.id})</span>
            </KvLigne>
          ) : null}
          {v.ruptureLe ? (
            <KvLigne k="Rupture">
              <span className="orange">
                depuis le {fmtDate(v.ruptureLe)}
                {reference?.coupee_le ? ' · coupée du site le ' + fmtDate(reference.coupee_le) : ''}
              </span>
            </KvLigne>
          ) : null}
          <KvLigne k="Emplacement local">
            {reference?.emplacement ? (
              reference.emplacement
            ) : peutModifier('L') ? (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <Texte value={saisieEmpl} onChange={(e) => setSaisieEmpl(e.target.value)} placeholder="A-05" style={{ maxWidth: 80 }} />
                <Btn
                  col={94}
                  qui={['LUMECAV']}
                  onClick={() => {
                    const val = saisieEmpl.trim();
                    if (val) void emplacement.mutateAsync({ ref, emplacement: val }).catch((e: unknown) => erreur(e, 'Impossible'));
                  }}
                >
                  Enregistrer
                </Btn>
              </div>
            ) : (
              <span className="muted">à saisir</span>
            )}
          </KvLigne>
        </Kv>
        <Marqueurs m={alertesTableau(v)} />
        {peutModifier('L') && v.ruptureLe && !reference?.coupee_le ? (
          <Actions>
            <Btn col={115} qui={['Karol', 'Lukasz']} onClick={() => void couperVariete.mutateAsync(ref).catch((e: unknown) => erreur(e, 'Impossible'))}>
              Fait, coupée du site
            </Btn>
          </Actions>
        ) : null}
        {peutModifier('L') && reference?.coupee_le && !reference.remise_en_ligne_le ? (
          <Actions>
            <Btn col={116} qui={['Karol', 'Lukasz']} onClick={() => void remettreEnLigne.mutateAsync(ref).catch((e: unknown) => erreur(e, 'Impossible'))}>
              Fait, remise en ligne
            </Btn>
          </Actions>
        ) : null}
      </Block>

      {peutModifier('L') ? <BlocNomBatch refCbdoo={ref} batches={v.batches} sachets={normaux} onRenommee={onRenommee} /> : null}

      <Block titre="ID produit WooCommerce" extra={<span className="small muted">une commande exportée retrouve la variété par cet ID</span>}>
        {peutModifier('L') ? (
          <div className="actions" style={{ marginTop: 0 }}>
            <Texte
              next={!v.idWoo}
              style={{ maxWidth: 160 }}
              value={idCourant}
              placeholder="coller l'ID"
              onChange={(e) => {
                setSaisieId(e.target.value);
                setEcrites(null);
              }}
            />
            <Btn
              col={74}
              qui={['Karol', 'Lukasz']}
              actif={Boolean(idCourant.trim()) && idCourant.trim() !== (v.idWoo ?? '') && !idWoo.isPending}
              raison={idWoo.isPending ? 'Enregistrement en cours' : "Coller un ID différent de l'actuel"}
              onClick={() => void enregistrerId()}
            >
              Enregistrer
            </Btn>
          </div>
        ) : (
          <div>{v.idWoo ?? <span className="muted">pas encore collé</span>}</div>
        )}
        {ecrites !== null ? (
          <div className="small" style={{ marginTop: 6 }}>
            {ecrites ? `${ecrites} ligne(s) Vente en attente écrite(s).` : 'Aucune ligne en attente pour cet ID.'}
          </div>
        ) : null}
      </Block>

      <Block ro titre="Sachets">
        <Table>
          <Tr>
            <th>Sachet</th>
            <th>Batch</th>
            <th>Poids</th>
            <th>Statut</th>
            <th>Groupe</th>
          </Tr>
          {normaux.map((s) => (
            <Tr key={s.id}>
              <td>{s.id}</td>
              <td>{s.batch}</td>
              <td>
                {g(s.poids_g)}
                {s.reste_pese ? <span className="small muted"> (reste pesé)</span> : null}
              </td>
              <td>
                {s.lieu}
                {s.lieu === 'Vide' && s.vide_le ? <span className="small muted"> le {fmtDate(s.vide_le)}</span> : null}
                {s.lieu === 'En stock local' && s.local_le ? <span className="small muted"> depuis le {fmtDate(s.local_le)}</span> : null}
              </td>
              <td className="small muted">{s.lieu === 'Vide' ? (s.ferme_oui ? 'fermé par un Oui' : 'en attente du prochain Oui') : ''}</td>
            </Tr>
          ))}
          {[sb, tr].map((s) =>
            s ? (
              <Tr key={s.id}>
                <td>{s.id}</td>
                <td></td>
                <td>{g(s.poids_g)} cumulés</td>
                <td>
                  {s.lieu} · <b>sachet spécial</b>
                </td>
                <td className="small muted">jamais vide</td>
              </Tr>
            ) : null,
          )}
        </Table>
      </Block>

      {sb || tr ? (
        <Block titre="Étiquettes des sachets spéciaux" extra={<span className="small muted">le QR porte l&apos;ID du sachet, rien d&apos;autre</span>}>
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
            {[sb, tr].map((s) => (s ? <EtiquetteSpeciale key={s.id} sachet={s} refProduit={ref} /> : null))}
          </div>
        </Block>
      ) : null}

      <Block ro titre="Fins de sachet">
        <EnAttenteDeLukasz code="LU-19" />
        {finsRef.length ? (
          <Table>
            <Tr>
              <th>Date</th>
              <th>Sachet</th>
              <th>Réponse</th>
              <th>Small pesée</th>
              <th>Trim pesée</th>
              <th>Attendu</th>
              <th>Écart</th>
              <th>Qui</th>
            </Tr>
            {finsRef.map((f) => {
              const oui = f.reponse === 'Oui';
              const ecart = f.ecart_g ?? 0;
              return (
                <Tr key={f.id}>
                  <td className="small">{fmtDate(f.date)}</td>
                  <td>{f.sachet_id}</td>
                  <td>{f.reponse}</td>
                  <td>{oui ? g(f.small_g) : ''}</td>
                  <td>{oui ? g(f.trim_g) : ''}</td>
                  <td>{oui ? g(f.attendu_g) : ''}</td>
                  <td>
                    {!oui ? (
                      ''
                    ) : f.demarrage ? (
                      <span className="muted">{sg(ecart)} g, démarrage, ne compte pas</span>
                    ) : (
                      <span className={ecart ? 'ecart' : 'ok'}>{sg(ecart)} g</span>
                    )}
                  </td>
                  <td>{f.qui ? <Who role={f.qui} /> : null}</td>
                </Tr>
              );
            })}
          </Table>
        ) : (
          <p className="empty">Aucune fin de sachet.</p>
        )}
      </Block>

      <Block ro titre="Mouvements">
        <MouvementsPagines filtres={{ ref }} />
      </Block>

      {peutModifier('L') ? (
        <Block titre="Sac entamé" extra={<span className="small muted">pesé et étiqueté : En stock local, ligne Inventaire du même poids</span>}>
          <div className="actions" style={{ marginTop: 0 }}>
            <input
              type="text"
              placeholder="étiquette du sachet"
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="characters"
              style={{ maxWidth: 160 }}
              value={entame.id}
              onChange={(e) => setEntame((x) => ({ ...x, id: e.target.value }))}
            />
            <input
              type="number"
              placeholder="g"
              style={{ maxWidth: 90 }}
              value={entame.poids}
              onChange={(e) => setEntame((x) => ({ ...x, poids: e.target.value }))}
            />
            <Btn col={22} qui={['Lukasz', 'Karol']} actif={!sacEntame.isPending} raison="Enregistrement en cours" onClick={() => void enregistrerEntame()}>
              Enregistrer le sac entamé
            </Btn>
          </div>
          <div className="why">
            Le {fmtDate(aujourdhui.data)} devient le dernier Oui de la variété : les écarts de fin de sachet comptent à partir de là.
          </div>
        </Block>
      ) : null}
    </>
  );
}

/**
 * Saad, 2026-10-19 (0746): rename the variety or change one of its batches, everywhere, then
 * reprint its bags' labels. The QR holds the bag ID alone, so it never changes: only the
 * printed name and batch do, and the new label goes over the old one.
 */
function BlocNomBatch({
  refCbdoo: ref,
  batches,
  sachets,
  onRenommee,
}: {
  refCbdoo: string;
  batches: readonly string[];
  sachets: readonly SachetRow[];
  onRenommee: (ref: string) => void;
}) {
  const renommer = useRenommerVariete();
  const changerBatch = useChangerBatch();
  const impression = useImpression();
  const [nom, setNom] = useState('');
  const [ancien, setAncien] = useState('');
  const [batch, setBatch] = useState('');
  const batchAncien = batches.length === 1 ? batches[0] : ancien;
  const pleins = sachets.filter((s) => s.lieu !== 'Vide');
  const occupe = renommer.isPending || changerBatch.isPending || impression.enCours;

  async function enregistrerNom() {
    const nouveau = nom.trim().replace(/\s+/g, ' ');
    if (!nouveau || nouveau === ref) return;
    if (!window.confirm(`Renommer ${ref} en ${nouveau} partout (sachets, mouvements, commandes) ?`)) return;
    try {
      await renommer.mutateAsync({ ref, nouveau });
      setNom('');
      toast(`${ref} renommée ${nouveau}. Réimprimez les étiquettes de ses sachets.`);
      onRenommee(nouveau);
    } catch (e) {
      erreur(e, 'Renommage impossible');
    }
  }

  async function enregistrerBatch() {
    const nouveau = batch.trim();
    if (!batchAncien || !nouveau) return;
    try {
      const n = await changerBatch.mutateAsync({ ref, ancien: batchAncien, nouveau });
      setBatch('');
      setAncien('');
      toast(`Batch ${batchAncien} devenu ${nouveau} : ${n} sachet(s). Réimprimez leurs étiquettes.`);
    } catch (e) {
      erreur(e, 'Changement impossible');
    }
  }

  function reimprimer() {
    void impression.tenir(async () => {
      try {
        await impression.imprimer(
          <>
            {pleins.map((s) => (
              <EtiquetteZebra key={s.id} sachet={s} />
            ))}
          </>,
          'etiquette',
        );
        toast(`Impression envoyée : ${pleins.length} étiquette(s) ${ref}, mêmes QR`);
      } catch (e) {
        erreur(e, 'Impression impossible');
      }
    });
  }

  return (
    <Block titre="Nom et batch" extra={<span className="small muted">changés partout, le QR des sachets ne change pas</span>}>
      <Kv>
        <KvLigne k="Nouveau nom">
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <Texte value={nom} onChange={(e) => setNom(e.target.value)} placeholder={ref} style={{ maxWidth: 240 }} />
            <Btn
              qui={['Karol', 'Lukasz']}
              actif={Boolean(nom.trim()) && nom.trim() !== ref && !occupe}
              raison={occupe ? 'En cours' : 'Saisir un nom différent'}
              onClick={() => void enregistrerNom()}
            >
              Renommer
            </Btn>
          </div>
        </KvLigne>
        <KvLigne k="Batch">
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            {batches.length > 1 ? (
              <Select options={batches} vide="batch à changer" value={ancien} onChange={(e) => setAncien(e.target.value)} />
            ) : (
              <span>{batchAncien ?? <span className="muted">aucun</span>} devient</span>
            )}
            <Texte value={batch} onChange={(e) => setBatch(e.target.value)} placeholder="nouveau batch" style={{ maxWidth: 120 }} />
            <Btn
              qui={['Karol', 'Lukasz']}
              actif={Boolean(batchAncien) && Boolean(batch.trim()) && batch.trim() !== batchAncien && !occupe}
              raison={occupe ? 'En cours' : 'Choisir le batch et saisir le nouveau'}
              onClick={() => void enregistrerBatch()}
            >
              Changer le batch
            </Btn>
          </div>
        </KvLigne>
        <KvLigne k="Étiquettes">
          <Btn kind="sec" actif={pleins.length > 0 && !occupe} raison={occupe ? 'En cours' : 'Aucun sachet non vide'} onClick={reimprimer}>
            Réimprimer les étiquettes ({pleins.length})
          </Btn>{' '}
          <span className="small muted">un sachet non vide = une étiquette, à coller sur l&apos;ancienne</span>
        </KvLigne>
      </Kv>
      <NoteImprimante format="etiquette" />
    </Block>
  );
}

/**
 * The QR label of a special bag (small bud or trim, field 63), created at the variety's
 * first Oui (col 7). Same preview as screen J (`.etq`); the QR holds the bag ID only, as on
 * the stock labels. Wave 14: "Imprimer l'étiquette" prints the Zebra label (98 x 150 mm,
 * EtiquetteZebra) through the shared in-page print, the variety as the name and the forme
 * on the small line, no weight (a special bag is never empty, its grams keep growing).
 */
function EtiquetteSpeciale({ sachet, refProduit }: { sachet: SachetRow; refProduit: string }) {
  const forme = sachet.special === 'trim' ? 'trim' : 'small bud';
  const code = codeEtiquette(sachet);
  const qr = qrChemin(code);
  const impression = useImpression();

  function imprimer() {
    void impression.tenir(async () => {
      try {
        await impression.imprimer(<EtiquetteZebra contenu={{ id: code, nom: refProduit, categorie: forme }} />, 'etiquette');
      } catch (e) {
        erreur(e, 'Impression impossible');
      }
    });
  }

  return (
    <div>
      <div className="etq">
        <div>{refProduit}</div>
        <div>{forme}</div>
        <div style={{ fontSize: 20, fontWeight: 800 }}>{code}</div>
        <svg viewBox={`0 0 ${qr.taille} ${qr.taille}`} width={96} height={96} shapeRendering="crispEdges">
          <path d={qr.d} />
        </svg>
      </div>
      <Actions>
        <Btn kind="sec" col={7} qui={['LUMECAV']} actif={!impression.enCours} raison="Impression en cours" onClick={imprimer}>
          Imprimer l&apos;étiquette
        </Btn>
      </Actions>
      <NoteImprimante />
    </div>
  );
}

/* ---------- batch page (step 94) ---------- */

function VueBatch({ ligneId, onRetour }: { ligneId: string; onRetour: () => void }) {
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
          {ligne.pretAProduire === 'Prêt à produire' && ligne.grammageSachet ? (
            <Btn
              kind="sec"
              col={75}
              qui={['LUMECAV', 'Karol']}
              onClick={() => navigate(`/etiquettes/${ligneId}?batch=${encodeURIComponent(ligne.batch ?? '')}`)}
            >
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
              <Texte type="number" value={local} min={0} max={sa.length} onChange={(e) => setLocal(Number(e.target.value))} style={{ maxWidth: 80 }} />
            ) : (
              <b>{rep.local ?? proposee.local}</b>
            )}{' '}
            sachet(s) <span className="small muted">(maximum {plafond} g)</span>
          </KvLigne>
          <KvLigne k="Pour le box">
            <b>{enEdition ? '' : (rep.box ?? proposee.box)}</b>
          </KvLigne>
          <KvLigne k="Emplacement au local">{ligne.emplacement ?? <span className="muted">à saisir sur la fiche de la variété</span>}</KvLigne>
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
            <Btn col={94} qui={['LUMECAV']} onClick={() => navigate(`/scan?batch=${encodeURIComponent(ligne.batch ?? '')}`)}>
              Scanner
            </Btn>
            {enEdition ? (
              <>
                <Btn
                  col={94}
                  qui={['LUMECAV', 'Lukasz']}
                  onClick={() => {
                    void repartition.mutateAsync({ ligneId, local }).catch((e: unknown) => erreur(e, 'Impossible'));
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
          Local {g(sommeLocal)} · box {g(sommeBox)}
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
              <td>{g(s.poids_g)}</td>
              <td>{s.lieu}</td>
              <td>{s.emplacement ?? ''}</td>
            </Tr>
          ))}
        </Table>
      </Block>
    </>
  );
}
