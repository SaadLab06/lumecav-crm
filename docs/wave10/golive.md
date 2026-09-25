# Wave 10, lane GO-LIVE: `deploy/mise-en-service.sh` + `deploy/mise-en-service.sql`

A one-off script the orchestrator runs **on the VPS** to take the CRM out of demo. It purges every demo business row, keeps the accounts and the access matrix, restarts the order and parcel numbering, and switches the clock to the real Paris date. Everything was tested against the local seeded database inside rolled-back transactions. Nothing was run on the VPS, nothing was committed, and the local database ends exactly as it started.

## How to run it (orchestrator)

```bash
bash deploy/deploy.sh root@72.62.233.218          # ships 0720 and the deploy/ folder first
ssh root@72.62.233.218 'bash /opt/lumecav/release/deploy/mise-en-service.sh'
```

Prerequisites: migration 0720 deployed (`app.horloge.reel`), and bucket `fichiers` empty (it is on the VPS today: 0 `storage.objects`).
**Do not flip `reel` by hand first**, even though the 0720 header comment says "Production flips it once, by hand". The script *is* that flip. If `reel` is already true, the script refuses. The refusal message now reports how many orders remain, so a hand flip over the demo rows is easy to diagnose (see "Open risks").

## Files changed

| File | What |
|---|---|
| `deploy/mise-en-service.sql` (new, 312 lines after the review fixes) | The transaction body: guards, baseline, purge, counters, clock, journal row, verification |
| `deploy/mise-en-service.sh` (new, 130 lines) | The runner on the VPS: preflight, two backups, the SQL in one transaction, counts before and after |
| `docs/wave10/golive.md` (new) | This report |

### `deploy/mise-en-service.sql`

Line numbers are those of the file after the review fixes (see "Review fixes" at the end).

| Lines | What |
|---|---|
| 1-44 | Header: purpose, how an unwrapped run is stopped (17-22), the full classification, why TRUNCATE without CASCADE |
| 49 | `\set ON_ERROR_STOP on`: psql stops at the first error however it was invoked (review fix 1) |
| 54 | `set local row_security = off`: any query RLS would filter **raises** instead of silently returning 0 rows. This matters because every `public` table has FORCE RLS. |
| 58 | `set local lock_timeout = '15s'`: TRUNCATE gives up instead of queueing every app query behind its exclusive lock |
| 65-96 | `$garde$`, read only: `horloge` is a singleton (71), the `reel` column exists (75-80), `reel` is not already true (85-87, message includes `count(*)` of `commande`), no object in bucket `fichiers` (92-93) |
| 104-129 | `create temp table _mes_avant on commit drop`: baseline of `auth.users`, `profil` count + md5, `acces` count + md5, `batch` counter, old date, md5 of every non-internal trigger with its enabled flag, md5 of every table's RLS flags |
| 140-199 | `$ecriture$`: **every write of the file in one statement** (review fix 2). It first raises unless `_mes_avant` still exists (142-144). With ON COMMIT DROP the table only survives inside one transaction, so an unwrapped run raises before its first write, and no other statement in the file writes. |
| 147-169 | `truncate table` of the 21 demo tables, one per line, `restart identity`, no CASCADE |
| 177-179 | Counters: delete `commande_<year>` rows, upsert `fournisseur = 0`, leave `batch` alone |
| 182 | `update app.horloge set reel = true, aujourd_hui = (now() at time zone 'Europe/Paris')::date;` (the statement the brief specified, verbatim) |
| 186-197 | The one journal row: `qui 'Admin'`, `quand` = new date, `heure` = Paris time truncated to the second, `objet 'Mise en service'`, `quoi 'Données de démo supprimées, horloge passée de la date simulée à la date réelle'`, `ancienne` = old date, `nouvelle` = new date, `col ''` |
| 205-312 | `$verif$`. Fail-closed: every table in `public`/`app` outside the keep list must be empty (228-234), including tables no one has classified yet. `journal` = exactly 1 row, id 1, the go-live row (237-242). `action_log_id_seq` restarted (247). `_compteur` holds only `batch` + `fournisseur`, `fournisseur = 0`, `batch` unchanged (251-261). `auth.users`, `profil`, `acces` unchanged by count **and** md5 (265-281). Triggers and RLS flags unchanged (291, 298). Clock is `reel` and reads Paris today (305). Success notice (309). |

### `deploy/mise-en-service.sh`

| Lines | What |
|---|---|
| 1-30 | Header: usage, one-off, the four steps, undo notes, the F2 retention caveat |
| 31 | `set -euo pipefail` |
| 47-60 | `compter()`: row count of every `public`/`app` table + `auth.users` + `storage.objects` in bucket `fichiers`, as a single statement (`query_to_xml`) |
| 63-66 | Preflight: root, SQL file present, backup script installed, `supabase-db` running |
| 70-75 | Fast refusal before any dump: `reel` unreadable (0720 missing), or already true (reports the order count) |
| 83-93 | Step 1: `/opt/lumecav/bin/lumecav-backup.sh`. Aborts on a non-zero exit, **and** aborts if it exits 0 without writing a fresh dump (`-nt` against a marker file). When it wrote an encrypted `$DAY.dump.gpg`, that file is copied to `avant-mise-en-service-<stamp>.dump.gpg` (mode 600). |
| 95-109 | Step 2: `pg_dump \| gzip` under `umask 077` into a `.tmp` file. Aborts if either side of the pipe fails (pipefail), if `gzip -t` fails, or if the last five lines lack `PostgreSQL database dump complete`. Only then `mv` to `/var/backups/lumecav/avant-mise-en-service-$(date +%F-%H%M).sql.gz` and `chmod 600`. |
| 112-118 | Counts before, then `psql --single-transaction -f - < mise-en-service.sql` (`-f -` because older psql applies `-1` only to `-c`/`-f`). On failure: "rolled back, the database is exactly as before". |
| 119-130 | "Committed.", then counts, clock, counters and journal after. These steps are display only and non-fatal, so a display glitch cannot read as a failed go-live. |

Order matters in step 1 then step 2. With the GPG key deployed, `lumecav-backup.sh`'s exit trap deletes every `*.sql.gz` in `/var/backups/lumecav` (F2). Taking the plain dump **after** the backup is what keeps it alive for this run.

## Table classification (every table)

Evidence: `supabase/seed.sql` sections 1 to 10, migrations 0002 to 0720, the live catalog (`pg_class`, FKs, triggers, RLS), and local row counts, which match the VPS figures in the brief (5 `commande`, 2 `fournisseur`, 1 `journal`, 6 users, 0 objects).

### Schema `public`

| Table | Class | Seeded rows (local = VPS seed) | Evidence |
|---|---|---|---|
| `commande` | **purge** | 5 | seed s5, CMD-2026-009..013 |
| `ligne` | **purge** | 7 | seed s5 lines, s6 `mk()` updates |
| `fournisseur` | **purge** | 2 | seed s3, f1 Green Valley, f2 Alpine Hemp |
| `reference` | **purge** | 4 | seed s6, AMNESIA/GELATO/TARMAC/ZKITTLEZ, slots A-01..A-04. Recreated on the fly by the stock RPCs (0501:263, 0706:194, 0708:422) |
| `sachet` | **purge** | 99 | seed s6 `mk()` + s7 TARMAC-SB |
| `mouvement` | **purge** | 315 | seed s6 + s7 (append-only by RLS, no trigger) |
| `vente` | **purge** | 50 | seed s6 sales history |
| `fin_de_sachet` | **purge** | 1 | seed s7 |
| `box_produit` | **purge** | 1 | seed s8 "Box Découverte". Recreatable on screen P (`p_creer_box`, 0501:782) |
| `box_composition` | **purge** | 1 | seed s8 |
| `nom_propose` | **purge** | 3 | seed s4 NOMS_DEFAUT. Recreatable on screen O (`o_ajouter_nom`, 0300:1406) |
| `notification` | **purge** | 1 | seed s9 (step 18 outbox row for CMD-2026-013) |
| `journal` | **purge**, then 1 go-live row | 1 | seed s10 "Données de démo chargées". Append-only is enforced by RLS policies only (0009); **there is no trigger on journal**, so TRUNCATE weakens nothing. |
| `action_log` | **purge** | 0 | Undo stack. It points at demo aggregates, so it would be meaningless after the purge. Child of `profil` (FK `acteur`, `annule_par`); truncating the child is safe. |
| `tache` | **purge** | 0 | Mon poste inbox, demo work only |
| `reception` | **purge** | 0 | REC-* parcels, business data |
| `echantillon` | **purge** | 0 | business data (FK to reception) |
| `fiche_produit` | **purge** | 0 | business data (FK to ligne) |
| `avoir` | **purge** | 0 | business data (FK to commande) |
| `plan_box` | **purge** | 0 | Printed box plans (steps 97, 111). Not the LU-06 box map, which does not exist yet. |
| `reception_seq` | **purge** (restarts REC numbering) | 0 | 0300:20. `reception_next_id()` upserts `(annee, 1)`, so the first parcel is REC-2026-001 |
| `_compteur` | **reset** | 3 | 0200:31-95. See "Counters" below. |
| `profil` | **keep** | 6 | accounts, FK to `auth.users` |
| `acces` | **keep** | 126 | the access matrix (21 screens x 6 roles), guarded by trigger `acces_admin_immuable` (0002). Never touched, verified unchanged by md5. |
| views `commande_lisible`, `ligne_lisible`, `avoir_lisible`, `v_stock_ref` | n/a | | views, no storage |

### Schema `app`

| Table | Class | Evidence |
|---|---|---|
| `horloge` | **keep, updated** | 0010 singleton. `aujourd_hui` becomes Paris today, `reel` becomes true (0720). |

### Other schemas (untouched; the verification's fail-closed loop only covers `public` and `app`)

| Schema.table | Class | Why |
|---|---|---|
| `auth.*` (users, identities, sessions, refresh_tokens, mfa_*, audit_log_entries, ...) | keep | accounts and their MFA, never touched (brief) |
| `storage.buckets` | keep | bucket `fichiers` is configuration (0709) |
| `storage.objects` | **checked** | must be empty in bucket `fichiers`, else the script raises (deleting rows would leave the files on disk). 0 today. |
| `storage.migrations`, `s3_multipart_uploads(_parts)` | keep | storage internals |
| `lumecav_deploy.migrations` (VPS only) | keep | the migration ledger. Keeping it non-empty is what stops `remote-install.sh` from ever replaying the seed. |
| `cron.job`, `cron.job_run_details` (pg_cron, 0720) | keep | the `lumecav_jobs_quotidiens` schedule is configuration |
| `realtime.*`, `_realtime.*`, `vault.secrets`, `net.*`, `supabase_functions.*`, `supabase_migrations.*`, `pgsodium.key` | keep | platform internals, no CRM data |

### Counters (`public._compteur`)

| Key | Action | Result |
|---|---|---|
| `commande_2026` (and any `commande_<year>`) | deleted | `app.next_cmd_id()` upserts `(commande_<year>, 1)` (0200:62), so the first real order is **CMD-2026-001** |
| `fournisseur` | set to 0 (upsert) | first real supplier id `f1`. The row **must not** be deleted: `next_fournisseur_id()` only UPDATEs (0200:92), so a missing row would return a null id. |
| `batch` | **left as it is (142 on the seed)** | Same trap: `next_batch()` only UPDATEs (0200:78). Also a decision for the user, see "Open risks". To restart at 1, add `update public._compteur set valeur = 0 where cle = 'batch';` after line 166 (the verification compares against the baseline, so it would also need that line relaxed). |

### Why TRUNCATE, and why without CASCADE

- All 24 `public` tables and `app.horloge` have `relforcerowsecurity = t` (catalog query in "Verification"). A DELETE by a role that does not bypass RLS removes nothing and reports no error. TRUNCATE is not subject to RLS. `row_security = off` turns any remaining filtered read into an error.
- There are no TRUNCATE triggers in `public`/`app` (`tgtype & 32` query: 0 rows). The only row triggers are `acces_admin_immuable` (acces, not touched) and `ligne_ref_a_proposer` (ligne). Neither is dropped or disabled, and the verification hashes the trigger set and flags before and after.
- RESTRICT (no CASCADE): every FK target in the list is truncated together with its children (FK graph: `commande` <- `ligne`, `avoir`, `reception`; `ligne` <- `fiche_produit`, `sachet`; `sachet` <- `mouvement`; `reception` <- `ligne`, `echantillon`; `nom_propose` <- `ligne`; `fournisseur` <- `commande`, `reception`; `box_produit` <- `vente`, `box_composition`). A future FK from a kept table into a purged one makes the TRUNCATE fail instead of silently emptying the kept table. This was proven by accident: dropping `vente` from the list failed with `Table "vente" references "box_produit"`.
- The postgres role here is `rolsuper = f, rolbypassrls = t` locally. That is why DELETE on `_compteur` and UPDATE on `horloge` work under FORCE RLS.

## Verification

All DB runs in this section used `docker exec -i supabase_db_Lumecav psql -U postgres -d postgres -v ON_ERROR_STOP=1` inside `BEGIN ... ROLLBACK`. The only exception is E1 below, which ran the read-only prefix. Because every run set ON_ERROR_STOP, none of them covered a hand run with psql's default error handling; the review found that gap, and "Review fixes" covers it, including runs without the flag. The harness line `alter table app.horloge add column if not exists reel ...` was a no-op: another lane had already applied 0720's column locally (`NOTICE: column "reel" of relation "horloge" already exists, skipping`).

### A. Success on the seeded DB, then the app from empty

```
TRUNCATE TABLE
DELETE 1
INSERT 0 1
UPDATE 1
INSERT 0 1
NOTICE:  mise-en-service OK: demo purged, 6 account(s) and 126 access cell(s) kept, clock 2026-09-13 -> 2026-09-25 (reel), next order CMD-2026-001
```

Counts after (every `public`/`app` table, plus `auth.users` and `storage.objects`): `app.horloge 1`, `_compteur 2`, `acces 126`, `journal 1`, `profil 6`, `auth.users 6`, `storage.objects 0`; **every other table 0** (action_log, avoir, box_composition, box_produit, commande, echantillon, fiche_produit, fin_de_sachet, fournisseur, ligne, mouvement, nom_propose, notification, plan_box, reception, reception_seq, reference, sachet, tache, vente).

```
 cle         | valeur          id | aujourd_hui | reel        app.aujourd_hui() = 2026-09-25
 batch       |    142          t  | 2026-09-25  | t
 fournisseur |      0

 id | qui   | quand      | heure    | objet           | quoi                                                                           | ancienne   | nouvelle
  1 | Admin | 2026-09-25 | 12:55:19 | Mise en service | Données de démo supprimées, horloge passée de la date simulée à la date réelle | 2026-09-13 | 2026-09-25

 acces | acces_admin_immuable | O        ligne | ligne_ref_a_proposer | O
```

Then, still in the same transaction, as Lukasz (`set local row_security = on; set local role authenticated; set local request.jwt.claims = '{"sub":"11111111-...","role":"authenticated","aal":"aal2"}'`):

```
select app.role()                                                   -> Lukasz
select public.d_creer_fournisseur('Green Leaf', 'FR76 ...', ...)    -> f1          (screen D RPC)
select public.b1_creer('Devis', 'devis_greenleaf.pdf', null, 'GREEN LEAF S.A.S.', 1234.50, ...)  -> CMD-2026-001
select public.b1_creer('Devis', 'devis_hanf.pdf', null, 'Hanf Import GmbH', 800, ...)            -> CMD-2026-002

      id      | date_creation | cree_par |   statut   | fournisseur_id |  fournisseur_lu   | fournisseur_valide
 CMD-2026-001 | 2026-09-25    | Lukasz   | Devis reçu | f1             | GREEN LEAF S.A.S. | f
 CMD-2026-002 | 2026-09-25    | Lukasz   | Devis reçu |                | Hanf Import GmbH  | f
 lines: Lemon Haze / Kush, nouveau = oui, type_produit = Fleur, trouve = null
```

- **First order id: `CMD-2026-001`**, dated with the real date 2026-09-25 (b1_creer takes `app.aujourd_hui()`, since 0707).
- **Known supplier:** matched through `app.fournisseur_par_nom` (0719). The legal suffix "S.A.S." and the case are normalised away, so `fournisseur_id = f1`, with journal line `Lecture IA du devis : fournisseur trouvé, Montant = 1234.50`.
- **Unknown supplier:** the order **is created** (no error) with `fournisseur_id = null`, `fournisseur_lu = 'Hanf Import GmbH'`, `fournisseur_valide = false`, and journal line `Lecture IA du devis : fournisseur pas trouvé (Hanf Import GmbH), Montant = 800` (col 3, Automatique). Recovery was proven in the same transaction: Lukasz creates the supplier on D (`d_creer_fournisseur` -> `f2`), then validates it on the order at step 5 (`b2_fournisseur('CMD-2026-002','f2')`) -> `fournisseur_id = f2, fournisseur_valide = t`, journal `Fournisseur validé (aucun) -> Hanf Import`.
- Five `action_log` rows (d_creer_fournisseur, b1_creer x2, d_creer_fournisseur, b2_fournisseur) numbered from 1, confirming the identity restart. Counters afterwards: `commande_2026 = 2`, `fournisseur = 2`, `batch = 142`.
- Transaction ended `ROLLBACK`, exit 0.

### B. Running it twice, and a clock flipped by hand

```
B  (script twice in one transaction):  NOTICE: mise-en-service OK ... then
   ERROR:  mise-en-service: already done (app.horloge.reel is true, public.commande holds 0 row(s)). This script is one-off; nothing was changed.   exit=3
B2 (update app.horloge set reel = true; then the script):
   ERROR:  mise-en-service: already done (app.horloge.reel is true, public.commande holds 5 row(s)). ...   exit=3
```

### C. A deliberately broken purge makes the verification raise

```
C   public.reference removed from the TRUNCATE list (diff: "150d149 <   public.reference,")
    ERROR:  mise-en-service: public.reference still holds 4 row(s) after the purge. Add it to the TRUNCATE list if it is demo data, or to the keep list if it is configuration.   exit=3
C2  the commande_ counter delete removed
    ERROR:  mise-en-service: unexpected counter(s) left in public._compteur: commande_2026   exit=3
C3  public.journal removed from the list
    ERROR:  mise-en-service: public.journal holds 2 row(s), expected only the go-live row   exit=3
C4  "alter table public.acces disable trigger acces_admin_immuable;" injected mid-run
    ERROR:  mise-en-service: the triggers of public or app changed   exit=3
(vente removed: RESTRICT stops the TRUNCATE itself: "Table "vente" references "box_produit"")
```

### D, E, F. Storage, transaction guard, missing column

```
D   insert into storage.objects (bucket_id, name) values ('fichiers', 'commandes/devis.pdf'); then the script
    ERROR:  mise-en-service: bucket fichiers still holds 1 file(s). Remove them through the Storage API first ...   exit=3
E1  the file's prefix up to $transaction$ (126 lines, grep proves no truncate/delete/insert/update/alter/drop), run WITHOUT begin
    (with -v ON_ERROR_STOP=1, which is what made psql stop here; superseded by review fix R1, T1 and T2):
    WARNING:  SET LOCAL can only be used in transaction blocks
    ERROR:  mise-en-service: not inside a single transaction. Run it through deploy/mise-en-service.sh (psql --single-transaction); nothing was changed.
E2  same prefix inside begin/rollback: BEGIN SET SET DO SELECT 1 DO ROLLBACK (passes)
F   alter table app.horloge drop column if exists reel; then the script
    ERROR:  mise-en-service: column app.horloge.reel is missing. Apply migration 0720 first (deploy.sh), then run this again.   exit=3
```

Also: `psql --single-transaction` fed through stdin wraps both a plain redirect and `-f -` locally (`select txid_current()` twice returned the same xid). `pg_dump -U postgres` still completes with pg_cron present (`-- PostgreSQL database dump complete`, exit 0; only the known pgsodium circular-FK warning).

### The runner, end to end

`bash -n deploy/mise-en-service.sh` -> OK. shellcheck is not installed on this machine.

A harness copy (sed-substituted local `DIR`, `DB=supabase_db_Lumecav`, a fake `lumecav-backup.sh`, the root check off) ran against the local DB. Its SQL was the **real** file followed by a forced `raise`, so it always rolls back:

```
== 1/4 Nightly backup, now
fake lumecav-backup: writing .../backups/2026-09-25.dump.gpg
encrypted: .../backups/avant-mise-en-service-2026-09-25-1201.dump.gpg
== 2/4 Dedicated dump before the go-live
-rw-r--r-- 1 ... 238793 ... avant-mise-en-service-2026-09-25-1201.sql.gz
== Before: rows that are about to go            (27-row table, commande 5, mouvement 315, ...)
== 3/4 Purge, counters, real clock, verification (one transaction)
psql:<stdin>:301: NOTICE:  mise-en-service OK: ... next order CMD-2026-001
psql:<stdin>:303: ERROR:  HARNESS: forced rollback after the real script succeeded
ERROR: mise-en-service.sql failed and was rolled back: the database is exactly as before. Backups: ...sql.gz
exit=1
```

Failure branches:

```
backup script exits 1          -> ERROR: lumecav-backup.sh failed (see: journalctl -t lumecav-backup). Nothing was changed.
backup exits 0, dump is stale  -> ERROR: lumecav-backup.sh exited 0 but wrote no fresh dump in .../backups. Nothing was changed.
reel already t                 -> ERROR: already done (app.horloge.reel = t, public.commande holds 5 row(s)). ... (no backup ran, no dir created)
```

The step 4 queries were run read-only and printed correctly. The harness folder, including its local plaintext dump, was deleted afterwards.

### Local DB untouched

Before and after the whole session: `commande 5, fournisseur 2, journal 1, ligne 7, mouvement 315, sachet 99, vente 50, acces 126, profil 6, auth.users 6`; `_compteur: batch 142, commande_2026 13, fournisseur 2`; `app.horloge: 2026-09-13, reel f`.

No em dash in either file (`grep -c` = 0). Both files are LF only, and `.gitattributes` pins `*.sh text eol=lf`.

## Open risks and decisions for the orchestrator or the user

1. **Batch counter kept at 142 (a decision for the user).** Batch numbers are printed on physical bags, and `sachet.id = batch || '-' || n` is a primary key. The demo's batches (137 to 142) mirror "historique importé du 2suivi", which suggests they follow Lukasz's real numbering. Restarting at 1 could reissue numbers real stock already carries. Keeping it costs at most a gap. If Lukasz wants a restart, add one line (see "Counters").
2. **Every first order will be a "new product" flow.** With `ligne`/`reference`/`sachet` history purged, `app.dernier_achat` finds nothing. Every line comes out `nouveau = oui` (seen in test A). At payment each gets a new batch from `next_batch()` and "Nom à proposer", so Gauthier names every product on the first real orders. This is correct for an empty CRM, but the team should expect it. Importing real history is out of scope.
3. **0720's comment says to flip `reel` by hand.** If anyone does that before this script runs, the script refuses and the demo rows stay. The refusal message shows the order count, so it can be diagnosed. The fix is `update app.horloge set reel = false;` and then rerunning the script. Suggest the 0720 owner points that comment at `deploy/mise-en-service.sh`.
4. **The plaintext dump dies at the next nightly backup once the GPG key is deployed** (F2 retention deletes every `*.sql.gz`). The runner therefore also keeps an encrypted copy, `avant-mise-en-service-<stamp>.dump.gpg`. It stays 14 days on the box and is collected by the laptop pull, which keeps files 60 days. Without the key, both plaintext files age out after 14 days. The plain dump contains `auth.users` password hashes; it is root-only 600 in a 700 directory.
5. **VPS role attributes are not verified here** (no SSH in this lane). Locally `postgres` is `rolbypassrls`. If the VPS image differs, `row_security = off` makes the run fail loudly and roll back rather than purge nothing. The fix would be running as `supabase_admin`. The dumps depend on `pg_dump -U postgres`, which the nightly backup already uses.
6. **Busy app.** `lock_timeout = 15s`: if a long transaction holds a lock on a demo table, the run rolls back cleanly and can simply be rerun. Signed-in users see stale screens until they reload.
7. `<stamp>` in the dump names is VPS time (UTC). The `aujourd_hui` date is Paris.
8. The go-live journal row uses `qui = 'Admin'` and a Paris `heure`. Other journal rows use `localtime`, which is UTC in the container. The Paris time was chosen so the row's date and time describe one coherent instant.

## Review fixes

Two review findings, both medium, both on `deploy/mise-en-service.sql` around the old `$transaction$` guard (old line 122). They describe the same defect, so one set of fixes covers both. `deploy/mise-en-service.sh` did not need a change (its `psqlx` already passes `-v ON_ERROR_STOP=1` and line 117 adds `--single-transaction`).

### The defect: real, reproduced

The old guard raised when `_mes_avant` was gone, but a raise only stops psql when ON_ERROR_STOP is set, and psql's default is off. A hand run such as `docker exec -i supabase-db psql -U postgres -d postgres < deploy/mise-en-service.sql` printed the refusal (ending in "nothing was changed") and then sent the TRUNCATE, the counter reset and the clock update, each committing on its own. My E1 test ran with `-v ON_ERROR_STOP=1`, so it never covered that case.

Reproduced end to end without touching the shared database. Inside `BEGIN ... ROLLBACK`, psql's `\set ON_ERROR_ROLLBACK on` wraps every statement in a savepoint and keeps going after an error, which is how autocommit behaves: each statement's effect stands on its own. One injected line, `drop table _mes_avant;` right after the baseline, does what ON COMMIT DROP does between two autocommit statements. Original file, psql defaults (no `-v ON_ERROR_STOP`):

```
R0  ERROR:  mise-en-service: not inside a single transaction. ... nothing was changed.
    TRUNCATE TABLE
    DELETE 1
    INSERT 0 1
    UPDATE 1
    ERROR:  relation "_mes_avant" does not exist        (journal insert)
    ERROR:  relation "_mes_avant" does not exist        ($verif$)
    commande 0 | fournisseur 0 | journal 0 | ligne 0 | mouvement 0 | ... | acces 126 | profil 6 | users 6
    horloge 2026-09-25 | reel t
    exit=0
```

That is exactly the reviewers' end state: demo purged, clock real, no go-live journal row, nothing verified, exit 0. (Rolled back; the local DB was unchanged afterwards.)

### R1. `\set ON_ERROR_STOP on` as the first executable line (the fix both findings asked for)

`deploy/mise-en-service.sql:46-49`: a three-line comment and `\set ON_ERROR_STOP on`, before `set local row_security = off` (now line 54). psql honours it from `-f` and from stdin, and it overrides a `-v ON_ERROR_STOP=0` on the command line. It changes nothing under the runner, which already sets it.

### R2. Every write moved into the statement that checks the transaction

`deploy/mise-en-service.sql:131-199`: the separate `$transaction$` block is gone. Its check now opens a single `do $ecriture$` block (142-144), and the TRUNCATE (147-169), the counter reset (177-179), the clock update (182, text unchanged) and the journal insert (186-197) sit inside that same block. Why this on top of R1: R1 depends on the client being psql. A client that carries on after an error (a GUI running a script statement by statement, or anyone who strips the meta-command) would otherwise still commit the writes that follow the guard. With the check and the writes in one statement, an unwrapped run raises before its first write, and no other statement in the file writes (`$garde$` and `$verif$` only read; the baseline creates a temp table).

Not adopted: the optional `transaction_timestamp() = statement_timestamp()` check in `$garde$`. It detects the same condition the temp-table check already detects, one statement earlier, but the gap was never detection: psql carried on after a raise. R1 and R2 close that; an earlier raise would not.

Header (`deploy/mise-en-service.sql:17-22`) and this report (the SQL line table, the Verification preamble, E1) reworded to match. The old wording "The file checks that it is wrapped before writing anything" overstated the guard; it now says how an unwrapped run is stopped, and each claim is tested below.

### Verification of the fixes

All runs against `supabase_db_Lumecav` inside `BEGIN ... ROLLBACK`, on the final file (312 lines). T1 and T2 use the same simulation as R0 (the injected drop after line 129).

```
T1  fixed file, unwrapped simulated, psql DEFAULTS (no -v ON_ERROR_STOP), with \echo 'T1 SHOULD NOT PRINT' after it
    ERROR:  mise-en-service: not inside a single transaction. ... nothing was changed.
    exit=3                      (psql stopped: the echo and the state query after it never ran)

T2  fixed file with the \set line stripped, psql carries on after every error
    ERROR:  mise-en-service: not inside a single transaction. ... nothing was changed.     ($ecriture$, no write happened)
    ERROR:  relation "_mes_avant" does not exist                                           ($verif$)
    commande 5 | fournisseur 2 | journal 1 | ligne 7 | mouvement 315 | sachet 99 | vente 50 | acces 126 | profil 6 | users 6
    _compteur: batch 142, commande_2026 13, fournisseur 2 | horloge 2026-09-13 | reel f
    exit=0                      (psql went on, and nothing was written)

T3  success, runner flags (-v ON_ERROR_STOP=1), then post.sql (counts, then Lukasz on D and B1)
    NOTICE:  mise-en-service OK: demo purged, 6 account(s) and 126 access cell(s) kept, clock 2026-09-13 -> 2026-09-25 (reel), next order CMD-2026-001
    every public/app table 0 except horloge 1, _compteur 2, acces 126, journal 1, profil 6; auth.users 6; storage.objects 0
    d_creer_fournisseur -> f1; b1_creer known supplier -> CMD-2026-001 (f1); unknown -> CMD-2026-002 (fournisseur_id null, fournisseur_valide f)
    after D + b2_fournisseur: CMD-2026-002 | f2 | t; action_log ids 1..5; commande_2026 = 2
    exit=0

T4  success with NO -v ON_ERROR_STOP (the file's own \set only): NOTICE mise-en-service OK ..., all demo counts 0, journal 1, reel t; exit=0

T5  twice in one transaction: NOTICE OK, then
    ERROR:  mise-en-service: already done (app.horloge.reel is true, public.commande holds 0 row(s)). ...   exit=3

T6a public.reference removed from the TRUNCATE list ("165d164 <     public.reference,")
    ERROR:  mise-en-service: public.reference still holds 4 row(s) after the purge. ...   exit=3
T6b public.vente removed: ERROR:  cannot truncate a table referenced in a foreign key constraint
    CONTEXT: SQL statement "truncate table ...  (RESTRICT still fires, now from inside $ecriture$)   exit=3
T6c counter delete removed: ERROR:  mise-en-service: unexpected counter(s) left in public._compteur: commande_2026   exit=3

T7  the runner's exact invocation, psql -v ON_ERROR_STOP=1 --single-transaction -f - < (file; select txid_current(); rollback;)
    SET SET DO SELECT 1 DO
    psql:<stdin>:312: NOTICE:  mise-en-service OK: ... next order CMD-2026-001
    DO | meme_transaction 1825 | ROLLBACK
    WARNING:  there is no transaction in progress      (psql's closing COMMIT found the file's rollback: it all ran in psql's one transaction)
    exit=0

T8  the whole file as ONE query message, the way Studio's SQL editor sends it (pg-meta POST /query, wrapped as begin; FILE; rollback;)
    HTTP 400 ERROR: 42601: syntax error at or near "\"  LINE 50: \set ON_ERROR_STOP on
    (the server parses the whole message before running any of it, so nothing ran)
```

Local DB after every run: `commande 5, fournisseur 2, journal 1, ligne 7, mouvement 315, sachet 99, vente 50, acces 126, profil 6, auth.users 6`; `_compteur: batch 142, commande_2026 13, fournisseur 2`; `app.horloge: 2026-09-13, reel f`. Identical to the start of the session.

`bash -n deploy/mise-en-service.sh` -> OK (file unchanged). `grep -c` for the em dash: 0 in the SQL, the runner and this report. The SQL is LF only (0 CR).

### Remaining risks after the fixes

1. The file is now psql-only on purpose. Any other client either fails to parse it (T8) or, if it drops the `\set` line and carries on, writes nothing (T2). The runner is the only supported way to run it, as before.
2. An unwrapped run still executes the read-only guards and creates then drops the temp baseline table. No business row is touched.
3. Output detail: the runner no longer prints the per-statement tags (`TRUNCATE TABLE`, `DELETE 1`, `INSERT 0 1`, `UPDATE 1`); the write block reports as a single `DO`. The counts before and after, the success notice and the step 4 queries are unchanged, so nothing the operator relies on is lost.
4. Not committed: the lane rules forbid commits from this lane (several agents share the checkout). The orchestrator commits `deploy/mise-en-service.sql`, `deploy/mise-en-service.sh` and this report.
