#!/usr/bin/env bash
# Runs ON THE VPS as root, from /opt/lumecav/release (deploy.sh uploads it there).
# First run installs Docker, the self-hosted Supabase stack and Caddy, generates every
# secret, applies the migrations and the seed, and replaces the demo passwords.
# Later runs apply only migrations not yet recorded and refresh the edge function.
set -euo pipefail

ROOT=/opt/lumecav
REL=$ROOT/release
SB=$ROOT/supabase
PUBLIC_URL="${PUBLIC_URL:?PUBLIC_URL must be set, e.g. http://72.62.233.218}"

log() { printf '\n== %s\n' "$*"; }

# ---------------------------------------------------------------- base packages
if ! command -v docker >/dev/null; then
  log "Installing Docker"
  curl -fsSL https://get.docker.com | sh
fi
command -v git >/dev/null || { apt-get update -qq && apt-get install -y -qq git; }
command -v openssl >/dev/null || apt-get install -y -qq openssl

# ------------------------------------------------------------------- firewall
# Docker publishes ports past ufw, which is why every Supabase port is also bound to
# 127.0.0.1 below. ufw only has to cover what runs on the host itself.
if command -v ufw >/dev/null; then
  ufw allow 22/tcp >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
fi

# ------------------------------------------------------------- supabase stack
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
  setenv() { # only rewrites keys the upstream .env already has
    if grep -q "^$1=" "$SB/.env"; then
      sed -i "s|^$1=.*|$1=$2|" "$SB/.env"
    fi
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
  setenv SITE_URL "$PUBLIC_URL"
  setenv API_EXTERNAL_URL "$PUBLIC_URL"
  setenv SUPABASE_PUBLIC_URL "$PUBLIC_URL"
  setenv ADDITIONAL_REDIRECT_URLS ""
  # Internal CRM: accounts are created by Admin, nobody signs themselves up.
  setenv DISABLE_SIGNUP true
  setenv ENABLE_EMAIL_AUTOCONFIRM true

  # Nothing from the stack listens on a public interface; Caddy is the only way in.
  # Port lines look like `- ${API_GW_HTTP_PORT:-${KONG_HTTP_PORT:-8000}}:8000/tcp` or
  # `- 4000:4000`; the docker
  # socket volume (`- ${DOCKER_SOCKET_LOCATION}:/var/run/...`) must not match.
  sed -i -E 's#^(\s*-\s*)"?(\$\{.*\}|[0-9]+):([0-9]+)(/tcp)?"?\s*$#\1"127.0.0.1:\2:\3\4"#' "$SB/docker-compose.yml"
fi

# --------------------------------------------------------------- edge function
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
for f in "$REL"/supabase/migrations/*.sql; do
  nom=$(basename "$f")
  if [ "$(psqlx -tAc "select count(*) from lumecav_deploy.migrations where nom = '$nom'")" = "0" ]; then
    log "Migration $nom"
    psqlx -q < "$f"
    psqlx -qc "insert into lumecav_deploy.migrations (nom) values ('$nom')"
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
    pw=$(openssl rand -base64 12 | tr -d '/+=')
    # Through stdin, so the password never shows in `ps`.
    echo "update auth.users set encrypted_password = extensions.crypt('$pw', extensions.gen_salt('bf')) where email = '$email';" | psqlx -q
    echo "$email  $pw" >> "$out"
  done
fi

docker compose -f "$SB/docker-compose.yml" restart functions >/dev/null

# Nightly dump, 14 days kept. On the same disk, so it covers mistakes, not a lost VPS:
# copy /var/backups/lumecav off the box for that.
mkdir -p /var/backups/lumecav && chmod 700 /var/backups/lumecav
cat > /etc/cron.d/lumecav-backup <<'CRON'
30 3 * * * root docker exec supabase-db pg_dump -U postgres postgres | gzip > /var/backups/lumecav/$(date +\%F).sql.gz && find /var/backups/lumecav -name '*.sql.gz' -mtime +14 -delete
CRON

# ----------------------------------------------------------------------- caddy
if [ ! -d "$REL/dist" ]; then log "No dist yet, skipping Caddy (deploy.sh builds it next)"; exit 0; fi
log "Serving the app with Caddy"
mkdir -p /srv/lumecav
rm -rf /srv/lumecav/* && cp -r "$REL/dist/." /srv/lumecav/
cp "$REL/deploy/Caddyfile" "$ROOT/Caddyfile"
docker rm -f lumecav-caddy >/dev/null 2>&1 || true
docker run -d --name lumecav-caddy --restart unless-stopped --network host \
  -v "$ROOT/Caddyfile:/etc/caddy/Caddyfile:ro" -v /srv/lumecav:/srv/lumecav:ro \
  -v lumecav_caddy_data:/data caddy:2 >/dev/null

log "Done. App: $PUBLIC_URL   Accounts: /root/lumecav-comptes.txt   Secrets: $SB/.env"
