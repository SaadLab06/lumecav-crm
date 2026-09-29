/**
 * Where the phone menu row scrolls to (wave 14, W12-tel; docs/wave12/telephone.md).
 *
 * Under 760 px `#nav` is one horizontal row that scrolls sideways. With 8 entries (Lukasz,
 * Admin) it is wider than the screen and opened scrolled to the start, so "Journal" or
 * "Accès" could be the highlighted entry and sit off screen. `Nav` measures the row and the
 * current link and sets only the row's `scrollLeft` from `positionMenu`. It never calls
 * `scrollIntoView`, which may also scroll the page or `#main`.
 *
 * Pure arithmetic on numbers the browser gives (`getBoundingClientRect`, `clientWidth`,
 * `scrollLeft`, `scrollWidth`), so it is tested without a DOM (tests/defilement.test.ts).
 */

/** The scrolling row: its visible box in viewport pixels, and its scroll state. */
export interface Rangee {
  left: number;
  width: number;
  scrollLeft: number;
  scrollWidth: number;
}

/** An item of the row, in viewport pixels. */
export interface Boite {
  left: number;
  width: number;
}

/** What `Nav` last set: for which current entry, and the offset it left the row at. */
export interface DernierePosition {
  cle: string | null;
  scrollLeft: number;
}

/**
 * The `scrollLeft` that shows `item` in `rangee`. Unchanged when the item is already fully
 * visible, so the row does not jump; otherwise the offset that centres it, clamped to the
 * scrollable range and never negative.
 */
export function centrerDansRangee(rangee: Rangee, item: Boite): number {
  const maximum = Math.max(0, rangee.scrollWidth - rangee.width);
  const visible = item.left >= rangee.left && item.left + item.width <= rangee.left + rangee.width;
  if (visible) return Math.min(Math.max(0, rangee.scrollLeft), maximum);
  // The item's left edge in the row's own content coordinates.
  const debut = item.left - rangee.left + rangee.scrollLeft;
  const cible = debut - (rangee.width - item.width) / 2;
  return Math.round(Math.min(Math.max(0, cible), maximum));
}

/**
 * The new `scrollLeft` for the menu row, or `null` to leave it alone:
 *   - the row does not overflow (the desktop column, or a phone row that fits);
 *   - there is no current entry in it;
 *   - the current entry is the one `Nav` last placed and the row has moved since, which
 *     means the person scrolled it by hand; a badge count arriving must not snap it back.
 * A different current entry is always brought into view.
 */
export function positionMenu(
  rangee: Rangee,
  courant: Boite | null,
  cle: string | null,
  derniere: DernierePosition | null,
): number | null {
  if (rangee.scrollWidth <= rangee.width) return null;
  if (!courant) return null;
  if (derniere && derniere.cle === cle && Math.abs(rangee.scrollLeft - derniere.scrollLeft) > 1) return null;
  return centrerDansRangee(rangee, courant);
}
