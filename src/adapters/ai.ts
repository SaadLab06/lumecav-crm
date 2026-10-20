import { FICHIERS, PHOTOS_ETIQ } from '@/domain/constants';
import type { FichierSimule, PhotoEtiquetteSimulee } from '@/domain/constants';
import { transporteurReconnu } from '@/domain/delais';
import { RAISON_INDISPONIBLE, RAISON_NON_CONFIGUREE } from '@/domain/verifIa';

/**
 * The five AI reads the spec asks for: steps 3 and 4 (quote), 21 (invoice), 29 (parcel
 * label), 85 (description check) and 92 (final check). PLAN.md section 6.
 *
 * The local driver returns the mockup's canned `FICHIERS` and `PHOTOS_ETIQ` catalogues, so
 * every demo flow runs end to end with no API key and no network. The two check methods
 * reproduce the mockup's own trigger: a WordPress link containing "brouillon" comes back
 * with points to fix, anything else comes back clean. Those canned answers are `verifie`
 * only because the simulated clock accepts them: on the real clock migration 0737 refuses a
 * verified report from anyone but the server (gap P1-2, wave 14).
 *
 * The n8n driver (`VITE_AI_DRIVER=n8n`) reads real files for steps 3, 4, 21 and 29: the file
 * goes base64 to the Edge Function `lire-document`, which checks the caller and forwards it
 * to the n8n workflow (Mistral OCR). It keeps the fixtures driver's ref-based methods. The two
 * page checks (85, 92) go to the Edge Function `verifier-fiche`, which checks the caller, asks
 * the n8n workflow `verification-fiche` when it is configured, and stores the report itself
 * with the service key: verified only on a well formed answer, "non vérifié" with the reason
 * otherwise (switched off, not configured, page not published, service down). `reel` tells a
 * screen which control to show.
 */

/**
 * `{ points, date, relance? }`, the shape the mockup stores in `verifIA` and `controle2`, plus
 * what 0737 added: `verifie` (only a verified report can be OK or list points), `raison` when
 * it is not, `nonVerifies` for the sub-checks the service could not make, and `ecrit` when the
 * server already stored it (the hook then posts nothing).
 */
export interface RapportIA {
  points: string[];
  date?: string;
  relance?: boolean;
  verifie: boolean;
  raison?: string;
  nonVerifies?: string[];
  ecrit?: boolean;
}

/** What a page check needs: the sheet (verifier-fiche reads the rest itself) and its link. */
export interface DemandeVerif {
  ligneId: string;
  lien: string;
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
  /** Step 85. Checks the written product page against the characteristics. Never throws. */
  verifierDescription(demande: DemandeVerif): Promise<RapportIA>;
  /** Step 92. Second pass once the page is live. Never throws. */
  controleFinal(demande: DemandeVerif): Promise<RapportIA>;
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

  verifierDescription({ lien }: DemandeVerif): Promise<RapportIA> {
    const points = /brouillon/i.test(lien)
      ? ['orthographe : 2 fautes', 'allégation santé : « apaise »']
      : [];
    return Promise.resolve({ points, verifie: true });
  }

  controleFinal({ lien }: DemandeVerif): Promise<RapportIA> {
    const points = /brouillon/i.test(lien)
      ? ['prix 10 g différent des prix validés', 'produit absent du carrousel']
      : [];
    return Promise.resolve({ points, verifie: true });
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

/**
 * Largest file the reading service takes. The file travels base64 inside JSON (4/3 of its
 * size) to lire-document, then to n8n, whose default request body limit is 16 MiB: 10 MiB of
 * file is about 13.4 MiB on the wire. lire-document holds the same figure and message.
 */
export const TAILLE_MAX_LECTURE = 10 * 1024 * 1024;
export const MESSAGE_TROP_GROS = 'Fichier trop gros (10 Mo au plus)';

/** False for a file the reading service would refuse. Screens ask before any upload or read. */
export function tailleLectureOk(fichier: { size: number }): boolean {
  return fichier.size <= TAILLE_MAX_LECTURE;
}

/** Base64 of a file, in 32 KB slices so a 10 MB PDF does not blow the argument limit. */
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
 * An invoice date as read, kept only when it is a real calendar day `AAAA-MM-JJ` of this
 * century. The shape alone lets 2026-02-30 or 2026-13-05 through, which Postgres then refuses
 * (22008) in c_facture_lue or b1_creer: every retry reads the same date again, so the invoice
 * could never be recorded. Anything else is a misread and goes to hand entry (sansDate).
 */
function dateLue(x: string | undefined): string | undefined {
  const m = x?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return undefined;
  const [a, mois, jour] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(a, mois - 1, jour));
  const reelle = d.getUTCFullYear() === a && d.getUTCMonth() === mois - 1 && d.getUTCDate() === jour;
  return reelle && a >= 2000 && a <= 2099 ? x : undefined;
}

/**
 * A shipping or delivery fee, not a product (Lukasz, 2026-10-20: "it should never take
 * shipping as new product"). Matched on the Réf. Fournisseur as read: "[Shipping] Shipping",
 * "Frais de port", "Livraison", "Delivery", "Versand"... The fee stays in the order's amount.
 */
export const LIGNE_FRAIS_DE_PORT =
  /\b(shipping|delivery|livraison|transport|frais (de port|d'envoi|d'exp[ée]dition)|port|porto|versand|fracht|envoi)\b/i;

/**
 * The Réf. Fournisseur up to its first " - " (Lukasz, 2026-10-20: "name of supplier should
 * only take first info, no need of dried biomass etc"): "[TK/I/S] Teriyaki Sauce Small -
 * Dried biomass from registered genetic Carmagnola - Dutch Punch" gives "[TK/I/S] Teriyaki
 * Sauce Small". Any dash between spaces (\p{Pd}). Mirrored by 0750 for stored lines.
 */
export function refCourte(ref: string): string {
  return ref.split(/\s+\p{Pd}\s+/u)[0]?.trim() || ref;
}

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
    .filter((l) => !LIGNE_FRAIS_DE_PORT.test(l.ref))
    .map((l) => ({ ref: refCourte(l.ref), q: l.q ?? 0, p: l.p ?? 0 }));
  const fournisseurLu = texte(r.fournisseurLu);
  const montant = nombre(r.montant);
  if (!fournisseurLu && montant === undefined && lignes.length === 0) return { illisible: true };
  return {
    illisible: false,
    lu: {
      mode: type === 'facture' ? 'Facture' : 'Devis',
      label: nom,
      nom,
      fournisseurLu,
      montant,
      iban: texte(r.iban),
      dateFacture: dateLue(texte(r.dateFacture)),
      lignes,
    },
  };
}

/** n8n's label answer to `PhotoEtiquetteSimulee`. Anything without a sender is unreadable. */
export function interpreterEtiquette(nom: string, brut: unknown): PhotoEtiquetteSimulee {
  const r = (brut ?? {}) as Record<string, unknown>;
  const exp = texte(r.exp);
  if (typeof r.erreur === 'string' || r.illisible === true || !exp) return { nom, illisible: true };
  // Only a carrier reception_transporteur_check accepts (0732): any other value, AUTRE
  // included, would make the whole label read fail on the constraint. The screen then says
  // "non reconnu".
  return { nom, exp, transp: transporteurReconnu(texte(r.transp)) ?? undefined };
}

/**
 * lire-document's answer (HTTP status, parsed body) to the body the driver reads, or a
 * thrown Error. Only a 2xx is a document n8n processed; there `{ erreur }` is an unreadable
 * document, which interpreterPiece and interpreterEtiquette turn into `illisible`. Anything
 * else is the service, never the document: 502 or 504 `{ erreur, detail }` (n8n failed,
 * timed out or could not be reached), 503 (no secret), a 4xx `{ message }` (call refused),
 * or no status at all (the function itself unreachable). Those throw, so the screen says
 * why, keeps the file for a retry and records nothing: an outage must not store an invoice
 * as illisible and skip the double check and its step 22 Slack.
 */
export function reponseLecture(statut: number | null, corps: unknown): unknown {
  if (statut !== null && statut >= 200 && statut < 300) return corps;
  const r = (corps && typeof corps === 'object' ? corps : {}) as Record<string, unknown>;
  if (statut !== null && statut < 500) {
    throw new Error(texte(r.message) ?? 'Lecture refusée (HTTP ' + statut + ')');
  }
  const detail = texte(r.detail) ?? texte(r.message) ?? (statut === null ? 'injoignable' : 'HTTP ' + statut);
  throw new Error('Service de lecture indisponible (' + detail + '). Réessayer plus tard.');
}

const chaines = (x: unknown): string[] | null =>
  Array.isArray(x) && x.every((p) => typeof p === 'string') ? (x as string[]) : null;

/**
 * verifier-fiche's answer (HTTP status or null when the function was unreachable, parsed
 * body) to a report. Never throws: a check that could not run is recorded, never skipped.
 *
 * Only a 2xx `{ ecrit: true, rapport }` means the function stored the report; the hook then
 * posts nothing. `verifie` is true only when the stored report says so AND its points are a
 * list of strings. Anything else is "non vérifié" for the hook to record: 503 (the function
 * has no service key) as "non configurée", any other status, a network failure or a malformed
 * body as "service de vérification indisponible".
 */
export function interpreterVerification(statut: number | null, corps: unknown): RapportIA {
  const r = (corps && typeof corps === 'object' ? corps : {}) as Record<string, unknown>;
  const ok = statut !== null && statut >= 200 && statut < 300;
  if (ok && r.ecrit === true && r.rapport && typeof r.rapport === 'object') {
    const rapport = r.rapport as Record<string, unknown>;
    const points = chaines(rapport.points);
    const verifie = rapport.verifie === true && points !== null;
    return {
      points: verifie ? (points ?? []) : [],
      date: texte(rapport.date),
      verifie,
      raison: verifie ? undefined : (texte(rapport.raison) ?? RAISON_INDISPONIBLE),
      nonVerifies: verifie ? (chaines(rapport.non_verifies) ?? undefined) : undefined,
      ecrit: true,
    };
  }
  return {
    points: [],
    verifie: false,
    raison: statut === 503 ? RAISON_NON_CONFIGUREE : RAISON_INDISPONIBLE,
    ecrit: false,
  };
}

export class N8nAiDriver extends FixturesAiDriver {
  override readonly reel: boolean = true;

  private async appeler(type: TypeDocument, fichier: File): Promise<unknown> {
    const mime = mimeDocument(fichier);
    if (!mime) throw new Error('Format non pris en charge : PDF, JPEG, PNG ou WebP');
    if (!tailleLectureOk(fichier)) throw new Error(MESSAGE_TROP_GROS);
    const data = await enBase64(fichier);
    // Imported here so the pure helpers above stay testable without a Supabase client.
    const { supabase } = await import('@/lib/supabase');
    const { data: lu, error, response } = await supabase.functions.invoke('lire-document', {
      body: { type, nom: fichier.name, mime, data },
    });
    if (!error) return reponseLecture(response?.status ?? 200, lu);
    // FunctionsHttpError and FunctionsRelayError carry the Response; a network failure does not.
    const contexte = (error as { context?: unknown }).context;
    const http = contexte instanceof Response ? contexte : null;
    const corps: unknown = http ? await http.clone().json().catch(() => null) : null;
    return reponseLecture(http ? http.status : null, corps);
  }

  override async lirePiece(type: 'devis' | 'facture', fichier: File): Promise<LecturePiece> {
    return interpreterPiece(type, fichier.name, await this.appeler(type, fichier));
  }

  override async lireEtiquetteFichier(fichier: File): Promise<PhotoEtiquetteSimulee> {
    return interpreterEtiquette(fichier.name, await this.appeler('etiquette', fichier));
  }

  /** Steps 85 and 92 through verifier-fiche, which stores the report itself. */
  private async verifier(etape: 85 | 92, { ligneId }: DemandeVerif): Promise<RapportIA> {
    try {
      const { supabase } = await import('@/lib/supabase');
      const { data, error, response } = await supabase.functions.invoke('verifier-fiche', {
        body: { ligne_id: ligneId, etape },
      });
      if (!error) return interpreterVerification(response?.status ?? 200, data);
      const contexte = (error as { context?: unknown }).context;
      const http = contexte instanceof Response ? contexte : null;
      const corps: unknown = http ? await http.clone().json().catch(() => null) : null;
      return interpreterVerification(http ? http.status : null, corps);
    } catch {
      return interpreterVerification(null, null);
    }
  }

  override verifierDescription(demande: DemandeVerif): Promise<RapportIA> {
    return this.verifier(85, demande);
  }

  override controleFinal(demande: DemandeVerif): Promise<RapportIA> {
    return this.verifier(92, demande);
  }
}

const DRIVERS: Record<string, () => AiDriver> = {
  fixtures: () => new FixturesAiDriver(),
  n8n: () => new N8nAiDriver(),
};

/** `VITE_AI_DRIVER=fixtures` (canned catalogues) or `n8n` (real files for 3, 4, 21, 29, page checks 85, 92). */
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
