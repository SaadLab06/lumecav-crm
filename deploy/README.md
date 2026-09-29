# Deploying LUMECAV CRM to the VPS

Target: Hostinger KVM 4, Ubuntu 24.04. Everything runs in Docker: the self-hosted Supabase
stack (upstream compose, Envoy gateway, every port bound to 127.0.0.1) and Caddy on ports
80 and 443, which serves the app and proxies the API on the same origin.

## 0. Before anything: access and a clean box

The box previously ran OpenClaw, an agent with shell access, so treat it as untrusted.

**Recommended: reinstall the OS from hPanel** (VPS, OS and Panel, Change OS, plain
Ubuntu 24.04). It is the only way to be sure nothing is left behind (cron jobs, systemd
units, SSH keys, npm globals), it takes about five minutes, and the same screen lets you
set a new root password and paste an SSH public key.

Paste this key there. It is the laptop's dedicated deploy key (`~/.ssh/lumecav_vps`,
already wired for this IP in `~/.ssh/config`):

```
ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHiTmoGnaFy48It7nJOsv+8tHishDjOwMPjmEG1mpbLi lumecav-deploy
```

Keeping the current install instead, add it with (asks the root password once):

```bash
ssh-copy-id -i ~/.ssh/lumecav_vps.pub root@72.62.233.218
```

Then list what is on the box, read it, and only then remove things:

```bash
ssh root@72.62.233.218 'bash -s' < deploy/inventory.sh
```

## 1. Deploy

### Default (sslip.io, no custom domain needed)

From the repo root, in Git Bash:

```bash
bash deploy/deploy.sh root@72.62.233.218
```

This deploys to `https://72-62-233-218.sslip.io` (public wildcard DNS that resolves to
the VPS IP, so Caddy gets a real Let's Encrypt certificate via HTTP-01 with no domain
purchase required). It replaces the old `http://72.62.233.218` address, which no longer
serves the app; the move logs everyone out once (browser storage is per origin).

### With a real domain

Point the domain at 72.62.233.218, then:

```bash
LUMECAV_HOST=crm.example.com bash deploy/deploy.sh root@72.62.233.218
```

**Note:** changing the hostname logs every user out once (browser storage is per origin).
Old `https://72-62-233-218.sslip.io` bookmarks must be replaced.

---

What deploy.sh does: installs Docker, fetches the official Supabase compose files,
generates every secret on the VPS (`/opt/lumecav/supabase/.env`, root only), applies
`supabase/migrations/*` in order, loads the seed, then replaces the six demo passwords
with 18-character random ones listed in `/root/lumecav-comptes.txt`. It also installs every
edge function folder under `supabase/functions/` (`parcours`, `lire-document`, and since wave
14 `comptes`, `woo-produit`, `verifier-fiche`), copies the n8n shared secret into that
`.env` (see "n8n" below) and builds the app with real document reading
(`VITE_AI_DRIVER=n8n`). It ends with one verbose run of the server watchdog (section 4).
Re-running it applies only new migrations and republishes the app;
the database and secrets are kept.

Get the accounts: `ssh root@72.62.233.218 cat /root/lumecav-comptes.txt`

## 2. TLS and security headers

Caddy obtains a Let's Encrypt certificate automatically once it starts. The app is served
over HTTPS with:

- **HSTS** (1 year, no preload because sslip.io is not our domain)
- **X-Content-Type-Options: nosniff**
- **X-Frame-Options: DENY**
- **Referrer-Policy: strict-origin-when-cross-origin**
- **Permissions-Policy** (camera and microphone allowed for this origin only, for the live
  photos and the parcel opening video; geolocation and payment blocked)
- **Content-Security-Policy** (see Caddyfile comments for rationale)
- **Server header removed**

## 3. MFA (TOTP) enrollment

TOTP MFA and a 12-character password minimum are set on every deploy by
`remote-install.sh`, which writes `/opt/lumecav/supabase/docker-compose.override.yml`
(the upstream compose gives the auth container an explicit environment list, so `.env`
alone would not reach GoTrue) and appends it to `COMPOSE_FILE` in `.env`. Upstream's `.env`
sets that variable, and Compose then ignores the override unless it is listed there, so
deploys made before this was added most likely ran GoTrue on its defaults. The deploy log
now prints a WARNING when the auth or functions container lacks these settings. Since wave
14 (migration 0740) enrolment is mandatory at sign-in for every account `app.mfa_obligatoire`
names (Admin and Lukasz with the seeded matrix): the CRM opens the enrolment panel (a QR code
to scan and a 6-digit code to confirm), then asks for the code at every sign-in, and neither
panel closes except by signing out. Granting access rights, cancelling an order and every
account action in Accès are still refused with "MFA requise" until the session has passed a
TOTP code. Passwords follow the CRM form's rule (12 characters with a lower case letter, an
upper case letter and a digit, `GOTRUE_PASSWORD_REQUIRED_CHARACTERS`, new passwords only);
each person changes their own under "Mot de passe" in the top bar, and Admin resets one or
removes a lost phone's 2FA in Accès, block Comptes (edge function `comptes`).

## 4. Encrypted off-site backups

Backups run nightly at 03:30 UTC. They are GPG-encrypted with the owner's public key so
the VPS can encrypt but never decrypt them. The private key stays on the laptop only.

### One-time setup (laptop, run once)

```powershell
# In an elevated PowerShell prompt:
powershell -ExecutionPolicy Bypass -File deploy\backup\setup-laptop.ps1
```

This generates the GPG keypair, exports the public key to `~/.lumecav-backup/lumecav-backup-pub.asc`,
and registers a daily pull task.

### Deploy the public key to the VPS (Git Bash, run once)

```bash
ssh root@72.62.233.218 'mkdir -p /etc/lumecav && chmod 700 /etc/lumecav'
scp -i ~/.ssh/lumecav_vps ~/.lumecav-backup/lumecav-backup-pub.asc \
    root@72.62.233.218:/etc/lumecav/backup-pubkey.asc
ssh root@72.62.233.218 'chmod 600 /etc/lumecav/backup-pubkey.asc'
```

The CRM cron runs at 03:30 UTC (`deploy/backup/lumecav-backup.sh`) and produces
`YYYY-MM-DD.dump.gpg` (database, pg_dump custom format, kept 14 days on the VPS) and the
encrypted per-file mirror of the storage volume: `stockage/<path>.tar.gpg`, one entry per
file with its extended attributes (content types), only new files encrypted each night,
deleted files kept 30 days in `stockage/.corbeille/`, plus the nightly manifest
`YYYY-MM-DD-stockage.manifeste.gpg`. The n8n cron runs at 03:40 UTC and produces
`n8n-YYYY-MM-DD.tgz.gpg` (SQLite database, workflows, credentials, and the
`N8N_ENCRYPTION_KEY` needed to decrypt them), also kept 14 days. Once an encrypted dump
exists any plaintext `*.sql.gz` fallbacks are removed from the VPS automatically.

Every Sunday at 05:15 UTC `lumecav-exercice.sh` restores a fresh dump into a throwaway
container and compares every table's row count and every stored file with production
(report `exercice-YYYY-MM-DD.txt`, PASS or FAIL). Every 10 minutes (minute 7, 17 ... 57,
off the other jobs' start minutes) `lumecav-veille.sh` checks disk, backups, containers,
site, certificate, daily jobs, OCR webhook, 2FA, the drill, the laptop pull, the Slack drain
and the sales export, and shows what is wrong to
Admin in a band under the CRM's top bar, once Admin's session has passed its second factor
(`journalctl -t lumecav-veille` for the history; dead-man ping in `/etc/lumecav/veille.env`,
empty by default). Server alerts reach Slack only through the watchdog's own incoming
webhook, `VEILLE_SLACK_WEBHOOK` in that file, empty by default: switching on the CRM's Slack
bot (`deploy/slack-install.sh`) does not send them.

The laptop pull task copies only new files daily to `%USERPROFILE%\LumecavBackups\` (one
ssh listing, one sftp batch), keeps them 60 days, and leaves a receipt on the VPS that the
watchdog checks. It runs in the background (no window) at 06:00 local time and at every
logon. Once a month: `powershell -File deploy\backup\pull-backups.ps1 -Verifier`.

**Back up the private key.** Losing it makes every backup unreadable:

```bash
gpg --export-secret-keys --armor lumecav-backup@local > lumecav-backup-sec.asc
# Store in password manager AND on an encrypted USB stick.
```

See `deploy/backup/restore.md` for decrypt and restore steps.

## 5. Still to decide before real use

- **Demo data and the demo clock.** The seed is the mockup's demo data and `app.horloge`
  is pinned to 2026-09-13 with a simulation button. `deploy/mise-en-service.sh` (one-off
  go-live: purges demo data and switches to the real clock); once it has run, the business
  date follows the real calendar.
- **Adapters.** Slack messages queue in `notification` and leave through the n8n workflow
  below once `app.slack_activer()` has run (off until then; the Journal says which).
  WordPress is not read until the read-only WooCommerce key exists: step 84 saves the link
  with the ID `à retrouver`. Files stay in Supabase Storage. AI reads real quotes, invoices
  and parcel labels (steps 3, 4, 21, 29) through `lire-document` and n8n; the two page
  checks (steps 85, 92) go through `verifier-fiche` and say `Non vérifié` until the n8n
  workflow is published (`docs/wave14/woo.md`).

## n8n

Installed next to the CRM by `deploy/n8n-install.sh` (compose file in `deploy/n8n/`), into
`/opt/lumecav/n8n`, pinned to n8n 2.40.5. Re-run the script to apply a change or a new
version (edit `VERSION` in it; the runners image must match the n8n version).

- **Not on the internet.** The editor listens on 127.0.0.1:5678; open it through the SSH
  tunnel in `deploy/ACCESS.md`. The first visitor creates the owner account, so do that
  right after installing, then turn on two-factor authentication in the n8n settings.
- **Code runs isolated** in `n8n-runners` (external mode, distroless image, read-only
  filesystem, no capabilities, unprivileged user, n8n network only: it cannot reach the
  database or the CRM API).
- **Hardened:** workflows cannot read environment variables or files outside
  `/opt/lumecav/n8n/files`; public API, telemetry and personalisation are off; 1 GB memory
  cap. n8n itself reaches the CRM API internally through the gateway container on
  `supabase_default` (`supabase-envoy:8000` on this box, not `kong`).
- **Secrets** in `/opt/lumecav/n8n/.env` (root only). `N8N_ENCRYPTION_KEY` encrypts every
  saved credential: losing it means re-entering them all. It is in the nightly backup.

**Workflow `LUMECAV · Lecture document (Mistral OCR)`** (`deploy/n8n/workflows/lecture-document.json`,
imported with `bash /opt/lumecav/release/deploy/n8n/importer-workflow.sh`, which backs up the
live version, checks the credential ids and carriers, imports, publishes, restarts n8n,
smoke-tests, and puts the saved version back when anything fails after the import). POST
`http://n8n:5678/webhook/lumecav/lecture` from inside the box, header
`X-Lumecav-Secret` = `/opt/lumecav/n8n/lecture.secret`, body
`{ type: devis | facture | etiquette, nom, mime, data: base64 }`. Answers in the CRM's own shapes
(`FichierSimule`, `PhotoEtiquetteSimulee`). A Mistral outage (bad key, quota, 5xx, timeout, or
a 400 or 422 about the request rather than the document) answers HTTP 502, which the CRM
shows as "Service de lecture indisponible (...). Réessayer plus tard.", keeping the file
chosen and recording nothing; the person retries. A document Mistral refuses (413, 415, or a
400 or 422 that names the document) answers 200 `{ erreur }` and is typed by hand. The label
schema offers the seven carriers of step 29 (CHRONOPOST, COLISSIMO, GLS, DPD, UPS, DHL,
MONDIAL RELAY) plus AUTRE. Uses the `mistral-key` credential; successful runs
are not stored, so documents do not pile up in n8n. Tested 2026-09-23 on the files in
`docs/test-files/`: all fields exact, blurred label answers `illisible`, missing or wrong
secret answers 403.

**Wired to the CRM** through the `lire-document` edge function: the browser posts the file
there with its session, the function checks the caller's rights on the access matrix and
forwards it to the webhook above. `remote-install.sh` gives the functions container
`N8N_LECTURE_URL` and `N8N_LECTURE_SECRET`, the latter copied on every deploy from
`lecture.secret` into `/opt/lumecav/supabase/.env` (never printed). If that file is missing
the deploy logs a WARNING and every read answers 503 "Lecture de documents non configurée".
To rotate the secret: write the new value to `lecture.secret`, put the same value in the
n8n credential `lumecav-webhook`, then redeploy.

**Workflow `LUMECAV · Envoi Slack (notifications du CRM)`** (`deploy/n8n/workflows/slack-envoi.json`,
shipped inactive). Every minute it calls `rpc/notif_reserver` (up to 20 queued messages, rendered
for Slack, leased 5 minutes), posts each to `chat.postMessage` (one every 1.1 s) and reports
Slack's answer with `rpc/notif_marquer`. It acts as the role `lumecav_notif` (NOLOGIN, executes
those two RPCs and nothing else) with a JWT signed on the box. Installed by
`bash /opt/lumecav/release/deploy/slack-install.sh` (credentials `lumecav-notif-api` and
`slack-bot`, gateway address, checks, publish); it never switches Slack on. Going live, kill
switch, backlog skip and product threads: `docs/wave14/slack.md`. Pause it while
`nettoyage-test.sh --executer` runs.

**Wave 14, lane woo (`docs/wave14/woo.md`).** Three more workflows, imported inactive by
`deploy/woo-install.sh` (run once after the deploy that applies 0736): `LUMECAV · Produit
WooCommerce (étape 84)` (`LumecavWooProd84`, webhook `lumecav/woo-produit`, called by the
`woo-produit` edge function), `LUMECAV · Vérification fiche (étapes 85 et 92)`
(`LumecavVerifFich`, webhook `lumecav/verification`, called by `verifier-fiche`) and
`LUMECAV · Ventes exportées (LU-13)` (`LumecavVentesExp`, every 10 minutes 06:00 to 21:50,
plus webhook `lumecav/ventes-export` for tests from the box). Credentials:
`lumecav-webhook` (existing), `woocommerce-lecture` (WooCommerce API, read-only key, by hand
when Lukasz gives it), `lumecav-crm-ventes` (created by woo-install.sh: anon key plus the
`webhook_ventes` JWT kept in `/opt/lumecav/n8n/ventes.jwt`), `mistral-key` (existing). Each
workflow's `Réglages` node holds what only Lukasz can give; `ventes-export` ships in mode
`arret`. No public webhook is needed: sales are pulled. `woo-install.sh` finds the API
gateway the way `slack-install.sh` does (the container publishing 127.0.0.1:8000,
`WOO_PASSERELLE` overrides) and rewrites the workflow's `http://kong:8000` to it;
`woo-install.sh --renouveler-jeton` signs a new sales token, imports it, then raises
`app.webhook_ventes_jeton.iat_min`, which revokes every older token.

**When the domain exists:** add to the Caddyfile a site `n8n.{$LUMECAV_HOST} { reverse_proxy
127.0.0.1:5678 }` (or expose only `/webhook/*` and keep the editor on the tunnel), then in
`deploy/n8n/docker-compose.yml` set `N8N_HOST=n8n.<domain>`, `N8N_PROTOCOL=https`,
`N8N_SECURE_COOKIE=true`, `N8N_PROXY_HOPS=1`, `WEBHOOK_URL=https://n8n.<domain>/`, and
re-run the install script. A future CRM SAV webhook (LU-18) needs that public HTTPS address;
WooCommerce sales do not, they are pulled (wave 14).

---

## Runbook: applying all security changes to an existing VPS

Run these steps in order. They assume the VPS is running the previous HTTP-only deployment.

**Step 1: laptop key setup** (once, in elevated PowerShell)

```powershell
powershell -ExecutionPolicy Bypass -File deploy\backup\setup-laptop.ps1
```

Follow the printed instructions to set a passphrase and back up the private key.

**Step 2: copy the GPG public key to the VPS** (Git Bash)

```bash
ssh root@72.62.233.218 'mkdir -p /etc/lumecav && chmod 700 /etc/lumecav'
scp -i ~/.ssh/lumecav_vps ~/.lumecav-backup/lumecav-backup-pub.asc \
    root@72.62.233.218:/etc/lumecav/backup-pubkey.asc
ssh root@72.62.233.218 'chmod 600 /etc/lumecav/backup-pubkey.asc'
```

**Step 3: redeploy** (Git Bash, from repo root)

```bash
bash deploy/deploy.sh root@72.62.233.218
```

This runs `remote-install.sh` which: updates the .env with TOTP and password settings,
installs every edge function and the n8n secret, installs the backup, drill and watchdog
scripts and their crons, and restarts Caddy with the HTTPS Caddyfile.

Check that the override reached the containers (neither command prints the secret):

```bash
ssh root@72.62.233.218 "grep -n '^COMPOSE_FILE' /opt/lumecav/supabase/.env"
# Expected: COMPOSE_FILE=docker-compose.yml:docker-compose.override.yml (plus any other override)
ssh root@72.62.233.218 "docker exec supabase-auth printenv GOTRUE_PASSWORD_MIN_LENGTH; docker exec supabase-edge-functions printenv N8N_LECTURE_URL SITE_URL"
# Expected: 12, then http://n8n:5678/webhook/lumecav/lecture, then https://72-62-233-218.sslip.io
```

**Step 3b: Lukasz and Admin enroll TOTP immediately** (F5)

Enrolment is now forced: at sign-in the CRM opens the enrolment panel for every account
`app.mfa_obligatoire` names (Admin and Lukasz with the seeded matrix) and cannot be closed
except by signing out. Sign in as Admin right after the deploy and enrol; tell Lukasz to
have an authenticator app ready. Until both have enrolled, anyone with their password could
enrol first: check Accès, block Comptes (factor date per account), and remove any factor you
do not recognise with "Retirer la 2FA".

After enrollment, verify on the VPS that GoTrue refuses a second enroll attempt at aal1:

```bash
# With the tunnel open (ssh -L 8000:...) and a valid aal1 token for Lukasz:
curl -s -X POST http://localhost:8000/auth/v1/factors \
  -H "Authorization: Bearer <LUKASZ_AAL1_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"factor_type":"totp","issuer":"lumecav"}' | jq .code
# Expected: "insufficient_aal" (GoTrue refuses enrollment at aal1 when a verified
# factor already exists). If you get a QR instead, pin a newer GoTrue image in the
# docker-compose.override.yml: image: supabase/gotrue:v2.171.0 (or later).
```

**Step 4: verify TLS and headers**

```bash
# Certificate issued and valid:
curl -I https://72-62-233-218.sslip.io/
# Expected: HTTP/2 200, Strict-Transport-Security, X-Frame-Options, Content-Security-Policy headers.
```

**Step 5: verify the cron file**

```bash
ssh root@72.62.233.218 'cat /etc/cron.d/lumecav-backup'
# Expected: PATH=... then 30 3 * * * root /opt/lumecav/bin/lumecav-backup.sh >> /var/log/lumecav-backup.log 2>&1
```

**Step 6: trigger the first encrypted backup and verify**

```bash
ssh root@72.62.233.218 '/opt/lumecav/bin/lumecav-backup.sh && ls -lh /var/backups/lumecav/'
# Expected: *.dump.gpg, *-stockage.manifeste.gpg and the stockage/ folder (not *.sql.gz)
```

**Step 7: pull from the laptop and test-decrypt**

```powershell
Start-ScheduledTask -TaskName LumecavBackupPull
# Wait a moment, then check %USERPROFILE%\LumecavBackups\ for *.gpg files.
```

```bash
# In Git Bash: decrypt the database backup and check it is readable:
gpg --decrypt ~/LumecavBackups/$(date +%F).dump.gpg | pg_restore --list | head -20
```

**Step 8: update bookmarks**

Replace any saved `http://72.62.233.218` bookmarks with `https://72-62-233-218.sslip.io`.
