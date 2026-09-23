#!/usr/bin/env bash
# Nightly n8n backup, run by /etc/cron.d/lumecav-n8n-backup (installed by n8n-install.sh).
# The archive holds the SQLite database (workflows, credentials) and the .env with
# N8N_ENCRYPTION_KEY, which decrypts those credentials, so it is encrypted to the backup
# public key when that key exists; the laptop's nightly pull fetches every *.gpg. Without the
# key it falls back to a root-only plain archive and says so in the log.
set -uo pipefail

OUT=/var/backups/lumecav
KEY="${LUMECAV_BACKUP_PUBKEY:-/etc/lumecav/backup-pubkey.asc}"
D=$(date +%F)
log() { echo "$(date -Is) n8n-backup: $*"; }

mkdir -p "$OUT" && chmod 700 "$OUT"
cd /opt/lumecav/n8n || exit 1

# n8n stops for a few seconds so SQLite is copied consistently; it restarts whatever happens.
docker compose stop -t 20 n8n >/dev/null 2>&1 || { log "could not stop n8n, no backup"; exit 1; }
trap 'docker compose start n8n >/dev/null 2>&1' EXIT

archive() {
  docker run --rm -v n8n_n8n_data:/data:ro -v /opt/lumecav/n8n:/cfg:ro alpine tar czf - -C / data cfg/.env
}

if [ -f "$KEY" ]; then
  dest="$OUT/n8n-$D.tgz.gpg"
  if archive | gpg --batch --yes --trust-model always --encrypt --recipient-file "$KEY" -o "$dest.tmp"; then
    mv -f "$dest.tmp" "$dest" && chmod 600 "$dest"
    rm -f "$OUT"/n8n-*.tgz   # the plain archives from before encryption
    log "ok, encrypted: $dest"
  else
    rm -f "$dest.tmp"
    log "FAILED to write $dest"
    exit 1
  fi
else
  dest="$OUT/n8n-$D.tgz"
  log "WARNING: $KEY missing, writing an UNENCRYPTED archive"
  if archive > "$dest.tmp"; then
    mv -f "$dest.tmp" "$dest" && chmod 600 "$dest"
    log "ok, plain: $dest"
  else
    rm -f "$dest.tmp"
    log "FAILED to write $dest"
    exit 1
  fi
fi

find "$OUT" -name 'n8n-*.tgz' -mtime +14 -delete
find "$OUT" -name 'n8n-*.tgz.gpg' -mtime +14 -delete
