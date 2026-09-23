# LUMECAV CRM: access, links and logs

No secret is written here. Every password is on the VPS, readable by root only, and the
commands below fetch it.

## Links

| What | Where | Login |
|---|---|---|
| **CRM** (the app) | http://72.62.233.218 | the six accounts, see below |
| **Supabase Studio** (tables, SQL editor, auth users, storage) | http://localhost:8000 through the tunnel | `lumecav` + dashboard password |
| **Postgres** (psql, DBeaver, TablePlus) | `localhost:5433` through the tunnel | user `postgres.lumecav`, db `postgres` |
| **n8n** (automations) | http://localhost:15678 through the tunnel | the owner account you create on first visit |
| **Code** | https://github.com/SaadLab06/lumecav-crm (private) | your GitHub account |
| **VPS** | `ssh root@72.62.233.218` | laptop key `~/.ssh/lumecav_vps` |
| **Hostinger panel** (reboot, snapshots, OS) | https://hpanel.hostinger.com | your Hostinger account |

Studio, Postgres and n8n are deliberately not on the internet: only ports 22 and 80 are open.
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

## Logs

**Business log.** The CRM's own "Journal" screen (Lukasz and Admin): who changed what, when.

**Technical logs**, one container per service:

```bash
ssh root@72.62.233.218 docker ps                                  # all services and their health
ssh root@72.62.233.218 docker logs --tail 100 -f supabase-auth    # logins, sessions
```

| Container | What its log shows |
|---|---|
| `lumecav-caddy` | every web request to the app and API |
| `supabase-auth` | logins, failed logins, tokens |
| `supabase-rest` | database API requests (PostgREST) |
| `supabase-db` | Postgres errors, slow queries, RPC `raise exception` |
| `supabase-edge-functions` | the `parcours` function |
| `supabase-storage` | file uploads and downloads |
| `supabase-envoy` | the internal API gateway |
| `realtime-dev.supabase-realtime` | live updates |
| `n8n` | automations: workflow runs, errors |
| `n8n-runners` | Code node execution |

Studio also has a Logs page, but it needs the analytics stack, which is not installed (it
adds two heavy containers for little gain at this size). `docker logs` covers the same.

## Backups

Nightly into `/var/backups/lumecav/` (root only), 14 days kept: the CRM database at 03:30
(`YYYY-MM-DD.sql.gz`), then n8n at 03:40 (`n8n-YYYY-MM-DD.tgz`: workflows, credentials, and the
encryption key without which the credentials cannot be decrypted; n8n stops for a few seconds).

```bash
scp root@72.62.233.218:/var/backups/lumecav/*.sql.gz .             # copy them off the box
```

## Redeploy after a change

```bash
bash deploy/deploy.sh root@72.62.233.218 http://72.62.233.218
```

Applies only new migrations and republishes the app. Data, accounts and secrets are kept.
