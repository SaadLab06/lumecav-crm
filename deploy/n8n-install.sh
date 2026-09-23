#!/usr/bin/env bash
# Runs ON THE VPS as root. Installs or updates n8n next to the CRM. Idempotent: secrets
# are generated once and kept, so re-running only applies compose changes.
#   ssh root@HOST 'bash -s' < deploy/n8n-install.sh   (after copying deploy/n8n/ over)
set -euo pipefail

DIR=/opt/lumecav/n8n
VERSION=2.40.5
mkdir -p "$DIR/files/backups" /var/backups/lumecav
# The dumps and the n8n archive (which holds the encryption key) are root only.
chmod 700 /var/backups/lumecav
# Files copied from the laptop keep the Windows uid; everything here is root's, except the
# folder the container (`node`, uid 1000) writes to.
find "$DIR" -path "$DIR/files" -prune -o -exec chown root:root {} +
chown -R 1000:1000 "$DIR/files"

if [ ! -f "$DIR/.env" ]; then
  umask 077
  cat > "$DIR/.env" <<ENV
N8N_VERSION=$VERSION
N8N_ENCRYPTION_KEY=$(openssl rand -hex 32)
N8N_RUNNERS_AUTH_TOKEN=$(openssl rand -hex 32)
ENV
fi
sed -i "s/^N8N_VERSION=.*/N8N_VERSION=$VERSION/" "$DIR/.env"
chmod 600 "$DIR/.env"

cd "$DIR"
docker compose pull -q
docker compose up -d

# Nightly backup at 03:40, after the CRM's 03:30 dump: deploy/n8n/backup.sh (encrypted to
# /etc/lumecav/backup-pubkey.asc when present, root-only plain archive otherwise).
chmod 700 "$DIR/backup.sh"
cat > /etc/cron.d/lumecav-n8n-backup <<'CRON'
40 3 * * * root /opt/lumecav/n8n/backup.sh >> /var/log/lumecav-n8n-backup.log 2>&1
CRON


echo "n8n $VERSION up. Editor: ssh -N -L 15678:127.0.0.1:5678 root@<vps>  then http://localhost:15678"
