# Wave 6 verification: screen-by-screen fidelity, A to U, after wave 5

Fidelity verification lane, run against `master` at `d882cca` (wave 5 is `c509349`), plus the
uncommitted Edge Function fix and `public/`. No source file was modified. This lane wrote no
code in any wave.

**Verdict: FAIL.**

Not for the reasons wave 4 failed. The blocker is gone, 26 of the 29 actionable wave 4
findings are closed, and the permission matrix still passes with exactly the one intended
differing cell. What keeps this at FAIL is U6, which is open by decision and not by
oversight, plus fifteen divergences this pass found that wave 4 did not, two of which are
functional rather than cosmetic: a button that cannot navigate (W6-9) and an inverted
condition that hides a value and shows a placeholder in its place (W6-10).

Screen L absorbed most of wave 5's work and is now also where most of the new findings sit.
That is expected: it is the screen with the most tables, and a five-part fix touching eight
hooks is where a new slip is most likely.

---

## 0. Artifact versions confirmed

`C:\Users\LENOVO\Downloads\` holds four candidates. The highest of each pair was used and
both are the ones the brief names:

| File | Used |
|---|---|
| `crm-lumecav-maquette-25.html` | no |
| **`crm-lumecav-maquette-31.html`** | **yes, the UI contract** |
| `phase-a-crm-horizontal-v2-56-2.html` | no |
| **`phase-a-crm-horizontal-v2-58-2.html`** | **yes, the behaviour contract** |

No newer numbered version is present. Nothing in this report depends on prose in `PLAN.md`,
`HANDOFF.md` or `docs/`: every claim below cites a mockup line number and a React line
number, and both were read directly.

---

## 1. Toolchain evidence, fresh

| Check | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit` | `TypeScript: No errors found`, exit 0 |
| Lint | `npx eslint .` | `ESLint: No issues found`, exit 0 |
| Build | `./node_modules/.bin/vite build` | `built in 5.86s`, exit 0 |
| Tests | **not run, deliberately** | `inverses.test.ts` and `rls.test.ts` mutate rows; running them would invalidate the baseline this pass compares against |
| DB baseline, before | psql `select count(*)` | 5 commandes, 0 receptions, 99 sachets, 126 acces, 7 lignes, 315 mouvements, 50 ventes. CMD-2026-009 to 013, 013 at `Expédié` |
| DB baseline, after | same query, re-run at the end of the pass | **identical** |
| Working tree | `git status --short` | `M HANDOFF.md`, `M package.json`, `?? public/`, plus this report. No `src/` change |

No `supabase db reset`, `start` or `stop` was run. No browser was rendered and no headless
browser was driven. Everything below is source-to-source comparison plus read-only SQL.

### Method

Four passes, all mechanical first and read by hand second.

1. **Label pass.** Every `label:`, `raison:`, `F(...)`, `<th>`, `h2`/`h3`/`h4`, `div.k`,
   `.empty`, `.note`, `<label>`, `<option>`, `.op` and plain text node was extracted from
   each mockup render function by its original line range, HTML-entity-decoded and
   apostrophe-normalised, then searched for in the React module that replaces it and, on a
   miss, in the whole of `src/`. Escaped quotes inside the mockup's JS string literals are
   handled, which matters: wave 4's extractor truncated at `l\'` and silently dropped a
   dozen strings that way.
2. **Table-header pass.** Every `<tr>` made only of `<th>` in a mockup range, against every
   header row in the React module, matched by overlap and compared on column count. This
   pass is what catches a dropped column, which is the defect class wave 4's label pass is
   blind to when the remaining columns all match.
3. **Control-inventory pass.** Every `B({label:...})`, `camera({label:...})`,
   `upload({label:...})`, `SIM(...)` and `reprendre:` in a mockup range, against its module.
4. **Hand reading** of every pair either of the first three flagged, plus a full read of A,
   C1, C3, L, M, S, U and Nav.

The mechanical passes are why this report can say a screen's wording is clean rather than
only that nothing jumped out.

### One lesson from wave 4, applied and confirmed again

Wave 4 caught an error in the wave 1 brief: the claim that the mockup renders a visible
`.why` line under disabled buttons, when that CSS rule is dead and the markup never uses it.
The same check run the other way found **W6-8** below: `.sim` and `.tag` are live rules in
`src/index.css` that no React component uses, while the mockup's markup does use them. Trust
the artifact, in both directions.

A second instance: mockup line 1819 passes
`raison:'Actif seulement si Statut commande = Payé'` to "Marquer comme expédié" but passes
no `actif`. `B(o)` at line 620 only shows a reason on `o.actif === false`, so that string
never renders in the mockup either. `FicheCommande.tsx:943` omitting it is invisible.
**Recorded as a non-finding**, so nobody adds a string the mockup does not print.

---

## 2. Screen by screen, A to U

### NAV, the left menu

Mockup `NAV` 1611, `renderNav` 1612 to 1623, `aFaire` 1597 to 1610. React
`src/components/Nav.tsx`, `src/domain/constants.ts:210-221`.

**Verdict: near faithful. One partial fix, one carried minor.**

- NAV1 **fixed**. `ECRANS_NAV` is a verbatim port of `NAV` and carries `['U', 'Colis']`
  (`constants.ts:212`). `ECRANS_ACCES` keeps `Colis / Parcours` and is still what screen S
  reads, which is correct there.
- NAV2 **fixed**. `Nav.tsx:95`: `lettre === 'U' && !entreeParLesColis ? 'Parcours' : label`.
- NAV3 **partial**. Six badges of seven are live (`Nav.tsx:62-81`). K falls through to
  `default: return 0`, so the Produits badge is permanently absent. Wave 5 states why and it
  is a real design decision, not an oversight: `transitionsFiche` in `src/domain/prix.ts`
  carries no actor list, and the mockup's `aFaire('K')` at 1603 is defined purely by role
  name, which decision C2 forbids.
- Mockup line 1616's `if(k==='U'&&peutVoir('A'))return;` is ported verbatim at `Nav.tsx:90`.
- Carried minor, still present. Mockup line 1618 lights **Commandes** when you are on U and
  can see A, and lights **both** Stock and Colis for screen J. `Nav.tsx:24-36` maps one
  owner per screen (`J: 'U'`, no `U: 'A'`), so a Lukasz standing on a Parcours has no nav
  entry highlighted at all, because U is not rendered for him.

---

### A, Commandes

Mockup `renderA` 1627 to 1655. React `src/screens/commandes/Commandes.tsx`.

**Verdict: faithful. All four wave 4 findings closed.**

- A1 **fixed**. `Commandes.tsx:182`: `onClick={() => navigate('/parcours/' + c.id)}`, the
  mockup's `uOuvrir` at line 1645.
- A2 **fixed**. `Commandes.tsx:188`: `<span className="adef">à définir : Montant non lu</span>`,
  which is `ADEF('Montant non lu')` exactly (mockup 625).
- A3 **fixed**. The archived branch builds the same header, "+ Nouvelle commande" included
  (`Commandes.tsx:94`), matching the mockup's build-once-then-branch at 1629 to 1632.
- A4 **fixed**. `Commandes.tsx:166` renders `<LignesSuivi />`, screen T's own list extracted
  from `Suivi.tsx:54`, which is `renderTListe()` (mockup 1631, 2491). The invented badge
  block is gone, and the extracted component is a line-for-line port: `rid` supplier, id,
  `pill st`, `{faites}/{total} étapes`, then `bloqué : ` or `en cours : ` with the
  `· livraison en retard` and `· depuis N jours` suffixes, then
  `clôturée, facture manquante` or `terminée`.

Verified faithful and unchanged: the kanban column set and ordering, the six archived
headers, the "facture manquante" pill, the "Livraison attendue" line with its `orange`
retard variant, the four badge texts and the `Litige ×N` pluralisation.

Two trivia, recorded not as findings: the mockup's archived row links only the id and passes
`{ro:true}`; React makes the whole row clickable and derives read-only from
`statut === 'Annulée' || !peutModifier('C')` (`FicheCommande.tsx:193`), which covers
`Clôturée` differently. And React guards the "Livraison attendue" line on
`c.livraison_attendue` where the mockup prints it unconditionally for `Payé` / `Expédié`.

---

### B, Nouvelle commande

Mockup `renderB` 1658 to 1704, `tableLignesEdit`. React
`src/screens/commandes/NouvelleCommande.tsx`, `TableLignesEdit.tsx`.

**Verdict: faithful.**

- B1 **fixed**. `TitreEcran`'s `nom` takes a `ReactNode` and B2/B3 pass
  `Nouvelle commande <span className="muted small">{cmdId}</span>`, which is the mockup's
  1676 and 1686.

Label pass: 40 strings, zero real misses. Control pass: 6 controls, zero misses. All eight
`tableLignesEdit` headers round-trip.

---

### C, Fiche commande

Mockup `renderCLignes` 1705 to 1724, `renderC` 1725 to 1750, `renderC1` 1753 to 1796,
`renderC2` 1798, `renderC3` 1810 to 1828, `renderC4` 1829 to 1873. React
`src/screens/commandes/FicheCommande.tsx`.

**Verdict: diverges (three new findings). All five wave 4 findings closed.**

- C1 **fixed**. `FicheCommande.tsx:752-763` restores the disabled "Uploader la facture" with
  `raison="Actif dès Statut commande = Payé, jusqu'à Clôturée"`, mockup 1848 verbatim.
- C2 **fixed**. `:493` `Commentaire obligatoire.` and `:877` `Fichier et montant obligatoires.`
  are inline `.note` divs again, trailing periods included. The toasts are gone.
- C3 **fixed**. `Impossible une fois la commande payée` appears nowhere in `src/`.
- C4 **fixed**. `:338-344` puts an `ouvrir` link after the devis filename, going through the
  storage adapter, which is mockup 1733.
- C5 **fixed**. `:717-736` is a `.drop` button that opens the `.picker` on click, with a
  `changer` link once a file is chosen, which is `upload()`'s own shape at mockup 626 to 632.

New, see section 4 for detail: **W6-1** (the C1 prices table lost its `dernier Prix d'achat / g connu`
column), **W6-2** (`resCell`'s fallback is not `ADEF`), **W6-3** (C3's `Réceptions` key is
missing).

Verified faithful: `renderCLignes` in both the short and the `recap` form (11 headers),
the two remaining C1 comparison tables, the four `CASES` checkboxes, the "Passer en Vérifié"
/ "Signaler un problème" / "Débloquer" labels and their `raison` strings, C2's key-value
block and both payment `raison` branches, C4's "Double check facture / devis" table, the
"Avoirs" block with `Aucun avoir.`, `Montant net :` and the `Actif dès Statut commande = Payé`
reason on "Ajouter un avoir".

---

### D, Fournisseurs

Mockup `renderD` 1876 to 1899. React `src/screens/commandes/Fournisseurs.tsx`.

**Verdict: faithful.** Label pass: 12 strings, zero misses. Control pass: 5 controls, zero
misses. The screen has no table. Behaviour beyond labels and controls not separately traced.

---

### E, Commandes attendues

Mockup `renderE` 1900 to 1918, `renderRelier` 1919 to 1936. React
`src/screens/reception/CommandesAttendues.tsx`.

**Verdict: faithful. The wave 4 blocker is closed.**

- E1 **fixed**. `src/screens/reception/BoutonNouvelleReception.tsx:32` is the single place
  the label, `col={26}` and `qui={['LUMECAV']}` live, and it is rendered in all four places
  the mockup puts it:

  | Where | Mockup | React |
  |---|---|---|
  | E header | 1904 | `CommandesAttendues.tsx:69`, `kind="big"` |
  | F header | 1940 | `Receptions.tsx:61` |
  | U landing list | 2582 | `Parcours.tsx:78`, `kind="big"`, on `peutModifier('F')` |
  | U `colis_attente` step | 2648 | `EcranEtape.tsx:96` |

  `useNouvelleReception` returns the id and the button navigates to `/parcours/<id>`, which
  is what `A.fNouvelle` does at mockup 1030. Phase B has its entry point back.

Label pass: 16 strings, zero misses. Control pass: 4 controls, zero misses.

---

### F, Réceptions

Mockup `renderF` 1937 to 1952, `renderFiche` 1953 to 1980. React
`src/screens/reception/Receptions.tsx`.

**Verdict: diverges (one new low finding).** E1 fixed here too.

New: **W6-14**, the `Reprendre la photo` button. Mockup 1960 passes
`reprendre:'Reprendre la photo'` to `camera()`, and `camera()` at 1021 renders it as a
labelled, column-numbered, role-gated `sec` button once a photo exists. `FileField` renders
`ouvrir` / `retirer` links instead, and `Reprendre la photo` is nowhere in `src/`. This is a
refinement of the sanctioned X4, not a contradiction of it.

Otherwise clean: 28 label strings, 8 controls, one miss and it is W6-14.

---

### G, Réception de commande

Mockup `renderGVideo` 1983, `renderGEch` 1992, `renderGLigne` 2000 to 2024, `renderG` 2025
to 2050. React `src/screens/reception/ReceptionCommande.tsx`.

**Verdict: faithful. Both wave 4 findings closed.**

- G1 **fixed**. `ReceptionCommande.tsx:331-352` has all five parts of the "Prêt à produire"
  line back: grammage, the sachet count, the `nom proposé le` suffix, then either the
  `étiquettes imprimées` pill with its `, à recoller` and `, en attente de la Réf. CBDOO`
  variants or the `Imprimer les étiquettes` button at col 69 / 50. The
  `contrôle en cours, étape N` hint from mockup 2009 is back too.
- G2 **fixed**. `FileField` gained a `raison` prop rendered in `title` exactly as `Btn` does
  (`FileField.tsx:25`), and `ReceptionCommande.tsx:420` passes
  `Actif si Analyse Fournisseur OK ? = Reçue OK`, mockup 2019 verbatim.

Label pass: 42 strings, zero misses. The one control-pass flag is `Remplacer`, mockup 2019's
`reprendre:` on the analysis upload, which is the same W6-14 substitution as on F.

---

### H, Contrôle qualité

Mockup `renderH` 2051 to 2139. React `src/screens/reception/ControleQualite.tsx`.

**Verdict: faithful.** The largest render function in the mockup. Label pass: 44 strings,
zero misses. Control pass: 12 controls, zero misses. The screen has no table.

One instance of W6-14: mockup 2113's `reprendre: l.pretAProduire ? null : 'Reprendre la photo'`
on the product photo. Per-answer behaviour not separately traced.

---

### O, Noms proposés

Mockup `renderO` 2140 to 2154. React `src/screens/reception/NomsProposes.tsx`.

**Verdict: faithful.** Label pass: 15 strings, zero misses. Control pass: 7 controls, zero
misses. `Retour au contrôle` at `NomsProposes.tsx:110` is correct and is mockup 2144; wave 4
saw it on screen J, where it did not belong, and wave 5 moved it here.

---

### I, Litiges

Mockup `renderI` 2158 to 2182. React `src/screens/reception/Litiges.tsx`.

**Verdict: faithful.** Label pass: 21 strings, zero misses. Control pass: 3 controls, zero
misses.

---

### J, Étiquettes

Mockup `renderJ` 2183 to 2215. React `src/screens/reception/Etiquettes.tsx`.

**Verdict: faithful.**

- J1 **fixed**. `Etiquettes.tsx:80` `Retour au batch` (arrived from L, `?batch=`) and `:85`
  `Retour à la réception` (arrived from G, `?reception=`), driven off the query string,
  which is this app's `S.ui.jRetourL` / `S.ui.jRetourG`. The invented `Retour au contrôle`
  is gone from this file.

Label pass: 26 strings, zero misses. Header pass: the six `Sachet | Poids | Réf. CBDOO |
QR code | Lieu | (action)` columns match.

---

### K, Fiches produit

Mockup `renderK` 2216 to 2234, `renderFicheProduit` 2235 to 2276. React
`src/screens/produits/FichesProduit.tsx`.

**Verdict: faithful, with the NAV3 badge still missing.**

Label pass: 38 strings, zero misses, including the six-status flow wording and every price
label. Control pass: 12 controls, zero misses.

The `Derniers sachets` string my extractor flagged in this range belongs to
`bandeauDerniers()` at 2277, which is called from L and M and not from K. It is **W6-4**.

---

### L, Stock

Mockup `renderL` 2278 to 2322, `renderLRef` 2324 to 2331, `renderLBatch` 2332 to 2340.
React `src/screens/stock/Stock.tsx`.

**Verdict: diverges (nine new findings). All five wave 4 findings closed.**

Wave 4 called L "the worst screen in the app for fidelity". All five of its findings are
genuinely closed:

- L1 **fixed**. `Stock.tsx:382-393` has all eight "Fonds de sachet par variété" columns,
  including `Vendus (option)`, `Stock option small bud (g)` and
  `Option small bud sur la fiche` with its `créée` / `demandée à Lukasz` states.
- L2 **fixed**. `:514` has the `Dernier achat` column, populated from
  `LigneStockAffichee.dernierAchat` in the mockup's own `fournisseur · réf · prix · Batch`
  shape (`:526`).
- L3 **fixed**. `:563` prints `Dernier plan imprimé le`, `:566-588` is the whole `À déposer`
  half with `Emplacement au box` and `Rien à déposer.`, and the print button's `actif`
  counts both halves with mockup 2319's reason verbatim (`:618`).
- L4 **fixed**. `:697` `Option créée sur la fiche`, gated as mockup 2327 gates it.
- L5 **fixed**. `:844` `Scanner` at col 94 is first in the batch's "Répartition local / box"
  actions row, and `:785` `Étiquettes` at col 75 is back in the batch header.

Header pass: all ten mockup header rows match on column count and wording, except the Ventes
table (W6-7).

The nine new findings, detailed in section 4: **W6-4** (`bandeauDerniers()` missing),
**W6-5** (an invented `fin de variété proche` pill), **W6-6** (badge rendered as pill),
**W6-7** (Ventes lost a column and its cancel control), **W6-9** (a button that cannot
navigate), **W6-10** (an inverted emplacement condition), **W6-11** (a truncated string),
**W6-12** (`(reste pesé)` missing), **W6-13** (a second, lossy `tableMouvements`).
**W6-8** and **W6-15** also land on this screen.

---

### M, Scan

Mockup `renderM` 2343 to 2369. React `src/screens/stock/Scan.tsx`.

**Verdict: diverges. One wave 4 finding fixed, one still present by decision, one new.**

- M1 **still present.** `Annuler le dernier scan` (mockup 2355, col 102, `kind:'sec'`,
  `actif:!!S.ui.mDernier`, `raison:"Actif tant que rien d'autre n'a été scanné"`) is nowhere
  in `src/`. Wave 5 states plainly why: `A.mAnnulerDernier` (actions line 820) puts the bag
  back to `En stock local`, clears `vide_le`, drops the `Non` row from `fin_de_sachet` and
  journals at column 102, and there is no `m_annuler_dernier` in `0501_rpc_stock.sql`. The
  lane chose to leave the control out rather than ship a dead button, which is the right
  call. `Corriger la réponse Oui / Non` at `Scan.tsx:320` is correct and is a **different**
  control that the mockup also has (2359); the mockup has both, we have one.
- M2 **fixed**. `Scan.tsx:291-309` restores `Réf. CBDOO`, `Batch`, the bag's `n/total`, the
  per-reference `local N · box M` line keyed on the reference itself, and the `Restants`
  line in "vide" mode. The LU-06 panel sits next to `Emplacement`, which is the sanctioned
  X3 substitution.

New: **W6-4**, `bandeauDerniers()` is called at mockup 2347 in M as well as 2287 in L.

Verified faithful: the two mode tabs, the "À ramener" block including
`{ref} : {n} sachet(s) au box, ramenés {m}` (`Scan.tsx:174`), the "Scanner QR" block titles,
both scanner `raison` strings, the `Avertissement` key, and the
"Définir la small et la trim ?" panel with `Oui` / `Non` / `Valider` and the two gram
labels.

---

### N, Mouvements

Mockup `tableMouvements` 2372 to 2375, `renderN` 2376 to 2389. React
`src/screens/stock/Mouvements.tsx`.

**Verdict: near faithful. The wave 4 finding is closed.**

- N1 **fixed**. `Mouvements.tsx:139` renders
  `Type, Réf. CBDOO, grammes et commentaire obligatoires.` inline as a `.note`, trailing
  period included, exactly as mockup 2383 does.

Header pass: all seven `tableMouvements` columns match. The signed grammes prefix and the
`CRM SAV` suffix are both present (`:231-237`).

New: **W6-8** (`Saisie CRM SAV (webhook)` loses the `SIM` look) and **W6-15** (the `who()`
actor chip is dropped in the `Qui` column).

---

### P, Box produit

Mockup `renderP` 2390 to 2413. React `src/screens/stock/BoxProduits.tsx`.

**Verdict: faithful.** Label pass: 18 strings, zero misses. Control pass: 7 controls, zero
misses. Both header rows match.

---

### T, Suivi

Mockup `renderT` 2485, `renderTListe` 2491 to 2498, `renderTCommande` 2499 to 2564. React
`src/screens/transverse/Suivi.tsx`.

**Verdict: faithful.** Label pass: 17 strings, zero real misses. Control pass: 2 controls,
zero misses. The six `renderTCommande` headers match.

`renderTListe` is now an exported `LignesSuivi` component (`Suivi.tsx:54-91`) shared with
screen A, and it is a faithful port including the `attente` / `retard` / `jours` branch
structure of mockup 2495. The wave 4 caveat is resolved.

---

### U, Parcours

Mockup `renderU` 2565 to 2622, `renderEtapeU` 2623 to 2665. React
`src/screens/transverse/Parcours.tsx`, `EcranEtape.tsx`, `Embarque.tsx`,
`EnteteNouvelleCommande.tsx`.

**Verdict: the shell is now faithful. The embedded dispatch is not (U6, open by decision).**

#### The shell

- U1 **fixed**. `Parcours.tsx:67` uses `entreeParLesColis ? 'Colis' : 'Parcours'`, which is
  the matrix-derived form of mockup 2582's `S.role==='LUMECAV'?'Colis':'Parcours'`.
  Gauthier now reads "Parcours" as the mockup intends.
- U2 **fixed**, see E1.
- U3 **fixed**, and fixed the right way. `EtapeRedigee` gained a `litige: boolean` on the
  unredacted part of the payload, so `Parcours.tsx:152` (`titreOrange`), `:264` (the panel)
  and the `.udots` `warn` dot all test `x.litige && !x.fait`, which is mockup 2602, 2608 and
  2615 exactly. The panel additionally requires `entreeParLesColis`, which is mockup 2615's
  `S.role==='LUMECAV'`. The earlier `x.externe && x.bloque` widening is gone.
- U4 **fixed**. `Parcours.tsx:239` passes a plain `disabled={corriger.isPending}` and no
  `raison`. `Correction en cours` is nowhere in `src/`.
- U5 **fixed**. `EnteteNouvelleCommande.tsx` is a line-for-line port of mockup 2572 to 2573:
  the `U · Nouvelle commande` header, the `Annuler` button, and the frozen bar reading
  `Étape 1` / `Devis` / Lukasz with a `cur` dot, then B1 with its own header suppressed
  (`NouvelleCommande.tsx:59,126`).

Verified faithful and unchanged: the `.ubar` with `Étape {i+1} / {n}`, both arrows and the
`avancer` yellow rule, the dot states, the `.udots` grouping with `{done}/{total}` and the
per-dot `title` including ` (sautée)`, the `À venir` panel with its `après :` line, the
`En attente de {…}` panel with `depuis N jour(s)`, the back-button label triple chosen from
the matrix, the `Suivi` button, and `Corriger cette étape`.

#### U6, the embedded dispatch: scope re-confirmed

Not re-litigated, as instructed. The estimate in `docs/fix-client-wave5.md` under "U6: how
big is it" is **accurate and still current**, with one correction in our favour: wave 5
closed three of the tail items, so it is now **14 of 19 step kinds**, not 15.

| Step `kind` | Mockup shows (line) | React shows | |
|---|---|---|---|
| `devis` | 4-key block (2635) | whole screen C (51-62) | diverges |
| `fournisseur` | B2 if unvalidated, else 4-key block (2636-2639) | B if `!fait`, else whole C (65-76) | diverges |
| `lignes` | B3 if unvalidated, else `renderCLignes` alone (2640-2643) | B if `!fait`, else whole C | diverges |
| `verif` | `renderC1` alone (2644) | whole C | diverges |
| `paiement` | `renderC2` alone (2645) | whole C | diverges |
| `expedition` | `renderC3` alone (2646) | whole C | diverges |
| `facture` | `renderC4` alone (2647) | whole C | diverges |
| `colis_attente` | 2-key block + two buttons (2648) | same (79-102) | **fixed in wave 5** |
| `relier` | `Commande` key block, or `renderRelier` (2630-2633) | whole screen E with `?relier=` | diverges |
| `photos_ech` | 2-key block (2634) | whole `FicheColis` (104-107) | diverges |
| `colis` / `fiche_colis` | `renderFiche` (2629, 2649) | `FicheColis` | faithful |
| `video` | `renderGVideo` alone (2650) | whole screen G (118-128) | diverges |
| `ech` | `renderGEch`, or `Après la vidéo.` (2651) | whole screen G | diverges |
| `presence` / `analyse` | Produit/État block + `Pas reçu` when awaited, else `renderGLigne` alone (2653-2655) | whole screen G | diverges |
| `controle` | `renderH`, plus a bordered `Choisir le nom` block wrapping `renderO` (2656) | `ControleQualite` alone (131-138) | diverges |
| `litige` | Décision/Tranché block once arbitrated, else `renderI` (2657) | always `Litiges` (140-147) | diverges |
| `etiquettes` | `renderJ` (2658) | `Etiquettes` | faithful |
| `fiche` | `renderK` (2659) | `FichesProduit` | faithful |
| `ech_eval` | `renderEchEval` (2652) | `EvaluationEchantillons` | faithful |
| `cloture` | the order's actual `statut` pill + Clôturée le (2660) | same (172-183) | **fixed in wave 5** |
| default | `block ro` + `Rien à afficher.` (2661) | same (185-190) | **fixed in wave 5** |

Six French strings the mockup renders only in this dispatch are still absent from all of
`src/`, verified by grep this pass:

| String | Mockup line |
|---|---|
| `Nombre d'échantillons` | 2634, and only there: `renderFiche` at 1972 has only the photos key |
| `Après la vidéo.` | 2651 |
| `Corriger : il y a une commande` | 2631 |
| `échantillons sans commande` | 2631 (it exists at `src/domain/parcours.ts:960` as a step *detail*, not as this pill) |
| `Décision` and `Tranché` as keys | 2657 |
| `Pas reçu` as a button label | 2654 (it exists as a stored status value, not as this button) |

`EcranEtape.tsx:127` still invents `<Empty>En attente d'un colis.</Empty>`, which is not in
the mockup. `Choisir le nom` exists at `ControleQualite.tsx:724` but not as the wrapper block
U adds on `etapeH(l) === 'O'`.

The cross-cutting consequence is unchanged and is the reason this matters more than wording:
on the `verif` step a person still sees the payment, shipping, invoice and avoirs blocks as
well, all live, which breaks "an order is handled one step at a time".

---

### Q, Mon poste

Mockup `renderQ` 2668 to 2685. React `src/screens/transverse/MonPoste.tsx`.

**Verdict: faithful.** Label pass: 3 strings, zero real misses. Control pass: 1 control,
zero misses. The `PERSONNES` tab strip, the `Rien à faire pour {perso}.` empty state, the
`.task` card structure and the `Fait` button with `qui={[t.pour]}` and `col={7}` all match.
"Most recent on top" is server-side and **not verified** here.

---

### R, Journal

Mockup `renderR` + `tableJournal` 2686 to 2712. React `src/screens/transverse/Journal.tsx`.

**Verdict: faithful.** Label pass: zero misses. All six `tableJournal` headers, including
`Ancienne valeur` and `Nouvelle valeur`, the `Personne : toutes` placeholder and the
`Rien pour l'instant.` empty state are present, and the `Qui` column correctly renders
`<Who>` (`Journal.tsx:88`).

---

### S, Accès

Mockup `renderS` 2699 to 2734. React `src/screens/transverse/Acces.tsx`.

**Verdict: faithful.**

- S1 **fixed**. `Acces.tsx:73`: `const verrouille = cle === 'S' && estAdmin(r);`, which is
  mockup 2712's `k==='S' && r==='Admin'`. One cell, not the column. An admin can again be
  given `voir` or `rien` on the other twenty screens.

Verified faithful: the table shape, the row labels from `ECRANS_ACCES` (correct here, unlike
NAV1), the `<Who>` column headers and the `NIVEAUX` option list.

---

## 3. Status of every divergence recorded in `docs/verification-wave4.md`

29 actionable findings. **26 fixed, 1 partial, 2 still present.** The two intended
divergences are unchanged and remain intended.

| # | Wave 4 finding | Status | Evidence |
|---|---|---|---|
| X1 | Visible `.why` line under every disabled button | **fixed** | `Btn.tsx:74-84` renders `title={pourquoi}` and nothing else; the misleading comment is corrected in place at `:9-13` |
| X2 | "Screen not visible" wording changed on 17 screens | **fixed** | `EcranNonVisible.tsx` is `pasVisible(k)` (mockup 1624) verbatim, including the role name; used by 18 screens |
| X3 | `ADEF` chips replaced by `EnAttenteDeLukasz` panels | intended, unchanged | The three `ADEF('cartographie du box, LU-06')` cells map to `Stock.tsx:497, 582, 605`. Still changes the look of L, M and K |
| X4 | Simulated upload replaced by real storage | intended, unchanged | See W6-14 for the one part of it worth a second look |
| NAV1 | Menu reads "Colis / Parcours" instead of "Colis" | **fixed** | `ECRANS_NAV` at `constants.ts:212` |
| NAV2 | Gauthier's U entry not relabelled "Parcours" | **fixed** | `Nav.tsx:95` |
| NAV3 | Six of seven nav badges never appear | **partial** | Six live at `Nav.tsx:62-81`; **K is still permanently 0**, by the stated decision |
| A1 | Kanban cards open C instead of U | **fixed** | `Commandes.tsx:182` |
| A2 | `à définir :` prefix and `.adef` class lost | **fixed** | `Commandes.tsx:188` |
| A3 | "+ Nouvelle commande" missing from archived view | **fixed** | `Commandes.tsx:94` |
| A4 | "Blocages" tab renders an invented block | **fixed** | `Commandes.tsx:166` renders `LignesSuivi` from `Suivi.tsx:54` |
| B1 | Order id no longer `muted small` in B2/B3 | **fixed** | `TitreEcran` takes a `ReactNode` |
| C1 | Disabled "Uploader la facture" vanished | **fixed** | `FicheCommande.tsx:752-763` |
| C2 | Two inline `.note` errors became toasts | **fixed** | `FicheCommande.tsx:493`, `:877` |
| C3 | Invented `raison` on "Annuler la commande" | **fixed** | String absent from `src/` |
| C4 | No "ouvrir" on the devis file | **fixed** | `FicheCommande.tsx:338-344` |
| C5 | Facture picker permanently open | **fixed** | `FicheCommande.tsx:717-736` |
| E1 | **BLOCKER:** no "+ Réception" anywhere | **fixed** | `BoutonNouvelleReception.tsx`, rendered in all four mockup positions |
| G1 | "Prêt à produire" line lost three of five parts | **fixed** | `ReceptionCommande.tsx:331-352` |
| G2 | A disabled reason unreachable through `FileField` | **fixed** | `FileField.tsx:25`, `ReceptionCommande.tsx:420` |
| J1 | Both context back buttons missing, a third invented | **fixed** | `Etiquettes.tsx:80,85`; `Retour au contrôle` now only at `NomsProposes.tsx:110`, where the mockup puts it |
| L1 | "Fonds de sachet" lost three of eight columns | **fixed** | `Stock.tsx:382-393` |
| L2 | "À recommander" lost "Dernier achat" | **fixed** | `Stock.tsx:514`, `:526` |
| L3 | "Plan du box" lost its whole "À déposer" half | **fixed** | `Stock.tsx:563-588`, `:618` |
| L4 | `renderLRef` lost "Option créée sur la fiche" | **fixed** | `Stock.tsx:697` |
| L5 | `renderLBatch` lost "Scanner" and "Étiquettes" | **fixed** | `Stock.tsx:844`, `:785` |
| M1 | "Annuler le dernier scan" and its reason gone | **still present** | Needs `m_annuler_dernier` in `0501_rpc_stock.sql`, which is the SQL lane's. Left out rather than shipped dead, which is correct |
| M2 | Scan result lost its per-reference tally | **fixed** | `Scan.tsx:291-309` |
| N1 | Inline `.note` error became a toast | **fixed** | `Mouvements.tsx:139` |
| S1 | Admin column entirely read-only | **fixed** | `Acces.tsx:73` |
| U1 | Gauthier's list title wrong | **fixed** | `Parcours.tsx:67` |
| U2 | "+ Réception" missing from U's list header | **fixed** | `Parcours.tsx:78` |
| U3 | "Litige en cours" fired on the wrong condition | **fixed** | `Parcours.tsx:152, 264`, via `EtapeRedigee.litige` |
| U4 | Invented `raison="Correction en cours"` | **fixed** | `Parcours.tsx:239` |
| U5 | The "U · Nouvelle commande" wrapper missing | **fixed** | `EnteteNouvelleCommande.tsx` |
| U6 | Whole screens embedded where the mockup embeds one block | **still open, by decision** | 14 of 19 kinds (was 15). Tail items `colis_attente`, `cloture` and `default` are fixed |

---

## 4. New divergences introduced or first seen in wave 6

Fifteen. Numbered `W6-n` so they never collide with wave 4's letters. Two are functional
(W6-9, W6-10); the rest are fidelity.

### W6-1. Screen C: the verification prices table lost a column. **High.**

Mockup 1759 builds four headers:

```
<th>Prix, par ligne</th><th>${F("Prix d'achat / g",12)} lu</th>
<th>dernier ${F("Prix d'achat / g",12)} connu</th><th>Résultat</th>
```

and 1760 fills the third with the last known purchase price, or a muted `jamais acheté` when
there is none. `FicheCommande.tsx:986-997` renders three headers
(`Prix, par ligne | Prix d'achat / g lu | Résultat`) and three cells. `jamais acheté`
appears **zero times** in `src/`.

This is the same defect class as L1 and L2 and it sat in a screen wave 4 recorded as having
"the three C1 comparison tables and `resCell`" verified faithful. It survived because wave
4's label pass sees only the headers that are there.

### W6-2. Screen C: `resCell`'s fallback is not the `ADEF` chip. **Medium.**

Mockup 1796:

```js
function resCell(r){return r==='OK'?'<span class="ok">OK</span>':(r==='écart'?'<span class="ecart">écart</span>':ADEF('devis illisible'));}
```

`ADEF(t)` at 625 renders `<span class="adef">à définir : {t}</span>`, an orange outlined
chip. `FicheCommande.tsx:981` renders `<span className="ecart">à définir</span>`: wrong
class, and the reason (`devis illisible`) is dropped. This is exactly the A2 defect wave 5
just fixed on screen A, in a second place the wave 4 pass did not reach. `.adef` is defined
at `src/index.css:79` and is used in exactly one place, `Commandes.tsx:188`.

### W6-3. Screen C: the `Réceptions` key is missing from the Expédition block. **Medium.**

Mockup 1824, in `renderC3`'s read-only branch:

```js
if(recs.length)h+=`<div class="k">Réceptions</div><div>${recs.map(r=>`<a ...>${r.id}</a> (${fmtDate(r.date)})`).join(', ')}</div>`;
```

Every parcel linked to the order, each a link into F with its reception date. Grep for
`Réception` in `FicheCommande.tsx` returns one hit, a status-string comparison at line 1046.
The key is absent. It is the only place on C that tells you which parcels arrived against
this order.

### W6-4. Screens L and M: `bandeauDerniers()` is missing entirely. **Medium.**

Mockup 2277 defines it and it is called twice, at 2287 (top of `renderL`, above every tab)
and 2347 (top of `renderM`, under the mode tabs):

```js
function bandeauDerniers(){const ds=Object.keys(S.derniersSachets);if(!ds.length)return '';
  return `<div class="note" style="border-left-color:var(--auto)"><b>Derniers sachets</b> : ${ds.map(r=>esc(r)+' : '+nonVides(r).length+' sachet(s) restant(s)').join(' · ')}</div>`;}
```

Neither `Derniers sachets` nor `sachet(s) restant(s)` appears anywhere in `src/`. This is
the mockup's **only** visible surface for the "2 sachets" half of step 113, which makes
W6-5 below worse than it looks on its own.

### W6-5. Screen L: an invented `fin de variété proche` pill. **Medium.**

Wave 5 closed review finding 14 by making `alertesFinVariete` reachable and adding a marker
to the "Par Réf. CBDOO" table (`Stock.tsx:186-193`):

```jsx
<Pill key="fin-variete">fin de variété proche{... ' (2 sachets)' : ' (10 %)'}</Pill>
```

The mockup's `alertesFinVariete` at 1448 to 1453 does no such thing. It writes a journal row
and fires a Slack, and that is all:

```js
jl('Stock '+ref,'Alerte 10 % du lot','',...,'113','Automatique');
slack({col:'113',canal:'#stock',mention:'@Karol @Lukasz',titre:'Fin de variété proche (10 %)',...});
```

The string "fin de variété proche" never reaches any markup in the mockup. So the marker set
on that table row is now wrong in both directions at once: a pill the mockup does not draw,
and (W6-4) the banner it does draw still missing. The finding-14 intent was right; the
surface chosen for it was not.

### W6-6. Screen L: two `.badge` markers render as `.pill`. **Low.**

Mockup 2294 pushes three markers onto a stock row:

```js
marq.push('<span class="badge">à ramener du box</span>');
marq.push('<span class="badge">à recommander</span>');
if(S.promos[r])marq.push('<span class="pill">promo</span>');
```

`Stock.tsx:194-196` renders all three as `<Pill>`. The two are different rules in
`src/index.css`: `.pill` is a grey rounded chip, `.badge` is an orange outlined one. The
`rupture` marker above them is correctly a `<Badge>`, so the row now shows one orange chip
where the mockup shows up to three.

### W6-7. Screen L: the Ventes table lost a column and its cancel control. **Medium.**

Mockup 2304 has six headers, the sixth empty, and a per-row action:

```js
<td>${v.etat==='enregistrée'?SIM('Annulée sur le site','lVenteAnnuler',[v.id]):''}</td>
```

`Stock.tsx:344-364` has five headers and no action cell. `Annulée sur le site` and
`lVenteAnnuler` have no counterpart anywhere in `src/`, so a sale cancelled on the site has
no client entry point at all. The header pass flagged this as `mockup(6)` against
`react(5)`.

Two smaller things in the same table: the mockup prints the box product's own name
(`(${esc(v.box)})`) where `Stock.tsx:358` prints the literal `(Box produit)`, and React adds
a `choisir...` placeholder option to the product select that the mockup does not have.

### W6-8. Cross-cutting: the three simulation buttons lose their look. **Medium.**

Mockup 624:

```js
function SIM(label,act,a,dis){return `<button class="sim" ...><span class="tag">Simulation</span>${esc(label)}</button>`;}
```

`.sim` (a dashed border in the simulation colour) and `.tag` (a filled "Simulation" pill) are
both ported into `src/index.css:110-112`, and **no React component uses either class**.
The three call sites:

| Mockup | Label | React |
|---|---|---|
| 2303 | `Vente site (WooCommerce)` | `Stock.tsx:341`, plain `Btn kind="sec"` |
| 2304 | `Annulée sur le site` | missing entirely, see W6-7 |
| 2384 | `Saisie CRM SAV (webhook)` | `Mouvements.tsx:174`, plain `Btn kind="sec"` |

This is the mirror image of wave 4's X1: there, a dead CSS rule grew markup that the mockup
never had; here, a live CSS rule has no markup at all. The user-visible effect is that the
two controls that fake an external system now look exactly like every other action button.

### W6-9. Screen L: a button that cannot navigate. **Medium, functional.**

`Stock.tsx:530`:

```jsx
<Btn kind="sec" col={108} qui={['Lukasz']} onClick={() => (window.location.hash = '#/parcours/nouvelle')}>
  Nouvelle commande chez ce fournisseur
</Btn>
```

The app uses `createBrowserRouter` (`src/router.tsx:3`), not a hash router. Setting
`location.hash` appends a fragment to the current URL and does not change the route, so the
button does nothing visible. The mockup's own control (2315) is
`B({label:'Nouvelle commande chez ce fournisseur',col:108,act:'go',args:['B'],qui:['Lukasz'],kind:'sec'})`,
a plain navigation to B. Every other navigation in this file goes through `navigate(...)`,
which is already imported at `Stock.tsx:3`.

### W6-10. Screen L: the batch emplacement condition is inverted. **Medium, functional.**

Mockup 2336, inside `renderLBatch`:

```js
<div class="k">Emplacement au local</div>
<div>${ref&&S.emplacements[ref]?esc(S.emplacements[ref]):'<span class="muted">à saisir sur L · Stock</span>'}</div>
```

Show the stored emplacement when there is one, the muted prompt otherwise.
`Stock.tsx:826-828`:

```jsx
<KvLigne k="Emplacement au local">
  {ligne.refCbdoo ? <span className="muted">à saisir sur L · Stock</span> : ''}
</KvLigne>
```

The test is on `refCbdoo` rather than on the emplacement, and the two branches are swapped.
The result is that the real emplacement is **never** displayed, and the "go and fill this in"
prompt appears precisely on the batches whose reference is known. Note that `Scan.tsx:298`
gets the same expression right, so this is a single-site slip, not a shared helper.

### W6-11. Screen L: a truncated string on the batch fiche. **Low.**

Mockup 2335: `<span class="orange">en attente de la Réf. CBDOO</span>`.
`Stock.tsx:797`: `<span className="orange">en attente</span>`. The full string exists twice
elsewhere in `src/` (`Etiquettes.tsx:127`, `ReceptionCommande.tsx:344`), so this is a local
truncation.

### W6-12. Screen L: `(reste pesé)` is missing from the reference fiche. **Low.**

Mockup 2328, in `renderLRef`'s Sachets table:
`<td>${x.poids} g${x.restePese?' <span class="small muted">(reste pesé)</span>':''}</td>`.
`Stock.tsx:715` renders `{s.poids_g} g` alone. `reste pesé` appears nowhere in `src/`. It is
the only marker distinguishing a re-weighed remainder from a full bag.

### W6-13. Screen L: a second, lossy copy of `tableMouvements`. **Medium.**

Mockup 2329 calls the shared `tableMouvements(ms)` for the reference's movement history,
which is the same seven-column table screen N uses, with the signed grammes prefix, the
`who()` actor chip and the `CRM SAV` suffix. `Stock.tsx:723-745` hand-writes its own:

- six columns, dropping `Réf. CBDOO`;
- `<td>{m.grammes}</td>` with no `-` / `+` prefix, so a `Sortie` and an `Entrée` of the same
  size are indistinguishable;
- `<td>{m.qui}</td>` with no `Who` chip and no `CRM SAV` suffix.

`Mouvements.tsx:212-239` has the correct version. This is precisely the hand-copied-predicate
class the wave 5 drift sweep was meant to close, one level up at the component layer.

### W6-14. Cross-cutting: `camera()`'s "reprendre" button became a link. **Low.**

Refinement of the sanctioned X4, not a contradiction of it. `camera(o)` at mockup 1021
renders, once a file exists, the filename chip **plus a labelled, column-numbered,
role-gated `sec` button**:

| Mockup | Screen | `reprendre` label |
|---|---|---|
| 1960 | F, shipping-label photo | `Reprendre la photo` |
| 2019 | G, supplier analysis | `Remplacer` |
| 2113 | H, product photo | `Reprendre la photo`, suppressed once the line is settled |

`FileField.tsx:80-91` renders two small `.op` links, `ouvrir` and `retirer`, instead.
`Reprendre la photo` is nowhere in `src/`. Real storage genuinely needs `ouvrir` and
`retirer`; what is lost is the labelled button with its `col` and its `qui`, which is what
the person actually clicks.

### W6-15. Screens L and N: the `who()` actor chip is dropped in three columns. **Low.**

The mockup calls `who(...)` at eleven places between lines 1600 and 2734. React renders
`<Who>` at six. Excluding the two inside `renderEtapeU` (2635, 2657, which are U6), three
are missing:

| Mockup | Where | React |
|---|---|---|
| 2374 | `tableMouvements`, `Qui` column, on N | `Mouvements.tsx:235`, bare `{m.qui}` |
| 2374 | the same table on L's reference fiche | `Stock.tsx:743`, bare `{m.qui}` (also W6-13) |
| 2310 | L, "Fins de sachet", `Qui` column | `Stock.tsx:459`, bare `{f.qui}` |

`Who` colours the name per actor (`src/components/Who.tsx`), so three tables now show plain
text where every other table shows a chip.

---

## 5. Permission matrix, 21 screens x 6 roles

Method, repeated independently of wave 4 and of the dashboard. `accesDefaut()` (mockup lines
300 to 324) and `ROLES` (`['Lukasz','Karol','LUMECAV','Gauthier','Jay','Admin']`) were
transcribed into a script, expanded through the same `o[r] || 'rien'` rule to 126 cells, and
compared cell by cell against
`select ecran, role, niveau from acces` read straight out of `supabase_db_Lumecav`.

**Result: 126 expected, 126 in the table, 0 missing, 0 extra, exactly 1 differing cell.**

```
N / Jay : accesDefaut = voir     acces = modifier
```

That is decision C2 and the only intended deviation. **Confirmed: it is still the only
differing cell. PASS.**

The live grid, read from the database:

| Écran | Lukasz | Karol | LUMECAV | Gauthier | Jay | Admin |
|---|---|---|---|---|---|---|
| A | modifier | modifier | rien | rien | rien | modifier |
| B | modifier | rien | rien | rien | rien | modifier |
| C | modifier | modifier | voir | rien | rien | modifier |
| D | modifier | voir | rien | rien | rien | modifier |
| E | modifier | modifier | modifier | rien | rien | modifier |
| F | modifier | modifier | modifier | rien | rien | modifier |
| G | modifier | modifier | modifier | rien | rien | modifier |
| H | modifier | modifier | modifier | rien | rien | modifier |
| I | modifier | rien | rien | rien | rien | modifier |
| J | modifier | modifier | modifier | rien | rien | modifier |
| K | modifier | modifier | rien | modifier | rien | modifier |
| L | modifier | modifier | modifier | rien | rien | modifier |
| M | rien | rien | modifier | rien | rien | modifier |
| N | modifier | modifier | rien | rien | **modifier** | modifier |
| O | modifier | rien | modifier | modifier | rien | modifier |
| P | modifier | modifier | voir | rien | rien | modifier |
| Q | modifier | modifier | modifier | modifier | modifier | modifier |
| R | voir | rien | rien | rien | rien | voir |
| S | voir | rien | rien | rien | rien | modifier |
| T | voir | rien | rien | rien | rien | voir |
| U | modifier | modifier | modifier | modifier | rien | modifier |

The bolded cell is the one difference. Spot checks worth recording because they are the ones
most easily got wrong, and all of them match `accesDefaut()`: `R` is `voir` for both Lukasz
and Admin (Admin is *not* `modifier` on the Journal); `S` is `voir` for Lukasz but `modifier`
for Admin; `T` is `voir` for both; `M` is `rien` for Lukasz; `U` is `rien` for Jay; `K` is
`rien` for LUMECAV; `D` is `voir` for Karol; `Q` is `modifier` for all six.

This was computed from the artifact and the database only. The dashboard at
`/dashboard.html` was not used and is not evidence for any claim here.

---

## 6. Findings ranked

### High

1. **W6-1** Screen C's verification prices table lost its `dernier Prix d'achat / g connu`
   column and the `jamais acheté` cell. Same class as L1 and L2, in a screen wave 4 passed.
2. **U6** still open on 14 of 19 step kinds, with six French strings absent. Open by
   decision, scope re-confirmed, not re-litigated.

### Medium

3. **W6-9** "Nouvelle commande chez ce fournisseur" cannot navigate under
   `createBrowserRouter`.
4. **W6-10** The batch "Emplacement au local" condition is inverted: the real value never
   shows and the placeholder shows in its place.
5. **W6-7** Screen L's Ventes table lost a column and the `Annulée sur le site` control,
   which has no other entry point.
6. **W6-13** A second, lossy copy of `tableMouvements` on L: six columns, unsigned grammes,
   no actor chip.
7. **W6-4** `bandeauDerniers()` missing from L and M.
8. **W6-5** An invented `fin de variété proche` pill the mockup never draws.
9. **W6-3** Screen C's `Réceptions` key missing from the Expédition block.
10. **W6-8** The three `SIM(...)` buttons lose the `.sim` / `.tag` look; two render as plain
    buttons and one is absent.
11. **W6-2** `resCell`'s fallback is `ecart` / `à définir` instead of the `adef` chip with
    `devis illisible`.
12. **M1** "Annuler le dernier scan" still absent. Blocked on an RPC, correctly not shipped
    dead.
13. **NAV3 partial** The K nav badge is permanently 0. Blocked on adding an actor list to
    `transitionsFiche`.

### Low

14. **W6-6** Two `.badge` markers render as `.pill` on L.
15. **W6-12** `(reste pesé)` missing on L's reference fiche.
16. **W6-11** `en attente` instead of `en attente de la Réf. CBDOO` on L's batch fiche.
17. **W6-15** The `who()` chip dropped in three `Qui` columns.
18. **W6-14** `Reprendre la photo` / `Remplacer` replaced by `ouvrir` / `retirer` links.
19. Carried NAV minor: no nav entry lights when a Lukasz is on a Parcours; J lights only
    Colis, not both Colis and Stock.

### Intended divergences, unchanged, recorded so nobody re-reports them

- **X3** `ADEF` chips replaced by `EnAttenteDeLukasz` panels (PLAN.md section 5). The three
  LU-06 table cells on L are now bordered three-line panels inside `<td>`s, which makes those
  rows noticeably taller than the mockup's one-line orange chip.
- **X4** Simulated upload replaced by real storage (PLAN.md section 6), with W6-14 as the one
  part worth re-reading.
- Screen gating moved from role names to `peutVoir` / `peutModifier` throughout (decision C2).
  Traced on A, L, M, S, U and Nav this pass: equivalent in every case against the seeded
  matrix.
- `FileField.tsx:91` renders a visible `.why` line for an **upload error**, which has no
  mockup equivalent either way. Wave 5 states this deliberately; it is not a reappearance of
  X1.

---

## 7. What was not verified

Stated plainly rather than guessed at.

- **Runtime behaviour.** Nothing was rendered and no browser was driven, per the standing
  rule. Every finding is a source-to-source comparison against the artifact plus read-only
  SQL. A divergence recorded here is a divergence in the code; whether a given person sees it
  at a given moment depends on data this pass did not exercise. W6-9 and W6-10 are the two
  where I am confident of the runtime consequence, because the cause is a router mismatch and
  an inverted boolean respectively, neither of which depends on data.
- **The test suite.** Not run, deliberately, because two of its seven files mutate rows and
  the baseline is what every comparison here rests on. Wave 5 reports 268 green at `c509349`
  and `tsc`, `eslint` and `vite build` are all green fresh in this pass. Whoever runs
  `vitest` next should reset afterwards.
- **U6.** Scope re-confirmed against the artifact, not re-argued. The `docs/fix-client-wave5.md`
  estimate (about 700 to 1000 lines across six files, twelve blocks to extract, plus the
  payload decision) is accurate; the only correction is that three tail items are already
  done, so it is 14 kinds rather than 15.
- **Server-side ordering and filtering.** Q's "most recent on top", T's `bloque`-first sort,
  U's "Colis à traiter" visibility, and `useSuiviListe`'s archived/`Annulée` exclusion. All
  are SQL, all are outside a fidelity read of the client.
- **Screens D, H, I, K, O, P and Q beyond their label and control passes.** Their label sets
  and control sets are clean, which is real but partial evidence. Their guards, empty states
  and per-answer behaviour were not read line by line. H in particular is the largest render
  function in the mockup and 44 strings round-tripping is not the same as 44 behaviours.
- **Step 113's server half** (the journal row, the Slack and the Karol/Lukasz task inside
  `m_repondre_oui`). Flagged by wave 5 as open; W6-4 and W6-5 are about the client surface
  only.
- **The `docs/reference/` slices** were used only as an index. Every line quoted above was
  read out of `crm-lumecav-maquette-31.html` directly with `sed` / a line-indexed read, as the
  README instructs.

---

## 8. Recommendation

**REQUEST_CHANGES.**

Wave 5 did the work it said it did. The blocker is genuinely gone, the permission matrix is
still exactly right, and eleven of the twenty-one screens are now faithful down to the last
label and the last control. That is a real result and the fixes are the right shape: the
litige panel was fixed by carrying `litige` through the redaction rather than by widening a
test, the nav relabel goes through `entreeParLesColis` rather than a role name, and screen
A's Blocages tab now renders the same component screen T does.

It stays FAIL for three reasons, in the order I would take them.

1. **Two functional slips, both on screen L, both cheap.** W6-9 is one line
   (`navigate('/parcours/nouvelle')` instead of `window.location.hash`) and W6-10 is one
   condition. Neither needs a decision. They are the only two findings in this report where
   something is actually broken rather than differently drawn.
2. **One dropped table column in a screen wave 4 cleared, W6-1.** It matters less for what it
   is than for what it says: the label pass cannot see a column that is not there, so the
   header pass needs to be part of every fidelity run from here on. Running it is how W6-1 and
   W6-7 were found at all.
3. **U6.** Unchanged, and the user's decision. I would not start it before items 1 and 2 land,
   and I agree with wave 5 that it should follow the SQL lane so that a red test is
   attributable to one of the two.

The thirteen remaining fidelity findings are each small and independent. W6-4 and W6-5 should
be taken together, because they are the same question asked twice: the mockup's visible
surface for step 113 is a banner on L and M, not a pill on a table row.
