#!/usr/bin/env bash
# Runs ON THE VPS as root, after deploy.sh has applied migration 0736 (wave 14, lane woo,
# docs/wave14/woo.md). Idempotent, and switches nothing on:
#   ssh root@HOST bash /opt/lumecav/release/deploy/woo-install.sh
#
#   1. Signs, once, the JWT the n8n sales export uses: {role: webhook_ventes, iss: supabase},
#      HS256 with the stack's JWT_SECRET, valid 5 years. PostgREST switches to that role,
#      which executes public.vente_export_lot and nothing else (0736). Kept root-only in
#      /opt/lumecav/n8n/ventes.jwt, never printed, never on a command line.
#   2. Finds the API gateway container (the one publishing 127.0.0.1:8000: Envoy on this box,
#      not the `kong` name the workflow file carries; WOO_PASSERELLE=http://<name>:8000
#      overrides) and checks from inside n8n that the token reaches vente_export_lot (an
#      empty list, which writes nothing).
#   3. Creates, once, the n8n credential `lumecav-crm-ventes` (Custom Auth: apikey = anon key,
#      Authorization = Bearer <that JWT>). n8n encrypts it with its own key on import.
#   4. Imports, once each, the three workflows, INACTIVE: ventes-export (LU-13, Réglages
#      mode 'arret', its CRM address set to the gateway found in 2), woo-produit (step 84)
#      and verification-fiche (steps 85 and 92). An existing workflow is never overwritten
#      (its Réglages are edited in the n8n editor); --reimporter replaces them with the
#      repo's version.
#
# Still by hand, in the n8n editor through the SSH tunnel (deploy/ACCESS.md), once Lukasz
# gives what is missing: the credential `woocommerce-lecture` (WooCommerce API, read-only
# key), the Réglages of each workflow, then Publish. The edge functions need SHOP_HOSTS,
# N8N_WOO_URL and N8N_VERIF_URL in the functions container (remote-install.sh).
#
# Rotating the JWT: --renouveler-jeton signs a new one, imports it into the credential, then
# raises app.webhook_ventes_jeton.iat_min to its iat: every token issued before it (a copy that
# leaked, the old file) is refused by the database from then on (0736 app.est_webhook).
# Deleting ventes.jwt alone revokes nothing. Immediate kill switch for every webhook_ventes
# token: `revoke webhook_ventes from authenticator;` in psql.
set -euo pipefail

ROOT=/opt/lumecav
SB=$ROOT/supabase
N8N=$ROOT/n8n
REL=$ROOT/release
JWT_FILE=$N8N/ventes.jwt
REIMPORTER=0
REIMPORTER_ID=0
RENOUVELER=0
for a in "$@"; do
  case "$a" in
    --reimporter) REIMPORTER=1 ;;
    --reimporter-identifiant) REIMPORTER_ID=1 ;;
    --renouveler-jeton) RENOUVELER=1; REIMPORTER_ID=1 ;;
    *) echo "argument inconnu : $a" >&2; exit 2 ;;
  esac
done

log() { printf '\n== %s\n' "$*"; }
die() { printf '\nERREUR : %s\n' "$*" >&2; exit 1; }
psqlx() { docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }
# The n8n CLI, as the container's own user (it owns ~/.n8n).
n8nx() { docker exec -u node n8n n8n "$@"; }
# Writes stdin to a file inside the n8n container that only its node user can read.
dans_n8n() { docker exec -i -u node n8n sh -c "umask 077 && cat > $1"; }

# Whatever happens from here (set -e stops at the first failing step), no copy of a secret
# stays behind in the container: the credential and workflow files are removed on exit.
nettoyer() {
  docker exec -u node n8n rm -f /tmp/lumecav-ventes-cred.json /tmp/lumecav-wf.json >/dev/null 2>&1 || true
  rm -f "$JWT_FILE.tmp"
}
trap nettoyer EXIT

[ "$(id -u)" = 0 ] || die "à lancer en root sur le VPS"
[ -r "$SB/.env" ] || die "$SB/.env introuvable (le CRM est-il installé ?)"
command -v python3 >/dev/null || die "python3 manquant (apt-get install -y python3)"
docker inspect n8n >/dev/null 2>&1 || die "le conteneur n8n ne tourne pas : lancer deploy/n8n-install.sh d'abord"

log "Rôle webhook_ventes et plancher de rotation (migration 0736)"
ok=$(psqlx -tAc "select exists (select 1 from pg_roles where rolname = 'webhook_ventes' and not rolcanlogin)
                   and to_regclass('app.webhook_ventes_jeton') is not null")
[ "$ok" = t ] || die "migration 0736 non appliquée : lancer d'abord bash deploy/deploy.sh"

# ------------------------------------------------------------------ 1. the JWT
if [ ! -s "$JWT_FILE" ] || [ "$RENOUVELER" = 1 ]; then
  log "Signature du JWT webhook_ventes (5 ans, jamais affiché)"
  umask 077
  # The secret is read by python from the .env file, never passed on a command line.
  SB_ENV="$SB/.env" python3 - > "$JWT_FILE.tmp" <<'PY'
import base64, hashlib, hmac, json, os, time
secret = ''
for ligne in open(os.environ['SB_ENV'], encoding='utf-8'):
    if ligne.startswith('JWT_SECRET='):
        secret = ligne.split('=', 1)[1].strip().strip('"').strip("'")
if len(secret) < 32:
    raise SystemExit('JWT_SECRET absent ou trop court dans ' + os.environ['SB_ENV'])
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()
maintenant = int(time.time())
tete = b64(json.dumps({'alg': 'HS256', 'typ': 'JWT'}, separators=(',', ':')).encode())
charge = b64(json.dumps({'role': 'webhook_ventes', 'iss': 'supabase', 'iat': maintenant,
                         'exp': maintenant + 5 * 365 * 24 * 3600}, separators=(',', ':')).encode())
signature = b64(hmac.new(secret.encode(), (tete + '.' + charge).encode(), hashlib.sha256).digest())
print(tete + '.' + charge + '.' + signature)
PY
  mv "$JWT_FILE.tmp" "$JWT_FILE"
  chmod 600 "$JWT_FILE"
  REIMPORTER_ID=1
fi
# The token's iat (not a secret): the rotation floor raised in step 3.
IAT=$(python3 - "$JWT_FILE" <<'PY'
import base64, json, sys
charge = open(sys.argv[1], encoding='utf-8').read().strip().split('.')[1]
print(int(json.loads(base64.urlsafe_b64decode(charge + '=' * (-len(charge) % 4)))['iat']))
PY
)
ANON=$(SB_ENV="$SB/.env" python3 - <<'PY'
import os
for ligne in open(os.environ['SB_ENV'], encoding='utf-8'):
    if ligne.startswith('ANON_KEY='):
        print(ligne.split('=', 1)[1].strip().strip('"').strip("'"))
PY
)
[ -n "$ANON" ] || die "ANON_KEY absent de $SB/.env"
export ANON

# ------------------------------------------------------------------ 2. gateway and check
log "Passerelle API sur le réseau supabase_default"
gw=${WOO_PASSERELLE:-}
if [ -z "$gw" ]; then
  nom=$(docker ps --format '{{.Names}} {{.Ports}}' | awk '/127\.0\.0\.1:8000->8000\/tcp/ {print $1; exit}')
  [ -n "$nom" ] || die "aucun conteneur ne publie 127.0.0.1:8000 ; donner l'adresse avec WOO_PASSERELLE=http://<conteneur>:8000"
  docker inspect -f '{{json .NetworkSettings.Networks}}' "$nom" | grep -q '"supabase_default"' ||
    die "$nom n'est pas sur le réseau supabase_default"
  gw="http://$nom:8000"
fi
case "$gw" in http://*) ;; *) die "WOO_PASSERELLE doit commencer par http://" ;; esac
echo "   $gw"

# The Bearer value travels in the environment (docker exec -e copies it from this shell),
# never on a command line. An empty list reaches the function and writes nothing.
code=$(LUMECAV_GW="$gw" LUMECAV_BEARER="$(cat "$JWT_FILE")" \
  docker exec -e ANON -e LUMECAV_GW -e LUMECAV_BEARER -u node n8n node -e '
    fetch(process.env.LUMECAV_GW + "/rest/v1/rpc/vente_export_lot", {
      method: "POST",
      headers: { apikey: process.env.ANON, Authorization: "Bearer " + process.env.LUMECAV_BEARER,
                 "Content-Type": "application/json" },
      body: JSON.stringify({ p_commandes: [] }),
    }).then((r) => console.log(r.status), () => console.log("000"));
  ' 2>/dev/null || true)
if [ "$code" = "200" ]; then
  echo "   n8n atteint vente_export_lot avec le JWT webhook_ventes (HTTP 200, rien écrit)"
else
  echo "ATTENTION : l'appel d'essai de vente_export_lot depuis n8n a répondu HTTP ${code:-?}" >&2
fi

# ------------------------------------------------------------------ 3. the credential
# Exported encrypted to /dev/null: only the exit status matters.
existe_identifiant() { n8nx export:credentials --id=LumecavVentesApi --output=/dev/null >/dev/null 2>&1; }

if [ "$REIMPORTER_ID" = "1" ] || ! existe_identifiant; then
  log "Identifiant n8n lumecav-crm-ventes"
  # n8n's Custom Auth credential: a JSON string merged into every request. The values reach
  # python through its environment and the file through a pipe; the container deletes it.
  JWT="$(cat "$JWT_FILE")" python3 - <<'PY' | dans_n8n /tmp/lumecav-ventes-cred.json
import json, os
entetes = {'headers': {'apikey': os.environ['ANON'], 'Authorization': 'Bearer ' + os.environ['JWT']}}
print(json.dumps([{'id': 'LumecavVentesApi', 'name': 'lumecav-crm-ventes', 'type': 'httpCustomAuth',
                   'data': {'json': json.dumps(entetes)}}]))
PY
  n8nx import:credentials --input=/tmp/lumecav-ventes-cred.json >/dev/null
  docker exec -u node n8n rm -f /tmp/lumecav-ventes-cred.json
fi

if [ "$RENOUVELER" = 1 ]; then
  log "Rotation : les jetons émis avant celui-ci sont refusés"
  psqlx -qc "update app.webhook_ventes_jeton set iat_min = greatest(iat_min, $IAT)"
  echo "   plancher iat relevé à $IAT"
fi

# ------------------------------------------------------------------ 4. the workflows
for f in ventes-export:LumecavVentesExp woo-produit:LumecavWooProd84 verification-fiche:LumecavVerifFich; do
  fichier=$REL/deploy/n8n/workflows/${f%%:*}.json
  id=${f#*:}
  [ -r "$fichier" ] || die "$fichier introuvable : lancer d'abord bash deploy/deploy.sh"
  if [ "$REIMPORTER" = "1" ] || ! n8nx export:workflow --id="$id" --output=/dev/null >/dev/null 2>&1; then
    log "Import du workflow ${f%%:*} (inactif)"
    # The CRM address in ventes-export.json is the gateway found above.
    sed "s#http://kong:8000#$gw#g" "$fichier" | dans_n8n /tmp/lumecav-wf.json
    n8nx import:workflow --input=/tmp/lumecav-wf.json >/dev/null
    docker exec -u node n8n rm -f /tmp/lumecav-wf.json
  else
    echo "   Workflow ${f%%:*} déjà présent : gardé tel quel (--reimporter pour le remplacer)"
  fi
done

log "Fait. Rien n'est activé : voir docs/wave14/woo.md, « Mise en service »."
