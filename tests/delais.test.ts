import { describe, expect, it } from 'vitest';
import { SEUIL_COLIS_ATTENDU_JOURS, TRANSPORTEURS } from '@/domain/constants';
import { ageColisAttendu, joursEntre, relanceDue, transporteurAffiche, transporteurReconnu } from '@/domain/delais';

/**
 * Pure functions only, no DB and no React: src/domain/delais.ts in isolation, the way the
 * parcours Edge Function reads src/domain. The server side of the cadence (app.relance_due,
 * migration 0732) is held to the same answers by tests/relances.test.ts.
 */

describe('joursEntre', () => {
  it('counts whole calendar days, across a daylight saving change', () => {
    expect(joursEntre('2026-09-13', '2026-09-13')).toBe(0);
    expect(joursEntre('2026-09-13', '2026-09-27')).toBe(14);
    // Paris leaves summer time on 2026-10-25: still one day.
    expect(joursEntre('2026-10-24', '2026-10-25')).toBe(1);
    expect(joursEntre('2026-09-14', '2026-09-13')).toBe(-1);
  });

  it('reads a timestamp by its date and answers null on a missing or unreadable date', () => {
    expect(joursEntre('2026-09-12T23:59:00+02:00', '2026-09-13')).toBe(1);
    expect(joursEntre(null, '2026-09-13')).toBeNull();
    expect(joursEntre('2026-09-13', undefined)).toBeNull();
    expect(joursEntre('pas une date', '2026-09-13')).toBeNull();
  });
});

describe('relanceDue, steps 24, 25 and 93', () => {
  it('fires the day after, then every 2 days, never the day itself or in between', () => {
    const jours = [-1, 0, 1, 2, 3, 4, 5, 6, 7].map((d) => [d, relanceDue('2026-09-10', `2026-09-${String(10 + d).padStart(2, '0')}`)]);
    expect(jours).toEqual([
      [-1, false],
      [0, false],
      [1, true],
      [2, false],
      [3, true],
      [4, false],
      [5, true],
      [6, false],
      [7, true],
    ]);
  });

  it('never fires without a date', () => {
    expect(relanceDue(null, '2026-09-13')).toBe(false);
    expect(relanceDue('2026-09-10', null)).toBe(false);
  });
});

describe('ageColisAttendu, step 35', () => {
  it('turns orange after the threshold ("after 14 days"), not on it', () => {
    expect(SEUIL_COLIS_ATTENDU_JOURS).toBe(14);
    expect(ageColisAttendu('2026-09-13', '2026-09-13')).toEqual({
      jours: 0,
      orange: false,
      texte: "colis attendu depuis aujourd'hui",
    });
    expect(ageColisAttendu('2026-09-13', '2026-09-14')).toEqual({ jours: 1, orange: false, texte: 'colis attendu depuis 1 jour' });
    expect(ageColisAttendu('2026-09-13', '2026-09-26')).toEqual({ jours: 13, orange: false, texte: 'colis attendu depuis 13 jours' });
    expect(ageColisAttendu('2026-09-13', '2026-09-27')).toEqual({ jours: 14, orange: false, texte: 'colis attendu depuis 14 jours' });
    expect(ageColisAttendu('2026-09-13', '2026-09-28')).toEqual({ jours: 15, orange: true, texte: 'colis attendu depuis 15 jours' });
    expect(ageColisAttendu('2026-09-13', '2026-10-20')?.orange).toBe(true);
  });

  it('invents no age: an unknown date, or one in the future, gives nothing', () => {
    expect(ageColisAttendu(undefined, '2026-09-13')).toBeNull();
    expect(ageColisAttendu('2026-09-13', undefined)).toBeNull();
    expect(ageColisAttendu('2026-09-14', '2026-09-13')).toBeNull();
  });
});

describe('transporteurAffiche, step 29', () => {
  it('recognises every carrier of the list, whatever the case and spacing', () => {
    for (const t of TRANSPORTEURS) expect(transporteurReconnu(t.toLowerCase().replace(' ', '  '))).toBe(t);
    expect(TRANSPORTEURS).toEqual(['CHRONOPOST', 'COLISSIMO', 'GLS', 'DPD', 'UPS', 'DHL', 'MONDIAL RELAY']);
    expect(transporteurReconnu('FEDEX')).toBeNull();
    expect(transporteurReconnu('AUTRE')).toBeNull();
    expect(transporteurReconnu('')).toBeNull();
  });

  it('prints "non reconnu" only for a label read OK without a known carrier', () => {
    expect(transporteurAffiche({ lecture: 'ok', transporteur: 'GLS' })).toBe('GLS');
    expect(transporteurAffiche({ lecture: 'ok', transporteur: 'MONDIAL RELAY' })).toBe('MONDIAL RELAY');
    expect(transporteurAffiche({ lecture: 'ok', transporteur: null })).toBe('non reconnu');
    // Unreadable or not read yet: the Expéditeur key already says so, nothing is added.
    expect(transporteurAffiche({ lecture: 'illisible', transporteur: null })).toBe('');
    expect(transporteurAffiche({ lecture: null, transporteur: null })).toBe('');
    expect(transporteurAffiche({ lecture: null, transporteur: 'CHRONOPOST' })).toBe('CHRONOPOST');
  });
});
