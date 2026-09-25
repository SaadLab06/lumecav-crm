/**
 * The n8n driver's pure mapping (src/adapters/ai.ts): n8n's answers to the shapes the
 * screens use, the unreadable cases, the MIME check and the base64 encoding.
 */
import { describe, expect, it } from 'vitest';
import { enBase64, FixturesAiDriver, interpreterEtiquette, interpreterPiece, mimeDocument } from '@/adapters/ai';

describe('interpreterPiece', () => {
  it("reprend la réponse n8n d'un devis", () => {
    const r = interpreterPiece('devis', 'Devis_GV.pdf', {
      mode: 'Devis',
      nom: 'Devis_GV.pdf',
      fournisseurLu: 'GREEN VALLEY SAS',
      montant: 7000,
      iban: 'FR76 3000 6000 0112 3456 7890 189',
      lignes: [
        { ref: 'Amnesia', q: 10, p: 0.45 },
        { ref: 'Lemon Haze', q: 5, p: 0.5 },
      ],
    });
    expect(r).toEqual({
      illisible: false,
      lu: {
        mode: 'Devis',
        label: 'Devis_GV.pdf',
        nom: 'Devis_GV.pdf',
        fournisseurLu: 'GREEN VALLEY SAS',
        montant: 7000,
        iban: 'FR76 3000 6000 0112 3456 7890 189',
        dateFacture: undefined,
        lignes: [
          { ref: 'Amnesia', q: 10, p: 0.45 },
          { ref: 'Lemon Haze', q: 5, p: 0.5 },
        ],
      },
    });
  });

  it("garde la date d'une facture au format AAAA-MM-JJ et écarte une date mal formée", () => {
    const ok = interpreterPiece('facture', 'f.pdf', { fournisseurLu: 'X', montant: 1, dateFacture: '2026-09-12', lignes: [] });
    expect(ok.illisible === false && ok.lu.dateFacture).toBe('2026-09-12');
    expect(ok.illisible === false && ok.lu.mode).toBe('Facture');
    const ko = interpreterPiece('facture', 'f.pdf', { fournisseurLu: 'X', dateFacture: '12/09/2026' });
    expect(ko.illisible === false && ko.lu.dateFacture).toBeUndefined();
  });

  it('une erreur n8n est une lecture impossible, avec le détail', () => {
    expect(interpreterPiece('devis', 'd.pdf', { erreur: 'lecture impossible', detail: 'aucune annotation' })).toEqual({
      illisible: true,
      detail: 'aucune annotation',
    });
  });

  it('une réponse vide est une lecture impossible', () => {
    expect(interpreterPiece('devis', 'd.pdf', { mode: 'Devis', nom: 'd.pdf', fournisseurLu: '', lignes: [] })).toEqual({
      illisible: true,
    });
    expect(interpreterPiece('devis', 'd.pdf', null)).toEqual({ illisible: true });
  });

  it('ignore les lignes vides et met 0 aux nombres absents', () => {
    const r = interpreterPiece('devis', 'd.pdf', { fournisseurLu: 'X', lignes: [{ ref: '' }, { ref: 'Gelato', q: 'deux' }] });
    expect(r.illisible === false && r.lu.lignes).toEqual([{ ref: 'Gelato', q: 0, p: 0 }]);
  });
});

describe('interpreterEtiquette', () => {
  it('reprend expéditeur et transporteur', () => {
    expect(interpreterEtiquette('e.jpg', { nom: 'e.jpg', exp: 'GREEN VALLEY SAS', transp: 'CHRONOPOST', illisible: false })).toEqual({
      nom: 'e.jpg',
      exp: 'GREEN VALLEY SAS',
      transp: 'CHRONOPOST',
    });
  });

  it('illisible, erreur ou expéditeur absent donnent illisible', () => {
    expect(interpreterEtiquette('e.jpg', { nom: 'e.jpg', illisible: true })).toEqual({ nom: 'e.jpg', illisible: true });
    expect(interpreterEtiquette('e.jpg', { erreur: 'lecture impossible' })).toEqual({ nom: 'e.jpg', illisible: true });
    expect(interpreterEtiquette('e.jpg', { exp: '  ', illisible: false })).toEqual({ nom: 'e.jpg', illisible: true });
  });
});

describe('mimeDocument', () => {
  it('prend le type du fichier, sinon son extension, et refuse le reste', () => {
    expect(mimeDocument({ name: 'a.pdf', type: 'application/pdf' })).toBe('application/pdf');
    expect(mimeDocument({ name: 'photo.JPG', type: '' })).toBe('image/jpeg');
    expect(mimeDocument({ name: 'photo.heic', type: 'image/heic' })).toBeNull();
    expect(mimeDocument({ name: 'page.html', type: 'text/html' })).toBeNull();
  });
});

describe('enBase64', () => {
  it('encode par tranches sans erreur au-delà de 32 Ko', async () => {
    const octets = new Uint8Array(100_000).map((_, i) => i % 256);
    const b64 = await enBase64(new Blob([octets]));
    expect(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))).toEqual(octets);
  });
});

describe('FixturesAiDriver', () => {
  it("n'est pas réel et garde ses lectures par référence", async () => {
    const d = new FixturesAiDriver();
    expect(d.reel).toBe(false);
    expect((await d.lireDevis('devis_gv'))?.fournisseurLu).toBe('Green Valley');
    expect((await d.lireEtiquette('flou'))?.illisible).toBe(true);
  });
});
