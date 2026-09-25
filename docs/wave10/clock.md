# Wave 10, lane CLOCK: a switchable real business clock

Owner decisions of 2026-09-25: the VPS runs on the real date; "Jour suivant" stays open to
every signed-in role (audit H-3 accepted), but it can no longer move the date away from
the calendar.

## Summary

The simulated date stays the default (`app.horloge.reel = false`, stored date `2026-09-13`),
so a clean reset, the seed and every existing test behave as before. Production turns on the
real clock once, by hand:

```sql
update app.horloge set reel = true;
```

On the real clock, `app.aujourd_hui()` returns the Paris calendar date, `jour_suivant()` is
refused and writes nothing, and pg_cron runs the three daily jobs (steps 107, 108, 110)
every morning through `app.jobs_quotidiens()`. The Stock screen hides the "Jour suivant
(dev)" button unless the database reports the simulated clock.

## What changed

### `supabase/migrations/0720_horloge_reelle.sql` (new, idempotent)

| Line | What |
|---|---|
| 28 | `alter table app.horloge add column if not exists reel boolean not null default false` plus a column comment. |
| 37-46 | `app.aujourd_hui()`: `case when reel then (now() at time zone 'Europe/Paris')::date else aujourd_hui end`. Still `stable`, `security definer`, `search_path = app, pg_catalog`. `create or replace` keeps the 0716 grant to authenticated. The body does not contain the host date keyword the 0707 guard scans `prosrc` for. |
| 61-88 | `public.jour_suivant_impl()` re-created from its live definition (0501 body, renamed by 0702), with one added check at line 74-76: after the existing "Connexion requise" check, if `reel` it raises `P0001` with `Horloge réelle : la date suit le calendrier, rien à avancer`. The wrapper `public.jour_suivant()` (0702) calls the impl before it inserts its `action_log` row, so the refusal also covers the wrapper. The guard sits in the impl, where the date moves, so a direct call by `service_role` is covered too. Demo mode is unchanged and still open to every signed-in role (the wrapper keeps its grant to authenticated). |
| 94-119 | `app.jobs_quotidiens()`: plpgsql, `security definer`, `search_path = public, pg_catalog`. It returns immediately on the simulated clock, where `jour_suivant()` already runs the jobs, and otherwise runs `app.job_a_ramener()`, `app.job_a_recommander()`, `app.job_box_produit_touche()`. It is revoked from public, anon and authenticated and granted to service_role, following the 0716 and 0719 convention for app functions. |
| 131-146 | pg_cron block. `create extension if not exists pg_cron` inside its own `begin ... exception when others` that raises a NOTICE and `return`s. After that it unschedules the three 0501 job names if present and schedules one job, `lumecav_jobs_quotidiens`, at `'0 4 * * *'` running `select app.jobs_quotidiens();`. `cron.schedule` with a name upserts, so a replay keeps exactly one job. |
| 150-165 | `public.horloge_reelle() returns boolean`: `sql`, `stable`, `security definer`, `search_path = public, pg_catalog`, returns `coalesce(reel, false)`. Revoked from public and anon, granted to authenticated and service_role (0719 convention). |

### `src/hooks/horloge.ts`

- Lines 49-64: `CLE_HORLOGE_REELLE`, `lireReelle()` (same `supabase.rpc('horloge_reelle' as never, {} as never)` pattern as `lire()`), and `useHorlogeReelle()` (react-query, `staleTime` of 5 minutes). The value is `undefined` while loading or on error, which is why callers test `=== false`.

### `src/screens/stock/Stock.tsx` (Jour suivant button area only)

- Line 7: `import { useHorlogeReelle } from '@/hooks/horloge';`
- Line 587: `const horlogeReelle = useHorlogeReelle();` in `OngletPlan`.
- Lines 655-660: the "Jour suivant (dev)" `Btn` renders only when `horlogeReelle.data === false`. While loading, on error, or on the real clock, it is hidden. Nothing else in the file changed (`git diff --stat`: 11 lines, 8 added and 3 removed).

### `tests/horloge.test.ts` (new, 10 cases)

This file follows `tests/lecture-ocr.test.ts`: `docker exec psql`, and every case runs in a transaction that is rolled back. A `pg_temp.essai(uid, sql)` helper, modelled on `supabase/tests/02_anon_test.sql`, runs one statement as a caller (anon, or authenticated with `aal2` claims) and returns the value or `ERR:<sqlstate>:<message>`. A refusal and the rows it did not write can therefore be checked in the same case. The fixture reference `ZZ-HORLOGE-0720` has no stock and 3000 g sold on the simulated date and 3000 g on the Paris date, so it trips step 108 on either clock, which keeps the job tests independent of the seed.

| Case | Asserts |
|---|---|
| simulée: `2026-09-13`, `horloge_reelle` false | `reel` false; `public.aujourd_hui()` and `public.horloge_reelle()` as Jay. |
| simulée: Jour suivant still advances for Jay | returns `2026-09-14`, today becomes `2026-09-14`, one `action_log` row `jour_suivant` by Jay, one journal row `Horloge / Jour suivant 2026-09-13 -> 2026-09-14`. |
| simulée: `jobs_quotidiens` is a no-op | tache, notification, journal and action_log counts and the stored date are unchanged, and there is no task for the fixture. A direct `app.job_a_recommander()` on the same state does write `Lukasz@2026-09-13`, which proves the gate, not an empty world, stopped it. |
| réelle: Paris date | `aujourd_hui` equals `(now() at time zone 'Europe/Paris')::date` and the JS `Intl` Paris date (taken before or after, so the test survives midnight). `horloge_reelle` is true. Switching back to simulated returns `2026-09-13`. |
| réelle: Jour suivant refused | `ERR:P0001:Horloge réelle : la date suit le calendrier, rien à avancer`. tache, notification, journal and action_log counts and the stored date are identical before and after. |
| réelle: `jobs_quotidiens` without a session | runs as postgres with no JWT (as pg_cron does) and writes the fixture's task, `a_recommander_le` and a `108` notification, all dated on the Paris day. |
| réelle: the pg_cron command | `execute` of the `cron.job.command` text does the same (skipped if pg_cron is absent). |
| droits | anon gets `42501` on `horloge_reelle` and `jobs_quotidiens`, and Jay gets `42501` on `jobs_quotidiens`. The `has_function_privilege` matrix is exactly anon false/false and authenticated true/false. |
| catalogue | the four clock functions contain no host-date keyword and all have a pinned `search_path`. |
| pg_cron | exactly one row among the four job names: `lumecav_jobs_quotidiens|0 4 * * *|select app.jobs_quotidiens();|true` (skipped if pg_cron is absent). |

## Local environment findings (pg_cron)

- Local image: `public.ecr.aws/supabase/postgres:15.6.1.139` (PostgreSQL 15.6), timezone `UTC`.
- `shared_preload_libraries` contains `pg_cron`, `pg_available_extensions` shows `pg_cron 1.6`, and `cron.database_name = postgres`.
- The role `postgres` is **not** a superuser (`rolsuper = f`, `rolbypassrls = t`), but `supautils.privileged_extensions` lists `pg_cron`, so postgres may create it. This was checked first in a rolled-back transaction:

```
BEGIN
CREATE EXTENSION
 pg_cron | 1.6 | pg_catalog
 schedule 1  (zz_probe | 0 4 * * * | select 1 | postgres | postgres)
 unschedule t
ROLLBACK
```

- After creation only `postgres` holds USAGE on schema `cron` (`{supabase_admin=UC/supabase_admin,postgres=U*/supabase_admin}`). anon, authenticated and service_role have none, so no hardening of the cron schema was needed.
- The guard was exercised with a missing extension in a rolled-back transaction: `NOTICE: 0720: pg_cron indisponible (0A000 extension "pg_cron_absent" is not available), jobs quotidiens non planifiés`, and the block completed.

## How it was verified

1. **Migration applied locally twice with psql** (allowed for this lane). Both runs exited 0. The second run printed `column "reel" of relation "horloge" already exists, skipping` and `extension "pg_cron" already exists, skipping`. Afterwards:

```
1|lumecav_jobs_quotidiens|0 4 * * *|select app.jobs_quotidiens();|postgres|t
t|2026-09-13|f                          (app.horloge: id, aujourd_hui, reel)
horloge_reelle |{postgres=X,authenticated=X,service_role=X}|search_path=public, pg_catalog|secdef t|stable
jobs_quotidiens|{postgres=X,service_role=X}               |search_path=public, pg_catalog|secdef t|volatile
count of public/app functions whose prosrc contains the host date keyword: 0
```

2. **`npx vitest run tests/horloge.test.ts`**: `Test Files 1 passed (1)`, `Tests 10 passed (10)`.

3. **Deliberate red (guards proven to fail).**
   - *Break A, real branch of `app.aujourd_hui()`*. I applied a scratch definition that ignores `reel` and always returns the stored date. The demo path is identical, so other lanes on the shared database were unaffected. Result: `Tests 3 failed | 7 passed (10)`:
     ```
     × rend la date de Paris ...        expected '2026-09-13' to be '2026-09-25'
     × jobs_quotidiens tourne sans session ...  expected 'Lukasz@2026-09-13|2026-09-13|1' to be 'Lukasz@2026-09-25|2026-09-25|1'
     × la commande planifiée dans pg_cron ...   same
     ```
   - *Break B, the refusal in `jour_suivant_impl()`* (`if coalesce(reel...) then` replaced by `if false then`, demo path identical). Result: `Tests 1 failed | 9 passed (10)`:
     ```
     × Jour suivant est refusé ...   expected '2026-09-14' to be 'ERR:P0001:Horloge réelle : la date su…'
     ```
   - After each break I restored the definitions by re-applying `0720_horloge_reelle.sql` and checked the live definitions (`when reel then` present, `if coalesce((select reel` present). The next run was `Tests 10 passed (10)`.

4. **`./node_modules/supabase/bin/supabase.exe test db`** (pgTAP, rolled back): all 5 files `ok`, `Files=5, Tests=821`, `Result: PASS`. This includes `05_catalogue_test.sql` (the list of app functions authenticated may execute is unchanged, and every function has a pinned search_path) and `02_anon_test.sql` (no public or app function is executable by anon).

5. **`npm run typecheck`**: `tsc --noEmit`, exit 0.

6. **`npx eslint src/hooks/horloge.ts src/screens/stock/Stock.tsx tests/horloge.test.ts`**: exit 0, no output.

7. **Neighbouring tests**: `npx vitest run tests/lecture-ocr.test.ts tests/ref-a-proposer.test.ts tests/stock.test.ts` gave `Test Files 3 passed (3)`, `Tests 65 passed (65)`. I did not run the suites that write outside a transaction (inverses, rls, storage, scenario), because they would compete with the other lanes on the shared database.

8. **Em dash scan** of the four files: 0 matches.

## Open risks

- **The switch is manual.** The migration never sets `reel = true`, because a clean reset and the tests need the simulated date. The deploy lane must run `update app.horloge set reel = true;` on the VPS after the demo data is cleared. After the flip, the stored `aujourd_hui` is ignored but kept. Setting `reel = false` returns to it.
- **pg_cron on the VPS.** Locally, postgres can create pg_cron through supautils. The VPS is said to have pg_cron 1.6.4 preloaded and migrations run as `psql -U postgres`. If its image does not list pg_cron in `supautils.privileged_extensions`, or `cron.database_name` is not `postgres`, the migration still succeeds but only prints the `0720: pg_cron indisponible` NOTICE, and nothing is scheduled. After deploy, check that `select jobname, schedule, command from cron.job;` shows `lumecav_jobs_quotidiens`.
- **Schedule time.** pg_cron's timezone is UTC, so `0 4 * * *` runs at 06:00 Paris in summer and 05:00 in winter. The jobs read the Paris date, which is already the new day at either hour. `job_a_ramener` fires only on Monday and Thursday (Paris).
- **pg_cron now exists in the local database.** The migration created it, and it is not rolled back. A local job fires daily at 04:00 UTC and is a no-op on the simulated clock. `cron.job_run_details` gains one row a day.
- **Client staleness after the flip.** `useHorlogeReelle` caches for 5 minutes and `useAujourdhui` for 60 s. A tab that stays open through the flip may show the button for a few minutes. Clicking it then gets the French refusal from the server, and nothing is written.
- **"Writes nothing" is observed from outside.** The test sees the refusal through a subtransaction rollback, which is what PostgREST does to a failed RPC. The code order shows the raise comes before any write in `jour_suivant_impl`. The test alone could not tell "raise before writing" from "write then raise".
- **Fixture coupling.** The job tests rely on step 108's current rule (30-day window, 14-day risk threshold, `box_g <= 0`, `a_recommander_le` empty). If another lane changes that rule, adjust `FIXTURE` in `tests/horloge.test.ts`.
- **Types.** `horloge_reelle` is not in `src/lib/types.generated.ts`. The hook uses the existing `as never` pattern. `npm run db:types` after the next reset would add it.
- **Not updated (outside this lane).** `HANDOFF.md` and the deploy notes should record the manual flip, the pg_cron job name, and the post-deploy `cron.job` check.

## Review fixes

Three findings from the independent review. Findings 1 and 3 describe the same defect (a
UTC `heure` next to a Paris date), so one fix covers both. All three were real. All were
fixed inside this lane's files. Line numbers below refer to the revised files. The header
comment grew by 6 lines, so the line numbers in "What changed" above are now 5 to 6 lower
than the current file.

### Findings 1 and 3 (medium): UTC `heure` next to the Paris date. Real, fixed.

**Reproduced first** (rolled back, before the fix). On the real clock, `app.jobs_quotidiens()`
wrote a fixture task whose `date + heure` was two hours behind the Paris instant:

```
tache|2026-09-25|13:12:18.973684|paris_now=2026-09-25 15:12:19|ecart_s=-7200
```

The database had `TimeZone|UTC|configuration file` and no database or role override. Every
`heure` comes from `current_time`, `localtime` or `(clock_timestamp())::time`. A grep of the
migrations for zone-sensitive expressions (`::date`/`::time` on `now()` and friends,
`localtime`, `date_trunc`, `extract(hour|dow|epoch)`, `at time zone`, `to_char`) found
nothing else that depends on the session zone. Business dates all go through
`app.aujourd_hui()`. The `to_char` calls format money or dates that already went through
`aujourd_hui`. So the session TimeZone only ever reaches `heure` and the text form of
`timestamptz`.

**Fix: `0720_horloge_reelle.sql` section 8 (lines 228-247).**
`execute format('alter database %I set timezone to %L', current_database(), 'Europe/Paris')`
runs in a `do` block, with no exception handler, so it fails loudly. It sets a database
default that every new session inherits: PostgREST (which logs in as `authenticator` and then
sets a role), pg_cron's job connections, psql, the seed and the tests. The time of day then
follows Paris without rewriting the thirty-odd RPC bodies owned by other lanes. Why not the
alternatives:

- An `app.heure()` helper would mean re-creating about 27 functions from 0200 to 0707 inside
  0720. That is outside this lane and would collide with the other lanes' migrations.
- Role-level settings on `authenticator` and `postgres` would work too (both are allowed
  locally, checked in a rolled-back transaction). They would miss Studio's
  `supabase_admin` sessions, though, and Supabase documents the database-level
  `alter database postgres set timezone` as the supported way to change zones.

Checked before applying:
- `postgres` owns database `postgres` locally (`dbowner|postgres`), and the statement
  succeeded in a rolled-back probe.
- No role has its own `TimeZone` in `pg_db_role_setting`. One would override the database
  default.
- `cron.timezone = GMT`, so `'0 4 * * *'` stays 04:00 UTC.
- The client orders `created_at` strings only as a tie-break (`src/hooks/stock.ts:307`).
  It prints `heure` raw (`Journal.tsx:86`). Nothing parses `+00`. No vitest or pgTAP file
  asserts a UTC time.
- The go-live lane already writes its journal `heure` in Paris time
  (`mise-en-service.sql`). That now matches every other writer.

The header comment was updated: item 8, plus a note that the date never relies on the
session zone (`aujourd_hui` still names `Europe/Paris` itself).

### Finding 2 (medium): a missing pg_cron is only a NOTICE. Real, fixed.

Confirmed by reading the code. The `exception when others ... raise notice ... return` in
section 5, the refusal in `jour_suivant_impl`, and the fact that nothing checks `cron.job`
before the flip. The two scripts the reviewer names (`deploy/mise-en-service.sql`,
`deploy/remote-install.sh`) belong to other lanes. So the condition is enforced where the
flip lands, in the database, which covers the go-live script and any flip by hand.

**Fix: `0720_horloge_reelle.sql` section 7 (lines 175-226).**
- `app.horloge_reelle_exige_cron()` (187-219) is a `plpgsql` trigger function with
  `security definer` and `search_path = pg_catalog`. It acts only when `reel` goes from
  false to true (or on an insert with `reel`). It raises `55000`
  `Horloge réelle refusée : le job pg_cron lumecav_jobs_quotidiens (étapes 107, 108, 110) est
  absent ou inactif. Rejouer 0720 une fois pg_cron disponible.` unless `cron.job` holds
  `lumecav_jobs_quotidiens`, active, on `current_database()`, running
  `app.jobs_quotidiens()`.
  - `cron.job` is read through `execute`, only after `to_regclass('cron.job')` has found it,
    so a database without pg_cron gets the French refusal, not "relation does not exist".
  - `security definer` because `cron.job` has row security (`username = CURRENT_USER`,
    table owned by `supabase_admin`) and the job belongs to the migration role.
- Line 221 revokes it from public, anon and authenticated.
- Lines 223-226: trigger `horloge_reelle_exige_cron`, `before insert or update of reel on
  app.horloge`. `jour_suivant_impl` updates only `aujourd_hui`, so it never fires the
  trigger.
- `mise-en-service.sh` runs its SQL with `psql --single-transaction`. If the refusal fires
  there, the demo purge rolls back with it, and the database stays on the simulated clock
  with its data intact.
- The section 5 NOTICE now ends with `horloge réelle refusée` (line 144), and its comment
  points at section 7. The migration itself still tolerates a missing pg_cron, so a clean
  reset works anywhere.
- As the go-live lane suggested (`golive.md`, open risk 3), the header (lines 7-10) and the
  column comment (lines 38-39) now say the flip goes through `deploy/mise-en-service.sh`,
  not "by hand".

**The scheduler path, as far as a rolled-back probe can go.** The pg_cron launcher is
running (`pg_cron launcher|pg_cron scheduler|supabase_admin`). With
`cron.use_background_workers = off` and `cron.host = localhost`, each run opens a libpq
connection to localhost as the job's user. That exact connection succeeds without a password
(`psql -h localhost -U postgres -w`), and it now sees `Europe/Paris`. A real scheduled run
needs a committed job, and this lane may only commit its own migration, so
`cron.job_run_details` still has 0 rows locally. See the open risks.

### Tests added (`tests/horloge.test.ts`, 10 cases before, 17 now)

- `pg_temp.essai` accepts `'postgres'` (line 22): it runs the statement as the session role,
  as a deploy script does, and still catches the error.
- `sql()` takes an optional host (lines 42-53): `-h <host> -w`, meaning TCP without a
  password, the way pg_cron connects.
- The rights matrix and the catalogue case now include `app.horloge_reelle_exige_cron()`.
  anon and authenticated may not execute it. It has a pinned `search_path` and no
  host-date keyword.
- New `describe` "horloge réelle subordonnée au job pg_cron" (229-257):
  - The flip is refused after `cron.unschedule(...)`, and the date stays `2026-09-13`. This
    case also runs without pg_cron, where the refusal comes from the missing `cron.job`.
  - The flip is refused with the job set inactive through `cron.alter_job`.
  - The flip is accepted with the job, and switching back to simulated is still allowed
    without it.
- New `describe` "l'heure de Paris à côté de la date de Paris" (259-291):
  - A fresh session reads `Europe/Paris|database`, and there are 0 role-level `timezone`
    settings.
  - The TCP localhost connection sees `Europe/Paris`.
  - On the real clock, `jobs_quotidiens` writes a task whose `date + heure` is within 120 s
    of `clock_timestamp() at time zone 'Europe/Paris'`. This is the reviewer's pairing,
    checked at any hour.
  - `jour_suivant` as Jay (simulated clock) writes a journal `heure` within 120 s of Paris
    time of day, with midnight wrap-around handled.

### Verification

1. **Applied locally with psql three times** (after the edit, and after each deliberate
   break). Each run exited 0. Final state:
   ```
   trigger=horloge_reelle_exige_cron|O
   cron=1|lumecav_jobs_quotidiens|0 4 * * *|select app.jobs_quotidiens();|true
   horloge=2026-09-13|false
   dbset=app.settings.jwt_secret=...,app.settings.jwt_exp=3600,TimeZone=Europe/Paris
   tz=Europe/Paris
   ```
   Pairing probe after the fix (rolled back): `tache|2026-09-25|15:13:59.045237|ecart_s=0`.
   Flip without the job (rolled back): `ERROR: Horloge réelle refusée : le job pg_cron
   lumecav_jobs_quotidiens (étapes 107, 108, 110) est absent ou inactif. ...`
2. **`npx vitest run tests/horloge.test.ts`**: `Test Files 1 passed (1)`,
   `Tests 17 passed (17)`.
3. **Deliberate red, then restored.**
   - *Break C*: `alter database postgres reset timezone`, which is the pre-fix state.
     `Tests 4 failed | 13 passed (17)`:
     ```
     × une session neuve est à l'heure de Paris ...   expected 'UTC|configuration file' to be 'Europe/Paris|database'
     × la connexion que pg_cron ouvre pour un job ...  expected 'UTC' to be 'Europe/Paris'
     × jobs_quotidiens date et heure ses tâches ...   expected 7200 to be less than 120
     × Jour suivant (horloge simulée) note au journal ... expected 7200 to be less than 120
     ```
   - *Break D*: `drop trigger horloge_reelle_exige_cron on app.horloge`.
     `Tests 2 failed | 15 passed (17)`, and both refusal cases had
     `expected 'true' to be 'ERR:55000:Horloge réelle refusée : le…'`.
   - Each break was undone by re-applying `0720_horloge_reelle.sql` (exit 0). The next run
     was `Tests 17 passed (17)`.
4. **`./node_modules/supabase/bin/supabase.exe test db`**: all 5 files `ok`, `Files=5,
   Tests=821`, `Result: PASS`. `05_catalogue_test` still lists the same eight app functions
   executable by authenticated (the trigger function is revoked), and every function keeps
   a pinned `search_path`.
5. **`npm run typecheck`**: `tsc --noEmit`, exit 0.
6. **`npx eslint src/hooks/horloge.ts src/screens/stock/Stock.tsx tests/horloge.test.ts`**:
   exit 0.
7. **Neighbouring suites** (read-only or rolled back), run under the new database TimeZone:
   `lecture-ocr, ref-a-proposer, stock, prix, parcours, verdict, commandes, ai-lecture,
   horloge` gave `Test Files 9 passed (9)`, `Tests 270 passed (270)`. The suites that write
   outside a transaction (inverses, rls, storage, scenario, pas-recu, scan-annuler) were not
   run, because they would compete with the other lanes on the shared database. None of them
   mentions UTC, `+00` or `heure` (grep).
8. **Em dash scan** of the five lane files, this report included: 0 matches.

`src/hooks/horloge.ts` and `src/screens/stock/Stock.tsx` did not change in this round.

### Open risks after the fixes

- **The database now runs on Paris time for every session.** That includes GoTrue,
  storage and realtime. Supabase documents this setting as supported. Two `auth` columns and
  a few `realtime` ones are `timestamp without time zone` with a `now()` default, and they
  will now hold Paris wall-clock time. None is read by this app.
- **The ALTER DATABASE on the VPS.** It assumes the migration role owns database
  `postgres`, as it does locally on the same image family. If not, 0720 stops the deploy
  with `must be owner of database postgres`. The statements before it are idempotent, so
  after granting ownership (or running that one line as `supabase_admin`) a re-run is
  safe. Note that `remote-install.sh` records a migration only after it succeeds, so it
  retries 0720.
- **Sessions opened before the migration keep UTC** until they reconnect. PostgREST
  recycles idle connections, but the deploy notes should restart `rest` (and `functions`)
  after 0720 lands on the VPS. Locally, the running PostgREST pool picks it up as its
  connections turn over.
- **The first real pg_cron run is still unobserved.** Every piece has been checked, but no
  run has actually fired. The deploy notes (`deploy/README.md`, owned by another lane) should
  add this check after the first 04:00 UTC following the go-live:
  `select status, return_message, start_time from cron.job_run_details where jobid =
  (select jobid from cron.job where jobname = 'lumecav_jobs_quotidiens') order by start_time
  desc limit 1;` must return `succeeded`.
- **The guard covers the flip, not what happens after it.** Nothing stops someone from
  running `cron.unschedule('lumecav_jobs_quotidiens')` once `reel` is true. Replaying 0720
  reschedules it.
- **Existing rows keep their UTC `heure`.** This only affects local data: the VPS demo rows
  are purged by the go-live script.
- **Still outside this lane:** `HANDOFF.md` and the deploy notes should record the database
  TimeZone, the trigger (the go-live script fails at the flip when pg_cron is missing, and
  nothing is changed), the `rest` restart, and the `cron.job_run_details` check above.
