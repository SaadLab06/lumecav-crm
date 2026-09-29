#!/usr/bin/env bash
# deploy/backup/lumecav-exercice.sh
# Restore drill (wave 14, docs/gaps.md P1-8). Installed by deploy/remote-install.sh to
# /opt/lumecav/bin/lumecav-exercice.sh (root, mode 700) and run every Sunday at 05:15 UTC by
# /etc/cron.d/lumecav-exercice (after the 03:30 backup, the 04:00 daily jobs and the Sunday
# 04:30 purge), and by hand whenever wanted. It proves, every week, that the database can be
# rebuilt from a dump and that every stored file can be found again. Needs no key.
#
# 1. One read-only transaction on the live database exports its snapshot, counts the rows of
#    every table and lists storage.objects; pg_dump then reads that same snapshot, so the
#    counts compared below are exact even while people work. Reading is the only thing done
#    to live data.
# 2. A throwaway Postgres from the image supabase-db runs (same init scripts, `--network
#    none`, its own anonymous volume, cron jobs switched off), removed by a trap whatever
#    happens. Roles go in first (pg_dumpall --roles-only --no-role-passwords): on a fresh VPS
#    the migrations create them before a restore (restore.md), a bare image has none of them.
# 3. The dump goes in with `pg_restore --clean --if-exists`, the nightly backup's format.
#    Errors on objects the image already owns (vault, the storage schema, graphql, event
#    triggers) are listed, not fatal: the row counts decide.
# 4. Rows per table in public, app, auth, storage, cron and lumecav_deploy, live (in the
#    snapshot) against restored. One difference, or one table missing, is a FAIL.
# 5. Files, read on the host when the volume is a folder there (the VPS bind mount, with the
#    host's python3), otherwise through a read-only helper container of the database image
#    (the laptop's named volume), and a clear FAIL when neither has python3: every
#    storage.objects row has its version file, that file carries user.supabase.content-type
#    (without it a restored file is served as application/octet-stream), and every file older
#    than the last nightly backup has its entry in the encrypted mirror
#    (deploy/backup/lumecav-backup.sh). Files nobody references are counted, never an error.
# 6. $DIR/exercice-YYYY-MM-DD.txt (root only, pulled by the laptop): line 1 PASS or FAIL,
#    line 2 the summary the watchdog shows (deploy/veille/lumecav-veille.sh), then the details.
#    Table names, counts and file paths only, never row contents. Kept 90 days.
#
# Not proven here: the GPG envelope, since the VPS cannot decrypt by design. The laptop checks
# it once a month with `pull-backups.ps1 -Verifier`.
#
#   lumecav-exercice.sh                      the drill (exit 0 PASS, 1 FAIL, 3 already running)
#   lumecav-exercice.sh --controle-fichiers OBJETS FICHIERS INDEX MIROIR INDEX_MTIME
#                                            only step 5 on prepared lists (tests)
#   lumecav-exercice.sh --lister-fichiers DOSSIER   step 5's file listing of one folder (tests)
#
# Overrides, for the local proof in tests/sauvegardes.test.ts: LUMECAV_DB,
# LUMECAV_STORAGE_CONTAINER, LUMECAV_BACKUP_DIR, LUMECAV_EXERCICE_MIROIR (0: the mirror part
# is reported as not checked), LUMECAV_EXERCICE_APRES_RESTAURATION (SQL run in the throwaway
# container right after the restore, to prove that a missing row is a FAIL; it cannot reach
# live data, which the drill only ever reads).
set -uo pipefail
# Git Bash (the local proof) would turn the container paths below into Windows paths.
export MSYS_NO_PATHCONV=1

DB=${LUMECAV_DB:-supabase-db}
STO=${LUMECAV_STORAGE_CONTAINER:-supabase-storage}
DIR=${LUMECAV_BACKUP_DIR:-/var/backups/lumecav}
MIROIR_ACTIF=${LUMECAV_EXERCICE_MIROIR:-1}
APRES=${LUMECAV_EXERCICE_APRES_RESTAURATION:-}
SCHEMAS="'public', 'app', 'auth', 'storage', 'cron', 'lumecav_deploy'"

# ------------------------------------------------------------------ step 5, on lists
#
# OBJETS    bucket<TAB>name<TAB>version        (storage.objects)
# FICHIERS  path<TAB>typed 0|1<TAB>mtime       (every file under the storage volume)
# INDEX     path<TAB>size<TAB>mtime<TAB>sha256 (the mirror's index, entries checked on disk)
# MIROIR    the mirror folder, or '-' when the mirror is not checked
# Prints key=value lines. A version file lives at <tenant>/<global bucket>/<bucket>/<name>/
# <version> under the volume; the prefix is found by suffix, so a different layout still
# matches.
controle_fichiers() {
  local objets=$1 fichiers=$2 index=$3 miroir=$4 index_mtime=$5 presents
  presents=$(mktemp)
  if [ "$miroir" != - ] && [ -f "$index" ]; then
    while IFS=$'\t' read -r rel _; do
      [ -n "$rel" ] && [ -s "$miroir/$rel.tar.gpg" ] && printf '%s\n' "$rel"
    done < "$index" > "$presents"
  fi
  awk -F'\t' -v miroir="$miroir" -v limite="${index_mtime:-0}" '
    FILENAME == ARGV[1] {
      if ($1 == "") next
      type[$1] = $2; quand[$1] = $3; nf++
      reste = $1
      while ((i = index(reste, "/")) > 0) { reste = substr(reste, i + 1); suffixe[reste] = $1 }
      suffixe[$1] = $1
      next
    }
    FILENAME == ARGV[2] { if ($1 != "") au_miroir[$1] = 1; next }
    {
      if ($1 == "" && $2 == "") next
      no++
      cle = $1 "/" $2 ($3 != "" ? "/" $3 : "")
      if (!(cle in suffixe)) { absents++; if (na++ < 5) ex_absent = ex_absent (ex_absent ? ", " : "") cle; next }
      rel = suffixe[cle]; utilise[rel] = 1
      if (type[rel] != 1) { sans_type++; if (nt++ < 5) ex_type = ex_type (ex_type ? ", " : "") cle }
      if (miroir == "-") next
      if (quand[rel] + 0 > limite + 0) { recents++; next }
      if (!(rel in au_miroir)) { hors_miroir++; if (nm++ < 5) ex_miroir = ex_miroir (ex_miroir ? ", " : "") cle }
    }
    END {
      for (r in type) if (!(r in utilise)) orphelins++
      printf "objets=%d\nfichiers=%d\nabsents=%d\nsans_type=%d\nhors_miroir=%d\nrecents=%d\norphelins=%d\n",
        no, nf, absents, sans_type, hors_miroir, recents, orphelins
      printf "exemples_absents=%s\nexemples_sans_type=%s\nexemples_hors_miroir=%s\n", ex_absent, ex_type, ex_miroir
    }' "$fichiers" "$presents" "$objets"
  rm -f "$presents"
}

# The file lister of step 5: path<TAB>typed 0|1<TAB>mtime for every file under $1, multiparts/
# (unfinished uploads) skipped. Python, because only it reads the extended attributes on both
# sides: the VPS host (getfattr is not always installed) and the database image.
LISTER='
import os, sys
racine = sys.argv[1]
for d, sous, fichiers in os.walk(racine):
    if "multiparts" in sous:
        sous.remove("multiparts")
    for f in fichiers:
        p = os.path.join(d, f)
        try:
            typee = 1 if "user.supabase.content-type" in os.listxattr(p) else 0
            quand = int(os.stat(p).st_mtime)
        except OSError:
            typee, quand = 0, 0
        print("%s\t%d\t%d" % (os.path.relpath(p, racine), typee, quand))
'

if [ "${1:-}" = --controle-fichiers ]; then
  [ $# -eq 6 ] || { echo "usage: $0 --controle-fichiers OBJETS FICHIERS INDEX MIROIR INDEX_MTIME" >&2; exit 1; }
  controle_fichiers "$2" "$3" "$4" "$5" "$6"
  exit 0
fi
if [ "${1:-}" = --lister-fichiers ]; then
  [ $# -eq 2 ] || { echo "usage: $0 --lister-fichiers DOSSIER" >&2; exit 1; }
  exec python3 -c "$LISTER" "$2"
fi
case "${1:-}" in
  '') ;;
  -h|--help) sed -n '2,/^set -uo/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//'; exit 0 ;;
  *) echo "unknown argument: $1 (see --help)" >&2; exit 1 ;;
esac

# ------------------------------------------------------------------------ the drill

mkdir -p "$DIR" && chmod 700 "$DIR"
umask 077
DATE=$(date +%F)
DEBUT=$(date +%s)
NOM=lumecav-exercice-$(date +%Y%m%d-%H%M%S)
TMP=$(mktemp -d)
RAPPORT=$DIR/exercice-$DATE.txt
FAILS=()
NOTES=()

journal() { command -v logger >/dev/null && logger -p "user.$1" -t lumecav-exercice "$2"; echo "$2"; }

LIVE_PID=
nettoyer() {
  [ -n "$LIVE_PID" ] && kill "$LIVE_PID" 2>/dev/null
  docker rm -f -v "$NOM" >/dev/null 2>&1
  rm -rf "$TMP"
}
trap nettoyer EXIT

# One drill at a time (cron and a hand run): the second one leaves at once.
if command -v flock >/dev/null; then
  exec 9>>"$DIR/.exercice.verrou"
  flock -n 9 || { echo "a restore drill is already running" >&2; exit 3; }
fi

# Writes the report (line 1 verdict, line 2 summary) and leaves.
conclure() {
  local verdict=PASS resume duree
  duree=$(( $(date +%s) - DEBUT ))
  if [ ${#FAILS[@]} -gt 0 ]; then
    verdict=FAIL
    resume=$(printf '%s ; ' "${FAILS[@]}"); resume=${resume%' ; '}
  else
    resume="$RESUME_BASE. $RESUME_FICHIERS."
  fi
  {
    echo "$verdict"
    echo "$resume"
    echo "Exercice de restauration LUMECAV du $(date -u -d "@$DEBUT" '+%Y-%m-%d %H:%M UTC'), $duree s."
    echo "Image : ${IMAGE:-inconnue}. Conteneur jetable : $NOM (aucun réseau, supprimé à la fin)."
    [ ${#NOTES[@]} -gt 0 ] && printf '%s\n' "${NOTES[@]}"
    [ -s "$TMP/details" ] && cat "$TMP/details"
  } > "$RAPPORT.tmp" && chmod 600 "$RAPPORT.tmp" && mv -f "$RAPPORT.tmp" "$RAPPORT"
  find "$DIR" -maxdepth 1 -name 'exercice-*.txt' -mtime +90 -delete 2>/dev/null
  journal "$([ "$verdict" = PASS ] && echo info || echo error)" "restore drill $DATE: $verdict ($resume)"
  [ "$verdict" = PASS ] && exit 0
  exit 1
}
echec() { FAILS+=("$1"); conclure; }
RESUME_BASE="Base non vérifiée"
RESUME_FICHIERS="fichiers non vérifiés"

IMAGE=$(docker inspect -f '{{.Config.Image}}' "$DB" 2>/dev/null) ||
  echec "conteneur $DB introuvable : impossible de lancer l'exercice"

# -------------------------------------------- 1. live snapshot: counts, objects, dump
COMPTAGE="select n.nspname || '.' || c.relname,
       case when has_table_privilege(c.oid, 'select')
            then (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
            else '-' end
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where c.relkind in ('r', 'p') and n.nspname in ($SCHEMAS)
 order by 1;"
OBJETS_SQL="select bucket_id, name, coalesce(version, '') from storage.objects order by 1, 2, 3;"

# Reads the coprocess until the marker line; fails on a timeout or a psql error.
lire_jusqua_fin() {
  local l
  while IFS= read -r -t 300 -u "$LIVE_OUT" l; do
    [ "$l" = --fin-- ] && return 0
    case "$l" in ERROR:*|psql:*) printf '%s\n' "$l" >&2; return 1 ;; esac
    printf '%s\n' "$l"
  done
  return 1
}

coproc LIVE { docker exec -i "$DB" psql -X -q -At -F $'\t' -U postgres -d postgres 2>&1; }
LIVE_OUT=${LIVE[0]}
exec 7>&"${LIVE[1]}"
printf '%s\n' "begin isolation level repeatable read, read only;" "select pg_export_snapshot();" >&7
IFS= read -r -t 60 -u "$LIVE_OUT" SNAPSHOT || SNAPSHOT=
case "$SNAPSHOT" in
  [0-9A-F]*-*) ;;
  *) echec "lecture de la base en production impossible (${SNAPSHOT:-pas de réponse})" ;;
esac
printf '%s\n' "$COMPTAGE" "select '--fin--';" >&7
lire_jusqua_fin > "$TMP/direct.tsv" 2> "$TMP/direct.err" ||
  echec "comptage en production impossible : $(head -c 200 "$TMP/direct.err")"
printf '%s\n' "$OBJETS_SQL" "select '--fin--';" >&7
lire_jusqua_fin > "$TMP/objets.tsv" 2> "$TMP/objets.err" ||
  echec "liste de storage.objects impossible : $(head -c 200 "$TMP/objets.err")"

# -------------------------------------------------- 2. the throwaway, then its roles
export POSTGRES_PASSWORD JWT_SECRET PGPASSWORD
POSTGRES_PASSWORD=$(openssl rand -hex 24); JWT_SECRET=$(openssl rand -hex 32)
PGPASSWORD=$POSTGRES_PASSWORD
montages=()
while IFS=$'\t' read -r source dest; do
  case "$dest" in /docker-entrypoint-initdb.d/*.sql) [ -f "$source" ] && montages+=(-v "$source:$dest:ro") ;; esac
done < <(docker inspect -f '{{range .Mounts}}{{if eq .Type "bind"}}{{.Source}}{{"\t"}}{{.Destination}}{{"\n"}}{{end}}{{end}}' "$DB" 2>/dev/null)
docker run -d --name "$NOM" --label lumecav.exercice=1 --network none --cpus 1 --memory 1g \
  -e POSTGRES_PASSWORD -e JWT_SECRET -e JWT_EXP=3600 "${montages[@]}" \
  "$IMAGE" postgres -D /etc/postgresql -c cron.launch_active_jobs=off > /dev/null 2> "$TMP/run.err" ||
  echec "conteneur jetable impossible à lancer : $(head -c 200 "$TMP/run.err")"
pret=0
for _ in $(seq 1 120); do
  [ "$(docker inspect -f '{{.State.Status}}' "$NOM" 2>/dev/null)" = running ] || break
  if docker exec "$NOM" pg_isready -q -h 127.0.0.1 -U supabase_admin 2>/dev/null &&
     [ "$(docker exec -e PGPASSWORD "$NOM" psql -X -At -U supabase_admin -d postgres -c 'select 1' 2>/dev/null)" = 1 ]; then
    pret=1; break
  fi
  sleep 2
done
[ "$pret" = 1 ] || echec "le Postgres jetable n'a pas démarré"

jetable() { docker exec -i -e PGPASSWORD "$NOM" psql -X -q -At -F $'\t' -U supabase_admin -d postgres "$@"; }
ROLES_SQL="select rolname from pg_roles order by 1;"
jetable -c "$ROLES_SQL" > "$TMP/roles-avant" 2>/dev/null
docker exec "$DB" pg_dumpall -U postgres --roles-only --no-role-passwords 2> "$TMP/roles.err" |
  jetable > /dev/null 2> "$TMP/roles.out"
jetable -c "$ROLES_SQL" > "$TMP/roles-apres" 2>/dev/null
crees=$(awk 'NR == FNR { avant[$0] = 1; next } $0 != "" && !($0 in avant)' "$TMP/roles-avant" "$TMP/roles-apres" |
  paste -sd, - | sed 's/,/, /g')
[ -n "$crees" ] && NOTES+=("Rôles que la production a et pas l'image, recréés avant la restauration : $crees.")
autres=$(grep -E '^(psql:.*)?ERROR' "$TMP/roles.out" | grep -vc 'already exists')
[ "$autres" -gt 0 ] && NOTES+=("Rôles : $autres erreur(s) autres que « existe déjà » (voir plus bas).")

# --------------------------------------------------------------------- 3. restore
# --lock-wait-timeout: pg_dump's LOCK TABLE queues behind any ACCESS EXCLUSIVE request (a
# migration, a TRUNCATE), which itself waits for the snapshot session above, which waits for
# pg_dump: a cycle Postgres cannot see, and every CRM query on that table queues behind it.
# Better a FAIL report after 30 s than a frozen table for an hour (docs/wave14/flow.md).
timeout 3600 docker exec "$DB" pg_dump -U postgres -Fc --snapshot="$SNAPSHOT" --lock-wait-timeout=30s postgres 2> "$TMP/dump.err" |
  timeout 3600 docker exec -i -e PGPASSWORD "$NOM" pg_restore -U supabase_admin -d postgres --clean --if-exists \
    > "$TMP/restore.out" 2>&1
etats=("${PIPESTATUS[@]}")
# The snapshot is no longer needed: end the live transaction.
printf 'commit;\n\\q\n' >&7
exec 7>&-
wait "$LIVE_PID" 2>/dev/null
LIVE_PID=
[ "${etats[0]}" -eq 0 ] || echec "pg_dump en échec (code ${etats[0]}) : $(grep -v warning "$TMP/dump.err" | head -c 200)"
# pg_restore exits 1 when it ignored errors; the counts below say whether they mattered.
[ "${etats[1]}" -le 1 ] || echec "pg_restore en échec (code ${etats[1]})"
grep -E '^pg_restore: error:' "$TMP/restore.out" | sed -e 's/^pg_restore: error: //' -e 's/^could not execute query: //' |
  cut -c1-200 > "$TMP/erreurs"
nerr=$(wc -l < "$TMP/erreurs" | tr -d ' ')

if [ -n "$APRES" ]; then
  printf '%s\n' "$APRES" | jetable > /dev/null 2>&1
  NOTES+=("LUMECAV_EXERCICE_APRES_RESTAURATION appliqué au conteneur jetable (test).")
fi

# ---------------------------------------------------------------- 4. row counts
printf '%s\n' "$COMPTAGE" | jetable > "$TMP/restaure.tsv" 2> "$TMP/restaure.err" ||
  echec "comptage dans la copie restaurée impossible : $(head -c 200 "$TMP/restaure.err")"
awk -F'\t' '
  FILENAME == ARGV[1] { r[$1] = $2; next }
  $2 == "-" { droits++; next }
  { tables++; lignes += $2
    if (!($1 in r)) { manque++; printf "MANQUE\t%s\t%s\n", $1, $2 > "/dev/stderr"; next }
    if (r[$1] != $2) { ecart++; printf "ECART\t%s\t%s\t%s\n", $1, $2, r[$1] > "/dev/stderr" } }
  END { printf "%d %d %d %d %d\n", tables, lignes, manque, ecart, droits }' \
  "$TMP/restaure.tsv" "$TMP/direct.tsv" > "$TMP/bilan" 2> "$TMP/ecarts"
read -r tables lignes manque ecart droits < "$TMP/bilan"
[ "${tables:-0}" -gt 0 ] || echec "aucune table comptée en production"
if [ "$manque" -gt 0 ] || [ "$ecart" -gt 0 ]; then
  premier=$(head -n 1 "$TMP/ecarts" | awk -F'\t' '$1 == "MANQUE" { printf "%s absente de la copie", $2 } $1 == "ECART" { printf "%s : %s en production, %s restaurées", $2, $3, $4 }')
  FAILS+=("base : $((manque + ecart)) table(s) différente(s) après restauration, dont $premier")
fi
RESUME_BASE="Base : $tables tables, $lignes lignes, identiques après restauration"
[ "$droits" -gt 0 ] && NOTES+=("$droits table(s) non comptée(s) en production faute de droit de lecture pour postgres.")

{
  echo
  echo "Tables (production puis copie restaurée) :"
  awk -F'\t' 'FILENAME == ARGV[1] { r[$1] = $2; next } { printf "  %-48s %10s %10s%s\n", $1, $2, ($1 in r ? r[$1] : "absente"), (($1 in r) && r[$1] == $2 ? "" : "  <- différent") }' \
    "$TMP/restaure.tsv" "$TMP/direct.tsv"
  echo
  echo "Erreurs de pg_restore ignorées ($nerr, objets que l'image possède déjà) :"
  sed 's/^/  /' "$TMP/erreurs"
  if [ "$autres" -gt 0 ]; then
    echo
    echo "Erreurs sur les rôles :"
    grep -E '^(psql:.*)?ERROR' "$TMP/roles.out" | grep -v 'already exists' | cut -c1-200 | sed 's/^/  /'
  fi
} >> "$TMP/details"

# ---------------------------------------------------------------------- 5. files
RACINE=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$STO" 2>/dev/null | sed -n 's/^FILE_STORAGE_BACKEND_PATH=//p' | head -n 1)
BACKEND=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$STO" 2>/dev/null | sed -n 's/^STORAGE_BACKEND=//p' | head -n 1)
if [ -z "$BACKEND$RACINE" ]; then
  FAILS+=("fichiers : conteneur $STO introuvable")
elif [ "${BACKEND:-file}" != file ]; then
  RESUME_FICHIERS="fichiers non vérifiés (stockage $BACKEND, pas un volume)"
else
  RACINE=${RACINE:-/var/lib/storage}
  # The volume's folder on this host (a bind mount on the VPS), found the way
  # lumecav-backup.sh finds it. Empty, or not a folder here (a named volume inside Docker
  # Desktop's VM on the laptop): the files are read through a helper container instead.
  HOTE=$(docker inspect "$STO" --format "{{range .Mounts}}{{if eq .Destination \"$RACINE\"}}{{.Source}}{{end}}{{end}}" 2>/dev/null)
  lister() {
    if [ -n "$HOTE" ] && [ -d "$HOTE" ] && command -v python3 >/dev/null; then
      python3 -c "$LISTER" "$HOTE" > "$TMP/fichiers.tsv" 2> "$TMP/fichiers.err"
    elif docker run --rm --network none --entrypoint sh "$IMAGE" -c 'command -v python3' >/dev/null 2>&1; then
      docker run --rm --network none --volumes-from "$STO:ro" --entrypoint python3 "$IMAGE" -c "$LISTER" "$RACINE" \
        > "$TMP/fichiers.tsv" 2> "$TMP/fichiers.err"
    else
      echo "python3 introuvable sur l'hôte (${HOTE:-volume sans dossier ici}) comme dans l'image $IMAGE" > "$TMP/fichiers.err"
      return 1
    fi
  }
  if ! lister; then
    FAILS+=("fichiers : volume de stockage illisible ($(head -c 150 "$TMP/fichiers.err"))")
  else
    INDEX=$DIR/stockage.index.tsv MIROIR=$DIR/stockage INDEX_MTIME=0
    if [ "$MIROIR_ACTIF" != 1 ]; then
      MIROIR=-
    elif [ ! -f "$INDEX" ]; then
      FAILS+=("fichiers : aucun miroir chiffré ($INDEX absent), lancer /opt/lumecav/bin/lumecav-backup.sh")
      MIROIR=-
    else
      INDEX_MTIME=$(stat -c %Y "$INDEX")
    fi
    controle_fichiers "$TMP/objets.tsv" "$TMP/fichiers.tsv" "$INDEX" "$MIROIR" "$INDEX_MTIME" > "$TMP/fichiers.bilan"
    # An object deleted, or a file uploaded, between the two listings is not a loss: when
    # something is missing, list both again and keep only what is still missing.
    if [ "$(sed -n 's/^absents=//p' "$TMP/fichiers.bilan")" != 0 ]; then
      sleep 5
      docker exec -i "$DB" psql -X -q -At -F $'\t' -U postgres -d postgres -c "$OBJETS_SQL" > "$TMP/objets.tsv" 2>/dev/null
      lister
      controle_fichiers "$TMP/objets.tsv" "$TMP/fichiers.tsv" "$INDEX" "$MIROIR" "$INDEX_MTIME" > "$TMP/fichiers.bilan"
    fi
    v() { sed -n "s/^$1=//p" "$TMP/fichiers.bilan"; }
    [ "$(v absents)" = 0 ] || FAILS+=("fichiers : $(v absents) objet(s) sans leur fichier sur le volume ($(v exemples_absents))")
    [ "$(v sans_type)" = 0 ] || FAILS+=("fichiers : $(v sans_type) fichier(s) sans type de contenu (user.supabase.content-type), une restauration les servirait en octet-stream ($(v exemples_sans_type))")
    [ "$(v hors_miroir)" = 0 ] || FAILS+=("fichiers : $(v hors_miroir) fichier(s) absent(s) du miroir chiffré ($(v exemples_hors_miroir))")
    RESUME_FICHIERS="Fichiers : $(v objets) objet(s), tous sur le volume et typés"
    if [ "$MIROIR" = - ]; then RESUME_FICHIERS="$RESUME_FICHIERS, miroir non vérifié"
    else RESUME_FICHIERS="$RESUME_FICHIERS, tous au miroir chiffré"; fi
    [ "$(v recents)" = 0 ] || NOTES+=("$(v recents) fichier(s) déposé(s) après la dernière sauvegarde : au miroir la nuit prochaine.")
    [ "$(v orphelins)" = 0 ] || NOTES+=("$(v orphelins) fichier(s) sur le volume sans objet correspondant (anciennes versions ou essais), sans conséquence.")
  fi
fi

conclure
