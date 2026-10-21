/**
 * tests/etiquette.test.ts
 *
 * Wave 14, P0-3: the Zebra bag label the CRM prints (src/lib/etiquette.ts, EtiquetteZebra,
 * Impression) and the screens that print it. No browser: the geometry is pure, the SVG is
 * rendered to a string with react-dom/server, and the screens are read as text.
 *
 * The layout must be the one docs/etiquettes/generer.py --zebra drew for the J0 labels: the
 * cases below are that script's own output (disposition_zebra, no category line), computed
 * with reportlab. In wave 14 every distinct row of the J0 label sheet, with its category
 * and without (158 layouts), was compared field by field against the script (esbuild bundle
 * of src/lib/etiquette.ts, node, generer.disposition_zebra) with zero differences; these
 * pin a representative set.
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DESSIN_H,
  DESSIN_L,
  MARGE,
  MM,
  NOM_A_VENIR,
  PAGE_H,
  TAILLES,
  TAILLE_BATCH_MAX,
  TAILLE_ID_MIN,
  codeEtiquette,
  contenuSachet,
  couper,
  dispositionZebra,
  largeurTexte,
} from '@/lib/etiquette';
import type { ContenuEtiquette } from '@/lib/etiquette';
import { qrChemin } from '@/lib/qr';
import { EtiquetteZebra, NoteImprimante } from '@/components/EtiquetteZebra';
import { verrouImpression } from '@/components/Impression';

const source = (chemin: string) => readFileSync(new URL(`../${chemin}`, import.meta.url), 'utf8');

/** generer.py disposition_zebra(), categorie '' (reportlab, Helvetica-Bold). */
const GENERER = [
  { id: 'S-0001', nom: 'HARLEQUIN', batch: '4446', poidsG: 250, taille: 64.5, lignes: ['HARLEQUIN'], moduleMm: 1.5, batchBase: 140.1945 },
  { id: 'S-0552', nom: 'GREENKUSH', batch: '4412', poidsG: 250, taille: 60.0, lignes: ['GREENKUSH'], moduleMm: 1.75, batchBase: 132.0945 },
  { id: 'S-1334', nom: 'TRIM', batch: null, poidsG: null, taille: 72, lignes: ['TRIM'], moduleMm: 2.0, batchBase: null },
  { id: 'S-0089', nom: 'WHITE WIDOW V3', batch: '4399', poidsG: 250, taille: 64, lignes: ['WHITE', 'WIDOW V3'], moduleMm: 1.5, batchBase: 203.2945 },
  { id: 'S-1339', nom: 'TRIM FERMIER', batch: '4480', poidsG: null, taille: 64, lignes: ['TRIM', 'FERMIER'], moduleMm: 1.5, batchBase: 203.2945 },
  { id: 'S-0403', nom: 'SMALL BUD OG', batch: '4450', poidsG: 500, taille: 64, lignes: ['SMALL BUD', 'OG'], moduleMm: 1.5, batchBase: 203.2945 },
  { id: 'S-0775', nom: 'SMALL BUD EMERALD JACK', batch: '4424', poidsG: 500, taille: 48.5, lignes: ['SMALL BUD', 'EMERALD JACK'], moduleMm: 1.75, batchBase: 159.8945 },
  { id: 'S-1259', nom: 'FLEURS FRAGMENTEES', batch: null, poidsG: null, taille: 50.0, lignes: ['FLEURS', 'FRAGMENTEES'], moduleMm: 1.75, batchBase: null },
  { id: 'S-1369', nom: 'WeNeed | LEGENDARY SKUNK', batch: '4494', poidsG: 250, taille: 38.0, lignes: ['WeNeed |', 'LEGENDARY SKUNK'], moduleMm: 2.0, batchBase: 130.4945 },
  { id: 'S-1401', nom: 'Réf. CBDOO à venir', batch: '146', poidsG: 500, taille: 64, lignes: ['Réf. CBDOO', 'à venir'], moduleMm: 1.5, batchBase: 203.2945 },
  { id: 'S-1401', nom: 'SUPER LEMON HAZE PREMIUM INDOOR XXL', batch: '4499', poidsG: 1000, taille: 34.0, lignes: ['SUPER LEMON HAZE', 'PREMIUM INDOOR XXL'], moduleMm: 2.0, batchBase: 119.2945 },
];

describe('largeurTexte: the Helvetica-Bold widths reportlab measured', () => {
  it.each([
    ['S-1401', 16, 51.584],
    ['AMNESIA', 72, 331.99199999999996],
    ['Réf. CBDOO à venir', 64, 601.024],
    ['1000g', 26, 73.71],
    ['WeNeed | TARMAC', 38, 346.294],
  ])('%s at %s pt', (texte, taille, attendu) => {
    expect(largeurTexte(texte, taille)).toBeCloseTo(attendu, 9);
  });

  it('counts an unknown character as a wide capital, never as nothing', () => {
    expect(largeurTexte('中', 10)).toBeGreaterThanOrEqual(largeurTexte('M', 10) * 0.9);
  });
});

describe('couper (generer.py couper)', () => {
  it('keeps a name that fits on one line at its size', () => {
    expect(couper('AMNESIA', 72, 400, 1)).toEqual({ lignes: ['AMNESIA'], taille: 72 });
  });

  it('wraps on words up to the line limit', () => {
    // The label's text width, 150 mm less the two 7 mm margins: 385.5 pt.
    expect(couper('WHITE WIDOW V3', 64, DESSIN_L - 2 * MARGE, 2)).toEqual({ lignes: ['WHITE', 'WIDOW V3'], taille: 64 });
    expect(couper('WHITE WIDOW V3', 64, DESSIN_L - 2 * MARGE, 1).taille).toBeLessThan(64);
  });

  it('shrinks half a point at a time and never cuts a word', () => {
    const r = couper('SUPERCALIFRAGILISTIC', 72, 200, 2);
    expect(r.lignes).toEqual(['SUPERCALIFRAGILISTIC']);
    expect(largeurTexte('SUPERCALIFRAGILISTIC', r.taille)).toBeLessThanOrEqual(200);
    expect(largeurTexte('SUPERCALIFRAGILISTIC', r.taille + 0.5)).toBeGreaterThan(200);
  });
});

describe('dispositionZebra: the J0 label layout, the batch excepted', () => {
  it.each(GENERER)('$nom', (c) => {
    const d = dispositionZebra({ id: c.id, nom: c.nom, batch: c.batch, poidsG: c.poidsG });
    expect(d.tient).toBe(true);
    expect(d.tailleNom).toBe(c.taille);
    expect(d.nom.map((l) => l.texte)).toEqual(c.lignes);
    expect(d.tailleId).toBe(TAILLES.id);
    if (c.batchBase === null) {
      // No batch: exactly the script's label.
      expect(d.batchBase).toBeNull();
      expect(d.qr.module / MM).toBeCloseTo(c.moduleMm, 9);
    } else {
      // Since 2026-10-21 the batch grows past the name's size, the QR taking a smaller module.
      expect(d.tailleBatch).toBeGreaterThanOrEqual(d.tailleNom);
      expect(d.batchBase).toBeGreaterThanOrEqual(c.batchBase - 1e-6);
    }
  });

  it('prints the batch bigger than the name where the label has room (Lukasz, 2026-10-20)', () => {
    const d = dispositionZebra({ id: 'NBJSTF', nom: 'WENEED - SOLERO CREAM', batch: '5000', poidsG: 250 });
    expect(d.tient).toBe(true);
    expect(d.tailleBatch).toBeGreaterThanOrEqual(1.5 * d.tailleNom);
    expect(d.tailleBatch).toBeLessThanOrEqual(TAILLE_BATCH_MAX);
  });

  it('keeps the batch above the bottom row and clear of the QR', () => {
    for (const c of GENERER.filter((x) => x.batch)) {
      const d = dispositionZebra({ id: c.id, nom: c.nom, batch: c.batch, poidsG: c.poidsG });
      const bas = (d.batchBase ?? 0) + 0.22 * d.tailleBatch;
      expect(bas + 2 * MM).toBeLessThanOrEqual(d.rangBase - TAILLES.poids + 1e-6);
      const droiteBatch = (DESSIN_L + largeurTexte(c.batch ?? '', d.tailleBatch)) / 2;
      if (droiteBatch > d.qr.gauche - 4 * d.qr.module) expect(bas).toBeLessThanOrEqual(d.qr.haut - 4 * d.qr.module + 1e-6);
    }
  });

  it('keeps the QR and its 4-module quiet zone inside the label, at least the margin from its edges', () => {
    for (const c of GENERER) {
      const { qr } = dispositionZebra({ id: c.id, nom: c.nom, batch: c.batch, poidsG: c.poidsG });
      const retrait = Math.max(4 * qr.module, MARGE);
      expect(qr.gauche + qr.cote + retrait).toBeCloseTo(DESSIN_L, 6);
      expect(qr.haut + qr.cote + retrait).toBeCloseTo(DESSIN_H, 6);
    }
  });
});

describe('labels the CRM prints: n/N, long IDs, special bags', () => {
  const noms = [...GENERER.map((c) => c.nom), 'AMNESIA', 'ZZ VITEST AMNESIA HAZE', 'SMALL BUD ZZ VITEST'];
  const cas: ContenuEtiquette[] = [];
  for (const nom of noms)
    for (const poidsG of [100, 250, 1000])
      for (const rang of ['1/1', '40/40', '999/999'])
        for (const id of ['S-1401', 'S-10000']) cas.push({ id, nom, batch: '4499', poidsG, rang });

  it('every bag label fits, the bottom row included (weight, n/N, ID before the QR)', () => {
    const ratees = cas.filter((c) => {
      const d = dispositionZebra(c);
      const finRang = d.rangX + largeurTexte(c.rang ?? '', TAILLES.rang);
      return !d.tient || d.tailleId !== TAILLES.id || finRang + 4 * MM > d.droite - largeurTexte(c.id, d.tailleId);
    });
    expect(ratees.map((c) => `${c.nom} ${c.poidsG} ${c.rang} ${c.id}`)).toEqual([]);
  });

  it('without n/N the module is the script’s; a wide n/N may take a smaller QR, never a wider row', () => {
    const base = { id: 'S-1401', nom: 'HARLEQUIN', batch: '4446', poidsG: 1000 };
    const sans = dispositionZebra(base);
    const avec = dispositionZebra({ ...base, rang: '999/999' });
    expect(avec.qr.module).toBeLessThanOrEqual(sans.qr.module);
    expect(avec.tient).toBe(true);
  });

  // Special bags are '<Réf. CBDOO>-SM' or '-TR' (0728 l_sac_special); the J0 names run to 24
  // characters, so the ID can need a version 4 QR and a smaller ID on the bottom row.
  it.each([
    ['AMNESIA', 'AMNESIA-SM', 'small bud'],
    ['WeNeed | TARMAC', 'WeNeed | TARMAC-TR', 'trim'],
    ['SMALL BUD EMERALD JACK', 'SMALL BUD EMERALD JACK-SM', 'small bud'],
    ['WeNeed | LEGENDARY SKUNK', 'WeNeed | LEGENDARY SKUNK-SM', 'small bud'],
  ])('a special bag fits: %s', (nom, id, forme) => {
    const qr = qrChemin(id);
    const d = dispositionZebra({ id, nom, categorie: forme }, qr.taille - 8);
    expect(d.tient).toBe(true);
    expect(d.categorieBase).not.toBeNull();
    expect(d.tailleId).toBeGreaterThanOrEqual(TAILLE_ID_MIN);
    expect(d.tailleId).toBeLessThanOrEqual(TAILLES.id);
    // The ID ends before the QR's quiet zone and starts after the left margin.
    expect(d.droite - largeurTexte(id, d.tailleId)).toBeGreaterThanOrEqual(MARGE + 4 * MM - 1e-9);
    expect(d.droite).toBeLessThanOrEqual(d.qr.gauche - 4 * d.qr.module);
  });

  it('only a long ID shrinks: the longest real one needs a version 4 QR and a smaller ID', () => {
    const id = 'WeNeed | LEGENDARY SKUNK-SM';
    expect(qrChemin(id).taille - 8).toBe(33);
    expect(dispositionZebra({ id, nom: 'WeNeed | LEGENDARY SKUNK', categorie: 'small bud' }, 33).tailleId).toBeLessThan(TAILLES.id);
    expect(dispositionZebra({ id: 'AMNESIA-SM', nom: 'AMNESIA', categorie: 'small bud' }, qrChemin('AMNESIA-SM').taille - 8).tailleId).toBe(
      TAILLES.id,
    );
  });
});

describe('contenuSachet', () => {
  it('prints the bag code (0747), never the S- number nor n/N (Lukasz, 2026-10-19)', () => {
    expect(contenuSachet({ id: 'S-1401', qr: 'KBXTRE', ref_cbdoo: 'AMNESIA', batch: '145', poids_g: 250, n: 3, total: 40 })).toEqual({
      id: 'KBXTRE',
      nom: 'AMNESIA',
      batch: '145',
      poidsG: 250,
      rang: null,
    });
  });

  it('falls back to the bag ID before the bag has a code, never to a legacy qr', () => {
    expect(contenuSachet({ id: 'S-1401', qr: 'S-1401', ref_cbdoo: 'AMNESIA', batch: '145', poids_g: 250 }).id).toBe('S-1401');
    const legacy = { id: '142A-3', qr: 'QR-142A-3', ref_cbdoo: 'GELATO', batch: '142A', poids_g: 250, n: 3, total: 5 };
    expect(contenuSachet(legacy).id).toBe('142A-3');
    // Letters a US-layout scanner would swap on an AZERTY PC (A Q Z W M) are never in a code.
    expect(codeEtiquette({ id: 'S-1', qr: 'AZQWMB' })).toBe('S-1');
  });

  it('prints "Réf. CBDOO à venir" while the name is not chosen (col 69)', () => {
    expect(contenuSachet({ id: 'S-1402', ref_cbdoo: null, batch: '146', poids_g: 500 }).nom).toBe(NOM_A_VENIR);
    expect(contenuSachet({ id: 'S-1402', ref_cbdoo: '  ', batch: '146', poids_g: 500 }).nom).toBe(NOM_A_VENIR);
    expect(NOM_A_VENIR).toBe('Réf. CBDOO à venir');
  });
});

describe('qrChemin for the CRM IDs', () => {
  it('S-1401 and S-10000 stay a version 1 QR (21 modules plus the quiet zone), like the J0 labels', () => {
    expect(qrChemin('S-1401').taille).toBe(29);
    expect(qrChemin('S-10000').taille).toBe(29);
  });
});

describe('EtiquetteZebra markup', () => {
  const html = renderToStaticMarkup(
    createElement(EtiquetteZebra, { sachet: { id: 'S-1401', qr: 'KBXTRE', ref_cbdoo: 'AMNESIA', batch: '145', poids_g: 250, n: 3, total: 40 } }),
  );

  it('is one 98 x 150 mm page with the design turned a quarter like the J0 PDF', () => {
    expect(html).toContain('class="etq-zebra"');
    expect(html).toContain('width="98mm"');
    expect(html).toContain('height="150mm"');
    expect(html).toContain(`transform="translate(0 ${PAGE_H}) rotate(-90)"`);
  });

  it('draws the QR of the bag code and nothing else', () => {
    expect(html).toContain(`d="${qrChemin('KBXTRE').d}"`);
    expect(html).not.toContain('QR-');
  });

  it('prints the name, the batch, the weight and the code, in pure black', () => {
    for (const t of ['>AMNESIA<', '>145<', '>250g<', '>KBXTRE<']) expect(html).toContain(t);
    expect(html.match(/fill="([^"]+)"/g)?.every((f) => f === 'fill="#000"')).toBe(true);
  });

  it('never tells how many bags there are: no n/N, no S- number (Lukasz, 2026-10-19)', () => {
    expect(html).not.toContain('3/40');
    expect(html).not.toContain('S-1401');
  });

  it('escapes whatever the name holds: text nodes only, no markup from data', () => {
    const piege = renderToStaticMarkup(
      createElement(EtiquetteZebra, { sachet: { id: 'S-1402', ref_cbdoo: '<img src=x onerror=alert(1)>', batch: null, poids_g: 250 } }),
    );
    expect(piege).not.toContain('<img');
    expect(piege).toContain('&lt;img');
  });
});

describe('the print helper and the screens (read as text)', () => {
  const impression = source('src/components/Impression.tsx');
  const css = source('src/components/impression.css');
  const etiquettes = source('src/screens/reception/Etiquettes.tsx');

  it('prints in the page with window.print, never a popup', () => {
    expect(impression).toContain('window.print()');
    expect(impression).not.toContain('window.open');
    expect(impression).toContain("@page { size: 98mm 150mm; margin: 0; }");
    expect(impression).toContain("@page { size: A4 portrait; margin: 12mm; }");
  });

  it('prints only the zone, and only while a CRM print runs', () => {
    const sansCommentaires = css.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(sansCommentaires).toMatch(/^\.zone-impression\s*\{\s*display:\s*none;\s*\}/m);
    expect(sansCommentaires).toContain('html.impression-en-cours body > *:not(.zone-impression) { display: none !important; }');
    expect(sansCommentaires).not.toMatch(/@media print\s*\{\s*#root/);
  });

  it('screen J prints after its RPC, from the bags read back, and the table shows the ID the QR holds', () => {
    expect(etiquettes).toContain('useImpression');
    expect(etiquettes).toContain('<EtiquetteZebra');
    const action = etiquettes.slice(etiquettes.indexOf('async function imprimerAction'), etiquettes.indexOf('async function reimprimerLigne'));
    expect(action.indexOf('imprimer.mutateAsync')).toBeGreaterThan(-1);
    expect(action.indexOf('imprimerSachets()')).toBeGreaterThan(action.indexOf('imprimer.mutateAsync'));
    expect(etiquettes).toMatch(/async function imprimerSachets\(\) \{\s*const lus = await lireSachetsLigne\(l\.id\);/);
    expect(etiquettes).not.toMatch(/\bs\.qr\b/);
    expect(etiquettes).not.toContain('qrChemin');
  });

  it('"Relancer l’impression" prints again without any RPC', () => {
    const relancer = etiquettes.slice(etiquettes.indexOf('async function relancer'), etiquettes.indexOf('return (', etiquettes.indexOf('async function relancer')));
    expect(relancer).toContain('imprimerSachets()');
    expect(relancer).not.toContain('mutateAsync');
    expect(etiquettes).toContain("Relancer l&apos;impression");
  });

  it('the relaunch is offered after the first print and after col 75, until the labels are (re)stuck', () => {
    expect(etiquettes.match(/onClick=\{\(\) => void relancer\(\)\}/g)).toHaveLength(2);
    expect(etiquettes).toMatch(/\{!l\.sachets_etiquetes \? \([\s\S]*?void relancer\(\)/);
    expect(etiquettes).toContain('l.sachets_etiquetes && l.etiquettes_recoller && !l.etiquettes_recollees && sachets.length ? (');
  });

  // Review fix: between the RPC's answer and the print dialog the buttons were live again for
  // a moment. Every sequence now runs inside the lock, the RPC included.
  it('every print sequence of screen J runs inside the lock, its RPC included', () => {
    const corps = (debut: string) => etiquettes.slice(etiquettes.indexOf(debut), etiquettes.indexOf('\n  }\n', etiquettes.indexOf(debut)));
    for (const [debut, rpc] of [
      ['async function imprimerAction()', 'imprimer.mutateAsync'],
      ['async function reimprimerLigne()', 'reimprimer.mutateAsync'],
      ['async function reimprimerSachet(', 'reimprimer.mutateAsync'],
      ['async function relancer()', 'imprimerSachets()'],
    ] as const) {
      const f = corps(debut);
      expect(f, debut).toContain('impression.tenir(');
      expect(f.indexOf(rpc), debut).toBeGreaterThan(f.indexOf('impression.tenir('));
    }
  });

  // Review fix: the browser says nothing when the dialog is cancelled, so no toast may claim
  // that a label came out; it hands over and points at the relaunch.
  it('the toasts say the labels were sent, never that they were printed', () => {
    const toasts = [...etiquettes.matchAll(/toast\(\s*`([^`]*)`/g)].map((m) => m[1] ?? '');
    expect(toasts.length).toBeGreaterThanOrEqual(3);
    for (const t of toasts) expect(t).not.toMatch(/imprimées?|réimprimées?/);
    expect(toasts.filter((t) => t.includes("Rien n'est sorti ? « Relancer l'impression ».")).length).toBe(2);
    expect(toasts).toContain("Étiquette ${s.id} envoyée à l'impression");
  });
});

describe('verrouImpression: one print sequence at a time', () => {
  it('ignores a second call while one runs, then accepts the next one', async () => {
    const etats: boolean[] = [];
    const tenir = verrouImpression((e) => etats.push(e));
    let liberer = () => {};
    const appels: string[] = [];
    const premier = tenir(
      () =>
        new Promise<void>((r) => {
          appels.push('premier');
          liberer = r;
        }),
    );
    await tenir(async () => {
      appels.push('double clic');
    });
    expect(appels).toEqual(['premier']);
    expect(etats).toEqual([true]);
    liberer();
    await premier;
    expect(etats).toEqual([true, false]);
    await tenir(async () => {
      appels.push('suivant');
    });
    expect(appels).toEqual(['premier', 'suivant']);
    expect(etats).toEqual([true, false, true, false]);
  });

  it('a failed sequence releases the lock and passes the error on', async () => {
    const etats: boolean[] = [];
    const tenir = verrouImpression((e) => etats.push(e));
    await expect(tenir(() => Promise.reject(new Error('RPC refusée')))).rejects.toThrow('RPC refusée');
    expect(etats).toEqual([true, false]);
    let passe = false;
    await tenir(async () => {
      passe = true;
    });
    expect(passe).toBe(true);
  });

  it('the hook hands the lock and the plain print to the screens', () => {
    const impression = source('src/components/Impression.tsx');
    expect(impression).toMatch(/const \[tenir\] = useState\(\(\) => verrouImpression\(setEnCours\)\)/);
    expect(impression).toContain('return { imprimer, tenir, enCours };');
  });
});

describe('NoteImprimante: which printer', () => {
  it('a label goes to the Zebra, 98 x 150 mm', () => {
    expect(renderToStaticMarkup(createElement(NoteImprimante))).toContain('Imprimante ZDesigner Étiquettes CBDOO, 98 x 150 mm');
  });

  it('an A4 sheet goes anywhere but the Zebra (Chrome reopens on the last printer used)', () => {
    const html = renderToStaticMarkup(createElement(NoteImprimante, { format: 'a4' }));
    expect(html).toContain('Imprimante A4 (pas la Zebra), ou « Enregistrer au format PDF ».');
    expect(html).not.toContain('ZDesigner');
  });
});
