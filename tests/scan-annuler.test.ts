/**
 * tests/scan-annuler.test.ts
 *
 * Migration 0706: screen M's "Annuler le dernier scan" (public.m_annuler_dernier, mockup
 * A.mAnnulerDernier) and screen L's "Annulée sur le site" (public.l_vente_annuler, mockup
 * A.lVenteAnnuler). Stock pipeline v10 (0726) dropped l_vente_annuler: a cancelled order is
 * now an "Annulation vente" row that Jay's CRM SAV writes through public.n_sav (column 9),
 * tested at the end of this file and in tests/stock.test.ts. Migration 0708: "Corriger la
 * réponse Oui / Non"
 * (public.m_corriger_dernier_oui, mockup A.mCorrigerFin) keeps the bag empty and asks
 * the question again. That block lives here, not in its own file, because both RPCs
 * check "nothing else scanned since" against the whole table, and vitest runs files in
 * parallel: in one file the tests run one after the other.
 *
 * Like tests/inverses.test.ts this is an integration test against the local stack, and it
 * fails loudly in beforeAll when the stack is down. It never answers Oui: a Oui moves grams
 * into the small bud / trim bags and can fire step 113, which is more state than this file
 * needs to put back. The Oui refusal was checked by hand in a rolled-back transaction (see
 * docs/fix-laneB-wave8.md).
 *
 * afterAll restores every bag and sale it touched from a snapshot, and deletes the
 * fin_de_sachet, journal and action_log rows the run created, so the database is left at
 * the seeded baseline.
 */

import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const API = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.LUMECAV_API ?? 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

type Rangee = Record<string, unknown>;

const jetons: Record<string, string> = {};
let sachets: Rangee[] = [];
let journalAvant = 0;
let actionLogAvant = 0;
let finsAvant: string[] = [];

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

/** One RPC as the given user. Resolves to the error text on a refusal, null on success. */
async function rpc(qui: string, nom: string, args: Rangee = {}): Promise<string | null> {
  const r = await fetch(`${API}/rest/v1/rpc/${nom}`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${jetons[qui]}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (r.ok) return null;
  return ((await r.json()) as { message?: string }).message ?? String(r.status);
}

/** Same call, resolving to the JSON the RPC returned; throws on a refusal. */
async function rpcJson(qui: string, nom: string, args: Rangee = {}): Promise<unknown> {
  const r = await fetch(`${API}/rest/v1/rpc/${nom}`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${jetons[qui]}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const corps = (await r.json()) as unknown;
  if (!r.ok) throw new Error((corps as { message?: string }).message ?? String(r.status));
  return corps;
}

async function lire(chemin: string): Promise<Rangee[]> {
  const r = await fetch(`${API}/rest/v1/${chemin}`, { headers: entetesService() });
  if (!r.ok) throw new Error(`lecture ${chemin} (${r.status}) : ${await r.text()}`);
  return (await r.json()) as Rangee[];
}

async function ecrireService(chemin: string, corps: Rangee): Promise<void> {
  await fetch(`${API}/rest/v1/${chemin}`, { method: 'PATCH', headers: entetesService(), body: JSON.stringify(corps) });
}

async function supprimer(chemin: string): Promise<void> {
  await fetch(`${API}/rest/v1/${chemin}`, { method: 'DELETE', headers: entetesService() });
}

function id(i: number): string {
  const s = sachets[i];
  if (!s) throw new Error(`sachet ${i} absent du jeu de départ`);
  return String(s.id);
}

beforeAll(async () => {
  try {
    await fetch(`${API}/rest/v1/profil?select=role&limit=1`, { headers: { apikey: ANON, Authorization: `Bearer ${ANON}` } });
  } catch (e) {
    throw new Error(`L'API locale ne répond pas sur ${API}. Démarrez la pile avant ce fichier. ${String(e)}`);
  }
  jetons.LUMECAV = await connexion('lumecav@lumecav.local');
  jetons.Admin = await connexion('admin@lumecav.local');
  jetons.Karol = await connexion('karol@lumecav.local');
  jetons.Gauthier = await connexion('gauthier@lumecav.local');

  sachets = await lire(
    'sachet?select=id,lieu,vide_le,ferme_oui,version&lieu=eq.En%20stock%20local&special=is.null&ref_cbdoo=not.is.null&order=id&limit=3',
  );
  if (sachets.length < 3) throw new Error('Il faut trois sachets En stock local dans la graine.');

  journalAvant = Number((await lire('journal?select=id&order=id.desc&limit=1'))[0]?.id ?? 0);
  actionLogAvant = Number((await lire('action_log?select=id&order=id.desc&limit=1'))[0]?.id ?? 0);
  finsAvant = (await lire('fin_de_sachet?select=id')).map((f) => String(f.id));
}, 30_000);

afterAll(async () => {
  if (!jetons.LUMECAV) return;
  for (const s of sachets) await ecrireService(`sachet?id=eq.${String(s.id)}`, s);
  const gardeFins = finsAvant.length ? `id=not.in.(${finsAvant.join(',')})` : 'id=not.is.null';
  await supprimer(`fin_de_sachet?${gardeFins}`);
  await supprimer(`journal?id=gt.${journalAvant}`);
  await supprimer(`action_log?id=gt.${actionLogAvant}`);
}, 30_000);

describe('m_annuler_dernier', () => {
  it('puts the last bag scanned empty back to local and removes its Non answer', async () => {
    expect(await rpc('LUMECAV', 'm_scan_vide', { p_sachet_id: id(0) })).toBeNull();
    expect(await rpc('LUMECAV', 'm_repondre_non', { p_sachet_id: id(0) })).toBeNull();
    expect(await rpc('LUMECAV', 'm_annuler_dernier', { p_sachet_id: id(0) })).toBeNull();

    const [s] = await lire(`sachet?select=lieu,vide_le&id=eq.${id(0)}`);
    expect(s).toEqual({ lieu: 'En stock local', vide_le: null });
    expect(await lire(`fin_de_sachet?select=id&sachet_id=eq.${id(0)}`)).toEqual([]);

    const [j] = await lire(
      `journal?select=quoi,ancienne,nouvelle,col&id=gt.${journalAvant}&objet=eq.${encodeURIComponent('Sachet ' + id(0))}&order=id.desc&limit=1`,
    );
    expect(j).toEqual({ quoi: 'Dernier scan vide annulé', ancienne: 'Vide', nouvelle: 'En stock local', col: '102' });
  });

  it('refuses a second undo of the same scan', async () => {
    expect(await rpc('LUMECAV', 'm_annuler_dernier', { p_sachet_id: id(0) })).toMatch(/pas vide/);
  });

  it('refuses once another bag has been scanned since', async () => {
    expect(await rpc('LUMECAV', 'm_scan_vide', { p_sachet_id: id(1) })).toBeNull();
    expect(await rpc('LUMECAV', 'm_repondre_non', { p_sachet_id: id(1) })).toBeNull();
    expect(await rpc('LUMECAV', 'm_scan_vide', { p_sachet_id: id(2) })).toBeNull();
    expect(await rpc('LUMECAV', 'm_annuler_dernier', { p_sachet_id: id(1) })).toMatch(/un autre sachet a été scanné/);
  });

  it('refuses a scan somebody else made', async () => {
    expect(await rpc('Admin', 'm_annuler_dernier', { p_sachet_id: id(2) })).toMatch(/quelqu'un d'autre a agi/);
  });

  it('refuses a role without the right to modify screen M', async () => {
    expect(await rpc('Karol', 'm_annuler_dernier', { p_sachet_id: id(2) })).toMatch(/Réservé à Scan/);
  });
});

describe('m_corriger_dernier_oui', () => {
  // After the block above, id(2) is the last bag scanned empty and still waits for its answer.
  it('takes the answer back, keeps the bag empty and asks the question again', async () => {
    expect(await rpc('LUMECAV', 'm_repondre_non', { p_sachet_id: id(2) })).toBeNull();
    const question = await rpcJson('LUMECAV', 'm_corriger_dernier_oui', { p_sachet_id: id(2) });
    expect(question).toMatchObject({ question: true, force: false });

    const [s] = await lire(`sachet?select=lieu,ferme_oui&id=eq.${id(2)}`);
    expect(s).toEqual({ lieu: 'Vide', ferme_oui: null });
    expect(await lire(`fin_de_sachet?select=id&sachet_id=eq.${id(2)}`)).toEqual([]);

    // Filtered on the bag: another test file may journal in parallel.
    const [j] = await lire(
      `journal?select=quoi,ancienne,nouvelle,col&id=gt.${journalAvant}&objet=eq.${encodeURIComponent('Sachet ' + id(2))}&order=id.desc&limit=1`,
    );
    expect(j).toEqual({ quoi: 'Fin de sachet corrigée', ancienne: 'Non', nouvelle: 'question posée de nouveau', col: '102' });
  });

  it('lets the question be answered again, and Annuler le dernier scan still works after it', async () => {
    expect(await rpc('LUMECAV', 'm_repondre_non', { p_sachet_id: id(2) })).toBeNull();
    expect(await rpc('LUMECAV', 'm_annuler_dernier', { p_sachet_id: id(2) })).toBeNull();
    const [s] = await lire(`sachet?select=lieu&id=eq.${id(2)}`);
    expect(s).toEqual({ lieu: 'En stock local' });
  });
});

/*
 * "Annulée sur le site" in v10: Jay cancels in the CRM SAV, n_sav writes Annulation vente (+),
 * only for an order already exported (pipeline column 9). The two cases below run in a
 * transaction that is rolled back (psql through the db container), so nothing is left behind.
 */
function psqlAnnule(corps: string): string[] {
  const sortie = execFileSync(
    'docker',
    ['exec', '-i', 'supabase_db_Lumecav', 'psql', '-U', 'postgres', '-d', 'postgres', '-tA', '-q', '-v', 'ON_ERROR_STOP=1'],
    { input: `begin;\n${corps}\nrollback;\n`, encoding: 'utf8' },
  );
  return sortie.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('R:')).map((l) => l.slice(2));
}

/** One statement as the service role (the future n8n webhook); its result or ERR:<sqlstate>. */
const COMME_SERVICE = `
create function pg_temp.service(p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'service_role', true);
  begin
    execute p_sql into v;
  exception when others then
    v := 'ERR:' || sqlstate;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;`;

describe('Annulation vente (n_sav), successeur de l_vente_annuler', () => {
  it("l_vente_annuler n'existe plus", async () => {
    expect(await rpc('Karol', 'l_vente_annuler', { p_vente_id: '00000000-0000-4000-8000-000000000000' })).toMatch(/l_vente_annuler/);
  });

  it('refuses a role without the right to modify screen N (Mouvements)', async () => {
    expect(await rpc('Gauthier', 'n_sav', { p_type: 'Annulation vente', p_ref: 'AMNESIA', p_grammes: 10, p_reference: '48211' }))
      .toMatch(/Réservé à Mouvements/);
  });

  it('annule une commande exportée : + les grammes de la vente', () => {
    const r = psqlAnnule(`${COMME_SERVICE}
      select 'R:export=' || pg_temp.service($q$select public.vente_export('ZV-ANNUL', '[{"id_woo":"5103","variation_g":10,"quantite":1}]')::text$q$);
      select 'R:annul=' || (pg_temp.service($q$select public.n_sav('Annulation vente', 'ZKITTLEZ', 10, 'ZV-ANNUL')::text$q$) ~ '^[0-9]+$');
      select 'R:net=' || sum(quantite_g) from public.mouvement where reference = 'ZV-ANNUL';`);
    expect(r).toEqual(['export={"deja": 0, "ecrites": 1, "en_attente": 0}', 'annul=true', 'net=0']);
  });

  // Finding F1 (docs/wave13/13.2b-tests.md), closed by 0728 (M8): what an order cancels, per
  // variety and forme, is capped at what that order exported, so the v2-58 guard "a sale is
  // cancelled once" holds again.
  it("refuse une deuxième annulation de la même commande (une vente s'annule une fois)", () => {
    const r = psqlAnnule(`${COMME_SERVICE}
      select pg_temp.service($q$select public.vente_export('ZV-ANNUL', '[{"id_woo":"5103","variation_g":10,"quantite":1}]')::text$q$);
      select pg_temp.service($q$select public.n_sav('Annulation vente', 'ZKITTLEZ', 10, 'ZV-ANNUL')::text$q$);
      select 'R:deuxieme=' || pg_temp.service($q$select public.n_sav('Annulation vente', 'ZKITTLEZ', 10, 'ZV-ANNUL')::text$q$);
      select 'R:net=' || sum(quantite_g) from public.mouvement where reference = 'ZV-ANNUL';`);
    expect(r).toEqual(['deuxieme=ERR:55000', 'net=0']);
  });

  it('refuse une annulation plus grande que la vente exportée (15 g sur 10 g)', () => {
    const r = psqlAnnule(`${COMME_SERVICE}
      select pg_temp.service($q$select public.vente_export('ZV-ANNUL', '[{"id_woo":"5103","variation_g":10,"quantite":1}]')::text$q$);
      select 'R:trop=' || pg_temp.service($q$select public.n_sav('Annulation vente', 'ZKITTLEZ', 15, 'ZV-ANNUL')::text$q$);
      select 'R:net=' || sum(quantite_g) from public.mouvement where reference = 'ZV-ANNUL';`);
    expect(r).toEqual(['trop=ERR:55000', 'net=-10']);
  });
});
