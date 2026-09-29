# J0 stock import procedure

This is a **one-time, real-data operation**. Do not run it without Lukasz's explicit go.
The generated SQL inserts every stuck bag into the database and writes one Inventaire
mouvement per variety. Once committed, the only correction is an inverse mouvement row (or
the restore of the backup taken just before the import, Step 4).

The tool is `deploy/stock-j0.py`. It reads the label workbook and writes **one SQL file**
that is run twice on the VPS: first as a rehearsal that ends in `ROLLBACK` (nothing is
written, Lukasz approves its listing), then, with `-v executer_j0=1`, as the import. Without
that variable (or with a misspelt one) the file only rehearses: it can never import by
accident.

## What changed in wave 14

- Bags put **at the box** carry `plan_id = 'J0'`: they are already in place, so the first box
  plan (Stock, Plan tab, `l_plan_box`, 0739) does not list about a thousand bags as "à déposer".
  Local and special bags need nothing.
- Label IDs from **S-1401** up are refused: that range belongs to the bags the CRM numbers
  itself (0738, counter `public._compteur` row `sachet`, first number S-1401). The workbook
  stops at S-1393. `--crm-floor N` follows the counter if it is ever moved on the VPS.
- A product name on **two rows** is warned about in the dry run and at generation, with both
  ID ranges (today: SMALL BUD OG, rows 7 and 25). Both rows become one variety.
- `--expect-bags N` and `--expect-grams G` refuse to write the file unless the workbook gives
  exactly Lukasz's paper count.
- The column headers are checked, so a column inserted or moved by hand is refused instead of
  being read as the wrong number. Numbers typed as text ("12") are read; anything else
  ("douze") is reported with its row.
- The dry run compares "Collées au box" with "Comptage Karol (box)" and lists the rows that
  differ.
- The generated file carries the workbook's name and sha256, and the tool prints the file's own
  sha256 so the copy on the VPS can be checked.
- The rehearsal is built into the file (`\if` in psql): no more `sed` on the VPS.
- Both runs print the same three listings (this import's bags per place, the bags already in
  the CRM that J0 counts too, the validated lines J0 counts without bags), so the import's
  output records exactly what J0 counted.
- Refused as well (review fixes): a "Sacs à part" row with an empty "Poids pesé", even on a
  label with a printed weight (the printed weight is never used for a bag listed there); a
  printed "Grammage" of 0 or less; two rows whose Premier ID..Dernier ID ranges overlap (a
  label counted twice); a line break (Alt+Enter) in a product name or a batch.

## What Lukasz fills

In the workbook he returns (a copy of `etiquettes_liste_v2-3.xlsx`, any file name):

1. **"Retour collage", every product row (rows 2 to 80, 79 rows):**
   - "Collées au box" (column I): labels stuck on bags at the box, **in ID order from Premier
     ID**;
   - "Collées au local" (column J): labels stuck on bags at the local, **continuing** where the
     box ended.
   Zero is a valid value; an **empty cell is refused**. Do not insert, move or rename columns.
2. **A "Sacs à part" sheet** (that exact name, or "Sacs a part"), header row
   `ID sachet | Type | Poids pesé (g)`, one row per bag:
   - every stuck label **without a printed weight** (20 labels: FLEURS FRAGMENTEES S-1259 to
     S-1263, TRIM S-1334 to S-1338, TRIM FERMIER S-1339 to S-1343, TRIM SOLEIL S-1349 to
     S-1353): type `reste`, the weighed weight. They are ordinary bags of those products;
   - a bag whose real weight differs from its label (a remainder): type `reste`, the weight;
   - the leftover small bud or trim of a variety: type `small bud` or `trim`, the weight. At
     most one of each per variety; it becomes a special bag, En stock local.
   Only stuck labels may appear there, and **every row needs its weighed weight**: an empty
   "Poids pesé" is refused, even when the label has a printed weight.
3. **Labels stuck in ID order, none skipped.** The tool derives each bag's ID from the counts
   (Premier ID + n). A label damaged or skipped while sticking breaks that: report its ID
   before generating, the tool cannot express a gap.

Decisions to give with it: the J0 date; whether SMALL BUD OG "non en vente" (row 25, S-1008 to
S-1027) and HARLEQUIN POP "non en vente" (row 23) count as stock (to leave a row out, write 0
and 0 on it); that the product names are the Réf. CBDOO used in the CRM and on the site
(for example "WeNeed | TARMAC"); the paper count of bags (and of grams if he has one).

## Pre-flight checklist

- [ ] The returned workbook is copied, unchanged, next to v2-3:
      `docs/reference/sources/etiquettes_liste_v2-4.xlsx` (next free version number), and its
      checksum is added to `docs/reference/sources/README.md`.
- [ ] Every "Retour collage" row is filled (the tool refuses otherwise).
- [ ] "Sacs à part" lists the 20 labels without weight that were stuck, if any.
- [ ] The J0 date is chosen.
- [ ] The P0-2 test-data cleanup ran on the VPS and is recorded in `HANDOFF.md` (no supplier
      named test, no test line or bag left): otherwise test bags would become opening stock.
- [ ] 0738 (the S-1401 counter) and 0739 (the box plan reading `plan_id`) are deployed.
- [ ] The dry-run totals match Lukasz's paper count (Step 1).
- [ ] The rehearsal's listings 2 and 3 are approved by Lukasz, line by line (Step 3).
- [ ] A fresh backup was taken on the VPS right before the import (Step 4, first command).
- [ ] Lukasz gave the go for the import itself.

## Step 1: dry run (laptop)

```
python deploy/stock-j0.py docs/reference/sources/etiquettes_liste_v2-4.xlsx --date 2026-10-06 --dry-run
```

It prints the workbook's sha256, a warning per product name on two rows, one line per row
(bags and grams at the box and at the local, skipped labels, special bags), the rows where
"Collées au box" differs from Karol's box count, then the totals and the exact
`--expect-bags` / `--expect-grams` to pass at Step 2. Check the totals with Lukasz against his
paper count before going on.

If the workbook is refused, the tool lists every problem and ends with a count, for example
"79 problem(s), of which 79 product row(s) without Collees counts" (the v2-3 sheet today).

## Step 2: generate the SQL (laptop), the one checked command

```
python deploy/stock-j0.py docs/reference/sources/etiquettes_liste_v2-4.xlsx --date 2026-10-06 \
    --expect-bags <N> --expect-grams <G>
```

(`<N>` and `<G>` are the numbers the dry run printed and Lukasz confirmed; 2026-10-06 stands
for the J0 date he chose, in every command of this page). It refuses (exit 3) when
the workbook gives other totals, otherwise writes `deploy/stock-j0.sql` (gitignored: real
stock data) and prints its sha256. Optional: `--taux deploy/taux.csv` (semicolon-separated,
`Produit;Taux`) sets `taux_recommande` per product in the same transaction; an unknown product
name is refused.

## Step 3 (mandatory): backup, copy, rehearsal, Lukasz's approval

```
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 '/opt/lumecav/bin/lumecav-backup.sh && ls -lh /var/backups/lumecav/ | tail -3'
scp -i ~/.ssh/lumecav_vps deploy/stock-j0.sql root@72.62.233.218:/tmp/stock-j0.sql
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 'sha256sum /tmp/stock-j0.sql'
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 'docker exec -i supabase-db psql -U postgres -P pager=off < /tmp/stock-j0.sql'
```

The sha256 must be the one Step 2 printed. The rehearsal refuses if J0 already ran or if any
of its label IDs exists already; otherwise it inserts everything inside the transaction and
prints three numbered listings, then rolls back:

1. the bags of this import, per place (Au box, En stock local, special): they must equal the
   dry run's totals;
2. the bags **already in the CRM** that J0 counts too, per Réf. CBDOO, batch and place: every
   bag with a Réf. CBDOO that is not Vide (a special bag only when labelled on the J0 date),
   the rule of `app.j0_stock`. On a clean VPS this is the bags the CRM printed for real lines
   since the ledger went live; a test bag here means the P0-2 cleanup is not done;
3. one row per validated line J0 counts **on top of the bags**: order, reception, Réf.
   CBDOO, batch, kg and grams. It is `app.lignes_sans_sac()`, the rule `app.j0_stock` reads.
   `reception_ecrite` true means the line already has its Réception row (validated after the
   ledger went live) and J0 only keeps it; false means J0 writes a Réception row for it, tied
   to the line.

J0's opening stock is listing 1 plus listing 2 plus listing 3, nothing else (checked locally:
after `app.j0_stock` the ledger equals those bags and lines for every variety).

It ends with "Rehearsal only: everything was rolled back." Lukasz approves listings 2 and 3,
line by line:

- a line whose goods were labelled and stuck must not be in the list. If it is, the label
  sheet's batch or product name differs from the line's (a line counts as bagged when a bag has
  the same batch and Réf. CBDOO, trimmed, any case): fix the sheet (or the line), then Steps 1
  to 3 again;
- a line in the list must really be unlabelled goods (received, not yet bagged);
- a bag in listing 2 must be real stock, on the shelf today (not a test bag, not a bag
  already sold or emptied without its scan).

If listings 2 and 3 are empty, J0 counts this import's bags only.

## Step 4: the import, once

With Lukasz's approval of the listings and his go. A fresh backup first: the rehearsal's may
be hours or days old, and a restore must not lose what happened since:

```
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 '/opt/lumecav/bin/lumecav-backup.sh && ls -lh /var/backups/lumecav/ | tail -3'
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 'sha256sum /tmp/stock-j0.sql'
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 'docker exec -i supabase-db psql -U postgres -P pager=off -v executer_j0=1 < /tmp/stock-j0.sql'
```

Same file (same sha256 as Step 2), same guards. It prints the same three listings, taken
inside the import's own transaction, then `lignes_j0` (the number of Inventaire and Réception
rows `app.j0_stock` wrote), and commits. Any error rolls the whole transaction back (the file
sets `ON_ERROR_STOP`): nothing is half written. Then `rm /tmp/stock-j0.sql` on the VPS.

**Compare listings 2 and 3 of the import with the approved rehearsal**, row by row. They are
what J0 counted. If a row differs (a line validated or a bag printed in between), tell Lukasz
at once: either he accepts it, or the backup taken just above is restored
(`deploy/backup/restore.md`) before anyone scans or sells, and Steps 3 and 4 run again.

## Step 5: verify

In the CRM:

- every variety of "Retour collage" is on the Stock screen, with the J0 date in Inventaire;
- Théorique = Physique + validated lines without bags yet + special formes (small bud, trim);
  on J0 day with every bag counted, Théorique equals Physique for normal varieties;
- Stock, Plan tab: "à déposer" does not list the J0 bags (they carry `plan_id` 'J0');
- Scan: scanning a stuck label (for example the first box label of a product) answers for that
  bag, not "Étiquette inconnue".

If a variety shows 0, check that its "Retour collage" row had Collées filled and that its
labels were inside Premier ID..Dernier ID. A wrong count is corrected with an Inventaire row
(Stock screen), never by editing bags or the ledger. A wrong import as a whole is undone by
restoring the Step 4 backup (`deploy/backup/restore.md`), before anyone scans or sells.

## Guards

Inside the file, before anything is written, the transaction aborts when:

- J0 was already written (a `mouvement` row whose reference starts with `J0 `): "J0 import
  refused: J0 was already written";
- any of its label IDs exists already, as an id or a qr: "J0 import refused: N of its label IDs
  already exist (first: S-xxxx). Either J0 already ran, or the CRM numbered bags in the J0 range
  (check public._compteur 'sachet')";
- a label ID reaches the CRM floor (checked by the tool first, then again in SQL).

`app.j0_stock` also refuses a second run by itself, and takes its lock before checking.

## Checking the tool

`python deploy/stock-j0.py --selftest` builds small workbooks and must print
`SELFTEST PASSED`. It covers: all-or-nothing, label and product mismatch, Sacs à part (reste,
small bud, trim, duplicates, an empty weight refused on any label), missing weights,
`--taux`, the file's shape (rollback by default, commit and `app.j0_stock` only in the import
branch, the three listings printed by both runs), `plan_id 'J0'` on box bags only, the S-1401
floor, the two-row warning, moved columns and text numbers, `--expect-*`, a Grammage of 0 or
less, overlapping ranges, and line breaks in names and batches.
