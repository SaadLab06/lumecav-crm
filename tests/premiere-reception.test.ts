/**
 * tests/premiere-reception.test.ts
 *
 * Two bugs found while capturing the first-reception guide (2026-09-29), both on the path of
 * a real reception:
 *  - Stock, product page (step 94): VueReference took the Réf. CBDOO through a prop named
 *    `ref`. React keeps `ref` for itself, so the prop never arrived and the string ref on a
 *    function component crashed the page ("Unexpected Application Error").
 *  - Relier à une commande (step 31): the order list queried only the supplier picked by
 *    hand, so a supplier read from the label showed "Aucune commande attendue" for a paid order.
 * Source guards: neither screen can render here without the whole app around it.
 */
import { describe, expect, it } from 'vitest';

const sources = import.meta.glob<string>(['../src/screens/**/*.tsx', '../src/components/**/*.tsx'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

function source(fin: string): string {
  const cle = Object.keys(sources).find((k) => k.endsWith(fin));
  if (!cle) throw new Error(`source introuvable : ${fin}`);
  return sources[cle]!;
}

describe('première réception : régressions', () => {
  it('aucun composant ne reçoit une donnée par une prop nommée ref', () => {
    const fautifs = Object.entries(sources)
      .filter(([, s]) => /function [A-Z]\w*\(\{\s*ref\s*[,:}]/.test(s))
      .map(([k]) => k);
    expect(fautifs).toEqual([]);
  });

  it('la page produit du Stock reçoit la Réf. CBDOO sous un autre nom', () => {
    const s = source('screens/stock/Stock.tsx');
    expect(s).toContain('<VueReference refCbdoo={ref}');
    expect(s).not.toMatch(/<VueReference ref=/);
  });

  it('Relier à une commande cherche les commandes du fournisseur lu sur l étiquette', () => {
    const s = source('screens/reception/CommandesAttendues.tsx');
    expect(s).toMatch(/useCommandesPourFournisseur\(fournId \?\? recData\?\.reception\?\.fournisseur_id/);
    expect(s).not.toMatch(/useCommandesPourFournisseur\(fournId\);/);
  });
});
