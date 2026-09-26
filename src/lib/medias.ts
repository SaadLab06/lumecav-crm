/**
 * Pure helpers behind live capture and the preview before upload (wave 11, docs/wave11/medias.md).
 * No React and no browser global is touched at import time, so tests/medias.test.ts runs them
 * in node.
 *
 * What the bucket takes is fixed by supabase/migrations/0714_storage_taille_et_types.sql:
 * 50 MiB per file, and only the MIME types in TYPES_STOCKABLES. The screen checks both before
 * anything is sent, so the person reads a French sentence instead of the bucket's 413 or 415.
 */

/** 0714: `file_size_limit = 52428800`. */
export const TAILLE_MAX_FICHIER = 50 * 1024 * 1024;

/**
 * A live recording stops itself at this size, under the bucket's limit: the recorder hands
 * its data over in one second slices, and the container adds a little on top.
 */
export const TAILLE_ARRET_ENREGISTREMENT = 48 * 1024 * 1024;

/** Recording bitrate: at 1.5 Mbit/s video plus 64 kbit/s sound, 48 MiB is about 4 minutes. */
export const DEBIT_VIDEO = 1_500_000;
export const DEBIT_SON = 64_000;

/** 0714's `allowed_mime_types`, in the same order. */
export const TYPES_STOCKABLES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'application/pdf',
] as const;

/**
 * Browsers leave `File.type` empty for some formats (.heic on Windows, sometimes .mov), so the
 * extension stands in. src/adapters/storage.ts sends the same type as the upload's
 * Content-Type.
 */
export const TYPE_PAR_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  pdf: 'application/pdf',
};

/** Recorder formats, best first. mp4 plays everywhere (Safari records only mp4). */
export const FORMATS_ENREGISTREMENT = ['video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'] as const;

/** `video/webm;codecs=vp9,opus` gives `video/webm`: the bucket compares the bare type. */
export function typeDeBase(mime: string): string {
  return (mime.split(';')[0] ?? '').trim().toLowerCase();
}

function extension(nom: string): string {
  const i = nom.lastIndexOf('.');
  return i < 0 ? '' : nom.slice(i + 1).toLowerCase();
}

/** The file's bare MIME type, or the one its extension implies, or '' when neither is known. */
export function typeDuFichier(f: { name: string; type: string }): string {
  return typeDeBase(f.type) || TYPE_PAR_EXTENSION[extension(f.name)] || '';
}

/** True when the bucket (0714) takes this file's type. */
export function typeStockable(f: { name: string; type: string }): boolean {
  return (TYPES_STOCKABLES as readonly string[]).includes(typeDuFichier(f));
}

/**
 * True when the file matches an `<input accept>` value: `image/*`, `application/pdf`, `.pdf`.
 * An empty or missing accept takes anything, as the input itself does.
 */
export function typeAccepte(f: { name: string; type: string }, accept?: string): boolean {
  const jetons = (accept ?? '')
    .split(',')
    .map((j) => j.trim().toLowerCase())
    .filter(Boolean);
  if (jetons.length === 0) return true;
  const type = typeDuFichier(f);
  const ext = extension(f.name);
  return jetons.some((j) => {
    if (j.startsWith('.')) return ext !== '' && j === '.' + ext;
    if (j.endsWith('/*')) return type.startsWith(j.slice(0, -1));
    return j === type;
  });
}

/** Which live sources an accept value allows. `Importer un fichier` is always offered. */
export function sourcesPour(accept?: string): { photo: boolean; video: boolean } {
  const jetons = (accept ?? '')
    .split(',')
    .map((j) => j.trim().toLowerCase())
    .filter(Boolean);
  if (jetons.length === 0) return { photo: true, video: true };
  const imageExt = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'];
  const videoExt = ['.mp4', '.mov', '.webm'];
  return {
    photo: jetons.some((j) => j.startsWith('image/') || imageExt.includes(j)),
    video: jetons.some((j) => j.startsWith('video/') || videoExt.includes(j)),
  };
}

/** What the preview shows: an image, a playable video, or a name with an `ouvrir` link. */
export function genreFichier(f: { name: string; type: string }): 'image' | 'video' | 'autre' {
  const type = typeDuFichier(f);
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'video';
  return 'autre';
}

/**
 * First recorder format the browser supports, or null (the recorder then picks its own).
 * `estSupporte` is `MediaRecorder.isTypeSupported`, passed in so this stays testable.
 */
export function choisirFormatVideo(estSupporte: (mime: string) => boolean): string | null {
  for (const f of FORMATS_ENREGISTREMENT) {
    try {
      if (estSupporte(f)) return f;
    } catch {
      // Some engines throw on a codecs string they do not parse: treat it as unsupported.
    }
  }
  return null;
}

/** File extension for a captured type: `jpg`, `mp4`, `webm`, `mov`. */
export function extensionPour(mime: string): string {
  const type = typeDeBase(mime);
  if (type === 'image/jpeg') return 'jpg';
  if (type === 'video/quicktime') return 'mov';
  const trouve = Object.entries(TYPE_PAR_EXTENSION).find(([, t]) => t === type);
  return trouve ? trouve[0] : 'bin';
}

const deux = (n: number) => String(n).padStart(2, '0');

/**
 * `photo_20260926-101530.jpg`, `video_20260926-101530.webm`, in the device's local time,
 * which is what the person reads on the chip. Seconds keep two captures apart; the storage
 * path adds the entity, the row and the field in front (src/adapters/storage.ts).
 */
export function nomCapture(genre: 'photo' | 'video', ext: string, quand: Date = new Date()): string {
  const jour = `${quand.getFullYear()}${deux(quand.getMonth() + 1)}${deux(quand.getDate())}`;
  const heure = `${deux(quand.getHours())}${deux(quand.getMinutes())}${deux(quand.getSeconds())}`;
  return `${genre}_${jour}-${heure}.${ext}`;
}

/** `850 Ko`, `12,4 Mo`, in French notation. */
export function tailleTexte(octets: number): string {
  if (octets < 1024 * 1024) return Math.max(1, Math.round(octets / 1024)) + ' Ko';
  return (octets / (1024 * 1024)).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo';
}

/** Elapsed recording time, `00:07`, `04:32`, `1:02:03`. */
export function dureeTexte(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return (h > 0 ? h + ':' + deux(m) : deux(m)) + ':' + deux(s % 60);
}

export const MESSAGE_FORMAT =
  'Format non pris en charge : photo (JPEG, PNG, WebP, HEIC), vidéo (MP4, MOV, WebM) ou PDF.';

const NOM_FORMAT: Record<string, string> = {
  'image/*': 'photo',
  'video/*': 'vidéo',
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WebP',
  'image/heic': 'HEIC',
  'image/heif': 'HEIF',
  'video/mp4': 'MP4',
  'video/quicktime': 'MOV',
  'video/webm': 'WebM',
  'application/pdf': 'PDF',
};

/** `image/jpeg,image/png,image/webp` read as `JPEG, PNG ou WebP`. */
export function formatsLisibles(accept?: string): string {
  const noms = (accept ?? '')
    .split(',')
    .map((j) => j.trim().toLowerCase())
    .filter(Boolean)
    .map((j) => NOM_FORMAT[j] ?? j.replace(/^\./, '').toUpperCase());
  if (noms.length <= 1) return noms[0] ?? '';
  return noms.slice(0, -1).join(', ') + ' ou ' + noms[noms.length - 1];
}

/**
 * Why this file cannot be sent, or null when it can. Checked when the file is chosen and
 * again just before the upload.
 */
export function refusFichier(f: { name: string; type: string; size: number }, accept?: string): string | null {
  if (!typeStockable(f)) return MESSAGE_FORMAT;
  if (!typeAccepte(f, accept)) {
    const s = sourcesPour(accept);
    const pdf = (accept ?? '').toLowerCase().includes('pdf');
    const genre = genreFichier(f);
    // The right kind of file in a format this field does not take (a HEIC photo where the
    // label reader wants JPEG, PNG or WebP): name the formats it does take.
    if ((genre === 'image' && s.photo) || (genre === 'video' && s.video)) {
      return 'Format non accepté ici : ' + formatsLisibles(accept) + '.';
    }
    if (s.video && !s.photo && !pdf) return 'Ici, une vidéo est attendue.';
    if (s.photo && !s.video && !pdf) return 'Ici, une photo est attendue.';
    if (s.photo && !s.video && pdf) return 'Ici, un PDF ou une photo est attendu.';
    return MESSAGE_FORMAT;
  }
  if (f.size > TAILLE_MAX_FICHIER) {
    return genreFichier(f) === 'video'
      ? `Vidéo trop lourde (${tailleTexte(f.size)}) : 50 Mo au plus. Filmez-la ici avec le bouton de la caméra, qui enregistre plus léger, ou raccourcissez-la.`
      : `Fichier trop lourd (${tailleTexte(f.size)}) : 50 Mo au plus.`;
  }
  if (f.size === 0) return 'Fichier vide';
  return null;
}

/**
 * A failed upload in French. storage-js answers in English ("The object exceeded the
 * maximum allowed size", "mime type ... is not supported", an RLS refusal) and a lost
 * connection surfaces as `TypeError: Failed to fetch`.
 */
export function messageEnvoi(e: unknown): string {
  const brut = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  const statut = Number((e as { status?: unknown; statusCode?: unknown } | null)?.status ?? (e as { statusCode?: unknown } | null)?.statusCode);
  const texte = brut.toLowerCase();
  if (statut === 413 || texte.includes('maximum allowed size') || texte.includes('too large')) {
    return 'Fichier trop lourd : 50 Mo au plus.';
  }
  if (statut === 415 || texte.includes('mime type')) return MESSAGE_FORMAT;
  if (statut === 403 || texte.includes('row-level security') || texte.includes('unauthorized')) {
    return "Envoi refusé : ce compte ne peut pas déposer de fichier ici.";
  }
  if (texte.includes('failed to fetch') || texte.includes('network') || texte.includes('load failed')) {
    return 'Envoi interrompu : vérifiez la connexion, puis appuyez de nouveau sur « Confirmer ».';
  }
  return brut ? 'Envoi impossible : ' + brut : 'Envoi impossible';
}

const IMPORTER = 'utilisez « Importer un fichier »';

/**
 * The French sentence for a getUserMedia failure, from the DOMException name. Every case
 * points to the import button, which works without a camera.
 */
export function messageCamera(nom: string | undefined, securise = true): string {
  if (!securise) return `La caméra demande une connexion sécurisée (https) : ${IMPORTER}.`;
  switch (nom) {
    case 'NotAllowedError':
    case 'SecurityError':
      return `Accès à la caméra refusé. Autorisez la caméra pour ce site dans le navigateur, ou ${IMPORTER}.`;
    case 'NotFoundError':
    case 'OverconstrainedError':
    case 'AbsenteError':
      return `Aucune caméra trouvée sur cet appareil : ${IMPORTER}.`;
    case 'NotReadableError':
    case 'AbortError':
      return `La caméra est déjà utilisée par une autre application. Fermez-la, ou ${IMPORTER}.`;
    default:
      return `Caméra indisponible : ${IMPORTER}.`;
  }
}

/**
 * A stored column value that is a storage path (`reception/REC-2026-001/video/x.webm`), as
 * opposed to the bare name the simulated step 33 wrote before wave 11 (`video_REC-2026-001.mp4`),
 * for which no file exists.
 */
export function estCheminStocke(valeur: string | null | undefined): boolean {
  return !!valeur && valeur.includes('/');
}
