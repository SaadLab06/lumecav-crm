#!/usr/bin/env bash
# Runs ON THE VPS as root, after a deploy that applied migration 0730:
#   ssh root@72.62.233.218 'bash /opt/lumecav/release/deploy/slack-install.sh'
#
# Wires the n8n half of the Slack drain (docs/wave14/slack.md, docs/gaps.md P0-1). Sends
# nothing: the drain stays off until `select app.slack_activer(...)`, printed at the end.
# Idempotent: every run re-signs the token and re-imports the credentials and the workflow.
#
#   1. Signs a JWT for the role lumecav_notif with the stack's JWT_SECRET and stores it,
#      with the anon key the gateway wants as `apikey`, in the n8n credential
#      lumecav-notif-api (id LumecavNotifApi1, the id the workflow names). No secret is
#      printed or put on a command line: python reads the .env itself, values travel through
#      pipes and environment variables, and the container deletes its copy once imported.
#   2. Bot token: when /opt/lumecav/n8n/slack-bot.token exists (one line, xoxb-...),
#      imports it as the n8n credential slack-bot (id LumecavSlackBot1), then deletes the
#      file. Put it there without it reaching a command line or the shell history:
#        ssh -t root@72.62.233.218 'umask 077; read -rsp "Jeton du bot Slack : " t; echo;
#                                  printf %s "$t" > /opt/lumecav/n8n/slack-bot.token'
#   3. Finds the API gateway container (the one publishing 127.0.0.1:8000: Envoy on this
#      box, so not the `kong` name the workflow file carries), checks from inside n8n that
#      the anon key is refused and the new token accepted by public.notif_marquer (a call on
#      an unknown id, which writes nothing), imports the workflow with that address,
#      publishes it and restarts n8n. Publishing is harmless while Slack is off:
#      public.notif_reserver returns nothing and successful runs are not stored.
#   4. Prints the SQL that maps the channels and people and switches Slack on.
#
# Revoking the n8n token without rotating JWT_SECRET: revoke EXECUTE on the two drain
# functions from lumecav_notif (docs/wave14/slack.md). Kill switch for the messages
# themselves: `update app.slack_reglage set actif = false;`.
set -euo pipefail

ROOT=/opt/lumecav
SB=$ROOT/supabase
N8N=$ROOT/n8n
WF=$ROOT/release/deploy/n8n/workflows/slack-envoi.json
JETON_SLACK=$N8N/slack-bot.token
WF_ID=LumecavSlackEnvo
ID_INCONNU=00000000-0000-4000-8000-000000000000

log() { printf '\n== %s\n' "$*"; }
die() { printf '\nERREUR : %s\n' "$*" >&2; exit 1; }
psqlx() { docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 "$@"; }
# The n8n CLI, as the container's own user (it owns ~/.n8n).
n8nx() { docker exec -u node n8n n8n "$@"; }
# Writes stdin to a file inside the n8n container that only its node user can read.
dans_n8n() { docker exec -i -u node n8n sh -c "umask 077 && cat > $1"; }

[ "$(id -u)" = 0 ] || die "à lancer en root sur le VPS"
[ -r "$SB/.env" ] || die "$SB/.env introuvable (le CRM est-il installé ?)"
[ -r "$WF" ] || die "$WF introuvable : lancer d'abord bash deploy/deploy.sh depuis le portable"
docker inspect n8n >/dev/null 2>&1 || die "conteneur n8n absent : lancer d'abord deploy/n8n-install.sh"
command -v python3 >/dev/null || { apt-get update -qq && apt-get install -y -qq python3-minimal; }

log "Migration 0730"
ok=$(psqlx -tAc "select to_regprocedure('public.notif_marquer(uuid,boolean,text,text,text)') is not null
                   and exists (select 1 from pg_roles where rolname = 'lumecav_notif' and not rolcanlogin)")
[ "$ok" = t ] || die "migration 0730 non appliquée : lancer d'abord bash deploy/deploy.sh"

# ------------------------------------------------------------------ 1. token
log "Jeton du rôle lumecav_notif (jamais affiché)"
# Line 1: the anon key. Line 2: the new token. Same claims and lifetime as the stack's own
# keys (remote-install.sh jwt()); no sub, the role owns no data and app.role() is NULL for it.
{ read -r ANON; read -r JETON; } < <(python3 - "$SB/.env" <<'PY'
import base64, hashlib, hmac, json, re, sys, time

env = {}
with open(sys.argv[1], encoding="utf-8") as f:
    for ligne in f:
        m = re.match(r"^([A-Z0-9_]+)=(.*)$", ligne.rstrip("\r\n"))
        if m:
            env[m.group(1)] = m.group(2).strip().strip("'\"")
secret, anon = env.get("JWT_SECRET", ""), env.get("ANON_KEY", "")
if len(secret) < 32 or anon.count(".") != 2:
    sys.exit("JWT_SECRET ou ANON_KEY manquant dans .env")

def b64url(octets):
    return base64.urlsafe_b64encode(octets).rstrip(b"=").decode()

maintenant = int(time.time())
entete = b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
charge = b64url(json.dumps({"role": "lumecav_notif", "iss": "supabase", "iat": maintenant,
                            "exp": maintenant + 10 * 365 * 24 * 3600}, separators=(",", ":")).encode())
signature = b64url(hmac.new(secret.encode(), f"{entete}.{charge}".encode(), hashlib.sha256).digest())
print(anon)
print(f"{entete}.{charge}.{signature}")
PY
)
[ -n "${ANON:-}" ] && [ -n "${JETON:-}" ] || die "signature du jeton impossible (voir le message python ci-dessus)"
export ANON JETON

# ------------------------------------------------------------------ 2. gateway
log "Passerelle API sur le réseau supabase_default"
gw=${SLACK_PASSERELLE:-}
if [ -z "$gw" ]; then
  nom=$(docker ps --format '{{.Names}} {{.Ports}}' | awk '/127\.0\.0\.1:8000->8000\/tcp/ {print $1; exit}')
  [ -n "$nom" ] || die "aucun conteneur ne publie 127.0.0.1:8000 ; donner l'adresse avec SLACK_PASSERELLE=http://<conteneur>:8000"
  docker inspect -f '{{json .NetworkSettings.Networks}}' "$nom" | grep -q '"supabase_default"' ||
    die "$nom n'est pas sur le réseau supabase_default"
  gw="http://$nom:8000"
fi
case "$gw" in http://*) ;; *) die "SLACK_PASSERELLE doit commencer par http://" ;; esac
echo "   $gw"

log "Vérification depuis le conteneur n8n"
# The Bearer value comes from the environment (docker exec -e NAME copies it from this
# shell), never from a command line. `inconnu` = reached the function, which wrote nothing.
appel() { # $1 = name of the variable holding the Bearer value
  LUMECAV_GW="$gw" LUMECAV_BEARER="${!1}" docker exec -e ANON -e LUMECAV_GW -e LUMECAV_BEARER -u node n8n node -e '
    fetch(process.env.LUMECAV_GW + "/rest/v1/rpc/notif_marquer", {
      method: "POST",
      headers: { apikey: process.env.ANON, Authorization: "Bearer " + process.env.LUMECAV_BEARER,
                 "Content-Type": "application/json" },
      body: JSON.stringify({ p_id: "'"$ID_INCONNU"'", p_ok: false }),
    }).then(async (r) => console.log(r.status + " " + (await r.text()).slice(0, 200)),
            (e) => console.log("000 " + String(e && e.cause ? e.cause.code || e.cause : e)));
  ' 2>&1 || true
}
r=$(appel ANON)
case "$r" in
  401*42501*|403*42501*) echo "   clé anon : refusée (attendu)" ;;
  *) die "la clé anon devrait être refusée par notif_marquer, réponse : $r" ;;
esac
r=$(appel JETON)
case "$r" in
  '200 "inconnu"') echo "   jeton lumecav_notif : accepté (attendu)" ;;
  *) die "le jeton lumecav_notif n'atteint pas notif_marquer, réponse : $r" ;;
esac

# ------------------------------------------------------------------ 3. credentials
# Whatever happens from here (set -e stops at the first failing step), no secret stays
# behind: the container's temporary copies go, and so does the bot token file once this run
# has started reading it (it is then redeposited, see the header, before running again).
JETON_LU=0
nettoyer() {
  local rc=$?
  docker exec -u node n8n rm -f /tmp/lumecav-notif-cred.json /tmp/lumecav-slack-cred.json \
    /tmp/lumecav-slack-envoi.json >/dev/null 2>&1 || true
  if [ "$JETON_LU" = 1 ] && [ -e "$JETON_SLACK" ]; then
    shred -u "$JETON_SLACK" 2>/dev/null || rm -f "$JETON_SLACK"
    [ "$rc" = 0 ] || printf '\nLe fichier du jeton Slack a été effacé : le redéposer avant de relancer.\n' >&2
  fi
}
trap nettoyer EXIT

log "Credential lumecav-notif-api"
# n8n's Custom Auth credential: a JSON string merged into every request. The plain `data`
# object is encrypted with N8N_ENCRYPTION_KEY on import.
python3 - <<'PY' | dans_n8n /tmp/lumecav-notif-cred.json
import json, os
entetes = {"headers": {"apikey": os.environ["ANON"], "Authorization": "Bearer " + os.environ["JETON"]}}
print(json.dumps([{"id": "LumecavNotifApi1", "name": "lumecav-notif-api", "type": "httpCustomAuth",
                   "data": {"json": json.dumps(entetes)}}]))
PY
n8nx import:credentials --input=/tmp/lumecav-notif-cred.json >/dev/null
docker exec -u node n8n rm -f /tmp/lumecav-notif-cred.json
unset JETON

if [ -s "$JETON_SLACK" ]; then
  log "Credential slack-bot (depuis $JETON_SLACK, supprimé ensuite)"
  JETON_LU=1
  python3 - "$JETON_SLACK" <<'PY' | dans_n8n /tmp/lumecav-slack-cred.json
import json, re, sys
jeton = open(sys.argv[1], encoding="utf-8").read().strip()
if not re.fullmatch(r"xoxb-[A-Za-z0-9-]+", jeton):
    sys.exit("slack-bot.token : un jeton de bot commence par xoxb-")
print(json.dumps([{"id": "LumecavSlackBot1", "name": "slack-bot", "type": "slackApi",
                   "data": {"accessToken": jeton}}]))
PY
  n8nx import:credentials --input=/tmp/lumecav-slack-cred.json >/dev/null
  docker exec -u node n8n rm -f /tmp/lumecav-slack-cred.json
  shred -u "$JETON_SLACK" 2>/dev/null || rm -f "$JETON_SLACK"
fi
# Exported encrypted to /dev/null: only the exit status matters.
if n8nx export:credentials --id=LumecavSlackBot1 --output=/dev/null >/dev/null 2>&1; then
  bot=present
else
  bot=absent
fi

# ------------------------------------------------------------------ 4. workflow
log "Import du workflow $WF_ID"
sed "s#http://kong:8000#$gw#g" "$WF" | dans_n8n /tmp/lumecav-slack-envoi.json
n8nx import:workflow --input=/tmp/lumecav-slack-envoi.json >/dev/null
docker exec -u node n8n rm -f /tmp/lumecav-slack-envoi.json

if [ "$bot" = present ]; then
  log "Publication du workflow et redémarrage de n8n"
  n8nx publish:workflow --id="$WF_ID" >/dev/null
  docker restart n8n >/dev/null
  echo "   Dans l'éditeur n8n (tunnel SSH), les exécutions en erreur de « $WF_ID » s'affichent ;"
  echo "   tant que Slack est éteint, Réserver renvoie [] et rien d'autre ne se passe."
else
  log "Workflow importé mais PAS publié : pas encore de jeton de bot Slack"
  echo "   Déposer le jeton (voir l'en-tête de ce script) puis relancer ce script."
fi
# Both paths: switching on the CRM's Slack must not look like it covers server alerts
# (docs/wave14/ops.md).
echo "   Alertes du serveur : elles ne passent pas par ce bot. Pour les recevoir dans Slack, créer un webhook entrant pour le canal choisi et le mettre dans VEILLE_SLACK_WEBHOOK (/etc/lumecav/veille.env)."

# ------------------------------------------------------------------ 5. what is left
cat <<'TXT'

== Reste à faire, à la main, dans psql (docker exec -it supabase-db psql -U postgres)

-- 1. Essai à blanc, AVANT les vrais canaux : un canal Slack de test (bot invité), un seul
--    message. La mise en service abandonne l'arriéré (défaut choisi pour la vague 14) et
--    renvoie son nombre ; ce qui arrive ensuite sur les quatre canaux attend leur ajout.
insert into app.slack_canal (canal, channel_id) values ('#essai', 'C...');
select app.slack_activer('https://72-62-233-218.sslip.io');
insert into public.notification (col, canal, titre, lignes)
values ('0', '#essai', 'Essai Slack', array['Message de test du CRM, à ignorer']);
-- Une à deux minutes plus tard : sent_at et slack_ts remplis, tentatives = 1, erreur vide,
-- et UN SEUL message dans le canal de test. Sinon, couper (plus bas) et regarder n8n.
select sent_at, slack_ts, tentatives, erreur from public.notification where canal = '#essai';
delete from app.slack_canal where canal = '#essai';

-- 2. Les quatre canaux (identifiant Slack du canal : clic droit sur le canal, Copier le lien,
-- la fin de l'adresse, C...). Inviter le bot dans chacun (/invite @nom-du-bot).
insert into app.slack_canal (canal, channel_id) values
  ('#achats', 'C...'), ('#reception', 'C...'), ('#produits', 'C...'), ('#stock', 'C...')
on conflict (canal) do update set channel_id = excluded.channel_id;

-- 3. Les mentions : <@U...> pour une personne (profil Slack, Copier l'ID de membre),
-- <!subteam^S...> pour un groupe. Une mention absente reste en texte simple.
insert into app.slack_membre (mention, slack) values
  ('@Lukasz', '<@U...>'), ('@Karol', '<@U...>'), ('@Gauthier', '<@U...>'), ('@LUMECAV', '<@U...>')
on conflict (mention) do update set slack = excluded.slack;

-- Coupure d'urgence, puis reprise : la reprise envoie ce qui a attendu entre-temps et
-- n'abandonne rien (slack_activer après une coupure fait la même chose et renvoie 0) :
--   update app.slack_reglage set actif = false;
--   update app.slack_reglage set actif = true;

Puis : le Journal (Lukasz ou Admin) affiche l'état de l'envoi en haut de l'écran.
Mettre le workflow en pause pendant deploy/nettoyage-test.sh --executer.
TXT
