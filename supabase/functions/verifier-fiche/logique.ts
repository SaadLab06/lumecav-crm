// supabase/functions/verifier-fiche/logique.ts
//
// Everything the verifier-fiche edge function decides, with no Deno global and no import, so
// vitest runs the very same code (tests/ai-verif.test.ts) that Deno serves. index.ts only
// wires the real clients in. Gap P1-2, wave 14 (docs/wave14/woo.md).
//
// Steps 85 (Vérification IA de la description) and 92 (Second contrôle IA de la fiche). The
// browser posts { ligne_id, etape } with its session. This function
//   1. checks the caller (edit right on K, asked of the access matrix with the caller's own
//      JWT, never a role name) and reads the sheet with that same JWT;
//   2. asks the n8n workflow `LUMECAV · Vérification fiche (étapes 85 et 92)`
//      (deploy/n8n/workflows/verification-fiche.json) when it is configured;
//   3. stores the report itself with the service key through k_verif_ia / k_controle2
//      (migration 0737), naming the caller as p_acteur so Retour stays theirs.
// A report is stored verified only on a 2xx `{ verifie: true, points: string[] }` from n8n.
// Everything else is stored "non vérifié" with the reason: switched off, not configured, a
// link outside the shop, the page not published yet, the service down. Never a green OK
// that nothing produced: on the real clock 0737 refuses a verified report from anyone but
// this function.
//
// Answers:
//   200 { ecrit: true, rapport }   the report is stored (verified or not); the client posts nothing
//   400 bad request, 401 no session, 403 no edit right on K, 404 no such sheet, 405 not POST
//   409 { message }                the RPC refused (e.g. step 92 on a sheet not Terminé)
//   503 { message }                no service key: the client records "non configurée" itself
//
// Env: SUPABASE_SERVICE_ROLE_KEY (set by the edge runtime), N8N_VERIF_URL, N8N_LECTURE_SECRET
// (the shared secret, as lire-document), SHOP_HOSTS (comma list, e.g. "cbdoo.fr,www.cbdoo.fr").
// N8N_VERIF_URL, the secret or SHOP_HOSTS missing, or the n8n workflow inactive (its webhook
// answers 404): the report is "vérification automatique pas encore branchée".

/** The reasons, identical to src/domain/verifIa.ts (tests/ai-verif.test.ts keeps them equal). */
export const RAISON_NON_BRANCHEE = 'vérification automatique pas encore branchée';
export const RAISON_NON_CONFIGUREE = 'vérification automatique non configurée';
export const RAISON_INDISPONIBLE = 'service de vérification indisponible';
export const RAISON_SANS_LIEN = 'lien fiche WordPress absent';
export const RAISON_HORS_BOUTIQUE = 'lien hors de la boutique';
/** A shop link saved in http (before step 84 upgraded it to https): on the shop, just not fetched. */
export const RAISON_HTTP = "lien enregistré en http (la vérification ne lit que l'adresse https)";

/** The page fetch and the Mistral call inside n8n stop at 20 s and 60 s. */
export const DELAI_MS = 90_000;

const MAX_POINTS = 20;
const MAX_TEXTE = 300;

export interface FicheLue {
  lien_wp: string | null;
  id_woo: string | null;
  id_woo_verifie: boolean | null;
  prix: Record<string, number | null> | null;
  prix_etat: string | null;
  statut: string | null;
}

export interface LigneLue {
  ref_cbdoo: string | null;
  caracteristiques: Record<string, string> | null;
}

export interface ErreurRpc {
  message: string;
  code?: string;
}

export interface ReponseN8n {
  statut: number;
  texte: string;
}

export interface Dependances {
  /** The caller's user id, read through their own JWT; null without a valid session. */
  appelant(): Promise<string | null>;
  /** peut_modifier_ecran('K') asked with the caller's JWT. */
  peutModifierK(): Promise<boolean>;
  /** The sheet and its line, read with the caller's JWT. */
  lireFiche(ligneId: string): Promise<{ fiche: FicheLue | null; ligne: LigneLue | null }>;
  /** An RPC with the service key; null when the key is not configured. */
  ecrire: null | ((fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: ErreurRpc | null }>);
  env(cle: string): string | undefined;
  /** POST to n8n. Throws on a network failure; an error named `AbortError` on timeout. */
  n8n(url: string, secret: string, corps: unknown, delaiMs: number): Promise<ReponseN8n>;
  /** Server log. Receives statuses only, never the secret or the page. */
  journal(message: string): void;
}

export interface Resultat {
  statut: number;
  corps: Record<string, unknown>;
}

/** What the function stores: verified with points, or not verified with a reason. */
export type Verdict =
  | { verifie: true; points: string[]; nonVerifies: string[] }
  | { verifie: false; raison: string };

const r = (statut: number, corps: Record<string, unknown>): Resultat => ({ statut, corps });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function listeTextes(x: unknown): string[] | null {
  if (!Array.isArray(x) || !x.every((p) => typeof p === 'string')) return null;
  return (x as string[])
    .map((p) => p.trim().slice(0, MAX_TEXTE))
    .filter(Boolean)
    .slice(0, MAX_POINTS);
}

export function hotesBoutique(valeur: string | undefined): string[] {
  return String(valeur ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

/** An https link whose host is one of the shop's. The check fetches the page: no other host. */
export function lienVerifiable(lien: string, hotes: readonly string[]): boolean {
  try {
    const u = new URL(lien.trim());
    return u.protocol === 'https:' && hotes.includes(u.hostname.toLowerCase()) && !u.username && !u.password;
  } catch {
    return false;
  }
}

/**
 * n8n's answer to a verdict. Strict on purpose: only a 2xx object with `verifie === true` and
 * `points` an array of strings is verified. `{ verifie: false, raison }` keeps n8n's reason
 * (the page is not published yet, the AI check is off). A 404 is the workflow being inactive.
 */
export function verdictN8n(rep: ReponseN8n): Verdict {
  if (rep.statut === 404) return { verifie: false, raison: RAISON_NON_BRANCHEE };
  if (rep.statut < 200 || rep.statut >= 300) return { verifie: false, raison: RAISON_INDISPONIBLE };
  let brut: unknown = null;
  try {
    brut = rep.texte.length <= 200_000 ? JSON.parse(rep.texte) : null;
  } catch {
    brut = null;
  }
  const o = (brut && typeof brut === 'object' && !Array.isArray(brut) ? brut : null) as Record<string, unknown> | null;
  if (!o) return { verifie: false, raison: RAISON_INDISPONIBLE };
  if (o.verifie === true) {
    const points = listeTextes(o.points);
    if (points === null) return { verifie: false, raison: RAISON_INDISPONIBLE };
    const nv = o.non_verifies === undefined ? [] : listeTextes(o.non_verifies);
    if (nv === null) return { verifie: false, raison: RAISON_INDISPONIBLE };
    return { verifie: true, points, nonVerifies: nv };
  }
  if (o.verifie === false && typeof o.raison === 'string' && o.raison.trim()) {
    return { verifie: false, raison: o.raison.trim().slice(0, 200) };
  }
  return { verifie: false, raison: RAISON_INDISPONIBLE };
}

/** The body n8n receives. Validated prices only once Lukasz validated them; a verified ID only. */
export function demandeN8n(etape: 85 | 92, fiche: FicheLue, ligne: LigneLue | null): Record<string, unknown> {
  return {
    etape,
    lien: (fiche.lien_wp ?? '').trim(),
    ref_cbdoo: ligne?.ref_cbdoo ?? null,
    caracteristiques: ligne?.caracteristiques ?? null,
    prix_valides: fiche.prix_etat === 'validé' ? fiche.prix : null,
    id_woo: fiche.id_woo_verifie === true ? fiche.id_woo : null,
  };
}

/** Steps 1 and 2: what the report says. Never throws. */
export async function verdict(etape: 85 | 92, fiche: FicheLue, ligne: LigneLue | null, dep: Dependances): Promise<Verdict> {
  const url = dep.env('N8N_VERIF_URL') ?? '';
  const secret = dep.env('N8N_LECTURE_SECRET') ?? '';
  const hotes = hotesBoutique(dep.env('SHOP_HOSTS'));
  if (!url || !secret || hotes.length === 0) return { verifie: false, raison: RAISON_NON_BRANCHEE };
  const lien = (fiche.lien_wp ?? '').trim();
  if (!lien) return { verifie: false, raison: RAISON_SANS_LIEN };
  if (!lienVerifiable(lien, hotes)) {
    // An http link to the shop is not "outside the shop": say what is actually wrong.
    const enHttps = lien.replace(/^http:\/\//i, 'https://');
    return { verifie: false, raison: enHttps !== lien && lienVerifiable(enHttps, hotes) ? RAISON_HTTP : RAISON_HORS_BOUTIQUE };
  }
  try {
    const rep = await dep.n8n(url, secret, demandeN8n(etape, fiche, ligne), DELAI_MS);
    if (rep.statut < 200 || rep.statut >= 300) dep.journal('verifier-fiche: n8n a répondu HTTP ' + rep.statut);
    return verdictN8n(rep);
  } catch (e) {
    const expire = e instanceof Error && e.name === 'AbortError';
    dep.journal('verifier-fiche: ' + (expire ? 'délai dépassé' : 'n8n injoignable'));
    return { verifie: false, raison: RAISON_INDISPONIBLE };
  }
}

export async function traiter(methode: string, corps: unknown, dep: Dependances): Promise<Resultat> {
  if (methode !== 'POST') return r(405, { message: 'POST attendu' });
  const appelant = await dep.appelant();
  if (!appelant) return r(401, { message: 'Connexion requise' });

  const c = (corps && typeof corps === 'object' ? corps : {}) as { ligne_id?: unknown; etape?: unknown };
  const ligneId = typeof c.ligne_id === 'string' && UUID.test(c.ligne_id) ? c.ligne_id : null;
  const etape = c.etape === 85 || c.etape === 92 ? c.etape : null;
  if (!ligneId || !etape) return r(400, { message: 'ligne_id et etape (85 ou 92) attendus' });

  if (!(await dep.peutModifierK())) return r(403, { message: 'Écran K non modifiable' });
  if (!dep.ecrire) return r(503, { message: 'Vérification non configurée' });

  const { fiche, ligne } = await dep.lireFiche(ligneId);
  if (!fiche) return r(404, { message: 'Fiche produit introuvable' });

  const v = await verdict(etape, fiche, ligne, dep);
  const { data, error } = await dep.ecrire(etape === 85 ? 'k_verif_ia' : 'k_controle2', {
    p_ligne_id: ligneId,
    p_points: v.verifie ? v.points : [],
    p_verifie: v.verifie,
    p_raison: v.verifie ? null : v.raison,
    p_acteur: appelant,
    p_non_verifies: v.verifie && v.nonVerifies.length ? v.nonVerifies : null,
  });
  if (error) {
    dep.journal('verifier-fiche: enregistrement refusé (' + (error.code ?? 'sans code') + ')');
    return r(409, { message: error.message });
  }
  return r(200, { ecrit: true, rapport: data });
}

/** CORS, same rule as parcours and lire-document: only an allowlisted Origin is echoed. */
export function originesAutorisees(env: (cle: string) => string | undefined): string[] {
  const liste = env('ALLOWED_ORIGINS');
  if (liste) return liste.split(',').map((s) => s.trim()).filter(Boolean);
  const site = env('SITE_URL') ?? '';
  const locaux = ['http://localhost:5173', 'http://127.0.0.1:5173'];
  return site ? [site, ...locaux] : locaux;
}

export function entetes(origine: string | null, autorisees: readonly string[]): Record<string, string> {
  const h: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  };
  if (origine !== null && autorisees.includes(origine)) {
    h['Access-Control-Allow-Origin'] = origine;
    h['Vary'] = 'Origin';
  }
  return h;
}
