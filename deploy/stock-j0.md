# J0 stock import procedure

This is a **one-time, real-data operation**. Do not run it without Lukasz's explicit go.
The generated SQL inserts every stuck bag into the database and writes one Inventaire
mouvement per variety. Once committed, the only correction is an inverse mouvement row.

## Prerequisites

Lukasz fills the "Retour collage" sheet in `etiquettes_liste_v2-3.xlsx`:
- "Collees au box": number of labels stuck at the box, in ID order from Premier ID.
- "Collees au local": number of labels stuck at the local, continuing from where box ended.
- Every product row must be filled before the tool will run (or use `--produits` to
  restrict to the products that are ready).

## Step 1: dry run

```
python deploy/stock-j0.py --date 2026-10-06 --dry-run
```

This prints: per-product bag counts (box, local, skipped), grams per product, total grams.
Check the totals with Lukasz against his paper count before proceeding.

To restrict to specific products (if only some rows in "Retour collage" are filled):

```
python deploy/stock-j0.py --date 2026-10-06 --dry-run --produits "HARLEQUIN,WHITE WIDOW V3"
```

## Step 2: generate the SQL

Once the dry-run totals match:

```
python deploy/stock-j0.py --date 2026-10-06
```

This writes `deploy/stock-j0.sql`. The file is gitignored (it contains real stock data).

## Step 3: copy to the VPS and run

```
scp deploy/stock-j0.sql root@<vps>:/tmp/stock-j0.sql
ssh root@<vps>
docker exec -i supabase_db_Lumecav psql -U postgres -v ON_ERROR_STOP=1 < /tmp/stock-j0.sql
```

The SQL runs in a single transaction. If anything fails (including the guard that detects
a second run), the whole transaction is rolled back and nothing is written.

## Step 4: verify

After a successful run, open the Stock screen in the CRM and confirm:
- Every variety listed in "Retour collage" appears on the Stock screen.
- Theorique = Physique for every variety (both equal the total grams of stuck bags).
- The Inventaire column shows the J0 date for every variety.

If a variety shows 0, check that its "Retour collage" row had Collees filled and that
the SQL run included it (re-run the dry-run with `--produits` if needed).

## Guard against double runs

The SQL checks that none of the sachet IDs it is about to insert already exist. If any
are found, the transaction aborts with: "J0 import already applied: N sachet(s) found."
This makes the operation safe to copy to the VPS even before you are ready to run it.
