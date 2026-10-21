/**
 * tests/retours-box.test.ts
 *
 * Lukasz's three requests of 2026-10-16 (docs/wave15/lukasz-retours.md), front half. No
 * database: the SQL (migration 0745) is pinned by supabase/tests/16_retours_box_test.sql and
 * rehearsed on the live database by deploy/rehearsal-0745.sql.
 *
 * 1. The rule that offers "Annuler" on a row of the history (src/domain/retoursBox.ts).
 * 2. The Stock table's Alertes column without "à ramener du box", every other marker kept,
 *    and the variety page still given every marker.
 * 3. Where the history shows: the Stock tab "Retours du box", the "Derniers retours" block on
 *    Scan, tab Au local only.
 * 4. The rehearsal carries the migration verbatim and keeps nothing.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { raisonNonAnnulable } from '@/domain/retoursBox';
import type { RetourBox } from '@/domain/retoursBox';
import { alertesTableau, marqueursStock } from '@/hooks/stock';
import type { StockVariete } from '@/hooks/stock';

const source = (chemin: string) => readFileSync(new URL(`../${chemin}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const RETOUR: RetourBox = {
  id: 12,
  le: '2026-10-16',
  heure: '14:05',
  qui: 'LUMECAV',
  sachetId: 'S-0001',
  ref: 'GELATO',
  batch: '137C',
  emplacementBox: 'B-07',
  lieu: 'En stock local',
  annuleLe: null,
  annuleQui: null,
};

describe('Annuler sur une ligne de l historique', () => {
  it('un sachet encore En stock local peut être annulé', () => {
    expect(raisonNonAnnulable(RETOUR)).toBeNull();
  });

  it('une ligne déjà annulée ne l est pas deux fois', () => {
    expect(raisonNonAnnulable({ ...RETOUR, lieu: 'Au box', annuleLe: '2026-10-16', annuleQui: 'Lukasz' })).toBe('Déjà annulé');
  });

  it('un sachet vidé ou reparti depuis dit pourquoi', () => {
    expect(raisonNonAnnulable({ ...RETOUR, lieu: 'Vide' })).toBe("Le sachet n'est plus En stock local (Vide)");
    expect(raisonNonAnnulable({ ...RETOUR, lieu: 'Au box' })).toBe("Le sachet n'est plus En stock local (Au box)");
    expect(raisonNonAnnulable({ ...RETOUR, lieu: null })).toBe("Le sachet n'est plus En stock local (introuvable)");
  });
});

const VARIETE: StockVariete = {
  ref: 'GELATO',
  forme: 'big bud',
  categorie: 'Cher',
  batches: ['137C'],
  theoriqueG: 0,
  physiqueG: 0,
  vendablesG: 0,
  ecartG: 0,
  localG: 0,
  boxG: 2500,
  nbLocal: 0,
  nbBox: 10,
  nbVide: 0,
  smallBudG: null,
  trimG: null,
  sortiesDepuisOuiG: 0,
  dernierOuiLe: null,
  dernierOuiJ0: true,
  vitesse: null,
  joursRestants: null,
  ruptureEstimeeLe: null,
  aRisque: false,
  enRupture: false,
  derniersSachets: false,
  aRamener: true,
  aRecommander: false,
  ruptureLe: null,
  optionSmallBud: null,
  idWoo: null,
};

describe('Alertes du tableau Stock', () => {
  it('« à ramener du box » ne s affiche plus dans le tableau', () => {
    expect(alertesTableau(VARIETE)).toEqual([]);
  });

  it('les autres alertes restent, dans le même ordre', () => {
    expect(alertesTableau({ ...VARIETE, enRupture: true, aRecommander: true })).toEqual(['rupture', 'à recommander']);
    expect(alertesTableau({ ...VARIETE, derniersSachets: true })).toEqual(['derniers sachets']);
  });

  it('marqueursStock garde « à ramener du box » pour les listes À ramener', () => {
    expect(marqueursStock(VARIETE)).toEqual(['à ramener du box']);
  });

  it('le tableau, son tri et la fiche variété lisent tous la liste sans « à ramener du box »', () => {
    const stock = source('src/screens/stock/Stock.tsx');
    expect(stock).toContain("alertes: (v) => (alertesTableau(v).length ? alertesTableau(v).join(',') : 'zz'),");
    expect(stock).toContain('<td>{alertesTableau(v).length ? <Marqueurs m={alertesTableau(v)} /> : MUET}</td>');
    expect(stock).toContain('<Marqueurs m={alertesTableau(v)} />');
    expect(stock).not.toContain('marqueursStock(v)');
    // 2026-10-21: the Stock tab's "À ramener du box" block is gone too, like the Scan list
    // (0746); only the Plan du box keeps its "À ramener" list.
    expect(stock).not.toContain('titre="À ramener du box"');
    expect(source('src/screens/stock/Scan.tsx')).not.toContain('titre="À ramener"');
    expect(stock).toContain('À ramener\n      </h3>');
  });
});

describe("Où l'historique s affiche", () => {
  it('Stock : un onglet « Retours du box » après Réachat', () => {
    const stock = source('src/screens/stock/Stock.tsx');
    expect(stock).toContain("  ['reachat', 'Réachat'],\n  ['retours', 'Retours du box'],\n];");
    expect(stock).toContain("onglet === 'retours' ? (\n        <OngletRetoursBox />");
  });

  it('Scan : « Derniers retours » sous le champ, onglet Au local seulement', () => {
    expect(source('src/screens/stock/Scan.tsx')).toContain("{mode === 'local' ? <DerniersRetours /> : null}");
    expect(source('src/screens/stock/RetoursBox.tsx')).toContain("useRetoursBox('', 5)");
  });

  it('le code se tape dans un champ masqué et part au serveur, jamais comparé à l écran', () => {
    const table = source('src/screens/stock/RetoursBox.tsx');
    expect(table).toContain('type="password"');
    expect(table).toContain('annuler.mutateAsync({ sachetId: r.sachetId, code })');
    expect(table).not.toMatch(/['"]123['"]/);
  });
});

describe('Répétition deploy/rehearsal-0745.sql', () => {
  const migration = source('supabase/migrations/0745_retours_box.sql');
  const repetition = source('deploy/rehearsal-0745.sql');

  it('contient la migration 0745 mot pour mot, entre ses deux repères', () => {
    const debut = repetition.indexOf('-- ======================= 0745_retours_box.sql, verbatim, start =======================\n');
    const fin = repetition.indexOf('-- ======================= 0745_retours_box.sql, verbatim, end =========================\n');
    expect(debut).toBeGreaterThan(0);
    expect(fin).toBeGreaterThan(debut);
    const copie = repetition.slice(repetition.indexOf('\n', debut) + 1, fin);
    expect(copie).toBe(migration);
  });

  it('ouvre une transaction, la défait, et ne valide jamais', () => {
    const instructions = repetition.replace(/--.*$/gm, '');
    expect(instructions).toMatch(/^begin;$/m);
    expect(instructions).toMatch(/^rollback;$/m);
    expect(instructions).not.toMatch(/\bcommit\b/i);
    expect(instructions.indexOf('begin;')).toBeLessThan(instructions.indexOf('rollback;'));
  });
});
