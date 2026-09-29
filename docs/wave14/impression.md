# Wave 14, lane "impression": bag labels (P0-3) and the box plan sheet (P3-2)

Both gaps are built end to end, server and client. Screen J now really prints one Zebra label
per bag (98 x 150 mm, the J0 label layout without the logo), every new bag gets the next S- ID
from S-1401 and its QR holds that ID alone, and the Plan tab records then prints an A4 box plan
whose lists are the ones the screen shows.

This run resumed an interrupted one. Most files were already written; this run re-read them,
fixed four defects (below), added the missing `tests/plan-box.test.ts`, re-applied both
migrations, re-verified the label layout against the script, and proved every guard red.
A later fix pass answered two reviewers (section "Review fixes" at the end); the sections
below describe the code as it now stands.

## Defaults applied (reversible)

- New CRM bags are numbered after the pre-printed range: S-1401 upward, from the row
  `public._compteur('sachet')`. The batch counter is unchanged. To start higher:
  `update public._compteur set valeur = <first number - 1> where cle = 'sachet';`
  A value below 1400 is ignored: the function never goes under S-1401.
- The label is the J0 Zebra layout (`docs/etiquettes/generer.py --zebra`): 98 x 150 mm,
  the design landscape and turned a quarter, Arial Bold, pure black. It adds "n/N" after the
  weight (v58 col 50). There is no category line, because the CRM stores no category.
- The box plan is an A4 sheet grouped by product, with an empty "Emplacement au box" column
  until LU-06.
- The Monday and Thursday "À ramener du box" list (col 107) now uses the same v10 rule as the
  Plan tab (see P3-2).

## P0-3: labels print, bag IDs continue the S- numbering

### Server: `supabase/migrations/0738_sachet_numero.sql`

- Row `public._compteur('sachet')`, inserted at 1400 if missing, then raised to the highest
  existing `S-<n>` ID. The J0 bags (S-0001 to S-1393) leave it at 1400, so the first CRM bag is
  S-1401.
- `app.nouvel_id_sachet()` (new, security definer). It upserts the counter row, never hands
  out a number below 1401 (even if the row is set lower), formats the ID as `S-` plus at least
  4 digits (never truncated: S-9999 is followed by S-10000), and skips any ID already used as a
  bag id or qr. Execute is revoked from public, anon and authenticated, and granted to
  service_role only.
- `public.j_imprimer(uuid)` is redefined from its latest body (0726). The diff against 0726 is
  exactly three things: `id` and `qr` both come from `app.nouvel_id_sachet()` (so qr = id, in
  n order), and the Journal "nouvelle" text ends with the ID range ("· S-1401 à S-1440"). The
  split, remainder weight, repartition, the no-ledger rule, the action_log row and its
  "des étiquettes sont imprimées" (Retour stays refused after a print) are unchanged.
- Side effect: j_imprimer no longer depends on unique batches. Before, two lines with the same
  batch failed on the sachet primary key (`batch || '-' || n`).
- Existing bags keep their IDs (`142A-3`, `QR-142A-3` in qr, special bags `<Réf>-SM`). The scan
  looks a bag up by id or qr (`app.verrouiller_sachet`), so they still scan.

Deviation from the scout: the scout planned a sequence in 0730. The migration number is 0738
(this lane's reservation), and the counter is a `_compteur` row, like the batch and order
numbers. That makes it transactional (a rolled-back print gives its numbers back, and the test
proves this), serialised by the row lock, and configurable with one UPDATE.

### Client

- `src/lib/etiquette.ts` (pure): `largeurTexte` (Helvetica-Bold AFM widths, the ones reportlab
  used), `couper` and `dispositionZebra`, which are ports of `generer.py couper` and
  `disposition_zebra`, plus `contenuSachet` (bag row to label content; "Réf. CBDOO à venir" while
  the name is not chosen, col 69).
- `src/components/EtiquetteZebra.tsx`: one label as one SVG in points, quarter turn
  `translate(0 150mm) rotate(-90)` (the script's turn), QR from `qrChemin(id)` with
  crispEdges and its 4-module quiet zone, every text a React text node. `NoteImprimante`
  prints the settings line: "Imprimante ZDesigner Étiquettes CBDOO, 98 x 150 mm, marges
  aucune, échelle 100 %."
- `src/components/Impression.tsx` and `src/components/impression.css`: the shared in-page
  print. `imprimer(contenu, 'etiquette' | 'a4')` renders into a `div.zone-impression` on
  `<body>` (its own React root), injects `@page { size: 98mm 150mm; margin: 0; }` or
  `@page { size: A4 portrait; margin: 12mm; }`, marks `<html>` with `impression-en-cours`,
  waits two frames and `document.fonts.ready`, then calls `window.print()`. The zone,
  the style and the class are removed on `afterprint`. `useImpression()` gives the screens
  `tenir` (a per-component lock, `verrouImpression`, that holds a whole sequence: the RPC,
  the read back, the print), the plain `imprimer` to call inside it, and `enCours` for the
  buttons. There is no popup: the print runs after an RPC `await`, where a popup would
  be blocked. The print CSS lives only in `impression.css`, scoped to
  `html.impression-en-cours`, so a plain Ctrl+P of a screen is untouched.
- `src/hooks/reception.ts`: `lireSachetsLigne(ligneId)` reads a line's bags in n order.
- `src/screens/reception/Etiquettes.tsx`:
  - "Imprimer" and "Imprimer sans nom" (col 50 and 69) run `j_imprimer`, read the bags back,
    and print one label per bag in n order.
  - Col 75 "Imprimer" runs `j_reimprimer(ligne)`, reads the bags back (now carrying the Réf.
    CBDOO) and prints them. Their IDs and QR codes are the same.
  - "Réimprimer" (one damaged bag) runs `j_reimprimer(sachet)` and prints that label.
  - "Relancer l'impression" prints again with no RPC, for a cancelled dialog or a jammed roll.
    It is offered until the bags are marked labelled, and also after col 75 until the
    reprinted labels are re-stuck.
  - The bag table's QR column shows `s.id`, which is what the QR holds, never the legacy
    `qr` column.
  - Every print button goes grey with "Impression en cours" from the click to the end of the
    print, the RPC included, and a second click in between does nothing.
  - The toasts say the labels were sent, never that they came out: "Impression envoyée : 40
    étiquettes. Rien n'est sorti ? « Relancer l'impression »." (col 50/69 and 75), "Étiquette
    S-1402 envoyée à l'impression" (one bag).
- `src/components/index.ts` exports `EtiquetteZebra`, `NoteImprimante`, `imprimer`,
  `useImpression` and the two types. `NoteImprimante` takes `format="a4"` for the box plan.
- `src/screens/stock/Stock.tsx`, `EtiquetteSpeciale`: the special-bag label now prints the
  same Zebra label in the page (variety as the name, forme on the small line, no weight).
  The old `window.open` window is gone.

### Defects found and fixed in this run

1. A long special-bag ID did not fit. Special IDs are `<Réf. CBDOO>-SM` or `-TR`, and J0 names
   run to 24 characters ("WeNeed | LEGENDARY SKUNK-SM" is 27, a version 4 QR). The bottom row
   no longer fitted at 16 pt next to the larger QR, and the layout returned "does not fit". The
   ID font now shrinks half a point at a time, never below 8 pt (`TAILLE_ID_MIN`), and only
   when needed. Every S- label keeps 16 pt, so it stays identical to the script.
2. After col 75 there was no way to reprint a cancelled dialog: the col 75 button goes grey
   ("Rien à réimprimer") and the relaunch was hidden once the bags were marked labelled. The
   relaunch is now offered while `etiquettes_recoller` and not `etiquettes_recollees`.
3. The `couper` unit test used a 300 pt width instead of the label's 385.5 pt (150 mm less two
   7 mm margins). The test data was wrong, the code was right.
4. A comment in `Impression.tsx` contained the literal `window.open`, which tripped the
   no-popup guard. The comment was reworded.

### Layout checked against the script

Every distinct row of the J0 workbook (product, batch, weight), each with its category and
without (158 layouts), was run through `generer.disposition_zebra` (reportlab) and through
`dispositionZebra` (an esbuild bundle of `src/lib/etiquette.ts` in node). They were compared
field by field: name lines, name size, every baseline, QR position, side and module, bottom
row, right edge, and ID size. Result: `OK: 158 dispositions identiques au script`. The unit
tests pin 11 of these cases.

## P3-2: the box plan prints what the Plan tab shows

### Server: `supabase/migrations/0739_plan_box_v10.sql`

- `public.l_plan_box_impl()` is redefined. Its latest body is 0501's (0702 renamed it and
  wraps it for the action_log). The signature is the same, so the 0702 wrapper
  `public.l_plan_box()`, its action_log row and its grant are untouched.
  - `retraits` is now `v_stock where a_ramener` (the v10 rule: one full bag or fewer at the
    local and bags at the box) as `{ref_cbdoo, nb_box, nb_local, emplacement}`, with the
    variety's local slot from `reference.emplacement`. The old rule
    (`app.rupture_estimee_risque`) was false for every variety without sales. So the recorded
    plan contradicted the screen, and with only "à ramener" rows the enabled button raised
    "Rien à déposer ni à ramener".
  - `depots` now excludes special bags (0501 included them) and is sorted by Réf. CBDOO, then
    id, since LU-06 gives no slot order.
  - The L guard, the both-empty refusal, the plan_box row, the plan_id stamp and the Journal
    row are unchanged.
- `app.job_a_ramener()` is redefined from 0729. It lists the varieties of `v_stock where
  a_ramener` instead of the v58 risk rule, and each line now gives bag counts and grams for
  local and box, plus the estimated rupture when one exists. The rule is computed from the
  bags themselves (non-special, by Réf. CBDOO: `nb_local <= 1 and nb_box > 0`) and the date
  from `app.rupture_ref`, not read from `v_stock`: `v_stock` hides every row from a caller
  without Stock (L), and `jour_suivant` runs this job with the JWT of whoever clicked (Jay has
  no L). The test pins that both give the same varieties and dates. The J0 gate, the Monday and Thursday test, the
  `relance_ramener_le` stamp, the task and the notification row are unchanged. 0732 (relances
  lane) only calls it and does not redefine it.

### Client

- `src/hooks/stock.ts`: `useDernierPlanBox` now reads `id, date, par, depots, retraits,
  created_at`. New `lirePlanBox(id)` and `lireSachetsPlan(planId)`, which read the bags a plan
  stamped by `plan_id`, paged, so hundreds of ids never go into a URL. Type `PlanBoxRow`.
  `usePlanBox` awaits the refetch of the stock queries, so `mutateAsync` resolves only once the
  "à déposer" list and the last plan are fresh.
- `src/domain/planBox.ts` (pure, dependency-free): `idsDepots` and `retraitsPlan` accept both
  stored shapes (id array or `{id}` objects; `{ref_cbdoo}` only before 0739, which leaves the
  counts blank). `feuillePlanBox` groups bags by Réf. CBDOO (no Réf. last), sorts ids
  numerically (S-9999 before S-10000), keeps an unknown id as a bare row and sums the known
  grams.
- `src/screens/stock/FeuillePlanBox.tsx`: the A4 sheet. It has:
  - the title "Plan du box, <date>, <par>";
  - "À déposer (N sachets)", with group rows per product and the columns Sachet, Batch,
    Poids and Emplacement au box (blank);
  - "À ramener (M variétés)", with the columns Réf. CBDOO, Au box, Au local, Emplacement au
    local (the variety's slot, when set) and Emplacement au box (blank);
  - the footer "Cartographie du box en attente (LU-06) : note l'emplacement à la main."
  No slot is invented, and nothing is marked as dropped or brought back (v58 col 111: "Pas de
  marquage « déposé »").
- `src/screens/stock/Stock.tsx`, `OngletPlan`:
  - "Imprimer le plan du box" runs `l_plan_box`, reads the plan back with `lirePlanBox(id)`,
    then prints it on A4, inside the print lock. Toast: "Plan du box envoyé à l'impression.
    Rien n'est sorti ? « Réimprimer le dernier plan »."
  - New "Réimprimer le dernier plan" prints the last recorded plan with no write. The first
    click stamps the bags, so a cancelled dialog would otherwise lose the list.
  - Under the buttons: "Imprimante A4 (pas la Zebra), ou « Enregistrer au format PDF »."
    (Chrome reopens its dialog on the last printer used, the Zebra after screen J.)

Deviations from the scout:
- The bags are read by `plan_id` instead of a `useSachetsParId` map built from the whole bag
  cache. This is exact for old plans too, and needs no cache.
- The sheet uses group rows instead of a Réf. CBDOO column.
- `job_a_ramener` is aligned. The scout listed this as optional; it changes the col 107 list,
  see the questions.

## Files

Created: `supabase/migrations/0738_sachet_numero.sql`, `supabase/migrations/0739_plan_box_v10.sql`,
`supabase/tests/09_etiquettes_test.sql`, `supabase/tests/10_plan_box_test.sql`,
`src/lib/etiquette.ts`, `src/components/Impression.tsx`, `src/components/impression.css`,
`src/components/EtiquetteZebra.tsx`, `src/domain/planBox.ts`,
`src/screens/stock/FeuillePlanBox.tsx`, `tests/etiquette.test.ts`, `tests/plan-box.test.ts`,
`docs/wave14/impression.md`.

Modified: `src/components/index.ts`, `src/hooks/reception.ts`, `src/hooks/stock.ts`,
`src/screens/reception/Etiquettes.tsx`, `src/screens/stock/Stock.tsx`,
`supabase/tests/06_stock_v10_test.sql`, `tests/stock.test.ts`.

## Migrations, objects, grants

| File | Object | Kind | Based on |
|---|---|---|---|
| 0738 | row `public._compteur('sachet')` | new row (idempotent) | |
| 0738 | `app.nouvel_id_sachet()` | new function | |
| 0738 | `public.j_imprimer(uuid)` | redefined | 0726 |
| 0739 | `public.l_plan_box_impl()` | redefined | 0501 body, renamed by 0702 |
| 0739 | `app.job_a_ramener()` | redefined | 0729 |

- Grants to authenticated: none added. `app.nouvel_id_sachet` is executable by service_role
  only. `l_plan_box_impl` keeps `revoke all` (as 0702). `job_a_ramener` keeps
  service_role only. `05_catalogue_test.sql` stays green.
- Both files are re-runnable (applied twice locally in the first pass, again in the fix pass).

## Tests, and how each guard was proved red

pgTAP, the whole suite after the fix pass: 15 files, 1647 assertions, `Result: PASS`
(05_catalogue included, so no grant to authenticated was added). 06, 09 and 10 all ran.

- `09_etiquettes_test.sql` (25 assertions) was run with the 0726 `j_imprimer` injected
  inside its own rolled-back transaction: 13 of 24 failed (first pass). These are the
  consecutive S- IDs, the >= S-1401 floor, qr = id, no QR- prefix, the counter advance, the
  Journal range, the same batch on two lines, skipped taken IDs, the rollback giving numbers
  back, and the scan finding the new ID. The "must still work" assertions stay green in both
  runs: n/N and the remainder weight, the batch and Au box, no ledger row, the grants. The
  fix pass added the floor check (see "Review fixes"): red against the previous
  `nouvel_id_sachet` (a counter set to 5 gave S-0006), green after.
- `10_plan_box_test.sql` (31 assertions) was run with the 0501 plan body and the 0729 job
  injected the same way: 13 of 27 failed (first pass). These are retraits equal to the
  screen, counts and slot with no sale, depots equal and sorted, no special/J0/seed bag, the
  only-à-ramener plan now printed, Karol printing it, and the four job_a_ramener checks. The
  stamp, Journal, action_log, the both-empty refusal and the Gauthier and Jay refusals stay
  green. The fix pass added four job checks (see "Review fixes").
- `06_stock_v10_test.sql`: its literal `T10-37..40` / `T11-1..2` IDs became lookups by
  (ligne_id, n) (`pg_temp.t10`, `pg_temp.t11`). The HEAD version of 06 fails against the new
  numbering (first failure at col 3, then "Ce sachet n'attend pas de réponse"). The updated
  file passes.

Vitest:
- `tests/etiquette.test.ts`: 47 pass.
- `tests/plan-box.test.ts` (new): 28 pass.
- `tests/qr.test.ts`: 12 pass. `tests/scan-code.test.ts`: 55 pass.
- `tests/stock.test.ts` (integration, local API): 74 pass. This includes the new col 2 check
  that every bag gets consecutive S- IDs from S-1401 with qr = id; `sac(n)` now reads the
  IDs back after the print.
- Neighbouring integration suites pass: horloge (which calls jour_suivant as Jay), relances,
  scan-annuler, suite-etapes (fix pass), and scenario-1-70, inverses, comparaisons-scan
  (first pass). telephone.test.ts passed except "has the top bar say why Retour is refused
  (TopBar.tsx)", which waited for the secu snippet in the comptes lane's TopBar.tsx.

Vitest guards proved red. Each bug was re-introduced on a checksummed copy, the tests were
run, and the file was restored (md5 verified):
- `{s.qr}` back in the screen J table: "screen J prints after its RPC ... the ID the QR holds"
  goes red.
- `impression.css` hiding `#root` instead of everything but the zone: "prints only the zone"
  goes red.
- `planBox.ts` sorting the no-Réf. group first: two tests go red (grouping, and the A4 sheet
  order).
- The reprint calling `planBox.mutateAsync()`: "Réimprimer le dernier plan ... writes
  nothing" goes red.
- "Relancer" calling `reimprimer.mutateAsync`: its no-RPC guard goes red.
- `window.open` in `EtiquetteSpeciale`: two tests go red (A4 print, special label).
- `lireSachetsPlan` reading `.in('id', ...)`: the paging guard goes red.
- The col 75 relaunch block removed: "the relaunch is offered ... after col 75" goes red.
- The long special-bag ID: `a special bag fits` was red before the ID-size fix (seen at the
  start of this run) and is green after.
- Fix pass: see "Review fixes" for the nine new guards.

Typecheck: `tsc --noEmit` reports no error in any file of this lane. At the time of the fix
pass it reported errors only in `tests/n8n-lecture.test.ts`, `tests/sauvegardes.test.ts` and
`tests/slack-envoi.test.ts` (other lanes' work in progress). ESLint is clean on every file of
this lane. `npm run edge:sync` is not needed for the fix pass (nothing under src/domain
changed); in the first pass the copy succeeded but the edge runtime container was stopped,
and `planBox.ts` is not imported by the parcours edge function.

## Local database state

The lock reported at the end of the first pass (a test session queued behind another lane's
"idle in transaction" session) is gone: no session of this lane is left, and the full pgTAP
suite ran to the end in the fix pass.

## VPS steps

1. Standard redeploy only. `deploy/deploy.sh` applies 0738 and 0739 after its encrypted
   pg_dump. There is no manual SQL.
2. After the deploy, check the counter:
   `select valeur from public._compteur where cle = 'sachet';`
   It should be 1400, or the highest S- number already used if a bag was typed by hand above
   it. J0 (S-0001 to S-1393) can run before or after with no clash: its SQL refuses any
   existing ID and any ID from S-1401 up, and `app.nouvel_id_sachet` never goes below S-1401.
3. On the production PC (not the VPS):
   - set the "ZDesigner Étiquettes CBDOO" driver's default stock to 98 x 150 mm (the J0 Zebra
     PDFs already need this);
   - in Chrome's print dialog, choose that printer, margins "Aucune" and scale 100 %;
   - print one test label first, from a line on screen J with "Relancer l'impression", which
     writes nothing.
   The box plan prints on any A4 printer (not the Zebra), or "Enregistrer au format PDF".

## Changes needed in files I do not own

None is required for the CRM to work. Three are needed for other deliverables to stay true.

### 1. `docs/test-e2e/parts/02-steps-71-116.md` (then regenerate GUIDE.md and guide.html)

0738 makes the manual acceptance guide stale from step 71 on: it tells the tester to scan
`QR-<N+1>-1`, `QR-N+1-2` and so on, and to read `N+1-1` as a bag ID. Those IDs no longer
exist; a new bag is `S-xxxx` with qr = id. The special-bag references (`QR-TEST CITRON 01-SM`,
`-TR`) are unchanged and stay. Run this from the repo root (it asserts every replacement
matches exactly once), then `python docs/test-e2e/build.py`, which rebuilds `GUIDE.md` and
`guide.html` from the parts:

```python
# Wave 14 (0738): bags printed by j_imprimer are numbered S-1401 upward, qr = id.
p = 'docs/test-e2e/parts/02-steps-71-116.md'
s = open(p, encoding='utf-8').read()
R = [
 ("`TEST CITRON 01`, `QR-<N+1>-1` ..., `Au box`, each with `Réimprimer`.",
  "`TEST CITRON 01`, in `QR code` 20 consecutive bag IDs `S-xxxx` (S-1401 or above; note the\n  first one as `<S1>`, the others are `<S2>` ... `<S20>` in `1/20` ... `20/20` order), `Au box`,\n  each with `Réimprimer`."),
 ("`Batch / Sachet` `N+1-1` ... `N+1-20`", "`Batch / Sachet` `<S1>` ... `<S20>`"),
 ("  `QR-N+1-1 · TEST CITRON 01 · 1/20 · Au box`, click `Scanner`.", "  bag `<S1>` (TEST CITRON 01, 1/20, Au box), click `Scanner`."),
 ("block with `Sachet` `N+1-1 · 1/20`", "block with `Sachet` `<S1> · 1/20`"),
 ("(`Objet` = `Sachet N+1-1`)", "(`Objet` = `Sachet <S1>`)"),
 ("  - Scan `N+1-1` again:", "  - Scan `<S1>` again:"),
 ("Scan `QR-N+1-2`.", "Scan `<S2>`."),
 ("scan `QR-N+1-3`, then the remaining bags `4` to `20`.", "scan `<S3>`, then the remaining bags `<S4>` to `<S20>`."),
 ("Pick `QR-N+1-1 · TEST CITRON 01 · 1/20 · En stock local`,", "Pick bag `<S1>` (TEST CITRON 01, 1/20, En stock local),"),
 ("row `<D>` / `N+1-1` / `TEST CITRON 01`", "row `<D>` / `<S1>` / `TEST CITRON 01`"),
 ("  - Scan `N+1-2` empty,", "  - Scan `<S2>` empty,"),
]
for old, new in R:
    assert s.count(old) == 1, ('not found once', old)
    s = s.replace(old, new)
open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok', len(R), 'replacements')
```

It was dry-run on a copy of the current file: 11 replacements, no `QR-N+1` or `N+1-<k>` bag ID
left, the special-bag lines kept. Not covered, because it is not caused by this lane: the
guide's step 96 still expects 20 `entrée box` ledger rows at printing, which v10 (0726) no
longer writes, and the scan pickers' wording belongs to the scan lane.

### 2. `deploy/mise-en-service.sql` (go-live verification)

The verification raises on any `public._compteur` row other than `batch` and `fournisseur`.
0738 adds `sachet`, so the script now fails on any fresh environment (a rebuild after a
disaster). No live impact: it is one-off and already ran on the VPS. Keep `sachet` untouched,
like `batch`, because its numbers are printed on physical bags. Exact edits:

a. Header, lines 31 and 32, replace
```
--   reset    public._compteur: commande_<year> rows deleted (next_cmd_id re-creates them
--            at 1), fournisseur set to 0 (next id f1), batch left as it is (see below)
```
with
```
--   reset    public._compteur: commande_<year> rows deleted (next_cmd_id re-creates them
--            at 1), fournisseur set to 0 (next id f1), batch and sachet (0738, the S- bag
--            IDs) left as they are (see below)
```

b. Snapshot, after line 119
`  (select valeur from public._compteur where cle = 'batch') as batch,`
add
```
  (select valeur from public._compteur where cle = 'sachet') as sachet,
```

c. Write block comment, after line 188
`  -- restart it anyway, add: update public._compteur set valeur = 0 where cle = 'batch';`
add
```
  -- sachet (0738) is left alone for the same reason: its S- numbers are on the bag labels.
```

d. Verification, lines 262 to 264, replace
```
  -- Counters: no order counter left, suppliers from f1, batch untouched, nothing else.
  select string_agg(cle, ', ' order by cle) into v_t
    from public._compteur where cle not in ('batch', 'fournisseur');
```
with
```
  -- Counters: no order counter left, suppliers from f1, batch and sachet untouched, nothing else.
  select string_agg(cle, ', ' order by cle) into v_t
    from public._compteur where cle not in ('batch', 'fournisseur', 'sachet');
```

e. After the batch check (lines 271 to 274, ending `end if;`) add
```
  select valeur into v_b from public._compteur where cle = 'sachet';
  if v_b is distinct from m.sachet then
    raise exception 'mise-en-service: counter sachet changed (% before, % after)', m.sachet, v_b;
  end if;
```

### 3. Status lines

- `HANDOFF.md`, wave 14:
  `- P0-3 labels: screen J prints Zebra 98 x 150 labels (EtiquetteZebra, in-page window.print); new bags S-1401 upward, never below (0738, counter _compteur 'sachet'), QR = ID. P3-2: box plan recorded on the v10 à ramener rule and printed on A4 with a reprint (0739); col 107 list aligned and independent of the caller's role.`
- `docs/gaps.md`: mark P0-3 and P3-2 built. The scanner half of P2-5 stays open (scan lane).
  Add an open item: the sac entamé labels (v10 col 22, "plus tard") have no numbering source
  (question 8).

## Questions for Lukasz

1. New bags are numbered S-1401, S-1402 and so on, after the 1393 labels already printed, so
   every bag has the same kind of ID. OK?
2. Which computer prints the bag labels? We assume the production PC with the Zebra
   "ZDesigner Étiquettes CBDOO" set to 98 x 150 mm.
3. Your current labels show a category line (for example "Fleurs de CBD"). The CRM does not
   store a category, so new labels have none. OK, or should we add it?
4. Your old batches are numbered 4399 to 4492, but the CRM's batch counter is at about 145.
   Should new batches continue after 4492, so a printed batch number never looks like an
   old one?
5. Is there an A4 printer at the local for the box plan, or only the Zebra? The sheet can also
   be saved as a PDF and opened on a phone.
6. Until the box map (LU-06), the plan sorts by product and leaves "Emplacement au box" blank
   in both lists, to fill in by hand. There is no "déposé" or "ramené" tick column (your col
   111 says "Pas de marquage « déposé »"). OK, or do you want a column to tick on paper?
7. The Monday and Thursday "À ramener du box" list now uses the same rule as the Plan tab (one
   full bag or fewer at the local and bags at the box), instead of the sales-based risk, which
   never fired without sales. OK?
8. Stock v10 col 22 (later): each sac entamé, one per variety, gets a label (your example is
   "Étiquette S-1394"). Only S-1394 to S-1400 are free below the CRM's range, so there are 7
   numbers for dozens of varieties. Should the CRM hand those labels out from the same
   counter (an "Imprimer l'étiquette" button on the Sac entamé block, S-1401 upward), or do
   you have another numbering in mind? Until you decide, the Sac entamé block takes a typed
   ID, and a label printed outside the CRM must not use S-1401 or above.

## Known limits

- Chrome honours `@page size` only if the driver offers a 98 x 150 mm stock. Otherwise it
  scales or crops, so print one test label first.
- A label printed from a phone goes to the phone's print service, not the Zebra. Print from
  the production PC.
- The browser gives no signal when a print dialog is cancelled. The toasts therefore say
  "envoyée", and "Relancer l'impression" or "Réimprimer le dernier plan" is always offered.
- Screen J's preview before printing shows "QR" as a placeholder (mockup design): the bag IDs
  do not exist until `j_imprimer` hands them out.
- Bags created before 0738 keep their `batch-n` ID (and `QR-` in the qr column). No CRM label
  was ever physically printed before this wave, so a reprint of one of them is its first real
  label: it shows that ID, the QR holds it, and the scan finds the bag by id.
- The database orders IDs as text, so S-10000 sorts before S-9999 in plain SQL listings. The
  sheet sorts numerically.
- A special bag's label carries no weight (its grams keep changing) and no batch.
- The sac entamé block (col 22) has no label print and no numbering source (question 8). A
  hand-typed ID from S-1401 up is safe in the database (`nouvel_id_sachet` skips it), but a
  label printed outside the CRM in that range and not yet typed in could collide.
- In development every vitest run of stock.test.ts moves the local counter by 40. The DB tests
  never hard-code S-1401 for a print.

## Review fixes

Two reviewers returned eleven minor findings (no blocker, no major). Each one, and what was
done:

1. **Double click between the RPC and the print (Stock.tsx Plan tab, Etiquettes.tsx).**
   Fixed. `useImpression` now exposes `tenir`, a per-component lock (`verrouImpression` in
   `Impression.tsx`: a plain boolean, so it holds even before React re-renders, mirrored into
   `enCours` for the buttons). Every print sequence runs inside it, the RPC included: col
   50/69, col 75, one bag, "Relancer l'impression", the new plan, the plan reprint, and the
   special-bag label. A second click during a sequence does nothing. On top of that,
   `usePlanBox` now awaits the refetch of the stock queries, so the plan button can never come
   back live on a stale "à déposer" list, even in a browser whose `window.print()` returns at
   once. Guards: two behaviour tests of `verrouImpression` (second call ignored then the next
   accepted; an error releases the lock and is passed on), text guards that each sequence of
   screen J and both plan buttons call `impression.tenir(` before their RPC, and one that
   `usePlanBox` awaits `invalidateQueries`. Proved red: removing `if (tenu) return;`, moving the
   release out of `finally`, running `reimprimerSachet` outside the lock, running the plan RPC
   before the lock, and `void` instead of `await` on the refetch each turned exactly the
   matching test red.
2. **Toasts claimed a print that may not have happened (Etiquettes.tsx; raised by both
   reviewers, findings 2 and 6).** Fixed. The toasts are now "Impression envoyée : N
   étiquettes. Rien n'est sorti ? « Relancer l'impression »." (col 50/69 and col 75, which
   both keep a relaunch button until the labels are stuck) and "Étiquette S-xxxx envoyée à
   l'impression" (one bag). The Plan tab's new plan says "Plan du box envoyé à l'impression.
   Rien n'est sorti ? « Réimprimer le dernier plan »." Guard: no toast of screen J may contain
   "imprimée(s)" or "réimprimée(s)", two must point at the relaunch; proved red by putting
   "réimprimée" back.
3. **The e2e guide still names `QR-<N+1>-k` bag IDs.** Correct, and this lane's first
   `snippets_for_orchestrator` wrongly said nothing was needed. The guide is not a lane file:
   snippet 1 above, dry-run on a copy. The reviewer's list missed the plain `N+1-1` and
   `N+1-2` bag IDs of steps 95, 96, 102 and 105; the snippet covers them too.
4. **The A4 sheet's "Déposé" and "Ramenés" columns.** Fixed. v58 col 111 does say "Pas de
   marquage « déposé »" (checked in the spec). Both tick columns are gone. The "À ramener"
   table instead gets the blank "Emplacement au box" column the spec asks for ("Réf. CBDOO,
   nombre de sachets, emplacement"), the same as "À déposer". Guards: exact header rows for
   both tables, no "déposé" or "ramenés" anywhere on the sheet, 9 header cells in all; proved
   red by putting the "Déposé" header back. Question 6 now says so.
5. **`job_a_ramener` read `v_stock`, empty for a caller without Stock (L).** Fixed. On the
   simulated clock `jour_suivant` runs the job inside a definer function with the clicker's
   JWT, and Jay has no L, so the col 107 list came out empty with no error. The job now
   computes the rule from `public.sachet` (non-special bags by Réf. CBDOO, `nb_local <= 1 and
   nb_box > 0`, the same grams) and the rupture date from `app.rupture_ref`. New assertions in
   `10_plan_box_test.sql`: with Jay's JWT (checked: Jay, no L) the job writes the very lines
   the cron run writes the same Thursday, and stamps the variety; the varieties and rupture
   dates equal `v_stock where a_ramener` (the local data has sales: TARMAC carries a rupture
   date). Proved red: with the previous `v_stock` body injected in a rolled-back transaction,
   the Jay lines and the Jay stamp fail; with the date off by one day, the parity check
   fails. Cron (no JWT) behaviour is unchanged.
6. **The counter floor was not enforced (0738).** Fixed. `app.nouvel_id_sachet` now upserts
   `greatest(valeur + 1, 1401)`, so a counter set below 1400 still gives S-1401 or above, even
   before J0 is imported (when no bag row says S-0006 is taken). The comment was reworded:
   never below 1400, upward moves are fine. Guards in `09_etiquettes_test.sql`: a counter set
   to 5 gives S-1401 or above (red against the previous body, which gave S-0006), and a
   counter set to 4999 gives S-5000 (an upward move is honoured). The "four digits at least"
   case (S-0006) is gone, since no number below 1401 can come out any more; S-10000 after
   S-9999 still pins the no-truncation rule.
7. **`deploy/mise-en-service.sql` rejects the new `sachet` counter.** Correct. Not a lane
   file: snippet 2 above keeps `sachet` like `batch` and checks it unchanged.
8. **Sac entamé labels (v10 col 22) have no numbering source.** Correct, but not built: v10
   files col 22 under "Plus tard", "pas avant que la mise en place soit stable", and a print
   RPC would be a new grant to authenticated. Added as question 8 and a known limit.
9. **No printer note on the Plan tab.** Fixed. `NoteImprimante format="a4"` under the plan
   buttons: "Imprimante A4 (pas la Zebra), ou « Enregistrer au format PDF »." Guards: the
   note renders that text and no "ZDesigner", and the Plan tab shows it; both proved red.
10. **Report counts.** Fixed: plan-box.test.ts has 28 tests now (it had 24 when reviewed, not
    25), etiquette.test.ts 47. tsc was not clean at the time of this pass, but only in other
    lanes' files (listed above).

Migrations re-applied (both still re-runnable). Redefined in this pass, each from its own
0738/0739 body: `app.nouvel_id_sachet()` (floor) and `app.job_a_ramener()` (rule from the
bags). No new object, no new grant.
