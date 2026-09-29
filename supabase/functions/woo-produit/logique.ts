// supabase/functions/woo-produit/logique.ts
//
// Everything the woo-produit edge function decides, with no Deno global and no import, so
// vitest runs the very same code (tests/wordpress.test.ts) that Deno serves. index.ts only
// wires the real clients in. Gap P1-1, wave 14 (docs/wave14/woo.md).
//
// Step 84 (spec card 84): "le CRM interroge l'API WooCommerce et récupère l'ID produit". The
// browser posts the pasted link here with its session; this function checks the caller
// (edit right on K, asked of the access matrix with the caller's own JWT, never a role
// name), reduces the link to a product slug or a post ID, and asks the n8n workflow
// `LUMECAV · Produit WooCommerce (étape 84)` (deploy/n8n/workflows/woo-produit.json), which
// holds the read-only WooCommerce key. Nothing here ever computes an ID.
//
// Request, POST { lien }. Answers:
//   200 { id, statut?, nom? }   WooCommerce has that product
//   404 { message }             WooCommerce answered: no product behind the link (step 84 refused)
//   400 { message }             not a product link, or a host outside SHOP_HOSTS
//   401 no session, 403 no edit right on K, 405 not POST
//   503 { message }             not configured yet (env missing, or the n8n workflow is off)
//   502 / 504 { message }       n8n or WooCommerce failed, timed out or answered nonsense
// The client (src/adapters/wordpress.ts interpreterWoo) saves the link "à retrouver" on
// 503, 502 and 504: step 84 is never blocked by WooCommerce being unreachable.
//
// Env: N8N_WOO_URL, N8N_LECTURE_SECRET (the shared secret n8n's `lumecav-webhook` credential
// checks, as lire-document), SHOP_HOSTS (comma list of the shop's hosts, e.g.
// "cbdoo.fr,www.cbdoo.fr"). Any of the three missing: 503. SHOP_HOSTS is required on
// purpose: a slug from another site could match a different product of ours.

export const MESSAGE_NON_RELIE = 'WooCommerce pas encore relié';
export const MESSAGE_INTROUVABLE = 'Aucun produit WooCommerce trouvé pour ce lien';
export const MESSAGE_LIEN_INVALIDE = 'Lien fiche WordPress non reconnu';

/** n8n's own WooCommerce call stops at 15 s. */
export const DELAI_MS = 20_000;

export type LienProduit = { slug: string } | { id: string };

/**
 * A pasted link to what the lookup asks for. Same rule as src/adapters/wordpress.ts
 * analyserLienProduit (tests/wordpress.test.ts keeps the two identical): the public product
 * page `…/produit/<slug>/`, the short link `?p=<id>`, the edit link `post.php?post=<id>`.
 */
export function analyserLienProduit(lien: string | null | undefined): LienProduit | null {
  let url: URL;
  try {
    url = new URL(String(lien ?? '').trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const id = url.searchParams.get('p') ?? (/\/post\.php$/.test(url.pathname) ? url.searchParams.get('post') : null);
  if (id !== null) return /^\d{1,12}$/.test(id) ? { id } : null;
  const m = url.pathname.match(/\/produit\/(?:[^/]+\/)*([^/]+)\/?$/i);
  const slug = m?.[1]?.toLowerCase();
  return slug && /^[a-z0-9%_-]{1,200}$/.test(slug) ? { slug } : null;
}

/** SHOP_HOSTS as a list of lower-case host names. Empty when unset. */
export function hotesBoutique(valeur: string | undefined): string[] {
  return String(valeur ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

/** True when the link's host is one of the shop's. */
export function hoteAutorise(lien: string, hotes: readonly string[]): boolean {
  try {
    return hotes.includes(new URL(lien.trim()).hostname.toLowerCase());
  } catch {
    return false;
  }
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
  env(cle: string): string | undefined;
  /** POST to n8n. Throws on a network failure; an `AbortError` DOMException on timeout. */
  n8n(url: string, secret: string, corps: unknown, delaiMs: number): Promise<ReponseN8n>;
  /** Server log. Receives statuses only, never the secret. */
  journal(message: string): void;
}

export interface Resultat {
  statut: number;
  corps: Record<string, unknown>;
}

const r = (statut: number, corps: Record<string, unknown>): Resultat => ({ statut, corps });

/**
 * n8n's answer to the function's answer. The workflow answers 200 `{ trouve: true, id,
 * statut, nom }` or 200 `{ trouve: false }`; a 404 from n8n itself means the workflow is not
 * active (its webhook is not registered), which is "not configured", never "no product".
 * Only whitelisted fields go back to the browser.
 */
export function reponseN8n(rep: ReponseN8n): Resultat {
  if (rep.statut === 404) return r(503, { message: MESSAGE_NON_RELIE });
  if (rep.statut < 200 || rep.statut >= 300) {
    return r(502, { message: 'service WooCommerce HTTP ' + rep.statut });
  }
  let brut: unknown = null;
  try {
    brut = rep.texte.length <= 100_000 ? JSON.parse(rep.texte) : null;
  } catch {
    brut = null;
  }
  const o = (brut && typeof brut === 'object' && !Array.isArray(brut) ? brut : null) as Record<string, unknown> | null;
  if (!o) return r(502, { message: 'réponse WooCommerce illisible' });
  if (o.trouve === false) return r(404, { message: MESSAGE_INTROUVABLE });
  const id = typeof o.id === 'number' && Number.isInteger(o.id) ? String(o.id) : typeof o.id === 'string' ? o.id.trim() : '';
  if (o.trouve !== true || !/^\d{1,12}$/.test(id)) return r(502, { message: 'réponse WooCommerce illisible' });
  const corps: Record<string, unknown> = { id };
  if (typeof o.statut === 'string') corps.statut = o.statut.slice(0, 40);
  if (typeof o.nom === 'string') corps.nom = o.nom.slice(0, 300);
  return r(200, corps);
}

export async function traiter(methode: string, corps: unknown, dep: Dependances): Promise<Resultat> {
  if (methode !== 'POST') return r(405, { message: 'POST attendu' });
  if (!(await dep.appelant())) return r(401, { message: 'Connexion requise' });
  if (!(await dep.peutModifierK())) return r(403, { message: 'Écran K non modifiable' });

  const lien = corps && typeof corps === 'object' ? (corps as { lien?: unknown }).lien : undefined;
  if (typeof lien !== 'string' || lien.length > 1000) return r(400, { message: MESSAGE_LIEN_INVALIDE });
  const cible = analyserLienProduit(lien);
  if (!cible) return r(400, { message: MESSAGE_LIEN_INVALIDE });

  const url = dep.env('N8N_WOO_URL') ?? '';
  const secret = dep.env('N8N_LECTURE_SECRET') ?? '';
  const hotes = hotesBoutique(dep.env('SHOP_HOSTS'));
  if (!url || !secret || hotes.length === 0) return r(503, { message: MESSAGE_NON_RELIE });
  if (!hoteAutorise(lien, hotes)) {
    return r(400, { message: 'Lien hors de la boutique : ' + hotes.join(' ou ') });
  }

  try {
    const rep = await dep.n8n(url, secret, cible, DELAI_MS);
    const res = reponseN8n(rep);
    if (res.statut >= 500) dep.journal('woo-produit: n8n a répondu HTTP ' + rep.statut);
    return res;
  } catch (e) {
    const expire = e instanceof Error && e.name === 'AbortError';
    dep.journal('woo-produit: ' + (expire ? 'délai dépassé' : 'n8n injoignable'));
    return expire
      ? r(504, { message: 'service WooCommerce : délai dépassé' })
      : r(502, { message: 'service WooCommerce injoignable' });
  }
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
