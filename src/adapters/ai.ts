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
 */

/** `{ points, date, relance? }`, the shape the mockup stores in `verifIA` and `controle2`. */
export interface RapportIA {
  points: string[];
  date: string;
  relance?: boolean;
}

export interface AiDriver {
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

const DRIVERS: Record<string, () => AiDriver> = {
  fixtures: () => new FixturesAiDriver(),
};

/** `VITE_AI_DRIVER=fixtures`. */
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
