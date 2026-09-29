# What is missing to run LUMECAV on the live CRM

Date: 2026-09-26. Scope: the live site `https://72-62-233-218.sslip.io` as deployed after wave 10,
compared against spec v58 (116 steps, `docs/phases/*.md`). Read only: source, migrations, deploy
kit, HANDOFF, PLAN, SECURITY_AUDIT, the e2e guide, and the local database. The VPS was not touched,
so anything about live rows comes from what the user reported. `file:line` citations point at the
committed tree (HEAD `c0a9513`); wave 11 is editing several of these files
in the working tree, so some lines have moved there.

**Priorities.** P0: blocks real daily use now. P1: works, but degrades or is risky. P2: waiting on a
decision by Lukasz (or the owner). P3: nice to have.
**Effort.** S: under a day. M: one to three days. L: more than that.
**Who.** Saad (build and deploy), Lukasz (business decision or account access), owner (the person
paying for the domain and hosting).

**Status after wave 14 (2026-09-29).** Every P0, P1 and P3 row (and P2-1, P2-2, P2-5) now ends
with its status in bold: done, built and switched off pending something, or still open and why.
Wave 14 is built and tested locally, not yet deployed (`HANDOFF.md`, wave 14; reports in
`docs/wave14/`). The analysis itself is unchanged and describes the live site of 2026-09-26. The
test data was removed from production on 2026-09-28 (P0-2), so "Right now: you are stuck on
REC-2026-001" and "Cleaning the test data without a purge" are history, and the "simulated or
fake" table below is the state before wave 14.

---

## Right now: you are stuck on REC-2026-001, and the next person is Lukasz (Gauthier in parallel)

Both lines came out of quality control as `Litige`, through two different branches of the spec:

- **Lemon Haze** is a déjà-en-ligne product. Its verdict is step 47 and the ruling is step 48
  ("Lukasz tranche le litige").
- **Amnesia** carries the "Nouveau produit" tag (`ligne.nouveau = 'oui'`). Its verdict was computed
  when LUMECAV clicked "Valider le contrôle qualité" at step 62 (verdict step 66), and the ruling is
  step 67, on the same Litiges screen.

Ruling belongs to **Lukasz alone** (screen I is `modifier` only for Lukasz and Admin in the seeded
matrix). LUMECAV has nothing to do on either line until he rules, so every control on that screen
being grey is correct behaviour.

**A second person can act right now.** Step 62 also created the Amnesia product sheet (status
`Caractéristiques remplies`, visible in the Produits kanban) and opened a "Nouveau produit, choisir
le nom Amnesia" task in **Gauthier's** Mon poste (`0300_rpc_reception.sql:928-947`). Gauthier or
Lukasz validates the name on the product sheet (step 74, "Nom validé"); that does not wait for the
litige.

What already happened in the database: `h_valider_controle` (Lemon Haze,
`0300_rpc_reception.sql:874-886`) and `h_proposer_nom` (Amnesia, `:977-987`) each put one `Litige`
task in Lukasz's Mon poste (card: supplier `TEST` large, title `Litige <réf. fournisseur>`, short
number `CMD-001`), plus a `#reception` Slack row that is never sent (P0-1). To continue:

1. Sign in as Lukasz, open **Mon poste**, click a `Litige` card. It opens the order's Parcours on that
   line's Litige step (`/parcours/CMD-2026-001?kind=litige&ligne=...`), which embeds the Litiges
   card for that line. The full list is at `/litiges`.
2. Choose one of three buttons per line:
   - `Prêt à produire`: the line resumes. LUMECAV gets a task and goes on to labels (steps 49-52; for
     Amnesia step 69, which offers "Attendre le nom" or "Imprimer sans nom" while the name is not
     validated).
   - `Problème fournisseur` (comment required): no bagging, the order cannot close until he rules
     again. LUMECAV gets a task.
   - `Retour fournisseur` (comment required): the line is closed for good. LUMECAV and Karol get a task.
3. **Before you click anything, read P0-2 below.** This is test data on the real database. Choosing
   `Prêt à produire` goes on to print labels, which creates bag and stock rows in production.

Nothing on the LUMECAV side tells you any of this. That is the "your part is done, next is X"
message being built now (see "In progress").

---

## In progress (other lanes, not ranked below)

| What | Evidence of the gap it closes |
|---|---|
| (a) "Your part is done, next is X" message at the end of each person's step | Reception screen greys the whole line and shows an orange `Litige` pill with the motifs, with no hint that Lukasz acts next. The spec's orange LUMECAV notice ("Litige en cours. Appelle CBDOO pour le régler.") exists only inside the Parcours, and only when it was opened from Colis (`src/screens/transverse/Parcours.tsx:269-278`), not on the reception screen the user was on |
| (b) Live photo and video capture with a preview before upload | The opening video (step 33) was never recorded: `f_video` wrote the fake name `'video_' \|\| id \|\| '.mp4'` (`supabase/migrations/0300_rpc_reception.sql:196`) and `lire` only shows the toast "Lecture de la vidéo : simulation" (`src/screens/reception/Receptions.tsx:447`). Live REC-2026-001 holds that fake name. Lane (b) adds `0722_video_reelle.sql` and `src/components/Camera.tsx`. **Two deploy settings will still block it on live: see P0-5** |

---

## P0: blocks real daily use now

| # | What | Evidence | Impact | Who | Effort |
|---|---|---|---|---|---|
| P0-1 | **No notification ever leaves the CRM.** Slack messages are written to the `notification` table and nothing sends them **Wave 14: built, off until Lukasz provides Slack** (0730, n8n workflow, deploy/slack-install.sh, docs/wave14/slack.md). The backlog queued before the first activation is skipped, not flooded. | `src/adapters/notifications.ts`: `LogDriver` only, and `notifications.send` has **zero call sites** in `src/`. `deploy/deploy.sh:28` builds with `VITE_SLACK_DRIVER=log`. The table's `sent_at` is never set | Hand-offs depend on each person opening Mon poste on their own. Lukasz is not pinged about your litige. Informational Slacks (new product received, credit note, name validated) reach no one. The spec's per-product Slack thread (field 44) does not exist | Lukasz: Slack workspace, channels (#achats, #reception, #stock, #produits), bot token. Saad: n8n workflow that reads unsent rows as service role, posts, stamps `sent_at` | M |
| P0-2 | **Test data sits in the production database**: supplier `test`, CMD-2026-001 (paid, now `Réception en cours`), REC-2026-001, two `Litige` lines, their tasks, Journal rows and files **Done 2026-09-28**: with the user's explicit yes, `deploy/nettoyage-test.sh` removed supplier `test`, CMD-2026-001, REC-2026-001 and their rows (121 rows, 7 files) from production; backups `/var/backups/lumecav/avant-nettoyage-2026-09-28-082017*`; counters reset, so the next real order is CMD-2026-001. | User session. Cancelling is refused after `Payé` (`docs/test-e2e/GUIDE.md:33-35`). `deploy/mise-en-service.sh` refuses a second run once the clock is real | Two fake litige tasks in Lukasz's Mon poste, a fake naming task in Gauthier's, and a fake Amnesia product sheet in the Produits kanban; `test` shows in supplier lists; the first real order will be CMD-2026-002 and batch numbers continue after 144. Every further click on this order (labels, stock placement) adds bag, movement and stock rows to real stock | Lukasz: keep it or delete it (a VPS data purge needs his yes). Saad: scoped cleanup, see "Cleaning the test data" | M |
| P0-3 | **Labels are never printed.** "Imprimer les étiquettes" writes rows and shows a toast, and that is all **Wave 14: done** (0738 and screen J: one Zebra 98 x 150 mm label per bag through an in-page `window.print`, new bags S-1401 upward, QR = ID; docs/wave14/impression.md). Still open: the sac entamé labels (stock v10 col 22, "plus tard") have no numbering source (question 8 of that report); the first real print on the production PC is the check. | `src/screens/reception/Etiquettes.tsx:41` (the QR is a dashed box with the text `QR`); no `window.print` or `@media print` anywhere in `src/`; `sachet.qr` holds strings like `QR-142A-1` | Steps 50-52, 69, 75, 76: LUMECAV has no physical label with Réf. CBDOO, batch, weight, n/N and QR. Bags cannot be identified later, and scanning (95, 102, 112) has nothing to scan | Lukasz: label printer model and label size. Saad: print layout plus QR drawn client side | M |
| P0-4 | **The warehouse role cannot use the CRM on a phone** **Done in wave 12** (phone layout, docs/wave12/telephone.md). Wave 14 closed its two known limits: a grey button says why under it on a phone, and the menu row scrolls to the current entry. | `src/index.css:119` fixed 196 px side menu; `:267` the only breakpoint (980 px) narrows it to 150 px; `:172` upload zone `min-width: 320px`; `:131-135` `body.phone` rules are dead (nothing sets the class). Wave 11's `src/components/medias.css` adds a 640 px rule for the capture block only | LUMECAV films, photographs and scans on the floor. On a 375 px phone the menu leaves about 225 px, so tables and upload zones overflow sideways. Live capture (lane b) will be hard to use without this | Saad | M |
| P0-5 | **Two deploy settings will block lane (b) on the live site** **Done since wave 11** for the header (Caddy sends `camera=(self), microphone=(self)`, checked live in wave 14). The 50 MiB cap is kept, with the in-page recorder stopping itself at 48 MiB; raising it stays a question (docs/wave11/medias.md). | `deploy/Caddyfile:19` sends `Permissions-Policy "camera=(), microphone=() ..."`, which makes `getUserMedia` fail on live (Camera.tsx relies on it). Bucket cap is 50 MiB (`0714`, local `storage.buckets` = 52428800), and the self-hosted storage container has its own file size limit (upstream compose sets `FILE_SIZE_LIMIT: 52428800`; not checked on the VPS) | In-page recording works locally and fails on live. A clip filmed with the phone's own camera app passes 50 MiB well under a minute (about 50 s at an iPhone's default 1080p HEVC, about 25 s in H.264, under 20 s in 4K) and is refused. In-page recording is capped at 1.5 Mbit/s and stops itself at 48 MiB, about 4 minutes (`src/lib/medias.ts:18-22`, wave 11, uncommitted) | Saad: change the header to `camera=(self), microphone=(self)` and redeploy. Decide the cap (keep 50 MiB with the auto stop, or raise the bucket and container limit together) | S |
| P0-6 | **Website sales never reach the CRM** (step 100) **Wave 14: built at rest** (0736 role `webhook_ventes` and `vente_export_lot`, n8n `ventes-export.json` in mode `arret`; sales are pulled, not pushed by a webhook). Waits for the read-only WooCommerce key, how an exported order is marked, the grams attribute, J0 and Lukasz's go. | The only caller of `rpc/vente_webhook` is the "Vente site (WooCommerce)" simulation button (`src/screens/stock/Stock.tsx:358`). `deploy/n8n/workflows/` holds only `lecture-document.json`. `vente_webhook_impl` already accepts `service_role`; probed locally through PostgREST as `service_role` (2026-09-26, inputs that roll back), both it and `l_vente_annuler` get past their guard, the latter only because of P1-13 | As soon as the first batch is on sale: sales velocity (106) stays null (`app.vitesse_vente`), so "à ramener" (107), "à recommander" (108) and the Box produit alerts (110), which all key off `app.rupture_ref`, never fire. Sellable stock never subtracts sold grams (`app.vendable_ref`), so the 10 % and last-bags alerts (113) and the stockout (114) fire only when LUMECAV scans bags empty, late | Lukasz: WooCommerce admin access (order webhook plus a read-only REST key). Saad: n8n workflow, WooCommerce order to `vente_webhook`, cancel/refund to `l_vente_annuler` | M |
| P0-7 | **Simulation buttons write fake data into production** **Done** (0724, re-checked in wave 14; the `Stock.tsx:358/385` references are stale, those buttons render nothing on the real clock). Open: whether Jay gets a manual SAV entry on live until LU-18 (question 13 of docs/wave14/woo.md). | `Stock.tsx:358` "Vente site (WooCommerce)", `Stock.tsx:385` "Annulée sur le site", `src/screens/stock/Mouvements.tsx:172` "Saisie CRM SAV (webhook)". Unlike "Jour suivant" (`Stock.tsx:656`, hidden on the real clock) they show on live: the two sales buttons to anyone who can edit Stock (L), the SAV button to anyone who can edit Mouvements (N) | One click by Lukasz, Karol, LUMECAV or Admin (seeded matrix) records a fake sale, with its Journal row and its effect on sellable stock and alerts, in real data. The SAV button (Lukasz, Karol, Jay, Admin) writes a real stock movement | Saad: hide the two sales buttons on the real clock. Lukasz: whether the SAV button stays as Jay's manual intake until a CRM SAV exists (it is currently his only way to log samples and losses) | S |

---

## P1: works, but degrades or is risky

| # | What | Evidence | Impact | Who | Effort |
|---|---|---|---|---|---|
| P1-1 | **The WooCommerce product ID saved at step 84 is invented** **Wave 14: built, off until the read-only WooCommerce key** (0736 `fiche_produit.id_woo_verifie`, edge function and n8n workflow `woo-produit`). The slug hash is gone: a link is saved with the ID `à retrouver`, only verified IDs match sales, and "Retrouver l'ID produit WooCommerce" fixes each live sheet (no data fix). | `src/adapters/wordpress.ts:18` `idWooDepuisLien` hashes the URL slug; `deploy.sh:28` `VITE_WP_DRIVER=noop`. The real shop uses the same `cbdoo.fr/produit/<slug>/` shape (checked 2026-09-26), so Gauthier is not blocked | Real sales keyed on the WooCommerce ID (step 100) and check 6 of step 92 can never match. Every product saved before the fix needs its ID corrected ("Modifier le lien") | Lukasz: read-only WooCommerce REST key. Saad: driver that calls the API from an edge function or n8n | S |
| P1-2 | **The AI page checks (steps 85 and 92) always say "OK"** **Wave 14: stage 1 done** (0737: an orange `Non vérifié`, never a fake green; old OKs read `Non vérifié : vérification non faite`); **stage 2 built and off** (`verifier-fiche`, `verification-fiche.json`), pending the Mistral approval, the carousel marker and LU-20. | `src/adapters/ai.ts:79` and `:86`: points come back only when the link contains `brouillon`. The n8n driver inherits both methods | A health claim, a spelling error or a wrong price on the live page is shown as a green check. That is worse than no check | Saad: n8n workflow that fetches the page and asks the model; or show "non vérifié" until then. Lukasz: agree on the model cost | M |
| P1-3 | **Timed reminders are missing**: step 24 (late parcel), 25 (invoice still missing a day after reception), 93 (product card stuck in a status) **Wave 14: done** (0732 `app.job_relances`: steps 24, 25 and 93 open their tasks and queue their messages the day after, then every 2 days; triggers close them when the reason goes away; run by the daily cron and by Jour suivant). Open: questions 3 and 6 of docs/wave14/flow.md. | `app.jobs_quotidiens` (`0720_horloge_reelle.sql:100-117`) runs only `job_a_ramener`, `job_a_recommander`, `job_box_produit_touche`. No migration ever creates a `retard`, `facture_manquante` or `relance_fiche` task; they are only closed. `docs/walkthrough-steps-1-70.md:629-631` | Late deliveries and missing invoices show only as a badge. Nobody is chased, Karol and Lukasz get no task | Saad. C5 is already settled (`HANDOFF.md:485`: one task, later reminders are no-ops). Lukasz decides whether step 93 fires at 12 h or 1 day | M |
| P1-4 | **Mon poste never refreshes by itself** **Wave 14: done** (tasks poll every 30 s and on focus, no Realtime). | `src/lib/queryClient.ts:12-14` (30 s stale time, no refetch on window focus); no `refetchInterval` on `useTaches` (`src/hooks/transverse.ts:472`); Realtime publishes 0 tables (SECURITY_AUDIT section 3) | A Mon poste tab left open does not show the new task until the person clicks away and back. Together with P0-1, hand-offs are missed | Saad: poll tasks every 30-60 s, or turn on Realtime for `tache` | S |
| P1-5 | **No way to reset or change a password, and no email at all** **Wave 14: built** (top bar "Mot de passe"; Accès, block Comptes: reset, remove 2FA, ask for a new password; edge function `comptes`, 0740). Self-service reset by email still deferred (needs real addresses and SMTP). | Accounts are `*@lumecav.local` (not real mailboxes). No `resetPasswordForEmail` or `updateUser` in `src/`. `deploy/remote-install.sh:93-94` sets signup off and autoconfirm, and no `SMTP_*`, so GoTrue keeps upstream's placeholder mail server | People cannot change the random 18-character password they were handed. A forgotten password or a lost authenticator means Saad over SSH and Studio SQL (`deploy/ACCESS.md`, "Lost phone") | Saad: "Changer mon mot de passe" in the top bar (S). Lukasz: real addresses plus SMTP only if self-service reset is wanted (M) | S-M |
| P1-6 | **Confirm Lukasz and Admin have enrolled TOTP** **Wave 14: built** (mandatory enrolment and code at sign-in for `app.mfa_obligatoire`, 0740), pending the two enrolments on the VPS: on 2026-09-28 no account there had a verified TOTP factor. | `deploy/README.md`, step 3b: until a factor is enrolled, anyone holding the password can enrol their own authenticator and reach aal2 | Access rights and cancellation could be taken over with only a leaked password | Lukasz and Saad: check `auth.mfa_factors` on the VPS | S |
| P1-7 | **No monitoring or alerting** **Wave 14: built** (0741 and `deploy/veille/lumecav-veille.sh`, every 10 minutes, shown to Admin in a band under the top bar), pending the deploy. Open: the watchdog's Slack incoming webhook and the dead-man ping account (both optional, empty by default). | Backup failures only reach syslog through `logger` (`remote-install.sh` backup script); the n8n backup logs to a file; the laptop pull logs to `pull.log`; nothing checks that the site is up or the disk has space | The site can be down, or backups can stop, for days with no one knowing | Saad: free uptime monitor on the app URL, a healthcheck ping at the end of each backup, a disk-space alert | S |
| P1-8 | **Backups will not scale once real videos arrive**, and the storage restore has never been tested **Wave 14: built** (incremental encrypted per-file mirror that keeps content types, weekly restore drill `lumecav-exercice.sh`, laptop pull of new files only), pending the deploy. Open: the key passphrase and its offline copy (owner), re-registering the laptop pull task (user). | `remote-install.sh:307` tars the whole storage volume every night and keeps 14 on the same disk (`:268-269`); `deploy/backup/pull-backups.ps1:37` copies **every** `*.gpg` on each run (all 14 again) and prunes local files 60 days after their last write (`:16`, `:79-86`); each re-copy refreshes that date. No restore drill is recorded (`HANDOFF.md:383` mentions none; the 2026-09-26 storage archive was only listed, not restored, `docs/integrations.md` section 1.5). The backup private key has no passphrase yet (`HANDOFF.md:383`) | With 10 GB of videos: about 140 GB on the VPS disk, 140 GB downloaded every day, 600 to 750 GB on the laptop (each file stays about 14 + 60 days). A failed restore is found out on the day it is needed | Saad: incremental storage backup (rsync or restic, encrypted), pull only new files, one restore drill. Owner: passphrase on the private key and an offline copy | M |
| P1-9 | **An OCR outage is recorded as an unreadable invoice** **Wave 14: built** (`lecture-document.json`: an outage answers 502, the CRM keeps the file and records nothing; a document Mistral refuses stays illisible), pending its import on the VPS with `deploy/n8n/importer-workflow.sh`. | HANDOFF.md:76-78: n8n answers HTTP 200 `{ erreur }` on a Mistral failure or a bad key | The invoice double check (step 21) and its step 22 Slack are skipped silently | Saad: `deploy/n8n/workflows/lecture-document.json` answers non-200 on a Mistral failure | S |
| P1-10 | **A new product sent back before it is named blocks the order from closing** (read from code, not reproduced) **Wave 14: done as the spec says** (step 80 keeps the rule: the Clôturée step lists every reason the order cannot close and who acts; 0733 closes the order when the name is validated or the sheet goes En ligne or Terminé, which nothing did before, and refuses "Corriger le nom" on a Clôturée order). Open: question 1 of docs/wave14/flow.md (exempt a returned new product?). | `verifier_cloture` (`0705_cloture_et_lecture.sql:90-95`) and `src/domain/verdict.ts:270-271` require a Réf. CBDOO on every line except `Pas reçu`; `0711` stores "Nom à proposer" as null; the name is written only by "Nom validé" (`k_nom_valide`, `0707_c2_et_qualite.sql:621-623`), which also opens a "Fiche à rédiger" hand-off for Gauthier | CMD-2026-001 has "Nouveau produit Amnesia". If Lukasz rules it `Retour fournisseur`, the order stays `Réception en cours` until Gauthier or Lukasz validates a name for a product that is going back | Lukasz: returned lines need no name (yes or no). Saad: exempt `Retour fournisseur` in both places | S |
| P1-11 | **Two toasts announce tasks that are never created** (steps 18 and 48) **Wave 14: done** (`src/domain/messages.ts`: the step 18 and 48 toasts say what the server really creates). | `docs/walkthrough-steps-1-70.md:640-650`; copied verbatim from the mockup; still in `FicheCommande.tsx:1111` and `Litiges.tsx:68` | "Tâche dans le Mon poste de LUMECAV" after Expédié, yet LUMECAV's Mon poste stays empty: the same "what do I do now" confusion the user hit | Lukasz: confirm the intended behaviour. Saad: fix the text (lane a may cover it) | S |
| P1-12 | **Scanning is a drop-down, not a camera** **Wave 14: done in the CRM** (screen M's scan field for a keyboard-wedge scanner, AZERTY tolerance, phone camera where the browser reads QR codes). Open: the scanner hardware (P2-5) and, for camera scanning on an iPhone, a QR library. | `src/screens/stock/Scan.tsx:21-29` ports the mockup's `camera()`, a select of candidate bags plus a "Scanner" button | Slow and error-prone with dozens of bags. Depends on P0-3 for real QR codes | Lukasz: a USB or Bluetooth handheld scanner (types the code like a keyboard, simplest) or phone camera. Saad: scan field | M |
| P1-13 | **RPC permission guards fail open for a caller with no `profil` row** (found while checking P0-6) **Done in wave 11** (0723: both helpers coalesce to false, so a caller with no `profil` row is refused). | `app.role()` is NULL without a `profil` row, so `app.peut_modifier(x)` returns NULL (`null = 'Admin' or false`), and every `if not app.peut_modifier(...) then raise` lets the call through. Checked locally 2026-09-26. RLS reads fail closed, RPC writes do not | Today only `service_role` hits it (and `l_vente_annuler` relies on it). An auth user created on the VPS without its `profil` row would be able to run every such RPC | Saad: `coalesce(..., false)` in `peut_voir` / `peut_modifier`, plus an explicit `service_role` branch in `l_vente_annuler` like `vente_webhook_impl` has | S |

---

## P2: waiting on a decision by Lukasz (or the owner)

### The six deferred LU items: exactly what Lukasz must decide

Each shows an orange "En attente de Lukasz" panel today (`src/components/EnAttenteDeLukasz.tsx`, used
across `src/screens/**`; class `.lu-attente`, `src/index.css:276`).

| Code | Blocks | What Lukasz must decide | Owner of the answer | Effort once decided |
|---|---|---|---|---|
| LU-06 | Box slot per bag, pick-sheet order (steps 97, 98, 111) | How the rented box is laid out and named (for example shelf-row-position); one slot per Réf. CBDOO or per bag; who assigns the slot (CRM proposes, or LUMECAV types or scans it on drop-off); sort order of the "Plan du box". Also the box visit days: Monday and Thursday are marked "à définir" (step 107) | Lukasz | M |
| LU-13 | Local-stock shortfall alert at order export (step 107) | What "order export" is today (tool, format, who runs it, how often); whether the CRM should do the export or only check it; the rule "grams ordered greater than local stock" and whether it only alerts (#stock, @LUMECAV, @Lukasz) or also blocks | Lukasz | M |
| LU-17 | Price suggestion at step 87 (six pack sizes) | The formula from purchase price to the 1, 4, 10, 20, 50 and 100 g sale prices per category (Cher, Moyen, Destock), rounding, and whether it pre-fills or only suggests. "Pépé" owns it and is not a CRM user: does he need an account? Until then Karol types every price | Pépé via Lukasz | S |
| LU-18 | Product swap movement (steps 101, 103, 104) and the CRM SAV intake | What a swap records (product out, product in, grams, customer ref), one movement or two, how it touches a Box produit composition (109), and who enters it. Karol also owes the CRM SAV process for samples, losses, returns and small-bud reconditioning (103, 104, "à définir par Karol") | Lukasz, Karol, Jay | M |
| LU-19 | Any alert on theft or weighing error (steps 101, 102) | The acceptable gap at each "Oui" (grams or percent, per bag group or per variety), who is alerted above it, after the "few weeks" of logged gaps (`fin_de_sachet.ecart_g`). Also C6: when "stock théorique" and "stock physique" disagree, which one wins and who corrects the other | Lukasz | S |
| LU-20 | Product photos (77, 78) and moving them to WordPress (86) | Who takes the product photos and when; which Google account and Drive folder they go to and how they are named; which photos are "approved"; whether the CRM uploads to Drive itself (and whether that also covers quotes, invoices, parcel photos and videos) or Drive is only a copy; how photos get onto WordPress (Karol by hand, or automated). See "Google Drive and WordPress" below | Karol, with Lukasz | M-L |

### Other decisions and accounts needed

| # | What | Evidence | Impact | Who | Effort |
|---|---|---|---|---|---|
| P2-1 | Slack workspace, channels and a bot token (for P0-1) **Wave 14: still needed**; the drain that uses them is built (P0-1). | Spec channels #achats, #reception, #stock, #produits and a per-product thread (field 44) | Nothing can be delivered without them | Lukasz | S |
| P2-2 | WooCommerce access: order webhook plus read-only REST API key (for P0-6, P1-1) **Wave 14: only the read-only REST key is needed now** (sales are pulled, so no webhook and no public address; P0-6, P1-1). | `deploy/README.md` "n8n": the WooCommerce webhook needs a public HTTPS address for n8n (an `n8n.` host on sslip.io or a real domain) | Sales and product IDs stay fake | Lukasz (shop admin) | S |
| P2-3 | "Produit non relié" at step 100 gets no task, although Karol must act | `docs/phases/phase-E-sales-and-stockouts.md`, section 7 | A sale on an unlinked product is only an orange row | Lukasz | S |
| P2-4 | A second warehouse person, or an account for Pépé | PLAN.md A3: `profil.role` is unique, one account per role; no screen creates users (only SQL on the VPS) | Two people sharing the LUMECAV login means the Journal cannot tell them apart | Lukasz decides; Saad changes the schema if needed | M |
| P2-5 | Label printer and scanner hardware (for P0-3, P1-12) **Wave 14: the printer is known** (Zebra "ZDesigner Étiquettes CBDOO", 98 x 150 mm); the handheld scanner is still to choose. | See those rows | Physical labelling | Lukasz buys | S |

---

## P3: nice to have

| # | What | Evidence | Who | Effort |
|---|---|---|---|---|
| P3-1 | A real domain instead of `72-62-233-218.sslip.io` **Still open**: owner decision, deferred by the user. | HANDOFF plan row 2 ("later, owner decision"); `LUMECAV_HOST=... bash deploy/deploy.sh` does the switch and logs everyone out once | Owner, then Saad | S |
| P3-2 | "Imprimer le plan du box" prints nothing: it records a `plan_box` row (bags to drop off, references to bring back), stamps those bags and writes a Journal row **Wave 14: done** (0739: the plan follows the v10 "à ramener" rule the Plan tab shows, printed on A4 with "Réimprimer le dernier plan"; the Monday and Thursday list uses the same rule). "Emplacement au box" stays blank until LU-06. | `Stock.tsx:653`, `l_plan_box` (`0501_rpc_stock.sql:1140-1186`) | Saad, after LU-06 | S |
| P3-3 | Wave 8 leftovers: `dernier` price derived client side; `m_scan_local` clears `derniers_sachets_le` on any lot; hand-written `Btn qui` lists **Wave 14: done** ((a) 0734 freezes `dernier` in the comparisons and Débloquer recomputes them; (b) 0734 clears the flags only for a bag of a lot printed since; (c) `FichesProduit.tsx` reads its `qui` lists from one table, `QUI_CLIC_FICHE`). | HANDOFF.md:109-112 | Saad | S |
| P3-4 | Open security items: L-4 dependency bump, F8 draft-edit race; label dates still visible to Gauthier and Jay **Wave 14: F8 done** (0735 plus the client half); **dates done end to end** (0742 plus the Parcours payload fix); **L-4 done** 2026-09-29 (vite 6, vitest 4, react-router-dom 7, `npm audit` 0). | `SECURITY_AUDIT.md:217-225` | Saad, owner approves the bump | S |
| P3-5 | `notification` and `action_log` grow forever **Wave 14: done** (0731, weekly job lumecav_purge_historique: Slack rows sent or given up, including the backlog skipped at activation, deleted after 90 days; Retour 6 months; Journal never). | No retention job | Saad | S |
| P3-6 | Mistral API account and cost for OCR **Unchanged**: the `mistral-key` account serves the live OCR. The page checks would add a cost (question 9 of docs/wave14/woo.md). | n8n credential `mistral-key` (`deploy/README.md`, n8n) | Owner | S |
| P3-7 | Spec loose ends to raise with Lukasz: step 93 threshold (12 h or 1 day), fixed carrier list (step 29), no deadline on "colis attendu" before "Pas reçu" (step 35) **Wave 14: done with owner defaults** (step 93: 1 day, then every 2 days; step 29: DPD, UPS, DHL and MONDIAL RELAY added in 0732 and the n8n label schema; step 35: "colis attendu depuis N jours", orange from day 15, no message). Open: question 4 of docs/wave14/flow.md. | `docs/phases/phase-CD-publishing-and-stock.md:173`, `phase-B1-reception-and-qc.md:159-160` | Lukasz | S |

---

## Google Drive and WordPress: what goes there, and what is set up

Short answer: **nothing is set up on the CRM side.** Nothing in the repo or the deploy kit holds a
Google credential, a Drive folder id or a service account, and the CRM has no WordPress or
WooCommerce credentials. Whether LUMECAV already owns a Google Workspace or a shared Drive is
unknown (ask Lukasz and Karol). Every file the CRM takes today stays in Supabase Storage on the VPS
(bucket `fichiers`, path `{entity}/{id}/{field}/{file}`, `src/adapters/storage.ts`), included in
the nightly encrypted backup. A quote or invoice dropped while creating an order is stored under a
draft id, `commande/nouvelle-<uuid>/...` (`src/screens/commandes/NouvelleCommande.tsx:78`, `:146`),
not under the order number. The Drive driver does not exist (`storage.ts:68` lists only
`supabase`). The CRM never writes to WordPress by design (`src/adapters/wordpress.ts` header).

| Item | Per the spec it goes to | Today on live | Set up? |
|---|---|---|---|
| Quote, invoice, payment proof, credit note, tracking capture | CRM, and Drive under the "photos and files go through the CRM to Drive" rule | Supabase Storage `commande/<id>/...` (or `commande/nouvelle-<uuid>/...` when dropped at creation) | No Drive (LU-20) |
| Label photo, carton photo, opening video, sample photos, supplier analysis, open-product photo | Drive, through the CRM (step 39 says "stored to the Drive") | Supabase Storage `reception/...`, `ligne/...`; video fake until lane (b) | No Drive (LU-20) |
| Product marketing photos (77, 78) | Drive, then Karol puts them on WordPress (86); step 92 check 3 expects a photo from the batch's Drive folder | Nowhere in the CRM: steps 77 and 78 have no screen and no Parcours step. Step 86 is only a "Photos OK" button under a LU-20 panel | No |
| Product page text (81-83) | WordPress, written by Gauthier by hand | CRM keeps only the link (84) | Nothing needed |
| WooCommerce product ID (84) | CRM reads it from the WooCommerce API | Invented hash (P1-1) | No API key |
| Sale prices (89) | Karol pastes them into WordPress by hand | CRM stores the validated prices | Nothing needed |
| Homepage carousel (90) | Karol updates it on WordPress by hand | "carrousel" task for Karol after "En ligne" | Nothing needed |
| Website sales and cancellations (100) | WooCommerce webhook to the CRM | Simulation button only (P0-6, P0-7) | No webhook |
| AI page checks (85, 92) | Read the published page | Fixture, always OK (P1-2) | No |
| Small-bud option (105) | Lukasz creates it on WordPress by hand, then clicks "Option créée sur la fiche" | Task in his Mon poste ("Créer l'option small bud sur ...") | Nothing needed |

A proposal to take into the LU-20 discussion (not decided): keep Supabase Storage as the source
the CRM links to, and mirror into one shared Drive through an n8n Google Drive node with a
service account, for example `Commandes/CMD-2026-00X/{devis,facture,...}`,
`Réceptions/REC-2026-00X/`, `Produits/<Réf. CBDOO>/<batch>/photos`. CRM links then never break
when someone reorganises Drive. Two constraints to carry into it: the mirror must file by the
order a column belongs to, not by the storage path (creation-time files sit under
`commande/nouvelle-<uuid>/`); and a Google service account has no Drive storage of its own, so it
needs a Shared Drive (Google Workspace) or an OAuth credential of a real Google user.

---

## What is simulated or fake on the live site

| Spec step | What the screen does | Real? | Row |
|---|---|---|---|
| 3, 4, 21, 29 | Quote, invoice and label reading | **Real** (n8n and Mistral OCR) | P1-9 for outages |
| 33 | Opening video | Fake name, nothing recorded | In progress (b), P0-5 |
| 50, 69, 75 | Label printing | Rows only, nothing printed, placeholder QR | P0-3 |
| 77, 78 | Product photos | Absent: no screen, no Parcours step | LU-20 |
| 84 | WooCommerce ID | Hash of the slug | P1-1 |
| 85, 92 | AI page checks | Always OK unless the URL contains "brouillon" | P1-2 |
| 95, 102, 112 | QR scan | Drop-down plus button | P1-12 |
| 97, 111 | Box plan print | Records the plan and stamps the bags, prints nothing | P3-2 |
| 100 | Sales and cancellations | Simulation buttons | P0-6, P0-7 |
| 103, 104 | CRM SAV intake | Simulation button (the only intake for Jay) | P0-7, LU-18 |
| All Slack steps | Slack | Written to a table, never sent | P0-1 |
| 24, 25, 93 | Timed reminders | Badge only, no job | P1-3 |
| (dev) | "Jour suivant" | Hidden and refused on the real clock | OK |

---

## Cleaning the test data without a purge

`deploy/mise-en-service.sh` must never be re-run: it purges every business row (accounts and the
access matrix survive) and refuses anyway once the clock is real (`mise-en-service.sh:68-75`,
`mise-en-service.sql:84-88`). Two options instead, both needing Lukasz's yes:

**Option A, through the app (no SQL).** Lukasz rules both litiges `Retour fournisseur` with the
comment "test". This stops before labels, so no bag or stock row is created. It adds two
"Litige tranché" tasks for LUMECAV and two for Karol, to close with "Fait". Mind P1-10: the
"Nouveau produit Amnesia" line keeps the order open until a name is validated, and validating it
starts the product-page chain for Gauthier. Gauthier's naming task and the Amnesia product sheet
stay until then. What remains forever: a closed or open CMD-2026-001, supplier `test` in the
lists, the Journal rows, and the next real order numbered CMD-2026-002.

**Option B, one scoped cleanup script (recommended if done before the first real order).**
1. Read-only inventory on the VPS: every row tied to supplier `test`, `CMD-2026-001` and
   `REC-2026-001` (commande, ligne, reception, fiche_produit, nom_propose, echantillon, avoir,
   tache, notification, action_log, journal, plus the `test` row in fournisseur) and every storage
   object under `commande/CMD-2026-001/`, `reception/REC-2026-001/` and `ligne/<those line ids>/`,
   plus the draft paths the order's file columns point at (`commande/nouvelle-<uuid>/...`, see the
   Drive section): list files from the columns, not only by prefix. Check that nothing real is
   mixed in.
2. `/opt/lumecav/bin/lumecav-backup.sh` first.
3. One transaction that deletes exactly those rows in foreign-key order, then writes one Journal
   row ("données de test supprimées"). Resets the CMD, batch and supplier counters (`_compteur`)
   and the REC counter (`reception_seq`) only if no other order or parcel exists.
4. Delete the files through the Storage API, never by deleting `storage.objects` rows: that
   leaves the files on disk (`deploy/mise-en-service.sql:93`).

Effort M for Saad, most of it the inventory and a dry run on a copy of the live dump.

## Owner requests after the gap review

| What | Evidence | Impact | Who | Effort |
|---|---|---|---|---|
| Printed order preparation sheet as a paper fallback ("JUST IN CASE on day tablet is off"), generated automatically and laid out like today's Google Sheet report "Report - Résumé (aide Preparation commande) - V31 A": one row per ordered item with shipping method, order number, quantity, bin (A11...), product, grammage, validated box, customer note, basket total | Lukasz, WhatsApp 2026-09-26 5:36 PM, with a photo of the current sheet; the current export-to-Zebra process is described in `C:\Users\LENOVO\Downloads\table-export-etiquettes-lumecav-v1.html` | Without it a tablet outage stops order preparation | Needs WooCommerce orders in the CRM first (read-only REST key, see `docs/integrations.md` section 2, and LU-13 export automation); then Saad | M once orders flow in |
