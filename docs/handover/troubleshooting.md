# Troubleshooting

Symptom, likely cause, how to confirm, fix. Built from the code's error paths, the watchdog
(`deploy/veille/lumecav-veille.sh`), the deploy scripts, `HANDOFF.md` gotchas and the per-wave
reports. Server commands run from Git Bash with root SSH access; anything that changes
production data needs the owner's yes.

## 1. For users (in the CRM)

| Symptom | Likely cause | Confirm | Fix |
|---|---|---|---|
| A button is grey | A prerequisite is missing (wrong status, file not uploaded, not your step) | Hover it on a computer; on a phone the reason is written under it | Do the missing step, or wait for the person named in the "who is next" block |
| **Retour** says "Rien à annuler" | You have no undoable click left | | Nothing to undo |
| **Retour** says "Impossible: quelqu'un d'autre a agi depuis" | Someone acted on the same order after you | Journal (Lukasz, Admin) | Use **Corriger cette étape** on the step instead |
| **Retour** refused because a message "attend l'envoi" / "était prévu, il ne partira pas", or labels were printed | The action queued something outward (`externe`) | | Use **Corriger cette étape** while the next step has not started |
| "Mot de passe oublié" / cannot sign in | Wrong or forgotten password | | Admin resets it: [operations.md](operations.md) 1.3 |
| Asked for a 6-digit code, phone lost | 2FA factor on a lost phone | | Admin: **Retirer la 2FA (téléphone perdu)**, [operations.md](operations.md) 1.4 |
| An action answers "MFA requise" | Sensitive action (Accès, cancel an order, account actions) needs a TOTP code | | Type the code in the panel that opens; enrol a phone the first time |
| "Service de lecture indisponible (...). Réessayer plus tard." when dropping a quote, invoice or label | n8n or Mistral is down, slow, or the Mistral key/quota failed (HTTP 502/504) | Server: watchdog `lecture_ocr`; `docker logs n8n` | The file stays selected; retry later. Server side see 3 below |
| "Lecture de documents non configurée" | `lire-document` has no n8n URL or secret (HTTP 503) | Server: `/opt/lumecav/n8n/lecture.secret` missing | Restore the file, redeploy (section 3) |
| A document is read as unreadable / fields empty | Mistral refused the document (bad scan, format) | | Type the fields by hand |
| "Aucune commande attendue pour <fournisseur>" when linking a parcel | The order is not yet marked paid (only paid orders wait for parcels) | Order status on Commandes | Karol marks it **Payé**. (A bug with the same message, the supplier read from the label not used, was fixed on 2026-09-29, `docs/guides/premiere-reception/README.md`) |
| Scan answers "Étiquette inconnue" | Bag not in the CRM. J0 (done 2026-10-16) imported S-0001 to S-0889 except Trim CTF Heaven S-0853 to S-0856, which was left out on purpose; carton 4438 and the resins are not in the CRM either. The 47 local bags labelled S-1401 to S-1447 are unknown until the file of [operations.md](operations.md) 6.5 has run. Otherwise a typo or the scanner layout | Type the ID `S-NNNN` by hand to rule out the scanner; check the label is not one of the left-out ones | A left-out bag: it waits for its follow-up ([operations.md](operations.md) 6.4, 6.5). Any other J0 label that answers "Étiquette inconnue": report it with the ID (J0 should contain it) |
| Almost every variety shows "à ramener" (and the Monday "À ramener" list names them all) | After J0 the CRM sees the local as empty: the 47 local bags are not in yet (`v_stock.a_ramener` is `nb_local <= 1 and nb_box > 0`, `0739`) | Server holder: `select valeur from public._compteur where cle = 'sachet'` still 1400 | Run [operations.md](operations.md) 6.5. Wave 15, once deployed, also drops that badge from the Stock table's Alertes column and the variety page (`docs/wave15/lukasz-retours.md`, commit `2cdf9ac`); the "À ramener" lists keep it |
| The scanner types `S)ààà&` instead of `S-0001` | Scanner in US keyboard layout on an AZERTY PC | | The CRM corrects it for known bags and `S-` labels; set the scanner to AZERTY (`docs/etiquettes/README.md`) |
| Stock shows "Inventaire J0 pas encore écrit" | J0 rows not found by the screen. J0 was imported on 2026-10-16, so this should no longer appear | Server holder: the read-only check in [operations.md](operations.md) 6.1 must print `46` | If it prints `46`, reload the page and report it; if `0`, report it at once and do **not** re-run J0 without the owner and the runbook |
| One variety shows 0 or too little | Its bags were left out of J0 (Trim CTF Heaven), or a row of the label list was wrong | Compare with the "Par produit" row of `B2-stock-etiquettes-v3.xlsx` | Correct with an Inventaire row, never by editing bags or the ledger ([operations.md](operations.md) 6.2 and 6.4) |
| Label prints at the wrong size or cut | Printer or Chrome settings | | Zebra stock 98 x 150 mm, margins "Aucune", scale 100 % ([operations.md](operations.md) 5); test with **Relancer l'impression** |
| Nothing came out of the printer | Print dialog cancelled or wrong printer | Toast says "Rien n'est sorti ? « Relancer l'impression »." | **Relancer l'impression** (labels) or **Réimprimer le dernier plan** (box plan); both write nothing |
| Steps 85 / 92 show "Non vérifié : vérification automatique pas encore branchée" | Page checks are off by design until the Mistral cost is approved | | Expected ([operations.md](operations.md) 7) |
| Step 84 saves the link with ID "à retrouver" | WooCommerce key not provided yet | | Expected; later **Retrouver l'ID produit WooCommerce** |
| Nobody receives Slack messages | Slack is not switched on | Journal's Slack line | Expected; Mon poste is the inbox |
| A task does not appear in Mon poste | It refreshes every 30 s while the tab is visible | | Wait or reload |
| An order stays "Réception en cours" | A line is unsettled, a new product not named or not online, samples not evaluated | Open the order's Parcours, step **Clôturée**: it lists every reason and who acts | Do the listed step; **Vérifier la clôture** re-runs the check |
| Photo or video refused before upload | File over 50 MiB or a type the bucket refuses | The screen explains in French | Shorter video, or a JPEG/PNG/PDF/MP4 (`src/lib/medias.ts`, `0714`) |
| Camera does not open | Browser permission denied, or not HTTPS | Browser address bar camera icon | Allow camera and microphone for `lume33.cloud` |
| "Simulation désactivée en production" | A simulation path called on the real clock | | Expected: simulations exist only locally |
| "Mouvements : une ligne ne se modifie pas et ne s'efface pas, corrigez par une ligne inverse" | The stock ledger is append-only | | Add an Inventaire row with a comment (Mouvements, **Ajouter un mouvement (Inventaire)**) |
| "Lignes déjà validées : rechargez la commande" | Someone validated the lines while you edited the draft | | Reload the order |
| "Unexpected Application Error" page | A front-end bug | | Browser back button, screenshot, report with the order and step. (The one seen on 2026-09-29 on the product page from Stock was fixed in `631e3d3`) |
| Screen U: "Parcours indisponible (HTTP 5xx)" | The `parcours` edge function failed | Server: `docker logs supabase-edge-functions` | Server holder redeploys (`deploy.sh` reinstalls the functions) |

## 2. For developers (local stack)

| Symptom | Cause | Fix |
|---|---|---|
| `supabase start`: "network supabase_network_Lumecav not found", then "No such container: supabase_storage_Lumecav" | Docker API newer than CLI 1.226.4 | `export DOCKER_API_VERSION=1.45` (or `setx` once) |
| Start aborts on an unhealthy vector/analytics container | Log collector cannot reach the Docker socket on Windows | Keep `[analytics] enabled = false` in `supabase/config.toml` |
| `npx vite` prints "Missing script: vite"; `npx supabase` prints npm's version | `npx` misresolves on that machine | Use `./node_modules/.bin/vite`, `./node_modules/.bin/vitest`, `./node_modules/supabase/bin/supabase.exe` |
| `supabase start` tears the stack down | A migration failed during start | Fix the migration; iterate with the stack up and `db reset` |
| Storage answers 502 after `db reset` | Kong keeps the old storage container address | `docker restart supabase_kong_Lumecav` |
| Ports 54321/54322 unreachable while containers run | Windows WinNAT reserved 53998 to 54997 | Admin shell: `net stop winnat`, `net start winnat`, restart the stack |
| Screen U "Parcours indisponible (HTTP 503)" locally | `src/domain` not copied into the edge container (or wrong path) | `npm run edge:sync`; outside `E:\Saad\Lumecav` copy to the path `docker inspect supabase_edge_runtime_Lumecav --format '{{.Config.WorkingDir}}'` gives ([setup.md](setup.md) 5) |
| Edge function tests skipped or failing with "Function not found" | The CLI runtime serves only functions present at `supabase start`, or it is stopped | Restart the stack, or serve them separately and set `LUMECAV_FUNCTIONS` (`docs/wave14/comptes.md`, "Serving the function locally") |
| Docker Desktop will not start | CPU virtualization off in BIOS/UEFI (seen on Saad's laptop 2026-10-16) | Enable virtualization and WSL2 |
| Asked for a TOTP code locally after a reset | `db reset` wipes TOTP factors. Since `0744` nobody is forced at sign-in (switch off), but Accès, order cancellation and the Comptes block still need an aal2 session | Enrol a test phone again after each reset. `VITE_MFA_DEV_OFF=1` only lifts the imposed sign-in panels (relevant if `app.reglage_2fa.obligatoire` is turned on locally), never the aal2 gates |
| Signed out of Admin in the browser while tests run | `tests/comptes.test.ts` verifies its own factor for Admin | Expected; sign in again |
| Tests interfere or fail randomly | Two test runs or a manual click-through share one database | Run one suite at a time (`fileParallelism: false`); `db reset` before reviews |
| About 30 type errors after editing a read of `commande_lisible` | View columns are nullable to the generator; `.returns<T>()` annotations removed | Keep `.returns<T>()` with the table's row type (`HANDOFF.md`, wave 7) |
| A migration works incrementally but fails on `db reset` | Hidden dependency on an object created by a later-numbered file, or a duplicate number | Always prove with a clean `db reset`; renumber (`0704`/`0705` precedent) |
| ESLint: "Gate on peutVoir(ecran) / peutModifier(ecran) ..." | A role literal in a comparison | Use the access matrix (decision C2) |
| ESLint: "src/domain must stay dependency free ..." | An import in `src/domain/**` | Move the code out of `src/domain` or pass the data in |
| `npm test` passes but `test:scenario` fails | The scenario needs a fresh database and leaves data behind | `db reset` before and after |
| `python docs/verify.py` not `FINAL: OK` | `docs/brief.html` stale, bad Mermaid, stale version reference or an em dash | Fix `docs/phases/*.md`, rerun `python docs/build.py` |

## 3. Server and deploy

### 3.1 Deploy script messages

| Message | Cause | Fix |
|---|---|---|
| "Key-based SSH to root@... does not work yet, see deploy/README.md" | No key accepted without a prompt | Add your public key to the VPS `authorized_keys`; configure `~/.ssh/config` or `ssh-agent` ([deploy.md](deploy.md) 2) |
| "No backup key: refusing to migrate a live database" | `/etc/lumecav/backup-pubkey.asc` missing | Put the public key back (`deploy/README.md` section 4), deploy again |
| "Backup failed: no migration applied" | The pre-migration `pg_dump` or `gpg` failed (disk, database down) | `df -h`, `docker ps`; fix, deploy again |
| "WARNING: .../lecture.secret missing or empty; document reading answers 503 ..." | n8n shared secret file gone | Recreate it with the value of the n8n credential `lumecav-webhook` (or rotate both, `deploy/README.md` "n8n"), deploy again |
| "WARNING: supabase-auth has no GOTRUE_... / supabase-edge-functions has no N8N_..." | Compose override not loaded | `grep '^COMPOSE_FILE' /opt/lumecav/supabase/.env` must list `docker-compose.override.yml`; deploy again |
| "WARNING: no workerTimeoutMs in ..." / "gateway functions route timeout is ..." | Upstream Supabase files changed shape | Slow document reads may be cut; adapt `remote-install.sh` to the new upstream files |
| `curl` after publish does not print "App answers HTTP 200" | Caddy not serving, certificate or DNS problem | `docker ps`, `docker logs lumecav-caddy`, check the A record |
| A migration error during deploy | The file failed in its transaction (nothing applied, nothing recorded) | Fix the file, prove it with a local `db reset`, deploy again |

### 3.2 Watchdog alerts (Admin band, `lumecav-veille.sh --verbeux`)

| Alert title (French, as shown) | Meaning | Fix |
|---|---|---|
| "Copie hors serveur jamais faite" / "Copie hors serveur en retard" | The laptop pull has never run / not for 3 days. Expected today (task disabled) | Re-register the pull on a company PC ([operations.md](operations.md) 3.4) |
| "Double authentification manquante" | An account the 2FA rule makes mandatory has no verified factor (only possible when `app.reglage_2fa.obligatoire` is true) | That person enrols at next sign-in, or switch the rule off |
| "Sauvegarde de la base trop ancienne" / "en échec" / "trop petite" / "Aucune sauvegarde de la base" | Nightly dump missing, failed or suspiciously small | `tail /var/log/lumecav-backup.log`; run `/opt/lumecav/bin/lumecav-backup.sh` by hand |
| "Sauvegarde de la base en clair" / "Sauvegarde n8n en clair" | The backup public key is missing, so backups are unencrypted | Restore `/etc/lumecav/backup-pubkey.asc` |
| "Sauvegarde des fichiers ..." | Storage mirror failed or late | Same log; check disk |
| "Sauvegarde n8n en échec" / "trop ancienne" | n8n backup failed | `tail /var/log/lumecav-n8n-backup.log` |
| "Conteneur arrêté ou malade" | A container is stopped or unhealthy (critical for `supabase-db`, `lumecav-caddy`, `supabase-envoy`) | `docker ps -a`, `docker logs <name>`, `cd /opt/lumecav/supabase && docker compose up -d` |
| "Site injoignable" / "Connexion impossible" | Home page or `auth/v1/health` not 200 | Caddy and `supabase-auth` logs |
| "Certificat HTTPS bientôt expiré" / "expire" | Caddy did not renew | `docker logs lumecav-caddy`; DNS still pointing at the VPS |
| "Tâches quotidiennes absentes" / "jamais lancées" / "en échec" / "en retard" | pg_cron job `lumecav_jobs_quotidiens` missing, never ran or failed | `select jobname, schedule, active from cron.job;` and `cron.job_run_details`; reapply `0720`/`0732` logic with a corrective migration |
| "Lecture des documents inactive" (404) | OCR workflow `LumecavLectureOC` not published | `bash /opt/lumecav/release/deploy/n8n/importer-workflow.sh` (re-imports the repo version of `lecture-document.json` and publishes it) |
| "Vérification en erreur" | One watchdog check crashed or answered nothing | Run `/opt/lumecav/bin/lumecav-veille.sh --verbeux --seulement <check>` to see that check alone |
| "n8n ne répond pas" | n8n down (it stops briefly at 03:40 for its backup) | `cd /opt/lumecav/n8n && docker compose up -d`, `docker logs n8n` |
| "Lecture des documents sans secret" (critical) | The webhook answers without the shared secret | Check the workflow's header auth credential `lumecav-webhook` in n8n immediately |
| "Exercice de restauration en échec" (critical) / "trop ancien" / "Aucun exercice" | The weekly restore drill failed or did not run | Read `/var/backups/lumecav/exercice-<date>.txt` (line 2 summary); run `/opt/lumecav/bin/lumecav-exercice.sh` by hand |
| "Disque presque plein" / "Disque plein" | Over 85 % / 95 % on `/` or `/var/lib/docker` | Clean old images (`docker image prune`), check backup sizes |
| "Envoi Slack bloqué" | Only once Slack is on: messages waiting more than 15 minutes | Journal's Slack line, n8n executions; kill switch `update app.slack_reglage set actif = false;` |
| "Export des ventes en échec" | Only once the sales export runs: n8n workflow `LumecavVentesExp` errors | n8n executions; set its `Réglages` mode to `arret` |

### 3.3 Other production problems

| Symptom | Cause | Fix |
|---|---|---|
| All n8n credentials unusable after an n8n rebuild | `N8N_ENCRYPTION_KEY` in `/opt/lumecav/n8n/.env` changed or lost | Restore the n8n backup with its `.env` (`deploy/backup/restore.md` section 5), or re-enter every credential |
| OCR fails with an n8n error about the Mistral credential | `mistral-key` missing or invalid (no script creates it) | Re-enter the Mistral API key in the n8n editor through the tunnel |
| Old bookmarks open nothing | `72.62.233.218` and `72-62-233-218.sslip.io` no longer serve the CRM | Use `https://lume33.cloud` |
| Everyone logged out at once | The site origin changed (`LUMECAV_HOST`) | Expected once per change |
| An encrypted backup cannot be decrypted | Private key `lumecav-backup@local` not on this machine | Import the private key (`gpg --import`); without it the backups are unreadable |
| A J0 run refuses: "J0 import refused: J0 was already written" or "... of its label IDs already exist" | J0 already ran on 2026-10-16 | Expected: J0 is one-time. Never force it or edit the guard; use Inventaire rows ([operations.md](operations.md) 6) |
| `python deploy/stock-j0.py` on this repo's `main` refuses `B2-stock-etiquettes-v3.xlsx` or reads the wrong sheets, or has no `--ramenes-local` | The copy here is the v2-3 version; the v3 version is in the seven commits not yet in this copy ([README.md](README.md)) | Get those commits; do not adapt the old file again |
| The 47-bag file stops on its counter guard | The CRM printed labels since J0, so `_compteur` `sachet` is no longer 1400 | Its listing 0 (`compteur_avant`) | Stop: the CRM has handed out S-1401 upward to new bags, the numbers generated for the 47 local labels. Nothing in the sources covers this case (unverified); do not move the counter by hand without the owner and a plan |
