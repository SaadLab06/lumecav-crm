-- 0720_horloge_reelle.sql
-- A switchable business clock: the simulated date stays for local work and tests, the real
-- calendar date is used in production. Owner decision 2026-09-25: the VPS runs on the real
-- date; "Jour suivant" stays open to every signed-in role (audit H-3 accepted), but it may
-- no longer move the date away from the calendar.
--
-- 1. app.horloge.reel. False (the simulated date, 2026-09-13 in the seed) is the default,
--    so a clean reset, the seed and every test keep their fixed date. Production flips it
--    once, through deploy/mise-en-service.sh (which also purges the demo data); a flip by
--    hand before that script makes it refuse to run.
-- 2. app.aujourd_hui() reads the Paris calendar date when reel. Every business date in the
--    app goes through it (0010), so nothing else changes.
-- 3. jour_suivant() is refused on the real clock and writes nothing.
-- 4. app.jobs_quotidiens(): the three daily jobs of 0501 (steps 107, 108, 110), run only on
--    the real clock. On the simulated clock jour_suivant() already runs them.
-- 5. pg_cron runs app.jobs_quotidiens() every day. 0501 scheduled the jobs only if pg_cron
--    already existed, and it never did, so they never ran outside jour_suivant().
-- 6. public.horloge_reelle(), so the client can hide the "Jour suivant (dev)" button.
-- 7. The real clock is refused while that pg_cron job is missing or inactive: once reel,
--    pg_cron is the only thing that runs steps 107, 108 and 110.
-- 8. The database TimeZone is Europe/Paris, so every heure written next to a Paris date is
--    a Paris time of day too.
--
-- No function body may contain the host date keyword 0707 scans prosrc for: the real
-- branch reads now() at time zone 'Europe/Paris' instead, so the date never depends on the
-- session TimeZone (section 8 sets it, but a role or a client may override it).
--
-- Idempotent: replayed on every clean reset and re-applied by psql. `create or replace`
-- keeps existing grants and owners. Never an em dash.

/* ---------- 1. the switch ---------- */

alter table app.horloge add column if not exists reel boolean not null default false;

comment on column app.horloge.reel is
  'False: the simulated date in aujourd_hui, advanced by jour_suivant() (local work, seed, '
  'tests). True: app.aujourd_hui() is the Paris calendar date, jour_suivant() is refused and '
  'pg_cron runs app.jobs_quotidiens() every morning (production). Set once by '
  'deploy/mise-en-service.sh; refused while the pg_cron job is missing (0720).';

/* ---------- 2. today ---------- */

create or replace function app.aujourd_hui()
  returns date
  language sql
  stable
  security definer
  set search_path = app, pg_catalog
as $$
  select case when reel then (now() at time zone 'Europe/Paris')::date else aujourd_hui end
    from app.horloge
   limit 1
$$;

comment on function app.aujourd_hui() is
  'The one business "today". Simulated clock (app.horloge.reel false): the stored date. Real '
  'clock: the Paris calendar date of the transaction start. security definer: app.horloge is '
  'an internal singleton with no per-row sensitivity, and authenticated has no direct grant on '
  'the app schema''s tables (0010, 0703).';

/* ---------- 3. jour_suivant refused on the real clock ---------- */

-- public.jour_suivant() (0702) calls jour_suivant_impl() before it writes its action_log row,
-- so the refusal lives here, where the date moves: it covers the wrapper and any direct call,
-- and the raise leaves no action_log, journal, task or notification row behind. Body copied
-- from the live definition (0501, renamed by 0702); only the reel check is new.
create or replace function public.jour_suivant_impl()
  returns date
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
declare
  v_nouveau date;
begin
  if app.role() is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;

  if coalesce((select reel from app.horloge limit 1), false) then
    raise exception 'Horloge réelle : la date suit le calendrier, rien à avancer' using errcode = 'P0001';
  end if;

  update app.horloge set aujourd_hui = aujourd_hui + 1 returning aujourd_hui into v_nouveau;

  perform app.job_a_ramener();
  perform app.job_a_recommander();
  perform app.job_box_produit_touche();

  insert into public.journal (qui, quand, heure, objet, quoi, ancienne, nouvelle, col)
  values ('Simulation', v_nouveau, (clock_timestamp())::time, 'Horloge', 'Jour suivant',
          (v_nouveau - 1)::text, v_nouveau::text, '');

  return v_nouveau;
end;
$$;

/* ---------- 4. the daily jobs, real clock only ---------- */

create or replace function app.jobs_quotidiens()
  returns void
  language plpgsql
  security definer
  set search_path = public, pg_catalog
as $$
begin
  -- On the simulated clock the date only moves through jour_suivant(), which runs the jobs
  -- itself: a cron run on top would fire them twice for the same simulated day.
  if not coalesce((select reel from app.horloge limit 1), false) then
    return;
  end if;

  perform app.job_a_ramener();
  perform app.job_a_recommander();
  perform app.job_box_produit_touche();
end;
$$;

comment on function app.jobs_quotidiens() is
  'Steps 107, 108, 110, once a day through pg_cron (job lumecav_jobs_quotidiens). No-op on the '
  'simulated clock. Called by pg_cron as postgres, never by a client.';

-- 0716 / 0719 convention for app functions no policy or view calls.
revoke execute on function app.jobs_quotidiens() from public, anon, authenticated;
grant execute on function app.jobs_quotidiens() to service_role;

/* ---------- 5. pg_cron ---------- */

-- pg_cron must be in shared_preload_libraries and creatable by the migration role
-- (supautils lists it as a privileged extension in the supabase/postgres image, so postgres
-- may create it). Where either is missing the block leaves a notice and the migration goes
-- on, so a clean reset works anywhere and the simulated clock keeps running the jobs through
-- jour_suivant(); section 7 then refuses the real clock, which is where a missing schedule
-- would matter. The statements after the create are planned only when reached, so a
-- missing cron schema never breaks the block.
-- The schedule is UTC (pg_cron's default cron.timezone): 04:00 UTC is 06:00 Paris in
-- summer, 05:00 in winter. cron.schedule with a job name replaces a job of the same name,
-- so a replay keeps exactly one.
do $cron$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice '0720: pg_cron indisponible (% %), jobs quotidiens non planifiés, horloge réelle refusée', sqlstate, sqlerrm;
    return;
  end;

  perform cron.unschedule(j.jobname)
     from cron.job j
    where j.jobname in ('stock_a_ramener', 'stock_a_recommander', 'stock_box_produit_touche');

  perform cron.schedule('lumecav_jobs_quotidiens', '0 4 * * *', 'select app.jobs_quotidiens();');
end;
$cron$;

/* ---------- 6. which clock, for the client ---------- */

create or replace function public.horloge_reelle()
  returns boolean
  language sql
  stable
  security definer
  set search_path = public, pg_catalog
as $$
  select coalesce((select reel from app.horloge limit 1), false)
$$;

comment on function public.horloge_reelle() is
  'True when app.aujourd_hui() follows the calendar (production). The Stock screen hides the '
  '"Jour suivant (dev)" button then. security definer for the same reason as app.aujourd_hui().';

revoke execute on function public.horloge_reelle() from public, anon;
grant execute on function public.horloge_reelle() to authenticated, service_role;

/* ---------- 7. no real clock without the daily schedule ---------- */

-- Once reel, jour_suivant() is refused (section 3), so the pg_cron job of section 5 is the
-- only thing left that runs steps 107, 108 and 110. Section 5 tolerates a missing pg_cron so
-- a reset never fails, which alone would let production switch to the real clock and then
-- silently never raise a restock alert. So the switch itself requires the job: turning reel
-- on (deploy/mise-en-service.sh, or by hand) raises unless lumecav_jobs_quotidiens exists,
-- is active, targets this database and runs app.jobs_quotidiens(). Inside the go-live
-- script's single transaction the raise also keeps the demo data it was about to purge.
-- security definer: cron.job has row security (username = current_user) and the job belongs
-- to the migration role, so the check reads it as that role whoever flips the clock.
-- cron.job is read through execute, planned only once to_regclass has found it.
create or replace function app.horloge_reelle_exige_cron()
  returns trigger
  language plpgsql
  security definer
  set search_path = pg_catalog
as $$
declare
  v_ok boolean := false;
begin
  if not new.reel then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.reel then
      return new;
    end if;
  end if;

  if to_regclass('cron.job') is not null then
    execute $q$select exists (select 1 from cron.job
                               where jobname = 'lumecav_jobs_quotidiens' and active
                                 and database = current_database()
                                 and command like '%app.jobs_quotidiens()%')$q$
       into v_ok;
  end if;

  if not v_ok then
    raise exception 'Horloge réelle refusée : le job pg_cron lumecav_jobs_quotidiens (étapes 107, 108, 110) est absent ou inactif. Rejouer 0720 une fois pg_cron disponible.'
      using errcode = '55000';
  end if;
  return new;
end;
$$;

revoke execute on function app.horloge_reelle_exige_cron() from public, anon, authenticated;

drop trigger if exists horloge_reelle_exige_cron on app.horloge;
create trigger horloge_reelle_exige_cron
  before insert or update of reel on app.horloge
  for each row execute function app.horloge_reelle_exige_cron();

/* ---------- 8. time of day on Paris ---------- */

-- The business date is the Paris date (section 2), but every heure written next to it
-- (journal.heure and tache.heure, from current_time, localtime or clock_timestamp()::time in
-- the RPCs of 0200 to 0707) follows the session TimeZone, which was the server's UTC. On the
-- real clock that paired a Paris date with a UTC time of day, one or two hours behind all
-- day, and between 00:00 and 02:00 Paris the new date with the previous evening's hour,
-- which "Mon poste" (date desc, heure desc) then put at the top of the day.
-- A database default reaches every new session without retyping those bodies: PostgREST
-- (it logs in as authenticator, then sets a role), pg_cron's job connections, psql, the
-- seed and the tests. No role carries its own TimeZone, which would win over it. Nothing
-- else in the schema reads the zone: dates go through app.aujourd_hui(), which names Paris
-- itself, and timestamptz values keep their instant, only printed with +01/+02 instead of
-- +00. pg_cron reads its schedules in cron.timezone (GMT), so '0 4 * * *' stays 04:00 UTC.
-- A session opened before this statement keeps UTC until it reconnects.
do $tz$
begin
  execute format('alter database %I set timezone to %L', current_database(), 'Europe/Paris');
end;
$tz$;
