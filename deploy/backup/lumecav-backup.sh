#!/usr/bin/env bash
# deploy/backup/lumecav-backup.sh
# Nightly backup (wave 14, docs/gaps.md P1-8). Installed by deploy/remote-install.sh to
# /opt/lumecav/bin/lumecav-backup.sh (root, mode 700) and run at 03:30 UTC by
# /etc/cron.d/lumecav-backup. Also called by deploy/nettoyage-test.sh right before a cleanup.
#
# 1. Database: `pg_dump -Fc` of the whole postgres database, encrypted to the owner's public
#    key: $DIR/YYYY-MM-DD.dump.gpg (unchanged since wave 9). Without the key: a root-only
#    plain YYYY-MM-DD.sql.gz and a syslog warning, so a fresh VPS still backs up.
# 2. Storage files: an incremental mirror, one encrypted entry per object version file:
#      $DIR/stockage/<path under the storage volume>.tar.gpg
#    Each entry is `tar --xattrs` of ONE file: Supabase's file backend keeps content-type,
#    cache-control and etag in user.supabase.* extended attributes and serves
#    application/octet-stream without them, so a restore must bring them back. Version files
#    are immutable (a new upload is a new file), so a night encrypts only what is new.
#    $DIR/stockage.index.tsv (root only) lists path, size, mtime and sha256 per mirrored
#    file. Files gone from the volume move to $DIR/stockage/.corbeille/YYYY-MM-DD/ and are
#    deleted after $CORBEILLE_JOURS days (30: longer than the 14 days of dumps, so every
#    kept night can be rebuilt). multiparts/ (unfinished uploads) is skipped.
#    Every night also writes $DIR/YYYY-MM-DD-stockage.manifeste.gpg: the index of what the
#    volume held that night, encrypted, so a restore to that night knows exactly which
#    entries to take.
#    The old whole-volume YYYY-MM-DD-storage.tar.gpg is no longer written; the existing ones
#    age out under the 14 day rule below.
# 3. $DIR/DERNIERE-SAUVEGARDE.txt: one line per part (base=, stockage=), no secret, read by
#    the watchdog (deploy/veille/lumecav-veille.sh).
#
# The VPS never holds the private key: it can write every file here and read none back.
#
# One run at a time: cron, deploy/nettoyage-test.sh and a hand run share
# $DIR/.sauvegarde.verrou. A second run waits up to an hour, then gives up with exit 1 and
# leaves the status file to the run in progress. Temporary names carry the run's pid anyway.
#
# Overrides (tests, or a laptop run against a throwaway container): LUMECAV_DB,
# LUMECAV_STORAGE_PATH, LUMECAV_BACKUP_DIR, LUMECAV_BACKUP_PUBKEY, LUMECAV_CORBEILLE_JOURS,
# LUMECAV_BACKUP_ATTENTE (seconds to wait for the lock, 3600).
set -uo pipefail

PUBKEY=${LUMECAV_BACKUP_PUBKEY:-/etc/lumecav/backup-pubkey.asc}
DIR=${LUMECAV_BACKUP_DIR:-/var/backups/lumecav}
DB=${LUMECAV_DB:-supabase-db}
CORBEILLE_JOURS=${LUMECAV_CORBEILLE_JOURS:-30}
DATE=$(date +%F)
MIROIR=$DIR/stockage
CORBEILLE=$MIROIR/.corbeille
INDEX=$DIR/stockage.index.tsv

ETAT_BASE=echec
ETAT_STOCKAGE="echec interrompue"
RC=0

mkdir -p "$DIR" && chmod 700 "$DIR"
umask 077

journal() { command -v logger >/dev/null && logger -p "user.$1" -t lumecav-backup "$2"; echo "$2"; }

# Before the trap below, so a run that never got the lock writes no status over the one that
# holds it. Two runs at once would share the index and the entries being written.
if command -v flock >/dev/null; then
  exec 9>>"$DIR/.sauvegarde.verrou"
  flock -w "${LUMECAV_BACKUP_ATTENTE:-3600}" 9 ||
    { journal error "backup $DATE: another backup is still running, nothing done"; exit 1; }
fi

encrypt() { gpg --batch --yes --quiet --trust-model always --encrypt --recipient-file "$PUBKEY"; }

# Retention and the status file run on every exit (success, failure, or an abort).
fin() {
  find "$DIR" -maxdepth 1 -name '*.dump.gpg' -mtime +14 -delete 2>/dev/null
  find "$DIR" -maxdepth 1 -name '*-storage.tar.gpg' -mtime +14 -delete 2>/dev/null
  find "$DIR" -maxdepth 1 -name '*-stockage.manifeste.gpg' -mtime +14 -delete 2>/dev/null
  # The archive deploy/nettoyage-test.sh writes before a cleanup: as long as the bin.
  find "$DIR" -maxdepth 1 -name 'avant-nettoyage-*-fichiers.tar.gpg' -mtime +"$CORBEILLE_JOURS" -delete 2>/dev/null
  find "$DIR" -maxdepth 1 \( -name '*.tmp' -o -name '*.tmp.*' \) -mtime +1 -delete 2>/dev/null
  if [ "$ETAT_BASE" = ok ]; then
    # A valid encrypted dump exists: remove any plaintext leftovers (F2).
    find "$DIR" -maxdepth 1 -name '*.sql.gz' ! -name 'avant-*' -delete 2>/dev/null
  else
    find "$DIR" -maxdepth 1 -name '*.sql.gz' -mtime +14 -delete 2>/dev/null
  fi
  printf 'date=%s\nbase=%s\nstockage=%s\n' "$(date -Is)" "$ETAT_BASE" "$ETAT_STOCKAGE" > "$DIR/DERNIERE-SAUVEGARDE.txt.tmp" &&
    mv -f "$DIR/DERNIERE-SAUVEGARDE.txt.tmp" "$DIR/DERNIERE-SAUVEGARDE.txt"
}
trap fin EXIT

# ------------------------------------------------------------------------ 1. database

if [ -s "$PUBKEY" ]; then
  # Written to .tmp and moved into place only when pg_dump and gpg both succeeded.
  tmp="$DIR/$DATE.dump.gpg.tmp.$$"
  docker exec "$DB" pg_dump -U postgres -Fc postgres | encrypt > "$tmp"
  etats=("${PIPESTATUS[@]}")
  if [ "${etats[0]}" -eq 0 ] && [ "${etats[1]}" -eq 0 ] && [ -s "$tmp" ] && mv -f "$tmp" "$DIR/$DATE.dump.gpg"; then
    ETAT_BASE=ok
  else
    rm -f "$tmp"
    journal error "database backup FAILED for $DATE (pg_dump=${etats[0]} gpg=${etats[1]})"
    ETAT_BASE="echec pg_dump=${etats[0]} gpg=${etats[1]}"
    # The files are backed up anyway: they do not depend on the dump.
    RC=1
  fi
else
  journal warning "WARNING: $PUBKEY absent; writing a plaintext dump and no storage mirror. Deploy the GPG public key (deploy/README.md)."
  tmp="$DIR/$DATE.sql.gz.tmp.$$"
  docker exec "$DB" pg_dump -U postgres postgres | gzip > "$tmp"
  etats=("${PIPESTATUS[@]}")
  if [ "${etats[0]}" -eq 0 ] && [ "${etats[1]}" -eq 0 ] && mv -f "$tmp" "$DIR/$DATE.sql.gz"; then
    ETAT_BASE=clair
    # Files are never mirrored in clear: that is the whole point of the key.
    ETAT_STOCKAGE="echec clé publique absente, fichiers non sauvegardés"
    exit 0
  fi
  rm -f "$tmp"
  journal error "plaintext backup FAILED for $DATE"
  exit 1
fi

# ---------------------------------------------------------------------- 2. storage mirror

STORAGE_PATH=${LUMECAV_STORAGE_PATH:-$(docker inspect supabase-storage \
  --format '{{range .Mounts}}{{if eq .Destination "/var/lib/storage"}}{{.Source}}{{end}}{{end}}' 2>/dev/null)}
if [ -z "$STORAGE_PATH" ] || [ ! -d "$STORAGE_PATH" ]; then
  journal error "storage mirror FAILED for $DATE: storage volume not found (supabase-storage down?)"
  ETAT_STOCKAGE="echec volume de stockage introuvable"
  exit 1
fi

mkdir -p "$MIROIR" "$CORBEILLE"
# Leftovers of a run killed mid-file (the lock says no other run is going now).
find "$MIROIR" -type f -name '*.tar.gpg.tmp*' -delete 2>/dev/null

# What the index says was mirrored: path -> "size<TAB>mtime<TAB>sha256".
declare -A CONNU=()
if [ -f "$INDEX" ]; then
  while IFS=$'\t' read -r rel taille mtime sha; do
    [ -n "$rel" ] && CONNU[$rel]="$taille"$'\t'"$mtime"$'\t'"$sha"
  done < "$INDEX"
fi

nouveaux=0 erreurs=0 corbeille=0
declare -A PRESENT=()
NOUVEL_INDEX="$INDEX.tmp.$$"
: > "$NOUVEL_INDEX"

# Object names are [A-Za-z0-9_.-/] (src/adapters/storage.ts cheminFichier) and storage-api
# refuses tabs and newlines in keys, so a path fits one TSV field.
while IFS=$'\t' read -r -d '' rel taille mtime; do
  PRESENT[$rel]=1
  ancien=${CONNU[$rel]:-}
  entree="$MIROIR/$rel.tar.gpg"
  if [ -n "$ancien" ] && [ -s "$entree" ] &&
     [ "$(printf '%s' "$ancien" | cut -f1,2)" = "$taille"$'\t'"$mtime" ]; then
    printf '%s\t%s\n' "$rel" "$ancien" >> "$NOUVEL_INDEX"
    continue
  fi
  sha=$(sha256sum -- "$STORAGE_PATH/$rel" | cut -d' ' -f1)
  mkdir -p "$(dirname "$entree")"
  tar --xattrs --xattrs-include='user.*' --format=posix -C "$STORAGE_PATH" -cf - -- "$rel" 2>/dev/null |
    encrypt > "$entree.tmp.$$"
  etats=("${PIPESTATUS[@]}")
  # Indexed only once it is in place: an entry the index lists is never skipped later as
  # unchanged without having been written whole.
  if [ "${etats[0]}" -eq 0 ] && [ "${etats[1]}" -eq 0 ] && [ -s "$entree.tmp.$$" ] &&
     mv -f "$entree.tmp.$$" "$entree"; then
    printf '%s\t%s\t%s\t%s\n' "$rel" "$taille" "$mtime" "$sha" >> "$NOUVEL_INDEX"
    nouveaux=$((nouveaux + 1))
  else
    rm -f "$entree.tmp.$$"
    erreurs=$((erreurs + 1))
    journal error "storage mirror: could not encrypt $rel (tar=${etats[0]} gpg=${etats[1]})"
    # Keep the previous entry, if any, in the index: it is still a valid older copy.
    [ -n "$ancien" ] && [ -s "$entree" ] && printf '%s\t%s\n' "$rel" "$ancien" >> "$NOUVEL_INDEX"
  fi
done < <(find "$STORAGE_PATH" -mindepth 1 \( -type d -name multiparts -prune \) -o -type f -printf '%P\t%s\t%T@\0' | sort -z)

# Gone from the volume: to the bin, kept $CORBEILLE_JOURS days.
for rel in "${!CONNU[@]}"; do
  [ -n "${PRESENT[$rel]:-}" ] && continue
  if [ -f "$MIROIR/$rel.tar.gpg" ]; then
    mkdir -p "$(dirname "$CORBEILLE/$DATE/$rel.tar.gpg")"
    mv -f "$MIROIR/$rel.tar.gpg" "$CORBEILLE/$DATE/$rel.tar.gpg"
    corbeille=$((corbeille + 1))
  fi
done
find "$MIROIR" -mindepth 1 -type d -empty -delete 2>/dev/null
limite=$(date -d "$DATE - $CORBEILLE_JOURS days" +%F)
for jour in "$CORBEILLE"/*/; do
  j=$(basename "$jour")
  case "$j" in [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;; *) continue ;; esac
  [[ "$j" < "$limite" ]] && rm -rf -- "${CORBEILLE:?}/$j"
done

sort -o "$NOUVEL_INDEX" "$NOUVEL_INDEX"
if ! mv -f "$NOUVEL_INDEX" "$INDEX"; then
  rm -f "$NOUVEL_INDEX"
  erreurs=$((erreurs + 1))
  journal error "storage mirror: could not replace $INDEX"
fi

# Tonight's manifest: exactly the index, encrypted.
manifeste="$DIR/$DATE-stockage.manifeste.gpg"
if ! { encrypt < "$INDEX" > "$manifeste.tmp.$$" && [ -s "$manifeste.tmp.$$" ] && mv -f "$manifeste.tmp.$$" "$manifeste"; }; then
  rm -f "$manifeste.tmp.$$"
  erreurs=$((erreurs + 1))
  journal error "storage mirror: could not write the manifest for $DATE"
fi

total=$(wc -l < "$INDEX" | tr -d ' ')
if [ "$erreurs" -gt 0 ]; then
  ETAT_STOCKAGE="echec $erreurs erreur(s), $nouveaux nouveau(x), $total fichier(s) au miroir"
  RC=1
else
  ETAT_STOCKAGE="ok $total fichier(s), $nouveaux nouveau(x), $corbeille à la corbeille"
fi
journal info "backup $DATE: base $ETAT_BASE, stockage $ETAT_STOCKAGE"
exit "$RC"
