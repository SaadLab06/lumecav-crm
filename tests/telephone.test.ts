/**
 * Phone layout guard (wave 12, docs/wave12/telephone.md). No browser: it reads the two
 * stylesheets and the screens as text and checks what keeps the CRM usable on a 375 px
 * phone, so a later edit cannot quietly bring the desktop-only shell back.
 *
 * Wave 14 (W12-tel) adds the two open items: a grey button says why on a phone (Btn,
 * ChoixMedia and the top bar's Retour, rendered to static markup in node with the session
 * cache set by hand, as tests/simbtn.test.ts does), and the menu row scrolls to its current
 * entry (Nav; the arithmetic is in tests/defilement.test.ts).
 */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { Btn } from '@/components/Btn';
import { ChoixMedia } from '@/components/ChoixMedia';
import { TopBar } from '@/components/TopBar';
import type { Role } from '@/domain/constants';
import { CLE_AUJOURDHUI, CLE_HORLOGE_REELLE } from '@/hooks/horloge';
import { CLE_RETOUR } from '@/hooks/transverse';
import type { EtatRetour } from '@/hooks/transverse';
import { CLE_SESSION } from '@/lib/session';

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

/** The stylesheet with every `@media` block cut out: the rules a desktop applies. */
function horsMedia(css: string): string {
  let texte = sansCommentaires(css);
  for (;;) {
    const debut = texte.search(/@media[^{]*\{/);
    if (debut < 0) return texte;
    let profondeur = 0;
    let fin = texte.length;
    for (let i = texte.indexOf('{', debut); i < texte.length; i++) {
      if (texte[i] === '{') profondeur++;
      else if (texte[i] === '}' && --profondeur === 0) {
        fin = i + 1;
        break;
      }
    }
    texte = texte.slice(0, debut) + texte.slice(fin);
  }
}

/** Static markup of `element` for a person with `role`; `null` is a session still loading. */
function rendu(role: Role | null, element: ReactElement): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (role) client.setQueryData(CLE_SESSION, { userId: 'u', email: 'x@lumecav.local', role, nom: null });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, element));
}

/** The text of every reason line in `html`. */
function lignesRaison(html: string): string[] {
  return [...html.matchAll(/<span[^>]*class="raison-tel[^"]*"[^>]*>([^<]*)<\/span>/g)].map((m) => m[1] ?? '');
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

describe('a grey button says why on a phone (wave 14, W12-tel)', () => {
  const bloc = blocMedia(indexCss, TELEPHONE);

  it('hides the reason line on a desktop and shows it under 760 px', () => {
    // Desktop: the mockup's look, the reason stays in `title` (wave 4 X1).
    expect(normalise(regle(horsMedia(indexCss), '.raison-tel'))).toContain('display:none');
    expect(normalise(regle(bloc, '.raison-tel'))).toContain('display:block');
  });

  it('gives the top bar reason a row of its own', () => {
    expect(normalise(regle(bloc, '#top .outils .raison-tel'))).toContain('flex:1 1 100%');
  });

  it('renders the reason of actif={false} under the button, which is described by it', () => {
    const html = rendu('Karol', createElement(Btn, { actif: false, raison: 'Photo manquante' }, 'Valider'));
    expect(html).toMatch(/<button[^>]*disabled=""/);
    expect(html).toContain('title="Photo manquante"');
    const id = html.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`<span id="${id}" class="raison-tel">Photo manquante</span>`);
  });

  it("renders \"Réservé à\" for someone else's button, marked reserve", () => {
    const html = rendu('Karol', createElement(Btn, { qui: ['Lukasz'] }, 'Prêt à produire'));
    expect(html).toMatch(/<button[^>]*disabled=""/);
    expect(lignesRaison(html)).toEqual(['Réservé à : Lukasz']);
    expect(html).toContain('class="raison-tel reserve"');
  });

  it('leaves an enabled button exactly as it was', () => {
    const avant = '<div><button type="button" class="btn">OK</button></div>';
    expect(rendu('Karol', createElement(Btn, { qui: ['Karol'] }, 'OK'))).toBe(avant);
    expect(rendu('Admin', createElement(Btn, { qui: ['Lukasz'] }, 'OK'))).toBe(avant);
    expect(rendu('Karol', createElement(Btn, { actif: true, raison: 'jamais affiché' }, 'OK'))).toBe(avant);
  });

  it('prints no line for a reason-less grey button, nor while the session loads', () => {
    expect(lignesRaison(rendu('Karol', createElement(Btn, { disabled: true }, 'OK')))).toEqual([]);
    const chargement = rendu(null, createElement(Btn, { qui: ['Karol'] }, 'OK'));
    expect(chargement).toMatch(/<button[^>]*disabled=""/);
    expect(lignesRaison(chargement)).toEqual([]);
  });

  it('keeps only the title with raisonTel={false}', () => {
    const html = rendu('Karol', createElement(Btn, { actif: false, raison: 'Envoi en cours', raisonTel: false }, 'OK'));
    expect(html).toContain('title="Envoi en cours"');
    expect(html).not.toContain('aria-describedby');
    expect(lignesRaison(html)).toEqual([]);
  });

  it("says a disabled upload zone's reason once, not once per source button", () => {
    const zone = { accept: 'image/*', disabled: true, raison: 'Colis pas encore reçu', onConfirmer: async () => {} };
    for (const cadre of [true, false]) {
      const html = rendu('LUMECAV', createElement(ChoixMedia, { ...zone, cadre }));
      // Two sources for an image: take a photo, import a file. Both grey, both with a title.
      expect(html.match(/<button[^>]*disabled=""[^>]*title="Colis pas encore reçu"/g)?.length).toBe(2);
      expect(lignesRaison(html)).toEqual(['Colis pas encore reçu']);
    }
  });

  it('says "Réservé à" once for a zone that belongs to someone else, and nothing when enabled', () => {
    const zone = { accept: 'image/*', qui: ['LUMECAV'] as Role[], onConfirmer: async () => {} };
    expect(lignesRaison(rendu('Gauthier', createElement(ChoixMedia, zone)))).toEqual(['Réservé à : LUMECAV']);
    expect(lignesRaison(rendu('LUMECAV', createElement(ChoixMedia, zone)))).toEqual([]);
  });

});

describe('the top bar says why Retour is refused (wave 14, W12-tel, TopBar.tsx)', () => {
  // The spec: Retour is refused "with the button saying why". TopBar.tsx belongs to
  // another lane in wave 14; the refusal test goes green once snippet 1 of
  // docs/wave14/secu.md lands. The other three are the must-still-work direction: only a
  // refused named action gets a line, never the idle, loading or enabled states.

  /** The top bar for Karol with `retour_etat()` answering `etat` (`undefined`: in flight). */
  function barre(etat?: EtatRetour): string {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(CLE_SESSION, { userId: 'u', email: 'x@lumecav.local', role: 'Karol', nom: null });
    client.setQueryData(CLE_AUJOURDHUI, '2026-09-28');
    client.setQueryData(CLE_HORLOGE_REELLE, true);
    if (etat) client.setQueryData(CLE_RETOUR, etat);
    return renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(TopBar)));
  }

  /** The opening tag of the Retour button. */
  function boutonRetour(html: string): string {
    const m = html.match(/<button[^>]*>Retour<\/button>/);
    expect(m, 'the Retour button').toBeTruthy();
    return m?.[0] ?? '';
  }

  it('prints the reason of a refused undo once, and describes the button with it', () => {
    const raison = 'Impossible : un colis est déjà relié';
    const html = barre({ actif: false, raison, label: 'Retour : Relier un colis' });
    const bouton = boutonRetour(html);
    expect(bouton).toContain('disabled=""');
    expect(bouton).toContain(`title="${raison}"`);
    expect(bouton, 'TopBar.tsx: apply snippet 1 of docs/wave14/secu.md').toContain('aria-describedby="raison-retour"');
    expect(lignesRaison(html)).toEqual([raison]);
    expect(html).toContain(`<span id="raison-retour" class="raison-tel">${raison}</span>`);
  });

  it('prints nothing when there is nothing to undo, or no session (label "Retour")', () => {
    for (const raison of ['Rien à annuler', 'Connexion requise']) {
      const html = barre({ actif: false, raison, label: 'Retour' });
      const bouton = boutonRetour(html);
      expect(bouton).toContain('disabled=""');
      expect(bouton).toContain(`title="${raison}"`);
      expect(bouton).not.toContain('aria-describedby');
      expect(lignesRaison(html)).toEqual([]);
    }
  });

  it('prints nothing while retour_etat() is still answering', () => {
    const html = barre();
    const bouton = boutonRetour(html);
    expect(bouton).toContain('disabled=""');
    expect(bouton).toContain('title="Vérification en cours"');
    expect(bouton).not.toContain('aria-describedby');
    expect(lignesRaison(html)).toEqual([]);
  });

  it('prints nothing on an enabled Retour', () => {
    const html = barre({ actif: true, raison: '', label: 'Retour : Relier un colis' });
    const bouton = boutonRetour(html);
    expect(bouton).not.toContain('disabled');
    expect(bouton).not.toContain('aria-describedby');
    expect(lignesRaison(html)).toEqual([]);
  });
});

describe('the menu row scrolls to the current entry (wave 14, W12-tel)', () => {
  const nav = sources['../src/components/Nav.tsx'] ?? '';

  it('found Nav.tsx', () => {
    expect(nav.length).toBeGreaterThan(0);
  });

  it("sets only the row's own scrollLeft, from positionMenu", () => {
    expect(nav).toContain('ref={navRef}');
    expect(nav).toContain('positionMenu(');
    expect(nav).toMatch(/nav\.scrollLeft = cible/);
    // scrollIntoView may scroll the page or #main as well.
    expect(nav).not.toContain('scrollIntoView');
  });
});
