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
# The container runs as `node` (uid 1000) and must own its file folder.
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

# Nightly full backup at 03:40, after the CRM's 03:30 dump. n8n stops for a few seconds so
# the SQLite file is copied consistently; the .env is included because the encryption key
# in it is the only way to decrypt the saved credentials. 14 days kept.
cat > /etc/cron.d/lumecav-n8n-backup <<'CRON'
40 3 * * * root cd /opt/lumecav/n8n && docker compose stop -t 20 n8n >/dev/null 2>&1 && docker run --rm -v n8n_n8n_data:/data:ro -v /opt/lumecav/n8n:/cfg:ro -v /var/backups/lumecav:/out alpine tar czf /out/n8n-$(date +\%F).tgz -C / data cfg/.env && chmod 600 /var/backups/lumecav/n8n-$(date +\%F).tgz ; docker compose start n8n >/dev/null 2>&1 ; find /var/backups/lumecav -name 'n8n-*.tgz' -mtime +14 -delete
CRON

echo "n8n $VERSION up. Editor: ssh -N -L 15678:127.0.0.1:5678 root@<vps>  then http://localhost:15678"
