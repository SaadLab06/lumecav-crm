/**
 * Phone layout guard (wave 12, docs/wave12/telephone.md). No browser: it reads the two
 * stylesheets and the screens as text and checks what keeps the CRM usable on a 375 px
 * phone, so a later edit cannot quietly bring the desktop-only shell back.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The one phone breakpoint, shared by the app shell and the capture block. */
const TELEPHONE = 760;

// Read from disk: Vitest turns a `.css?raw` import into an empty string.
const indexCss = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const mediasCss = readFileSync(new URL('../src/components/medias.css', import.meta.url), 'utf8');

const sources = import.meta.glob<string>(['../src/screens/**/*.tsx', '../src/components/**/*.tsx'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

function sansCommentaires(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function largeursMax(css: string): number[] {
  return [...sansCommentaires(css).matchAll(/@media\s*\(max-width:\s*(\d+)px\)/g)].map((m) => Number(m[1]));
}

/** The body of the `@media (max-width: Npx)` block, braces balanced, '' when absent. */
function blocMedia(css: string, px: number): string {
  const texte = sansCommentaires(css);
  const debut = texte.search(new RegExp(`@media\\s*\\(max-width:\\s*${px}px\\)\\s*\\{`));
  if (debut < 0) return '';
  const ouverture = texte.indexOf('{', debut);
  let profondeur = 0;
  for (let i = ouverture; i < texte.length; i++) {
    if (texte[i] === '{') profondeur++;
    else if (texte[i] === '}' && --profondeur === 0) return texte.slice(ouverture + 1, i);
  }
  return '';
}

/** Declarations of the rule whose selector list is exactly `selecteur`, '' when absent. */
function regle(bloc: string, selecteur: string): string {
  for (const m of bloc.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if ((m[1] ?? '').trim() === selecteur) return m[2] ?? '';
  }
  return '';
}

function normalise(declarations: string): string {
  return declarations.replace(/\s+/g, ' ').replace(/\s*([:;,()])\s*/g, '$1');
}

describe('phone breakpoint', () => {
  it('is the same number in src/index.css and src/components/medias.css', () => {
    expect(largeursMax(indexCss)).toContain(TELEPHONE);
    expect(largeursMax(mediasCss)).toEqual([TELEPHONE]);
  });
});

describe('phone layout, src/index.css under 760 px', () => {
  const bloc = blocMedia(indexCss, TELEPHONE);
  const a = (selecteur: string) => normalise(regle(bloc, selecteur));

  it('exists', () => {
    expect(bloc.length).toBeGreaterThan(0);
  });

  it('puts the menu in a horizontal scrolling row above the content', () => {
    expect(a('#layout')).toContain('flex-direction:column');
    expect(a('#nav')).toContain('width:auto');
    expect(a('#nav')).toContain('display:flex');
    expect(a('#nav')).toContain('overflow-x:auto');
    expect(a('#nav .grp')).toContain('display:none');
    expect(a('#nav a')).toContain('white-space:nowrap');
  });

  it('lets the top bar wrap, with its three buttons on their own row', () => {
    expect(a('#top .outils')).toContain('flex-wrap:wrap');
    expect(a('#top .outils')).toContain('margin-left:0');
  });

  it('keeps wide content inside its block instead of widening the page', () => {
    expect(a('#main')).toContain('overflow-x:auto');
    expect(a('table.t')).toContain('overflow-x:auto');
    expect(a('.drop')).toContain('min-width:0');
    expect(a('.kv')).toContain('grid-template-columns:minmax(0,1fr)');
    expect(a('.form')).toContain('grid-template-columns:minmax(0,1fr)');
    expect(a('.gline .row')).toContain('flex-direction:column');
  });

  it('gives buttons and segmented controls a 44 px tap height', () => {
    expect(a('.btn, .tool, .sim, .seg button, .tabs button, .pf')).toContain('min-height:44px');
    expect(a('#nav a')).toContain('min-height:44px');
    expect(a('.uarrow')).toContain('min-height:44px');
  });
});

describe('inline widths in screens and components', () => {
  it('found the files, with their text', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    expect(Object.values(sources).every((texte) => texte.length > 0)).toBe(true);
    expect(Object.values(sources).some((texte) => texte.includes('minWidth'))).toBe(true);
  });

  it('sets no fixed minimum width a 375 px phone cannot hold', () => {
    // A fixed minimum above 160 px no longer fits beside a label on a phone; write it as
    // `min(Npx, 100%)`, which is the same on a desktop.
    const fautifs: string[] = [];
    for (const [fichier, texte] of Object.entries(sources)) {
      for (const m of texte.matchAll(/minWidth:\s*(\d+)/g)) {
        if (Number(m[1]) > 160) fautifs.push(`${fichier}: minWidth ${m[1]}`);
      }
    }
    expect(fautifs).toEqual([]);
  });

  it('builds no inline grid out of fixed pixel columns', () => {
    const fautifs = Object.entries(sources)
      .filter(([, texte]) => /gridTemplateColumns:\s*['"`][^'"`]*\d+px/.test(texte))
      .map(([fichier]) => fichier);
    expect(fautifs).toEqual([]);
  });
});
