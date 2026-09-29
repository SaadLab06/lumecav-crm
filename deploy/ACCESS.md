# LUMECAV CRM: access, links and logs

No secret is written here. Every password is on the VPS, readable by root only, and the
commands below fetch it.

## Links

| What | Where | Login |
|---|---|---|
| **CRM** (the app) | https://72-62-233-218.sslip.io | the six accounts, see below |
| **Supabase Studio** (tables, SQL editor, auth users, storage) | http://localhost:8000 through the tunnel | `lumecav` + dashboard password |
| **Postgres** (psql, DBeaver, TablePlus) | `localhost:5433` through the tunnel | user `postgres.lumecav`, db `postgres` |
| **n8n** (automations) | http://localhost:15678 through the tunnel | the owner account you create on first visit |
| **Code** | https://github.com/SaadLab06/lumecav-crm (private) | your GitHub account |
| **VPS** | `ssh root@72.62.233.218` | laptop key `~/.ssh/lumecav_vps` |
| **Hostinger panel** (reboot, snapshots, OS) | https://hpanel.hostinger.com | your Hostinger account |

The CRM URL uses [sslip.io](https://sslip.io) (public wildcard DNS mapping
`72-62-233-218.sslip.io` to the IP), which gives Caddy a real Let's Encrypt certificate
without a custom domain. When a domain is available: `LUMECAV_HOST=crm.example.com bash
deploy/deploy.sh root@72.62.233.218`. Changing the origin logs every user out once. The CRM
used to be at `http://72.62.233.218`: that address no longer serves it, and the move to the
sslip.io address logged everyone out once.

Studio, Postgres and n8n are deliberately not on the internet: only ports 22, 80 and 443 are open.
Reach them through an SSH tunnel, left open in its own terminal while you work. n8n uses local port 15678, not 5678, because
5678 is usually taken on this laptop by the local n8n from another project:

```bash
ssh -N -L 8000:127.0.0.1:8000 -L 5433:127.0.0.1:5432 -L 15678:127.0.0.1:5678 root@72.62.233.218
```

## Passwords

```bash
ssh root@72.62.233.218 cat /root/lumecav-comptes.txt                                   # the six CRM accounts
ssh root@72.62.233.218 "grep -E '^(DASHBOARD_PASSWORD|POSTGRES_PASSWORD)=' /opt/lumecav/supabase/.env"
```

`DASHBOARD_PASSWORD` opens Studio, `POSTGRES_PASSWORD` opens Postgres. Connection string,
with the tunnel open:

```
postgresql://postgres.lumecav:<POSTGRES_PASSWORD>@localhost:5433/postgres
```

`N8N_LECTURE_SECRET` in the same `.env` is the document-reading secret, copied there on
every deploy from `/opt/lumecav/n8n/lecture.secret` (see `deploy/README.md`, "n8n").

**Two-factor (Admin, Lukasz).** Mandatory: at sign-in the CRM makes them enrol an
authenticator app, then asks for its 6-digit code at every sign-in (the rule is
`app.mfa_obligatoire`: whoever can modify Accès, or modify both B and C). Lost phone:
Admin, after passing its own code, opens Accès, block Comptes, "Retirer la 2FA (téléphone
perdu)"; the person enrols a new phone at next sign-in. Forgotten password: same block,
"Réinitialiser le mot de passe" (shown once, to be changed at next sign-in). Admin's own
lost phone is the one case left for SSH: delete Admin's rows in `auth.mfa_factors` from
the Studio SQL editor, and Admin enrols again at next sign-in.

## Logs

**Business log.** The CRM's own "Journal" screen (Lukasz and Admin): who changed what, when.

**Technical logs**, one container per service:

```bash
ssh root@72.62.233.218 docker ps                                  # all services and their health
ssh root@72.62.233.218 /opt/lumecav/bin/lumecav-veille.sh --verbeux   # every check, one line each
ssh root@72.62.233.218 docker logs --tail 100 -f supabase-auth    # logins, sessions
```

| Container | What its log shows |
|---|---|
| `lumecav-caddy` | every web request to the app and API |
| `supabase-auth` | logins, failed logins, tokens |
| `supabase-rest` | database API requests (PostgREST) |
| `supabase-db` | Postgres errors, slow queries, RPC `raise exception` |
| `supabase-edge-functions` | the `parcours`, `lire-document`, `comptes`, `woo-produit` and `verifier-fiche` functions (document reads log an HTTP status, never the file; a provisional password is never logged) |
| `supabase-storage` | file uploads and downloads |
| `supabase-envoy` | the internal API gateway |
| `realtime-dev.supabase-realtime` | live updates |
| `n8n` | automations: workflow runs, errors, document reading (Mistral OCR) |
| `n8n-runners` | Code node execution |
| (cron) lumecav-veille | `journalctl -t lumecav-veille`: every alert and every return to normal |
| (cron) lumecav-backup | `/var/log/lumecav-backup.log` and `journalctl -t lumecav-backup` |
| (cron) lumecav-exercice | `/var/log/lumecav-exercice.log`; reports in `/var/backups/lumecav/exercice-*.txt` |

Studio also has a Logs page, but it needs the analytics stack, which is not installed (it
adds two heavy containers for little gain at this size). `docker logs` covers the same.

## Backups

Nightly into `/var/backups/lumecav/` (root only), 14 days kept. When the GPG public key is
deployed the backups are encrypted (`*.gpg`); before the key is deployed they fall back to
plaintext gzip (`*.sql.gz`). Once a successful encrypted dump is produced, the backup script
deletes all plaintext `*.sql.gz` files from the same directory. The laptop pull task
downloads `*.gpg` files daily to `%USERPROFILE%\LumecavBackups\` (60 days kept). See
`deploy/backup/restore.md` for decrypt and restore steps. Since wave 14 the storage files
are an incremental encrypted per-file mirror (`stockage/`), a weekly restore drill writes
`exercice-YYYY-MM-DD.txt`, and the watchdog shows a failure to Admin in the CRM (see
`deploy/README.md` section 4).

n8n backs up at 03:40 UTC. With the GPG key present it writes `n8n-YYYY-MM-DD.tgz.gpg`
(encrypted; contains the SQLite database, workflows, credentials, and the `N8N_ENCRYPTION_KEY`
needed to decrypt them). Without the key it writes a root-only plaintext `n8n-YYYY-MM-DD.tgz`
and logs a WARNING. The laptop pull (`*.gpg`) picks up both the CRM and n8n encrypted archives.

```bash
# Verify backup type (encrypted = good):
ssh root@72.62.233.218 'ls -lh /var/backups/lumecav/'
```

## Redeploy after a change

```bash
bash deploy/deploy.sh root@72.62.233.218
```

Applies only new migrations and republishes the app. Data, accounts and secrets are kept.
Quotes, invoices and parcel labels are read for real (OCR through `lire-document` and n8n).

The business date follows the real calendar once `deploy/mise-en-service.sh` has been run
(one-off go-live: purges demo data and switches to the real clock).

To switch to a custom domain:

```bash
LUMECAV_HOST=crm.example.com bash deploy/deploy.sh root@72.62.233.218
```
