/**
 * tests/simulations-fermees.test.ts
 *
 * 0724: the RPCs behind the simulation buttons refuse a signed-in person on the real clock,
 * let the service key through (the future real webhooks), and behave as before on the
 * simulated clock. Report: docs/wave12/simulations.md.
 *
 * Stock pipeline v10 (0726) replaced the three v2-58 RPCs: vente_webhook became vente_export
 * (the LU-13 order export, "Vente site"), l_vente_annuler is gone ("Annulée sur le site" is now
 * an Annulation vente that Jay's CRM SAV writes through n_sav), n_sav took a new signature, and
 * n_annoncer_retour ("Annoncer un retour client") joined them. Same guard, same cases, on the
 * v10 calls.
 *
 * Two halves.
 *
 * 1. Through psql, each case in a transaction that is rolled back, exactly like
 *    tests/horloge.test.ts: the clock is switched inside the transaction, pg_temp.essai runs
 *    one statement as a given caller (request.jwt.claims and role, which is what PostgREST
 *    sets) and the row counts show what was or was not written. Nothing survives the case.
 *
 * 2. Through the API (LUMECAV_API, default http://127.0.0.1:54321), because the service key
 *    exemption depends on the claims PostgREST really sets. The calls are probes that write
 *    nothing even without the guard (an option_vente the check constraint rejects, a missing
 *    Réf. CBDOO, an unknown sale), so a red run leaves no row either. The simulated-clock
 *    case always runs.
 *
 *    The real-clock API case is OPT-IN: it runs only with LUMECAV_TEST_HORLOGE_COMMIT=1 and
 *    is skipped otherwise. The API opens its own connections, so that case has to COMMIT
 *    app.horloge.reel = true on the shared local database for a few seconds (back in a
 *    finally, and again in afterAll). Any other DB-backed test running against the same stack
 *    in that window (another agent, another terminal) sees the real Paris date: jour_suivant
 *    is refused, vente_export / n_sav / n_annoncer_retour refuse Lukasz and Karol. So set the
 *    flag only when nothing else is running against the stack. If the run is killed in that
 *    window, neither the finally nor afterAll runs: put the clock back by hand with
 *    `update app.horloge set reel = false;`. Without the flag, the psql half above still
 *    covers the real clock, with request.jwt.claims set the way PostgREST 12 sets it.
 *
 * afterAll checks the local database is left as found: clock simulated, and the same row
 * counts in commande, ligne, reception, sachet, mouvement, vente, journal and action_log.
 */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// @types/node is not installed (tests/node-shim.d.ts), hence the typed read of process.env.
const API = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.LUMECAV_API ?? 'http://127.0.0.1:54321';
/** Opt-in for the one case that commits the real clock on the shared database (see header). */
const HORLOGE_COMMIT =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.LUMECAV_TEST_HORLOGE_COMMIT === '1';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

/** Lukasz may modify L and N in the seeded matrix, so only the clock can refuse him. */
const LUKASZ = '11111111-1111-4111-8111-111111111111';
const REFUS = 'ERR:42501:Simulation désactivée en production';

/* ---------- psql, rolled back ---------- */

const ESSAI = `
create function pg_temp.essai(p_uid text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  if p_uid = 'postgres' then
    null;
  elsif p_uid = 'service' then
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    perform set_config('role', 'service_role', true);
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
    perform set_config('role', 'authenticated', true);
  end if;
  begin
    execute p_sql into v;
  exception when others then
    v := 'ERR:' || sqlstate || ':' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;`;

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

/** Runs `corps` as postgres in a rolled-back transaction. */
function sql(corps: string): string[] {
  return psql(`begin;\n${ESSAI}\n${corps}\nrollback;\n`);
}

function essai(cle: string, uid: string, requete: string): string {
  return `select 'R:${cle}=' || coalesce(pg_temp.essai('${uid}', $q$${requete}$q$), '<null>');`;
}

function valeur(lignes: string[], cle: string): string | undefined {
  return lignes.find((l) => l.startsWith(cle + '='))?.slice(cle.length + 1);
}

const REELLE = 'update app.horloge set reel = true;';

/** Everything the simulations can write: exported lines, cancellations, ledger rows, Journal,
 *  action_log, the grams left in the bags, announced returns and CRM Expédition instructions. */
const COMPTES = (cle: string) => `
select 'R:${cle}=' || (select count(*) from public.vente_exportee)
  || '|' || (select count(*) from public.mouvement where type = 'Annulation vente')
  || '|' || (select count(*) from public.mouvement)
  || '|' || (select count(*) from public.journal)
  || '|' || (select count(*) from public.action_log)
  || '|' || (select coalesce(sum(poids_g), 0) from public.sachet)
  || '|' || (select count(*) from public.retour_attendu)
  || '|' || (select count(*) from public.instruction_expedition);`;

/** The four calls, with real arguments, exactly as the buttons send them: export an order of
 *  ZKITTLEZ (ID produit WooCommerce 5103), cancel it, a gift, announce a return. */
function lesQuatre(qui: string): string {
  return `
    ${essai('vente', qui, `select public.vente_export('SIM-0724', '[{"id_woo":"5103","variation_g":10,"quantite":1}]')::text`)}
    ${essai('annuler', qui, `select public.n_sav('Annulation vente', 'ZKITTLEZ', 10, 'SIM-0724')::text`)}
    ${essai('sav', qui, `select public.n_sav('Cadeau', 'ZKITTLEZ', 1, 'SIM-0724')::text`)}
    ${essai('retour', qui, `select public.n_annoncer_retour('SIM-0724')::text`)}`;
}

describe('0724 horloge simulée (psql, annulé)', () => {
  it('les quatre simulations écrivent encore, pour Lukasz', () => {
    const r = sql(`${COMPTES('avant')} ${lesQuatre(LUKASZ)} ${COMPTES('apres')}
      select 'R:log=' || count(*) from public.action_log
       where acteur = '${LUKASZ}' and action in ('vente_export', 'n_sav', 'n_annoncer_retour');`);
    expect(valeur(r, 'vente')).toBe('{"deja": 0, "ecrites": 1, "en_attente": 0}');
    expect(valeur(r, 'annuler')).toMatch(/^\d+$/);
    expect(valeur(r, 'sav')).toMatch(/^\d+$/);
    expect(valeur(r, 'retour')).toBe('');
    const [exportees, annulations, mouvements, journal, , grammes, retours, instructions] = (valeur(r, 'avant') ?? '')
      .split('|')
      .map(Number);
    const apres = (valeur(r, 'apres') ?? '').split('|').map(Number);
    expect(apres[0]).toBe((exportees ?? 0) + 1);
    expect(apres[1]).toBe((annulations ?? 0) + 1);
    // Vente, Annulation vente, Cadeau: three ledger rows, and the bags do not move.
    expect(apres[2]).toBe((mouvements ?? 0) + 3);
    expect(apres[3]).toBeGreaterThanOrEqual((journal ?? 0) + 4);
    expect(apres[5]).toBe(grammes);
    expect(apres[6]).toBe((retours ?? 0) + 1);
    expect(apres[7]).toBe((instructions ?? 0) + 2);
    expect(valeur(r, 'log')).toBe('4');
  });
});

describe('0724 horloge réelle (psql, annulé)', () => {
  it("les quatre simulations sont refusées pour Lukasz et n'écrivent rien", () => {
    const r = sql(`${REELLE} ${COMPTES('avant')} ${lesQuatre(LUKASZ)} ${COMPTES('apres')}`);
    expect(valeur(r, 'vente')).toBe(REFUS);
    expect(valeur(r, 'annuler')).toBe(REFUS);
    expect(valeur(r, 'sav')).toBe(REFUS);
    expect(valeur(r, 'retour')).toBe(REFUS);
    expect(valeur(r, 'apres')).toBe(valeur(r, 'avant'));
  });

  it('la clé service passe la garde (le vrai webhook), un appel sans JWT non', () => {
    const r = sql(`${REELLE}
      ${essai('garde_service', 'service', 'select app.refuser_simulation_en_production()::text')}
      ${essai('garde_sans_jwt', 'postgres', 'select app.refuser_simulation_en_production()::text')}
      ${lesQuatre('service')}`);
    expect(valeur(r, 'garde_service')).toBe('');
    expect(valeur(r, 'garde_sans_jwt')).toBe(REFUS);
    // Whatever the RPCs' own checks answer the service key today (docs/wave12/simulations.md),
    // it is never the simulation refusal.
    for (const cle of ['vente', 'annuler', 'sav', 'retour']) {
      expect(valeur(r, cle)).toBeDefined();
      expect(valeur(r, cle)).not.toContain('Simulation désactivée');
    }
  });

  // Lukasz reaches the guard only through the RPCs (no direct grant, see "droits"); on the
  // simulated clock the first case above already shows it lets him through.
  it("la garde ne refuse rien sur l'horloge simulée, même sans JWT", () => {
    const r = sql(`
      ${essai('service', 'service', 'select app.refuser_simulation_en_production()::text')}
      ${essai('sans_jwt', 'postgres', 'select app.refuser_simulation_en_production()::text')}`);
    expect(valeur(r, 'service')).toBe('');
    expect(valeur(r, 'sans_jwt')).toBe('');
  });
});

describe('0724 droits', () => {
  it('les trois RPC: authenticated et service_role, ni anon ni PUBLIC; la garde: personne côté client', () => {
    const r = sql(`
      select 'R:' || f || ':' || r || '=' || has_function_privilege(r, f, 'execute')
        from unnest(array['public.vente_export(text,jsonb)',
                          'public.n_sav(text,text,integer,text,text,text)',
                          'public.n_annoncer_retour(text)',
                          'app.refuser_simulation_en_production()']) f,
             unnest(array['anon', 'authenticated', 'service_role']) r
       order by 1;
      -- A null proacl is the default ACL, which grants PUBLIC execute: it counts as a grant.
      select 'R:public=' || sum(case when p.proacl is null then 1
                                     else (select count(*) from aclexplode(p.proacl) a where a.grantee = 0) end)
        from pg_proc p
       where p.oid in ('public.vente_export(text,jsonb)'::regprocedure,
                       'public.n_sav(text,text,integer,text,text,text)'::regprocedure,
                       'public.n_annoncer_retour(text)'::regprocedure,
                       'app.refuser_simulation_en_production()'::regprocedure);
      select 'R:definer=' || string_agg(p.proname || ':' || p.prosecdef || ':'
               || exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%'), ',' order by p.proname)
        from pg_proc p
       where p.oid in ('public.vente_export(text,jsonb)'::regprocedure,
                       'public.n_sav(text,text,integer,text,text,text)'::regprocedure,
                       'public.n_annoncer_retour(text)'::regprocedure,
                       'app.refuser_simulation_en_production()'::regprocedure);`);
    const acl = r.filter((l) => !l.startsWith('public=') && !l.startsWith('definer='));
    expect(acl).toEqual([
      'app.refuser_simulation_en_production():anon=false',
      'app.refuser_simulation_en_production():authenticated=false',
      'app.refuser_simulation_en_production():service_role=true',
      'public.n_annoncer_retour(text):anon=false',
      'public.n_annoncer_retour(text):authenticated=true',
      'public.n_annoncer_retour(text):service_role=true',
      'public.n_sav(text,text,integer,text,text,text):anon=false',
      'public.n_sav(text,text,integer,text,text,text):authenticated=true',
      'public.n_sav(text,text,integer,text,text,text):service_role=true',
      'public.vente_export(text,jsonb):anon=false',
      'public.vente_export(text,jsonb):authenticated=true',
      'public.vente_export(text,jsonb):service_role=true',
    ]);
    expect(valeur(r, 'public')).toBe('0');
    expect(valeur(r, 'definer')).toBe(
      'n_annoncer_retour:true:true,n_sav:true:true,refuser_simulation_en_production:true:true,vente_export:true:true',
    );
  });
});

/* ---------- API, committed switch ---------- */

const TABLES = [
  'commande', 'ligne', 'reception', 'sachet', 'mouvement', 'vente_exportee', 'retour_attendu', 'instruction_expedition',
  'journal', 'action_log',
];
const COMPTE_TABLES = `select 'R:' || ${TABLES.map((t) => `(select count(*) from public.${t})`).join(" || '|' || ")};`;

function horlogeReelle(reel: boolean): void {
  // Second lock behind the skipIf below: never commit the real clock without the opt-in.
  if (reel && !HORLOGE_COMMIT) throw new Error('Horloge réelle committée sans LUMECAV_TEST_HORLOGE_COMMIT=1');
  psql(`update app.horloge set reel = ${reel};\nselect 'R:' || reel from app.horloge;`);
}

function etatInitial(): { reel: string | undefined; comptes: string | undefined } {
  return { reel: psql(`select 'R:' || reel from app.horloge;`)[0], comptes: psql(COMPTE_TABLES)[0] };
}

let lukasz = '';
let depart: { reel: string | undefined; comptes: string | undefined } = { reel: undefined, comptes: undefined };

async function jeton(email: string): Promise<string> {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'lumecav' }),
  });
  if (!r.ok) throw new Error(`Connexion refusée pour ${email} (${r.status}). La pile Supabase locale est-elle démarrée ? (LUMECAV_API=${API})`);
  return ((await r.json()) as { access_token: string }).access_token;
}

/** One RPC call; returns "ok" or "<code>:<message>". */
async function rpc(tok: string, nom: string, args: Record<string, unknown>): Promise<string> {
  const r = await fetch(`${API}/rest/v1/rpc/${nom}`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (r.ok) return 'ok';
  const corps = (await r.json()) as { code?: string; message?: string };
  return `${corps.code ?? r.status}:${corps.message ?? ''}`;
}

/**
 * The three RPCs with arguments that fail inside the RPC, after the guard and before any
 * write: vente_export with a line that has no ID produit WooCommerce (22023), n_sav cancelling
 * an order never exported (55000), n_annoncer_retour with no order number (22023).
 */
async function sondes(tok: string): Promise<string[]> {
  return Promise.all([
    rpc(tok, 'vente_export', { p_commande: 'SIM-0724', p_lignes: [{ id_woo: null, variation_g: 1 }] }),
    rpc(tok, 'n_sav', { p_type: 'Annulation vente', p_ref: 'ZZ-SIM-0724', p_grammes: 1, p_reference: 'SIM-0724' }),
    rpc(tok, 'n_annoncer_retour', { p_commande: '' }),
  ]);
}

describe("0724 par l'API", () => {
  beforeAll(async () => {
    depart = etatInitial();
    if (depart.reel !== 'false') {
      throw new Error(`L'horloge locale doit être simulée au départ (app.horloge.reel = ${depart.reel}).`);
    }
    lukasz = await jeton('lukasz@lumecav.local');
  });

  afterAll(() => {
    // Only the opt-in case commits the clock; then, no matter what, it goes back to simulated.
    // Without the opt-in this hook writes nothing.
    if (HORLOGE_COMMIT) horlogeReelle(false);
    const fin = etatInitial();
    expect(fin.reel).toBe('false');
    expect(fin.comptes).toBe(depart.comptes);
  });

  it('horloge simulée : la garde laisse passer Lukasz, chaque RPC répond par son propre contrôle', async () => {
    expect(await sondes(lukasz)).toEqual([
      '22023:Ligne sans ID produit WooCommerce',
      "55000:Annulation refusée : la commande SIM-0724 n'a pas été exportée pour ZZ-SIM-0724",
      '22023:Numéro de commande obligatoire',
    ]);
  });

  it.skipIf(!HORLOGE_COMMIT)('horloge réelle : refus pour Lukasz, la clé service passe la garde', async () => {
    horlogeReelle(true);
    let personne: string[] = [];
    let service: string[] = [];
    try {
      [personne, service] = await Promise.all([sondes(lukasz), sondes(SERVICE)]);
    } finally {
      horlogeReelle(false);
    }
    expect(personne).toEqual([
      '42501:Simulation désactivée en production',
      '42501:Simulation désactivée en production',
      '42501:Simulation désactivée en production',
    ]);
    expect(service).toHaveLength(3);
    for (const s of service) expect(s).not.toContain('Simulation désactivée');
  });
});
