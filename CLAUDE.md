# LUMECAV CRM

Internal CRM for LUMECAV, a CBD/hemp wholesale operation. Replaces a manual tracking
spreadsheet. Covers the whole chain: supplier quote, payment, parcel reception, quality
control, product naming, publishing the product page on WordPress, stock split between
the local warehouse and a rented storage box, sales, and restock alerts.

Status: **built and live** (React + self-hosted Supabase, see `HANDOFF.md`). The source of
truth is two HTML documents from Lukasz (the owner), saved verbatim in the repo under
`docs/reference/sources/` (checksums in its README). New versions arrive in
`C:\Users\LENOVO\Downloads\`; copy each one into that folder next to the old one:

| File | What it is |
|---|---|
| `phase-a-crm-horizontal-v2-58-2.html` | The spec. A horizontal swimlane board: 116 numbered steps (one per grid column) x 10 actor lanes. This is the contract. |
| `crm-lumecav-maquette-31.html` | A clickable mockup. Single-file vanilla JS, 21 screens keyed A to U, in-memory demo data, nothing persists. |
| `pipeline-stock-v1-10.html` | The stock spec, same swimlane layout, 22 columns, fields 52 to 74. **Wins over v2-58 for stock** (phases D and E): one append-only Mouvements ledger, 13 movement types. |
| `crm-stock-maquette-06.html` | The stock mockup: 5 screens (Stock, Mouvements, Scan, Mon poste, Simulations). All content is in its script. |

Also kept there, outside the CRM's scope: `table-export-etiquettes-lumecav-v1.html` (the
production PC's "Étiquettes du jour" print button). All are in French. Analysis output lives in `docs/`. Lukasz ships new numbered versions
regularly, so always confirm you are reading the highest version number present.
`docs/changelog.md` tracks what changed between versions.

## Reading the spec

- One column = one step. One row = one person. One card = one action.
- Top lane = what the screen displays. Second-to-last lane = what gets written to the
  database. Last lane ("Saad") = instructions for the developer, mostly AI prompt rules.
- The small superscript numbers are **field names**, not footnotes. The doc ships no
  legend for them; see `docs/dictionary.md` for the reconstructed table (41 fields, with
  ten numbers never referenced at all).
- Letters A, B, C are document landmarks only. The CRM never shows them.
- Phases: **A** steps 1-25 (order and payment), **B** 26-80 (reception and quality
  control), **C** 81-93 (product page and pricing), **D** 94-99 (stock placement),
  **E** 100-116 (sales, movements, stockouts).
- **Cross-references: trust the card bodies, not the title ribbon.** In v58 the inline
  "(colonne N)" pointers inside the cards are correct (they were off by one in v56). The
  "doublon N" suffixes in the step-title ribbon were NOT renumbered and seven of the eight
  are now wrong. Where the two disagree the card body wins. See `docs/changelog.md`.

## Cross-cutting rules that apply to every screen

From the spec's own "Règles valables partout" block. Violating any of these breaks the
system even if the individual screen is correct.

- **"Parcours" (journey) model.** An order is handled on one single screen, one step at a
  time, in column order. Not a set of separate forms.
- **Everyone sees every step, but not every detail.** LUMECAV and Gauthier see other
  people's steps only as a bar: number, dot, title, and "En attente de CBDOO" (waiting for
  CBDOO) when not yet done. Never the detail: no files, no who, no when, no amounts.
- **Several steps can be actionable at once.** A yellow dot marks every step someone can
  act on now, or a blocked step, and there can be more than one at a time (LUMECAV prints
  labels while Gauthier validates the name; Lukasz validates prices while LUMECAV puts
  stock away). Opening an order lands on the connected person's first yellow step, and
  failing that on the first yellow step overall.
- **"Expédiée" (shipped) is optional.** It is never yellow: the yellow goes to "Colis
  reçu" (parcel received) instead. Once passed it turns grey, meaning skipped.
- **Disputes are orange**, both in the "Parcours" and on the kanban card (badge "Litige",
  badge "Problème fournisseur").
- **Arrows.** The left arrow is neutral. The right arrow turns yellow when the displayed
  step is finished and it is time to move on.
- **"Retour" (undo) button**, top right of every screen. Undoes the connected person's
  last click, one at a time, and writes it to the "Journal". Refused, with the button
  saying why, if something already left the building (a Slack was sent, a label printed)
  or if someone else has acted on the same order since.
- **"Corriger cette étape" (correct this step).** In the "Parcours", every completed step
  carries this button under its title until the next step starts. It returns the step to
  its prior state even where "Retour" no longer can: supplier, lines, verification,
  payment, shipping, linked parcel, quality control, dispute ruling, validated name,
  written page, photos OK, proposed prices, approved prices. On "Scan", the last bag's
  Oui/Non answer is corrected the same way.
- **Navigation.** The "Parcours" has a "Retour aux commandes" button (Lukasz, Karol),
  "Retour aux colis" (LUMECAV) or "Retour à la liste" (Gauthier). The "Suivi" screen
  opened from a "Parcours" returns to that "Parcours".
- **"Mon poste" (my station) is the homepage.** A task appears **only when the person must
  click in the CRM or decide**. An informational Slack creates no task (parcel on the way,
  new product received, name validated). Never two identical open tasks for one person.
  Each task shows the supplier large, the title, and the short number (CMD-014), with no
  date, most recent on top. A click opens the "Parcours" on the relevant yellow step.
- **Colour is state.** Pale yellow = do this now. Light green = already done.
- **Photos and videos always go through the CRM to Drive.** Never uploaded by hand.
- **"Journal"** records every change: who, when, what. Visible to Lukasz and Admin only.
- **"Accès"** maps screens to roles, configured by Admin. Admin can click everything.

## Roles and their menus

| Role | Menus |
|---|---|
| Lukasz (owner, decides) | Commandes, Fournisseurs, Produits, Stock, Mouvements, Mon poste, + Journal, Accès, Scan. Since 2026-10-20 ("I must have all access", 0751): Admin's level on every screen, and he passes every step's actor list |
| Karol (buying, pricing, after-sales) | Commandes, Fournisseurs, Produits, Stock, Mouvements, Mon poste |
| LUMECAV (warehouse, receives parcels) | Colis, Scan, Stock, Mon poste |
| Gauthier (product naming, SEO, copy) | Produits, Mon poste |
| Jay | Mouvements, Mon poste |
| Admin | everything |

## Order status flow

`Devis reçu` (quote received) -> `Vérifié` (verified) -> `Payé` (paid) -> `Expédié`
(shipped, optional) -> `Réception en cours` (receiving) -> `Clôturée` (closed).
Plus `Annulée` (cancelled, archived) off to the side.

Product page status flow: `Caractéristiques remplies` -> `Nom validé` -> `Fiche rédigée`
-> `Photos OK` -> `En ligne` -> `Terminé`.

## Still deferred by Lukasz, cannot be built

Each is named in the spec as a pending task. Confirm against the current version before
assuming any is still open.

| Task | What is missing | Blocks |
|---|---|---|
| LU-06 | Box map ("cartographie du box") | Slot assignment and the picking sheet order |
| LU-13 | The read-only WooCommerce key, how an exported order is marked, the grams attribute (CRM side since wave 13; `vente_export_lot` and the n8n workflow `ventes-export` since wave 14, at rest) | Sales reaching the ledger, the local-stock-shortfall alert |
| LU-17 | Pricing logic (owner named as "Pépé", not in the actor list) | Price suggestion and pre-fill |
| LU-18 | Product swap flow (CRM side covered by the SAV type Échange since wave 13) | The external CRM SAV and its webhook |
| LU-19 | Shrinkage gap thresholds | Any alert on theft or weighing error |
| LU-20 | Photo and Drive process | Moving photos from Drive to WordPress |

## Local dev environment

Two workarounds are required on this machine and are already applied. Do not undo them.

- **`DOCKER_API_VERSION=1.45`** is set as a persistent Windows user environment variable.
  Docker Desktop is 29.7.2 (API 1.55, min 1.40) and Supabase CLI v1.226.4 cannot create
  containers against the newer API. Without it, `supabase start` fails with
  "network supabase_network_Lumecav not found", then "No such container:
  supabase_storage_Lumecav". If a shell does not inherit it, prefix commands with
  `export DOCKER_API_VERSION=1.45`.
- **`[analytics] enabled = false`** in `supabase/config.toml`. The vector log collector
  cannot reach the Docker socket on Docker Desktop for Windows, stays unhealthy and aborts
  every start. Analytics is the logflare/vector pipeline only, nothing business-critical.

Also: `npx supabase` misresolves here (it prints npm's version, then "Missing script").
Call the binary directly: `./node_modules/supabase/bin/supabase.exe`. The `supabase@2.x`
npm package installs without its `dist/supabase.js`, so v1.226.4 is pinned exactly in
`package.json` (with an `overrides` entry lifting its `tar` to 7.5.22 for `npm audit`); do not
bump it without checking the binary lands in `node_modules/supabase/bin/`.

`supabase start` applies migrations and tears the whole stack down if one fails, so iterate
with the stack up and `supabase db reset`.

## Working notes

- These two HTML files are **very slow to `grep`**: single lines run to tens of thousands
  of characters. Use `sed -n 'START,ENDp'` for ranges, or ripgrep. Never plain `grep`.
- Step N's cards in the spec start at the HTML comment `<!-- N -->`. Step titles are in
  the `stepnum` divs; a step's CSS `grid-column` is always its number plus one.
- Language: all analysis and documentation is written in English, keeping French screen
  names, field names, and status values verbatim so they match the spec and the UI.
- `docs/brief.html` is **generated, never hand-edited.** To change it, edit the per-phase
  markdown in `docs/phases/` or the shell in `docs/template.html`, then run
  `python docs/build.py` (it chdirs to its own folder, so any cwd works) followed by
  `python docs/verify.py`, which checks structure, Mermaid syntax, stale version
  references, and em dashes. `verify.py` must print `FINAL: OK`.
