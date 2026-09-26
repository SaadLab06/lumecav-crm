# Wave 12: no simulation button writes into real data

Lane: simulations. Date: 2026-09-26. Status: done locally, not deployed, not committed.

## The problem

The mockup's `SIM()` helper stands in for an event that comes from outside the CRM. The
React port has it as `SimBtn` (`src/components/SimBtn.tsx`), and the mockup has exactly three
calls to it (checked in `docs/reference/mockup-v31-renders.js`), all ported:

| Button | Screen | RPC | Writes |
|---|---|---|---|
| Vente site (WooCommerce) | L Stock, Ventes tab | `public.vente_webhook` | `vente`, Journal, `action_log`, and through `apres_vente` stock movements and step 107/108 checks |
| Annulée sur le site | L Stock, Ventes tab, one per sale | `public.l_vente_annuler` | `vente.etat`, Journal, `action_log` |
| Saisie CRM SAV (webhook) | N Mouvements, CRM SAV panel | `public.n_sav` | `mouvement`, Journal, `action_log`, `reference.promo` |

On the live site (real clock since the 2026-09-25 go-live, migration 0720) one click by
anyone with modify rights on L or N wrote a fake sale or a fake SAV movement into real stock.

## What changed

### Client: one gate, in SimBtn

- `src/hooks/horloge.ts`: new `useSimulationsOuvertes()`, true only when
  `useHorlogeReelle().data === false`, so false on the real clock, while the flag is loading,
  and when the read failed (fail closed).
- `src/components/SimBtn.tsx`: renders nothing unless `useSimulationsOuvertes()` is true.
  Every SimBtn, present or future, is covered in this one place.
- Call sites, so nothing empty or misleading is left behind on the real clock:
  - `src/screens/stock/Stock.tsx`, Ventes tab: the product, grams and big/small bud selects
    that only feed "Vente site" are hidden with the button (the whole `.actions` row), and the
    empty last column (`<th></th>` and its `<td>`) that only holds "Annulée sur le site" is
    dropped. The sales table itself stays.
  - `src/screens/stock/Mouvements.tsx`: the "CRM SAV" heading and its form go; the block keeps
    only the LU-18 marker (the swap flow is still pending with Lukasz whatever the clock), in
    an untitled block, like the LU-13 marker on the Stock screen.
- "Jour suivant (dev)" was checked and left alone: `Stock.tsx` shows it only on
  `horlogeReelle.data === false` (hidden while loading, on error and on the real clock), and
  `public.jour_suivant_impl()` refuses on the real clock (0720; `tests/horloge.test.ts`
  "Jour suivant est refusé et n'écrit rien", green in this lane's gate run).

### Server: `supabase/migrations/0724_simulations_fermees.sql`

- New `app.refuser_simulation_en_production()`: raises `42501 Simulation désactivée en
  production` when `public.horloge_reelle()` (the 0720 reader the client uses too, so no new
  setting) is true and the JWT role (`auth.jwt() ->> 'role'`, what PostgREST 12 sets) is not
  `service_role`. A call with no JWT at all (psql, a script) is refused too: fail closed.
  security definer, `search_path = pg_catalog`, revoked from public, anon and authenticated,
  granted to service_role (0716 / 0719 convention).
- `public.vente_webhook`, `public.l_vente_annuler`, `public.n_sav`: each body copied from the
  live definition (`pg_get_functiondef`) with one new first line,
  `perform app.refuser_simulation_en_production();`, before anything is read or written. So a
  refusal leaves no `vente`, `mouvement`, Journal or `action_log` row. security definer and
  `search_path = public, pg_catalog` kept; grants re-stated as 0717 expects (revoke from
  public and anon, grant to authenticated and service_role, which is exactly the ACL they
  had). The `*_impl` functions are unchanged and still out of authenticated's reach (0702).
- 42501 reaches the browser as HTTP 403 with the French message, which the existing
  `toast(e.message)` paths print.
- Applied locally with psql and recorded in `supabase_migrations.schema_migrations` as
  `0724 simulations_fermees`. Re-applied a second time without error (idempotent).

### Test enabler for everyone

The six DB-backed tests that hardcoded `http://127.0.0.1:54321` now read `LUMECAV_API` with
that default, in one line each, like `tests/video-reelle.test.ts`: `tests/inverses.test.ts`,
`tests/pas-recu.test.ts`, `tests/rls.test.ts`, `tests/scan-annuler.test.ts`,
`tests/scenario-1-70.test.ts`, `tests/storage.test.ts`. Nothing else in those files changed.

## Finding: the service key is refused today anyway

The task assumed service_role "keeps working". It never worked through PostgREST:

- `vente_webhook_impl` (0501) exempts service_role by reading the legacy GUC
  `request.jwt.claim.role`. PostgREST 12.2 (the local image; the VPS runs the upstream
  Supabase docker stack, whose version the repo does not pin, so check it there) sets only
  `request.jwt.claims`, so the exemption is dead code locally and the call falls
  through to `app.peut_modifier('L')`, which is false for a caller with no profil (0723).
  Probe through the local API with the service key, before 0724:
  `{"code":"42501","message":"Réservé à Stock (L)"}`.
- `n_sav_impl` and `l_vente_annuler` have no service exemption at all
  (`Réservé à Mouvements (N)`, `Réservé à Stock (L)`), and `n_sav_impl` writes
  `qui = app.role()`, which is null for the service key.

0724 does not change that: the new guard lets service_role through and never stands in the
way, which the tests prove on the guard itself and through the API. Wiring the real
WooCommerce and SAV webhooks (their own path, the `qui`, a service exemption that reads
`auth.jwt()`) is a separate change and is listed as an open question.

## Tests

`tests/simbtn.test.ts` (4 tests, no database): SimBtn rendered to static markup in node
(`react-dom/server`, already a dependency) inside a QueryClientProvider whose
`horloge_reelle` entry is set by hand. Shows on false; renders `''` on true, while loading
and after a failed read.

`tests/simulations-fermees.test.ts` (7 tests, local stack):

1. psql, rolled back, simulated clock: the three RPCs called as Lukasz with the buttons' own
   arguments still write (one more sale, one more cancelled sale, more movements, at least
   three Journal rows, three `action_log` rows).
2. psql, rolled back, real clock: the same three calls as Lukasz each return
   `ERR:42501:Simulation désactivée en production`, and the counts of sales, cancelled sales,
   movements, Journal, `action_log` and bag grams are unchanged.
3. psql, rolled back, real clock: the guard passes for the service key, refuses a call with
   no JWT; the three RPCs as the service key never answer the simulation refusal.
4. psql, rolled back, simulated clock: the guard refuses nobody, even without a JWT.
5. Rights: anon has no execute on the three RPCs or the guard, authenticated has the RPCs but
   not the guard, service_role has all four, PUBLIC has none (a null ACL counts as PUBLIC),
   all four are security definer with a fixed search_path.
6. API, simulated clock: write-free probes as Lukasz reach each RPC's own check (23514 check
   constraint, P0002 Vente introuvable, 22023 missing Réf. CBDOO), so the guard lets him in.
7. API, real clock (opt-in since the review, `LUMECAV_TEST_HORLOGE_COMMIT=1`, skipped
   otherwise: see "Review fixes"): the clock is switched to real (committed, since PostgREST
   uses its own connections) and back in a `finally`, and `afterAll` switches it back again
   whatever happened. The same probes as Lukasz each return `42501:Simulation désactivée en
   production`; as the service key they never do. The probes write nothing even without the
   guard, so a red run leaves no row.

`afterAll` also checks the database is left as found: clock simulated, same counts in
commande, ligne, reception, sachet, mouvement, vente, journal and action_log.

### Red, then green

- DB test before 0724 was applied: 5 failed, 2 passed (the two simulated-clock cases, which
  must pass before and after). On the real clock the vente call returned `''` (written)
  instead of the refusal, and the API probes returned 23514 / P0002 / 22023 instead of 42501.
  After applying 0724: 7 passed.
- SimBtn test with the guard neutralised (`if (ouvertes === undefined) return null`): 3
  failed (real clock, loading, error). With the hook made fail-open
  (`data !== true`): 2 failed (loading, error). Restored: 4 passed both times.

### Gates

- `npx tsc --noEmit`: clean.
- `npx eslint` on every touched file: clean.
- `LUMECAV_API=http://127.0.0.1:55921 ./node_modules/.bin/vitest run
  tests/simulations-fermees.test.ts tests/horloge.test.ts tests/simbtn.test.ts`: 3 files,
  28 tests passed (about 106 s, most of it one `docker exec` per psql case).
- Local database afterwards: `app.horloge` reel false on 2026-09-13; commande 5, ligne 7,
  reception 0, sachet 99, mouvement 315, vente 50 (same as at the start).

Caveat (resolved in "Review fixes"): case 7 commits the real clock for a few seconds. vitest
runs files one after the other (`vitest.config.ts`, `fileParallelism: false`), so no other
file of the same run sees it, but a separate vitest run started by someone else against the
same local database in those seconds would. Case 7 is now opt-in.

## For the deploy (orchestrator)

1. Apply `supabase/migrations/0724_simulations_fermees.sql` on the VPS and record it in
   `supabase_migrations.schema_migrations`, as for 0720 to 0723.
2. Rebuild and ship the client bundle (SimBtn, Stock, Mouvements).
3. On the live site `public.horloge_reelle()` is true, so afterwards the three buttons and
   their inputs are gone, and a direct RPC call by a signed-in person gets HTTP 403
   "Simulation désactivée en production".
4. Worth one read-only look on the live data, to know whether a fake sale or SAV movement was
   already written since go-live:
   `select action, count(*) from public.action_log where action in ('vente_webhook', 'l_vente_annuler', 'n_sav') and acteur is not null and created_at >= '2026-09-25' group by 1;`
   (the simulated sale numbers are `31000 + n`, `id_woo` null).
5. Tell the user when 0724 ships: the E2E guide (`docs/test-e2e`, commit c0a9513) still says
   the dashed `Simulation` buttons are on the live build, and they will not be. See "Review
   fixes", finding 2, for the passages and the change to route.

## Review fixes

### Finding 1 (medium): the real-clock API case commits the clock on the shared database. Fixed.

Checked against the code: confirmed. `horlogeReelle(true)` commits `app.horloge.reel = true`
through `docker exec psql`, and `afterAll` committed `reel = false` on every run. The
`fileParallelism: false` argument only covers files of the same vitest run, not another
agent's run against the same local stack. A killed run (timeout, Ctrl-C) in that window leaves
the clock real, since neither the `finally` nor `afterAll` runs.

Change, all in `tests/simulations-fermees.test.ts`:

- The committed case is now opt-in: `it.skipIf(!HORLOGE_COMMIT)`, where `HORLOGE_COMMIT` is
  `LUMECAV_TEST_HORLOGE_COMMIT === '1'`. A default run skips it.
- Second lock in the helper: `horlogeReelle(true)` throws
  `Horloge réelle committée sans LUMECAV_TEST_HORLOGE_COMMIT=1` without the flag, before any
  psql call, so removing the `skipIf` cannot commit the real clock by accident.
- `afterAll` writes only when the flag is on (`if (HORLOGE_COMMIT) horlogeReelle(false)`). A
  default run of this file now commits nothing to the database at all; it still checks the
  clock is simulated and the row counts are unchanged.
- The header says what the flag does, that it must be set only when nothing else runs
  against the stack, and how to put the clock back by hand after a killed opt-in run
  (`update app.horloge set reel = false;`).

What a default run still covers on the real clock: the rolled-back psql cases 2 and 3 (refusal
for Lukasz with no row written, service key through the guard, no-JWT refused), with
`request.jwt.claims` set the way PostgREST 12 sets it. What only the opt-in run covers: the
same behaviour through the real PostgREST (claims as PostgREST really sets them, the 42501
reaching HTTP as the French message). That case was green in this lane's first gate run and
its body is unchanged.

Red, then green (the opt-in case was not run with the flag on, on purpose: that is the
hazard this fix removes):

- Gate broken on purpose (`it.skipIf(...)` replaced by `it(...)`), no flag: 1 failed, 6 passed,
  the failure being the helper's own lock
  (`Horloge réelle committée sans LUMECAV_TEST_HORLOGE_COMMIT=1`). The `app.horloge` row's
  `xmin` was 1988 before and after, so nothing was committed.
- Gate restored: `tests/simulations-fermees.test.ts` 6 passed, 1 skipped.

For the orchestrator: `HANDOFF.md` is outside this lane. When the wave 12 section is written,
one line is worth adding: "`tests/simulations-fermees.test.ts` has an opt-in real-clock API
case (`LUMECAV_TEST_HORLOGE_COMMIT=1`) that commits `app.horloge.reel = true` for a few
seconds; run it only when no other DB-backed test runs against the local stack."

### Finding 2 (medium): the E2E guide contradicts the deployed app after 0724. Confirmed, not fixed here (outside this lane).

Checked against the docs: confirmed. `docs/test-e2e/parts/02-steps-71-116.md` says the dashed
`Simulation` buttons are "present on the live build for anyone who can modify `Stock`" in the
Phase E intro (lines 539 to 541) and in the known-gaps entry for step 100 (line 854). After
0724 and the new bundle, `useSimulationsOuvertes()` is false on the live site (real clock), so
`Vente site (WooCommerce)`, `Annulée sur le site` and `Saisie CRM SAV (webhook)` are gone there,
and a direct RPC call gets HTTP 403. Every guide step that clicks one of them can then only be
done locally:

| Guide step | Button it clicks |
|---|---|
| 100 (Vente enregistrée) | `Vente site (WooCommerce)`, `Annulée sur le site` |
| 103 (Échantillons, CRM SAV) | `Saisie CRM SAV (webhook)` |
| 104 (Autres mouvements, Jay part, optional) | `Saisie CRM SAV (webhook)` |
| 113 (alerte 10 %) | `Vente site (WooCommerce)` on the Box produit |
| 102 / 105 block, Karol option sale (optional) | `Vente site (WooCommerce)` with `option small bud` |

Steps that depend on a sale (106 to 108, 110, 114 and the rest of the stockout chain) follow.
The guide's intro already recommends the full run on local, so a careful reader is covered,
but the two passages now contradict the live app.

Change to route (the files are outside this lane's owned set):

1. `docs/test-e2e/parts/02-steps-71-116.md` lines 539 to 541, for example: "There is no
   WooCommerce webhook on this build. Sales are entered with the dashed `Simulation` buttons,
   which exist only on the local build (simulated clock); on the live site they are hidden
   and the server refuses them. Run Phase E locally."
2. Same file, line 854 (step 100 known gap): "sales come from `Simulation` buttons, local build
   only (hidden on the live site since 0724)."
3. `docs/test-e2e/00-intro.md`, "Where to run it" table: a row
   `Simulation buttons (Vente site, Annulée sur le site, Saisie CRM SAV)` with Local dev build
   "yes" and Live site "no (hidden, refused by the server)".
4. Rebuild `GUIDE.md` and `guide.html` with `python docs/test-e2e/build.py`.
5. Tell the user when 0724 ships (added as step 5 of "For the deploy").

### Gates after the review fixes

- `LUMECAV_API=http://127.0.0.1:55921 ./node_modules/.bin/vitest run
  tests/simulations-fermees.test.ts tests/horloge.test.ts tests/simbtn.test.ts`: 3 files,
  27 passed, 1 skipped (the opt-in case), about 91 s.
- `npx tsc --noEmit`: clean. `npx eslint` on `tests/simulations-fermees.test.ts`,
  `tests/simbtn.test.ts`, `src/components/SimBtn.tsx`, `src/screens/stock/Stock.tsx`,
  `src/screens/stock/Mouvements.tsx`: clean.
- Migration 0724 unchanged, not re-applied (still recorded as `0724 simulations_fermees`).
- Local database afterwards, same as before the fixes: `app.horloge` reel false on
  2026-09-13 (row `xmin` 1988, unchanged); commande 5, ligne 7, reception 0, sachet 99,
  mouvement 315, vente 50.
