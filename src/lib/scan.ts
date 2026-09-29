/**
 * Scan codes (wave 14, P1-12). Pure helpers behind ChampScan: what a keyboard-wedge scanner
 * or the phone camera read, turned into the bag code the server looks up (by id or qr,
 * app.verrouiller_sachet, 0729). Nothing here talks to the database or renders anything, so
 * tests/scan-code.test.ts covers it in the Node test environment.
 *
 * The server stays the authority: a code no bag carries still reaches m_scan_local or
 * m_scan_vide, which answer "Étiquette inconnue". The remapping below only ever replaces
 * what was typed by a code that is known, or that has the printed label format.
 */

/**
 * The format every printed bag QR carries: S-0001 to S-1393 for the pre-printed J0 labels,
 * S-1401 upward for the bags the CRM numbers (P0-3). Legacy bags (`137C-4`) and special bags
 * (`AMNESIA HAZE-SM`) keep other ids; those are recognised only when known.
 */
export const FORMAT_ETIQUETTE = /^S-\d{4,}$/;

/**
 * A scanner configured for a US (QWERTY) keyboard, plugged into a French AZERTY PC, sends
 * the US key positions and Windows types the AZERTY characters found there: S-0001 arrives
 * as `S)ààà&`. This maps each AZERTY character back to the US character of the same key
 * (unshifted, then shifted, then the letters that differ). Such a string is recognised by
 * the characters only AZERTY types there (SIGNE_AZERTY); digits may still appear in it, since
 * Windows' Caps Lock gives the digits of the number row (S-0001 then arrives as `s)0001`).
 */
const AZERTY_VERS_US: Readonly<Record<string, string>> = {
  // Number row, unshifted: & é " ' ( - è _ ç à ) =
  '&': '1', é: '2', '"': '3', "'": '4', '(': '5', '-': '6', è: '7', _: '8', ç: '9', à: '0', ')': '-',
  // The same keys when Caps Lock is on.
  É: '2', È: '7', Ç: '9', À: '0',
  // Number row, shifted: ° is Shift+) (US _), + stays +.
  '°': '_',
  // Letters and punctuation that sit on other keys.
  a: 'q', q: 'a', z: 'w', w: 'z', A: 'Q', Q: 'A', Z: 'W', W: 'Z',
  m: ';', M: ':', ',': 'm', '?': 'M', ';': ',', '.': '<', ':': '.', '/': '>', '!': '/', '§': '?',
  ù: "'", Ù: "'", '%': '"', '²': '`',
};

/** Characters a US-layout scanner on an AZERTY PC produces and a label code never holds. */
const SIGNE_AZERTY = /[&éèçàÉÈÇÀ"'()_°§ù²]/;

/** Control characters (a trailing CR, LF or Tab from the scanner, a stray NUL). */
// eslint-disable-next-line no-control-regex
const CONTROLE = /[\u0000-\u001f\u007f-\u009f]/g;

/** The text as typed, without control characters or surrounding spaces. */
export function nettoyerCode(brut: string): string {
  return brut.replace(CONTROLE, '').trim();
}

/** True when the text carries a character only an AZERTY PC produces from a US scanner. */
export function sembleAzerty(texte: string): boolean {
  return SIGNE_AZERTY.test(texte);
}

/**
 * The text a US-layout scanner meant, key by key. `garderTiret`: some scanners send `-`
 * from the numeric keypad, which types `-` on any layout, so a second reading keeps it.
 */
export function remapAzerty(texte: string, garderTiret = false): string {
  let sortie = '';
  for (const c of texte) {
    if (garderTiret && c === '-') sortie += c;
    else sortie += AZERTY_VERS_US[c] ?? c;
  }
  return sortie;
}

/**
 * The code to send for what was scanned, in this order:
 *  1. the cleaned text itself when a bag carries it (a known id or qr always wins);
 *  2. the first reading that a bag carries: upper case (a scanner or phone keyboard that
 *     typed `s-0001`), then the AZERTY remap (only when the text shows AZERTY characters),
 *     each also in upper case;
 *  3. the first of those readings that has the printed label format S-NNNN;
 *  4. otherwise the cleaned text, unchanged, so the server answers "Étiquette inconnue".
 * A name with an apostrophe or brackets is therefore never rewritten into something else.
 */
export function choisirCode(brut: string, connus: ReadonlySet<string> = new Set()): string {
  const nettoye = nettoyerCode(brut);
  if (!nettoye || connus.has(nettoye)) return nettoye;
  const lectures: string[] = [nettoye.toUpperCase()];
  if (sembleAzerty(nettoye)) {
    for (const r of [remapAzerty(nettoye), remapAzerty(nettoye, true)]) lectures.push(r, r.toUpperCase());
  }
  const autres = [...new Set(lectures)].filter((l) => l !== nettoye);
  return autres.find((l) => connus.has(l)) ?? autres.find((l) => FORMAT_ETIQUETTE.test(l)) ?? nettoye;
}

/** `choisirCode` with no known bag: only the label format can correct the text. */
export function normaliserCode(brut: string): string {
  return choisirCode(brut);
}

/* ---------- keyboard-wedge bursts typed outside the field ---------- */

/** Keys that arrive inside a scan burst without being part of the code. */
const TOUCHES_NEUTRES = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'NumLock', 'Dead', 'Unidentified', 'Process']);

export interface TamponScan {
  /**
   * Feeds one keydown (`KeyboardEvent.key` and its time in ms). Returns the code when this
   * key is the Enter or Tab that ends a scan burst, otherwise null.
   */
  touche(cle: string, instant: number): string | null;
  /**
   * The key at `instant` went to a field, or was a shortcut: the rest of this burst is
   * dropped until a pause or its Enter, never sent as a shorter code.
   */
  ignorer(instant: number): void;
  /** True while a burst is under way at `instant` (collected or being dropped). */
  enRafale(instant: number): boolean;
}

/**
 * A scanner types a whole code in a few milliseconds and ends it with Enter (or Tab); a
 * person types far slower. A burst is at least `longueurMin` characters, each less than
 * `ecartMaxMs` after the previous one, closed by Enter or Tab within the same delay. A slow
 * key starts the buffer over, so typing by hand never forms a burst.
 */
export function tamponScan({ ecartMaxMs = 50, longueurMin = 3 }: { ecartMaxMs?: number; longueurMin?: number } = {}): TamponScan {
  let tampon = '';
  let dernier = -Infinity;
  let ignore = false;
  return {
    touche(cle, instant) {
      if (ignore) {
        if (instant - dernier <= ecartMaxMs) {
          if (!TOUCHES_NEUTRES.has(cle)) dernier = instant;
          if (cle === 'Enter' || cle === 'Tab') ignore = false;
          return null;
        }
        ignore = false;
      }
      if (cle === 'Enter' || cle === 'Tab') {
        const code = tampon.length >= longueurMin && instant - dernier <= ecartMaxMs ? tampon : null;
        tampon = '';
        dernier = -Infinity;
        return code;
      }
      if (TOUCHES_NEUTRES.has(cle)) return null;
      if (cle.length !== 1) {
        tampon = '';
        dernier = -Infinity;
        return null;
      }
      if (instant - dernier > ecartMaxMs) tampon = '';
      tampon += cle;
      dernier = instant;
      return null;
    },
    ignorer(instant) {
      tampon = '';
      dernier = instant;
      ignore = true;
    },
    enRafale(instant) {
      return (tampon !== '' || ignore) && instant - dernier <= ecartMaxMs;
    },
  };
}

/** The element types that take typed text: a burst typed there belongs to that field. */
export function cibleEditable(cible: unknown): boolean {
  if (!cible || typeof cible !== 'object') return false;
  const el = cible as { tagName?: unknown; isContentEditable?: unknown };
  if (el.isContentEditable === true) return true;
  return typeof el.tagName === 'string' && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName.toUpperCase());
}

/** What the window keydown listener needs from a KeyboardEvent. */
export interface ToucheClavier {
  key: string;
  timeStamp: number;
  target: unknown;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
}

/**
 * One window keydown: the code when it ends a burst typed outside any field, else null.
 * A key typed into a field hands the whole burst to that field (the field sends it on its
 * own Enter). A modifier pressed alone changes nothing. AltGr + a key types a character that
 * belongs to the code (`|` in `WeNeed | TARMAC` on AZERTY): Windows reports it with Ctrl and
 * Alt both held, and sends a Control keydown first. A real Ctrl or Cmd shortcut drops the
 * whole burst, never keeps its tail as a shorter code. A key held with Alt alone is skipped:
 * a scanner in "Alt + keypad" mode composes each character from keypad digits, which are
 * not the code.
 */
export function traiterTouche(tampon: TamponScan, e: ToucheClavier): string | null {
  if (cibleEditable(e.target)) {
    tampon.ignorer(e.timeStamp);
    return null;
  }
  if (TOUCHES_NEUTRES.has(e.key)) return null;
  const altGr = Boolean(e.ctrlKey && e.altKey && !e.metaKey) && e.key.length === 1;
  if (!altGr && (e.ctrlKey || e.metaKey)) {
    tampon.ignorer(e.timeStamp);
    return null;
  }
  if (e.altKey && !altGr) return null;
  return tampon.touche(e.key, e.timeStamp);
}

/**
 * True when the window listener must cancel this keydown, asked before the key is fed to
 * the buffer: a space, Enter or Tab typed outside a field while a burst is under way. A
 * space would press the focused button on its keyup (special bag ids hold one: `AMNESIA
 * HAZE-SM`), Enter or Tab would press it or move the focus. A lone key typed by a person is
 * never held back, nor anything typed in a field.
 */
export function bloquerTouche(tampon: TamponScan, e: ToucheClavier): boolean {
  if (cibleEditable(e.target)) return false;
  return (e.key === ' ' || e.key === 'Enter' || e.key === 'Tab') && tampon.enRafale(e.timeStamp);
}

/* ---------- phone camera: the browser's own QR reader, no library ---------- */

export interface CodeDetecte {
  rawValue: string;
  format: string;
}

export interface DetecteurQr {
  detect(source: unknown): Promise<CodeDetecte[]>;
}

interface ConstructeurDetecteur {
  new (options?: { formats?: string[] }): DetecteurQr;
  getSupportedFormats?: () => Promise<string[]>;
}

interface GlobalCamera {
  isSecureContext?: boolean;
  BarcodeDetector?: unknown;
  navigator?: { mediaDevices?: { getUserMedia?: unknown } };
}

function constructeur(g: GlobalCamera): ConstructeurDetecteur | null {
  return typeof g.BarcodeDetector === 'function' ? (g.BarcodeDetector as ConstructeurDetecteur) : null;
}

/**
 * True when this browser can read a QR from the camera by itself: a secure page, a camera
 * API, and a native BarcodeDetector that lists `qr_code` (Chrome on Android; not Chrome on
 * Windows, not Safari on iPhone). The camera button renders only then.
 */
export async function qrDetectable(g: GlobalCamera = globalThis as GlobalCamera): Promise<boolean> {
  try {
    const C = constructeur(g);
    if (!g.isSecureContext || !C || typeof g.navigator?.mediaDevices?.getUserMedia !== 'function') return false;
    const formats = C.getSupportedFormats ? await C.getSupportedFormats() : [];
    return Array.isArray(formats) && formats.includes('qr_code');
  } catch {
    return false;
  }
}

/** A QR detector, or null where the browser has none. */
export function creerDetecteurQr(g: GlobalCamera = globalThis as GlobalCamera): DetecteurQr | null {
  const C = constructeur(g);
  try {
    return C ? new C({ formats: ['qr_code'] }) : null;
  } catch {
    return null;
  }
}

/** The text of the first QR code in a detection result, or null. */
export function premierQr(codes: readonly CodeDetecte[]): string | null {
  const qr = codes.find((c) => c.format === 'qr_code' && nettoyerCode(c.rawValue ?? '') !== '');
  return qr ? qr.rawValue : null;
}

/**
 * Reads the video every `intervalleMs`, one detection at a time (the next one is scheduled
 * only when the previous has answered), and calls `onCode` once, with the first QR read.
 * Returns the stop function; nothing is called after it.
 */
export function lancerDetection(
  detecteur: DetecteurQr,
  source: unknown,
  onCode: (code: string) => void,
  {
    intervalleMs = 200,
    pret = () => true,
    planifier = (f: () => void, ms: number) => setTimeout(f, ms),
    annuler = (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  }: {
    intervalleMs?: number;
    /** False while the video has no frame yet. */
    pret?: () => boolean;
    planifier?: (f: () => void, ms: number) => ReturnType<typeof setTimeout>;
    annuler?: (id: ReturnType<typeof setTimeout>) => void;
  } = {},
): () => void {
  let arrete = false;
  let minuteur: ReturnType<typeof setTimeout> | null = null;

  async function lire() {
    minuteur = null;
    if (arrete) return;
    if (pret()) {
      let code: string | null = null;
      try {
        code = premierQr(await detecteur.detect(source));
      } catch {
        // A frame the detector could not read: try the next one.
      }
      if (arrete) return;
      if (code !== null) {
        arrete = true;
        onCode(code);
        return;
      }
    }
    minuteur = planifier(() => void lire(), intervalleMs);
  }

  minuteur = planifier(() => void lire(), intervalleMs);
  return () => {
    arrete = true;
    if (minuteur !== null) annuler(minuteur);
    minuteur = null;
  };
}

// Screen M says "tu" to LUMECAV, as the stock mockup does ("Scanne-le d'abord Au local").
const REPLI = "tape l'ID ou utilise le lecteur";

/** The French text for a camera that would not open (getUserMedia error names). */
export function messageCameraScan(nom: string | undefined, securise = true): string {
  if (!securise) return `La caméra demande une connexion sécurisée (https) : ${REPLI}.`;
  switch (nom) {
    case 'NotAllowedError':
    case 'SecurityError':
      return `Accès à la caméra refusé. Autorise la caméra pour ce site dans le navigateur, ou ${REPLI}.`;
    case 'NotFoundError':
    case 'OverconstrainedError':
    case 'AbsenteError':
      return `Aucune caméra trouvée sur cet appareil : ${REPLI}.`;
    case 'NotReadableError':
    case 'AbortError':
      return `La caméra est déjà utilisée par une autre application. Ferme-la, ou ${REPLI}.`;
    default:
      return `Caméra indisponible : ${REPLI}.`;
  }
}
