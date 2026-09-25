# Wave 10, lane OCR-UI: real invoice reading on screen C (steps 20-21)

Date: 2026-09-25. Nothing committed, nothing deployed, no database reset. The only file
edited is `src/screens/commandes/FicheCommande.tsx`. After the review fixes at the end of
this report the diff is 143 insertions, 42 deletions (`git diff --stat`); `git diff -w`
shows the fixtures picker only re-indented inside the new `ai.reel ? ... : ...`.

## What changed

Line numbers in this section are those of the first pass. The review fixes (last section)
moved everything after line 154 down by about 11 lines; that section gives current ones.

The six steps of `docs/ocr-connexion-report.md` "FicheCommande change still to make":

1. **Imports.** `useRef` added to the React import (line 1); `import { ai, mimeDocument } from
   '@/adapters/ai'` (line 27); `import { useFactureLue } from '@/hooks/lecture'` (line 59).
2. **State in `BlocFacture`.** `const factureLue = useFactureLue()` (line 681), `factureReelle`
   (line 685) and `inputFacture` (line 686), declared with the other hooks, before the
   `if (!fiche.data) return null` early return.
3. **`uploaderFactureAction`** (line 706). When `ai.reel`, it returns early on no file, calls
   `factureLue.mutateAsync({ cmdId: c.id, fichier: factureReelle })`, toasts
   "Lecture impossible : saisir la Date facture à la main" when the result is `illisible`
   (line 711), clears the chosen file on success, and toasts the error message otherwise.
   On error the file stays chosen, so a second click sends it again. The fixtures branch
   below it is untouched.
   Added, same as `NouvelleCommande.choisirFichierReel`: `choisirFactureReelle` (line 729)
   refuses anything `mimeDocument` does not accept ("Format non pris en charge : PDF, JPEG,
   PNG ou WebP") before anything is stored, so a wrong file never reaches storage or the
   Edge Function.
4. **Upload block** (line 828). `ai.reel ?` a hidden `<input type="file"
   accept="application/pdf,image/jpeg,image/png,image/webp">` that feeds
   `choisirFactureReelle`, the `.drop` button "Déposer la facture (PDF ou photo)" that clicks
   it, and once chosen `<span className="file">{factureReelle.name}</span>` with the same
   `changer` link (`.lnk`, disabled while reading) `:` the old variante picker, unchanged.
   Added under it, as on B1 and F: `<p className="wait">Lecture en cours...</p>` while the
   mutation is pending (line 895). A real read takes 3 to 9 s (ocr-connexion-report.md), and
   without it nothing on screen moved. In fixtures mode `isPending` is always false, so it
   never shows.
5. **Step 20 `Btn`** (line 903): `actif={Boolean(ai.reel ? factureReelle : factureVariante) &&
   !factureLue.isPending}`. In fixtures mode this reduces to the old `Boolean(factureVariante)`.
6. **File chips.** New `ChipFichier({ chemin, cmdId, champ })` component (line 142), next
   to the existing `ouvrirFichier` helper: `<span className="file" title={chemin}>` + name +
   `<button className="op">ouvrir</button></span>`, the exact markup of the devis chip and
   of `FileField`'s chip. The name printed is the last path segment when the value sits
   where the CRM stores that field for that order (`commande/{cmdId or nouvelle-*}/{champ}/
   {name}`), the value unchanged when it has no slash (fixture or seed name), and the full
   path otherwise, so a value written around the upload stands out. (The first pass
   printed `chemin.split('/').pop()`; a later edit added the `cmdId`/`champ` check without
   updating five callers, which the review caught. See Review fixes, finding 1.) Used for:
   - `devis_fichier` in the header (line 211), which already had `ouvrir` and now prints the
     name only;
   - `facture_fichier` in Facture mode (line 783) and in Devis mode (line 794).

   Same defect, same file, so the same fix: `preuve_virement` (line 647), the avoir
   `fichier` (line 996) and `tracking_capture` (line 1119). All three are written by
   `FileField`, which always stores `commande/{id}/{field}/{name}`, so they printed the full
   path in every mode. Where the old code printed an empty chip for a null value (redacted
   by `commande_lisible` for a viewer without A), the new code prints nothing.
   A fixture or seed name has no slash and prints unchanged.

Everything else in `BlocFacture` (double check table, `lireDoubleCheck`, the illisible date
input, avoirs) is untouched: `c_facture_lue` writes the same columns and the same écart JSON
as `c_facture`.

## Call chain, checked end to end by reading and by a rolled-back probe

1. `choisirFactureReelle` -> `mimeDocument` (src/adapters/ai.ts:104): PDF, JPEG, PNG or WebP
   only, matching both the Edge Function's `MIMES` (lire-document/index.ts:54) and the
   bucket's `allowed_mime_types` (0714).
2. `useFactureLue` (src/hooks/lecture.ts:18) runs in parallel:
   - `storage.upload('commande', cmdId, 'facture', file)` -> `cheminFichier` -> path
     `commande/CMD-2026-013/facture/<name>`, bucket `fichiers`, `upsert: true`. Storage RLS
     (0710) needs `app.peut_voir('A')` for the `commande/` prefix;
   - `ai.lirePiece('facture', file)` -> `N8nAiDriver.appeler` -> `functions.invoke
     ('lire-document', { type: 'facture', nom, mime, data })`. The function accepts
     `facture` for edit right on B or C (index.ts:62-66). A 502/504 with `{ erreur }` becomes
     `{ illisible: true }`; any other error throws.
3. `supabase.rpc('c_facture_lue', { p_cmd_id, p_fichier, p_date, p_lignes, p_illisible })`.
   Live signature from the local database, identical names and order:
   ```
   p_cmd_id text, p_fichier text, p_date date, p_lignes jsonb, p_illisible boolean
   ```
   `p_lignes` is mapped to `{ ref, q, p }`, which is exactly what the SQL reads
   (`e ->> 'ref'`, `v_lue -> 'q'`, `v_lue -> 'p'`, 0719 lines 311-316). The hook's
   `illisible` result (`lu === null || lignes.length === 0`) matches the SQL's `v_illisible`
   (line 274), so the toast fires exactly when the database took the illisible path.
4. `onSuccess` invalidates `CLE_COMMANDES`, `CLE_COMMANDE(cmdId)` and the Parcours, so
   `BlocFacture` (screen C and screen U step 20/21, EcranEtape.tsx:100) re-reads
   `commande_lisible`, which returns `facture_fichier` to A holders.

Probe, as Karol at aal1, inside `BEGIN ... ROLLBACK`, with exactly the hook's payload:
```
 karol_peut_stocker  -> t        (app.fichier_lisible('commande/CMD-2026-013/facture/Facture_GV.pdf'))
 karol_edite_c       -> t        (peut_modifier_ecran('C'), what lire-document asks)
 c_facture_lue(... p_lignes => '[{"ref":"TARMAC","q":8,"p":0.42}]', p_illisible => false) -> ok
 commande_lisible: facture_fichier = commande/CMD-2026-013/facture/Facture_GV.pdf | OK | 2026-09-13
 ligne: Tarmac | OK | Oui
ROLLBACK
```
The view hands back the full storage path, which is why the chips needed the file name fix.
Afterwards `CMD-2026-013` still reads `facture_fichier` null, `double_check` null.

## Step-up (MFA) interplay

- `app.exiger_aal2()` is called only by `s_acces_impl` and `c_annuler` (0715). `c_facture_lue`,
  storage RLS and `lire-document` do not require aal2. The probe above ran at `aal1` and
  succeeded, so `declencherStepUp()` in `useFactureLue` (lecture.ts:35) cannot fire today. It
  is harmless and matches the `rpc()` helper in commandes.ts:34.
- If a later migration puts aal2 on `c_facture_lue`: the upload and the OCR run first, then
  the RPC answers "MFA requise", the hook opens the step-up overlay (MfaPortail), and the
  screen toasts the message. The file stays chosen (no `setFactureReelle(null)` on error), so
  after the TOTP code a second click works, at the cost of a second upload (same path, upsert)
  and a second OCR call.

## Other files printing a stored path raw as a `.file` chip (listed, not edited)

Stored by `FileField` or `storage.upload`, so the value is `{entity}/{id}/{field}/{name}`:

| File:line | Value |
|---|---|
| `src/screens/transverse/EcranEtape.tsx:222` | `c.devis_fichier` (screen U step "Devis", no `ouvrir`) |
| `src/screens/reception/ReceptionCommande.tsx:139` | `r.photo_carton` |
| `src/screens/reception/ReceptionCommande.tsx:146` | `r.photo_etiquette` (Receptions.tsx:218 already does `.split('/').pop()`) |
| `src/screens/reception/Litiges.tsx:118` | `l.photo_produit` |
| `src/screens/produits/FichesProduit.tsx:147` and `:263` | `ligne.photoProduit` (`photo_produit`, hooks/produits.ts:187) |

Not a storage path today, noted for completeness: `r.video` (Litiges.tsx:120, and
`VideoFichier` in Receptions.tsx:421) is a name set by the video RPC, not an upload.

Printed raw as plain text, not as a chip: the Suivi detail strings in
`src/domain/parcours.ts` (lines 505, 539, 584, 638, 783, 951: devis, preuve de virement,
vidéo, analyse, facture, vidéo), and the Journal, since `c_facture_lue` passes `p_fichier`
to `app.jl` as the new value (0719 line 296).

## How it was verified

First pass (11:56). This no longer held after the 12:11 edit to `ChipFichier`; the current
output is in Review fixes.

```
$ npx tsc --noEmit ; echo "tsc exit: $?"
tsc exit: 0

$ npx eslint src/screens/commandes/FicheCommande.tsx
ESLint: No issues found
eslint exit: 0

$ npx vitest run tests/ai-lecture.test.ts
 ✓ tests/ai-lecture.test.ts (10 tests)
 Test Files  1 passed (1)
      Tests  10 passed (10)
```

`git diff -w` on the upload block shows only additions around the old picker (the
`ai.reel` branch, the wrapping fragment, the wait line) and the one changed `actif`
expression. Not rendered in a browser (no rendering by rule); the real branch is reachable
only with `VITE_AI_DRIVER=n8n` and `lire-document` configured.

## Open risks

1. **Lines read but no date: the date can never be entered.** When n8n returns lines but no
   `dateFacture` (or a malformed one, which `interpreterPiece` drops), `c_facture_lue` stores
   `date_facture = null` with `double_check` OK or écart. `c_date_facture_manuelle` then
   refuses, and the screen only shows the date input when `double_check = 'illisible'`.
   Probe (rolled back, confirmed nothing persisted):
   ```
   c_facture_lue('CMD-2026-013', 'commande/CMD-2026-013/facture/f.jpg', null, '[{"ref":"Tarmac","q":8,"p":0.42}]', false)
   -> double_check OK, date_facture (null)
   c_date_facture_manuelle('CMD-2026-013', '2026-09-13')
   -> ERROR: Saisie manuelle réservée à une facture illisible
   ```
   Fix is SQL, outside this lane: let `c_date_facture_manuelle` accept `date_facture is null`
   (then widen the UI condition at FicheCommande.tsx `c.double_check === 'illisible' &&
   !c.date_facture` to `!c.date_facture`), or have `c_facture_lue` treat a null `p_date` as
   the illisible path.
2. **Orphaned or overwritten files.** Upload and OCR run in parallel. If the read throws
   (for example 503 "Lecture de documents non configurée" when the function has no secret)
   or the RPC fails, the uploaded object stays in storage with no column pointing at it.
   With `upsert: true`, replacing an invoice by a file of the same name overwrites the object
   the current `facture_fichier` points to, even if the RPC then fails.
3. **`ouvrir` on seed names.** Seed and fixture names (`Facture_GV_2026-071.pdf`,
   `virement_009.pdf`) have no storage object: `storage.url` falls back to `getPublicUrl` on a
   private bucket and opens an error page. The devis chip already did this before this lane.
   It goes away once the demo data is cleared.
4. **Access mismatch, theoretical.** `lire-document` accepts a facture for edit right on B or
   C, `c_facture_lue` needs C, storage needs A (view). Today every C editor (Lukasz, Karol,
   Admin) holds A, so nobody is caught in between.
5. **Disabled reason while reading.** During a pending read the step 20 button's `title` is
   still "Charger un fichier d'abord"; the "Lecture en cours..." line is what tells the user.
6. **Driver switch.** `deploy/deploy.sh` must set `VITE_AI_DRIVER=n8n` only once the function
   and its secret are live on the VPS (ocr-connexion-report.md, deploy section). Until then
   the fixtures picker stays, unchanged.

## Review fixes

Second pass after independent review, same lane, same single file. All line numbers below
are current, in `src/screens/commandes/FicheCommande.tsx` unless named otherwise.

### Findings 1 and 3 (blocker, same defect): `ChipFichier` callers did not compile. Fixed.

Real. Reproduced before touching anything: `npm run typecheck` failed with TS2739 at
(652,37), (788,35), (799,20), (1001,35) and (1124,42), `Type '{ chemin: string; }' is
missing the following properties ... cmdId, champ`. At runtime (`vite dev`, or
`deploy.sh`'s plain `vite build`) `champ` was undefined, so those chips printed the full
storage path.

Fix (a) of the review, which keeps the stricter check: every caller now passes the order id
and the folder the value is stored under, which is the `field` its writer uses.

| Line | Chip | `champ` | Writer |
|---|---|---|---|
| 227 | `devis_fichier` | `devis` | NouvelleCommande `storage.upload('commande', brouillonId, type, ...)` |
| 663 | `preuve_virement` | `preuve_virement` | `FileField field="preuve_virement"` (line 632) |
| 799, 810 | `facture_fichier` | `facture` | `useFactureLue` (lecture.ts:22), NouvelleCommande in Facture mode |
| 1018 | avoir `fichier` | `avoir` | `FileField field="avoir"` (line 1040) |
| 1142 | `tracking_capture` | `tracking_capture` | `FileField field="tracking_capture"` (line 1130) |

B1 stores under `commande/nouvelle-{uuid}/...`, which `ChipFichier` already accepts. The
server never moves or checks these paths (the only path rule in `supabase/migrations` is
0710's `split_part(p_nom, '/', 1)`), so the stored value is exactly the upload path.
Checked the rule on the new name format with node, using the same `net()` as
`cheminFichier`: `commande/CMD-2026-013/facture/20260925130448_image.jpg` prints
`20260925130448_image.jpg`.

### Finding 2 (medium): lines read but no date, silent and unfixable. UI half fixed.

Real. Re-ran the rolled-back probe as Karol (aal2):
```
c_facture_lue('CMD-2026-013', 'commande/CMD-2026-013/facture/20260925111140_image.jpg', null, '[{"ref":"Tarmac","q":8,"p":0.42}]', false)
commande_lisible -> ...20260925111140_image.jpg | OK | (null)
NOTICE:  manual date refused: Saisie manuelle réservée à une facture illisible
ROLLBACK   (afterwards CMD-2026-013: facture_fichier, double_check, date_facture all empty)
```
In this file:
- Lines 832-838: the "Date facture" row no longer prints blank in that state. When an
  invoice is stored, the row is not on the illisible path and `date_facture` is null, it
  prints `<span className="orange">date non lue</span>`, the same orange as "lecture
  impossible". A read-only query found no current row in that state (`facture_fichier is
  not null and date_facture is null`: 0 rows), and the fixtures' `c_facture` always sets a
  date on its non-illisible path (0719:432), so nothing shows it today by accident.
- Lines 821-826: the manual date `onBlur` had no `catch`, so a refused save was an
  unhandled rejection with nothing on screen (there is no global mutation error handler in
  `src/lib`). It now toasts the RPC message, falling back to "Saisie impossible".

Not done, outside the lane:
- SQL: `c_date_facture_manuelle` (0708:1121, the live version) refuses anything but
  `double_check = 'illisible'`. Either accept `date_facture is null` whatever the double
  check, or have `c_facture_lue` take the illisible path when `p_date` is null.
- Once the SQL accepts it, widen the input condition at line 813 from
  `c.double_check === 'illisible' && !c.date_facture` to `!c.date_facture`. The input must
  not be offered before that, since every save would be refused.
- `src/hooks/lecture.ts:38`: return `sansDate: !lu?.dateFacture` so the screen can toast
  "Lecture impossible : saisir la Date facture à la main" in this case too.

### Finding 4 (medium): service failures recorded as an unreadable invoice. Real, not fixable in this lane.

Confirmed by reading. `lire-document/index.ts` answers `{ erreur, detail }` with 502 for an
n8n HTTP error (139), an oversized answer (145) or a non-JSON answer (155), and with 502 or
504 when n8n is unreachable or times out (166-167). `N8nAiDriver.appeler`
(src/adapters/ai.ts:176-182) returns any error body that has `erreur`, whatever the status;
`interpreterPiece` (ai.ts:131) turns it into `{ illisible: true, detail }`; `useFactureLue`
(lecture.ts:25, 32) keeps only `illisible` and calls `c_facture_lue` with
`p_illisible = true`, which returns before the double check loop and its step 22 Slack
(0719:300-305). The screen cannot tell the two cases apart, because the hook drops
`detail`. The fix belongs in `src/adapters/ai.ts` (throw on a non-2xx, return `{ erreur }`
only on a 200) or in `lecture.ts` (throw when `detail` starts with "service de lecture",
"délai dépassé" or "réponse"). With a throw, this screen's existing `catch` (lines 729-732)
toasts the message and keeps the file chosen for a retry, which is the wanted behaviour, so
no change is needed here.

### Finding 5 (medium): invoice overwritten with no backup, including through Retour. Overwrite fixed in lane, orphan cleanup not.

Real. `storage.upload` builds `commande/{id}/facture/{file.name}` and uploads with
`upsert: true` (src/adapters/storage.ts:43-46), so a second `image.jpg` replaced the bytes
the current `facture_fichier` points at, before `c_facture_lue` validated anything, and
Retour's inverse (0719:281) put back a path whose original bytes were gone.

Fix in this file, without touching the hook: `horodater(f)` (lines 156-165) returns the
chosen `File` renamed `{UTC yyyymmddhhmmss}_{name}` (same bytes, type and lastModified),
and step 20 passes `horodater(factureReelle)` to `factureLue.mutateAsync` (line 726). Every
upload therefore gets a new path, the previous invoice object is never touched, and Retour
restores a path that still holds the previous file. The chip shows the prefixed name, which
also records the upload time. Two uploads of the same name on the same order in the same
second cannot come from this screen (the button is disabled while a read is pending). The
chosen-file chip before upload still shows the original name.

Not done, outside the lane: a failed read or RPC still leaves the uploaded object behind,
and each retry now leaves a new one instead of overwriting the last (orphans, no data
loss). Deleting it from the screen was rejected: the path is computable, but if the RPC
committed and only its response was lost, the delete would remove the file the column
points at. The clean fix is in `lecture.ts` (upload after the read succeeds, or remove in a
`catch` around the read only). If `lecture.ts` later names files uniquely itself, drop
`horodater` here to avoid a double prefix. The same overwrite pattern exists, pre-existing
and out of scope, in every `FileField` upload (preuve de virement, avoir, tracking capture,
reception photos): all use the same upsert on `{field}/{file.name}`.

### Verification (current file)

```
$ npm run typecheck
> tsc --noEmit
typecheck exit: 0

$ npx eslint src/screens/commandes/FicheCommande.tsx
ESLint: No issues found
eslint exit: 0

$ npx vitest run tests/ai-lecture.test.ts
PASS (10) FAIL (0)

$ git diff --stat -- src/screens/commandes/FicheCommande.tsx
 1 file changed, 143 insertions(+), 42 deletions(-)
```
The typecheck is the guard that failed before the fix (5 x TS2739, quoted above) and passes
after it. Every database probe ran inside `BEGIN ... ROLLBACK` and was checked to leave
`CMD-2026-013` unchanged. Not rendered in a browser (rule); the real branch needs
`VITE_AI_DRIVER=n8n`. Nothing committed: the lane rules reserve commits for the
orchestrator.

### Open risks after this pass

1. The no-date case still cannot be completed: the user now sees "date non lue" but cannot
   type the date until `c_date_facture_manuelle` changes (SQL, outside the lane).
2. Service faults still take the illisible path (finding 4) until `ai.ts` or `lecture.ts`
   changes. The screen then asks for a hand-typed date and skips the double check.
3. Orphaned invoice objects accumulate on failed reads, one per attempt (finding 5).
4. `horodater` and a future fix in `lecture.ts` must not both prefix the name.
