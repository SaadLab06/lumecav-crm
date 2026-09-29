/**
 * WordPress / WooCommerce. PLAN.md section 6, gap P1-1 (wave 14, docs/wave14/woo.md).
 *
 * Read only by design. The spec never has the CRM write to WordPress, so this interface
 * has no publish method: adding one later would be a new capability, not a missing
 * implementation.
 *
 * Step 84 (spec card 84): "le CRM interroge l'API WooCommerce et récupère l'ID produit". The
 * CRM never invents that ID. Until wave 14 the local driver was a port of the mockup's own
 * helper (maquette-31 line 443), a hash of the link's slug, and live saved those made-up
 * numbers; since wave 13 the sales export matches on them (migration 0736 now ignores them,
 * see fiche_produit.id_woo_verifie). tests/wordpress.test.ts keeps that helper out of src/.
 * Now a lookup has four outcomes:
 *
 *   trouve        WooCommerce answered with the product: the ID is stored verified.
 *   introuvable   WooCommerce answered that no product sits behind the link: step 84 refused,
 *                 as the spec says.
 *   non_relie     WooCommerce could not be asked (no read-only key yet, or the service is
 *                 down): the link is saved with no ID, "à retrouver", and the fiche offers
 *                 "Retrouver l'ID produit WooCommerce" later. Step 84 is never blocked by it.
 *   lien_invalide the text is not a product link the lookup understands.
 *
 * Two drivers, `VITE_WP_DRIVER`:
 *   noop     (default) never reaches WooCommerce: every valid link is non_relie.
 *   serveur  asks the Edge Function `woo-produit`, which checks the caller and asks the n8n
 *            workflow `woo-produit` (WooCommerce REST, read-only key). It answers 503 until
 *            that is configured, which maps to non_relie.
 */

export type ResolutionWoo =
  | { etat: 'trouve'; id: string; nom?: string; statut?: string }
  | { etat: 'introuvable' }
  | { etat: 'non_relie'; raison: string }
  | { etat: 'lien_invalide'; message?: string };

export interface WordPressDriver {
  /** True when a lookup can reach the server at all (driver `serveur`). */
  readonly relie: boolean;
  resolveProductId(lien: string): Promise<ResolutionWoo>;
}

export const RAISON_NON_RELIE = 'WooCommerce pas encore relié';
export const RAISON_WOO_INDISPONIBLE = 'service WooCommerce indisponible';
export const MESSAGE_INTROUVABLE = 'Aucun produit WooCommerce trouvé pour ce lien';
export const MESSAGE_LIEN_INVALIDE =
  "Lien fiche WordPress non reconnu : collez l'adresse de la fiche (…/produit/<nom>/) ou son lien d'édition (post.php?post=<ID>)";

/** What the lookup can ask WooCommerce for: a product slug, or a post ID. */
export type LienProduit = { slug: string } | { id: string };

/**
 * A pasted link to what the lookup asks for. Three shapes: the public product page
 * `…/produit/<slug>/` (a category segment in between is allowed), the short link `?p=<id>`,
 * and the WordPress edit link `post.php?post=<id>`, which is all a draft has. `null` for
 * anything else. The host is checked separately (refusLien). supabase/functions/woo-produit/
 * logique.ts holds the same function for the server; tests/wordpress.test.ts keeps the two
 * identical.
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

/**
 * The link as step 84 saves it: trimmed, and `http://` upgraded to `https://` (the shop only
 * serves https; the page checks of steps 85 and 92 fetch https only, and an http link would
 * be reported as outside the shop).
 */
export function normaliserLien(lien: string | null | undefined): string {
  return String(lien ?? '')
    .trim()
    .replace(/^http:\/\//i, 'https://');
}

/**
 * True for a WordPress edit link (`post.php?post=<ID>`) or short link (`?p=<ID>`), all a draft
 * has. After En ligne such a link may still be replaced by the page's address (0736
 * k_lien_modifier), since the sheet's link must end up the public page.
 */
export function estLienEdition(lien: string | null | undefined): boolean {
  const a = analyserLienProduit(lien);
  return a !== null && 'id' in a;
}

/**
 * The shop's hosts. Browser side from VITE_SHOP_HOSTS, else the mockup's cbdoo.fr (checked on
 * the live shop, docs/gaps.md P1-1); server side from SHOP_HOSTS (woo-produit). A link to
 * another site is refused before any lookup, as the mockup's cbdoo.fr pattern did: a slug
 * from elsewhere could name a different product of ours.
 */
export const HOTES_BOUTIQUE_DEFAUT = 'cbdoo.fr,www.cbdoo.fr';

export function hotesBoutique(valeur: string | null | undefined): string[] {
  return String(valeur ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

/** `lien_invalide` (with the reason) for a link the lookup cannot use, `null` when it can. */
export function refusLien(lien: string, hotes: readonly string[]): ResolutionWoo | null {
  if (!analyserLienProduit(lien)) return { etat: 'lien_invalide' };
  const hote = new URL(lien.trim()).hostname.toLowerCase();
  if (hotes.length > 0 && !hotes.includes(hote)) {
    return { etat: 'lien_invalide', message: 'Lien hors de la boutique : ' + hotes.join(' ou ') };
  }
  return null;
}

function hotesClient(): string[] {
  return hotesBoutique(String(import.meta.env.VITE_SHOP_HOSTS ?? HOTES_BOUTIQUE_DEFAUT));
}

/**
 * woo-produit's answer (HTTP status or null when unreachable, parsed body) to an outcome.
 * Never throws: only a 2xx with a numeric `id` is `trouve`, only a 404 is `introuvable`;
 * everything else leaves the ID to be found later.
 */
export function interpreterWoo(statut: number | null, corps: unknown): ResolutionWoo {
  const r = (corps && typeof corps === 'object' ? corps : {}) as Record<string, unknown>;
  if (statut !== null && statut >= 200 && statut < 300) {
    const id = typeof r.id === 'number' ? String(r.id) : typeof r.id === 'string' ? r.id.trim() : '';
    if (!/^\d{1,12}$/.test(id)) return { etat: 'non_relie', raison: RAISON_WOO_INDISPONIBLE };
    return {
      etat: 'trouve',
      id,
      nom: typeof r.nom === 'string' ? r.nom : undefined,
      statut: typeof r.statut === 'string' ? r.statut : undefined,
    };
  }
  if (statut === 404) return { etat: 'introuvable' };
  if (statut === 400) {
    const message = typeof r.message === 'string' && r.message.trim() ? r.message.trim().slice(0, 200) : undefined;
    return message ? { etat: 'lien_invalide', message } : { etat: 'lien_invalide' };
  }
  return { etat: 'non_relie', raison: statut === 503 ? RAISON_NON_RELIE : RAISON_WOO_INDISPONIBLE };
}

export class NoopWordPressDriver implements WordPressDriver {
  readonly relie: boolean = false;

  resolveProductId(lien: string): Promise<ResolutionWoo> {
    return Promise.resolve(refusLien(lien, hotesClient()) ?? { etat: 'non_relie', raison: RAISON_NON_RELIE });
  }
}

export class ServeurWordPressDriver implements WordPressDriver {
  readonly relie: boolean = true;

  async resolveProductId(lien: string): Promise<ResolutionWoo> {
    const refus = refusLien(lien, hotesClient());
    if (refus) return refus;
    try {
      // Imported here so the pure helpers above stay testable without a Supabase client.
      const { supabase } = await import('@/lib/supabase');
      const { data, error, response } = await supabase.functions.invoke('woo-produit', { body: { lien: lien.trim() } });
      if (!error) return interpreterWoo(response?.status ?? 200, data);
      const contexte = (error as { context?: unknown }).context;
      const http = contexte instanceof Response ? contexte : null;
      const corps: unknown = http ? await http.clone().json().catch(() => null) : null;
      return interpreterWoo(http ? http.status : null, corps);
    } catch {
      return interpreterWoo(null, null);
    }
  }
}

const DRIVERS: Record<string, () => WordPressDriver> = {
  noop: () => new NoopWordPressDriver(),
  serveur: () => new ServeurWordPressDriver(),
};

/** `VITE_WP_DRIVER=noop` (default) or `serveur`. */
export function wordpressDriver(): WordPressDriver {
  const nom = String(import.meta.env.VITE_WP_DRIVER ?? 'noop');
  const fabrique = DRIVERS[nom];
  if (!fabrique) {
    console.warn('VITE_WP_DRIVER inconnu : ' + nom + '. Retour au driver noop.');
    return new NoopWordPressDriver();
  }
  return fabrique();
}

export const wordpress = wordpressDriver();
