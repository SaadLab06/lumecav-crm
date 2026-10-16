# Local development setup (Windows first)

Goal: the CRM running on your machine against a local Supabase stack with demo data, all
tests runnable. Nothing here touches production. Sources: `HANDOVER.md` section 6,
`HANDOFF.md` ("Start of session checklist", "Environment gotchas"), `CLAUDE.md` ("Local dev
environment"), `PLAN.md` section 7, `package.json`, `supabase/config.toml`.

## 1. Prerequisites

| Tool | Version used by Saad | Notes |
|---|---|---|
| Windows 10/11 with **CPU virtualization enabled in the BIOS/UEFI** | | Docker needs it. On 2026-10-16 Docker could not start on Saad's laptop because virtualization was off (commit `a092fed` message and `HANDOFF.md` of the seven commits not yet in this copy, see [README.md](README.md); the wave 15 report of `355d542` also says "No Docker on the laptop") |
| Docker Desktop, WSL2 backend | 29.7.2 (API 1.55) | Runs the local Supabase stack |
| Node.js + npm | 24.11.1 | Vitest 4 needs Node 20, 22 or 24 and later (`SECURITY_AUDIT.md`, L-4 plan). No `engines` field or `.nvmrc` in the repo |
| Git for Windows (Git Bash) | | All `.sh` scripts and the `export` lines below run in Git Bash. Also provides `gpg`, `ssh`, `tar`, `curl` |
| Python 3 | | Only for docs, labels, the team guide and the J0 tool |
| (optional) a Postgres client | | `psql` or DBeaver against `127.0.0.1:54322` |

No account, API key or paid service is needed for local work (`PLAN.md` section 7): the
`fixtures` AI driver returns canned document reads.

## 2. Install

In Git Bash:

```bash
git clone https://github.com/france-cbdoo/lumecav-crm.git
cd lumecav-crm
npm install
./node_modules/supabase/bin/supabase.exe --version     # must print 1.226.4
```

If the last line fails, the Supabase CLI binary did not land in `node_modules/supabase/bin/`.
It is pinned exactly at 1.226.4 on purpose (`supabase@2.x` installs without its binary,
`CLAUDE.md`); do not bump it.

Clone location matters for one script: see section 5 ("edge:sync").

## 3. Two environment workarounds (required on Windows)

1. Docker's API is newer than the pinned CLI understands. Set this once, persistently, in
   PowerShell, then open a new terminal:

   ```powershell
   setx DOCKER_API_VERSION 1.45
   ```

   Or prefix each Git Bash session with `export DOCKER_API_VERSION=1.45`. Without it
   `supabase start` fails with "network supabase_network_Lumecav not found", then "No such
   container: supabase_storage_Lumecav" (`HANDOFF.md`, gotcha 2).
2. `[analytics] enabled = false` is already set in `supabase/config.toml`: the log collector
   cannot reach the Docker socket on Docker Desktop for Windows and would abort every start.
   Leave it.

## 4. Configure

```bash
cp .env.example .env.local
```

`.env.local` (gitignored) holds:

```
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_ANON_KEY=<printed by supabase start, step 5>
VITE_SLACK_DRIVER=log
VITE_STORAGE_DRIVER=supabase
VITE_WP_DRIVER=noop
VITE_AI_DRIVER=fixtures
```

Optional for local work: `VITE_MFA_DEV_OFF=1` treats every account as not obliged to use 2FA
at sign-in in a dev build (`src/components/MfaPortail.tsx`). Since migration `0744` the
sign-in obligation is off anyway (`app.reglage_2fa.obligatoire = false`); the server's aal2
gates on sensitive actions are not affected by either. The `_SECRETS` part of the handover
package also has Saad's `Lumecav/.env.local`, which holds only local demo values
(`HANDOVER.md` section 8).

Every variable is described in [configuration.md](configuration.md).

## 5. Start the local stack

```bash
export DOCKER_API_VERSION=1.45            # if not set persistently
./node_modules/supabase/bin/supabase.exe start
```

The first start pulls images (several minutes), applies all 59 migrations and loads
`supabase/seed.sql`. It prints the API URL and the anon key: paste the anon key into
`.env.local`. If a migration fails, `supabase start` tears the whole stack down; iterate with
the stack up and `supabase db reset` instead (`CLAUDE.md`).

Check: `docker ps --filter "name=supabase" --format "{{.Names}}"` should list 11 containers
(`HANDOFF.md`, "Start of session checklist"). Fewer means the stack is partly down:

```bash
./node_modules/supabase/bin/supabase.exe stop --no-backup
./node_modules/supabase/bin/supabase.exe start
./node_modules/supabase/bin/supabase.exe db reset
```

### edge:sync (the `parcours` function needs it)

The `parcours` edge function imports `src/domain/parcours.ts`, which the CLI does not mount
into the edge container. `npm run edge:sync` copies `src/domain` into the container
(`npm run db:start` and `npm run db:reset` run it for you). The script hardcodes
`/Saad/Lumecav/src/`, the container path that mirrors Saad's checkout `E:\Saad\Lumecav`. In
any other folder:

```bash
docker inspect supabase_edge_runtime_Lumecav --format '{{.Config.WorkingDir}}'
# e.g. /work/lumecav-crm  ->  then:
docker cp src/domain supabase_edge_runtime_Lumecav:/work/lumecav-crm/src/
```

(Or clone the repo to `E:\Saad\Lumecav` so the script works as is.) It does not survive the
container being recreated; when screen U answers "Parcours indisponible (HTTP 503)", run it
again (`HANDOFF.md`, "The parcours Edge Function 503").

### Local addresses (`supabase/config.toml`)

| Service | Address |
|---|---|
| API (PostgREST, auth, storage, functions) | `http://127.0.0.1:54321` |
| Postgres | `127.0.0.1:54322`, user `postgres` (local CLI default credentials) |
| Studio | `http://127.0.0.1:54323` |
| Inbucket (captured emails) | `http://127.0.0.1:54324` |
| Containers | names end in `_Lumecav` (project id), e.g. `supabase_db_Lumecav` |

## 6. Run the app

```bash
./node_modules/.bin/vite          # or: npm run dev
```

- App: `http://localhost:5173`
- Control dashboard: `http://localhost:5173/dashboard.html` (`public/dashboard.html`): probes
  every service, says "baseline clean" or "baseline drifted" against the seed, shows the live
  access matrix, deep links to the 21 screens, and signs you in as any role in one click.
- Accounts: six seeded logins `lukasz@lumecav.local`, `karol@`, `lumecav@`, `gauthier@`,
  `jay@`, `admin@` (all `@lumecav.local`). The shared local password is set in
  `supabase/seed.sql` (section 1) and `src/lib/session.ts` (`MOT_DE_PASSE_DEV`); it is a
  public local-only value, never used in production.
- In a dev build the top bar has a "Je suis" switcher that signs in as another role.

On Saad's machine `npx vite` printed "Missing script: vite"; call the binaries in
`node_modules/.bin/` directly (`npx tsc` and `npx eslint` worked).

## 7. Run the checks

```bash
npm run verify                                     # typecheck + vitest + lint + build
./node_modules/supabase/bin/supabase.exe test db   # pgTAP, 15 files
./node_modules/supabase/bin/supabase.exe db reset && npm run edge:sync
npm run test:scenario                              # spec steps 1 to 70; reset again afterwards
```

- Vitest runs files one at a time because they share the local database. Many need the stack
  up; four tests need pg_cron and skip without it (`HANDOFF.md`, wave 14).
- Edge-function tests (`tests/comptes.test.ts` and others) run fully only with
  `LUMECAV_FUNCTIONS` pointing at a served runtime: `docs/wave14/comptes.md`, "Serving the
  function locally".
- `tests/comptes.test.ts` temporarily removes and restores Admin's and Jay's TOTP factors: a
  browser signed in as Admin is signed out by a test run.
- Reset before any manual review: a happy-path click-through changes the seeded data every
  other check compares against (`HANDOFF.md`, rule 2).

## 8. Python tools (optional)

There is no `requirements.txt`. The imports (`HANDOVER.md` section 6):

```bash
python -m pip install markdown python-docx Pillow reportlab openpyxl segno
python -m pip install pymupdf opencv-python zxing-cpp numpy     # label self-check only
```

| Tool | Command |
|---|---|
| Spec brief | `python docs/build.py` then `python docs/verify.py` (must print `FINAL: OK`) |
| Bag labels | `python docs/etiquettes/generer.py --help`; see `docs/etiquettes/README.md` |
| J0 import self test | `python deploy/stock-j0.py --selftest` (must print `SELFTEST PASSED`). J0 is done; the tool is kept as a record, and the copy on this `main` is the older v2-3 version ([README.md](README.md)) |
| Team guide | `python docs/guides/premiere-reception/build_guide.py` |

## 9. Known local problems

| Symptom | Fix |
|---|---|
| Storage answers 502 after `db reset` | `docker restart supabase_kong_Lumecav` |
| Ports 54321/54322 unreachable, stack "up" | Windows WinNAT reserved 53998 to 54997: as admin `net stop winnat` then `net start winnat`, restart the stack |
| Screen U "Parcours indisponible (HTTP 503)" | `npm run edge:sync` (section 5) |
| Asked for an authenticator code after a reset | `db reset` wipes TOTP factors; aal2 actions (Accès, cancelling an order, Comptes) need a code: enrol a test phone again. `VITE_MFA_DEV_OFF=1` only lifts the imposed sign-in panels |
| Docker Desktop does not start | Enable CPU virtualization in BIOS/UEFI and WSL2 |

More in [troubleshooting.md](troubleshooting.md).
