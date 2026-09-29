/**
 * tests/stock.test.ts
 *
 * Stock pipeline v10 (wave 13, migrations 0725 to 0727), tested at the layer the front uses:
 * signed-in accounts talking to PostgREST, reading `v_stock`, `v_reachat` and `mouvement`
 * and calling the stock RPCs. supabase/tests/06_stock_v10_test.sql proves the same rules in
 * SQL; what it cannot prove is that they hold through the API, with the JWT claims PostgREST
 * really sets, the grants `authenticated` really holds and the RLS the screens really read
 * through. The stock figures live in the database only: nothing here imports src/.
 *
 * Integration test against the local stack (LUMECAV_API, default http://127.0.0.1:54321) and
 * its db container (fixtures and cleanup through psql, because the ledger is append-only and
 * only a transaction-local `app.purge = 'on'` may delete from it). beforeAll fails loudly when
 * the stack is down.
 *
 * Order of the blocks:
 *  1. the seed's figures, read-only (v_stock, v_reachat);
 *  2. who reads the views, who may call which RPC (the seeded access matrix decides);
 *  3. no direct write on the ledger, whoever the caller;
 *  4. the pipeline's worked example (plan section 4, columns 1 to 14) replayed through the
 *     RPCs as the people who click, under the scratch variety ZZ VITEST AMNESIA HAZE;
 *  5. the other rules (Annulation on a non-exported order, unknown ID produit WooCommerce,
 *     Inventaire only, the v2-58 RPCs gone);
 *  6. wave 13.4 (migration 0728): unknown labels, forme per product, unknown Réf. CBDOO on a
 *     return, the SAV ticket, the Box produit ID and its Retour, box_alerte at rupture, two
 *     variations of one product. The one-answer-per-bag rule and the special bag label task
 *     sit in block 4, right after the answers they guard.
 *
 * Every write lands on scratch names (Réf. CBDOO '... ZZ VITEST ...', orders 'ZV...', batch ZV10,
 * order CMD-VITEST-V10, Box produit 'ZZ VITEST Box'). The cleanup runs before the file (a killed earlier run) and after it,
 * and afterAll checks every touched table holds the row count it had before the file.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const API = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.LUMECAV_API ?? 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

const ROLES = ['Lukasz', 'Karol', 'LUMECAV', 'Gauthier', 'Jay', 'Admin'] as const;
type Role = (typeof ROLES)[number];
const EMAIL: Record<Role, string> = {
  Lukasz: 'lukasz@lumecav.local',
  Karol: 'karol@lumecav.local',
  LUMECAV: 'lumecav@lumecav.local',
  Gauthier: 'gauthier@lumecav.local',
  Jay: 'jay@lumecav.local',
  Admin: 'admin@lumecav.local',
};
const UID: Record<Role, string> = {
  Lukasz: '11111111-1111-4111-8111-111111111111',
  Karol: '22222222-2222-4222-8222-222222222222',
  LUMECAV: '33333333-3333-4333-8333-333333333333',
  Gauthier: '44444444-4444-4444-8444-444444444444',
  Jay: '55555555-5555-4555-8555-555555555555',
  Admin: '66666666-6666-4666-8666-666666666666',
};

/** The four varieties the seed stocks. */
const SEED = ['AMNESIA', 'GELATO', 'TARMAC', 'ZKITTLEZ'];
const FILTRE_SEED = `ref_cbdoo=in.(${SEED.join(',')})`;

/** Scratch fixture: one supplier order, one 10 kg line, the pipeline's own numbers. */
const REF = 'ZZ VITEST AMNESIA HAZE';
const REF2 = 'ZZ VITEST AUTRE';
/** 0728: a product per forme rule, and a variety that only exists to fall into rupture. */
const REF_TRIM = 'TRIM ZZ VITEST';
const REF_SB = 'SMALL BUD ZZ VITEST';
const REF_RUPTURE = 'ZZ VITEST RUPTURE';
const CMD = 'CMD-VITEST-V10';
const LIGNE = 'd0000000-0000-4000-8000-0000000000a1';
const BATCH = 'ZV10';
const ID_WOO = 'ZV5102';
/**
 * Bag n of the scratch line. Since 0738 j_imprimer numbers bags from the S- counter (S-1401
 * upward, after the pre-printed J0 labels), so the IDs are read back after the print (col 2)
 * instead of being assumed from the batch.
 */
const idsSachets = new Map<number, string>();
function sac(n: number): string {
  const id = idsSachets.get(n);
  if (!id) throw new Error(`Sachet ${n} de ${BATCH} pas encore imprimé`);
  return id;
}

type Rangee = Record<string, unknown>;
interface Reponse {
  ok: boolean;
  status: number;
  code: string | undefined;
  message: string | undefined;
  data: unknown;
}

const jetons: Partial<Record<Role, string>> = {};
function jeton(role: Role): string {
  const t = jetons[role];
  if (!t) throw new Error(`Pas de session pour ${role}`);
  return t;
}

/* ---------- psql, through the local db container ---------- */

function psql(entree: string): string[] {
  const sortie = execFileSync(
    'docker',
    ['exec', '-i', 'supabase_db_Lumecav', 'psql', '-U', 'postgres', '-d', 'postgres', '-tA', '-q', '-v', 'ON_ERROR_STOP=1'],
    { input: entree, encoding: 'utf8' },
  );
  return sortie
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('R:'))
    .map((s) => s.slice(2));
}

/** pg_temp.essai: one statement as a seeded user, the claims PostgREST sets; never raises. */
const ESSAI = `
create function pg_temp.essai(p_uid text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
  begin
    execute p_sql into v;
    v := coalesce(v, 'ok');
  exception when others then
    v := 'ERR:' || sqlstate;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;`;

/** Runs `corps` as postgres in a transaction that is rolled back. */
function sqlAnnule(corps: string): string[] {
  return psql(`begin;\n${ESSAI}\n${corps}\nrollback;\n`);
}

function valeur(lignes: string[], cle: string): string | undefined {
  return lignes.find((l) => l.startsWith(cle + '='))?.slice(cle.length + 1);
}

const TABLES_TOUCHEES = [
  'mouvement', 'sachet', 'reference', 'fin_de_sachet', 'vente_exportee', 'instruction_expedition',
  'retour_attendu', 'retour_client', 'tache', 'notification', 'journal', 'action_log', 'commande', 'ligne',
  'box_produit', 'box_composition',
];
function comptes(): string {
  return psql(`select 'R:' || ${TABLES_TOUCHEES.map((t) => `'${t}=' || (select count(*) from public.${t})`).join(" || ' ' || ")};`)[0] ?? '';
}

/**
 * Removes everything this file can write. `debut` bounds the tasks and notifications (their
 * ids are uuids), the two watermarks bound journal and action_log. The ledger rows go under
 * the one bypass the append-only trigger allows.
 */
function nettoyer(debut: string, journal: number, actionLog: number): void {
  psql(`begin;
    select set_config('app.purge', 'on', true);
    delete from public.mouvement where ref_cbdoo like '%ZZ VITEST%' or ligne_id = '${LIGNE}';
    select set_config('app.purge', '', true);
    delete from public.fin_de_sachet where ref_cbdoo like '%ZZ VITEST%' or batch = '${BATCH}';
    delete from public.sachet where ref_cbdoo like '%ZZ VITEST%' or batch = '${BATCH}' or ligne_id = '${LIGNE}';
    delete from public.vente_exportee where commande like 'ZV%';
    delete from public.instruction_expedition where commande like 'ZV%';
    delete from public.retour_attendu where commande like 'ZV%';
    delete from public.retour_client where commande like 'ZV%';
    delete from public.tache where created_at >= '${debut}' or ref like '%ZZ VITEST%' or ref like 'ZV%' or ligne_id = '${LIGNE}'
      or ref in (select id from public.box_produit where nom like '%ZZ VITEST%');
    delete from public.notification where created_at >= '${debut}' or ligne_id = '${LIGNE}';
    delete from public.journal where id > ${journal};
    delete from public.action_log where id > ${actionLog};
    delete from public.box_composition where box_produit_id in (select id from public.box_produit where nom like '%ZZ VITEST%');
    delete from public.box_produit where nom like '%ZZ VITEST%';
    delete from public.reference where ref_cbdoo like '%ZZ VITEST%';
    delete from public.ligne where cmd_id = '${CMD}';
    delete from public.commande where id = '${CMD}';
    commit;`);
}

/* ---------- PostgREST ---------- */

async function connexion(role: Role): Promise<string> {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL[role], password: 'lumecav' }),
  });
  if (!r.ok) throw new Error(`Connexion refusée pour ${role} (${r.status}). La pile Supabase locale est-elle démarrée ? (${API})`);
  return ((await r.json()) as { access_token: string }).access_token;
}

async function repondre(r: Response): Promise<Reponse> {
  const texte = await r.text();
  let data: unknown = null;
  try {
    data = texte === '' ? null : JSON.parse(texte);
  } catch {
    data = texte;
  }
  const erreur = (r.ok ? {} : (data ?? {})) as { code?: string; message?: string };
  return { ok: r.ok, status: r.status, code: erreur.code, message: erreur.message, data };
}

/** One RPC, as a signed-in person (their JWT) or as the service role (SERVICE). */
async function rpc(qui: Role | 'service', nom: string, args: Rangee = {}): Promise<Reponse> {
  const cle = qui === 'service' ? SERVICE : jeton(qui);
  const r = await fetch(`${API}/rest/v1/rpc/${nom}`, {
    method: 'POST',
    headers: { apikey: qui === 'service' ? SERVICE : ANON, Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  return repondre(r);
}

/** Same call, the result or a thrown error: for the steps a later assertion builds on. */
async function faire<T = unknown>(qui: Role | 'service', nom: string, args: Rangee = {}): Promise<T> {
  const r = await rpc(qui, nom, args);
  if (!r.ok) throw new Error(`${nom} (${qui}) refusé : ${r.code ?? r.status} ${r.message ?? ''}`);
  return r.data as T;
}

/** A read as a signed-in person, through RLS. */
async function lire<T = Rangee>(qui: Role, chemin: string): Promise<T[]> {
  const r = await fetch(`${API}/rest/v1/${chemin}`, { headers: { apikey: ANON, Authorization: `Bearer ${jeton(qui)}` } });
  if (!r.ok) throw new Error(`Lecture ${chemin} refusée pour ${qui} (${r.status}) : ${await r.text()}`);
  return (await r.json()) as T[];
}

interface Stock {
  ref_cbdoo: string;
  forme: string;
  categorie: string | null;
  theorique_g: number;
  physique_g: number;
  vendables_g: number;
  ecart_g: number;
  nb_local: number;
  nb_box: number;
  small_bud_g: number | null;
  trim_g: number | null;
  sorties_depuis_oui_g: number;
}

async function stock(ref: string, qui: Role = 'Lukasz'): Promise<Stock> {
  const [s] = await lire<Stock>(qui, `v_stock?ref_cbdoo=eq.${encodeURIComponent(ref)}`);
  if (!s) throw new Error(`v_stock n'a pas de ligne pour ${ref}`);
  return s;
}

/** théorique / physique / vendables / écart, the four figures the Stock tab shows. */
async function quatre(ref: string): Promise<[number, number, number, number]> {
  const s = await stock(ref);
  return [s.theorique_g, s.physique_g, s.vendables_g, s.ecart_g];
}

interface Mvt {
  n: number;
  type: string;
  source: string;
  forme: string;
  quantite_g: number;
  auteur: string;
  reference: string | null;
  inverse_de: number | null;
}

async function mouvements(filtre: string): Promise<Mvt[]> {
  return lire<Mvt>('Lukasz', `mouvement?select=n,type,source,forme,quantite_g,auteur,reference,inverse_de&${filtre}&order=n`);
}
const DE_REF = `ref_cbdoo=eq.${encodeURIComponent(REF)}`;

/* ---------- setup ---------- */

let debut = '';
let journalAvant = 0;
let actionLogAvant = 0;
let comptesAvant = '';

beforeAll(async () => {
  try {
    await fetch(`${API}/rest/v1/`, { headers: { apikey: ANON } });
  } catch (e) {
    throw new Error(`L'API locale ne répond pas sur ${API}. Démarrez la pile avant ce fichier. ${String(e)}`);
  }
  for (const role of ROLES) jetons[role] = await connexion(role);

  const [horloge] = psql(`select 'R:' || reel || '|' || aujourd_hui from app.horloge;`);
  if (horloge !== 'false|2026-09-13') {
    throw new Error(`Horloge attendue simulée au 2026-09-13 (graine), obtenue ${horloge}.`);
  }

  // A run killed half way leaves its scratch rows: take them away before counting.
  nettoyer('infinity', 2_147_483_647, 2_147_483_647);
  const [marques] = psql(`select 'R:' || now() || '|' || coalesce((select max(id) from public.journal), 0)
    || '|' || coalesce((select max(id) from public.action_log), 0);`);
  const [d, j, a] = (marques ?? '').split('|');
  debut = d ?? '';
  journalAvant = Number(j);
  actionLogAvant = Number(a);
  comptesAvant = comptes();

  // The pipeline's column 1 input: a 10 kg line of a product already on sale (nouveau = non),
  // weighed, photographed, checklist clean, not yet validated. Inserted as postgres: how the
  // order got there is tests/inverses.test.ts's and scenario-1-70's business.
  psql(`begin;
    insert into public.commande (id, date_creation, statut, cree_par, mode, fournisseur_id)
    values ('${CMD}', '2026-09-10', 'Réception en cours', 'Lukasz', 'Devis', 'f1');
    insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, quantite_recue_kg, prix_achat_g, categorie,
                              type_produit, nouveau, batch, ref_cbdoo, photo_produit)
    values ('${LIGNE}', '${CMD}', 'Amnesia Haze', 10, 10, 0.4, 'Cher', 'Fleur', 'non', '${BATCH}', '${REF}', 'p.jpg');
    insert into public.reference (ref_cbdoo) values ('${REF_TRIM}'), ('${REF_SB}'), ('${REF_RUPTURE}');
    -- 0729: a variety that never had a bag raises no alert, so the rupture variety gets one
    -- empty bag, the state of a variety whose last bag was just scanned empty.
    insert into public.sachet (id, ref_cbdoo, poids_g, lieu) values ('ZZ-VITEST-RUPT-1', '${REF_RUPTURE}', 250, 'Vide');
    commit;`);
}, 60_000);

afterAll(() => {
  if (!debut) return;
  nettoyer(debut, journalAvant, actionLogAvant);
  expect(comptes()).toBe(comptesAvant);
}, 60_000);

/* ===========================================================================================
   1. The seed's figures, as the Stock tab reads them.
   =========================================================================================== */

describe('v_stock sur la graine', () => {
  // The seed ends with every variety at écart 0 (docs/wave13/13.1-sql.md section 1).
  const ATTENDU: Record<string, [number, number, number, number]> = {
    AMNESIA: [110, 250, 110, 0],
    GELATO: [4820, 5000, 4820, 0],
    TARMAC: [500, 500, 500, 0],
    ZKITTLEZ: [3935, 4000, 3935, 0],
  };

  for (const ref of SEED) {
    it(`${ref} : théorique, physique, vendables, écart ${ATTENDU[ref]?.join(' / ')}`, async () => {
      expect(await quatre(ref)).toEqual(ATTENDU[ref]);
    });
  }

  it('physique est la somme des sachets non vides et non spéciaux de la variété', async () => {
    const sachets = await lire<{ ref_cbdoo: string; poids_g: number }>(
      'Lukasz',
      `sachet?select=ref_cbdoo,poids_g&${FILTRE_SEED}&lieu=neq.Vide&special=is.null`,
    );
    const vues = await lire<Stock>('Lukasz', `v_stock?${FILTRE_SEED}&order=ref_cbdoo`);
    expect(vues).toHaveLength(4);
    for (const v of vues) {
      const somme = sachets.filter((s) => s.ref_cbdoo === v.ref_cbdoo).reduce((t, s) => t + s.poids_g, 0);
      expect({ ref: v.ref_cbdoo, physique: v.physique_g }).toEqual({ ref: v.ref_cbdoo, physique: somme });
    }
  });

  it('théorique est la somme signée du registre pour la forme du produit, small bud et trim à part', async () => {
    const lignes = await lire<{ ref_cbdoo: string; forme: string; quantite_g: number }>(
      'Lukasz',
      `mouvement?select=ref_cbdoo,forme,quantite_g&${FILTRE_SEED}`,
    );
    const somme = (ref: string, forme: string): number =>
      lignes.filter((l) => l.ref_cbdoo === ref && l.forme === forme).reduce((t, l) => t + l.quantite_g, 0);
    const vues = await lire<Stock>('Lukasz', `v_stock?${FILTRE_SEED}&order=ref_cbdoo`);
    for (const v of vues) {
      expect({ ref: v.ref_cbdoo, theorique: v.theorique_g }).toEqual({ ref: v.ref_cbdoo, theorique: somme(v.ref_cbdoo, v.forme) });
    }
    // TARMAC is the one variety with a Oui: its small bud and trim are ledger rows of those formes.
    const tarmac = vues.find((v) => v.ref_cbdoo === 'TARMAC');
    expect([tarmac?.small_bud_g, tarmac?.trim_g]).toEqual([somme('TARMAC', 'small bud'), somme('TARMAC', 'trim')]);
    expect([tarmac?.small_bud_g, tarmac?.trim_g]).toEqual([190, 3]);
  });
});

describe('v_reachat sur la graine', () => {
  interface Reachat {
    ref_cbdoo: string;
    categorie: string | null;
    vendus_mois_g: number;
    mois_restants: number;
    necessaire_g: number;
    physique_g: number;
    transit_g: number;
    a_racheter_g: number;
    taux_recommande: number | null;
  }

  it('rend exactement les colonnes du contrat (plan section 2)', async () => {
    const [r] = await lire<Rangee>('Karol', 'v_reachat?ref_cbdoo=eq.AMNESIA');
    expect(Object.keys(r ?? {}).sort()).toEqual(
      ['a_racheter_g', 'categorie', 'mois_restants', 'necessaire_g', 'physique_g', 'ref_cbdoo', 'taux_recommande', 'transit_g', 'vendus_mois_g'].sort(),
    );
  });

  // 0728 (F1): the months left count the current one, 13 - month, so 4 on 13 September.
  it('AMNESIA : 100 g vendus en août, 4 mois restants, 400 nécessaires, 250 en stock, 150 à racheter', async () => {
    const [r] = await lire<Reachat>('Karol', 'v_reachat?ref_cbdoo=eq.AMNESIA');
    expect(r).toEqual({
      ref_cbdoo: 'AMNESIA', categorie: 'Cher', vendus_mois_g: 100, mois_restants: 4, necessaire_g: 400,
      physique_g: 250, transit_g: 0, a_racheter_g: 150, taux_recommande: 0.6,
    });
  });

  it("mois restants = 13 − le mois du jour de l'horloge, pour chaque variété (0728)", async () => {
    const aujourdhui = await faire<string>('Karol', 'aujourd_hui');
    const mois = Number(aujourdhui.slice(5, 7));
    const reachat = await lire<Reachat>('Karol', `v_reachat?select=ref_cbdoo,mois_restants&${FILTRE_SEED}`);
    expect(reachat).toHaveLength(4);
    expect(reachat.map((r) => r.mois_restants)).toEqual([13 - mois, 13 - mois, 13 - mois, 13 - mois]);
  });

  it('TARMAC : les 8 kg payés et pas encore reçus comptent en transit', async () => {
    const [r] = await lire<Reachat>('Karol', 'v_reachat?ref_cbdoo=eq.TARMAC');
    expect(r?.transit_g).toBe(8000);
  });

  it('à racheter = max(0, nécessaire − physique − transit) et physique = celui de v_stock, pour chaque variété', async () => {
    const reachat = await lire<Reachat>('Karol', `v_reachat?${FILTRE_SEED}`);
    const vues = await lire<Stock>('Karol', `v_stock?${FILTRE_SEED}`);
    expect(reachat).toHaveLength(4);
    for (const r of reachat) {
      expect(r.necessaire_g).toBe(r.vendus_mois_g * r.mois_restants);
      expect(r.a_racheter_g).toBe(Math.max(0, r.necessaire_g - r.physique_g - r.transit_g));
      expect(r.physique_g).toBe(vues.find((v) => v.ref_cbdoo === r.ref_cbdoo)?.physique_g);
    }
  });
});

/* ===========================================================================================
   2. Access: who reads the views, who may call which RPC.
   =========================================================================================== */

describe('lecture des vues de stock par rôle', () => {
  it('v_stock et v_reachat : les quatre variétés pour qui tient Stock (L), rien pour Gauthier ni Jay', async () => {
    const obtenu: Partial<Record<Role, [number, number]>> = {};
    for (const role of ROLES) {
      obtenu[role] = [
        (await lire(role, `v_stock?select=ref_cbdoo&${FILTRE_SEED}`)).length,
        (await lire(role, `v_reachat?select=ref_cbdoo&${FILTRE_SEED}`)).length,
      ];
    }
    expect(obtenu).toEqual({
      Lukasz: [4, 4], Karol: [4, 4], LUMECAV: [4, 4], Gauthier: [0, 0], Jay: [0, 0], Admin: [4, 4],
    });
  });

  it('LUMECAV (L sans A) lit les mêmes catégories et le même transit que Lukasz', async () => {
    const vue = async (role: Role): Promise<string> => {
      const s = await lire<{ ref_cbdoo: string; categorie: string | null }>(role, `v_stock?select=ref_cbdoo,categorie&${FILTRE_SEED}&order=ref_cbdoo`);
      const r = await lire<{ ref_cbdoo: string; transit_g: number }>(role, `v_reachat?select=ref_cbdoo,transit_g&${FILTRE_SEED}&order=ref_cbdoo`);
      return JSON.stringify([s, r]);
    };
    expect(await vue('LUMECAV')).toBe(await vue('Lukasz'));
    const [tarmac] = await lire<{ categorie: string }>('LUMECAV', 'v_stock?select=categorie&ref_cbdoo=eq.TARMAC');
    expect(tarmac?.categorie).toBe('Cher');
  });
});

describe('qui peut appeler quelle RPC de stock', () => {
  /**
   * Each probe fails inside the RPC, after its access guard and before any write (an empty
   * order number, an unknown SAV type, an empty comment...). So the answer is 42501 when the
   * guard refuses and something else when it lets the caller through, and nothing is written
   * either way. m_scan_local is probed on a bag already local: it answers "déjà au local".
   */
  const SONDES: { rpc: string; ecran: string; args: () => Rangee; service: boolean }[] = [
    { rpc: 'vente_export', ecran: 'L', args: () => ({ p_commande: '', p_lignes: [] }), service: true },
    { rpc: 'l_id_woo', ecran: 'L', args: () => ({ p_ref: '', p_id_woo: '' }), service: false },
    { rpc: 'l_taux_recommande', ecran: 'L', args: () => ({ p_ref: '', p_taux: 1 }), service: false },
    { rpc: 'l_sac_entame', ecran: 'L', args: () => ({ p_ref: '', p_poids: 0, p_sachet_id: '' }), service: false },
    { rpc: 'n_ajouter_mouvement', ecran: 'N', args: () => ({ p_ref: 'X', p_forme: 'big bud', p_grammes: 1, p_commentaire: '' }), service: false },
    { rpc: 'n_sav', ecran: 'N', args: () => ({ p_type: 'sonde', p_ref: 'X', p_grammes: 1, p_reference: 'X' }), service: true },
    { rpc: 'n_annoncer_retour', ecran: 'N', args: () => ({ p_commande: '' }), service: true },
    { rpc: 'f_retour_client', ecran: 'F', args: () => ({ p_commande: '', p_lignes: [] }), service: false },
    { rpc: 'm_scan_local', ecran: 'M', args: () => ({ p_sachet_id: sacLocal }), service: false },
  ];

  let matrice: { ecran: string; role: string; niveau: string }[] = [];
  let sacLocal = '';

  beforeAll(async () => {
    matrice = await lire('Lukasz', 'acces?select=ecran,role,niveau');
    const [s] = await lire<{ id: string }>('LUMECAV', 'sachet?select=id&lieu=eq.En%20stock%20local&special=is.null&ref_cbdoo=eq.GELATO&limit=1');
    sacLocal = s?.id ?? '';
    if (!sacLocal) throw new Error('Il faut un sachet GELATO En stock local dans la graine.');
  });

  for (const sonde of SONDES) {
    it(`${sonde.rpc} : les rôles qui modifient ${sonde.ecran} dans la matrice semée, et eux seuls`, async () => {
      const attendu = matrice
        .filter((m) => m.ecran === sonde.ecran && m.niveau === 'modifier')
        .map((m) => m.role)
        .sort();
      const passent: string[] = [];
      for (const role of ROLES) {
        const r = await rpc(role, sonde.rpc, sonde.args());
        expect(r.ok && sonde.rpc !== 'm_scan_local').toBe(false);
        if (r.code !== '42501') passent.push(role);
      }
      expect(passent.sort()).toEqual(attendu);
      expect(attendu.length).toBeGreaterThan(0);
    });
  }

  it('la clé service passe les trois gardes des futurs webhooks (vente_export, n_sav, n_annoncer_retour), pas les autres', async () => {
    const obtenu: Record<string, boolean> = {};
    for (const sonde of SONDES) obtenu[sonde.rpc] = (await rpc('service', sonde.rpc, sonde.args())).code !== '42501';
    expect(obtenu).toEqual(Object.fromEntries(SONDES.map((s) => [s.rpc, s.service])));
  });

  it("la matrice décide, pas un nom de rôle : donner N à Gauthier lui ouvre n_ajouter_mouvement, retirer L à Karol lui ferme vente_export", () => {
    const AJOUT = `select public.n_ajouter_mouvement('X', 'big bud', 1, '')::text`;
    const EXPORT = `select public.vente_export('', '[]'::jsonb)::text`;
    const r = sqlAnnule(`
      select 'R:avant_gauthier=' || pg_temp.essai('${UID.Gauthier}', $q$${AJOUT}$q$);
      select 'R:avant_karol=' || pg_temp.essai('${UID.Karol}', $q$${EXPORT}$q$);
      update public.acces set niveau = 'modifier' where ecran = 'N' and role = 'Gauthier';
      update public.acces set niveau = 'voir' where ecran = 'L' and role = 'Karol';
      select 'R:apres_gauthier=' || pg_temp.essai('${UID.Gauthier}', $q$${AJOUT}$q$);
      select 'R:apres_karol=' || pg_temp.essai('${UID.Karol}', $q$${EXPORT}$q$);`);
    expect(valeur(r, 'avant_gauthier')).toBe('ERR:42501');
    expect(valeur(r, 'avant_karol')).toBe('ERR:22023');
    expect(valeur(r, 'apres_gauthier')).toBe('ERR:22023');
    expect(valeur(r, 'apres_karol')).toBe('ERR:42501');
  });
});

/* ===========================================================================================
   3. The ledger is append-only, whoever asks.
   =========================================================================================== */

describe('le registre ne s’écrit que par les RPC', () => {
  let n = 0;

  beforeAll(async () => {
    const [m] = await lire<{ n: number }>('Lukasz', `mouvement?select=n&${FILTRE_SEED}&order=n&limit=1`);
    if (!m) throw new Error('Aucune ligne de registre dans la graine.');
    n = m.n;
  });

  async function direct(cle: string, methode: string, chemin: string, corps?: Rangee): Promise<Reponse> {
    const r = await fetch(`${API}/rest/v1/${chemin}`, {
      method: methode,
      headers: { apikey: cle === SERVICE ? SERVICE : ANON, Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: corps ? JSON.stringify(corps) : undefined,
    });
    return repondre(r);
  }

  const LIGNE_DIRECTE = {
    date: '2026-09-13', ref_cbdoo: 'ZZ VITEST DIRECT', forme: 'big bud', quantite_g: 10,
    type: 'Inventaire', source: 'Inventaire', auteur: 'Admin', commentaire: 'écriture directe',
  };

  it('INSERT direct refusé pour chaque rôle connecté (aucun privilège)', async () => {
    const codes: Partial<Record<Role, string | undefined>> = {};
    for (const role of ROLES) codes[role] = (await direct(jeton(role), 'POST', 'mouvement', { ...LIGNE_DIRECTE, auteur: role })).code;
    expect(codes).toEqual(Object.fromEntries(ROLES.map((r) => [r, '42501'])));
  });

  it('UPDATE direct refusé pour chaque rôle connecté (aucun privilège)', async () => {
    const codes: Partial<Record<Role, string | undefined>> = {};
    for (const role of ROLES) codes[role] = (await direct(jeton(role), 'PATCH', `mouvement?n=eq.${n}`, { commentaire: 'modifié' })).code;
    expect(codes).toEqual(Object.fromEntries(ROLES.map((r) => [r, '42501'])));
  });

  it('DELETE direct refusé pour chaque rôle connecté (aucun privilège)', async () => {
    const codes: Partial<Record<Role, string | undefined>> = {};
    for (const role of ROLES) codes[role] = (await direct(jeton(role), 'DELETE', `mouvement?n=eq.${n}`)).code;
    expect(codes).toEqual(Object.fromEntries(ROLES.map((r) => [r, '42501'])));
  });

  it('la clé service non plus ne modifie ni ne supprime une ligne (le déclencheur append-only répond 55000)', async () => {
    expect((await direct(SERVICE, 'PATCH', `mouvement?n=eq.${n}`, { commentaire: 'modifié' })).code).toBe('55000');
    expect((await direct(SERVICE, 'DELETE', `mouvement?n=eq.${n}`)).code).toBe('55000');
    const [m] = await lire<{ n: number; commentaire: string | null }>('Lukasz', `mouvement?select=n,commentaire&n=eq.${n}`);
    expect(m?.n).toBe(n);
    expect(m?.commentaire).not.toBe('modifié');
  });
});

/* ===========================================================================================
   4. The pipeline's worked example (plan section 4), columns 1 to 14, through the API.
   Ordered: each step builds on the one before, as in the pipeline.
   =========================================================================================== */

describe("l'exemple du pipeline, colonnes 1 à 14", () => {
  it('col 1 : LUMECAV valide le contrôle qualité, une ligne Réception de + 10 000 g', async () => {
    await faire('LUMECAV', 'h_valider_controle', { p_ligne_id: LIGNE });
    const lignes = await mouvements(DE_REF);
    expect(lignes.map((m) => `${m.type} ${m.source} ${m.forme} ${m.quantite_g} ${m.auteur}`)).toEqual([
      'Réception Réception big bud 10000 LUMECAV',
    ]);
    expect((await stock(REF)).theorique_g).toBe(10000);
  });

  it("col 2 : 40 sachets de 250 g étiquetés au box, et pas une ligne de registre", async () => {
    await faire('LUMECAV', 'j_imprimer', { p_ligne_id: LIGNE });
    const sachets = await lire<{ id: string; qr: string; n: number; poids_g: number; lieu: string }>(
      'LUMECAV',
      `sachet?select=id,qr,n,poids_g,lieu&ligne_id=eq.${LIGNE}&order=n`,
    );
    expect(sachets).toHaveLength(40);
    expect(sachets.every((s) => s.poids_g === 250 && s.lieu === 'Au box')).toBe(true);
    expect(await mouvements(DE_REF)).toHaveLength(1);
    for (const s of sachets) idsSachets.set(s.n, s.id);
  });

  it('col 2 (0738) : chaque sachet porte un ID S- à la suite, à partir de S-1401, et son QR ne porte que cet ID', async () => {
    const ids = [...Array(40).keys()].map((i) => sac(i + 1));
    const numeros = ids.map((id) => Number(/^S-(\d{4,})$/.exec(id)?.[1] ?? NaN));
    expect(numeros.every((x) => Number.isInteger(x) && x >= 1401)).toBe(true);
    expect(numeros.every((x, i) => i === 0 || x === (numeros[i - 1] ?? 0) + 1)).toBe(true);
    const qr = await lire<{ id: string; qr: string }>('LUMECAV', `sachet?select=id,qr&ligne_id=eq.${LIGNE}`);
    expect(qr.every((s) => s.qr === s.id)).toBe(true);
  });

  it('col 3 : 4 sachets scannés du box au local, toujours une seule ligne, 36 box, 4 local, 10 000 g', async () => {
    for (const i of [37, 38, 39, 40]) {
      const r = await faire<{ refus?: boolean }>('LUMECAV', 'm_scan_local', { p_sachet_id: sac(i) });
      expect(r.refus ?? false).toBe(false);
    }
    expect(await mouvements(DE_REF)).toHaveLength(1);
    const s = await stock(REF);
    expect([s.nb_local, s.nb_box, s.physique_g]).toEqual([4, 36, 10000]);
  });

  it("col 4 : Karol colle l'ID produit WooCommerce, aucune ligne n'attendait", async () => {
    expect(await faire('Karol', 'l_id_woo', { p_ref: REF, p_id_woo: ID_WOO })).toBe(0);
  });

  it('col 4 : la commande exportée écrit une Vente (clé service, le futur n8n)', async () => {
    expect(await faire('service', 'vente_export', { p_commande: 'ZV48211', p_lignes: [{ id_woo: ID_WOO, variation_g: 20, quantite: 1 }] }))
      .toEqual({ ecrites: 1, en_attente: 0, deja: 0 });
  });

  it('vente_export est idempotent : la même commande deux fois n’écrit qu’une ligne', async () => {
    expect(await faire('service', 'vente_export', { p_commande: 'ZV48211', p_lignes: [{ id_woo: ID_WOO, variation_g: 20, quantite: 1 }] }))
      .toEqual({ ecrites: 0, en_attente: 0, deja: 1 });
    expect(await mouvements(`${DE_REF}&reference=eq.ZV48211`)).toHaveLength(1);
  });

  it("col 4 : le bouton de simulation, Karol connecté sur l'horloge simulée, exporte aussi", async () => {
    expect(await faire('Karol', 'vente_export', { p_commande: 'ZV48212', p_lignes: [{ id_woo: ID_WOO, variation_g: 50, quantite: 10 }] }))
      .toEqual({ ecrites: 1, en_attente: 0, deja: 0 });
  });

  it('col 4 : 720 g exportés, grammes = variation x quantité, source Site, auteur Automatique', async () => {
    await faire('service', 'vente_export', { p_commande: 'ZV48213', p_lignes: [{ id_woo: ID_WOO, variation_g: 100, quantite: 2 }] });
    const ventes = await mouvements(`${DE_REF}&type=eq.Vente`);
    expect(ventes.map((m) => `${m.reference} ${m.quantite_g}`)).toEqual(['ZV48211 -20', 'ZV48212 -500', 'ZV48213 -200']);
    expect(ventes.every((m) => m.source === 'Site' && m.auteur === 'Automatique' && m.forme === 'big bud')).toBe(true);
  });

  it('col 6 : deux sachets vides répondus Non, aucune ligne Scan', async () => {
    for (const i of [37, 38]) {
      await faire('LUMECAV', 'm_scan_vide', { p_sachet_id: sac(i) });
      await faire('LUMECAV', 'm_repondre_non', { p_sachet_id: sac(i) });
    }
    expect(await mouvements(`${DE_REF}&source=eq.Scan`)).toEqual([]);
  });

  it('0728 (H1) : une deuxième réponse Non sur le même sachet est refusée, une seule réponse enregistrée', async () => {
    const r = await rpc('LUMECAV', 'm_repondre_non', { p_sachet_id: sac(38) });
    expect([r.code, r.message]).toEqual(['P0002', "Ce sachet n'attend pas de réponse"]);
    expect(await lire('Lukasz', `fin_de_sachet?select=id&sachet_id=eq.${sac(38)}`)).toHaveLength(1);
  });

  it('col 7 : le troisième répondu Oui (small 20, trim 5) écrit Fin de sachet − 30, Small bud + 20, Trim + 5', async () => {
    await faire('LUMECAV', 'm_scan_vide', { p_sachet_id: sac(39) });
    await faire('LUMECAV', 'm_repondre_oui', { p_sachet_id: sac(39), p_small: 20, p_trim: 5 });
    const scan = await mouvements(`${DE_REF}&source=eq.Scan`);
    expect(scan.map((m) => `${m.type} ${m.quantite_g} ${m.forme}`)).toEqual([
      'Fin de sachet -30 big bud', 'Small bud 20 small bud', 'Trim 5 trim',
    ]);
  });

  it('0728 (H1) : un deuxième Oui sur le même sachet est refusé, Small bud et Trim écrits une seule fois', async () => {
    const r = await rpc('LUMECAV', 'm_repondre_oui', { p_sachet_id: sac(39), p_small: 20, p_trim: 5 });
    expect([r.code, r.message]).toEqual(['P0002', "Ce sachet n'attend pas de réponse"]);
    const scan = await mouvements(`${DE_REF}&source=eq.Scan`);
    expect(scan.map((m) => `${m.type} ${m.quantite_g}`)).toEqual(['Fin de sachet -30', 'Small bud 20', 'Trim 5']);
  });

  it("0728 (F4) : le premier sachet small bud et le premier trim donnent chacun à LUMECAV une tâche d'étiquette", async () => {
    const taches = await lire<{ titre: string; ref: string; lien: unknown; ouverte: boolean }>(
      'LUMECAV',
      `tache?select=titre,ref,lien,ouverte&type=eq.etiquette_speciale&ref=like.${encodeURIComponent(REF)}*&order=ref`,
    );
    const special = await lire<{ id: string; special: string }>('LUMECAV', `sachet?select=id,special&${DE_REF}&special=not.is.null&order=id`);
    expect(special.map((b) => b.special).sort()).toEqual(['smallbud', 'trim']);
    expect(taches.map((t) => t.ref)).toEqual(special.map((b) => b.id));
    expect(taches.map((t) => t.titre)).toEqual([
      `Imprimer et coller l'étiquette QR du sachet small bud de ${REF}`,
      `Imprimer et coller l'étiquette QR du sachet trim de ${REF}`,
    ]);
    expect(taches.every((t) => t.ouverte && JSON.stringify(t.lien) === JSON.stringify({ arg: `ref:${REF}`, screen: 'L' }))).toBe(true);
  });

  it('col 7 : Attendu 30, écart 5 marqué démarrage (premier Oui), 3 sachets', async () => {
    const [f] = await lire<{ attendu_g: number; ecart_g: number; demarrage: boolean; sachets: number }>(
      'Lukasz',
      `fin_de_sachet?select=attendu_g,ecart_g,demarrage,sachets&sachet_id=eq.${sac(39)}&reponse=eq.Oui`,
    );
    expect(f).toEqual({ attendu_g: 30, ecart_g: 5, demarrage: true, sachets: 3 });
  });

  it('col 9 à 12 : Vente 20 puis son Annulation (Jay, simulation connectée), Cadeau, Échange, Renvoi (clé service), signés, auteur Jay', async () => {
    await faire('service', 'vente_export', { p_commande: 'ZV48260', p_lignes: [{ id_woo: ID_WOO, variation_g: 20, quantite: 1 }] });
    await faire('Jay', 'n_sav', { p_type: 'Annulation vente', p_ref: REF, p_grammes: 20, p_reference: 'ZV48260' });
    await faire('service', 'n_sav', { p_type: 'Cadeau', p_ref: REF, p_grammes: 5, p_reference: 'ZV48250' });
    await faire('service', 'n_sav', { p_type: 'Échange', p_ref: REF, p_grammes: 20, p_reference: 'ZV-SAV-1' });
    await faire('service', 'n_sav', { p_type: 'Renvoi', p_ref: REF, p_grammes: 50, p_reference: 'ZV48213' });
    const sav = await mouvements(`${DE_REF}&source=eq.SAV`);
    expect(sav.map((m) => `${m.type} ${m.quantite_g} ${m.auteur}`)).toEqual([
      'Annulation vente 20 Jay', 'Cadeau -5 Jay', 'Échange -20 Jay', 'Renvoi -50 Jay',
    ]);
  });

  it("col 9 : l'annulation laisse une instruction pour le CRM Expédition", async () => {
    const i = await lire<{ message: string }>('Karol', 'instruction_expedition?select=message&commande=eq.ZV48260');
    expect(i.map((x) => x.message)).toEqual(['Commande annulée, ne pas envoyer']);
  });

  it('col 14 : théorique 9 175, physique 37 x 250 = 9 250, vendables 9 175, écart 0', async () => {
    expect(await quatre(REF)).toEqual([9175, 9250, 9175, 0]);
  });

  it("col 14 : 75 g sortis depuis le Oui, small bud 20 g et trim 5 g de la variété", async () => {
    const s = await stock(REF);
    expect([s.sorties_depuis_oui_g, s.small_bud_g, s.trim_g]).toEqual([75, 20, 5]);
  });

  it("col 13 : Jay annonce le retour (simulation connectée), aucune ligne de registre", async () => {
    await faire('Jay', 'n_annoncer_retour', { p_commande: 'ZV48230' });
    expect(await lire('Jay', 'retour_attendu?select=commande&commande=eq.ZV48230')).toHaveLength(1);
    expect(await mouvements(`${DE_REF}&type=eq.Retour`)).toEqual([]);
  });

  it('col 13 : LUMECAV reçoit le colis, une ligne Retour pour le produit revendable, rien pour l’autre', async () => {
    await faire('LUMECAV', 'f_retour_client', {
      p_commande: 'ZV48230',
      p_lignes: [
        { ref_cbdoo: REF, grammes: 50, revendable: true },
        { ref_cbdoo: REF, grammes: 10, revendable: false },
      ],
    });
    const retours = await mouvements(`${DE_REF}&type=eq.Retour`);
    expect(retours.map((m) => `${m.quantite_g} ${m.source} ${m.reference}`)).toEqual(['50 Réception ZV48230']);
    expect(await lire('Jay', 'retour_attendu?select=commande&commande=eq.ZV48230')).toEqual([]);
    expect(await lire('Jay', 'retour_client?select=commande&commande=eq.ZV48230')).toHaveLength(1);
  });

  it('col 13 : après le Retour + 50, théorique 9 225, vendables 9 225, écart 0', async () => {
    const [theorique, , vendables, ecart] = await quatre(REF);
    expect([theorique, vendables, ecart]).toEqual([9225, 9225, 0]);
  });
});

describe('Corriger un Oui : les lignes inverses, jamais un DELETE', () => {
  let oui: number[] = [];
  let avant: Stock | null = null;
  let dernierAvant: Rangee | undefined;

  it('un nouveau Oui (small 10, trim 2) écrit trois lignes Scan', async () => {
    // The state Corriger goes back to: the bag scanned empty, its question not answered yet.
    await faire('LUMECAV', 'm_scan_vide', { p_sachet_id: sac(40) });
    avant = await stock(REF);
    [dernierAvant] = await lire('Lukasz', `reference?select=dernier_oui_seq,dernier_oui_le,dernier_oui_j0&ref_cbdoo=eq.${encodeURIComponent(REF)}`);
    await faire('LUMECAV', 'm_repondre_oui', { p_sachet_id: sac(40), p_small: 10, p_trim: 2 });
    const [f] = await lire<{ mouvements: number[] }>('Lukasz', `fin_de_sachet?select=mouvements&sachet_id=eq.${sac(40)}&reponse=eq.Oui`);
    oui = f?.mouvements ?? [];
    expect(oui).toHaveLength(3);
    const lignes = await mouvements(`n=in.(${oui.join(',')})`);
    expect(lignes.map((m) => m.type)).toEqual(['Fin de sachet', 'Small bud', 'Trim']);
  });

  it("m_corriger_dernier_oui écrit une ligne inverse par ligne du Oui, qui reste au registre", async () => {
    await faire('LUMECAV', 'm_corriger_dernier_oui', { p_sachet_id: sac(40) });
    const inverses = await mouvements(`inverse_de=in.(${oui.join(',')})`);
    const originaux = await mouvements(`n=in.(${oui.join(',')})`);
    expect(inverses).toHaveLength(3);
    expect(originaux).toHaveLength(3);
    for (const inv of inverses) {
      const o = originaux.find((x) => x.n === inv.inverse_de);
      expect(inv.quantite_g).toBe(-(o?.quantite_g ?? 0));
      expect([inv.type, inv.forme]).toEqual([o?.type, o?.forme]);
    }
  });

  it('après la correction, les chiffres et le dernier Oui sont ceux d’avant la réponse (sachet vide, question posée)', async () => {
    const apres = await stock(REF);
    const figures = (s: Stock | null) => [s?.theorique_g, s?.physique_g, s?.vendables_g, s?.ecart_g, s?.small_bud_g, s?.trim_g];
    expect(figures(apres)).toEqual(figures(avant));
    // 36 bags left, the empty one waits for its answer: its 250 g show as écart until then.
    expect(figures(apres)).toEqual([9225, 9000, 8975, 250, 20, 5]);
    const [dernier] = await lire('Lukasz', `reference?select=dernier_oui_seq,dernier_oui_le,dernier_oui_j0&ref_cbdoo=eq.${encodeURIComponent(REF)}`);
    expect(dernier).toEqual(dernierAvant);
  });
});

/* ===========================================================================================
   5. The other rules.
   =========================================================================================== */

describe('les autres règles du registre', () => {
  it("n_sav refuse l'Annulation d'une commande jamais exportée, et n'écrit rien", async () => {
    const avant = (await mouvements(DE_REF)).length;
    const r = await rpc('service', 'n_sav', { p_type: 'Annulation vente', p_ref: REF, p_grammes: 10, p_reference: 'ZV99999' });
    expect(r.code).toBe('55000');
    expect(await mouvements(DE_REF)).toHaveLength(avant);
  });

  it("n_sav refuse un type hors des cinq (l'ancien 'perte' de la v2-58)", async () => {
    const r = await rpc('service', 'n_sav', { p_type: 'perte', p_ref: REF, p_grammes: 10, p_reference: 'ZV1' });
    expect(r.code).toBe('22023');
  });

  it("un ID produit WooCommerce inconnu : la ligne attend 'en attente', sans ligne de registre", async () => {
    expect(await faire('service', 'vente_export', { p_commande: 'ZV48300', p_lignes: [{ id_woo: 'ZV-INCONNU', variation_g: 10, quantite: 3 }] }))
      .toEqual({ ecrites: 0, en_attente: 1, deja: 0 });
    const [v] = await lire<{ statut: string; ref_cbdoo: string | null }>('Karol', 'vente_exportee?select=statut,ref_cbdoo&commande=eq.ZV48300');
    expect(v).toEqual({ statut: 'en attente', ref_cbdoo: null });
    expect(await mouvements('reference=eq.ZV48300')).toEqual([]);
  });

  it("l_id_woo (Karol) colle l'ID sur la variété et écrit la ligne qui attendait : Vente − 30 g", async () => {
    expect(await faire('Karol', 'l_id_woo', { p_ref: REF2, p_id_woo: 'ZV-INCONNU' })).toBe(1);
    const lignes = await mouvements('reference=eq.ZV48300');
    expect(lignes.map((m) => `${m.type} ${m.quantite_g}`)).toEqual(['Vente -30']);
    const [v] = await lire<{ statut: string; ref_cbdoo: string | null }>('Karol', 'vente_exportee?select=statut,ref_cbdoo&commande=eq.ZV48300');
    expect(v).toEqual({ statut: 'écrite', ref_cbdoo: REF2 });
  });

  it('n_ajouter_mouvement (Karol) écrit une ligne Inventaire, source Inventaire, avec son commentaire', async () => {
    const n = await faire<number>('Karol', 'n_ajouter_mouvement', {
      p_ref: REF, p_forme: 'big bud', p_grammes: -250, p_commentaire: 'sachet manquant au box',
    });
    const [m] = await mouvements(`n=eq.${n}`);
    expect(`${m?.type} ${m?.source} ${m?.quantite_g} ${m?.auteur}`).toBe('Inventaire Inventaire -250 Karol');
  });

  it("n_ajouter_mouvement refuse une ligne sans commentaire, et n'écrit rien", async () => {
    const avant = (await mouvements(DE_REF)).length;
    const r = await rpc('Karol', 'n_ajouter_mouvement', { p_ref: REF, p_forme: 'big bud', p_grammes: 10, p_commentaire: '  ' });
    expect(r.code).toBe('22023');
    expect(await mouvements(DE_REF)).toHaveLength(avant);
  });

  it("n_ajouter_mouvement n'accepte plus de type : l'ancienne signature (p_type) n'existe plus", async () => {
    const r = await rpc('Karol', 'n_ajouter_mouvement', { p_ref: REF, p_type: 'perte', p_grammes: 10, p_commentaire: 'x' });
    expect(r.code).toBe('PGRST202');
  });

  it('vente_webhook et l_vente_annuler (v2-58) ont disparu', async () => {
    expect((await rpc('service', 'vente_webhook', {
      p_num_site: 'ZV1', p_ref_cbdoo: REF, p_grammes: 1, p_id_woo: null, p_option_vente: null, p_box_produit_id: null,
    })).code).toBe('PGRST202');
    expect((await rpc('Karol', 'l_vente_annuler', { p_vente_id: '00000000-0000-4000-8000-000000000000' })).code).toBe('PGRST202');
  });
});

/* ===========================================================================================
   6. Wave 13.4 (migration 0728): what the screens rely on.
   =========================================================================================== */

describe('0728 : ce que les écrans attendent de la base', () => {
  it("m_scan_local répond « Étiquette inconnue » pour une étiquette inconnue, sans exception", async () => {
    expect(await faire('LUMECAV', 'm_scan_local', { p_sachet_id: 'ZV-INCONNUE-999' })).toEqual({ refus: true, message: 'Étiquette inconnue' });
  });

  it("m_scan_vide répond « Étiquette inconnue » pour une étiquette inconnue, sans exception", async () => {
    expect(await faire('LUMECAV', 'm_scan_vide', { p_sachet_id: 'ZV-INCONNUE-999' })).toEqual({ refus: true, message: 'Étiquette inconnue' });
  });

  it('n_ajouter_mouvement refuse une forme que le produit ne peut pas avoir (big bud sur un TRIM)', async () => {
    const r = await rpc('Karol', 'n_ajouter_mouvement', { p_ref: REF_TRIM, p_forme: 'big bud', p_grammes: 10, p_commentaire: 'forme' });
    expect(r.code).toBe('22023');
    expect(r.message).toContain('Forme big bud impossible pour TRIM ZZ VITEST');
  });

  it('n_sav refuse une forme que le produit ne peut pas avoir (small bud sur un TRIM)', async () => {
    const r = await rpc('service', 'n_sav', { p_type: 'Cadeau', p_ref: REF_TRIM, p_grammes: 5, p_reference: 'ZV48290', p_forme: 'small bud' });
    expect(r.code).toBe('22023');
  });

  it("f_retour_client refuse une forme que le produit ne peut pas avoir (big bud sur un SMALL BUD), et n'écrit rien", async () => {
    const r = await rpc('LUMECAV', 'f_retour_client', {
      p_commande: 'ZV48291', p_lignes: [{ ref_cbdoo: REF_SB, grammes: 5, revendable: true, forme: 'big bud' }],
    });
    expect(r.code).toBe('22023');
    expect(await mouvements('reference=eq.ZV48291')).toEqual([]);
  });

  it('une forme permise passe : trim sur un SMALL BUD (n_sav, Cadeau)', async () => {
    const n = await faire<number>('service', 'n_sav', { p_type: 'Cadeau', p_ref: REF_SB, p_grammes: 5, p_reference: 'ZV48292', p_forme: 'trim' });
    const [m] = await mouvements(`n=eq.${n}`);
    expect(`${m?.type} ${m?.forme} ${m?.quantite_g}`).toBe('Cadeau trim -5');
  });

  it("f_retour_client refuse une Réf. CBDOO inconnue et ne crée pas de variété fantôme", async () => {
    const inconnue = 'ZZ VITEST INCONNUE';
    const r = await rpc('LUMECAV', 'f_retour_client', {
      p_commande: 'ZV48293', p_lignes: [{ ref_cbdoo: inconnue, grammes: 5, revendable: true }],
    });
    expect(r.code).toBe('22023');
    expect(await lire('Lukasz', `reference?select=ref_cbdoo&ref_cbdoo=eq.${encodeURIComponent(inconnue)}`)).toEqual([]);
  });

  it('n_sav avec le même ticket deux fois : le même N° mouvement, une ligne, une instruction', async () => {
    const args = { p_type: 'Cadeau', p_ref: REF, p_grammes: 5, p_reference: 'ZV48294', p_ticket: 'ZV-TICKET-1' };
    const n1 = await faire<number>('service', 'n_sav', args);
    const n2 = await faire<number>('service', 'n_sav', args);
    expect(n2).toBe(n1);
    expect(await mouvements('reference=eq.ZV48294')).toHaveLength(1);
    expect(await lire('Karol', 'instruction_expedition?select=id&commande=eq.ZV48294')).toHaveLength(1);
  });

  it('vente_export avec deux variations du même produit écrit les deux lignes', async () => {
    expect(await faire('service', 'vente_export', {
      p_commande: 'ZV48295',
      p_lignes: [{ id_woo: ID_WOO, variation_g: 10, quantite: 1 }, { id_woo: ID_WOO, variation_g: 20, quantite: 1 }],
    })).toEqual({ ecrites: 2, en_attente: 0, deja: 0 });
    expect((await mouvements('reference=eq.ZV48295')).map((m) => m.quantite_g)).toEqual([-10, -20]);
  });
});

describe('0728 : le Box produit, son ID et la rupture', () => {
  let box = '';

  it('Karol crée un Box produit qui contient la variété ZZ VITEST RUPTURE', async () => {
    box = await faire<string>('Karol', 'p_creer_box', { p_id_woo: 'ZV-BOX1', p_nom: 'ZZ VITEST Box' });
    await faire('Karol', 'p_composition', { p_box_id: box, p_lignes: [{ ref_cbdoo: REF_RUPTURE, grammes: 10 }] });
    const [b] = await lire<{ id_woo: string }>('Karol', `box_produit?select=id_woo&id=eq.${box}`);
    expect(b?.id_woo).toBe('ZV-BOX1');
  });

  it("p_box_id_woo refuse un ID qu'une variété porte déjà (23505)", async () => {
    expect((await rpc('Karol', 'p_box_id_woo', { p_box_id: box, p_id_woo: ID_WOO })).code).toBe('23505');
  });

  it("p_box_id_woo pose le nouvel ID produit WooCommerce, et Retour remet l'ancien", async () => {
    await faire('Karol', 'p_box_id_woo', { p_box_id: box, p_id_woo: 'ZV-BOX2' });
    const [apres] = await lire<{ id_woo: string }>('Karol', `box_produit?select=id_woo&id=eq.${box}`);
    expect(apres?.id_woo).toBe('ZV-BOX2');
    await faire('Karol', 'retour');
    const [retour] = await lire<{ id_woo: string }>('Karol', `box_produit?select=id_woo&id=eq.${box}`);
    expect(retour?.id_woo).toBe('ZV-BOX1');
  });

  it('la rupture de la variété donne une tâche box_alerte à Karol et à Lukasz, vers le Box produit (P)', async () => {
    // Its only bag is empty: the first ledger row on the variety puts it in rupture (step 114).
    await faire('Karol', 'n_ajouter_mouvement', { p_ref: REF_RUPTURE, p_forme: 'big bud', p_grammes: 100, p_commentaire: 'test rupture' });
    const taches = await lire<{ pour: string; titre: string; lien: unknown }>(
      'Lukasz',
      `tache?select=pour,titre,lien&type=eq.box_alerte&ref=eq.${box}&ouverte=is.true&order=pour`,
    );
    expect(taches.map((t) => t.pour).sort()).toEqual(['Karol', 'Lukasz']);
    expect(taches.every((t) => t.titre === `ZZ VITEST Box contient ${REF_RUPTURE}, en rupture : retirer le Box du site ou changer sa composition`)).toBe(true);
    expect(taches.every((t) => JSON.stringify(t.lien) === JSON.stringify({ screen: 'P' }))).toBe(true);
  });
});
