#!/usr/bin/env bash
# Runs on the laptop (Git Bash). Needs key-based SSH to the VPS; see deploy/README.md.
# Default invocation (https://lume33.cloud since 2026-09-29; sslip.io before):
#   bash deploy/deploy.sh root@72.62.233.218
# With a real domain:
#   LUMECAV_HOST=crm.example.com bash deploy/deploy.sh root@72.62.233.218
set -euo pipefail
HOST="${1:?usage: deploy.sh user@host [lumecav_host]}"
LUMECAV_HOST="${LUMECAV_HOST:-${2:-lume33.cloud}}"
PUBLIC_URL="https://${LUMECAV_HOST}"
cd "$(dirname "$0")/.."

ssh -o BatchMode=yes "$HOST" true || { echo "Key-based SSH to $HOST does not work yet, see deploy/README.md"; exit 1; }

pack() { tar czf - supabase/migrations supabase/seed.sql supabase/functions src/domain deploy "$@"; }
push() { ssh "$HOST" "mkdir -p /opt/lumecav/release && rm -rf /opt/lumecav/release/* && tar xzf - -C /opt/lumecav/release"; }

echo "== 1/3 Stack and database"
pack | push
ssh "$HOST" "LUMECAV_HOST='$LUMECAV_HOST' bash /opt/lumecav/release/deploy/remote-install.sh"

echo "== 2/3 Build the app against the VPS"
ANON=$(ssh "$HOST" "grep '^ANON_KEY=' /opt/lumecav/supabase/.env | cut -d= -f2-")
rm -rf dist
# AI n8n: steps 3, 4, 21 and 29 read real files through lire-document and n8n (step 1/3
# installed the function and its secret; without the secret those reads answer 503).
# WordPress noop: step 84 saves the link with the ID "à retrouver" until the read-only
# WooCommerce key exists and the woo-produit workflow is published, then VITE_WP_DRIVER=serveur
# (docs/wave14/woo.md, mise en service step 3). VITE_SLACK_DRIVER is inert since wave 14:
# Slack messages leave through the n8n drain (0730), never from the browser.
VITE_SUPABASE_URL="$PUBLIC_URL" VITE_SUPABASE_ANON_KEY="$ANON" \
VITE_SLACK_DRIVER=log VITE_STORAGE_DRIVER=supabase VITE_WP_DRIVER=noop VITE_AI_DRIVER=n8n \
  ./node_modules/.bin/vite build
# The local control panel signs into any role in one click. Never on a public host.
rm -f dist/dashboard.html

echo "== 3/3 Publish"
pack dist | push
ssh "$HOST" "LUMECAV_HOST='$LUMECAV_HOST' bash /opt/lumecav/release/deploy/remote-install.sh"
curl -fsS --retry 10 --retry-delay 3 --retry-all-errors -o /dev/null -w "App answers HTTP %{http_code}\n" "$PUBLIC_URL/"

# The server watchdog once, verbose (deploy/veille/lumecav-veille.sh, installed in step 1/3):
# every check on one line each. It exits 2 on an alert, which informs and never fails a deploy
# that is already published; the same alerts reach the CRM banner for Admin.
echo "== Server watchdog"
ssh "$HOST" "/opt/lumecav/bin/lumecav-veille.sh --verbeux" || true
