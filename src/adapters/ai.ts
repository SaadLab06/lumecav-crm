import { FICHIERS, PHOTOS_ETIQ } from '@/domain/constants';
import type { FichierSimule, PhotoEtiquetteSimulee } from '@/domain/constants';

/**
 * The five AI reads the spec asks for: steps 3 and 4 (quote), 21 (invoice), 29 (parcel
 * label), 85 (description check) and 92 (final check). PLAN.md section 6.
 *
 * The local driver returns the mockup's canned `FICHIERS` and `PHOTOS_ETIQ` catalogues, so
 * every demo flow runs end to end with no API key and no network. The two check methods
 * reproduce the mockup's own trigger: a WordPress link containing "brouillon" comes back
 * with points to fix, anything else comes back clean.
 *
 * The n8n driver (`VITE_AI_DRIVER=n8n`) reads real files for steps 3, 4, 21 and 29: the file
 * goes base64 to the Edge Function `lire-document`, which checks the caller and forwards it
 * to the n8n workflow (Mistral OCR). It keeps the fixtures driver's ref-based methods and the
 * two page checks (85, 92), which have no real service yet. `reel` tells a screen which
 * control to show.
 */

/** `{ points, date, relance? }`, the shape the mockup stores in `verifIA` and `controle2`. */
export interface RapportIA {
  points: string[];
  date: string;
  relance?: boolean;
}

/** The three documents the n8n workflow reads. */
export type TypeDocument = 'devis' | 'facture' | 'etiquette';

/** A quote or invoice read from a real file, or the unreadable case. */
export type LecturePiece = { illisible: false; lu: FichierSimule } | { illisible: true; detail?: string };

export interface AiDriver {
  /**
   * True when the reads come from real files (n8n driver). Screens then show a real file
   * input instead of the fixtures picker, and call the two file methods below.
   */
  readonly reel: boolean;
  /** Steps 3, 4 and 21 from a real file. */
  lirePiece(type: 'devis' | 'facture', fichier: File): Promise<LecturePiece>;
  /** Step 29 from a real photo. Unreadable comes back as `{ illisible: true }`. */
  lireEtiquetteFichier(fichier: File): Promise<PhotoEtiquetteSimulee>;
  /** Step 3. Reads a quote and returns supplier, amount, IBAN and lines. */
  lireDevis(ref: string): Promise<FichierSimule | null>;
  /** Steps 4 and 21. Reads an invoice. */
  lireFacture(ref: string): Promise<FichierSimule | null>;
  /** Step 29. Reads a parcel label: sender and carrier, or unreadable. */
  lireEtiquette(ref: string): Promise<PhotoEtiquetteSimulee | null>;
  /** Step 85. Checks the written product page against the characteristics. */
  verifierDescription(lienWP: string, date: string): Promise<RapportIA>;
  /** Step 92. Second pass once the page is live. */
  controleFinal(lienWP: string, date: string): Promise<RapportIA>;
}

export class FixturesAiDriver implements AiDriver {
  readonly reel: boolean = false;

  lirePiece(_type: 'devis' | 'facture', _fichier: File): Promise<LecturePiece> {
    return Promise.reject(new Error('Driver fixtures : pas de lecture de fichier réel'));
  }

  lireEtiquetteFichier(_fichier: File): Promise<PhotoEtiquetteSimulee> {
    return Promise.reject(new Error('Driver fixtures : pas de lecture de fichier réel'));
  }

  lireDevis(ref: string): Promise<FichierSimule | null> {
    return Promise.resolve(FICHIERS[ref] ?? null);
  }

  lireFacture(ref: string): Promise<FichierSimule | null> {
    return Promise.resolve(FICHIERS[ref] ?? null);
  }

  lireEtiquette(ref: string): Promise<PhotoEtiquetteSimulee | null> {
    return Promise.resolve(PHOTOS_ETIQ[ref] ?? null);
  }

  verifierDescription(lienWP: string, date: string): Promise<RapportIA> {
    const points = /brouillon/i.test(lienWP)
      ? ['orthographe : 2 fautes', 'allégation santé : « apaise »']
      : [];
    return Promise.resolve({ points, date });
  }

  controleFinal(lienWP: string, date: string): Promise<RapportIA> {
    const points = /brouillon/i.test(lienWP)
      ? ['prix 10 g différent des prix validés', 'produit absent du carrousel']
      : [];
    return Promise.resolve({ points, date });
  }
}

/* ---------- n8n driver: real files, Mistral OCR behind supabase/functions/lire-document ---------- */

const MIME_PAR_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/** The four formats the workflow reads. Browsers sometimes leave `File.type` empty. */
export function mimeDocument(fichier: { name: string; type: string }): string | null {
  const type = fichier.type || MIME_PAR_EXTENSION[fichier.name.split('.').pop()?.toLowerCase() ?? ''] || '';
  return Object.values(MIME_PAR_EXTENSION).includes(type) ? type : null;
}

/** Base64 of a file, in 32 KB slices so a 15 MB PDF does not blow the argument limit. */
export async function enBase64(fichier: Blob): Promise<string> {
  const octets = new Uint8Array(await fichier.arrayBuffer());
  let binaire = '';
  for (let i = 0; i < octets.length; i += 0x8000) {
    binaire += String.fromCharCode(...octets.subarray(i, i + 0x8000));
  }
  return btoa(binaire);
}

const nombre = (x: unknown): number | undefined =>
  typeof x === 'number' && Number.isFinite(x) ? x : undefined;
const texte = (x: unknown): string | undefined =>
  typeof x === 'string' && x.trim() ? x.trim() : undefined;

/**
 * n8n's quote or invoice answer to the `FichierSimule` shape the screens already use.
 * Unreadable when n8n says `erreur`, or when nothing useful came back (no supplier, no
 * amount and no line).
 */
export function interpreterPiece(type: 'devis' | 'facture', nom: string, brut: unknown): LecturePiece {
  const r = (brut ?? {}) as Record<string, unknown>;
  if (typeof r.erreur === 'string') return { illisible: true, detail: texte(r.detail) ?? r.erreur };
  const lignes = (Array.isArray(r.lignes) ? r.lignes : [])
    .map((l) => l as Record<string, unknown>)
    .map((l) => ({ ref: texte(l.ref) ?? '', q: nombre(l.q), p: nombre(l.p) }))
    .filter((l) => l.ref || l.q !== undefined || l.p !== undefined)
    .map((l) => ({ ref: l.ref, q: l.q ?? 0, p: l.p ?? 0 }));
  const fournisseurLu = texte(r.fournisseurLu);
  const montant = nombre(r.montant);
  if (!fournisseurLu && montant === undefined && lignes.length === 0) return { illisible: true };
  const dateFacture = texte(r.dateFacture);
  return {
    illisible: false,
    lu: {
      mode: type === 'facture' ? 'Facture' : 'Devis',
      label: nom,
      nom,
      fournisseurLu,
      montant,
      iban: texte(r.iban),
      dateFacture: dateFacture && /^\d{4}-\d{2}-\d{2}$/.test(dateFacture) ? dateFacture : undefined,
      lignes,
    },
  };
}

/** n8n's label answer to `PhotoEtiquetteSimulee`. Anything without a sender is unreadable. */
export function interpreterEtiquette(nom: string, brut: unknown): PhotoEtiquetteSimulee {
  const r = (brut ?? {}) as Record<string, unknown>;
  const exp = texte(r.exp);
  if (typeof r.erreur === 'string' || r.illisible === true || !exp) return { nom, illisible: true };
  return { nom, exp, transp: texte(r.transp) };
}

export class N8nAiDriver extends FixturesAiDriver {
  override readonly reel: boolean = true;

  private async appeler(type: TypeDocument, fichier: File): Promise<unknown> {
    const mime = mimeDocument(fichier);
    if (!mime) throw new Error('Format non pris en charge : PDF, JPEG, PNG ou WebP');
    const data = await enBase64(fichier);
    // Imported here so the pure helpers above stay testable without a Supabase client.
    const { supabase } = await import('@/lib/supabase');
    const { data: lu, error } = await supabase.functions.invoke('lire-document', {
      body: { type, nom: fichier.name, mime, data },
    });
    if (error) {
      // A 502 or 504 from the function still carries { erreur }: that is an unreadable
      // document, not a failure of the screen.
      const contexte = (error as { context?: unknown }).context;
      const corps: unknown =
        contexte instanceof Response ? await contexte.clone().json().catch(() => null) : null;
      if (corps && typeof (corps as { erreur?: unknown }).erreur === 'string') return corps;
      const message = corps && typeof (corps as { message?: unknown }).message === 'string'
        ? (corps as { message: string }).message
        : error.message;
      throw new Error(message);
    }
    return lu;
  }

  override async lirePiece(type: 'devis' | 'facture', fichier: File): Promise<LecturePiece> {
    return interpreterPiece(type, fichier.name, await this.appeler(type, fichier));
  }

  override async lireEtiquetteFichier(fichier: File): Promise<PhotoEtiquetteSimulee> {
    return interpreterEtiquette(fichier.name, await this.appeler('etiquette', fichier));
  }
}

const DRIVERS: Record<string, () => AiDriver> = {
  fixtures: () => new FixturesAiDriver(),
  n8n: () => new N8nAiDriver(),
};

/** `VITE_AI_DRIVER=fixtures` (canned catalogues) or `n8n` (real files, steps 3, 4, 21, 29). */
export function aiDriver(): AiDriver {
  const nom = String(import.meta.env.VITE_AI_DRIVER ?? 'fixtures');
  const fabrique = DRIVERS[nom];
  if (!fabrique) {
    console.warn('VITE_AI_DRIVER inconnu : ' + nom + '. Retour au driver fixtures.');
    return new FixturesAiDriver();
  }
  return fabrique();
}

export const ai = aiDriver();
