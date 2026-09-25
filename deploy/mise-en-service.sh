#!/usr/bin/env bash
# deploy/mise-en-service.sh
# ONE-OFF go-live of the LUMECAV CRM: takes the VPS database out of demo. Runs ON THE VPS
# as root, from the release that deploy.sh uploaded:
#
#   ssh root@72.62.233.218 'bash /opt/lumecav/release/deploy/mise-en-service.sh'
#
# Before: deploy.sh has shipped migration 0720 (app.horloge.reel), and bucket fichiers is
# empty (the SQL refuses otherwise: deleting storage rows would leave the files on disk).
#
#   1. /opt/lumecav/bin/lumecav-backup.sh, the nightly backup, now. Aborts if it fails or
#      writes no fresh dump. When it encrypts, the fresh dump is also copied as
#      avant-mise-en-service-<stamp>.dump.gpg, which the next nightly run cannot overwrite
#      and the laptop pull (deploy/backup/pull-backups.ps1, *.gpg) collects.
#   2. A dedicated plain dump /var/backups/lumecav/avant-mise-en-service-<stamp>.sql.gz,
#      mode 600. Aborts unless pg_dump and gzip both succeed and the dump is complete.
#   3. deploy/mise-en-service.sql in ONE transaction: purge the demo rows, keep accounts and
#      the access matrix, restart the CMD-/REC- counters, switch to the real Paris date,
#      write one journal row, verify. Any failure rolls the whole transaction back.
#   4. Row counts after.
#
# Once is enough: a second run stops before any backup (app.horloge.reel is already true),
# and the SQL itself refuses too. Nothing here touches auth.*, lumecav_deploy, storage or
# /root/lumecav-comptes.txt.
#
# Undo, if ever needed: the dumps above. Rows can be read back out of the plain dump with
#   zcat FILE | sed -n '/^COPY public.commande /,/^\\\.$/p'
# and a full restore follows deploy/backup/restore.md. Note: once the backup key is deployed,
# the next nightly run deletes every plaintext *.sql.gz in /var/backups/lumecav (by design,
# F2), the dedicated one included; the encrypted copy of step 1 stays 14 days on the box.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
SQL=$HERE/mise-en-service.sql
BACKUP=/opt/lumecav/bin/lumecav-backup.sh
DIR=/var/backups/lumecav
DB=supabase-db
STAMP=$(date +%F-%H%M)
DUMP=$DIR/avant-mise-en-service-$STAMP.sql.gz

log() { printf '\n== %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }
psqlx() { docker exec -i "$DB" psql -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }

# Row count of every table in public and app, plus the two kept tables outside them that
# matter here. query_to_xml runs one count per table inside a single statement.
compter() {
  psqlx -P pager=off <<'SQL'
select format('%s.%s', n.nspname, c.relname) as "table",
       (xpath('/row/n/text()',
              query_to_xml(format('select count(*) as n from %I.%I', n.nspname, c.relname),
                           false, true, '')))[1]::text::bigint as lignes
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where c.relkind in ('r', 'p') and n.nspname in ('public', 'app')
union all select 'auth.users', count(*) from auth.users
union all select 'storage.objects (fichiers)', count(*) from storage.objects where bucket_id = 'fichiers'
order by 1;
SQL
}

# ---------------------------------------------------------------------- preflight
[ "$(id -u)" -eq 0 ] || die "run as root"
[ -r "$SQL" ] || die "$SQL not found"
[ -x "$BACKUP" ] || die "$BACKUP missing: run deploy.sh first, it installs the nightly backup"
[ "$(docker inspect -f '{{.State.Running}}' "$DB" 2>/dev/null)" = true ] || die "container $DB is not running"

# Fail fast, before writing dumps, on the two refusals that need no transaction. The SQL
# checks both again, authoritatively.
reel=$(psqlx -tAc "select reel from app.horloge" 2>/dev/null) \
  || die "cannot read app.horloge.reel (migration 0720 not deployed? run deploy.sh first). Nothing was changed."
if [ "$reel" != "f" ]; then
  n=$(psqlx -tAc "select count(*) from public.commande" 2>/dev/null || echo '?')
  die "already done (app.horloge.reel = $reel, public.commande holds $n row(s)). This script is one-off. Nothing was changed."
fi

# ------------------------------------------------------------------------ backups
mkdir -p "$DIR" && chmod 700 "$DIR"
MARK=$(mktemp)
trap 'rm -f "$MARK" "$DUMP.tmp"' EXIT
DAY=$(date +%F)  # the name lumecav-backup.sh gives today's dump

log "1/4 Nightly backup, now"
"$BACKUP" || die "lumecav-backup.sh failed (see: journalctl -t lumecav-backup). Nothing was changed."
if [ "$DIR/$DAY.dump.gpg" -nt "$MARK" ]; then
  cp -p "$DIR/$DAY.dump.gpg" "$DIR/avant-mise-en-service-$STAMP.dump.gpg"
  chmod 600 "$DIR/avant-mise-en-service-$STAMP.dump.gpg"
  echo "encrypted: $DIR/avant-mise-en-service-$STAMP.dump.gpg"
elif [ "$DIR/$DAY.sql.gz" -nt "$MARK" ]; then
  echo "plaintext (no backup key deployed): $DIR/$DAY.sql.gz"
else
  die "lumecav-backup.sh exited 0 but wrote no fresh dump in $DIR. Nothing was changed."
fi

log "2/4 Dedicated dump before the go-live"
(
  umask 077
  docker exec "$DB" pg_dump -U postgres -d postgres | gzip > "$DUMP.tmp"
) || die "pg_dump or gzip failed. Nothing was changed."
gzip -t "$DUMP.tmp" || die "the dump is not a valid gzip file. Nothing was changed."
# tail reads to the end, so zcat never meets a closed pipe; the match runs on captured text.
fin=$(zcat "$DUMP.tmp" | tail -n 5) || die "cannot read the dump back. Nothing was changed."
case "$fin" in
  *'PostgreSQL database dump complete'*) ;;
  *) die "the dump is truncated (no end marker). Nothing was changed." ;;
esac
mv "$DUMP.tmp" "$DUMP"
chmod 600 "$DUMP"
ls -l "$DUMP"

# ------------------------------------------------------------------------- go-live
log "Before: rows that are about to go"
compter

log "3/4 Purge, counters, real clock, verification (one transaction)"
# -f - rather than a bare redirect: older psql applies --single-transaction only to -c/-f.
psqlx --single-transaction -f - < "$SQL" \
  || die "mise-en-service.sql failed and was rolled back: the database is exactly as before. Backups: $DUMP"
echo "Committed."

# Display only, after the commit: a failure here must not read as a failed go-live.
log "4/4 After"
compter || echo "WARNING: could not print the counts; the go-live itself is committed."
psqlx -P pager=off -c "select id, aujourd_hui, reel from app.horloge" \
                   -c "select cle, valeur from public._compteur order by cle" \
                   -c "select id, qui, quand, heure, objet, quoi, ancienne, nouvelle from public.journal order by id" \
  || echo "WARNING: could not print the clock, counters and journal; the go-live itself is committed."

annee=$(psqlx -tAc "select to_char(app.aujourd_hui(), 'YYYY')" || echo '<year>')
log "Done. The CRM runs on the real date; the first order will be CMD-$annee-001. Dumps: $DUMP"
