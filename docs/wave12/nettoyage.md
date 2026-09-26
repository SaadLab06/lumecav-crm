# Wave 12: removing the test data from production (`deploy/nettoyage-test.sh`)

Status: written, verified read only, then **run end to end with `--executer` on the local
stack** (twice, on fresh test orders, plus a production-shaped rehearsal of the counter
reset): see "Local test". Then hardened after review (`--empreinte`, `--receptions`,
`--references`): see "Review fixes" at the end. Not run on the VPS. Nothing remote was touched.

## Why

Since the go-live of 2026-09-25 the live CRM holds real data. While testing on it, the user
created a supplier "test", order CMD-2026-001 (Devis mode, paid, now `Réception en cours`),
parcel REC-2026-001 linked to it, two "Nouveau produit" lines (Amnesia 10 kg batch 143,
Lemon Haze 5 kg batch 144, both in Litige), their product sheets, tasks, outbox rows,
Journal and undo rows, OCR reads, and files in the storage bucket `fichiers`. Those have to
go, and nothing real may be touched.

## Files

| File | Role |
|---|---|
| `deploy/nettoyage-test.sh` | Runner. Same shape as `mise-en-service.sh`: preflight, backups, one transaction, report. Also the storage step. |
| `deploy/nettoyage-test.sql` | Targeting, printout, and (executer only) every write plus its verification. Run only through the runner. |

## Usage

```
bash deploy/nettoyage-test.sh --fournisseur test                       # inventory, read only (default)
bash deploy/nettoyage-test.sh --executer --fournisseur test \
     --commandes CMD-2026-001 --receptions REC-2026-001 \
     --confirme <N> --empreinte <fingerprint>                          # delete
bash deploy/nettoyage-test.sh --reprendre-fichiers <list file>         # retry the storage step
```

`--fournisseur` is matched on `lower(btrim(nom))` and must designate exactly one supplier.
`--commandes` states the orders the operator expects; the supplier's orders must be exactly
that set (any order, any spacing). It is optional for the inventory, required for the executer.
`--receptions` and `--references` do the same for the parcels linked to those orders and for
the product references that would go as used only by the test (`references_du_test`). The
inventory checks them only when given; the executer always checks them, absent meaning "none".
`--confirme N --empreinte <md5>` is the operator's go: both must equal the inventory's
`RESUME` line (see "Review fixes").

## Design

### Two modes, one targeting code path

The SQL file computes the target once (block `$cible$`) and stores it as JSON in a
transaction-local setting (`nettoyage.cible`). A `READ ONLY` transaction cannot create even
a temp table, but it can set a GUC, so the inventory runs under `SET TRANSACTION READ ONLY`:
the database itself guarantees it writes nothing (proved below). The executer runs the very
same block again, under lock, and its write block refuses unless the result is identical.

### Executer, in order

1. Prints the full inventory first, in the same run, and parses its `RESUME|rows|fingerprint|files|conflicts` line.
2. Refuses on any conflict or on zero targeted rows.
3. Needs the operator's go: `--confirme N` and `--empreinte <md5>` equal to this run's inventory, or, from a terminal, the row count typed at the prompt after reading this run's inventory. Over ssh there is no terminal, so both are required, and they are copied from the inventory the user approved: any change since then (other rows, other files, other freed names, another counter plan, even with the same count) is refused here, before the backups.
4. Checks the Storage API answers with the service role key **before** anything is written.
5. Backups, as `mise-en-service.sh` does. VPS: `/opt/lumecav/bin/lumecav-backup.sh` now; its fresh encrypted dump is copied to `avant-nettoyage-<stamp>.dump.gpg` and its encrypted storage archive to `avant-nettoyage-<stamp>-storage.tar.gpg` (the only copy of the files being deleted, so the run refuses if it is missing while files are targeted); then a plain `pg_dump` to `/var/backups/lumecav/avant-nettoyage-<stamp>.sql.gz`, mode 600, checked with `gzip -t` and the end marker. Locally: the `pg_dump` only, into a temp dir.
6. `nettoyage-test.sql` with `psql --single-transaction`:
   * locks every table of `public` and `app` in `SHARE ROW EXCLUSIVE` (reads go on, writes wait about a second; `lock_timeout` 15 s),
   * recomputes the target; the write block (`$ecriture$`, one statement) first proves it holds those locks (so a hand run without `--single-transaction` writes nothing), then requires the same fingerprint and the same row count as this run's first pass, which step 3 already tied to the approved inventory through `--empreinte`,
   * records a baseline: count and md5 of every kept row of every table in `public` and `app`, the number of `auth.users`, the md5 of the bucket's object list, and the trigger and RLS flag hashes (same checks as `mise-en-service.sql`),
   * deletes table by table in an order computed from `pg_constraint` (a table goes once no remaining table of the set references it, so children always go first and no `ON DELETE CASCADE` ever fires); each `DELETE`'s row count must equal the inventory,
   * frees Gauthier's list names attached to a test batch (see below),
   * resets the counters when the plan says so (see below),
   * writes one Journal row: `qui` Admin (as `mise-en-service.sql`), `objet` "Nettoyage des données de test", `quoi` supplier, orders, parcels, row and file counts, `ancienne` the per-table delete counts, `nouvelle` the counter outcome,
   * verifies: every kept row of every table byte for byte identical (count and md5), no targeted row left, exactly the one new Journal row, counters as planned, freed names freed and otherwise unchanged, accounts, storage rows, triggers and RLS flags unchanged. Any mismatch raises and the whole transaction rolls back.
7. After the commit, deletes the storage objects **through the Storage HTTP API** (`DELETE /storage/v1/object/fichiers/<url-encoded name>`, service role key from `/opt/lumecav/supabase/.env`, passed to curl in a root-only header file, never on a command line), never by deleting `storage.objects` rows, which would orphan the files on disk. Before each delete it checks, in SQL, that the object is still the version the cleanup saw (`updated_at` to the microsecond) and that no row of `public` or `app` names it; otherwise it skips it and says why. Up to three attempts per object, then a check that the row is gone from `storage.objects`. Each object is reported. The list is saved as `avant-nettoyage-<stamp>-fichiers.txt` so `--reprendre-fichiers` can retry exactly those objects.
8. Prints the counters and the new Journal row. The inventory and execution outputs are kept as `avant-nettoyage-<stamp>-inventaire.txt` and `-execution.txt` next to the backups.

The storage step matters for a second reason: after a counter reset, the first real order is
CMD-2026-001 again and its files go to `commande/CMD-2026-001/`, the test's folder. That is
why a failed file delete ends the run with a loud error and the exact retry command, and why
the retry refuses an object that was replaced or that a row now names.

## What is targeted

Explicit ownership rules, starting from the one supplier:

| Table | Rows targeted |
|---|---|
| `commande` | every order of the supplier (`fournisseur_id`) |
| `reception` | every parcel linked to one of those orders (`cmd_id`); the executer needs them named with `--receptions`, and the Target block shows each one's supplier, date, sender, carrier and who entered it |
| `ligne`, `avoir` | every line and credit note of those orders |
| `echantillon` | sample rows of those parcels |
| `fiche_produit` | the product sheet of each targeted line |
| `sachet` | bags of those lines, and line-less bags carrying one of their batches |
| `mouvement` | movements of those bags; bag-less movements of their batches or of a test-only reference |
| `fin_de_sachet` | by bag, batch or test-only reference |
| `reference` | only a product reference that no kept line, bag, sale, box composition or box plan mentions (the test lines are "Nom à proposer", so none is expected). Decided by absence, so the executer needs them named with `--references` |
| `nom_propose` | names created for a test line (`origine` = 'proposé par LUMECAV'). A name from Gauthier's list attached to a test batch is **freed** (`batch` back to null, the name returns to the list), not deleted |
| `tache` | Mon poste tasks of those orders, parcels, lines or test-only references |
| `notification` | outbox rows of those orders, parcels or lines |
| `journal` | rows with `cmd_id`, `reception_id` or `ligne_id` in the target, `Sachet <id>` rows of targeted bags, `Stock <ref>` rows of test-only references, and `Fournisseur <nom>` rows when the supplier itself goes |
| `action_log` | undo rows whose `(scope_type, scope_id)` names a targeted row (`fiche_produit` scope is the line id) |
| `fournisseur` | the supplier row, only when no kept row references it any more |
| storage | objects under `commande/<id>/`, `reception/<id>/`, `ligne/<id>/` of the targeted rows; objects a targeted row names; and the rest of a `commande/nouvelle-<uuid>/` draft folder when a targeted order names a file in it |

OCR reads have no table of their own: they live in `commande` columns (`fournisseur_lu`,
`iban_lu`, `comparaisons`, ...) and `reception.lecture`, so they go with their rows.

### Storage prefixes, where they come from

Every upload goes through `src/adapters/storage.ts` `cheminFichier(entity, id, field, name)`,
which sanitises each piece with `/[^\w.-]+/g -> '_'` (the SQL applies the same rule). Callers:

| Prefix | Fields | Callers |
|---|---|---|
| `commande/<cmd_id>/` | `facture`, `preuve_virement`, `avoir`, `tracking_capture` | `hooks/lecture.ts`, `FicheCommande.tsx` (3 FileFields); RPC `c_facture_lue` (0721) requires `commande/<id>/facture/` |
| `commande/nouvelle-<uuid>/` | `devis`, `facture` | `NouvelleCommande.tsx`: the file is read and uploaded **before** the order exists, under a draft id; `commande.devis_fichier` / `facture_fichier` then hold that path |
| `reception/<rec_id>/` | `photo_etiquette`, `photo_carton`, `photos_echantillons`, `ech_colis_photo`, `video` | `hooks/lecture.ts`, `hooks/video.ts`, `Receptions.tsx`, `ReceptionCommande.tsx`, `EcranEtape.tsx`; RPC `f_video_fichier` (0722) requires `reception/<id>/video/` |
| `ligne/<ligne_uuid>/` | `analyse_fichier`, `photo_produit` | `ReceptionCommande.tsx`, `ControleQualite.tsx` |

The test parcel's "fake opening video" is a simulated name, not a path, so it has no object.

## The foreign key walk

The walk reads `pg_constraint` at run time, so a foreign key a later migration adds is covered
without editing the script. For every key whose parent is a `public` table it counts the
targeted children of targeted parents and lists the **kept** children of targeted parents.
A kept row pointing at a targeted row is a conflict and the executer refuses, except for the
supplier, which is then simply kept (for example when a parcel of that supplier is linked to
no order). A key on several columns makes the script stop and ask to be extended (none exists).
The same catalogue gives the delete order.

The 15 keys it finds today (local stack, same migrations as the VPS):

```
box_composition.box_produit_id -> box_produit.id   (ON DELETE CASCADE)
vente.box_produit_id           -> box_produit.id
avoir.cmd_id                   -> commande.id
ligne.cmd_id                   -> commande.id      (ON DELETE CASCADE)
reception.cmd_id               -> commande.id
commande.fournisseur_id        -> fournisseur.id
reception.fournisseur_id       -> fournisseur.id
fiche_produit.ligne_id         -> ligne.id         (ON DELETE CASCADE)
sachet.ligne_id                -> ligne.id
ligne.nom_propose_id           -> nom_propose.id
action_log.acteur              -> profil.id
action_log.annule_par          -> profil.id
echantillon.reception_id       -> reception.id     (ON DELETE CASCADE)
ligne.pesee_rec_id             -> reception.id
mouvement.sachet_id            -> sachet.id
```

Text references the keys cannot see are checked too: a kept line or bag carrying a test batch,
and a box plan naming a targeted bag, are conflicts.

Expected delete order for the production target (alphabetical among the tables that are free
at each step): `action_log > fiche_produit > journal > ligne > notification > reception >
commande > fournisseur > tache`.

## What is NOT targeted, and printed for a human

* **Parcels linked to no order**, even the test supplier's: listed with their supplier and date. If one of them belongs to the test supplier, the supplier row is kept.
* **Storage objects nobody points at**, classified: folder of a kept order, parcel or line; folder with no row in the database (for example an abandoned `commande/nouvelle-<uuid>/` draft); other folder.
* **Every other business row**, in one line `AUTRES DONNEES: ...`: per table the count and the first ten ids of the kept rows, then the kept Journal rows grouped by `objet` (the `Mise en service` row is expected), the kept `action_log` rows, the parcels linked to no order and the untargeted files. If the test is the only business data, the line starts with "aucune donnée métier hors cible".
* `profil`, `acces`, `auth.*`, `app.horloge`: never targeted; the verification proves them unchanged.
* Outside the database: n8n's execution history keeps its own copies of the documents it read for OCR (quote, invoice). This script does not touch n8n. Slack was never sent to (driver `log`).

## Counters

Only when no `commande`, `reception` or `ligne` remains at all, back to exactly what
`mise-en-service.sql` set:

* `commande_<year>` rows deleted, so `next_cmd_id` restarts at CMD-<year>-001;
* `reception_seq` emptied, so the next parcel is REC-<year>-001;
* `fournisseur` set to 0 (next id f1), only if no supplier remains either;
* `batch`: `mise-en-service.sql` left it at its go-live value. The script puts it back to one below the first batch issued to the test, and only on complete evidence: every number `next_batch()` gave the test is read from the Journal (`c_payer` writes "Batch et Réf. CBDOO générés" for each, undone payments included, whose number stays spent) and from the lines; they must run without a gap up to the counter; no kept row of any table with a `batch` column, and no kept Journal allocation, may carry a higher number; and no label of a targeted bag may have been printed. For the known test (batches 143 and 144, counter at 144) that gives 142, the seed value the counter had at go-live. If any condition fails, batch stays and the printout says why.

Otherwise every counter is left alone, and the printout and the Journal row say so.

## Verification done (all read only or on my own probe files)

All runs local, `LUMECAV_LOCAL=1`, against the dev stack (5 demo orders, no supplier "test").
The local database was not modified: before and after, 5 orders, 99 bags, 315 movements,
0 objects in `fichiers`.

| Check | Result |
|---|---|
| `--fournisseur test` | refused: no supplier named "test" |
| `--fournisseur 'green valley'` (demo supplier, full walk) | 231 rows targeted: 3 orders, 4 lines, 50 bags, 173 movements, the supplier row; 0 conflicts; counters "inchangés" (2 orders would remain); `AUTRES DONNEES` lists Alpine Hemp's orders, lines, bags, the sales, the box. Fingerprint identical across repeated runs |
| Kept `fin_de_sachet` row | checked by hand: batch 140A belongs to Alpine Hemp, correctly kept |
| **Guard red, FK closure**: bag ownership rule removed on purpose | 2 conflicts (`sachet_ligne_id_fkey: 50 kept sachet rows point at targeted ligne rows`, and the batch collision), "the executer would refuse". Rule restored: 0 conflicts, same fingerprint as before |
| **Guard red, supplier count**: name match broken on purpose to match everything | refused: "2 suppliers match". Restored: green |
| `--commandes CMD-2026-009` (incomplete set) | refused, both sets printed |
| `--commandes ' CMD-2026-012,CMD-2026-009 , CMD-2026-010'` | accepted |
| Empty name (shell, and SQL called directly), unknown argument, missing value, SQL run by hand without variables | each refused with a clear message |
| **Read only is real**: a `delete ... where false` injected after the prologue | `cannot execute DELETE in a read-only transaction` |
| **Write block, guards red**: forced open inside a READ ONLY transaction | lock guard: "not inside the locked transaction"; with the lock guard removed: wrong fingerprint refused, wrong count refused; with both right, the baseline and the delete order ran (`mouvement > sachet > ligne > commande > fournisseur`) and the database stopped the first `DELETE` |
| Storage classification (5 probe objects uploaded, then removed) | `commande/CMD-2026-009/...` and `ligne/<targeted id>/...` targeted; kept order's folder, orphan draft folder and orphan parcel folder listed as not targeted |
| Storage step (`--reprendre-fichiers` on the probes) | 4 deleted through the API (a name with a space and a plus sign included, so the URL encoding works), stale version skipped (exit 2), missing object "already absent", a request the API rejects reported FAILED with the retry command (exit 1, object untouched), unreachable API and missing key refused before anything |
| Key read from an env file with quotes and CR | OK |
| `bash -n`, em dash and CR scan on both files | clean |

The Storage API refuses non-ASCII keys (`InvalidKey`), so production object names are ASCII.

### Not exercised yet (next phase, local executer run)

All four points below were exercised afterwards; see "Local test" at the end.

* The part of `$ecriture$` after the first `DELETE`: freeing names, counters, the Journal insert, the verification loop. It compiles (PL/pgSQL parsed the whole block) and was reviewed, but has not executed.
* The executer path of the runner: backups, the commit, the list file.
* The kept-file protection and the draft-folder rule need rows that name paths; the demo seed has none.
* The counter-reset path needs a database whose only orders are the test's; the local stack keeps the 5 demo orders, so locally the counters will read "inchangés".

Suggested local test: create a supplier "test" and walk an order through the RPCs up to paid,
received, two lines in Litige, with real uploads (quote under `commande/nouvelle-<uuid>/`,
payment proof, analysis, photos, a parcel video), then:

```
export DOCKER_API_VERSION=1.45
LUMECAV_LOCAL=1 bash deploy/nettoyage-test.sh --fournisseur test
LUMECAV_LOCAL=1 LUMECAV_SERVICE_KEY=<local service_role key, the demo one in tests/video-reelle.test.ts> \
  bash deploy/nettoyage-test.sh --executer --fournisseur test --commandes <the order id> \
  --receptions <its parcel ids> --confirme <N> --empreinte <fingerprint>
LUMECAV_LOCAL=1 bash deploy/nettoyage-test.sh --fournisseur test      # must now refuse: no supplier "test"
```

The local dump goes to a temp dir (or `LUMECAV_BACKUP_DIR`). To see a kept-file refusal, have a
demo row name one of the test's objects before the run; to see a conflict, weigh a demo line
in the test parcel (`ligne.pesee_rec_id`).

## Running it on the VPS

The script is not on the VPS yet. Either the next `bash deploy/deploy.sh root@72.62.233.218`
ships it (the release tarball includes `deploy/`), or copy just the two files:

```
scp deploy/nettoyage-test.sh deploy/nettoyage-test.sql root@72.62.233.218:/opt/lumecav/release/deploy/
```

1. Inventory (read only, safe at any time). Keep the output outside the repository, it lists ids and file names:

   ```
   ssh root@72.62.233.218 'bash /opt/lumecav/release/deploy/nettoyage-test.sh --fournisseur test' > nettoyage-inventaire.txt 2>&1
   ```

   Read it: the Target block must show supplier "test", CMD-2026-001 and REC-2026-001 (check that parcel's date, sender and carrier: a real parcel linked to the test order by mistake would show up here, and linking copies the order's supplier onto it, so its supplier id proves nothing), batches 143 and 144, and `references_du_test` "(aucune)"; Conflicts must be empty; the storage list must hold only the test's files; `AUTRES DONNEES` tells whether anything real exists besides the go-live Journal row; the Counters block says whether they reset and to what (batch 142 expected).
2. Show that inventory to the user and get an explicit yes for this purge (see open points).
3. Delete, at a quiet moment (writes wait about a second on the lock, and a user action caught in that second can fail once and must be redone), with N and the fingerprint from the approved inventory's `RESUME|N|<fingerprint>|...` line:

   ```
   ssh root@72.62.233.218 'bash /opt/lumecav/release/deploy/nettoyage-test.sh --executer --fournisseur test --commandes CMD-2026-001 --receptions REC-2026-001 --confirme N --empreinte <fingerprint>'
   ```

   If the target changed since the inventory the user approved (other rows, files or freed names, or another counter plan, even with the same row count), it refuses before any backup or write with "--empreinte ..., but the inventory above has fingerprint ..."; run step 1 again and get a new yes. A real order or batch created meanwhile moves the counters, so it changes the fingerprint too. The SQL's own "the data changed since this run's inventory pass" covers only the seconds between the run's two passes.
4. If some storage object failed, retry exactly those (the path is printed):

   ```
   ssh root@72.62.233.218 'bash /opt/lumecav/release/deploy/nettoyage-test.sh --reprendre-fichiers /var/backups/lumecav/avant-nettoyage-<stamp>-fichiers.txt'
   ```

5. Check: the same inventory command must now refuse with "no supplier named test" (when the supplier went), and the CRM's Commandes, Colis and Mon poste screens must be empty of the test.

Undo: `/var/backups/lumecav/avant-nettoyage-<stamp>.sql.gz` (plaintext; the next nightly run
deletes plaintext dumps by design, F2), `avant-nettoyage-<stamp>.dump.gpg` and
`avant-nettoyage-<stamp>-storage.tar.gpg` (encrypted, kept 14 days on the box and collected by
`deploy/backup/pull-backups.ps1`). Restore steps: `deploy/backup/restore.md`. The three
`avant-nettoyage-<stamp>-*.txt` logs stay until removed by hand.

## Open points for the orchestrator

1. **Consent.** The request relayed from the user in this run is about showing who acts next, not about the cleanup; "the owner said yes to cleaning the test data" reached this lane only through the computed task text. The standing permissions cover commits and deploys but explicitly not data purges on the VPS. Get the user's explicit yes on the printed production inventory before step 3.
2. Journal actor is `Admin`, as in `mise-en-service.sql`. Switch the one literal in `$ecriture$` if `Automatique` is preferred.
3. If the user undid and redid the test payment, extra batch numbers were spent and the batch counter stays where it is (the printout says why). Forcing it is a one-line manual `update public._compteur`, deliberately not offered by the script.
4. n8n's execution history still holds the test documents it read; clearing it is a separate, n8n-side step.

## Local test (end to end, 2026-09-26)

Result: **pass, no change to the script.** Two full `--executer` runs on fresh test orders
removed exactly the test's rows and files and nothing else; the counter reset path, which
the local stack cannot reach with its demo orders, passed in a production-shaped rehearsal
inside a rolled-back transaction. Everything below ran against the local stack only
(`LUMECAV_LOCAL=1`, API through the proxy on `http://127.0.0.1:55921`).

### Method

1. **Snapshot** (scratchpad, not the repo): for every table of `public` and `app`, the row
   count and the md5 of all its rows (`to_jsonb`, sorted), every row as text for a row-level
   diff, `storage.objects`, `auth.users` and the counters. Before: 5 orders, 7 lines,
   99 bags, 315 movements, 50 sales, 1 Journal row, 0 objects in `fichiers`,
   `_compteur` batch 142, commande_2026 13, fournisseur 2, `reception_seq` empty.
2. **Test data, as the user made it.** Supplier "test" created through the API
   (`d_creer_fournisseur` as Lukasz, so it has its Journal and undo rows): f3. Then the
   steps 1-70 scenario (`tests/scenario-1-70.test.ts`, 50/50 green), which is hard-wired to
   Green Valley, so one SQL update (test rows only) re-pointed CMD-2026-014 and REC-2026-001
   to f3 and made the order, the parcel and a line name real paths, the quote under a
   `commande/nouvelle-<uuid>/devis/` draft folder as `NouvelleCommande.tsx` does. Eight
   objects uploaded through the Storage API with the users' own tokens: two in the draft
   folder (one named by the order, one not), two under `commande/CMD-2026-014/`, two under
   `reception/REC-2026-001/` (label photo, opening video), one under each line's
   `ligne/<id>/`. Plus one probe that must survive, under the demo order
   `commande/CMD-2026-009/`.
3. What the test changed, from the row diff: 277 new rows (action_log 49, commande 1,
   fiche_produit 1, fournisseur 1, journal 75, ligne 2, mouvement 60, notification 14,
   reception 1, sachet 60, tache 13), one new `reception_seq` row, and two kinds of kept
   rows modified: `nom_propose` n2 (Mango Kush, batch set to 143 by the name choice) and the
   three `_compteur` rows.

### Results

| Check | Result |
|---|---|
| `--inventaire` | 277 targeted rows, table by table exactly the 277 new rows above; n2 listed as freed; batches 142B and 143; 8 objects to delete, the probe under "Other storage objects" as `dossier de la commande gardée CMD-2026-009`; 0 conflicts; counters "inchangés" (5 orders would remain); `AUTRES DONNEES` names the 5 demo orders CMD-2026-009 to CMD-2026-013, suppliers f1 f2, the 7 demo lines, 99 bags, 315 movements, 50 sales, the box and the demo Journal row |
| **Guard red, kept file**: demo order CMD-2026-009 made to name `commande/CMD-2026-014/facture/Facture_test.pdf` | the object moved to "KEPT although targeted" (`public.commande`), 7 objects to delete instead of 8, fingerprint changed. Restored |
| **Guard red, conflict**: demo line weighed in the test parcel (`ligne.pesee_rec_id`) | `ligne_pesee_rec_id_fkey: 1 kept public.ligne row(s) point at targeted public.reception rows`; `--executer` refused ("1 conflict(s) ... Nothing was changed"). Restored; all table hashes identical to before the two checks |
| `--fournisseur inconnu` (inventory and executer) | refused: no supplier named "inconnu" |
| `--fournisseur ''`, `'   '`, no `--fournisseur` | refused: required and must not be empty |
| `--executer` without `--confirme` (no terminal) | refused: "run again with --confirme 277" |
| `--executer --confirme 276` | refused: the inventory targets 277 |
| `--executer` without `--commandes` / with `--commandes CMD-2026-009` | refused / refused with both sets printed |
| `--executer` with no service key / a wrong key | refused before anything: no key / Storage API answers HTTP 400 |
| After all refusals | every table hash identical to the state before them |
| **`--executer --commandes CMD-2026-014 --confirme 277`** | exit 0. Local dump written and checked (end marker). Delete order `action_log > fiche_produit > journal > mouvement > notification > sachet > ligne > reception > commande > fournisseur > tache`, every count equal to the inventory; n2 freed; counters "inchangés"; Journal row 538; verification passed; 8 objects deleted through the API, the probe untouched |
| Compared with the snapshot | every table of `public` and `app` byte for byte identical except: `journal` +1 (row 538, the script's), and `_compteur` / `reception_seq`, which the test had advanced and which the script correctly left alone because orders remain (identical to their values just before the executer). `storage.objects`: only the probe, as required |
| `--fournisseur test` again | refused: no supplier named "test" |
| Second fresh run (supplier f4, CMD-2026-015, REC-2026-002, 7 objects) | inventory 277, `--commandes ' CMD-2026-015 '` accepted, executer exit 0, Journal row 618, 7 objects deleted; `--reprendre-fichiers` on the list file the run wrote: 7 "already absent", exit 0. A deleted object answers HTTP 400 on GET and has no file left on the storage disk (the file backend keeps only empty folders) |

### Counter reset, production-shaped rehearsal (rolled back)

On the VPS the test is the only business data, so the executer will take the counter
reset branch, which the local demo orders prevent. Rehearsed on the second test order in
ONE transaction ended by `ROLLBACK`: the demo business rows were deleted inside it (orders,
lines, bags, movements, sales, box, other suppliers, names n1 and n3, demo Journal row, a
"Mise en service" Journal row added), the unmodified `nettoyage-test.sql` ran once as the
inventory (inside a savepoint, `READ ONLY`, its N and fingerprint captured with `\gset`),
then once as the executer with those values.

| Variant | Result |
|---|---|
| A: labels printed (as the scenario does) | 278 rows (the AMNESIA reference row became test-only and went too), counters reset: `commande_2026` deleted, `reception_seq` emptied, fournisseur 0 (next f1); batch "inchangé : des étiquettes de ces batchs ont été imprimées"; Journal row written; verification passed |
| B: no label printed (as on the VPS, where the test lines stopped in Litige) | same, and batch "remis à 143 (prochain batch 144), sa valeur avant le premier batch du test" |
| After both rollbacks | every table hash identical to before |

### Residue

After the runs, a hand-made test teardown put back the counters the two scenario runs had
advanced (batch 142, commande_2026 13, fournisseur 2, `reception_seq` emptied): the script
itself never touched them. The local database now equals the snapshot row for row in every
table of `public` and `app`, with 0 objects in `fichiers` and 6 accounts, **except
`public.journal` rows 538 and 618**, the two "Nettoyage des données de test" rows, one per
executer run, which is the script's intended output. Outside the database: empty folders
under the storage container's `/mnt/stub/stub/fichiers/` (how the file backend lays objects
out, no file in them) and the local dumps in the session scratchpad.

### Notes for the VPS run

* `pg_dump` prints a warning about circular foreign keys on a table named `key` (Supabase
  internal, not ours). The dump is a full dump and passes the gzip and end-marker checks;
  expect the warning.
* Read the `references_du_test` line of the Target block: a product reference that only the
  test uses goes with it (row in `reference`, `Stock <ref>` Journal rows). With the known
  test (two "Nom à proposer" lines) it should read "(aucune)"; if it does not, the executer
  refuses until `--references` names exactly that list, which needs the user's yes on each
  one (a real product with no bag, line or sale left would qualify too).
* The Journal row's `quand` is `app.aujourd_hui()`: the demo clock locally (2026-09-13), the
  real Paris date on the VPS.

## Review fixes (2026-09-26)

Four findings, two of them the same one reported twice. Each was checked against the code
before any change.

| Finding | Verdict | Change |
|---|---|---|
| 1 and 3. The go was tied to the row count only: `$ecriture$` compares the fingerprint with the same run's first pass, not with the inventory the user approved, so a target changed since then with the same count went through. The report overstated it (old lines 55 and 240) | Real, reproduced below | New `--empreinte <md5>`, required with `--confirme`, compared with this run's inventory fingerprint after the inventory and before the backups. The inventory's suggested command prints it. The fingerprint already covers the targeted ids of every table, the file names, the freed names and the counter plan. Report wording fixed; the SQL message now says "since this run's inventory pass" |
| 2. A reference is "test-only" by absence, and it takes its `reference` row, bag-less movements, `fin_de_sachet`, tasks, `Stock <ref>` Journal rows and undo rows with it | Real (rehearsal A took AMNESIA that way) | New `--references`: in executer mode `v_refs_test` must equal it exactly, absent meaning none, so any non-empty list refuses until someone names each reference. The inventory compares it only when given |
| 4. Parcels are targeted by `cmd_id` alone and the Target block shows only their ids | Real, fixed in part | New `--receptions`, same rule as `--references`. The Target block now shows each targeted parcel as `REC-... (fournisseur, reçu le, expéditeur, transporteur, saisi par ... le ...)` |

Both set checks run in `$cible$` on both passes of an executer run (the runner now passes
`mode`), so a refusal comes on the first, read only pass, before any backup. Why "absent
means none" rather than "required": an honest run with no parcel or no test-only reference
needs no empty argument, and leaving one out while the target has some is refused the same way.

**Not done: the "parcel of another supplier" conflict (finding 4).** `public.relier()`
(`0300_rpc_reception.sql:321`) is the only statement that links a parcel to an order, and it
writes `fournisseur_id = <the order's supplier>` in the same update. The label reading RPCs
(0300, 0719) refuse a parcel that is already linked. So every parcel linked to the test order
through the app carries the test supplier's id, even a real one, and that conflict could never
fire on data the app wrote. What does tell a real parcel apart is its sender, carrier and date,
now in the Target block, and the exact `--receptions` set.

### Verification (local stack only)

Test data inserted by SQL, then removed: supplier "test" (`fTEST`), order `CMD-TEST-001`,
parcel `REC-TEST-001` linked to it (sender TEST SARL, GLS), one line with reference
`TESTREF` and a `TESTREF` row in `reference`. Inventory: 5 rows, fingerprint `6bf079fa...`.

| Check | Result |
|---|---|
| Inventory | Target block: `REC-TEST-001 (fournisseur fTEST, reçu le 2026-09-13, expéditeur TEST SARL, transporteur GLS, saisi par ? le 2026-09-26 14:14)`, `references_du_test TESTREF`; the suggested command ends `--confirme 5 --empreinte 6bf079fa...` |
| `--confirme 5` without `--empreinte` | refused before the inventory |
| Executer without `--receptions` / with `REC-2026-001` | refused on the first pass: "the orders {CMD-TEST-001} have parcels {REC-TEST-001}, the operator expected {}" / "{REC-2026-001}" |
| Executer without `--references` / with `AMNESIA` | refused on the first pass: "references {TESTREF} would go as used only by the test ..., the operator expected {}" / "{AMNESIA}" |
| Inventory with a wrong `--receptions` / with the right two lists | refused / accepted, same fingerprint (the lists are not part of it) |
| Wrong `--empreinte`; no `--confirme` at all | refused after the inventory, before the backups; the second message names both values to pass |
| Demo supplier Green Valley (no parcel, no test-only reference), executer without the two lists | accepted up to the approval step: empty sets need no argument |
| **Red, the finding reproduced**: the test line replaced by another one (new id, still 5 rows, fingerprint now `84c961a1...`), then the runner **as it was before this fix** with `--confirme 5` | passed the approval and started "2/3 Dedicated dump"; a backup folder that cannot be created stopped it there, nothing changed |
| **Red, guard broken on purpose**: the fixed runner with the fingerprint comparison replaced by `if false`, `--empreinte 6bf079fa...` | same: reached the backups |
| **Green**: the fixed runner, `--empreinte 6bf079fa...` | refused: "--empreinte 6bf079fa..., but the inventory above has fingerprint 84c961a1...: the target changed since the inventory that was approved" |
| **Red, guard broken on purpose**: the SQL parcel check, then the reference check, replaced by `if false` | the executer's first pass accepted the missing `--receptions`, then the missing `--references`, and went on to the approval step. Restored: both refused |
| Full executer: `--commandes CMD-TEST-001 --receptions REC-TEST-001 --references TESTREF --confirme 5 --empreinte 84c961a1...` | exit 0: delete order `ligne > reception > commande > fournisseur > reference`, 5 rows, counters unchanged (demo orders remain), Journal row 619, verification passed, local dump written |
| Afterwards | Journal row 619 (this test's own output) deleted by hand. Every table of `public` and `app` identical, count and md5, to the snapshot taken before the test data; 0 objects in `fichiers`, 6 accounts, counters batch 142, commande_2026 13, fournisseur 2 |
| `bash -n`; em dash and CR byte scan of the three files | clean |
