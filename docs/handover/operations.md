# Operations: day-to-day procedures

The CRM is **live with real business data**. These procedures are written for the people who
run it: the CRM users (Lukasz, Karol, LUMECAV, Gauthier, Jay), the Admin account holder, and
whoever holds the server access. Button names are in French, exactly as on screen.

Ground rules (`HANDOFF.md`, `deploy/ACCESS.md`):

- Everything you click is real and stays in the CRM. A wrong click: **Retour** (top right)
  undoes your own last click; on a finished step, **Corriger cette étape** reopens it.
- Anything run on the server (`ssh root@72.62.233.218 ...`) that changes data needs the
  owner's explicit yes first. Read-only commands are safe.
- Something looks broken: stop, take a screenshot, note the order number and step, and send it
  to whoever maintains the CRM now. Do not work around it.

Contents: 1 accounts and access, 2 daily use, 3 monitoring and backups, 4 scheduled jobs,
5 printing, 6 J0 opening stock and the 47 local bags, 7 switching on the features that wait
for Lukasz, 8 renewals and upkeep, 9 removing test data, 10 a new spec version, 11 where the
logs are, 12 wave 15 (once deployed).

## 1. Accounts and access

There are six logins, one per role (Lukasz, Karol, LUMECAV, Gauthier, Jay, Admin). Nobody can
sign up: accounts exist only from the initial install. Only the **Admin** account can manage
the others, from screen **Accès**, block **Comptes**. Passwords: at least 12 characters with a
lower case letter, an upper case letter and a digit.

### 1.1 Sign in

1. Open `https://lume33.cloud`.
2. Type the email and the password, click **Se connecter**.
3. You land on **Mon poste** (your task list) or the first screen you are allowed to see.
4. If the CRM asks for a 6-digit code ("Double authentification"), open your authenticator
   app (Google Authenticator, Authy) and type the code of the entry named "LUMECAV CRM" (the
   issuer the CRM registers, `src/hooks/mfa.ts`).
5. Forgotten password: the sign-in page says "Mot de passe oublié ? Demandez à l'Admin de le
   réinitialiser." Go to 1.3.

### 1.2 Change your own password

1. Top bar: click **Mot de passe**.
2. Type the current password, the new one twice, confirm. If you use 2FA, the form may also
   ask for your 6-digit code.
3. You should see "Mot de passe changé". Your other open sessions are closed; this one stays.

### 1.3 Give someone their access back (forgotten password)

Done by the Admin account holder (`src/screens/transverse/Acces.tsx`,
`docs/wave14/comptes.md`).

1. Sign in as **Admin**. Open **Accès** in the menu.
2. Scroll to the block **Comptes**. If it shows "Entrez le code de votre double
   authentification pour voir et gérer les comptes.", click **Entrer mon code** and type
   Admin's 6-digit code (Admin must have 2FA set up; if it does not yet, the CRM walks you
   through enrolling a phone first).
3. Find the person's row (columns: Compte, Identifiant, Dernière connexion, Double
   authentification, Mot de passe).
4. Click **Réinitialiser le mot de passe**, read the confirmation, click the red
   **Réinitialiser le mot de passe** button again.
5. A provisional password appears once ("Mot de passe provisoire de ..."). Click **Copier**,
   give it to the person privately (not by email or group chat), then click **J'ai noté**. It is
   never shown again and never written to the Journal.
6. The person signs in with it and must choose a new password at once. Their other sessions
   end within the hour.
7. What you should see afterwards: the Journal (screen R) has a line for the reset.

You cannot do this on your own account ("Votre compte : boutons en haut de page"): use 1.2.

### 1.4 Someone lost their phone (2FA)

1. As Admin, **Accès**, block **Comptes**, pass your code if asked (1.3 step 2).
2. On the person's row click **Retirer la 2FA (téléphone perdu)** (shown only when the
   account has a phone registered), confirm.
3. You should see "Double authentification retirée pour ...". If an orange line says the
   removal was only partial, click it again.
4. The person signs in with their password; if 2FA is required for them, the CRM asks them
   to scan a new QR code with their new phone.

**Admin's own lost phone** cannot be fixed from the CRM (nobody else can manage accounts).
Server holder only (`deploy/ACCESS.md`, "Two-factor"):

1. Open the SSH tunnel: `ssh -N -L 8000:127.0.0.1:8000 -L 5433:127.0.0.1:5432 -L 15678:127.0.0.1:5678 root@72.62.233.218`.
2. Open Studio at `http://localhost:8000` (login `lumecav`, password `DASHBOARD_PASSWORD`
   from `/opt/lumecav/supabase/.env` on the VPS).
3. In the SQL editor, delete the Admin account's rows of `auth.mfa_factors`, for example
   `delete from auth.mfa_factors where user_id = (select id from public.profil where role = 'Admin');`
   (the query is derived from the schema: `profil.id` is the `auth.users` id).
4. Admin signs in again and enrols a new phone.

### 1.5 Retire the initial passwords file

At first install the server generated random passwords for the six accounts into
`/root/lumecav-comptes.txt` (root only). It should be retired once everyone has their own
password (`HANDOFF.md`, wave 14 step 10):

1. As Admin, **Accès**, **Comptes**: for each account click **Demander un nouveau mot de
   passe** and confirm. The "Mot de passe" column shows **À changer**.
2. Each person signs in and is asked for a new password; the flag clears by itself.
3. When no row says **À changer**, ask the owner before deleting the file on the server
   (`ssh root@72.62.233.218 'rm /root/lumecav-comptes.txt'`).

### 1.6 Change who can see or do what

1. As Admin, open **Accès**. The table lists screens (rows) and roles (columns).
2. Pick `rien`, `voir` or `modifier` in a cell. You should see "Accès mis à jour". It applies
   at the person's next page load. The Admin column cannot be changed.
3. Changes are written to the Journal. Granting access rights requires Admin's 2FA code.

### 1.7 Turn mandatory 2FA at sign-in on or off

Today nobody is forced to set up 2FA at sign-in (migration `0744`, decided 2026-09-29), but
Accès changes, order cancellation and account actions still require a code. To force
enrolment for the roles that can reach those actions (Lukasz and Admin with the seeded
matrix), the server holder runs, with the owner's yes:

```bash
ssh root@72.62.233.218 "docker exec supabase-db psql -U postgres -c 'update app.reglage_2fa set obligatoire = true;'"
```

`false` turns it back off. Warn Lukasz first: at his next page load the CRM asks him to scan a
QR code.

### 1.8 A new person takes over a role

The CRM has one account per role (`profil.role` is unique, `0002_identity.sql`) and no screen
to create accounts: new users can only be made with SQL on the VPS (`docs/gaps.md`, P2-4). To
hand a role (for example Karol's) to someone else, reset that account's password (1.3) and
give it to the new person. Changing the login email would be done in Studio (Authentication,
Users) through the tunnel: not documented by the project, **unverified**; test it first.
Adding a second person to the same role needs a schema change (`PLAN.md` assumption A3,
`docs/gaps.md` P2-4), otherwise two people share a login and the Journal cannot tell them
apart.

## 2. Daily use (summary)

The illustrated guide is `docs/guides/premiere-reception/Guide-premiere-reception.docx`
(16 steps with screenshots). In short (`docs/guides/premiere-reception/build_guide.py`):

1. **Lukasz**, Commandes: **+ Nouvelle commande**, drop the quote (**Déposer le devis (PDF)**),
   **Créer**. Check the supplier (**Valider ce fournisseur**) and the lines (**Valider**).
2. **Karol**, Mon poste: open the "à vérifier" task, tick the four checks (Prix d'achat / g,
   TVA, Fournisseur, IBAN), **Passer en Vérifié** (or **Signaler un problème**).
3. **Karol**: pay the supplier, attach the proof (**Preuve de virement**, **Prendre une photo**
   or **Importer un fichier**, **Confirmer**), **Marquer comme payé**. Optional later: tracking
   and **Marquer comme expédié**; the invoice with **Déposer la facture (PDF ou photo)** then
   **Uploader la facture**.
4. **LUMECAV**, Colis: **+ Réception**, **Prendre la Photo étiquette d'expédition**; film the
   opening (**Enregistrer la Vidéo**, **Arrêter la Vidéo**, **Confirmer**); **Relier à une
   commande**; answer **Échantillons dans le colis ?**; per line **présent**/**absent** and
   **Analyse Fournisseur OK ?**; **Contrôler**.
5. **LUMECAV**, Contrôle qualité: **Enregistrer la pesée**, **Enregistrer la checklist**, the
   bag question, the photo, then **Valider le contrôle qualité**. Result: **Prêt à produire**
   or **Litige** (Lukasz decides on **Litiges**).
6. New product only: LUMECAV saves the **Caractéristiques** and picks or proposes a name;
   **Gauthier** (or Lukasz) validates it in **Produits** with **Nom validé** before labels.
7. **LUMECAV** (the very first time: only after 6.5 has run): **Imprimer les étiquettes**, check the preview, **Imprimer**; bag and stick;
   **Tous les sachets sont étiquetés**.
8. **LUMECAV**, Stock: type the **Emplacement local**, **Enregistrer**; adjust the split with
   **Modifier la répartition** if needed; Scan the bags that stay at the local (**Au local**,
   field **ID du sachet**); Stock, tab **Plan du box**, **Imprimer le plan du box**.
9. The order closes by itself once every line is finished. If not, its last Parcours step says
   what it waits for and whose turn it is.

Mon poste refreshes by itself every 30 seconds while open. Slack is not switched on, so nobody
gets pinged: Mon poste is the inbox.

## 3. Monitoring and backups

### 3.1 The Admin alert band

When the server watchdog finds a problem, Admin sees a band under the top bar listing it
(after passing its 2FA code). Nothing in the band means nothing is wrong. On 2026-10-14 the
only alert was "Copie hors serveur jamais faite" (the laptop backup pull, see 3.4).

### 3.2 Check the server by hand (server holder)

```bash
ssh root@72.62.233.218 /opt/lumecav/bin/lumecav-veille.sh --verbeux
```

One line per check: `disque`, `sauvegarde_db`, `sauvegarde_fichiers`, `sauvegarde_n8n`,
`conteneurs`, `site`, `certificat`, `taches_quotidiennes`, `lecture_ocr`, `deux_facteurs`,
`exercice`, `rapatriement`, `slack`, `ventes_export`; each `ok`, `alerte`, `critique` or
skipped (`deploy/veille/lumecav-veille.sh`). History: `ssh root@72.62.233.218 journalctl -t lumecav-veille`.
Containers: `ssh root@72.62.233.218 docker ps` (14 were running on 2026-10-14).

### 3.3 What is backed up (automatic)

| What | When (UTC) | File in `/var/backups/lumecav/` | Kept |
|---|---|---|---|
| Database, encrypted | 03:30 daily | `YYYY-MM-DD.dump.gpg` | 14 days |
| Uploaded files, encrypted per file | 03:30 daily | `stockage/...tar.gpg` + `YYYY-MM-DD-stockage.manifeste.gpg` | deleted files 30 days in `stockage/.corbeille/` |
| n8n (workflows, credentials, its key) | 03:40 daily | `n8n-YYYY-MM-DD.tgz.gpg` | 14 days |
| Before each migrating deploy | at deploy | `avant-migration-<stamp>.dump.gpg` | 14 days (the nightly script deletes every `*.dump.gpg` older than 14 days, `deploy/backup/lumecav-backup.sh`) |
| Restore drill report | Sunday 05:15 | `exercice-YYYY-MM-DD.txt` (line 1 PASS or FAIL) | 90 days |

Check: `ssh root@72.62.233.218 'ls -lh /var/backups/lumecav/'`. Restore procedure:
`deploy/backup/restore.md`.

### 3.4 Off-server copy (to restore on a company machine, **currently not running**)

Backups are encrypted with a public key; only the matching private key
(`lumecav-backup@local`) can read them, and it was on Saad's laptop only. The daily pull task
`LumecavBackupPull` was disabled by hand, so backups exist only on the VPS. To fix, on a
Windows PC the company controls:

1. Install Git for Windows (for `gpg`, `ssh`, `sftp`) and give the PC an SSH key accepted by
   the VPS, saved as `%USERPROFILE%\.ssh\lumecav_vps` (the path `pull-backups.ps1` uses).
2. Import the existing private key first if you have it (`gpg --import lumecav-backup-sec.asc`,
   file from Saad). The next step checks `gpg --list-keys lumecav-backup@local` and generates a
   **new** pair only when none is found. **A new pair cannot read the old backups.**
3. In an elevated PowerShell in the repo: `powershell -ExecutionPolicy Bypass -File deploy\backup\setup-laptop.ps1`
   (creates the key pair if missing, exports the public key to
   `%USERPROFILE%\.lumecav-backup\lumecav-backup-pub.asc`, registers the task: daily 06:00
   and at logon, hidden).
4. If the key pair is new, copy its public key to the VPS (`deploy/README.md` section 4, Git
   Bash; add `-i <your key>` if your SSH key is not the default one):

   ```bash
   ssh root@72.62.233.218 'mkdir -p /etc/lumecav && chmod 700 /etc/lumecav'
   scp ~/.lumecav-backup/lumecav-backup-pub.asc root@72.62.233.218:/etc/lumecav/backup-pubkey.asc
   ssh root@72.62.233.218 'chmod 600 /etc/lumecav/backup-pubkey.asc'
   ```

   `pull-backups.ps1` connects to `root@72.62.233.218` with the key file
   `%USERPROFILE%\.ssh\lumecav_vps` (its `$VPS` and `$SshKey` variables): put the company PC's
   key at that path, or change those two lines.
5. Set a passphrase (`gpg --passwd lumecav-backup@local`) and store an offline copy of the
   private key in a password manager and on an encrypted USB stick.
6. Run once: `Start-ScheduledTask -TaskName LumecavBackupPull`; files arrive in
   `%USERPROFILE%\LumecavBackups\`. The watchdog's `rapatriement` alert clears.
7. Monthly: `powershell -File deploy\backup\pull-backups.ps1 -Verifier` (decrypts the newest
   dump, manifest, n8n archive and one file to a temp folder, checks them, deletes them).

## 4. Scheduled jobs (nothing to do, know they exist)

| Job | When | What |
|---|---|---|
| pg_cron `lumecav_jobs_quotidiens` | 04:00 UTC daily | Stock alerts (à ramener, à recommander, Box produit touché) and reminders (late parcel step 24, missing invoice step 25, product sheet stuck step 93) (`0720`, `0732`) |
| pg_cron `lumecav_purge_historique` | Sunday 04:30 UTC | Deletes sent Slack rows after 90 days and undo history after 6 months; the Journal and tasks are never deleted (`0731`) |
| Host crons | 03:30, 03:40, Sunday 05:15, every 10 min at :07 | Backup, n8n backup, restore drill, watchdog (section 3) |

## 5. Printing

Bag labels (Zebra, 98 x 150 mm) and the box plan (A4) print from Chrome with `window.print()`.

One-time settings on the PC that prints (`docs/wave14/impression.md`, `docs/etiquettes/README.md`):

1. Zebra driver ("ZDesigner Étiquettes CBDOO"): default stock **98 x 150 mm**, portrait.
2. Chrome print dialog: that printer, margins **Aucune**, scale **100 %**.
3. Test: on a line's Étiquettes screen use **Relancer l'impression** (writes nothing) and print
   one label.

Daily: labels come from **Imprimer les étiquettes** (new bags are numbered from S-1401, or
from S-1448 once the 47 local bags of 6.5 are in; **do not print before 6.5 has run**); a
damaged label: **Réimprimer** on its row. Box plan: Stock, tab **Plan du box**, **Imprimer le
plan du box** on an A4 printer (not the Zebra) or "Enregistrer au format PDF"; **Réimprimer le
dernier plan** if nothing came out. The "Emplacement au box" column is blank until the box map
(LU-06) exists: write it by hand.

Scanner: a 2D (QR) keyboard-wedge scanner set to send Enter after each code, ideally in the
French AZERTY layout (`docs/etiquettes/README.md`, "Scanning"). On Android, Chrome can scan
with the camera (**Scanner**).

## 6. J0: the opening stock (done 2026-10-16) and its follow-ups

J0 is the one-time import of the bags that existed before the CRM, from Lukasz's label list
v3 (`docs/reference/sources/B2-stock-etiquettes-v3.xlsx`, labels S-0001 to S-0889; 885
imported, S-0853 to S-0856 left out). **It was
imported on the VPS on 2026-10-16** around 16:25 (UTC+1). Source: commit `cd93db3` on Saad's
personal copy (`HANDOFF.md` and `deploy/stock-j0.md`, "Rehearsals and runs on record"), not
yet in this repo copy ([README.md](README.md)).

What was recorded:

| Run | Result |
|---|---|
| Backup just before | "backup 2026-10-16: base ok, stockage ok" |
| Final rehearsal | no error; listing 1: "Au box", Box 1 362 bags 104,500 g and Box 2 523 bags 160,500 g; listings 2 to 4 empty; `ROLLBACK` |
| Import (`-v executer_j0=1`) | no error; 885 bags and 46 references inserted; the same listings; `lignes_j0` = 46 (one Inventaire row per reference, reference `J0 16/10/2026`); `COMMIT`; "J0 imported and committed" |

The file was `deploy/stock-j0.sql`, sha256 starting `bf87df4f`, generated with
`python deploy/stock-j0.py --date 2026-10-16 --sans "Trim CTF Heaven" --expect-bags 885 --expect-grams 265000`.
It and the outputs `deploy/stock-j0-backup.out`, `deploy/stock-j0-repetition.out`,
`deploy/stock-j0-import.out` are gitignored and stay on Saad's laptop (`E:\Saad\Lumecav\deploy\`).

Since J0, the Stock screens read the ledger (the "Inventaire J0 pas encore écrit" notice is
gone), stock alerts can fire, and scanning an imported label should answer for that bag.
`deploy/stock-j0.md` (newer copy) notes that this last point was not yet checked on the live
screen when it was written.

### 6.1 Check J0 on the server (read only)

```bash
ssh root@72.62.233.218 "docker exec supabase-db psql -U postgres -tAc \"select count(*) from public.mouvement where reference like 'J0 %'\""
```

Expected: `46`. `0` would mean J0 is not in the database. The query is the guard the J0 file
and `app.j0_stock` use (`deploy/stock-j0.py`, migrations `0726` to `0729`).

### 6.2 Check J0 in the CRM (anyone with the Stock or Scan screen)

1. **Stock**: each variety of the label list appears, with its J0 date in Inventaire, and its
   bag list shows each bag's Emplacement (Box 1 or Box 2 and the slot).
2. **Stock**, tab **Plan du box**: "à déposer" does not list the J0 bags (they carry
   `plan_id` `J0`).
3. **Scan**: scan a stuck label, for example S-0001: it must answer for that bag, not
   "Étiquette inconnue".

If a variety shows 0, check its "Par produit" row in the workbook. A wrong count is corrected
with an Inventaire row, never by editing bags or the ledger (`deploy/stock-j0.md`, Step 5,
newer copy).

### 6.3 Never run J0 again

A second run is refused twice: by the file's own guard ("J0 import refused: J0 was already
written") and by `app.j0_stock` ("J0 déjà écrit"). The commands in `deploy/stock-j0.md` are
kept as a record only. The `deploy/stock-j0.py` on `main` here is the older v2-3 version and
does not match what ran.

### 6.4 Follow-ups left out of J0 on purpose (still open)

Decided by Saad on 2026-10-16 in place of Lukasz's answers (`deploy/stock-j0.md`, "Decided by
Saad 2026-10-16", newer copy). Each one is to be added as an **Inventaire row with its bags,
never an edit of J0**:

| Follow-up | State when recorded | What is missing |
|---|---|---|
| The 47 bags already at the local ("Ramenés au local, hors liste", 18 products, 16,250 g) | **Ready, not run.** Taken as full bags, numbered S-1401 to S-1447; file `deploy/stock-j0-local.sql` and labels `docs/etiquettes/etiquettes-zebra-ramenes-s-1401-a-s-1447.pdf` on Saad's laptop (commit `d372291`, not yet in this copy) | the run itself (6.5) |
| Trim CTF Heaven, labels S-0853 to S-0856 (4 bags, Box 1, zone 3, niveau 1) | open | weigh each bag, confirm the product name and the batch |
| Carton 4438 (Box 2 n°4) and the resins | open | label, then the same path |

### 6.5 Adding the 47 local bags (S-1401 to S-1447), once

Source: `deploy/stock-j0.md`, "After J0: the bags Ramenés au local", in commit `d372291`
(not yet in this copy). Why it matters: after J0 the CRM sees the local as empty, so almost
every variety is "à ramener" and the Monday "À ramener" list would name them all.

**Until this has run, nobody prints bag labels from the CRM** (**Imprimer les étiquettes**,
screen J). The file refuses unless the bag counter `public._compteur` row `sachet` is still
exactly 1400, and a CRM print would number new bags S-1401 upward, the same numbers as the 47
labels generated for the local bags (`docs/etiquettes/README.md` and `deploy/stock-j0.md` of `d372291`;
the consequence for the printed labels is inferred, unverified).

Server holder, from Git Bash in the checkout that holds the file, with the owner's yes:

1. Labels, if not done yet: print `docs/etiquettes/etiquettes-zebra-ramenes-s-1401-a-s-1447.pdf` on the Zebra
   (98 x 150 mm) and stick each label on a full bag of its product at the local (the PDF is
   built by `python docs/etiquettes/generer.py --ramenes`).
2. Check the file: `sha256sum deploy/stock-j0-local.sql` must match the value recorded in the
   runbook (it starts `b7ba9e3f`). If the file is missing, regenerate it with
   `python deploy/stock-j0.py --ramenes-local --date 2026-10-16 --expect-bags 47 --expect-grams 16250`
   (its sha256 will then differ because of its "Generated" line).
3. Backup: `ssh root@72.62.233.218 "/opt/lumecav/bin/lumecav-backup.sh && ls -lh /var/backups/lumecav/ | tail -3"`.
4. Rehearsal (no variable: it ends in `ROLLBACK`, nothing written):
   `ssh root@72.62.233.218 "docker exec -i supabase-db psql -U postgres -P pager=off" < deploy/stock-j0-local.sql > deploy/stock-j0-local-repetition.out 2>&1`.
   Expected: no `ERROR`; listing 0 `compteur_avant` 1400 and `a_ramener_avant` 46; listing 1,
   18 rows from White Widow (4 bags, 1,000 g, S-1401 to S-1404) to Trim USA (3 bags, 1,500 g,
   S-1445 to S-1447), all En stock local; listing 2, 47 bags, 16,250 g, `lignes_inventaire`
   18; listing 3, 18 Inventaire rows "J0 16/10/2026", author Lukasz; listing 4
   `compteur_apres` 1447, `a_ramener_apres` 31; then `ROLLBACK` and "Rehearsal only".
   Fewer than 46 "before" only means bags were scanned to the local since J0.
5. Run, once, only if 4 matched: the same command with `-v executer_local=1` after
   `-P pager=off`, output to `deploy/stock-j0-local-import.out`. The same listings, then
   `COMMIT` and "Bags added and committed". Any `ERROR`: nothing was written.
6. After it, the next CRM label is S-1448; scanning a stuck label such as S-1401 on **Scan**
   should answer for that bag.

The command lines in steps 3 to 5 follow the pattern the runbook records for J0 itself
("The J0 file of 2026-10-16"); the runbook gives the 47-bag file's switch and expected output
but not its exact command line. The `.out` file names are a suggestion.

### 6.6 The other follow-ups (Trim CTF Heaven, carton 4438, the resins)

Where Inventaire rows are written in the CRM (the sources do not say which flow fits these
follow-ups: decide it with Lukasz before entering anything, **unverified**):

- **Mouvements**, **Ajouter un mouvement (Inventaire)** (Karol or Lukasz), then **Ajouter**:
  one row for a Réf. CBDOO, a Forme, a Quantité (g) and a mandatory Commentaire; it creates no
  bag (`src/screens/stock/Mouvements.tsx`). The Réf. CBDOO list is built from `v_stock` and
  the references already in the ledger (`useVarietes`, `src/hooks/stock.ts`), so a product that J0 left out,
  such as Trim CTF Heaven, is probably not offered there (unverified).
- **Stock**, a product's page, block **Sac entamé**, **Enregistrer le sac entamé**: one bag
  ID and its weight; writes the bag "En stock local" plus an Inventaire row of the same
  weight, and makes today the variety's last "Oui" for end-of-bag gaps
  (`src/screens/stock/Stock.tsx`, `l_sac_entame`). Saad ruled it out for the 47 local bags
  because it "fits an opened bag, not full bags J0 missed" (`deploy/stock-j0.md` of
  `d372291`), which suggests the same for the other follow-ups (unverified).

For the remaining follow-ups (Trim CTF Heaven, carton 4438, the resins) nothing in the
sources is prepared yet; whether they need a one-off SQL file like 6.5 or a screen is
unverified: decide it with Lukasz.

## 7. Switching on the features that wait for Lukasz

Each is built, tested and off. Who provides what, and where the steps are:

| Feature | Lukasz provides | Then | Steps |
|---|---|---|---|
| Slack notifications | Slack workspace, channels `#achats`, `#reception`, `#stock`, `#produits`, a bot token (chat:write), member ids | token file on the VPS, `slack-install.sh`, a dry run on a scratch channel, map channels and people, `app.slack_activer` | `docs/wave14/slack.md`, "VPS" (its examples still use the old `sslip.io` address: use `https://lume33.cloud`) |
| WooCommerce product ID (step 84) | A read-only WooCommerce REST key (Settings > Advanced > REST API, permission Read, dedicated user) | n8n credential `woocommerce-lecture`, publish `LumecavWooProd84`, deploy with `VITE_WP_DRIVER=serveur`, then **Retrouver l'ID produit WooCommerce** on each live sheet | `docs/wave14/woo.md`, "Mise en service" step 3 |
| Sales export (LU-13) | the read-only WooCommerce key, how an exported order is marked, the grams attribute, export days, which shop orders were already exported at the J0 count of 2026-10-16, his go (J0 itself is done) | the `REGLAGES` constant in the `Réglages` Code node of `LumecavVentesExp`: `boutique`, `marqueur_cle` / `marqueur_valeur`, `premiere_commande`, `exportees_avant_j0`, `ids_ignores`, `cle_grammes`, mode `essai` for a week, then `actif` | `docs/wave14/woo.md`, "Mise en service" step 4 (it plans an `essai` run "on the J0 morning" to fill `exportees_avant_j0`; no record of that run exists in the sources, so those two values must be worked out with Lukasz) |
| AI page checks (steps 85, 92) | approval of the Mistral cost, the homepage carousel marker | the `REGLAGES` constant in the **`Entrée`** Code node of `LumecavVerifFich` (there is no node named `Réglages` in this workflow): `hotes: ['cbdoo.fr', 'www.cbdoo.fr']`, then `ia: true` once the cost is approved, `carrousel`; publish | `docs/wave14/woo.md`, step 5; `deploy/n8n/workflows/verification-fiche.json` |
| Watchdog Slack alerts / dead-man ping | a Slack incoming webhook / a healthchecks.io account | fill `VEILLE_SLACK_WEBHOOK` / `VEILLE_PING_URL` in `/etc/lumecav/veille.env` | `deploy/veille/veille.env.example` |

The six decisions LU-06, LU-13, LU-17, LU-18, LU-19, LU-20 and each wave 14 report's
"Questions for Lukasz" are listed in [decisions.md](decisions.md).

## 8. Renewals and upkeep

| Item | What to do | Source |
|---|---|---|
| Domain `lume33.cloud` | Renew at Hostinger before expiry; expiry date and auto-renew unverified | `HANDOVER.md` question 9 |
| VPS (Hostinger KVM 4) | Keep the plan paid; snapshots and reboots in hPanel | `deploy/ACCESS.md` |
| TLS certificate | Automatic (Caddy); the watchdog's `certificat` check warns 14 days before expiry | `deploy/veille/veille.env.example` |
| Mistral API | Keep billing active, or OCR stops ("Service de lecture indisponible") | `HANDOVER.md` section 9 |
| OS and Docker updates | Not covered by any script in the repo; plan them with a fresh backup first (unverified practice) | |
| Supabase images | `remote-install.sh` runs `docker compose pull` on every deploy, so a deploy may update Supabase images | `deploy/remote-install.sh` |
| n8n version | Pinned 2.40.5; change `VERSION` in `deploy/n8n-install.sh` and re-run it | `deploy/README.md`, "n8n" |
| Backup private key | Passphrase and offline copy (3.4) | `deploy/backup/restore.md` |

## 9. Removing test data entered on the live CRM

Only for rows someone created as a test, selected by a supplier name such as "test"
(`deploy/nettoyage-test.sh`, used once on 2026-09-28). Never `mise-en-service.sh`.

1. Inventory (read only):
   `ssh root@72.62.233.218 'bash /opt/lumecav/release/deploy/nettoyage-test.sh --fournisseur test'`.
2. Read the inventory with the owner; it ends with `RESUME|<rows>|<fingerprint>|<files>|<conflicts>`.
3. Pause the Slack workflow if it is running.
4. With the owner's yes, run `--executer` with the exact orders, receptions and the
   `--confirme <rows> --empreinte <fingerprint>` values from that inventory (full syntax in the
   script header). It backs up first, deletes in one checked transaction, then deletes the
   files through the Storage API.

## 10. Lukasz sends a new version of a spec or a label list

1. Save the file into `docs/reference/sources/` next to the old one, never over it.
2. Add its MD5 to `docs/reference/sources/README.md`, describe the changes in
   `docs/changelog.md`.
3. Compare with the CRM and plan the changes ([codebase.md](codebase.md), recipes).

## 11. Where the logs are

| Need | Where |
|---|---|
| Who changed what in the business data | CRM screen **Journal** (Lukasz, Admin) |
| Web requests | `docker logs --tail 100 -f lumecav-caddy` |
| Logins and failed logins | `docker logs supabase-auth` |
| Database errors and RPC refusals | `docker logs supabase-db` |
| Edge functions | `docker logs supabase-edge-functions` |
| OCR and automations | `docker logs n8n`, or the n8n editor's Executions through the tunnel |
| Backups | `/var/log/lumecav-backup.log`, `journalctl -t lumecav-backup` |
| Restore drill | `/var/log/lumecav-exercice.log`, `/var/backups/lumecav/exercice-*.txt` |
| Watchdog | `journalctl -t lumecav-veille` |

All `docker logs` commands run on the VPS (`ssh root@72.62.233.218 ...`); table from
`deploy/ACCESS.md`, "Logs".

## 12. Wave 15, once deployed (Lukasz's requests of 2026-10-16)

Committed upstream in `355d542` and `2cdf9ac` (not yet in this copy) and **not deployed** when recorded:
check first ([deploy.md](deploy.md), section 6b). Source: `docs/wave15/lukasz-retours.md`.

1. **Stock**, new tab **Retours du box** (after **Réachat**): every bag scanned "Au local"
   (brought back from the box), newest first, 200 rows at a time with **Afficher plus**, and a
   variety filter (**Toutes les variétés** by default). Kept six months (the weekly purge of
   the undo history); the Journal keeps every scan for Lukasz and Admin.
2. **Scan**, tab **Au local**: block **Derniers retours**, the last five, refreshed after each
   scan.
3. **Annuler** on a row (Lukasz, Karol, LUMECAV, Admin with the seeded matrix): type the code
   in the masked field, **Confirmer** (or **Fermer**). The bag goes back "Au box" and the
   Journal gets "Retour du box annulé". To redo it, scan the bag again. Refusals on screen:
   "Code incorrect", "Ce retour du box est déjà annulé", "Impossible : ce sachet n'est plus En
   stock local ...", "Impossible : le sachet a changé depuis ce scan".
4. The code is set by the migration with a default (in the report, not repeated here). Admin
   or the server holder changes it with the SQL line in [configuration.md](configuration.md),
   section 7. Tell the warehouse the new code privately.
5. The "à ramener du box" badge no longer shows in the **Alertes** column of the Stock table
   nor, from `2cdf9ac`, on a variety's page; the "À ramener" lists (the block under the Stock
   table, Scan, the Plan du box) keep it.
