# Wave 14, lane "secu": dates hidden from other roles, phones say why

Gap items: **P3-4/dates-visibles** and **W12-tel** (scout cluster `secui`). **P3-4/L-4** was
out of scope for this lane: only its exact bump plan is written (SECURITY_AUDIT.md section 7).

Nothing was rendered (no browser, no screenshot). Nothing was run against the VPS.

---

## Defaults applied (reversible)

- **Dates hidden from Gauthier and Jay** per the spec rule ("no who, no when"): the label
  dates, the expected delivery date and the three insert timestamps. Reversible per column by
  adding a screen letter to its `case when` in the view.
- **LUMECAV also loses `commande.created_at` and `avoir.created_at`.** Both are now A only,
  like `date_creation` and `avoir.date`, which 0713 already keeps from LUMECAV; LUMECAV has
  no screen A. This goes one step past the owner default (which names only Gauthier and
  Jay). No LUMECAV screen reads either value; the only reader is the avoir list's sort in
  `useCommande`, which needs an `id` tie-break (snippet 3). Reversible by adding `C` to the
  two `case when`.
- **Phones show why a button is grey** (wave 12 open question, option (a)): every disabled
  `Btn` under 760 px. The "Réservé à : ..." lines carry the class `reserve`, so switching to
  option (b) (reasons only, no "Réservé à") is one CSS rule inside the 760 px block:
  `.raison-tel.reserve { display: none }`. Desktop is unchanged either way.
- **Top bar "Retour" line only for a refusal of a named action** ("Impossible: ..."), not for
  the idle "Rien à annuler" nor the transient "Vérification en cours": the spec's rule is
  about a refused undo. Reversible in the TopBar snippet's one condition.

---

## P3-4/dates-visibles: migration 0742

`supabase/migrations/0742_vues_lisibles_dates.sql` runs `create or replace view` on the
three `*_lisible` views with 0713's exact column list, order and types, and changes only
these expressions (same `(select app.peut_voir(...))` pattern as 0713, evaluated once per
statement):

| Column | Kept for screens | Why (readers found by grep of `src/`) |
|---|---|---|
| `ligne.etiquettes_imprimees`, `sachets_etiquetes`, `etiquettes_recollees` | A G H I J L | J produces them (`Etiquettes.tsx`); G prints the "étiquettes imprimées" pill (`ReceptionCommande.tsx:362`); H locks the check once printed (`ControleQualite.tsx:299`); I's "Corriger cette étape" guard reads it (`peutCorrigerLitige`, `Litiges.tsx:153`); L lists labelled batches (`useBatchsStock`) |
| `commande.livraison_attendue` | A E F | same partition as `tracking`: E lists and sorts expected parcels by it |
| `commande.created_at` | A | same as `date_creation`; no screen reads it |
| `ligne.created_at` | A C G L | C and G list an order's lines in creation order (`useCommande`, `useReception`); L is the `date_creation_ligne` partition |
| `avoir.created_at` | A | same as `avoir.date` |

With the seeded matrix Gauthier (K O Q U) and Jay (N Q) lose every masked value; LUMECAV
(no screen A) also loses `commande.created_at` and `avoir.created_at` (A only, like
`date_creation` and `avoir.date`) and keeps the other five; Lukasz, Karol and Admin keep
every value. No Gauthier or Jay screen reads any of these columns (checked: K reads
`SELECT_LIGNE`, O reads `nom_propose`, Q reads `id, fournisseur_lu`), and no LUMECAV screen
reads the two timestamps it loses. On live the
Parcours is derived by the parcours Edge Function from raw rows (service role), so no step
moves; only the browser fallback (no edge runtime) sees the nulls, and it already degrades
for Gauthier since 0713 (`controle_le`).

**Not closed end to end yet.** On live the Parcours JSON still hands Gauthier the order's
expected delivery date (and tracking number) on his own product-sheet steps, from raw rows
(finding in snippet 2 below, `src/domain/parcours.ts`, not this lane's file). P3-4 is
closed in the views only until snippet 2 lands.

**Deviations from the scout plan**, found by reading the code: the label dates also go to
**G** (the pill on screen G would otherwise vanish for a G-only role) and **I** (the Litiges
correction guard reads `etiquettes_imprimees`), and not to M (no Scan code reads them).
`commande.created_at` is A only (the scout had A E F G, but it carries the same
information as `date_creation`, which is A only, and nothing else reads it). `ligne.created_at`
is A C G L (the screens that order by it) rather than the scout's list.

**Objects created or redefined:** `public.commande_lisible`, `public.ligne_lisible`,
`public.avoir_lisible` (views, redefined from their latest definition, 0713; no 073x/074x
migration of another lane touches them: checked at the end of the lane). The
`revoke all ... from public, anon, authenticated; grant select ... to authenticated` block of
0713 is restated unchanged. No function, no table, no data change.

**Grants to authenticated:** none new (SELECT on the three views, restated as in 0713).
`05_catalogue` stays green.

---

## W12-tel: a grey button says why on a phone, the menu scrolls to the current entry

### Reason line (Btn, ChoixMedia, top bar)

- `src/components/Btn.tsx`: the disabled rule moved into a private hook `useEtat` shared by
  `Btn` and a new exported component `RaisonTel`. When a reason exists, `Btn` renders
  `<span id=… class="raison-tel">reason</span>` after the button inside its existing wrapper
  `div`, and the button gets `aria-describedby` pointing at it (screen readers get the
  reason on every width). `title` is kept. New optional prop `raisonTel` (default `true`):
  `false` leaves the line to the caller. Backward compatible: an enabled button renders
  byte for byte the same markup as before (tested), and no caller changes.
- `src/index.css`: `.raison-tel { display: none }` next to `.why` (desktop: no box, so the
  mockup's layout is pixel identical and wave 4 X1 holds); inside the 760 px block
  `.raison-tel { display: block; font-size: 12.5px; color: var(--muted); margin-top: 4px; max-width: 34ch }`
  and `#top .outils .raison-tel { flex: 1 1 100%; max-width: none; margin-top: 0 }` (the top
  bar line takes its own row under the buttons).
- `src/components/ChoixMedia.tsx`: the scout proposed an extra line on the upload zone, but
  its source buttons already receive `raison`, so that would have printed the same reason up
  to four times. Instead the source buttons render with `raisonTel={false}` and one
  `<RaisonTel qui actif raison />` follows the group (framed and unframed branches share
  it). Confirmer / Reprendre during a send also use `raisonTel={false}` ("Envoi en cours..."
  is already the Confirmer label); a "Réservé à" there still gets one line.
- `src/components/TopBar.tsx` is not this lane's file: snippet 1 below. **Until it lands,
  W12-tel is fixed except the top bar**: a refused Retour still says why only in `title`
  on a phone.

### Menu row

- `src/lib/defilement.ts` (new, pure): `centrerDansRangee` (unchanged offset when the entry
  is fully visible, else centred, clamped to `[0, scrollWidth - width]`) and `positionMenu`
  (null when the row does not overflow, when there is no current entry, or when the person
  scrolled the row by hand since `Nav` last placed it for the same entry).
- `src/components/Nav.tsx`: `ref` on `<nav id="nav">`, a `useLayoutEffect` keyed on the
  current entry and a `disposition` string (entries and badge counts: the menu fills in when
  the access matrix resolves and badges arrive later, each moving the current link). It
  sets only `nav.scrollLeft`, never `scrollIntoView` (which may also scroll the page or
  `#main`). On a desktop the menu is a column with no horizontal overflow, so nothing moves.
  The render is the same list as before, computed once as `entrees`.

`docs/wave12/telephone.md`: both Known limits entries now say "Fixed in wave 14".

---

## P3-4/L-4 (plan only)

Written into `SECURITY_AUDIT.md` section 7 with the exact versions checked on the registry
today (`npm audit`: 9 findings, 2 critical, 2 high, 5 moderate): vite `^6.4.3` (pulls
esbuild `^0.25`), vitest `^4.1.11`, supabase pinned exactly `"1.226.4"` with
`"overrides": { "supabase": { "tar": "7.5.22" } }`, then React Router future flags on 6.30.6,
then `react-router-dom ^7.18.4`. Not executed: it would break every other lane's running
tests mid-wave.

---

## Files

| File | Change |
|---|---|
| `supabase/migrations/0742_vues_lisibles_dates.sql` | new, see above |
| `supabase/tests/03_vues_lisibles_test.sql` | label dates set in the setup; `masque` rows for the 3 label dates, `livraison_attendue`, the 3 `created_at`, `avoir.date`; avoir inserted with a fixed id; structural guard "every date / time column of the three views is in `masque`" |
| `src/index.css` | `.raison-tel` rules (outside and inside the 760 px block) |
| `src/components/Btn.tsx` | reason line, `aria-describedby`, `raisonTel` prop, `RaisonTel` |
| `src/components/ChoixMedia.tsx` | one reason line per source group |
| `src/components/Nav.tsx` | scroll the current entry into view on a phone |
| `src/lib/defilement.ts` | new, pure scroll arithmetic |
| `tests/defilement.test.ts` | new, 13 tests |
| `tests/telephone.test.ts` | 15 new tests (CSS; static render of Btn, ChoixMedia and TopBar; Nav source guard) |
| `docs/wave12/telephone.md` | Known limits updated |
| `SECURITY_AUDIT.md` | L-4 row, section 6 note closed, new section 7 |

---

## Tests, and how each new guard was seen red

- **pgTAP `03_vues_lisibles_test.sql`**: 260 checks. Run against the 0713 views first:
  **16 failed** (Gauthier and Jay see the three label dates, `livraison_attendue`, both
  `created_at`; LUMECAV, Gauthier and Jay see `commande.created_at` and `avoir.created_at`).
  Applied 0742 (twice, it re-applies cleanly): 260 of 260. The new structural guard was seen
  red with the `avoir_lisible.created_at` row removed from `masque` ("have:
  avoir_lisible.created_at, want: NULL"). Both directions: every row asserts who sees the
  value and who does not, and the precondition checks assert the base value exists.
- **Full `supabase test db`**: 12 files, 1470 tests, PASS (includes other lanes' 08 to 14).
- **Vitest** `tests/defilement.test.ts` 13 of 13; `tests/telephone.test.ts` 20 of 21 at the
  time (now 23 of 24, see "Review fixes"), the red one being the top bar's refused-Retour
  test, **red by design until the TopBar snippet below is applied** (it is the proof the
  snippet landed). Also green:
  `simbtn`, `medias`, `video-envoi`, `rls` (72, incl. LUMECAV still reading
  `livraison_attendue` over HTTP), `parcours`, `suite-etapes`: 206 run, 205 pass.
- **Mutations** (bug re-introduced, test run, file restored):
  - `.raison-tel { display: block }` outside the media query, and `display: none` inside it:
    "hides the reason line on a desktop and shows it under 760 px" red each time.
  - `Btn` default `raisonTel = false` (the wave 12 state): the actif and "Réservé à" render
    tests red.
  - `aria-describedby` on every button; an empty line on enabled buttons: "leaves an enabled
    button exactly as it was", "keeps only the title", "prints no line for a reason-less grey
    button" red (the must-still-work direction).
  - ChoixMedia group line dropped; photo button printing its own line too: the two
    ChoixMedia tests red.
  - `defilement.ts` without the clamp: 4 tests red; without the manual-scroll rule: "leaves
    alone a row the person scrolled by hand" red.
  - `Nav.tsx` with `scrollIntoView` instead of `scrollLeft`: the Nav guard red.
- **Typecheck**: no error in this lane's files (the remaining errors are other lanes' work in
  progress: `FichesProduit.tsx`, `tests/relances.test.ts`, `tests/slack-envoi.test.ts`,
  `tests/n8n-slack-workflow.test.ts`). **ESLint** on the six files of this lane: clean.
  `src/index.css` compiles through PostCSS (tailwind, autoprefixer). A `vite build` into a
  scratch folder currently fails on another lane's `FichesProduit.tsx` import, not on this
  lane.
- The TopBar snippet was applied to a scratch copy of the current `TopBar.tsx` (with the
  comptes lane's "Mot de passe" button) and type-checks under the project's strict config
  with 0 errors.
- **Re-verified when the lane resumed** (after the other lanes' later edits): 0742 re-applied
  cleanly; `03_vues_lisibles_test.sql` 260 of 260; full `supabase test db` 1470 tests with
  one red in `11_comptes_2fa_test.sql` (test 22, the comptes lane's work in progress, not a
  view of this lane); no 073x/074x migration of another lane touches the three views;
  vitest `defilement`, `telephone`, `simbtn`, `medias` 60 of 61 (the one red is the TopBar
  guard above); `rls` and `parcours` 118 of 120, the two reds being the 0735 F8 concurrency
  tests of another lane; ESLint clean on the six files; `tsc` has no error in this lane's
  files. The TopBar snippet was re-applied to a scratch copy of today's `TopBar.tsx` and
  type-checks (the check was proved live by a deliberate `actifX` typo, which it caught).
- **Re-verified at the second resume**: no 073x/074x migration other than 0742 names the
  three views; 0742 re-applied cleanly (3 `CREATE VIEW`, `REVOKE`, `GRANT`); full
  `supabase test db` 12 files, 1470 tests, **all green** (11_comptes_2fa is green now);
  vitest `defilement`, `telephone`, `simbtn`, `medias` 60 of 61 (the one red is still the
  TopBar guard, by design); ESLint clean on the six files; `tsc` has no error in this lane's
  files (the remaining ones are in `tests/rls.test.ts` and `tests/relances.test.ts`, other
  lanes). The TopBar snippet anchors are unchanged in today's `TopBar.tsx`; the snippet was
  applied to a scratch copy and type-checks with 0 errors (a deliberate `refusRetourX` typo
  was caught, so the check is live). Snippet 2's anchors (`parcours.ts:1410-1411`) were
  unchanged; snippet 3's line number was not (98 had become 101), which a reviewer caught:
  snippet 3 is now anchored on its content.

---

## Review fixes

Two reviewers returned ten findings (one major, nine minor; several are the same finding
seen twice). What was done with each:

1. **Major, W12-tel is only half closed (`TopBar.tsx`)**, and **minor, the TopBar guard is
   weak** (it only looked for the string `className="raison-tel"`). The fix itself is in a
   file this lane does not own (the comptes lane's `TopBar.tsx`), so it stays snippet 1,
   re-checked against today's file: the three anchors are unchanged (`const libelleRetour`
   line 51, the Retour `title=` line 113, "Se déconnecter" as the last child of
   `div.ctl.outils`). The guard is replaced: `tests/telephone.test.ts` now renders `TopBar`
   to static markup (session, `retour_etat()`, today and the clock seeded in the query
   cache, as the Btn tests do) for four answers:
   - refused named action (`actif: false`, `label: 'Retour : ...'`): the button is
     disabled, keeps its `title`, has `aria-describedby="raison-retour"`, and exactly one
     `span#raison-retour.raison-tel` holds the reason;
   - "Rien à annuler" and "Connexion requise" (`label: 'Retour'`): no line, no
     `aria-describedby`, `title` kept;
   - `retour_etat()` still answering ("Vérification en cours"): no line;
   - enabled Retour: no line, not disabled.

   Proved both ways without touching `TopBar.tsx`: a scratch vitest config aliases
   `@/components/TopBar` to scratch copies of today's file. With snippet 1 applied: 24 of
   24. With the line always shown: 2 red ("nothing to undo", "still answering"). With the
   `label !== 'Retour'` test dropped (so "Rien à annuler" shows): 1 red. With a line while
   loading: 1 red. Against the real, unpatched `TopBar.tsx`: 23 of 24, the refusal test red
   with the message "apply snippet 1 of docs/wave14/secu.md". The snippet-applied copy also
   type-checks under the project's strict config (0 errors; a `refusRetourX` typo was
   caught, so the check is live).
2. **Minor, docs claim more than has shipped** (twice). `SECURITY_AUDIT.md` section 7 now
   says W12-tel is "fixed except the top bar", with the reason and the pending snippet;
   `docs/wave12/telephone.md` says "Fixed in wave 14 except the top bar Retour line" and
   lists it as still open. Both flip to fixed in the commit that applies snippet 1 (then
   `tests/telephone.test.ts` is 24 of 24).
3. **Minor, parcours payload leak** (twice, `src/domain/parcours.ts:1410-1411`). Confirmed
   again, still not this lane's file: snippet 2 is unchanged and its anchors still match.
   P3-4 is now described as "closed in the views only" in this report and in
   `SECURITY_AUDIT.md` (the dates row points at the parcours row), not as closed end to end.
4. **Minor, who loses values is misstated** (migration header, this report,
   `SECURITY_AUDIT.md`). Correct: LUMECAV (no screen A) also loses `commande.created_at`
   and `avoir.created_at`. Fixed in all three places, and added to "Defaults applied" as a
   step past the owner default. The 0742 header was corrected before it ships (it has not
   been deployed); the migration was re-applied (3 `CREATE VIEW`, `REVOKE`, `GRANT`) and
   its SQL is unchanged.
5. **Minor, `avoir_lisible` has no stable order for LUMECAV** (twice, and snippet 3 pointed
   at a stale line). Snippet 3 is now anchored on the exact line of code, not on a line
   number, and is no longer marked optional.
6. **Minor, `MotDePasse.tsx` prints the password rule twice on a phone**, caused by this
   lane's `raisonTel = true` default. Correct finding: new snippet 4
   (`raisonTel={!nouveau}`, the exact complement of the orange paragraph's condition). The
   same audit of every `raison=` caller found one more persistent duplicate: two twin
   buttons in `Receptions.tsx` (snippet 5, optional). Scan's Oui / Non pair repeats
   "Enregistrement en cours" only while a click is being saved; left as a known limit.

**Re-verified after these fixes:** 0742 re-applied cleanly; `03_vues_lisibles_test.sql`
260 of 260 run directly; full `supabase test db` **15 files, 1613 tests, all green**
(`05_catalogue` included: no new grant). Vitest `defilement` 13 of 13, `telephone` 23 of
24 (the one red is the refusal test, by design until snippet 1), `simbtn` 4 of 4,
`medias` 23 of 23: 63 of 64. `tsc --noEmit` on the whole project: 0 errors. ESLint on the
six TS/TSX files of this lane: clean. No migration other than 0742 names the three views.

---

## Changes needed in files I do not own

### 1. `src/components/TopBar.tsx` (comptes lane): Retour says why on a phone

After `const libelleRetour = etat.data?.label ?? 'Retour';` add:

```tsx
  // A phone never shows `title`, so a refused Retour also says why in a line under the
  // top bar's buttons, hidden on a desktop (spec: refused "with the button saying why";
  // wave 14, W12-tel). Only the refusal of a named last action: "Rien à annuler" and
  // "Vérification en cours" are not refusals. retour_etat() names the action in `label`
  // ("Retour : ...") exactly when there is one.
  const refusRetour =
    !peutAnnuler && etat.data && !etat.data.actif && etat.data.label !== 'Retour' ? raisonRetour : '';
```

On the Retour `<button>`, after its `title=...` line:

```tsx
          aria-describedby={refusRetour ? 'raison-retour' : undefined}
```

As the last child of `<div className="ctl outils">` (after the "Se déconnecter" button):

```tsx
        {refusRetour ? (
          <span id="raison-retour" className="raison-tel">
            {refusRetour}
          </span>
        ) : null}
```

The CSS is already in `src/index.css`. Then `tests/telephone.test.ts` goes 24 of 24 (it
renders `TopBar` for four `retour_etat()` answers, see "Review fixes").

### 2. `src/domain/parcours.ts` (whoever owns it this wave): delivery date and tracking only on the parcel step

New finding while checking the dates: `redige()` puts `livraisonAttendue` and `tracking`
on **every** step a role may act on (`parcours.ts:1410-1411`), and the Edge Function reads
raw rows, so Gauthier receives the order's expected delivery date and tracking number on his
own product-sheet steps. Only the `colis_attente` step renders them
(`EcranEtape.tsx:118-130`); nothing else reads either field. Replace the two lines with:

```ts
      livraisonAttendue: ctx && x.kind === 'colis_attente' ? ctx.commande.livraison_attendue : null,
      tracking: ctx && x.kind === 'colis_attente' ? ctx.commande.tracking : null,
```

Then `npm run edge:sync`. A test for `tests/parcours.test.ts`: an order with
`livraison_attendue` and `tracking` set and a new line with a product sheet,
`redige(etapes, 'Gauthier', ctx)`: every unredacted step (`externe === false`) whose `kind`
is not `colis_attente` has `livraisonAttendue === null` and `tracking === null`; and
`redige(etapes, 'LUMECAV', ctx)` still carries both on the `colis_attente` step (both
directions).

### 3. `src/hooks/commandes.ts` (`useCommande`): stable avoir order for LUMECAV

`avoir_lisible` is ordered by `created_at`, now null outside A, so LUMECAV's avoir list on
screen C has no defined order when an order has two or more avoirs. Anchor on the content
(the line number moves with other lanes' edits; it is 101 today):

```ts
          supabase.from('avoir_lisible').select('*').eq('cmd_id', cmdId!).order('created_at').returns<Avoir[]>(),
```

becomes

```ts
          supabase.from('avoir_lisible').select('*').eq('cmd_id', cmdId!).order('created_at').order('id').returns<Avoir[]>(),
```

Roles with A still get insertion order (`id` only breaks ties); LUMECAV gets a fixed order.

### 4. `src/components/MotDePasse.tsx` (comptes lane): the password rule said twice on a phone

`Btn`'s new phone line (default `raisonTel = true`) repeats `probleme` under "Changer le mot
de passe" while the orange paragraph above already prints it (`{nouveau && probleme ? ... }`).
On the "Changer le mot de passe" `Btn`, after `raison={probleme ?? ''}` add:

```tsx
raisonTel={!nouveau}
```

That is exactly the complement of the orange paragraph's condition: while the new password
is empty the paragraph is hidden and the phone line says what is missing; once it is typed
the paragraph speaks and the line is dropped (with no `probleme` the reason is empty and
there is no line anyway). Desktop is unchanged (`title` stays). Not covered by a test of
this lane: the duplicate needs a typed password, and the vitest environment is `node`
without a DOM, so a static render only shows the empty-field state ("Choisissez un nouveau
mot de passe", one line, correct before and after the snippet). Checked by reading
`MotDePasse.tsx:37-39,140-143` and `problemeMotDePasse` (`src/hooks/comptes.ts:44`).

### 5. Optional, `src/screens/reception/Receptions.tsx`: one reason line for two twin buttons

"Relier à une commande" (col 30) and "Aucune commande" (col 32) share the same `actif` and
the same `raison`, so on a phone the same reason prints twice, once under each. On the
"Aucune commande" `Btn` (`kind="sec"`, `col={32}`) add `raisonTel={false}`: the line under
"Relier à une commande" then speaks for both. Desktop unchanged.

---

## VPS

Normal deploy only (views replaced, no data change; the migration runs in one transaction
after `remote-install.sh`'s encrypted pre-migration dump):

```
bash deploy/deploy.sh root@72.62.233.218
ssh root@72.62.233.218 "docker exec supabase-db psql -U postgres -tAc \"select nom, quand from lumecav_deploy.migrations where nom = '0742_vues_lisibles_dates.sql'\""
```

The front (Btn, ChoixMedia, Nav, CSS) ships with the same deploy (the bundle is built on the
laptop by `deploy.sh`).

---

## Questions for Lukasz

1. Do Gauthier or Jay ever need to see when labels were printed, bagged or re-stuck, when
   an order, line or credit note was created, or the expected delivery date? The spec says
   no ("no who, no when"); 0742 applies that. A screen that needs one later gets it by
   screen letter, not by role.
2. On a phone, a grey button now says why under it, including "Réservé à : ..." on a step
   that belongs to someone else. Keep those, or show only the other reasons (option b)?
3. LUMECAV no longer receives the creation time of an order or of a credit note (screen A
   only, like the order's own date, which LUMECAV already did not see). No LUMECAV screen
   shows either. Fine, or should screen C (which LUMECAV reads) carry them?

---

## Known limits

- The `.raison-tel` line can widen a button's column on a phone up to 34 characters, so a row
  of grey buttons may wrap one more time than before. Phone only.
- The menu is re-measured when the current entry or the entries and badges change, not on a
  rotation of the phone.
- `tests/telephone.test.ts`'s refused-Retour test is red until snippet 1 is applied; W12-tel
  is fixed except the top bar until then.
- The Parcours payload finding (snippet 2) is not fixed by this lane: P3-4 is closed in the
  views only until it lands.
- Two grey buttons with the same reason side by side print it twice on a phone. Snippet 5
  covers the persistent case (Receptions); Scan's Oui / Non pair says "Enregistrement en
  cours" twice only while a click is being saved, left as is.
