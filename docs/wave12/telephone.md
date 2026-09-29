# Wave 12, lane "téléphone": the CRM on a phone

Closes `docs/gaps.md` P0-4 ("The warehouse role cannot use the CRM on a phone").

The warehouse (role LUMECAV: menus Colis, Scan, Stock, Mon poste) now takes photos and films
the opening video with a phone (wave 11), but the app shell was desktop only: a 196 px side
menu, narrowed to 150 px under 980 px, left a content column of about 185 px on a 375 px
phone (375 minus 150 minus 40 of padding), and about 151 px inside a block.

This lane adds one phone breakpoint, **760 px**, shared by `src/index.css` and
`src/components/medias.css`. Above 760 px nothing changes: every new layout rule sits inside
`@media (max-width: 760px)`. The only edits that reach the desktop are written so they
compute to the same thing there (listed under "Outside the media query").

No JS was added. Nothing was rendered: verification is by reading the markup and CSS, a
guard test, and the three gates.

---

## Files changed

| File | Change |
|---|---|
| `src/index.css` | `#top .outils { margin-left: auto }` (replaces an inline style, same effect) and the new `@media (max-width: 760px)` block at the end of the file |
| `src/components/medias.css` | Breakpoint 640 px moved to 760 px; header comment updated (it pointed at P0-4 as still open) |
| `src/components/TopBar.tsx` | The button group's `style={{ marginLeft: 'auto' }}` became `className="ctl outils"`, so the phone rule can undo it without `!important` |
| `src/components/MfaPortail.tsx` | Overlay gets `overflowY: 'auto'`, the panel gets `margin: 'auto'`: a panel taller than the screen (the enrolment QR) scrolls instead of being cut off at the top |
| `src/screens/produits/FichesProduit.tsx:279` | `minWidth: 320` became `minWidth: 'min(320px, 100%)'` |
| `src/screens/reception/ControleQualite.tsx:183` | `minWidth: 260` became `minWidth: 'min(260px, 100%)'` |
| `src/screens/commandes/FicheCommande.tsx:1135` | `minWidth: 220` became `minWidth: 'min(220px, 100%)'` |
| `tests/telephone.test.ts` | New guard, see "Verification" |
| `tests/node-shim.d.ts` | Declares `readFileSync` from `node:fs` for the guard (Vitest turns a `.css?raw` import into an empty string, and `@types/node` is not installed) |

Not touched: `src/screens/stock/Stock.tsx` and `src/screens/stock/Mouvements.tsx` (another
lane's files this wave; they only carry inline `maxWidth` caps, which are harmless on a
phone), `SuiteEtapes.tsx` and `src/domain/parcours.ts` (the "who is next" lane), and the
`body.phone` rules (`src/index.css:131-135`, the mockup's 380 px preview frame, left alone
as asked).

---

## Every rule added

All inside `@media (max-width: 760px)` at the end of `src/index.css` unless marked.

**Page and shell**

| Rule | Why |
|---|---|
| `body { height: auto; min-height: 100%; overflow: visible; overflow-wrap: break-word }` | The page scrolls instead of `#main`: the browser bar folds away, nothing sits under the iOS toolbar (the desktop `height: 100vh; overflow: hidden` hides the last rows there). Long unbroken strings break instead of widening a line |
| `#root, #layout { flex: 1 0 auto }` | Content-sized, never shrunk, now that the page scrolls |
| `#layout { flex-direction: column }` | Menu above the content, not beside it |
| `#main { flex: 1 0 auto; overflow-x: auto; overflow-y: visible; padding: 12px 12px 32px }` | Full width, smaller padding. Safety net: anything still too wide scrolls inside `#main`, the top bar and the menu never move sideways |

**Top bar** (`TopBar.tsx`)

| Rule | Why |
|---|---|
| `#top { padding: 8px 12px; gap: 6px 12px }` | Tighter, still wraps (it was already `flex-wrap: wrap`) |
| `#top h1 span { display: none }` | Drops the "colonnes 1 à 116" subtitle, a spec landmark with no use on the floor |
| `#top .outils { flex: 1 1 100%; flex-wrap: wrap; margin-left: 0 }` | Retour, Double authentification, Se déconnecter get their own row and wrap if it is too narrow (they need about 350 px on one line) |
| `#top .outils .tool { flex: 1 1 auto; min-height: 44px }` | The three buttons share the row, 44 px tall |
| `#top select { width: auto }` | The dev-only "Je suis" select is not stretched by the field rule below |
| Outside the query: `#top .outils { margin-left: auto }` | The inline style it replaces; same desktop result |

**Menu** (`Nav.tsx`)

| Rule | Why |
|---|---|
| `#nav { width: auto; display: flex; gap: 4px; padding: 6px 12px; border-right: 0; border-bottom: 1px solid var(--line); overflow-x: auto; overflow-y: hidden; overscroll-behavior-x: contain; scrollbar-width: thin; position: sticky; top: 0; z-index: 20 }` | One horizontal row under the top bar, scrolls sideways when it holds more than fits (Lukasz has 8 entries, LUMECAV 4, which fit), and sticks to the top of the screen while the page scrolls |
| `#nav .grp { display: none }` | Group headings hidden (the React menu renders none today; the rule covers the mockup class) |
| `#nav a { flex: none; white-space: nowrap; min-height: 44px; padding: 0 12px }` | One line per link, 44 px tap height. `#nav a.cur` (current item) and `.nbadge` (badges) are unchanged and still apply |

**Content**

| Rule | Why |
|---|---|
| `.block { padding: 12px }` | 8 px more width inside every block |
| `.hdr { flex-direction: column; align-items: flex-start }` | Title above its buttons |
| `.kv { grid-template-columns: minmax(0, 1fr); row-gap: 2px }`, `.kv > .k { margin-top: 8px }`, `.kv > .k:first-child { margin-top: 0 }` | Key above value. Keys like "Photo étiquette d'expédition" took about 180 px and left the value (often an upload control) about 130 px |
| `.form { grid-template-columns: minmax(0, 1fr); row-gap: 4px }`, `.form > label:not(:first-child), .form > div > label:first-child { margin-top: 8px }` | Label above its field; the second selector covers H's Caractéristiques, whose pairs sit in `display: contents` wrappers |
| `table.t { display: block; max-width: 100%; overflow-x: auto }` | Every table scrolls sideways inside its block instead of widening the page. Covers `<Table>` and the raw `table.t` in `TableLignesEdit.tsx` without touching markup |
| `input[type=text], input[type=password], input[type=number], input[type=date], input[type=email], input[type=search], input[type=tel], input[type=url], select, textarea { width: 100%; max-width: 100%; font-size: 16px; padding: 8px 10px }` | Fields take the full width; a field's own inline `maxWidth` (number boxes: 70 to 140 px) still caps it. 16 px because iOS Safari zooms the page into any field under 16 px on focus |
| `table.t input, table.t select { width: auto; max-width: 130px; font-size: 16px; padding: 4px 6px }` | Fields inside a table keep their compact width |
| `.drop { min-width: 0; width: 100% }` | The upload zone's `min-width: 320px` is gone on a phone |
| `.file { max-width: 100%; flex-wrap: wrap; overflow-wrap: anywhere }` | Stored file names (`reception/REC-2026-001/video/...webm`) break instead of overflowing |
| `.gline .row { flex-direction: column; align-items: stretch; gap: 12px }`, `.gline .row > div { min-width: 0 }` | G's product line: Présent / absent, Analyse Fournisseur OK ?, Analyse, Contrôle, one per row |
| `.gline .row .seg { display: flex }`, `.gline .row .seg button { flex: 1 1 0 }` | Those two segmented controls span the row, two equal halves |
| `.task > :first-child { min-width: 0 }` | A Mon poste task's text can shrink beside its "Fait" button |

**Tap targets (44 px)**

| Rule | Why |
|---|---|
| `.btn, .tool, .sim, .seg button, .tabs button, .pf { min-height: 44px }` | Every button, segmented control, tab and picker item |
| `.seg button, .tabs button { padding-left: 14px; padding-right: 14px }` | Wider targets |
| `.uarrow { min-height: 44px; min-width: 48px; padding: 8px 12px }` | Parcours previous / next arrows |
| `.check { min-height: 44px }`, `.check input { width: 22px; height: 22px; flex: none }` | Checkboxes (Colis abîmé) |
| `.rrow, .kcard { min-height: 44px }` | Clickable list rows and kanban cards |
| `.task .tt { padding: 10px 0 }` | The clickable task title in Mon poste |
| `.lnk, .file .op { padding: 12px 6px; margin: -12px 0 }` | Small text buttons ("ouvrir", "lire", "retirer"): bigger hit area, same line height |

**Kanban and Parcours**

| Rule | Why |
|---|---|
| `.kanban { grid-auto-columns: minmax(220px, 80%); scroll-snap-type: x proximity }`, `.kcol { scroll-snap-align: start }` | One readable column (about 280 px) with the next one peeking in, swiped sideways and snapping to a column |
| `.ubar { gap: 8px; padding: 8px }`, `.ucenter { min-width: 0 }`, `.utitle { font-size: 16px }` | The step bar fits: two 48 px arrows and about 210 px for the step title, which wraps |
| `.ugrp { max-width: 100% }`, `.ugl { white-space: normal; text-align: center }`, `.ugd { flex-wrap: wrap; justify-content: center }` | A product line with many steps wraps its dots instead of running off the screen |

**`src/components/medias.css`**: `@media (max-width: 640px)` became `@media (max-width: 760px)`.
Its rules are unchanged: under the breakpoint the photo / video / import buttons stack full
width at 44 px, and the capture block takes the full width.

---

## What could overflow at 375 px, screen by screen

Widths at 375 px after this lane: `#screen` 351 px (375 minus 2 x 12), inside a block 325 px
(minus 2 x 12 padding and the border), inside G's product line 299 px. Before: about 185 px
and 151 px.

The letters are this app's (`src/components/ecrans.ts`): the lane brief's "L scan" is **M**
here, **L** is Stock, **E** is Commandes attendues, and LUMECAV's "Colis" menu entry is
screen **U**'s list.

### LUMECAV

| Screen | What could overflow | How it is handled |
|---|---|---|
| Top bar and menu | Brand + role + date + three buttons (about 700 px in one line); 4 menu links (about 300 px) | Top bar wraps into 2 or 3 rows, buttons on their own row; menu is one sticky row, scrolls sideways if needed |
| **U** Parcours, list ("Colis") | Header: title plus "+ Réception" big button; rows with id, title, pill, state | Header's inline flex already wraps; `.rrow` wraps and is 44 px tall |
| **U** Parcours, one order or parcel | Header (title, id, status pill, "Retour aux colis", "Suivi"); step bar (two arrows + long title); progress dots (one group per product line, up to about 20 dots, about 300 px); the inline step below | Header stacks; arrows 48 px, title wraps in about 210 px; dot groups and their dots wrap; the step content follows the rules of its own screen below. The "who is next" block (other lane) is plain wrapping text |
| **E** Commandes attendues | Card header (supplier, date, pill, tracking, id); lines with ref, Réf. CBDOO, quantity; Relier: key/value grid with the supplier select, radio cards | All flex rows already wrap; key/value stacks, the select is full width; radio cards are flex with a growing text column |
| **F** Réceptions list and fiche colis | Rows; label photo chip + "Reprendre la photo"; capture block (`.media-nu`, min 320 px); simulated picker (max 420 px); key/value; Colis abîmé checkbox and photo; video block; Relier / Aucune commande | Rows wrap; chip breaks long names; capture block full width, source buttons stacked (medias.css at 760 px); picker shrinks to the column; key/value stacks; checkbox 22 px in a 44 px row; buttons 44 px and wrap |
| **G** Réception de commande | Video block (camera 100 % wide, 62vh tall); Échantillons oui/non + number + photo; each product line's field row (two segmented controls, an upload control, "Contrôler") on one flex row; the bottom key/value with file chips | Camera and preview already fluid; form stacks, number box capped at 120 px by its inline style; the product line row becomes a column, segmented controls full width in two halves, upload control full width; key/value stacks and chips wrap |
| **H** Contrôle qualité | Header; key/value; Verdict with grammage select; Pesée number field; Commentaire field with an inline `minWidth: 260`; checklist rows (label + oui/non); photo upload; Caractéristiques (5 text fields in `display: contents` pairs); Nom proposé | Header stacks; key/value and forms stack; the 260 px minimum is now `min(260px, 100%)` (fits either way, safe on a 320 px phone); checklist rows are plain blocks whose label and segmented control already wrap; segmented buttons 44 px; upload full width |
| **J** Étiquettes | Block title (ref, batch, "Nouveau produit"); key/value; two label previews side by side (`.etq`, 130 px min each); notes; the bag table (6 columns with a "Réimprimer" button) | Title row wraps; key/value stacks; previews already `flex-wrap`; the table scrolls sideways inside its block |
| **M** Scan | Tabs; "Derniers sachets" note; bag select whose options run to about 50 characters, next to "Scanner"; result key/value; Oui / Non; Small bud and Trim number fields | Tabs 44 px, wrap; the select takes the full width (capped by the screen) and "Scanner" drops to the next line; key/value stacks; numbers capped at 100 px by their inline style |
| **L** Stock | Six tabs; tables (stock by reference, sales, small bud, lists, box plan, movements) of 6 to 9 columns; batch rows; the batch detail's key/value and bag count field | Tabs wrap in 2 or 3 rows at 44 px; every table scrolls inside its block; rows wrap; key/value stacks. `Stock.tsx` itself was not edited (another lane's file): nothing in it needed to be, its inline widths are all `maxWidth` caps |
| **Q** Mon poste | Task card: supplier (inline `minWidth: 140`, 17 px caps), title, "Fait" button, side by side; person tabs (Lukasz and Admin) | 140 px fits; the text column may shrink (`min-width: 0`) and wraps; title has a 44 px target; tabs wrap |

### Lukasz's main screens

| Screen | What could overflow | How it is handled |
|---|---|---|
| **A** Commandes | Header (title, "+ Nouvelle commande", "Archivées"); Kanban / Blocages tabs; 6 status columns of at least 178 px each (about 1 130 px); archived table | Header stacks; kanban scrolls sideways inside its own box, one 280 px column at a time with scroll snap; table scrolls |
| **C** Fiche commande | Header line (supplier, amount, net, status pill, badges, devis chip); lines table (raw `table.t` in `TableLignesEdit`, with inputs); verification table; payment upload zones (`.drop`, 320 px min) and picker; expedition key/value with the tracking field (`minWidth: 220`); avoirs table; receptions | Header text and pills wrap, chip breaks; every table scrolls inside its block; `.drop` loses its minimum and is full width; key/value stacks; tracking minimum is now `min(220px, 100%)` |

### Other screens

Covered by the same generic rules (tables scroll, forms and key/value stack, fields full
width, tabs and filters wrap): B, D, I, K, N, O, P, R, S, T. Notes:

- **B** Nouvelle commande ends on an inline `gridTemplateColumns: '1fr auto 1fr'` row
  ("Valider" in the middle, "Ajouter une ligne" on the right). No fixed pixel column, so it
  does not overflow; on a phone "Ajouter une ligne" wraps its text onto two lines. Left as is.
- **K** Fiches produit: the WordPress link field's `minWidth: 320` (wider than a 360 px
  Android phone's column) is now `min(320px, 100%)`.
- The MFA dialog (Double authentification): its enrolment panel (QR 192 px plus text) is
  roughly 550 px tall (estimated from its markup); on a short phone it now scrolls inside the overlay instead of losing
  its top.

---

## Known limits

- **The menu does not scroll to the current item.** With 8 entries (Lukasz, Admin) the row
  is wider than the screen and opens scrolled to the start, so "Journal" or "Accès" can be
  highlighted off screen. Fixing it needs a `scrollIntoView` in `Nav.tsx` (JS); left out on
  purpose. LUMECAV's 4 entries fit.
  **Fixed in wave 14** (`docs/wave14/secu.md`, W12-tel): `Nav.tsx` sets only `#nav`'s own
  `scrollLeft` from `positionMenu` (`src/lib/defilement.ts`), not `scrollIntoView`, which
  can also scroll the page or `#main`. A current entry already fully visible does not move
  the row; a row the person scrolled by hand is left alone until the current entry changes.
  On a desktop the menu is a column that never overflows sideways, so nothing moves.
- **Parcours progress dots stay 11 px.** They are a map; the 44 px arrows are the way to move
  step to step on a phone.
- **`table.t { display: block }`** is the CSS-only way to make every table scroll. Some
  screen readers (older Safari VoiceOver) drop table semantics on a table whose `display`
  was changed. Phone only. The alternative is a scroll wrapper `div` in `Table.tsx` plus the
  raw table in `TableLignesEdit.tsx`.
- On a phone, a table narrower than the screen no longer stretches to the full block width
  (a side effect of the same rule); it is left aligned at its natural width.
- **On a phone, a grey button never says why it is grey.** The reason lives only in the
  `title` attribute, which touch browsers never show: `Btn.tsx:81` (`raison`, and
  "Réservé à : ..." for a step that belongs to someone else), the top bar's "Retour"
  refusal reason (`TopBar.tsx:109`, where the spec says Retour is refused "with the button
  saying why"), and `ChoixMedia.tsx:312`, which is where `FileField`'s `raison` ends up.
  The warehouse will mostly meet grey buttons with no explanation. Not changed in this
  lane: title-only is a deliberate choice (wave 4 finding X1, in `Btn.tsx`'s header, removed
  the visible `.why` line because the mockup has none), so showing it on a phone is a
  product decision. Open question for the next wave, see "Review fixes".
  **Fixed in wave 14** (`docs/wave14/secu.md`, W12-tel), option (a) below: under 760 px a
  grey `Btn` prints its reason as a `.raison-tel` line under it, and an upload zone
  (`ChoixMedia`) prints it once for its group of source buttons. Above 760 px `.raison-tel`
  is `display: none`, so the desktop stays the mockup's (wave 4 X1 holds). "Réservé à : ..."
  lines carry the class `reserve`: option (b) is one CSS rule if Lukasz prefers it. The top
  bar's refused "Retour" now says why too: `TopBar.tsx` prints `span#raison-retour.raison-tel`
  (and `aria-describedby` on the button) for the refusal of a named action only, not for
  "Rien à annuler" nor "Vérification en cours" (integration pass, secu snippet 1).
  `tests/telephone.test.ts` renders the top bar for four `retour_etat()` answers: 24 of 24.
- Label printing (P0-3) and everything else in `docs/gaps.md` are other lanes.

---

## Verification

Nothing was rendered (no browser, no screenshot).

**Guard: `tests/telephone.test.ts`** (9 tests). It reads `src/index.css` and
`src/components/medias.css` from disk and every `.tsx` under `src/screens` and
`src/components` as text, and checks:

1. The phone breakpoint is 760 px in both stylesheets, and it is the only width query in
   `medias.css`.
2. The 760 px block exists and holds: `#layout` column; `#nav` `width: auto`, `display: flex`,
   `overflow-x: auto`; `#nav .grp` hidden; `#nav a` nowrap and 44 px; `#top .outils` wraps
   with `margin-left: 0`; `#main` and `table.t` `overflow-x: auto`; `.drop` `min-width: 0`;
   `.kv` and `.form` single column; `.gline .row` column; buttons, segmented controls, tabs
   and arrows 44 px.
3. No inline `minWidth` above 160 px and no inline `gridTemplateColumns` with pixel columns
   in any screen or component (write `min(Npx, 100%)` instead).

Seen red, then green: with `medias.css` put back at 640 px, `overflow-x: auto` removed from
`table.t`, and `FichesProduit.tsx` put back at `minWidth: 320`, three tests failed
("expected [ 640 ] to deeply equal [ 760 ]", "expected ' display:block;max-width:100% ' to
contain 'overflow-x:auto'", "expected [ Array(1) ] to deeply equal []"). Files restored:
9 of 9 pass. A first version imported the CSS with `?raw` and passed nothing: Vitest hands
back an empty string for CSS, which the guard's own "exists" test caught; the stylesheets
are now read with `readFileSync`, and a test asserts the screen sources are non-empty.

**Gates** (2026-09-26):

- `npx tsc --noEmit`: no errors.
- `npx eslint src/components/TopBar.tsx src/components/MfaPortail.tsx src/screens/produits/FichesProduit.tsx src/screens/reception/ControleQualite.tsx src/screens/commandes/FicheCommande.tsx tests/telephone.test.ts tests/node-shim.d.ts`: no issues.
- `./node_modules/.bin/vite build`: built (the 550 kB chunk warning predates this wave).
  The built `dist/assets/index-*.css` holds the 760 px block intact, both `#top .outils`
  rules, and `dist/assets/medias-*.css` holds `@media (max-width: 760px)`.
- `./node_modules/.bin/vitest run tests/telephone.test.ts tests/medias.test.ts`: 32 of 32.

**Desktop unchanged**: every layout rule is inside the 760 px query. Outside it:
`#top .outils { margin-left: auto }` replaces the identical inline style;
`min(Npx, 100%)` equals N px wherever the field's column is wider than N (always, above
760 px); the MFA overlay's auto margin centres the panel exactly as `alignItems` /
`justifyContent: center` did whenever it fits.

---

## Manual checklist for your phone

Open https://72-62-233-218.sslip.io on the phone once this is deployed, signed in as the
warehouse account. Hold the phone upright.

The CRM is live on real data. **Do not create a reception, take a photo, tick a box, film
or scan just to test the layout.** A "+ Réception" permanently takes the next
REC-2026-NNN number (`reception_next_id()` in `0300_rpc_reception.sql`: "Retour" deletes
the reception but not the number, so the sequence keeps a gap), every click writes a
Journal line, and photos and videos land in storage. "Retour" only undoes the connected
person's last click, one at a time, and is refused once someone else has acted on the
same parcel. The local stack is no substitute for the camera checks either: opened from a
phone over the LAN it is plain http, where the browser refuses the camera.

### Any time: look, scroll, change tab or step, press nothing that records

Only the menu, the tabs, the Parcours arrows and a task's title are pressed here; they
move between screens and write nothing.

1. **No sideways page.** On every screen below, drag the page left and right: only tables,
   the kanban and the menu row may move sideways, never the whole page.
2. **Top bar.** "CRM LUMECAV", the role and the date are visible; "Retour",
   "Double authentification" and "Se déconnecter" sit on their own row and each looks big
   enough to tap. Do not press "Retour": it undoes your last real click. Scroll down: the
   top bar goes away.
3. **Menu.** Colis, Scan, Stock, Mon poste in one row under the top bar; the current one is
   green; a badge shows its number. Scroll down a long screen: the menu row stays at the top.
4. **Stock**: the six tabs wrap on two or three lines; the stock table scrolls sideways.
5. **Mon poste**: each task shows the supplier, the title (tap it: the Parcours opens on the
   right step) and "Fait" (do not press it).
6. **Parcours**: the left and right arrows are big enough; the step title wraps; the dots
   wrap onto several lines instead of running off the screen.
7. **Scan**: the bag list is full width and "Scanner" is under it (do not press it: a scan
   moves the bag).
8. **Étiquettes (J)**, **Réception de commande (G)**, **Contrôle qualité (H)**, when a real
   parcel is already at that step: the bag table of J scrolls sideways inside its white
   block; on G, "Présent / absent" and "Analyse Fournisseur OK ?" are two wide halves each,
   one under the other, "Uploader l'analyse" is full width and "Contrôler" is below; on H,
   the weight and comment fields are full width. Look only.
9. Turn the phone sideways: a large phone is wider than 760 px in landscape and gets the
   desktop layout with the side menu back; a smaller one keeps the phone layout. Both are
   expected.
10. As Lukasz on a phone: **Commandes** kanban shows one column at a time and swipes to the
    next; a **Fiche commande** stays inside the screen, its tables scroll sideways.

### Only while handling the next real parcel

Do these as part of the real work, on a parcel that has actually arrived, not as a test.

11. **Colis, "+ Réception"**, then "Prendre la Photo étiquette d'expédition": the buttons
    are stacked, full width; the camera fills the width; the photo preview fits;
    "Confirmer" and "Reprendre" are easy to tap. Tapping a field does **not** zoom the page.
12. **Colis abîmé** (only if the parcel really is damaged): the checkbox is easy to tick.
13. **Vidéo d'ouverture**: "Enregistrer la Vidéo" starts the camera across the full width,
    the timer is readable, "Arrêter la Vidéo" is a big button, the playback fits.
14. **Réception de commande (G)** and **Contrôle qualité (H)**, when you fill them for real:
    the segmented buttons and the checklist's oui/non buttons are easy to hit, and the
    fields show a readable 16 px text.
15. **Scan**, when you put a real bag away: the result is readable, and "Oui" / "Non" are
    easy to hit.

If anything still sticks out, note the screen, the block and the phone model, and send it.

---

## Review fixes

Two findings, both checked against the code first, both real. Only this report changed:
no CSS, no component, no test, no migration.

**1. The manual checklist wrote junk records on production (medium).** The old items 4 to
6 had the user press "+ Réception" on the live CRM "only on a test parcel, or undo with
Retour", then take the label photo, tick Colis abîmé and film the video. Checked:
`f_nouvelle()` calls `reception_next_id()`, which bumps `reception_seq` for the year
(`0300_rpc_reception.sql:25-36`, `75`); the undo patch it logs only deletes the
`reception` row (`0300_rpc_reception.sql:80`, applied by `0601_rpc_transverse.sql:250`),
so the REC-2026-NNN sequence keeps a gap; `reception_jl` writes a Journal line; uploads
go to storage. Beyond what the review named: old item 2 said each top bar button is "easy
to tap", which invites pressing "Retour" (undoes the user's last real click); old item 8
asked to hit the checklist's oui/non buttons (writes); old item 10's "the result is
readable" needs a scan, and `m_scan_local` / `m_scan_vide` are writes.
Fix: the checklist opens with a plain "do not create a reception, take a photo, tick a
box, film or scan just to test the layout", with the reasons, and is split in two. "Any
time" (items 1 to 10) only presses the menu, tabs, Parcours arrows and task titles, which
navigate and write nothing (`Parcours.tsx` arrows call `versEtape` only); it says not to
press "Retour", "Fait" or "Scanner", and G, H and J are looked at only when a real parcel
already sits there. "Only while handling the next real parcel" (items 11 to 15) holds the
photo, Colis abîmé, video, G/H buttons and scan result checks. The local stack is not
offered as the alternative for those: from a phone over the LAN it is plain http, and the
browser refuses the camera outside a secure context.

**2. On a phone, a disabled button's reason is invisible (medium).** Confirmed: the reason
is only ever a `title` (`Btn.tsx:81`, `TopBar.tsx:109`, `ChoixMedia.tsx:312`, which is
where `FileField`'s `raison` goes), and `.why` is rendered only for upload errors
(`FileField.tsx:119`, `ChoixMedia.tsx:291`). Touch browsers show no `title` tooltip.
Fix: a new "Known limits" entry. The code is not changed here, on purpose: `Btn.tsx` is
not this lane's file, and title-only is a recorded decision (wave 4 finding X1: the mockup
has no visible `.why`, so it was removed). A CSS-only route exists in this lane's
stylesheet (`button:disabled[title]::after { content: attr(title) }` inside the 760 px
query) but it would reverse that decision silently and put "Réservé à : ..." inside most
buttons of a Parcours step that belongs to someone else, so it is left for a decision.

**Open question for the next wave** (for Lukasz, then the owner of `Btn.tsx`): on a phone,
should a disabled button say why, and how? Options: (a) a `.why` line under every disabled
`Btn`, "Retour" and upload zone below 760 px; (b) the same, but only for `actif={false}`
reasons, not for "Réservé à : ..." (the spec's "everyone sees every step" makes those the
common case); (c) a tap on a disabled button shows its reason in a toast. "Retour" is the
one the spec names explicitly ("refused, with the button saying why"), so it needs an
answer whichever option is chosen.

No change needed in `src/screens/stock/Stock.tsx` or `src/screens/stock/Mouvements.tsx`.

**Gates after the fixes** (2026-09-26):

- `npx tsc --noEmit`: no errors.
- `npx eslint src/components/TopBar.tsx src/components/Nav.tsx src/components/Layout.tsx src/components/MfaPortail.tsx src/screens/produits/FichesProduit.tsx src/screens/reception/ControleQualite.tsx src/screens/commandes/FicheCommande.tsx tests/telephone.test.ts tests/node-shim.d.ts`: no issues.
- `./node_modules/.bin/vitest run tests/telephone.test.ts tests/medias.test.ts`: 32 of 32.
- `./node_modules/.bin/vite build`: built (same 550 kB chunk warning); the built
  `index-*.css` holds `@media (max-width: 760px)` and the three `#top .outils` rules,
  `medias-*.css` holds `@media (max-width: 760px)`.
- No new guard: nothing but this report changed, so there is no new check to see red.
  Local database untouched (this lane has no migration).
