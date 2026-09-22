import { describe, expect, it } from 'vitest';
import {
  alertesFinVariete,
  aRamener,
  compositionActive,
  exploserBoxProduit,
  fermetureGroupe,
  grammesVendus,
  joursRestants,
  repartitionProposee,
  ruptureEstimee,
  stockParRef,
  vendable,
  ventesDepuisOui,
  vitesseDeVente,
} from '@/domain/stock';
import type { CompositionDatee, MouvementStock, SachetVendable, VenteStock } from '@/domain/stock';
import { GRAMMAGE, MAX_LOCAL } from '@/domain/constants';
import type { Categorie } from '@/domain/constants';

/**
 * Pure functions only, no DB and no React: reads `src/domain/stock.ts` in isolation, the
 * same way a future Supabase Edge Function will. PLAN.md risk R2.
 */

/**
 * Reproduces the movement shape `supabase/seed.sql`'s `mk()` block writes for one batch:
 * every bag enters "Au box" (step 96), the ones that are not staying there leave the box
 * and enter local the next day (step 95), and an empty bag exits local on its own date
 * (step 102). Lets the local/box math be asserted against the seeded totals without a
 * database.
 */
function batchMouvements(
  ref: string,
  grammage: number,
  nLocal: number,
  nBox: number,
  nVide: number,
): MouvementStock[] {
  const total = nLocal + nBox + nVide;
  const mouvements: MouvementStock[] = [];
  for (let i = 1; i <= total; i += 1) {
    const auBox = i > nVide + nLocal;
    mouvements.push({ ref_cbdoo: ref, lieu: 'box', type: 'entrée box', grammes: grammage });
    if (!auBox) {
      mouvements.push({ ref_cbdoo: ref, lieu: 'box', type: 'sortie box', grammes: grammage });
      mouvements.push({ ref_cbdoo: ref, lieu: 'local', type: 'entrée local', grammes: grammage });
    }
    if (i <= nVide) {
      mouvements.push({ ref_cbdoo: ref, lieu: 'local', type: 'sortie vide', grammes: grammage });
    }
  }
  return mouvements;
}

describe('stockParRef', () => {
  // supabase/seed.sql section 6, one config per seeded reference.
  it('sums the seeded AMNESIA batch to 250 g, all local', () => {
    const stock = stockParRef(batchMouvements('AMNESIA', 250, 1, 0, 39));
    expect(stock.AMNESIA).toEqual({ local: 250, box: 0, total: 250 });
  });

  it('sums the seeded GELATO batch to 5000 g, split local and box', () => {
    const stock = stockParRef(batchMouvements('GELATO', 500, 2, 8, 0));
    expect(stock.GELATO).toEqual({ local: 1000, box: 4000, total: 5000 });
  });

  it('sums the seeded TARMAC batch to 750 g, split local and box', () => {
    const stock = stockParRef(batchMouvements('TARMAC', 250, 1, 2, 29));
    expect(stock.TARMAC).toEqual({ local: 250, box: 500, total: 750 });
  });

  it('sums the seeded ZKITTLEZ batch to 4000 g, split local and box', () => {
    const stock = stockParRef(batchMouvements('ZKITTLEZ', 250, 2, 14, 0));
    expect(stock.ZKITTLEZ).toEqual({ local: 500, box: 3500, total: 4000 });
  });

  it('a local scan transfer leaves total stock unchanged', () => {
    const avant = stockParRef([{ ref_cbdoo: 'X', lieu: 'box', type: 'entrée box', grammes: 250 }]);
    expect(avant.X?.total).toBe(250);

    // step 95: box exit + local entry, the two movements one scan logs.
    const apres = stockParRef([
      { ref_cbdoo: 'X', lieu: 'box', type: 'entrée box', grammes: 250 },
      { ref_cbdoo: 'X', lieu: 'box', type: 'sortie box', grammes: 250 },
      { ref_cbdoo: 'X', lieu: 'local', type: 'entrée local', grammes: 250 },
    ]);
    expect(apres.X).toEqual({ local: 250, box: 0, total: 250 });
  });

  it('excludes special (small bud / trim) movements from the sum', () => {
    const stock = stockParRef([
      { ref_cbdoo: 'X', lieu: 'local', type: 'entrée local', grammes: 250 },
      { ref_cbdoo: 'X', lieu: 'local', type: 'entrée small bud', grammes: 40, special: true },
    ]);
    expect(stock.X).toEqual({ local: 250, box: 0, total: 250 });
  });

  it('ignores a movement type outside both signed lists', () => {
    const stock = stockParRef([
      { ref_cbdoo: 'X', lieu: 'local', type: 'reconditionnement small bud / trim', grammes: 30 },
    ]);
    expect(stock.X).toBeUndefined();
  });
});

describe('vendable', () => {
  const sachets: SachetVendable[] = [
    { poids_g: 250, ferme_oui: null },
    { poids_g: 250, ferme_oui: null },
    { poids_g: 250, ferme_oui: null },
    { poids_g: 250, ferme_oui: '2026-09-01' }, // closed by an earlier "Oui": excluded
    { poids_g: 40, ferme_oui: null, special: 'smallbud' }, // never counted
  ];

  it('is the open bags total when nothing sold since the last Oui', () => {
    expect(vendable(sachets, [], { date: '2026-09-01', seq: 0 })).toBe(750);
  });

  it('subtracts sales recorded after the last Oui', () => {
    const ventes: VenteStock[] = [
      { grammes: 200, etat: 'enregistrée', date: '2026-09-05' },
      { grammes: 999, etat: 'annulée', date: '2026-09-06' }, // not counted, not enregistrée
    ];
    expect(vendable(sachets, ventes, { date: '2026-09-01', seq: 0 })).toBe(550);
  });

  it('ignores small bud option sales for the main product figure', () => {
    const ventes: VenteStock[] = [{ grammes: 15, etat: 'enregistrée', date: '2026-09-05', option: 'smallbud' }];
    expect(vendable(sachets, ventes, { date: '2026-09-01', seq: 0 })).toBe(750);
  });

  it('never goes negative', () => {
    const ventes: VenteStock[] = [{ grammes: 5000, etat: 'enregistrée', date: '2026-09-05' }];
    expect(vendable(sachets, ventes, { date: '2026-09-01', seq: 0 })).toBe(0);
  });
});

describe('ventesDepuisOui', () => {
  it('breaks a same-day tie on seq', () => {
    const ventes: VenteStock[] = [
      { grammes: 10, etat: 'enregistrée', date: '2026-09-05', seq: 1 },
      { grammes: 20, etat: 'enregistrée', date: '2026-09-05', seq: 3 },
    ];
    expect(ventesDepuisOui(ventes, { date: '2026-09-05', seq: 2 })).toBe(20);
  });

  it('is the full total with no prior Oui', () => {
    const ventes: VenteStock[] = [{ grammes: 10, etat: 'enregistrée', date: '2026-09-05' }];
    expect(ventesDepuisOui(ventes, null)).toBe(10);
  });
});

describe('grammesVendus / vitesseDeVente', () => {
  it('has no velocity with an empty sales window', () => {
    expect(vitesseDeVente([], '2026-09-13')).toBeNull();
  });

  it('has no velocity when every sale falls outside the 30 day window', () => {
    const ventes: VenteStock[] = [{ grammes: 100, etat: 'enregistrée', date: '2026-07-01' }];
    expect(grammesVendus(ventes, '2026-09-13')).toBe(0);
    expect(vitesseDeVente(ventes, '2026-09-13')).toBeNull();
  });

  it('divides grams sold in the window by 30 days', () => {
    const ventes: VenteStock[] = [
      { grammes: 300, etat: 'enregistrée', date: '2026-09-01' },
      { grammes: 300, etat: 'enregistrée', date: '2026-09-10' },
    ];
    expect(vitesseDeVente(ventes, '2026-09-13')).toBeCloseTo(20, 10);
  });
});

describe('joursRestants / ruptureEstimee', () => {
  it('is null with no velocity', () => {
    expect(joursRestants(1000, null)).toBeNull();
  });

  it('crosses the 14 day risk threshold', () => {
    expect(joursRestants(1400, 100)).toBe(14);
    expect(ruptureEstimee(1400, [{ grammes: 3000, etat: 'enregistrée', date: '2026-09-12' }], '2026-09-13').risque).toBe(true);

    expect(joursRestants(1500, 100)).toBe(15);
    expect(ruptureEstimee(1500, [{ grammes: 3000, etat: 'enregistrée', date: '2026-09-12' }], '2026-09-13').risque).toBe(false);
  });

  it('estimates a rupture date from today plus the days remaining', () => {
    const ventes: VenteStock[] = [{ grammes: 300, etat: 'enregistrée', date: '2026-09-12' }];
    // vitesse = 300 / 30 = 10 g/j ; stock 100 g -> 10 j restants
    const r = ruptureEstimee(100, ventes, '2026-09-13');
    expect(r.vitesse).toBe(10);
    expect(r.jours).toBe(10);
    expect(r.date).toBe('2026-09-23');
    expect(r.risque).toBe(true);
  });
});

describe('repartitionProposee', () => {
  const cas: readonly [Categorie, number][] = [
    ['Cher', GRAMMAGE.Cher],
    ['Moyen', GRAMMAGE.Moyen],
    ['Destock', GRAMMAGE.Destock],
  ];

  for (const [categorie, grammage] of cas) {
    it(`caps ${categorie} local stock at ${MAX_LOCAL[categorie]} g, which is 2 bags of ${grammage} g`, () => {
      expect(repartitionProposee(categorie, grammage, 40)).toEqual({ local: 2, box: 38 });
    });
  }

  it('never proposes more local bags than the batch has', () => {
    expect(repartitionProposee('Cher', GRAMMAGE.Cher, 1)).toEqual({ local: 1, box: 0 });
  });

  it('falls back to the category default grammage when none is given', () => {
    expect(repartitionProposee('Moyen', 0, 10)).toEqual({ local: 2, box: 8 });
  });
});

describe('alertesFinVariete', () => {
  it('fires the 10 percent trigger', () => {
    const r = alertesFinVariete(90, 1000, 5, false);
    expect(r).toEqual({ declenchee: true, motif: 'dix_pourcent' });
  });

  it('fires the 2 sachets trigger when above 10 percent but down to 2 bags', () => {
    const r = alertesFinVariete(400, 1000, 2, false);
    expect(r).toEqual({ declenchee: true, motif: 'deux_sachets' });
  });

  it('does not fire above both thresholds', () => {
    const r = alertesFinVariete(500, 1000, 5, false);
    expect(r).toEqual({ declenchee: false, motif: null });
  });

  it('is capped at one alert per reference until the flag is cleared', () => {
    const r = alertesFinVariete(10, 1000, 1, true);
    expect(r).toEqual({ declenchee: false, motif: null });
  });

  it('never fires with zero non-empty bags (rupture, not "fin proche")', () => {
    const r = alertesFinVariete(0, 1000, 0, false);
    expect(r).toEqual({ declenchee: false, motif: null });
  });
});

describe('fermetureGroupe', () => {
  it('computes the exit movement and the écart', () => {
    const groupe = [{ poidsG: 100 }, { poidsG: 100 }];
    const r = fermetureGroupe(groupe, 20, 50, 10);
    // poidsGroupe 200, attendu 200 - 20 = 180, écart 180 - 60 = 120, sortie 200 - 60 = 140
    expect(r).toEqual({ grammesSortie: 140, attenduG: 180, ecartG: 120 });
  });

  it('never lets the exit movement go negative', () => {
    const groupe = [{ poidsG: 50 }];
    const r = fermetureGroupe(groupe, 0, 40, 40);
    expect(r.grammesSortie).toBe(0);
  });

  it('never lets attendu go negative when sales exceed the group weight', () => {
    const groupe = [{ poidsG: 50 }];
    const r = fermetureGroupe(groupe, 999, 0, 0);
    expect(r.attenduG).toBe(0);
  });
});

describe('exploserBoxProduit', () => {
  const compositions: CompositionDatee[] = [
    { date: '2026-08-15', lignes: [{ ref_cbdoo: 'AMNESIA', grammes: 10 }] },
    { date: '2026-09-01', lignes: [{ ref_cbdoo: 'AMNESIA', grammes: 15 }, { ref_cbdoo: 'GELATO', grammes: 5 }] },
  ];

  it('uses the composition active on the sale date, not the current one', () => {
    expect(exploserBoxProduit('2026-08-20', compositions)).toEqual([{ ref_cbdoo: 'AMNESIA', grammes: 10 }]);
  });

  it('uses the latest composition for a sale after every dated change', () => {
    expect(exploserBoxProduit('2026-09-13', compositions)).toEqual([
      { ref_cbdoo: 'AMNESIA', grammes: 15 },
      { ref_cbdoo: 'GELATO', grammes: 5 },
    ]);
  });

  it('falls back to the earliest composition for a sale that predates all of them', () => {
    expect(compositionActive(compositions, '2026-01-01')?.date).toBe('2026-08-15');
  });

  it('is empty with no composition at all', () => {
    expect(exploserBoxProduit('2026-09-13', [])).toEqual([]);
  });
});

describe('aRamener', () => {
  const cas: readonly [Categorie, number][] = [
    ['Cher', GRAMMAGE.Cher],
    ['Moyen', GRAMMAGE.Moyen],
    ['Destock', GRAMMAGE.Destock],
  ];

  for (const [categorie, plein] of cas) {
    it(`flags ${categorie} at risk with exactly one full bag (${plein} g) local and stock in the box`, () => {
      expect(aRamener(true, plein, 500, categorie)).toBe(true);
    });

    it(`does not flag ${categorie} with more than one full bag local`, () => {
      expect(aRamener(true, plein + 1, 500, categorie)).toBe(false);
    });
  }

  it('does not flag a reference that is not at risk', () => {
    expect(aRamener(false, 100, 500, 'Cher')).toBe(false);
  });

  it('does not flag a reference with nothing left at the box', () => {
    expect(aRamener(true, 100, 0, 'Cher')).toBe(false);
  });
});
