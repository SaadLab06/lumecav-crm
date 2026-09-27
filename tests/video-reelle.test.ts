/**
 * tests/video-reelle.test.ts
 *
 * Step 33 for real (0722, wave 11, docs/wave11/medias.md): public.f_video_fichier records
 * the opening video's storage path only when the path is this reception's video folder and
 * the CRM really stored a video there. Before 0722 the step was simulated (f_video wrote
 * 'video_' || id || '.mp4' with no file behind it).
 *
 * Integration test against the local stack, like tests/storage.test.ts and
 * tests/inverses.test.ts: LUMECAV (who films the parcel) signs in, creates a throwaway
 * reception through f_nouvelle, uploads through the storage API exactly as
 * src/adapters/storage.ts does, and calls the RPC through PostgREST. afterAll removes the
 * objects, the reception, the Journal and action_log rows it wrote, and puts the reception
 * counter back.
 *
 * LUMECAV_API overrides the API address (default http://127.0.0.1:54321), for a stack whose
 * gateway is reachable elsewhere.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// @types/node is not installed (tests/node-shim.d.ts), hence the typed read of process.env.
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const API = env?.LUMECAV_API ?? 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

type Rangee = Record<string, unknown>;

let lumecav = '';
let gauthier = '';
let rec = '';
let journalAvant = 0;
/** Set once the watermarks are read: afterAll cleans up only then. */
let filigranes = false;
let actionLogAvant = 0;
let compteurAvant: Rangee[] = [];
const deposes: string[] = [];

function service(): Record<string, string> {
  return { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
}

async function jeton(email: string): Promise<string> {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'lumecav' }),
  });
  if (!r.ok) throw new Error(`Connexion refusée pour ${email} (${r.status}). La pile Supabase locale est-elle démarrée ?`);
  return ((await r.json()) as { access_token: string }).access_token;
}

/** One RPC as a signed-in account. Returns the error text, or null on success. */
async function appel(tok: string, nom: string, args: Rangee = {}): Promise<{ ok: boolean; corps: string }> {
  const r = await fetch(`${API}/rest/v1/rpc/${nom}`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  return { ok: r.ok, corps: await r.text() };
}

async function video(tok: string, chemin: string) {
  return appel(tok, 'f_video_fichier', { p_reception_id: rec, p_chemin: chemin });
}

/** Upload as the adapter does (upsert, bare MIME type). */
async function depot(tok: string, chemin: string, type: string): Promise<number> {
  const r = await fetch(`${API}/storage/v1/object/fichiers/${chemin}`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${tok}`, 'Content-Type': type, 'x-upsert': 'true' },
    body: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]),
  });
  if (r.ok) deposes.push(chemin);
  return r.status;
}

async function lire(chemin: string): Promise<Rangee[]> {
  const r = await fetch(`${API}/rest/v1/${chemin}`, { headers: service() });
  if (!r.ok) throw new Error(`lecture ${chemin} (${r.status}) : ${await r.text()}`);
  return (await r.json()) as Rangee[];
}

async function reception(): Promise<Rangee> {
  const [r] = await lire(`reception?select=id,video,enregistrement,version&id=eq.${rec}`);
  if (!r) throw new Error(`réception ${rec} introuvable`);
  return r;
}

async function supprimer(chemin: string): Promise<void> {
  await fetch(`${API}/rest/v1/${chemin}`, { method: 'DELETE', headers: service() });
}

beforeAll(async () => {
  lumecav = await jeton('lumecav@lumecav.local');
  gauthier = await jeton('gauthier@lumecav.local');

  const j = await lire('journal?select=id&order=id.desc&limit=1');
  journalAvant = Number(j[0]?.id ?? 0);
  const a = await lire('action_log?select=id&order=id.desc&limit=1');
  actionLogAvant = Number(a[0]?.id ?? 0);
  compteurAvant = await lire('reception_seq?select=*');
  filigranes = true;

  const cree = await appel(lumecav, 'f_nouvelle');
  if (!cree.ok) throw new Error(`f_nouvelle refusée : ${cree.corps}`);
  rec = JSON.parse(cree.corps) as string;
}, 30_000);

afterAll(async () => {
  // Without its watermarks (the stack refused the sign-in), the cleanup below would delete
  // every journal and action_log row, the seeded ones included.
  if (!filigranes) return;
  if (deposes.length) {
    await fetch(`${API}/storage/v1/object/fichiers`, {
      method: 'DELETE',
      headers: service(),
      body: JSON.stringify({ prefixes: deposes }),
    });
  }
  if (rec) await supprimer(`reception?id=eq.${rec}`);
  await supprimer(`journal?id=gt.${journalAvant}`);
  await supprimer(`action_log?id=gt.${actionLogAvant}`);
  // The counter f_nouvelle advanced, back to what it was (absent at the seeded baseline).
  await supprimer('reception_seq?annee=not.is.null');
  for (const c of compteurAvant) {
    await fetch(`${API}/rest/v1/reception_seq`, { method: 'POST', headers: service(), body: JSON.stringify(c) });
  }
});

describe('f_video_fichier (0722)', () => {
  it('refuse un chemin hors de reception/<id>/video/, même quand l’objet existe', async () => {
    const ailleurs = `reception/${rec}/photo_carton/video_ailleurs.webm`;
    expect(await depot(lumecav, ailleurs, 'video/webm')).toBe(200);
    const r = await video(lumecav, ailleurs);
    expect(r.ok).toBe(false);
    expect(r.corps).toContain('hors du dossier de la réception');

    const autre = await video(lumecav, `reception/REC-AUTRE/video/x.webm`);
    expect(autre.corps).toContain('hors du dossier de la réception');

    const plusBas = `reception/${rec}/video/sous/x.webm`;
    expect(await depot(lumecav, plusBas, 'video/webm')).toBe(200);
    expect((await video(lumecav, plusBas)).corps).toContain('hors du dossier de la réception');

    expect((await reception()).video).toBeNull();
  });

  it('refuse un chemin sans objet stocké derrière', async () => {
    const r = await video(lumecav, `reception/${rec}/video/jamais_envoyee.webm`);
    expect(r.ok).toBe(false);
    expect(r.corps).toContain('introuvable dans le stockage');
    expect((await reception()).video).toBeNull();
  });

  it('refuse un objet stocké qui n’est pas une vidéo', async () => {
    const pdf = `reception/${rec}/video/document.pdf`;
    expect(await depot(lumecav, pdf, 'application/pdf')).toBe(200);
    const r = await video(lumecav, pdf);
    expect(r.ok).toBe(false);
    expect(r.corps).toContain('introuvable dans le stockage');
  });

  it('refuse un compte sans droit de modifier F ou G', async () => {
    const chemin = `reception/${rec}/video/video_gauthier.webm`;
    expect(await depot(lumecav, chemin, 'video/webm')).toBe(200);
    const r = await video(gauthier, chemin);
    expect(r.ok).toBe(false);
    expect(r.corps).toContain('Pas les droits');
    expect((await reception()).video).toBeNull();
  });

  it('accepte une vraie vidéo envoyée, avec le Journal et le Retour de f_video', async () => {
    const chemin = `reception/${rec}/video/video_20260926-101530.webm`;
    expect(await depot(lumecav, chemin, 'video/webm')).toBe(200);
    const avant = await reception();

    const r = await video(lumecav, chemin);
    expect(r.corps).toBe('');
    expect(r.ok).toBe(true);

    const apres = await reception();
    expect(apres.video).toBe(chemin);
    expect(apres.enregistrement).toBeNull();
    expect(apres.version).toBe(Number(avant.version) + 1);

    const journal = await lire(`journal?select=quoi,nouvelle,col,reception_id&id=gt.${journalAvant}&reception_id=eq.${rec}`);
    expect(journal).toContainEqual({ quoi: "Vidéo d'ouverture enregistrée", nouvelle: chemin, col: '33', reception_id: rec });

    const trace = await lire(`action_log?select=action,inverse&id=gt.${actionLogAvant}&scope_id=eq.${rec}&order=id.desc&limit=1`);
    expect(trace[0]?.action).toBe('f_video');
    expect(trace[0]?.inverse).toEqual({
      table: 'reception',
      id: rec,
      set: { video: null, enregistrement: null },
    });
  });

  it('refuse une seconde vidéo', async () => {
    const seconde = `reception/${rec}/video/video_20260926-101900.webm`;
    expect(await depot(lumecav, seconde, 'video/webm')).toBe(200);
    const r = await video(lumecav, seconde);
    expect(r.ok).toBe(false);
    expect(r.corps).toContain('Vidéo déjà enregistrée');
    expect((await reception()).video).toBe(`reception/${rec}/video/video_20260926-101530.webm`);
  });

  it('Retour rend la réception sans vidéo', async () => {
    const r = await appel(lumecav, 'retour');
    expect(r.ok).toBe(true);
    expect((await reception()).video).toBeNull();
  });

  it('anon ne peut pas l’appeler', async () => {
    const r = await video(ANON, `reception/${rec}/video/video_20260926-101530.webm`);
    expect(r.ok).toBe(false);
  });
});
