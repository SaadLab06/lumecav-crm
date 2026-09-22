/**
 * WordPress. PLAN.md section 6.
 *
 * Read only by design. The spec never has the CRM write to WordPress, so this interface
 * has no publish method: adding one later would be a new capability, not a missing
 * implementation.
 *
 * The local driver is the mockup's `idWooDepuisLien` (line 443) ported character for
 * character, including the little rolling hash, so step 84's "the CRM refuses if the link
 * does not resolve" branch is exercisable offline and deterministically.
 */

export interface WordPressDriver {
  resolveProductId(lien: string): Promise<string | null>;
}

/** The mockup's `idWooDepuisLien`. Deterministic, no network, no account. */
export function idWooDepuisLien(lien: string | null | undefined): string | null {
  const m = String(lien ?? '').match(/cbdoo\.fr\/produit\/([a-z0-9-]+)/i);
  const slug = m?.[1];
  if (!slug) return null;
  let h = 0;
  for (const ch of slug) h = (h * 31 + ch.charCodeAt(0)) % 9000;
  return String(1000 + h);
}

export class NoopWordPressDriver implements WordPressDriver {
  resolveProductId(lien: string): Promise<string | null> {
    return Promise.resolve(idWooDepuisLien(lien));
  }
}

const DRIVERS: Record<string, () => WordPressDriver> = {
  noop: () => new NoopWordPressDriver(),
};

/** `VITE_WP_DRIVER=noop`. `woocommerce` is not implemented. */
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
