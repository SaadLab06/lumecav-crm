# HANDOFF: LUMECAV CRM, resume here

Last updated 2026-10-20: **drag and drop on upload areas** (wave row 18). Before that, 2026-10-19: **coded bag labels (0747)** and **variety rename and batch change** (0746) deployed, after **wave 15 deployed** (Lukasz's retours du box and coded Annuler, 0745) after the **J0 import** of 2026-10-16 (label list v3, 885 bags, plus the 47 local bags on 2026-10-17; see "J0 done 2026-10-16"
below). Before that, 2026-09-29 after wave 14 (deployed and LIVE, post-deploy VPS steps done), on
branch `master` (pushed to the private repo SaadLab06/lumecav-crm, branch `main`).

Read this first, then `PLAN.md`. This file is the live status; `PLAN.md` is the contract
and does not change much. If the two disagree, this file is newer.

---

## What this project is

A 1:1 reimplementation of the clickable HTML mockup `crm-lumecav-maquette-31.html` as a
local React + self-hosted Supabase app. Same 21 screens keyed A to U, same French labels,
same flows, same state machines, same permission matrix. The acceptance bar in the user's
own words: they must not be able to tell the React app apart from the mockup, except that
data now persists in Postgres and is shared between users.

Everything runs locally. No Supabase Cloud, no paid services, no deploy config. Every
choice has to stay portable to a docker-compose on a VPS with env-var changes only.

Source-of-truth documents, saved verbatim in `docs/reference/sources/` (checksums in its
README; new versions land in `C:\Users\LENOVO\Downloads\` first, copy them in):
- `phase-a-crm-horizontal-v2-58-2.html`, the behaviour contract, 116 numbered steps
- `crm-lumecav-maquette-31.html`, the UI contract, 21 screens, 2733 lines
- `pipeline-stock-v1-10.html` and `crm-stock-maquette-06.html`, the stock contract since
  wave 13: they win over v2-58 for stock (phases D and E)

All are very slow to `grep` because single lines run to tens of thousands of characters.
Use `sed -n 'START,ENDp'`, never plain `grep`. Verbatim extracts are already pulled out
under `docs/reference/`; read `docs/reference/README.md` first, it maps every extract line
back to its original line number and indexes all 38 render functions by screen.

Lukasz ships new numbered spec versions from time to time: confirm you are reading the
highest version number present. `docs/changelog.md` tracks what changed between versions.

---

## Current state: wave 14 deployed and LIVE at https://lume33.cloud (domain since 2026-09-29, sslip.io before; real date, demo data purged 2026-09-25, test data removed 2026-09-28)

| Wave | What | Status |
|---|---|---|
| 0 | `PLAN.md` | done, approved |
| 1 | Schema, seed, app shell, router, primitives, adapters | done |
| 2 | Screens A B C D, E F G H I J O, K, L M N P | done |
| 3 | Q R S T U, derived Parcours, undo, 13 corrections | done |
| 4 | Code review and screen-by-screen fidelity check | done, both FAIL |
| 5 | Fix the 16 review findings and the fidelity blocker | done |
| 5b | Edge Function 503 fixed, `.env.local`, local dashboard | done |
| 6 | Re-review and re-verify after wave 5 | done, **both FAIL** |
| 7 | Fix the blocker and the functional slips | done, see below |
| 8 | Fidelity backlog, U6, C2 pass, storage bucket, deploy kit | done, both lanes **PASS** |
| 9 | Deploy to the VPS (Hostinger KVM 4, Ubuntu 24.04, fresh OS) | done 2026-09-23, verified end to end |
| 10 | Security audit phase 2 (d6616c7), OCR through n8n (b013020), wave 10 (507a305): invoice OCR on C, real clock, go-live script, OCR hardening | done 2026-09-25, deployed, go-live run (backup `/var/backups/lumecav/avant-mise-en-service-2026-09-25-1649.sql.gz`) |
| 11 | Who-is-next block, real photo and video capture with review, 0722 f_video_fichier, 0723 access closed by default, Drive/WordPress/Slack research, gap list | done 2026-09-26, deployed |
| 12 | Phone layout, simulation buttons closed on production (0724), next person named in the block, test-data cleanup script | done 2026-09-26, deployed |
| 13 | Stock switched to the stock pipeline v10 (0725 to 0729): append-only ledger, v_stock / v_reachat, export, SAV, customer returns, J0 tool | done 2026-09-27, deployed (backup `/var/backups/lumecav/avant-migration-2026-09-27-115009.dump.gpg`); **J0 imported 2026-10-16** (885 bags, 265,000 g) |
| 14 | The `docs/gaps.md` list (0730 to 0743): Slack drain, WooCommerce ID lookup and sales pull, honest page checks, labels and box plan printed, scan field, reminders and closure, passwords and mandatory TOTP, watchdog, restorable backups, OCR outage, dates hidden, phone details | done 2026-09-29, deployed (commits f35261f, 9a86d42 for L-4); VPS steps 2, 3, 5, 6, 7 done |
| 15 | Lukasz's requests of 2026-10-16 (0745, `docs/wave15/lukasz-retours.md`): Stock tab "Retours du box" and "Derniers retours" on Scan (history of box to local scans, from `action_log`, 6 months), "Annuler" behind a code (default 123, bcrypt in `app.reglage_retour_box`), the "à ramener du box" badge removed from the Stock table and the variety page | done 2026-10-17, deployed (commits 355d542, 2cdf9ac); live rehearsal `deploy/rehearsal-0745.sql` 25/25 OK and rolled back; backup `/var/backups/lumecav/avant-migration-2026-10-17-084702.dump.gpg`. pgTAP `16_retours_box_test.sql` ran only in PGlite (no Docker on the laptop): run it on the next `supabase test db` |
| 16 | Saad, 2026-10-19 (0746): rename a variety and change a batch everywhere (`l_renommer_variete`, `l_changer_batch`; the ledger trigger lets an UPDATE through only under `app.renommer` and only for `ref_cbdoo`), "Nom et batch" block and "Réimprimer les étiquettes" on the variety page, a search box on the Stock list, the "À ramener" list removed from Scan. Lukasz's renames applied: Watermelon Haze -> Tangerine Dream (56 bags), Lokal -> Cannadiesel (77 bags) | done 2026-10-19, deployed (commit f55426a); live rehearsal `deploy/rehearsal-0746.sql` 20/20 OK and rolled back; renames `deploy/renommages-2026-10-19.out`; backup `/var/backups/lumecav/avant-migration-2026-10-19-111736.dump.gpg`. Not run: DB-backed vitest and pgTAP (Docker down on the laptop). New labels: `docs/etiquettes/etiquettes-zebra-cannadiesel.pdf`, `etiquettes-zebra-tangerine-dream.pdf` (same QR, not committed) |
| 17 | Lukasz, 2026-10-19: stickers no longer tell how many bags exist. 0747 gives every bag a random six-letter code in `sachet.qr` (18 letters identical in AZERTY and QWERTY, none read as a digit; a trigger gives new bags one); the label prints and its QR holds that code, no S- number, no n/N (`codeEtiquette`, `contenuSachet`). The S- ID stays the internal key and old S- labels still scan (scans match id or qr). Also: deploys keep earlier builds' assets 30 days and the app reloads once on a missing chunk ("Failed to fetch dynamically imported module") | done 2026-10-19, deployed; rehearsal `deploy/rehearsal-0747.sql` 9/9 OK, rolled back; backup `/var/backups/lumecav/avant-migration-2026-10-19-192317.dump.gpg`. New stickers for the 932 bags: `docs/etiquettes/etiquettes-zebra-codes-box.pdf` (884) and `-local.pdf` (48) in old S- order, with `correspondance-codes-*.csv` (not committed, rebuild from the database) |
| 18 | Gauthier, 2026-10-21, on [TK/I] Teriyaki Sauce: "j'ai bien un truc à faire (le lien de la fiche WordPress), pourtant le récapitulatif en haut me dit que j'ai rien à faire". Since 0750 a Réf. Fournisseur may hold its own code in brackets ("[TK/I] Teriyaki Sauce"), so a step title reads "[[TK/I] Teriyaki Sauce] Fiche rédigée", and `dispoDe` cut the prefix up to the first "]": no product-sheet step of such a line was ever yellow (Nom validé, Fiche rédigée, Photos OK, prices, En ligne, Terminé), for Gauthier, Karol and Lukasz alike. It now cuts the exact "[ref] " prefix. The step ribbon showed "[TK/I" for such a group: it shows "TK/I". Also seen: the TK/I line's Réf. CBDOO was "WENEED -  TERIYAKI SAUCE" with two spaces: LUMECAV proposed it with one at 11:07 (stock entered under it), Gauthier validated it with two at 11:40 (`k_nom_valide` trims the ends only), which left an empty one-space variety and blocked the variety page's rename ("déjà pris"). Fixed on the live database the same day as Admin: the empty variety's two ledger rows (+1000, -1000) folded into the real one, its blank reference row deleted, then `l_renommer_variete` to "WENEED - TERIYAKI SAUCE" (rehearsed and rolled back first). Open: `k_nom_valide` and `c_ligne_corriger` should collapse inner spaces like `l_renommer_variete` does | done 2026-10-21; `tests/parcours.test.ts` 3 new tests red before the fix, 132/132 with `suite-etapes` and `etiquette` |
| 18 | Lukasz, 2026-10-21, testing CMD-2026-001 as LUMECAV: "when I finish this page there is no yellow button to move next step", "I clicked here and nothing happen for next step". Inside the Parcours, "Proposer ce nom" / "Choisir ce nom" (`NomsProposes.tsx`) and the verdict's "Imprimer les étiquettes" (`ControleQualite.tsx`) opened screens H and J alone, which never move on. Embedded, they now stay in U, and U moves on by itself as the spec says ("le Parcours passe à l'étape suivante du produit, puis au produit suivant"): when the step on screen goes from not done to done after a write made on that screen, `AvanceAuto` (`Parcours.tsx`, armed by `useIsMutating`, disarmed by a correction so its Retour moves nothing, and never by a stale cache refetched) goes to `prochaineEtape` (`src/domain/parcours.ts`: the step right after when the person may act on it, so Lukasz gets LUMECAV's labels after its control; else their next yellow step after it, else before it). A done step also gets a yellow "Étape suivante" at the bottom (the next step, like the arrow). Screen H alone shows its yellow "Imprimer les étiquettes" at the top and again at the end; screen J alone for one line goes back to the order's Parcours after "Tous les sachets sont étiquetés" (not when opened from a batch or a reception). Labels (Lukasz, 2026-10-20, "increase the size of batch"): the batch grows from the name's size into the room under the name, up to `TAILLE_BATCH_MAX` (76 pt on the CMD-2026-001 labels instead of 38 to 47), the name keeps its J0 size, the QR may take the 1.5 mm module; `docs/etiquettes/generer.py` is unchanged. Front only, no migration. The batches of CMD-2026-001 are set (both Solero 5000, both Teriyaki 5001) | done 2026-10-21; `tests/parcours.test.ts` and `tests/etiquette.test.ts` 105/105, new assertions red on the old code by construction; reviewed (4 findings, all fixed). Not run: DB-backed vitest (Docker down) |
| 18 | Lukasz, 2026-10-20, "it's still the wrong batch": 0753. CMD-2026-001 was paid before batches started at 5000, so it holds 143 to 146, and the batch was frozen in reception. Now the Batch is corrected in reception like the Réf. CBDOO: bags, fin de sachet rows and the name proposal follow, a typed number moves the counter past it, two lines may share it. Any name or batch correction after printing re-arms the col 75 reprint even after an earlier one (open "Recoller" task closed, a fresh one on reprint); a write that changes nothing does nothing. The QC screen showed "Nom à définir" on every new product (`ControleQualite.tsx`): it shows the name when there is one | done 2026-10-20, deployed; rehearsal `deploy/rehearsal-0753.sql` 18/18, rolled back. Open: Lukasz sets the batches of CMD-2026-001 (both Solero lines on one number, both Teriyaki on another), LUMECAV reprints 143 and 144 |
| 18 | Lukasz, 2026-10-20: 0752, the Batch chosen at the first step. The B3 draft has a Batch field per line; empty, it shows what payment will give (`batchsProposes`, `src/screens/commandes/regles.ts`: a known product's last batch plus a letter, else the next numbers after `public.dernier_batch()` and after any number typed). c_payer keeps a typed batch, never spends a number on it, moves the counter past a typed number above it, and fills empty lines in screen order. Two lines may share a batch (big and small buds), nothing refuses it. Lines now keep the quote's order (`created_at` default `clock_timestamp()`, `id` as tiebreak on screen and at payment: one quote's lines all had the same `created_at`). `aFaireFiches` counts a person's own sheets (`estSonEtape`), not every sheet Lukasz may act on since 0751 | done 2026-10-20, deployed; rehearsal `deploy/rehearsal-0752.sql` 15/15, rolled back; `tests/commandes.test.ts` proven red first. Known: `tests/plan-box.test.ts` and `tests/retours-box.test.ts` each fail one source-text assertion on `src/screens/stock/*` since `a2e4aac`/`f55426a` (not touched here) |
| 18 | Lukasz, 2026-10-20, on CMD-2026-001 in reception: 0751. "I must have all access": Lukasz has Admin's level on every screen (Scan M and Accès S were "rien"/"voir") and passes every step's actor list (`peutAgir`, `src/domain/parcours.ts`, used by `Btn`); his own steps still decide where an order opens and "Rien à faire pour vous" (`estSonEtape`). "It didn't take the new name": bags now take the line's name as soon as it is given (S-1448 of batch 143 was left without one, fixed), a bag's "Réimprimer" reads the bag back before printing. In reception a line's Réf. CBDOO can be corrected, not only given ("Small" forgotten on the small buds): bags follow, printed labels get the col 75 reprint ("à réimprimer avec la Réf. CBDOO ..."), the stock Réception moves to the new name; refused when empty or once a new product's sheet validated a name. Label layout unchanged (batch printed under the name, as on the J0 labels) | done 2026-10-20, deployed; rehearsal `deploy/rehearsal-0751.sql` 26/26, rolled back; `tests/parcours.test.ts` proven red first. Open: Lukasz renames 143 and 145 with "Small", LUMECAV reprints 143 and re-sticks |
| 18 | Lukasz, 2026-10-20, on CMD-2026-001 in reception: 0750. The Réf. Fournisseur keeps only its first part ("[TK/I/S] Teriyaki Sauce Small", no "Dried biomass from..."): cut at the first " - " when a quote or invoice is read (`refCourte`, `src/adapters/ai.ts`) and on the 4 stored lines, one Journal row each, supplier code unchanged. In reception a new product without a Réf. CBDOO can be named too (0748 allowed "non" lines only), not yellow, placeholder "Nom à proposer"; Gauthier's sheet keeps its course | done 2026-10-20, deployed; rehearsal `deploy/rehearsal-0750.sql` 12/12, rolled back; `tests/ai-lecture.test.ts` proven red first |
| 18 | Lukasz, 2026-10-20, on the first real order CMD-2026-001: 0748 (supplier / IBAN compared normalised, shipping lines dropped at reading, products matched on the supplier code `[SC/I]`, a "non" line nameable in reception) and 0749 (Réf. CBDOO chosen on the order for every line, yellow, suggestions from stock + `public.catalogue_site`; quote lines recognised from the cbdoo.fr catalogue; payment keeps the chosen name; Gauthier's validation accepts it; naming a printed line arms the reprint; batches from 5000; yellow "Imprimer les étiquettes" after QC; "En attente de Lukasz" panels Admin only) | done 2026-10-20, deployed; rehearsals `deploy/rehearsal-0748.sql` 13/13 and `-0749.sql` 23/23, rolled back. Catalogue loaded (481 products, 244 varieties): re-run `python deploy/catalogue-site.py <file.sql>` then apply it when the site gets new products. Open: Lukasz names the two Solero lines of CMD-2026-001 and reprints the Solero Small labels |
| 18 | Lukasz, 2026-10-20: dropping a devis on "Déposer le devis" did nothing (the area was a click-only button). `useDepot` (`src/lib/depot.ts`) takes a dragged file on B1, on the C4 invoice area and in `ChoixMedia` (every `FileField`), through the same checks as a picked file; the area turns pale yellow under the file. A file dropped beside an area no longer opens in the tab (`bloquerDepotHorsZone`, `src/main.tsx`). Front only, no migration. CMD-2026-001 (his first real order, Facture mode, Global Trust Agriculture SA, 4635 €) was read correctly by the OCR and sits at B3 | done 2026-10-20, deployed; `tests/depot.test.ts` |

### Wave 14, 2026-09-29: the gap list

Plan `docs/wave14/scout.json`, one report per lane in `docs/wave14/` (`slack.md`, `woo.md`,
`impression.md`, `scan.md`, `flow.md`, `comptes.md`, `ops.md`, `secu.md`), then
`integration.md` (the snippets each lane could not apply itself) and `docs-pass.md`. Each lane
was reviewed on two lenses and fixed, and every new guard was seen red. **Deployed
2026-09-29.** Gates on a clean `supabase db reset` (58 migrations in order): pgTAP 15 files /
1697 PASS, vitest 44 files / 1179 passed with every edge function served
(`LUMECAV_FUNCTIONS` set; 4 skips need pg_cron), scenario 54, `tsc`, `eslint`, build, docs
`verify.py` OK. L-4 done after the gates (vite 6, vitest 4, react-router-dom 7, gates re-run).
On the VPS after the deploy: cron jobs `lumecav_jobs_quotidiens` and `lumecav_purge_historique`
present, 58 migrations, sachet counter 1400, `comptes` answers 401 "Connexion requise"; first
storage mirror; restore drill PASS (73 tables, 432 rows identical); OCR workflow re-imported
(live copy saved as `LumecavLectureOC-avant-2026-09-29-102806.json`); `woo-install.sh` run
(JWT, gateway `supabase-envoy`, credential, three workflows imported inactive). Watchdog: all
ok except `deux_facteurs` (Admin, Lukasz) and `rapatriement` (laptop task disabled), both
waiting on people. Status per row in `docs/gaps.md`.

What each gap id now does:

- **P0-1 Slack drain: built, OFF until Lukasz's workspace and bot token.** Every minute n8n
  (`slack-envoi.json`) reserves queued rows with `notif_reserver`, posts them, and records
  Slack's answer with `notif_marquer`, as the NOLOGIN role `lumecav_notif` (0730). Channels and
  mentions map in `app.slack_canal` / `app.slack_membre`, product threads (field 44) live in
  `app.slack_fil`. `app.slack_activer(url)` goes live and skips the backlog; kill switch
  `update app.slack_reglage set actif = false;`. The Journal (R) shows a grey, green or orange
  Slack line. `deploy/slack-install.sh` installs it and never switches Slack on.
- **P0-3 labels:** screen J prints Zebra 98 x 150 labels (EtiquetteZebra, in-page
  window.print); new bags S-1401 upward, never below (0738, counter `_compteur` 'sachet'), QR =
  ID. **P3-2:** box plan recorded on the v10 à ramener rule and printed on A4 with a reprint
  (0739); col 107 list aligned and independent of the caller's role.
- **P0-6 sales export and P1-1 WooCommerce ID lookup: built, OFF until the read-only key.**
  Sales (LU-13): the n8n workflow `ventes-export` pulls WooCommerce orders marked exported and
  writes them through `vente_export_lot` as the role `webhook_ventes` (0736). Installed at rest
  (mode `arret`); needs the read-only WooCommerce key, the export marker, the grams attribute
  and Lukasz's go (J0 done 2026-10-16; `docs/wave14/woo.md`, "Mise en service"). Step 84 never
  invents an ID (`fiche_produit.id_woo_verifie`, only verified IDs match sales): without the key a link is
  saved with the ID `à retrouver`, and "Retrouver l'ID produit WooCommerce" fixes each live
  sheet once the key is in. `deploy/woo-install.sh` once after the deploy
  (`--renouveler-jeton` rotates the sales token).
- **P1-2 page checks: an honest `Non vérifié`, the real check built and OFF.** Steps 85 and
  92 show `Non vérifié` until `verifier-fiche` and its workflow are switched on (0737); old
  green OKs read `Non vérifié : vérification non faite`. Waits on the Mistral cost approval,
  the carousel marker and LU-20. **P0-7** (simulation buttons) stays closed since 0724.
- **P1-3 reminders.** 0732 `app.job_relances`: steps 24 (late parcel), 25 (missing invoice) and
  93 (sheet status unchanged) open their task and queue their message the day after, then
  every 2 days; triggers close them when the reason goes away. `jobs_quotidiens` isolates a
  failing reminder run (Journal "Relances non faites") so the stock alerts still commit.
- **P1-4 Mon poste refresh.** Tasks and the Nav badge poll every 30 s while the tab is
  visible and refetch on focus. No Realtime (`PLAN.md` R9).
- **P1-5 password change and Admin reset.** Top bar "Mot de passe". Accès, block Comptes
  (Admin at aal2, never on its own account): "Réinitialiser le mot de passe" (provisional,
  changed at next sign-in), "Retirer la 2FA (téléphone perdu)", "Demander un nouveau mot de
  passe". Edge function `comptes` (0740). The sign-in form says a forgotten password goes to
  Admin. Self-service reset by email stays deferred (real addresses and SMTP).
- **P1-6 TOTP mandatory for Lukasz and Admin.** `app.mfa_obligatoire(role)` (S modifier, or B
  and C modifier): enrolment, then the code at every sign-in, in panels that close only by
  signing out. Enforced by the client; the server keeps its aal2 gates. **Switched off on
  2026-09-29 by the user's decision (0744, applied on the VPS by the user the same day):**
  `app.reglage_2fa.obligatoire` defaults to false, so nobody is forced at sign-in; sensitive
  actions still ask for the code as before wave 14. Back on with
  `update app.reglage_2fa set obligatoire = true;`.
- **P1-7 watchdog.** `deploy/veille/lumecav-veille.sh` every 10 minutes (minute 7, 17 ... 57),
  14 checks (disk, the three backups, containers, site, certificate, daily jobs, OCR webhook,
  2FA, drill, laptop pull, Slack drain, sales export), shown to Admin at aal2 in a band under
  the top bar (0741 `veille_alertes()`), syslog on each transition. Its Slack incoming webhook
  and dead-man ping are empty by default.
- **P1-8 incremental backups and restore drill.** `deploy/backup/lumecav-backup.sh`: encrypted
  per-file storage mirror that keeps content types (`stockage/`, new files only, nightly
  manifest). `lumecav-exercice.sh` restores the dump into a throwaway container every Sunday at
  05:15 UTC and compares every table and file (`exercice-*.txt`). The laptop pull fetches new
  files only, in the background. Restore: `deploy/backup/restore.md`.
- **P1-9 an OCR outage is no longer recorded as unreadable.** `lecture-document.json` answers
  502 on a Mistral outage; the CRM says "Service de lecture indisponible (...). Réessayer plus
  tard.", keeps the file and records nothing. Installed with `deploy/n8n/importer-workflow.sh`
  (backup, checks, import, publish, restart, smoke test, rollback).
- **P1-10 closure.** The spec's rule stays (a returned new product still needs its name). The
  Clôturée step lists every reason the order cannot close and who acts, and "Vérifier la
  clôture" runs step 80 at once. 0733 closes the order when a name is validated or a sheet goes
  En ligne or Terminé (nothing did before) and refuses "Corriger le nom" on a Clôturée order.
- **P1-11** the step 18 and 48 toasts say what the server really creates.
- **P1-12 scanner field.** Screen M: one field for a keyboard-wedge scanner (burst detection,
  AZERTY text corrected only toward a known bag or `S-NNNN`) and a camera button where the
  browser reads QR codes itself (Chrome on Android). The Sac entamé field reads a scan the same
  way. The hardware (P2-5) is Lukasz's.
- **P3-3** (a) the comparisons freeze `dernier` and Débloquer recomputes them, (b) a scan
  clears the reorder flags only for a bag of a lot printed since (both 0734), (c) screen K's
  `qui` lists come from one table (`QUI_CLIC_FICHE`).
- **P3-4.** F8 closed (0735 trigger, plus the client half). Dates hidden from Gauthier and Jay
  (0742: label dates, expected delivery, the three insert timestamps; LUMECAV also loses two
  creation timestamps), and the Parcours payload no longer carries the delivery date and
  tracking off the parcel step. **L-4 (dependency bump) done 2026-09-29**: vite 6, vitest 4, react-router-dom 7, CLI still 1.226.4 (tar overridden), `npm audit` 0.
- **P3-5 retention.** 0731, weekly: Slack rows sent or given up deleted after 90 days,
  `action_log` after 6 months, Journal and tasks never.
- **P3-7.** Step 93: 1 day, then every 2 days. Step 29: DPD, UPS, DHL and MONDIAL RELAY join
  the three carriers. Step 35: "colis attendu depuis N jours", orange from day 15.
- **Phone details (W12-tel).** Below 760 px a grey button says why under it, the top bar's
  refused Retour too, and the menu row scrolls to the current entry. Desktop unchanged.
- **Retour while Slack is off (0743).** Still refused for an action that queued a message, but
  the reason says `attend l'envoi` or `était prévu, il ne partira pas` instead of claiming a
  message left; step 63's Journal row says `thread Slack produit demandé`.
- **J0 done 2026-10-16.** `deploy/stock-j0.py` (S-1401 floor, box bags carry
  `plan_id = 'J0'`, `--expect-bags` / `--expect-grams`, one file that rehearses and imports only
  with `-v executer_j0=1`), runbook `deploy/stock-j0.md`, all 1393 Zebra labels with
  `docs/etiquettes/generer.py --zebra-tous`. **2026-10-16: the tool reads the label list v3**
  (`B2-stock-etiquettes-v3.xlsx`, 889 bags, Box 1 / Box 2 and Emplacement stored in
  `sachet.emplacement`), selftest green. **Rehearsed on the VPS 2026-10-16, rolled back** (run by
  the user; file sha256 `4f00029b...81acfa`, placeholder Trim CTF Heaven weights): VPS empty of
  stock before (0 bags, 0 references, 0 mouvements, counter 1400); 889 bags, Box 1 366 /
  106,455 g, Box 2 523 / 160,500 g; listings 2 to 4 empty. The local stack is down (CPU
  virtualization off). **Same day, decided by Saad in place of Lukasz's answers** (runbook,
  "Decided by Saad 2026-10-16"): J0 dated 2026-10-16, Trim CTF Heaven left out (`--sans`, no
  invented weight), the 47 unlabelled local bags and carton 4438 / resins left out as
  follow-ups, Emplacement verbatim and not LU-06. Final file `deploy/stock-j0.sql` (gitignored,
  sha256 `bf87df4f...9da7d8b`): 885 bags, 265,000 g, Box 1 362 / 104,500 g, Box 2 523 /
  160,500 g, 46 references. **Imported by the user around 16:25 (UTC+1) on 2026-10-16** from Git
  Bash: backup ("base ok, stockage ok"), final rehearsal (ROLLBACK), then the import (no error,
  listing 1 as above, listings 2 to 4 empty, `lignes_j0` = 46, COMMIT). Runbook, "Rehearsals and
  runs on record". Open follow-ups: Trim CTF Heaven S-0853 to S-0856 (weigh, confirm name and
  batch, add); carton 4438 and the resins (label, add). Each one is an Inventaire row with its
  bags, never an edit of J0. **The 47 unlabelled local bags**: decided by Saad 2026-10-16 as full
  bags S-1401 to S-1447, En stock local, counter 1400 to 1447, one Inventaire row per variety as
  J0 writes them; file `deploy/stock-j0-local.sql` (gitignored, sha256 `b7ba9e3f...c9a2d4`).
  **Imported by the user 2026-10-17**: 47 bags, 16,250 g, 18 Inventaire rows (N° 65 to 82, the
  rehearsal's rolled-back numbers 47 to 64 are a harmless sequence gap), counter 1447 so the next
  CRM bag is S-1448, "À ramener" down from 46 varieties to 31. Labels to print and stick:
  `docs/etiquettes/etiquettes-zebra-ramenes-s-1401-a-s-1447.pdf`.

| Migration | Lane | What |
|---|---|---|
| 0730_slack_envoi | slack | outbox columns on `notification`; `app.slack_reglage`, `slack_canal`, `slack_membre`, `slack_fil`; role `lumecav_notif`; `notif_reserver`, `notif_marquer`, `app.slack_activer`, `slack_etat` |
| 0731_retention_historique | slack | `app.purger_historique`; cron `lumecav_purge_historique`, Sunday 04:30 UTC |
| 0732_relances | flow | `app.relance_due`, `app.job_relances`, two closing triggers; `jobs_quotidiens` and `jour_suivant_impl` call it; carrier check widened |
| 0733_cloture_retour | flow | deferred trigger `fiche_cloture`; `k_corriger_fiche` refuses the name correction on a Clôturée order |
| 0734_comparaisons_scan_local | flow | `app.calc_comparaisons`; `b3_valider_lignes`, `c_debloquer`, `m_scan_local` redefined |
| 0735_brouillon_verrou | flow | F8: trigger `ligne_brouillon_verrou` |
| 0736_ventes_woo | woo | `fiche_produit.id_woo_verifie`; `k_fiche_redigee`, `k_lien_modifier` with `p_id_verifie`; `k_id_woo_retrouve`; role `webhook_ventes`, `app.webhook_ventes_jeton`, `app.est_webhook`; `vente_export_lot`; `vente_export`, `app.refs_export` and the simulation guard redefined |
| 0737_verif_ia | woo | `k_verif_ia`, `k_controle2` re-created (`verifie`, `raison`, `non_verifies`); `app.auteur_verification` |
| 0738_sachet_numero | impression | counter `sachet`, `app.nouvel_id_sachet`; `j_imprimer` redefined |
| 0739_plan_box_v10 | impression | `l_plan_box_impl`, `app.job_a_ramener` on the v10 rule |
| 0740_comptes_2fa | comptes | `app.mfa_obligatoire`, `app.mdp_a_changer`; `mon_compte_etat`, `mot_de_passe_change`, `mfa_journal`, `s_compte_*`, `comptes_etat` |
| 0741_veille | ops | `app.veille`, `app.veille_noter`, `public.veille_alertes` |
| 0742_vues_lisibles_dates | secu | the three `*_lisible` views mask the remaining dates |
| 0743_integration | integration | Retour's Slack wording (`app.retour_refus`, `public.retour`); step 63 Journal text |

Also new: edge functions `comptes`, `woo-produit`, `verifier-fiche` (`remote-install.sh` now
installs every folder under `supabase/functions/`); n8n workflows `slack-envoi`,
`ventes-export`, `woo-produit`, `verification-fiche`, all imported inactive. Scheduled jobs
after this wave: pg_cron `lumecav_jobs_quotidiens` 04:00 UTC daily (now with the reminders) and
`lumecav_purge_historique` Sunday 04:30 UTC (0731); host cron backup 03:30 UTC, n8n backup
03:40 UTC, drill Sunday 05:15 UTC, watchdog every 10 minutes at minute 7; laptop pull 06:00
local and at logon.

**Owner defaults applied** (reversible; how is in each report's "Defaults" section):

- Slack: off until activated; the backlog queued before the first activation is skipped;
  rows sent or given up kept 90 days, the Retour history 6 months, the Journal never pruned;
  an unmapped channel waits a day, then its rows are given up; each message links to the CRM
  once `url_crm` is set. Retour wording option A (refused, but honest).
- Page checks: an honest `Non vérifié`; the real check off until the Mistral cost is approved.
- Labels: new bags from S-1401; the J0 Zebra layout with n/N and no category line; the box
  plan on A4 grouped by product, "Emplacement au box" blank until LU-06; the Monday and
  Thursday "À ramener du box" list on the v10 rule.
- Scan: the browser's own QR reader, no library; J0 box bags carry `plan_id = 'J0'`; a
  US-layout scanner corrected only toward a known bag or the `S-NNNN` format.
- Flow: one open reminder task per person (C5); step 93 the day after then every 2 days, to
  the actor the spec lists; step 29 seven carriers; step 35 orange after 14 days, no message.
- Accounts: TOTP mandatory for Lukasz and Admin; Admin resets a password or removes a lost
  phone at aal2, never on its own account; a reset password is provisional.
- Server alerts go to Admin in the CRM only; Slack only through the watchdog's own webhook.
- Dates hidden from Gauthier and Jay (LUMECAV also loses `commande.created_at` and
  `avoir.created_at`); phones show why a button is grey (option a); the top bar's Retour line
  only for a refused named action.

**Live facts recorded this wave.** On 2026-09-28 the test data (supplier `test`,
CMD-2026-001, REC-2026-001: 121 rows, 7 files) was removed from production with
`deploy/nettoyage-test.sh`, after the user's explicit yes. Backups
`/var/backups/lumecav/avant-nettoyage-2026-09-28-082017*`. Counters were reset, so the next real
order is CMD-2026-001. The same day no account on the VPS had a verified TOTP factor.

**Deploying wave 14, in order** (VPS data changes still need the user's yes):

1. Read-only first: who `app.mfa_obligatoire` will force (`docs/wave14/comptes.md`, VPS step
   1) and what the first 06:00 run will remind (`docs/wave14/flow.md`, VPS step 3). Warn Lukasz
   (authenticator app at his next page load) and Karol (reminders).
2. `bash deploy/deploy.sh root@72.62.233.218`: encrypted pre-migration dump, 0730 to 0743,
   every edge function, the backup, drill and watchdog scripts and crons, then a verbose
   watchdog run. Everyone reloads the CRM.
3. Check: `select jobname, schedule from cron.job` lists `lumecav_jobs_quotidiens | 0 4 * * *`
   and `lumecav_purge_historique | 30 4 * * 0`;
   `select valeur from public._compteur where cle = 'sachet';` gives 1400; the `comptes` curl
   (`docs/wave14/comptes.md`, VPS step 5) answers exactly
   `{"message":"Connexion requise"} HTTP401`.
4. Admin signs in at once and enrols TOTP; Lukasz at his next sign-in. Accès, block Comptes
   shows both "Active".
5. First mirror, first drill and every watchdog check in one session (`docs/wave14/ops.md`,
   VPS step 3). `rapatriement` and `deux_facteurs` alert until the laptop and the accounts
   catch up.
6. OCR workflow: `bash /opt/lumecav/release/deploy/n8n/importer-workflow.sh` (after step 2:
   0732 widens the carrier check first).
7. `bash /opt/lumecav/release/deploy/woo-install.sh` once (sales JWT, gateway, credential
   `lumecav-crm-ventes`, three workflows imported inactive).
8. Only when Lukasz provides them: Slack (`docs/wave14/slack.md`, "VPS": token file,
   `slack-install.sh`, a dry run on a scratch channel, then channels, members and
   `app.slack_activer`); the WooCommerce key (credential `woocommerce-lecture`, publish
   `LumecavWooProd84`, deploy with `VITE_WP_DRIVER=serveur`, then "Retrouver l'ID produit
   WooCommerce" per live sheet); the sales export after J0 (`docs/wave14/woo.md`, "Mise en
   service" step 4); the page checks (`hotes`, then `ia: true` once the cost is approved).
9. Production PC: the Zebra driver's default stock 98 x 150 mm, Chrome margins "Aucune" and
   scale 100 %, then one test label with "Relancer l'impression" (writes nothing).
10. Retire `/root/lumecav-comptes.txt`: Admin clicks "Demander un nouveau mot de passe" for
    each account; ask the user before deleting the file.

**Left after wave 14, and who it waits on.**

- Orchestrator: done on 2026-09-29: full gates, L-4, types, deploy, VPS steps 2, 3, 5, 6 and 7.
  Left for later: steps 8 to 10 as their inputs arrive.
- The user: Admin's TOTP; re-registering the laptop pull task (elevated `setup-laptop.ps1`);
  optionally a dead-man ping account and the watchdog's Slack webhook. The owner: a
  passphrase on the backup key and its offline copy.
- Lukasz: his TOTP; the Slack workspace, four channels, bot token and member IDs; the
  read-only WooCommerce key, how an exported order is marked, the grams attribute, the small
  bud option on an order line, the non-stock products and the export days; the Mistral cost
  and the carousel marker for the page checks; the J0 follow-ups (Trim CTF Heaven weights, name
  and batch; labels for the 47 local bags; carton 4438 and the resins); the scanner model and
  LUMECAV's phone. Plus each report's "Questions for Lukasz", notably Retour option B for a
  queued Slack message, whether a returned new product still needs its name, new batch
  numbers after 4492, the numbering of sac entamé labels, and a category line on labels.
- Still deferred: LU-06, LU-17, LU-19, LU-20, and the external halves of LU-13 and LU-18
  (table below).

### Wave 13, 2026-09-27: stock pipeline v10

Plan and every report in `docs/wave13/` (`plan.md` first, then `13.1-sql.md` sections 1 to 9,
`13.2a-front.md`, `13.2b-tests.md`, `13.2c-j0.md`, the reviews `13.3-*`, `13.4-corrections.md`,
`13.5-re-revue.md`). The stock pipeline v10 and stock mockup 06 are the contract for stock.

- **One append-only ledger.** `mouvement` (N° 52 to Date 59, forme 53, 13 types each tied to
  one source). A trigger refuses UPDATE, DELETE and TRUNCATE for every role, the only bypass
  being `set local app.purge = 'on'` (used by `deploy/nettoyage-test.sql` only). Mistakes are
  fixed by an inverse row (`inverse_de`). The v2-58 tables are kept as `mouvement_v58` and
  `vente_v58` (both were empty on the VPS at the switch).
- **Stock is computed once, in SQL.** `v_stock` (théorique, physique, vendables, écart, alert
  flags; rows only for holders of L) and `v_reachat`. The front reads them and no longer
  recomputes stock.
- **Writers.** Reception: one Réception row per line through a trigger on `ligne` (QC,
  dispute, name, Corriger and Retour all covered). Sales: `vente_export(commande, lignes)`
  for the future LU-13 n8n export (service role), unknown WooCommerce IDs wait until Karol
  pastes the ID (`l_id_woo`). SAV: `n_sav` with an idempotency ticket, Annulation capped at the
  exported grams, instructions for the future "CRM Expédition". Returns: `f_retour_client` on
  screen F. End of bag: `fermer_groupe` writes Fin de sachet / Small bud / Trim per column 7,
  Corriger writes inverse rows. Inventaire is the only manual row.
- **Locks.** Every ledger write locks its variety; order is always reference, then bags.
- **Alerts** keep their v2-58 rules on new inputs; nothing fires before J0 or for a variety that
  never had a bag. Every stock task for Karol also goes to Lukasz (pipeline header rule).
- **Deploy** now takes an encrypted `pg_dump` before any pending migration on the live
  database and applies each migration file in one transaction.
- Gates at deploy: pgTAP 1136 PASS, vitest 564 passed, tsc, lint and build clean. Two
  review lanes (code, fidelity), a fix wave, and a re-review, all findings closed.

**J0 done 2026-10-16.** The source was the label list v3 (`B2-stock-etiquettes-v3.xlsx`), with
the seven questions decided by Saad in place of Lukasz (runbook, "Decided by Saad 2026-10-16").
The user ran the backup, the final rehearsal and the import from Git Bash: 885 bags Au box with
`plan_id 'J0'` and their Emplacement, 46 Inventaire rows dated 2026-10-16, 265,000 g. From now
on the Stock screens read the ledger, stock alerts can fire, and Scan should find every imported
label (S-0001 is Harlequin, Box 1, zone 4, niveau 2; not yet checked on the live screen when this
was written). Still open for stock, each an Inventaire row with
its bags: Trim CTF Heaven S-0853 to S-0856 (weigh, confirm name and batch), carton 4438 and the
resins. The 47 local bags were added on 2026-10-17 as S-1401 to S-1447 (runbook "After J0: the
bags Ramenés au local"); their labels still have to be printed and stuck.

### Wave 12, 2026-09-26

Reports in `docs/wave12/`. Four lanes, each reviewed on two lenses and fixed.

- **Phone layout** (`telephone.md`, guard `tests/telephone.test.ts`). Under 760 px the side
  menu becomes a scrolling row under the top bar, the top bar wraps, tables scroll inside
  their block, inputs and upload zones take the full width, tap targets are 44 px. CSS only;
  desktop unchanged. Open: a disabled button's reason lives only in `title`, which phones
  never show (product decision); the menu row does not scroll to the current item. Both
  fixed in wave 14 (W12-tel).
- **Simulation buttons closed on production** (`simulations.md`, 0724). `SimBtn` renders
  nothing on the real clock (and while the flag loads). `vente_webhook`, `l_vente_annuler` and
  `n_sav` refuse `authenticated` on the real clock ("Simulation désactivée en production");
  service_role passes the new guard. Sales (LU-13): since wave 14 the n8n workflow
  `ventes-export` pulls WooCommerce orders marked exported and writes them through
  `vente_export_lot` as the role `webhook_ventes` (0736). Installed at rest (mode `arret`);
  needs the read-only WooCommerce key, the export marker, the grams attribute and Lukasz's
  go (J0 done 2026-10-16; `docs/wave14/woo.md`, "Mise en service"). Step 84 never invents an ID
  (`fiche_produit.id_woo_verifie`, only verified IDs match sales); steps 85 and 92 show
  `Non vérifié` until `verifier-fiche` and its workflow are switched on.
- **Next person named** (`noms-suivants.md`). User decision 2026-09-26: the "who is next"
  block names the expected actor ("par Lukasz") for every role, LUMECAV and Gauthier
  included. The redacted Parcours payload now keeps `qui2` of not-done steps only; who did a
  done step, dates, files and amounts stay stripped, and the Parcours bars still say
  "En attente de CBDOO". Edge Function redeployed with it.
- **Test-data cleanup** (`nettoyage.md`, `deploy/nettoyage-test.sh` + `.sql`). Inventory by
  default (read only); `--executer` needs the exact order/parcel/reference sets plus
  `--confirme N --empreinte <md5>` from the approved inventory, backs up (encrypted dump and
  storage archive plus a plain dump), deletes in one locked transaction that proves every
  kept row byte-identical, then deletes files through the Storage API. Tested end to end
  locally. Never re-run `mise-en-service.sh` for this.

Also this day: the two source-of-truth HTML files and Karol's bag label list are saved in
`docs/reference/sources/`; `docs/etiquettes/generer.py` builds the 1393 QR bag labels
(`etiquettes-sachets-v2-3.pdf`, QR = bag ID S-0001 to S-1393, checked with ZXing and OpenCV).
The Zebra is the printer actually used: `--zebra "<product>"` builds one 98 x 150 mm label per
bag in the current CBDOO bag-label layout without the logo, drawn landscape (a quarter turn
inside the portrait page, so the printer settings stay portrait); White Widow V3 (88 bags) is done.
Those bags are not in the CRM yet (`sachet.qr` is where their ID will go).

### Wave 11, 2026-09-26

Asked for by the user after walking the flow on the live site and getting stuck on
REC-2026-001 (both lines in Litige, nothing said the next move was Lukasz's). Reports in
`docs/wave11/`. Both build lanes went through two review lenses and a fix pass.

- **"Who is next" block** (`SuiteEtapes.tsx`, pure helper `suiteEtapes` in `parcours.ts`,
  `tests/suite-etapes.test.ts`). A pale green block on U, C, G and H, shown once the
  connected person has no yellow step left on the order: "Votre partie est terminée"
  only when provable (no own step still ahead, nothing in dispute), otherwise "Rien à faire
  pour vous pour l'instant", then the next step(s) and who takes them. LUMECAV and Gauthier
  get only what the redacted bar carries ("en attente de CBDOO"), never a name. A
  non-late "Facture reçue" counts as secondary so Lukasz and Karol get the message after
  paying. One-shot toast after the person's own click. Deliberate addition beyond the mockup.
- **Real photos and videos with review before upload** (`Camera.tsx`, `ChoixMedia.tsx`,
  `FileField.tsx`, `src/lib/medias.ts`, `VideoOuverture.tsx`, `src/hooks/video.ts`).
  Every file field offers "Prendre une photo" / "Filmer" / "Importer un fichier" by its
  `accept`, shows a preview, and uploads only on "Confirmer". Step 33 now records a real
  video in the page (MediaRecorder at about 1.5 Mbit/s, auto-stop near 48 MiB, screen wake
  lock) and stores it through the new RPC `f_video_fichier` (0722: path must be under
  `reception/<id>/video/` and exist in storage as a video). `f_video` stays for older rows.
  Old simulated names show "(simulation, aucun fichier)". Caddy's Permissions-Policy now
  allows `camera=(self), microphone=(self)`, which getUserMedia needs.
- **0723 access closed by default.** `app.peut_voir` / `app.peut_modifier` returned NULL
  for a caller with no profil or no acces row, so every `if not app.peut_modifier(...)`
  guard failed open. Now coalesced to false. Proved red then green with a profile-less sub.
- **Research**: `docs/integrations.md` (what goes to Google Drive, WordPress and Slack per
  the spec, what is set up today: nothing, and what is needed) and `docs/gaps.md` (ranked
  P0 to P3 list of what is missing for real daily use). Both fact-checked by a second agent.

Local gotcha found this wave: Windows (WinNAT) reserved TCP 53998 to 54997, which covers
Kong 54321 and Postgres 54322, so the stack runs with no host ports. Fix as admin:
`net stop winnat` then `net start winnat`, then restart the stack. Workaround used here:
`docker run -d --rm --name lumecav_proxy --network supabase_network_Lumecav -p 55921:55921 caddy:2 caddy reverse-proxy --from :55921 --to supabase_kong_Lumecav:8000`
and point the DB tests at 55921. Gates at commit: tsc clean, eslint clean, build OK,
vitest 18 files / 485 tests green.

### Wave 10, 2026-09-25

Reports in `docs/wave10/`. Four lanes (ocr-ui, deploy, clock, golive) plus an OCR hardening
pass, each reviewed on two lenses (correctness, security/ops) and fixed.

- **0720 real clock.** `app.horloge.reel` (false by default, so local tests and the seed keep
  the demo date). When true, `app.aujourd_hui()` is the Paris date, the database time zone is
  Europe/Paris, `jour_suivant()` refuses, and pg_cron runs `app.jobs_quotidiens()` at 04:00 UTC.
  The switch is refused while that cron job is missing. H-3: owner decided "everyone" may use
  Jour suivant; it is hidden and refused on the real clock anyway.
- **0721 OCR hardening.** `c_facture_lue` requires a stored object under
  `commande/<id>/facture/`; the manual date is accepted when a read found lines but no date;
  a lire-document 502/503/504 throws instead of recording "illisible"; 10 MB cap checked
  client side; unique invoice names; chips print only the file name.
- **Deploy.** lire-document installed, `N8N_LECTURE_URL`, `N8N_LECTURE_SECRET` and `SITE_URL`
  reach the functions container. The override file was never loaded before (upstream `.env`
  sets `COMPOSE_FILE`), so the MFA and 12-char password settings never reached GoTrue either:
  now fixed. Worker timeout raised above lire-document's 100 s. Build uses `VITE_AI_DRIVER=n8n`.
- **Go-live.** `deploy/mise-en-service.sh`: backup plus a dedicated dump, then one checked
  transaction that purges the 21 demo tables, keeps accounts, profils and acces (checked by
  count and md5), restarts numbering at CMD-2026-001, switches to the real clock, writes one
  Journal row. Refuses a second run.
- **Known gap.** n8n turns a Mistral outage or bad API key into HTTP 200 `{ erreur }`, which
  the CRM still records as an unreadable invoice. Fix belongs in
  `deploy/n8n/workflows/lecture-document.json` (answer non-200 on a Mistral failure). Fixed
  in wave 14 (P1-9); the workflow is imported on the VPS with `importer-workflow.sh`.

### Wave 8, 2026-09-23

Started by re-running both review lanes on wave 7: **both PASS** (`docs/review-wave8.md`,
`docs/verification-wave8.md`), with two new embedded-join findings R8-1 and R8-2. Then four
fix lanes, reports in `docs/fix-lane{A,B,C,D}-wave8.md`:

- **A, U6 and screen C.** Screen U now embeds the one block each step is about, like the
  mockup's `renderEtapeU`, instead of whole screens (the `verif` step used to expose live
  payment controls). The blocks were extracted from their parent screens and fetch their
  own data through the existing hooks; `EtapeRedigee`, the redaction and the Edge Function
  were deliberately left untouched. W6-1, W6-2, W6-3.
- **B, screens L, M, N.** W6-4 to W6-15, `m_annuler_dernier` plus "Annuler le dernier
  scan", `l_vente_annuler`, R8-1, NEW-8. Migration 0706.
- **C, C2 and quality.** NEW-5, 6, 7, 9, 10 (every RPC revoked from PUBLIC and anon), the
  0401 role literals onto the acces matrix, the K nav badge from `transitionsFiche` actors,
  R8-2, `p_aujourdhui` accepted and ignored. Migration 0707.
- **D, leftovers.** `c_pas_recu` (an order with an absent line could never close before)
  and `f_ech_nombre`, the scan corrections per the mockup, the 0200 role literals, the
  client stops sending `p_aujourdhui`. Migration 0708.
- **Orchestrator.** 0709: the `fichiers` bucket was never created, so every upload failed.
  0710: files under `commande/` follow `app.peut_voir('A')` like the redacting views
  (review F-2), proved red under 0709 and green under 0710 by `tests/storage.test.ts`.
  Also renumbered wave 7's migration from 0704 to 0705: it collided with
  `0704_search_path.sql` and only a clean replay showed it.

Final approval: `docs/review-wave8-final.md` **PASS** (F-1, F-2, F-4 fixed; F-3 is the
HTTPS step in the deploy README; F-5, F-6 accepted) and `docs/verification-wave8-final.md`
**PASS** (all 13 W6 items closed, U6 faithful, no new divergence, matrix still one cell).

Small leftovers, none blocking: `dernier` in C's price table is derived client side rather
than frozen by `b3_valider_lignes` (laneA item 2); `m_scan_local` clears
`derniers_sachets_le` on any lot because the column stores no batch (laneD); the `Btn qui`
lists in `FichesProduit.tsx` are still hand written (laneC). All three closed in wave 14
(P3-3).

### Wave 7, 2026-09-22: NEW-1, NEW-2, NEW-3, NEW-4, W6-9, W6-10

All six closed. `supabase/migrations/0705_cloture_et_lecture.sql`, plus client changes in
`src/hooks/{stock,reception,commandes}.ts` and `src/screens/stock/Stock.tsx`, plus five new
tests in `tests/rls.test.ts`.

**NEW-1, the blocker.** Wave 4 finding 2 was a **column level** complaint: it named
`montant`, `iban_lu`, `preuve_virement`, `devis_fichier`, `facture_fichier` and
`prix_achat_g`. `0703` answered it by denying the whole row, and its own header claimed
"LUMECAV's Parcours, Colis, Scan and Stock screens are unaffected". They were not: every
phase B screen reads `commande` and `ligne` through plain PostgREST.

0705 adds three security definer views, `commande_lisible`, `ligne_lisible` and
`avoir_lisible`, which redact per column at runtime through `app.peut_voir('A')` and leave
the rows visible. The 28 read sites moved onto them; every write still goes to the base
table under its own policy, and the base table policies stay exactly as `0703` left them.

Two things worth knowing before touching this:

- **Row visibility is not the sensitive axis.** Screen Q, Mon poste, is held by all six
  roles and `useTaches()` reads `commande` for the supplier name on each task card, so
  every role legitimately needs the row. That is why the views carry no `where`.
- **A view column is always nullable to the type generator**, because Postgres cannot
  prove NOT NULL through a view. Every read site therefore carries `.returns<T>()` naming
  the table's own row type, and `useLignesStock` has an explicit `LigneStockSelect`. Those
  annotations are load bearing: drop one and 30 type errors come back.

**NEW-3.** `bool_and` skips NULL inputs rather than propagating them, so one settled line
and one uncontrolled line gave `true` and the order closed early. The existing
`v_ok is not true` guard only fired when *every* line was uncontrolled. Fixed with
`coalesce(..., false)` per row, which matches `peutCloturer`'s `if (!reglee) return false`.

**NEW-4.** Rather than re-author four large function bodies, the assertion moved to its own
name: `verifier_cloture_client` asserts then delegates, `verifier_cloture` is the shared
path the four internal callers already resolve to, and the tracing moved down into it so a
closure is recorded however it was triggered. `verifier_cloture` is revoked from
`authenticated` outright, which is stronger than the assertion it replaces.

**0705 is idempotent** and can be re-applied against a live stack, which matters because it
contains two `alter function ... rename`. They sit inside a `do` block guarded on
`verifier_cloture_impl` still existing.

### Evidence, not assertions

Each of these was verified, not assumed:

- NEW-3: in a rolled back transaction, one settled line plus one uncontrolled line leaves
  the order at `Réception en cours`; settling the second closes it.
- NEW-1 at the data layer: LUMECAV reads 5 `commande` and 7 `ligne` rows through the views
  with all five money columns and `prix_achat_g` null; Lukasz, Karol and Admin see values.
- NEW-1 at the screen: signed in as LUMECAV, screen E went from "Aucune commande attendue"
  to listing Alpine Hemp / CMD-2026-013 with its tracking and its line.
- **The new guard was proved to fail.** Re-introducing the row denial behind a wrapper view
  made three of the five new tests go red; restoring 0705 made them green again. A test
  that has never been seen to fail is not a regression guard, and wave 5 shipped this exact
  bug behind 268 green tests because `rls.test.ts` recorded the zero-row result as the
  expectation.

### Wave 6 results, 2026-09-22

`docs/review-wave6.md` and `docs/verification-wave6.md`. Both lanes ran read-only: no
`vitest`, no `db reset`, no source change, and the baseline was verified identical before
and after each pass.

**Code review: FAIL on one thing.** 15 of the 16 wave 4 findings are genuinely closed. The
blocker is `NEW-1`: `0703` moved the `commande` / `ligne` / `avoir` SELECT policies to
`app.peut_voir('A')`, which is the right rule, but the client was never moved to the
security definer path that replaces it. LUMECAV now reads **0 rows** from `commande` and
`ligne`, so screens E, F, G, H, J, L, M, O and the panels U embeds on LUMECAV's own steps
are empty or throwing. The whole of phase B is dead for the one role that performs it.
Confirmed live at two layers: REST returns 0 rows as LUMECAV while Lukasz gets 5 and 7, and
screen E renders "Aucune commande attendue" while CMD-2026-013 sits at `Expédié`.
`tests/rls.test.ts` asserts the zero-row behaviour as the expectation, which is why 268
green tests did not see it. Plus nine smaller findings, `NEW-2` to `NEW-10`.

**Fidelity: FAIL, but not on the wave 4 blocker.** That is closed, 26 of 29 actionable wave
4 findings are closed, eleven of twenty-one screens are faithful to the last label and
control, and the 21 x 6 matrix still has exactly one differing cell (N / Jay, decision C2).
Fifteen new divergences, `W6-1` to `W6-15`, two of them functional: `W6-9` sets
`window.location.hash` under a `createBrowserRouter`, so the button does nothing, and
`W6-10` inverts the batch emplacement condition, so the real value never shows and the
placeholder shows in its place. Both verified in source.

The fidelity lane also added a **table-header pass** to its method, which is what found
`W6-1` and `W6-7`. A label pass cannot see a column that is not there. Keep the header pass
in every fidelity run from here on.

### Gates, all green after wave 8

```
npx tsc --noEmit              No errors
npx eslint .                  No issues
./node_modules/.bin/vitest run    11 files, 321 tests, all green (files run one at a time)
npm run test:scenario             steps 1-70 end to end, 50 tests; fresh db reset before and after
./node_modules/.bin/vite build    succeeds
```

Database at the clean seeded baseline: `commande=5 ligne=7 reception=0 sachet=99
acces=126 mouvement=315 vente=50`, CMD-2026-009 to 013, 013 at `Expédié`. The dashboard
at `/dashboard.html` checks this for you and says "baseline clean" or "baseline drifted".

No em dash anywhere outside `docs/reference/`. No role literal in a permission check
outside `src/lib/acces.ts`, `src/lib/session.ts` and the one documented C1 exception.

---

## Start of session checklist

```bash
cd E:\Saad\Lumecav
docker ps --filter "name=supabase" --format "{{.Names}}"     # expect 11 containers
```

If fewer than 11, the stack is partially down and the app will not work:

```bash
export DOCKER_API_VERSION=1.45
./node_modules/supabase/bin/supabase.exe stop --no-backup
./node_modules/supabase/bin/supabase.exe start
./node_modules/supabase/bin/supabase.exe db reset
```

Then `./node_modules/.bin/vite` and open **http://localhost:5173/dashboard.html**, which
checks every service, tells you whether the database is still at the baseline, and signs
you into the app as any of the six roles in one click. Failing that, sign in at `/login`:
six accounts, one per role, password `lumecav`, `lukasz@`, `karol@`, `lumecav@`,
`gauthier@`, `jay@`, `admin@`, all `@lumecav.local`.

If the dashboard shows the Edge Function red, run `npm run edge:sync`.

### Environment gotchas that will waste your time if you do not know them

All four are in `CLAUDE.md` too.

1. **`npx` misresolves local binaries here.** `npx vite` reports "Missing script: vite".
   Use `./node_modules/.bin/vite` and `./node_modules/.bin/vitest`. `npx tsc` and
   `npx eslint` do work.
2. **`DOCKER_API_VERSION=1.45` is required**, set persistently via `setx`. Docker Desktop
   is 29.7.2 (API 1.55, min 1.40) and Supabase CLI v1.226.4 cannot create containers
   against the newer API. Without it you get "network supabase_network_Lumecav not found",
   then "No such container: supabase_storage_Lumecav".
3. **`[analytics] enabled = false`** in `supabase/config.toml`. The vector log collector
   cannot reach the Docker socket on Docker Desktop for Windows, stays unhealthy, and
   aborts every start. It is the logflare pipeline only, nothing business-critical.
4. **The Supabase CLI is pinned to v1.226.4 deliberately.** The `supabase@2.x` npm package
   installs without its `dist/supabase.js`. Do not bump it without checking the binary
   actually lands in `node_modules/supabase/bin/`.

Also: `supabase start` applies migrations and tears the whole stack down if one fails, so
iterate with the stack up and `db reset`.

5. **After `db reset`, storage answers 502** through Kong even though the storage
   container is healthy: Kong keeps the old container address. `docker restart
   supabase_kong_Lumecav` fixes it. The reset itself also ends with a harmless 502 line.
6. **Check the migration number is free** before adding one, and do one clean `db reset`.
   Two files shared `0704` for a day because every apply had been incremental.
7. **2FA in local dev (wave 14).** The seeded Lukasz and Admin must use 2FA, so a "Je suis"
   switch to either asks for an authenticator code, and every `supabase db reset` wipes the
   factors (enrol again once per reset). To skip it while developing, put
   `VITE_MFA_DEV_OFF=1` in `.env.local` (dev build only; the server's aal2 gates stay).
   `tests/comptes.test.ts` removes Admin's and Jay's factors while it runs and puts them
   back afterwards, but GoTrue ends Admin's other sessions when the test verifies its own
   factor: a browser signed in as Admin is signed out by a test run.

---

## The local dashboard

`public/dashboard.html`, served by Vite at **http://localhost:5173/dashboard.html**. One
static file, no dependencies, no build step. It is the single entry point for looking at
the stack and driving it by hand:

- **Services**: live probe of Vite, Kong, GoTrue, the parcours Edge Function, Studio and
  Inbucket. The Edge Function probe distinguishes a 503 (module not mounted) from a 401
  (alive and correctly refusing an unauthenticated call).
- **Database**: signs in as Admin over HTTP and reads row counts through the real RLS
  path, no service key anywhere. It compares them against the seeded baseline and says
  **baseline clean** or **baseline drifted**, which is rule 2 below made visible. Then the
  five orders with statut, mode, montant, and deep links to Studio's table editor, SQL
  editor and auth users.
- **Sign in as**: the six accounts. "Open app" signs in for real and writes the session
  into this origin's localStorage, so the CRM opens already authenticated as that person.
  Copy buttons are the fallback if the supabase-js storage key ever moves.
- **Access matrix**: signs in as all six roles in turn and reads each one's own rows out
  of `acces` through RLS, rendering the live 21 x 6 grid. The last row calls the Edge
  Function as each role, which is how you see the redaction working: Lukasz, Karol and
  Admin get 4 orders, LUMECAV gets 1, Gauthier gets 0, Jay gets 403.
- **Screens**: all 21, deep linked. The parameterised ones say so; C is filled in with a
  real order id once the orders load.
- **Commands**: copy buttons for the gates, the reset, the edge sync and psql.

Two things to know. It lives in `public/`, so `vite build` copies it into `dist/`; strip it
before this ever leaves the machine. And it hardcodes the local anon key and the seeded
dev password, both of which are the fixed values every local Supabase CLI prints and are
only valid against 127.0.0.1.

`.env.local` is also now present (gitignored) with the anon key, without which the app
could not sign in at all.

---

## The parcours Edge Function 503: fixed

**Status: fixed on 2026-09-22. Screens T and U work for LUMECAV and Gauthier again.**

The diagnosis in the wave 5 report was right and the fix turned out to be smaller than any
of the three options listed there. `docker inspect` on the edge runtime container shows it
bind-mounts exactly one path:

```
E:\Saad\Lumecav\supabase\functions  ->  /Saad/Lumecav/supabase/functions   (read only)
```

The destination mirrors the host path with the drive letter stripped, the working
directory is `/Saad/Lumecav`, and the runtime is started with `customModuleRoot = ""`,
which means it will load a module from any local path. So the function's relative import
resolved to `/Saad/Lumecav/src/domain/parcours.ts`, a path that simply did not exist inside
the container. Nothing was wrong with the module, the import or the CLI's behaviour.

The fix is to put the directory where the container already expects it:

```bash
npm run edge:sync     # docker cp src/domain supabase_edge_runtime_Lumecav:/Saad/Lumecav/src/
```

No source change, no CLI upgrade, no inverted module ownership. `db:start` and `db:reset`
both chain it, so the only time you run it by hand is after bringing the container up some
other way. **It does not survive the container being recreated**, which is why the
dashboard probes for the 503 and tells you to run it.

ponytail: the container path is hardcoded because it mirrors this checkout's location. If
the repo moves, read the real one back with
`docker inspect supabase_edge_runtime_Lumecav --format '{{.Config.WorkingDir}}'`.

Verified end to end: the function returns 401 unauthenticated, serves the redacted list to
LUMECAV, 403s Jay, and screen U renders "Alpine Hemp / CMD-2026-013 / Expédié / Colis reçu"
as LUMECAV in the browser.

<details>
<summary>What the wave 5 report said, kept for the record</summary>

**The parcours Edge Function returns HTTP 503, so screens U and T are unavailable to
LUMECAV and Gauthier.**

This is deliberate, visible failure rather than a silent one. Before wave 5, `useParcours`
caught any error including a 403 and fell back to deriving the Parcours in the browser,
which fetched every field and then declined to render some of them. That is the
markup-hiding the brief forbids, so the fallback was narrowed. Now it fails loudly with
`Parcours indisponible (HTTP 503)`.

Cause: the pinned CLI does not mount the project root into the edge runtime container, so
`supabase/functions/parcours/index.ts` cannot resolve its relative import of
`src/domain/parcours.ts`. **It is a container mounting detail, not a property of the
module**: the module is genuinely dependency-free and Deno-importable, which the agent
verified separately.

Three fixes, in the order I would try them:

1. Upgrade the pinned CLI to a version that mounts the project root. Cleanest, no source
   change. Blocked today by gotcha 4 above, so check whether a working 2.x tarball exists.
2. Add a bind mount for `src/domain` to whatever brings the stack up.
3. Move the module to `supabase/functions/_shared/parcours.ts` and have
   `src/domain/parcours.ts` re-export it. **Avoid this one.** It inverts which directory
   owns the module for the sake of a container detail.

Full diagnosis in `docs/fix-client-wave5.md` under finding 3.

</details>

---

## The plan: what is left, in order

| # | Work | Blocked on |
|---|---|---|
| 1 | **Wave 14 switch-ons**: steps 4 and 8 to 10 of "Deploying wave 14, in order" above (TOTP enrolments, Slack, WooCommerce key, page checks, Zebra settings, retiring `/root/lumecav-comptes.txt`) | Admin and Lukasz (TOTP), Lukasz (accounts, decisions), the user (laptop task) |
| 2 | **Redeploy after any change**: `bash deploy/deploy.sh root@72.62.233.218` (no second argument: it is the TLS host, default `lume33.cloud` since 2026-09-29). Then check `docker exec supabase-db psql -U postgres -tAc "select jobname from cron.job"` shows `lumecav_jobs_quotidiens` and, from wave 14, `lumecav_purge_historique`. Accounts: `ssh root@72.62.233.218 cat /root/lumecav-comptes.txt` (to retire, see wave 14 step 10) | nothing |
| 3 | Go-live done 2026-09-25 (never re-run `mise-en-service.sh`: it would purge real data; it refuses anyway once the clock is real); test data removed 2026-09-28. From wave 14 Admin and Lukasz must enrol TOTP at sign-in (none had a factor on 2026-09-28). Encrypted off-box backups live since 2026-09-25: GPG key `lumecav-backup@local` on the laptop (`~/.lumecav-backup`, private key exported to `lumecav-backup-sec.asc` there, no passphrase yet), public key at `/etc/lumecav/backup-pubkey.asc`, task `LumecavBackupPull` (disabled by hand; re-register with the wave 14 `setup-laptop.ps1`) pulls into `~/LumecavBackups`. Restore with the VPS pg_restore (the dump is PG 17 format; the local stack is older). Still open: a real domain (later, owner decision), the key passphrase and its offline copy | the user, the owner |
| 4 | Switch on what wave 14 built and left off: Slack, the WooCommerce ID lookup, the sales export (J0 done 2026-10-16), the page checks (wave 14, deploy step 8) | Lukasz (accounts, key, answers) |
| 5 | J0 **done 2026-10-16** (label list v3, 885 bags, runbook "Rehearsals and runs on record"). The 47 local bags S-1401 to S-1447 added 2026-10-17 (labels `docs/etiquettes/etiquettes-zebra-ramenes-s-1401-a-s-1447.pdf` to print and stick). Open follow-ups, each an Inventaire row with its bags: Trim CTF Heaven S-0853 to S-0856 (weigh, confirm name and batch, add), carton 4438 and the resins | LUMECAV (labels), Lukasz (weights, labels) |
| 6 | The six LU-xx deferred decisions, and the "Questions for Lukasz" of each wave 14 report | Lukasz |
| 7 | Re-diff when Lukasz ships the next spec version | Lukasz |

Every fix wave so far has been followed by two independent read-only lanes (code review
and fidelity) before being called done. Keep doing that: it is what caught wave 5's
regression and wave 7's migration collision.

---

## How this project is built: rules that came out of real failures

Full reasoning in `PLAN.md` section 8 and in the memory file
`feedback-parallel-agent-orchestration`.

1. **The database is orchestrator-only.** No agent runs `supabase db reset`, `start` or
   `stop`. Two agents doing it concurrently raced and briefly wiped the schema. Agents read
   freely with psql and re-apply only their own migration:
   `docker exec -i supabase_db_Lumecav psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f - < supabase/migrations/07xx_....sql`
   That is idempotent because RPC migrations hold only `create or replace function` and
   `grant`, and it errors on a stray `create table`, which is a useful check in itself.
2. **A shared database is shared data, not just a shared schema.** An agent smoke-testing a
   happy path drove a seeded order to `Clôturée` and invalidated the baseline every later
   check compares against. Reset before any fidelity review.
3. **Cross-agent dependencies hide behind incremental applies.** Reception called a helper
   Stock had defined in a later-numbered migration. Every incremental apply passed because
   the object already existed; only a clean replay exposed it. Treat `db reset` as the
   source of truth.
4. **Keep the two review lanes separate.** The code reviewer reads for correctness against
   intent and cannot catch an error in the brief itself. The fidelity verifier compares
   against the artifact and caught one: my wave 1 brief claimed the mockup renders a visible
   `.why` reason line under disabled buttons. That CSS rule is dead in the mockup, the
   markup never uses it, and the wrong sentence propagated to every screen.
5. **A green suite is evidence about the layer it covers and nothing else.** 212 tests
   passed while nine spec-breaking defects sat in SQL, RLS and React components, none of
   which had a single test. Wave 5 added `rls.test.ts` and `inverses.test.ts` for exactly
   that reason.
6. **Order fixes by reachability, not severity.** Wiring the undo button before fixing the
   lossy inverses behind it would have turned two dormant bugs into live data corruption.
   A partial fix can have negative value.

---

## Architecture, the parts worth knowing before you touch anything

### The Parcours is derived, never stored

The single most important decision, `PLAN.md` section 0. The mockup does not store the
step list: `suivi()` walks the order, its receptions, its lines and their product sheets
and emits it, and `dispoDe()` marks each step yellow purely from current row state. There
is no `current_step` column anywhere, which is exactly why "several steps can be yellow at
once" works.

`src/domain/parcours.ts` is that logic, as pure functions over plain rows. It is
**dependency-free on purpose**: no React, no supabase-js, no node builtins, so the same
module runs in the browser, in a Deno Edge Function, and in vitest. ESLint enforces it. A
stray import there breaks the Edge Function at runtime, not at compile time.

### The restricted view is enforced server side

LUMECAV and Gauthier see other people's steps only as a bar reading "En attente de CBDOO".
That is column-level, row-dependent and role-dependent at once, and Postgres column
privileges cannot vary by app role on Supabase because every logged-in user shares the
`authenticated` role. So those two roles get no direct select on `commande`, `ligne`,
`avoir` or `fiche_produit`, and read orders only through the redacting Edge Function. The
client cannot render what the server did not send. See the 503 above.

### Undo versus correction are two different mechanisms

- **`retour()`**, the global button: undoes the connected person's last click, one at a
  time. Refuses when the stack is empty, when something already left the building
  (`externe`), and when someone else acted since, which is a `scope_version` comparison
  under a row lock, not the mockup's in-memory scan. Every mutating RPC records an
  `action_log` row with a narrow `inverse` patch, and `app.appliquer_inverse` is one
  generic applier rather than forty hand-written reversers.
- **"Corriger cette étape"**, per step: reads current state, not a snapshot, and is offered
  as long as the **next step has not started**. It is not blocked by a Slack having gone
  out and not blocked by another actor having acted. Thirteen correctable states, each with
  a test, plus the Scan exception. Step 79, the opening video and présent/absent correctly
  have none.

### No role literals, anywhere

Decision C2. Every screen and panel is gated by the runtime-editable `acces` table through
`peutVoir` / `peutModifier` in the client and `app.peut_voir` / `app.peut_modifier` in SQL.
The only exceptions are `src/lib/acces.ts`, `src/lib/session.ts`, and decision C1 on
`o_choisir` / `o_proposer`, which is commented as such. Wave 4 greps for violations.

When you need to distinguish a role, reach for what that role can actually do. The Parcours
back-button label picks from the matrix, not from a name.

---

## Decisions already made. Do not relitigate without asking.

| | Decision |
|---|---|
| **C1** | The name commit buttons stay LUMECAV-only, even though the task goes to Gauthier. The mockup is right. |
| **C2** | No hardcoded role checks anywhere; the `acces` matrix gates everything. Jay is seeded `modifier` on screen N, the only deviation from the mockup's `accesDefaut()`, and the fidelity check confirms it is the only differing cell in the 21 x 6 matrix. |
| **C3** | `COEF_PRIX` dropped, not ported. It is dead in the mockup. Pricing is LU-17. |
| **C4** | `facture_presente` lives at both order and line level; the payment RPC skips the per-line reset when the order came in invoice-first. |
| **C5** | The retard relance is a no-op after the first task, enforced by the unique index. |
| **A2** | Role is an authenticated identity, not a dropdown. Six seeded accounts, and a dev-only switcher that re-authenticates. |

**C6** is resolved by the stock pipeline v10 (wave 13): écart = théorique minus vendables,
"ce que personne n'a écrit", shown per variety. The end-of-bag écart is logged without alert
until LU-19 sets thresholds.

---

## The six deferred blockers, all seamed and placeheld

Each renders an `EnAttenteDeLukasz` panel where the decision would go.

| Code | Missing | Where |
|---|---|---|
| LU-06 | Box map, "cartographie du box". Since wave 14 the box plan prints with a blank "Emplacement au box" column to fill by hand | L, M (steps 97, 98, 111) |
| LU-13 | Order export automation. CRM side done: `vente_export` (wave 13), then `vente_export_lot`, the role `webhook_ventes` and the n8n workflow `ventes-export` (wave 14, at rest in mode `arret`). Missing from Lukasz: the read-only WooCommerce key, how an exported order is marked, the grams attribute and his go (J0 done 2026-10-16; see `table-export-etiquettes-lumecav-v1.html`) | L (107) |
| LU-17 | Pricing logic, owner named "Pépé" | K (87) |
| LU-18 | Product swap. CRM side done: the SAV type Échange (stock v10 column 11). Missing: the external "CRM SAV 2.0" and its webhook, which would need a public HTTPS address for n8n (sales, by contrast, are pulled since wave 14) | N (101, 103, 104) |
| LU-19 | Shrinkage gap thresholds | M, L (101, 102) |
| LU-20 | Photo and Drive process. Until Lukasz decides Drive, every file stays in Supabase Storage on the VPS (bucket `fichiers`, in the encrypted nightly mirror since wave 14); point 3 of step 92 reports "origine Drive" as not checked | G, H, K (77, 78, 86) |

---

## Where everything lives

```
PLAN.md                     the contract: schema, routes, state machines, undo, waves
HANDOFF.md                  this file
public/dashboard.html       the local control dashboard, /dashboard.html on the dev server
.env.local                  gitignored, holds the local anon key the app signs in with
CLAUDE.md                   project rules, roles, menus, status flows, env gotchas
docs/phases/                per-phase behaviour specs, the 116 steps
docs/reference/             verbatim mockup extracts + README mapping lines back
docs/review-wave4.md        16 findings, 9 spec-breaking
docs/verification-wave4.md  screen-by-screen fidelity A to U, permission matrix
docs/fix-sql-wave5.md       what the SQL fix lane changed
docs/fix-client-wave5.md    what the client fix lane changed, plus U6 estimate
docs/review-wave6.md        NEW-1 to NEW-10, and the 16 wave 4 findings re-checked
docs/verification-wave6.md  W6-1 to W6-15 ranked, the wave 8 working list
docs/*-wave8*.md            wave 8: the two wave 7 reviews, four lane reports, two approvals
docs/wave14/                wave 14: scout plan, eight lane reports, integration, docs pass
docs/gaps.md                the gap list, with a wave 14 status on every row
deploy/                     VPS kit: README, deploy.sh, remote-install.sh, Caddyfile;
                            wave 14 adds slack-install.sh, woo-install.sh, veille/,
                            backup/lumecav-backup.sh and lumecav-exercice.sh,
                            n8n/importer-workflow.sh and four n8n workflows
src/domain/                 pure, dependency-free: parcours, verdict, stock, prix, constants
src/screens/                commandes/ reception/ produits/ stock/ transverse/
supabase/migrations/        0001-0010 schema, 02xx-06xx RPCs by slice, 07xx fix waves
                            0705 wave 7 (closure gate, redacting views), 0706-0708 wave 8,
                            0709-0710 the storage bucket and its redaction,
                            0725-0729 wave 13 stock v10, 0730-0743 wave 14
tests/                      10 files, 319 tests
```

Routes are generated from one `ECRANS` table in `src/components/ecrans.ts` via
`import.meta.glob`, so adding a screen module at the right path lights up its route with no
edit to `src/router.tsx`.
