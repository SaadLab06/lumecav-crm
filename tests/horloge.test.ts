/**
 * 0720: the switchable business clock. app.horloge.reel false is the simulated date the seed
 * and every other test rely on; true is the Paris calendar date, used in production.
 *
 * Each case runs inside a transaction that is rolled back, through the local db container,
 * as tests/lecture-ocr.test.ts does, so the clock and the seed are left as they were.
 * pg_temp.essai runs one statement as a given caller (request.jwt.claims is what auth.uid()
 * and app.role() read; 'postgres' keeps the session role, as a deploy script does) and
 * returns its value, or 'ERR:<sqlstate>:<message>' instead of aborting the transaction, so a
 * refusal and the rows it did not write fit in one case.
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const JAY = '55555555-5555-4555-8555-555555555555';
const ANON = 'anon';

const ESSAI = `
create function pg_temp.essai(p_uid text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  if p_uid = 'postgres' then
    null;
  elsif p_uid = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    perform set_config('role', 'anon', true);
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

/**
 * Runs `corps` as postgres in a rolled-back transaction; returns every output line prefixed
 * `R:`. With `hote`, psql connects over TCP to that host without a password, as pg_cron does
 * for each job run (cron.host, cron.use_background_workers off), instead of the local socket.
 */
function sql(corps: string, hote?: string): string[] {
  const connexion = hote ? ['-h', hote, '-w'] : [];
  const sortie = execFileSync(
    'docker',
    ['exec', '-i', 'supabase_db_Lumecav', 'psql', ...connexion, '-U', 'postgres', '-tA', '-q', '-v', 'ON_ERROR_STOP=1'],
    { input: `begin;\n${ESSAI}\n${corps}\nrollback;\n`, encoding: 'utf8' },
  );
  return sortie
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('R:'))
    .map((s) => s.slice(2));
}

/** `select 'R:<cle>=' || pg_temp.essai(uid, requete)`, the requete cast to text. */
function essai(cle: string, uid: string, requete: string): string {
  return `select 'R:${cle}=' || coalesce(pg_temp.essai('${uid}', $q$${requete}$q$), '<null>');`;
}

/** The calendar date in Paris, as the database computes it for the current transaction. */
const PARIS = `select 'R:paris=' || (now() at time zone 'Europe/Paris')::date;`;
const REELLE = 'update app.horloge set reel = true;';

function valeur(lignes: string[], cle: string): string | undefined {
  return lignes.find((l) => l.startsWith(cle + '='))?.slice(cle.length + 1);
}

function parisJs(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
}

/*
 * A reference guaranteed to trip step 108 (À recommander) on either clock: one bag, already
 * empty (0729: a variety never bagged raises no alert), no stock left, and 3000 g sold on the simulated date and on the Paris date, so 100 g a day and zero days
 * left, well under the 14 day risk threshold, with a_recommander_le still empty.
 *
 * Stock pipeline v10 (0725): a sale is a Vente row of the append-only ledger, written by the
 * order export. The fixture writes it through app.ecrire_mouvement, the ledger's one writer.
 */
const REF = 'ZZ-HORLOGE-0720';
const FIXTURE = `
insert into public.reference (ref_cbdoo) values ('${REF}');
insert into public.sachet (id, ref_cbdoo, poids_g, lieu) values ('ZZ-HORLOGE-S1', '${REF}', 250, 'Vide');
select app.ecrire_mouvement(d, '${REF}', 'big bud', -3000, 'Vente', 'Site', 'ZZ-0720', 'Automatique')
  from unnest(array['2026-09-13'::date, (now() at time zone 'Europe/Paris')::date]) d;`;
const COMPTES = (cle: string) => `
select 'R:${cle}=' || (select count(*) from public.tache) || '|' || (select count(*) from public.notification)
  || '|' || (select count(*) from public.journal) || '|' || (select count(*) from public.action_log)
  || '|' || (select aujourd_hui from app.horloge);`;
const RECOMMANDER = (cle: string) => `
select 'R:${cle}=' || coalesce((select string_agg(pour || '@' || date, ',' order by pour) from public.tache
   where type = 'recommander' and ref = '${REF}'), '<aucune>')
  || '|' || coalesce((select a_recommander_le::text from public.reference where ref_cbdoo = '${REF}'), '<vide>')
  || '|' || (select count(*) from public.notification where col = '108' and array_to_string(lignes, ' ') like '%${REF}%');`;

const PG_CRON = sql(`select 'R:' || count(*) from pg_extension where extname = 'pg_cron';`)[0] === '1';

describe('0720 horloge simulée (par défaut)', () => {
  it('rend 2026-09-13 et horloge_reelle false', () => {
    const r = sql(`
      select 'R:reel=' || reel from app.horloge;
      ${essai('aujourd_hui', JAY, 'select public.aujourd_hui()::text')}
      ${essai('reelle', JAY, 'select public.horloge_reelle()::text')}`);
    expect(valeur(r, 'reel')).toBe('false');
    expect(valeur(r, 'aujourd_hui')).toBe('2026-09-13');
    expect(valeur(r, 'reelle')).toBe('false');
  });

  it('Jour suivant avance encore la date, pour un rôle sans droit particulier (Jay)', () => {
    const r = sql(`${COMPTES('avant')}
      ${essai('js', JAY, 'select public.jour_suivant()::text')}
      ${essai('aujourd_hui', JAY, 'select public.aujourd_hui()::text')}
      ${COMPTES('apres')}
      select 'R:log=' || count(*) from public.action_log where action = 'jour_suivant' and acteur = '${JAY}';
      select 'R:journal=' || count(*) from public.journal
       where objet = 'Horloge' and quoi = 'Jour suivant' and ancienne = '2026-09-13' and nouvelle = '2026-09-14';`);
    expect(valeur(r, 'js')).toBe('2026-09-14');
    expect(valeur(r, 'aujourd_hui')).toBe('2026-09-14');
    expect(valeur(r, 'apres')?.split('|')[4]).toBe('2026-09-14');
    expect(valeur(r, 'log')).toBe('1');
    expect(valeur(r, 'journal')).toBe('1');
  });

  it("jobs_quotidiens ne fait rien, alors que les mêmes jobs appelés à la main écrivent", () => {
    const r = sql(`${FIXTURE}
      ${COMPTES('avant')}
      select app.jobs_quotidiens();
      ${COMPTES('apres')}
      ${RECOMMANDER('quotidiens')}
      select app.job_a_recommander();
      ${RECOMMANDER('main')}`);
    expect(valeur(r, 'apres')).toBe(valeur(r, 'avant'));
    expect(valeur(r, 'quotidiens')).toBe('<aucune>|<vide>|0');
    // The fixture does trip the job: the no-op above is the clock gate, not an empty world.
    expect(valeur(r, 'main')).toBe('Lukasz@2026-09-13|2026-09-13|1');
  });
});

describe('0720 horloge réelle', () => {
  it('rend la date de Paris et horloge_reelle true, puis la date stockée une fois repassée en simulation', () => {
    const avant = parisJs();
    const r = sql(`${REELLE} ${PARIS}
      ${essai('aujourd_hui', JAY, 'select public.aujourd_hui()::text')}
      ${essai('reelle', JAY, 'select public.horloge_reelle()::text')}
      update app.horloge set reel = false;
      ${essai('retour', JAY, 'select public.aujourd_hui()::text')}`);
    const apres = parisJs();
    const paris = valeur(r, 'paris');
    expect(paris).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect([avant, apres]).toContain(paris);
    expect(valeur(r, 'aujourd_hui')).toBe(paris);
    expect(valeur(r, 'reelle')).toBe('true');
    expect(valeur(r, 'retour')).toBe('2026-09-13');
  });

  it("Jour suivant est refusé et n'écrit rien (ni action_log, ni journal, ni date)", () => {
    const r = sql(`${REELLE} ${COMPTES('avant')}
      ${essai('js', JAY, 'select public.jour_suivant()::text')}
      ${COMPTES('apres')}`);
    expect(valeur(r, 'js')).toBe('ERR:P0001:Horloge réelle : la date suit le calendrier, rien à avancer');
    expect(valeur(r, 'apres')).toBe(valeur(r, 'avant'));
    expect(valeur(r, 'apres')?.split('|')[4]).toBe('2026-09-13');
  });

  it('jobs_quotidiens tourne sans session (comme pg_cron) et date ses tâches du jour de Paris', () => {
    const r = sql(`${FIXTURE} ${REELLE} ${PARIS}
      select app.jobs_quotidiens();
      ${RECOMMANDER('quotidiens')}`);
    const paris = valeur(r, 'paris');
    expect(valeur(r, 'quotidiens')).toBe(`Lukasz@${paris}|${paris}|1`);
  });

  it.skipIf(!PG_CRON)('la commande planifiée dans pg_cron fait la même chose', () => {
    const r = sql(`${FIXTURE} ${REELLE} ${PARIS}
      do $d$ begin execute (select command from cron.job where jobname = 'lumecav_jobs_quotidiens'); end $d$;
      ${RECOMMANDER('cron')}`);
    const paris = valeur(r, 'paris');
    expect(valeur(r, 'cron')).toBe(`Lukasz@${paris}|${paris}|1`);
  });
});

describe('0720 droits et planification', () => {
  it("anon n'exécute ni horloge_reelle ni jobs_quotidiens, authenticated pas jobs_quotidiens", () => {
    const r = sql(`
      ${essai('anon_reelle', ANON, 'select public.horloge_reelle()::text')}
      ${essai('anon_jobs', ANON, 'select app.jobs_quotidiens()::text')}
      ${essai('jay_jobs', JAY, 'select app.jobs_quotidiens()::text')}
      select 'R:acl=' || r || ':' || f || '=' || has_function_privilege(r, f, 'execute')
        from unnest(array['anon', 'authenticated']) r,
             unnest(array['public.horloge_reelle()', 'app.jobs_quotidiens()', 'app.horloge_reelle_exige_cron()']) f;`);
    expect(valeur(r, 'anon_reelle')).toMatch(/^ERR:42501:/);
    expect(valeur(r, 'anon_jobs')).toMatch(/^ERR:42501:/);
    expect(valeur(r, 'jay_jobs')).toMatch(/^ERR:42501:/);
    expect(r.filter((l) => l.startsWith('acl='))).toEqual([
      'acl=anon:public.horloge_reelle()=false',
      'acl=anon:app.jobs_quotidiens()=false',
      'acl=anon:app.horloge_reelle_exige_cron()=false',
      'acl=authenticated:public.horloge_reelle()=true',
      'acl=authenticated:app.jobs_quotidiens()=false',
      'acl=authenticated:app.horloge_reelle_exige_cron()=false',
    ]);
  });

  it("aucune fonction de l'horloge ne lit la date de l'hôte, toutes ont un search_path fixé", () => {
    const r = sql(`
      select 'R:' || p.oid::regprocedure || '=' || (p.prosrc ilike '%current_date%')
        || '|' || exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
        from pg_proc p
       where p.oid in ('app.aujourd_hui()'::regprocedure, 'public.jour_suivant_impl()'::regprocedure,
                       'app.jobs_quotidiens()'::regprocedure, 'public.horloge_reelle()'::regprocedure,
                       'app.horloge_reelle_exige_cron()'::regprocedure)
       order by 1;`);
    expect(r).toHaveLength(5);
    for (const l of r) expect(l).toMatch(/=false\|true$/);
  });

  it.skipIf(!PG_CRON)('un seul job pg_cron, lumecav_jobs_quotidiens à 04:00 UTC, sans les noms de 0501', () => {
    const r = sql(`
      select 'R:' || jobname || '|' || schedule || '|' || command || '|' || active from cron.job
       where jobname in ('lumecav_jobs_quotidiens', 'stock_a_ramener', 'stock_a_recommander', 'stock_box_produit_touche')
       order by jobid;`);
    expect(r).toEqual(['lumecav_jobs_quotidiens|0 4 * * *|select app.jobs_quotidiens();|true']);
  });
});

describe('0720 horloge réelle subordonnée au job pg_cron', () => {
  const REFUS =
    'ERR:55000:Horloge réelle refusée : le job pg_cron lumecav_jobs_quotidiens (étapes 107, 108, 110) est absent ou inactif. Rejouer 0720 une fois pg_cron disponible.';
  const BASCULE = essai('bascule', 'postgres', 'update app.horloge set reel = true returning reel::text');

  it('refuse la bascule sans le job, et la date reste simulée', () => {
    const r = sql(`${PG_CRON ? "select cron.unschedule('lumecav_jobs_quotidiens');" : ''}
      ${BASCULE}
      select 'R:reel=' || reel from app.horloge;
      ${essai('aujourd_hui', JAY, 'select public.aujourd_hui()::text')}`);
    expect(valeur(r, 'bascule')).toBe(REFUS);
    expect(valeur(r, 'reel')).toBe('false');
    expect(valeur(r, 'aujourd_hui')).toBe('2026-09-13');
  });

  it.skipIf(!PG_CRON)('refuse la bascule quand le job est inactif', () => {
    const r = sql(`select cron.alter_job(jobid, active := false) from cron.job where jobname = 'lumecav_jobs_quotidiens';
      ${BASCULE}`);
    expect(valeur(r, 'bascule')).toBe(REFUS);
  });

  it.skipIf(!PG_CRON)('accepte la bascule avec le job, et le retour en simulation reste libre sans lui', () => {
    const r = sql(`${BASCULE}
      select cron.unschedule('lumecav_jobs_quotidiens');
      ${essai('retour', 'postgres', 'update app.horloge set reel = false returning reel::text')}`);
    expect(valeur(r, 'bascule')).toBe('true');
    expect(valeur(r, 'retour')).toBe('false');
  });
});

describe("0720 l'heure de Paris à côté de la date de Paris", () => {
  it("une session neuve est à l'heure de Paris, et aucun rôle ne la contredit", () => {
    const r = sql(`
      select 'R:tz=' || current_setting('TimeZone') || '|' || (select source from pg_settings where name = 'TimeZone');
      select 'R:roles=' || count(*) from pg_db_role_setting s, unnest(s.setconfig) c
       where s.setrole <> 0 and c ilike 'timezone=%';`);
    expect(valeur(r, 'tz')).toBe('Europe/Paris|database');
    expect(valeur(r, 'roles')).toBe('0');
  });

  it("la connexion que pg_cron ouvre pour un job (localhost, sans mot de passe) aussi", () => {
    const r = sql(`select 'R:tz=' || current_setting('TimeZone');`, 'localhost');
    expect(valeur(r, 'tz')).toBe('Europe/Paris');
  });

  it('jobs_quotidiens date et heure ses tâches du même instant de Paris', () => {
    const r = sql(`${FIXTURE} ${REELLE}
      select app.jobs_quotidiens();
      select 'R:ecart=' || round(abs(extract(epoch from (date + heure) - (clock_timestamp() at time zone 'Europe/Paris'))))
        from public.tache where type = 'recommander' and ref = '${REF}';`);
    expect(valeur(r, 'ecart')).toBeDefined();
    expect(Number(valeur(r, 'ecart'))).toBeLessThan(120);
  });

  it("Jour suivant (horloge simulée) note au journal l'heure de Paris, pour Jay", () => {
    const r = sql(`${essai('js', JAY, 'select public.jour_suivant()::text')}
      select 'R:ecart=' || round(extract(epoch from heure - (clock_timestamp() at time zone 'Europe/Paris')::time))
        from public.journal where objet = 'Horloge' and quoi = 'Jour suivant' and nouvelle = '2026-09-14';`);
    expect(valeur(r, 'js')).toBe('2026-09-14');
    const ecart = Math.abs(Number(valeur(r, 'ecart')));
    // Two times of day on either side of midnight are close too.
    expect(Math.min(ecart, 86400 - ecart)).toBeLessThan(120);
  });
});
