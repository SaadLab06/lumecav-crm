# LUMECAV CRM: handover

> **About this repo copy** (GitHub org `france-cbdoo`, 2026-10-16): copied from `SaadLab06/lumecav-crm` with all branches and tags.
> Work that existed only on Saad's machine was pushed to: `handover/uncommitted-2026-10-16`.
> Credentials, raw customer data and large binaries are NOT in this repo; they are in the offline handover package (`_HANDOVER` zips; `_SECRETS` is shared separately). Wherever this doc says "this zip" or "SECRETS.zip", it means that package.

> Internal order-to-stock CRM (React + self-hosted Supabase + n8n) for the LUMECAV / CBDOO CBD wholesale operation, live at https://lume33.cloud on a Hostinger VPS. Client: LUMECAV / CBDOO (owner and decision maker: Lukasz). Status: live. Last activity: 2026-09-29 (last commit `1ff8e61`).

Read this first, then `Lumecav/HANDOFF.md` (the detailed live status, written for the next developer), then `Lumecav/deploy/ACCESS.md` and `Lumecav/deploy/README.md`. `PLAN.md` is the original build contract. Where they disagree, `HANDOFF.md` is newer than `PLAN.md`.

## 1. What it is

- Replaces a manual tracking spreadsheet. Covers the whole chain: supplier quote, payment, parcel reception, quality control, product naming, product page on WordPress/WooCommerce (read only), stock split between the local warehouse and a rented storage box, sales and restock alerts (`CLAUDE.md`).
- It is a faithful rebuild of documents written by Lukasz (in French, kept verbatim in `docs/reference/sources/`): the spec `phase-a-crm-horizontal-v2-58-2.html` (116 numbered steps x 10 actor lanes), the clickable mockup `crm-lumecav-maquette-31.html` (21 screens keyed A to U), and for stock `pipeline-stock-v1-10.html` + `crm-stock-maquette-06.html`, which win over v2-58 for stock. The UI is in French. The spec's last lane is named "Saad": developer instructions. The successor takes that role.
- Six roles, each a real login: Lukasz (owner), Karol (buying, pricing, after-sales), LUMECAV (warehouse, receives parcels), Gauthier (naming, SEO, copy), Jay, Admin. Screen rights come from the runtime-editable `acces` table, never from hardcoded role checks (decision C2).
- Architecture points you must know before touching it (`HANDOFF.md`, "Architecture"):
  - The "Parcours" (step list of an order) is derived, never stored: `src/domain/parcours.ts`, pure and dependency free, also run inside the Deno edge function `parcours`. A stray import there breaks the edge function at runtime.
  - LUMECAV and Gauthier only see redacted data: through the `parcours` edge function and the security definer views `commande_lisible`, `ligne_lisible`, `avoir_lisible`.
  - Writes go through RPCs only (migration `0712`); every mutating RPC logs an `action_log` row used by the global "Retour" (undo) button. "Corriger cette étape" is a separate per-step correction.
  - Stock is one append-only ledger table `mouvement` (UPDATE/DELETE refused by trigger); stock is computed in SQL views `v_stock` and `v_reachat`.

## 2. Status: where it stands

- **Live in production.** Go-live 2026-09-25 (`deploy/mise-en-service.sh`: demo data purged, real clock on). Test data removed from production 2026-09-28 (`deploy/nettoyage-test.sh`), counters reset so the next real order is CMD-2026-001. Wave 14 deployed 2026-09-29 (`HANDOFF.md`). Migration `0744` (mandatory 2FA at sign-in turned into a switch, off by default) was applied on the VPS by Saad on 2026-09-29 (commit `93b3ca3`).
- **Built but switched off, waiting on Lukasz:** Slack notifications, WooCommerce product ID lookup, sales export from WooCommerce, AI page checks (steps 85 and 92). See section 10.
- **Not done yet:** the J0 stock import (the 1393 existing bags are not in the CRM yet; until then Stock screens say "Inventaire J0 pas encore écrit" and no stock alert fires).
- **Branches:** one local branch `master`, tracking `origin/main`, 0 commits ahead and 0 behind (HEAD `1ff8e61`). No other branches. `master` is the live branch. Production is deployed from this checkout's working tree by `deploy/deploy.sh` (it tars the files on disk, so uncommitted edits would ship too), not from git; there is no CI.
- **Last deploy build:** `dist/` was built 2026-09-29 14:53 against `https://lume33.cloud` (after commits `631e3d3` and `3dc3fd2`), which is what `deploy.sh` does. That it was then published to the VPS is likely but unverified (no deploy log in the folder).
- **Uncommitted changes:** only `.claude/launch.json` (untracked, a local preview config for the Vite dev server; `.claude/` is excluded from the zip). No tracked file is modified. The zipped tracked files therefore equal HEAD; the zip also carries gitignored items that are not in git: `dist/` (last build), `supabase/.temp/` and `supabase/.branches/` (Supabase CLI state, harmless). `.env.local` (gitignored) is in SECRETS.zip.
- **Git worktrees:** only the main one (`E:/Saad/Lumecav`). No stashes.
- **History:** 59 commits, 2026-09-22 to 2026-09-29, all by Saad.
- **Last recorded gates** (from commit messages, not re-run for this handover): pgTAP 1703 PASS, vitest 1179 passed, scenario 54, tsc, eslint and build clean, `npm audit` 0.

## 3. Where it lives

| What | Where | Notes |
|---|---|---|
| CRM (production) | https://lume33.cloud | Domain bought at Hostinger, A record `@` -> 72.62.233.218, Let's Encrypt certificate through Caddy. Older addresses `https://72-62-233-218.sslip.io` and `http://72.62.233.218` no longer serve it. |
| VPS | Hostinger KVM 4, Ubuntu 24.04, IP 72.62.233.218 | `ssh root@72.62.233.218`. Only ports 22, 80, 443 open. Stack under `/opt/lumecav/` (`release/` last upload, `supabase/` compose + `.env`, `n8n/`, `bin/` backup and watchdog scripts, `Caddyfile`). The built app is served from `/srv/lumecav/` by the Caddy container `lumecav-caddy` (`--network host`, certificate in Docker volume `lumecav_caddy_data`). Backups in `/var/backups/lumecav/`, config in `/etc/lumecav/`, host crons in `/etc/cron.d/lumecav-*` (`deploy/remote-install.sh`). |
| Database (production) | Postgres 17 in the Docker container `supabase-db` on the VPS | Self-hosted Supabase (no Supabase Cloud). Uploaded files in the `supabase-storage` container's volume (bucket `fichiers`). Dumps are PG 17 format (`HANDOFF.md`, plan item 3). |
| CRM logins (production) | The six seeded accounts, kept at go-live (`deploy/mise-en-service.sql` keeps `auth.*`) | Seed passwords replaced by random ones at first deploy; list in `/root/lumecav-comptes.txt` on the VPS (`deploy/remote-install.sh`). Whether the live emails are still the seeded `@lumecav.local` ones: unverified. |
| Supabase Studio | http://localhost:8000 through an SSH tunnel | login `lumecav` + `DASHBOARD_PASSWORD` (on the VPS) |
| Postgres | `localhost:5433` through the tunnel | user `postgres.lumecav`, db `postgres` |
| n8n editor | http://localhost:15678 through the tunnel | owner account created on first visit |
| Hostinger panel | https://hpanel.hostinger.com | reboot, snapshots, OS, DNS |

SSH tunnel (from `deploy/ACCESS.md`), left open in its own terminal:

```bash
ssh -N -L 8000:127.0.0.1:8000 -L 5433:127.0.0.1:5432 -L 15678:127.0.0.1:5678 root@72.62.233.218
```

**Git remote:** `origin` = `https://github.com/SaadLab06/lumecav-crm.git` (private). This is Saad's personal GitHub account: the employer cannot access it and it may be deleted. The `.git` folder inside this zip is your full copy of the history. Create a company repository and push `master` to it, then point `deploy/ACCESS.md` at it.

## 4. Tech stack

- **Frontend:** React 18.3, TypeScript 5.6, Vite 6.4.3, React Router 7.18, TanStack Query 5, Zustand 5, Tailwind CSS 3.4, `qrcode-generator`, `@fontsource/archivo`. Entry `index.html` -> `src/main.tsx`; routes are generated from the `ECRANS` table in `src/components/ecrans.ts`.
- **Backend:** self-hosted Supabase (the official docker compose, fetched from github.com/supabase/supabase at first deploy): Postgres (PG 17 on the VPS per `HANDOFF.md`; local CLI config `major_version = 15`), PostgREST, GoTrue with TOTP MFA, Storage (bucket `fichiers`), pg_cron, Envoy gateway (`supabase-envoy`). 59 SQL migrations `supabase/migrations/0001` to `0744`. Five Deno edge functions: `parcours`, `lire-document`, `comptes`, `woo-produit`, `verifier-fiche`.
- **Automation:** n8n 2.40.5 + `n8n-runners` on the VPS (`deploy/n8n/`), five workflows in `deploy/n8n/workflows/`.
- **OCR:** Mistral OCR, called from n8n.
- **Web server:** Caddy 2 (container `lumecav-caddy`), HTTPS, security headers, CSP.
- **Tests:** Vitest 4.1.11 (`tests/`, 46 test files), pgTAP (`supabase/tests/`, 15 files), ESLint 9.
- **Tooling:** Supabase CLI pinned exactly at 1.226.4 (npm devDependency). Bash deploy scripts run from Git Bash. PowerShell scripts for the laptop backup pull. Python 3 scripts for docs, labels and the J0 import.

## 5. Folder map

| Path | What |
|---|---|
| `HANDOFF.md` | Live status, waves 0 to 14, what is left, environment gotchas. Start here. |
| `PLAN.md` | Original contract: schema, routes, state machines, undo, build order. |
| `SECURITY_AUDIT.md` | Security audit and the status of every finding (phase 2 and wave 14). |
| `CLAUDE.md` | Project rules, roles and menus, status flows, local env workarounds. |
| `src/domain/` | Pure business logic (parcours, verdict, stock, prix, delais, constants). Shared with the edge function. |
| `src/screens/` | Screens by area: `commandes/`, `reception/`, `produits/`, `stock/`, `transverse/`. |
| `src/components/`, `src/hooks/`, `src/lib/` | UI primitives, data hooks (one per area), session, access, scan, labels. `src/lib/types.generated.ts` is generated by `npm run db:types`. |
| `src/adapters/` | Drivers for Slack, storage, WordPress, AI, chosen by `VITE_*_DRIVER`. |
| `supabase/migrations/` | Schema and RPCs. 0001 to 0010 schema, 02xx to 06xx RPCs, 07xx fix waves. Check a number is free before adding one. |
| `supabase/functions/` | The five edge functions. |
| `supabase/tests/` | pgTAP tests. |
| `supabase/seed.sql`, `supabase/config.toml` | Local demo seed (six accounts) and local CLI config. |
| `tests/` | Vitest suites (many need the local stack running). |
| `public/dashboard.html` | Local dev control dashboard (one-click sign in as any role). Removed from the build by `deploy.sh`. |
| `deploy/` | Whole VPS kit: `deploy.sh`, `remote-install.sh`, `Caddyfile`, `ACCESS.md`, `README.md`, `backup/`, `veille/` (watchdog), `n8n/`, `*-install.sh`, J0 tools, cleanup and go-live scripts. |
| `docs/` | Analysis and reports: `phases/` (per-phase spec in English), `reference/` (mockup extracts and the source documents), `wave10/` to `wave14/` (lane reports), `gaps.md`, `integrations.md`, `etiquettes/` (bag label generator), `guides/` (team guide), `test-e2e/` (end-to-end test guide). |
| `dist/` | Last production build (2026-09-29). Rebuilt by every deploy. |

## 6. Run it locally

**Prerequisites** (versions are those used on Saad's machine): Node 24.11.1 (Vitest 4 needs Node 20, 22 or 24+), npm, Docker Desktop (29.7.2), Git Bash on Windows, Python 3 only for the docs/labels/J0 scripts. There is no `requirements.txt`; the imports are `markdown` (`docs/build.py`), `python-docx` and `Pillow` (`docs/guides/premiere-reception/build_guide.py`), `reportlab`, `openpyxl`, `segno` (`docs/etiquettes/generer.py`), `openpyxl` (`deploy/stock-j0.py`), and optionally `PyMuPDF`, `numpy`, `opencv-python`, `zxing-cpp` for the label self-check in `generer.py`.

```bash
npm install                      # also installs the Supabase CLI 1.226.4 binary
cp .env.example .env.local       # or take Lumecav/.env.local from SECRETS.zip (local demo values only)
export DOCKER_API_VERSION=1.45   # needed when Docker's API is newer than the pinned CLI supports
npm run db:start                 # supabase start (applies migrations + seed) && edge:sync
npm run dev                      # Vite on http://localhost:5173
```

- Paste the anon key printed by `supabase start` into `VITE_SUPABASE_ANON_KEY` if you started from `.env.example`.
- Local ports (`supabase/config.toml`, project id `Lumecav`): API 54321, Postgres 54322, Studio http://127.0.0.1:54323, Inbucket (test mail) 54324. Container names end in `_Lumecav` (for example `supabase_db_Lumecav`).
- Open http://localhost:5173/dashboard.html: checks every service and signs you in as any of the six seeded accounts (`lukasz@`, `karol@`, `lumecav@`, `gauthier@`, `jay@`, `admin@`, all `@lumecav.local`; the local password is in `supabase/seed.sql` and `HANDOFF.md`, "Start of session checklist").
- Seeded Lukasz and Admin may ask for a TOTP code; set `VITE_MFA_DEV_OFF=1` in `.env.local` to skip it in dev.

Scripts from `package.json`:

| Command | What |
|---|---|
| `npm run dev` / `build` / `preview` | Vite dev server, typecheck + build, preview |
| `npm run db:start` / `db:stop` / `db:reset` | Local Supabase stack (reset re-applies all migrations and the seed) |
| `npm run db:diff` / `db:types` | Schema diff, regenerate `src/lib/types.generated.ts` |
| `npm test` / `npm run test:scenario` / `npm run test:watch` | Vitest, the steps 1 to 70 scenario, watch mode |
| `npm run lint` / `typecheck` / `verify` | ESLint, tsc, and `verify` = typecheck + vitest + lint + `vite build` (it does not run pgTAP or the scenario) |
| `npm run edge:sync` | Copies `src/domain` into the edge runtime container |
| `./node_modules/.bin/supabase test db` (no npm script) | pgTAP suites in `supabase/tests/` (on Windows Saad called `./node_modules/supabase/bin/supabase.exe test db`) |

Gotchas (all in `HANDOFF.md` and `CLAUDE.md`):

- `edge:sync` copies into `/Saad/Lumecav/src/` inside the container because that path mirrors the checkout location `E:\Saad\Lumecav`. If you unzip elsewhere, read the real path with `docker inspect supabase_edge_runtime_Lumecav --format '{{.Config.WorkingDir}}'` and adjust the script, otherwise the `parcours` function answers 503.
- On Saad's machine `npx` misresolved local binaries; he used `./node_modules/.bin/vite`, `./node_modules/.bin/vitest` and `./node_modules/supabase/bin/supabase.exe`.
- `[analytics] enabled = false` in `supabase/config.toml` is required on Docker Desktop for Windows. Do not bump the Supabase CLI without checking its binary lands in `node_modules/supabase/bin/`.
- After `db reset`, storage may answer 502 until `docker restart supabase_kong_Lumecav`.
- If Windows reserves ports 53998 to 54997 (WinNAT), run `net stop winnat` then `net start winnat` as admin.
- `docs/brief.html` is generated: edit `docs/phases/` or `docs/template.html`, then `python docs/build.py` and `python docs/verify.py` (must print `FINAL: OK`).

## 7. Deploy

From the repo root, in Git Bash, with key-based root SSH to the VPS:

```bash
npm install                      # once: deploy.sh builds with ./node_modules/.bin/vite (node_modules is not in the zip)
npm run verify                   # deploy.sh runs no typecheck or tests itself
bash deploy/deploy.sh root@72.62.233.218
```

Prerequisites (`deploy/deploy.sh`, `deploy/README.md` section 0): `ssh`, `tar` and `curl` in Git Bash, and a key the VPS accepts for root without a prompt (`deploy.sh` first runs `ssh -o BatchMode=yes` and stops otherwise). On Saad's laptop the key `~/.ssh/lumecav_vps` was selected through an entry in his `~/.ssh/config`, which is not in this folder: add your own key to the VPS and either add a `Host 72.62.233.218` entry with `IdentityFile` or load it in `ssh-agent`.

What it does (`deploy/deploy.sh`, `deploy/remote-install.sh`): uploads migrations, seed, functions, `src/domain` and `deploy/` to `/opt/lumecav/release`; on the VPS takes an encrypted `pg_dump` before any pending migration (and refuses to migrate the live database if `/etc/lumecav/backup-pubkey.asc` is missing), applies only new migrations (tracked in table `lumecav_deploy.migrations`, one transaction per file), installs every edge function, the backup/drill/watchdog scripts and crons; then builds the app locally with `VITE_SUPABASE_URL=https://lume33.cloud`, the VPS anon key and `VITE_AI_DRIVER=n8n`, `VITE_WP_DRIVER=noop`, removes `dist/dashboard.html`, publishes `dist/` to `/srv/lumecav`, restarts the `lumecav-caddy` container, and runs the watchdog once. Data, accounts and secrets on the VPS are kept. Another hostname: `LUMECAV_HOST=crm.example.com bash deploy/deploy.sh root@72.62.233.218` (logs everyone out once).

Not done by `deploy.sh` (run on the VPS by hand when needed, see `deploy/README.md` "n8n" and `HANDOFF.md` "Deploying wave 14, in order"): `deploy/n8n-install.sh` (installs or updates n8n 2.40.5 in `/opt/lumecav/n8n`, generates its `.env`, adds the 03:40 n8n backup cron), `deploy/n8n/importer-workflow.sh` (re-imports the OCR workflow), `deploy/woo-install.sh` and `deploy/slack-install.sh` (install the WooCommerce and Slack workflows, inactive). The n8n credential `mistral-key` (type `mistralCloudApi`, the Mistral API key used by the OCR and page-check workflows) is not created by any script in this folder (`deploy/README.md` calls it "existing"); on a rebuilt VPS it must be re-entered in the n8n editor, or restored from an n8n backup together with its `N8N_ENCRYPTION_KEY`.

After a deploy, check (`HANDOFF.md`, plan item 2): `docker exec supabase-db psql -U postgres -tAc "select jobname from cron.job"` lists `lumecav_jobs_quotidiens` and `lumecav_purge_historique`.

Never re-run `deploy/mise-en-service.sh` (it would purge real data; it refuses once the clock is real). Real-data operations (`nettoyage-test.sh --executer`, the J0 import) need the owner's explicit yes.

Scheduled jobs: pg_cron `lumecav_jobs_quotidiens` 04:00 UTC daily and `lumecav_purge_historique` Sunday 04:30 UTC; host cron backup 03:30 UTC, n8n backup 03:40 UTC, restore drill Sunday 05:15 UTC, watchdog every 10 minutes (minute 7). Restore procedure: `deploy/backup/restore.md`.

## 8. Configuration and credentials

Values are only in SECRETS.zip, or on the VPS, never in this document.

| Variable | What it is for | File inside SECRETS.zip |
|---|---|---|
| `VITE_SUPABASE_URL` | Supabase API URL for the browser app (local `127.0.0.1:54321`; production set by `deploy.sh`) | `Lumecav/.env.local` |
| `VITE_SUPABASE_ANON_KEY` | Supabase anon key (the local file holds the Supabase CLI's fixed local demo key; production key is read from the VPS by `deploy.sh`) | `Lumecav/.env.local` |
| `VITE_SLACK_DRIVER` | Slack adapter (`log`; inert since wave 14, Slack leaves through n8n) | `Lumecav/.env.local` |
| `VITE_STORAGE_DRIVER` | File storage adapter (`supabase`) | `Lumecav/.env.local` |
| `VITE_WP_DRIVER` | WooCommerce product ID lookup (`noop` now, `serveur` once the WooCommerce key exists) | `Lumecav/.env.local` |
| `VITE_AI_DRIVER` | `fixtures` (canned reads, local) or `n8n` (real OCR, production) | `Lumecav/.env.local` |
| `VITE_SHOP_HOSTS` | Allowed shop hosts for pasted links (default `cbdoo.fr,www.cbdoo.fr`) | not set (see `.env.example`) |
| `VITE_MFA_DEV_OFF` | Dev only: skip the TOTP panels | not set |
| `LUMECAV_FUNCTIONS` | Tests only: URL of a separately served edge runtime | not set |
| `LUMECAV_API`, `LUMECAV_TEST_HORLOGE_COMMIT`, `LUMECAV_TEST_N8N`, `LUMECAV_TEST_N8N_JSON`, `LUMECAV_TEST_EXERCICE` | Tests only: local API URL (defaults to the local stack on port 54321) and opt-in switches for the slow tests (real-clock commit, a throwaway n8n 2.40.5, the restore drill) in `tests/*.test.ts` | not set |
| `LUMECAV_HOST` | Deploy: public hostname (default `lume33.cloud`) | not set (shell variable) |
| `DOCKER_API_VERSION` | Local only: `1.45`, so the pinned Supabase CLI works with a newer Docker (`CLAUDE.md`) | not set (Saad set it as a Windows user variable) |
| Script overrides: `LUMECAV_LOCAL`, `LUMECAV_DB`, `LUMECAV_ENV_FILE`, `LUMECAV_BACKUP_DIR`, `LUMECAV_SERVICE_KEY`, `LUMECAV_BACKUP_PUBKEY`, `LUMECAV_STORAGE_PATH`, `LUMECAV_CORBEILLE_JOURS`, `LUMECAV_EXERCICE_*`, `SLACK_PASSERELLE`, `WOO_PASSERELLE` | Optional overrides in `deploy/nettoyage-test.sh`, `deploy/backup/*.sh`, `deploy/slack-install.sh`, `deploy/woo-install.sh`; every one has a working default | not set |

Edge function variables (read with `Deno.env.get` in `supabase/functions/*`): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` come from the upstream Supabase compose; `SITE_URL`, `N8N_LECTURE_URL`, `N8N_LECTURE_SECRET`, `N8N_WOO_URL`, `N8N_VERIF_URL`, `SHOP_HOSTS` are given to the functions container by `/opt/lumecav/supabase/docker-compose.override.yml`, which `remote-install.sh` rewrites on every deploy (the three `N8N_*_URL` are fixed internal addresses `http://n8n:5678/webhook/lumecav/...`, `SITE_URL` and `N8N_LECTURE_SECRET` come from the VPS `.env`, `SHOP_HOSTS` defaults to `cbdoo.fr,www.cbdoo.fr`). `ALLOWED_ORIGINS` is optional and not set on the VPS: the functions then allow `SITE_URL` plus the two localhost:5173 origins.

**Production secrets are NOT in this folder or in SECRETS.zip.** They live on the VPS (root only) and on Saad's laptop:

| Where | What |
|---|---|
| VPS `/opt/lumecav/supabase/.env` | Generated at first deploy: `POSTGRES_PASSWORD`, `JWT_SECRET`, `ANON_KEY`, `SERVICE_ROLE_KEY`, `DASHBOARD_USERNAME`, `DASHBOARD_PASSWORD`, `SECRET_KEY_BASE`, `VAULT_ENC_KEY`, `PG_META_CRYPTO_KEY`, `LOGFLARE_*`, `N8N_LECTURE_SECRET`, URL settings |
| VPS `/root/lumecav-comptes.txt` | Passwords of the six CRM accounts (to be retired: wave 14 step 10) |
| VPS `/opt/lumecav/n8n/.env` | `N8N_VERSION`, `N8N_ENCRYPTION_KEY` (losing it means re-entering every n8n credential), `N8N_RUNNERS_AUTH_TOKEN` |
| VPS `/opt/lumecav/n8n/lecture.secret`, `/opt/lumecav/n8n/ventes.jwt` | n8n webhook shared secret, sales export JWT. Later: `/opt/lumecav/n8n/slack-bot.token` once Slack is set up (`deploy/slack-install.sh`) |
| VPS n8n credentials | `mistral-key`, `lumecav-webhook`, `lumecav-crm-ventes`, and later `woocommerce-lecture`, `slack-bot`, `lumecav-notif-api` |
| VPS `/etc/lumecav/veille.env` | Watchdog: `VEILLE_SLACK_WEBHOOK`, `VEILLE_PING_URL` (both empty by default), thresholds |
| VPS `/etc/lumecav/backup-pubkey.asc` | Public GPG key used to encrypt backups |
| Saad's laptop `~/.ssh/lumecav_vps` | The SSH deploy key for root on the VPS (the only key documented) |
| Saad's laptop `~/.lumecav-backup/` | **GPG private key of the backups** (`lumecav-backup@local`, exported as `lumecav-backup-sec.asc`, no passphrase yet). Without it every encrypted backup is unreadable. |

**Hardcoded credentials in files of this zip** (checked for this handover; values are not repeated here):

- `dist/assets/index-CgQ93P6_.js`: the production Supabase **anon** key (JWT, role `anon`, issuer `supabase`) baked into the build. Public by design (every browser gets it); low risk. Regenerated by every deploy.
- `public/dashboard.html` line 115 and 12 test files (`tests/comptes.test.ts`, `inverses`, `pas-recu`, `rls`, `scan-annuler`, `scenario-1-70`, `simulations-fermees`, `slack-envoi`, `stock`, `storage`, `ventes-woo`, `video-reelle`, all `*.test.ts`, for example `tests/rls.test.ts` lines 36 and 38): the Supabase CLI's fixed local demo anon and service_role JWTs (issuer `supabase-demo`, valid only against a local `127.0.0.1` stack). Public values; low risk. Hardcoded in those files: move to env if you prefer, no rotation possible or needed.
- `supabase/seed.sql` (line 27 onward), `public/dashboard.html` line 94, `deploy/remote-install.sh` line 264 (a comment) and 11 `tests/*.test.ts` files (for example `tests/rls.test.ts` line 52, `tests/stock.test.ts` line 191): the shared local demo password of the six seeded accounts. On the VPS `remote-install.sh` replaced it with random passwords at first deploy. Low risk, but never re-seed a public server without that step.
- `tests/comptes.test.ts` lines 787 and 935: two synthetic passwords used only by the test. No risk.
- `deploy/README.md` line 20: the deploy key's SSH **public** key (not a secret). Remove it from the VPS `authorized_keys` once Saad's access is revoked.
- No API key, Slack token, private key or database URL with a password was found in the zipped files.

## 9. External services and accounts

| Service | Used for | Account / status |
|---|---|---|
| Hostinger | VPS (KVM 4) and the domain `lume33.cloud` (DNS A record) | `deploy/ACCESS.md` says "your Hostinger account"; whose account: unverified |
| Self-hosted Supabase | Database, auth, storage, edge functions, on the VPS | No Supabase Cloud project |
| n8n (self-hosted on the VPS) | OCR workflow, Slack drain, WooCommerce lookup, page checks, sales export | Owner account created on first visit; who holds it: unverified |
| Mistral AI API | OCR of quotes, invoices and parcel labels (steps 3, 4, 21, 29) through n8n | n8n credential `mistral-key`; account owner and billing: unverified. Page checks would add cost, awaiting Lukasz's approval |
| Let's Encrypt | TLS certificate | Automatic through Caddy |
| GitHub | Code | `SaadLab06/lumecav-crm`, Saad's personal private repo (see section 3) |
| WooCommerce shop (cbdoo.fr, the default `SHOP_HOSTS`) | Product ID lookup (step 84), sales export (LU-13), page checks | Not connected: the read-only WooCommerce key has not been provided by Lukasz |
| Slack | About 40 notifications across the flow, four channels (#achats, #reception, #stock, #produits) | Not set up: needs Lukasz's workspace, channels, bot token and member IDs. Whether a workspace exists: unknown (`docs/integrations.md`) |
| Google Drive | Spec wants photos and videos on Drive | Not set up; files stay in Supabase Storage on the VPS until LU-20 is decided |
| Dead-man ping (healthchecks.io style) | Alert when the whole VPS is down | Optional, empty by default (`VEILLE_PING_URL`) |
| Zebra label printer (production PC) | 98 x 150 mm bag labels printed from screen J | Printer settings on that PC still to set (wave 14 step 9). Scanner model: Lukasz's choice |
| Saad's Windows laptop | Scheduled task `LumecavBackupPull` (pulls encrypted backups into `%USERPROFILE%\LumecavBackups`), the GPG private key, the SSH key | The task was disabled by hand; it must be re-created on a machine the company controls (`deploy/backup/setup-laptop.ps1`) |

## 10. Known issues, open tasks, next steps

From `HANDOFF.md` ("The plan: what is left" and "Left after wave 14") and `docs/gaps.md`:

1. **Access hand-over (urgent, before Saad leaves):** SSH key for the successor on the VPS, the GPG backup private key, the Hostinger login, the n8n owner login, the CRM Admin account, the Mistral account. See section 13.
2. **Backups off-box:** the laptop pull task is disabled, so encrypted backups currently stay only on the VPS (14 days). Re-register it on a company machine; if a new GPG keypair is generated, deploy its public key to `/etc/lumecav/backup-pubkey.asc` (`deploy/README.md`, section 4). Set a passphrase on the backup key and keep an offline copy.
3. **2FA:** Admin has not enrolled TOTP (on 2026-09-28 no account had a verified factor). Mandatory 2FA at sign-in is switched off (0744); back on with `update app.reglage_2fa set obligatoire = true;`. Sensitive actions (Accès, cancelling an order, account actions) still require a TOTP code.
4. **Retire `/root/lumecav-comptes.txt`** once everyone has changed their password (Admin: "Demander un nouveau mot de passe").
5. **Switch-ons waiting on Lukasz** (`HANDOFF.md`, "Deploying wave 14, in order", step 8): Slack (`docs/wave14/slack.md`), WooCommerce read-only key then `VITE_WP_DRIVER=serveur` and "Retrouver l'ID produit WooCommerce" per live sheet (`docs/wave14/woo.md`), the sales export after J0, the page checks after the Mistral cost approval.
6. **J0 stock import:** needs the filled `etiquettes_liste_v2-3.xlsx` ("Collées au box" / "Collées au local") and Lukasz's go, then `deploy/stock-j0.md` (dry run, approved listing, import).
7. **Watchdog alerts currently expected:** `deux_facteurs` (Admin, Lukasz) and `rapatriement` (laptop pull disabled).
8. **Deferred decisions owned by Lukasz** (each renders an "En attente de Lukasz" panel): LU-06 box map, LU-13 sales export inputs, LU-17 pricing logic, LU-18 product swap / external CRM SAV webhook, LU-19 shrinkage thresholds, LU-20 photo and Drive process. Plus the "Questions for Lukasz" in each `docs/wave14/*.md` report.
9. **Spec updates:** Lukasz ships new numbered versions; copy each next to the old one in `docs/reference/sources/` and record changes in `docs/changelog.md`, then re-diff.
10. **Known limits** (`SECURITY_AUDIT.md`, section 7): the forced TOTP panels are enforced by the client (server keeps its aal2 gates); the step 84 flag `p_id_verifie` comes from the browser.
11. **Process rule from the project:** after every fix wave Saad ran two independent read-only reviews (code and fidelity to the mockup) before calling it done (`HANDOFF.md`).
12. **Stale wording to know about:** `deploy/ACCESS.md` ("Two-factor ... Mandatory") and `deploy/README.md` section 3 still describe TOTP as forced at sign-in; since 0744 it is a switch, off. `HANDOFF.md` plan item 3 still lists "a real domain" as open; `lume33.cloud` has been live since 2026-09-29. `deploy/ACCESS.md` and `deploy/README.md` point at Saad's personal GitHub repo and laptop key.
13. **Rebuilding the VPS from nothing** is possible from this folder (`deploy/README.md` sections 0 to 4 and "n8n"), but the data is not: it needs a decrypted backup (the GPG private key above) and the n8n credentials need either the n8n backup or re-entry by hand (Mistral key, webhook secret).

## 11. Non-code files in this folder

| Path | What |
|---|---|
| `docs/reference/sources/phase-a-crm-horizontal-v2-58-2.html` | Lukasz's spec, 116 steps (behaviour contract). Never edit. |
| `docs/reference/sources/crm-lumecav-maquette-31.html` | Lukasz's clickable mockup, 21 screens (UI contract). |
| `docs/reference/sources/pipeline-stock-v1-10.html`, `crm-stock-maquette-06.html` | Stock spec and stock mockup (win over v2-58 for stock). |
| `docs/reference/sources/table-export-etiquettes-lumecav-v1.html` | Spec of the production PC's "Étiquettes du jour" print button (outside the CRM). |
| `docs/reference/sources/etiquettes_liste_v2-3.xlsx` | Karol's list of the 1393 existing stock bags (S-0001 to S-1393), input of the J0 import. |
| `docs/reference/sources/README.md` | Checksums of the source documents. |
| `docs/etiquettes/*.pdf` | Generated QR bag labels (A4 sheet) and Zebra labels for White Widow V3. |
| `docs/guides/premiere-reception/Guide-premiere-reception.docx`, `First reception guide.docx`, `captures/` | Team guide for the first live reception, 26 screenshots from the local demo stack, generated by `build_guide.py`. |
| `docs/test-e2e/guide.html`, `GUIDE.md`, `parts/`, `fichiers/` | End-to-end test guide (steps 1 to 116) and synthetic test documents (invented supplier "GreenValley"). |
| `docs/test-files/` | Synthetic quote, invoice and label files used to test the OCR. |
| `docs/brief.html` | Generated English brief of the spec. |
| `docs/gaps.md`, `docs/integrations.md` | Ranked gap list with wave 14 status; Drive / WordPress / Slack research. |
| `docs/review-*.md`, `docs/verification-*.md`, `docs/fix-*.md`, `docs/wave1x/` | Review, fidelity and lane reports per wave. |
| `public/dashboard.html` | Local dev dashboard (not deployed). |
| `dist/` | Production build output of 2026-09-29. |

## 12. Related projects

- **cbdoo-pipeline**: its `label_button/PLAN.md` cites `table-export-etiquettes-lumecav-v1.html` and records the production PC's "Étiquettes du jour" page as built from that spec on 2026-09-25 (outside this CRM).
- **crm-sav**: contains `crm-cbdoo`, a CBDOO after-sales CRM. Possibly the external "CRM SAV" that LU-18 would connect to by webhook: unverified.
- **cbdoo**: Microsoft Clarity report tool for cbdoo.fr, the shop whose hosts are the CRM's default `SHOP_HOSTS`.
- **shopify**: `shopify/crm-exoboost/backups/` Airtable exports mention LUMECAV; relationship unverified.

## 13. Open questions for Saad

1. Whose Hostinger account holds the VPS and the domain `lume33.cloud`, and how does the successor get access (and to the renewal billing)?
2. Is any SSH key other than `~/.ssh/lumecav_vps` on Saad's laptop authorised for root on the VPS? Please add the successor's key (or hand over the root password) before leaving.
3. Where is the backup GPG private key (`lumecav-backup-sec.asc`) going? Without it no encrypted backup can be restored.
4. Who holds the CRM "Admin" account and the n8n owner account? Please hand over or reset them.
5. Whose Mistral API account backs the n8n credential `mistral-key`, and who pays for it?
6. Will `SaadLab06/lumecav-crm` be transferred to a company GitHub account, or deleted?
7. Who is the company-side contact for Lukasz and the LUMECAV team (Karol, Gauthier, Jay) once Saad leaves?
8. Were the last two commits (`631e3d3` first-reception fixes, `3dc3fd2` domain default) deployed to the VPS on 2026-09-29? `dist/` suggests yes (built 14:53 that day, after `3dc3fd2`, against `https://lume33.cloud`, without `dashboard.html`). Has anything been deployed or changed on the VPS by hand since?
9. When does the domain `lume33.cloud` expire, is auto-renew on, and on which payment method?
10. Does any copy of the VPS `.env` files (`/opt/lumecav/supabase/.env`, `/opt/lumecav/n8n/.env`) or of `/root/lumecav-comptes.txt` exist outside the VPS (password manager, laptop)? If the VPS is lost, these are the only copies besides the encrypted backups.
11. The encrypted backups already pulled to your laptop (`%USERPROFILE%\LumecavBackups`, up to 60 days): will they be handed over, and when did the pull last succeed before the task was disabled?
12. Did Lukasz or LUMECAV receive the six CRM passwords and change them, and are the live account emails still the seeded `@lumecav.local` ones?

## 14. Packaging notes

_Added automatically when the zip was built._

- Left out of this zip as rebuildable or tool state: node_modules, virtualenvs (.venv, venv), caches (__pycache__, .pytest_cache, .next, .cache...), Rust/Tauri target/ build folders, AI-tool state folders (.claude, .omc, .tokensave, .serena, .playwright-mcp, .impeccable) and excalidraw.log.
- Moved to `_SECRETS/CBDOO-LUMECAV-SECRETS.zip` (same relative paths; credentials or raw customer data, share privately):
  - `Lumecav/.env.local`
