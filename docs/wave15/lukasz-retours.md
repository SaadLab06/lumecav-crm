# Wave 15: Lukasz's three requests of 2026-10-16

Lukasz asked for three changes on 2026-10-16. Saad said to pick sensible defaults and not
wait for Lukasz, so the defaults below are ours and can be changed later.

| # | Lukasz asked | What was built |
|---|---|---|
| 1 | "Is it possible to have a history of every product we bring back from box?" | Stock (L), new tab "Retours du box", and a "Derniers retours" block on Scan (M), tab "Au local" |
| 2 | "An option with password (like 123) to cancel a scan?" | "Annuler" on each row of that history, behind a code checked by the server (default 123) |
| 3 | "Remove the alert. Why is there an alert?" | The "à ramener du box" badge is gone from the Alertes column of the Stock table |

Files: `supabase/migrations/0745_retours_box.sql`, `supabase/tests/16_retours_box_test.sql`,
`deploy/rehearsal-0745.sql`, `src/domain/retoursBox.ts`, `src/screens/stock/RetoursBox.tsx`,
`src/hooks/stock.ts`, `src/screens/stock/Stock.tsx`, `src/screens/stock/Scan.tsx`,
`src/lib/types.generated.ts` (the two RPCs, written the way `npm run db:types` writes them),
`tests/retours-box.test.ts`.

## 1. The history of the bags brought back from the box

Every scan on Scan, tab "Au local" (`public.m_scan_local`) already writes one `action_log`
row: who, when, the bag, and the inverse that puts the bag back where it was, box slot
included. Nothing showed it except the Journal, which only Lukasz and Admin see.

`public.m_retours_box()` reads those rows, newest first. One row per scan: date and time
(Paris), qui, Sachet, Réf. CBDOO, Batch, the box slot the bag left ("Emplacement au box"),
where the bag is now ("Maintenant"), and, when the scan was cancelled, when and by whom.
Readable by anyone who can see Stock (L) or Scan (M). With the seeded matrix: Lukasz, Karol,
LUMECAV and Admin. Gauthier and Jay are refused.

- Stock, tab "Retours du box" (after "Réachat"): the whole history, 200 rows at a time with
  "Afficher plus", and a variety filter ("Toutes les variétés" by default). The filter runs
  in the database, so it covers every row, not only the loaded page.
- Scan, tab "Au local": "Derniers retours", the last five, under the scan field and its
  result. It refreshes after each scan.

Defaults we chose:

- **Six months.** The source is `action_log`, which the weekly purge (0731) trims to six
  months. The Journal still keeps every scan forever ("Scan au local : Au box vers En stock
  local"), for Lukasz and Admin. A permanent history would need its own table written by
  `m_scan_local`; not done, because the CRM has been live on stock since J0 (2026-10-16) and
  six months is far more than the question needs today.
- **No grouping by product**, a filter instead.
- "Emplacement au box" is empty ("aucun") for the J0 bags: LU-06, the box map, is still open,
  so most bags have no box slot on record.

## 2. Cancelling a scan with a code

"Annuler" sits on each row that is not cancelled. A click opens a masked code field in the
row ("Confirmer", "Fermer"; Enter confirms). The code goes to the server; the screen never
knows it. The button is greyed, with the reason, when the bag is no longer "En stock local".

`public.m_annuler_retour(p_sachet_id, p_code)`:

- allowed with Scan (M) or Stock (L) modifier: Lukasz, Karol, LUMECAV, Admin with the seeded
  matrix;
- cancels the bag's latest scan to local. An older scan of the same bag is always already
  cancelled, because the only way back to the box is cancelling the scan;
- applies the inverse the scan recorded, then one version bump, exactly what the top bar
  "Retour" does: the bag goes back "Au box" with its box slot and its previous `local_le`, and
  the "à recommander" / "derniers sachets" flags the scan had cleared (new lot) come back,
  with the "recommander" tasks it closed;
- marks the scan cancelled in `action_log` (who and when show in the history), writes a
  Journal row "Retour du box annulé" (col 95), and logs the cancel itself as an action that
  "Retour" refuses to undo ("un retour annulé se refait en scannant le sachet de nouveau"),
  the same treatment as "Annuler le dernier scan" (0706).

Refusals, in this order, in French on screen:

| Case | Message |
|---|---|
| no Scan or Stock modifier | Réservé à Scan (M) ou Stock (L) |
| wrong or empty code | Code incorrect |
| unknown bag | Sachet introuvable |
| bag never brought back (or more than six months ago) | Aucun retour du box à annuler pour ce sachet |
| already cancelled | Ce retour du box est déjà annulé |
| bag emptied or moved since | Impossible : ce sachet n'est plus En stock local (maintenant Vide) |
| bag written by someone since the scan | Impossible : le sachet a changé depuis ce scan |

No rate limit and no lockout, on purpose: the code stops a mistaken tap, not an attacker
(whoever reaches the RPC can already move the bag by scanning it).

**The code** is stored only as a bcrypt hash, in `app.reglage_retour_box` (one row, not
readable by any client role). Default `123`. There is no screen to change it yet. Admin
changes it on the VPS with one line:

```sql
update app.reglage_retour_box set code_hash = extensions.crypt('<nouveau code>', extensions.gen_salt('bf'));
```

for example through
`ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 "docker exec -i supabase-db psql -U postgres"`
with that line on stdin, so the code never appears in a process list.

## 3. The "à ramener du box" alert

Why it showed on almost every row: the v10 rule is "one full bag or fewer at the local and
bags at the box" (`v_stock.a_ramener`, `nb_local <= 1 and nb_box > 0`). The J0 import
(2026-10-16) recorded the 885 bags at the box but not the 47 already at the local, which
are being added separately. Until they are, almost every variety has 0 bags at the local and
so is "à ramener".

Removed: the badge in the Alertes column of the Stock table (and from that column's sort).
`alertesTableau()` in `src/hooks/stock.ts` is `marqueursStock()` without that one marker;
"rupture", "derniers sachets" and "à recommander" are unchanged.

Kept, as asked: the Scan screen's "À ramener" list, the Plan du box, and the rule itself.
Also kept, and worth a look once the 47 local bags are in:

- the "À ramener du box" block on the same Stock tab, under the table, which lists the same
  varieties;
- the badge on the variety page (Stock, click a Réf. CBDOO), which still shows every marker.
  Removing it there too is one line: `<Marqueurs m={alertesTableau(v)} />` in `VueReference`.

## Verification

No Docker on the laptop, so no local Supabase and no pgTAP run here. What was checked:

- `npm run build` (tsc and vite), `npm run lint`: clean.
- vitest, every file that needs no local stack (23 files, the new `tests/retours-box.test.ts`
  included): 628 passed. Each new guard was mutated once and went red (table filter, the
  "Annuler" rule, the table cell, the rehearsal copy of the migration, the rehearsal's
  rollback), then restored.
- All 60 migrations, 0745 included, replayed into PGlite (Postgres in WASM, scratch only,
  not in the repo) over minimal Supabase stubs, then the seed: no error. There,
  `supabase/tests/16_retours_box_test.sql` (with pgTAP's `ok` / `is` stubbed) gave 49 ok,
  0 not ok, and turned red when the code check and the version check were mutated.
  `deploy/rehearsal-0745.sql` passed every check and left nothing behind.

`supabase/tests/16_retours_box_test.sql` still has to run on a real stack
(`supabase test db`) the next time one is up.

## Rehearse on the VPS, then deploy

1. Rehearsal on the live database (one transaction, rolled back, nothing kept):

   ```bash
   ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 "docker exec -i supabase-db psql -U postgres -P pager=off -v ON_ERROR_STOP=1" < deploy/rehearsal-0745.sql > deploy/rehearsal-0745.out 2>&1
   ```

   Expected in `deploy/rehearsal-0745.out`: one `NOTICE:  OK ...` line per check (25), no
   `FAIL`, the line "Répétition 0745 : toutes les vérifications OK, ROLLBACK", `ROLLBACK`,
   and `objets_0745_restants` = 0. It uses the first two bags "Au box" never scanned to
   local, as LUMECAV and Lukasz, and Gauthier for the refusals (skipped if Admin gave him
   Stock or Scan). It holds a lock on that variety's row for the few seconds it runs.

2. Deploy, as usual (`deploy/README.md`): `bash deploy/deploy.sh root@72.62.233.218`. It
   takes the encrypted backup before the pending migration, applies 0745 in one transaction,
   rebuilds and publishes the app. It packs the working tree, so run it from a clean,
   committed checkout.

3. After it: Stock, tab "Retours du box" opens (empty until the first scan); scan one bag on
   Scan, "Au local"; it shows in "Derniers retours"; "Annuler" with 123 puts it back "Au box".
