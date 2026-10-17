# J0 stock import procedure

**Done on 2026-10-16** (label list v3, 885 bags, 265,000 g): see "Rehearsals and runs on
record". What follows is kept as the record of how it was run.

This is a **one-time, real-data operation**. Do not run it without Lukasz's explicit go.
The generated SQL inserts every labelled bag into the database and writes one Inventaire
mouvement per variety. Once committed, the only correction is an inverse mouvement row (or
the restore of the backup taken just before the import, Step 4).

The tool is `deploy/stock-j0.py`. It reads Lukasz's label workbook and writes **one SQL
file** that is run twice on the VPS: first as a rehearsal that ends in `ROLLBACK` (nothing is
written, Lukasz approves its listings), then, with `-v executer_j0=1`, as the import. Without
that variable (or with a misspelt one) the file only rehearses: it can never import by
accident.

## The workbook: label list v3 (2026-10-14)

`docs/reference/sources/B2-stock-etiquettes-v3.xlsx`, adapted 2026-10-16 (the v2-3 layout with
"Retour collage" is no longer read).

- **"Étiquettes"**: one row per bag, S-0001 to S-0889. Columns ID, Contenu QR, Produit, Batch,
  Grammage (g), n/N, Box, Emplacement. This is what J0 imports: **every row is a bag stuck at
  its box**.
- **"Par produit"**: one row per product and batch (49 rows, then a Total row and Lukasz's
  notes, which are not read). Premier ID, Dernier ID, Nb étiquettes, À coller Box 1, À coller
  Box 2 are the cross-check; "Ramenés au local, hors liste" is reported, never imported.

Both sheets are read **by header**: a column moved or inserted by hand is still read right; a
header missing or matched twice refuses the file. Every bag is checked against its Par produit
row: the range Premier ID..Dernier ID holds exactly Nb étiquettes IDs, every one of them is in
Étiquettes under the same Produit and Batch, À coller Box 1 + À coller Box 2 = Nb étiquettes,
and the Box column gives exactly those two counts. Each label's Contenu QR must be its ID (the
QR holds the ID alone), its Box 1 or 2, and its Emplacement must name that box. An Étiquettes
row outside every range, or an ID on two rows, is refused.

Nb étiquettes, À coller Box 1 and À coller Box 2 are COUNTIFS formulas over Étiquettes. Edit
Étiquettes, never these cells, and save the file in Excel: a copy saved by a program that does
not recalculate keeps no value for them, and the tool refuses it as "empty".

### Where Box 1 / Box 2 and Emplacement go

Into the existing column `sachet.emplacement` ("Slot inside the rented box", 0006), verbatim:
"Box 1, zone 4, niveau 2", "Box 2, n°20". The box has no column of its own and none is added:
the Emplacement starts with it (checked against the Box column), and an empty Emplacement is
stored as "Box 1" or "Box 2" so the box is never lost. The Stock screen's bag list shows it.
When a bag is scanned Au local, `m_scan_local` replaces it with the variety's local slot and its
Retour puts the box slot back (0734), unchanged. No migration. Listing 1 splits the bags per box
from this column. The picking sheet's slot order still waits for LU-06 (question 6).

### "Ramenés au local, hors liste" (47 bags, 18 products)

Real stock at the local with **no label and no ID**. The stock pipeline v10 says every existing
bag gets a label, box and local (column 19), and that J0 is the sum of the labelled bags
(column 20). J0 therefore cannot count them, and the tool writes nothing for them: the dry run,
the generation and the SQL file's header list them, per product. What happens to them is
Lukasz's call (question 3). The same holds for carton 4438 (Box 2 n°4) and the resins, which
the sheet's notes say have no label (question 4): they are not in Étiquettes at all.

### The products

Nothing has to exist in the CRM first. The stock side keys every variety on `public.reference`
(Réf. CBDOO), and the Stock screen (`v_stock`) lists every reference and every bag's name. The
file upserts one reference per distinct Produit (47 names for 49 rows: Fruity Jack and Lifter USA
are on two rows each) before inserting the bags, and `app.j0_stock` does the same. A product page
(`fiche_produit`) belongs to an order and plays no part in J0; the WooCommerce ID of a reference
(field 74) is needed by the sales export later, not by J0. Listing 4 catches a name that exists
in the CRM under another case.

### "Sacs à part" (optional, still supported)

If Lukasz adds a sheet named "Sacs à part" (or "Sacs a part"), header row
`ID sachet | Type | Poids pesé (g)`, one row per bag, the tool reads it as before:

- a label printed **without a weight** (today Trim CTF Heaven, S-0853 to S-0856): type `reste`,
  the weighed weight. Without it the file is refused, which is the case of v3 as delivered;
- a bag whose real weight differs from its label (a remainder): type `reste`, the weight;
- the leftover small bud or trim of a variety: type `small bud` or `trim`, the weight. At most
  one of each per variety; it becomes a special bag, En stock local, without `plan_id` or
  Emplacement, whatever its Box.

Only IDs of the workbook may appear there, and **every row needs its weighed weight**: an empty
"Poids pesé" is refused, even when the label has a printed weight.

## Questions for Lukasz before J0

1. **Were all 889 labels stuck**, each on its bag at the place its row says? v3 has no "Retour
   collage" any more, so every row of Étiquettes becomes a bag at its box. A label not stuck
   (damaged, bag not found) must be reported by ID before J0: the tool has no way to leave one
   out yet, and a missing bag would be counted as stock.
2. **Trim CTF Heaven, S-0853 to S-0856**: the weighed weight of each bag (in "Sacs à part",
   type reste), its batch if it has one, and the product name to use (the sheet says "produit à
   vérifier").
3. **The 47 bags "Ramenés au local, hors liste"** (18 products, 16,250 g if each is full at its
   row's weight): they cannot be scanned without an ID. Which way?
   a. labelled before J0, IDs from S-0890 up (below S-1401), listed in the workbook at the local:
      J0 imports them as bags En stock local (the tool then needs a "local" value in the Box
      column, a small change);
   b. J0 counts their grams with one Inventaire row per variety, without bags: Théorique is above
      Physique by those grams until they get labels;
   c. J0 without them; afterwards each one is weighed and labelled by the CRM (from S-1401) with
      an Inventaire row of its weight, as column 22 does for opened bags.
   Until one of these runs, the stock of those 18 products is short by these bags.
4. **Carton 4438 (Box 2 n°4) and the resins**: no label, so not in J0. Same choice as question 3.
5. **One variety per name**: Fruity Jack (batches 4479 and 4398) and Lifter USA (500 g bags and
   one 250 g bag, both batch 4475) are on two rows each and become one variety each. Are the
   title-case names exactly the Réf. CBDOO of the CRM and the site? Listing 4 of the rehearsal
   shows any name that differs from a CRM one only by case or spacing.
6. **Emplacement**: is this column the box map (LU-06), so the picking sheet can follow it? And
   "Box 1, zone 4, niveau 4 ou 3" (14 bags): which level? It is stored as typed.
7. **The J0 date and the paper count**: the sheet gives 889 bags and 265,000 g, before the
   Trim CTF Heaven weights.

Lukasz returns the workbook with the answers (a "Sacs à part" sheet at least), saved in Excel.

### Decided by Saad 2026-10-16 in place of Lukasz's answers

The user chose not to wait for Lukasz and took these defaults for the first J0:

1. Labels: all 889 are taken as stuck where their row says. No exclusion list.
2. Trim CTF Heaven (S-0853 to S-0856): **not imported** in this J0. No invented weight goes into
   the append-only ledger. Left out with `--sans "Trim CTF Heaven"` (whole row and its labels,
   printed by the dry run, the generation and the run's own output). Follow-up below.
3. The 47 bags "Ramenés au local, hors liste": left out of J0, as Lukasz's own note says
   ("seconde étape"). Follow-up: the CRM numbers them from S-1401 with an Inventaire row
   (option c).
4. Carton 4438 (Box 2 n°4) and the resins: left out ("à reprendre plus tard"). Follow-up.
5. Fruity Jack and Lifter USA: one product each, both rows, each bag keeping its own batch
   (the tool's behaviour).
6. Emplacement: stored verbatim in `sachet.emplacement`. It is **not** the LU-06 box map, which
   stays deferred. "niveau 4 ou 3" stays as written.
7. J0 date 2026-10-16. Paper count: the workbook's own figures without Trim CTF Heaven,
   `--expect-bags 885 --expect-grams 265000` (265,000 g is the sum of every printed Grammage;
   the 4 Trim CTF Heaven labels have none, so leaving them out changes the bags, not the grams).

**Follow-ups after J0** (each one an Inventaire row with its bags, never an edit of J0):

- Trim CTF Heaven, 4 labelled bags at Box 1, zone 3, niveau 1: weigh each, confirm the product
  name and the batch, then add them.
- The 47 unlabelled bags at the local (18 products, 16,250 g): taken as full bags, file and labels
  ready on 2026-10-16 (section "After J0: the bags Ramenés au local").
- Carton 4438 (Box 2 n°4) and the resins: no label yet; same path once labelled.

### The J0 file of 2026-10-16

Generated on the laptop from the v3 file in `docs/reference/sources/` (sha256 `9fc81c5c...e94a`):

```
python deploy/stock-j0.py --date 2026-10-16 --sans "Trim CTF Heaven" --expect-bags 885 --expect-grams 265000
```

`deploy/stock-j0.sql` (gitignored), sha256
`bf87df4fe657ad3c3fde9d2d85d8ca34b83a45c4aa9757bb511ff24db9da7d8b`: 46 references, 885 bags Au
box with `plan_id 'J0'`, Box 1 362 bags 104,500 g, Box 2 523 bags 160,500 g, 265,000 g. Do not
regenerate it: the timestamp line would change the sha256. The user runs the three commands
below from Git Bash in `E:\Saad\Lumecav` (the session's permission classifier blocks production
access), streaming the file over ssh, so nothing is copied to the VPS:

1. Backup (Step 4's first command):
   `ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 "/opt/lumecav/bin/lumecav-backup.sh && ls -lh /var/backups/lumecav/ | tail -3"`.
   No error, and the newest files carry today's date and time.
2. Rehearsal: `sha256sum deploy/stock-j0.sql` (must be `bf87df4f...`), then
   `ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 "docker exec -i supabase-db psql -U postgres -P pager=off" < deploy/stock-j0.sql > deploy/stock-j0-repetition.out 2>&1`.
   The output must hold no `ERROR`, the two "Left out" / "Not imported" lines, listing 1 with
   exactly `Au box | Box 1 | 362 | 104500` and `Au box | Box 2 | 523 | 160500`, listings 2, 3 and
   4 at `(0 rows)`, then `ROLLBACK` and "Rehearsal only". Anything else: stop.
3. Import, once, only if 2 matched:
   `ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 "docker exec -i supabase-db psql -U postgres -P pager=off -v executer_j0=1" < deploy/stock-j0.sql > deploy/stock-j0-import.out 2>&1`.
   The same listings, then `lignes_j0` = 46 (one Inventaire row per reference), `COMMIT` and
   "J0 imported and committed". An `ERROR` means the whole transaction rolled back and nothing
   was written.

Then Step 5: scanning S-0001 answers Harlequin, Box 1, zone 4, niveau 2.

## Pre-flight checklist

- [ ] The returned workbook is copied, unchanged, next to v3:
      `docs/reference/sources/B2-stock-etiquettes-v4.xlsx` (next free version number), and its
      checksum is added to `docs/reference/sources/README.md`.
- [ ] Questions 1 to 7 are answered; the tool refuses the file while a weight is missing.
- [ ] The J0 date is chosen.
- [ ] The P0-2 test-data cleanup ran on the VPS and is recorded in `HANDOFF.md` (no supplier
      named test, no test line or bag left): otherwise test bags would become opening stock.
- [ ] 0738 (the S-1401 counter) and 0739 (the box plan reading `plan_id`) are deployed.
- [ ] The dry-run totals match Lukasz's paper count (Step 1).
- [ ] The rehearsal's listings 2, 3 and 4 are approved by Lukasz, line by line (Step 3).
- [ ] A fresh backup was taken on the VPS right before the import (Step 4, first command).
- [ ] Lukasz gave the go for the import itself.

## Step 1: dry run (laptop)

```
python deploy/stock-j0.py docs/reference/sources/B2-stock-etiquettes-v4.xlsx --date 2026-10-20 --dry-run
```

It prints the workbook's sha256, a warning per product name on two rows, one line per row
(bags at Box 1 and at Box 2, grams, special bags, the bags at the local without a label), the
"Not imported, no label" total, then the totals and the exact `--expect-bags` /
`--expect-grams` to pass at Step 2. Check the totals with Lukasz against his paper count before
going on.

If the workbook is refused, the tool lists every problem and ends with their count. v3 as
delivered gives 4 problems: the Trim CTF Heaven bags without weight (question 2).

## Step 2: generate the SQL (laptop), the one checked command

```
python deploy/stock-j0.py docs/reference/sources/B2-stock-etiquettes-v4.xlsx --date 2026-10-20 \
    --expect-bags <N> --expect-grams <G>
```

(`<N>` and `<G>` are the numbers the dry run printed and Lukasz confirmed; 2026-10-20 stands
for the J0 date he chose, in every command of this page). It refuses (exit 3) when the workbook
gives other totals, otherwise writes `deploy/stock-j0.sql` (gitignored: real stock data) and
prints its sha256. Optional: `--taux deploy/taux.csv` (semicolon-separated, `Produit;Taux`) sets
`taux_recommande` per product in the same transaction; an unknown product name is refused.

## Step 3 (mandatory): backup, copy, rehearsal, Lukasz's approval

```
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 '/opt/lumecav/bin/lumecav-backup.sh && ls -lh /var/backups/lumecav/ | tail -3'
scp -i ~/.ssh/lumecav_vps deploy/stock-j0.sql root@72.62.233.218:/tmp/stock-j0.sql
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 'sha256sum /tmp/stock-j0.sql'
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 'docker exec -i supabase-db psql -U postgres -P pager=off < /tmp/stock-j0.sql'
```

The sha256 must be the one Step 2 printed. The rehearsal refuses if J0 already ran or if any
of its label IDs exists already; otherwise it inserts everything inside the transaction and
prints four numbered listings, then rolls back:

1. the bags of this import, per place (Au box and the box from the Emplacement, En stock local
   for special bags): they must equal the dry run's totals;
2. the bags **already in the CRM** that J0 counts too, per Réf. CBDOO, batch and place: every
   bag with a Réf. CBDOO that is not Vide (a special bag only when labelled on the J0 date),
   the rule of `app.j0_stock`. On a clean VPS this is the bags the CRM printed for real lines
   since the ledger went live; a test bag here means the P0-2 cleanup is not done;
3. one row per validated line J0 counts **on top of the bags**: order, reception, Réf.
   CBDOO, batch, kg and grams. It is `app.lignes_sans_sac()`, the rule `app.j0_stock` reads.
   `reception_ecrite` true means the line already has its Réception row (validated after the
   ledger went live) and J0 only keeps it; false means J0 writes a Réception row for it, tied
   to the line;
4. the names of this import that differ **only by case or spacing** from a Réf. CBDOO the CRM
   already holds (a reference or a line), for example "Harlequin" against "HARLEQUIN". It must
   be empty: otherwise one variety would be split in two. Fix the workbook's name (or the
   CRM's), then Steps 1 to 3 again.

J0's opening stock is listing 1 plus listing 2 plus listing 3, nothing else (checked locally:
after `app.j0_stock` the ledger equals those bags and lines for every variety).

It ends with "Rehearsal only: everything was rolled back." Lukasz approves listings 2, 3 and 4,
line by line:

- a line whose goods were labelled and stuck must not be in listing 3. If it is, the label
  sheet's batch or product name differs from the line's (a line counts as bagged when a bag has
  the same batch and Réf. CBDOO, trimmed, any case): fix the sheet (or the line), then Steps 1
  to 3 again;
- a line in listing 3 must really be unlabelled goods (received, not yet bagged);
- a bag in listing 2 must be real stock, on the shelf today (not a test bag, not a bag
  already sold or emptied without its scan).

If listings 2, 3 and 4 are empty, J0 counts this import's bags only.

## Step 4: the import, once

With Lukasz's approval of the listings and his go. A fresh backup first: the rehearsal's may
be hours or days old, and a restore must not lose what happened since:

```
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 '/opt/lumecav/bin/lumecav-backup.sh && ls -lh /var/backups/lumecav/ | tail -3'
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 'sha256sum /tmp/stock-j0.sql'
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 'docker exec -i supabase-db psql -U postgres -P pager=off -v executer_j0=1 < /tmp/stock-j0.sql'
```

Same file (same sha256 as Step 2), same guards. It prints the same four listings, taken
inside the import's own transaction, then `lignes_j0` (the number of Inventaire and Réception
rows `app.j0_stock` wrote), and commits. Any error rolls the whole transaction back (the file
sets `ON_ERROR_STOP`): nothing is half written. Then `rm /tmp/stock-j0.sql` on the VPS.

**Compare listings 2 to 4 of the import with the approved rehearsal**, row by row. They are
what J0 counted. If a row differs (a line validated or a bag printed in between), tell Lukasz
at once: either he accepts it, or the backup taken just above is restored
(`deploy/backup/restore.md`) before anyone scans or sells, and Steps 3 and 4 run again.

## Step 5: verify

In the CRM:

- every variety of "Par produit" is on the Stock screen, with the J0 date in Inventaire;
- Théorique = Physique + validated lines without bags yet + special formes (small bud, trim);
  on J0 day with every bag counted, Théorique equals Physique for normal varieties;
- the variety's bag list shows each bag's Emplacement (Box 1 or Box 2 and the slot);
- Stock, Plan tab: "à déposer" does not list the J0 bags (they carry `plan_id` 'J0');
- Scan: scanning a stuck label (for example S-0001, Harlequin, Box 1) answers for that bag, not
  "Étiquette inconnue".

If a variety shows 0, check its Par produit row and that its labels are inside Premier
ID..Dernier ID. A wrong count is corrected with an Inventaire row (Stock screen), never by
editing bags or the ledger. A wrong import as a whole is undone by restoring the Step 4 backup
(`deploy/backup/restore.md`), before anyone scans or sells.

## Guards

Inside the file, before anything is written, the transaction aborts when:

- J0 was already written (a `mouvement` row whose reference starts with `J0 `): "J0 import
  refused: J0 was already written";
- any of its label IDs exists already, as an id or a qr: "J0 import refused: N of its label IDs
  already exist (first: S-xxxx). Either J0 already ran, or the CRM numbered bags in the J0 range
  (check public._compteur 'sachet')";
- a label ID reaches the CRM floor S-1401 (checked by the tool first, then again in SQL).
  `--crm-floor N` follows the counter if it is ever moved on the VPS.

`app.j0_stock` also refuses a second run by itself, and takes its lock before checking.

## Checking the tool

`python deploy/stock-j0.py --selftest` builds small v3 workbooks and must print
`SELFTEST PASSED`. It covers: all-or-nothing, the Total row ending Par produit, label and
product mismatch, Sacs à part (reste, small bud, trim, duplicates, an empty weight refused on
any label, an ID outside the workbook), missing weights, `--taux`, the file's shape (rollback by
default, commit and `app.j0_stock` only in the import branch, the four listings printed by both
runs), `plan_id 'J0'` and the Emplacement on box bags only, the S-1401 floor, the two-row
warning, columns read by header (moved, missing, doubled) and text numbers, `--expect-*`, a
Grammage of 0 or less, overlapping ranges, line breaks in names and batches, and the v3
cross-checks (Box counts, Box 1 + Box 2 = Nb étiquettes, range size, Box 1 or 2, Emplacement at
its box, Contenu QR, a label outside every range, an ID on two rows, batch per row, an empty
Emplacement kept as its box, the bags at the local reported and never inserted), a product
named Total, and `--sans` (the row and its labels left out, an unknown name refused, the notice
in the dry run, the SQL header and the run's output), and `--ramenes-local` (numbering from
S-1401 in row order with n/N per row, a first number below S-1401 and a row without Grammage
refused, the guards, the bag shape, one Inventaire row per variety as J0 writes them, the counter
on the last ID, the Journal row, COMMIT only with `executer_local`). Each check was mutated once
to prove its test goes red.

Local rehearsal, before the VPS: with the local stack up (`supabase start`), generate the SQL
from a copy of the workbook (placeholder weights are fine) and run
`docker exec -i supabase_db_Lumecav psql -U postgres -P pager=off < deploy/stock-j0.sql`. It
must print the four listings and end with "Rehearsal only". Not run for v3: on 2026-10-16
Docker could not start (CPU virtualization off, see `docs/changelog.md`).

## After J0: the bags "Ramenés au local" (S-1401 to S-1447)

**Done on 2026-10-17** (see "Rehearsals and runs on record"). **Decided by Saad 2026-10-16.** After J0 the CRM sees the local as empty, so every variety is
"À ramener" (`v_stock.a_ramener`: `nb_local <= 1 and nb_box > 0`, 0739) and Lukasz's Monday job
`app.job_a_ramener` would list them all. The 47 bags "Ramenés au local, hors liste" go in as:

- one bag each, **full**, at its Par produit row's Grammage, Produit and Batch, En stock local,
  shaped like a bag at the local (`l_sac_entame`, 0726: the variety's local `emplacement`, no
  `plan_id`; `n` and `total` null as for the J0 bags);
- numbered by the CRM's own counter, **S-1401 to S-1447**, in Par produit row order then one ID
  per bag; the counter `public._compteur` row `sachet` goes from 1400 to 1447, so the next label
  print gives S-1448;
- one **Inventaire** row per variety for its grams, written through `app.ecrire_mouvement` the
  way `app.j0_stock` writes its rows: date 2026-10-16, reference "J0 16/10/2026", author Lukasz,
  forme from the name, comment "stock de départ, sachets ramenés au local étiquetés après J0 :
  S-xxxx à S-yyyy". `app.j0_stock` is not run again. `l_sac_entame` (column 22) is not used: it
  needs a signed-in Stock user, writes one row per bag as "sachets entamés" and ends the J0
  start of the variety, which fits an opened bag, not full bags J0 missed;
- a Journal row "J0 : sachets ramenés au local". No schema change.

Labels: `python docs/etiquettes/generer.py --ramenes` builds
`docs/etiquettes/etiquettes-zebra-ramenes-s-1401-a-s-1447.pdf` (not committed, like the other v3
PDFs): the same 98 x 150 mm Zebra layout, 47 labels, each QR read back by ZXing and Aruco and equal
to its ID. n/N is the bag's place among its product row's local bags (White Widow 1/4 to 4/4).
The list comes from `sachets_ramenes` in `stock-j0.py`, so labels and SQL cannot disagree. Stick
each label on a full bag of its product at the local.

The file: `python deploy/stock-j0.py --ramenes-local --date 2026-10-16 --expect-bags 47
--expect-grams 16250` writes `deploy/stock-j0-local.sql` (gitignored), sha256
`b7ba9e3f23f6b71a413be6881c949047c0045ee6dd37521f6aeb8a1ce8c9a2d4`. Its own switch is
`-v executer_local=1`; without it (or with `executer_j0`) it only rehearses. Guards, before any
write: the counter is exactly 1400 (row-locked, so no label print slips in), J0 is written, none of
S-1401 to S-1447 exists, every name is an existing Réf. CBDOO, and none differs from one only by
case or spacing.

Expected output, if nothing moved since J0 (the counter guard proves no bag was printed):

- 0, before: `compteur_avant` 1400, `a_ramener_avant` 46 (every J0 variety);
- 1: 18 rows, from White Widow (4 bags, 1,000 g, S-1401 to S-1404) to Trim USA (3 bags,
  1,500 g, S-1445 to S-1447), all En stock local;
- 2: 47 bags, 16,250 g; `lignes_inventaire` 18;
- 3: 18 Inventaire rows, reference "J0 16/10/2026", author Lukasz;
- 4, after: `compteur_apres` 1447, `a_ramener_apres` 31 (the 15 varieties with 2 bags or more at
  the local leave the list; Strawberry, Gorilla Glue and Green Bomb, with one, stay);
- then ROLLBACK and "Rehearsal only" (rehearsal), or COMMIT and "Bags added and committed" (run).

Fewer than 46 before means bags were scanned to the local since J0: the bags are still right,
only the "after" count moves with it. Any `ERROR`: nothing was written.

## Rehearsals and runs on record

**2026-10-17, VPS, the 47 local bags, IMPORTED.** Run by the user from a Windows cmd window, the
three commands of "After J0: the bags Ramenés au local", file `deploy/stock-j0-local.sql` sha256
`b7ba9e3f23f6b71a413be6881c949047c0045ee6dd37521f6aeb8a1ce8c9a2d4`. Outputs kept on the laptop,
gitignored: `deploy/stock-j0-local-backup.out`, `stock-j0-local-repetition.out`,
`stock-j0-local-import.out`.

- Backup: "backup 2026-10-17: base ok, stockage ok".
- Rehearsal: no error; before, counter 1400 and 46 varieties À ramener; 18 varieties, 47 bags
  En stock local S-1401 to S-1447, 16,250 g; 18 Inventaire rows "J0 16/10/2026", author Lukasz,
  formes right (small bud, trim); after, counter 1447 and 31 À ramener; ROLLBACK.
- Import (`-v executer_local=1`): the same listings, then COMMIT, "Bags added and committed".
  The Inventaire rows are N° 65 to 82, not 47 to 64 as in the rehearsal: a PostgreSQL sequence
  does not give back the numbers a rolled-back transaction used, so the rehearsal's 18 numbers are
  a harmless gap in the N° mouvement (nothing reads them as contiguous; `dernier_oui_seq` only
  compares them).

The next bag the CRM prints is S-1448. The 47 labels are
`docs/etiquettes/etiquettes-zebra-ramenes-s-1401-a-s-1447.pdf`: print them and stick each on a
full bag of its product at the local.

**2026-10-16, VPS, v3, IMPORTED.** Run by the user from Git Bash around 16:25 (UTC+1), the
three commands of "The J0 file of 2026-10-16", file `deploy/stock-j0.sql` sha256
`bf87df4fe657ad3c3fde9d2d85d8ca34b83a45c4aa9757bb511ff24db9da7d8b`. Outputs kept on the laptop,
gitignored: `deploy/stock-j0-backup.out`, `deploy/stock-j0-repetition.out`,
`deploy/stock-j0-import.out`.

- Backup: "backup 2026-10-16: base ok, stockage ok".
- Final rehearsal: no error; the "Left out" (Trim CTF Heaven) and "Not imported" (47 bags)
  lines; listing 1 Au box, Box 1 362 bags 104,500 g, Box 2 523 bags 160,500 g; listings 2, 3
  and 4 empty; ROLLBACK.
- Import (`-v executer_j0=1`): no error; 885 bags and 46 references inserted; the same four
  listings; `lignes_j0` = 46 (one Inventaire row per reference, "J0 16/10/2026"); COMMIT; "J0
  imported and committed".

J0 is written: a second run is refused by the file's guard and by `app.j0_stock` itself. Every
later correction or addition is an Inventaire row (Stock screen), never an edit of J0. Open
follow-ups: see "Decided by Saad 2026-10-16".

**2026-10-16, VPS, v3, rolled back.** Run by the user (the session's permission classifier
blocks production access), streamed over ssh into
`docker exec -i supabase-db psql -U postgres -P pager=off`, no file left on the VPS.

- File `repetition-vps.sql`, sha256
  `4f00029b7167e8ee7754f49919eaa67303ea7af4a1a60793dbe349755381acfa`: the tool's output for a
  scratch copy of v3 (`--date 2026-10-16`, sha256
  `a277bf6fff1b6feaa2ee47f3e30ab0752edf4ec178566d4ddb1d7b4ee36f0435`) with a read-only state
  query in front and its import branch pinned to `\if false`. Trim CTF Heaven carried
  **placeholder** weights (480, 495, 510, 470 g, 1,955 g in all).
- State before: 0 sachets, 0 references, 0 mouvements, 0 J0 rows, counter `sachet` at 1400
  (the first CRM bag will be S-1401).
- 47 references and 889 bags inserted, no error. Listing 1: Au box, Box 1 366 bags 106,455 g;
  Box 2 523 bags 160,500 g (266,955 g, as the dry run). Listings 2, 3 and 4: empty. Then
  `ROLLBACK`.

So on today's VPS J0 would count the 889 labelled bags and nothing else. The real run needs
Lukasz's answers, a regenerated file **without placeholders** (and its own Step 3 rehearsal, since
the VPS may change in between), then Step 4. Nothing was imported.
