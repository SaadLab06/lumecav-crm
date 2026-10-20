/**
 * The n8n driver's pure mapping (src/adapters/ai.ts): n8n's answers to the shapes the
 * screens use, the unreadable cases, the MIME check and the base64 encoding. Then the
 * driver itself against a simulated lire-document: a service failure throws, only a 200
 * `{ erreur }` is an unreadable document. Then the invoice flow of src/hooks/lecture.ts, and
 * dateDuJour (src/hooks/horloge.ts), which the same simulated client serves.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FunctionsFetchError as ErreurReseau, FunctionsHttpError as ErreurHttp } from '@supabase/supabase-js';
import {
  ai,
  enBase64,
  FixturesAiDriver,
  interpreterEtiquette,
  interpreterPiece,
  MESSAGE_TROP_GROS,
  mimeDocument,
  N8nAiDriver,
  reponseLecture,
  TAILLE_MAX_LECTURE,
  tailleLectureOk,
} from '@/adapters/ai';

import { lireEtEnregistrerEtiquette, lireEtEnregistrerFacture, nomUnique } from '@/hooks/lecture';
import { dateDuJour } from '@/hooks/horloge';
import { queryClient } from '@/lib/queryClient';

// The driver imports the client lazily; this stands in for it, so no network is involved.
// Storage too, for the invoice flow of src/hooks/lecture.ts.
const { invoke, rpc, upload, remove } = vi.hoisted(() => ({
  invoke: vi.fn(),
  rpc: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke }, rpc } }));
vi.mock('@/adapters/storage', () => ({ storage: { upload, remove } }));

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

  it.each(['2026-02-30', '2026-13-05', '2026-00-10', '2026-09-00', '2026-02-29', '1926-09-12', '0000-01-01'])(
    "écarte une date au bon format mais impossible ou hors de ce siècle (%s) : elle part à la saisie manuelle",
    (date) => {
      const r = interpreterPiece('facture', 'f.pdf', { fournisseurLu: 'X', dateFacture: date, lignes: [{ ref: 'A', q: 1, p: 1 }] });
      expect(r.illisible).toBe(false);
      expect(r.illisible === false && r.lu.dateFacture).toBeUndefined();
      expect(r.illisible === false && r.lu.lignes).toHaveLength(1);
    },
  );

  it.each(['2026-02-28', '2028-02-29', '2026-12-31', '2026-01-01'])('garde une vraie date (%s)', (date) => {
    const r = interpreterPiece('facture', 'f.pdf', { fournisseurLu: 'X', dateFacture: date });
    expect(r.illisible === false && r.lu.dateFacture).toBe(date);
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

  it('ne garde que les transporteurs de la liste (0732), jamais AUTRE ni un inconnu', () => {
    // A value outside reception_transporteur_check would fail the whole label read.
    const lu = (transp: unknown) => interpreterEtiquette('e.jpg', { exp: 'GREEN VALLEY SAS', transp }).transp;
    expect(lu('DPD')).toBe('DPD');
    expect(lu('mondial  relay')).toBe('MONDIAL RELAY');
    expect(lu('AUTRE')).toBeUndefined();
    expect(lu('TNT')).toBeUndefined();
    expect(lu('')).toBeUndefined();
    expect(interpreterEtiquette('e.jpg', { exp: 'GREEN VALLEY SAS', transp: 'AUTRE' })).toEqual({ nom: 'e.jpg', exp: 'GREEN VALLEY SAS' });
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

describe('reponseLecture', () => {
  it('un 200 est rendu tel quel, erreur comprise : une erreur sur un 200 est un document illisible', () => {
    const illisible = { erreur: 'lecture impossible', detail: 'aucune annotation' };
    expect(reponseLecture(200, illisible)).toBe(illisible);
    expect(interpreterPiece('facture', 'f.pdf', reponseLecture(200, illisible))).toEqual({
      illisible: true,
      detail: 'aucune annotation',
    });
    const lu = { fournisseurLu: 'X', lignes: [{ ref: 'Tarmac', q: 8, p: 0.42 }] };
    expect(reponseLecture(200, lu)).toBe(lu);
  });

  it.each([
    [502, { erreur: 'lecture impossible', detail: 'service de lecture HTTP 500' }, 'service de lecture HTTP 500'],
    [502, { erreur: 'lecture impossible', detail: 'service de lecture injoignable' }, 'service de lecture injoignable'],
    [504, { erreur: 'lecture impossible', detail: 'délai dépassé' }, 'délai dépassé'],
    [503, { message: 'Lecture de documents non configurée' }, 'Lecture de documents non configurée'],
    [502, null, 'HTTP 502'],
  ])('%i lève "Service de lecture indisponible" au lieu de rendre une lecture', (statut, corps, detail) => {
    expect(() => reponseLecture(statut, corps)).toThrow(
      'Service de lecture indisponible (' + detail + '). Réessayer plus tard.',
    );
  });

  it('sans statut (fonction injoignable) lève aussi', () => {
    expect(() => reponseLecture(null, null)).toThrow('Service de lecture indisponible (injoignable). Réessayer plus tard.');
  });

  it("un 4xx lève le message de la fonction, qui n'est pas une panne", () => {
    expect(() => reponseLecture(413, { message: MESSAGE_TROP_GROS })).toThrow(MESSAGE_TROP_GROS);
    expect(() => reponseLecture(403, { message: 'Écran C non modifiable' })).toThrow('Écran C non modifiable');
    expect(() => reponseLecture(401, null)).toThrow('Lecture refusée (HTTP 401)');
  });
});

describe('tailleLectureOk', () => {
  it('10 Mo passent, un octet de plus non', () => {
    expect(TAILLE_MAX_LECTURE).toBe(10 * 1024 * 1024);
    expect(tailleLectureOk({ size: 0 })).toBe(true);
    expect(tailleLectureOk({ size: TAILLE_MAX_LECTURE })).toBe(true);
    expect(tailleLectureOk({ size: TAILLE_MAX_LECTURE + 1 })).toBe(false);
  });
});

describe('N8nAiDriver face à lire-document', () => {
  const pdf = () => new File(['%PDF-1.4'], 'facture.pdf', { type: 'application/pdf' });
  const photo = () => new File(['jpeg'], 'etiquette.jpg', { type: 'image/jpeg' });
  const json = (corps: unknown, status: number) =>
    new Response(JSON.stringify(corps), { status, headers: { 'Content-Type': 'application/json' } });
  const repond = (corps: unknown, status = 200) =>
    status < 300
      ? { data: corps, error: null, response: json(corps, status) }
      : { data: null, error: new ErreurHttp(json(corps, status)), response: json(corps, status) };

  beforeEach(() => invoke.mockReset());

  it('un 200 avec des lignes donne une facture lue', async () => {
    invoke.mockResolvedValue(repond({ fournisseurLu: 'GREEN VALLEY SAS', dateFacture: '2026-09-12', lignes: [{ ref: 'Tarmac', q: 8, p: 0.42 }] }));
    const r = await new N8nAiDriver().lirePiece('facture', pdf());
    expect(r.illisible).toBe(false);
    expect(r.illisible === false && r.lu.lignes).toEqual([{ ref: 'Tarmac', q: 8, p: 0.42 }]);
    expect(invoke).toHaveBeenCalledWith('lire-document', expect.objectContaining({ body: expect.objectContaining({ type: 'facture' }) }));
  });

  it('un 200 { erreur } est une facture illisible', async () => {
    invoke.mockResolvedValue(repond({ erreur: 'lecture impossible', detail: 'aucune annotation' }));
    await expect(new N8nAiDriver().lirePiece('facture', pdf())).resolves.toEqual({ illisible: true, detail: 'aucune annotation' });
  });

  it.each([
    [502, 'service de lecture HTTP 500'],
    [504, 'délai dépassé'],
  ])('un %i { erreur } lève, la facture ne passe pas pour illisible', async (statut, detail) => {
    invoke.mockResolvedValue(repond({ erreur: 'lecture impossible', detail }, statut));
    await expect(new N8nAiDriver().lirePiece('facture', pdf())).rejects.toThrow(
      'Service de lecture indisponible (' + detail + '). Réessayer plus tard.',
    );
  });

  it('un 503 (secret absent) lève', async () => {
    invoke.mockResolvedValue(repond({ message: 'Lecture de documents non configurée' }, 503));
    await expect(new N8nAiDriver().lirePiece('devis', pdf())).rejects.toThrow(/Service de lecture indisponible/);
  });

  it('une panne réseau lève', async () => {
    invoke.mockResolvedValue({ data: null, error: new ErreurReseau(new TypeError('Failed to fetch')) });
    await expect(new N8nAiDriver().lirePiece('facture', pdf())).rejects.toThrow('Service de lecture indisponible (injoignable)');
  });

  it("l'étiquette suit la même règle : 200 { erreur } illisible, 502 lève", async () => {
    invoke.mockResolvedValue(repond({ erreur: 'lecture impossible' }));
    await expect(new N8nAiDriver().lireEtiquetteFichier(photo())).resolves.toEqual({ nom: 'etiquette.jpg', illisible: true });
    invoke.mockResolvedValue(repond({ erreur: 'lecture impossible', detail: 'service de lecture injoignable' }, 502));
    await expect(new N8nAiDriver().lireEtiquetteFichier(photo())).rejects.toThrow(/Service de lecture indisponible/);
  });

  it("un fichier de plus de 10 Mo est refusé avant l'appel", async () => {
    const gros = new File([new Uint8Array(TAILLE_MAX_LECTURE + 1)], 'gros.pdf', { type: 'application/pdf' });
    await expect(new N8nAiDriver().lirePiece('facture', gros)).rejects.toThrow(MESSAGE_TROP_GROS);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('nomUnique', () => {
  it("préfixe l'heure UTC à la seconde et nettoie le nom, sans toucher au contenu", async () => {
    const f = new File(['abc'], 'Facture GV (1).pdf', { type: 'application/pdf', lastModified: 5 });
    const u = nomUnique(f, new Date('2026-09-25T13:04:48.123Z'));
    expect(u.name).toBe('20260925130448_Facture_GV_1_.pdf');
    expect(u.type).toBe('application/pdf');
    expect(u.lastModified).toBe(5);
    expect(await u.text()).toBe('abc');
  });
});

describe('lireEtEnregistrerFacture (src/hooks/lecture.ts)', () => {
  const CMD = 'CMD-2026-013';
  const fichier = () => new File(['%PDF'], 'facture.pdf', { type: 'application/pdf' });
  const lu = (dateFacture?: string, lignes = [{ ref: 'Tarmac', q: 8, p: 0.42 }]) => ({
    illisible: false as const,
    lu: { mode: 'Facture' as const, label: 'facture.pdf', nom: 'facture.pdf', dateFacture, lignes },
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    rpc.mockReset().mockResolvedValue({ error: null });
    upload.mockReset().mockImplementation((_e: string, id: string, champ: string, f: File) =>
      Promise.resolve(`commande/${id}/${champ}/${f.name}`),
    );
    remove.mockReset().mockResolvedValue(undefined);
  });

  it("lit d'abord, puis dépose sous un nom unique, puis enregistre", async () => {
    const lire = vi.spyOn(ai, 'lirePiece').mockResolvedValue(lu('2026-09-12'));
    await expect(lireEtEnregistrerFacture({ cmdId: CMD, fichier: fichier() })).resolves.toEqual({
      illisible: false,
      sansDate: false,
    });
    expect(lire.mock.invocationCallOrder[0]).toBeLessThan(upload.mock.invocationCallOrder[0]!);
    expect(upload.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0]!);
    const chemin = rpc.mock.calls[0]![1].p_fichier as string;
    expect(chemin).toMatch(new RegExp(`^commande/${CMD}/facture/\\d{14}_facture\\.pdf$`));
    expect(rpc).toHaveBeenCalledWith('c_facture_lue', expect.objectContaining({ p_date: '2026-09-12', p_illisible: false }));
    expect(remove).not.toHaveBeenCalled();
  });

  it("une panne du service de lecture ne dépose rien et n'enregistre rien", async () => {
    vi.spyOn(ai, 'lirePiece').mockRejectedValue(new Error('Service de lecture indisponible (délai dépassé). Réessayer plus tard.'));
    await expect(lireEtEnregistrerFacture({ cmdId: CMD, fichier: fichier() })).rejects.toThrow(/indisponible/);
    expect(upload).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('des lignes sans date : sansDate, pas illisible', async () => {
    vi.spyOn(ai, 'lirePiece').mockResolvedValue(lu(undefined));
    await expect(lireEtEnregistrerFacture({ cmdId: CMD, fichier: fichier() })).resolves.toEqual({
      illisible: false,
      sansDate: true,
    });
    expect(rpc).toHaveBeenCalledWith('c_facture_lue', expect.objectContaining({ p_date: null, p_illisible: false }));
  });

  it('illisible (200 { erreur }) : enregistré comme illisible, sans date', async () => {
    vi.spyOn(ai, 'lirePiece').mockResolvedValue({ illisible: true });
    await expect(lireEtEnregistrerFacture({ cmdId: CMD, fichier: fichier() })).resolves.toEqual({
      illisible: true,
      sansDate: true,
    });
    expect(rpc).toHaveBeenCalledWith('c_facture_lue', expect.objectContaining({ p_illisible: true, p_lignes: [] }));
  });

  it("un refus de la RPC retire le fichier déposé, et un retrait refusé n'y change rien", async () => {
    vi.spyOn(ai, 'lirePiece').mockResolvedValue(lu('2026-09-12'));
    rpc.mockResolvedValue({ error: { code: 'P0001', message: 'Fichier facture introuvable dans le stockage' } });
    remove.mockRejectedValue(new Error('refusé'));
    await expect(lireEtEnregistrerFacture({ cmdId: CMD, fichier: fichier() })).rejects.toThrow('Fichier facture introuvable');
    expect(remove).toHaveBeenCalledWith(rpc.mock.calls[0]![1].p_fichier);
  });

  it('un fichier illisible par la taille ne part ni à la lecture ni au stockage', async () => {
    const gros = new File([new Uint8Array(TAILLE_MAX_LECTURE + 1)], 'gros.pdf', { type: 'application/pdf' });
    vi.spyOn(ai, 'lirePiece').mockImplementation((t, f) => new N8nAiDriver().lirePiece(t, f));
    await expect(lireEtEnregistrerFacture({ cmdId: CMD, fichier: gros })).rejects.toThrow(MESSAGE_TROP_GROS);
    expect(upload).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('une erreur réseau sur la RPC ne retire rien : elle a pu passer', async () => {
    vi.spyOn(ai, 'lirePiece').mockResolvedValue(lu('2026-09-12'));
    rpc.mockResolvedValue({ error: { code: '', message: 'TypeError: Failed to fetch' } });
    await expect(lireEtEnregistrerFacture({ cmdId: CMD, fichier: fichier() })).rejects.toThrow('Failed to fetch');
    expect(remove).not.toHaveBeenCalled();
  });

  it("une date lue impossible (2026-02-30) part sans date : enregistrée, puis saisie à la main", async () => {
    invoke.mockReset().mockResolvedValue({
      data: { fournisseurLu: 'X', dateFacture: '2026-02-30', lignes: [{ ref: 'Tarmac', q: 8, p: 0.42 }] },
      error: null,
      response: new Response('{}', { status: 200 }),
    });
    vi.spyOn(ai, 'lirePiece').mockImplementation((t, f) => new N8nAiDriver().lirePiece(t, f));
    await expect(lireEtEnregistrerFacture({ cmdId: CMD, fichier: fichier() })).resolves.toEqual({
      illisible: false,
      sansDate: true,
    });
    expect(rpc).toHaveBeenCalledWith('c_facture_lue', expect.objectContaining({ p_date: null, p_illisible: false }));
  });
});

describe('lireEtEnregistrerEtiquette (src/hooks/lecture.ts)', () => {
  const REC = 'REC-2026-007';
  const photo = () => new File(['jpeg'], 'image.jpg', { type: 'image/jpeg' });

  beforeEach(() => {
    vi.restoreAllMocks();
    rpc.mockReset().mockResolvedValue({ error: null });
    upload.mockReset().mockImplementation((e: string, id: string, champ: string, f: File) =>
      Promise.resolve(`${e}/${id}/${champ}/${f.name}`),
    );
    remove.mockReset().mockResolvedValue(undefined);
  });

  it("lit d'abord, puis dépose sous un nom unique, puis enregistre expéditeur et transporteur", async () => {
    const lire = vi.spyOn(ai, 'lireEtiquetteFichier').mockResolvedValue({ nom: 'image.jpg', exp: 'GREEN VALLEY SAS', transp: 'GLS' });
    await lireEtEnregistrerEtiquette({ receptionId: REC, fichier: photo() });
    expect(lire.mock.invocationCallOrder[0]).toBeLessThan(upload.mock.invocationCallOrder[0]!);
    expect(upload.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0]!);
    const chemin = rpc.mock.calls[0]![1].p_photo as string;
    // Never the bare `image.jpg`: a retake must not overwrite the current photo's bytes.
    expect(chemin).toMatch(new RegExp(`^reception/${REC}/photo_etiquette/\\d{14}_image\\.jpg$`));
    expect(rpc).toHaveBeenCalledWith('f_photo_etiquette', {
      p_reception_id: REC,
      p_photo: chemin,
      p_lecture: 'ok',
      p_expediteur: 'GREEN VALLEY SAS',
      p_transporteur: 'GLS',
    });
    expect(remove).not.toHaveBeenCalled();
  });

  it('une étiquette illisible (200 { erreur }) est enregistrée illisible', async () => {
    vi.spyOn(ai, 'lireEtiquetteFichier').mockResolvedValue({ nom: 'image.jpg', illisible: true });
    await lireEtEnregistrerEtiquette({ receptionId: REC, fichier: photo() });
    expect(rpc).toHaveBeenCalledWith('f_photo_etiquette', expect.objectContaining({ p_lecture: 'illisible' }));
  });

  it("une panne du service de lecture ne dépose rien et n'enregistre rien", async () => {
    vi.spyOn(ai, 'lireEtiquetteFichier').mockRejectedValue(new Error('Service de lecture indisponible (injoignable). Réessayer plus tard.'));
    await expect(lireEtEnregistrerEtiquette({ receptionId: REC, fichier: photo() })).rejects.toThrow(/indisponible/);
    expect(upload).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("un refus de f_photo_etiquette retire la photo déposée, et un retrait refusé n'y change rien", async () => {
    vi.spyOn(ai, 'lireEtiquetteFichier').mockResolvedValue({ nom: 'image.jpg', exp: 'X' });
    rpc.mockResolvedValue({ error: { code: 'P0001', message: 'Réception déjà reliée ou marquée Échantillons' } });
    remove.mockRejectedValue(new Error('refusé'));
    await expect(lireEtEnregistrerEtiquette({ receptionId: REC, fichier: photo() })).rejects.toThrow('Réception déjà reliée');
    expect(remove).toHaveBeenCalledWith(rpc.mock.calls[0]![1].p_photo);
  });

  it('une erreur réseau sur f_photo_etiquette ne retire rien : elle a pu passer', async () => {
    vi.spyOn(ai, 'lireEtiquetteFichier').mockResolvedValue({ nom: 'image.jpg', exp: 'X' });
    rpc.mockResolvedValue({ error: { code: '', message: 'TypeError: Failed to fetch' } });
    await expect(lireEtEnregistrerEtiquette({ receptionId: REC, fichier: photo() })).rejects.toThrow('Failed to fetch');
    expect(remove).not.toHaveBeenCalled();
  });
});

describe('dateDuJour (src/hooks/horloge.ts)', () => {
  it("relit la date passé les 60 s, pour qu'un onglet ouvert à minuit ne rende pas la veille", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      queryClient.clear();
      rpc
        .mockReset()
        .mockResolvedValueOnce({ data: '2026-09-25', error: null })
        .mockResolvedValueOnce({ data: '2026-09-26', error: null });
      vi.setSystemTime(new Date('2026-09-25T21:59:30Z')); // 23:59:30 à Paris
      expect(await dateDuJour()).toBe('2026-09-25');
      vi.setSystemTime(new Date('2026-09-25T21:59:50Z')); // 20 s plus tard : le cache suffit
      expect(await dateDuJour()).toBe('2026-09-25');
      expect(rpc).toHaveBeenCalledTimes(1);
      vi.setSystemTime(new Date('2026-09-25T22:00:40Z')); // 70 s après la lecture, lendemain
      expect(await dateDuJour()).toBe('2026-09-26');
      expect(rpc).toHaveBeenCalledTimes(2);
      expect(rpc).toHaveBeenCalledWith('aujourd_hui', {});
    } finally {
      vi.useRealTimers();
      queryClient.clear();
    }
  });
});

describe('interpreterPiece, shipping lines (Lukasz, 2026-10-20)', () => {
  it('never turns a shipping or delivery fee into an order line', () => {
    const r = interpreterPiece('devis', 'devis.pdf', {
      fournisseurLu: 'Global Trust Agriculture SA',
      montant: 4635,
      lignes: [
        { ref: '[SC/I] Solero Cream - Dried biomass', q: 1, p: 2.1 },
        { ref: '[Shipping] Shipping', q: 0, p: 0 },
        { ref: 'Frais de port', q: 1, p: 25 },
        { ref: 'Livraison express', q: 1, p: 15 },
        { ref: '[BAG/TK] Branded Bag', q: 0, p: 0 },
        { ref: 'Sport Haze', q: 1, p: 3 },
      ],
    });
    if (r.illisible) throw new Error('lecture illisible');
    expect((r.lu.lignes ?? []).map((l) => l.ref)).toEqual(['[SC/I] Solero Cream', '[BAG/TK] Branded Bag', 'Sport Haze']);
  });
});

describe('interpreterPiece, short Réf. Fournisseur (Lukasz, 2026-10-20)', () => {
  it('keeps the supplier description up to its first " - "', () => {
    const r = interpreterPiece('facture', 'f.pdf', {
      fournisseurLu: 'X',
      lignes: [
        { ref: '[TK/I/S] Teriyaki Sauce Small - Dried biomass from registered genetic Carmagnola - Dutch Punch', q: 0.25, p: 0.8 },
        { ref: '[SC/I] Solero Cream – Dried biomass', q: 1, p: 2.1 },
        { ref: 'Gelato-41 Indoor', q: 1, p: 3 },
        { ref: ' - Sans nom', q: 1, p: 3 },
      ],
    });
    if (r.illisible) throw new Error('lecture illisible');
    expect((r.lu.lignes ?? []).map((l) => l.ref)).toEqual([
      '[TK/I/S] Teriyaki Sauce Small',
      '[SC/I] Solero Cream',
      'Gelato-41 Indoor',
      '- Sans nom',
    ]);
  });
});
