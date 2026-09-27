#!/usr/bin/env bash
# Runs ON THE VPS as root, from /opt/lumecav/release (deploy.sh uploads it there).
# First run installs Docker, the self-hosted Supabase stack and Caddy, generates every
# secret, applies the migrations and the seed, and replaces the demo passwords.
# Later runs apply only migrations not yet recorded and refresh the edge functions.
set -euo pipefail

ROOT=/opt/lumecav
REL=$ROOT/release
SB=$ROOT/supabase
# LUMECAV_HOST is the single hostname variable for TLS, the app URL, and security headers.
# Default: sslip.io address resolves to the IP via public wildcard DNS (no domain needed).
# To switch to a real domain: export LUMECAV_HOST=crm.example.com before calling this script.
LUMECAV_HOST="${LUMECAV_HOST:-72-62-233-218.sslip.io}"
PUBLIC_URL="https://${LUMECAV_HOST}"

log() { printf '\n== %s\n' "$*"; }

# ---------------------------------------------------------------- base packages
if ! command -v docker >/dev/null; then
  log "Installing Docker"
  curl -fsSL https://get.docker.com | sh
fi
command -v git >/dev/null || { apt-get update -qq && apt-get install -y -qq git; }
command -v openssl >/dev/null || apt-get install -y -qq openssl
command -v gpg >/dev/null || { apt-get update -qq; apt-get install -y -qq gnupg2; }

# ------------------------------------------------------------------- firewall
# Docker publishes ports past ufw, which is why every Supabase port is also bound to
# 127.0.0.1 below. ufw only has to cover what runs on the host itself.
if command -v ufw >/dev/null; then
  ufw allow 22/tcp >/dev/null; ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null; ufw allow 443/udp >/dev/null  # udp for HTTP/3 (QUIC)
  ufw --force enable >/dev/null
fi

# ------------------------------------------------------------- supabase stack
setenv() { # rewrites existing keys; appends new ones if not present
  if grep -q "^$1=" "$SB/.env"; then
    sed -i "s|^$1=.*|$1=$2|" "$SB/.env"
  else
    echo "$1=$2" >> "$SB/.env"
  fi
}

if [ ! -f "$SB/docker-compose.yml" ]; then
  log "Fetching the self-hosted Supabase compose files"
  tmp=$(mktemp -d)
  git clone --depth 1 --filter=blob:none --sparse https://github.com/supabase/supabase "$tmp/sb" -q
  git -C "$tmp/sb" sparse-checkout set docker
  mkdir -p "$SB" && cp -r "$tmp/sb/docker/." "$SB/"
  rm -rf "$tmp"
  cp "$SB/.env.example" "$SB/.env"
  chmod 600 "$SB/.env"

  b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
  jwt() {
    local h p s
    h=$(printf '{"alg":"HS256","typ":"JWT"}' | b64url)
    p=$(printf '{"role":"%s","iss":"supabase","iat":%s,"exp":%s}' "$1" "$(date +%s)" "$(( $(date +%s) + 10*365*24*3600 ))" | b64url)
    s=$(printf '%s.%s' "$h" "$p" | openssl dgst -sha256 -hmac "$JWT_SECRET" -binary | b64url)
    printf '%s.%s.%s' "$h" "$p" "$s"
  }
  rnd() { openssl rand -hex "$1"; }

  JWT_SECRET=$(rnd 32)
  setenv POSTGRES_PASSWORD "$(rnd 24)"
  setenv JWT_SECRET "$JWT_SECRET"
  setenv ANON_KEY "$(jwt anon)"
  setenv SERVICE_ROLE_KEY "$(jwt service_role)"
  setenv DASHBOARD_USERNAME lumecav
  setenv DASHBOARD_PASSWORD "$(rnd 16)"
  setenv SECRET_KEY_BASE "$(rnd 32)"
  setenv VAULT_ENC_KEY "$(rnd 16)"
  setenv PG_META_CRYPTO_KEY "$(rnd 16)"
  setenv LOGFLARE_PUBLIC_ACCESS_TOKEN "$(rnd 24)"
  setenv LOGFLARE_PRIVATE_ACCESS_TOKEN "$(rnd 24)"
  setenv POOLER_TENANT_ID lumecav

  # Nothing from the stack listens on a public interface; Caddy is the only way in.
  # Port lines look like `- ${API_GW_HTTP_PORT:-${KONG_HTTP_PORT:-8000}}:8000/tcp` or
  # `- 4000:4000`; the docker
  # socket volume (`- ${DOCKER_SOCKET_LOCATION}:/var/run/...`) must not match.
  sed -i -E 's#^(\s*-\s*)"?(\$\{.*\}|[0-9]+):([0-9]+)(/tcp)?"?\s*$#\1"127.0.0.1:\2:\3\4"#' "$SB/docker-compose.yml"
fi

# Every run, not only the first: the public URL changes when LUMECAV_HOST does, and an
# already installed VPS must pick up the hardening too.
setenv SITE_URL "$PUBLIC_URL"
setenv API_EXTERNAL_URL "$PUBLIC_URL"
setenv SUPABASE_PUBLIC_URL "$PUBLIC_URL"
setenv ADDITIONAL_REDIRECT_URLS ""
# Internal CRM: accounts are created by Admin, nobody signs themselves up.
setenv DISABLE_SIGNUP true
setenv ENABLE_EMAIL_AUTOCONFIRM true

# Real document reading: lire-document forwards files to n8n with the shared secret n8n's
# webhook credential checks. Copied into .env here, before `docker compose up -d`, because
# only a recreate re-reads env (the `restart functions` further down does not). The value
# is never echoed and never handed to sed: delete the key, then append with printf.
LECTURE_SECRET_FILE=$ROOT/n8n/lecture.secret
if [ -r "$LECTURE_SECRET_FILE" ] && [ -s "$LECTURE_SECRET_FILE" ]; then
  secret=$(tr -d '\r\n' < "$LECTURE_SECRET_FILE")
  motif='^[A-Za-z0-9+/=_-]+$'  # hex or base64: nothing compose would interpolate or cut
  if [[ "$secret" =~ $motif ]]; then
    sed -i '/^N8N_LECTURE_SECRET=/d' "$SB/.env"
    printf 'N8N_LECTURE_SECRET=%s\n' "$secret" >> "$SB/.env"
    chmod 600 "$SB/.env"
  else
    log "WARNING: $LECTURE_SECRET_FILE has characters .env cannot carry; N8N_LECTURE_SECRET left as it was"
  fi
  unset secret
else
  log "WARNING: $LECTURE_SECRET_FILE missing or empty; document reading answers 503 until it exists and deploy.sh runs again"
fi

# Explicit environment for two containers the upstream compose lists by hand, so .env alone
# would not reach them. Compose interpolates the ${...} below from $SB/.env (hence the quoted
# heredoc), and only loads this file because COMPOSE_FILE lists it (next block).
#   auth       hardening (M-4)
#   functions  SITE_URL for the CORS allowlist of parcours and lire-document; the n8n
#              webhook, reached over the shared supabase_default network, never the internet
cat > "$SB/docker-compose.override.yml" <<'YML'
services:
  auth:
    environment:
      GOTRUE_MFA_TOTP_ENROLL_ENABLED: "true"
      GOTRUE_MFA_TOTP_VERIFY_ENABLED: "true"
      GOTRUE_PASSWORD_MIN_LENGTH: "12"
  functions:
    environment:
      SITE_URL: ${SITE_URL}
      N8N_LECTURE_URL: http://n8n:5678/webhook/lumecav/lecture
      N8N_LECTURE_SECRET: ${N8N_LECTURE_SECRET}
YML

# Upstream .env.example sets COMPOSE_FILE (self-hosted 0.5.0 onwards), and once it is set
# Compose stops merging docker-compose.override.yml by itself. Append it, last so it wins,
# keeping any override already listed (./run.sh config add ...). No COMPOSE_FILE at all
# (older .env): the automatic merge still applies and nothing changes.
cf=$(awk '/^COMPOSE_FILE=/{v=substr($0,14)} END{print v}' "$SB/.env" | tr -d "\r\"'")
if [ -n "$cf" ]; then
  case ":$cf:" in
    *:docker-compose.override.yml:*) ;;
    *) log "Listing docker-compose.override.yml in COMPOSE_FILE"
       setenv COMPOSE_FILE "$cf:docker-compose.override.yml" ;;
  esac
fi

# -------------------------------------------------------------- edge functions
# The function imports ../../../src/domain/parcours.ts, a path that only exists in the
# repo. Ship the domain next to it and point the import there; Deno also wants the
# extensionless intra-domain imports spelled with .ts.
log "Installing the parcours edge function"
fn=$SB/volumes/functions/parcours
rm -rf "$fn" && mkdir -p "$fn/_domain"
cp "$REL/supabase/functions/parcours/index.ts" "$fn/index.ts"
cp "$REL/src/domain/"*.ts "$fn/_domain/"
sed -i "s|'\.\./\.\./\.\./src/domain/|'./_domain/|g" "$fn/index.ts"
sed -i -E "s#from '\./([a-z]+)';#from './\1.ts';#g" "$fn/_domain/"*.ts

# lire-document imports nothing local (supabase-js from esm.sh only): a plain copy is enough.
log "Installing the lire-document edge function"
fn=$SB/volumes/functions/lire-document
rm -rf "$fn" && mkdir -p "$fn"
cp "$REL/supabase/functions/lire-document/index.ts" "$fn/index.ts"

# Worker lifetime. The upstream main service gives each function worker a 60 s wall clock,
# and the runtime (per_worker policy) stops routing new requests to a worker at half of it
# and kills it at the full one, in-flight requests included: a request is only sure of
# half. lire-document waits up to 100 s for n8n (whose Mistral call stops at 90 s) after a
# few seconds of checks, so 4 min leaves it 120 s and its own 504 always answers first.
# Rewritten on every run (same line each time); the `restart functions` below applies it.
main=$SB/volumes/functions/main/index.ts
if grep -qsE '^\s*const workerTimeoutMs = ' "$main"; then
  sed -i -E 's/^(\s*const workerTimeoutMs =).*/\1 4 * 60 * 1000/' "$main"
else
  log "WARNING: no workerTimeoutMs in $main; a slow document read can be cut by the runtime"
fi
# The gateway cuts /functions/v1 at its route timeout (Envoy's own default is 15 s).
# Upstream sets 150 s; anything under 110 s would cut a slow read before lire-document's 504.
lds=$SB/volumes/api/envoy/lds.template.yaml
delai=$(awk '/cluster: functions$/{f=1;next} f&&/timeout:/{print $2;exit} f&&/- name:/{exit}' "$lds" 2>/dev/null || true)
case "$delai" in
  0s) ;;  # 0 disables the timeout
  *s) [ "${delai%s}" -ge 110 ] 2>/dev/null ||
        log "WARNING: gateway functions route timeout is $delai in $lds; slow document reads need 110s or more" ;;
  *) log "WARNING: no functions route timeout found in $lds; check the gateway before relying on document reading" ;;
esac

log "Starting Supabase"
( cd "$SB" && docker compose pull -q && docker compose up -d )

psqlx() { docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }
log "Waiting for the database, auth and storage schemas"
for _ in $(seq 1 90); do
  if psqlx -tAc "select 1 from storage.buckets limit 0; select 1 from auth.users limit 0" >/dev/null 2>&1; then break; fi
  sleep 2
done

# ------------------------------------------------------------------ migrations
psqlx -qc "create schema if not exists lumecav_deploy;
           create table if not exists lumecav_deploy.migrations (nom text primary key, quand timestamptz default now());"
premiere=$(psqlx -tAc "select count(*) = 0 from lumecav_deploy.migrations")

# Encrypted dump right before any pending migration on a live database: a schema change
# is exactly when the nightly backup is too old. No key, or the dump fails: stop here.
en_attente=0
for f in "$REL"/supabase/migrations/*.sql; do
  if [ "$(psqlx -tAc "select count(*) from lumecav_deploy.migrations where nom = '$(basename "$f")'")" = "0" ]; then
    en_attente=$((en_attente + 1))
  fi
done
if [ "$premiere" != "t" ] && [ "$en_attente" -gt 0 ]; then
  [ -s /etc/lumecav/backup-pubkey.asc ] || { log "No backup key: refusing to migrate a live database"; exit 1; }
  mkdir -p /var/backups/lumecav && chmod 700 /var/backups/lumecav
  avant=/var/backups/lumecav/avant-migration-$(date +%F-%H%M%S).dump.gpg
  log "Backup before $en_attente migration(s): $avant"
  set -o pipefail
  docker exec supabase-db pg_dump -U postgres -Fc postgres \
    | gpg --batch --yes --trust-model always --encrypt --recipient-file /etc/lumecav/backup-pubkey.asc \
    > "$avant.tmp" && mv "$avant.tmp" "$avant" && chmod 600 "$avant" \
    || { rm -f "$avant.tmp"; log "Backup failed: no migration applied"; exit 1; }
fi

for f in "$REL"/supabase/migrations/*.sql; do
  nom=$(basename "$f")
  if [ "$(psqlx -tAc "select count(*) from lumecav_deploy.migrations where nom = '$nom'")" = "0" ]; then
    log "Migration $nom"
    # One transaction per file, its record included: a failing migration leaves nothing
    # half applied and is not recorded, so the next run applies it again from the start.
    # No migration holds a statement that cannot run in a transaction (checked for
    # concurrently, vacuum, alter type ... add value, alter system, create database).
    { cat "$f"; printf '\ninsert into lumecav_deploy.migrations (nom) values (%s);\n' "'$nom'"; } \
      | psqlx -q --single-transaction
  fi
done

if [ "$premiere" = "t" ]; then
  log "Seed (demo data, six accounts)"
  psqlx -q < "$REL/supabase/seed.sql"
  # The seed gives all six accounts the password `lumecav`, fine on a laptop, not on a
  # public IP. Replace each with a random one and keep the list root-only on the box.
  out=/root/lumecav-comptes.txt
  : > "$out"; chmod 600 "$out"
  for email in $(psqlx -tAc "select email from auth.users order by email"); do
    pw=$(openssl rand -hex 9)  # 18 hex chars; always >= 16 (satisfies GOTRUE_PASSWORD_MIN_LENGTH)
    # Through stdin, so the password never shows in `ps`.
    echo "update auth.users set encrypted_password = extensions.crypt('$pw', extensions.gen_salt('bf')) where email = '$email';" | psqlx -q
    echo "$email  $pw" >> "$out"
  done
fi

# New function code and the main service's worker lifetime, when `up -d` above had no
# config change and so kept the container (the main service is read once, at start).
docker compose -f "$SB/docker-compose.yml" restart functions >/dev/null

# The override must have reached both containers; a miss here is otherwise silent (GoTrue
# keeps its defaults, lire-document answers 503). Names only: grep prints nothing.
for c in supabase-auth:GOTRUE_PASSWORD_MIN_LENGTH supabase-edge-functions:N8N_LECTURE_URL; do
  docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "${c%%:*}" 2>/dev/null |
    grep "^${c#*:}=" >/dev/null ||
    log "WARNING: ${c%%:*} has no ${c#*:}; docker-compose.override.yml was not applied"
done

# Nightly backup. GPG-encrypted with the owner's public key when deployed (M-5).
# If the key is absent, falls back to plaintext gzip so a fresh VPS still backs up.
# Deploy the public key: scp ~/.lumecav-backup/lumecav-backup-pub.asc root@VPS:/etc/lumecav/backup-pubkey.asc
mkdir -p /var/backups/lumecav && chmod 700 /var/backups/lumecav
mkdir -p /opt/lumecav/bin && chmod 700 /opt/lumecav/bin

cat > /opt/lumecav/bin/lumecav-backup.sh <<'BACKUP'
#!/usr/bin/env bash
# Nightly backup: Postgres (custom format) + storage bucket, GPG-encrypted.
# Runs as root via cron. Requires the public key at $PUBKEY for encryption;
# falls back to plaintext gzip with a syslog warning if it is missing.
set -euo pipefail

PUBKEY=/etc/lumecav/backup-pubkey.asc
DIR=/var/backups/lumecav
DATE=$(date +%F)
DB_ENCRYPTED=0  # set to 1 only after *.dump.gpg is safely on disk

mkdir -p "$DIR"
chmod 700 "$DIR"

encrypt() {
  gpg --batch --yes --trust-model always --encrypt --recipient-file "$PUBKEY"
}

# Retention runs on every exit (success, failure, or unexpected abort via trap).
_retention() {
  find "$DIR" -name '*.dump.gpg' -mtime +14 -delete 2>/dev/null || true
  find "$DIR" -name '*-storage.tar.gpg' -mtime +14 -delete 2>/dev/null || true
  if [ "$DB_ENCRYPTED" -eq 1 ]; then
    # A valid encrypted dump exists: remove any plaintext leftovers (F2).
    find "$DIR" -name '*.sql.gz' -delete 2>/dev/null || true
  else
    # Key not deployed or DB backup failed: age-rotate plaintext instead.
    find "$DIR" -name '*.sql.gz' -mtime +14 -delete 2>/dev/null || true
  fi
}
trap _retention EXIT

if [ -f "$PUBKEY" ]; then
  # Database: custom format (-Fc) for selective or full pg_restore.
  # Write to .tmp; move into place only after both pg_dump and gpg succeed.
  DTMP="$DIR/${DATE}.dump.gpg.tmp"
  set +e
  docker exec supabase-db pg_dump -U postgres -Fc postgres | encrypt > "$DTMP"
  db_pipe=("${PIPESTATUS[@]}")
  set -e
  if [ "${db_pipe[0]}" -eq 0 ] && [ "${db_pipe[1]}" -eq 0 ]; then
    mv "$DTMP" "$DIR/${DATE}.dump.gpg"
    chmod 600 "$DIR/${DATE}.dump.gpg"
    DB_ENCRYPTED=1
  else
    rm -f "$DTMP"
    logger -p user.error -t lumecav-backup \
      "database backup FAILED for $DATE (pg_dump=${db_pipe[0]} gpg=${db_pipe[1]})"
    exit 1
  fi

  # Storage bucket: find the host path of the /var/lib/storage volume and tar it.
  STORAGE_PATH=$(docker inspect supabase-storage \
    --format '{{range .Mounts}}{{if eq .Destination "/var/lib/storage"}}{{.Source}}{{end}}{{end}}' \
    2>/dev/null || true)
  if [ -n "$STORAGE_PATH" ]; then
    STMP="$DIR/${DATE}-storage.tar.gpg.tmp"
    # GNU tar exits 1 when a file changes while reading a live volume; treat as success.
    set +e
    tar --warning=no-file-changed -C "$STORAGE_PATH" -cf - . 2>/dev/null | encrypt > "$STMP"
    st_pipe=("${PIPESTATUS[@]}")
    set -e
    if [ "${st_pipe[0]}" -le 1 ] && [ "${st_pipe[1]}" -eq 0 ] && [ -s "$STMP" ]; then
      mv "$STMP" "$DIR/${DATE}-storage.tar.gpg"
      chmod 600 "$DIR/${DATE}-storage.tar.gpg"
    else
      rm -f "$STMP"
      logger -p user.warning -t lumecav-backup \
        "storage backup skipped for $DATE (tar=${st_pipe[0]} gpg=${st_pipe[1]})"
    fi
  fi
else
  # No public key: plaintext fallback.
  logger -p user.warning -t lumecav-backup \
    "WARNING: $PUBKEY absent; writing plaintext dump. Deploy the GPG public key (see README)."
  PTMP="$DIR/${DATE}.sql.gz.tmp"
  set +e
  docker exec supabase-db pg_dump -U postgres postgres | gzip > "$PTMP"
  pt_pipe=("${PIPESTATUS[@]}")
  set -e
  if [ "${pt_pipe[0]}" -eq 0 ] && [ "${pt_pipe[1]}" -eq 0 ]; then
    mv "$PTMP" "$DIR/${DATE}.sql.gz"
    chmod 600 "$DIR/${DATE}.sql.gz"
  else
    rm -f "$PTMP"
    logger -p user.error -t lumecav-backup "plaintext backup FAILED for $DATE"
    exit 1
  fi
fi
BACKUP
chmod 700 /opt/lumecav/bin/lumecav-backup.sh

cat > /etc/cron.d/lumecav-backup <<'CRON'
30 3 * * * root /opt/lumecav/bin/lumecav-backup.sh
CRON

# ----------------------------------------------------------------------- caddy
if [ ! -d "$REL/dist" ]; then log "No dist yet, skipping Caddy (deploy.sh builds it next)"; exit 0; fi
log "Serving the app with Caddy"
mkdir -p /srv/lumecav
rm -rf /srv/lumecav/* && cp -r "$REL/dist/." /srv/lumecav/
cp "$REL/deploy/Caddyfile" "$ROOT/Caddyfile"
docker rm -f lumecav-caddy >/dev/null 2>&1 || true
docker run -d --name lumecav-caddy --restart unless-stopped --network host \
  -e "LUMECAV_HOST=${LUMECAV_HOST}" \
  -v "$ROOT/Caddyfile:/etc/caddy/Caddyfile:ro" -v /srv/lumecav:/srv/lumecav:ro \
  -v lumecav_caddy_data:/data caddy:2 >/dev/null

log "Done. App: $PUBLIC_URL   Accounts: /root/lumecav-comptes.txt   Secrets: $SB/.env"
