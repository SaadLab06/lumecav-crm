/**
 * Step 33's upload and record order (src/hooks/video.ts enregistrerVideo), with storage and
 * PostgREST simulated: no network, no database. The case that matters is a lost answer:
 * f_video_fichier committed, the phone never heard back, LUMECAV pressed "Confirmer" again.
 * The recorded video must survive that retry (review of wave 11, docs/wave11/medias.md).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enregistrerVideo } from '@/hooks/video';

const { rpc, upload, remove } = vi.hoisted(() => ({ rpc: vi.fn(), upload: vi.fn(), remove: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));
vi.mock('@/adapters/storage', () => ({ storage: { upload, remove } }));

/** The bucket, as the adapter uses it: `{entity}/{id}/{field}/{name}`, upsert on the path. */
const objets = new Map<string, File>();
/** reception.video, as f_video_fichier writes it. */
let colonne: string | null = null;

const PERDUE = { message: 'TypeError: Failed to fetch', details: '', hint: '', code: '' };
const DEJA = { message: 'Vidéo déjà enregistrée', details: '', hint: '', code: 'P0001' };

function capture(): File {
  // The name Camera gives it when the recording stops: fixed for every retry of this file.
  return new File([new Uint8Array([1, 2, 3])], 'video_20260926-101530.webm', { type: 'video/webm' });
}

beforeEach(() => {
  objets.clear();
  colonne = null;
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-26T08:15:30Z'));
  upload.mockReset().mockImplementation(async (entity: string, id: string, field: string, f: File) => {
    const chemin = [entity, id, field, f.name].join('/');
    objets.set(chemin, f);
    return chemin;
  });
  remove.mockReset().mockImplementation(async (chemin: string) => {
    objets.delete(chemin);
  });
  rpc.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('enregistrerVideo', () => {
  it("garde la vidéo enregistrée quand la réponse s'est perdue puis que Confirmer est rejoué", async () => {
    // First attempt: the RPC commits, the answer is lost on the way back.
    rpc.mockImplementationOnce(async (_nom: string, args: { p_chemin: string }) => {
      colonne = args.p_chemin;
      return { data: null, error: PERDUE };
    });
    // Second attempt, a few seconds later: the RPC refuses, the video is already recorded.
    rpc.mockImplementationOnce(async () => ({ data: null, error: DEJA }));

    const fichier = capture();
    await expect(enregistrerVideo({ receptionId: 'REC-2026-001', fichier })).rejects.toThrow(/^Envoi interrompu/);
    expect(colonne).not.toBeNull();
    expect(objets.has(colonne as string)).toBe(true);

    vi.setSystemTime(new Date('2026-09-26T08:15:41Z'));
    await expect(enregistrerVideo({ receptionId: 'REC-2026-001', fichier })).rejects.toThrow('Vidéo déjà enregistrée');

    // The recorded path still has its bytes; only the second attempt's copy was removed.
    expect(objets.has(colonne as string)).toBe(true);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove.mock.calls[0]?.[0]).not.toBe(colonne);
    expect(objets.size).toBe(1);
  });

  it("n'efface rien et parle français quand la réponse du RPC s'est perdue", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: PERDUE });
    const err = await enregistrerVideo({ receptionId: 'REC-2026-001', fichier: capture() }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe(
      'Envoi interrompu : vérifiez la connexion, puis appuyez de nouveau sur « Confirmer ».',
    );
    expect(remove).not.toHaveBeenCalled();
  });

  it('retire le nouvel objet quand le RPC refuse, et envoie sous un nom propre à la tentative', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'Actif tant que Statut commande = Réception en cours', code: 'P0001' } });
    await expect(enregistrerVideo({ receptionId: 'REC-2026-001', fichier: capture() })).rejects.toThrow(
      'Actif tant que Statut commande = Réception en cours',
    );
    const chemin = upload.mock.results[0]?.value as Promise<string>;
    expect(await chemin).toBe('reception/REC-2026-001/video/20260926081530_video_20260926-101530.webm');
    expect(remove).toHaveBeenCalledWith(await chemin);
    expect(objets.size).toBe(0);
  });

  it('enregistre le chemin stocké quand tout se passe bien', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await enregistrerVideo({ receptionId: 'REC-2026-001', fichier: capture() });
    expect(rpc).toHaveBeenCalledWith('f_video_fichier', {
      p_reception_id: 'REC-2026-001',
      p_chemin: 'reception/REC-2026-001/video/20260926081530_video_20260926-101530.webm',
    });
    expect(remove).not.toHaveBeenCalled();
  });
});
