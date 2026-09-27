# J0 stock import procedure

This is a **one-time, real-data operation**. Do not run it without Lukasz's explicit go.
The generated SQL inserts every stuck bag into the database and writes one Inventaire
mouvement per variety. Once committed, the only correction is an inverse mouvement row.

## Prerequisites

Lukasz fills **every** product row in the "Retour collage" sheet of
`etiquettes_liste_v2-3.xlsx` before the tool will accept the file. J0 is all-or-nothing:
`app.j0_stock` refuses a second call, so a partial run cannot be completed later.

Required columns per product row:
- "Collees au box": number of labels stuck at the box, in ID order from Premier ID.
- "Collees au local": number of labels stuck at the local, continuing from where box ended.
  Zero is a valid value; an empty cell causes the tool to refuse.

Optional sheet "Sacs a part" (exactly: "Sacs a part" or "Sacs à part") for separately
weighed bags (small bud, trim, or bag remainders). Columns:
- "ID sachet": the label ID (e.g. S-0042), must be a stuck label in a product's range.
- "Type": one of `small bud`, `trim`, `reste`.
- "Poids pese (g)": the weighed weight in grams (integer).

Rules for "Sacs a part":
- `reste` entries use the weighed weight instead of the printed Grammage (normal bag).
- `small bud` and `trim` entries create a special bag (`sachet.special = 'smallbud'` or
  `'trim'`, `lieu = 'En stock local'`) whose weight comes from this sheet, not Etiquettes.
- At most one `small bud` and one `trim` bag per variety.
- Labels with no Grammage in Etiquettes (20 labels: FLEURS FRAGMENTEES, TRIM, TRIM FERMIER,
  TRIM SOLEIL) must appear in "Sacs a part" or the tool refuses.

## Step 1: dry run

```
python deploy/stock-j0.py --date 2026-10-06 --dry-run
```

This prints: per-product bag counts (box, local, skipped), grams per product, total grams,
any special bags, and a warning for product names that differ only by case or spacing.
Check the totals with Lukasz against his paper count before proceeding.

## Step 2: generate the SQL

Once the dry-run totals match:

```
python deploy/stock-j0.py --date 2026-10-06
```

This writes `deploy/stock-j0.sql`. The file is gitignored (it contains real stock data).

To also set `taux_recommande` (recommended rate) on each product, pass a semicolon-separated
CSV file with columns `Produit;Taux`:

```
python deploy/stock-j0.py --date 2026-10-06 --taux deploy/taux.csv
```

Unknown product names in the CSV cause the tool to refuse. The UPDATE statements run inside
the same transaction, after `app.j0_stock`.

## Step 3 (mandatory): list the lines J0 will count without bags, get Lukasz's approval

`app.j0_stock` adds to the J0 stock every validated line (Prêt à produire, weighed, with its
Réf. CBDOO) that has no bag. After the import a line counts as bagged when a non-special bag
carries its `ligne_id`, or carries no `ligne_id` and the same batch and Réf. CBDOO (trimmed,
case-insensitive): the import copies the batch of the label sheet and never sets `ligne_id`.
A line whose imported bags carry another batch or another product name would be counted a
second time. The rule is the read-only function `app.lignes_sans_sac()`, the one
`app.j0_stock` reads, so the listing below is exactly what J0 will add.

Rehearse the import on the VPS inside a transaction that is rolled back: the generated file
without its `app.j0_stock` call, the `commit;` replaced by the listing and a `rollback;`.
Nothing is written.

```
scp deploy/stock-j0.sql root@<vps>:/tmp/stock-j0.sql
ssh root@<vps>
sed -e '/^select app\.j0_stock(/d' \
    -e 's/^commit;$/select cmd_id as commande, reception_id as reception, ref_cbdoo, batch, quantite_recue_kg as kg, grammes, reception_ecrite from app.lignes_sans_sac(); rollback;/' \
    /tmp/stock-j0.sql \
  | docker exec -i supabase-db psql -U postgres -v ON_ERROR_STOP=1 -P pager=off
```

The last result is one row per line J0 will count on top of the bags: order, reception,
Réf. CBDOO, batch, kg (and grams). `reception_ecrite` true means the line already has its
Réception row (validated after the ledger went live) and J0 only keeps it; false means J0
writes a Réception row for it, tied to the line. Lukasz approves this list, line by line,
before Step 4:

- a line whose goods were labelled and stuck must not be in the list. If it is, the label
  sheet's batch or product name differs from the line's: fix the sheet (or the line), then
  generate and rehearse again;
- a line in the list must really be unlabelled goods (received, not yet bagged).

If the list is empty, J0 counts the bags only.

## Step 4: run

On the VPS, with the file copied at Step 3 and Lukasz's approval of the listing:

```
docker exec -i supabase-db psql -U postgres -v ON_ERROR_STOP=1 < /tmp/stock-j0.sql
```

The container name on the VPS is `supabase-db` (from `remote-install.sh`).

The SQL runs in a single transaction. If anything fails (including the guard that detects
a second run), the whole transaction is rolled back and nothing is written.

## Step 5: verify

After a successful run, open the Stock screen in the CRM and confirm:

- Every variety listed in "Retour collage" appears on the Stock screen.
- The Inventaire column shows the J0 date for every variety.
- Theorique = Physique + validated lines without bags yet + special formes (small bud,
  trim). On J0 day with all bags counted, Theorique equals Physique for normal varieties.

If a variety shows 0, check that its "Retour collage" row had Collees filled and that
its labels were not outside the Premier ID..Dernier ID range.

## Guard against double runs

The SQL checks that none of the sachet IDs it is about to insert already exist. If any
are found, the transaction aborts with: "J0 import already applied: N sachet(s) found."
This makes the operation safe to copy to the VPS even before you are ready to run it.

`app.j0_stock` also refuses if any `mouvement` row whose reference starts with `J0 ` already
exists (Inventaire or Réception), and it takes its lock before checking.
