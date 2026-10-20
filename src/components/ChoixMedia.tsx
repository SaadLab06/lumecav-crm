import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useBlocker } from 'react-router-dom';
import type { Role } from '@/domain/constants';
import { useDepot } from '@/lib/depot';
import { genreFichier, refusFichier, sourcesPour, tailleTexte } from '@/lib/medias';
import { Btn, RaisonTel } from './Btn';
import { Camera } from './Camera';
import './medias.css';

/**
 * Choose, look, then send (wave 11, docs/wave11/medias.md). Nothing is uploaded until the
 * person presses "Confirmer".
 *
 *   choix    the sources the `accept` value allows: "Prendre une photo" when images are
 *            allowed, "Filmer" when videos are, and "Importer un fichier" always;
 *   photo / video   the live camera, in the page (Camera);
 *   apercu   the chosen file: an image, a video with its controls, or for anything else
 *            its name, size and an "ouvrir" link to the local copy; then "Confirmer" or
 *            "Reprendre" (back to the sources, the file dropped);
 *   envoi    `onConfirmer` runs (upload, then the RPC); on failure its French message is
 *            shown and the file is kept so "Confirmer" can be pressed again.
 *
 * The file is checked when chosen and again before sending: a type the bucket refuses
 * (0714), a type this field does not take, or more than 50 MiB gives a French sentence and
 * never reaches the upload.
 *
 * A video filmed in the page exists nowhere else until "Confirmer" has stored it, and a
 * parcel opening cannot be filmed twice. So "Reprendre" asks before dropping one, and while
 * a video is being filmed, reviewed or sent, leaving the page (a menu link, the back button,
 * closing or reloading the tab) asks first too (GardeSortie).
 *
 * A disabled source group gives its reason once (wave 14, W12-tel): the source buttons all
 * share `qui`, `disabled` and `raison`, so they render with `raisonTel={false}` and one
 * `RaisonTel` line follows the group, shown on a phone only. On a desktop the buttons and the
 * dashed area keep it in `title`, as before.
 */
export interface ChoixMediaProps {
  accept?: string;
  /** Upload and record. Throws with a French message on failure. */
  onConfirmer: (fichier: File) => Promise<void>;
  /** When set, the sources carry an "Annuler" button calling it (a replacement abandoned). */
  onAnnuler?: () => void;
  /** Text at the top of the dashed area, as FileField's `label`. */
  titre?: ReactNode;
  /** False drops the dashed area: the sources sit in a plain `.actions` row (step 33). */
  cadre?: boolean;
  disabled?: boolean;
  raison?: string;
  /** Pale yellow area: the control the person is expected to fill now. */
  next?: boolean;
  /** Which source is the pale yellow "do this now" button. The others are `sec`. */
  principal?: 'photo' | 'video' | 'importer';
  libellePhoto?: string;
  libelleFilmer?: string;
  libelleImporter?: string;
  libelleArreter?: string;
  /** Start recording as soon as the camera is ready ("Enregistrer la Vidéo", step 33). */
  demarrageAuto?: boolean;
  /** Spec step and actors, on the source and Confirmer buttons as `Btn` takes them. */
  col?: number;
  qui?: readonly Role[];
  /** Shown under the sources, e.g. step 33's paragraph. */
  aide?: ReactNode;
}

type Phase = 'choix' | 'photo' | 'video' | 'apercu' | 'envoi';

const QUITTER_VIDEO = "Cette vidéo n'est pas encore enregistrée dans le CRM : en quittant la page, elle sera perdue. Quitter quand même ?";

/**
 * Mounted only while a video is at stake, so the router holds one blocker at a time (it
 * consults only the last one registered). Covers in-app navigation (useBlocker, data router
 * from src/router.tsx) and closing or reloading the tab (beforeunload, the browser's own
 * wording).
 */
function GardeSortie() {
  const blocage = useBlocker(true);
  useEffect(() => {
    if (blocage.state !== 'blocked') return;
    if (window.confirm(QUITTER_VIDEO)) blocage.proceed();
    else blocage.reset();
  }, [blocage]);
  useEffect(() => {
    const avant = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', avant);
    return () => window.removeEventListener('beforeunload', avant);
  }, []);
  return null;
}

/** A local object URL for the preview, revoked when the file changes or the view goes. */
function useUrlLocale(fichier: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!fichier) {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(fichier);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [fichier]);
  return url;
}

function Apercu({ fichier }: { fichier: File }) {
  const url = useUrlLocale(fichier);
  // Tied to the URL it failed on, so a new URL (another file) gets its own try.
  const [urlIllisible, setUrlIllisible] = useState<string | null>(null);
  const illisible = url !== null && urlIllisible === url;
  const setIllisible = () => setUrlIllisible(url);
  const genre = genreFichier(fichier);
  const legende = (
    <span className="file">
      {fichier.name} &middot; {tailleTexte(fichier.size)}
      {url && (genre === 'autre' || illisible) ? (
        <a className="op" href={url} target="_blank" rel="noopener noreferrer">
          ouvrir
        </a>
      ) : null}
    </span>
  );
  if (!url) return legende;
  return (
    <div className="apercu">
      {genre === 'image' && !illisible ? (
        <img src={url} alt="Aperçu de la photo" onError={setIllisible} />
      ) : null}
      {genre === 'video' && !illisible ? (
        <video src={url} controls playsInline preload="metadata" onError={setIllisible} />
      ) : null}
      {legende}
      {illisible ? (
        <p className="small muted">Aperçu impossible dans ce navigateur : le fichier peut quand même être envoyé.</p>
      ) : null}
    </div>
  );
}

export function ChoixMedia({
  accept,
  onConfirmer,
  onAnnuler,
  titre,
  cadre = true,
  disabled,
  raison,
  next,
  principal,
  libellePhoto = 'Prendre une photo',
  libelleFilmer = 'Filmer',
  libelleImporter = 'Importer un fichier',
  libelleArreter,
  demarrageAuto,
  col,
  qui,
  aide,
}: ChoixMediaProps) {
  const input = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>('choix');
  const [fichier, setFichier] = useState<File | null>(null);
  // The file comes from the camera in the page, not from the phone's storage.
  const [capture, setCapture] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const sources = sourcesPour(accept);
  // A file dropped on the area is an imported one: same checks, then the preview. Only
  // before a file is chosen: a drop on a preview would replace a filmed video without the
  // confirm "Reprendre" asks for.
  const depot = useDepot(choisir, !disabled && phase === 'choix');

  function choisir(f: File, depuisCamera = false) {
    const refus = refusFichier(f, accept);
    if (refus) {
      setErreur(refus);
      setFichier(null);
      setPhase('choix');
      return;
    }
    setErreur(null);
    setFichier(f);
    setCapture(depuisCamera);
    setPhase('apercu');
  }

  function reprendre() {
    // An imported file is still on the phone; a video filmed here is not.
    if (capture && fichier && genreFichier(fichier) === 'video' && !window.confirm('Supprimer cette vidéo et recommencer ?')) {
      return;
    }
    setFichier(null);
    setErreur(null);
    setPhase('choix');
  }

  async function confirmer() {
    if (!fichier) return;
    const refus = refusFichier(fichier, accept);
    if (refus) {
      setErreur(refus);
      return;
    }
    setErreur(null);
    setPhase('envoi');
    try {
      await onConfirmer(fichier);
      setFichier(null);
      setPhase('choix');
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Envoi impossible');
      setPhase('apercu');
    }
  }

  const kind = (s: 'photo' | 'video' | 'importer') => (principal === s ? undefined : ('sec' as const));
  const actif = !disabled;

  let contenu: ReactNode;
  if (phase === 'photo' || phase === 'video') {
    contenu = (
      <Camera
        mode={phase}
        demarrageAuto={phase === 'video' && demarrageAuto}
        libelleArreter={libelleArreter}
        col={col}
        qui={qui}
        onCapture={(f) => choisir(f, true)}
        onFermer={() => setPhase('choix')}
      />
    );
  } else if ((phase === 'apercu' || phase === 'envoi') && fichier) {
    const envoi = phase === 'envoi';
    contenu = (
      <>
        <Apercu fichier={fichier} />
        <div className="commandes">
          <Btn col={col} qui={qui} actif={!envoi} raison="Envoi en cours" raisonTel={false} onClick={() => void confirmer()}>
            {envoi ? 'Envoi en cours...' : 'Confirmer'}
          </Btn>
          <Btn kind="sec" actif={!envoi} raison="Envoi en cours" raisonTel={false} onClick={reprendre}>
            Reprendre
          </Btn>
        </div>
        {/* "Envoi en cours..." is already the Confirmer label; only a "Réservé à" is left to say. */}
        {envoi ? null : <RaisonTel qui={qui} />}
        {envoi && genreFichier(fichier) === 'video' ? (
          <p className="small muted">Envoi de la vidéo : gardez cette page ouverte jusqu&apos;à la fin.</p>
        ) : null}
      </>
    );
  } else {
    contenu = (
      <>
        <div className="sources">
          {sources.photo ? (
            <Btn kind={kind('photo')} col={col} qui={qui} actif={actif} raison={raison} raisonTel={false} onClick={() => setPhase('photo')}>
              {libellePhoto}
            </Btn>
          ) : null}
          {sources.video ? (
            <Btn kind={kind('video')} col={col} qui={qui} actif={actif} raison={raison} raisonTel={false} onClick={() => setPhase('video')}>
              {libelleFilmer}
            </Btn>
          ) : null}
          <Btn
            kind={kind('importer')}
            col={col}
            qui={qui}
            actif={actif}
            raison={raison}
            raisonTel={false}
            onClick={() => input.current?.click()}
          >
            {libelleImporter}
          </Btn>
          {onAnnuler ? (
            <Btn kind="sec" onClick={onAnnuler}>
              Annuler
            </Btn>
          ) : null}
        </div>
        <RaisonTel qui={qui} actif={actif} raison={raison} />
        {aide}
      </>
    );
  }

  const selecteur = (
    <input
      ref={input}
      type="file"
      accept={accept}
      style={{ display: 'none' }}
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) choisir(f);
      }}
    />
  );

  const message = erreur ? <span className="why erreur-media">{erreur}</span> : null;

  // Filming, or a video filmed here being reviewed or sent: leaving would lose it.
  const videoEnJeu =
    phase === 'video' ||
    (capture && fichier !== null && genreFichier(fichier) === 'video' && (phase === 'apercu' || phase === 'envoi'));
  const garde = videoEnJeu ? <GardeSortie /> : null;

  if (!cadre) {
    return (
      <div className="media-nu" {...depot.props}>
        {contenu}
        {message}
        {selecteur}
        {garde}
      </div>
    );
  }

  const classes = ['media', (next && phase === 'choix') || depot.survol ? 'next' : '', disabled ? 'off' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <div className={classes} title={disabled && raison ? raison : undefined} {...depot.props}>
      {titre && phase === 'choix' ? <div className="mt">{titre}</div> : null}
      {contenu}
      {message}
      {selecteur}
      {garde}
    </div>
  );
}
