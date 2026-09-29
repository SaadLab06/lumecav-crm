import { useEffect, useRef, useState } from 'react';
import type { Role } from '@/domain/constants';
import {
  bloquerTouche,
  cibleEditable,
  creerDetecteurQr,
  lancerDetection,
  messageCameraScan,
  nettoyerCode,
  qrDetectable,
  tamponScan,
  traiterTouche,
} from '@/lib/scan';
import { Actions, Btn } from './Btn';
import { toast } from './toastStore';
import './scan.css';

/**
 * The scan field (wave 14, P1-12, docs/wave14/scan.md). One code per scan, sent to
 * `onCode` cleaned of control characters; the screen resolves it (src/lib/scan.ts
 * choisirCode) and makes its one RPC, as before.
 *
 * Three ways in, no dependency:
 *  - a keyboard-wedge scanner (USB or Bluetooth) types the code then Enter, or Tab, in the
 *    field. On a desktop (fine pointer) the field takes the focus when it appears and again
 *    after each result; on a phone it does not, so the keyboard does not pop up;
 *  - the same scanner while the focus is elsewhere (a button, the page): a window listener
 *    recognises a burst (keys a few ms apart, then Enter or Tab) and sends it, and holds
 *    back its space and closing key so they cannot press the focused button. The screen
 *    unmounts the field while its Oui / Non question is open, so a stray scan can never
 *    answer it;
 *  - the phone camera, only where the browser reads QR codes by itself (BarcodeDetector,
 *    Chrome on Android): elsewhere the button does not render.
 *
 * A scan that arrives while the previous one is being written (`occupe`) is not sent and
 * not kept: the field is emptied and a toast asks to scan it again, so it can never be glued
 * to the next code (`S-0002S-0003`) or lost without a word.
 *
 * The known bags stay as suggestions (datalist): a code the CRM does not know still reaches
 * the server, which answers "Étiquette inconnue".
 */

export interface SuggestionScan {
  id: string;
  libelle: string;
}

export interface ChampScanProps {
  /** Known bags offered under the field. */
  suggestions: readonly SuggestionScan[];
  /** Called once per scan with the cleaned text. */
  onCode: (code: string) => void;
  /** A scan is being written: a new one is not sent, the field is emptied and a toast says so. */
  occupe: boolean;
  /** False disables the Scanner button with `raison` (nothing to scan). */
  actif?: boolean;
  raison?: string;
  /** Spec step number; also keeps the datalist id unique on the page. */
  col: number;
  qui?: readonly Role[];
  placeholder?: string;
}

const EN_COURS = 'Scan en cours';

/** A scan that came while the previous one was being written: said, never sent later. */
function scanIgnore(code: string) {
  toast(`Scan de ${code} ignoré : le scan précédent s'enregistre, rescanne-le`);
}

function pointeurFin(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches;
}

export function ChampScan({
  suggestions,
  onCode,
  occupe,
  actif = true,
  raison = 'Aucun sachet',
  col,
  qui,
  placeholder = 'ID du sachet',
}: ChampScanProps) {
  const [valeur, setValeur] = useState('');
  const [detectable, setDetectable] = useState(false);
  const [camera, setCamera] = useState(false);
  const champ = useRef<HTMLInputElement>(null);
  // The latest callback, for the window listener and the camera, registered less often.
  const onCodeRef = useRef(onCode);
  useEffect(() => {
    onCodeRef.current = onCode;
  });

  // The camera button exists only where the browser has its own QR reader.
  useEffect(() => {
    let vivant = true;
    void qrDetectable().then((ok) => {
      if (vivant) setDetectable(ok);
    });
    return () => {
      vivant = false;
    };
  }, []);

  // Desktop only: focus on arrival and after each result (occupe back to false), unless the
  // person is typing in another field.
  useEffect(() => {
    if (occupe || !pointeurFin()) return;
    const actuel = document.activeElement;
    if (actuel && actuel !== champ.current && cibleEditable(actuel)) return;
    champ.current?.focus();
  }, [occupe]);

  // A scan typed while the focus is not in a field. Still listening while a scan is being
  // written, to swallow a new burst (its Enter must not press the focused button) and say so.
  useRafaleScan(true, (code) => {
    if (occupe) {
      scanIgnore(code);
      return;
    }
    setCamera(false);
    onCodeRef.current(code);
  });

  function envoyer(texte: string) {
    const code = nettoyerCode(texte);
    if (!code) return;
    setValeur('');
    if (occupe) {
      scanIgnore(code);
      return;
    }
    onCodeRef.current(code);
  }

  const rempli = nettoyerCode(valeur) !== '';

  return (
    <div className="champ-scan">
      <div className="actions" style={{ marginTop: 0 }}>
        <input
          ref={champ}
          type="text"
          className="code-scan"
          list={'candidats-' + col}
          placeholder={placeholder}
          aria-label={placeholder}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="characters"
          spellCheck={false}
          enterKeyHint="go"
          value={valeur}
          onChange={(e) => setValeur(e.target.value)}
          onKeyDown={(e) => {
            // The scanner ends each code with Enter (or Tab). An empty field lets Tab move on.
            if ((e.key === 'Enter' || e.key === 'Tab') && rempli) {
              e.preventDefault();
              envoyer(valeur);
            }
          }}
        />
        <datalist id={'candidats-' + col}>
          {suggestions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.libelle}
            </option>
          ))}
        </datalist>
        <Btn
          qui={qui}
          col={col}
          actif={actif && rempli && !occupe}
          raison={occupe ? EN_COURS : actif ? 'Scanne ou tape un ID' : raison}
          onClick={() => envoyer(valeur)}
        >
          Scanner
        </Btn>
        {detectable ? (
          <Btn
            kind="sec"
            qui={qui}
            col={col}
            actif={!occupe && !camera}
            raison={occupe ? EN_COURS : 'Caméra ouverte'}
            onClick={() => setCamera(true)}
          >
            Scanner avec la caméra
          </Btn>
        ) : null}
      </div>
      {camera ? (
        <CameraScan
          onCode={(code) => {
            setCamera(false);
            envoyer(code);
          }}
          onFermer={() => setCamera(false)}
        />
      ) : null}
    </div>
  );
}

/**
 * While `actif`, a window listener hands each scanner burst typed outside a field to
 * `rappel`. Capture phase, so a space inside the burst and the Enter (or Tab) that ends it
 * are cancelled before they can press the focused button.
 */
function useRafaleScan(actif: boolean, rappel: (code: string) => void) {
  const rappelRef = useRef(rappel);
  useEffect(() => {
    rappelRef.current = rappel;
  });
  useEffect(() => {
    if (!actif) return;
    const tampon = tamponScan();
    const ecouter = (e: KeyboardEvent) => {
      // Asked before the key joins the buffer: is a burst already under way?
      const bloquer = bloquerTouche(tampon, e);
      const code = nettoyerCode(traiterTouche(tampon, e) ?? '');
      if (bloquer || code) e.preventDefault();
      if (code) rappelRef.current(code);
    };
    window.addEventListener('keydown', ecouter, true);
    return () => window.removeEventListener('keydown', ecouter, true);
  }, [actif]);
}

/**
 * Mounted while a screen waits for an answer after a scan (M: the Oui / Non question, when
 * the field itself is gone). A scan typed then is not sent, and its spaces and closing Enter
 * are cancelled so they cannot press the focused answer button (Non writes at once).
 * `onIgnore` says why.
 */
export function IgnorerScans({ onIgnore }: { onIgnore: (code: string) => void }) {
  useRafaleScan(true, onIgnore);
  return null;
}

/**
 * The back camera in the page and the browser's BarcodeDetector, read every 200 ms until
 * the first QR. Every track stops when a code is read, on Annuler, and on unmount, so the
 * camera light never stays on.
 */
function CameraScan({ onCode, onFermer }: { onCode: (code: string) => void; onFermer: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const couper = useRef<() => void>(() => undefined);
  const onCodeRef = useRef(onCode);
  useEffect(() => {
    onCodeRef.current = onCode;
  });
  const [pret, setPret] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    let annule = false;
    let flux: MediaStream | null = null;
    let arreterLecture: (() => void) | null = null;
    const toutCouper = () => {
      arreterLecture?.();
      arreterLecture = null;
      flux?.getTracks().forEach((t) => t.stop());
      flux = null;
    };
    couper.current = toutCouper;

    async function ouvrir() {
      if (!window.isSecureContext) throw Object.assign(new Error('insecure'), { name: 'InsecureError' });
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('absente'), { name: 'AbsenteError' });
      const detecteur = creerDetecteurQr();
      if (!detecteur) throw Object.assign(new Error('detecteur'), { name: 'DetecteurError' });
      const f = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (annule) {
        f.getTracks().forEach((t) => t.stop());
        return;
      }
      flux = f;
      const v = video.current;
      if (!v) {
        toutCouper();
        return;
      }
      v.srcObject = f;
      void v.play().catch(() => undefined);
      setPret(true);
      arreterLecture = lancerDetection(
        detecteur,
        v,
        (code) => {
          if ('vibrate' in navigator) navigator.vibrate(60);
          toutCouper();
          onCodeRef.current(code);
        },
        { pret: () => v.readyState >= 2 && v.videoWidth > 0 },
      );
    }

    ouvrir().catch((e: unknown) => {
      toutCouper();
      if (annule) return;
      const nom = e instanceof Error ? e.name : undefined;
      setErreur(messageCameraScan(nom, nom !== 'InsecureError'));
    });
    return () => {
      annule = true;
      toutCouper();
    };
  }, []);

  function fermer() {
    couper.current();
    onFermer();
  }

  if (erreur) {
    return (
      <div className="scan-camera">
        <div className="note">{erreur}</div>
        <Actions>
          <Btn kind="sec" onClick={fermer}>
            Fermer
          </Btn>
        </Actions>
      </div>
    );
  }

  return (
    <div className="scan-camera">
      <div className="vivant">
        <video ref={video} autoPlay muted playsInline />
        <span className="viseur" aria-hidden="true" />
        {pret ? null : <span className="attente-camera">Ouverture de la caméra...</span>}
      </div>
      <p className="small muted">Vise le QR du sachet : il est lu tout seul.</p>
      <Actions>
        <Btn kind="sec" onClick={fermer}>
          Annuler
        </Btn>
      </Actions>
    </div>
  );
}
