/**
 * tests/plan-box.test.ts
 *
 * Wave 14, P3-2: the box plan sheet (spec step 111). No browser and no database: the sheet
 * builder (src/domain/planBox.ts) is pure, the A4 sheet (FeuillePlanBox) is rendered to a
 * string with react-dom/server, and the Plan tab and its hooks are read as text. What the
 * server records in a plan (depots, retraits on the v10 "à ramener" rule) is pinned by
 * supabase/tests/10_plan_box_test.sql.
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { feuillePlanBox, idsDepots, retraitsPlan } from '@/domain/planBox';
import type { SachetPlan } from '@/domain/planBox';
import FeuillePlanBox from '@/screens/stock/FeuillePlanBox';

const source = (chemin: string) => readFileSync(new URL(`../${chemin}`, import.meta.url), 'utf8');

/**
 * The source of the function that starts with `debut`, up to its closing brace: the body
 * opens at the first ") {" after the signature (parameters may hold braces) and ends where
 * the braces balance again. Nested functions work too.
 */
function corps(texte: string, debut: string): string {
  const i = texte.indexOf(debut);
  if (i < 0) return '';
  const ouverture = texte.indexOf(') {', i) + 2;
  let profondeur = 0;
  for (let j = ouverture; j < texte.length; j++) {
    if (texte[j] === '{') profondeur++;
    else if (texte[j] === '}' && --profondeur === 0) return texte.slice(i, j + 1);
  }
  return texte.slice(i);
}

const sac = (id: string, ref: string | null, batch: string | null = '145', poids: number | null = 250): SachetPlan => ({
  id,
  ref_cbdoo: ref,
  batch,
  poids_g: poids,
});

const SACHETS = new Map<string, SachetPlan>(
  [
    sac('S-1410', 'ZZ AMNESIA'),
    sac('S-1402', 'ZZ AMNESIA'),
    sac('S-9999', 'ZZ GELATO', '146', 500),
    sac('S-10000', 'ZZ GELATO', '146', 500),
    sac('S-1500', null, '147', 1000),
    sac('142A-3', 'ZZ ANCIEN', '142A', 100),
  ].map((s) => [s.id, s]),
);

describe('idsDepots: both shapes a plan has stored', () => {
  it('reads an array of ids (0501 and 0739)', () => {
    expect(idsDepots(['S-1402', 'S-1410'])).toEqual(['S-1402', 'S-1410']);
  });

  it('reads an array of {id} objects, skips anything else, never lists an id twice', () => {
    expect(idsDepots([{ id: 'S-1402' }, 'S-1410', { id: '' }, null, 7, { autre: 'x' }, ' S-1402 ', { id: 'S-1410' }])).toEqual([
      'S-1402',
      'S-1410',
    ]);
  });

  it('is empty for a missing or broken column', () => {
    expect(idsDepots(null)).toEqual([]);
    expect(idsDepots({ id: 'S-1402' })).toEqual([]);
  });
});

describe('retraitsPlan: the varieties to bring back', () => {
  it('reads the 0739 shape with its counts and local slot, sorted by Réf. CBDOO', () => {
    expect(
      retraitsPlan([
        { ref_cbdoo: 'ZZ GELATO', nb_box: 3, nb_local: 1, emplacement: null },
        { ref_cbdoo: 'ZZ AMNESIA', nb_box: 12, nb_local: 0, emplacement: 'Étagère 3' },
      ]),
    ).toEqual([
      { ref: 'ZZ AMNESIA', nbBox: 12, nbLocal: 0, emplacement: 'Étagère 3' },
      { ref: 'ZZ GELATO', nbBox: 3, nbLocal: 1, emplacement: null },
    ]);
  });

  it('reads a plan printed before 0739 ({ref_cbdoo} only): the counts stay blank, never invented', () => {
    expect(retraitsPlan([{ ref_cbdoo: 'ZZ GELATO' }])).toEqual([{ ref: 'ZZ GELATO', nbBox: null, nbLocal: null, emplacement: null }]);
  });

  it('skips a row without a Réf. CBDOO, keeps a zero count', () => {
    expect(retraitsPlan([{ nb_box: 2 }, 'ZZ X', { ref_cbdoo: 'ZZ Y', nb_box: 0, nb_local: '1' }])).toEqual([
      { ref: 'ZZ Y', nbBox: 0, nbLocal: null, emplacement: null },
    ]);
  });
});

describe('feuillePlanBox: bags grouped by product (no slot order before LU-06)', () => {
  const plan = {
    depots: ['S-1500', 'S-10000', 'S-1410', 'INCONNU-1', '142A-3', 'S-9999', 'S-1402'],
    retraits: [{ ref_cbdoo: 'ZZ GELATO', nb_box: 3, nb_local: 1, emplacement: null }],
  };
  const f = feuillePlanBox(plan, SACHETS);

  it('groups by Réf. CBDOO in order, the bags without one last', () => {
    expect(f.depots.map((g) => g.ref)).toEqual(['ZZ AMNESIA', 'ZZ ANCIEN', 'ZZ GELATO', null]);
  });

  it('sorts the bags of a group by ID, numerically (S-9999 before S-10000)', () => {
    expect(f.depots.find((g) => g.ref === 'ZZ AMNESIA')?.sachets.map((s) => s.id)).toEqual(['S-1402', 'S-1410']);
    expect(f.depots.find((g) => g.ref === 'ZZ GELATO')?.sachets.map((s) => s.id)).toEqual(['S-9999', 'S-10000']);
  });

  it('keeps an id the bag list does not know as a bare row, never drops it', () => {
    const sansRef = f.depots.find((g) => g.ref === null);
    expect(sansRef?.sachets).toEqual([sac('INCONNU-1', null, null, null), sac('S-1500', null, '147', 1000)]);
    expect(f.nbDepots).toBe(7);
    expect(f.depots.reduce((n, g) => n + g.sachets.length, 0)).toBe(7);
  });

  it('adds up the grams of the known bags only', () => {
    expect(f.depots.find((g) => g.ref === 'ZZ GELATO')?.poidsG).toBe(1000);
    expect(f.depots.find((g) => g.ref === null)?.poidsG).toBe(1000);
  });

  it('carries the varieties to bring back', () => {
    expect(f.retraits).toEqual([{ ref: 'ZZ GELATO', nbBox: 3, nbLocal: 1, emplacement: null }]);
  });

  it('builds the same sheet from the {id} shape', () => {
    expect(feuillePlanBox({ ...plan, depots: plan.depots.map((id) => ({ id })) }, SACHETS)).toEqual(f);
  });

  it('an empty plan is an empty sheet', () => {
    expect(feuillePlanBox({ depots: [], retraits: [] }, SACHETS)).toEqual({ depots: [], nbDepots: 0, retraits: [] });
  });
});

describe('FeuillePlanBox: the A4 sheet', () => {
  const feuille = feuillePlanBox(
    {
      depots: ['S-1402', 'S-1410', 'S-1500'],
      retraits: [
        { ref_cbdoo: 'ZZ GELATO', nb_box: 3, nb_local: 1, emplacement: null },
        { ref_cbdoo: 'ZZ AMNESIA', nb_box: 12, nb_local: 0, emplacement: 'Étagère 3' },
      ],
    },
    SACHETS,
  );
  const html = renderToStaticMarkup(createElement(FeuillePlanBox, { feuille, date: '2026-09-21', par: 'LUMECAV' }));

  it('titles the sheet with the date and who printed it', () => {
    expect(html).toContain('<h1>Plan du box, 21/09/2026, LUMECAV</h1>');
  });

  it('lists the bags to drop by product, with a blank slot column', () => {
    expect(html).toContain('À déposer (3 sachets)');
    expect(html).toContain('<tr><th>Sachet</th><th>Batch</th><th>Poids</th><th>Emplacement au box</th></tr>');
    expect(html.indexOf('>S-1402<')).toBeLessThan(html.indexOf('>S-1410<'));
    expect(html.indexOf('ZZ AMNESIA, 2 sachets')).toBeGreaterThan(-1);
    expect(html.indexOf('Sans Réf. CBDOO, 1 sachet')).toBeGreaterThan(html.indexOf('>S-1410<'));
    expect(html.match(/<td class="a-remplir"><\/td>/g)).toHaveLength(3 + 2);
  });

  it('lists the varieties to bring back with both counts, the local slot only where one is set, the box slot blank', () => {
    expect(html).toContain('À ramener (2 variétés)');
    expect(html).toContain(
      '<tr><th>Réf. CBDOO</th><th>Au box</th><th>Au local</th><th>Emplacement au local</th><th>Emplacement au box</th></tr>',
    );
    expect(html).toContain('<tr><td>ZZ AMNESIA</td><td class="nombre">12</td><td class="nombre">0</td><td>Étagère 3</td>');
    expect(html).toContain('<tr><td>ZZ GELATO</td><td class="nombre">3</td><td class="nombre">1</td><td></td>');
  });

  // Review fix: v58 col 111 says "Pas de marquage « déposé »". A tick column on paper reads
  // as that marking, and so did a "Ramenés" one: the sheet lists, it does not track.
  it('marks nothing as dropped or brought back (v58 col 111)', () => {
    expect(html).not.toMatch(/déposé|ramenés/i);
    expect(html).not.toContain('class="case"');
    expect(html.match(/<th>/g)).toHaveLength(4 + 5);
  });

  it('invents no box slot: the footer says LU-06 is pending', () => {
    expect(html).toContain('Cartographie du box en attente (LU-06) : note l&#x27;emplacement à la main.');
    expect(html).not.toMatch(/Emplacement au box<\/th>[\s\S]*<td class="a-remplir">[^<]/);
  });

  it('says so when a list is empty', () => {
    const vide = renderToStaticMarkup(
      createElement(FeuillePlanBox, { feuille: feuillePlanBox({ depots: [], retraits: [] }, SACHETS), date: null, par: null }),
    );
    expect(vide).toContain('<h1>Plan du box</h1>');
    expect(vide).toContain('Rien à déposer.');
    expect(vide).toContain('Rien à ramener.');
    expect(vide).not.toContain('<table>');
  });

  it('escapes whatever a Réf. CBDOO holds: text nodes only', () => {
    const piege = renderToStaticMarkup(
      createElement(FeuillePlanBox, {
        feuille: feuillePlanBox({ depots: [], retraits: [{ ref_cbdoo: '<img src=x onerror=alert(1)>', nb_box: 1 }] }, SACHETS),
        date: null,
        par: null,
      }),
    );
    expect(piege).not.toContain('<img');
    expect(piege).toContain('&lt;img');
  });
});

describe('the Plan tab prints what it records (Stock.tsx and hooks, read as text)', () => {
  const stock = source('src/screens/stock/Stock.tsx');
  const hooks = source('src/hooks/stock.ts');
  const onglet = corps(stock, 'function OngletPlan()');
  const imprimerPlan = corps(stock, 'async function imprimerPlan(');

  // Review fix: between l_plan_box's answer and the print the button was live again, on a
  // stale "à déposer" list; a second click recorded a second, retraits-only plan and the
  // reprint then pointed at it.
  it('both plan buttons run inside the print lock, the RPC included', () => {
    const nouveau = corps(onglet, 'async function imprimerNouveau()');
    expect(nouveau).toContain('impression.tenir(');
    expect(nouveau.indexOf('planBox.mutateAsync()')).toBeGreaterThan(nouveau.indexOf('impression.tenir('));
    expect(corps(onglet, 'async function reimprimerDernier()')).toContain('impression.tenir(');
    expect(corps(stock, 'function EtiquetteSpeciale(')).toContain('impression.tenir(');
  });

  it('l_plan_box resolves only once the lists are fresh (the refetch is awaited)', () => {
    const mutation = corps(hooks, 'export function usePlanBox(');
    expect(mutation).toContain("await client.invalidateQueries({ queryKey: ['stock'] });");
    expect(mutation).not.toContain('onSuccess: invalider');
  });

  it('says the plan was sent, not printed, and which printer to use', () => {
    const nouveau = corps(onglet, 'async function imprimerNouveau()');
    expect(nouveau).toContain("toast(\"Plan du box envoyé à l'impression. Rien n'est sorti ? « Réimprimer le dernier plan ».\")");
    expect(onglet).toContain('<NoteImprimante format="a4" />');
  });

  it('"Imprimer le plan du box" records the plan, reads it back, then prints it', () => {
    // The helper cuts one function, not the rest of the file.
    expect(onglet).toMatch(/^function OngletPlan\(\) \{[\s\S]*\n\}$/);
    expect(onglet).not.toContain('function VueReference');
    const nouveau = corps(onglet, 'async function imprimerNouveau()');
    expect(nouveau).not.toContain('reimprimerDernier');
    const ecrit = nouveau.indexOf('planBox.mutateAsync()');
    const relu = nouveau.indexOf('lirePlanBox(id)');
    const imprime = nouveau.indexOf('imprimerPlan(');
    expect(ecrit).toBeGreaterThan(-1);
    expect(relu).toBeGreaterThan(ecrit);
    expect(imprime).toBeGreaterThan(-1);
    expect(onglet).toContain('onClick={() => void imprimerNouveau()}');
    expect(onglet).toContain('Imprimer le plan du box');
  });

  it('prints on A4 through the shared in-page print, the sheet built by feuillePlanBox', () => {
    expect(imprimerPlan).toContain('lireSachetsPlan(plan.id)');
    expect(imprimerPlan).toContain('feuillePlanBox(plan,');
    expect(imprimerPlan).toMatch(/imprimer\(<FeuillePlanBox [^>]*\/>, 'a4'\)/);
    expect(stock).not.toContain('window.open');
  });

  it('"Réimprimer le dernier plan" prints the last recorded plan and writes nothing', () => {
    const reimprimer = corps(onglet, 'async function reimprimerDernier()');
    expect(reimprimer).toContain('imprimerPlan(dernierPlan.data');
    expect(reimprimer).not.toContain('mutateAsync');
    expect(onglet).toContain('onClick={() => void reimprimerDernier()}');
    expect(onglet).toContain('Réimprimer le dernier plan');
  });

  it('the last plan is read with its lists, and the bags of a plan by plan_id, paged (no ids in a URL)', () => {
    expect(hooks).toContain("const COLONNES_PLAN_BOX = 'id, date, par, depots, retraits, created_at';");
    const sachetsPlan = corps(hooks, 'export async function lireSachetsPlan(');
    expect(sachetsPlan).toContain("lirePages(");
    expect(sachetsPlan).toContain(".eq('plan_id', planId)");
    expect(sachetsPlan).not.toContain('.in(');
  });

  it('the special-bag label prints the Zebra label in the page, not in a popup', () => {
    const speciale = corps(stock, 'function EtiquetteSpeciale(');
    expect(speciale).toContain('<EtiquetteZebra contenu={{ id: sachet.id');
    expect(speciale).toContain("'etiquette')");
    expect(speciale).not.toContain('window.open');
  });
});
