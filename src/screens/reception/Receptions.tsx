import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Actions, Block, Btn, Check, ChoixMedia, EcranNonVisible, Empty, FileField, Hdr, Kv, KvLigne, Row, toast } from '@/components';
import type { ScreenProps } from '@/components';
import { PHOTOS_ETIQ } from '@/domain/constants';
import { transporteurAffiche } from '@/domain/delais';
import { ai } from '@/adapters';
import { MESSAGE_TROP_GROS, mimeDocument, tailleLectureOk } from '@/adapters/ai';
import type { PhotoEtiquetteSimulee } from '@/domain/constants';
import { useAcces } from '@/lib/acces';
import { useEtiquetteLue } from '@/hooks/lecture';
import { BoutonNouvelleReception } from './BoutonNouvelleReception';
import {
  useAucuneCommande,
  useColisAbime,
  usePhotoEtiquette,
  usePhotosEch,
  useReception,
  useReceptions,
} from '@/hooks/reception';
import type { Reception } from '@/hooks/reception';
import { useRetourClient, useRetoursAttendus, useStock } from '@/hooks/stock';
import { formeProduit } from '@/domain/stock';
import { SelectForme } from '../stock/Mouvements';
import { VideoOuverture } from './VideoOuverture';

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

      <RetourClient />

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
 * Retour client, stock pipeline v10 column 13 (mockup 06 `simRetour`, here a real button).
 * Jay's announcement only lists the order; receiving it writes one Retour row per resellable
 * product (source Réception), nothing for the others, and a task for Jay.
 * ------------------------------------------------------------------------- */

interface LigneRetourSaisie {
  ref: string;
  /** '' until chosen: the product's own forme. */
  forme: string;
  g: string;
  revendable: boolean;
}

const LIGNE_VIDE: LigneRetourSaisie = { ref: '', forme: '', g: '', revendable: true };

function RetourClient() {
  const { peutModifier } = useAcces();
  const attendus = useRetoursAttendus();
  const { data: stock } = useStock();
  const retour = useRetourClient();
  const [commande, setCommande] = useState('');
  const [lignes, setLignes] = useState<LigneRetourSaisie[]>([LIGNE_VIDE]);

  const annonces = attendus.data ?? [];
  if (!peutModifier('F') && !annonces.length) return null;

  function changer(i: number, patch: Partial<LigneRetourSaisie>) {
    setLignes((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  }

  async function receptionner() {
    const cmd = commande.trim();
    const saisies = lignes.map((l) => ({
      ref_cbdoo: l.ref,
      grammes: Number(l.g),
      revendable: l.revendable,
      forme: l.forme || (l.ref ? formeProduit(l.ref) : ''),
    }));
    if (!cmd) {
      toast('Numéro de commande obligatoire');
      return;
    }
    if (saisies.some((l) => !l.ref_cbdoo || !l.grammes || l.grammes <= 0)) {
      toast('Chaque produit : variété et grammes');
      return;
    }
    try {
      await retour.mutateAsync({ commande: cmd, lignes: saisies });
      const oui = saisies.filter((l) => l.revendable);
      toast(
        oui.length
          ? `Retour : ${oui.map((l) => `+ ${l.grammes} g ${l.ref_cbdoo}`).join(', ')}, source Réception, remis dans le sachet ouvert. Tâche Jay.`
          : 'Retour non revendable : aucune ligne, la vente reste. Tâche Jay.',
      );
      setCommande('');
      setLignes([LIGNE_VIDE]);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Retour impossible');
    }
  }

  return (
    <Block titre="Retour client">
      {annonces.length ? (
        <div className="small" style={{ marginBottom: 6 }}>
          Retours attendus (annoncés par Jay) :{' '}
          {annonces.map((a, i) => (
            <span key={a.commande}>
              {i ? ' · ' : ''}
              {peutModifier('F') ? (
                <a style={{ cursor: 'pointer', textDecoration: 'underline' }} onClick={() => setCommande(a.commande)}>
                  {a.commande}
                </a>
              ) : (
                a.commande
              )}
            </span>
          ))}
        </div>
      ) : (
        <p className="empty">Aucun retour annoncé.</p>
      )}
      {peutModifier('F') ? (
        <>
          <div className="actions" style={{ marginTop: 0 }}>
            <input
              type="text"
              list="retoursAttendus"
              placeholder="commande"
              style={{ maxWidth: 120 }}
              value={commande}
              onChange={(e) => setCommande(e.target.value)}
            />
            <datalist id="retoursAttendus">
              {annonces.map((a) => (
                <option key={a.commande} value={a.commande} />
              ))}
            </datalist>
          </div>
          {lignes.map((l, i) => (
            <div key={i} className="actions" style={{ marginTop: 4 }}>
              {/* A select of existing references, never free text: a typo would create a
                  phantom reference (review M6). */}
              <select value={l.ref} onChange={(e) => changer(i, { ref: e.target.value, forme: '' })}>
                <option value="">variété</option>
                {(stock ?? []).map((v) => (
                  <option key={v.ref} value={v.ref}>
                    {v.ref}
                  </option>
                ))}
              </select>
              {l.ref ? (
                <SelectForme refProduit={l.ref} valeur={l.forme || formeProduit(l.ref)} onChange={(f) => changer(i, { forme: f })} />
              ) : null}
              <input type="number" placeholder="g" style={{ maxWidth: 80 }} value={l.g} onChange={(e) => changer(i, { g: e.target.value })} />
              <select value={l.revendable ? 'oui' : 'non'} onChange={(e) => changer(i, { revendable: e.target.value === 'oui' })}>
                <option value="oui">revendable : oui</option>
                <option value="non">revendable : non</option>
              </select>
              {lignes.length > 1 ? (
                <Btn kind="sec" onClick={() => setLignes((ls) => ls.filter((_, j) => j !== i))}>
                  Retirer
                </Btn>
              ) : null}
            </div>
          ))}
          <Actions>
            <Btn kind="sec" onClick={() => setLignes((ls) => [...ls, LIGNE_VIDE])}>
              Ajouter un produit
            </Btn>
            <Btn col={13} qui={['LUMECAV']} actif={!retour.isPending} raison="Enregistrement en cours" onClick={() => void receptionner()}>
              Réceptionner le retour
            </Btn>
          </Actions>
          <div className="why">Revendable oui : ligne Retour. Non : rien, la vente reste. Dans les deux cas, tâche à Jay.</div>
        </>
      ) : null}
    </Block>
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
  const etiquetteLue = useEtiquetteLue();
  const colisAbime = useColisAbime();
  const aucuneCommande = useAucuneCommande();
  const photosEch = usePhotosEch();
  const [pickerOuvert, setPickerOuvert] = useState(false);
  // ai.reel: a real photo, reviewed, then read by the OCR and uploaded (VITE_AI_DRIVER=n8n).
  const [lectureEtiquette, setLectureEtiquette] = useState(false);
  // "Reprendre la photo" pressed: the capture and review flow is open again (wave 11).
  const [repriseEtiquette, setRepriseEtiquette] = useState(false);

  if (isPending || !data) return <p className="empty">Chargement...</p>;
  const r = data.reception;
  const f = data.fournisseur;
  const ro = !peutModifier('F') || (r.echantillons && !!r.photos_echantillons);
  const pretePourSuite = !!r.photo_etiquette && (!r.colis_abime || !!r.photo_carton) && !r.cmd_id && !r.echantillons;

  async function enregistrerEtiquette(lu: PhotoEtiquetteSimulee, photo: string) {
    await photoEtiquette.mutateAsync({
      receptionId: r.id,
      photo,
      lecture: lu.illisible ? 'illisible' : 'ok',
      expediteur: lu.exp ?? null,
      transporteur: lu.transp ?? null,
    });
  }

  async function choisirEtiquette(cle: string) {
    setPickerOuvert(false);
    const lu = await ai.lireEtiquette(cle);
    if (!lu) return;
    try {
      await enregistrerEtiquette(lu, lu.nom);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Photo impossible');
    }
  }

  /**
   * `ai.reel`, ChoixMedia's "Confirmer" once the photo has been taken (or imported) and
   * looked at: the OCR reads it, then it goes to storage under a unique name, then
   * f_photo_etiquette (useEtiquetteLue, src/hooks/lecture.ts). When the reading service fails
   * the driver throws, nothing is stored and nothing is recorded as illisible; a retake never
   * overwrites the current photo's bytes, even a second `image.jpg`; a refused RPC removes
   * the new object. Any failure throws, so ChoixMedia keeps the photo on screen with the
   * message and "Confirmer" sends it again without retaking it (the former "réessayer").
   */
  async function confirmerEtiquette(fichier: File) {
    if (!mimeDocument(fichier)) throw new Error('Format non pris en charge : JPEG, PNG ou WebP');
    if (!tailleLectureOk(fichier)) throw new Error(MESSAGE_TROP_GROS);
    setLectureEtiquette(true);
    try {
      await etiquetteLue.mutateAsync({ receptionId: r.id, fichier });
      setRepriseEtiquette(false);
    } finally {
      setLectureEtiquette(false);
    }
  }

  const etiquetteModifiable = !r.cmd_id && !r.echantillons && !ro;
  const ouvrirEtiquette = () => (ai.reel ? setRepriseEtiquette(true) : setPickerOuvert((v) => !v));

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
            taken, a sec button reopens the same picker. With a real reader (ai.reel) the
            "picker" is ChoixMedia since wave 11: live photo or import, review, Confirmer. */}
        <div className="up">
          {r.photo_etiquette ? (
            <>
              <span className="file">{r.photo_etiquette.split('/').pop()}</span>{' '}
              {ai.reel && repriseEtiquette ? null : (
                <Btn
                  kind="sec"
                  col={27}
                  qui={['LUMECAV']}
                  actif={etiquetteModifiable && !lectureEtiquette}
                  onClick={ouvrirEtiquette}
                >
                  Reprendre la photo
                </Btn>
              )}
            </>
          ) : ai.reel ? null : (
            <Btn
              col={27}
              qui={['LUMECAV']}
              actif={etiquetteModifiable && !lectureEtiquette}
              raison="Actif tant que la réception n'est pas reliée"
              onClick={ouvrirEtiquette}
            >
              Prendre la Photo étiquette d&apos;expédition
            </Btn>
          )}
          {ai.reel && (!r.photo_etiquette || repriseEtiquette) ? (
            <ChoixMedia
              cadre={false}
              accept="image/jpeg,image/png,image/webp"
              principal="photo"
              libellePhoto={r.photo_etiquette ? 'Reprendre la photo' : "Prendre la Photo étiquette d'expédition"}
              col={27}
              qui={['LUMECAV']}
              disabled={!etiquetteModifiable}
              raison="Actif tant que la réception n'est pas reliée"
              onAnnuler={r.photo_etiquette ? () => setRepriseEtiquette(false) : undefined}
              onConfirmer={confirmerEtiquette}
            />
          ) : null}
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
        {lectureEtiquette ? <p className="wait" style={{ marginTop: 10 }}>Lecture en cours...</p> : null}
        {r.photo_etiquette ? (
          <Kv>
            <KvLigne k="Expéditeur">
              {r.lecture === 'illisible' ? (
                <span className="orange">étiquette illisible</span>
              ) : (
                <b>{r.expediteur}</b>
              )}
            </KvLigne>
            <KvLigne k="Transporteur">{transporteurAffiche(r)}</KvLigne>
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
              accept="image/*"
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
        <VideoOuverture r={r} modifiable={!ro} raison="Pas les droits pour la vidéo d'ouverture" />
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
                  accept="image/*"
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
                // Same state and reason as "Relier à une commande": its phone line speaks for both.
                raisonTel={false}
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
 * render: `VideoOuverture`, with `VideoFichier` and `AideVideo`, in ./VideoOuverture.tsx. */
