import { useState } from 'react';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import './impression.css';

/**
 * Printing from the CRM, native `window.print()`, no popup and no dependency. Wave 14,
 * P0-3 (bag labels) and P3-2 (box plan).
 *
 * `imprimer(contenu, format)` renders `contenu` into a `div.zone-impression` appended to
 * <body> (its own React root: what is printed is plain markup built from props, it needs no
 * provider), sets the page size, waits for the layout and the fonts, and opens the browser's
 * print dialog. While a print runs the <html> element carries `impression-en-cours`, and
 * impression.css then prints that zone alone: the CRM itself (#root) and anything else on
 * <body> stays off the paper. Outside a print the zone is never shown and Ctrl+P prints the
 * screen as before.
 *
 * In-page on purpose: the call comes after an RPC (`await`), and a popup opened there would
 * be blocked by the browser, as the old special-bag label's print window could be.
 *
 * Formats:
 *  - 'etiquette': the Zebra "ZDesigner Étiquettes CBDOO", 98 x 150 mm, no margin, one label
 *    per page (EtiquetteZebra). The driver's stock must be 98 x 150 mm and Chrome's scale
 *    100 %, as for the J0 labels.
 *  - 'a4': an A4 sheet, 12 mm margins (the box plan).
 */

export type FormatImpression = 'etiquette' | 'a4';

const PAGES: Record<FormatImpression, string> = {
  etiquette: '@page { size: 98mm 150mm; margin: 0; }',
  a4: '@page { size: A4 portrait; margin: 12mm; }',
};

export const CLASSE_EN_COURS = 'impression-en-cours';

interface Session {
  racine: Root;
  zone: HTMLDivElement;
  page: HTMLStyleElement;
}

let courante: Session | null = null;

/** Takes the zone, the page size and the class away. Safe to call twice. */
function nettoyer(session: Session | null) {
  if (!session) return;
  session.racine.unmount();
  session.zone.remove();
  session.page.remove();
  if (courante === session) {
    courante = null;
    document.documentElement.classList.remove(CLASSE_EN_COURS);
  }
}

function image(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Prints `contenu` in `format`. Resolves once the dialog is handed to the browser; the zone
 * is removed on `afterprint` (or by the next print, if a browser never fires it).
 */
export async function imprimer(contenu: ReactNode, format: FormatImpression): Promise<void> {
  nettoyer(courante);

  const zone = document.createElement('div');
  zone.className = `zone-impression zone-${format}`;
  document.body.appendChild(zone);
  const page = document.createElement('style');
  page.id = 'page-impression';
  page.textContent = PAGES[format];
  document.head.appendChild(page);
  const racine = createRoot(zone);
  const session: Session = { racine, zone, page };
  courante = session;

  flushSync(() => racine.render(contenu));
  document.documentElement.classList.add(CLASSE_EN_COURS);
  // Two frames for the layout, then the fonts: a label printed before Arial is ready would
  // be drawn in a fallback face with other widths.
  await image();
  await image();
  if (document.fonts?.ready) await document.fonts.ready;

  const apres = () => {
    window.removeEventListener('afterprint', apres);
    nettoyer(session);
  };
  window.addEventListener('afterprint', apres);
  window.print();
}

/**
 * One print sequence at a time. `tenir(etapes)` runs a whole sequence (the RPC, the read
 * back, the print) and resolves at once, doing nothing, if another one is still running:
 * between the RPC's answer and the print dialog a button would otherwise be live again for a
 * moment, and a second click would record a second box plan or print the same bags twice.
 * The plain boolean closes the window even before React re-renders; `signaler` mirrors it
 * for the buttons. An error in `etapes` releases the lock and is passed on.
 */
export function verrouImpression(signaler: (enCours: boolean) => void) {
  let tenu = false;
  return async function tenir(etapes: () => Promise<void>): Promise<void> {
    if (tenu) return;
    tenu = true;
    signaler(true);
    try {
      await etapes();
    } finally {
      tenu = false;
      signaler(false);
    }
  };
}

/**
 * The screens' print handle: `tenir` (one lock per component), the plain `imprimer` to call
 * inside it, and `enCours` for the buttons ("Impression en cours").
 */
export function useImpression() {
  const [enCours, setEnCours] = useState(false);
  const [tenir] = useState(() => verrouImpression(setEnCours));
  return { imprimer, tenir, enCours };
}
