import { useCallback, useEffect, useRef, useState } from 'react';
import type { Role } from '@/domain/constants';
import {
  DEBIT_SON,
  DEBIT_VIDEO,
  TAILLE_ARRET_ENREGISTREMENT,
  choisirFormatVideo,
  dureeTexte,
  extensionPour,
  messageCamera,
  nomCapture,
  tailleTexte,
  typeDeBase,
} from '@/lib/medias';
import { Actions, Btn } from './Btn';
import { toast } from './toastStore';
import './medias.css';

/**
 * Live camera in the page, native APIs only (getUserMedia, canvas, MediaRecorder), no
 * dependency. Wave 11, docs/wave11/medias.md.
 *
 * The back camera where there is one (`facingMode: environment`): the warehouse films the
 * parcel, not itself. Photos ask for about 1920x1080 so a shipping label stays readable for
 * the OCR; videos ask for about 1280x720 at 1.5 Mbit/s, so four minutes fit under the
 * bucket's 50 MiB (0714), and the recording stops itself just before that.
 *
 * Sound is asked for with a video; when the microphone is refused or missing the camera is
 * asked for alone and the video is recorded silent, with a note saying so. Every track is
 * stopped when the capture is taken, when the person cancels, and on unmount, so the
 * camera light never stays on.
 *
 * While recording there is no "Annuler": a parcel opening cannot be filmed twice, so the
 * only way out is the stop button, which hands the file to the preview, where discarding it
 * is an explicit, confirmed choice (ChoixMedia). The screen is kept awake while recording
 * (Screen Wake Lock, where the browser has it; a note asks to keep it on otherwise), since a
 * phone that locks itself mid-recording cuts the video.
 *
 * The captured file goes to `onCapture`; the caller shows the preview and the Confirmer /
 * Reprendre choice (ChoixMedia). Nothing is uploaded here.
 */
export interface CameraProps {
  mode: 'photo' | 'video';
  onCapture: (fichier: File) => void;
  onFermer: () => void;
  /** Video only: start recording as soon as the camera is ready (step 33's single click). */
  demarrageAuto?: boolean;
  libellePhoto?: string;
  libelleDemarrer?: string;
  libelleArreter?: string;
  /** Spec step number and actors, passed to the capture buttons as `Btn` takes them. */
  col?: number;
  qui?: readonly Role[];
}

type Etat = 'ouverture' | 'pret' | 'enregistrement' | 'erreur';

function couper(flux: MediaStream | null) {
  flux?.getTracks().forEach((t) => t.stop());
}

/** Lets the screen lock again. Best effort: a lock the browser already dropped is fine. */
function liberer(verrou: { current: WakeLockSentinel | null }) {
  const v = verrou.current;
  verrou.current = null;
  if (v) void v.release().catch(() => undefined);
}

async function ouvrirFlux(mode: 'photo' | 'video'): Promise<{ flux: MediaStream; sansSon: boolean }> {
  if (!window.isSecureContext) throw Object.assign(new Error('insecure'), { name: 'InsecureError' });
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('absente'), { name: 'AbsenteError' });
  const video: MediaTrackConstraints =
    mode === 'photo'
      ? { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
      : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } };
  if (mode === 'video') {
    try {
      return { flux: await navigator.mediaDevices.getUserMedia({ video, audio: true }), sansSon: false };
    } catch {
      // Microphone refused or missing: the camera alone below. If the camera itself was
      // refused, that call fails too and its error is the one shown.
    }
  }
  return { flux: await navigator.mediaDevices.getUserMedia({ video, audio: false }), sansSon: mode === 'video' };
}

export function Camera({
  mode,
  onCapture,
  onFermer,
  demarrageAuto,
  libellePhoto = 'Prendre la photo',
  libelleDemarrer = "Démarrer l'enregistrement",
  libelleArreter = "Arrêter l'enregistrement",
  col,
  qui,
}: CameraProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fluxRef = useRef<MediaStream | null>(null);
  const enregistreurRef = useRef<MediaRecorder | null>(null);
  const verrouRef = useRef<WakeLockSentinel | null>(null);
  const debutRef = useRef(0);
  const autoFaitRef = useRef(false);
  // The latest callback, so the recorder's onstop never calls a stale one.
  const onCaptureRef = useRef(onCapture);
  useEffect(() => {
    onCaptureRef.current = onCapture;
  });

  const [etat, setEtat] = useState<Etat>('ouverture');
  const [erreur, setErreur] = useState<string | null>(null);
  const [sansSon, setSansSon] = useState(false);
  const [ecoule, setEcoule] = useState(0);
  const [taille, setTaille] = useState(0);
  // No wake lock for this recording (browser without it, or refused): the note shows.
  const [sansVerrou, setSansVerrou] = useState(false);

  useEffect(() => {
    let annule = false;
    ouvrirFlux(mode)
      .then(({ flux, sansSon: muet }) => {
        if (annule) {
          couper(flux);
          return;
        }
        fluxRef.current = flux;
        const v = videoRef.current;
        if (v) {
          v.srcObject = flux;
          void v.play().catch(() => undefined);
        }
        setSansSon(muet);
        setEtat('pret');
      })
      .catch((e: unknown) => {
        if (annule) return;
        const nom = e instanceof Error ? e.name : undefined;
        setErreur(messageCamera(nom, nom !== 'InsecureError'));
        setEtat('erreur');
      });
    return () => {
      annule = true;
      const rec = enregistreurRef.current;
      if (rec && rec.state !== 'inactive') {
        rec.ondataavailable = null;
        rec.onstop = null;
        rec.stop();
      }
      enregistreurRef.current = null;
      liberer(verrouRef);
      couper(fluxRef.current);
      fluxRef.current = null;
    };
  }, [mode]);

  useEffect(() => {
    if (etat !== 'enregistrement') return;
    const minuteur = window.setInterval(() => setEcoule(Date.now() - debutRef.current), 250);
    return () => window.clearInterval(minuteur);
  }, [etat]);

  const photographier = useCallback(() => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) {
      toast("La caméra n'est pas encore prête");
      return;
    }
    const toile = document.createElement('canvas');
    toile.width = v.videoWidth;
    toile.height = v.videoHeight;
    toile.getContext('2d')?.drawImage(v, 0, 0, toile.width, toile.height);
    toile.toBlob(
      (blob) => {
        if (!blob) {
          toast('Photo impossible, réessayez');
          return;
        }
        couper(fluxRef.current);
        fluxRef.current = null;
        onCaptureRef.current(new File([blob], nomCapture('photo', 'jpg'), { type: 'image/jpeg' }));
      },
      'image/jpeg',
      0.9,
    );
  }, []);

  const demarrer = useCallback(() => {
    const flux = fluxRef.current;
    if (!flux) return;
    if (typeof MediaRecorder === 'undefined') {
      setErreur('Ce navigateur ne sait pas enregistrer de vidéo : utilisez « Importer un fichier ».');
      setEtat('erreur');
      return;
    }
    const format = choisirFormatVideo((t) => MediaRecorder.isTypeSupported(t));
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(flux, {
        ...(format ? { mimeType: format } : {}),
        videoBitsPerSecond: DEBIT_VIDEO,
        audioBitsPerSecond: DEBIT_SON,
      });
    } catch {
      setErreur("Enregistrement impossible sur ce navigateur : utilisez « Importer un fichier ».");
      setEtat('erreur');
      return;
    }
    const morceaux: Blob[] = [];
    let total = 0;
    rec.ondataavailable = (e) => {
      if (!e.data || e.data.size === 0) return;
      morceaux.push(e.data);
      total += e.data.size;
      setTaille(total);
      if (total >= TAILLE_ARRET_ENREGISTREMENT && rec.state === 'recording') {
        toast('Limite de 50 Mo atteinte : enregistrement arrêté');
        rec.stop();
      }
    };
    rec.onstop = () => {
      const type = typeDeBase(rec.mimeType || format || 'video/webm') || 'video/webm';
      const fichier = new File(morceaux, nomCapture('video', extensionPour(type)), { type });
      couper(fluxRef.current);
      fluxRef.current = null;
      enregistreurRef.current = null;
      liberer(verrouRef);
      onCaptureRef.current(fichier);
    };
    enregistreurRef.current = rec;
    rec.start(1000);
    debutRef.current = Date.now();
    setEcoule(0);
    setTaille(0);
    setSansVerrou(false);
    setEtat('enregistrement');
    // Keep the screen on while recording (Chrome Android 84+, Safari 16.4+).
    if ('wakeLock' in navigator) {
      navigator.wakeLock
        .request('screen')
        .then((v) => {
          // The recording may have ended while the request was pending.
          if (enregistreurRef.current === rec) verrouRef.current = v;
          else void v.release().catch(() => undefined);
        })
        .catch(() => setSansVerrou(true));
    } else {
      setSansVerrou(true);
    }
  }, []);

  const arreter = useCallback(() => {
    const rec = enregistreurRef.current;
    if (rec && rec.state !== 'inactive') rec.stop();
  }, []);

  useEffect(() => {
    if (etat === 'pret' && mode === 'video' && demarrageAuto && !autoFaitRef.current) {
      autoFaitRef.current = true;
      demarrer();
    }
  }, [etat, mode, demarrageAuto, demarrer]);

  function annuler() {
    const rec = enregistreurRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.ondataavailable = null;
      rec.onstop = null;
      rec.stop();
    }
    enregistreurRef.current = null;
    liberer(verrouRef);
    couper(fluxRef.current);
    fluxRef.current = null;
    onFermer();
  }

  if (etat === 'erreur') {
    return (
      <div className="camera">
        <div className="note">{erreur}</div>
        <Actions>
          <Btn kind="sec" onClick={annuler}>
            Fermer
          </Btn>
        </Actions>
      </div>
    );
  }

  return (
    <div className="camera">
      <div className="vivant">
        <video ref={videoRef} autoPlay muted playsInline />
        {etat === 'ouverture' ? <span className="attente-camera">Ouverture de la caméra...</span> : null}
        {etat === 'enregistrement' ? (
          <span className="rec-video chrono">
            &#9679; {dureeTexte(ecoule)}
            {taille > 0 ? <span className="muted"> &middot; {tailleTexte(taille)}</span> : null}
          </span>
        ) : null}
      </div>
      {sansSon ? <p className="small muted">Micro refusé ou absent : la vidéo est enregistrée sans le son.</p> : null}
      {etat === 'enregistrement' && sansVerrou ? (
        <p className="small muted">
          Gardez l&apos;écran allumé pendant l&apos;enregistrement : s&apos;il se met en veille, la vidéo peut être coupée.
        </p>
      ) : null}
      <div className="commandes">
        {mode === 'photo' ? (
          <Btn kind="big" col={col} qui={qui} actif={etat === 'pret'} raison="Caméra en cours d'ouverture" onClick={photographier}>
            {libellePhoto}
          </Btn>
        ) : etat === 'enregistrement' ? (
          <Btn kind="big" col={col} qui={qui} onClick={arreter}>
            {libelleArreter}
          </Btn>
        ) : (
          <Btn kind="big" col={col} qui={qui} actif={etat === 'pret'} raison="Caméra en cours d'ouverture" onClick={demarrer}>
            {libelleDemarrer}
          </Btn>
        )}
        {/* Hidden while recording: the stop button keeps the file for the preview instead. */}
        {etat === 'enregistrement' ? null : (
          <Btn kind="sec" onClick={annuler}>
            Annuler
          </Btn>
        )}
      </div>
    </div>
  );
}
