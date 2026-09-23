# HANDOFF: LUMECAV CRM, resume here

Last updated 2026-09-22 after wave 7, on branch `master`.

Read this first, then `PLAN.md`. This file is the live status; `PLAN.md` is the contract
and does not change much. If the two disagree, this file is newer.

---

## What this project is

A 1:1 reimplementation of the clickable HTML mockup `crm-lumecav-maquette-31.html` as a
local React + self-hosted Supabase app. Same 21 screens keyed A to U, same French labels,
same flows, same state machines, same permission matrix. The acceptance bar in the user's
own words: they must not be able to tell the React app apart from the mockup, except that
data now persists in Postgres and is shared between users.

Everything runs locally. No Supabase Cloud, no paid services, no deploy config. Every
choice has to stay portable to a docker-compose on a VPS with env-var changes only.

Source-of-truth documents, both in `C:\Users\LENOVO\Downloads\`:
- `phase-a-crm-horizontal-v2-58-2.html`, the behaviour contract, 116 numbered steps
- `crm-lumecav-maquette-31.html`, the UI contract, 21 screens, 2733 lines

Both are very slow to `grep` because single lines run to tens of thousands of characters.
Use `sed -n 'START,ENDp'`, never plain `grep`. Verbatim extracts are already pulled out
under `docs/reference/`; read `docs/reference/README.md` first, it maps every extract line
back to its original line number and indexes all 38 render functions by screen.

**Lukasz ships new numbered spec versions regularly and has said another fully updated HTML
is coming.** Confirm you are reading the highest version number present before assuming any
of this still holds. `docs/changelog.md` tracks what changed between versions.

---

## Current state: built, reviewed twice, blocker fixed, fidelity backlog open

| Wave | What | Status |
|---|---|---|
| 0 | `PLAN.md` | done, approved |
| 1 | Schema, seed, app shell, router, primitives, adapters | done |
| 2 | Screens A B C D, E F G H I J O, K, L M N P | done |
| 3 | Q R S T U, derived Parcours, undo, 13 corrections | done |
| 4 | Code review and screen-by-screen fidelity check | done, both FAIL |
| 5 | Fix the 16 review findings and the fidelity blocker | done |
| 5b | Edge Function 503 fixed, `.env.local`, local dashboard | done |
| 6 | Re-review and re-verify after wave 5 | done, **both FAIL** |
| 7 | Fix the blocker and the functional slips | done, see below |
| **8** | **The fidelity backlog, then U6** | **not started, this is next** |

### Wave 7, 2026-09-22: NEW-1, NEW-2, NEW-3, NEW-4, W6-9, W6-10

All six closed. `supabase/migrations/0705_cloture_et_lecture.sql`, plus client changes in
`src/hooks/{stock,reception,commandes}.ts` and `src/screens/stock/Stock.tsx`, plus five new
tests in `tests/rls.test.ts`.

**NEW-1, the blocker.** Wave 4 finding 2 was a **column level** complaint: it named
`montant`, `iban_lu`, `preuve_virement`, `devis_fichier`, `facture_fichier` and
`prix_achat_g`. `0703` answered it by denying the whole row, and its own header claimed
"LUMECAV's Parcours, Colis, Scan and Stock screens are unaffected". They were not: every
phase B screen reads `commande` and `ligne` through plain PostgREST.

0705 adds three security definer views, `commande_lisible`, `ligne_lisible` and
`avoir_lisible`, which redact per column at runtime through `app.peut_voir('A')` and leave
the rows visible. The 28 read sites moved onto them; every write still goes to the base
table under its own policy, and the base table policies stay exactly as `0703` left them.

Two things worth knowing before touching this:

- **Row visibility is not the sensitive axis.** Screen Q, Mon poste, is held by all six
  roles and `useTaches()` reads `commande` for the supplier name on each task card, so
  every role legitimately needs the row. That is why the views carry no `where`.
- **A view column is always nullable to the type generator**, because Postgres cannot
  prove NOT NULL through a view. Every read site therefore carries `.returns<T>()` naming
  the table's own row type, and `useLignesStock` has an explicit `LigneStockSelect`. Those
  annotations are load bearing: drop one and 30 type errors come back.

**NEW-3.** `bool_and` skips NULL inputs rather than propagating them, so one settled line
and one uncontrolled line gave `true` and the order closed early. The existing
`v_ok is not true` guard only fired when *every* line was uncontrolled. Fixed with
`coalesce(..., false)` per row, which matches `peutCloturer`'s `if (!reglee) return false`.

**NEW-4.** Rather than re-author four large function bodies, the assertion moved to its own
name: `verifier_cloture_client` asserts then delegates, `verifier_cloture` is the shared
path the four internal callers already resolve to, and the tracing moved down into it so a
closure is recorded however it was triggered. `verifier_cloture` is revoked from
`authenticated` outright, which is stronger than the assertion it replaces.

**0705 is idempotent** and can be re-applied against a live stack, which matters because it
contains two `alter function ... rename`. They sit inside a `do` block guarded on
`verifier_cloture_impl` still existing.

### Evidence, not assertions

Each of these was verified, not assumed:

- NEW-3: in a rolled back transaction, one settled line plus one uncontrolled line leaves
  the order at `Réception en cours`; settling the second closes it.
- NEW-1 at the data layer: LUMECAV reads 5 `commande` and 7 `ligne` rows through the views
  with all five money columns and `prix_achat_g` null; Lukasz, Karol and Admin see values.
- NEW-1 at the screen: signed in as LUMECAV, screen E went from "Aucune commande attendue"
  to listing Alpine Hemp / CMD-2026-013 with its tracking and its line.
- **The new guard was proved to fail.** Re-introducing the row denial behind a wrapper view
  made three of the five new tests go red; restoring 0705 made them green again. A test
  that has never been seen to fail is not a regression guard, and wave 5 shipped this exact
  bug behind 268 green tests because `rls.test.ts` recorded the zero-row result as the
  expectation.

### Wave 6 results, 2026-09-22

`docs/review-wave6.md` and `docs/verification-wave6.md`. Both lanes ran read-only: no
`vitest`, no `db reset`, no source change, and the baseline was verified identical before
and after each pass.

**Code review: FAIL on one thing.** 15 of the 16 wave 4 findings are genuinely closed. The
blocker is `NEW-1`: `0703` moved the `commande` / `ligne` / `avoir` SELECT policies to
`app.peut_voir('A')`, which is the right rule, but the client was never moved to the
security definer path that replaces it. LUMECAV now reads **0 rows** from `commande` and
`ligne`, so screens E, F, G, H, J, L, M, O and the panels U embeds on LUMECAV's own steps
are empty or throwing. The whole of phase B is dead for the one role that performs it.
Confirmed live at two layers: REST returns 0 rows as LUMECAV while Lukasz gets 5 and 7, and
screen E renders "Aucune commande attendue" while CMD-2026-013 sits at `Expédié`.
`tests/rls.test.ts` asserts the zero-row behaviour as the expectation, which is why 268
green tests did not see it. Plus nine smaller findings, `NEW-2` to `NEW-10`.

**Fidelity: FAIL, but not on the wave 4 blocker.** That is closed, 26 of 29 actionable wave
4 findings are closed, eleven of twenty-one screens are faithful to the last label and
control, and the 21 x 6 matrix still has exactly one differing cell (N / Jay, decision C2).
Fifteen new divergences, `W6-1` to `W6-15`, two of them functional: `W6-9` sets
`window.location.hash` under a `createBrowserRouter`, so the button does nothing, and
`W6-10` inverts the batch emplacement condition, so the real value never shows and the
placeholder shows in its place. Both verified in source.

The fidelity lane also added a **table-header pass** to its method, which is what found
`W6-1` and `W6-7`. A label pass cannot see a column that is not there. Keep the header pass
in every fidelity run from here on.

### Gates, all green after wave 7

```
npx tsc --noEmit              No errors
npx eslint .                  No issues
./node_modules/.bin/vitest run    7 files, 273 tests, all green
./node_modules/.bin/vite build    succeeds
```

Database at the clean seeded baseline: `commande=5 ligne=7 reception=0 sachet=99
acces=126 mouvement=315 vente=50`, CMD-2026-009 to 013, 013 at `Expédié`. The dashboard
at `/dashboard.html` checks this for you and says "baseline clean" or "baseline drifted".

No em dash anywhere outside `docs/reference/`. No role literal in a permission check
outside `src/lib/acces.ts`, `src/lib/session.ts` and the one documented C1 exception.

---

## Start of session checklist

```bash
cd E:\Saad\Lumecav
docker ps --filter "name=supabase" --format "{{.Names}}"     # expect 11 containers
```

If fewer than 11, the stack is partially down and the app will not work:

```bash
export DOCKER_API_VERSION=1.45
./node_modules/supabase/bin/supabase.exe stop --no-backup
./node_modules/supabase/bin/supabase.exe start
./node_modules/supabase/bin/supabase.exe db reset
```

Then `./node_modules/.bin/vite` and open **http://localhost:5173/dashboard.html**, which
checks every service, tells you whether the database is still at the baseline, and signs
you into the app as any of the six roles in one click. Failing that, sign in at `/login`:
six accounts, one per role, password `lumecav`, `lukasz@`, `karol@`, `lumecav@`,
`gauthier@`, `jay@`, `admin@`, all `@lumecav.local`.

If the dashboard shows the Edge Function red, run `npm run edge:sync`.

### Environment gotchas that will waste your time if you do not know them

All four are in `CLAUDE.md` too.

1. **`npx` misresolves local binaries here.** `npx vite` reports "Missing script: vite".
   Use `./node_modules/.bin/vite` and `./node_modules/.bin/vitest`. `npx tsc` and
   `npx eslint` do work.
2. **`DOCKER_API_VERSION=1.45` is required**, set persistently via `setx`. Docker Desktop
   is 29.7.2 (API 1.55, min 1.40) and Supabase CLI v1.226.4 cannot create containers
   against the newer API. Without it you get "network supabase_network_Lumecav not found",
   then "No such container: supabase_storage_Lumecav".
3. **`[analytics] enabled = false`** in `supabase/config.toml`. The vector log collector
   cannot reach the Docker socket on Docker Desktop for Windows, stays unhealthy, and
   aborts every start. It is the logflare pipeline only, nothing business-critical.
4. **The Supabase CLI is pinned to v1.226.4 deliberately.** The `supabase@2.x` npm package
   installs without its `dist/supabase.js`. Do not bump it without checking the binary
   actually lands in `node_modules/supabase/bin/`.

Also: `supabase start` applies migrations and tears the whole stack down if one fails, so
iterate with the stack up and `db reset`.

---

## The local dashboard

`public/dashboard.html`, served by Vite at **http://localhost:5173/dashboard.html**. One
static file, no dependencies, no build step. It is the single entry point for looking at
the stack and driving it by hand:

- **Services**: live probe of Vite, Kong, GoTrue, the parcours Edge Function, Studio and
  Inbucket. The Edge Function probe distinguishes a 503 (module not mounted) from a 401
  (alive and correctly refusing an unauthenticated call).
- **Database**: signs in as Admin over HTTP and reads row counts through the real RLS
  path, no service key anywhere. It compares them against the seeded baseline and says
  **baseline clean** or **baseline drifted**, which is rule 2 below made visible. Then the
  five orders with statut, mode, montant, and deep links to Studio's table editor, SQL
  editor and auth users.
- **Sign in as**: the six accounts. "Open app" signs in for real and writes the session
  into this origin's localStorage, so the CRM opens already authenticated as that person.
  Copy buttons are the fallback if the supabase-js storage key ever moves.
- **Access matrix**: signs in as all six roles in turn and reads each one's own rows out
  of `acces` through RLS, rendering the live 21 x 6 grid. The last row calls the Edge
  Function as each role, which is how you see the redaction working: Lukasz, Karol and
  Admin get 4 orders, LUMECAV gets 1, Gauthier gets 0, Jay gets 403.
- **Screens**: all 21, deep linked. The parameterised ones say so; C is filled in with a
  real order id once the orders load.
- **Commands**: copy buttons for the gates, the reset, the edge sync and psql.

Two things to know. It lives in `public/`, so `vite build` copies it into `dist/`; strip it
before this ever leaves the machine. And it hardcodes the local anon key and the seeded
dev password, both of which are the fixed values every local Supabase CLI prints and are
only valid against 127.0.0.1.

`.env.local` is also now present (gitignored) with the anon key, without which the app
could not sign in at all.

---

## The parcours Edge Function 503: fixed

**Status: fixed on 2026-09-22. Screens T and U work for LUMECAV and Gauthier again.**

The diagnosis in the wave 5 report was right and the fix turned out to be smaller than any
of the three options listed there. `docker inspect` on the edge runtime container shows it
bind-mounts exactly one path:

```
E:\Saad\Lumecav\supabase\functions  ->  /Saad/Lumecav/supabase/functions   (read only)
```

The destination mirrors the host path with the drive letter stripped, the working
directory is `/Saad/Lumecav`, and the runtime is started with `customModuleRoot = ""`,
which means it will load a module from any local path. So the function's relative import
resolved to `/Saad/Lumecav/src/domain/parcours.ts`, a path that simply did not exist inside
the container. Nothing was wrong with the module, the import or the CLI's behaviour.

The fix is to put the directory where the container already expects it:

```bash
npm run edge:sync     # docker cp src/domain supabase_edge_runtime_Lumecav:/Saad/Lumecav/src/
```

No source change, no CLI upgrade, no inverted module ownership. `db:start` and `db:reset`
both chain it, so the only time you run it by hand is after bringing the container up some
other way. **It does not survive the container being recreated**, which is why the
dashboard probes for the 503 and tells you to run it.

ponytail: the container path is hardcoded because it mirrors this checkout's location. If
the repo moves, read the real one back with
`docker inspect supabase_edge_runtime_Lumecav --format '{{.Config.WorkingDir}}'`.

Verified end to end: the function returns 401 unauthenticated, serves the redacted list to
LUMECAV, 403s Jay, and screen U renders "Alpine Hemp / CMD-2026-013 / Expédié / Colis reçu"
as LUMECAV in the browser.

<details>
<summary>What the wave 5 report said, kept for the record</summary>

**The parcours Edge Function returns HTTP 503, so screens U and T are unavailable to
LUMECAV and Gauthier.**

This is deliberate, visible failure rather than a silent one. Before wave 5, `useParcours`
caught any error including a 403 and fell back to deriving the Parcours in the browser,
which fetched every field and then declined to render some of them. That is the
markup-hiding the brief forbids, so the fallback was narrowed. Now it fails loudly with
`Parcours indisponible (HTTP 503)`.

Cause: the pinned CLI does not mount the project root into the edge runtime container, so
`supabase/functions/parcours/index.ts` cannot resolve its relative import of
`src/domain/parcours.ts`. **It is a container mounting detail, not a property of the
module**: the module is genuinely dependency-free and Deno-importable, which the agent
verified separately.

Three fixes, in the order I would try them:

1. Upgrade the pinned CLI to a version that mounts the project root. Cleanest, no source
   change. Blocked today by gotcha 4 above, so check whether a working 2.x tarball exists.
2. Add a bind mount for `src/domain` to whatever brings the stack up.
3. Move the module to `supabase/functions/_shared/parcours.ts` and have
   `src/domain/parcours.ts` re-export it. **Avoid this one.** It inverts which directory
   owns the module for the sake of a container detail.

Full diagnosis in `docs/fix-client-wave5.md` under finding 3.

</details>

---

## The plan: what is left, in order

Wave 8 is the fidelity backlog. Nothing in it is blocked except item 7, which is your
decision, and item 8, which is Lukasz's.

Sources: `docs/verification-wave6.md` section 6 for the `W6-n` items,
`docs/review-wave6.md` for the `NEW-n` items.

| # | Work | Size | Blocked on |
|---|---|---|---|
| 1 | **W6-1** and **W6-7**, the two dropped table columns (C prices, L ventes) | 2 tables + the `Annulée sur le site` control | nothing |
| 2 | **W6-4** and **W6-5** together: `bandeauDerniers()` is the mockup's surface for step 113, the invented `fin de variété proche` pill is not | medium, L and M | nothing |
| 3 | **W6-13**, the second lossy copy of `tableMouvements` on L; **W6-15**, the `who()` chip in three columns | medium, share the N version | nothing |
| 4 | **W6-2, W6-3, W6-8**, then the lows **W6-6, W6-11, W6-12, W6-14** | each small and independent | nothing |
| 5 | **M1**, `m_annuler_dernier` RPC plus "Annuler le dernier scan" | 1 RPC + 1 button | nothing |
| 6 | **NEW-5 to NEW-10** as one C2 and quality pass, with the K nav badge (item below) and the eleven role literals in `0401_rpc_produits.sql` | medium, mostly SQL | nothing |
| 7 | **U6**, the screen U embedded dispatch | ~700-1000 lines, 6 files, 14 step kinds | **your decision** |
| 8 | The six LU-xx deferred decisions | already seamed | Lukasz |
| 9 | Re-diff when Lukasz ships the next spec version | unknown | Lukasz |

Also carried, not yet scheduled: **drop `p_aujourdhui` from the 0200 RPC signatures.** The
client now always fills it from `app.aujourd_hui()` (wave 5), so this is tidying a
signature rather than closing a hole, but the parameter is still there and an arbitrary
date still reaches `journal.quand`, `commande.date_paiement` and `livraison_attendue` if
anything ever calls those RPCs without going through `rpcDate()`.

**Before wave 8 starts, re-run both review lanes against wave 7.** Thirteen files changed,
including three hook files and a migration, and neither lane has seen any of it. That is
the same gap that let wave 5 ship a spec-breaking regression.

### 1. Re-run both review lanes against wave 7 (do this first)

Same shape as wave 6, which is how wave 5's regression was caught. Spawn both in separate
lanes, neither having written the code:

- `oh-my-claudecode:code-reviewer` against `docs/review-wave6.md`: confirm NEW-1 to NEW-4
  are closed and that the three views, the 28 `.returns<T>()` annotations and the
  `verifier_cloture` rename introduced nothing new. Pay particular attention to whether any
  read site was missed and still points at a base table, and to whether any **write** was
  wrongly repointed at a view.
- `oh-my-claudecode:verifier` against `docs/verification-wave6.md`: W6-9 and W6-10 only,
  then straight on to the wave 8 items above.

**Constraints for both**, which are not optional and come from real incidents: no
`supabase db reset`, `start` or `stop`; **no `vitest`**, because `inverses.test.ts` and
`rls.test.ts` mutate rows and the fidelity comparison depends on the baseline; SELECT only
through `docker exec -i supabase_db_Lumecav psql`; no browser rendering and no screenshots;
no em dash in the reports.

**Have them write to files and reply with only the word `written`.** Agent reports in this
project keep arriving truncated to a single word in transit; the file is the deliverable.

### 2. The K nav badge

Part of wave 8 item 6, kept here because it is a design decision rather than a fix.

The mockup's `aFaire('K')` is defined purely by role name:
Gauthier counts sheets at `Caractéristiques remplies` and `Nom validé`, Karol counts
`Fiche rédigée`, `En ligne` and `Photos OK` with prices unproposed, Lukasz counts
`prix_etat = 'proposé'`. Decision C2 forbids that shape. Unlike the U and litige cases
there is no step-level `qui2` to read instead, because `transitionsFiche` in
`src/domain/prix.ts` carries no actor list. The clean fix is to add one to
`transitionsFiche`, which makes the badge fall out of the same data the Parcours already
uses. That is a small design change, not a workaround, and it is worth doing properly.

### 3. U6, the screen U embedded dispatch. A real decision, deferred for the user.

The fidelity verifier found a systemic divergence. The mockup's `renderEtapeU` embeds, per
step, **the one block that step is about**: the `paiement` step shows `renderC2` alone, the
`video` step shows `renderGVideo` alone. Our `EcranEtape.tsx` embeds **the whole underlying
screen** on 15 of 19 step kinds.

Estimated in `docs/fix-client-wave5.md` under "U6: how big is it". It means extracting
twelve blocks into exported components with narrow props, out of `FicheCommande.tsx`
(~1050 lines), `ReceptionCommande.tsx` (~500), `NouvelleCommande.tsx` (~445), `Litiges.tsx`
and `CommandesAttendues.tsx`, plus two blocks that do not exist as components at all, plus
five missing French strings and a `Pas reçu` button.

Two things make it more than a mechanical extraction: each block needs the rows it renders
while `VueParcours` carries only a redacted step list, and the blocks currently get their
data by being whole screens. **This is the largest single piece of remaining work and the
user has not yet decided whether to take it.** Ask before starting it.

### 4. Then the fidelity backlog

Items 1 to 6 of the plan table above. `docs/verification-wave6.md` section 6 ranks all
fifteen `W6-n` divergences and quotes both the mockup line and ours for each, so that file
is the working list; this one does not repeat it.

One method note from that lane, worth keeping: it added a **table-header pass** (extract
every `<tr>` of pure `<th>` from a mockup range, compare column counts against the React
module). That is what found W6-1 and W6-7, two dropped columns in screens wave 4 had
already cleared as faithful. A label pass is structurally blind to a column that was never
written, because there is no string to compare. Keep the header pass in every fidelity run.

---

## How this project is built: rules that came out of real failures

Full reasoning in `PLAN.md` section 8 and in the memory file
`feedback-parallel-agent-orchestration`.

1. **The database is orchestrator-only.** No agent runs `supabase db reset`, `start` or
   `stop`. Two agents doing it concurrently raced and briefly wiped the schema. Agents read
   freely with psql and re-apply only their own migration:
   `docker exec -i supabase_db_Lumecav psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f - < supabase/migrations/07xx_....sql`
   That is idempotent because RPC migrations hold only `create or replace function` and
   `grant`, and it errors on a stray `create table`, which is a useful check in itself.
2. **A shared database is shared data, not just a shared schema.** An agent smoke-testing a
   happy path drove a seeded order to `Clôturée` and invalidated the baseline every later
   check compares against. Reset before any fidelity review.
3. **Cross-agent dependencies hide behind incremental applies.** Reception called a helper
   Stock had defined in a later-numbered migration. Every incremental apply passed because
   the object already existed; only a clean replay exposed it. Treat `db reset` as the
   source of truth.
4. **Keep the two review lanes separate.** The code reviewer reads for correctness against
   intent and cannot catch an error in the brief itself. The fidelity verifier compares
   against the artifact and caught one: my wave 1 brief claimed the mockup renders a visible
   `.why` reason line under disabled buttons. That CSS rule is dead in the mockup, the
   markup never uses it, and the wrong sentence propagated to every screen.
5. **A green suite is evidence about the layer it covers and nothing else.** 212 tests
   passed while nine spec-breaking defects sat in SQL, RLS and React components, none of
   which had a single test. Wave 5 added `rls.test.ts` and `inverses.test.ts` for exactly
   that reason.
6. **Order fixes by reachability, not severity.** Wiring the undo button before fixing the
   lossy inverses behind it would have turned two dormant bugs into live data corruption.
   A partial fix can have negative value.

---

## Architecture, the parts worth knowing before you touch anything

### The Parcours is derived, never stored

The single most important decision, `PLAN.md` section 0. The mockup does not store the
step list: `suivi()` walks the order, its receptions, its lines and their product sheets
and emits it, and `dispoDe()` marks each step yellow purely from current row state. There
is no `current_step` column anywhere, which is exactly why "several steps can be yellow at
once" works.

`src/domain/parcours.ts` is that logic, as pure functions over plain rows. It is
**dependency-free on purpose**: no React, no supabase-js, no node builtins, so the same
module runs in the browser, in a Deno Edge Function, and in vitest. ESLint enforces it. A
stray import there breaks the Edge Function at runtime, not at compile time.

### The restricted view is enforced server side

LUMECAV and Gauthier see other people's steps only as a bar reading "En attente de CBDOO".
That is column-level, row-dependent and role-dependent at once, and Postgres column
privileges cannot vary by app role on Supabase because every logged-in user shares the
`authenticated` role. So those two roles get no direct select on `commande`, `ligne`,
`avoir` or `fiche_produit`, and read orders only through the redacting Edge Function. The
client cannot render what the server did not send. See the 503 above.

### Undo versus correction are two different mechanisms

- **`retour()`**, the global button: undoes the connected person's last click, one at a
  time. Refuses when the stack is empty, when something already left the building
  (`externe`), and when someone else acted since, which is a `scope_version` comparison
  under a row lock, not the mockup's in-memory scan. Every mutating RPC records an
  `action_log` row with a narrow `inverse` patch, and `app.appliquer_inverse` is one
  generic applier rather than forty hand-written reversers.
- **"Corriger cette étape"**, per step: reads current state, not a snapshot, and is offered
  as long as the **next step has not started**. It is not blocked by a Slack having gone
  out and not blocked by another actor having acted. Thirteen correctable states, each with
  a test, plus the Scan exception. Step 79, the opening video and présent/absent correctly
  have none.

### No role literals, anywhere

Decision C2. Every screen and panel is gated by the runtime-editable `acces` table through
`peutVoir` / `peutModifier` in the client and `app.peut_voir` / `app.peut_modifier` in SQL.
The only exceptions are `src/lib/acces.ts`, `src/lib/session.ts`, and decision C1 on
`o_choisir` / `o_proposer`, which is commented as such. Wave 4 greps for violations.

When you need to distinguish a role, reach for what that role can actually do. The Parcours
back-button label picks from the matrix, not from a name.

---

## Decisions already made. Do not relitigate without asking.

| | Decision |
|---|---|
| **C1** | The name commit buttons stay LUMECAV-only, even though the task goes to Gauthier. The mockup is right. |
| **C2** | No hardcoded role checks anywhere; the `acces` matrix gates everything. Jay is seeded `modifier` on screen N, the only deviation from the mockup's `accesDefaut()`, and the fidelity check confirms it is the only differing cell in the 21 x 6 matrix. |
| **C3** | `COEF_PRIX` dropped, not ported. It is dead in the mockup. Pricing is LU-17. |
| **C4** | `facture_presente` lives at both order and line level; the payment RPC skips the per-line reset when the order came in invoice-first. |
| **C5** | The retard relance is a no-op after the first task, enforced by the unique index. |
| **A2** | Role is an authenticated identity, not a dropdown. Six seeded accounts, and a dev-only switcher that re-authenticates. |

Still open, and carried deliberately rather than resolved: **C6**, `stock théorique` versus
`stock physique` have no stated reconciliation rule and the écart never alerts (LU-19).
Both numbers are displayed, alerts key off the physical one. That is the spec's gap.

---

## The six deferred blockers, all seamed and placeheld

Each renders an `EnAttenteDeLukasz` panel where the decision would go.

| Code | Missing | Where |
|---|---|---|
| LU-06 | Box map, "cartographie du box" | L, M (steps 97, 98, 111) |
| LU-13 | Order export automation | L (107) |
| LU-17 | Pricing logic, owner named "Pépé" | K (87) |
| LU-18 | Product swap flow | N (101, 103, 104) |
| LU-19 | Shrinkage gap thresholds | M, L (101, 102) |
| LU-20 | Photo and Drive process | G, H, K (77, 78, 86) |

---

## Where everything lives

```
PLAN.md                     the contract: schema, routes, state machines, undo, waves
HANDOFF.md                  this file
public/dashboard.html       the local control dashboard, /dashboard.html on the dev server
.env.local                  gitignored, holds the local anon key the app signs in with
CLAUDE.md                   project rules, roles, menus, status flows, env gotchas
docs/phases/                per-phase behaviour specs, the 116 steps
docs/reference/             verbatim mockup extracts + README mapping lines back
docs/review-wave4.md        16 findings, 9 spec-breaking
docs/verification-wave4.md  screen-by-screen fidelity A to U, permission matrix
docs/fix-sql-wave5.md       what the SQL fix lane changed
docs/fix-client-wave5.md    what the client fix lane changed, plus U6 estimate
docs/review-wave6.md        NEW-1 to NEW-10, and the 16 wave 4 findings re-checked
docs/verification-wave6.md  W6-1 to W6-15 ranked, the wave 8 working list
src/domain/                 pure, dependency-free: parcours, verdict, stock, prix, constants
src/screens/                commandes/ reception/ produits/ stock/ transverse/
supabase/migrations/        0001-0010 schema, 02xx-06xx RPCs by slice, 07xx fix waves
                            0705 is wave 7: the closure gate and the three redacting views
tests/                      7 files, 273 tests
```

Routes are generated from one `ECRANS` table in `src/components/ecrans.ts` via
`import.meta.glob`, so adding a screen module at the right path lights up its route with no
edit to `src/router.tsx`.
