# Restoring a LUMECAV backup

Backups are produced nightly at 03:30 UTC by `/opt/lumecav/bin/lumecav-backup.sh`.
When the GPG public key is deployed they are encrypted; the sections below cover both cases.

## Prerequisites

- The private key `lumecav-backup@local` in your local GPG keyring (from the USB stick
  or password manager where you stored it after running `setup-laptop.ps1`).
- `pg_restore` available: either installed locally or via the Supabase Postgres Docker
  container on a VPS (use `docker exec supabase-db pg_restore ...`).

Import the private key if it is not in the keyring:

```bash
gpg --import lumecav-backup-sec.asc
```

---

## 1. Decrypt and inspect a database backup

Database backups are in custom (`-Fc`) pg_dump format.

```bash
# Decrypt to a file (Git Bash / Linux):
gpg --decrypt 2026-09-24.dump.gpg > 2026-09-24.dump

# List the contents without restoring:
pg_restore --list 2026-09-24.dump | head -40
```

---

## 2. Restore the database to a running VPS

The simplest path: deploy a fresh VPS with `deploy.sh` (it creates an empty database),
then overwrite it with the backup.

```bash
# 1. Copy the backup to the VPS:
scp -i ~/.ssh/lumecav_vps 2026-09-24.dump.gpg root@72.62.233.218:/tmp/

# 2. Decrypt on the VPS (requires the private key there, OR decrypt locally and scp the .dump):
#    Option A - decrypt locally, then scp the plaintext dump:
gpg --decrypt 2026-09-24.dump.gpg | ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 \
    "cat > /tmp/restore.dump"

# 3. Restore into the running Postgres container:
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 \
    "docker exec -i supabase-db pg_restore -U postgres -d postgres --clean --if-exists /tmp/restore.dump; rm /tmp/restore.dump"
```

Restart the Supabase stack after a restore so that in-memory caches are cleared:

```bash
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 \
    "cd /opt/lumecav/supabase && docker compose restart"
```

---

## 3. Restore storage bucket files

Storage backups are tarballs (`*-storage.tar.gpg`).

```bash
# Decrypt and extract locally (to inspect):
gpg --decrypt 2026-09-24-storage.tar.gpg | tar -xf - -C ./storage-restore/

# Restore to VPS: find the storage volume path, then replace its contents.
#   Option A - pipe decrypt directly into the VPS storage volume:
gpg --decrypt 2026-09-24-storage.tar.gpg | ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 \
    "VOL=\$(docker inspect supabase-storage \
        --format '{{range .Mounts}}{{if eq .Destination \"/var/lib/storage\"}}{{.Source}}{{end}}{{end}}'); \
     mkdir -p \"\$VOL\"; tar -xf - -C \"\$VOL\""
```

---

## 4. Restore a plaintext fallback backup

If the GPG public key was not deployed yet, the backup is a `.sql.gz` file (plain pg_dump
text format, not custom):

```bash
scp -i ~/.ssh/lumecav_vps 2026-09-24.sql.gz root@72.62.233.218:/tmp/
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 \
    "gunzip -c /tmp/2026-09-24.sql.gz | docker exec -i supabase-db psql -U postgres -d postgres; rm /tmp/2026-09-24.sql.gz"
```

---

## 5. Restore n8n

n8n backups are produced nightly at 03:40 UTC by `/opt/lumecav/n8n/backup.sh` and written to
`/var/backups/lumecav/n8n-YYYY-MM-DD.tgz.gpg`. The archive contains:

- `data/database.sqlite` (workflows, executions, credentials)
- `cfg/.env` (includes `N8N_ENCRYPTION_KEY`, required to decrypt saved credentials)

**Decrypt and inspect:**

```bash
gpg --decrypt n8n-2026-09-24.tgz.gpg | tar -tzf -
```

**Restore n8n on the VPS:**

```bash
# 1. Stop n8n:
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 \
    "cd /opt/lumecav/n8n && docker compose stop n8n n8n-runners"

# 2. Pipe the decrypted archive into the VPS:
gpg --decrypt n8n-2026-09-24.tgz.gpg | ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 \
    "tar -xzf - -C /opt/lumecav/n8n"

# 3. Start n8n:
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 \
    "cd /opt/lumecav/n8n && docker compose start n8n n8n-runners"
```

The `N8N_ENCRYPTION_KEY` in the restored `cfg/.env` must match what n8n starts with;
if they differ, all saved credentials in the database will be unreadable. The restore
above overwrites `cfg/.env` with the backup copy, so they will match.

---

## Key backup reminder

The GPG private key is the only thing that can decrypt these backups. Back it up now if
you have not already:

```bash
gpg --export-secret-keys --armor lumecav-backup@local > lumecav-backup-sec.asc
# Store lumecav-backup-sec.asc in your password manager AND on an encrypted USB stick.
# Never commit it to the repository.
```
