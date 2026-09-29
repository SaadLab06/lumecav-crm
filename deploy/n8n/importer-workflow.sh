#!/usr/bin/env bash
# deploy/n8n/importer-workflow.sh
# Imports one workflow of the release into the running n8n, on the VPS, as root (wave 14,
# docs/gaps.md P1-9). deploy.sh ships deploy/n8n/workflows/ but never imports anything:
#
#   bash /opt/lumecav/release/deploy/n8n/importer-workflow.sh                    (lecture-document.json)
#   bash /opt/lumecav/release/deploy/n8n/importer-workflow.sh verification-fiche.json
#
# 1. Reads the workflow's id, the credential ids it uses and its webhook path (python3).
# 2. Exports the live workflow first, as a backup:
#      /opt/lumecav/n8n/files/backups/<id>-avant-<stamp>.json
#    and refuses when a credential id of the new JSON is unknown to this n8n (an import
#    would leave the node without its key: the OCR would stop). The ids are compared, never
#    the secrets, and nothing is decrypted.
# 3. lecture-document.json only: refuses when the label schema can return a carrier the
#    database would reject (reception_transporteur_check), since f_photo_etiquette would then
#    fail on that parcel instead of recording it.
# 4. Copies the JSON to /opt/lumecav/n8n/files/, runs `n8n import:workflow` and
#    `n8n publish:workflow`, then restarts n8n (a few seconds without document reading;
#    a read in flight answers 502 and the CRM keeps the file for a retry).
# 5. Smoke test: a POST without the shared secret must be refused (401 or 403). A 404
#    means the workflow is not active.
# Once the import has run, any failure after it (publish refused, n8n not back after the
# restart, smoke test) imports and publishes the saved version back, restarts n8n, and the
# script fails saying what happened. A refused import changes nothing and stops at once.
set -euo pipefail

FICHIER=${1:-lecture-document.json}
REL=${LUMECAV_RELEASE:-/opt/lumecav/release}
N8N_DIR=${LUMECAV_N8N_DIR:-/opt/lumecav/n8n}
CONTENEUR=${LUMECAV_N8N_CONTAINER:-n8n}
DB=${LUMECAV_DB:-supabase-db}
BASE_URL=${LUMECAV_N8N_URL:-http://127.0.0.1:5678}
SOURCE=$REL/deploy/n8n/workflows/$(basename "$FICHIER")
STAMP=$(date +%F-%H%M%S)

log() { printf '\n== %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[ -f "$SOURCE" ] || die "$SOURCE not found (run deploy.sh first, it ships deploy/n8n/workflows/)."
command -v python3 >/dev/null || die "python3 is needed to read the workflow JSON."
docker inspect "$CONTENEUR" >/dev/null 2>&1 || die "no container named $CONTENEUR: is n8n installed (deploy/n8n-install.sh)?"
n8n() { docker exec -u node "$CONTENEUR" n8n "$@"; }

# ------------------------------------------------------------------ 1. read the JSON
lire() {
  python3 - "$SOURCE" "$1" <<'PY'
import json, re, sys
w = json.load(open(sys.argv[1], encoding='utf-8'))
quoi = sys.argv[2]
if quoi == 'id':
    print(w.get('id', ''))
elif quoi == 'credentials':
    ids = sorted({c['id'] for n in w.get('nodes', []) for c in (n.get('credentials') or {}).values() if c.get('id')})
    print('\n'.join(ids))
elif quoi == 'webhook':
    for n in w.get('nodes', []):
        if n.get('type') == 'n8n-nodes-base.webhook':
            print(n['parameters'].get('path', '')); break
elif quoi == 'transporteurs':
    for n in w.get('nodes', []):
        m = re.search(r"transporteur:\s*\{[^}]*enum:\s*\[([^\]]*)\]", (n.get('parameters') or {}).get('jsCode', ''))
        if m:
            vals = re.findall(r"'([^']*)'", m.group(1))
            print('\n'.join(v for v in vals if v not in ('', 'AUTRE'))); break
PY
}
ID=$(lire id)
[ -n "$ID" ] || die "$SOURCE has no workflow id."
CREDENTIALS=$(lire credentials)
CHEMIN=$(lire webhook)
echo "Workflow $ID from $SOURCE; credentials: $(echo $CREDENTIALS); webhook: ${CHEMIN:-none}"

# ---------------------------------------------- 2. backup, then the credential ids
mkdir -p "$N8N_DIR/files/backups"
chown 1000:1000 "$N8N_DIR/files" "$N8N_DIR/files/backups"
SAUVEGARDE=
if n8n export:workflow --id="$ID" --output="/home/node/files/backups/$ID-avant-$STAMP.json" >/dev/null 2>&1; then
  SAUVEGARDE=$N8N_DIR/files/backups/$ID-avant-$STAMP.json
  chmod 600 "$SAUVEGARDE"
  log "Live workflow saved: $SAUVEGARDE"
else
  log "No live workflow $ID yet: first import"
fi

for cid in $CREDENTIALS; do
  # Encrypted export to a temp file, deleted at once: it proves the id exists, reveals nothing.
  if n8n export:credentials --id="$cid" --output="/home/node/files/.verif-$cid.json" >/dev/null 2>&1; then
    docker exec -u node "$CONTENEUR" rm -f "/home/node/files/.verif-$cid.json"
  else
    die "credential id $cid (used by $FICHIER) does not exist in this n8n. Create it in the editor with that id, or fix the JSON. Nothing was imported."
  fi
done
echo "Credentials present: $(echo $CREDENTIALS)"

# ------------------------------------------------- 3. carriers the database accepts
TRANSPORTEURS=$(lire transporteurs)
if [ -n "$TRANSPORTEURS" ]; then
  DEF=$(docker exec -i "$DB" psql -X -At -U postgres -d postgres -c \
    "select pg_get_constraintdef(oid) from pg_constraint where conname = 'reception_transporteur_check' and conrelid = 'public.reception'::regclass" 2>/dev/null) ||
    die "cannot read reception_transporteur_check from $DB. Nothing was imported."
  if [ -n "$DEF" ]; then
    refuses=
    while IFS= read -r t; do
      [ -n "$t" ] || continue
      case "$DEF" in *"'$t'::text"*) ;; *) refuses="$refuses $t," ;; esac
    done <<< "$TRANSPORTEURS"
    [ -z "$refuses" ] || die "the label schema can return${refuses%,} but the database refuses them (reception_transporteur_check: $DEF). Deploy the migration that widens it first. Nothing was imported."
  fi
  echo "Carriers accepted by the database: $(echo $TRANSPORTEURS | tr '\n' ' ')"
fi

# ----------------------------------------------------- 4. import, publish, restart
redemarrer() {
  docker restart "$CONTENEUR" >/dev/null
  for _ in $(seq 1 90); do
    curl -fsS -o /dev/null -m 3 "$BASE_URL/healthz" 2>/dev/null && return 0
    sleep 2
  done
  return 1
}
# Once the import has replaced the live workflow, every later failure (publish, restart,
# smoke test) puts the saved version back the same way: import, publish, restart.
remettre() {
  n8n import:workflow --input="/home/node/files/backups/$(basename "$SAUVEGARDE")" &&
    n8n publish:workflow --id="$ID" && redemarrer
}
echec_apres_import() {
  if [ -z "$SAUVEGARDE" ]; then
    die "$1. This was a first import: there is no previous version to put back."
  fi
  log "$1: putting the previous version back"
  if remettre; then
    die "$1. The previous version was imported back from $SAUVEGARDE."
  fi
  die "$1, and putting the previous version back failed too. By hand: n8n import:workflow --input=/home/node/files/backups/$(basename "$SAUVEGARDE"), n8n publish:workflow --id=$ID, docker restart $CONTENEUR."
}

install -o 1000 -g 1000 -m 600 "$SOURCE" "$N8N_DIR/files/$(basename "$FICHIER")"
log "Importing $FICHIER"
n8n import:workflow --input="/home/node/files/$(basename "$FICHIER")" ||
  die "n8n refused the import (see above). The live workflow is unchanged."
n8n publish:workflow --id="$ID" || echec_apres_import "n8n imported $FICHIER but refused to publish it"
log "Restarting n8n"
redemarrer || echec_apres_import "n8n did not come back after the restart (docker logs --tail 50 $CONTENEUR)"

# ------------------------------------------------------------------- 5. smoke test
[ -n "$CHEMIN" ] || { log "Done (no webhook to test)."; exit 0; }
code=000
for _ in $(seq 1 45); do
  code=$(curl -sS -o /dev/null -m 10 -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data '{}' \
           "$BASE_URL/webhook/$CHEMIN" 2>/dev/null) || code=000
  [ "$code" = 404 ] || [ "$code" = 000 ] || break
  sleep 2
done
case "$code" in
  401|403) log "Done: $BASE_URL/webhook/$CHEMIN refuses a call without the secret (HTTP $code)." ;;
  *) echec_apres_import "after the import, a POST without the secret answers HTTP $code instead of 401 or 403" ;;
esac
