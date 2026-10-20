import { describe, expect, it } from 'vitest';
import { gestesDepot } from '@/lib/depot';

/** A drag event as the browser gives it, with only what gestesDepot reads. */
function glisser(types: string[], files: File[] = [], dedans = false) {
  const e = {
    dataTransfer: { types, files, dropEffect: 'none' } as unknown as DataTransfer,
    currentTarget: { contains: () => dedans },
    relatedTarget: null,
    empeche: false,
    preventDefault() {
      e.empeche = true;
    },
  };
  return e;
}

describe('glisser-déposer un fichier', () => {
  const devis = new File(['%PDF'], 'devis.pdf', { type: 'application/pdf' });

  it('un fichier lâché sur la zone est choisi, comme au clic', () => {
    const recus: File[] = [];
    const survols: boolean[] = [];
    const g = gestesDepot((f) => recus.push(f), (v) => survols.push(v));

    const dessus = glisser(['Files'], [devis]);
    g.onDragOver(dessus);
    expect(dessus.empeche).toBe(true);
    expect(survols).toEqual([true]);

    const lache = glisser(['Files'], [devis]);
    g.onDrop(lache);
    expect(lache.empeche).toBe(true);
    expect(recus).toEqual([devis]);
    expect(survols).toEqual([true, false]);
  });

  it('du texte glissé est laissé au navigateur', () => {
    const recus: File[] = [];
    const g = gestesDepot((f) => recus.push(f), () => {});
    const texte = glisser(['text/plain']);
    g.onDragOver(texte);
    g.onDrop(texte);
    expect(texte.empeche).toBe(false);
    expect(recus).toEqual([]);
  });

  it('passer sur un bouton de la zone ne la quitte pas', () => {
    const survols: boolean[] = [];
    const g = gestesDepot(() => {}, (v) => survols.push(v));
    g.onDragLeave(glisser(['Files'], [], true));
    expect(survols).toEqual([]);
    g.onDragLeave(glisser(['Files'], [], false));
    expect(survols).toEqual([false]);
  });
});
