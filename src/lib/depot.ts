import { useState } from 'react';

/**
 * Drag and drop a file onto an upload area (Lukasz, 2026-10-20: dropping a devis on
 * "Déposer le devis" did nothing, only a click opened the file picker). The dropped file
 * goes to the same function the hidden `<input type="file">` calls, so it gets the same
 * checks. `survol` is true while a file is held over the area, to paint it pale yellow.
 *
 * Only drags that carry files are taken: a dragged piece of text still drops into a text
 * field as usual.
 */

interface Glisser {
  dataTransfer: DataTransfer | null;
  currentTarget: { contains(n: Node | null): boolean };
  relatedTarget: EventTarget | null;
  preventDefault(): void;
}

export const avecFichiers = (e: { dataTransfer: DataTransfer | null }) =>
  Boolean(e.dataTransfer?.types.includes('Files'));

/** The three handlers, apart from React state so tests/depot.test.ts can call them. */
export function gestesDepot(onFichier: (f: File) => void, setSurvol: (v: boolean) => void) {
  return {
    onDragOver(e: Glisser) {
      if (!avecFichiers(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      setSurvol(true);
    },
    onDragLeave(e: Glisser) {
      // Moving onto a button inside the area is not leaving it.
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSurvol(false);
    },
    onDrop(e: Glisser) {
      if (!avecFichiers(e)) return;
      e.preventDefault();
      setSurvol(false);
      const f = e.dataTransfer?.files[0];
      if (f) onFichier(f);
    },
  };
}

/** Spread `props` on the area. `actif` false (disabled, sending) takes no drop. */
export function useDepot(onFichier: (f: File) => void, actif = true) {
  const [survol, setSurvol] = useState(false);
  return { survol: actif && survol, props: actif ? gestesDepot(onFichier, setSurvol) : {} };
}

/**
 * A file dropped beside an upload area must not make the browser open it in place of the
 * CRM. Areas that take the drop have already called preventDefault, so they are untouched.
 */
export function bloquerDepotHorsZone() {
  window.addEventListener('dragover', (e) => {
    if (!avecFichiers(e) || e.defaultPrevented) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
  });
  window.addEventListener('drop', (e) => {
    if (avecFichiers(e)) e.preventDefault();
  });
}
