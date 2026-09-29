# Wave 14, lane slack: the Slack drain, history retention, Mon poste refresh

Gaps: **P0-1** (no notification ever leaves the CRM), **P3-5** (`notification` and `action_log`
grow forever), **P1-4** (Mon poste never refreshes by itself). Cluster `notif` of
`docs/wave14/scout.json`.

This run resumed an interrupted one. What the first run left in the working tree (0730, 0731,
the n8n workflow, the hook, the Journal line, four test files) was read, kept where right,
and finished: the VPS installer, the pgTAP file, a "nobody is draining" state for the status
line, static guards tying the installer to the workflow, a full mutation pass, and this report.
Both migrations are applied to the local stack in their final form.

## Defaults applied (reversible)

| Default (owner, wave 14) | Where | How to reverse |
|---|---|---|
| Slack backlog queued before the first activation is skipped, not flooded | `app.slack_activer()` (first call only) marks every unsent row `abandonne_le = now()`, `erreur = 'antérieur à la mise en service Slack'` | Switching on by hand instead (`insert into app.slack_reglage (actif, url_crm, active_le) values (true, '<url>', now())`) sends the backlog too |
| Slack rows sent or given up (including the backlog skipped at activation) kept 90 days, then deleted | `app.purger_historique(p_jours_notif => 90)` | Change the argument in the `lumecav_purge_historique` cron command |
| Retour undo history (`action_log`) kept 6 months | `app.purger_historique(p_jours_action => 180)` | Same |
| The Journal (`public.journal`) is never pruned | the purge never deletes from `journal` or `tache` (pinned by pgTAP and vitest) | n/a |

Also chosen here, where Lukasz has not decided: switched **off** until activated on the VPS; an
unmapped mention stays plain text; an unmapped channel waits a day (never guessed), then its
rows are given up; every message carries an "Ouvrir CMD-..." link (a #produits message of a
product: "Ouvrir la fiche") only once `url_crm` is set.

## P0-1: the Slack drain (built, switched off)

Every business RPC already queues its message in `public.notification` inside its own
transaction. Nothing delivered them. Now:

```
n8n, every minute (deploy/n8n/workflows/slack-envoi.json, shipped inactive):
  Chaque minute -> Réserver (POST /rest/v1/rpc/notif_reserver, up to 20 rows)
                -> À envoyer ? (skips the empty answer)
                -> Slack chat.postMessage (bot token credential, 1 message / 1.1 s)
                -> Marquer (POST /rest/v1/rpc/notif_marquer with Slack's own `ok`)
```

**Deviation from the scout plan, on purpose.** The plan had n8n log into Postgres directly as a
LOGIN role. I checked on the local stack what such a role inherits from PUBLIC outside our
schemas: `has_table_privilege('lumecav_notif', 'net.http_request_queue', 'INSERT')` is **true**
(arbitrary outbound HTTP from inside the database through pg_net), plus most `net` and
`pgsodium` functions, and postgres cannot revoke those platform grants. So `lumecav_notif` is
**NOLOGIN**, `authenticator` is a member of it, and n8n calls the two RPCs through the API
gateway with a JWT whose only claim is `role: lumecav_notif`. Through PostgREST it reaches only
exposed functions it may execute, and it may execute exactly two. The 0736 lane (`webhook_ventes`)
uses the same pattern. Both RPCs live in `public` (PostgREST does not expose `app`).

**Reserve** (`public.notif_reserver(p_max default 20)`, security definer):
returns nothing while `app.slack_reglage` has no row or `actif` is false. Otherwise the oldest
pending rows (`sent_at` and `abandonne_le` null) on a **mapped** channel, `for update skip
locked`, each leased 5 minutes (`reserve_jusqu_a`) with `tentatives + 1`, rendered as Slack
mrkdwn. A row whose previous reservation got **no answer at all** (`erreur` still null) gets a
longer lease, 10 then 20 minutes, and is given up after 3 such reservations (`aucune réponse
après 3 essais`); any row is given up after 8 reservations without success. While Slack is on,
a row on a channel with no `app.slack_canal` row waits a day, then is given up with `erreur =
'canal Slack non configuré'` (it then counts in `abandonnes_7j` and the purge reclaims it).

**Rendering** (`app.slack_texte`): mapped mentions first (`<@U...>` or `<!subteam^S...>` from
`app.slack_membre`, unmapped stay as `@Nom`), then `*Titre*`, then each line, then
`<url_crm/parcours/CMD-xxx|Ouvrir CMD-xxx>` when both `url_crm` and an order or parcel id exist.
A #produits row of a line links to that line's product sheet instead,
`<url_crm/produits?ligne=<uuid>|Ouvrir la fiche>` (screen K; spec step 63 "Fiche produit :
[lien]", step 90 "avec le lien de la fiche"). `& < >` in data are escaped, so a supplier name
can never inject a mention or a link.

**Field 44, the product thread** (spec line 199, step 63, line 1200): the oldest pending
`#produits` row of a line with no thread yet is the only one of that line returned
(`racine = true`); the others wait one run. When Slack accepts the root, `notif_marquer` stores
`(ligne_id, channel, ts)` in `app.slack_fil`; later rows of that line go out with `thread_ts`
and without the redundant "Thread #produits · Nom" title. A root that was itself a "Thread ..."
row becomes `*Nom*`. A reply is posted to the channel recorded with its thread root in
`slack_fil`, not to the current `#produits` mapping, so remapping `#produits` never sends a
reply with a `thread_ts` the new channel does not have. `slack_fil` has no foreign key (the
test-data cleanup refuses to delete a line a kept row references).

**Mark** (`public.notif_marquer(id, ok, ts, channel, erreur)`): `ok` must be Slack's own field
(Slack answers HTTP 200 with `ok:false` on errors; the workflow test proves `'true'` as text
counts as a failure). Success stamps `sent_at`, `slack_ts`, `driver = 'slack'`. Failure keeps
the error and backs off 2, 4, 8, 16, 32, then 60 minutes, and gives up at the 8th try (about
three hours of outage). `ratelimited` and setup errors (`invalid_auth`, `not_in_channel`,
`channel_not_found`, `missing_scope` and the like) do not count as a try: nothing is abandoned
while the Slack setup is wrong, and the Journal line shows it in orange. Answers `envoyé`,
`réessai`, `abandonné`, `déjà envoyé` or `inconnu` for the n8n log.

**Going live** (`app.slack_activer(url_crm)`, postgres only): refuses while no channel is
mapped, sets the switch, skips the backlog (default above), returns how many were skipped.
Kill switch: `update app.slack_reglage set actif = false;`. Back to true, or `slack_activer`
again (it sees `active_le` already set), resumes and sends what queued meanwhile: nothing is
skipped after the first activation, and it returns 0.

**Status line on the Journal (screen R)**: `public.slack_etat()` (guard
`coalesce(app.peut_voir('R'), false)`, fails closed per P1-13) returns `actif, active_le,
canaux, en_attente, en_erreur, sans_canal, en_retard, abandonnes_7j, dernier_envoi`.
`src/hooks/slack.ts` turns it into one line (`ligneEtatSlack`), mounted only past the R gate:

- grey: `Slack pas encore branché : 12 messages en attente, rien n'est envoyé.` (never activated)
- orange: `Slack coupé : 4 messages en attente, rien n'est envoyé.` (kill switch on)
- green: `Slack actif, dernier envoi à 11:05.` (Paris time, date when not today)
- orange: `Slack : 3 messages en erreur, 1 message sans canal Slack configuré, ...`
- orange: `État de l'envoi Slack indisponible.` (`slack_etat()` failed; never a stale green)

Added in this run: **`en_retard`**, rows waiting more than 15 minutes on a mapped channel with no
error. Without it, a stopped n8n, an unpublished workflow or a token the gateway refuses would
leave the line green while nothing leaves ("never a fake green"). It now reads
`Slack : 5 messages en attente depuis plus de 15 minutes (l'envoi semble arrêté).`

**Client seam**: `src/adapters/notifications.ts` keeps the `Notification` type, `LogDriver`,
`notificationDriver` and `notifications` (export shape unchanged for `src/adapters/index.ts`),
drops the LogDriver's zero-row `sent_at` update, and its header says delivery is server side.
A guard asserts no file in `src/` touches `from('notification')` or an `rpc('notif_...')`.
`VITE_SLACK_DRIVER=log` in `deploy/deploy.sh` is now inert and left alone.

**Installer** (`deploy/slack-install.sh`, new, run on the VPS as root, idempotent, sends
nothing): signs the `lumecav_notif` JWT with the stack's `JWT_SECRET` in python (read from the
.env, never on a command line or printed); finds the gateway container publishing
`127.0.0.1:8000` on `supabase_default` (Envoy on this box, `supabase-envoy`, so the
`http://kong:8000` in the workflow file is rewritten at import); from inside the n8n container
checks that the anon key is **refused** (401/403 with 42501) and the new token **accepted**
(`200 "inconnu"` on an unknown id, which writes nothing); imports credential
`lumecav-notif-api` (Custom Auth: `apikey` + `Authorization`), and `slack-bot` from
`/opt/lumecav/n8n/slack-bot.token` when present (then shreds it); imports the workflow and
publishes it only once the bot credential exists; prints the dry run, channel, member and
activation SQL. An EXIT trap, set before the first secret file is written, removes the
container's temporary credential and workflow files and shreds the bot token file (once this
run has started reading it) whatever step fails. Its signer and both checks were run against
the local gateway: token accepted, anon refused.

**Deploy safety**: 0730 opens with `set local lock_timeout = '5s'`. Its `ALTER TABLE
notification` needs an exclusive lock on the outbox every business RPC writes to; behind a
running pg_dump it would otherwise wait, and every CRM write queueing a message with it. The
VPS applies each migration file in its own `psql --single-transaction` (remote-install.sh), so
a timeout rolls the file back whole and the deploy is simply re-run.

## P3-5: retention, its own weekly job

`app.purger_historique(p_jours_notif default 90, p_jours_action default 180)`, security definer
owned by postgres (both tables FORCE RLS with no delete policy):

- deletes `notification` rows **sent** or **abandoned** more than 90 days ago; a pending row
  never, however old;
- deletes `action_log` rows older than 6 months; for that person Retour then says
  `Rien à annuler` (its readers only take the newest rows);
- never touches `journal` or `tache`;
- refuses a retention under 7 days (a mistyped argument cannot empty the history);
- when it deleted something, one Journal row `Automatique | Historique technique | Purge |
  <n> messages Slack, <m> actions Retour`, with no order, parcel or line, so no Retour refusal
  ever keys on it.

Scheduled as its **own** pg_cron job `lumecav_purge_historique`, `30 4 * * 0` (Sunday 04:30
UTC, after the 03:30 backup and the 04:00 daily jobs), in the same guarded block as 0720 so a
stack without pg_cron still resets. `app.jobs_quotidiens` (flow lane) is not touched.

## P1-4: Mon poste refreshes itself

`src/hooks/transverse.ts`: `RAFRAICHIR_TACHES_MS = 30_000`; `useTaches` and `useCompteursTaches`
get `refetchInterval: RAFRAICHIR_TACHES_MS` and `refetchOnWindowFocus: 'always'` (ignores the
global 30 s staleTime, so coming back to the tab shows new tasks at once). TanStack v5 stops the
interval in a hidden tab. Both share `CLE_TACHES`, so the cards and the Nav badge move together.
`useParcoursListe` gets `refetchOnWindowFocus: 'always'` only (it goes through the parcours
edge function, so no interval). `src/lib/queryClient.ts` unchanged. No Realtime (a publication,
RLS evaluation inside the realtime service and a websocket to keep healthy, for no visible gain
at six users): PLAN.md R9 should say so (snippet below).

## Files

| File | State |
|---|---|
| `supabase/migrations/0730_slack_envoi.sql` | new |
| `supabase/migrations/0731_retention_historique.sql` | new |
| `supabase/tests/07_slack_test.sql` | new, 94 assertions |
| `deploy/n8n/workflows/slack-envoi.json` | new, `active: false` |
| `deploy/slack-install.sh` | new |
| `src/hooks/slack.ts` | new |
| `src/screens/transverse/Journal.tsx` | status line |
| `src/adapters/notifications.ts` | seam cleaned, exports unchanged |
| `src/hooks/transverse.ts` | polling options on three hooks |
| `tests/slack-envoi.test.ts` | new, 36 tests |
| `tests/n8n-slack-workflow.test.ts` | new, 14 tests |
| `tests/retention.test.ts` | new, 9 tests |
| `tests/mon-poste-rafraichi.test.ts` | new, 9 tests |

## Migrations and database objects

**0730_slack_envoi.sql** (re-appliable: `if not exists`, `create or replace`, role only when
missing; `set local lock_timeout = '5s'` for its own transaction):

- `public.notification`: **altered**, new columns `tentatives smallint not null default 0`,
  `reserve_jusqu_a timestamptz`, `slack_ts text`, `abandonne_le timestamptz`; partial index
  `notification_a_envoyer (created_at, id) where sent_at is null and abandonne_le is null`.
- tables `app.slack_reglage` (singleton switch, no row = off), `app.slack_canal`,
  `app.slack_membre`, `app.slack_fil`; all privileges revoked from public, anon, authenticated.
- role `lumecav_notif` NOLOGIN NOINHERIT, `statement_timeout = 30s`, granted to `authenticator`.
- functions: `app.slack_echapper(text)`, `app.slack_actif()`,
  `app.slack_texte(public.notification, boolean)`, `public.notif_reserver(integer)`,
  `public.notif_marquer(uuid, boolean, text, text, text)`, `app.slack_activer(text)`,
  `public.slack_etat()`. All pin `search_path`.
- `notify pgrst, 'reload schema'`.

**0731_retention_historique.sql**: function `app.purger_historique(integer, integer)`; cron job
`lumecav_purge_historique`.

**Redefined existing objects: none.** No existing function or view was replaced; the only
existing object changed is the `public.notification` table (columns and index added).

## Grants

- **To authenticated: `public.slack_etat()` only** (EXECUTE; the R guard is inside). No `app`
  function is granted to authenticated, so `05_catalogue_test.sql` stays green (run: 81/81).
- `public.notif_reserver`, `public.notif_marquer`: `lumecav_notif` only (revoked from public,
  anon, authenticated, service_role).
- `app.slack_activer`: nobody but its owner postgres.
- `app.slack_echapper`, `app.slack_actif`, `app.slack_texte`, `app.purger_historique`:
  service_role (0716 convention).

## Tests, and how each guard was seen red

Final runs (after the review fixes below): `vitest run` on the four lane files **68/68**;
`supabase test db` **15 files, 1647 tests, all pass** (07_slack 94/94, 05_catalogue green);
`tsc --noEmit` clean (whole project); `eslint` on my files clean. No em dash in any file I
wrote.

Mutation pass (scripted, each mutant applied, its tests run, then the original re-applied and
checked):

| Mutant | Went red |
|---|---|
| reserve ignores the off switch | vitest "éteint par défaut" + 3 API tests; pgTAP "Slack éteint : rien n est réservé", "la file n a pas bougé" (pgTAP first stayed green because no channel was mapped locally: fixed by mapping `#stock` in the test, then red) |
| `notif_reserver` granted to authenticated | vitest "aucun rôle client..."; pgTAP "authenticated n exécute pas public.notif_reserver" |
| no mrkdwn escaping | vitest rendering test |
| thread-root rule removed | vitest "le premier message d'une ligne ouvre le fil..." |
| `slack_activer` does not skip the backlog | 9 vitest tests (every case starts from activation) |
| rate limit counted as a try | vitest "une limite de débit..." |
| `slack_etat` without the R guard | vitest "refusé à Jay"; pgTAP Jay and Gauthier |
| `en_retard` without `erreur is null` | vitest "en retard = plus de 15 minutes..." (`2|1|4` instead of `1|1|4`) |
| `lumecav_notif` given LOGIN | vitest droits; pgTAP "aucune connexion directe" |
| purge deletes pending rows | 3 retention tests |
| purge granted to authenticated | retention droits; pgTAP |
| purge writes no Journal row | retention Journal test |
| purge scheduled at `0 4 * * *` | retention cron test; pgTAP job test |
| `transverse.ts` at HEAD (no polling) | 4 mon-poste tests |
| `refetchIntervalInBackground: true` | "does not poll a hidden tab" |
| status line mounted before the R gate | "la ligne d'état n'est montée qu'après la garde" |
| `notifications.ts` at HEAD (browser stamps `sent_at`) | "le navigateur n'écrit jamais dans la file" |
| workflow `p_ok: Boolean($json.ok)` | expression test (`ok: 'true'` must fail) |
| workflow shipped `active: true` | shape test |
| no 1.1 s batching | Slack node test |
| installer echoes the token | "n'affiche aucun secret" |
| installer credential id drifts from the workflow | "importe les credentials sous les identifiants..." |
| installer calls `slack_activer` | "n'allume jamais Slack lui-même" |
| status line ignores `en_retard` | "jamais un faux vert" (was green `Slack actif, dernier envoi à 11:05, 6 en attente.`) |

Both directions are asserted throughout: what is refused (anon, authenticated, service_role,
Jay, Gauthier on the RPCs; pending rows, journal, tasks in the purge) and what must still work
(`lumecav_notif` through the real local gateway with a JWT signed like the installer's, Lukasz
and Admin on `slack_etat`, recent rows kept, Karol's recent Retour still offered).

**Incident during the mutation pass (resolved, nothing lost).** My first runner re-applied the
whole of 0730, whose `alter table public.notification add column if not exists` asks for an
ACCESS EXCLUSIVE lock even when the column exists. It queued behind another lane's session
(`deploy/backup/lumecav-exercice.sh`, a pg_dump snapshot holder idle in transaction) and made
later readers of `notification` queue behind it for about four minutes. I stopped the runner and
cancelled only my own two backends (the waiting ALTER and my 05_catalogue run), then re-ran every
mutant without table DDL and with `lock_timeout = 5s`. The other lanes' sessions were not
touched and cleared by themselves.

## Review fixes

Two reviewers returned 13 findings, all minor (no blocker, no major). All 13 are addressed: 10
in code with tests, 3 in this report (hand-offs and wording). Two are fixed differently from
the suggested fix, with the evidence below. Only my own files changed. In 0730,
`app.slack_texte`, `public.notif_reserver`, `app.slack_activer` and `public.slack_etat` are
`create or replace`d in place (still objects of this lane only). 0731 is unchanged. 0730 was
re-applied locally with `psql -1` (so its new `set local lock_timeout` holds), then all tests
were re-run.

| # | Finding | What was done | Guard, and how it was seen red |
|---|---|---|---|
| 1 | The kill switch (`actif = false` row) had no test; only "no row" was covered | vitest `0730 coupure d'urgence` (2 cases: off freezes the queue and `slack_etat` says off with `active_le`; `actif = true` resumes, the waiting row goes out with `tentatives 1`); pgTAP 4 assertions (reserve 0, queue fingerprint unchanged, `slack_etat` coupé, resume sends the probe) | Mutant `slack_actif() = exists(row)`: both vitest cases, the unmapped-channel case and pgTAP 84 to 87 red |
| 2 | An unanswered reservation was re-leased every 5 minutes, so a Marquer that always fails would post each message 8 times in 40 minutes | `notif_reserver`: a row whose previous reservation got no answer (`erreur` null) is leased 10, then 20 minutes, and given up after 3 such reservations (`aucune réponse après 3 essais`); the 8-try rule stays for answered failures. Dry-run step (scratch channel, one message, exactly one post) printed by the installer and in "VPS" step 4 | New test "sans aucune réponse : bail de 5, 10 puis 20 minutes...": red with a flat lease (M2) and without the 3-reservation rule (M3). The 8-try test now also checks an answered failure at 7 keeps the 5-minute lease. Installer test "imprime un essai à blanc...": red when the dry run is removed (M12) |
| 3 | `slack_activer` after the kill switch took the first-activation path and abandoned the pause backlog | `slack_activer`: when `active_le` is already set it only sets `actif = true` (keeps `url_crm` unless given), skips nothing, raises a notice with the waiting count, returns 0 | New test "slack_activer après une coupure reprend aussi...": red without the resume branch (M4) |
| 4 | After the kill switch the Journal said "pas encore branché" | Server: `slack_etat()` returns `active_le`. Client: not `actif` with `active_le` renders orange `Slack coupé : N messages en attente, rien n'est envoyé.` | Client mutant (ignore `active_le`, M5): "coupé après la mise en service..." red. Server mutant (`active_le` null, M5b): the kill-switch case, the counters case and pgTAP 86 red |
| 5 | Rows on an unmapped channel piled up forever and kept the line orange | Chose the reviewer's second option: while Slack is on, `notif_reserver` gives such a row up after a day (`erreur = 'canal Slack non configuré'`), so it is counted in `abandonnes_7j` for a week, leaves `sans_canal` and is reclaimed by the 90-day purge. Not the first option (refuse `slack_activer` until every channel in `notification` is mapped): it would forbid the dry run of finding 2 and would not cover a channel mapped out later. The fix lives in 0730, not in the 0731 purge the finding pointed at: the purge keeps "never a pending row" | New test "un canal jamais relié : attend un jour, puis abandonné...": red when the sweep is removed (M6a), when it ignores the day (M6b, also reds the older "le plus ancien d'abord" case), and when it runs while Slack is off (M6c) |
| 6 | Installer: no cleanup trap, a failing step left the JWT or bot token in `/tmp` of the n8n container and the host token file unshredded | `trap nettoyer EXIT` before the first secret file: removes the three container temp files and, once this run has started reading it (`JETON_LU=1` before python opens it), shreds the host token file, saying so on a failed run | New test "efface ses fichiers secrets même s'il s'arrête en route...": red without the trap (M7a), with `JETON_LU=1` after the read (M7b), and with a temp file missing from the trap (M7c) |
| 7 | 0730's ALTER TABLE could queue behind a pg_dump and freeze every CRM write | `set local lock_timeout = '5s';` at the top. Scoped to the file's transaction: remote-install.sh applies each file with `psql --single-transaction` (checked, lines 226 to 236) | Static test "échoue vite derrière une sauvegarde...": red without the line (M8) and with a session-wide `set lock_timeout` (M8b) |
| 8 | When `slack_etat()` failed, the Journal line vanished | `ligneEtatSlack(query)`: nothing while loading, orange `État de l'envoi Slack indisponible.` on error, even when TanStack still holds older data (a stale green is not shown). Journal passes the whole query | "la ligne du Journal : rien pendant le chargement, orange si l'état est illisible...": red when the error branch is removed (M9a). "la ligne d'état reçoit toute la requête...": red when the Journal passes only `data` (M9b) |
| 9 | A thread reply went to the current `#produits` mapping, not the root's channel | `notif_reserver` returns `coalesce(f.channel_id, k.channel_id)` | New test "une réponse part dans le canal de sa racine...": red with `k.channel_id` (M10) |
| 10 | #produits messages linked to the order, not the product sheet | **Different target from the suggestion.** A #produits row of a line links to `<url>/produits?ligne=<uuid>`, labelled `Ouvrir la fiche`. The suggested `/parcours/<cmd>?ligne=<uuid>` would not land on the product: `indexPourTache` returns -1 when no `kind` is given (src/domain/parcours.ts:1296), so the Parcours ignores `?ligne=` alone and opens the first yellow step. The spec's step 63 card says the task "ouvre la fiche dans Produits", steps 74 and 93 already store `{route:'/produits', params:{ligne}}` on their tasks, and `FichesProduit` reads `?ligne=` (src/screens/produits/FichesProduit.tsx:57) | New test "#produits d'une ligne : lien vers sa fiche produit...", plus the two thread tests now expect the link: all red when the link goes back to the Parcours (M11) |
| 11 | A stalled drain did not reach Admin's server-alert banner | Hand-off to the veille lane: exact `verif_slack` function and list changes in "Changes needed in files I do not own". Its SQL was run locally as postgres: `eteint` with Slack off; `1|1` for one failed and one silent row older than 15 minutes | n/a (not my file). Syntax checked with `bash -n` |
| 12 | Retour says "un message Slack est parti" and step 63 says "thread Slack produit créé" while nothing is sent | Recorded as orchestrator follow-ups with exact snippets (Retour option A, wording only; option B needs Lukasz), question 7, and two Known limits | n/a (not my files) |
| 13 | Defaults said only "sent" rows are deleted after 90 days | Defaults table, question 6, the docs/gaps.md P3-5 snippet and the docs/integrations.md snippet now say "sent or given up, including the backlog skipped at activation" | n/a (wording; the code already did this and `tests/retention.test.ts` pins it) |

Mutation pass for this round (scripted: each mutant applied, its tests run, the original
re-applied; database mutants re-applied 0730 without its table DDL, so the exclusive lock on
`notification` was never requested): 20 mutants, 20 red, all restored and re-verified green.

## VPS

1. Deploy as usual: `bash deploy/deploy.sh root@72.62.233.218`. Applies 0730 and 0731. Nothing
   is sent (no `app.slack_reglage` row). The Journal shows the grey line with the number of
   queued messages.
2. Check the cron jobs:
   `ssh root@72.62.233.218 "docker exec supabase-db psql -U postgres -tAc 'select jobname, schedule from cron.job'"`
   must list `lumecav_jobs_quotidiens | 0 4 * * *` and `lumecav_purge_historique | 30 4 * * 0`.
3. Once Lukasz has a Slack workspace, the four channels and a bot token (chat:write) invited to
   them: put the token on the box without a command line,
   `ssh -t root@72.62.233.218 'umask 077; read -rsp "Jeton du bot Slack : " t; echo; printf %s "$t" > /opt/lumecav/n8n/slack-bot.token'`,
   then `ssh root@72.62.233.218 'bash /opt/lumecav/release/deploy/slack-install.sh'`. It stops
   with a message if the gateway, the token or 0730 is not right.
4. Run the P0-2 test-data cleanup first if still pending, then in
   `docker exec -it supabase-db psql -U postgres` follow the SQL the installer printed, **in
   its order**:
   - **Dry run first**, on a scratch Slack channel (bot invited) and nothing else:
     `insert into app.slack_canal (canal, channel_id) values ('#essai', 'C...');`, then
     `select app.slack_activer('https://72-62-233-218.sslip.io');` (skips the backlog, returns
     its size), then queue one message:
     `insert into public.notification (col, canal, titre, lignes) values ('0', '#essai', 'Essai Slack', array['Message de test du CRM, à ignorer']);`.
     One or two minutes later `select sent_at, slack_ts, tentatives, erreur from public.notification where canal = '#essai';`
     must show `sent_at` and `slack_ts` filled, `tentatives = 1`, no `erreur`, and the scratch
     channel must hold **exactly one** post. This is the first time the Slack and Marquer path
     runs in a real n8n (locally the workflow only ever gets `[]`): a duplicate here means the
     Marquer step does not land, so switch off and read the n8n executions before going on.
     Then `delete from app.slack_canal where canal = '#essai';`.
   - Then the four real channel ids and the member ids. What the CRM queued since the dry run
     waits on the unmapped channels (less than a day old) and leaves once they are mapped.
5. Watch the Journal line turn green and the first executions in n8n (SSH tunnel). Kill switch:
   `update app.slack_reglage set actif = false;` (the Journal says `Slack coupé`); resume with
   `update app.slack_reglage set actif = true;` or `select app.slack_activer();`, which sends
   what waited and skips nothing.
6. During `deploy/nettoyage-test.sh --executer`, unpublish or pause the Slack workflow: a drain
   run between its inventory and execute passes changes a fingerprinted row and makes it refuse
   (safe, rerun).
7. To revoke the n8n token without rotating `JWT_SECRET`:
   `revoke execute on function public.notif_reserver(integer), public.notif_marquer(uuid, boolean, text, text, text) from lumecav_notif;`
   (grant back and re-run the installer to restore).

## Changes needed in files I do not own

**`deploy/README.md`**, line 154, the Adapters bullet, replace its first clause
`Slack logs to the console,` with:

```
Slack messages queue in `notification` and leave through the n8n workflow below once
  `app.slack_activer()` has run (off until then; the Journal says which),
```

**`deploy/README.md`**, line 172, replace ``n8n itself reaches the CRM API internally at `http://kong:8000`.`` with:

```
n8n itself reaches the CRM API internally through the gateway container on
  `supabase_default` (`supabase-envoy:8000` on this box, not `kong`).
```

**`deploy/README.md`**, new paragraph after the "Wired to the CRM" paragraph of the n8n section:

```
**Workflow `LUMECAV · Envoi Slack (notifications du CRM)`** (`deploy/n8n/workflows/slack-envoi.json`,
shipped inactive). Every minute it calls `rpc/notif_reserver` (up to 20 queued messages, rendered
for Slack, leased 5 minutes), posts each to `chat.postMessage` (one every 1.1 s) and reports
Slack's answer with `rpc/notif_marquer`. It acts as the role `lumecav_notif` (NOLOGIN, executes
those two RPCs and nothing else) with a JWT signed on the box. Installed by
`bash /opt/lumecav/release/deploy/slack-install.sh` (credentials `lumecav-notif-api` and
`slack-bot`, gateway address, checks, publish); it never switches Slack on. Going live, kill
switch, backlog skip and product threads: `docs/wave14/slack.md`. Pause it while
`nettoyage-test.sh --executer` runs.
```

**`deploy/n8n/docker-compose.yml`**, line 42, comment
`# To reach the CRM API as http://kong:8000 without it ever leaving the box.` becomes
`# To reach the CRM API through the gateway container (supabase-envoy:8000 here) without it ever leaving the box.`

**`docs/integrations.md`**, section 3.3, replace the first three bullets ("The live build
uses...", "Nothing calls it.", "Rows accumulate unsent.") with:

```
- **Delivery is server side (wave 14, migration 0730).** The n8n workflow
  `deploy/n8n/workflows/slack-envoi.json` reserves queued rows (`public.notif_reserver`), posts
  them with the bot token only n8n holds, and records Slack's answer (`public.notif_marquer`).
  The browser never sends or stamps anything; `VITE_SLACK_DRIVER=log` is inert.
- **Off until activated.** With no `app.slack_reglage` row nothing is reserved. Going live is
  `select app.slack_activer('<url>')` after mapping `app.slack_canal` (a dry run on a scratch
  channel first); rows queued before the first activation are skipped (`abandonne_le`), not
  flooded. Kill switch `actif = false`; resuming sends what waited. The Journal (R) shows grey
  (never on), green (delivering) or orange (switched off, errors, unmapped channel, nothing
  drained for 15 minutes, status unreadable).
- **Product threads (field 44)** are `app.slack_fil`: the first delivered #produits message of a
  line opens the thread, later ones reply in it (in the channel of the root). #produits
  messages link to the product sheet (`/produits?ligne=`), the others to the Parcours.
- **Retention (0731).** Rows sent or given up (the backlog skipped at activation included) go
  after 90 days; pending rows never. While Slack is on, a row on an unmapped channel is given
  up after a day.
```

**`docs/gaps.md`**: append to the "What" cell of three rows:

- P0-1: ` **Wave 14: built, off until Lukasz provides Slack** (0730, n8n workflow, deploy/slack-install.sh, docs/wave14/slack.md).`
- P1-4: ` **Wave 14: done** (tasks poll every 30 s and on focus, no Realtime).`
- P3-5: ` **Wave 14: done** (0731, weekly job lumecav_purge_historique: Slack rows sent or given up, including the backlog skipped at activation, deleted after 90 days; Retour 6 months; Journal never).`

**`deploy/veille/lumecav-veille.sh`** (veille lane): a `slack` check, so a stalled drain reaches
Admin's banner and not only the Journal line. `public.slack_etat()` cannot be reused (run as
postgres through psql it has no screen R session and raises 42501), so it reads the tables.
Add `slack` at the end of `TOUTES=` (line 59) and of the "Checks:" list in the header, and this
function after `verif_deux_facteurs`:

```bash
verif_slack() {
  [ "$BASE" = 1 ] || { r alerte "Envoi Slack non vérifié" "la base ne répond pas"; return; }
  local s
  # The Journal's Slack line from the tables (public.slack_etat needs a screen R session).
  # Rows on a mapped channel still waiting after 15 minutes: with an error recorded (Slack
  # refuses, token, bot not invited) or with none (nobody drains: n8n stopped, workflow
  # unpublished). A failure retried and delivered within 15 minutes of queueing never alerts.
  s=$(psql_db -f - <<'SQL' 2>/dev/null
select case
  when to_regprocedure('app.slack_actif()') is null then 'absent'
  when not app.slack_actif() then 'eteint'
  else (select count(*) filter (where n.erreur is not null) || '|' || count(*) filter (where n.erreur is null)
          from public.notification n join app.slack_canal k on k.canal = n.canal
         where n.sent_at is null and n.abandonne_le is null
           and n.created_at < now() - interval '15 minutes')
end;
SQL
  ) || { r alerte "Envoi Slack non vérifié" "lecture de public.notification impossible"; return; }
  case "$s" in
    absent) r ignore "migration 0730 absente" ;;
    eteint) r ignore "Slack éteint (jamais activé, ou coupé à la main)" ;;
    '0|0') r ok "Envoi Slack" "rien n'attend depuis plus de 15 minutes" ;;
    *'|'*) r alerte "Envoi Slack bloqué" "${s%%|*} message(s) en erreur, ${s##*|} sans réponse, depuis plus de 15 minutes : voir la ligne Slack du Journal et les exécutions n8n" ;;
    *) r alerte "Envoi Slack non vérifié" "réponse inattendue" ;;
  esac
}
```

If the veille lane's tests pin the check list (`TOUTES`), add `slack` there too. Nothing to
change in 0741: `app.veille_noter` takes any key matching `^[a-z][a-z0-9_]{0,39}$`.

**Retour wording while Slack is off** (orchestrator follow-up, not this lane's files). Each RPC
that queues a message writes `externe = 'un message Slack est parti'` in `action_log`, and
`app.retour_refus` (0601, latest definition) answers `Impossible: un message Slack est parti`,
which is untrue until the message is delivered. The row the action queued is findable: both
tables default `created_at` to `now()`, the transaction timestamp, so they share it. Option A
(wording only, safe), in `app.retour_refus`, replace
`if p_action.externe is not null then return 'Impossible: ' || p_action.externe; end if;` with:

```sql
  if p_action.externe = 'un message Slack est parti'
     and not exists (select 1 from public.notification n
                      where n.created_at = p_action.created_at and n.sent_at is not null) then
    return 'Impossible: un message Slack attend l''envoi';
  elsif p_action.externe is not null then
    return 'Impossible: ' || p_action.externe;
  end if;
```

Option B (closer to the spec, which refuses only once "a Slack was sent"): allow the undo when
none of those rows is sent, and set `abandonne_le = now(), erreur = 'annulé par Retour'` on
them inside `public.retour()` (under `for update`, so the drain cannot reserve them
meanwhile). That changes Retour's contract and needs Lukasz's yes.

**Step 63 Journal text** (0300_rpc_reception.sql:932, or its latest redefinition): the row says
`Caractéristiques remplies, thread Slack produit créé` while no thread exists until Slack is
live and the root is delivered (`app.slack_fil`). Suggested: `Caractéristiques remplies, thread
Slack produit demandé`.

**`PLAN.md`**, line 1034, R9 becomes:

```
- **R9. Realtime.** Not used (decided wave 14). Mon poste and the Nav badge poll the task
  queries every 30 s while the tab is visible and refetch on focus (`src/hooks/transverse.ts`);
  at six users that costs nothing and needs no publication or websocket. Business tables rely
  on TanStack Query invalidation after a mutation.
```

**`HANDOFF.md`**, wave 14 section: one line per gap (as in docs/gaps.md above), plus under the
cron jobs: `lumecav_purge_historique, Sunday 04:30 UTC (0731)`, and under VPS steps the
`slack-install.sh` line with the pointer to this report.

**`SECURITY_AUDIT.md`** (secu lane): new role `lumecav_notif`, NOLOGIN, reached only through
PostgREST with a 10-year JWT stored in the n8n credential `lumecav-notif-api`; executes
`public.notif_reserver` and `public.notif_marquer` only (it can read rendered Slack texts,
amounts included, and mark rows sent); revocation in "VPS" step 7 above.

**`deploy/mise-en-service.sql`** (only matters if go-live is ever re-run): add
`('app', 'slack_reglage'), ('app', 'slack_canal'), ('app', 'slack_membre')` to the keep list at
line 238 (configuration), and `app.slack_fil` to the TRUNCATE list (threads of demo lines).

**`deploy/nettoyage-test.sql`** (optional): orphan `app.slack_fil` rows of deleted test lines
are harmless (no foreign key); deleting them with the targeted lines would be tidier.

**`src/lib/types.generated.ts`**: regenerate once at the end of the wave. It gains
`slack_etat`, `notif_reserver`, `notif_marquer` and the four `notification` columns; the
`as never` cast in `src/hooks/slack.ts` can then go (optional).

`src/adapters/index.ts`: **no change needed** (the notifications exports are unchanged).

## Questions for Lukasz

1. Does LUMECAV already have a Slack workspace? If not, can we create a free one?
2. Please create #achats, #reception, #produits and #stock, and a Slack app with a bot token
   (chat:write) added to the four channels; send the token privately.
3. Who joins which channel? #achats shows supplier names and amounts, which the CRM hides from
   LUMECAV and Gauthier. Channel membership is the only control on Slack.
4. When a message says @LUMECAV, who should Slack ping: one person or a group?
5. OK that each message carries an "Ouvrir CMD-..." link to the CRM (for a #produits message
   of a product, "Ouvrir la fiche", the product sheet)?
6. OK to delete the record of Slack messages 90 days after they were sent or given up (this
   includes the backlog skipped when Slack is first switched on), and the Retour undo history
   after 6 months? The Journal itself is never deleted. (Applied as the default.)
7. While Slack is off, Retour refuses any action that queued a Slack message, saying one "est
   parti" when none has. Should Retour then allow the undo and withdraw the queued message
   (option B above), or only say "attend l'envoi" (option A)?

## Known limits

- **At least once, not exactly once.** If Slack accepts a message and the "Marquer" call then
  fails (gateway down), the lease expires and the message is posted again 5 minutes later; a
  Marquer step that fails every time posts each message at most three times (5, then 10
  minutes apart) before giving it up. A row that already had an answered failure keeps the
  plain 5-minute lease and the 8-try limit if a later reservation goes unanswered.
- Throughput is 20 messages a minute; a burst drains over several minutes and can briefly show
  the orange "en attente depuis plus de 15 minutes".
- The workflow file carries `http://kong:8000`; only `slack-install.sh` rewrites it. Importing
  the file by hand needs the same rewrite (`SLACK_PASSERELLE` overrides the detection).
- The n8n CLI steps (`import:credentials` with plain data, `import:workflow`,
  `publish:workflow`, `export:credentials --id`) follow the README's existing OCR workflow
  practice but were not run here (no n8n locally); the signer, the gateway checks and the
  credential JSON were run against the local stack.
- `en_retard` ignores rows already in error (counted as `en_erreur`) and rows on unmapped
  channels (`sans_canal`), and means nothing while Slack is off.
- Retour still refuses an action that queued a message while Slack is off ("un message Slack
  est parti"), unchanged from before; it becomes accurate once Slack is on. Follow-up and
  snippet in "Changes needed in files I do not own".
- The step 63 Journal row says `thread Slack produit créé` although the thread only exists
  once Slack is live and the root is delivered (`app.slack_fil`). Wording follow-up above.
- A channel deliberately left out of Slack keeps the Journal line orange: its rows are given
  up after a day and counted in `abandonnes_7j`. Map it to a muted channel, or ask for an
  explicit opt-out. The CRM writes to the spec's four channels only.
- While Slack has never been switched on, pending rows are not purged (the purge never deletes
  a pending row); they are skipped at the first activation, then purged 90 days later.
- A new task can reach Mon poste up to 30 s late (accepted trade-off).
