/**
 * 0731: weekly retention of the two technical histories (docs/gaps.md P3-5). Slack outbox
 * rows delivered or given up more than 90 days ago and Retour undo rows older than 6 months
 * go; a pending message, the Journal and the tasks never do.
 *
 * Same harness as tests/horloge.test.ts: each case runs as postgres with no session (which is
 * how pg_cron runs the job) inside a transaction that is rolled back, with backdated rows.
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const KAROL = '22222222-2222-4222-8222-222222222222';
const JAY = '55555555-5555-4555-8555-555555555555';

const ESSAI = `
create function pg_temp.essai(p_uid text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  if p_uid = 'postgres' then
    null;
  elsif p_uid in ('anon', 'service_role') then
    perform set_config('request.jwt.claims', json_build_object('role', p_uid)::text, true);
    perform set_config('role', p_uid, true);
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

function sql(corps: string): string[] {
  const sortie = execFileSync(
    'docker',
    ['exec', '-i', 'supabase_db_Lumecav', 'psql', '-U', 'postgres', '-tA', '-q', '-v', 'ON_ERROR_STOP=1'],
    { input: `begin;\n${ESSAI}\n${corps}\nrollback;\n`, encoding: 'utf8' },
  );
  return sortie
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('R:'))
    .map((s) => s.slice(2));
}

function essai(cle: string, uid: string, requete: string): string {
  return `select 'R:${cle}=' || coalesce(pg_temp.essai('${uid}', $q$${requete}$q$), '<null>');`;
}

function valeur(lignes: string[], cle: string): string | undefined {
  return lignes.find((l) => l.startsWith(cle + '='))?.slice(cle.length + 1);
}

const PG_CRON = sql(`select 'R:' || count(*) from pg_extension where extname = 'pg_cron';`)[0] === '1';

const uuid = (n: number) => `a7310000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/**
 * Six outbox rows, `jours` days old: 1 sent long ago, 2 abandoned long ago, 3 pending long
 * ago, 4 sent recently, 5 abandoned recently, 6 pending recently.
 */
const NOTIFS = `
insert into public.notification (id, col, canal, titre, created_at, sent_at, abandonne_le) values
  ('${uuid(1)}', '1', '#stock', 'vieux envoyé',    now() - interval '200 days', now() - interval '120 days', null),
  ('${uuid(2)}', '2', '#stock', 'vieux abandonné', now() - interval '200 days', null, now() - interval '95 days'),
  ('${uuid(3)}', '3', '#stock', 'vieux en attente', now() - interval '400 days', null, null),
  ('${uuid(4)}', '4', '#stock', 'récent envoyé',   now() - interval '100 days', now() - interval '80 days', null),
  ('${uuid(5)}', '5', '#stock', 'récent abandonné', now() - interval '100 days', null, now() - interval '10 days'),
  ('${uuid(6)}', '6', '#stock', 'récent en attente', now(), null, null);`;
const RESTANTS = (cle: string) => `
select 'R:${cle}=' || coalesce(string_agg(col, ',' order by col), '') from public.notification
 where id::text like 'a7310000-%';`;

/** Jay: only old undo rows. Karol: one old and one recent. */
const ACTIONS = `
delete from public.action_log where acteur in ('${JAY}', '${KAROL}');
insert into public.action_log (acteur, acteur_role, action, scope_type, scope_id, created_at) values
  ('${JAY}',   'Jay',   'o_vieux_1', 'commande', 'ZZ-0731', now() - interval '200 days'),
  ('${JAY}',   'Jay',   'o_vieux_2', 'commande', 'ZZ-0731', now() - interval '190 days'),
  ('${KAROL}', 'Karol', 'o_vieux_3', 'commande', 'ZZ-0731', now() - interval '181 days'),
  ('${KAROL}', 'Karol', 'o_recent',  'commande', 'ZZ-0731', now() - interval '179 days');`;
const ACTIONS_RESTANTES = (cle: string) => `
select 'R:${cle}=' || coalesce(string_agg(action, ',' order by action), '') from public.action_log
 where acteur in ('${JAY}', '${KAROL}');`;

/** What the purge must find, counted over the whole tables before it runs. */
const ATTENDU = `
select 'R:attendu=' || (select count(*) from public.notification
                          where sent_at < now() - interval '90 days'
                             or (sent_at is null and abandonne_le < now() - interval '90 days'))
  || '|' || (select count(*) from public.action_log where created_at < now() - interval '180 days');`;
const COMPTES = (cle: string) => `
select 'R:${cle}=' || (select count(*) from public.journal) || '|' || (select count(*) from public.tache)
  || '|' || (select md5(coalesce(string_agg(to_jsonb(t)::text, '' order by id), '')) from public.tache t);`;
const DERNIER_JOURNAL = `
select 'R:journal=' || qui || '|' || objet || '|' || quoi || '|' || nouvelle || '|' || coalesce(col, '')
  || '|' || (cmd_id is null and reception_id is null and ligne_id is null)
  from public.journal order by id desc limit 1;`;

describe('0731 purge des historiques techniques', () => {
  it('supprime les messages Slack envoyés ou abandonnés il y a plus de 90 jours, jamais un message en attente', () => {
    const r = sql(`${NOTIFS}
      select app.purger_historique();
      ${RESTANTS('restants')}`);
    expect(valeur(r, 'restants')).toBe('3,4,5,6');
  });

  it("supprime les actions Retour de plus de 6 mois ; Retour dit alors « Rien à annuler » à qui n'avait que celles-là", () => {
    const r = sql(`${ACTIONS}
      ${essai('jay_avant', JAY, `select public.retour_etat() ->> 'label'`)}
      select app.purger_historique();
      ${ACTIONS_RESTANTES('restantes')}
      ${essai('jay', JAY, `select public.retour_etat() ->> 'raison'`)}
      ${essai('karol', KAROL, `select public.retour_etat() ->> 'label'`)}`);
    expect(valeur(r, 'jay_avant')).toBe('Retour : vieux 2');
    expect(valeur(r, 'restantes')).toBe('o_recent');
    expect(valeur(r, 'jay')).toBe('Rien à annuler');
    expect(valeur(r, 'karol')).toBe('Retour : recent');
  });

  it('écrit une ligne de Journal Automatique quand elle supprime, sans toucher au Journal ni aux tâches', () => {
    const r = sql(`${NOTIFS} ${ACTIONS}
      insert into public.journal (qui, quand, objet, quoi, created_at)
      values ('Lukasz', '2025-01-01', 'ZZ-0731', 'très vieux', now() - interval '600 days');
      ${ATTENDU}
      ${COMPTES('avant')}
      select 'R:retour=' || app.purger_historique()::text;
      ${COMPTES('apres')}
      ${DERNIER_JOURNAL}
      select 'R:vieux_journal=' || count(*) from public.journal where objet = 'ZZ-0731';`);
    const [notifs, actions] = (valeur(r, 'attendu') ?? '').split('|');
    expect(Number(notifs)).toBeGreaterThanOrEqual(2);
    expect(Number(actions)).toBeGreaterThanOrEqual(3);
    expect(valeur(r, 'retour')).toBe(`{"notifications": ${notifs}, "actions_retour": ${actions}}`);
    const [jAvant, tAvant, hAvant] = (valeur(r, 'avant') ?? '').split('|');
    const [jApres, tApres, hApres] = (valeur(r, 'apres') ?? '').split('|');
    expect(Number(jApres)).toBe(Number(jAvant) + 1);
    expect([tApres, hApres]).toEqual([tAvant, hAvant]);
    expect(valeur(r, 'journal')).toBe(
      `Automatique|Historique technique|Purge|${notifs} messages Slack, ${actions} actions Retour||true`,
    );
    expect(valeur(r, 'vieux_journal')).toBe('1');
  });

  it("rien à supprimer : aucune ligne de Journal", () => {
    const r = sql(`select app.purger_historique();
      ${COMPTES('avant')}
      select 'R:retour=' || app.purger_historique()::text;
      ${COMPTES('apres')}`);
    expect(valeur(r, 'retour')).toBe('{"notifications": 0, "actions_retour": 0}');
    expect(valeur(r, 'apres')).toBe(valeur(r, 'avant'));
  });

  it('refuse une conservation de moins de 7 jours et ne supprime rien', () => {
    const r = sql(`${NOTIFS}
      ${essai('zero', 'postgres', 'select app.purger_historique(0, 180)::text')}
      ${essai('null', 'postgres', 'select app.purger_historique(90, null)::text')}
      ${RESTANTS('restants')}`);
    expect(valeur(r, 'zero')).toMatch(/^ERR:22023:purger_historique : au moins 7 jours/);
    expect(valeur(r, 'null')).toMatch(/^ERR:22023:/);
    expect(valeur(r, 'restants')).toBe('1,2,3,4,5,6');
  });
});

describe('0731 droits et planification', () => {
  it("ni anon ni authenticated ne l'exécutent ; service_role oui", () => {
    const r = sql(`
      select 'R:acl=' || r || '=' || has_function_privilege(r, 'app.purger_historique(integer,integer)', 'execute')
        from unnest(array['anon', 'authenticated', 'service_role']) r;
      ${essai('jay', JAY, 'select app.purger_historique()::text')}
      ${essai('anon', 'anon', 'select app.purger_historique()::text')}`);
    expect(r.filter((l) => l.startsWith('acl='))).toEqual([
      'acl=anon=false',
      'acl=authenticated=false',
      'acl=service_role=true',
    ]);
    expect(valeur(r, 'jay')).toMatch(/^ERR:42501:/);
    expect(valeur(r, 'anon')).toMatch(/^ERR:42501:/);
  });

  it('a un search_path fixé et reste security definer (FORCE RLS sur les deux tables)', () => {
    const r = sql(`
      select 'R:def=' || prosecdef || '|' || pg_get_userbyid(proowner) || '|'
        || exists (select 1 from unnest(coalesce(proconfig, '{}')) c where c like 'search_path=%')
        from pg_proc where oid = 'app.purger_historique(integer,integer)'::regprocedure;`);
    expect(valeur(r, 'def')).toBe('true|postgres|true');
  });

  it.skipIf(!PG_CRON)('son propre job pg_cron, le dimanche 04:30 UTC, sans toucher aux jobs quotidiens', () => {
    const r = sql(`
      select 'R:' || jobname || '|' || schedule || '|' || command || '|' || active from cron.job
       where jobname in ('lumecav_jobs_quotidiens', 'lumecav_purge_historique') order by jobname;`);
    expect(r).toEqual([
      'lumecav_jobs_quotidiens|0 4 * * *|select app.jobs_quotidiens();|true',
      'lumecav_purge_historique|30 4 * * 0|select app.purger_historique();|true',
    ]);
  });

  it.skipIf(!PG_CRON)('la commande planifiée fait la même chose', () => {
    const r = sql(`${NOTIFS}
      do $d$ begin execute (select command from cron.job where jobname = 'lumecav_purge_historique'); end $d$;
      ${RESTANTS('restants')}`);
    expect(valeur(r, 'restants')).toBe('3,4,5,6');
  });
});
