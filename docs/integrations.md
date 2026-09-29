# External integrations: Google Drive, WordPress / WooCommerce, Slack

Research report, 2026-09-26. Read-only: nothing in the code, the database or the VPS was
changed. It answers the question "there is stuff that should be uploaded to Google Drive or
WordPress, right? What are these? And did we set up a good folder / account for them?", and
adds Slack, because the spec hands work from one person to the next through Slack messages.

Sources: the spec `phase-a-crm-horizontal-v2-58-2.html` (highest version in Downloads), the
English per-phase docs in `docs/phases/`, `PLAN.md` section 6, `src/adapters/*.ts`, the deploy
kit in `deploy/`, the migrations, and the local database (the same migrations as the VPS, plus
the uncommitted wave 11 migration `0722_video_reelle.sql`, which is not on the VPS and queues no
notification). Every claim cites a step number or a `file:line`. Anything I could not establish
is marked **unknown**.

Line numbers are those of commit c0a9513 (HEAD). Wave 11 is being built in the same checkout at
the time of writing (real opening video, live camera capture with a preview before upload,
"who acts next" messages; not committed, not deployed) and already shifts several cited `src/`
lines by a few lines. Where it changes a conclusion, the text says so.

## The short answer

| | What the spec wants | What is live today | Account or folder set up? |
|---|---|---|---|
| **Google Drive** | Every photo and video, plus the supplier analysis file, goes to Drive through the CRM; product photos for the shop are picked up from Drive (steps 27-58, 77, 78, 86, 92) | Nothing goes to Drive. Files stay in Supabase Storage on the VPS. On the live site the opening video is not even a real file (wave 11, uncommitted, makes it one) | **No.** No Google account, no Shared Drive, no folder, no credential anywhere in the repo or deploy kit |
| **WordPress / WooCommerce** | The CRM only **reads** the shop (steps 84, 85, 92) and **receives** paid orders by webhook (step 100). Everything written to the shop is done by hand by Gauthier and Karol | No connection at all. The WooCommerce product ID is a fake number computed from the link. The two AI page checks are canned. Sales only exist through a "Simulation" button | **No.** No site URL confirmed, no API key, no webhook |
| **Slack** | Four channels (#achats, #reception, #produits with one thread per new product, #stock), about 40 messages across the flow | Every message is written to an outbox table and **never sent**. Rows pile up unsent. The Mon poste task is the only thing that reaches a person | **No.** No workspace, app, token or webhook wired |

None of the three is on the remaining-work plan in `HANDOFF.md:378-388`, apart from LU-20
(the photo and Drive decision, owned on Lukasz's side).

**Update, wave 14 (2026-09-29).** Slack and WooCommerce are now built on the CRM side and
switched off until Lukasz's accounts exist: the Slack drain in section 3.3, the step 84
lookup, the page checks and the sales pull in section 2.2 (reports in `docs/wave14/`). Drive
is unchanged: files stay in Supabase Storage on the VPS unless Lukasz decides Drive (LU-20).

---

## 1. Google Drive

### 1.1 Everything the spec sends to Drive

The global rule, in the spec's "Règles valables partout" block (before step 1): *photos and
videos always go from the CRM to the Drive, never by hand*. On top of that the spec names
Drive explicitly at steps 39, 77, 78, 86 and 92.

| Step | File (field) | Who produces it | When | Spec says Drive | Where the CRM puts it today |
|---|---|---|---|---|---|
| 27 | Photo étiquette d'expédition (31) | LUMECAV | Parcel intake, mandatory before Relier | Global rule | `reception/<REC>/photo_etiquette/<stamp>_<name>` (`src/hooks/lecture.ts:100`, name stamped by `nomUnique`, `lecture.ts:37-41`) |
| 28 | Photo du carton, when Colis abîmé (32) | LUMECAV | Parcel intake, only if damaged | Global rule | `reception/<REC>/photo_carton/...` (`src/screens/reception/Receptions.tsx:321-324`) |
| 32 | Photos échantillons (37), parcel with no order | LUMECAV | "Aucune commande" path | Global rule | `reception/<REC>/photos_echantillons/...` (`Receptions.tsx:371-374`, `src/screens/transverse/EcranEtape.tsx:334-337`) |
| 33 | Vidéo d'ouverture (35) | LUMECAV | Right after the fiche colis, before Relier (rule of 21/09); the spec says filmed "depuis le CRM", from the phone (v1) | Global rule | **Live: not a file.** `f_video` writes the text `video_<REC>.mp4` and uploads nothing (`supabase/migrations/0300_rpc_reception.sql:196-197`); the "lire" link only shows a toast "Lecture de la vidéo : simulation" (`Receptions.tsx:447`). Wave 11 (uncommitted) records or picks a real file, uploads it to `reception/<REC>/video/<file>` and records the path through the new `f_video_fichier` (`0722_video_reelle.sql`) |
| 37 | Photos échantillons (37), order path | LUMECAV | First step after Relier, if samples are in the parcel | Global rule | `reception/<REC>/ech_colis_photo/...` (`src/screens/reception/ReceptionCommande.tsx:315-318`); the path is kept in the jsonb `reception.ech_colis`, key `photo` (`0300_rpc_reception.sql:470`). The LU-20 panel is shown next to this field (`ReceptionCommande.tsx:313`) |
| 39 | Analyse fournisseur (fichier) (16) | LUMECAV or Karol | Once Analyse Fournisseur OK = "Reçue OK" | **Explicit**: "Fichier sur le Drive, lien enregistré sur le lot" | `ligne/<ligne uuid>/analyse_fichier/...` (`ReceptionCommande.tsx:477-480`) |
| 45, 58 | Photo produit ouvert (38) | LUMECAV | Quality control, before the verdict (45) or before Caractéristiques (58) | Global rule | `ligne/<ligne uuid>/photo_produit/...` (`src/screens/reception/ControleQualite.tsx:618-621`), with the LU-20 panel above it (`ControleQualite.tsx:617`) |
| 77 | Product photos for the shop, batch looks different from the previous one | LUMECAV | After QC, already-listed product | **Explicit**: "prend les photos du produit, les dépose dans le Drive" | **No upload control anywhere in the CRM.** There is no field and no FileField for these photos, so today they cannot go through the CRM at all. Note: the spec gives steps 77 and 78 no CRM screen card (the LUMECAV card is headed "Appareil photo + Drive"), so a CRM control here would be our reading of the global rule, not a screen the spec draws |
| 78 | Product photos for the shop, new product | LUMECAV | After QC, new product | **Explicit**, same wording | Same: no upload control |
| 86 | (consumer) Karol takes the photos from Drive onto the WordPress page, then clicks "Photos OK" | Karol | Once the fiche is "Fiche rédigée" | **Explicit** | Manual, outside the CRM; the button shows the LU-20 panel (`src/screens/produits/FichesProduit.tsx:432-435`) |
| 92 | (consumer) Check 3: "at least one photo, from the current Batch's Drive" | Automatic | After "Terminé" | **Explicit**, implies one Drive folder per Batch | Canned check, never reads Drive or the page (see 2.2) |

Files the spec does **not** route to Drive: Devis (18, step 3), Facture (11, uploaded at step
20, read at 21), preuve de virement (49, step 13), Avoir (51, step 23), tracking capture (step
18). The CRM stores them
under `commande/` (`FicheCommande.tsx:625-628`, `1041-1044`, `1131-1134`;
`NouvelleCommande.tsx:146`; `lecture.ts:63`). Whether the global "photos" rule is meant to
cover a phone photo of an invoice or a tracking screenshot: **unknown**.

### 1.2 What LU-20 leaves undecided

The step 77 developer card ("Consigne, colonne 77") says "Processus de dépôt dans le Drive : à
définir par Karol (tâche LU-20)"; step 78 has the same deposit action without the note, and step
86 repeats the red flag ("Processus photo : à définir par Karol"). The CRM's placeholder names
the gap as "le chemin des photos entre le CRM, Drive et WordPress"
(`src/components/EnAttenteDeLukasz.tsx:47-51`). Open
questions the spec does not answer:

1. **Scope.** Only the shop photos (77, 78), or every photo and video per the global rule, or
   also the documents?
2. **Master copy.** Is Drive the archive (the CRM keeps its own copy and shows it), or does the
   CRM only keep a Drive link?
3. **Folder layout.** Step 92 implies one folder per Batch; nothing else is specified.
4. **Who sees what.** In the CRM, everything under `commande/` is visible only to people who may
   see screen A (Commandes) (`supabase/migrations/0710_storage_redaction.sql:15-30`); files under
   `reception/` and `ligne/` are readable by every signed-in account (`0710_storage_redaction.sql:10`,
   `22`). A Drive shared with the whole team would undo the first rule.
5. **Photo capture at 77 and 78.** Which device, how many photos, what format for the shop.
6. **Drive to WordPress.** Stays manual by Karol (step 86 today), or does the CRM push?
7. **Owner.** The spec names Karol as the owner of LU-20; `HANDOFF.md:494-505` lists it among
   Lukasz's pending decisions. Who actually decides: **unknown**.

### 1.3 What the CRM does today

- **One adapter, one bucket.** `StorageAdapter { upload, url, remove }`
  (`src/adapters/storage.ts:17-23`), driver `supabase` only; `drive` is named but not
  implemented (`storage.ts:71`). The live build pins `VITE_STORAGE_DRIVER=supabase`
  (`deploy/deploy.sh:28`).
- **Path layout** `{entity}/{id}/{field}/{filename}`, each piece made path-safe
  (`storage.ts:6-8`, `26-29`). Columns hold the path, never a URL (`storage.ts:7-8`). The
  columns are `commande.devis_fichier`, `facture_fichier`, `preuve_virement`,
  `tracking_capture`, `avoir.fichier`, `reception.photo_etiquette`, `photo_carton`,
  `photos_echantillons`, `video`, `ligne.analyse_fichier`, `photo_produit`, plus one path inside
  a jsonb column: `reception.ech_colis->>'photo'` for step 37 (read from the local database
  schema).
- **Quirk: quotes land under a draft id.** A quote read at order creation is stored under
  `commande/nouvelle-<random uuid>/devis/...`, not under the CMD number
  (`src/screens/commandes/NouvelleCommande.tsx:78`, `146`). Any Drive mirror has to look the
  order up through `commande.devis_fichier` rather than parse the path.
- **Bucket rules.** Private bucket `fichiers` (`0709_storage_fichiers.sql:12-14`); `commande/`
  readable only with `app.peut_voir('A')` (`0710_storage_redaction.sql:15-30`); 50 MiB per file
  and only JPEG, PNG, WebP, HEIC, HEIF, MP4, MOV, WebM and PDF (`0714_storage_taille_et_types.sql:17-25`).
  Reads go through one-hour signed URLs (`storage.ts:54`).
- **Size limit and real videos.** 50 MiB holds less than a minute of 1080p video filmed with the
  phone's own camera app (typical figures, not measured here: roughly 60 to 130 MB per minute,
  so about 25 to 50 seconds). Wave 11 (uncommitted) records in the page at 1.5 Mbit/s and stops
  by itself at 48 MiB, about 4 minutes (`src/lib/medias.ts`, `DEBIT_VIDEO`,
  `TAILLE_ARRET_ENREGISTREMENT`), but a clip picked from the phone's gallery still hits the
  50 MiB wall. Raising the bucket limit alone would not be enough: the self-hosted storage
  service has its own global `FILE_SIZE_LIMIT` (50 MB in the upstream compose, which
  `remote-install.sh` does not override; the VPS value is **unknown**).
- **Camera blocked by the live security headers.** At HEAD, `deploy/Caddyfile` line 19 sends
  `Permissions-Policy "camera=(), microphone=(), ..."`, which makes every in-page camera or
  microphone request (`getUserMedia`, what wave 11's `src/components/Camera.tsx` uses) fail on
  the live site. The file picker that opens the phone's camera app is not affected. Wave 11
  changes the header to `camera=(self), microphone=(self)` in the working tree; live recording
  works only after that is deployed.

### 1.4 Where the files physically live now

- **On the VPS disk** (Hostinger KVM 4, `HANDOFF.md:51`), inside the Supabase Storage file
  backend: the host directory mounted at `/var/lib/storage` in the `supabase-storage` container
  (under `/opt/lumecav/supabase`, `deploy/remote-install.sh:10`; the exact host path is looked
  up at run time, `remote-install.sh:300-302`). Each object sits at
  `stub/stub/fichiers/<entity>/<id>/<field>/<filename>/<version uuid>`, as reported from a
  listing of the backup archive (not re-checked, see 1.5). The metadata rows are in
  `storage.objects` in Postgres.
- **Nowhere else.** Nothing in Google Drive. No Google credential exists in the repo, the deploy
  kit or the edge functions (searched `deploy/`, `supabase/functions/`, `src/`, `.env*`).
- Free disk space on the VPS: **unknown** (not recorded in the repo; check with `df -h`).

### 1.5 Do the encrypted off-box backups include the photos and videos?

**Yes, but only on the encrypted path, and with three weak spots.** Checked line by line in the
nightly script that `remote-install.sh:247-337` writes to `/opt/lumecav/bin/lumecav-backup.sh`,
cron 03:30 (`remote-install.sh:340-342`):

1. With the public key present (`remote-install.sh:280`), it writes the database dump
   `<date>.dump.gpg` (`:285-291`) **and** a tar of the whole storage volume,
   `<date>-storage.tar.gpg` (`:299-318`). The key has been deployed since 2026-09-25
   (`HANDOFF.md:383`).
2. The laptop task pulls every `*.gpg` (`deploy/backup/pull-backups.ps1:13`), so the storage
   archive comes off the box too. **Verified on this laptop:** `C:\Users\LENOVO\LumecavBackups`
   holds `2026-09-25-storage.tar.gpg` and `2026-09-26-storage.tar.gpg` (2.6 KB each) next to the
   dumps. The original author listed the file names inside the 2026-09-26 archive (decrypted to
   a pipe, nothing written to disk) and found the `stub/stub/fichiers/...` tree, at that moment a
   single quote PDF under `commande/nouvelle-<uuid>/devis/`. The fact check could not repeat that
   listing (decryption waits for a passphrase prompt in a non-interactive shell), so treat the
   archive's content as reported, not re-verified. If it holds, bucket files are in the backup
   and anything uploaded today will be in tomorrow's archive.
3. `restore.md` covers both halves (`deploy/backup/restore.md:35-77`). A full restore needs both
   the dump (for `storage.objects`) and the storage tar (for the bytes).

Weak spots:

- **Plaintext fallback drops storage.** If the key file ever goes missing, the script writes a
  database-only `.sql.gz` and no storage copy at all (`remote-install.sh:319-336`).
- **Silent skip.** If `docker inspect` finds no `/var/lib/storage` mount, the `if` at
  `remote-install.sh:303` has no `else`: no archive, no log line, exit 0. A tar or gpg failure
  only logs a warning and still exits 0 (`:313-317`). Nothing checks that a storage archive
  actually arrived each day (the pull only counts files, `pull-backups.ps1:75-76`).
- **Full copy every night.** Each archive is the whole bucket, kept 14 days on the VPS
  (`remote-install.sh:269`) and 60 days on the laptop (`pull-backups.ps1:16`). The pull is a
  single `scp` of `/var/backups/lumecav/*.gpg` with no skip for files already on the laptop
  (`pull-backups.ps1:37-49`), so every run downloads again all the archives still on the VPS,
  about two weeks of them. `scp` without `-p` also stamps each copy with the download time, and
  pruning goes by that time (`pull-backups.ps1:79-86`), so a file stays on the laptop about 60
  days after it leaves the VPS, not 60 days after it was made. Illustration only: with 6 GB of
  photos and videos, that is about 84 GB of archives on the VPS, a similar 84 GB downloaded
  every night, and roughly 450 GB on the laptop. Fine today (2.6 KB), a problem as soon as real
  videos arrive. Switch to an incremental tool (restic or rsync) or let Drive become the second
  copy of media.

### 1.6 Proposed Drive setup

**Account: a Shared Drive in a business-owned Google Workspace, not a personal Gmail.**

| | Shared Drive in Google Workspace | Folder in a personal Gmail |
|---|---|---|
| Who owns the files | The organisation. They survive anyone leaving | One person's account. If it is closed, locked or the person leaves, the company loses the files |
| How the CRM authenticates | A service account added as a member of that one Shared Drive. No personal token | A service account **cannot** upload into a personal My Drive (Google refuses: service accounts have no storage quota). The CRM would need an OAuth refresh token of that person, which can be revoked or expire (for example after 6 months unused, or after 7 days while the OAuth app stays in "Testing") |
| Access control | Per-person roles on the Shared Drive (Viewer, Commenter, Contributor, Content manager, Manager) | Per-folder sharing from one person's account |
| Storage | Pooled organisation storage | 15 GB shared with that person's Gmail and Photos; videos fill it fast |
| Cost | Paid per user per month, and needs a domain the business owns. Check that the chosen plan includes Shared Drives before buying | Free |

**Service account limited to one Shared Drive.**

1. Create a Google Cloud project owned by the Workspace organisation, enable the Drive API,
   create one service account (for example `crm-drive@<project>.iam.gserviceaccount.com`), no
   domain-wide delegation.
2. Add that email as **Content manager** on the Shared Drive "LUMECAV CRM" and nowhere else. A
   service account sees only what is shared with it, so it can touch nothing else in the
   organisation. If the CRM creates the whole folder tree itself, the narrower `drive.file`
   scope may be enough; it only covers files the app created or was handed, so test that it can
   create the first folder at the Shared Drive root before relying on it, and fall back to the
   full `drive` scope (still limited to that one Shared Drive by membership) if not.
3. Keep the JSON key as an n8n credential: n8n already holds the OCR secrets, is not on the
   internet (`deploy/n8n/docker-compose.yml:13-14`), encrypts credentials with
   `N8N_ENCRYPTION_KEY`, and is in the nightly encrypted backup (`deploy/n8n/backup.sh:3-6`).
   Never put it in a `VITE_*` variable: those ship inside the browser bundle.
4. People get their own roles on the Shared Drive: Karol and LUMECAV at least Contributor for the
   shop photos; whether Gauthier and Jay see anything is part of LU-20.

**Folder tree that mirrors the CRM paths** (entity, then id, then field), with one change: the
CRM's `ligne/<uuid>` is unreadable for people, so Drive names it by Batch, which is also what
step 92 check 3 expects.

```
LUMECAV CRM (Shared Drive)
  commande/
    CMD-2026-014/
      devis/  facture/  preuve_virement/  avoir/  tracking_capture/
  reception/
    REC-2026-001/
      photo_etiquette/  photo_carton/  video/  photos_echantillons/  ech_colis_photo/
  batch/
    143/                      CRM path ligne/<uuid>/...
      analyse_fichier/  photo_produit/
      photos_site/            steps 77 and 78, what Karol puts on WordPress at step 86
```

If LU-20 keeps order documents out of Drive, drop `commande/` entirely, which also avoids
reopening what `0710_storage_redaction.sql` restricts.

**Recommended architecture: copy, do not replace.** Keep Supabase Storage as the CRM's own copy
(signed URLs, per-path rules, works when Google is down) and copy each new file to Drive
afterwards through an outbox, like Slack below. Replacing the storage driver with a `drive`
driver would lose the path rules of 0710, and the CRM's Content-Security-Policy only allows
images, video and API calls from its own origin, plus local `data:` and `blob:` previews
(`deploy/Caddyfile`, the `Content-Security-Policy` line, line 30 at HEAD), so the browser could
not show Drive files directly anyway.

**What Lukasz (and Karol) must decide, LU-20:** the seven questions in 1.2, plus who pays for
Workspace and on which domain.

**Build work**

| Piece | Size |
|---|---|
| Upload control for the shop photos of steps 77 and 78 (new field on the line, FileField, `photos_site`); the spec draws no CRM screen there, so confirm with LU-20 first (see 1.1) | S |
| `drive_copie` outbox: one row per uploaded file (path, target folder, sent_at, erreur, drive_file_id), written by the RPCs that store a path | M |
| n8n workflow: drain the outbox, create folders on demand, upload with `supportsAllDrives`, write back the Drive file id | M |
| Real opening video (step 33): record or pick a file, preview, upload through the adapter; live it is a fake name. Being built in wave 11 (uncommitted: `0722_video_reelle.sql`, `VideoOuverture.tsx`, `Camera.tsx`, and the Permissions-Policy change in `deploy/Caddyfile`); Drive has nothing to copy for step 33 until it is deployed | M |
| Backup: warn when the storage archive is skipped, make it incremental | S |
| Optional, only if LU-20 asks: CRM pushes `photos_site` to the WordPress media library | L (needs a WordPress write credential, see 2.3) |

---

## 2. WordPress / WooCommerce

### 2.1 Every step that touches the shop

The spec never has the CRM write to the shop: Karol and Gauthier do every write by hand
(`PLAN.md:681-686`; step 115: "the CRM never pushes anything to the site").

| Step | What happens on the shop | Direction | Who |
|---|---|---|---|
| 81-83 | Product page written or recycled, formatted | Manual, CRM not involved | Gauthier |
| **84** | Gauthier pastes the "Lien fiche WordPress"; the CRM calls the WooCommerce API to find the **WooCommerce product ID**, shows it, and refuses a link with no product behind it. "Modifier le lien" recomputes it until the page is live | **CRM reads the shop** | Gauthier, Lukasz |
| **85** | AI checks the page text (spelling, consistency with Caractéristiques 42, no health claim) | **CRM reads the page** | Automatic |
| 86 | Photos from Drive onto the page | Manual (LU-20) | Karol |
| 87-88 | Sale prices entered and validated in the CRM | CRM only | Karol, Lukasz |
| 89 | Validated prices pasted onto the page, product published, then "En ligne" in the CRM | Manual | Karol |
| 90 | Homepage carousel updated | Manual | Karol |
| **92** | 7-point audit: page published not draft, page name = Réf. CBDOO, at least one photo from the Batch's Drive, every variation price = validated prices, description OK, WooCommerce ID = the CRM's, product in the homepage carousel | **CRM reads the page, variations and homepage** | Automatic |
| **100** | Pull at the export (stock pipeline v10, which wins over v2-58 here): n8n `ventes-export` reads the WooCommerce orders marked exported and writes them through `vente_export_lot`; each line is matched by its verified WooCommerce product ID (from step 84) to a Réf. CBDOO; unknown ID waits "en attente" for Karol. Cancellations are Jay's SAV only, never automatic | **CRM pulls from the shop** | Automatic |
| 105 | Small-bud option created on the product page when missing | Manual | Lukasz |
| 109 | Box produit: Karol pastes its WooCommerce ID and composition; "le CRM ne lit rien par l'API" | Manual ID entry | Karol |
| 110, 115, 116 | Bundles fixed, variety cut from and put back on the site | Manual | Karol |

### 2.2 What the CRM does today

**Update, wave 14 (2026-09-29, `docs/wave14/woo.md`).** The bullets after this paragraph
describe the state researched on 2026-09-26 and are kept for the record.

- **Step 84:** WooCommerce REST product lookup through the `woo-produit` edge function and the
  n8n workflow `woo-produit.json`; without the read-only key the link is saved with the ID
  `à retrouver`. The slug hash is gone; an ID is stored as verified only from a lookup
  (`fiche_produit.id_woo_verifie`, 0736), and only verified IDs match sales. Earlier IDs read
  `(non vérifié)` until "Retrouver l'ID produit WooCommerce" is pressed.
- **Steps 85 and 92:** never a fake green (0737). Until `verifier-fiche` and its workflow are
  switched on, the sheet shows an orange `Non vérifié`; with them, deterministic checks run
  and the text check waits for the Mistral approval.
- **Step 100:** pulled, not pushed: `ventes-export` (n8n, mode `arret`) writes through
  `vente_export_lot` as the role `webhook_ventes`. The simulation buttons have been closed on
  the real clock since 0724.

As researched on 2026-09-26:

- **Step 84 is faked.** The only driver is `noop` (`src/adapters/wordpress.ts:33-35`), pinned
  live by `VITE_WP_DRIVER=noop` (`deploy/deploy.sh:28`). It matches `cbdoo.fr/produit/<slug>`
  and returns `1000 + (rolling hash of the slug mod 9000)` (`wordpress.ts:18-25`), with no
  network call. What that means for real data on the live CRM:
  - Every `fiche_produit.id_woo` saved on the live site is a **made-up number between 1000 and
    9999**, not the real WooCommerce product ID.
  - Any link of the right shape is accepted, even a typo or a page that does not exist, so the
    spec's "link without a WooCommerce product is refused" is not enforced on reality. The
    pattern is not anchored, so a link on another host that merely contains
    `cbdoo.fr/produit/` passes too. Any link of another shape is refused, even a real one (for
    example a different permalink base).
  - The hash only reads the leading run of letters, digits and hyphens after `/produit/` (it
    stops at the first `/`, `_`, `.` or `%`, so an accented slug is cut short), and only 9000
    values exist, so two different products can get the same fake ID.
  - When the step 100 webhook is built, real sales will carry real IDs that match no fiche:
    every sale lands as "produit non relié" until each fiche is re-resolved. "Modifier le lien"
    is only allowed until the page is "En ligne" (step 84), so pages already live will need a
    one-off data fix.
  - The screen **bypasses the adapter** in two places: the preview and the button gate call
    `idWooDepuisLien` directly (`FichesProduit.tsx:225`, `383`), and "Modifier le lien" sends
    that fake ID straight to `k_lien_modifier` (`FichesProduit.tsx:285-290`). Only the "Fiche
    rédigée" click goes through `wordpress.resolveProductId` (`src/hooks/produits.ts:273`).
    Switching the env var alone would not fix "Modifier le lien".
  - The ID is resolved in the browser and the server trusts it (`0401_rpc_produits.sql:237-261`).
- **The shop domain is an assumption.** `cbdoo.fr` comes from the mockup's placeholder
  `https://cbdoo.fr/produit/...`; the spec itself never names the domain (0 occurrences in
  v58). The real URL and permalink format: **unknown**.
- **Steps 85 and 92 are canned on the live site.** The live build uses the n8n AI driver
  (`deploy.sh:28`), but it only makes the file reads of steps 3, 4, 21 and 29 real; the two page
  checks stay on fixtures (`src/adapters/ai.ts:13-17`). They report "OK" unless the link
  contains the word "brouillon" (`ai.ts:78-90`). They never open the page. The result is also
  computed in the browser and posted as is: `useFicheRedigee` calls `ai.verifierDescription`
  and hands its points to `k_verif_ia` (`src/hooks/produits.ts:276-277`), the same way step 92
  reaches `k_controle2` (`produits.ts:346-347`, `363-364`). Real checks have to run server
  side, like the ID lookup.
- **Step 100 has no endpoint.** The ingest function exists (`vente_webhook`,
  `0501_rpc_stock.sql:850-853`, wrapped in `0702_action_log_couverture.sql:314-330`), but it
  takes a Réf. CBDOO and grams; its `p_id_woo` argument is only stored on the sale row, never
  used to find the reference, so the WooCommerce-ID-to-Réf. mapping and the spec's "produit
  non relié" case still have to be written. Today sales only come from a "Simulation · Vente
  site (WooCommerce)" button on Stock (`src/screens/stock/Stock.tsx:358`), visible on the live
  site to anyone who may modify screen L (by default Lukasz, Karol, LUMECAV and Admin, per the
  `acces` table). A click writes a fake sale into real data, and through `app.apres_vente` runs
  the step 113 end-of-variety check, which can queue a #stock message and a Mon poste task. Same
  for the "Annulée sur le site" simulation (`0706_scan_annuler_et_ventes.sql:6-7`).

### 2.3 What is needed

1. **The shop URL** and one real product link, to confirm the permalink format (`/produit/<slug>`
   or something else).
2. **A read-only WooCommerce REST key** (WooCommerce, Settings, Advanced, REST API, permission
   **Read**), created on a dedicated WordPress user rather than an admin's own account. That
   covers steps 84, 85 and 92 (products, variations, images, status). An application password
   for a dedicated user also works, but it carries that user's full rights; the Read key is
   narrower. A write credential is only needed if LU-20 ever makes the CRM upload photos.
3. **A WooCommerce webhook** for step 100 (WooCommerce, Settings, Advanced, Webhooks, topic
   "Order updated", with a secret). It must hit a public URL: an edge function under
   `/functions/v1/`, which Caddy already exposes (`deploy/Caddyfile:34` at HEAD). n8n cannot
   receive it, it listens on 127.0.0.1 only (`deploy/n8n/docker-compose.yml:13-14`). WooCommerce
   sends no Supabase JWT, so that function must accept an unauthenticated request and trust only
   the HMAC signature; whether the VPS stack verifies JWTs on `/functions/v1` (the self-hosted
   `FUNCTIONS_VERIFY_JWT` setting) is **unknown** and has to be checked first.
4. How variations are named on the shop (1 g to 100 g), how the small-bud option appears in an
   order line, and which order statuses count as "paid": **unknown**, needed for the grams
   mapping.

The key must live server side (edge function secret or n8n credential), never in a `VITE_*`
variable, and the browser cannot call the shop anyway: the CSP allows `connect-src 'self'` only
(`deploy/Caddyfile:30` at HEAD).

### 2.4 Build work

| Piece | Size |
|---|---|
| `woo-produit` edge function (slug to product ID with the Read key) and a `woocommerce` driver calling it; fix the two bypasses in `FichesProduit.tsx`; resolve the ID server side in `k_fiche_redigee` / `k_lien_modifier` | M |
| One-off data fix: re-resolve every `id_woo` stored so far on the live CRM | S |
| `woo-webhook` edge function: verify the HMAC signature, map product and variation to Réf. CBDOO and grams, Box produit by `box_produit.id_woo`, cancellations and refunds, idempotent on order and line | M |
| Hide the two sale simulations on the live build | S |
| Real page checks for steps 85 and 92, run server side so `k_verif_ia` / `k_controle2` stop taking the result from the browser (read the product through the key, then an LLM for text; check 3 needs Drive) | L |

---

## 3. Slack

### 3.1 What the spec sends

Channels, from the spec's "Règles valables partout": **#achats, #reception, #produits (one
thread per new product), #stock**. The thread is field 44, "Message dans le Thread Slack
produit", created at step 63 ("Thread Slack produit créé", ligne Saad colonne 63; the CRM does
it in `h_proposer_nom`). Step 74's developer card then sets the rule for the thread: at every
fiche produit status change, an automatic message with the new status and the next person to
act. That is the spec's own answer to "who acts next" for phase C, and it only works once the
messages are actually delivered.

### 3.2 The outbox: call sites, channels, mentions

Every Slack message is a row in `public.notification` (`supabase/migrations/0007_transverse.sql:52-70`),
inserted in the same transaction as the business write, either through `app.notifier`
(`0200_rpc_commandes.sql:154-191`, which also creates the Mon poste task) or by a direct insert.
Counted in the current function bodies of the local database (same migrations as the VPS):
**38 insert points in 35 database functions** (the mockup had 33 `slack()` calls, `PLAN.md:670`).

| Channel | Steps that post there | Functions |
|---|---|---|
| #achats | 7, 10, 22, 23, 38, 87, 88, 108 | 11 |
| #reception | 18, 31, 32, 36, 37, 42/55, 47, 48/67, 66, 79 | 10 |
| #produits | 63, 69, 74, 84, 85, 86, 89, 91, 92 | 9 |
| #stock | 105, 107, 110, 113, 114, 116 | 6 |

Mentions: **@Lukasz** in 19 functions, **@Karol** 16, **@Gauthier** 4, **@LUMECAV** 2
(`c_expedier`, `i_trancher`). Jay is never mentioned.

Spec messages with **no** outbox row at all: the reminders of step 24 (parcel late), 25 (invoice
missing) and 93 (product status unchanged). The task types `retard`, `facture_manquante` and
`relance_fiche` are closed in several places (`0200_rpc_commandes.sql:939`, `1059`;
`0401_rpc_produits.sql:292`) but created nowhere, and the daily job runs only steps 107, 108
and 110 (`app.jobs_quotidiens`, cron `0 4 * * *`). The LU-13 export shortfall alert (step 107)
is undecided.

### 3.3 What happens today on the live site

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
- **What still reaches people:** the Mon poste task, because `app.notifier` inserts it in the
  same transaction (`0200_rpc_commandes.sql:175-189`), or the RPC inserts it right after its
  own direct `notification` insert. Informational messages, the ones with no task (for example
  step 18 "shipped" to LUMECAV, step 23 credit note), are lost. Example from today's
  walkthrough: each "Litige" verdict on REC-2026-001 queued a #reception message to @Lukasz,
  step 47 from `h_valider_controle` for a product already online and step 66 from
  `h_proposer_nom` for a new product such as the Amnesia line (`0300_rpc_reception.sql:878-886`
  for step 47). Nobody received either; Lukasz only sees a "Litige" task per line in his Mon
  poste, which opens the Litiges screen. (Inferred from the code path; the VPS rows were not
  queried.)
- **Side effect on "Retour".** An action that queued a notification is marked as having left
  the building (`0200_rpc_commandes.sql:224-226`, `0007_transverse.sql:94-95`), so "Retour"
  refuses it (`0601_rpc_transverse.sql:494-495`), even though nothing was actually sent.
  Since wave 14 (0743) the refusal says which: `un message Slack est parti` once sent,
  `attend l'envoi` while queued, `était prévu, il ne partira pas` once given up, `était prévu`
  once its rows are purged. The undo stays refused either way; allowing it and withdrawing
  the queued message needs Lukasz's yes.

### 3.4 What is needed

1. **A Slack workspace** for LUMECAV (whether one exists: **unknown**) with the four channels.
2. **A Slack app with a bot token** (`chat:write`), invited into the four channels. Incoming
   webhooks are one per channel and answer only "ok", without the message timestamp, so they
   cannot start the per-product thread in #produits and remember it. The bot's
   `chat.postMessage` returns that timestamp.
3. **Member IDs** for Lukasz, Karol, Gauthier, and whoever reads for "LUMECAV" (a person or a
   Slack user group). The rows say `@Lukasz` as plain text, which notifies nobody; Slack needs
   `<@U...>`.
4. **A drain with service-level rights.** n8n already runs on the VPS, reaches the CRM at
   `http://kong:8000` on the Supabase network (`deploy/n8n/docker-compose.yml:42-43`) and keeps
   credentials encrypted and backed up. A scheduled n8n workflow (every minute) reads the
   oldest unsent rows, posts them, and writes `sent_at` or `erreur`. Give it a dedicated
   database role limited to reading and updating `notification` (and the thread column below)
   rather than the full service-role key.
5. **Before the first run**, mark the backlog as sent (or post one digest), otherwise every
   message since go-live floods the channels at once.

### 3.5 Build work

| Piece | Size |
|---|---|
| Migration: `thread_ts` and channel id on `fiche_produit` (today `thread` holds a name, `0005_produits.sql:8`, `27-28`), an attempt counter on `notification`, the drain role, the backlog mark. Ignore the `driver` column: it is always `log` (`0007_transverse.sql:66`, and hard-coded in some inserts) | S |
| n8n drain workflow: format title and lines, map mentions to member IDs, first #produits message creates the thread, later ones reply in it, retries | M |
| Reminder jobs for steps 24, 25 and 93 (task and Slack), in `app.jobs_quotidiens` | M |
| Optional: stop "Retour" treating an unsent row as external, or accept it as is | S |

---

## 4. What I need from you

### Slack
- [ ] Does LUMECAV already have a Slack workspace? If not, create one (free plan is enough to start).
- [ ] Create the four channels: #achats, #reception, #produits, #stock.
- [ ] Create a Slack app with a bot token (`chat:write`), install it, invite it to the four channels, send me the token privately (it goes into n8n, never into the repo).
- [ ] The Slack member ID of Lukasz, Karol and Gauthier, and who should be pinged for "LUMECAV".
- [ ] Yes or no: mark every message queued since go-live as already sent (recommended), or post a one-time digest.

### WordPress / WooCommerce
- [ ] The shop URL and one real product link.
- [ ] A read-only WooCommerce REST key (permission Read) on a dedicated WordPress user.
- [ ] Permission to create a WooCommerce webhook "Order updated" pointing at the CRM, and the secret.
- [ ] How pack sizes (1 g to 100 g) and the small-bud option appear on an order line, and which order statuses count as paid.
- [ ] Whether any product has already reached "Fiche rédigée" on the live CRM (its WooCommerce ID is fake and must be re-resolved).

### Google Drive
- [ ] A Google Workspace on a domain the business owns, with a Shared Drive "LUMECAV CRM" (or the decision to wait).
- [ ] A Google Cloud project under that organisation, one service account, added as Content manager on that Shared Drive only; its JSON key sent privately.
- [ ] Lukasz's and Karol's answers to LU-20 (section 1.2): what goes to Drive, who sees it, folder per Batch or not, and whether photos to WordPress stay manual.

## 5. Recommended order

1. **Slack first.** It delivers the hand-over messages the CRM already queues (the @mentions,
   and the step 74 "new status and next person" thread rule), which helps with the "who acts
   next" problem people feel today; the in-CRM "done, next is X" notice is separate wave 11 work
   (`src/components/SuiteEtapes.tsx`, uncommitted). It needs no decision from Lukasz beyond the
   workspace, and the worker (n8n) is already on the box.
2. **WooCommerce step 84 next**, before real products reach "Fiche rédigée": every fake ID saved
   now becomes a data fix later. Then the step 100 webhook, which the stock alerts of phase E
   depend on. Hide the sale simulation on the live build at the same time.
3. **Drive account now, Drive build after LU-20.** Setting up Workspace and the Shared Drive
   costs little and can start today. The build waits for LU-20; meanwhile files are safe in
   Supabase Storage and in the encrypted nightly backup (see the weak spots in 1.5). Real video
   recording (step 33, wave 11, in progress) comes before Drive, since the live site has no video
   file to copy yet.

## 6. Could not establish

- How many unsent notification rows the live database holds (VPS not queried).
- The shop's real domain and permalink format; whether a Slack workspace or a Google Workspace
  already exists.
- Free disk space on the VPS.
- The VPS storage service's global `FILE_SIZE_LIMIT` and whether its gateway verifies JWTs on
  `/functions/v1` (`FUNCTIONS_VERIFY_JWT`); both come from the upstream `.env` and compose
  files, not from the repo.
- The file list inside the storage backup archive (reported by the original author, not
  re-checked; see 1.5).
- Whether the global "photos go to Drive" rule covers phone photos of invoices and tracking
  screenshots.
- Who owns the LU-20 decision (spec says Karol, `HANDOFF.md` lists it with Lukasz).
