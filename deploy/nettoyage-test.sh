#!/usr/bin/env bash
# deploy/nettoyage-test.sh
# Removes the TEST data someone created on the live CRM, selected by supplier name, and
# nothing else. Runs ON THE VPS as root, from the release deploy.sh uploaded, like
# deploy/mise-en-service.sh:
#
#   ssh root@72.62.233.218 'bash /opt/lumecav/release/deploy/nettoyage-test.sh --fournisseur test'
#   ssh root@72.62.233.218 'bash /opt/lumecav/release/deploy/nettoyage-test.sh --executer
#        --fournisseur test --commandes CMD-2026-001 --receptions REC-2026-001
#        --confirme <rows the inventory counted> --empreinte <fingerprint it printed>'
#
# Modes
#   --inventaire (default)   Read only (SET TRANSACTION READ ONLY). Prints, per table, the
#                            total and the targeted rows with their ids, the storage objects
#                            to delete, kept and not targeted, the foreign key graph, the
#                            conflicts, the parcels linked to no order, the counters, and the
#                            line "AUTRES DONNEES: ..." naming every business row that stays.
#                            Ends with RESUME|<rows>|<fingerprint>|<files>|<conflicts>.
#   --executer               Prints the same inventory first, in the same run, refuses on any
#                            conflict, then needs the operator's go: --confirme <rows> and
#                            --empreinte <fingerprint>, both equal to this run's inventory, so
#                            the go holds only for the exact target the approved inventory
#                            showed (or, from a terminal, the row count typed at the prompt
#                            after reading this run's inventory). Then:
#                              1. Backups. VPS: the nightly backup now (its encrypted DB dump
#                                 copied as avant-nettoyage-<stamp>.dump.gpg; when files are
#                                 targeted, its storage mirror must have succeeded and the
#                                 volume is also archived, xattrs included, as
#                                 avant-nettoyage-<stamp>-fichiers.tar.gpg), and a plain pg_dump
#                                 avant-nettoyage-<stamp>.sql.gz, all in /var/backups/lumecav.
#                                 Locally: the pg_dump only, in a temp dir.
#                              2. deploy/nettoyage-test.sql in ONE transaction: the inventory
#                                 recomputed under lock must give the same fingerprint, deletes
#                                 go children first with every row count checked, counters,
#                                 one Journal row, then proof that every kept row of every
#                                 table is unchanged. Any failure rolls all of it back.
#                              3. The storage objects, through the Storage HTTP API with the
#                                 service role key (never by deleting storage.objects rows,
#                                 which would orphan the files on disk), each one reported.
#   --reprendre-fichiers F   Step 3 again, for the list file step 3 wrote (retry after an API
#                            failure). An object goes only if it is still the version the
#                            cleanup saw and no row names it.
#
#   --fournisseur NOM        the test supplier, matched on lower(btrim(nom)); exactly one
#   --commandes LIST         comma separated order ids; the supplier's orders must be exactly
#                            these (required with --executer)
#   --receptions LIST        comma separated parcel ids; the parcels linked to those orders
#                            must be exactly these. With --executer, absent means "none"
#   --references LIST        comma separated product references the Target block lists as
#                            references_du_test (they go with their stock rows); must be
#                            exactly these. With --executer, absent means "none"
#   --confirme N             the targeted row count the inventory printed
#   --empreinte MD5          the fingerprint the inventory printed (required with --confirme)
#
# Environment. On the VPS nothing to set: DB container supabase-db, API through the gateway
# on 127.0.0.1:8000 (what Caddy proxies /storage/v1 to), SERVICE_ROLE_KEY read from
# /opt/lumecav/supabase/.env and never printed. Locally (Git Bash, the dev stack):
#   LUMECAV_LOCAL=1 bash deploy/nettoyage-test.sh --fournisseur test
#   LUMECAV_LOCAL=1 LUMECAV_SERVICE_KEY=<local service_role key> bash deploy/nettoyage-test.sh --executer ...
# Overrides: LUMECAV_DB, LUMECAV_API, LUMECAV_SERVICE_KEY, LUMECAV_ENV_FILE, LUMECAV_BACKUP_DIR.
#
# Undo: the dumps above (read one table back with
#   zcat FILE | sed -n '/^COPY public.commande /,/^\\\.$/p'
# as mise-en-service.sh explains), the files from avant-nettoyage-<stamp>-fichiers.tar.gpg
# (extract with `tar --xattrs --xattrs-include='user.*'`, deploy/backup/restore.md) or from the
# nightly mirror's .corbeille, kept 30 days.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
SQL=$HERE/nettoyage-test.sql
STAMP=$(date +%F-%H%M%S)

log() { printf '\n== %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }
usage() { sed -n '3,/^set -euo pipefail/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//'; }

MODE=inventaire
FOURNISSEUR=
COMMANDES=
RECEPTIONS=
REFERENCES=
CONFIRME=
EMPREINTE_OK=
LISTE=
while [ $# -gt 0 ]; do
  case "$1" in
    --inventaire) MODE=inventaire ;;
    --executer) MODE=executer ;;
    --reprendre-fichiers) [ $# -ge 2 ] || die "$1 needs a file"; MODE=fichiers; LISTE=$2; shift ;;
    --fournisseur) [ $# -ge 2 ] || die "$1 needs a value"; FOURNISSEUR=$2; shift ;;
    --commandes) [ $# -ge 2 ] || die "$1 needs a value"; COMMANDES=$2; shift ;;
    --receptions) [ $# -ge 2 ] || die "$1 needs a value"; RECEPTIONS=$2; shift ;;
    --references) [ $# -ge 2 ] || die "$1 needs a value"; REFERENCES=$2; shift ;;
    --confirme) [ $# -ge 2 ] || die "$1 needs a value"; CONFIRME=$2; shift ;;
    --empreinte) [ $# -ge 2 ] || die "$1 needs a value"; EMPREINTE_OK=$2; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "unknown argument: $1 (see --help)" ;;
  esac
  shift
done

if [ "${LUMECAV_LOCAL:-}" = 1 ]; then
  # Docker Desktop on this laptop needs the older API for the Supabase CLI stack (CLAUDE.md).
  export DOCKER_API_VERSION=${DOCKER_API_VERSION:-1.45}
  DB=${LUMECAV_DB:-supabase_db_Lumecav}
  API=${LUMECAV_API:-http://127.0.0.1:55921}
  ENV_FILE=${LUMECAV_ENV_FILE:-}
  DIR=${LUMECAV_BACKUP_DIR:-}
  NIGHTLY=
else
  DB=${LUMECAV_DB:-supabase-db}
  API=${LUMECAV_API:-http://127.0.0.1:8000}
  ENV_FILE=${LUMECAV_ENV_FILE:-/opt/lumecav/supabase/.env}
  DIR=${LUMECAV_BACKUP_DIR:-/var/backups/lumecav}
  NIGHTLY=/opt/lumecav/bin/lumecav-backup.sh
fi

HDR= OUT1= OUT2= MARK= DUMP=
nettoyer_tmp() {
  [ -z "$HDR" ] || rm -f "$HDR"
  [ -z "$OUT1" ] || rm -f "$OUT1"
  [ -z "$OUT2" ] || rm -f "$OUT2"
  [ -z "$MARK" ] || rm -f "$MARK"
  [ -z "$DUMP" ] || rm -f "$DUMP.tmp"
}
trap nettoyer_tmp EXIT

psqlx() { docker exec -i "$DB" psql -X -q -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }

# One pass of the SQL file. $1 = true (executer) or false (read only inventory), $2 = where
# the output is kept as well as shown.
passe() {
  local rc
  set +e
  psqlx --single-transaction -P pager=off \
    -v executer="$1" -v mode="$MODE" -v fournisseur="$FOURNISSEUR" -v commandes="$COMMANDES" \
    -v receptions="$RECEPTIONS" -v refs="$REFERENCES" \
    -v attendu="${ATTENDU:-}" -v empreinte="${EMPREINTE:-}" \
    -f - < "$SQL" 2>&1 | tr -d '\r' | tee "$2"
  rc=${PIPESTATUS[0]}
  set -e
  return "$rc"
}

lire_resume() {
  local ligne
  ligne=$(grep '^RESUME|' "$1" | tail -n 1) || return 1
  IFS='|' read -r _ N EMPREINTE NFICHIERS NCONFLITS <<< "$ligne"
  case "$N$NFICHIERS$NCONFLITS" in ''|*[!0-9]*) return 1 ;; esac
  [ -n "$EMPREINTE" ]
}

cle_service() {
  local cle=${LUMECAV_SERVICE_KEY:-}
  if [ -z "$cle" ] && [ -n "$ENV_FILE" ] && [ -r "$ENV_FILE" ]; then
    cle=$(awk '/^SERVICE_ROLE_KEY=/ { sub(/^SERVICE_ROLE_KEY=/, ""); print; exit }' "$ENV_FILE" | tr -d "\r\"'")
  fi
  [ -n "$cle" ] || die "no service role key: set LUMECAV_SERVICE_KEY, or LUMECAV_ENV_FILE to a file with a SERVICE_ROLE_KEY= line (on the VPS: /opt/lumecav/supabase/.env). Nothing was changed."
  # The key goes to curl through a root-only header file, never on a command line (ps).
  HDR=$(mktemp)
  chmod 600 "$HDR"
  printf 'apikey: %s\nAuthorization: Bearer %s\n' "$cle" "$cle" > "$HDR"
}

verifier_api() {
  local code
  code=$(curl -sS -o /dev/null -w '%{http_code}' -H @"$HDR" "$API/storage/v1/bucket/fichiers") \
    || die "the Storage API does not answer at $API. Nothing was changed."
  [ "$code" = 200 ] \
    || die "the Storage API at $API answers HTTP $code for bucket fichiers with the service role key. Nothing was changed."
  echo "Storage API OK at $API (bucket fichiers, service role key)"
}

# Deletes the objects of a list file (lines FICHIER|<updated_at, epoch us>|<url-encoded
# name>|<name>, as the executer pass prints them) through the Storage API, one by one.
# Returns 1 if any delete failed, 2 if any object was skipped for safety.
supprimer_fichiers() {
  local liste=$1 ts enc nom etat corps code essai reste
  local ok=0 saute=0 echec=0
  while IFS='|' read -r -u 3 _ ts enc nom; do
    [ -n "$nom" ] || continue
    # Still the object the cleanup saw, and no row of public or app names it.
    etat=$(psqlx -tA -v nom="$nom" -v ts="$ts" -f - <<'SQL'
select case
  when not exists (select 1 from storage.objects where bucket_id = 'fichiers' and name = :'nom') then 'absent'
  when not exists (select 1 from storage.objects where bucket_id = 'fichiers' and name = :'nom'
                    and (extract(epoch from updated_at) * 1000000)::bigint = :'ts'::bigint) then 'remplace'
  when (select coalesce(sum((xpath('/row/n/text()', query_to_xml(
                 format('select count(*) as n from %I.%I t where strpos(to_jsonb(t)::text, %L) > 0',
                        n.nspname, c.relname, :'nom'), false, true, '')))[1]::text::bigint), 0)
          from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where c.relkind in ('r', 'p') and n.nspname in ('public', 'app')) > 0 then 'nomme'
  else 'a_supprimer' end;
SQL
    ) || etat=erreur
    etat=$(printf '%s' "$etat" | tr -d '\r\n')
    case "$etat" in
      absent)
        echo "  already absent       $nom"; ok=$((ok + 1)) ;;
      remplace)
        echo "  SKIPPED (replaced by a newer upload since the cleanup)  $nom"; saute=$((saute + 1)) ;;
      nomme)
        echo "  SKIPPED (a row of the database names it now)  $nom"; saute=$((saute + 1)) ;;
      a_supprimer)
        code=000
        for essai in 1 2 3; do
          corps=$(curl -sS -X DELETE -H @"$HDR" -w '\n%{http_code}' "$API/storage/v1/object/fichiers/$enc" 2>&1) || true
          code=${corps##*$'\n'}
          [ "$code" = 200 ] && break
          [ "$essai" = 3 ] || sleep 2
        done
        reste=$(psqlx -tA -v nom="$nom" -f - <<'SQL' | tr -d '\r\n'
select count(*) from storage.objects where bucket_id = 'fichiers' and name = :'nom';
SQL
        ) || reste='?'
        if [ "$code" = 200 ] && [ "$reste" = 0 ]; then
          echo "  deleted              $nom"; ok=$((ok + 1))
        else
          echo "  FAILED (HTTP $code, still listed: $reste) $nom: $(printf '%s' "${corps%$'\n'*}" | head -c 300)"
          echec=$((echec + 1))
        fi ;;
      *)
        echo "  FAILED (could not check it in the database) $nom"; echec=$((echec + 1)) ;;
    esac
  done 3< "$liste"
  echo "Storage: $ok deleted or already absent, $saute skipped, $echec failed"
  if [ "$echec" -gt 0 ]; then
    echo "Retry the failed ones with: bash $0 --reprendre-fichiers $liste"
    return 1
  fi
  [ "$saute" -eq 0 ] || return 2
}

# The whole storage volume, extended attributes included (storage-api keeps each file's
# content type in user.supabase.* xattrs and serves application/octet-stream without them),
# encrypted to the backup key: avant-nettoyage-<stamp>-fichiers.tar.gpg. Unfinished uploads
# (multiparts/) are left out. GNU tar exits 1 when a file changes while it reads: accepted.
archiver_fichiers() {
  local vol dest etats
  vol=$(docker inspect supabase-storage \
    --format '{{range .Mounts}}{{if eq .Destination "/var/lib/storage"}}{{.Source}}{{end}}{{end}}' 2>/dev/null) || vol=
  [ -n "$vol" ] && [ -d "$vol" ] \
    || die "storage volume not found (supabase-storage down?), so the $NFICHIERS file(s) would go with no copy. Nothing was changed."
  dest=$DIR/avant-nettoyage-$STAMP-fichiers.tar.gpg
  ( umask 077
    tar --xattrs --xattrs-include='user.*' --format=posix --exclude=multiparts --warning=no-file-changed \
        -C "$vol" -cf - . 2>/dev/null |
      gpg --batch --yes --quiet --trust-model always --encrypt --recipient-file /etc/lumecav/backup-pubkey.asc \
        > "$dest.tmp"
    etats=("${PIPESTATUS[@]}")
    [ "${etats[0]}" -le 1 ] && [ "${etats[1]}" -eq 0 ] && [ -s "$dest.tmp" ] ) \
    || { rm -f "$dest.tmp"; die "could not archive the storage files, so the $NFICHIERS file(s) would go with no copy. Nothing was changed."; }
  mv -f "$dest.tmp" "$dest"
  echo "encrypted files:    $dest"
}

sauvegarder() {
  if [ -z "$DIR" ]; then DIR=$(mktemp -d); fi
  mkdir -p "$DIR" && chmod 700 "$DIR"
  if [ -n "$NIGHTLY" ]; then
    [ -x "$NIGHTLY" ] || die "$NIGHTLY missing: run deploy.sh first, it installs the nightly backup. Nothing was changed."
    MARK=$(mktemp)
    local jour
    jour=$(date +%F)  # the name lumecav-backup.sh gives today's files
    log "1/3 Nightly backup, now"
    "$NIGHTLY" || die "lumecav-backup.sh failed (see: journalctl -t lumecav-backup). Nothing was changed."
    if [ "$DIR/$jour.dump.gpg" -nt "$MARK" ]; then
      cp -p "$DIR/$jour.dump.gpg" "$DIR/avant-nettoyage-$STAMP.dump.gpg"
      chmod 600 "$DIR/avant-nettoyage-$STAMP.dump.gpg"
      echo "encrypted database: $DIR/avant-nettoyage-$STAMP.dump.gpg"
      if [ "$NFICHIERS" -gt 0 ]; then
        # The nightly script no longer writes a whole-volume archive (wave 14): it mirrors
        # each file. The run above must have mirrored everything, which puts the targeted
        # files in its .corbeille for 30 days once they are gone; and this cleanup keeps its
        # own archive of the volume on top, extended attributes (the content types) included.
        grep -qs '^stockage=ok' "$DIR/DERNIERE-SAUVEGARDE.txt" && [ "$DIR/$jour-stockage.manifeste.gpg" -nt "$MARK" ] \
          || die "the nightly backup did not mirror the storage files (see $DIR/DERNIERE-SAUVEGARDE.txt and journalctl -t lumecav-backup), so the $NFICHIERS file(s) would go with no copy. Nothing was changed."
        archiver_fichiers
      fi
    elif [ "$DIR/$jour.sql.gz" -nt "$MARK" ]; then
      echo "plaintext database (no backup key deployed): $DIR/$jour.sql.gz"
      [ "$NFICHIERS" -eq 0 ] \
        || die "no backup key is deployed, so the nightly backup archives no storage and the $NFICHIERS file(s) would go with no copy. Deploy the key first (deploy/README.md). Nothing was changed."
    else
      die "lumecav-backup.sh exited 0 but wrote no fresh dump in $DIR. Nothing was changed."
    fi
  else
    echo "Local run: no nightly backup, storage objects are not archived."
  fi

  log "2/3 Dedicated dump before the cleanup"
  DUMP=$DIR/avant-nettoyage-$STAMP.sql.gz
  (
    umask 077
    docker exec "$DB" pg_dump -U postgres -d postgres | gzip > "$DUMP.tmp"
  ) || die "pg_dump or gzip failed. Nothing was changed."
  gzip -t "$DUMP.tmp" || die "the dump is not a valid gzip file. Nothing was changed."
  local fin
  fin=$(zcat "$DUMP.tmp" | tail -n 5) || die "cannot read the dump back. Nothing was changed."
  case "$fin" in
    *'PostgreSQL database dump complete'*) ;;
    *) die "the dump is truncated (no end marker). Nothing was changed." ;;
  esac
  mv "$DUMP.tmp" "$DUMP"
  chmod 600 "$DUMP"
  ls -l "$DUMP"
}

# ---------------------------------------------------------------------- preflight
if [ -z "${LUMECAV_LOCAL:-}" ]; then
  [ "$(id -u)" -eq 0 ] || die "run as root on the VPS (or set LUMECAV_LOCAL=1 for the dev stack)"
fi
[ -r "$SQL" ] || die "$SQL not found"
[ "$(docker inspect -f '{{.State.Running}}' "$DB" 2>/dev/null)" = true ] || die "container $DB is not running"
echo "Database container: $DB    Storage API: $API    Mode: $MODE"

if [ "$MODE" = fichiers ]; then
  [ -r "$LISTE" ] || die "$LISTE not found"
  cle_service
  verifier_api
  log "Storage objects from $LISTE"
  supprimer_fichiers "$LISTE"
  exit $?
fi

[ -n "$(printf '%s' "$FOURNISSEUR" | tr -d '[:space:]')" ] || die "--fournisseur is required and must not be empty. Nothing was changed."
if [ "$MODE" = executer ]; then
  [ -n "$(printf '%s' "$COMMANDES" | tr -d '[:space:],')" ] \
    || die "--executer needs --commandes <ids>: the orders the inventory showed for this supplier. Nothing was changed."
  if [ -n "$CONFIRME" ] && [ -z "$EMPREINTE_OK" ]; then
    die "--confirme needs --empreinte <the fingerprint the approved inventory printed>: the count alone does not tie the go to that inventory. Nothing was changed."
  fi
  cle_service
  verifier_api
fi

# ------------------------------------------------------------------------ inventory
log "Inventory (read only transaction)"
OUT1=$(mktemp)
passe false "$OUT1" || die "the inventory refused or failed (see above). Nothing was changed."
lire_resume "$OUT1" || die "the inventory printed no RESUME line. Nothing was changed."
echo
echo "Targeted rows: $N    Storage objects: $NFICHIERS    Conflicts: $NCONFLITS    Fingerprint: $EMPREINTE"

if [ "$MODE" = inventaire ]; then
  if [ "$NCONFLITS" -gt 0 ]; then
    echo "The executer would refuse: $NCONFLITS conflict(s) above."
  elif [ "$N" -gt 0 ]; then
    echo "To delete exactly this, after reading it and getting a yes on it:"
    echo "  bash $0 --executer --fournisseur '$FOURNISSEUR' --commandes '<the orders above>' --receptions '<the parcels above>' --references '<the references_du_test above>' --confirme $N --empreinte $EMPREINTE"
    echo "(--receptions and --references must match the Target block exactly; leave one out when it reads (aucune).)"
  fi
  exit 0
fi

# ------------------------------------------------------------------------- executer
[ "$NCONFLITS" -eq 0 ] || die "$NCONFLITS conflict(s) in the inventory above. Nothing was changed."
[ "$N" -gt 0 ] || die "nothing is targeted. Nothing was changed."
# The go names one inventory by its fingerprint (rows, files, freed names, counters plan), so a
# target that changed since the approved inventory is refused even when the count is the same.
if [ -n "$EMPREINTE_OK" ] && [ "$EMPREINTE_OK" != "$EMPREINTE" ]; then
  die "--empreinte $EMPREINTE_OK, but the inventory above has fingerprint $EMPREINTE: the target changed since the inventory that was approved. Run the inventory again and get a new go. Nothing was changed."
fi
if [ -n "$CONFIRME" ]; then
  [ "$CONFIRME" = "$N" ] || die "--confirme $CONFIRME, but the inventory above targets $N row(s). Nothing was changed."
elif [ -t 0 ]; then
  printf '\nType %s (the number of targeted rows) to delete them, anything else to stop: ' "$N"
  read -r reponse
  [ "$reponse" = "$N" ] || die "not confirmed. Nothing was changed."
else
  die "not confirmed: read the inventory above, get a yes on it, then run again with --confirme $N --empreinte $EMPREINTE. Nothing was changed."
fi

sauvegarder
cp "$OUT1" "$DIR/avant-nettoyage-$STAMP-inventaire.txt"
chmod 600 "$DIR/avant-nettoyage-$STAMP-inventaire.txt"

log "3/3 Cleanup, counters, journal, verification (one transaction)"
ATTENDU=$N
OUT2=$(mktemp)
passe true "$OUT2" \
  || die "nettoyage-test.sql failed and was rolled back: the database is exactly as before, and no file was touched. Backup: $DUMP"
echo "Committed."
cp "$OUT2" "$DIR/avant-nettoyage-$STAMP-execution.txt"
chmod 600 "$DIR/avant-nettoyage-$STAMP-execution.txt"

LISTE=$DIR/avant-nettoyage-$STAMP-fichiers.txt
( umask 077; grep '^FICHIER|' "$OUT2" > "$LISTE" || true )
log "Storage objects: $(grep -c . "$LISTE" || true) to delete through the API"
rc=0
supprimer_fichiers "$LISTE" || rc=$?

# Display only, after the commit: a failure here must not read as a failed cleanup.
log "After"
psqlx -P pager=off -f - <<'SQL' || echo "WARNING: could not print the counters and journal; the cleanup itself is committed."
select cle, valeur from public._compteur order by cle;
select annee, n from public.reception_seq order by annee;
select id, qui, quand, heure, objet, quoi, ancienne, nouvelle from public.journal order by id desc limit 1;
SQL
echo
echo "Backups and logs: $DIR/avant-nettoyage-$STAMP*"
case "$rc" in
  0) log "Done." ;;
  1) die "the database cleanup is committed, but some storage objects could not be deleted (listed above). Retry: bash $0 --reprendre-fichiers $LISTE" ;;
  *) die "the database cleanup is committed; some storage objects were skipped for safety (listed above): check them by hand." ;;
esac
