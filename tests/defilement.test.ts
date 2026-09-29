/**
 * tests/defilement.test.ts
 *
 * The phone menu row scrolls its current entry into view (wave 14, W12-tel). `Nav` feeds
 * `positionMenu` the browser's measurements and sets only `#nav`'s `scrollLeft` from the
 * answer; the arithmetic is tested here with plain numbers, no DOM.
 *
 * The row below is a 375 px phone: `#nav` from x = 0, 375 px wide, 8 entries of 100 px, so
 * 800 px of content and at most 425 px of scroll.
 */
import { describe, expect, it } from 'vitest';
import { centrerDansRangee, positionMenu } from '@/lib/defilement';
import type { Rangee } from '@/lib/defilement';

const LARGEUR = 375;
const CONTENU = 800;
const MAX = CONTENU - LARGEUR;

/** The row scrolled to `scrollLeft`, and entry `i` (0 to 7) where the browser draws it. */
function rangee(scrollLeft = 0): Rangee {
  return { left: 0, width: LARGEUR, scrollLeft, scrollWidth: CONTENU };
}
function entree(i: number, scrollLeft = 0) {
  return { left: i * 100 - scrollLeft, width: 100 };
}

describe('centrerDansRangee', () => {
  it('leaves the row where it is when the entry is already fully visible', () => {
    expect(centrerDansRangee(rangee(0), entree(0))).toBe(0);
    expect(centrerDansRangee(rangee(0), entree(2))).toBe(0);
    expect(centrerDansRangee(rangee(150), entree(3, 150))).toBe(150);
  });

  it('centres an entry past the right edge', () => {
    // Entry 5 spans 500 to 600 in the content: centred means 550 - 375 / 2 = 362.5.
    expect(centrerDansRangee(rangee(0), entree(5))).toBe(363);
  });

  it('brings a half visible entry fully into view', () => {
    // Entry 3 spans 300 to 400, the screen ends at 375.
    const cible = centrerDansRangee(rangee(0), entree(3));
    expect(cible).toBeGreaterThan(25);
    expect(300 - cible).toBeGreaterThanOrEqual(0);
    expect(400 - cible).toBeLessThanOrEqual(LARGEUR);
  });

  it('stops at the end of the row for the last entry', () => {
    expect(centrerDansRangee(rangee(0), entree(7))).toBe(MAX);
  });

  it('never goes below 0 for an entry off the left edge', () => {
    expect(centrerDansRangee(rangee(MAX), entree(0, MAX))).toBe(0);
    expect(centrerDansRangee(rangee(MAX), entree(1, MAX))).toBe(0);
  });

  it('stays within the scrollable range whatever it is given', () => {
    for (let s = 0; s <= MAX; s += 25) {
      for (let i = 0; i < 8; i++) {
        const cible = centrerDansRangee(rangee(s), entree(i, s));
        expect(cible).toBeGreaterThanOrEqual(0);
        expect(cible).toBeLessThanOrEqual(MAX);
        // And the entry ends up fully on screen.
        expect(i * 100 - cible).toBeGreaterThanOrEqual(0);
        expect(i * 100 + 100 - cible).toBeLessThanOrEqual(LARGEUR);
      }
    }
  });

  it('works for a row that does not start at the left of the viewport', () => {
    const decalee: Rangee = { left: 40, width: LARGEUR, scrollLeft: 0, scrollWidth: CONTENU };
    expect(centrerDansRangee(decalee, { left: 40 + 500, width: 100 })).toBe(363);
  });
});

describe('positionMenu', () => {
  it('does nothing on a row that fits (the desktop column, a short phone menu)', () => {
    expect(positionMenu({ left: 0, width: 196, scrollLeft: 0, scrollWidth: 196 }, { left: 0, width: 180 }, 'A', null)).toBeNull();
    expect(positionMenu({ left: 0, width: LARGEUR, scrollLeft: 0, scrollWidth: 300 }, entree(2), 'Q', null)).toBeNull();
  });

  it('does nothing without a current entry', () => {
    expect(positionMenu(rangee(0), null, null, null)).toBeNull();
  });

  it('scrolls to the current entry the first time', () => {
    expect(positionMenu(rangee(0), entree(7), 'S', null)).toBe(MAX);
  });

  it('leaves alone a row the person scrolled by hand, for the same current entry', () => {
    // Nav put the row at 425 for S; the person dragged it back to 0; a badge then arrives.
    expect(positionMenu(rangee(0), entree(7), 'S', { cle: 'S', scrollLeft: MAX })).toBeNull();
  });

  it('keeps following the same entry while nobody touched the row', () => {
    // Badges arrived and widened the earlier entries: still at the offset Nav left.
    const plusLarge: Rangee = { left: 0, width: LARGEUR, scrollLeft: 100, scrollWidth: 1100 };
    expect(positionMenu(plusLarge, { left: 780 - 100, width: 100 }, 'S', { cle: 'S', scrollLeft: 100 })).toBe(
      Math.round(780 - (LARGEUR - 100) / 2),
    );
  });

  it('always brings a newly current entry into view, even after a manual scroll', () => {
    // Entry 4 spans 400 to 500: centred means 450 - 375 / 2 = 262.5.
    expect(positionMenu(rangee(0), entree(4), 'R', { cle: 'S', scrollLeft: MAX })).toBe(263);
  });
});
