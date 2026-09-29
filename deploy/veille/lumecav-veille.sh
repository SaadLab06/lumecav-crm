#!/usr/bin/env bash
# deploy/veille/lumecav-veille.sh
# Server watchdog (wave 14, docs/gaps.md P1-7). Installed by deploy/remote-install.sh to
# /opt/lumecav/bin/lumecav-veille.sh and run every 10 minutes by /etc/cron.d/lumecav-veille
# at minute 7, 17, 27 ... (root; the script holds a flock so two runs never overlap). The
# offset keeps it off the minutes other jobs start: the backup at 03:30, the n8n backup at
# 03:40 (it stops n8n), pg_cron at 04:00 and Sunday 04:30, the drill on Sunday 05:15. Read
# only on everything it checks.
#
#   lumecav-veille.sh                        one pass, quiet (what cron runs)
#   lumecav-veille.sh --verbeux              one pass, prints every check (--une-fois too)
#   lumecav-veille.sh --seulement disque,site   only these checks
#
# Checks: disque, sauvegarde_db, sauvegarde_fichiers, sauvegarde_n8n, conteneurs, site,
# certificat, taches_quotidiennes, lecture_ocr, deux_facteurs, exercice, rapatriement,
# slack, ventes_export.
# Each ends ok, alerte or critique (or is skipped when it does not apply: no n8n, simulated
# clock, no two-factor rule in the database yet, Slack switched off). A check that fails or
# crashes is an alerte of its own and never stops the others.
#
# Where the result goes, every run:
#   - $VEILLE_ETAT_DIR/etat (state per check, used to spot transitions),
#   - $LUMECAV_BACKUP_DIR/ETAT-VEILLE.txt (readable summary, pulled by the laptop; no secret),
#   - app.veille_noter() in the database when it answers (migration 0741): the banner Admin
#     sees under the CRM's top bar.
# On a transition only (ok to alerte, alerte to critique, back to ok): syslog
# (journalctl -t lumecav-veille) and, when VEILLE_SLACK_WEBHOOK is set, one Slack post.
# Every run, when VEILLE_PING_URL is set: a dead-man ping (healthchecks.io style: the URL
# when all is ok, URL/fail otherwise). Only that outside ping notices a dead VPS.
#
# Configuration: /etc/lumecav/veille.env (root only; remote-install.sh creates it from
# deploy/veille/veille.env.example and rewrites its LUMECAV_HOST line). Secrets (the Slack
# webhook, the ping URL, the anon key read from the Supabase .env) are never printed and
# never put on a command line: curl reads them from a root-only config file.
#
# Exit: 0 every check ok or skipped, 2 at least one alerte or critique, 1 usage error.
set -u

CONF=${LUMECAV_VEILLE_CONF:-/etc/lumecav/veille.env}
# shellcheck disable=SC1090
[ -r "$CONF" ] && . "$CONF"

: "${LUMECAV_HOST:=72-62-233-218.sslip.io}"
: "${LUMECAV_DB:=supabase-db}"
: "${LUMECAV_BACKUP_DIR:=/var/backups/lumecav}"
: "${LUMECAV_ENV_FILE:=/opt/lumecav/supabase/.env}"
: "${LUMECAV_N8N_DIR:=/opt/lumecav/n8n}"
: "${VEILLE_ETAT_DIR:=/var/lib/lumecav-veille}"
: "${VEILLE_SLACK_WEBHOOK:=}"
: "${VEILLE_PING_URL:=}"
: "${VEILLE_DISQUE_ALERTE:=85}"
: "${VEILLE_DISQUE_CRITIQUE:=95}"
: "${VEILLE_SAUVEGARDE_HEURES:=26}"
: "${VEILLE_DUMP_MIN_OCTETS:=50000}"
: "${VEILLE_CERT_JOURS:=14}"
: "${VEILLE_EXERCICE_JOURS:=8}"
: "${VEILLE_RAPATRIEMENT_JOURS:=3}"
: "${VEILLE_SITE_RESOLVE:=127.0.0.1}"
: "${VEILLE_N8N_URL:=http://127.0.0.1:5678/webhook/lumecav/lecture}"
: "${VEILLE_N8N_REESSAI_S:=20}"
: "${VEILLE_CONTENEURS:=supabase-db supabase-auth supabase-rest supabase-storage supabase-edge-functions supabase-envoy realtime-dev.supabase-realtime lumecav-caddy}"

TOUTES="disque sauvegarde_db sauvegarde_fichiers sauvegarde_n8n conteneurs site certificat taches_quotidiennes lecture_ocr deux_facteurs exercice rapatriement slack ventes_export"

VERBEUX=0
CHOIX=$TOUTES
while [ $# -gt 0 ]; do
  case "$1" in
    --verbeux|--une-fois) VERBEUX=1 ;;
    --seulement)
      [ $# -ge 2 ] || { echo "--seulement needs a comma separated list" >&2; exit 1; }
      CHOIX=$(printf '%s' "$2" | tr ',' ' '); shift ;;
    -h|--help) sed -n '2,/^set -u/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument: $1 (see --help)" >&2; exit 1 ;;
  esac
  shift
done
for c in $CHOIX; do
  case " $TOUTES " in *" $c "*) ;; *) echo "unknown check: $c (known: $TOUTES)" >&2; exit 1 ;; esac
done

mkdir -p "$VEILLE_ETAT_DIR" 2>/dev/null && chmod 700 "$VEILLE_ETAT_DIR" 2>/dev/null
# One run at a time (cron every 10 minutes, a hand run, the one deploy.sh starts): two runs
# would race on the state file and report the same transition twice. Cron gives up at once;
# a hand run waits up to two minutes for the one in progress.
if command -v flock >/dev/null && [ -d "$VEILLE_ETAT_DIR" ] && [ -w "$VEILLE_ETAT_DIR" ]; then
  exec 9>>"$VEILLE_ETAT_DIR/verrou"
  if [ "$VERBEUX" = 1 ]; then attente=(-w 120); else attente=(-n); fi
  flock "${attente[@]}" 9 || { [ "$VERBEUX" = 1 ] && echo "another watchdog run is still going" >&2; exit 0; }
fi

MAINTENANT=$(date +%s)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# ------------------------------------------------------------------------ helpers

dk() { timeout 30 docker "$@"; }
psql_db() { dk exec -i "$LUMECAV_DB" psql -X -q -At -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }

# "<epoch mtime> <size> <name>" of the newest file in $1 matching the find -name pattern $2,
# empty when there is none.
plus_recent() {
  find "$1" -maxdepth 1 -type f -name "$2" -printf '%T@ %s %f\n' 2>/dev/null |
    sort -n | tail -n 1 | awk '{ printf "%d %s %s\n", $1, $2, $3 }'
}

heures_depuis() { echo $(( (MAINTENANT - $1) / 3600 )); }

# True while deploy/n8n/backup.sh runs (cron, 03:40): it stops n8n on purpose for a few
# seconds, which is neither a dead container nor a dead webhook. Only the script itself
# counts (its shebang runs it as `bash <path>`), not an editor or a pager opened on it.
n8n_en_sauvegarde() { pgrep -f -- "^(\S*/)?bash $LUMECAV_N8N_DIR/backup\.sh( |$)" >/dev/null 2>&1; }

# One result, on stdout: etat|titre|detail. `ignore|reason` skips the check.
r() { printf '%s|%s|%s\n' "$1" "$2" "${3:-}"; }

# Valid JSON string body for Slack: backslash, quote, and control characters escaped.
json_texte() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\t/ /g' | awk 'BEGIN{ORS=""} NR>1{print "\\n"} {print}'
}

# curl with its URL (a secret) read from a root-only config file, never from argv.
curl_secret() {
  local url=$1; shift
  local cfg="$TMP/curl.$RANDOM"
  ( umask 077; printf 'url = "%s"\n' "$url" > "$cfg" )
  curl -sS -f -m 10 -o /dev/null -K "$cfg" "$@" 2>/dev/null
  local rc=$?
  rm -f "$cfg"
  return "$rc"
}

# ------------------------------------------------------------------------- checks

verif_disque() {
  local pire=ok morceaux="" point pct ipct
  while read -r point pct ipct; do
    [ -n "$point" ] || continue
    pct=${pct%\%}; ipct=${ipct%\%}
    case "$ipct" in ''|*[!0-9]*) ipct=0 ;; esac
    morceaux="$morceaux$point $pct % (inodes $ipct %), "
    if [ "$pct" -ge "$VEILLE_DISQUE_CRITIQUE" ] || [ "$ipct" -ge "$VEILLE_DISQUE_CRITIQUE" ]; then
      pire=critique
    elif [ "$pire" = ok ] && { [ "$pct" -ge "$VEILLE_DISQUE_ALERTE" ] || [ "$ipct" -ge "$VEILLE_DISQUE_ALERTE" ]; }; then
      pire=alerte
    fi
  done < <(
    for p in / /var/lib/docker; do
      [ -d "$p" ] || continue
      # Same filesystem twice (docker on /) is reported once.
      paste <(df -P "$p" | awk 'NR==2 { print $6, $5 }') <(df -Pi "$p" | awk 'NR==2 { print $5 }') | tr '\t' ' '
    done | sort -u
  )
  [ -n "$morceaux" ] || { r alerte "Disque illisible" "df ne répond pas"; return; }
  case "$pire" in
    ok) r ok "Disque" "${morceaux%, }" ;;
    alerte) r alerte "Disque presque plein" "${morceaux%, } (alerte à $VEILLE_DISQUE_ALERTE %)" ;;
    *) r critique "Disque plein" "${morceaux%, } (critique à $VEILLE_DISQUE_CRITIQUE %)" ;;
  esac
}

verif_sauvegarde_db() {
  local d n t f clair age statut
  # The last run's own verdict (lumecav-backup.sh writes it on every exit): a failed dump is
  # an alerte at once, not 26 hours later when the previous one has aged out.
  statut=$(grep -s '^base=' "$LUMECAV_BACKUP_DIR/DERNIERE-SAUVEGARDE.txt" | tail -n 1 | cut -d= -f2-)
  d=$(plus_recent "$LUMECAV_BACKUP_DIR" '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].dump.gpg')
  clair=$(plus_recent "$LUMECAV_BACKUP_DIR" '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].sql.gz')
  if [ "$statut" = clair ] || { [ -n "$clair" ] && { [ -z "$d" ] || [ "${clair%% *}" -gt "${d%% *}" ]; }; }; then
    r alerte "Sauvegarde de la base en clair" "${clair:+${clair##* } : }la clé publique /etc/lumecav/backup-pubkey.asc manque, la sauvegarde n'est pas chiffrée"
    return
  fi
  [ -n "$d" ] || { r alerte "Aucune sauvegarde de la base" "aucun fichier AAAA-MM-JJ.dump.gpg dans $LUMECAV_BACKUP_DIR${statut:+ (dernier passage : $statut)}"; return; }
  read -r t n f <<< "$d"
  age=$(heures_depuis "$t")
  if [ "$age" -ge $((2 * VEILLE_SAUVEGARDE_HEURES)) ]; then
    r critique "Sauvegarde de la base trop ancienne" "dernière : $f, il y a $age h (deux nuits manquées)"
  elif [ "${statut%% *}" = echec ]; then
    r alerte "Sauvegarde de la base en échec" "dernier passage de lumecav-backup.sh : ${statut#echec }, dernière réussie : $f, il y a $age h"
  elif [ "$age" -ge "$VEILLE_SAUVEGARDE_HEURES" ]; then
    r alerte "Sauvegarde de la base trop ancienne" "dernière : $f, il y a $age h (limite $VEILLE_SAUVEGARDE_HEURES h)"
  elif [ "$n" -lt "$VEILLE_DUMP_MIN_OCTETS" ]; then
    r alerte "Sauvegarde de la base trop petite" "$f : $n octets (minimum $VEILLE_DUMP_MIN_OCTETS)"
  else
    r ok "Sauvegarde de la base" "$f, il y a $age h, $n octets"
  fi
}

verif_sauvegarde_fichiers() {
  local m t n f age etat ancien
  etat=$(grep -s '^stockage=' "$LUMECAV_BACKUP_DIR/DERNIERE-SAUVEGARDE.txt" | tail -n 1 | cut -d= -f2-)
  case "$etat" in
    echec*) r alerte "Sauvegarde des fichiers en échec" "${etat#echec }"; return ;;
  esac
  m=$(plus_recent "$LUMECAV_BACKUP_DIR" '*-stockage.manifeste.gpg')
  if [ -z "$m" ]; then
    # Until the first run of the new nightly script, the old whole-volume archive counts.
    ancien=$(plus_recent "$LUMECAV_BACKUP_DIR" '*-storage.tar.gpg')
    if [ -n "$ancien" ] && [ "$(heures_depuis "${ancien%% *}")" -lt "$VEILLE_SAUVEGARDE_HEURES" ]; then
      r ok "Sauvegarde des fichiers" "ancien format : ${ancien##* } (le miroir commence à la prochaine nuit)"
    else
      r alerte "Aucune sauvegarde des fichiers" "aucun manifeste AAAA-MM-JJ-stockage.manifeste.gpg dans $LUMECAV_BACKUP_DIR"
    fi
    return
  fi
  read -r t n f <<< "$m"
  age=$(heures_depuis "$t")
  if [ "$age" -ge "$VEILLE_SAUVEGARDE_HEURES" ]; then
    r alerte "Sauvegarde des fichiers trop ancienne" "dernier manifeste : $f, il y a $age h"
  else
    r ok "Sauvegarde des fichiers" "$f, il y a $age h${etat:+ ($etat)}"
  fi
}

verif_sauvegarde_n8n() {
  [ -d "$LUMECAV_N8N_DIR" ] || { r ignore "n8n n'est pas installé"; return; }
  local a t n f age clair derniere
  derniere=$(grep -s 'n8n-backup:' /var/log/lumecav-n8n-backup.log | tail -n 1)
  case "$derniere" in
    *FAILED*|*"could not stop"*) r alerte "Sauvegarde n8n en échec" "${derniere#* n8n-backup: }"; return ;;
  esac
  a=$(plus_recent "$LUMECAV_BACKUP_DIR" 'n8n-*.tgz.gpg')
  clair=$(plus_recent "$LUMECAV_BACKUP_DIR" 'n8n-*.tgz')
  if [ -n "$clair" ] && { [ -z "$a" ] || [ "${clair%% *}" -gt "${a%% *}" ]; }; then
    r alerte "Sauvegarde n8n en clair" "${clair##* } : la clé publique manque"
    return
  fi
  [ -n "$a" ] || { r alerte "Aucune sauvegarde n8n" "aucun fichier n8n-AAAA-MM-JJ.tgz.gpg"; return; }
  read -r t n f <<< "$a"
  age=$(heures_depuis "$t")
  if [ "$age" -ge "$VEILLE_SAUVEGARDE_HEURES" ]; then
    r alerte "Sauvegarde n8n trop ancienne" "dernière : $f, il y a $age h"
  else
    r ok "Sauvegarde n8n" "$f, il y a $age h"
  fi
}

verif_conteneurs() {
  command -v docker >/dev/null || { r critique "Docker absent" "la commande docker est introuvable"; return; }
  local requis=$VEILLE_CONTENEURS nom etat politique sante pire=ok pb="" pause_n8n=0
  if [ -d "$LUMECAV_N8N_DIR" ]; then
    if n8n_en_sauvegarde; then pause_n8n=1; else requis="$requis n8n n8n-runners"; fi
  fi
  local liste="$TMP/conteneurs"
  # shellcheck disable=SC2046
  dk inspect -f '{{.Name}} {{.State.Status}} {{.HostConfig.RestartPolicy.Name}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}}' \
    $(dk ps -aq 2>/dev/null) 2>/dev/null | sed 's#^/##' > "$liste"
  [ -s "$liste" ] || { r critique "Docker ne répond pas" "docker ps ou docker inspect n'a rien rendu"; return; }
  for nom in $requis; do
    grep -q "^$nom " "$liste" || { pb="$pb$nom absent, "; pire=critique; }
  done
  while read -r nom etat politique sante; do
    [ "$pause_n8n" = 1 ] && case "$nom" in n8n|n8n-runners) continue ;; esac
    case " $requis " in
      *" $nom "*) ;;
      *) case "$politique" in always|unless-stopped) ;; *) continue ;; esac ;;
    esac
    if [ "$etat" != running ]; then
      pb="$pb$nom $etat, "
      case "$nom" in supabase-db|lumecav-caddy|supabase-envoy) pire=critique ;; *) [ "$pire" = critique ] || pire=alerte ;; esac
    elif [ "$sante" = unhealthy ]; then
      pb="$pb$nom unhealthy, "
      [ "$pire" = critique ] || pire=alerte
    fi
  done < "$liste"
  if [ "$pire" = ok ] && [ "$pause_n8n" = 1 ]; then
    r ok "Conteneurs" "$(wc -l < "$liste" | tr -d ' ') conteneurs, n8n arrêté pour sa sauvegarde nocturne, les autres en marche"
  elif [ "$pire" = ok ]; then
    r ok "Conteneurs" "$(wc -l < "$liste" | tr -d ' ') conteneurs, tous en marche"
  else
    r "$pire" "Conteneur arrêté ou malade" "${pb%, }"
  fi
}

verif_site() {
  local code code_auth cle hdr vers=()
  # Straight to Caddy on this box by default (no hairpin through the public IP); the
  # outside view is the dead-man ping's job.
  [ -n "$VEILLE_SITE_RESOLVE" ] && vers=(--resolve "$LUMECAV_HOST:443:$VEILLE_SITE_RESOLVE")
  code=$(curl -sS -o /dev/null -m 15 -w '%{http_code}' "${vers[@]}" "https://$LUMECAV_HOST/" 2>/dev/null) || true
  [ "$code" = 200 ] || { r critique "Site injoignable" "https://$LUMECAV_HOST/ répond HTTP ${code:-000}"; return; }
  cle=$(awk '/^ANON_KEY=/ { sub(/^ANON_KEY=/, ""); print; exit }' "$LUMECAV_ENV_FILE" 2>/dev/null | tr -d "\r\"'")
  if [ -z "$cle" ]; then
    r alerte "Connexion non vérifiée" "page d'accueil HTTP 200, mais ANON_KEY illisible dans $LUMECAV_ENV_FILE"
    return
  fi
  hdr="$TMP/entetes"
  ( umask 077; printf 'apikey: %s\n' "$cle" > "$hdr" )
  unset cle
  code_auth=$(curl -sS -o /dev/null -m 15 -w '%{http_code}' -H @"$hdr" "${vers[@]}" "https://$LUMECAV_HOST/auth/v1/health" 2>/dev/null) || true
  rm -f "$hdr"
  if [ "$code_auth" = 200 ]; then
    r ok "Site" "accueil et connexion (auth/v1/health) HTTP 200"
  else
    r critique "Connexion impossible" "auth/v1/health répond HTTP ${code_auth:-000} : personne ne peut se connecter"
  fi
}

verif_certificat() {
  local fin fin_s jours cible=${VEILLE_SITE_RESOLVE:-$LUMECAV_HOST}
  fin=$(echo | timeout 20 openssl s_client -connect "$cible:443" -servername "$LUMECAV_HOST" 2>/dev/null |
        openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
  [ -n "$fin" ] || { r alerte "Certificat illisible" "aucun certificat lu sur $cible:443 pour $LUMECAV_HOST"; return; }
  fin_s=$(date -d "$fin" +%s 2>/dev/null) || { r alerte "Certificat illisible" "date de fin incomprise : $fin"; return; }
  jours=$(( (fin_s - MAINTENANT) / 86400 ))
  if [ "$jours" -lt 3 ]; then
    r critique "Certificat HTTPS expire" "expire dans $jours jour(s) ; Caddy aurait dû le renouveler"
  elif [ "$jours" -lt "$VEILLE_CERT_JOURS" ]; then
    r alerte "Certificat HTTPS bientôt expiré" "expire dans $jours jours ; Caddy renouvelle à 30 jours, vérifier ses logs"
  else
    r ok "Certificat HTTPS" "valable encore $jours jours"
  fi
}

verif_taches_quotidiennes() {
  [ "$BASE" = 1 ] || { r alerte "Tâches quotidiennes non vérifiées" "la base ne répond pas"; return; }
  local s statut age
  s=$(psql_db -f - <<'SQL' 2>/dev/null
select case
  when not coalesce((select reel from app.horloge limit 1), false) then 'simule'
  when not exists (select 1 from cron.job where jobname = 'lumecav_jobs_quotidiens' and active) then 'absent'
  -- The last FINISHED run: at 04:00 the newest row is 'starting' or 'running', which is
  -- neither a failure nor a success yet.
  else coalesce((select d.status || '|' || extract(epoch from now() - coalesce(d.end_time, d.start_time))::bigint
                   from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                  where j.jobname = 'lumecav_jobs_quotidiens' and d.status in ('succeeded', 'failed')
                  order by d.start_time desc limit 1),
                case when exists (select 1 from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                                   where j.jobname = 'lumecav_jobs_quotidiens')
                     then 'en_cours' else 'jamais' end)
end;
SQL
  ) || { r alerte "Tâches quotidiennes non vérifiées" "lecture de cron.job impossible"; return; }
  case "$s" in
    simule) r ignore "horloge simulée : jour_suivant() lance les tâches" ;;
    en_cours) r ignore "première exécution de lumecav_jobs_quotidiens en cours" ;;
    absent) r alerte "Tâches quotidiennes absentes" "le job pg_cron lumecav_jobs_quotidiens (étapes 107, 108, 110) manque ou est inactif" ;;
    jamais) r alerte "Tâches quotidiennes jamais lancées" "aucune exécution de lumecav_jobs_quotidiens dans cron.job_run_details" ;;
    *'|'*)
      statut=${s%%|*}; age=$(( ${s##*|} / 3600 ))
      if [ "$statut" != succeeded ]; then
        r alerte "Tâches quotidiennes en échec" "dernière exécution : $statut, il y a $age h"
      elif [ "$age" -ge "$VEILLE_SAUVEGARDE_HEURES" ]; then
        r alerte "Tâches quotidiennes en retard" "dernière exécution réussie il y a $age h"
      else
        r ok "Tâches quotidiennes" "réussies il y a $age h"
      fi ;;
    *) r alerte "Tâches quotidiennes non vérifiées" "réponse inattendue" ;;
  esac
}

verif_lecture_ocr() {
  [ -d "$LUMECAV_N8N_DIR" ] || { r ignore "n8n n'est pas installé"; return; }
  n8n_en_sauvegarde && { r ignore "n8n arrêté pour sa sauvegarde nocturne"; return; }
  local code essai
  # Without the shared secret: the workflow must refuse (403). Nothing reaches Mistral.
  # No answer, or a gateway error, is asked once more after a pause: n8n restarting (its
  # backup, an import) is back within seconds and is no reason to alert.
  for essai in 1 2; do
    code=$(curl -sS -o /dev/null -m 10 -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
             --data '{}' "$VEILLE_N8N_URL" 2>/dev/null) || true
    case "$code" in ''|000|502|503) [ "$essai" = 1 ] && sleep "$VEILLE_N8N_REESSAI_S" ;; *) break ;; esac
  done
  case "$code" in
    401|403) r ok "Lecture des documents" "le webhook n8n est actif et exige son secret" ;;
    404) r alerte "Lecture des documents inactive" "le workflow LumecavLectureOC n'est pas publié (HTTP 404) : les lectures répondent en erreur" ;;
    200|2??) r critique "Lecture des documents sans secret" "le webhook répond HTTP $code sans le secret partagé" ;;
    ''|000) r alerte "n8n ne répond pas" "$VEILLE_N8N_URL injoignable" ;;
    *) r alerte "Lecture des documents en erreur" "le webhook répond HTTP $code" ;;
  esac
}

verif_deux_facteurs() {
  [ "$BASE" = 1 ] || { r alerte "Double authentification non vérifiée" "la base ne répond pas"; return; }
  local existe manque
  existe=$(psql_db -c "select count(*) from pg_proc where proname = 'mfa_obligatoire' and pronamespace = 'app'::regnamespace" 2>/dev/null)
  [ "${existe:-0}" -ge 1 ] 2>/dev/null || { r ignore "app.mfa_obligatoire absente : règle 2FA pas encore en base"; return; }
  manque=$(psql_db -f - <<'SQL' 2>/dev/null
select coalesce(string_agg(p.role::text, ', ' order by p.role::text), '')
  from public.profil p
 where app.mfa_obligatoire(p.role)
   and not exists (select 1 from auth.mfa_factors f where f.user_id = p.id and f.status = 'verified');
SQL
  ) || { r ignore "app.mfa_obligatoire(role) n'a pas pu être appelée"; return; }
  if [ -n "$manque" ]; then
    r alerte "Double authentification manquante" "compte(s) sans 2FA vérifiée alors qu'elle est obligatoire : $manque"
  else
    r ok "Double authentification" "chaque compte qui la doit a une 2FA vérifiée"
  fi
}

verif_exercice() {
  local e t n f age premiere
  e=$(plus_recent "$LUMECAV_BACKUP_DIR" 'exercice-[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9].txt')
  [ -n "$e" ] || { r alerte "Aucun exercice de restauration" "lancer /opt/lumecav/bin/lumecav-exercice.sh (automatique le dimanche à 05:15 UTC)"; return; }
  read -r t n f <<< "$e"
  age=$(( (MAINTENANT - t) / 86400 ))
  premiere=$(head -n 1 "$LUMECAV_BACKUP_DIR/$f" 2>/dev/null)
  case "$premiere" in
    *PASS*)
      if [ "$age" -ge "$VEILLE_EXERCICE_JOURS" ]; then
        r alerte "Exercice de restauration trop ancien" "dernier : $f, il y a $age jours"
      else
        r ok "Exercice de restauration" "$f : PASS"
      fi ;;
    *) r critique "Exercice de restauration en échec" "$f : $(sed -n '2p' "$LUMECAV_BACKUP_DIR/$f" 2>/dev/null | cut -c1-300)" ;;
  esac
}

verif_rapatriement() {
  local f age
  f="$LUMECAV_BACKUP_DIR/RAPATRIEMENT.txt"
  [ -f "$f" ] || { r alerte "Copie hors serveur jamais faite" "le portable n'a jamais rapatrié les sauvegardes (tâche LumecavBackupPull)"; return; }
  age=$(( (MAINTENANT - $(stat -c %Y "$f")) / 86400 ))
  if [ "$age" -ge "$VEILLE_RAPATRIEMENT_JOURS" ]; then
    r alerte "Copie hors serveur en retard" "dernier rapatriement sur le portable il y a $age jours (tâche LumecavBackupPull)"
  else
    r ok "Copie hors serveur" "rapatriée il y a $age jour(s)"
  fi
}

# The Slack drain (0730, docs/wave14/slack.md): the Journal's Slack line read from the tables
# (public.slack_etat needs a screen R session). Rows on a mapped channel still waiting after
# 15 minutes: with an error recorded (Slack refuses, token, bot not invited) or with none
# (nobody drains: n8n stopped, workflow unpublished). A failure retried and delivered within
# 15 minutes of queueing never alerts.
verif_slack() {
  [ "$BASE" = 1 ] || { r alerte "Envoi Slack non vérifié" "la base ne répond pas"; return; }
  local existe s
  # Probed in a query of its own: Postgres resolves every function, table and column of a
  # statement before it evaluates a CASE, so without 0730 one query would fail, not skip.
  existe=$(psql_db -c "select to_regprocedure('app.slack_actif()') is not null" 2>/dev/null) \
    || { r alerte "Envoi Slack non vérifié" "lecture du catalogue impossible"; return; }
  [ "$existe" = t ] || { r ignore "migration 0730 absente"; return; }
  s=$(psql_db -f - <<'SQL' 2>/dev/null
select case
  when not app.slack_actif() then 'eteint'
  else (select count(*) filter (where n.erreur is not null) || '|' || count(*) filter (where n.erreur is null)
          from public.notification n join app.slack_canal k on k.canal = n.canal
         where n.sent_at is null and n.abandonne_le is null
           and n.created_at < now() - interval '15 minutes')
end;
SQL
  ) || { r alerte "Envoi Slack non vérifié" "lecture de public.notification impossible"; return; }
  case "$s" in
    eteint) r ignore "Slack éteint (jamais activé, ou coupé à la main)" ;;
    '0|0') r ok "Envoi Slack" "rien n'attend depuis plus de 15 minutes" ;;
    *'|'*) r alerte "Envoi Slack bloqué" "${s%%|*} message(s) en erreur, ${s##*|} sans réponse, depuis plus de 15 minutes : voir la ligne Slack du Journal et les exécutions n8n" ;;
    *) r alerte "Envoi Slack non vérifié" "réponse inattendue" ;;
  esac
}

# The sales export (LU-13, workflow LumecavVentesExp, docs/wave14/woo.md). n8n keeps every
# failed execution and no successful one, so an error row in the last 25 minutes means the
# last two polls did not both pass. Read only, straight from n8n's SQLite file on the host.
# Not yet run against the VPS's n8n: a volume or column name that differs there shows as
# "base n8n illisible", never as a silent ok.
verif_ventes_export() {
  [ -d "$LUMECAV_N8N_DIR" ] || { r ignore "n8n n'est pas installé"; return; }
  command -v python3 >/dev/null || { r ignore "python3 absent : base n8n non lue"; return; }
  local vol base n
  vol=$(dk volume inspect n8n_n8n_data -f '{{.Mountpoint}}' 2>/dev/null) || { r ignore "volume n8n_n8n_data absent"; return; }
  base="$vol/database.sqlite"
  [ -r "$base" ] || { r ignore "base n8n introuvable"; return; }
  n=$(python3 - "$base" <<'PY' 2>/dev/null
import sqlite3, sys
c = sqlite3.connect('file:' + sys.argv[1] + '?mode=ro', uri=True)
print(c.execute("select count(*) from execution_entity where workflowId = 'LumecavVentesExp' "
                "and status in ('error', 'crashed') and startedAt > datetime('now', '-25 minutes')").fetchone()[0])
PY
  ) || { r alerte "Export des ventes non vérifié" "base n8n illisible"; return; }
  case "$n" in ''|*[!0-9]*) r alerte "Export des ventes non vérifié" "réponse inattendue"; return ;; esac
  if [ "$n" -gt 0 ]; then
    r alerte "Export des ventes en échec" "LumecavVentesExp a échoué $n fois en 25 minutes : voir ses exécutions dans n8n"
  else
    r ok "Export des ventes" "aucun échec récent"
  fi
}

# -------------------------------------------------------------------------- run

BASE=0
if command -v docker >/dev/null && [ "$(psql_db -c 'select 1' 2>/dev/null)" = 1 ]; then BASE=1; fi

ETAT_FICHIER="$VEILLE_ETAT_DIR/etat"
declare -A AVANT=() DEPUIS=()
if [ -r "$ETAT_FICHIER" ]; then
  while IFS=$'\t' read -r c e d; do
    [ -n "$c" ] || continue
    AVANT[$c]=$e; DEPUIS[$c]=$d
  done < "$ETAT_FICHIER"
fi

declare -A ETAT=() TITRE=() DETAIL=()
ORDRE=""
SIGNAL=0
for c in $CHOIX; do
  # A subshell per check: a crash, an exit or an unset variable stays in it.
  res=$(verif_"$c" 2>/dev/null | tail -n 1)
  e=${res%%|*}
  case "$e" in
    ok|alerte|critique) ;;
    ignore) [ "$VERBEUX" = 1 ] && printf 'ignoré    %-20s %s\n' "$c" "$(printf '%s' "$res" | cut -d'|' -f2)"; continue ;;
    *) res="alerte|Vérification en erreur|la vérification $c n'a pas abouti"; e=alerte ;;
  esac
  reste=${res#*|}
  ETAT[$c]=$e; TITRE[$c]=${reste%%|*}; DETAIL[$c]=${reste#*|}
  ORDRE="$ORDRE $c"
  [ "$e" = ok ] || SIGNAL=2
  [ "$VERBEUX" = 1 ] && printf '%-9s %-20s %s : %s\n' "$e" "$c" "${TITRE[$c]}" "${DETAIL[$c]}"
done

# Transitions: syslog and Slack. A first report counts only when it is not ok.
MESSAGES=""
for c in $ORDRE; do
  e=${ETAT[$c]}; a=${AVANT[$c]:-}
  if [ "$e" != "$a" ] && { [ -n "$a" ] || [ "$e" != ok ]; }; then
    if [ "$e" = ok ]; then ligne="RETOUR A LA NORMALE $c : ${TITRE[$c]} (${DETAIL[$c]})"
    else ligne="$(printf '%s' "$e" | tr '[:lower:]' '[:upper:]') $c : ${TITRE[$c]} (${DETAIL[$c]})"; fi
    command -v logger >/dev/null && logger -p "user.$([ "$e" = ok ] && echo notice || echo warning)" -t lumecav-veille "$ligne"
    MESSAGES="$MESSAGES$ligne"$'\n'
    DEPUIS[$c]=$MAINTENANT
  fi
  AVANT[$c]=$e
  [ -n "${DEPUIS[$c]:-}" ] || DEPUIS[$c]=$MAINTENANT
done

if [ -n "$MESSAGES" ] && [ -n "$VEILLE_SLACK_WEBHOOK" ]; then
  corps="$TMP/slack.json"
  printf '{"text":"%s"}' "$(json_texte "[LUMECAV $LUMECAV_HOST] veille du serveur"$'\n'"${MESSAGES%$'\n'}")" > "$corps"
  curl_secret "$VEILLE_SLACK_WEBHOOK" -X POST -H 'Content-Type: application/json' --data-binary @"$corps" ||
    { command -v logger >/dev/null && logger -p user.warning -t lumecav-veille "Slack webhook injoignable"; }
fi

# State file (all checks ever seen, the ones not run this time kept as they were).
if [ -d "$VEILLE_ETAT_DIR" ]; then
  {
    for c in "${!AVANT[@]}"; do printf '%s\t%s\t%s\n' "$c" "${AVANT[$c]}" "${DEPUIS[$c]:-$MAINTENANT}"; done | sort
  } > "$ETAT_FICHIER.tmp" && mv -f "$ETAT_FICHIER.tmp" "$ETAT_FICHIER"
fi

# Readable summary next to the backups (the laptop pulls it). No secret in it.
if [ -d "$LUMECAV_BACKUP_DIR" ] && [ "$CHOIX" = "$TOUTES" ]; then
  {
    echo "Veille LUMECAV ($LUMECAV_HOST), passage du $(date -u -d "@$MAINTENANT" '+%Y-%m-%d %H:%M UTC')"
    for c in $ORDRE; do printf '%-9s %-20s %s : %s\n' "${ETAT[$c]}" "$c" "${TITRE[$c]}" "${DETAIL[$c]}"; done
  } > "$LUMECAV_BACKUP_DIR/ETAT-VEILLE.txt.tmp" && mv -f "$LUMECAV_BACKUP_DIR/ETAT-VEILLE.txt.tmp" "$LUMECAV_BACKUP_DIR/ETAT-VEILLE.txt"
fi

# The CRM banner, through the only writer (0741). Values go as psql variables on stdin.
if [ "$BASE" = 1 ]; then
  ecrit=0
  for c in $ORDRE; do
    if printf "select app.veille_noter(:'cle', :'etat', :'titre', :'detail');\n" |
         psql_db -v cle="$c" -v etat="${ETAT[$c]}" -v titre="${TITRE[$c]}" -v detail="${DETAIL[$c]}" >/dev/null 2>&1; then
      ecrit=$((ecrit + 1))
    fi
  done
  [ "$VERBEUX" = 1 ] && echo "base : $ecrit vérification(s) enregistrée(s) pour le bandeau Admin"
elif [ "$VERBEUX" = 1 ]; then
  echo "base : injoignable, rien enregistré pour le bandeau Admin"
fi

# Dead-man ping: only an outside service notices when this box stops altogether.
if [ -n "$VEILLE_PING_URL" ] && [ "$CHOIX" = "$TOUTES" ]; then
  if [ "$SIGNAL" = 0 ]; then curl_secret "$VEILLE_PING_URL" || true
  else curl_secret "${VEILLE_PING_URL%/}/fail" || true; fi
fi

exit "$SIGNAL"
