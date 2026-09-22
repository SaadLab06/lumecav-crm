# Wave 4 verification: screen-by-screen fidelity, A to U

Verification lane, run against `master` at `d01f061`. No source file was modified.
Every claim below cites the mockup line range it was compared against and the React
module that replaces it.

**Verdict: FAIL.** One blocking functional gap (screen E / F / U: no way to create a
reception), one systemic divergence in screen U's embedded dispatch, and roughly twenty
label and control divergences. The permission matrix passes: exactly one cell differs and
it is the intended one.

---

## 1. Toolchain evidence, fresh

| Check | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit` | `TypeScript: No errors found`, exit 0 |
| Lint | `npx eslint .` | `ESLint: No issues found`, exit 0 |
| Tests | `./node_modules/.bin/vitest run` | 5 files, **212 passed, 0 failed**, exit 0 |
| Build | `./node_modules/.bin/vite build` | `built in 4.18s`, exit 0 |
| DB baseline | `select count(*)` over `commande`, `reception`, `sachet`, `acces` | 5 commandes, 0 receptions, 99 sachets, 126 acces. CMD-2026-009 to 013, 013 at `Expédié`. **Unchanged.** |

No `supabase db reset`, `start` or `stop` was run. No browser was rendered: everything
below is source-to-source comparison plus read-only SQL, per the standing rules.

### Method

Two passes. First a mechanical one: every button label, table header, `h2` / `h3` / `h4`,
`F(...)` field name, `.empty` text, `.note` text, `raison` (disabled reason), `div.k` key
and `<label>` was extracted from each mockup render function by its original line range,
then searched for in the React module that replaces it, with HTML entities decoded. Second
a manual read of the pairs the first pass flagged, plus a full read of the screens where
structure and not wording was at risk (A, C, G, L, M, S, U).

The mechanical pass is why this report can say a screen's wording is clean rather than
only that nothing jumped out. Screens D, H, I, K, N, O, P and T came back with zero label
divergences against their own module, which is real evidence and is recorded as such.

---

## 2. Cross-cutting findings

These affect many screens at once, so they are stated once and referenced per screen.

### X1. Every disabled button shows a visible reason line the mockup never shows

`B(o)` at mockup line 616 to 623 puts the reason in `title=` only. The string
`class="why"` appears **zero times** in the whole 2733-line mockup (verified by count).
`src/components/Btn.tsx:75` renders `{inactif && pourquoi ? <span className="why">...` in
addition to the `title`, and `.why` in `docs/reference/mockup-v31.css:48` styles it as a
visible block under the control.

The reason *text* matches verbatim where it exists (`'Réservé à : ' + qui.join(' ou ')`,
`Btn.tsx:54` against mockup line 619), so this is not a wording bug. It is a layout bug:
every disabled control in the app grows an 11.5px grey line the mockup does not have. The
`Btn.tsx` comment at lines 9 to 10 states the mockup "also carries a `.why` line under the
button", which is where the mistake came from: the stylesheet carries the rule, the markup
never uses it.

**Verdict: diverges. Visible on every screen. Low effort to fix (drop line 75).**

### X2. The "screen not visible" wording changed

Mockup `pasVisible(k)`, line 1623: `Écran pas visible pour {role}.`
React: `Écran L · Stock non accessible.` and seventeen siblings
(`Stock.tsx:76`, `FichesProduit.tsx:74`, `CommandesAttendues.tsx:45`,
`ControleQualite.tsx:51`, `Etiquettes.tsx:55`, `Litiges.tsx:32`, `NomsProposes.tsx:49`,
`ReceptionCommande.tsx:51`, `Receptions.tsx:56`, `BoxProduits.tsx:46`,
`Mouvements.tsx:67`, `Scan.tsx:72`, `Acces.tsx:30`, `Journal.tsx:35`, `MonPoste.tsx:62`,
`Parcours.tsx:54`, `Suivi.tsx:32`).

Different sentence, and it drops the role name the mockup prints. **Diverges, systemic.**

### X3. `ADEF` placeholders replaced by a much larger panel

Mockup `ADEF(t)` at line 625 renders one compact orange chip: `à définir : {t}`.
React replaces these with `EnAttenteDeLukasz` (`src/components/EnAttenteDeLukasz.tsx`), a
three-line bordered panel with a code, a title, what is missing and the consequence.

This is sanctioned by PLAN.md section 5 ("build the seam, show the placeholder"), so it is
an intended divergence, not a defect. It is listed here because it changes the look of
screens L, M and K noticeably, and the acceptance bar is "cannot tell them apart".
**Intended divergence, flagged for the user's eyes only.**

One place where it was applied where the mockup did *not* use `ADEF`: screen A's kanban,
see A2.

### X4. File upload replaced by a real upload

Mockup `upload(o)` at line 626 to 634 is a simulation: a `.drop` button opens a `.picker`
of hard-coded fake filenames, and the chosen chip carries a `changer` link.
`src/components/FileField.tsx` does a real `storage.upload` and its chip carries `ouvrir`
and `retirer` instead of `changer`.

Correct and necessary (PLAN.md section 6). **Intended divergence.** One inconsistency: the
facture control on screen C did *not* move to `FileField` and still renders the mockup's
simulated three-filename picker, permanently open instead of opening on click
(`FicheCommande.tsx:680-692`). See C5.

---

## 3. Screen by screen

### NAV, the left menu

Mockup `renderNav`, original 1612 to 1626. React `src/components/Nav.tsx`.

**Verdict: diverges (three findings).**

- **NAV1.** The mockup's menu is driven by `NAV` (mockup line 1611), not by
  `ECRANS_ACCES` (line 298). They differ on one entry: `NAV` has `['U','Colis']`,
  `ECRANS_ACCES` has `['U','Colis / Parcours']`. `ECRANS_ACCES` is used only by screen S.
  `Nav.tsx:83` maps `ECRANS_ACCES`, so the menu entry reads **"Colis / Parcours"** where
  the mockup reads **"Colis"**.
- **NAV2.** Mockup line 1616: `if(k==='U'&&S.role==='Gauthier')l='Parcours';`. Gauthier's
  entry is relabelled. React has no such branch, so Gauthier sees "Colis / Parcours".
- **NAV3.** Mockup `aFaire(k)` (line 1597 to 1610) returns a count for **A, U, K, L, M, N
  and Q**, and `renderNav` prints `<span class="nbadge">` for any non-zero one.
  `Nav.tsx:74` hardcodes `const compte = lettre === 'Q' ? ... : 0`, so six of the seven
  badges never appear. The nav badge is how people find work, so this is more than
  cosmetic.

Minor, recorded without a finding number: the mockup lights "Commandes" when you are on U
and can see A (line 1617), and lights both "Stock" and "Colis / Parcours" for screen J.
React's `GROUPE` map picks exactly one owner per screen.

---

### A, Commandes

Mockup `renderA`, original 1627 to 1657. React `src/screens/commandes/Commandes.tsx`.

**Verdict: diverges (four findings).**

- **A1. Kanban card opens the wrong screen.** Mockup line 1648:
  `<div class="kcard" data-act="uOuvrir" ...>`, which opens the **Parcours (U)** on the
  right step. `Commandes.tsx:196`: `onClick={() => navigate('/commandes/' + c.id)}`, which
  opens **C, Fiche commande**. This is the primary navigation gesture on the primary
  screen, and it contradicts the "parcours" model in CLAUDE.md ("an order is handled on
  one single screen, one step at a time").
- **A2. "Montant non lu" lost its prefix and its styling.** Mockup line 1648:
  `ADEF('Montant non lu')`, which renders `à définir : Montant non lu` in the orange
  `.adef` chip. `Commandes.tsx:201`:
  `<span className="ecart">Montant non lu</span>`. Wrong text, wrong class.
- **A3. The archived view drops the "+ Nouvelle commande" button.** The mockup builds the
  header once (lines 1637 to 1639, with the button) and only then branches into the
  archived table, so the button is present in both views. `Commandes.tsx:83-90` builds a
  separate header for the archived branch with only "Retour au kanban".
- **A4. The "Blocages" tab shows a different thing entirely.** Mockup line 1641:
  `if(ong==='blocages')return h+renderTListe();` returns the **T, Suivi list**: one
  `.rrow` per order with supplier, id, `pill st` status, `{done}/{total} étapes`, and
  `bloqué : {step}` or `en cours : {step}`. `Commandes.tsx:150-181` renders its own
  invented block: supplier, id and a row of `Badge` chips, no step count, no current step.

Verified faithful: the kanban column set and ordering (`STATUTS`, `Commandes.tsx:184-187`
against mockup 1651), the archived table's six headers verbatim, the "facture manquante"
pill, the "Livraison attendue" line and its `orange` retard variant, the four badge texts
including the `Litige ×N` pluralisation. The tabs are gated on `peutModifier('A')` rather
than on a role name; with the seeded matrix that is the same set, and it is the documented
decision C2.

---

### B, Nouvelle commande

Mockup `renderB` + `tableLignesEdit`, original 1658 to 1724. React
`src/screens/commandes/NouvelleCommande.tsx` and `TableLignesEdit.tsx`.

**Verdict: faithful, with one styling divergence.**

The mechanical pass found no missing label once the `renderCLignes` overlap (1705 to 1724
belongs to C) is discounted. B1's radio pair, the two upload labels, the "Fichier non PDF :
refusé." note, the two `raison` strings, B2's three `div.k` keys and the fiche fournisseur
block, and all eight `tableLignesEdit` headers are present.

- **B1.** Mockup line 1676 and 1686 wrap the order id in
  `<span class="muted small">{id}</span>`. React passes it into the title string
  (`NouvelleCommande.tsx:271`, `:390`: `nom={'Nouvelle commande ' + cmdId}`), so the id
  renders at full title weight instead of small and grey.

---

### C, Fiche commande

Mockup `renderCLignes` / `renderC` / `renderC1` / `renderC2` / `renderC3` / `renderC4`,
original 1705 to 1875. React `src/screens/commandes/FicheCommande.tsx`.

**Verdict: diverges (five findings).**

- **C1. A disabled button disappears instead of being disabled.** Mockup line 1848: when
  the facture cannot be uploaded yet and the order is not closed or cancelled, it renders
  a *disabled* "Uploader la facture" carrying
  `raison: 'Actif dès Statut commande = Payé, jusqu'à Clôturée'`. React
  (`FicheCommande.tsx:709`) renders `: null`. The button, and its reason, are gone. That
  exact French string appears nowhere in `src/`.
- **C2. Two inline error notes became toasts.** Mockup line 1780 renders
  `<div class="note">Commentaire obligatoire.</div>` inside the "Signaler un problème"
  panel; mockup line 1867 renders `<div class="note">Fichier et montant obligatoires.</div>`
  inside the "Ajouter un avoir" panel. React shows them as transient toasts
  (`FicheCommande.tsx:197` and `:264`) and drops the trailing period from both.
- **C3. An invented disabled reason on "Annuler la commande".** The mockup's two
  "Annuler la commande" buttons (lines 1791 and 1794) pass no `actif` and no `raison`.
  React adds `actif={peutAnnuler(c.statut)}` with
  `raison="Impossible une fois la commande payée"` (`FicheCommande.tsx:512` and `:531`).
  The guard is arguably right, but the string is not in the mockup and, combined with X1,
  it renders as visible text.
- **C4. The devis file has no "ouvrir".** Mockup line 1734 renders the filename followed by
  `<span class="op" ...>ouvrir</span>`. `FicheCommande.tsx:318` renders the filename alone.
- **C5. The facture picker is always open.** Mockup line 1845 calls `upload(...)`, which
  shows a single `.drop` button labelled "Déposer la facture (PDF ou photo)" and only opens
  the `.picker` when clicked. `FicheCommande.tsx:680-692` renders the label as a
  `<p class="small muted">` and the three-button `.picker` unconditionally.

Verified faithful: `renderCLignes` headers in both the short and the `recap` form
(11 headers, including `Présent / absent`, `Quantité reçue (kg)`, `Prêt à produire ?`),
the three C1 comparison tables and `resCell`, the four `CASES` checkboxes, the "Passer en
Vérifié" / "Signaler un problème" / "Débloquer" labels and their three `raison` strings,
C2's key-value block and its two payment `raison` branches, the "Il faut que tu transmettes
l'information au fournisseur." note, C4's "Double check facture / devis" table and the
"Avoirs" block including "Aucun avoir." and "Montant net :".

---

### D, Fournisseurs

Mockup `renderD`, original 1876 to 1899. React `src/screens/commandes/Fournisseurs.tsx`.

**Verdict: faithful.** Zero label divergences on the mechanical pass against the module
alone. Behaviour beyond labels not separately traced.

---

### E, Commandes attendues (and `renderRelier`)

Mockup `renderE` 1900 to 1918, `renderRelier` 1919 to 1936. React
`src/screens/reception/CommandesAttendues.tsx`.

**Verdict: diverges (one blocking finding).**

- **E1. BLOCKER: the "+ Réception" button does not exist anywhere in the app.** Mockup
  line 1904 puts `B({label:'+ Réception',col:26,act:'fNouvelle',qui:['LUMECAV'],kind:'big'})`
  in E's header, line 1940 puts the same button in F's header, and lines 2582 and 2648 put
  it in U's list and in the `colis_attente` step. The string "+ Réception" appears **zero
  times** in `src/`. The RPC exists (`supabase/migrations/0300_rpc_reception.sql:66`,
  `f_nouvelle()`) and the hook exists (`src/hooks/reception.ts:440`,
  `useNouvelleReception`), but `useNouvelleReception` has **zero call sites** in the whole
  repository. LUMECAV therefore cannot create a parcel, which is spec step 26 and the entry
  point to all of phase B.

Everything else in E, including the `renderRelier` control's labels, came back clean.

---

### F, Réceptions (and `renderFiche`)

Mockup `renderF` 1937 to 1952, `renderFiche` 1953 to 1982. React
`src/screens/reception/Receptions.tsx`.

**Verdict: diverges.** Same finding as E1: mockup line 1940's "+ Réception" is absent.
No other label divergence.

---

### G, Réception de commande

Mockup `renderGVideo` 1983 to 1991, `renderGEch` 1992 to 1999, `renderGLigne` 2000 to 2024,
`renderG` 2025 to 2050. React `src/screens/reception/ReceptionCommande.tsx`.

**Verdict: diverges (two findings).**

- **G1. The "Prêt à produire" line lost three of its five parts.** Mockup line 2006 renders
  `Grammage sachet <b>…</b> · {sachetsTxt(l)}` then, optionally, `· nom proposé le …`, then
  either a `<span class="pill">étiquettes imprimées…</span>` (with the ", à recoller" and
  ", en attente de la Réf. CBDOO" variants) **or** an
  `Imprimer les étiquettes` button (col 69 or 50). `ReceptionCommande.tsx:324-329` keeps
  only the grammage and the "nom proposé le" suffix. The sachet count, the pill and the
  button are gone. "Imprimer les étiquettes" appears in `src/` only in
  `ControleQualite.tsx`, never in `ReceptionCommande.tsx`.
- **G2. A disabled-reason is unreachable.** Mockup line 2019 passes
  `raison:'Actif si Analyse Fournisseur OK ? = Reçue OK'` to the analyse upload.
  `ReceptionCommande.tsx:392` uses `disabled={l.analyse !== 'Reçue OK' || clos}` on a
  `FileField`, and `FileField` has no `raison` prop, so the reason is never shown. That
  string appears nowhere in `src/`.

Also missing, same line 2009: the `contrôle en cours, étape {n}` hint line.

Verified faithful: the two `.seg` toggles and their four button labels
(`présent` / `absent`, `Reçue OK` / `Manquante`), their four `div.k` keys, the
"Uploader l'analyse" label, the "Contrôler" button and both its `raison` branches
("Actif seulement si présent", "Analyse fournisseur d'abord"), the "colis attendu" line and
the three closed-line messages, verbatim.

---

### H, Contrôle qualité

Mockup `renderH`, original 2051 to 2139. React
`src/screens/reception/ControleQualite.tsx`.

**Verdict: faithful.** The largest render function in the mockup and the mechanical pass
found **zero** missing labels against `ControleQualite.tsx` alone: all 43 extracted
strings, including the checklist wording, the verdict labels and every `raison`, are
present. Per-answer behaviour was not separately traced; `tests/verdict.test.ts` covers
`verdict()` with 47 passing cases.

---

### O, Noms proposés

Mockup `renderO`, original 2140 to 2157. React
`src/screens/reception/NomsProposes.tsx`.

**Verdict: faithful.** Zero label divergences. The only flag was the `h2`, which React
builds through `TitreEcran` (see the note under T).

---

### I, Litiges

Mockup `renderI`, original 2158 to 2182. React `src/screens/reception/Litiges.tsx`.

**Verdict: faithful.** Zero label divergences.

---

### J, Étiquettes

Mockup `renderJ`, original 2183 to 2215. React
`src/screens/reception/Etiquettes.tsx`.

**Verdict: diverges (one finding).**

- **J1. Both context back buttons are missing and a third was invented.** Mockup line 2189
  renders `Retour au batch` (when arrived from L) or `Retour à la réception` (when arrived
  from G). Neither string is in `Etiquettes.tsx`. What is there instead is
  `Retour au contrôle` (`Etiquettes.tsx:219`), which appears nowhere in the mockup.
  Note that `Retour à la réception` does exist in `CommandesAttendues.tsx` and
  `ControleQualite.tsx`, so this is specific to J.

Also: the mockup's per-batch `h3` reads `{ref} · Batch {batch}`; the React block title
(`Etiquettes.tsx:103`) does not contain the literal `· Batch`. Worth a glance.

---

### K, Fiches produit

Mockup `renderK` 2216 to 2234, `renderFicheProduit` 2235 to 2277. React
`src/screens/produits/FichesProduit.tsx`.

**Verdict: faithful.** Zero label divergences, including the six-status flow wording and
the price labels. This is the screen where a `Valider les prix` / `Valider prix` slip would
live and there is none: every button label round-trips.

---

### L, Stock (and `renderLRef`, `renderLBatch`)

Mockup `renderL` 2278 to 2323, `renderLRef` 2324 to 2331, `renderLBatch` 2332 to 2342.
React `src/screens/stock/Stock.tsx`.

**Verdict: diverges (five findings). The worst screen in the app for fidelity.**

- **L1. The "Fonds de sachet par variété" table lost three of its eight columns.** Mockup
  line 2308 headers, in order:
  `Réf. CBDOO | Sachet small bud | Small bud (g) | Vendus (option) | Stock option small bud (g) | Sachet trim | Trim (g) | Option small bud sur la fiche`.
  `Stock.tsx:385-389` has five: it drops **Vendus (option)**, **Stock option small bud (g)**
  and **Option small bud sur la fiche**. The third one carried the `créée` /
  `demandée à Lukasz` state, so the small-bud option status is now invisible.
- **L2. "À recommander" lost its "Dernier achat" column.** Mockup line 2313 has five
  columns ending `Rupture estimée | Dernier achat | (button)`. `Stock.tsx:498-501` has
  four. The string "Dernier achat" is not in `src/`.
- **L3. The "Plan du box" tab lost its whole "À déposer" half.** Mockup line 2319 renders
  `À déposer` (table `Sachet | Réf. CBDOO | Poids | Emplacement au box`, or
  `Rien à déposer.`) **then** `À ramener`, then the "Imprimer le plan du box" button.
  `Stock.tsx:537-560` renders only "À ramener". "Emplacement au box" and "Rien à déposer."
  are absent from `src/`. The "Dernier plan imprimé le …" line is also absent.
- **L4. `renderLRef` lost the "Option créée sur la fiche" button.** Mockup line 2327,
  col 105, `qui:['Lukasz']`. Not in `src/`.
- **L5. `renderLBatch` lost the "Scanner" button.** Mockup line 2341 puts
  `B({label:'Scanner',col:94,act:'lScanner',args:[l.id],qui:['LUMECAV']})` first in the
  "Répartition local / box" actions row, so LUMECAV can jump from a batch straight into a
  scan. `Stock.tsx:748` onward has the répartition edit controls but no "Scanner". The
  mockup's `Étiquettes` button in the same header (line 2338) is also absent.

Verified faithful: the six tab labels, verbatim and in order
(`Stock | Ventes | Small bud | À ramener / à recommander | Plan du box | Box produit`,
`Stock.tsx:94-101` against mockup 2284); all eleven headers of the "Par Réf. CBDOO" table,
verbatim and in order; the "Ventes" table's six headers; the "Fins de sachet" table's nine
headers; the "À ramener du box" table's six headers.

---

### M, Scan

Mockup `renderM`, original 2343 to 2375. React `src/screens/stock/Scan.tsx`.

**Verdict: diverges (two findings).**

- **M1. "Annuler le dernier scan" is gone.** Mockup line 2355, in the "Sachet vide" mode's
  Scanner block: `B({label:'Annuler le dernier scan',col:102,...,kind:'sec',actif:!!S.ui.mDernier, raison:"Actif tant que rien d'autre n'a été scanné"})`.
  Neither the label nor its reason is anywhere in `src/`. In its place
  `Scan.tsx:298` has `Corriger la réponse Oui / Non`, which is a different control for a
  different purpose (the "Corriger cette étape" rule) and does not exist in the mockup.
- **M2. The scan result lost its per-reference tally.** Mockup line 2358, local mode,
  after "Emplacement", renders a key-value line keyed on the reference itself:
  `<div class="k">{ref}</div><div>local {n} · box {m}</div>`. `Scan.tsx:287-295` keeps
  "Emplacement" (verbatim, including the `à saisir sur L · Stock` fallback) but replaces
  what follows with an `EnAttenteDeLukasz code="LU-06"` panel. The `Restants` key from the
  "vide" mode branch is likewise absent from `src/`.

Verified faithful: the two mode tabs (`Au local`, `Sachet vide`), the "À ramener" and
"Scanner QR" block titles, the two scanner `raison` strings ("Aucun sachet",
"Réponds à la question du sachet précédent"), the "Définir la small et la trim ?" panel
with its `Oui` / `Non` / `Valider` buttons and the `Small bud (g)` / `Trim (g)` labels.

---

### N, Mouvements

Mockup `tableMouvements` + `renderN`, original 2376 to 2389. React
`src/screens/stock/Mouvements.tsx`.

**Verdict: diverges (one minor finding).**

- **N1.** Mockup line 2383 renders
  `<div class="note">Type, Réf. CBDOO, grammes et commentaire obligatoires.</div>`
  inline in the manual-movement form. That string is absent from `src/`; by analogy with
  C2 it is likely a toast, but I did not confirm which mechanism replaced it, so treat the
  mechanism as **not verified** and the string as missing.

Verified faithful: all seven `tableMouvements` headers verbatim
(`Date | Réf. CBDOO | Batch / Sachet | Type | Grammes | Qui | Commentaire`) and the
"Aucun mouvement." empty state.

---

### P, Box produit

Mockup `renderP`, original 2390 to 2413. React `src/screens/stock/BoxProduits.tsx`.

**Verdict: faithful.** Zero label divergences.

---

### T, Suivi

Mockup `renderT` / `renderTListe` / `renderTCommande`, original 2485 to 2564. React
`src/screens/transverse/Suivi.tsx`.

**Verdict: faithful, as a standalone screen.** Zero label divergences: the six
`renderTCommande` headers, the `bloqué` / `en cours` wording, the `depuis N jours` suffix,
`livraison en retard`, `clôturée, facture manquante`, `terminée` and the "Ouvrir" and
"Retour au parcours" buttons are all present.

Caveat: `renderTListe` is also the body of screen A's "Blocages" tab in the mockup, and
React did not reuse it there. See A4.

Note on the `h2` flags throughout this report: React builds every screen title through
`TitreEcran` (`src/components/Hdr.tsx:16-37`), which emits
`<span class="let">{lettre} · </span>{nom}` exactly as the mockup does. The mechanical pass
cannot see through the component, so every `H2 | X · Name` line it reported is a false
positive and none of them is a finding.

---

### U, Parcours

Mockup `renderU` 2565 to 2622, `renderEtapeU` 2623 to 2667. React
`src/screens/transverse/Parcours.tsx`, `EcranEtape.tsx`, `Embarque.tsx`.

**Verdict: diverges. The shell is a careful port; the embedded dispatch is not.**

#### The shell, `Parcours.tsx`

Faithful: the `.ubar` with `Étape {i+1} / {n}`, both arrow buttons and the `avancer`
yellow rule, the dot states, the `.udots` grouping into `Commande` / `Colis` / one group
per line / `Fin` with `{done}/{total}` and per-dot `title` including ` (sautée)`, the
`À venir` panel with its `après : {step}` line, the `En attente de {…}` panel with the
`depuis N jour(s)` line, the `Litige en cours` / `Appelle CBDOO pour le régler.` panel,
the back-button label triple (`Retour aux commandes` / `Retour aux colis` /
`Retour à la liste`, chosen from the matrix rather than a role name, decision C2), the
`Suivi` button, and `Corriger cette étape`.

- **U1. Gauthier's list title is wrong.** Mockup line 2580:
  `${S.role==='LUMECAV'?'Colis':'Parcours'}`. `Parcours.tsx:67`:
  `{peutVoir('A') ? 'Parcours' : 'Colis'}`. Gauthier cannot see A, so React shows "Colis"
  where the mockup shows "Parcours". Same root cause as NAV2.
- **U2.** "+ Réception" missing from the U list header (mockup line 2582). See E1.
- **U3. The "Litige en cours" panel fires on the wrong condition.** Mockup line 2609:
  `x.kind==='litige' && !x.fait && S.role==='LUMECAV'`. `Parcours.tsx:254`:
  `x.externe && x.bloque && !x.fait`. `externe` includes Gauthier, and `bloque` is broader
  than `kind==='litige'`, so Gauthier can be shown a litige panel on a step that is not a
  litige. Same widening at `Parcours.tsx:150` (`titreOrange` adds `|| x.bloque` to the
  mockup's `kind==='litige'`).
- **U4.** `Corriger cette étape` carries an invented `raison="Correction en cours"`
  (`Parcours.tsx:236`); the mockup passes no `raison` (line 2601). Visible because of X1.
- **U5. The "new order" wrapper is missing.** Mockup lines 2568 to 2576: `/parcours` with
  arg `nouvelle` renders its own header `U · Nouvelle commande`, an `Annuler` button, and
  a frozen step bar reading `Étape 1` / `Devis` / Lukasz, *then* embeds B1. React routes
  `/parcours/nouvelle` straight to `NouvelleCommande`, which prints its own
  `B1 · Nouvelle commande` header. The strings `U · Nouvelle commande` and that `Annuler`
  are absent from `src/`.

#### The embedded dispatch, `EcranEtape.tsx`

**U6. This is the largest fidelity divergence in the build.** The mockup's `renderEtapeU`
shows, for each step, only the *one block* that step is about. `EcranEtape.tsx` embeds the
*whole screen* and relies on `embedded` to drop the header, and `embedded` does nothing
else: `FicheCommande.tsx:296` is its only use in that file, and it only removes the `Hdr`.

Step by step, mockup line against `EcranEtape.tsx` line:

| Step `kind` | Mockup shows (line) | React shows | |
|---|---|---|---|
| `devis` | a 4-key block: Fichier, Fournisseur lu, Montant, Créée (2639) | whole screen C (34-45) | diverges |
| `fournisseur` | B2 if unvalidated, else a 4-key block: Fournisseur, IBAN de référence, Téléphone WhatsApp, Commentaire (2640-2643) | B if `!fait`, else whole C (48-59) | diverges |
| `lignes` | B3 if unvalidated, else `renderCLignes` alone (2644-2647) | B if `!fait`, else whole C (48-59) | diverges |
| `verif` | `renderC1` alone (2648) | whole C (34-45) | diverges |
| `paiement` | `renderC2` alone (2649) | whole C | diverges |
| `expedition` | `renderC3` alone (2650) | whole C | diverges |
| `facture` | `renderC4` alone (2651) | whole C | diverges |
| `colis_attente` | a 2-key block (Livraison attendue, Tracking) + `+ Réception` + `Commandes attendues` (2652) | whole screen E (62-67) | diverges |
| `relier` | a `Commande` key block, plus `Corriger : il y a une commande` when samples (2633-2635) | whole screen E with `?relier=` (74-81) | diverges |
| `photos_ech` | a 2-key block: `Nombre d'échantillons` input + camera `Prendre les Photos échantillons` (2636) | whole `FicheColis` (69-72) | diverges |
| `video` | `renderGVideo` alone (2654) | whole screen G (83-93) | diverges |
| `ech` | `renderGEch`, or `Après la vidéo.` (2655) | whole screen G | diverges |
| `presence` / `analyse` | a Produit/État block with `Pas reçu` when awaited, else `renderGLigne` alone (2657-2659) | whole screen G | diverges |
| `controle` | `renderH`, **plus** a bordered `Choisir le nom` block wrapping `renderO` when `etapeH(l)==='O'` (2660) | `ControleQualite` alone (96-103) | diverges |
| `litige` | a Décision/Tranché block once arbitrated, else `renderI` (2661) | always `Litiges` with `?ligne=` (105-112) | diverges |
| `etiquettes` | `renderJ` (2662) | `Etiquettes` (114-121) | faithful |
| `fiche` | `renderK` (2663) | `FichesProduit` (123-130) | faithful |
| `ech_eval` | `renderEchEval` (2664) | `EvaluationEchantillons` (133-134) | faithful |
| `cloture` | a block with the order's **actual** `statut` pill + Clôturée le (2665) | a pill hardcoded to `'Clôturée'` or `'en cours'` (137-147) | diverges |
| default | `<div class="block ro"><p class="empty">Rien à afficher.</p></div>` (2666) | bare `<Empty>` without the block (149-150) | diverges, trivial |

Five French strings the mockup renders in this dispatch are absent from `src/` entirely:
`Après la vidéo.`, `Corriger : il y a une commande`, `Nombre d'échantillons`,
`Choisir le nom` in the U context (it exists in `ControleQualite.tsx` and
`NomsProposes.tsx`, but not as the wrapper block U adds), and `État` as a key.

Beyond the wording, this breaks the cross-cutting rule "an order is handled one step at a
time": on the `verif` step a person now sees the payment, shipping, invoice and avoirs
blocks as well, all live. `EcranEtape.tsx` also invents
`<Empty>En attente d'un colis.</Empty>` (line 92), which is not in the mockup.

---

### Q, Mon poste

Mockup `renderQ`, original 2668 to 2685. React
`src/screens/transverse/MonPoste.tsx`.

**Verdict: faithful.** The `PERSONNES` tab strip, the `Rien à faire pour {perso}.` empty
state, the `.task` card structure (uppercase supplier at 800 weight / 17px / 140px min
width, then `.tt`, then the `muted small` short id), and the `Fait` button with
`qui={[t.pour]}` and `col={7}` all match mockup lines 2673 to 2681 line for line.
The "most recent on top" ordering is server-side and **not verified** here.

---

### R, Journal

Mockup `renderR` + `tableJournal`, original 2686 to 2698. React
`src/screens/transverse/Journal.tsx`.

**Verdict: faithful.** Zero label divergences. The six `tableJournal` headers, including
`Ancienne valeur` and `Nouvelle valeur`, and the `Personne : toutes` filter placeholder
are present.

---

### S, Accès

Mockup `renderS`, original 2699 to 2734. React
`src/screens/transverse/Acces.tsx`.

**Verdict: diverges (one finding).**

- **S1. The lock is far too wide.** Mockup line 2712:
  `const lock = k==='S' && r==='Admin';` locks exactly **one** cell, Admin's own level on
  screen S, so an admin cannot lock themselves out. `Acces.tsx:71`:
  `const verrouille = estAdmin(r);` locks the **entire Admin column**, all 21 cells. An
  admin can no longer be given `voir` or `rien` on any screen, which the mockup allows for
  twenty of them.

Verified faithful: the table shape (`Écran` + one `Who` chip per role), the row labels
taken from `ECRANS_ACCES` (which is correct here, unlike NAV1), and the `NIVEAUX` option
list.

---

## 4. Permission matrix, 21 screens x 6 roles

Method: `accesDefaut()` (mockup original lines 300 to 324) was transcribed verbatim into a
script, expanded through the same `set()` / `o[r] || 'rien'` logic and the same `ROLES`
order, giving 126 expected rows. The seeded table was read with
`docker exec -i supabase_db_Lumecav psql -U postgres -d postgres -c "select ecran, role, niveau from acces;"`,
giving 126 rows. The two sets were compared with `comm` on sorted `ecran|role|niveau`
triples.

**Result: 126 of 126 cells compared. Exactly one differs.**

```
only in accesDefaut():  N|Jay|voir
only in the acces table: N|Jay|modifier
```

That is decision C2 in PLAN.md section 9: Jay on screen N moves from `voir` to `modifier`.
**No other cell differs. PASS.**

Row count confirmed at 126 on both sides, so nothing is missing and nothing is extra. Spot
checks worth recording because they are the ones most easily got wrong, and all of them
match: `R` is `voir` for both Lukasz and Admin (Admin is *not* `modifier` on the Journal);
`S` is `voir` for Lukasz but `modifier` for Admin; `T` is `voir` for both; `M` is `rien`
for Lukasz; `U` is `rien` for Jay; `K` is `rien` for LUMECAV; `D` is `voir` for Karol; `Q`
is `modifier` for all six.

One tooling note, not a finding about the app: GNU `diff` is intercepted in this
environment and reported "Files are identical" for two files that differ by one line.
`comm` and `grep` gave the correct answer. Anyone repeating this check should not trust a
bare `diff`.

---

## 5. Findings, ranked

### Blocker

1. **E1** No "+ Réception" button anywhere. `useNouvelleReception`
   (`src/hooks/reception.ts:440`) has zero call sites. LUMECAV cannot create a parcel;
   phase B has no entry point. Belongs in E (mockup 1904), F (1940), U's list (2582) and
   U's `colis_attente` step (2652).

### High

2. **U6** `EcranEtape.tsx` embeds whole screens where the mockup embeds one block, on 15 of
   19 step kinds. Breaks the one-step-at-a-time rule and loses five French strings.
3. **A1** Kanban cards open C instead of U.
4. **A4** The "Blocages" tab renders an invented block instead of `renderTListe()`.
5. **L1 / L2 / L3** Screen L is missing three table columns, one whole sub-section, and two
   buttons (**L4**, **L5**).
6. **S1** The Admin column of the access matrix is entirely read-only; the mockup locks one
   cell.
7. **X1** Every disabled button grows a visible `.why` line the mockup never renders.

### Medium

8. **NAV3** Six of seven nav badges never appear.
9. **G1** The "Prêt à produire" line loses the sachet count, the "étiquettes imprimées"
   pill and the "Imprimer les étiquettes" button.
10. **M1** "Annuler le dernier scan" and its reason are gone.
11. **J1** Both context back buttons replaced by an invented "Retour au contrôle".
12. **C1** A disabled button and its reason vanish instead of rendering disabled.
13. **U3** "Litige en cours" fires on `bloque` and for Gauthier.
14. **U5** The "U · Nouvelle commande" wrapper is missing.
15. **X2** The "not visible" sentence changed on all 17 screens.

### Low

16. **A2** `à définir :` prefix and `.adef` class lost on "Montant non lu".
17. **A3** "+ Nouvelle commande" missing from the archived view.
18. **C2 / N1** Inline `.note` errors became toasts and lost their trailing period.
19. **C3 / U4** Two invented `raison` strings.
20. **C4** No "ouvrir" on the devis file. **C5** The facture picker is permanently open.
21. **G2** A disabled reason unreachable through `FileField`.
22. **M2** The per-reference local/box tally line is gone from the scan result.
23. **NAV1 / NAV2 / U1** The U menu entry reads "Colis / Parcours" instead of "Colis", and
    Gauthier's relabel to "Parcours" is missing in both the menu and the list title.
24. **B1** The order id in B2/B3 titles is no longer `muted small`.
25. **U6 tail** `cloture` shows a hardcoded pill instead of the order's status; the default
    case loses its block wrapper.

### Intended divergences, recorded so nobody re-reports them

- **X3** `ADEF` chips replaced by `EnAttenteDeLukasz` panels (PLAN.md section 5).
- **X4** Simulated upload replaced by real storage (PLAN.md section 6).
- Screen gating moved from role names to `peutVoir` / `peutModifier` throughout
  (PLAN.md decision C2). Checked against the seeded matrix on A, U, Q and S: equivalent in
  every case I traced, except where noted as U1 and NAV2.

---

## 6. What was not verified

Stated plainly rather than guessed at.

- **Runtime behaviour.** Nothing was rendered in a browser, per the standing rule. Every
  finding is a source-to-source comparison. A divergence marked here is a divergence in the
  code; whether it is visible to a given person at a given moment depends on data I did not
  exercise.
- **The six items the parent agent pre-confirmed** (multiple yellow steps, `Expédié` grey
  and `sautee`, the `redige` restricted view, `retour()` refusals, `tache_ouverte_unique`,
  `verifier_cloture` gating on step 79, the 13 corrections). Taken as given and not
  re-derived. Nothing found here contradicts any of them.
- **Ordering and filtering done server-side**: Q's "most recent on top", U's "Colis à
  traiter" visibility rule (mockup line 2583 gates it on `lum || role==='Lukasz'`, React
  shows it whenever the query returns rows), T's `bloque`-first sort.
- **Screens D, H, I, K, O, P** beyond the mechanical label pass. Their label sets are
  clean, which is real but partial evidence. Their control flow, guards and empty states
  were not read line by line.
- **N1's replacement mechanism.** The string is missing; whether a toast took its place is
  unconfirmed.
- **The `docs/reference` slices themselves** were trusted as verbatim. Where a range was
  outside them (`accesDefaut`, `B()`, `upload()`, `ADEF()`, `aFaire()`, `NAV`) the original
  file was read with `sed -n` directly, as the README instructs.

---

## 7. Recommendation

**REQUEST_CHANGES.** The permission matrix passes cleanly and eight of the twenty-one
screens are faithful down to the last label, which is a good result for the mechanical part
of the port. But E1 alone means the application cannot complete its own happy path, and U6
means the screen the whole spec is organised around does not behave the way the spec's
cross-cutting rules require. Neither is a wording slip; both need code.
