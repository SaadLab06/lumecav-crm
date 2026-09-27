/**
 * tests/qr.test.ts
 *
 * Pure functions, no database: `qrChemin` (src/lib/qr.ts), the SVG path of a label's QR code,
 * and the forme rules of src/domain/stock.ts that the Inventaire, CRM SAV and Retour client
 * forms offer (the database enforces the same rules since 0728, app.exiger_forme). Whether the
 * printed QR scans was checked separately with ZXing; this file pins the geometry.
 */
import { describe, expect, it } from 'vitest';
import { qrChemin } from '@/lib/qr';
import { formeProduit, formesPermises } from '@/domain/stock';

/** Every `M x,y` of the path, as numbers. */
function origines(d: string): [number, number][] {
  return [...d.matchAll(/M(\d+),(\d+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

describe('qrChemin', () => {
  it("S-0001 : 29 modules de côté, 21 pour le code (version 1) et 4 de marge de chaque côté", () => {
    expect(qrChemin('S-0001').taille).toBe(29);
  });

  it('ne dessine que dans le code : chaque M x,y reste entre 4 et 24, la marge de 4 modules vide', () => {
    const { taille, d } = qrChemin('S-0001');
    const points = origines(d);
    expect(points.length).toBeGreaterThan(0);
    for (const [x, y] of points) {
      expect(x).toBeGreaterThanOrEqual(4);
      expect(y).toBeGreaterThanOrEqual(4);
      expect(x).toBeLessThan(taille - 4);
      expect(y).toBeLessThan(taille - 4);
    }
  });

  it('dessine les trois repères de position (coins haut gauche, haut droit, bas gauche)', () => {
    const points = new Set(origines(qrChemin('S-0001').d).map(([x, y]) => `${x},${y}`));
    // The outer corner module of each 7 x 7 finder pattern, shifted by the 4-module margin.
    for (const coin of ['4,4', '24,4', '4,24', '10,10', '18,10', '10,18']) expect(points.has(coin)).toBe(true);
    // The module just inside each finder ring is light.
    for (const clair of ['5,5', '23,5', '5,23']) expect(points.has(clair)).toBe(false);
  });

  it('est déterministe : le même texte donne le même chemin', () => {
    expect(qrChemin('S-0001')).toEqual(qrChemin('S-0001'));
  });

  it('un autre texte donne un autre chemin', () => {
    expect(qrChemin('S-0002').d).not.toBe(qrChemin('S-0001').d);
  });
});

describe('formeProduit', () => {
  it('big bud par défaut', () => {
    expect(formeProduit('AMNESIA')).toBe('big bud');
  });

  it('small bud pour une Réf. CBDOO qui commence par SMALL BUD, casse et espaces ignorés', () => {
    expect(formeProduit('  small bud Gelato')).toBe('small bud');
  });

  it('trim pour une Réf. CBDOO qui commence par TRIM', () => {
    expect(formeProduit('TRIM ZKITTLEZ')).toBe('trim');
  });

  it('seulement au début : AMNESIA TRIM reste un big bud', () => {
    expect(formeProduit('AMNESIA TRIM')).toBe('big bud');
  });
});

describe('formesPermises', () => {
  it('une variété big bud porte big bud, son option small bud et son trim', () => {
    expect(formesPermises('AMNESIA')).toEqual(['big bud', 'small bud', 'trim']);
  });

  it('un produit SMALL BUD porte small bud et trim, jamais big bud', () => {
    expect(formesPermises('SMALL BUD GELATO')).toEqual(['small bud', 'trim']);
  });

  it("un produit TRIM n'a que du trim", () => {
    expect(formesPermises('TRIM ZKITTLEZ')).toEqual(['trim']);
  });
});
