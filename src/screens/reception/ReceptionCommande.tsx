import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Actions, Block, Btn, EcranNonVisible, Empty, EnAttenteDeLukasz, FileField, Hdr, Kv, KvLigne, Row, TitreEcran, toast } from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import {
  useGAnalyse,
  useGAnalyseFichier,
  useGEch,
  useGEchNombre,
  useGEchPhoto,
  useGPresence,
  useLigneControle,
  useReception,
  useReceptionDeCommande,
  useReceptionsLiees,
  useVideo,
} from '@/hooks/reception';
import type { Ligne, Reception } from '@/hooks/reception';
import { etapeH, sachetsTxt } from '@/domain/verdict';
import type { LigneEtape } from '@/domain/verdict';
import { analyseFaite, colisAttendu, comparerLignesG, echOK } from './regles';
import { AideVideo, FicheColis, VideoFichier } from './Receptions';

/**
 * G. Réception de commande. Port of `renderGVideo` / `renderGEch` / `renderGLigne` /
 * `renderG`, mockup-v31-renders.js lines 371 to 437.
 *
 * `/receptions/:recId` is the only routed path that addresses one reception, so this
 * module also renders the F fiche colis for a reception not linked to an order yet
 * (`FicheColis`, imported from `./Receptions`), exactly as the mockup's `A.fOuvrir`
 * dispatches to F or G on the same reception depending on `r.cmdId`.
 */

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function kg(x: number | null): string {
  if (x === null) return '';
  return x.toLocaleString('fr-FR') + ' kg';
}

export default function ReceptionCommande({ embedded }: ScreenProps) {
  const { recId } = useParams<{ recId: string }>();
  const { peutVoir } = useAcces();
  const { data: liees } = useReceptionsLiees();

  if (!peutVoir('G')) {
    return (
      <>
        <EcranNonVisible nom="Réception de commande" />
      </>
    );
  }

  if (!recId) return <IndexRelie embedded={embedded} liste={liees ?? []} />;
  return <ReceptionOuverte recId={recId} embedded={embedded} />;
}

function IndexRelie({ embedded, liste }: ScreenProps & { liste: { reception: Reception }[] }) {
  const navigate = useNavigate();
  return (
    <>
      <TitreEcran lettre="G" embedded={embedded} />
      {liste.length === 0 ? <Empty>Aucune réception reliée.</Empty> : null}
      {liste.map(({ reception: r }) => (
        <Row key={r.id} onClick={() => navigate(`/receptions/${r.id}`)}>
          <span className="rid">{r.id}</span>
          <span className="muted">{fmtDate(r.date_reception)}</span>
          <span className="cid">{r.cmd_id ?? ''}</span>
        </Row>
      ))}
    </>
  );
}

function ReceptionOuverte({ recId, embedded }: { recId: string } & ScreenProps) {
  const navigate = useNavigate();
  const { peutModifier } = useAcces();
  const { data, isPending } = useReceptionDeCommande(recId);

  if (isPending) return <p className="empty">Chargement...</p>;
  if (!data) return <FicheColis recId={recId} embedded={embedded} />;

  const { reception: r, commande: c, fournisseur: f, lignes } = data;
  const peut = peutModifier('G');
  const enCours = c.statut === 'Réception en cours';
  const lignesTriees = [...lignes].sort(comparerLignesG);

  return (
    <>
      {!embedded ? (
        <Hdr>
          <div>
            <h2>
              <span className="let">G &middot; </span>Réception de commande <b>{r.id}</b>
            </h2>
          </div>
          <div className="actions" style={{ margin: 0 }}>
            <Btn kind="sec" onClick={() => navigate('/receptions')}>
              Retour à la liste
            </Btn>
          </div>
        </Hdr>
      ) : null}

      {/* colonne 33 */}
      <Video r={r} peut={peut} enCours={enCours} />

      {/* colonne 37, avant les produits */}
      {r.video ? <Echantillons r={r} peut={peut} /> : null}

      {/* colonnes 34 à 39 */}
      <Block ro={!peut} titre="Produits">
        {r.video && echOK(r) ? (
          lignesTriees.map((l) => (
            <LigneG key={l.id} l={l} recId={r.id} peut={peut} onControler={() => navigate(`/controle/${l.id}`)} />
          ))
        ) : null}
      </Block>

      <Block ro>
        <Kv>
          <KvLigne k="N° commande">
            <b>{c.id}</b> <span className="pill st">{c.statut}</span>
          </KvLigne>
          <KvLigne k="Fournisseur">
            <b>{f?.nom ?? c.fournisseur_lu ?? ''}</b>
          </KvLigne>
          <KvLigne k="Date réception">{fmtDate(r.date_reception)}</KvLigne>
          <KvLigne k="Transporteur">{r.transporteur || ''}</KvLigne>
          <KvLigne k="Colis abîmé">
            {r.colis_abime ? (
              <>
                <span className="badge">oui</span>{' '}
                {r.photo_carton ? <span className="file">{r.photo_carton.split('/').pop()}</span> : null}
              </>
            ) : (
              'non'
            )}
          </KvLigne>
          <KvLigne k="Photo étiquette d'expédition">
            <span className="file">{r.photo_etiquette?.split('/').pop() ?? ''}</span>
          </KvLigne>
        </Kv>
      </Block>
    </>
  );
}

/*
 * Screen U's `renderEtapeU` (mockup lines 2650 to 2655) shows one of G's three blocks per
 * step: `renderGVideo`, `renderGEch` or one `renderGLigne`. These wrappers take ids, read
 * the row with the hooks F and H already use, and render the very components G stacks
 * below, so there is one implementation of each block.
 */

/** Step 33, mockup line 2650. The parcel is filmed before it is linked, hence F's right
 *  counts as well as G's, and "en cours" holds while there is no order yet. */
export function BlocVideo({ recId, statutCommande }: { recId: string; statutCommande?: string }) {
  const { peutModifier } = useAcces();
  const { data } = useReception(recId);
  if (!data) return null;
  const r = data.reception;
  return (
    <Video
      r={r}
      peut={peutModifier('G') || peutModifier('F')}
      enCours={!r.cmd_id || statutCommande === 'Réception en cours'}
    />
  );
}

/** Step 37, mockup line 2651: the samples question once the video exists. */
export function BlocEchantillons({ recId }: { recId: string }) {
  const { peutModifier } = useAcces();
  const { data } = useReception(recId);
  if (!data) return null;
  const r = data.reception;
  return r.video ? (
    <Echantillons r={r} peut={peutModifier('G')} />
  ) : (
    <Block ro>
      <Empty>Après la vidéo.</Empty>
    </Block>
  );
}

/** Steps 35 and 38, mockup line 2655: one product line, in its own block. */
export function BlocLigneG({ ligneId, recId }: { ligneId: string; recId?: string }) {
  const navigate = useNavigate();
  const { peutModifier } = useAcces();
  const { data } = useLigneControle(ligneId);
  if (!data) return null;
  const peut = peutModifier('G');
  const l = data.ligne;
  return (
    <Block ro={!peut}>
      <LigneG
        l={l}
        recId={recId ?? data.reception?.id ?? ''}
        peut={peut}
        onControler={() => navigate(`/controle/${l.id}`)}
      />
    </Block>
  );
}

function Video({ r, peut, enCours }: { r: Reception; peut: boolean; enCours: boolean }) {
  const video = useVideo();
  const [enregistrement, setEnregistrement] = useState(false);

  async function demarrer() {
    setEnregistrement(true);
    try {
      await video.mutateAsync({ receptionId: r.id, demarrer: true });
    } catch (e) {
      setEnregistrement(false);
      toast(e instanceof Error ? e.message : 'Enregistrement impossible');
    }
  }

  async function arreter() {
    try {
      await video.mutateAsync({ receptionId: r.id, demarrer: false });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Arrêt impossible');
    } finally {
      setEnregistrement(false);
    }
  }

  return (
    <Block ro={!(peut && enCours) || !!r.video} titre="Vidéo d'ouverture">
      {r.video ? (
        <VideoFichier video={r.video} />
      ) : enregistrement || r.enregistrement ? (
        <>
          <span className="rec-video">&#9679; Enregistrement en cours</span>
          <Actions>
            <Btn col={33} qui={['LUMECAV']} onClick={() => void arreter()}>
              Arrêter la Vidéo
            </Btn>
          </Actions>
        </>
      ) : (
        <>
          <Actions>
            <Btn
              col={33}
              qui={['LUMECAV']}
              actif={enCours}
              raison="Actif tant que Statut commande = Réception en cours"
              onClick={() => void demarrer()}
            >
              Enregistrer la Vidéo
            </Btn>
          </Actions>
          <AideVideo />
        </>
      )}
    </Block>
  );
}

function Echantillons({ r, peut }: { r: Reception; peut: boolean }) {
  const gEch = useGEch();
  const gEchNombre = useGEchNombre();
  const gEchPhoto = useGEchPhoto();
  const e = r.ech_colis as { oui?: boolean; nombre?: number | string | null; photo?: string | null } | null;
  const lum = peut;

  return (
    <Block ro={echOK(r)} titre="Échantillons dans le colis ?">
      <span className={!e && lum ? 'seg next' : 'seg'}>
        <button
          type="button"
          className={e?.oui ? 'on' : ''}
          disabled={!lum}
          onClick={() => void gEch.mutateAsync({ receptionId: r.id, oui: true })}
        >
          oui
        </button>
        <button
          type="button"
          className={e && !e.oui ? 'on' : ''}
          disabled={!lum}
          onClick={() => void gEch.mutateAsync({ receptionId: r.id, oui: false })}
        >
          non
        </button>
      </span>
      {e?.oui ? (
        <div className="form" style={{ marginTop: 10 }}>
          <label htmlFor="echNb">Nombre d&apos;échantillons</label>
          <input
            id="echNb"
            type="number"
            className={Number(e.nombre) > 0 ? '' : 'next'}
            defaultValue={e.nombre ?? ''}
            disabled={!lum}
            style={{ maxWidth: 120 }}
            onBlur={(ev) => {
              const v = Number(ev.target.value);
              if (v > 0) void gEchNombre.mutateAsync({ receptionId: r.id, nombre: v });
            }}
          />
          <label>Photos échantillons</label>
          <div>
            <EnAttenteDeLukasz code="LU-20" />
            {Number(e.nombre) > 0 ? (
              <FileField
                entity="reception"
                id={r.id}
                field="ech_colis_photo"
                value={e.photo ?? null}
                disabled={!lum || !!e.photo}
                label="Prendre les Photos échantillons"
                onChange={(chemin) => {
                  if (!chemin) return;
                  gEchPhoto
                    .mutateAsync({ receptionId: r.id, photo: chemin })
                    .then(() => toast('Échantillons : tâche dans le Mon poste de Lukasz'))
                    .catch((err: unknown) => toast(err instanceof Error ? err.message : 'Impossible'));
                }}
              />
            ) : (
              <span className="muted small">après le nombre</span>
            )}
          </div>
        </div>
      ) : null}
    </Block>
  );
}

function grammageTxt(g: number): string {
  return g >= 1000 ? (g / 1000).toLocaleString('fr-FR') + ' kg' : g + ' g';
}

function LigneG({
  l,
  recId,
  peut,
  onControler,
}: {
  l: Ligne;
  recId: string;
  peut: boolean;
  onControler: () => void;
}) {
  const navigate = useNavigate();
  const gPresence = useGPresence();
  const gAnalyse = useGAnalyse();
  const gAnalyseFichier = useGAnalyseFichier();
  const nouveau = l.nouveau === 'oui';
  const clos = !!l.pret_a_produire;
  const presOk = peut && !clos;
  const anaOk = peut && !clos && l.presence === 'présent';
  // `checklist` and `caracteristiques` come back as the generated `Json` type; `etapeH`
  // only reads them for emptiness, which is what `LigneEtape` describes.
  const etape = etapeH(l as unknown as LigneEtape);

  return (
    <div className={clos ? 'gline grey' : 'gline'}>
      <div className="gh">
        {nouveau ? <span className="tagnew">Nouveau produit</span> : null}
        <b>{l.ref_fournisseur}</b>
        {!nouveau ? (
          <>
            {' '}
            &middot; Réf. CBDOO <b>{l.ref_cbdoo ?? ''}</b>
          </>
        ) : null}
        <span>
          <b>{kg(l.quantite_kg)}</b>
        </span>
        <span>
          Batch <b>{l.batch ?? ''}</b>
        </span>
        {l.pret_a_produire ? (
          <span
            className={
              'pill ' + (l.pret_a_produire === 'Prêt à produire' ? 'ok' : l.pret_a_produire === 'Litige' ? 'ecart' : '')
            }
          >
            {l.pret_a_produire}
          </span>
        ) : null}
      </div>
      {colisAttendu(l) ? <div className="orange">colis attendu</div> : null}
      {/* Mockup line 2006 has five parts on this line: the grammage, the bag count, the
          "nom proposé le" suffix, and then either the "étiquettes imprimées" pill with its
          two variants or the "Imprimer les étiquettes" button. Three were missing (wave 4
          G1). */}
      {l.pret_a_produire === 'Prêt à produire' ? (
        <div className="small">
          Grammage sachet <b>{l.grammage_sachet ? grammageTxt(l.grammage_sachet) : ''}</b> &middot;{' '}
          {sachetsTxt(l.quantite_recue_kg, l.grammage_sachet)}
          {l.nom_propose_date ? ` · nom proposé le ${fmtDate(l.nom_propose_date)}` : ''}{' '}
          {l.etiquettes_imprimees ? (
            <span className="pill">
              étiquettes imprimées
              {l.etiquettes_sans_ref ? (l.etiquettes_recoller ? ', à recoller' : ', en attente de la Réf. CBDOO') : ''}
            </span>
          ) : (
            <Btn col={l.nouveau === 'oui' ? 69 : 50} qui={['LUMECAV']} onClick={() => navigate(`/etiquettes/${l.id}?reception=${encodeURIComponent(recId)}`)}>
              Imprimer les étiquettes
            </Btn>
          )}
        </div>
      ) : null}
      {l.pret_a_produire === 'Litige' ? (
        <div className="small ecart">Litige : {(l.motifs ?? []).join(', ')}</div>
      ) : null}
      {l.pret_a_produire === 'Problème fournisseur' ? (
        <div className="small ecart">Problème fournisseur, en attente de la décision de Lukasz</div>
      ) : null}
      {l.pret_a_produire === 'Retour fournisseur' ? (
        <div className="small muted">Retour fournisseur, ligne close</div>
      ) : null}
      {/* Mockup line 2009. */}
      {!l.pret_a_produire && l.presence === 'présent' && etape !== 1 ? (
        <div className="small muted">contrôle en cours, étape {etape === 'O' ? 'nom' : etape}</div>
      ) : null}
      <div className="row">
        {/* colonne 35 */}
        <div>
          <span className="k">Présent / absent</span>
          <span className={presOk && !l.presence ? 'seg next' : 'seg'}>
            <button
              type="button"
              className={l.presence === 'présent' ? 'on' : ''}
              disabled={!presOk}
              onClick={() => void gPresence.mutateAsync({ ligneId: l.id, valeur: 'présent' })}
            >
              présent
            </button>
            <button
              type="button"
              className={l.presence === 'absent' ? 'on warn' : ''}
              disabled={!presOk}
              onClick={() => void gPresence.mutateAsync({ ligneId: l.id, valeur: 'absent' })}
            >
              absent
            </button>
          </span>
        </div>
        {/* colonne 38 */}
        <div>
          <span className="k">Analyse Fournisseur OK ?</span>
          <span className={anaOk && !l.analyse ? 'seg next' : 'seg'}>
            <button
              type="button"
              className={l.analyse === 'Reçue OK' ? 'on' : ''}
              disabled={!anaOk}
              onClick={() => void gAnalyse.mutateAsync({ ligneId: l.id, valeur: 'Reçue OK' })}
            >
              Reçue OK
            </button>
            <button
              type="button"
              className={l.analyse === 'Manquante' ? 'on warn' : ''}
              disabled={!anaOk}
              onClick={() => void gAnalyse.mutateAsync({ ligneId: l.id, valeur: 'Manquante' })}
            >
              Manquante
            </button>
          </span>
        </div>
        {/* colonne 39 */}
        <div>
          <span className="k">Analyse</span>
          <FileField
            entity="ligne"
            id={l.id}
            field="analyse_fichier"
            value={l.analyse_fichier}
            disabled={l.analyse !== 'Reçue OK' || clos}
            raison="Actif si Analyse Fournisseur OK ? = Reçue OK"
            label="Uploader l'analyse"
            reprendre="Remplacer"
            reprendreCol={39}
            reprendreQui={['LUMECAV', 'Karol']}
            onChange={(chemin) => {
              if (!chemin) return;
              void gAnalyseFichier.mutateAsync({ ligneId: l.id, fichier: chemin });
            }}
          />
        </div>
        {/* colonne 34 */}
        <div>
          <span className="k">Contrôle</span>
          <Btn
            col={34}
            qui={['LUMECAV']}
            actif={l.presence === 'présent' && !clos && analyseFaite(l)}
            raison={l.presence !== 'présent' ? 'Actif seulement si présent' : "Analyse fournisseur d'abord"}
            onClick={onControler}
          >
            Contrôler
          </Btn>
        </div>
      </div>
    </div>
  );
}
