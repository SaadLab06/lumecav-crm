import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Actions,
  Block,
  Btn,
  EcranNonVisible,
  Empty,
  EtiquetteZebra,
  Hdr,
  Kv,
  KvLigne,
  NoteImprimante,
  Table,
  Tr,
  toast,
  useImpression,
} from '@/components';
import type { ScreenProps } from '@/components';
import { grammageTxt, repartitionSachets, sachetsTxt } from '@/domain/verdict';
import { useAcces } from '@/lib/acces';
import { codeEtiquette } from '@/lib/etiquette';
import {
  lireSachetsLigne,
  useEtiquettes,
  useJAttendreNom,
  useJEtiquettesCollees,
  useJImprimer,
  useJReimprimer,
} from '@/hooks/reception';
import type { LigneEtiquette, Sachet } from '@/hooks/reception';

/**
 * J. Étiquettes. Port of `renderJ` / `etiquette()`, mockup-v31-renders.js lines 567 to 602.
 *
 * Wave 14 (P0-3): the labels really print. Every print button runs its RPC first, then reads
 * the bags back and prints one Zebra label per bag (EtiquetteZebra, 98 x 150 mm, in n
 * order) through the shared in-page print (Impression.tsx). The QR holds the bag ID alone,
 * the S- number j_imprimer gave it (0738), like the J0 labels. "Relancer l'impression"
 * prints the same labels again with no RPC, for a cancelled dialog or a jammed roll: it
 * spends no reprint and writes nothing.
 */

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function poidsTxt(g: number): string {
  return g >= 1000 ? (g / 1000).toLocaleString('fr-FR') + ' kg' : g + ' g';
}

function EtiquetteApercu({ refCbdoo, batch, poids }: { refCbdoo: string | null; batch: string | null; poids: number }) {
  const sansRef = !refCbdoo;
  return (
    <div className="etq">
      <div className={sansRef ? 'muted' : undefined}>{sansRef ? 'Réf. CBDOO à venir' : refCbdoo}</div>
      <div>
        Batch <b>{batch ?? ''}</b>
      </div>
      <div>{poidsTxt(poids)}</div>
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
        <CarteEtiquette
          key={x.ligne.id}
          x={x}
          // Lukasz, 2026-10-21: "I clicked here and nothing happen for next step". Spec: once
          // every bag is labelled "le Parcours passe alors au produit suivant, ou à la fin".
          // Opened alone for one line, back into its order's Parcours, which lands on the
          // person's next yellow step; embedded, U moves on by itself. Opened from a batch or
          // a reception, its own back button stays the way out.
          apresCollees={!embedded && ligneId && !retourL && !retourG ? () => navigate('/parcours/' + x.commande.id) : undefined}
        />
      ))}
    </>
  );
}

/** One Zebra label per bag, in n order: what every print button of this screen sends. */
function Etiquettes98x150({ sachets }: { sachets: readonly Sachet[] }) {
  return (
    <>
      {[...sachets]
        .sort((a, b) => (a.n ?? 0) - (b.n ?? 0))
        .map((s) => (
          <EtiquetteZebra key={s.id} sachet={s} />
        ))}
    </>
  );
}

function CarteEtiquette({ x, apresCollees }: { x: LigneEtiquette; apresCollees?: () => void }) {
  const { ligne: l, commande: c, sachets } = x;
  const imprimer = useJImprimer();
  const collees = useJEtiquettesCollees();
  const attendreNom = useJAttendreNom();
  const reimprimer = useJReimprimer();
  const impression = useImpression();

  const split = repartitionSachets(l.quantite_recue_kg, l.grammage_sachet);
  // 0749: any line without a Réf. CBDOO, new or not (a "non" line can lack one too).
  const sansRef = !l.ref_cbdoo;
  const occupe = imprimer.isPending || reimprimer.isPending || impression.enCours;

  /** Reads the line's bags back and prints their labels; no RPC. Called inside `tenir`. */
  async function imprimerSachets() {
    const lus = await lireSachetsLigne(l.id);
    if (!lus.length) throw new Error('Aucun sachet à imprimer');
    await impression.imprimer(<Etiquettes98x150 sachets={lus} />, 'etiquette');
    return lus.length;
  }

  // Every sequence below runs inside `impression.tenir`, the RPC included: the buttons stay
  // grey from the click to the end of the print, and a second click in between does nothing.
  // The toasts say "envoyée": the browser never tells whether the dialog was cancelled.

  // Col 50 / 69: the bags are created, then their labels printed.
  async function imprimerAction() {
    await impression.tenir(async () => {
      try {
        await imprimer.mutateAsync({ ligneId: l.id });
        const n = await imprimerSachets();
        toast(`Impression envoyée : ${n} étiquettes${sansRef ? ', sans Réf. CBDOO' : ''}. Rien n'est sorti ? « Relancer l'impression ».`);
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Impossible');
      }
    });
  }

  // Col 75: the same bags reprinted with the Réf. CBDOO, same QR codes.
  async function reimprimerLigne() {
    await impression.tenir(async () => {
      try {
        await reimprimer.mutateAsync({ ligneId: l.id });
        const n = await imprimerSachets();
        toast(`Impression envoyée : ${n} étiquettes avec la Réf. CBDOO. Rien n'est sorti ? « Relancer l'impression ».`);
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Impossible');
      }
    });
  }

  // Col 50: one damaged label, same bag, same QR code.
  async function reimprimerSachet(s: Sachet) {
    await impression.tenir(async () => {
      try {
        await reimprimer.mutateAsync({ sachetId: s.id });
        // Read back: a name given since the screen loaded is on the bag (0751), not on `s`.
        const frais = (await lireSachetsLigne(l.id)).find((x) => x.id === s.id) ?? s;
        await impression.imprimer(<EtiquetteZebra sachet={frais} />, 'etiquette');
        toast(`Étiquette ${s.id} envoyée à l'impression`);
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Impossible');
      }
    });
  }

  // No RPC: the print dialog was cancelled or the roll jammed.
  async function relancer() {
    await impression.tenir(async () => {
      try {
        await imprimerSachets();
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Impossible');
      }
    });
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
          <EtiquetteApercu refCbdoo={sansRef ? null : l.ref_cbdoo} batch={l.batch} poids={l.grammage_sachet ?? 0} />
          {split.reste ? (
            <EtiquetteApercu refCbdoo={sansRef ? null : l.ref_cbdoo} batch={l.batch} poids={split.reste} />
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
            <Btn
              col={69}
              qui={['LUMECAV']}
              kind={l.attend_nom ? 'sec' : undefined}
              actif={!occupe}
              raison="Impression en cours"
              onClick={() => void imprimerAction()}
            >
              Imprimer sans nom
            </Btn>
          </Actions>
          <NoteImprimante />
        </>
      ) : !l.etiquettes_imprimees ? (
        <>
          <Actions>
            <Btn
              col={l.nouveau === 'oui' ? 69 : 50}
              qui={['LUMECAV']}
              actif={!occupe}
              raison="Impression en cours"
              onClick={() => void imprimerAction()}
            >
              Imprimer
            </Btn>
          </Actions>
          <NoteImprimante />
        </>
      ) : (
        <>
          <div className="small" style={{ marginTop: 8 }}>
            Imprimées le {fmtDate(l.etiquettes_imprimees)}
            {l.etiquettes_sans_ref
              ? l.etiquettes_recoller
                ? ' · réimprimées avec la Réf. CBDOO, étiquettes à recoller'
                : sansRef
                  ? ' · sans Réf. CBDOO, Batch mis de côté dans un carton'
                  : // 0751, 0753: name or batch corrected after printing; "Imprimer" below prints it.
                    ` · à réimprimer : ${l.ref_cbdoo} · Batch ${l.batch ?? ''}`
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
                    void collees.mutateAsync({ ligneId: l.id }).then(() => { toast('Étiquetage confirmé'); apresCollees?.(); })
                      .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'))
                  }
                >
                  Tous les sachets sont étiquetés
                </Btn>
                {sachets.length ? (
                  <Btn kind="sec" qui={['LUMECAV']} actif={!occupe} raison="Impression en cours" onClick={() => void relancer()}>
                    Relancer l&apos;impression
                  </Btn>
                ) : null}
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
                actif={!sansRef && !l.etiquettes_recoller && !occupe}
                raison={
                  l.etiquettes_recoller ? 'Rien à réimprimer' : sansRef ? 'Actif seulement à Nom validé' : 'Impression en cours'
                }
                onClick={() => void reimprimerLigne()}
              >
                Imprimer
              </Btn>
              {/* Col 75 is spent once: while its labels are not re-stuck yet, a cancelled dialog
                  is printed again from here, with no RPC (the button above is grey by then). */}
              {l.sachets_etiquetes && l.etiquettes_recoller && !l.etiquettes_recollees && sachets.length ? (
                <Btn kind="sec" qui={['LUMECAV']} actif={!occupe} raison="Impression en cours" onClick={() => void relancer()}>
                  Relancer l&apos;impression
                </Btn>
              ) : null}
            </Actions>
          ) : null}
          <TableauSachets sachets={sachets} occupe={occupe} onReimprimer={(s) => void reimprimerSachet(s)} />
        </>
      )}

    </Block>
  );
}

function TableauSachets({ sachets, occupe, onReimprimer }: { sachets: Sachet[]; occupe: boolean; onReimprimer: (s: Sachet) => void }) {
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
          {/* What the printed QR holds: the bag's code (0747), its ID before it has one. */}
          <td className="small muted">
            {codeEtiquette(s)} <span className="muted">({s.id})</span>
          </td>
          <td>{s.lieu}</td>
          <td>
            {peut ? (
              <Btn kind="sec" col={50} qui={['LUMECAV']} actif={!occupe} raison="Impression en cours" onClick={() => onReimprimer(s)}>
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
