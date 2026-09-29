import { describe, expect, it } from 'vitest';
import {
  ETATS_PRIX,
  SEUIL_STATUT_ORANGE,
  aFaireFiches,
  comparaisonsSansDernier,
  dernierPrixConnu,
  joursDepuisStatut,
  peutMettreEnLigne,
  prixComplets,
  prixParGramme,
  transitionsFiche,
} from '@/domain/prix';
import type { ComparaisonPrix, EtatFiche, Prix } from '@/domain/prix';
import { STATUTS_FICHE, VARIATIONS } from '@/domain/constants';

/**
 * Pure functions only, no DB and no React: reads `src/domain/prix.ts` in isolation, the
 * same way a future Supabase Edge Function will. PLAN.md risk R2.
 */

const PRIX_COMPLETS: Prix = { '1': 8, '4': 28, '10': 60, '20': 100, '50': 220, '100': 400 };

describe('prixParGramme', () => {
  for (const taille of VARIATIONS) {
    it(`computes the per-gram price for the ${taille} g size`, () => {
      const prix: Prix = { [String(taille)]: taille * 2 };
      expect(prixParGramme(prix, taille)).toBeCloseTo(2, 10);
    });
  }

  it('is null when the size has no price yet', () => {
    expect(prixParGramme({}, 1)).toBeNull();
    expect(prixParGramme(null, 10)).toBeNull();
  });

  it('is null for a zero or negative price', () => {
    expect(prixParGramme({ '4': 0 }, 4)).toBeNull();
    expect(prixParGramme({ '4': -5 }, 4)).toBeNull();
  });
});

describe('prixComplets', () => {
  it('is true once all six sizes have a positive price', () => {
    expect(prixComplets(PRIX_COMPLETS)).toBe(true);
  });

  it('rejects a partially filled set', () => {
    const { '100': _cent, ...partiel } = PRIX_COMPLETS;
    expect(prixComplets(partiel)).toBe(false);
  });

  it('rejects null or empty', () => {
    expect(prixComplets(null)).toBe(false);
    expect(prixComplets({})).toBe(false);
  });

  it('a zero price does not count as filled', () => {
    expect(prixComplets({ ...PRIX_COMPLETS, '1': 0 })).toBe(false);
  });
});

describe('peutMettreEnLigne', () => {
  it('refuses when photos are OK but prices are only proposed', () => {
    expect(peutMettreEnLigne({ statut: 'Photos OK', prix_etat: 'proposé' })).toBe(false);
  });

  it('refuses when prices are validated but the status is still Fiche rédigée', () => {
    expect(peutMettreEnLigne({ statut: 'Fiche rédigée', prix_etat: 'validé' })).toBe(false);
  });

  it('allows it once photos are OK and prices are validated', () => {
    expect(peutMettreEnLigne({ statut: 'Photos OK', prix_etat: 'validé' })).toBe(true);
  });

  it('refuses with no price state at all', () => {
    expect(peutMettreEnLigne({ statut: 'Photos OK', prix_etat: null })).toBe(false);
  });
});

describe('transitionsFiche', () => {
  function arc(id: string, sens: 'avant' | 'arriere') {
    const a = transitionsFiche.find((x) => x.id === id && x.sens === sens);
    if (!a) throw new Error(`no arc ${id}/${sens}`);
    return a;
  }

  const etat = (partial: Partial<EtatFiche>): EtatFiche => ({
    statut: 'Caractéristiques remplies',
    prixEtat: 'à proposer',
    ...partial,
  });

  it('k_nom_valide fires only from Caractéristiques remplies', () => {
    const a = arc('k_nom_valide', 'avant');
    expect(a.guard(etat({ statut: 'Caractéristiques remplies' }))).toBe(true);
    expect(a.guard(etat({ statut: 'Nom validé' }))).toBe(false);
  });

  it('k_corriger_fiche (cible Caractéristiques remplies) only while the sheet is not yet written', () => {
    const a = transitionsFiche.find((x) => x.id === 'k_corriger_fiche' && x.a === 'Caractéristiques remplies');
    expect(a?.guard(etat({ statut: 'Nom validé' }))).toBe(true);
    expect(a?.guard(etat({ statut: 'Fiche rédigée' }))).toBe(false);
  });

  it('k_fiche_redigee fires only from Nom validé', () => {
    const a = arc('k_fiche_redigee', 'avant');
    expect(a.guard(etat({ statut: 'Nom validé' }))).toBe(true);
    expect(a.guard(etat({ statut: 'Caractéristiques remplies' }))).toBe(false);
  });

  it('k_corriger_fiche (cible Nom validé) requires an exact status match on Fiche rédigée', () => {
    const a = transitionsFiche.find((x) => x.id === 'k_corriger_fiche' && x.a === 'Nom validé');
    expect(a?.guard(etat({ statut: 'Fiche rédigée' }))).toBe(true);
    expect(a?.guard(etat({ statut: 'Photos OK' }))).toBe(false);
  });

  it('k_photos_ok fires only from Fiche rédigée', () => {
    const a = arc('k_photos_ok', 'avant');
    expect(a.guard(etat({ statut: 'Fiche rédigée' }))).toBe(true);
    expect(a.guard(etat({ statut: 'Photos OK' }))).toBe(false);
  });

  it('k_corriger_photos (k_corriger_fiche cible Fiche rédigée) is only offered while prix_etat is à proposer', () => {
    const a = transitionsFiche.find((x) => x.id === 'k_corriger_fiche' && x.a === 'Fiche rédigée');
    expect(a?.guard(etat({ statut: 'Photos OK', prixEtat: 'à proposer' }))).toBe(true);
    expect(a?.guard(etat({ statut: 'Photos OK', prixEtat: 'proposé' }))).toBe(false);
    expect(a?.guard(etat({ statut: 'Photos OK', prixEtat: 'validé' }))).toBe(false);
  });

  it('k_en_ligne requires Photos OK and validated prices', () => {
    const a = arc('k_en_ligne', 'avant');
    expect(a.guard(etat({ statut: 'Photos OK', prixEtat: 'validé' }))).toBe(true);
    expect(a.guard(etat({ statut: 'Photos OK', prixEtat: 'proposé' }))).toBe(false);
    expect(a.guard(etat({ statut: 'Fiche rédigée', prixEtat: 'validé' }))).toBe(false);
  });

  it('k_termine fires only from En ligne', () => {
    const a = arc('k_termine', 'avant');
    expect(a.guard(etat({ statut: 'En ligne' }))).toBe(true);
    expect(a.guard(etat({ statut: 'Photos OK' }))).toBe(false);
  });

  it('k_proposer_prix fires only from à proposer, and only once the sheet is at Photos OK', () => {
    const a = arc('k_proposer_prix', 'avant');
    expect(a.guard(etat({ statut: 'Photos OK', prixEtat: 'à proposer' }))).toBe(true);
    expect(a.guard(etat({ statut: 'Photos OK', prixEtat: 'proposé' }))).toBe(false);
    // prix_etat defaults to 'à proposer' from the sheet's creation (0005): the status is
    // what says the price step has been reached. Same guard as k_proposer_prix in 0707.
    expect(a.guard(etat({ statut: 'Caractéristiques remplies', prixEtat: 'à proposer' }))).toBe(false);
    expect(a.guard(etat({ statut: 'Fiche rédigée', prixEtat: 'à proposer' }))).toBe(false);
  });

  it('k_corriger_prix_proposes fires only from proposé', () => {
    const a = arc('k_corriger_prix_proposes', 'arriere');
    expect(a.guard(etat({ prixEtat: 'proposé' }))).toBe(true);
    expect(a.guard(etat({ prixEtat: 'à proposer' }))).toBe(false);
  });

  it('k_valider_prix fires only from proposé', () => {
    const a = arc('k_valider_prix', 'avant');
    expect(a.guard(etat({ prixEtat: 'proposé' }))).toBe(true);
    expect(a.guard(etat({ prixEtat: 'validé' }))).toBe(false);
  });

  it('k_corriger_prix_valides fires only from validé and only while not yet live', () => {
    const a = arc('k_corriger_prix_valides', 'arriere');
    expect(a.guard(etat({ statut: 'Photos OK', prixEtat: 'validé' }))).toBe(true);
    expect(a.guard(etat({ statut: 'En ligne', prixEtat: 'validé' }))).toBe(false);
    expect(a.guard(etat({ statut: 'Terminé', prixEtat: 'validé' }))).toBe(false);
    expect(a.guard(etat({ statut: 'Photos OK', prixEtat: 'proposé' }))).toBe(false);
  });
});

describe('aFaireFiches, the K nav badge', () => {
  /** The mockup's `aFaire('K')`, line 1603, transcribed with its role branches. */
  function aFaireMaquette(fiches: EtatFiche[], r: string): number {
    let n = 0;
    if (r === 'Gauthier' || r === 'Admin')
      n += fiches.filter((x) => ['Caractéristiques remplies', 'Nom validé'].includes(x.statut)).length;
    if (r === 'Karol' || r === 'Admin')
      n += fiches.filter(
        (x) => ['Fiche rédigée', 'En ligne'].includes(x.statut) || (x.statut === 'Photos OK' && x.prixEtat !== 'proposé'),
      ).length;
    if (r === 'Lukasz' || r === 'Admin') n += fiches.filter((x) => x.prixEtat === 'proposé').length;
    return n;
  }

  // Every state the product sheet ladder can actually reach: the price axis only moves once
  // the sheet is at Photos OK, and a sheet only goes live with validated prices.
  const atteignables: EtatFiche[] = [
    { statut: 'Caractéristiques remplies', prixEtat: 'à proposer' },
    { statut: 'Nom validé', prixEtat: 'à proposer' },
    { statut: 'Fiche rédigée', prixEtat: 'à proposer' },
    { statut: 'Photos OK', prixEtat: 'à proposer' },
    { statut: 'Photos OK', prixEtat: 'proposé' },
    { statut: 'Photos OK', prixEtat: 'validé' },
    { statut: 'En ligne', prixEtat: 'validé' },
    { statut: 'Terminé', prixEtat: 'validé' },
  ];

  for (const role of ['Lukasz', 'Karol', 'LUMECAV', 'Gauthier', 'Jay', 'Admin']) {
    it(`gives ${role} the mockup's count, state by state and in total`, () => {
      for (const e of atteignables) expect(aFaireFiches([e], role), `${e.statut} / ${e.prixEtat}`).toBe(aFaireMaquette([e], role));
      expect(aFaireFiches(atteignables, role)).toBe(aFaireMaquette(atteignables, role));
    });
  }

  it('counts nothing without a role', () => {
    expect(aFaireFiches(atteignables, null)).toBe(0);
  });

  it('never enables two forward edges in a reachable state, so Admin is a plain count', () => {
    for (const e of atteignables) {
      const avant = transitionsFiche.filter((a) => a.sens === 'avant' && a.guard(e));
      expect(avant.length, `${e.statut} / ${e.prixEtat}`).toBeLessThanOrEqual(1);
    }
  });

  it('lists every reachable state', () => {
    // A new status or price state must be added to `atteignables` above, or the parity
    // tests stop covering it.
    expect(new Set(atteignables.map((e) => e.statut))).toEqual(new Set(STATUTS_FICHE));
    expect(new Set(atteignables.map((e) => e.prixEtat))).toEqual(new Set(ETATS_PRIX));
  });
});

describe('joursDepuisStatut', () => {
  it('is zero when statut_depuis is null', () => {
    expect(joursDepuisStatut({ statut_depuis: null }, '2026-09-22')).toBe(0);
  });

  it('is zero the same day', () => {
    expect(joursDepuisStatut({ statut_depuis: '2026-09-22' }, '2026-09-22')).toBe(0);
  });

  it('crosses the orange threshold at one full day', () => {
    const jours = joursDepuisStatut({ statut_depuis: '2026-09-21' }, '2026-09-22');
    expect(jours).toBe(1);
    expect(jours >= SEUIL_STATUT_ORANGE).toBe(true);
  });

  it('stays under the threshold the day before', () => {
    const jours = joursDepuisStatut({ statut_depuis: '2026-09-22' }, '2026-09-22');
    expect(jours >= SEUIL_STATUT_ORANGE).toBe(false);
  });

  it('counts several days', () => {
    expect(joursDepuisStatut({ statut_depuis: '2026-09-15' }, '2026-09-22')).toBe(7);
  });
});

describe('dernierPrixConnu, step 8 (wave 14 P3-3 a)', () => {
  const fige = (dernier: number | null): ComparaisonPrix => ({ ligne_id: 'l', ref: 'AMN', prix: 0.45, dernier, res: 'écart' });
  const ancien: ComparaisonPrix = { ligne_id: 'l', ref: 'AMN', prix: 0.45, res: 'OK' };

  it('the price frozen at the click wins over today s derivation', () => {
    expect(dernierPrixConnu(fige(0.4), { AMN: 0.45 })).toEqual({ prix: 0.4 });
    expect(dernierPrixConnu(fige(0.4), undefined)).toEqual({ prix: 0.4 });
    expect(dernierPrixConnu(fige(null), { AMN: 0.45 })).toEqual({ prix: null });
  });

  it('an order validated before 0734 falls back to the derivation, nothing while it loads', () => {
    expect(dernierPrixConnu(ancien, undefined)).toBeUndefined();
    expect(dernierPrixConnu(ancien, { AMN: 0.4 })).toEqual({ prix: 0.4 });
    expect(dernierPrixConnu(ancien, {})).toEqual({ prix: null });
  });

  it('the derivation is only fetched for such an order', () => {
    expect(comparaisonsSansDernier([fige(0.4), fige(null)])).toBe(false);
    expect(comparaisonsSansDernier([fige(0.4), ancien])).toBe(true);
    expect(comparaisonsSansDernier([])).toBe(false);
  });
});
