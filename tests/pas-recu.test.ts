/**
 * tests/pas-recu.test.ts
 *
 * Migration 0708, the two reception RPCs docs/fix-laneA-wave8.md asked for:
 *   - public.c_pas_recu (mockup A.cPasRecu, step 35): before it existed nothing wrote
 *     `Pas reçu`, so an order with an absent line could never close.
 *   - public.f_ech_nombre (mockup A.fEchNombre, step 32): before it existed nothing wrote
 *     `reception.ech_nombre`.
 *
 * Integration test against the local stack, like tests/inverses.test.ts. It works on two
 * throwaway orders and one throwaway reception inserted with the service role under ids no
 * counter hands out, so it cannot collide with another test file running in parallel, and
 * afterAll deletes every row it created or caused.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const API = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.LUMECAV_API ?? 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

/** A: one absent line, so Pas reçu closes it. B: an absent line and an unsettled one. */
const CMD_A = 'CMD-TEST-D08A';
const CMD_B = 'CMD-TEST-D08B';
const LIGNE_A = 'd0800000-0000-4000-8000-00000000000a';
const LIGNE_B = 'd0800000-0000-4000-8000-00000000000b';
const LIGNE_B2 = 'd0800000-0000-4000-8000-0000000000b2';
const REC = 'REC-TEST-D08';

type Rangee = Record<string, unknown>;

const jetons: Record<string, string> = {};

function entetesService(): Record<string, string> {
  return { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
}

async function connexion(email: string): Promise<string> {
  const auth = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'lumecav' }),
  });
  if (!auth.ok) throw new Error(`Connexion ${email} refusée (${auth.status}).`);
  return ((await auth.json()) as { access_token: string }).access_token;
}

/** One RPC as the given user: `{ ok, data }` on success, `{ ok: false, erreur }` on refusal. */
async function rpc(qui: string, nom: string, args: Rangee = {}): Promise<{ ok: boolean; data?: unknown; erreur?: string }> {
  const r = await fetch(`${API}/rest/v1/rpc/${nom}`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${jetons[qui]}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const corps = (await r.json().catch(() => null)) as unknown;
  if (r.ok) return { ok: true, data: corps };
  return { ok: false, erreur: (corps as { message?: string } | null)?.message ?? String(r.status) };
}

async function lire(chemin: string): Promise<Rangee[]> {
  const r = await fetch(`${API}/rest/v1/${chemin}`, { headers: entetesService() });
  if (!r.ok) throw new Error(`lecture ${chemin} (${r.status}) : ${await r.text()}`);
  return (await r.json()) as Rangee[];
}

async function inserer(table: string, corps: Rangee | Rangee[]): Promise<void> {
  const r = await fetch(`${API}/rest/v1/${table}`, { method: 'POST', headers: entetesService(), body: JSON.stringify(corps) });
  if (!r.ok) throw new Error(`insertion ${table} (${r.status}) : ${await r.text()}`);
}

async function supprimer(chemin: string): Promise<void> {
  await fetch(`${API}/rest/v1/${chemin}`, { method: 'DELETE', headers: entetesService() });
}

async function nettoyer(): Promise<void> {
  const cmds = `(${CMD_A},${CMD_B})`;
  const lignes = `(${LIGNE_A},${LIGNE_B},${LIGNE_B2})`;
  await supprimer(`tache?cmd_id=in.${cmds}`);
  await supprimer(`journal?cmd_id=in.${cmds}`);
  await supprimer(`journal?ligne_id=in.${lignes}`);
  await supprimer(`journal?reception_id=eq.${REC}`);
  await supprimer(`action_log?scope_id=in.(${CMD_A},${CMD_B},${LIGNE_A},${LIGNE_B},${LIGNE_B2},${REC})`);
  await supprimer(`reception?id=eq.${REC}`);
  await supprimer(`ligne?cmd_id=in.${cmds}`);
  await supprimer(`commande?id=in.${cmds}`);
}

beforeAll(async () => {
  try {
    await fetch(`${API}/rest/v1/profil?select=role&limit=1`, { headers: { apikey: ANON, Authorization: `Bearer ${ANON}` } });
  } catch (e) {
    throw new Error(`L'API locale ne répond pas sur ${API}. Démarrez la pile avant ce fichier. ${String(e)}`);
  }
  jetons.Lukasz = await connexion('lukasz@lumecav.local');
  jetons.Karol = await connexion('karol@lumecav.local');
  jetons.LUMECAV = await connexion('lumecav@lumecav.local');
  jetons.Gauthier = await connexion('gauthier@lumecav.local');

  await nettoyer();
  const jour = (await (
    await fetch(`${API}/rest/v1/rpc/aujourd_hui`, { method: 'POST', headers: entetesService(), body: '{}' })
  ).json()) as string;

  await inserer('commande', [
    { id: CMD_A, date_creation: jour, statut: 'Réception en cours', fournisseur_id: 'f1' },
    { id: CMD_B, date_creation: jour, statut: 'Réception en cours', fournisseur_id: 'f1' },
  ]);
  await inserer('ligne', [
    { id: LIGNE_A, cmd_id: CMD_A, ref_fournisseur: 'TEST A', quantite_kg: 1, presence: 'absent' },
    { id: LIGNE_B, cmd_id: CMD_B, ref_fournisseur: 'TEST B', quantite_kg: 1, presence: 'absent' },
    { id: LIGNE_B2, cmd_id: CMD_B, ref_fournisseur: 'TEST B2', quantite_kg: 1, presence: 'présent' },
  ]);
  await inserer('tache', [
    { pour: 'Lukasz', titre: 'Produit absent TEST A', type: 'absent', cmd_id: CMD_A, ligne_id: LIGNE_A, lien: {}, date: jour },
    { pour: 'Lukasz', titre: 'Produit absent TEST B', type: 'absent', cmd_id: CMD_B, ligne_id: LIGNE_B, lien: {}, date: jour },
  ]);
  await inserer('reception', { id: REC, date_reception: jour, echantillons: true });
}, 30_000);

afterAll(async () => {
  if (!jetons.Lukasz) return;
  await nettoyer();
}, 30_000);

describe('c_pas_recu', () => {
  it('is reserved to the C and I edit rights (Lukasz, Admin)', async () => {
    expect((await rpc('Karol', 'c_pas_recu', { p_ligne_id: LIGNE_A })).erreur).toMatch(/Réservé à Lukasz/);
    expect((await rpc('LUMECAV', 'c_pas_recu', { p_ligne_id: LIGNE_A })).erreur).toMatch(/Réservé à Lukasz/);
  });

  it('settles the absent line as Pas reçu, and an order whose only line is absent now closes', async () => {
    const r = await rpc('Lukasz', 'c_pas_recu', { p_ligne_id: LIGNE_A });
    expect(r).toEqual({ ok: true, data: 'Clôturée' });

    expect(await lire(`ligne?select=pret_a_produire&id=eq.${LIGNE_A}`)).toEqual([{ pret_a_produire: 'Pas reçu' }]);
    expect(await lire(`commande?select=statut&id=eq.${CMD_A}`)).toEqual([{ statut: 'Clôturée' }]);
    expect(await lire(`tache?select=ouverte,raison&ligne_id=eq.${LIGNE_A}`)).toEqual([{ ouverte: false, raison: 'Pas reçu' }]);
    expect(
      await lire(`journal?select=quoi,ancienne,nouvelle,col&ligne_id=eq.${LIGNE_A}&quoi=eq.Pr%C3%AAt%20%C3%A0%20produire%20%3F`),
    ).toEqual([{ quoi: 'Prêt à produire ?', ancienne: '', nouvelle: 'Pas reçu', col: '35' }]);
  });

  it('refuses a line with no parcel expected', async () => {
    expect((await rpc('Lukasz', 'c_pas_recu', { p_ligne_id: LIGNE_A })).erreur).toMatch(/Aucun colis attendu/);
  });

  it('leaves an order with another unsettled line open, and Retour puts the line and its task back', async () => {
    expect(await rpc('Lukasz', 'c_pas_recu', { p_ligne_id: LIGNE_B })).toEqual({ ok: true, data: 'Réception en cours' });
    expect(await lire(`commande?select=statut&id=eq.${CMD_B}`)).toEqual([{ statut: 'Réception en cours' }]);

    expect((await rpc('Lukasz', 'retour')).ok).toBe(true);
    expect(await lire(`ligne?select=pret_a_produire&id=eq.${LIGNE_B}`)).toEqual([{ pret_a_produire: null }]);
    expect(await lire(`tache?select=ouverte&ligne_id=eq.${LIGNE_B}`)).toEqual([{ ouverte: true }]);
  });
});

describe('f_ech_nombre', () => {
  it('is reserved to the F edit right', async () => {
    expect((await rpc('Gauthier', 'f_ech_nombre', { p_reception_id: REC, p_nombre: 3 })).erreur).toMatch(/Réservé à Réceptions/);
  });

  it('writes the number of samples and journals it at col 32', async () => {
    expect((await rpc('LUMECAV', 'f_ech_nombre', { p_reception_id: REC, p_nombre: 3 })).ok).toBe(true);
    expect(await lire(`reception?select=ech_nombre&id=eq.${REC}`)).toEqual([{ ech_nombre: 3 }]);
    expect(await lire(`journal?select=quoi,ancienne,nouvelle,col&reception_id=eq.${REC}`)).toEqual([
      { quoi: "Nombre d'échantillons", ancienne: '', nouvelle: '3', col: '32' },
    ]);
  });

  it('is frozen once the sample photos are taken', async () => {
    await fetch(`${API}/rest/v1/reception?id=eq.${REC}`, {
      method: 'PATCH',
      headers: entetesService(),
      body: JSON.stringify({ photos_echantillons: 'echantillons.jpg' }),
    });
    expect((await rpc('LUMECAV', 'f_ech_nombre', { p_reception_id: REC, p_nombre: 5 })).erreur).toMatch(/déjà prises/);
    expect(await lire(`reception?select=ech_nombre&id=eq.${REC}`)).toEqual([{ ech_nombre: 3 }]);
  });
});
