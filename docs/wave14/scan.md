# Wave 14, lane "scan": the scan field (P1-12) and the J0 tooling

Gap items: **P1-12** (screen M's scan field: keyboard-wedge scanner, phone camera) and **J0**
(the one-time stock import, tooling and runbook only). Scout cluster `labels`.

This lane was resumed after a laptop restart: the partial work found in the tree was read in
full, kept where right, finished and re-verified from scratch (every guard below was re-proved
red in this run). Nothing was rendered (no browser, no screenshot). Nothing ran against the
VPS. No migration: the lane needed none (one scan is still one RPC, and the J0 changes live in
the generated SQL file).

---

## Defaults applied (reversible)

- **Phone camera scanning uses the browser's own reader** (`BarcodeDetector`), no QR library.
  The camera button renders only where that reader exists and lists `qr_code` (Chrome on
  Android). Elsewhere (Chrome on Windows, Safari on iPhone) there is no button, by design: the
  field and the handheld scanner still work. Reversible by adding a library later (question 2).
- **New CRM bags start at S-1401** (impression lane, `0738_sachet_numero.sql`). The J0 tool
  refuses any pre-printed label from S-1401 up (`CRM_FLOOR = 1401`, `--crm-floor N` follows the
  counter if it is moved on the VPS). Both sides use the same number.
- **J0 bags put at the box carry `plan_id = 'J0'`**, so the first box plan (Stock, Plan tab,
  `l_plan_box`, 0739) does not list about a thousand bags already in place as "à déposer".
  0739 already treats `plan_id` 'J0' (and the seed's 'seed') as "in place".
- **A US-layout scanner on an AZERTY PC is tolerated, never trusted blindly**: its text is
  corrected only toward a bag the CRM knows or toward the printed label format `S-NNNN`.
  Anything else is sent as typed, so the server answers "Étiquette inconnue". Configuring the
  scanner to AZERTY stays the real fix (question 1).

---

## P1-12: the scan field

### What was built

**`src/lib/scan.ts` (new, pure, no DOM, no database)**

- `nettoyerCode(brut)`: drops control characters (the CR, LF or Tab a scanner sends, a NUL)
  and the spaces around. Spaces inside a code are kept (special bags, `AMNESIA HAZE-SM`).
- `choisirCode(brut, connus)`: the code sent for what was read, in this order: the cleaned
  text when a bag carries it (a known id or qr always wins); else the first reading a bag
  carries (upper case, then the AZERTY remap, each also upper-cased); else the first reading
  with the label format `S-NNNN`; else the cleaned text unchanged. The AZERTY remap is only
  tried when the text shows a character only AZERTY types there (`& é è ç à " ' ( ) _ ° § ù ²`
  and the Caps Lock capitals), so `AR-137C-1` is never swapped to a known `QR-137C-1`, and a
  name with an apostrophe or brackets is never rewritten.
- `normaliserCode(brut)`: `choisirCode` with no known bag (only the label format corrects).
  `S)ààà&` (S-0001 from a US scanner on AZERTY), `s)ààà&` (Caps Lock, Linux or macOS),
  `s)0001` (Caps Lock on Windows, which gives the number row's digits), `S-ààà&` (keypad dash)
  and ` s-0001\r` all give `S-0001`.
- `remapAzerty(texte, garderTiret)`: the key-by-key map back to the US character.
- `tamponScan()` and `traiterTouche(tampon, event)`: the burst detector behind the window
  listener. A burst is at least 3 characters, each under 50 ms after the previous, closed by
  Enter or Tab within the same delay. A slow key starts over, so typing by hand never forms a
  burst. Shift, Caps Lock and the like pass through a burst. A key typed into an input,
  textarea, select or contenteditable hands the whole burst to that field (never its tail as a
  shorter code). An AltGr character (Ctrl and Alt both reported, Windows) belongs to the code;
  a real Ctrl or Cmd shortcut drops the whole burst; Alt-keypad digits are skipped.
- `bloquerTouche(tampon, event)`: whether the window listener cancels a keydown: a space,
  Enter or Tab typed outside a field while a burst is under way (review fixes).
- `qrDetectable()`: true only on a secure page with `getUserMedia`, a native
  `BarcodeDetector`, and `getSupportedFormats()` listing `qr_code`. Any exception is false.
- `creerDetecteurQr()`, `premierQr(codes)`, `lancerDetection(detecteur, video, onCode)`: the
  camera loop. One detection at a time (the next is scheduled only when the previous one has
  answered), every 200 ms, waits for a video frame, survives a frame the detector rejects,
  calls `onCode` once with the first QR, and calls nothing after stop.
- `messageCameraScan(nom, securise)`: the French text for a camera that would not open
  (refused, none found, already in use, not https), each ending on "tape l'ID ou utilise le
  lecteur" (screen M says "tu", like the stock mockup).

**`src/components/ChampScan.tsx` (new) and `src/components/scan.css` (new)**

- `ChampScan`: a text field (`autoComplete="off"`, `autoCorrect="off"`,
  `autoCapitalize="characters"`, `spellCheck={false}`, `enterKeyHint="go"`) with the known bags
  as a `<datalist>`, a "Scanner" button, and a "Scanner avec la caméra" button only when
  `qrDetectable()` is true. Enter or Tab sends the code when the field is not empty (an empty
  field lets Tab move on). A code that arrives while `occupe` (the previous scan being written)
  is not sent: the field is emptied and a toast says "Scan de S-0002 ignoré : le scan précédent
  s'enregistre, rescanne-le" (review fixes).
- Focus: on a fine pointer (desktop) the field takes the focus when it appears and again after
  each result, unless the person is typing in another field. On a phone it never does, so the
  keyboard does not pop up. There is no `autoFocus` attribute.
- Window listener (`useRafaleScan`, capture phase): while mounted, a scanner burst typed while
  the focus is on a button or on the page is sent (or, while busy, swallowed with the same
  toast), and its spaces and closing Enter or Tab are cancelled so they cannot press the
  focused button.
- `IgnorerScans`: mounted by screen M while its Oui / Non question is open (the field itself is
  unmounted then). It sends nothing: a scan typed then is swallowed, its Enter cancelled (so it
  cannot press "Non", which writes at once), and a toast says "Scan de S-0001 ignoré : réponds
  d'abord à la question".
- `CameraScan`: the back camera (`facingMode: { ideal: 'environment' }`, no audio) in a
  `<video autoPlay muted playsInline>` with an aiming square. On the first QR it vibrates
  (`navigator.vibrate(60)` where it exists), stops every track and sends the code. Tracks also
  stop on Annuler and on unmount, so the camera light never stays on. An error shows the
  French message and a "Fermer" button.
- The CSS adds no colour (tokens of `src/index.css`, the dark video background of
  `medias.css`). Under 760 px the field and buttons take the full width, buttons 44 px high.
- Imported directly by path (`@/components/ChampScan`), not through `src/components/index.ts`.

**`src/screens/stock/Scan.tsx`**

- `SelecteurCandidats` (the select plus button, the mockup's `picker()`) is gone; both modes
  render `ChampScan`. The hint reads "le lecteur ou la caméra lit l'ID, rien d'autre".
- `scanner(lu)` takes the code read, resolves it with `choisirCode(lu, connus)` against every
  bag (all non-special bags plus the special ones: the batch filter and the mode only narrow
  the suggestions, never what a scan can find), then sends the bag's **id** (a qr read resolves
  to its bag's id, which the Oui / Non, Annuler and Corriger calls take). A code no bag carries
  is sent as read, so `m_scan_local` / `m_scan_vide` answer "Étiquette inconnue".
- The `scanEnVol` ref (double submit from Enter plus a tap, wave 13 re-review L3) and the
  `scanEnCours` busy flag stay. One scan is still one RPC; nothing server side changed.
- In "Sachet vide" mode the field is replaced by "Réponds à la question du sachet scanné."
  while the question is open, and `IgnorerScans` sits inside the question block.

### Files

`src/lib/scan.ts` (new), `src/components/ChampScan.tsx` (new), `src/components/scan.css` (new),
`src/screens/stock/Scan.tsx`, `tests/scan-code.test.ts` (new). `src/hooks/scan.ts` was not
needed (the screen reuses `useSachetsCandidats` and `useSachetsSpeciaux` from
`src/hooks/stock.ts`, unchanged).

### Tests

`tests/scan-code.test.ts`: **55 tests, all green** after the review fixes (47 before them;
`./node_modules/.bin/vitest run tests/scan-code.test.ts`). Pure functions in Node (no window), fake timers for the camera loop,
and a last block that reads `Scan.tsx` and `ChampScan.tsx` as text (the pattern of
`tests/telephone.test.ts`) for what a pure test cannot see. Both directions are asserted: what
is corrected or refused, and what must stay untouched (`S-1401`, `145A-3`, `137C-4`,
`QR-137C-4`, `AMNESIA HAZE-SM`, `WeNeed | TARMAC-SM`, `L'ORANGE (2)`).

Unchanged and still green: `tests/scan-annuler.test.ts` and `tests/stock.test.ts` (86 tests,
against the local database). Typecheck: no error in this lane's files (the remaining `tsc`
errors are in `tests/relances.test.ts` and `tests/rls.test.ts`, other lanes). ESLint on the four
TypeScript files: clean.

**Every guard proved red** (a scratch script re-introduced each bug in the real file, ran the
suite, and restored the file; the suite was green again afterwards):

| Bug re-introduced | Red test(s) |
|---|---|
| a known code no longer wins over its remap | prefers a known code as typed over its remap |
| remap tried on any text (no AZERTY gate) | remaps only text that shows AZERTY characters, even toward a known bag |
| no label-format fallback | the four `normaliserCode` S-0001 / S-1401 / Caps Lock / lower-case tests |
| no reset after a slow key | ignores slow typing; starts over after a slow key |
| a burst typed in a field is taken | leaves a burst that starts inside a focused field to that field |
| any BarcodeDetector accepted, `qr_code` not checked | is false when qr_code is not among the supported formats |
| next detection scheduled before the answer | reads every 200 ms, one detection at a time |
| field kept during the Oui / Non question | unmounts the field while the Oui / Non question is open |
| `IgnorerScans` removed | swallows a scan while the question is open |
| window listener on while a scan is written | listens to the window only while no scan is being written (superseded by the review fixes: the listener now stays on and swallows, see below) |
| camera button always rendered | shows the camera button only where the browser reads QR codes |

The review fixes' guards and their red runs are listed under "Review fixes" at the end.

---

## J0: tooling and runbook

Nothing was run against the VPS. The workbook is still unfilled (v2-3: "Collées au box" and
"Collées au local" empty on all 79 rows), so today's dry run refuses with "79 problem(s), of
which 79 product row(s) without Collees counts", as it should.

### What was built

**`deploy/stock-j0.py`**

- Bags at the box get `plan_id = 'J0'`; local bags and special bags (small bud, trim) get
  none.
- Label IDs from **S-1401** up are refused at validation (the CRM's own range, 0738), and again
  inside the SQL before anything is written. `--crm-floor N` if the VPS counter ever moves.
- A product name on **two rows** is warned about (dry run and generation) with both ID ranges,
  batches, categories and stuck counts, and the dry run labels each row apart (today: SMALL
  BUD OG, rows 7 and 25). Both rows become one variety; writing 0 and 0 on a row leaves it out.
- `--expect-bags N --expect-grams G` refuse to write the file (exit 3) unless the workbook
  gives exactly Lukasz's paper count. The dry run prints the exact values to pass.
- Column headers are checked (a column inserted or moved by hand is refused, not read as the
  wrong number); numbers typed as text ("12") are read, anything else ("douze") is reported
  with its row.
- The dry run lists the rows where "Collées au box" differs from "Comptage Karol (box)".
- The generated file carries the workbook's name and sha256, and the tool prints the file's own
  sha256, so the copy on the VPS can be checked.
- **One file, two runs**: both runs insert inside the transaction and print three listings
  (this import's bags per place, the bags already in the CRM that J0 counts too, the
  `app.lignes_sans_sac()` lines); without psql variables the file then `ROLLBACK`s (the
  rehearsal); with `-v executer_j0=1` it calls `app.j0_stock(<date>, 'Lukasz')` and
  `COMMIT`s. No `sed` on the VPS any more. An unset, false, misspelt (`executer_J0`) or
  unreadable (`oui`) variable rehearses; only a true boolean imports (checked against the
  local psql).
- The positional workbook argument stays: the file Lukasz returns is used as is, after being
  copied next to v2-3 in `docs/reference/sources/`.

**`deploy/stock-j0.md`**: rewritten as the runbook: what changed, exactly what Lukasz fills,
the pre-flight checklist, then Step 1 (dry run), Step 2 (the one checked command), Step 3
(backup, copy, sha256, rehearsal, Lukasz approves the listing), Step 4 (the import), Step 5
(verify in the CRM, including the Plan tab and a scan of a stuck label), the guards, and how
to check the tool.

**`docs/etiquettes/generer.py`**: `--zebra-tous` writes every bag's Zebra label in ID order
(`etiquettes-zebra-tous.pdf`, page N is S-N, so the print dialog's page range picks a batch),
then runs the same ZXing and OpenCV verification; `--sortie <file.pdf>` writes any format
elsewhere. **`docs/etiquettes/README.md`** (new): the ID ranges (S-0001 to S-1393 pre-printed,
S-1394 to S-1400 unused, S-1401 up for the CRM), the files, the commands, printing, and the
scanner settings. A stray `docs/etiquettes/__pycache__/` from the earlier run was removed.

### Tests and checks

- `python deploy/stock-j0.py --selftest`: **SELFTEST PASSED** (cases 1 to 12: all-or-nothing,
  label and product mismatch, Sacs à part, missing weights, `--taux`, the file's shape,
  `plan_id`, the S-1401 floor, the two-row warning, moved columns and text numbers, `--expect-*`).
- **Every new guard proved red** on a scratch copy of the tool (the real file never changed):

| Bug re-introduced | Red selftest case(s) |
|---|---|
| no `plan_id` at all | 3.3, 8.1, 8.4 |
| `plan_id` 'J0' on local and special bags too | 8.2, 8.3, 8.4 |
| `plan_id` column written as NULL | 3.3, 8.1 |
| no S-1401 floor in validation | 9.1, 9.3 |
| no S-1401 floor in the SQL | 9.4 |
| no two-row warning | 10.2, 10.2b, 10.4 |
| dry run without the two-row warning | 10.4 |
| header check off | 11.1 |
| `--expect-bags` ignored | 12.3 |
| `commit;` in the rehearsal branch | 7.4 |
| the variable defaults to on | 7.3b |

- **End to end against the local database** (shared stack, nothing left behind: before and
  after, 5 J0 rows, 100 bags, 27 ledger rows). A scratch copy of v2-3 was filled the way Lukasz
  would (box = Karol's count, 2 at the local, the "non en vente" rows at 0 and 0, the 8 stuck
  labels without weight in "Sacs à part" as `reste`, one small bud bag):
  - dry run: 1122 bags (968 box, 153 local, 1 special), 314460 g; `--expect-bags 1121` refused
    with exit 3; the right numbers wrote the file;
  - as is, on a database where J0 already ran: refused by the guard ("J0 was already written"),
    nothing written;
  - rehearsal (the local J0 rows hidden inside the file's own transaction): summary 968 Au box
    (270250 g), 153 En stock local (44090 g), 1 small bud (120 g), matching the dry run; empty
    listing; `ROLLBACK`;
  - import branch (a scratch copy with `commit;` replaced by `rollback;`): `app.j0_stock`
    wrote 82 rows; the 968 box bags all carry `plan_id` 'J0'; **0 bags "à déposer"**; rolled
    back.
- `python docs/etiquettes/generer.py --zebra-tous --sortie <scratch>/etiquettes-zebra-tous.pdf`
  (about 12 minutes on this laptop, 1.9 MB): "1393 étiquettes, S-0001 à S-1393", then
  "OK: 1393 étiquettes sur 1393 pages, chaque QR relu par ZXing et Aruco et égal à son ID,
  aucune lecture fausse" (OpenCV's classic detector alone misses 975 of them at the verifier's
  render size, which the verifier reports and tolerates since two other decoders read every
  label). The PDF is not committed (rebuilt on demand, README).

---

## What Lukasz still has to fill or decide (J0)

In a copy of `etiquettes_liste_v2-3.xlsx` (any file name), without inserting, moving or
renaming columns:

1. **"Retour collage", all 79 product rows (rows 2 to 80)**: "Collées au box" (column I) and
   "Collées au local" (column J). Zero is valid, an empty cell is refused. Labels are stuck in
   ID order from "Premier ID", box first, then local continuing where the box ended, none
   skipped (the tool derives each bag's ID from the counts). A label damaged or skipped while
   sticking must be reported before generating.
2. **A "Sacs à part" sheet** (header `ID sachet | Type | Poids pesé (g)`), one row per bag:
   - every stuck label **without a printed weight** (20 labels: FLEURS FRAGMENTEES S-1259 to
     S-1263, TRIM S-1334 to S-1338, TRIM FERMIER S-1339 to S-1343, TRIM SOLEIL S-1349 to
     S-1353): type `reste`, the weighed weight;
   - a bag whose real weight differs from its label: type `reste`, the weight;
   - at most one leftover `small bud` and one `trim` bag per variety, with its weight.
3. **Decisions**: the J0 date; whether SMALL BUD OG "non en vente" (row 25, S-1008 to S-1027,
   no batch) and HARLEQUIN POP "non en vente" (row 23, S-0968 to S-0987) count as sellable stock
   (to leave a row out, 0 and 0); that the product names are exactly the Réf. CBDOO of the CRM
   and the site (seven carry a brand prefix, for example "WeNeed | TARMAC"); the paper count of
   bags (and of grams if he has one), which becomes `--expect-bags` / `--expect-grams`.
4. **Labels**: whether he sticks the A4 sheets (all 1393 ready) or the Zebra 98 x 150 labels
   (`--zebra-tous` now builds all 1393).
5. **After the rehearsal**: approve, line by line, the listing of validated lines J0 will
   count on top of the bags, then give the go for the import.

---

## VPS steps

- **P1-12**: standard front redeploy only. `deploy/Caddyfile` already sends
  `Permissions-Policy: camera=(self)`, which `getUserMedia` needs; the site is https.
- **J0**: nothing now. When Lukasz returns the sheet, `deploy/stock-j0.md` Steps 1 to 5, with
  his explicit go before Step 4 (real data):

```
python deploy/stock-j0.py docs/reference/sources/etiquettes_liste_v2-4.xlsx --date <J0> --dry-run
python deploy/stock-j0.py docs/reference/sources/etiquettes_liste_v2-4.xlsx --date <J0> --expect-bags <N> --expect-grams <G>
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 '/opt/lumecav/bin/lumecav-backup.sh && ls -lh /var/backups/lumecav/ | tail -3'
scp -i ~/.ssh/lumecav_vps deploy/stock-j0.sql root@72.62.233.218:/tmp/stock-j0.sql
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 'sha256sum /tmp/stock-j0.sql'
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 'docker exec -i supabase-db psql -U postgres -P pager=off < /tmp/stock-j0.sql'
# Lukasz approves listings 2 and 3, then gives the go. A fresh backup, then the import:
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 '/opt/lumecav/bin/lumecav-backup.sh && ls -lh /var/backups/lumecav/ | tail -3'
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 'sha256sum /tmp/stock-j0.sql'
ssh -i ~/.ssh/lumecav_vps root@72.62.233.218 'docker exec -i supabase-db psql -U postgres -P pager=off -v executer_j0=1 < /tmp/stock-j0.sql && rm /tmp/stock-j0.sql'
# Compare the import's listings 2 and 3 with the approved rehearsal (deploy/stock-j0.md, Step 4).
```

  Ordering: after 0738 (the S-1401 counter) and 0739 (the box plan reading `plan_id`) are
  deployed, and after the P0-2 test-data cleanup (the ops lane's order).

---

## Changes needed in files I do not own

1. **`src/screens/stock/Stock.tsx`** (plan-box lane, optional, scout P1-12 item 4): the
   "Sac entamé" label field stores the ID as typed, so a scanned label from a US-layout scanner
   would be saved as `S)&'(à` instead of S-1450. Minimal fix, same rule as screen M (only the label format
   corrects, a legacy ID is kept as typed):

```tsx
// with the other imports
import { normaliserCode } from '@/lib/scan';

  async function enregistrerEntame() {
    const poids = Number(entame.poids);
    // A scanned label: control characters dropped, "s-1450" or a US scanner's AZERTY text read as S-1450.
    const sachetId = normaliserCode(entame.id);
    if (!sachetId || !poids || poids <= 0) {
      toast('Sachet et poids (plus de 0) obligatoires');
      return;
    }
    try {
      await sacEntame.mutateAsync({ ref, poids, sachetId });
      setEntame({ id: '', poids: '' });
      toast(`Sac entamé ${sachetId} : + ${poids} g ${ref}, ligne Inventaire écrite`);
    } catch (e) {
      erreur(e, 'Enregistrement impossible');
    }
  }
```

   and on its `<input type="text" placeholder="étiquette du sachet" ...>` add
   `autoComplete="off" spellCheck={false} autoCapitalize="characters"`.

2. **`docs/gaps.md` / `HANDOFF.md`** (orchestrator): P1-12 is done in the CRM (field, wedge
   scanner, camera on Android Chrome); what remains is the hardware choice (P2-5: a 2D QR
   scanner, keyboard mode, AZERTY, Enter suffix) and, for iPhone camera scanning, a decision on
   a QR library. J0: tooling ready and checked end to end locally; blocked only on Lukasz's
   filled sheet and go (list above).

3. **`docs/reference/sources/README.md`** (at J0 time, whoever runs it): add the returned
   workbook (`etiquettes_liste_v2-4.xlsx`) and its checksum next to v2-3.

No change is needed in `src/components/index.ts` (ChampScan is imported by path), in
`package.json` (no dependency), or in any migration.

---

## Questions for Lukasz

1. Which handheld scanner will LUMECAV use? It must read QR codes (a "2D" scanner), work as a
   keyboard (USB or Bluetooth), be set to the French AZERTY layout, and send Enter after each
   code.
2. Which phone does LUMECAV use? Camera scanning works in Chrome on Android; on an iPhone it
   would need a small QR-reading library. OK to add one if needed?
3. The J0 items above: the filled "Retour collage", the "Sacs à part" sheet, the J0 date, the
   two "non en vente" rows (SMALL BUD OG row 25, HARLEQUIN POP row 23), the Réf. CBDOO names,
   the paper count, A4 or Zebra labels, then the approval of the rehearsal listing and the go.

---

## Known limits

- A 1D laser scanner cannot read QR codes at all; the field then only helps typing.
- Camera scanning only where the browser has `BarcodeDetector` with `qr_code` (Chrome on
  Android, ChromeOS, macOS). Not Chrome on Windows, not Safari on iPhone.
- A burst typed while focus sits on a button has its spaces and closing Enter cancelled from
  its second character on (review fixes). A space as the very first character of a burst
  cannot be told from a person pressing Space; no bag ID starts with one.
- The AZERTY correction covers the S- label format and bags the CRM already knows. A new,
  unknown non-S- code from a US-layout scanner is sent as typed and answered "Étiquette
  inconnue"; the fix is the scanner setting.
- Neither the field nor the camera was exercised in a browser here (rule: no rendering). The
  logic is covered by the pure tests and the markup by the text guards; the first real check
  is LUMECAV scanning one label on the VPS after the redeploy.
- J0 derives each bag's ID from the counts (Premier ID + n): a label skipped while sticking
  cannot be expressed and must be reported before generating.
- `case_spacing_warnings` flags names that differ only by case or spacing; exact duplicates are
  handled by the separate two-row warning.
- Between the approved rehearsal and the import, a line validated or a bag printed would be
  counted by J0 without Lukasz having seen it. The import prints the same listings inside its
  own transaction and the runbook has them compared, with a fresh backup to restore; it does
  not refuse by itself. A stricter option, not built: the rehearsal prints a fingerprint of
  listings 2 and 3 and the import refuses unless it is passed the same one.

---

## Review fixes

Two reviewers returned 1 major and 10 minor findings. All 11 were fixed; none was judged
wrong. No migration (none needed), no grant, no file outside this lane touched.

| # | Severity | Finding | Fix | Guard, proved red |
|---|---|---|---|---|
| 1 | major | `stock-j0.py`: a "Sacs à part" row with an empty "Poids pesé" was accepted on a label with a printed Grammage, and silently took that weight | `validate()` refuses an empty "Poids pesé" on every "Sacs à part" row, whatever the label says (the check moved out of the `not has_weight` branch) | selftest 13.1 (small bud, weighted label) and 13.2 (reste, weighted label) red with the old condition restored exactly; 13.3 and 13.4 (a weighed row is accepted and its weight used) and 13.5 (unweighted label, still refused) stay green |
| 2 | minor | `traiterTouche` emptied the buffer on any Ctrl key, and Windows reports AltGr as Ctrl: `QR-WeNeed \| TARMAC-SM` typed on the page gave ` TARMAC-SM` | a modifier pressed alone changes nothing; a key with Ctrl and Alt and one character (AltGr) joins the code; a real Ctrl or Cmd shortcut now drops the whole burst (`ignorer`) instead of keeping its tail; the unused `vider()` was removed | "keeps an AltGr character inside a burst" red when AltGr is not recognised, and when modifier keys are not skipped first; "drops the whole burst on a real Ctrl shortcut" red with the old empty-the-buffer behaviour |
| 3 | minor | `ChampScan`: a scan typed while the previous one was being written stayed in the field and was glued to the next (`S-0002S-0003`); the window listener was off then, so a burst's Enter could press a focused button | a code that arrives while busy is not sent: the field is emptied and a toast says "Scan de S-0002 ignoré : le scan précédent s'enregistre, rescanne-le"; the window listener stays on while busy and swallows the burst with the same toast (its Enter cancelled). Chosen over a queue: in "Sachet vide" mode the first scan may open the Oui / Non question, which unmounts the field and would lose a queued code silently | "empties the field on a scan that comes while busy" red with the old `if (!code \|\| occupe) return;`; "keeps listening while a scan is written" red with the old `useRafaleScan(!occupe, ...)` |
| 4 | minor | a printed Grammage of 0 or less was accepted | `validate()` refuses it on every stuck label | 14.1 (0 g) and 14.2 (-250 g) red without the check; 14.3 (250 g) stays green |
| 5 | minor | two rows with overlapping ranges passed; the dry run counted the shared label twice | `validate()` refuses a label already counted by another row, and separately any two rows whose Premier ID..Dernier ID ranges overlap (whatever the names). The real v2-3 has no overlap: its dry run still reports exactly its 79 unfilled rows | 15.1 red without the range check, 15.2 red without the per-label check; 15.3 (adjacent ranges) stays green |
| 6 | minor | a line break in a product name broke out of its `--` comment line in the SQL | a product name, or a stuck label's batch, holding a line break or control character is refused with its row; workbook text in comment lines goes through `commentaire()`, which turns control characters into spaces (psql was checked to ignore a backslash inside a `--` comment) | 16.1 (name refused), 16.2 (the comment stays one line even unvalidated), 16.3 (batch refused) each red without its fix; 16.4 (`WeNeed \| TARMAC` accepted) stays green |
| 7 | minor | Step 4 took no fresh backup and the import printed no listing | Step 4 starts with a backup and a sha256 check; the listings moved before the `\if`, so the import prints them inside its own transaction; the runbook has them compared with the approved rehearsal, with the restore path | 7.8 red when the lines listing is only in the rehearsal branch |
| 8 | minor | the checklist missed the P0-2 cleanup, and "the listing is exactly what J0 adds" was wrong: `app.j0_stock` also counts every other non-Vide bag | checklist items for P0-2 and for 0738 and 0739; a new listing 2, "Bags already in the CRM that J0 counts too", with the `sacs` rule of `app.j0_stock` (0729: a Réf. CBDOO, not Vide, a special bag only when labelled on J0); Lukasz approves listings 2 and 3; the runbook now says J0's stock is listings 1 + 2 + 3 | 7.9 red when listing 2 loses the J0-date rule. Checked end to end locally (below): after `app.j0_stock` the ledger equals listing 1 + listing 2 for all 80 references (0 off) |
| 9 | minor | a space inside a burst (special bag IDs) pressed a focused button on its keyup, "Non" included during the question | `TamponScan.enRafale()` and `bloquerTouche()`: the listener cancels a space, Enter or Tab typed outside a field while a burst is under way (asked before the key joins the buffer). Cancelling the keydown stops the button's activation | "cancels a space inside a burst and its closing Enter on a focused button" red when nothing is blocked and when the space is let through; "never holds back a key a person presses on a button, nor anything typed in a field" red when the field check or the 50 ms delay is dropped; the listener text guard red with the old `if (code) e.preventDefault();` |
| 10 | minor | mixed register on screen M ("Scannez", "Visez") | "Scanne ou tape un ID", "Vise le QR du sachet : il est lu tout seul.", and the camera errors in `src/lib/scan.ts` in "tu" too ("tape l'ID ou utilise le lecteur", "Autorise", "Ferme-la"). The mockup's own lines were checked ("Réponds à la question du sachet scanné.", "Scanne-le d'abord Au local."). `src/lib/medias.ts` (not this lane's, used by other screens) keeps its wording | "says tu to LUMECAV" red with "Scannez ou tapez un ID" restored |
| 11 | minor | the README said the all-bags Zebra PDF rebuilds in about a minute | "about 12 minutes on the laptop including its verification, 1.9 MB" | doc only |

### Files changed in this pass

`deploy/stock-j0.py`, `deploy/stock-j0.md`, `src/lib/scan.ts`, `src/components/ChampScan.tsx`,
`tests/scan-code.test.ts`, `docs/etiquettes/README.md`, `docs/wave14/scan.md`. `Scan.tsx` did
not need to change (the busy handling lives in the field).

### How it was checked

- `python deploy/stock-j0.py --selftest`: SELFTEST PASSED (cases 1 to 16). A scratch
  mutation script ran 9 mutations on a copy of the tool (the real file never changed), each
  turning its named cases red as listed above.
- `./node_modules/.bin/vitest run tests/scan-code.test.ts`: 55/55. With
  `tests/scan-annuler.test.ts` and `tests/stock.test.ts`: 141/141 against the local database.
  A scratch script applied 11 mutations to the real `scan.ts` and `ChampScan.tsx`, ran vitest
  after each, and restored the files byte for byte (checked); each mutation turned the named
  test red. The earlier "burst typed in a field" guard was re-proved red, since
  `traiterTouche` changed around it.
- `./node_modules/.bin/tsc --noEmit`: 0 errors in the whole tree at the time of the run.
  `./node_modules/.bin/eslint` on `scan.ts`, `ChampScan.tsx`, `Scan.tsx`, `scan-code.test.ts`:
  clean.
- Real workbook: `python deploy/stock-j0.py --date 2026-10-06 --dry-run` on v2-3 still refuses
  with "79 problem(s), of which 79 product row(s) without Collees counts": the new checks add
  no false error (no overlap, no Grammage at or below 0, no control character in it).
- End to end against the local database, with a scratch copy of v2-3 filled the way Lukasz
  would and a "Sacs à part" sheet (9 rows): dry run 1122 bags (968 box, 153 local, 1 special),
  311420 g; the generated file, as is, was refused by "J0 was already written"; the rehearsal
  (local J0 rows hidden inside the file's own transaction) printed listing 1 (968 bags /
  270250 g, 153 / 41050 g, 1 small bud / 120 g: the dry run's total), listing 2 (6 rows of seed
  bags, 29 bags, 9750 g), listing 3 (empty), then rolled back; the import branch (its
  `commit;` replaced by `rollback;` in the scratch copy) printed the same listings,
  `app.j0_stock` wrote 83 rows, all 968 box bags carried `plan_id` 'J0', and the ledger equalled
  listing 1 + listing 2 for every one of the 80 references (321170 g). Local counts identical
  before and after: 5 J0 rows, 100 bags, 27 ledger rows, 4 references, 24 journal rows.
- No browser, no screenshot, nothing on the VPS.
