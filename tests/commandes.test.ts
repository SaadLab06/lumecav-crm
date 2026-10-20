import { describe, expect, it } from 'vitest';
import {
  addDays,
  batchSuivant,
  batchsProposes,
  casesActives,
  casesToutesCochees,
  comparerLigneFacture,
  diffDays,
  enRetard,
  estArchivee,
  genererBatchRefCbdoo,
  joursRetard,
  livraisonAttendue,
  montantNet,
  peutAjouterAvoir,
  peutAnnuler,
  peutCorrigerExpedition,
  peutCorrigerPaiement,
  peutDebloquer,
  peutExpedier,
  peutMarquerPaye,
  peutPasserVerifie,
  peutSignalerProbleme,
  peutUploaderFacture,
} from '@/screens/commandes/regles';

describe('addDays / diffDays', () => {
  it('adds calendar days across a month boundary', () => {
    expect(addDays('2026-09-25', 7)).toBe('2026-10-02');
  });

  it('diffDays is the mirror of addDays', () => {
    expect(diffDays('2026-10-02', '2026-09-25')).toBe(7);
  });
});

describe('livraisonAttendue (step 14)', () => {
  it('is payment date plus 7 fixed days', () => {
    expect(livraisonAttendue('2026-09-08')).toBe('2026-09-15');
  });

  it('crosses a year boundary correctly', () => {
    expect(livraisonAttendue('2026-12-28')).toBe('2027-01-04');
  });
});

describe('enRetard / joursRetard', () => {
  it('is late only for Payé or Expédié with a past expected date', () => {
    expect(enRetard('Payé', '2026-09-10', '2026-09-13')).toBe(true);
    expect(enRetard('Expédié', '2026-09-10', '2026-09-13')).toBe(true);
    expect(enRetard('Payé', '2026-09-15', '2026-09-13')).toBe(false);
    expect(enRetard('Vérifié', '2026-09-10', '2026-09-13')).toBe(false);
    expect(enRetard('Payé', null, '2026-09-13')).toBe(false);
  });

  it('counts the days of delay', () => {
    expect(joursRetard('2026-09-10', '2026-09-13')).toBe(3);
  });
});

describe('genererBatchRefCbdoo / batchSuivant (step 16)', () => {
  it('gives a new product a fresh sequence number and "Nom à proposer"', () => {
    expect(genererBatchRefCbdoo('oui', null, '143')).toEqual({
      batch: '143',
      refCbdoo: 'Nom à proposer',
    });
  });

  it('bumps a bare numeric batch to its first letter', () => {
    expect(batchSuivant('142')).toBe('142A');
  });

  it('bumps a lettered batch to the next letter', () => {
    expect(batchSuivant('137B')).toBe('137C');
  });

  it('reuses the prior batch/Réf. CBDOO for a known product', () => {
    expect(
      genererBatchRefCbdoo('non', { batch: '140A', refCbdoo: 'TARMAC' }, '143'),
    ).toEqual({ batch: '140B', refCbdoo: 'TARMAC' });
  });

  it('falls back to a new sequence when nouveau=non but no prior purchase is on file', () => {
    expect(genererBatchRefCbdoo('non', null, '143')).toEqual({
      batch: '143',
      refCbdoo: 'Nom à proposer',
    });
  });
});

describe('batchsProposes (Lukasz, 2026-10-20: the batch chosen at the first step)', () => {
  const l = (batch: string | null, nouveau = 'oui', trouve: unknown = null) => ({ batch, nouveau, trouve });

  it('proposes the next numbers after the counter, in line order', () => {
    expect(batchsProposes([l(null), l(null)], 4999)).toEqual(['5000', '5001']);
  });

  it('keeps a typed batch, shared by two lines, and proposes past it', () => {
    expect(batchsProposes([l('5000'), l(' 5000 '), l(null)], 4999)).toEqual([null, null, '5001']);
  });

  it('never proposes below the counter because of an old number typed', () => {
    expect(batchsProposes([l('143'), l(null)], 4999)).toEqual([null, '5000']);
  });

  it('gives a known product its last batch plus a letter', () => {
    expect(batchsProposes([l(null, 'non', { batch: '144', ref_cbdoo: 'Solero Cream' }), l(null)], 4999)).toEqual(['144A', '5000']);
  });

  it('a "non" line with no earlier batch (recognised on the site) gets a number', () => {
    expect(batchsProposes([l(null, 'non', { ref_cbdoo: 'Solero Cream', source: 'site' })], 4999)).toEqual(['5000']);
  });
});

describe('montantNet (step 23)', () => {
  it('subtracts every avoir from the order amount', () => {
    expect(montantNet(2200, [150, 50])).toBe(2000);
  });

  it('is null when the amount was never read', () => {
    expect(montantNet(null, [100])).toBeNull();
  });

  it('is the amount itself with no avoir', () => {
    expect(montantNet(2200, [])).toBe(2200);
  });
});

describe('comparerLigneFacture (step 21 double check)', () => {
  it('is OK when quantity and price match exactly', () => {
    expect(comparerLigneFacture(10, 10, 0.45, 0.45)).toEqual({ ecart: false });
  });

  it('flags a quantity gap first', () => {
    expect(comparerLigneFacture(10, 9.5, 0.45, 0.45)).toEqual({
      ecart: true,
      champ: 'Quantité commandée (kg)',
      devis: 10,
      facture: 9.5,
    });
  });

  it('flags a price gap when quantity matches', () => {
    expect(comparerLigneFacture(10, 10, 0.45, 0.47)).toEqual({
      ecart: true,
      champ: "Prix d'achat / g",
      devis: 0.45,
      facture: 0.47,
    });
  });

  it('has zero tolerance: the smallest gap is still an écart', () => {
    expect(comparerLigneFacture(10, 10.001, 0.45, 0.45).ecart).toBe(true);
  });
});

describe('casesToutesCochees (step 8)', () => {
  it('is false until prix, tva, fournisseur and iban are all checked', () => {
    expect(
      casesToutesCochees({
        prix: { coche: true },
        tva: { coche: true },
        fournisseur: { coche: true },
      }),
    ).toBe(false);
  });

  it('is true once all 4 are checked', () => {
    expect(
      casesToutesCochees({
        prix: { coche: true },
        tva: { coche: true },
        fournisseur: { coche: true },
        iban: { coche: true },
      }),
    ).toBe(true);
  });

  it('is false with no cases at all', () => {
    expect(casesToutesCochees(null)).toBe(false);
    expect(casesToutesCochees({})).toBe(false);
  });
});

describe('casesActives (step 8 clickability)', () => {
  it('is only clickable on Devis reçu, lines validated, no problem in cours', () => {
    expect(casesActives('Devis reçu', false, true)).toBe(true);
    expect(casesActives('Devis reçu', true, true)).toBe(false);
    expect(casesActives('Vérifié', false, true)).toBe(false);
    expect(casesActives('Devis reçu', false, false)).toBe(false);
  });
});

describe('estArchivee', () => {
  it('an Annulée order is always archived', () => {
    expect(estArchivee('Annulée', null, '2026-09-13')).toBe(true);
  });

  it('a Clôturée order archives only after 30 days', () => {
    expect(estArchivee('Clôturée', '2026-08-01', '2026-09-13')).toBe(true);
    expect(estArchivee('Clôturée', '2026-09-01', '2026-09-13')).toBe(false);
  });

  it('anything still open is never archived', () => {
    expect(estArchivee('Payé', null, '2026-09-13')).toBe(false);
  });
});

/**
 * The four buttons whose guards differ, per the executor brief: Passer en Vérifié,
 * Marquer comme payé, Annuler la commande, Corriger le paiement. Cancellation and
 * correction use genuinely different anchors (statut vs. reception linkage) and must
 * never be conflated.
 */
describe('bouton : Passer en Vérifié', () => {
  it('active only on Devis reçu, all boxes checked, no problem, lines validated', () => {
    expect(peutPasserVerifie('Devis reçu', true, false, true)).toBe(true);
  });

  it('disabled if any box is unchecked', () => {
    expect(peutPasserVerifie('Devis reçu', false, false, true)).toBe(false);
  });

  it('disabled while a problem is in cours, even with all boxes checked', () => {
    expect(peutPasserVerifie('Devis reçu', true, true, true)).toBe(false);
  });

  it('disabled once the order has moved past Devis reçu', () => {
    expect(peutPasserVerifie('Vérifié', true, false, true)).toBe(false);
  });

  it('disabled before the lines are validated', () => {
    expect(peutPasserVerifie('Devis reçu', true, false, false)).toBe(false);
  });
});

describe('bouton : Marquer comme payé', () => {
  it('active only on Vérifié with a transfer proof loaded', () => {
    expect(peutMarquerPaye('Vérifié', true)).toBe(true);
  });

  it('disabled without a transfer proof', () => {
    expect(peutMarquerPaye('Vérifié', false)).toBe(false);
  });

  it('disabled outside Vérifié even with a proof loaded', () => {
    expect(peutMarquerPaye('Devis reçu', true)).toBe(false);
    expect(peutMarquerPaye('Payé', true)).toBe(false);
  });
});

describe('bouton : Annuler la commande', () => {
  it('active on Devis reçu and Vérifié', () => {
    expect(peutAnnuler('Devis reçu')).toBe(true);
    expect(peutAnnuler('Vérifié')).toBe(true);
  });

  it('disabled from Payé onward: cancellation never survives payment', () => {
    expect(peutAnnuler('Payé')).toBe(false);
    expect(peutAnnuler('Expédié')).toBe(false);
    expect(peutAnnuler('Réception en cours')).toBe(false);
    expect(peutAnnuler('Clôturée')).toBe(false);
  });
});

describe('bouton : Corriger le paiement', () => {
  it('active on Payé while no reception is linked', () => {
    expect(peutCorrigerPaiement('Payé', false)).toBe(true);
  });

  it('disabled once a reception is linked, even while still Payé', () => {
    expect(peutCorrigerPaiement('Payé', true)).toBe(false);
  });

  it('disabled outside Payé', () => {
    expect(peutCorrigerPaiement('Vérifié', false)).toBe(false);
    expect(peutCorrigerPaiement('Expédié', false)).toBe(false);
  });

  it('uses a different anchor than Annuler: a Payé order with no reception can be corrected but not cancelled', () => {
    expect(peutCorrigerPaiement('Payé', false)).toBe(true);
    expect(peutAnnuler('Payé')).toBe(false);
  });
});

describe('other guards, for completeness of the C1/C2/C3/C4 blocks', () => {
  it('Corriger l’expédition mirrors Corriger le paiement on Expédié', () => {
    expect(peutCorrigerExpedition('Expédié', false)).toBe(true);
    expect(peutCorrigerExpedition('Expédié', true)).toBe(false);
    expect(peutCorrigerExpedition('Payé', false)).toBe(false);
  });

  it('Signaler un problème is the mirror of Passer en Vérifié', () => {
    expect(peutSignalerProbleme('Devis reçu', false, false, true)).toBe(true);
    expect(peutSignalerProbleme('Devis reçu', true, false, true)).toBe(false);
  });

  it('Débloquer only while a problem is in cours', () => {
    expect(peutDebloquer(true)).toBe(true);
    expect(peutDebloquer(false)).toBe(false);
  });

  it('Marquer comme expédié only from Payé', () => {
    expect(peutExpedier('Payé')).toBe(true);
    expect(peutExpedier('Vérifié')).toBe(false);
    expect(peutExpedier('Expédié')).toBe(false);
  });

  it('Facture upload window runs Payé through Clôturée', () => {
    expect(peutUploaderFacture('Payé')).toBe(true);
    expect(peutUploaderFacture('Expédié')).toBe(true);
    expect(peutUploaderFacture('Réception en cours')).toBe(true);
    expect(peutUploaderFacture('Clôturée')).toBe(true);
    expect(peutUploaderFacture('Vérifié')).toBe(false);
  });

  it('Ajouter un avoir shares the invoice window', () => {
    expect(peutAjouterAvoir('Payé')).toBe(true);
    expect(peutAjouterAvoir('Vérifié')).toBe(false);
  });
});
