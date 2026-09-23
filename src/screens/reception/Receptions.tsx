import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Actions, Block, Btn, Check, EcranNonVisible, Empty, FileField, Hdr, Kv, KvLigne, Row, toast } from '@/components';
import type { ScreenProps } from '@/components';
import { PHOTOS_ETIQ } from '@/domain/constants';
import { ai } from '@/adapters';
import { useAcces } from '@/lib/acces';
import { BoutonNouvelleReception } from './BoutonNouvelleReception';
import {
  useAucuneCommande,
  useColisAbime,
  usePhotoEtiquette,
  usePhotosEch,
  useReception,
  useReceptions,
  useVideo,
} from '@/hooks/reception';
import type { Reception } from '@/hooks/reception';

/**
 * F. Réceptions. Port of `renderF` / `renderFiche`, mockup-v31-renders.js lines 325 to 369.
 *
 * `FicheColis` is exported so G (`ReceptionCommande.tsx`, the only route that can address a
 * single reception, `/receptions/:recId`) can render it for a reception that is not linked
 * to an order yet, exactly as the mockup's `renderF` dispatches to `renderFiche(r)` and
 * `renderG` shares the same reception object once it is linked.
 */

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export default function Receptions({ embedded }: ScreenProps) {
  const navigate = useNavigate();
  const { peutVoir } = useAcces();
  const { data } = useReceptions();

  if (!peutVoir('F')) {
    return (
      <>
        <EcranNonVisible nom="Réceptions" />
      </>
    );
  }

  const toutes = data ?? [];
  const aRelier = toutes.filter((x) => !x.reception.cmd_id && !x.reception.echantillons);

  return (
    <>
      {!embedded ? (
        <Hdr>
          <div>
            <h2>
              <span className="let">F &middot; </span>Réceptions
            </h2>
          </div>
          <div className="actions" style={{ margin: 0 }}>
            <BoutonNouvelleReception />
          </div>
        </Hdr>
      ) : null}

      <Block titre="À relier">
        {aRelier.length === 0 ? <Empty>Aucune réception à relier.</Empty> : null}
        {aRelier.map(({ reception: r, fournisseur: f }) => (
          <Row key={r.id} onClick={() => navigate(`/receptions/${r.id}`)}>
            <span className="rid">{r.id}</span>
            <span>{r.expediteur || <span className="muted">étiquette à photographier</span>}</span>
            <span>{f ? f.nom : r.photo_etiquette ? <span className="orange">inconnu</span> : ''}</span>
            <span className="muted">{fmtDate(r.date_reception)}</span>
            {r.colis_abime ? <span className="badge">Colis abîmé</span> : null}
          </Row>
        ))}
      </Block>

      <Block ro titre="Toutes les réceptions">
        {toutes.length === 0 ? <Empty>Aucune réception.</Empty> : null}
        {toutes.map(({ reception: r, fournisseur: f }) => (
          <Row key={r.id} onClick={() => navigate(`/receptions/${r.id}`)}>
            <span className="rid">{r.id}</span>
            <span>{r.expediteur || ''}</span>
            <span>{f ? f.nom : ''}</span>
            <span className="muted">{fmtDate(r.date_reception)}</span>
            {r.colis_abime ? <span className="badge">Colis abîmé</span> : null}
            <span className="cid">
              {r.cmd_id ? `reliée · ${r.cmd_id}` : r.echantillons ? 'Échantillons' : 'pas encore reliée'}
            </span>
          </Row>
        ))}
      </Block>
    </>
  );
}

/* ---------------------------------------------------------------------------
 * Fiche colis, one reception not yet linked. Steps 27, 28, 29, 30, 32, 33.
 * ------------------------------------------------------------------------- */

export function FicheColis({ recId, embedded }: { recId: string } & ScreenProps) {
  const navigate = useNavigate();
  const { peutModifier } = useAcces();
  const { data, isPending } = useReception(recId);
  const photoEtiquette = usePhotoEtiquette();
  const colisAbime = useColisAbime();
  const video = useVideo();
  const aucuneCommande = useAucuneCommande();
  const photosEch = usePhotosEch();
  const [pickerOuvert, setPickerOuvert] = useState(false);
  const [enregistrement, setEnregistrement] = useState(false);

  if (isPending || !data) return <p className="empty">Chargement...</p>;
  const r = data.reception;
  const f = data.fournisseur;
  const ro = !peutModifier('F') || (r.echantillons && !!r.photos_echantillons);
  const pretePourSuite = !!r.photo_etiquette && (!r.colis_abime || !!r.photo_carton) && !r.cmd_id && !r.echantillons;

  async function choisirEtiquette(cle: string) {
    setPickerOuvert(false);
    const lu = await ai.lireEtiquette(cle);
    if (!lu) return;
    try {
      await photoEtiquette.mutateAsync({
        receptionId: r.id,
        photo: lu.nom,
        lecture: lu.illisible ? 'illisible' : 'ok',
        expediteur: lu.exp ?? null,
        transporteur: lu.transp ?? null,
      });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Photo impossible');
    }
  }

  async function demarrerVideo() {
    setEnregistrement(true);
    try {
      await video.mutateAsync({ receptionId: r.id, demarrer: true });
    } catch (e) {
      setEnregistrement(false);
      toast(e instanceof Error ? e.message : 'Enregistrement impossible');
    }
  }

  async function arreterVideo() {
    try {
      await video.mutateAsync({ receptionId: r.id, demarrer: false });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Arrêt impossible');
    } finally {
      setEnregistrement(false);
    }
  }

  async function marquerAucuneCommande() {
    try {
      await aucuneCommande.mutateAsync({ receptionId: r.id });
      toast(r.id + ' : Échantillons');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Impossible');
    }
  }

  return (
    <>
      {!embedded ? (
        <Hdr>
          <div>
            <h2>
              <span className="let">F &middot; </span>Réception <b>{r.id}</b>{' '}
              {r.echantillons ? <span className="pill">Échantillons</span> : null}
              {r.cmd_id ? <span className="pill st">{r.cmd_id}</span> : null}
            </h2>
          </div>
          <div className="actions" style={{ margin: 0 }}>
            <Btn kind="sec" onClick={() => navigate('/receptions')}>
              Retour à la liste
            </Btn>
          </div>
        </Hdr>
      ) : null}

      {/* colonne 27 */}
      <Block ro={ro} titre="Photo étiquette d'expédition">
        {/* Mockup camera() with reprendre 'Reprendre la photo' (W6-14): once a photo is
            taken, a sec button reopens the same picker. */}
        <div className="up">
          {r.photo_etiquette ? (
            <>
              <span className="file">{r.photo_etiquette}</span>{' '}
              <Btn
                kind="sec"
                col={27}
                qui={['LUMECAV']}
                actif={!r.cmd_id && !r.echantillons}
                onClick={() => setPickerOuvert((v) => !v)}
              >
                Reprendre la photo
              </Btn>
            </>
          ) : (
            <Btn
              col={27}
              qui={['LUMECAV']}
              actif={!r.cmd_id && !r.echantillons}
              raison="Actif tant que la réception n'est pas reliée"
              onClick={() => setPickerOuvert((v) => !v)}
            >
              Prendre la Photo étiquette d&apos;expédition
            </Btn>
          )}
          {pickerOuvert ? (
            <div className="picker">
              {Object.entries(PHOTOS_ETIQ).map(([cle, photo]) => (
                <button key={cle} type="button" className="pf" onClick={() => void choisirEtiquette(cle)}>
                  {photo.nom}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {r.photo_etiquette ? (
          <Kv>
            <KvLigne k="Expéditeur">
              {r.lecture === 'illisible' ? (
                <span className="orange">étiquette illisible</span>
              ) : (
                <b>{r.expediteur}</b>
              )}
            </KvLigne>
            <KvLigne k="Transporteur">{r.transporteur || ''}</KvLigne>
            <KvLigne k="Fournisseur">
              {f ? <b>{f.nom}</b> : <span className="orange">fournisseur inconnu</span>}
            </KvLigne>
          </Kv>
        ) : null}
      </Block>

      {/* colonne 28 */}
      <Block ro={ro} titre="Colis abîmé">
        <Check
          label="Colis abîmé"
          checked={r.colis_abime}
          disabled={ro || !!r.cmd_id || r.echantillons}
          onChange={(e) =>
            void colisAbime
              .mutateAsync({ receptionId: r.id, abime: e.target.checked, photoCarton: null })
              .catch((err: unknown) => toast(err instanceof Error ? err.message : 'Impossible'))
          }
        />
        {r.colis_abime ? (
          <div style={{ marginTop: 6 }}>
            <FileField
              entity="reception"
              id={r.id}
              field="photo_carton"
              value={r.photo_carton}
              disabled={ro || !!r.cmd_id || r.echantillons}
              label="Prendre la photo du carton"
              onChange={(chemin) =>
                void colisAbime
                  .mutateAsync({ receptionId: r.id, abime: true, photoCarton: chemin })
                  .catch((err: unknown) => toast(err instanceof Error ? err.message : 'Impossible'))
              }
            />
          </div>
        ) : null}
      </Block>

      {/* colonne 33 : vidéo d'ouverture, avant de relier ou de marquer Échantillons */}
      {!r.cmd_id && r.photo_etiquette ? (
        <Block ro={!(!ro && !r.video)} titre="Vidéo d'ouverture">
          {r.video ? (
            <VideoFichier video={r.video} />
          ) : enregistrement || r.enregistrement ? (
            <>
              <span className="rec-video">&#9679; Enregistrement en cours</span>
              <Actions>
                <Btn col={33} qui={['LUMECAV']} onClick={() => void arreterVideo()}>
                  Arrêter la Vidéo
                </Btn>
              </Actions>
            </>
          ) : (
            <>
              <Actions>
                <Btn col={33} qui={['LUMECAV']} onClick={() => void demarrerVideo()}>
                  Enregistrer la Vidéo
                </Btn>
              </Actions>
              <AideVideo />
            </>
          )}
        </Block>
      ) : null}

      {/* colonnes 30, 32 */}
      {!r.cmd_id ? (
        <Block ro={ro} titre="Commande">
          {r.echantillons ? (
            <Kv>
              <KvLigne k="Photos échantillons">
                <FileField
                  entity="reception"
                  id={r.id}
                  field="photos_echantillons"
                  value={r.photos_echantillons}
                  label="Prendre les Photos échantillons"
                  onChange={(chemin) => {
                    if (!chemin) return;
                    photosEch
                      .mutateAsync({ receptionId: r.id, photo: chemin })
                      .then(() => toast('Échantillons : tâche dans le Mon poste de Lukasz'))
                      .catch((err: unknown) => toast(err instanceof Error ? err.message : 'Impossible'));
                  }}
                />
              </KvLigne>
            </Kv>
          ) : (
            <Actions>
              <Btn
                col={30}
                qui={['LUMECAV']}
                actif={pretePourSuite && !!r.video}
                raison={
                  !r.video
                    ? "Vidéo d'ouverture d'abord"
                    : r.photo_etiquette
                      ? 'Photo du carton obligatoire'
                      : "Photo étiquette d'expédition obligatoire"
                }
                onClick={() => navigate(`/commandes-attendues?relier=${r.id}`)}
              >
                Relier à une commande
              </Btn>
              <Btn
                kind="sec"
                col={32}
                qui={['LUMECAV']}
                actif={pretePourSuite && !!r.video}
                raison={
                  !r.video
                    ? "Vidéo d'ouverture d'abord"
                    : r.photo_etiquette
                      ? 'Photo du carton obligatoire'
                      : "Photo étiquette d'expédition obligatoire"
                }
                onClick={() => void marquerAucuneCommande()}
              >
                Aucune commande
              </Btn>
            </Actions>
          )}
        </Block>
      ) : (
        <div className="small">
          <a
            style={{ cursor: 'pointer', textDecoration: 'underline' }}
            onClick={() => navigate(`/receptions/${r.id}`)}
          >
            G &middot; Réception de commande
          </a>
        </div>
      )}
    </>
  );
}

export type { Reception };

/* Mockup `renderGVideo` (renders 372-380) is one block that F's fiche colis and G both
 * render; these are the two pieces of it both screens share. */

/** The stored video with its `lire` op, which the mockup only simulates. */
export function VideoFichier({ video }: { video: string }) {
  return (
    <span className="file">
      {video}{' '}
      <button type="button" className="op" onClick={() => toast('Lecture de la vidéo : simulation')}>
        lire
      </button>
    </span>
  );
}

/** The paragraph under "Enregistrer la Vidéo". */
export function AideVideo() {
  return (
    <p className="small muted" style={{ margin: '8px 0 0' }}>
      Ouvre le colis en filmant, avant de le relier à une commande : c&apos;est le contenu qui dit de quelle commande
      il s&apos;agit.
    </p>
  );
}
