# Restoring a LUMECAV backup

Backups are produced nightly at 03:30 UTC by `/opt/lumecav/bin/lumecav-backup.sh`
(source: `deploy/backup/lumecav-backup.sh`): the encrypted database dump
`YYYY-MM-DD.dump.gpg` and the encrypted per-file mirror of the storage volume (section 3).
When the GPG public key is not deployed, only a plain dump is written and no file is
mirrored; the sections below cover both cases. A restore drill checks every week that a
dump restores completely (section 3b), and the server watchdog
(`/opt/lumecav/bin/lumecav-veille.sh`) alerts Admin in the CRM when a backup is late.

## Prerequisites

- The private key `lumecav-backup@local` in your local GPG keyring (from the USB stick
  or password manager where you stored it after running `setup-laptop.ps1`).
- `pg_restore` available: either installed locally or via the Supabase Postgres Docker
  container on a VPS (use `docker exec supabase-db pg_restore ...`).

The private key should carry a passphrase and have an offline copy (password manager or
encrypted USB stick). If it has none yet, on the laptop:

```bash
gpg --passwd lumecav-backup@local          # sets the passphrase
gpg --export-secret-keys --armor lumecav-backup@local > lumecav-backup-sec.asc   # offline copy
```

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

## 3. Restore the storage files

Since wave 14 the nightly script no longer tars the whole volume. It keeps an
**incremental, encrypted mirror**: one entry per stored file version, under
`/var/backups/lumecav/stockage/<path under the storage volume>.tar.gpg`, each one a
`tar --xattrs` of that single file. The extended attributes matter: Supabase's file backend
keeps each file's content type in `user.supabase.content-type` and serves
`application/octet-stream` without it. Every night also writes
`YYYY-MM-DD-stockage.manifeste.gpg`: the encrypted list (path, size, mtime, sha256) of what
the volume held that night. A file deleted from the CRM moves to
`stockage/.corbeille/<date>/` and stays 30 days; the laptop keeps its copy 60 days after it
left the VPS.

The laptop pull copies the mirror to `%USERPROFILE%\LumecavBackups\stockage\`. To rebuild
the volume as it was on a given night (Git Bash, with the private key imported):

```bash
cd ~/LumecavBackups
NUIT=2026-09-24
mkdir -p ./storage-restore
gpg --decrypt $NUIT-stockage.manifeste.gpg | cut -f1 | while IFS= read -r rel; do
  f="stockage/$rel.tar.gpg"
  # A path too long for Windows is kept under stockage/_longs/, named by its SHA-1.
  [ -f "$f" ] || f="stockage/_longs/$(printf '%s' "$f" | sha1sum | cut -c1-40).tar.gpg"
  gpg --batch --quiet --decrypt "$f" |
    tar --xattrs --xattrs-include='user.*' -xpf - -C ./storage-restore
done
```

Git Bash's tar drops the attributes on NTFS, so for a real restore run the extraction on the
VPS (or any Linux box) instead: copy the decrypted `.tar` entries there and extract them
into the volume as root, as below. Never extract into the live volume while
`supabase-storage` serves a file you are replacing.

```bash
# On the VPS, as root, the entries decrypted on the laptop and copied to /root/restore/:
VOL=$(docker inspect supabase-storage \
  --format '{{range .Mounts}}{{if eq .Destination "/var/lib/storage"}}{{.Source}}{{end}}{{end}}')
for t in /root/restore/*.tar; do tar --xattrs --xattrs-include='user.*' -xpf "$t" -C "$VOL"; done
python3 -c "import os,sys; print(os.listxattr(sys.argv[1]))" "$VOL/<one restored file>"   # user.supabase.* expected
```

Archives from before wave 14 (`YYYY-MM-DD-storage.tar.gpg`, whole volume, no attributes)
age out after 14 days; extract them the same way. `deploy/nettoyage-test.sh` writes its own
`avant-nettoyage-<stamp>-fichiers.tar.gpg` (whole volume, attributes included) before a
cleanup; it is kept 30 days.

---

## 3b. The weekly restore drill

`/opt/lumecav/bin/lumecav-exercice.sh` runs every Sunday at 05:15 UTC (and by hand at any
time). It needs no key and only ever reads live data:

1. one read-only transaction exports a snapshot, counts the rows of every table and lists
   `storage.objects`; `pg_dump -Fc --snapshot` reads the same snapshot;
2. a throwaway Postgres from the `supabase-db` image (no network, removed at the end) gets
   the roles (`pg_dumpall --roles-only --no-role-passwords`), then
   `pg_restore --clean --if-exists` of that dump, as `supabase_admin`;
3. row counts per table (public, app, auth, storage, cron, lumecav_deploy) must be equal;
4. every `storage.objects` row must have its file on the volume, with its content type, and
   in the encrypted mirror.

The report is `/var/backups/lumecav/exercice-YYYY-MM-DD.txt` (line 1 `PASS` or `FAIL`, line 2
the summary), shown by the watchdog in the CRM banner and pulled by the laptop. It lists the
`pg_restore` errors it ignored (objects the image already owns: vault, the storage schema,
graphql, event trigger owners) and the roles the image lacked (roles created by migrations,
such as `lumecav_notif`). Those roles exist on a VPS rebuilt with `deploy.sh`, which is why
section 2 restores into a freshly deployed stack.

The drill proves the dump and restore procedure, not the GPG envelope (the VPS cannot
decrypt, by design). Once a month, on the laptop:

```powershell
powershell -File deploy\backup\pull-backups.ps1 -Verifier
```

decrypts the newest dump, manifest, n8n archive and one mirror entry to a temporary folder,
checks their formats, and deletes the plaintext.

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

- `data/...`: the whole `n8n_n8n_data` volume, which n8n mounts at `/home/node/.n8n`
  (`database.sqlite` with workflows, executions and credentials, plus n8n's own `config`)
- `cfg/.env`: the compose `.env` (`N8N_VERSION`, `N8N_ENCRYPTION_KEY`, required to decrypt
  the saved credentials, and `N8N_RUNNERS_AUTH_TOKEN`)

Neither goes back where a plain `tar -x` into `/opt/lumecav/n8n` would put it: n8n reads the
named volume, not a `data/` folder, and compose reads `/opt/lumecav/n8n/.env`, not
`cfg/.env`. Extract to a temporary folder, then copy each part to its real place.

**Decrypt and inspect:**

```bash
gpg --decrypt n8n-2026-09-24.tgz.gpg | tar -tzf -
```

**Restore n8n on the VPS:**

```bash
# 1. Stop n8n (the runners depend on it):
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 \
    "cd /opt/lumecav/n8n && docker compose stop runners n8n"

# 2. Pipe the decrypted archive into a root-only temporary folder on the VPS:
gpg --decrypt n8n-2026-09-24.tgz.gpg | ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 \
    "rm -rf /root/n8n-restore && mkdir -m 700 /root/n8n-restore && tar -xzf - -C /root/n8n-restore"

# 3. The volume's content back into the volume (owned by the node user, uid 1000), and the
#    .env back where compose reads it, root only:
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 \
    "docker run --rm -v n8n_n8n_data:/data -v /root/n8n-restore:/src:ro alpine \
       sh -c 'cp -a /src/data/. /data/ && chown -R 1000:1000 /data' \
     && install -m 600 /root/n8n-restore/cfg/.env /opt/lumecav/n8n/.env"

# 4. Start n8n, then remove the plaintext copy:
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 \
    "cd /opt/lumecav/n8n && docker compose up -d && rm -rf /root/n8n-restore"
```

`cp -a` over the volume keeps files the backup does not have (for example a newer
execution log); to get exactly the night's state, empty the volume first inside the same
`alpine` command (`find /data -mindepth 1 -delete && cp -a ...`). The `N8N_ENCRYPTION_KEY`
n8n starts with must be the one that encrypted the credentials: step 3 puts the backup's
`.env` in place and step 4 recreates the containers with it, so they match. On a new VPS,
install n8n first (`deploy/n8n-install.sh`, which creates the volume and the compose file),
then run steps 1 to 4.

---

## Key backup reminder

The GPG private key is the only thing that can decrypt these backups. Back it up now if
you have not already:

```bash
gpg --export-secret-keys --armor lumecav-backup@local > lumecav-backup-sec.asc
# Store lumecav-backup-sec.asc in your password manager AND on an encrypted USB stick.
# Never commit it to the repository.
```
