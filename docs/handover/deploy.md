# Deploying to production

How a change reaches `https://lume33.cloud`, how to check it, how to roll back, and how to
rebuild the server from nothing. Sources: `deploy/deploy.sh`, `deploy/remote-install.sh`,
`deploy/README.md`, `deploy/ACCESS.md`, `deploy/backup/restore.md`, `HANDOFF.md` ("Deploying
wave 14, in order", "The plan: what is left"), `HANDOVER.md` section 7.

## 1. The model in one paragraph

There is no CI and no container registry. A person runs `bash deploy/deploy.sh
root@72.62.233.218` from a checkout in Git Bash. The script tars files **from the working
tree on disk** (not from git), uploads them to the VPS, runs `deploy/remote-install.sh` there
(migrations, edge functions, crons, Caddy), builds the app locally against the VPS, uploads
the build and restarts Caddy. Uncommitted edits ship too, so always deploy from a clean,
committed checkout of `main`. Never deploy from a checkout of `SaadLab06/lumecav-crm` (or
after merging its seven newer commits) without reading section 6b first: it carries migration
`0745` and wave 15. The tar includes the whole `deploy/` folder as it is on disk,
so gitignored local files there (for example `deploy/stock-j0.sql` and
`deploy/stock-j0-*.out` on Saad's laptop) are uploaded to `/opt/lumecav/release/deploy/` too
(`pack()` in `deploy/deploy.sh`). One environment only: production. There is no staging
server; the local stack is the test environment.

```mermaid
flowchart LR
  L["Laptop, Git Bash<br/>bash deploy/deploy.sh root@72.62.233.218"] -->|"1/3 tar: migrations, seed, functions, src/domain, deploy/"| R["VPS /opt/lumecav/release"]
  R --> RI["remote-install.sh<br/>dump if migrations pending, migrations, functions, crons"]
  L -->|"2/3 reads ANON_KEY over ssh, vite build"| D["dist/ on the laptop"]
  D -->|"3/3 tar again with dist/"| R
  R --> C["remote-install.sh again<br/>copies dist/ to /srv/lumecav, restarts lumecav-caddy"]
  C --> V["curl must print App answers HTTP 200<br/>then lumecav-veille.sh --verbeux"]
```

## 2. Prerequisites (once per deploying machine)

1. Git Bash with `ssh`, `tar` and `curl` (Git for Windows ships them).
2. `npm install` in the checkout (`deploy.sh` builds with `./node_modules/.bin/vite`). The
   build runs in your checkout, so Vite also reads your `.env.local` (Vite's standard env-file
   loading; not tested here): the six variables `deploy.sh` sets on its command line win, but
   any other `VITE_*` line there, such as `VITE_SHOP_HOSTS`, would be baked into the
   production bundle. `VITE_MFA_DEV_OFF` has no effect in a production build
   (`src/components/MfaPortail.tsx`).
3. Key-based root SSH to the VPS **without a prompt**: `deploy.sh` first runs
   `ssh -o BatchMode=yes root@72.62.233.218 true` and stops with "Key-based SSH to ... does not
   work yet" otherwise. On Saad's laptop the key was `~/.ssh/lumecav_vps`, selected by a
   `Host` entry in his `~/.ssh/config` (not in the repo). A successor needs his own key added to
   `/root/.ssh/authorized_keys` on the VPS (by someone who already has access, or through the
   Hostinger panel), plus either a `Host 72.62.233.218` entry with `IdentityFile` or the key
   loaded in `ssh-agent`. Once Saad's access ends, remove his key (comment `lumecav-deploy`,
   public half printed in `deploy/README.md` section 0) from that file (`HANDOVER.md`
   section 8). `deploy/backup/pull-backups.ps1` hardcodes the key path
   `%USERPROFILE%\.ssh\lumecav_vps` (`$SshKey`), and `setup-laptop.ps1` prints its `scp`
   command with `-i ~/.ssh/lumecav_vps` ([operations.md](operations.md) 3.4).
4. On the VPS, `/etc/lumecav/backup-pubkey.asc` must exist: `remote-install.sh` refuses to apply
   migrations to the live database without it ("No backup key: refusing to migrate a live
   database"). It is there today (`HANDOFF.md`, wave 13 and 14 deploys).

## 3. Deploy, step by step

1. Update and check the tree:

   ```bash
   git checkout main && git pull
   git status                      # must be clean
   ```

2. Run the gates locally (`deploy.sh` runs no test itself):

   ```bash
   npm run verify
   ./node_modules/supabase/bin/supabase.exe db reset && npm run edge:sync
   ./node_modules/supabase/bin/supabase.exe test db
   npm run test:scenario           # then reset again
   ```

   With a new migration: it must replay cleanly from zero (`db reset`), its number must be
   free, and it must not contain a statement that cannot run inside a transaction
   (`create index concurrently`, `vacuum`, `alter type ... add value`, `alter system`,
   `create database`), because the VPS applies one transaction per file.

3. Tell the users if the change is visible or if a migration runs (a migration takes an
   encrypted dump first; the API stays up). A change of `LUMECAV_HOST` logs everyone out once.

4. Deploy:

   ```bash
   bash deploy/deploy.sh root@72.62.233.218
   ```

   Usage is `deploy.sh user@host [lumecav_host]`: the optional second argument is the TLS
   host, the same as `LUMECAV_HOST` (default `lume33.cloud`). `HANDOFF.md` plan item 2 says to
   give no second argument for normal deploys.

   What happens (`deploy/deploy.sh`):

   | Phase | Action |
   |---|---|
   | `== 1/3 Stack and database` | Uploads `supabase/migrations`, `supabase/seed.sql`, `supabase/functions`, `src/domain`, `deploy/` to `/opt/lumecav/release`, then `remote-install.sh`: Docker/ufw if missing; on the very first run the Supabase compose and every secret; URL and signup settings; the `N8N_LECTURE_SECRET` copy; the compose override; edge functions (`parcours` with its `_domain/` copy, every other folder copied as is); worker timeout 4 min; `docker compose up -d`; **an encrypted `pg_dump` to `/var/backups/lumecav/avant-migration-<stamp>.dump.gpg` if any migration is pending**; each pending migration in its own transaction, recorded in `lumecav_deploy.migrations`; restart of the functions container; checks that the override reached the containers; backup, drill and watchdog scripts and their crons |
   | `== 2/3 Build the app against the VPS` | Reads `ANON_KEY` from the VPS `.env`, builds with `VITE_SUPABASE_URL=https://lume33.cloud`, `VITE_SLACK_DRIVER=log`, `VITE_STORAGE_DRIVER=supabase`, `VITE_WP_DRIVER=noop`, `VITE_AI_DRIVER=n8n`, deletes `dist/dashboard.html` |
   | `== 3/3 Publish` | Uploads again with `dist/`, `remote-install.sh` again (nothing pending this time), copies `dist/` to `/srv/lumecav`, recreates the `lumecav-caddy` container; `curl` must print "App answers HTTP 200" |
   | `== Server watchdog` | `lumecav-veille.sh --verbeux`: one line per check. Exit code 2 (an alert) does not fail the deploy |

   Data, accounts and secrets on the VPS are kept. The seed is only loaded on the very first
   install (empty `lumecav_deploy.migrations`).

5. Check (section 4).

6. Record what was deployed: add a line to `HANDOFF.md` (date, commit, migrations applied).
   The VPS keeps no record of the git commit, only of migration file names.

## 4. Checks after a deploy

```bash
curl -I https://lume33.cloud/
# HTTP/2 200 with Strict-Transport-Security, X-Frame-Options, Content-Security-Policy

ssh root@72.62.233.218 /opt/lumecav/bin/lumecav-veille.sh --verbeux
# every check "ok" or skipped; expected open alert today: rapatriement (laptop pull disabled)

ssh root@72.62.233.218 "docker exec supabase-db psql -U postgres -tAc 'select jobname, schedule from cron.job'"
# lumecav_jobs_quotidiens | 0 4 * * *   and   lumecav_purge_historique | 30 4 * * 0

ssh root@72.62.233.218 "docker exec supabase-db psql -U postgres -tAc 'select nom, quand from lumecav_deploy.migrations order by nom desc limit 5'"
# the newest migration file names you shipped (0744_2fa_facultative.sql at the last recorded
# deploy; 0745_retours_box.sql once wave 15 is out)

ssh root@72.62.233.218 "docker exec supabase-auth printenv GOTRUE_PASSWORD_MIN_LENGTH; docker exec supabase-edge-functions printenv N8N_LECTURE_URL SITE_URL"
# 12, http://n8n:5678/webhook/lumecav/lecture, https://lume33.cloud
```

Function smoke test (only `{"message":"Connexion requise"} HTTP401` proves the `comptes`
function is installed; take the anon key from the built bundle or the VPS `.env`, never paste
it into a document):

```bash
curl -s -w ' HTTP%{http_code}\n' -X POST https://lume33.cloud/functions/v1/comptes \
  -H 'Content-Type: application/json' -H "apikey: <ANON_KEY>" -H "Authorization: Bearer <ANON_KEY>" -d '{}'
```

Then sign in to the CRM, open a screen you changed, and check Admin's alert band.

## 5. Things `deploy.sh` does not do (run on the VPS by hand when needed)

| Task | Command | When |
|---|---|---|
| Install or update n8n | Copy `deploy/n8n/docker-compose.yml` and `deploy/n8n/backup.sh` into `/opt/lumecav/n8n/` on the VPS, then `ssh root@72.62.233.218 'bash -s' < deploy/n8n-install.sh` (script header). To upgrade, edit `VERSION` in the script first; the runners image follows it | n8n upgrade or new VPS |
| Import a changed OCR or verification workflow | `bash /opt/lumecav/release/deploy/n8n/importer-workflow.sh [verification-fiche.json]` (no argument: `lecture-document.json`) | after changing the JSON (backs up the live one, refuses if a credential id in the JSON does not exist in this n8n, imports, **publishes**, restarts n8n, smoke-tests, restores on failure). It replaces settings typed in the editor with the repo's `REGLAGES`: note them first ([configuration.md](configuration.md) section 7) |
| WooCommerce workflows and sales JWT | `bash /opt/lumecav/release/deploy/woo-install.sh` (`--reimporter`, `--renouveler-jeton`) | once after `0736`; to replace workflows; to rotate the token |
| Slack drain wiring | `bash /opt/lumecav/release/deploy/slack-install.sh` | when Lukasz provides the Slack bot token ([operations.md](operations.md) section 7) |
| n8n credential `mistral-key` | n8n editor through the tunnel | new VPS (no script creates it) |
| Go-live | `deploy/mise-en-service.sh` | **never again** (done 2026-09-25; it refuses on the real clock) |

## 6. Versioning

- No git tags and no release numbers (`package.json` version stays `0.1.0`). A deploy is
  identified by its commit hash and date (record it in `HANDOFF.md`).
- Database version = the set of migration file names in `lumecav_deploy.migrations` on the
  VPS. Local stacks use the Supabase CLI's own migration table.
- Deploy history known from the sources: first deploy 2026-09-23; wave 10 and go-live
  2026-09-25; waves 11 to 13 on 2026-09-26/27; wave 14 on 2026-09-29 plus `0744`;
  `lume33.cloud` 2026-09-29; label sizes (`5fe56d3`) 2026-10-14 (`HANDOFF.md`, `HANDOVER.md`,
  Saad's session transcript of 2026-10-14). No deploy after that is recorded. The J0 import of
  2026-10-16 was a data operation (SQL streamed over ssh), not a deploy: it changed no code on
  the VPS (`deploy/stock-j0.md`, newer copy). The same goes for the pending 47-bag file of
  `d372291`. Wave 15 (`355d542` at 20:08 and `2cdf9ac` at 20:14 on 2026-10-16) is the first change after
  `5fe56d3` that needs a deploy; see section 6b.

## 6b. Pending deploy: wave 15 (upstream commits `355d542` and `2cdf9ac`, not in this copy)

Source: `docs/wave15/lukasz-retours.md`, "Rehearse on the VPS, then deploy", in that commit.
When recorded, neither step had been run (no `deploy/rehearsal-0745.out` on Saad's laptop).
First get the seven upstream commits into this repo ([README.md](README.md)), then from a clean
checkout, with the owner's yes:

1. Live dry run of migration `0745`, one transaction, rolled back, nothing kept:

   ```bash
   ssh root@72.62.233.218 "docker exec -i supabase-db psql -U postgres -P pager=off -v ON_ERROR_STOP=1" < deploy/rehearsal-0745.sql > deploy/rehearsal-0745.out 2>&1
   ```

   Expected in the `.out` file: one `NOTICE:  OK ...` line per check (25), no `FAIL`, the line
   "Répétition 0745 : toutes les vérifications OK, ROLLBACK", `ROLLBACK`, and
   `objets_0745_restants` = 0. It briefly locks one variety's row while it runs.
2. Deploy as usual (`bash deploy/deploy.sh root@72.62.233.218`): encrypted dump, then `0745` in
   one transaction, then the app build with the new Stock tab.
3. Check: Stock, tab **Retours du box** opens (empty until the first scan); scan one bag on
   **Scan**, tab **Au local**; it appears under **Derniers retours**; **Annuler** with the code
   puts it back "Au box".

The report also says `supabase/tests/16_retours_box_test.sql` has not run on a real stack yet
(no Docker on the laptop; it was run against PGlite with stubs): run
`supabase test db` locally before deploying.

## 7. Rollback

Migrations are forward-only: `remote-install.sh` applies missing files and never reverts one.

| What went wrong | How to roll back |
|---|---|
| App or edge function code only (no migration in the deploy) | `git checkout <previous good commit>`, `bash deploy/deploy.sh root@72.62.233.218`, then `git checkout main` |
| A migration did the wrong thing | Preferred: write a new corrective migration and deploy it. Last resort: restore the encrypted dump the deploy took just before migrating (`/var/backups/lumecav/avant-migration-<stamp>.dump.gpg`, deleted after 14 days by the nightly script) following `deploy/backup/restore.md` section 2; this loses every write made since that dump, so it needs the owner's yes and the backup GPG private key |
| A migration failed half way | Nothing to undo: each file runs in one transaction and is only recorded on success. Fix the file (it was never applied on the VPS) and deploy again |
| n8n workflow import broke OCR | `importer-workflow.sh` restores the saved version itself on failure; saved copies are in `/opt/lumecav/n8n/files/backups/<id>-avant-<stamp>.json` |
| Whole server lost | Section 8 |

## 8. Rebuilding the VPS from nothing

Possible from this repo plus the backups; the data needs the backup GPG private key
(`HANDOVER.md` section 10, item 13).

1. Hostinger hPanel: reinstall plain Ubuntu 24.04, set a root password, paste the deployer's
   SSH public key (`deploy/README.md` section 0).
2. Point the domain's A record at the server if the IP changed.
3. `bash deploy/deploy.sh root@<ip>`: installs Docker, the Supabase stack, generates fresh
   secrets, applies every migration, loads the demo seed with random passwords in
   `/root/lumecav-comptes.txt`, builds and serves the app.
4. Backup key: copy the public key to `/etc/lumecav/backup-pubkey.asc` (`deploy/README.md`
   section 4).
5. n8n: copy `deploy/n8n/docker-compose.yml` and `deploy/n8n/backup.sh` into
   `/opt/lumecav/n8n/` (the release upload already has them under
   `/opt/lumecav/release/deploy/n8n/`) and run `deploy/n8n-install.sh` (section 5); create the
   owner account at once through the tunnel and turn on its two-factor login; restore the n8n backup (`deploy/backup/restore.md` section 5)
   to get the workflows and credentials back with their `N8N_ENCRYPTION_KEY`, or recreate
   `lecture.secret`, `lumecav-webhook` and `mistral-key` by hand, then import the workflows.
   Restoring the n8n backup is much simpler: the workflow JSON files name their credentials
   by n8n id (for example `LumecavWebhook01` for `lumecav-webhook`; `mistral-key` has an
   n8n-generated id), and `importer-workflow.sh` refuses to import when an id does not exist
   ("credential id ... does not exist in this n8n. Create it in the editor with that id, or
   fix the JSON"). A credential typed by hand in the editor gets a new id, so the JSON would
   need editing (unverified path, not documented by the project).
6. Data: decrypt the latest `YYYY-MM-DD.dump.gpg` on a machine holding the private key and
   restore it into the new stack (`deploy/backup/restore.md` section 2), then the storage
   mirror (section 3). The demo seed is overwritten by the restore. Restart the stack.
7. Redeploy once more so the edge functions get `N8N_LECTURE_SECRET`, then run every check of
   section 4.

## 9. Changing the domain

Point the new name at the VPS, then:

```bash
LUMECAV_HOST=crm.example.com bash deploy/deploy.sh root@72.62.233.218
```

Caddy gets a certificate for the new host, `SITE_URL` and the API URLs follow, and the
watchdog's `LUMECAV_HOST` line is rewritten automatically. Every user is logged out once and
must use the new address (`deploy/README.md` section 1). Update `deploy/ACCESS.md` and the
team guide afterwards.
