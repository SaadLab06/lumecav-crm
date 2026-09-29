# Wave 14, ops lane: server watchdog, restorable backups, OCR outage (P1-7, P1-8, P1-9)

Resumed run. The interrupted run had written the migration, its pgTAP file, the watchdog, the
new nightly backup script, the banner and its hook and test. This run kept them, fixed what
the tests found, and built the rest: the restore drill, the remote-install wiring, the laptop
pull without a window, the cleanup script's own file archive, the OCR workflow fix and its
importer, two test files and this report. Migration 0741 is applied to the local database.
A fix pass then answered two reviews (see "Review fixes"); the sections below describe the
code as it stands after it.

## Defaults, reversible (owner choices applied in this lane)

- Server alerts go to Admin in the CRM (the matrix: whoever may modify screen S, which the
  seeded matrix gives to Admin alone, in a session that passed its second factor). Slack is
  only half of the owner default until someone acts: switching on the CRM's Slack
  (`deploy/slack-install.sh`, the bot token n8n uses for business messages) sends no server
  alert. The watchdog posts only to its own Slack incoming webhook, `VEILLE_SLACK_WEBHOOK` in
  `/etc/lumecav/veille.env`, empty by default, to be created in Slack for the channel Lukasz
  picks. Until then server alerts reach Admin's band and syslog only.
- Step 29 carriers: DPD, UPS, DHL and MONDIAL RELAY join CHRONOPOST, COLISSIMO and GLS in the
  n8n label schema (the flow lane widened the database check in 0732 and the constant).
- Dates hidden from Gauthier and Jay: the banner is never shown to them (no S modifier).
- AI and Slack stay off where Lukasz has not decided: the watchdog's Slack post and dead-man
  ping are empty until someone fills them.

## P1-7: server watchdog

**Built.**

- `deploy/veille/lumecav-veille.sh`, installed to `/opt/lumecav/bin/` by remote-install and run
  every 10 minutes by `/etc/cron.d/lumecav-veille`, at minute 7, 17 ... 57 (`7-59/10`), never
  the minute another job starts. It holds its own `flock` (a hand run, the
  deploy's run and cron never overlap; cron gives up at once, a hand run waits 2 minutes). Read
  only on everything it checks. Twelve checks, each `ok`, `alerte` or `critique`, or skipped when
  it does not apply; a check that crashes becomes an alerte of its own and never stops the
  others:
  `disque` (/ and /var/lib/docker, space and inodes, 85 and 95 %), `sauvegarde_db` (the last
  run's `base=` status line, a failed dump is an alerte at once; newest dated `*.dump.gpg`
  under 26 h and over 50 kB, a newer plain `*.sql.gz` means the key is missing, two missed
  nights is critique), `sauvegarde_fichiers` (the nightly mirror's status
  line and manifest, the old whole-volume archive counts until the first mirror),
  `sauvegarde_n8n`, `conteneurs` (the named ones plus any container with a restart policy;
  n8n stopped while `deploy/n8n/backup.sh` runs is not an alert),
  `site` (home page and `auth/v1/health` with the anon key, both through Caddy on 127.0.0.1),
  `certificat` (under 14 days alerte, 3 critique), `taches_quotidiennes` (last finished
  `lumecav_jobs_quotidiens` run succeeded within 26 h, a run in progress is neither;
  skipped on the simulated clock),
  `lecture_ocr` (POST without the secret must be refused; 404 means the workflow is not
  published; no answer is asked again after 20 s; skipped while the n8n backup runs),
  `deux_facteurs` (every account `app.mfa_obligatoire` names has a verified TOTP;
  uses the comptes lane's function from 0740, skipped if it is absent), `exercice` (a PASS
  drill report within 8 days, a FAIL is critique), `rapatriement` (the laptop's receipt
  `RAPATRIEMENT.txt` within 3 days).
- Where results go: every run writes the state file, `/var/backups/lumecav/ETAT-VEILLE.txt`
  (no secret, pulled by the laptop) and, when the database answers, each check through
  `app.veille_noter()`. On a transition only: syslog (`journalctl -t lumecav-veille`) and one
  Slack post if the webhook is set. Every run, if `VEILLE_PING_URL` is set: a dead-man ping
  (URL, or URL/fail), the only thing that notices a dead VPS. Secrets (anon key, webhook, ping
  URL) never reach a command line: curl reads them from root-only temp files.
- `/etc/lumecav/veille.env` is created once from `deploy/veille/veille.env.example`;
  later deploys rewrite only its `LUMECAV_HOST` line, so a webhook filled in by hand survives.
- Database (migration 0741): `app.veille` (one row per check), `app.veille_noter()` (the only
  writer, postgres and service_role only; keeps `depuis` while the state holds; drops a check
  no run refreshed for a day) and `public.veille_alertes()` (open alerts for screen S
  modifiers at aal2, refused otherwise with the usual S refusal, then 'MFA requise'; a
  synthetic `veille` row when no run reported for 30 minutes, or when none ever reported on
  the real clock; rows not refreshed within the hour hidden, so a dead watchdog shows its own
  alert, not stale ones).
- Front: `src/components/AlertesServeur.tsx` (`#alertes-serveur`, the band between the top bar
  and the layout, mounted in `Layout.tsx`), `src/hooks/veille.ts` (asks every 5 minutes and on
  focus, only when the caller may modify S, so nobody else sends the request), and
  `src/components/alertes.css` (the app's orange and red tokens, no new colour). Nothing while
  loading or after a failed read (an aal1 session's 'MFA requise' included; a background poll
  never opens the step-up prompt): an absent band claims nothing. The "never reported" row has
  no date and shows none. Not a task: Mon poste and the spec's task model are untouched (Admin
  never owns a task).
- `deploy/deploy.sh` ends with one verbose watchdog run, so every deploy prints the server's
  state; it never fails a deploy that is already published.

**Deviations from the scout plan.** Migration number 0741 and pgTAP file 12 (the reserved
ones). No Journal row on a transition: the Journal is Lukasz's business audit trail and the
owner default sends server alerts to Admin only; the history is in syslog and in Slack. A third
level `critique` and a twelfth check `rapatriement` were added.

## P1-8: backups that restore, with their file types

**Built.**

- `deploy/backup/lumecav-backup.sh` replaces the heredoc remote-install used to write
  (installed with `install` then `mv`, so a run in progress keeps its old copy). Database part
  unchanged (`pg_dump -Fc` encrypted to the owner's key, plain root-only fallback without the
  key). Files: an incremental, encrypted mirror, one entry per object version file,
  `stockage/<path>.tar.gpg`, each a `tar --xattrs --xattrs-include='user.*'` of one file, so
  `user.supabase.content-type` comes back on restore. Only new or changed files are encrypted
  each night; `multiparts/` is skipped; a file gone from the volume moves to
  `stockage/.corbeille/<date>/` and is deleted after 30 days; every night writes the encrypted
  manifest `YYYY-MM-DD-stockage.manifeste.gpg` and `DERNIERE-SAUVEGARDE.txt` (status lines for
  the watchdog and the cleanup script). No new whole-volume `*-storage.tar.gpg`; the old ones
  age out under the 14-day rule. The VPS still cannot read any backup back. One run at a time:
  cron, nettoyage-test.sh and a hand run share `/var/backups/lumecav/.sauvegarde.verrou` (a
  second run waits up to an hour, then exits 1 without touching the status file); temporary
  names carry the run's pid, an entry is indexed only once its `mv` succeeded, and leftovers of
  a killed run are removed by the next one.
- `deploy/backup/lumecav-exercice.sh`, the restore drill, weekly (Sunday 05:15 UTC, after the
  04:00 daily jobs and the 0731 purge at Sunday 04:30) and on demand. One read-only transaction
  exports its snapshot, counts rows per table (public, app, auth, storage, cron,
  lumecav_deploy) and lists `storage.objects`; `pg_dump --snapshot` reads that same snapshot,
  so the comparison is exact while people work (a first try without it drifted on auth
  tables, because other lanes were writing). A throwaway Postgres from the `supabase-db` image
  (`--network none`, 1 CPU, 1 GB, cron jobs off, the same init scripts) gets the roles first
  (`pg_dumpall --roles-only --no-role-passwords`: 0730 and 0736 create `lumecav_notif` and
  `webhook_ventes`, which `pg_dump` does not carry), then `pg_restore --clean --if-exists` as
  `supabase_admin` (`postgres` is not a superuser in the Supabase image). Then the counts, and
  for files: every object has its version file on the volume (read on the host through the
  storage container's own mount and the host's python3 on the VPS; through a read-only helper
  container of the database image only where the volume is not a host folder, as on the
  laptop, and only if that image has python3; otherwise a FAIL that says so), with its content
  type, and in the mirror (files newer than the last backup are noted, not failed). Report `exercice-YYYY-MM-DD.txt`: line 1 PASS or FAIL, line 2 the summary
  the watchdog shows, then counts, ignored restore errors and the roles that were missing; no
  row contents. A trap removes the container whatever happens.
- `deploy/backup/pull-backups.ps1`: session 1 lists the VPS folder over ssh (path, size, mtime;
  `*.gpg` including the mirror but not its bin, plus the status files; never a plain dump);
  session 2 is one `sftp -b` batch that gets only what is missing, of another size, or newer,
  then puts `RAPATRIEMENT.txt` back on the VPS; the batch stops at the first failed transfer,
  so the receipt moves only when every file arrived. A run is complete when every `*.gpg` has
  its listed size and every status file (`ETAT-VEILLE.txt` is rewritten every 10 minutes) is
  at least as recent as the listing. A mirror entry whose local path would pass Windows'
  260-character limit is kept as `stockage\_longs\<sha1 of its VPS path>.tar.gpg` (object
  names keep the uploaded file's name in full). Binary files never cross PowerShell's
  pipeline. Dated files are pruned 60 days after their date (and not fetched back), mirror
  entries 60 days after they left the VPS listing (`etat-miroir.tsv`). `-Simulation` lists
  without changing anything; `-Verifier` (monthly, by hand, asks the passphrase) decrypts the
  newest dump, manifest, n8n archive and one mirror entry to a temp folder, checks their
  formats and deletes the plaintext.
- `deploy/backup/setup-laptop.ps1`: the task is registered with an S4U principal (runs
  whether the user is logged on or not, no stored password, in the background session where
  no window can appear) and `-WindowStyle Hidden`; triggers unchanged (daily 06:00, at logon,
  StartWhenAvailable). The task on this laptop was not touched: the user re-runs the script
  when they choose.
- `deploy/nettoyage-test.sh`: before deleting files it now requires the nightly run it starts
  to have mirrored everything (`stockage=ok` and a fresh manifest), then writes its own
  `avant-nettoyage-<stamp>-fichiers.tar.gpg` of the volume with xattrs (a name the watchdog
  cannot mistake for a nightly archive; kept 30 days). It no longer looks for
  `<date>-storage.tar.gpg`. The whole volume, because the targeted names are only known after
  the commit.
- `deploy/backup/restore.md`: mirror and manifest restore, the drill, the passphrase and the
  offline copy of the key, and an n8n restore that puts the archive's `data/` back into the
  `n8n_n8n_data` volume and `cfg/.env` at `/opt/lumecav/n8n/.env` (the old text extracted
  both where n8n reads neither).

**Deviations.** Exact snapshot instead of "retry once on drift"; roles restored first;
`supabase_admin` for the restore; drill moved to 05:15; nettoyage archives the whole volume.

## P1-9: an OCR outage is no longer an unreadable invoice

**Built.**

- `deploy/n8n/workflows/lecture-document.json`: `Mistral OCR` leaves failures by its error
  output to a new Code node `Classer l'échec`. Mistral 413 or 415, or a 400 or 422 whose own
  message (n8n's `description` and the body in `cause.message`, never n8n's generic "Bad
  request - please check your parameters") names the document and not the request: the
  document was refused, HTTP 200 `{ erreur: 'document refusé par le service de lecture' }`
  (stays illisible, typed by hand). A 400 or 422 about a schema, a model, a field or `loc`, or
  that names nothing, is a configuration outage and goes with the rest. Anything else (401,
  402, 403, 429, 5xx, timeout, reset, unknown):
  `Service en panne ?` sends it to `Réponse service indisponible`, HTTP 502
  `{ erreur: 'service de lecture indisponible', detail: 'Mistral HTTP <code>' | 'délai dépassé'
  | 'Mistral injoignable' }`; lire-document passes 502 on and `reponseLecture` throws, so the
  CRM keeps the file for a retry and records nothing. An invalid input answers 422 (lire-document
  validates first, so the CRM never sends one). The unreachable error branch of `Format CRM`
  is gone. Nothing from the request or Mistral's answer is echoed. Carriers: see defaults.
- The real n8n 2.40.5 (the VPS version) hands the error item over as a serialised
  `NodeApiError` whose status is only in `cause.message` (`401 - {...}`), with a readable
  `message` and no `httpCode`: found in the throwaway container (a first classifier reading
  only `httpCode` and `message` classed a 401 as "injoignable"). The classifier reads `cause`
  first, and the unit tests carry that exact shape.
- `deploy/n8n/importer-workflow.sh` (any workflow file, lecture-document by default; the secui
  lane's `verification-fiche.json` can use it): exports the live workflow to
  `/opt/lumecav/n8n/files/backups/<id>-avant-<stamp>.json`, refuses when a credential id is
  unknown to this n8n (checked by an encrypted export to a temp file, nothing decrypted),
  refuses when the label schema can return a carrier `reception_transporteur_check` would
  reject, then imports, publishes, restarts n8n, and checks that a POST without the secret is
  refused (401 or 403). Once the import has run, any later failure (publish refused, n8n not
  back after the restart, smoke test) imports, publishes and restarts the saved version, and
  the message says whether that worked or what to run by hand; a first import says there is
  nothing to put back; a refused import stops at once with nothing changed.

## Edge functions in remote-install.sh

The scout plan gave this lane the generic install loop, and the first pass missed it:
`remote-install.sh` now copies every `supabase/functions/<name>/` folder except `parcours`
(which keeps its domain handling) that has an `index.ts`, all its `.ts` files but tests, after
a clean `rm -rf` of the target. lire-document, comptes, verifier-fiche and woo-produit reach
the VPS with no per-lane install block; each function's environment still needs its line in
`docker-compose.override.yml` (the lanes' own snippets).

## Review fixes

Two reviewers returned 1 major and 16 minor findings. All were fixed; one fix deviates from
the suggested value, with the reason. Every new guard was seen red once (mutation applied,
test run, file restored byte for byte, checked by md5), and asserts both what is refused and
what must still work.

1. **Major, watchdog cron collisions.** The cron is now `7-59/10` (minute 7, 17 ... 57), not
   the suggested `5-59/10`: that one lands on 05:15, the drill's start, contrary to the
   finding's own claim; 7 is clear of 03:30, 03:40, 04:00, 04:30 and 05:15 (and of the old
   06:00, 06:05, 06:10 stock jobs). `verif_taches_quotidiennes` reads the last FINISHED run
   (`status in ('succeeded', 'failed')`); a first run still in progress is ignored
   (`en_cours`). The n8n backup is recognised by its process (`bash <n8n dir>/backup.sh`, the
   way its shebang runs it; `deploy/n8n/backup.sh` is not mine, so no marker file): meanwhile
   n8n and n8n-runners are not required in `conteneurs` and `lecture_ocr` is skipped. A pager
   or editor open on that file does not count. `lecture_ocr` also asks once more after 20 s
   (`VEILLE_N8N_REESSAI_S`) when n8n does not answer, so a restart is not an alert. Tests: the
   cron minutes avoid the other jobs' start minutes; the bandeau's drill time equals the cron
   line; the query run on the local database inside a rolled-back transaction (a running row
   after a success is still `succeeded`, a failure stays `failed`, a lone first run is
   `en_cours`, none is `jamais`); the watchdog run with a stub docker and a real
   `bash /tmp/n8n/backup.sh` process (n8n exited without it: alertes; with it: ok and skipped;
   with only `tail -f` on the file: alertes). Red: `0-59/10`; the status filter removed; the
   pgrep anchor removed (the `tail -f` case alerts no more); the skip removed.
2. **Backup lock.** `lumecav-backup.sh` takes `$DIR/.sauvegarde.verrou` before its exit trap
   (waits up to `LUMECAV_BACKUP_ATTENTE`, 3600 s, then exits 1 without writing the status
   file), uses per-run temporary names, indexes an entry only once its `mv` succeeded, counts
   a failed `mv` of the index or manifest as an error, and deletes a killed run's leftovers.
   Test (throwaway container): with the lock held, a run exits 1 with the message, status and
   index unchanged; once free, the next run is ok and removes the leftover. Red: the flock
   replaced by `true` (the second run goes ahead); the leftover cleanup removed.
3. **Pull completeness.** `Test-Arrive`: a `*.gpg` needs its listed size, a status file needs
   a local copy at least as recent as the listing. Red: size required for every file.
4. **aal2 on `veille_alertes()`.** `perform app.exiger_aal2()` after the S check. pgTAP: Admin
   at aal1 gets `42501:MFA requise`, Lukasz at aal1 still gets the S refusal, Admin at aal2
   reads. Red: the function without the gate, redefined inside the test's rolled-back
   transaction (the aal1 assertion fails). The hook calls `supabase.rpc` directly, so a
   background poll never opens the step-up prompt; the band just stays hidden.
5. **Drill's file lister.** Host first (the storage container's mount source and the host's
   python3, as on the VPS), the database image only when the volume is not a host folder and
   the image has python3, else a FAIL naming the cause. The lister is also reachable as
   `--lister-fichiers DIR` for tests: typed and untyped files, multiparts skipped. Red: the
   host branch removed (order guard fails); the multiparts skip removed.
6. **n8n restore.** Rewritten: extract to `/root/n8n-restore`, copy `data/` into the
   `n8n_n8n_data` volume through `alpine` with `chown 1000:1000`, `install -m 600` the `.env`
   to `/opt/lumecav/n8n/.env`, `docker compose up -d`, delete the plaintext. The stop command
   also named a service that does not exist (`n8n-runners` is the container; the service is
   `runners`). Guard: the text matches `deploy/n8n/backup.sh`'s volume and member names. Red:
   the old `tar -xzf - -C /opt/lumecav/n8n` line. Not executed (no n8n volume here).
7. **Transitions executed.** Stub `logger`, `curl` and `docker` record argv and stdin; five
   runs ok, ok, alerte, alerte, ok give exactly two syslog lines (ALERTE, then RETOUR A LA
   NORMALE) and two Slack posts whose bodies parse as JSON, the webhook only in the curl
   config file and never in any argv, and five `veille_noter` calls with `-v cle=... -v
   etat=...` and the fixed statement on stdin. Red: always posting; posting a first ok; the
   URL added to curl's argv; the `-v cle` dropped.
8. **Importer rollback.** Import, publish and restart are separate steps; any failure after
   the import runs `remettre` (import, publish, restart the saved version) and the message says
   whether that worked. Executed with stub docker, curl and sleep in six scenarios (all good;
   publish refused; smoke 404; n8n not back; first import; import refused), each asserting the
   exact sequence of n8n operations and the message. Red: publish failure dying as before;
   restart failure dying as before.
9. **`base=` status.** Read like `stockage=`: `echec` is an alerte at once, `clair` too; two
   missed nights stay critique. Test both ways. Red: the `echec` branch disabled.
10. and 11. **Drill time text.** "le dimanche à 05:15 UTC", guarded against the cron line.
12. **Generic edge function install.** See "Edge functions in remote-install.sh". Executed on
    fake folders: comptes (index and logique, not the `.test.ts`), lire-document, no parcours,
    no folder without `index.ts`, an old file in the target removed. Red: only lire-document
    installed; parcours not skipped; tests copied.
13. **400 and 422 classification.** See P1-9. Unit cases for documents named (refused) and
    schema, model, `loc`, extra inputs or nothing named (502), 413 and 415 always refused, and
    n8n's generic message ignored. Opt-in real n8n 2.40.5 (70 s): `400doc` 200 refused,
    `400`, `422` and `422schema` 502, everything else as before. Red: 400 and 422 always
    refused (6 unit tests, and on the real n8n the pre-fix workflow answers 200 "document
    refusé" to `400`, `422` and `422schema`); the request signal dropped; n8n's message read;
    documents never refused.
14. **README wording.** The snippet now says the CRM shows "Réessayer plus tard", keeps the
    file and records nothing, and the person retries.
15. **Slack.** Said plainly in `veille.env.example`, the migration header, "Defaults" and the
    README snippet: the CRM's Slack bot does not carry server alerts; they need their own
    incoming webhook. A line for `deploy/slack-install.sh`'s next steps is under "Changes
    needed". Reusing the bot token from the watchdog was not built: no channel is chosen yet.
16. **Never reported.** `veille_alertes()` returns the synthetic `veille` row "La veille du
    serveur n'a jamais rendu compte" when `app.veille` is empty and the clock is real, with no
    date (`depuis` null; the hook and band show none). pgTAP: empty on the simulated clock,
    nothing; empty on the real clock, the row with a null date; one ok report on the real
    clock, nothing. Red: the branch removed (2 assertions fail); in vitest, `libelleDepuis`
    without its null check and the band always printing a date.

Also from the review: **Windows MAX_PATH on the laptop.** `Get-CheminLocal` keeps a mirror
entry whose local path would exceed 240 characters as `stockage/_longs/<sha1>.tar.gpg`;
everything local is keyed by that path, `-Verifier` and restore.md find it again (restore.md
with `sha1sum`, checked equal to PowerShell's hash). Test with a 200-character file name.
Red: the limit raised out of reach.

Redefined objects: none. `public.veille_alertes()` is this lane's own new function, replaced
in 0741 itself and re-applied locally.

## Files

Created: `supabase/migrations/0741_veille.sql`, `supabase/tests/12_veille_test.sql`,
`deploy/veille/lumecav-veille.sh`, `deploy/veille/veille.env.example`,
`deploy/backup/lumecav-backup.sh`, `deploy/backup/lumecav-exercice.sh`,
`deploy/n8n/importer-workflow.sh`, `src/components/AlertesServeur.tsx`,
`src/components/alertes.css`, `src/hooks/veille.ts`, `tests/veille.test.ts`,
`tests/sauvegardes.test.ts`, `tests/n8n-lecture.test.ts`, `docs/wave14/ops.md`.
Changed: `deploy/remote-install.sh`, `deploy/deploy.sh`, `deploy/nettoyage-test.sh`,
`deploy/backup/pull-backups.ps1`, `deploy/backup/setup-laptop.ps1`, `deploy/backup/restore.md`,
`deploy/n8n/workflows/lecture-document.json`, `src/components/Layout.tsx`.

## Migration 0741 and its objects

- `app.veille` (table, new): no privilege for anon or authenticated.
- `app.veille_noter(text, text, text, text)` (function, new, security definer): postgres and
  service_role only.
- `public.veille_alertes()` (function, new, security definer, gated by
  `app.peut_modifier('S')`, then `app.exiger_aal2()` from 0715, which it calls and does not
  change).
Nothing existing is redefined. Re-appliable (create if not exists, create or replace, grants
re-stated); re-applied locally after the review fixes.

**Grants to authenticated:** `public.veille_alertes()` only. 05_catalogue stays green (it
checks `app` functions, and `app.veille_noter` is not granted to authenticated).

## Tests, and how each guard was proved red

Counts after the review fixes: `12_veille_test.sql` 52 assertions, the whole pgTAP suite (15
files, 1697 tests) PASS; vitest `tests/veille.test.ts` 31, `tests/sauvegardes.test.ts` 34 plus 2
opt-in, `tests/n8n-lecture.test.ts` 43 plus 1 opt-in: the three together 108 passed, 3 skipped.
The review fixes' own guards and their red proofs are listed under "Review fixes" below; the
first pass's are these:

- `supabase/tests/12_veille_test.sql`: 45 assertions; the whole suite (15 files) PASS.
  Red: the reader redefined without its S gate (inside the test's own rolled-back transaction):
  "Lukasz, Karol, LUMECAV, Gauthier, Jay sans S modifier : refusé" not ok; the writer resetting
  `depuis`: "même état : depuis est gardé" not ok. Originals: 45 ok.
- `tests/veille.test.ts`: 23 (banner rendered to markup, labels, script text, script run in a
  throwaway container of the database image). Red: 48 h window (the 30 h and two-night tests
  fail), banner without the S check (the "ne montre rien à qui ne modifie pas S" test fails),
  lock removed (the second run checks anyway: `PENDANT=0 ETAT=1`).
- `tests/sauvegardes.test.ts`: 29, plus 2 opt-in. Text guards on every script and `bash -n`;
  the pull's pure functions dot-sourced into Windows PowerShell 5.1; the nightly script run for
  real in a throwaway container (test key, xattrs, fake `docker` for pg_dump): 2 new, then 0
  new, then 1 to the bin, sha256 and `user.supabase.content-type` identical after decrypt and
  extract, manifest, no whole-volume archive, 600 permissions, and the watchdog reading the
  result; the no-key fallback; the drill's file checks on fixed lists. Red: `--xattrs` removed
  (TYPE missing), the unchanged-file skip broken (second run re-encrypts), the drill blind to
  missing files, the pull's date pruning disabled: each test failed, files restored byte for
  byte.
  Opt-in `LUMECAV_TEST_EXERCICE=1`, run by hand against the local stack: PASS (59 tables, exact,
  159 s; 585 s under load), and FAIL with one row deleted inside the throwaway only
  (`public.acces : 126 en production, 125 restaurées`, exit 1; live still 126 rows).
- `tests/n8n-lecture.test.ts`: 33, plus 1 opt-in. Graph (error output, every path from it ends
  at 502 or at 200 only through the refused branch, invalid input at 422), the two Code nodes'
  own JavaScript run in a child node process (vm) with the real error shapes, no document or
  key echoed, the carrier list equal to `TRANSPORTEURS`, the importer's text and `bash -n`.
  Red: error output pointed back at `Réponse` (2 red); `continueRegularOutput` plus invalid
  input to `Réponse` (2 red); the stored regex had lost its backslashes and a real
  backspace character (the test caught it before any run). Opt-in `LUMECAV_TEST_N8N=1`: the
  workflow imported into a throwaway n8n 2.40.5 with dummy credentials under the VPS ids and a
  Mistral stub inside the container: 403 without secret, 422, 200 read, 502 for 401, 403, 429,
  500, 503, timeout and reset, 200 refused for 400, 413 and 422, no key in any answer, and the
  CLI facts the importer relies on (93 s). Red: the same run on the HEAD workflow fails with
  the bug itself in the diff: 401, 403, 429, 500, 503, timeout and reset all answered HTTP 200
  `{ erreur: 'lecture impossible' }` (n8n's own messages such as "Authorization failed -
  please check your credentials" as detail), and the invalid input 200 instead of 422.
- Typecheck and eslint clean on my TypeScript files. `bash -n` clean on every shell script.

## VPS steps (in order; nothing destructive)

1. Read only, one session, before deploying:
   `ssh root@72.62.233.218 'df -h / /var/lib/docker; du -sh /opt/lumecav/supabase/volumes/storage /var/backups/lumecav'`
2. Deploy (standing permission), after the orchestrator has merged the other lanes'
   `docker-compose.override.yml` environment snippets (their function folders need no install
   snippet any more): `bash deploy/deploy.sh root@72.62.233.218`. It applies 0741, installs
   every edge function folder, the three scripts, their crons (the watchdog's now at minute 7,
   17 ... 57) and `/etc/lumecav/veille.env`, and ends with a verbose watchdog run.
3. One session right after, to build the first mirror, run the first drill and see every check:
   `ssh root@72.62.233.218 '/opt/lumecav/bin/lumecav-backup.sh; cat /var/backups/lumecav/DERNIERE-SAUVEGARDE.txt; /opt/lumecav/bin/lumecav-exercice.sh; head -n 12 /var/backups/lumecav/exercice-$(date +%F).txt; /opt/lumecav/bin/lumecav-veille.sh --verbeux'`
   Expected until the laptop and the accounts catch up: `rapatriement` alerte (the laptop task
   is disabled) and `deux_facteurs` alerte until Lukasz and Admin enrol TOTP. A drill FAIL
   touches nothing live: read the report.
4. OCR workflow (after step 2, since 0732 widens the carrier check first):
   `ssh root@72.62.233.218 'bash /opt/lumecav/release/deploy/n8n/importer-workflow.sh'`
   (a few seconds without document reading; rolls back by itself if the smoke test fails).
5. Laptop, when the user chooses (elevated PowerShell):
   `powershell -ExecutionPolicy Bypass -File deploy\backup\setup-laptop.ps1`, then
   `Start-ScheduledTask -TaskName LumecavBackupPull` and read `%USERPROFILE%\LumecavBackups\pull.log`.
   Monthly, by hand: `powershell -File deploy\backup\pull-backups.ps1 -Verifier`.
6. Optional, once the accounts exist: fill `VEILLE_SLACK_WEBHOOK` and `VEILLE_PING_URL` in
   `/etc/lumecav/veille.env` (healthchecks.io style ping). The webhook is a Slack incoming
   webhook (Slack, Apps, Incoming Webhooks, for the channel Lukasz picks), separate from the
   CRM's Slack bot: running `deploy/slack-install.sh` does not fill it.

## Changes needed in files I do not own

1. `deploy/README.md`, section "4. Encrypted off-site backups": replace the paragraph starting
   "The CRM cron runs at 03:30 UTC and produces" and the next one ("The laptop pull task
   downloads all") with:
   ```
   The CRM cron runs at 03:30 UTC (`deploy/backup/lumecav-backup.sh`) and produces
   `YYYY-MM-DD.dump.gpg` (database, pg_dump custom format, kept 14 days on the VPS) and the
   encrypted per-file mirror of the storage volume: `stockage/<path>.tar.gpg`, one entry per
   file with its extended attributes (content types), only new files encrypted each night,
   deleted files kept 30 days in `stockage/.corbeille/`, plus the nightly manifest
   `YYYY-MM-DD-stockage.manifeste.gpg`. The n8n cron runs at 03:40 UTC and produces
   `n8n-YYYY-MM-DD.tgz.gpg` (SQLite database, workflows, credentials, and the
   `N8N_ENCRYPTION_KEY` needed to decrypt them), also kept 14 days. Once an encrypted dump
   exists any plaintext `*.sql.gz` fallbacks are removed from the VPS automatically.

   Every Sunday at 05:15 UTC `lumecav-exercice.sh` restores a fresh dump into a throwaway
   container and compares every table's row count and every stored file with production
   (report `exercice-YYYY-MM-DD.txt`, PASS or FAIL). Every 10 minutes (minute 7, 17 ... 57,
   off the other jobs' start minutes) `lumecav-veille.sh` checks disk, backups, containers,
   site, certificate, daily jobs, OCR webhook, 2FA and the drill, and shows what is wrong to
   Admin in a band under the CRM's top bar, once Admin's session has passed its second factor
   (`journalctl -t lumecav-veille` for the history; dead-man ping in `/etc/lumecav/veille.env`,
   empty by default). Server alerts reach Slack only through the watchdog's own incoming
   webhook, `VEILLE_SLACK_WEBHOOK` in that file, empty by default: switching on the CRM's Slack
   bot (`deploy/slack-install.sh`) does not send them.

   The laptop pull task copies only new files daily to `%USERPROFILE%\LumecavBackups\` (one
   ssh listing, one sftp batch), keeps them 60 days, and leaves a receipt on the VPS that the
   watchdog checks. It runs in the background (no window) at 06:00 local time and at every
   logon. Once a month: `powershell -File deploy\backup\pull-backups.ps1 -Verifier`.
   ```
   In the runbook, step 5 expected output becomes
   `# Expected: PATH=... then 30 3 * * * root /opt/lumecav/bin/lumecav-backup.sh >> /var/log/lumecav-backup.log 2>&1`,
   and step 6 expected output becomes
   `# Expected: *.dump.gpg, *-stockage.manifeste.gpg and the stockage/ folder (not *.sql.gz)`.
2. `deploy/README.md`, n8n section: replace "imported with `n8n import:workflow` then
   `n8n publish:workflow --id=LumecavLectureOC` and a restart)" with
   "imported with `bash /opt/lumecav/release/deploy/n8n/importer-workflow.sh` (backs up the
   live version, checks the credential ids and carriers, imports, publishes, restarts n8n,
   smoke-tests, and puts the saved version back when anything fails after the import)". After
   "Answers in the CRM's own shapes (...)." add: "A Mistral outage (bad key, quota, 5xx,
   timeout, or a 400 or 422 about the request rather than the document) answers HTTP 502,
   which the CRM shows as 'Service de lecture indisponible (...). Réessayer plus tard.',
   keeping the file chosen and recording nothing; the person retries. A document Mistral
   refuses (413, 415, or a 400 or 422 that names the document) answers 200 `{ erreur }` and is
   typed by hand."
3. `deploy/ACCESS.md`, "Technical logs": add rows
   `| (cron) lumecav-veille | journalctl -t lumecav-veille: every alert and every return to normal |`,
   `| (cron) lumecav-backup | /var/log/lumecav-backup.log and journalctl -t lumecav-backup |`,
   `| (cron) lumecav-exercice | /var/log/lumecav-exercice.log; reports in /var/backups/lumecav/exercice-*.txt |`,
   and under the `docker ps` example:
   `ssh root@72.62.233.218 /opt/lumecav/bin/lumecav-veille.sh --verbeux   # every check, one line each`.
4. `HANDOFF.md` and `docs/gaps.md`: P1-7, P1-8 and P1-9 built (wave 14), pending the VPS steps
   above; open items: the key passphrase and offline copy (owner), the laptop task
   re-registration (user), the Slack webhook and the dead-man ping account.
5. No change needed in `src/components/index.ts` (Layout imports `./AlertesServeur` directly),
   `src/index.css` (the band has its own `alertes.css`) or `src/lib/types.generated.ts` (the
   hook uses the `as never` escape hatch). remote-install.sh now installs every
   `supabase/functions/<name>/` folder by itself (see "Edge functions in remote-install.sh"):
   the comptes, verifier-fiche and woo-produit lanes' named install blocks are no longer
   needed and should not be merged (harmless if they are: the loop wipes and copies again).
   Their `docker-compose.override.yml` environment lines still are.
6. `deploy/slack-install.sh`, the printed next steps at the end (after "Déposer le jeton ..."
   and in the success path): add one line, so that switching on the CRM's Slack does not look
   like it covers server alerts:
   `echo "   Alertes du serveur : elles ne passent pas par ce bot. Pour les recevoir dans Slack, créer un webhook entrant pour le canal choisi et le mettre dans VEILLE_SLACK_WEBHOOK (/etc/lumecav/veille.env)."`

## Questions for Lukasz

1. When the server has a problem (backup failed, disk almost full, site down), should the
   alert also reach you, or only Saad and Admin? Today: Admin only (the S matrix row).
2. Once Slack exists, which channel should receive the server alerts?
3. The backup key: who sets its passphrase, and where is its offline copy kept (password
   manager, USB stick)? Without it, losing the laptop means losing every backup.
4. Is a free outside monitor (healthchecks.io or UptimeRobot) acceptable? It is the only way to
   learn that the whole VPS is down; it needs an account.

## Known limits

- Without `VEILLE_PING_URL`, nothing tells anyone that the whole VPS is down (the banner lives
  on that VPS).
- The drill proves the dump and restore procedure and the files, not the GPG envelope; the
  envelope check (`-Verifier`) is manual and monthly, because it needs the passphrase.
- The laptop pull was tested for its logic (PowerShell functions) and its syntax, not over the
  network: this lane may not ssh to the VPS. The first scheduled run after re-registration is
  the real test; its log is `pull.log`.
- Mirror entry names show object paths (order ids, file names), root-only on the VPS and in
  the user's profile on the laptop.
- The first drill on the VPS may list more ignorable restore errors than locally (another
  image version); it fails only on a count or file difference.
- The watchdog's container list comes from ACCESS.md (`supabase-envoy`,
  `realtime-dev.supabase-realtime`); a renamed container shows as absent until
  `VEILLE_CONTENEURS` is adjusted in `veille.env`.
- The opt-in container tests (n8n, full drill) take 1.5 to 10 minutes on this laptop and are
  not in the default run.
- A 400 or 422 whose message names neither the document nor the request now answers 502:
  the CRM shows "Service de lecture indisponible (Mistral HTTP 400)" and records nothing. If
  Mistral turns out to refuse real documents with wording the patterns miss (document, pdf,
  image, page, corrupt, decode, file, mime, password, encrypt), widen them in
  `Classer l'échec`; the operator sees the status in the message.
- The n8n backup is recognised only as the process `bash /opt/lumecav/n8n/backup.sh` (how cron
  runs it). A hand run as `./backup.sh` from inside the folder is not, and may raise one
  alert and its return.
- The n8n restore in restore.md was checked against backup.sh and the compose file, not run.
- The drill's host lister was run on a prepared folder in a container, not on the VPS; the
  first VPS drill confirms it (its report names the cause if python3 is missing everywhere).
- Only the backup, the drill and the watchdog lock against themselves; the pre-migration dump
  in remote-install.sh is a separate file and does not take the backup lock.
