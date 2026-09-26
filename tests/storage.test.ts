/**
 * Storage bucket `fichiers` (0709, 0710). Runs against the local stack.
 *
 * Both directions, per the wave 5 lesson: the order desk's files are hidden from roles
 * without A, AND reception files stay writable for LUMECAV, who takes those photos.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const API = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.LUMECAV_API ?? 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

// A prefix no real order or parcel uses, removed after the run.
const CMD = 'commande/CMD-TEST-STOCKAGE';
const REC = 'reception/REC-TEST-STOCKAGE';

async function jeton(email: string): Promise<string> {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'lumecav' }),
  });
  const j = (await r.json()) as { access_token: string };
  return j.access_token;
}

// 0714 limits the bucket to what the CRM uploads (photos, videos, PDFs), so the probe
// file is sent as a PDF. It used to be text/plain, which the bucket now refuses.
async function depot(tok: string, chemin: string, type = 'application/pdf'): Promise<number> {
  const r = await fetch(`${API}/storage/v1/object/fichiers/${chemin}`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${tok}`, 'Content-Type': type, 'x-upsert': 'true' },
    body: 'test',
  });
  return r.status;
}

async function liste(tok: string, prefixe: string): Promise<string[]> {
  const r = await fetch(`${API}/storage/v1/object/list/fichiers`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefix: prefixe }),
  });
  return ((await r.json()) as { name: string }[]).map((o) => o.name);
}

async function nettoyer(): Promise<void> {
  await fetch(`${API}/storage/v1/object/fichiers`, {
    method: 'DELETE',
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefixes: [`${CMD}/devis/a.txt`, `${REC}/photo_carton/b.txt`, `${REC}/photo_carton/page.html`] }),
  });
}

let lukasz = '';
let lumecav = '';

beforeAll(async () => {
  lukasz = await jeton('lukasz@lumecav.local');
  lumecav = await jeton('lumecav@lumecav.local');
  await nettoyer();
});
afterAll(nettoyer);

describe('bucket fichiers', () => {
  it('Lukasz dépose et relit un devis', async () => {
    expect(await depot(lukasz, `${CMD}/devis/a.txt`)).toBe(200);
    expect(await liste(lukasz, `${CMD}/devis`)).toContain('a.txt');
  });

  it('LUMECAV ne dépose ni ne voit rien sous commande/', async () => {
    expect(await depot(lumecav, `${CMD}/devis/x.txt`)).not.toBe(200);
    expect(await liste(lumecav, `${CMD}/devis`)).toEqual([]);
  });

  it('LUMECAV dépose et relit une photo de réception', async () => {
    expect(await depot(lumecav, `${REC}/photo_carton/b.txt`)).toBe(200);
    expect(await liste(lumecav, `${REC}/photo_carton`)).toContain('b.txt');
  });

  it('0714 : une page HTML est refusée, même pour Lukasz', async () => {
    expect(await depot(lukasz, `${REC}/photo_carton/page.html`, 'text/html')).not.toBe(200);
    expect(await liste(lukasz, `${REC}/photo_carton`)).not.toContain('page.html');
  });

  it('anon ne dépose rien', async () => {
    expect(await depot(ANON, `${REC}/photo_carton/y.txt`)).not.toBe(200);
  });
});
