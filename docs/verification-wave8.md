# Wave 8 verification: W6-9/W6-10 close confirmation, open W6 items with fix specs, U6 spec

Fidelity verification lane, run read-only against `master` at `9e7c62c` (wave 7). No source
file was modified. No `vitest`, no `supabase db reset`, no browser rendering.

All mockup line numbers refer to `crm-lumecav-maquette-31.html` (2733 lines). React line
numbers were read directly from the source files at the commit above.

---

## 1. W6-9 and W6-10: verdict CLOSED

Both were fixed in wave 7. Evidence below is fresh, read from current source.

### W6-9 CLOSED

Wave 6 finding: `Stock.tsx:530` used `window.location.hash = '#/parcours/nouvelle'`, which
appends a fragment under `createBrowserRouter` and does not change the route.

Current source at `Stock.tsx:531`:

```tsx
<Btn kind="sec" col={108} qui={['Lukasz']} onClick={() => navigate('/parcours/nouvelle')}>
  Nouvelle commande chez ce fournisseur
</Btn>
```

`navigate` is imported from `react-router-dom` at `Stock.tsx:3`. The route `/parcours/nouvelle`
is the mockup's `args:['B']` navigation (mockup 2315). Confirmed closed.

### W6-10 CLOSED

Wave 6 finding: `Stock.tsx:826-828` tested `ligne.refCbdoo` (inverted: prompt showed when
reference was known, value never showed).

Current source at `Stock.tsx:830-832`:

```tsx
{/* Mockup 2336 keys this on the emplacement itself, not on the reference: the
    stored value when there is one, the muted prompt otherwise (wave 6 W6-10). */}
<KvLigne k="Emplacement au local">
  {ligne.emplacement ?? <span className="muted">à saisir sur L · Stock</span>}
</KvLigne>
```

The condition is now on `ligne.emplacement`, showing the real value when set and the muted
prompt otherwise, matching mockup 2336 exactly. Confirmed closed.

---

## 2. Open W6 items with fix specs

All 13 remaining W6 items (W6-1 through W6-8, W6-11 through W6-15) are still open. M1 and
NAV3-partial are also still open but were not introduced in wave 6; they are carried from
earlier waves and are listed in section 6 of `docs/verification-wave6.md`.

Each entry gives: the exact mockup markup or quote with original line number, the exact
React file and line to change, and the minimal change needed.

---

### W6-1. Screen C: verification prices table missing 4th column. High.

**Mockup** (line 1759):
```html
<th>Prix, par ligne</th>
<th>${F("Prix d'achat / g",12)} lu</th>
<th>dernier ${F("Prix d'achat / g",12)} connu</th>
<th>Résultat</th>
```
Line 1760 fills the 3rd data cell with the last known purchase price per gram, or
`<span class="muted">jamais acheté</span>` when none is on record.

**React** (`FicheCommande.tsx:986-997`): three headers (`Prix, par ligne | Prix d'achat / g
lu | Résultat`), three data cells. `jamais acheté` is absent from all of `src/`.

**Fix spec:**
1. At `FicheCommande.tsx:987`, insert `<th>dernier Prix&nbsp;d&apos;achat&nbsp;/&nbsp;g
   connu</th>` between the `Prix d'achat / g lu` and `Résultat` headers.
2. At `FicheCommande.tsx:993-995` (the map row), insert a 3rd `<td>` between the price and
   result cells: `{p.dernierPrix != null ? prixG(p.dernierPrix) : <span className="muted">jamais acheté</span>}`.
3. Verify that the `prix` objects returned by `useC1` carry a `dernierPrix` field (the last
   known per-gram purchase price for that reference). If the hook does not supply it, extend
   the `c1_comparaisons` view or the `o_verifier` RPC result to include it from the
   `ligne_lisible` join with the latest non-null `prix_achat_g`.

---

### W6-2. Screen C: `resCell` fallback uses wrong class and drops the reason. Medium.

**Mockup** (line 1796):
```js
function resCell(r){
  return r==='OK'   ? '<span class="ok">OK</span>'
       : r==='écart'? '<span class="ecart">écart</span>'
       :               ADEF('devis illisible');
}
```
`ADEF(t)` (line 625): `<span class="adef">à définir : {t}</span>` -- orange outlined chip.

**React** (`FicheCommande.tsx:978-982`):
```tsx
function resCell(r: string) {
  if (r === 'OK') return <span className="ok">OK</span>;
  if (r === 'écart') return <span className="ecart">écart</span>;
  return <span className="ecart">à définir</span>;
}
```
Wrong class (`ecart` instead of `adef`), reason string `devis illisible` dropped.

**Fix spec:** `FicheCommande.tsx:981` -- change the fallback return to:
```tsx
return <span className="adef">à définir : devis illisible</span>;
```
`.adef` is already defined at `src/index.css:79`; it is used at `Commandes.tsx:188` and
will be reused here.

---

### W6-3. Screen C: `Réceptions` key missing from the Expédition read-only block. Medium.

**Mockup** (line 1824, inside `renderC3`'s read-only branch):
```js
if(recs.length)
  h+=`<div class="k">Réceptions</div>
      <div>${recs.map(r=>`<a href="#" data-go="F" data-arg="${r.id}">${r.id}</a>
                          (${fmtDate(r.date)})`).join(', ')}</div>`;
```
Every parcel linked to the order, each a link into F, with its reception date.

**React:** Grep for `Réceptions` in `FicheCommande.tsx` returns zero hits. The C3
read-only block is the only place on C that shows which parcels arrived for this order.

**Fix spec:**
1. Locate the C3 read-only block in `FicheCommande.tsx` (the block guarded by
   `statut === 'Expédié' || statut === 'Réception en cours' || ...`).
2. After the "Tracking" key-value line and before the submit actions, add:
   ```tsx
   {recs.length > 0 && (
     <KvLigne k="Réceptions">
       {recs.map((r, i) => (
         <span key={r.id}>
           {i > 0 ? ', ' : null}
           <a style={{ cursor: 'pointer' }} onClick={() => navigate('/receptions/' + r.id)}>
             {r.id}
           </a>{' '}
           ({fmtDate(r.date)})
         </span>
       ))}
     </KvLigne>
   )}
   ```
3. `recs` is the array of `reception` rows for this order, already available via
   `useReceptions(cmdId)` or equivalent. Check whether the C3 section already fetches this
   data; if not, join from the existing reception hook.

---

### W6-4. Screens L and M: `bandeauDerniers()` missing entirely. Medium.

**Mockup** (line 2277, called at 2287 top of `renderL` and 2347 top of `renderM`):
```js
function bandeauDerniers() {
  const ds = Object.keys(S.derniersSachets);
  if (!ds.length) return '';
  return `<div class="note" style="border-left-color:var(--auto)">
    <b>Derniers sachets</b> : ${ds.map(r =>
      esc(r) + ' : ' + nonVides(r).length + ' sachet(s) restant(s)'
    ).join(' · ')}
  </div>`;
}
```
This is the only visible surface for the "2 sachets" half of step 113.

**React:** Neither `Derniers sachets` nor `sachet(s) restant(s)` appears anywhere in `src/`.

**Fix spec:**
1. Determine what data `S.derniersSachets` maps to: a map from `ref_cbdoo` to the bags that
   are in the "last batch" state for that reference (i.e., `est_dernier_batch = true` or
   equivalent column in `sachet`). Verify the column name in `0001_schema.sql`.
2. Add a `useDerniersSachets()` hook (or extend `useStock()`) that returns a
   `Map<string, number>` of ref -> non-empty-bag count for references whose last batch is
   in service.
3. Render a `<div className="note" style={{ borderLeftColor: 'var(--auto)' }}>` block in
   `Stock.tsx` above the tabs (after `<TitreEcran>`, before the first `<Block>`) and in
   `Scan.tsx` below the mode-tab row (mockup 2347 puts it under the tabs).
4. Content: `<b>Derniers sachets</b> : {entries.map(([ref, n]) => `${ref} : ${n} sachet(s) restant(s)`).join(' · ')}`

---

### W6-5. Screen L: invented `fin de variété proche` pill. Medium.

**Mockup** (`alertesFinVariete`, lines 1448-1453): fires a Slack message and writes a
journal row; no markup is ever pushed to the row.

**React** (`Stock.tsx:173-178`):
```tsx
if (r.finVariete.declenchee) {
  marques.push(
    <Pill key="fin-variete">
      fin de variété proche{r.finVariete.motif === 'deux_sachets' ? ' (2 sachets)' : ' (10 %)'}
    </Pill>,
  );
}
```
This pill does not exist in the mockup. The `bandeauDerniers` banner (W6-4) is the correct
visible surface for the 2-sachets trigger.

**Fix spec:** Delete the `if (r.finVariete.declenchee)` block at `Stock.tsx:173-178`. The
row should not carry any fin-de-variété marker; the banner added by W6-4 is what the mockup
draws.

---

### W6-6. Screen L: two `.badge` markers rendered as `.pill`. Low.

**Mockup** (line 2294):
```js
marq.push('<span class="badge">à ramener du box</span>');
marq.push('<span class="badge">à recommander</span>');
if (S.promos[r]) marq.push('<span class="pill">promo</span>');
```
`.badge` is an orange outlined chip; `.pill` is a grey rounded chip. Both classes are
defined in `src/index.css`. `rupture` above them is correctly a `<Badge>`.

**React** (`Stock.tsx:183-184`): both markers use `<Pill>`.

**Fix spec:** `Stock.tsx:183` and `:184` -- change `<Pill key="ramener">` to
`<Badge key="ramener">` and `<Pill key="recommander">` to `<Badge key="recommander">`. The
`Badge` component is already imported and used two lines above.

---

### W6-7. Screen L: Ventes table missing 6th column and `Annulée sur le site` control. Medium.

**Mockup** (line 2304): six headers (last is `<th></th>`), per-row action cell:
```js
<td>
  ${v.etat === 'enregistrée'
    ? SIM('Annulée sur le site', 'lVenteAnnuler', [v.id])
    : ''}
</td>
```
`SIM(label, act, args)` (mockup 624) renders a `sim`-styled button. `lVenteAnnuler` (actions
line 1163 in the reference file) sets `v.etat = 'Annulée sur le site'` and calls `mvt`.

**React** (`Stock.tsx:344-348`): five headers, no 6th, no action cell. `Annulée sur le
site` and `lVenteAnnuler` have no counterpart anywhere in `src/`.

**Fix spec:**
1. Add `<th />` as the 6th header in the ventes table at `Stock.tsx:348`.
2. Add a `<td>` in each `vs.map` row: when `v.etat === 'enregistrée'`, render a `SimBtn`
   (see W6-8) calling a new `useVenteAnnuler` mutation. When not `enregistrée`, render
   nothing.
3. Add `m_vente_annulee_site(p_vente_id uuid)` RPC (or verify whether it already exists
   under a different name in `0601_rpc_stock.sql`). It should set
   `vente.etat = 'Annulée sur le site'` and write a `mouvement` row.
4. W6-8 (SimBtn component) must be done first so this control gets the correct look.

---

### W6-8. Cross-cutting: the three `SIM(...)` buttons lose `.sim` / `.tag` look. Medium.

**Mockup** (line 624):
```js
function SIM(label, act, a, dis) {
  return `<button class="sim" ...><span class="tag">Simulation</span>${esc(label)}</button>`;
}
```
`.sim` (dashed border in the simulation colour) and `.tag` (filled "Simulation" pill) are
both present in `src/index.css:110-112`. No React component uses either class.

**React call sites:**

| Mockup line | Label | React location | Current look |
|---|---|---|---|
| 2303 | `Vente site (WooCommerce)` | `Stock.tsx:340` | plain `Btn kind="sec"` |
| 2304 | `Annulée sur le site` | absent (W6-7) | missing |
| 2384 | `Saisie CRM SAV (webhook)` | `Mouvements.tsx:173` | plain `Btn kind="sec"` |

**Fix spec:**
1. Create `src/components/SimBtn.tsx` exporting a `SimBtn` component that renders:
   ```tsx
   <button className="sim" type="button" onClick={props.onClick} disabled={props.disabled}>
     <span className="tag">Simulation</span>
     {props.children}
   </button>
   ```
   It takes the same `onClick`/`disabled` as a plain `button`; no `col`/`qui` props because
   the mockup's `SIM()` does not accept them.
2. In `Stock.tsx:340`: replace `<Btn kind="sec" onClick={() => void simuler()}>Vente site
   (WooCommerce)</Btn>` with `<SimBtn onClick={() => void simuler()}>Vente site
   (WooCommerce)</SimBtn>`.
3. In `Mouvements.tsx:173`: replace the plain `<Btn kind="sec">Saisie CRM SAV
   (webhook)</Btn>` with `<SimBtn onClick={...}>Saisie CRM SAV (webhook)</SimBtn>`.
4. Export `SimBtn` from `src/components/index.ts` alongside the other primitives.

---

### W6-11. Screen L: truncated string on the batch fiche. Low.

**Mockup** (line 2335): `<span class="orange">en attente de la Réf. CBDOO</span>`

**React** (`Stock.tsx:798`): `<span className="orange">en attente</span>`

**Fix spec:** `Stock.tsx:798` -- change the text content from `en attente` to
`en attente de la Réf. CBDOO`. One-word-for-a-sentence change. The full string already
exists at `Etiquettes.tsx:127` and `ReceptionCommande.tsx:344`.

---

### W6-12. Screen L: `(reste pesé)` missing from the reference fiche sachets table. Low.

**Mockup** (line 2328, inside `renderLRef`'s Sachets table):
```js
<td>
  ${x.poids} g
  ${x.restePese ? ' <span class="small muted">(reste pesé)</span>' : ''}
</td>
```

**React** (`Stock.tsx:715`): `<td>{s.poids_g} g</td>` with no suffix.

**Fix spec:**
1. Verify that the `sachet` table has a `reste_pese boolean` column (check
   `0001_schema.sql`). If it does, the type already flows through the hook.
2. `Stock.tsx:715` -- change to:
   ```tsx
   <td>
     {s.poids_g} g
     {s.reste_pese ? <span className="small muted"> (reste pesé)</span> : null}
   </td>
   ```
   If the column does not exist yet, add it to `sachet` in a new migration with default
   `false`, which matches every existing row.

---

### W6-13. Screen L: second, lossy `tableMouvements`. Medium.

**Mockup** (line 2329): calls shared `tableMouvements(ms)` -- the same 7-column table
screen N uses: `Date | Réf. CBDOO | Batch / Sachet | Type | Grammes (signed) | Qui (who chip) | Commentaire (+ CRM SAV suffix)`.

**React** (`Stock.tsx:723-745`): a hand-written `<Table>` with six columns (drops
`Réf. CBDOO`), unsigned grammes, bare `{m.qui}` (no `Who` chip), no CRM SAV suffix.

**Fix spec:**
1. Extract the 7-column table body from `Mouvements.tsx:212-239` into a new exported
   component `TableMouvements` in `src/components/TableMouvements.tsx` (or co-located with
   `Mouvements.tsx`). It takes `mouvements: MouvementRow[]` and renders the table including
   the `Who` import and the `CRM SAV` suffix logic.
2. Replace `Stock.tsx:723-745` (the hand-written table) with
   `<TableMouvements mouvements={mouvements} />`.
3. This also closes W6-15 for the `Stock.tsx` mouvements site, because the extracted
   component will use `<Who>` (see W6-15).

---

### W6-14. Cross-cutting: `camera()`'s `reprendre` button replaced by links. Low.

**Mockup** (`camera()`, line 1021): once a file is chosen, renders the filename chip plus a
labelled, column-numbered, role-gated `sec` button whose label is the `reprendre` argument.

| Mockup line | Screen | `reprendre` label | col | qui |
|---|---|---|---|---|
| 1960 | F, shipping-label photo | `Reprendre la photo` | (read from the B({...}) call at 1960) | inferred from qui on that B call |
| 2019 | G, supplier analysis | `Remplacer` | (same) | |
| 2113 | H, product photo | `Reprendre la photo`, suppressed once settled | (same) | |

**React** (`FileField.tsx:83-88`): renders `.op` links `ouvrir` and `retirer` instead.
`Reprendre la photo` is absent from `src/`.

**Fix spec:**
1. Add an optional `reprendre?: string` prop and optional `reprendreCol?: number` and
   `reprendreQui?: string[]` props to the `FileField` component.
2. When `reprendre` is set and a file is stored, render a `<Btn kind="sec"
   col={reprendreCol} qui={reprendreQui}>{reprendre}</Btn>` after the filename. The `ouvrir`
   link stays (real storage needs it); only the `retirer` link should be replaced by or
   co-exist with the new button.
3. At `Receptions.tsx`: pass `reprendre="Reprendre la photo"` with the col/qui values from
   mockup line 1960 to the photo upload field.
4. At `ReceptionCommande.tsx`: pass `reprendre="Remplacer"` with the col/qui values from
   mockup line 2019 to the analysis upload field.
5. At `ControleQualite.tsx`: pass `reprendre="Reprendre la photo"` with the col/qui from
   mockup 2113, conditioned on `!ligne.pretAProduire`.

---

### W6-15. Screens L and N: `who()` chip dropped in three `Qui` columns. Low.

**Mockup** (line 2374, `tableMouvements`): `<td>${who(m.qui)}</td>` where `who(name)`
renders `<span class="who who-${name}">${name}</span>`, colouring the name per actor.
Also at mockup 2310 (L "Fins de sachet" table).

**React:** `Who` component at `src/components/Who.tsx` exists and is used in R and S but
not at these three sites:

| File and line | Context | Current |
|---|---|---|
| `Mouvements.tsx:234` | `tableMouvements` `Qui` column | bare `{m.qui}` |
| `Stock.tsx:743` | L reference fiche mouvements (also W6-13) | bare `{m.qui}` |
| `Stock.tsx:459` | L "Fins de sachet" `Qui` column | bare `{f.qui}` |

**Fix spec:**
1. Import `Who` in `Mouvements.tsx` (add to the `@/components` import at line 1) and change
   `Mouvements.tsx:234` from `{m.qui}` to `<Who>{m.qui}</Who>`.
2. `Stock.tsx:743` will be fixed automatically by W6-13 (extracting `TableMouvements` which
   will use `<Who>`). If W6-13 is not done yet, apply the same `<Who>` wrap manually.
3. Import `Who` in `Stock.tsx` and change `Stock.tsx:459` from `{f.qui}` to
   `<Who>{f.qui}</Who>`.

---

## 3. U6 implementation spec

Screen U's embedded dispatch (`renderEtapeU` in the mockup, `EcranEtape.tsx` in React).
This is the largest remaining piece of work; the user must decide whether to take it before
any implementation starts.

### What the mockup does (confirmed against mockup lines 2623-2667)

`renderEtapeU(x, c)` receives the full step object `x` (with `x.r` = reception row,
`x.l` = line row embedded) and the full order `c`. For each `kind`, it renders only the
one block that step is about, by calling a narrow render function. The order data, reception
data and line data are all in scope because they were already loaded to drive the rest of the
screen.

### What React currently does

`EcranEtape.tsx` receives an `EtapeRedigee` (the redacted/summarised step) and for most
kinds embeds the whole underlying screen via `<Embarque>`. The screens fetch their own data.
The problem is that they render all their blocks, not just the one relevant to this step.

### Step-kind table

| `kind` | Mockup renders (line) | React renders | Status |
|---|---|---|---|
| `fiche_colis` | `renderFiche(x.r)` (2629) | `FicheColis recId={recId}` | faithful |
| `colis` | `renderFiche(x.r)` (2649) | `FicheColis recId={recId}` | faithful |
| `ech_eval` | `renderEchEval(x.r)` (2652) | `EvaluationEchantillons receptionId={recId}` | faithful |
| `etiquettes` | `renderJ()` (2658) | `Etiquettes embedded` | faithful |
| `fiche` | `renderK()` (2659) | `FichesProduit embedded` | faithful |
| `colis_attente` | 2-key block + 2 buttons (2648) | same (EcranEtape.tsx:79-102) | faithful (wave 5) |
| `cloture` | status pill + date (2660) | same (EcranEtape.tsx:155-163) | faithful (wave 5) |
| `default` | `Rien à afficher.` (2661) | same (EcranEtape.tsx:165-169) | faithful (wave 5) |
| `devis` | 4-key ro block: Fichier, Fournisseur lu, Montant, Créée+who (2635) | whole `FicheCommande` | diverges |
| `fournisseur` (validated) | 4-key ro block: Fournisseur, IBAN, Téléphone, Commentaire (2638) | whole `FicheCommande` | diverges |
| `fournisseur` (unvalidated) | `renderB()` at B2 (2636) | `NouvelleCommande embedded` | diverges |
| `lignes` (validated) | `renderCLignes(c, ls, ro)` alone (2643) | whole `FicheCommande` | diverges |
| `lignes` (unvalidated) | `renderB()` at B3 (2640) | `NouvelleCommande embedded` | diverges |
| `verif` | `renderC1(c, f, ls)` alone (2644) | whole `FicheCommande` | diverges |
| `paiement` | `renderC2(c, f)` alone (2645) | whole `FicheCommande` | diverges |
| `expedition` | `renderC3(c, annulee)` alone (2646) | whole `FicheCommande` | diverges |
| `facture` | `renderC4(c, ls, annulee)` alone (2647) | whole `FicheCommande` | diverges |
| `relier` (linked) | 1-key block: Commande (cmdId or Échantillons sans commande pill) + optional Corriger button (2630-2633) | whole `CommandesAttendues` | diverges |
| `relier` (unlinked) | `renderRelier()` (2633) | `CommandesAttendues embedded ?relier=` | diverges |
| `photos_ech` | 2-key block: Nombre d'échantillons + Photos camera (2634) | `FicheColis` whole screen | diverges |
| `video` | `renderGVideo(x.r, c, peutMod, ...)` alone (2650) | whole `ReceptionCommande` | diverges |
| `ech` | `renderGEch(x.r, peutMod)` or `Après la vidéo.` block (2651) | whole `ReceptionCommande` | diverges |
| `presence`/`analyse` (colis attendu) | 2-key block (Produit, État=orange) + `Pas reçu` button col:35 qui:['Lukasz'] (2653) | whole `ReceptionCommande` | diverges |
| `presence`/`analyse` (normal) | `renderGLigne(x.l, x.r, c, peutMod)` alone in a block (2654) | whole `ReceptionCommande` | diverges |
| `controle` | `renderH()` + if `etapeH(l)==='O'` adds bordered `Choisir le nom` wrapper around `renderO()` (2656) | `ControleQualite` alone | diverges (the O wrapper is missing) |
| `litige` (arbitrated) | 2-key ro block: Décision, Tranché+who (2657) | `Litiges embedded` | diverges |
| `litige` (open) | `renderI()` (2657) | `Litiges embedded` | diverges (whole screen not one block) |

### Missing French strings (absent from all of `src/`, confirmed by grep)

| String | Mockup line | Where it belongs |
|---|---|---|
| `Nombre d'échantillons` | 2634 | `photos_ech` block key |
| `Après la vidéo.` | 2651 | `ech` empty-state block when `!x.r.video` |
| `Corriger : il y a une commande` | 2631 | `relier` already-linked block button label |
| `Échantillons sans commande` as pill | 2631 | `relier` already-linked block (note: exists as step detail at `parcours.ts:960`, not as this pill) |
| `Décision` | 2657 | `litige` arbitrated block key label |
| `Tranché` | 2657 | `litige` arbitrated block key label |
| `Pas reçu` as button label | 2654 | `presence`/`analyse` colis-attendu block (note: exists as stored status value, not as this button) |

Also still invented at `EcranEtape.tsx:127`: `En attente d'un colis.` for `presence`/`analyse`
when `!recId` -- this string does not appear in the mockup. The mockup renders the
`colisAttendu` block (Produit + État + `Pas reçu` button) in exactly that case.

### Data gaps: what `EtapeRedigee` does not carry

`EtapeRedigee` currently carries: `kind`, `fait`, `ligneId?`, `receptionId?`,
`livraisonAttendue?`, `tracking?`, and the common fields. The blocks above need:

| Block | Additional fields needed |
|---|---|
| `devis` | `devisFichier`, `fournisseurLu`, `montant`, `creePar`, `dateCreation` (from `commande`) |
| `fournisseur` validated | `fournisseurNom`, `iban`, `tel`, `commentaire` (from `fournisseur` via `fournisseurId`) |
| `fournisseur`/`lignes` unvalidated | already has `cmdId` via `EcranEtape.cmdId` prop -- `NouvelleCommande` fetches own data |
| `lignes` validated | `lignes` array (ref, quantite, prixG per line) |
| `verif` | comparaisons data -- currently fetched inside `FicheCommande` by `useC1` |
| `paiement` | mode, montant, iban_vu, preuve (fetched by `useC2`) |
| `expedition` | tracking, livraisonAttendue, expedieLe (fetched by `useC3`) |
| `facture` | factureFichier, avoirs (fetched by `useC4`) |
| `relier` | `r.cmdId`, `r.echantillons`, `r.photosEchantillons`, `r.id` (reception fields) |
| `photos_ech` | `r.echNombre`, `r.photosEchantillons`, `r.id` |
| `video` | `r.video` (bool or filename), `c.statut` |
| `ech` | `r.video` (bool) |
| `presence`/`analyse` | `l.refFournisseur`, `l.quantite`, `l.id`, `colisAttendu` result |
| `controle` | `l.id`, `etapeH(l)` result (`'fin' | 'O' | number`) |
| `litige` arbitrated | `l.litigeTrancheLe`, `l.pretAProduire`, `l.commentaireLukasz` |

### Implementation path

Four steps, in this order:

**Step A: Extend `EtapeRedigee` and `redige()`** in `src/domain/parcours.ts`.

Add a discriminated union field `bloc?: DevisBloc | FournisseurBloc | ...` or per-kind
optional fields to `EtapeRedigee`. The safest shape is an optional `payload` field that is a
discriminated union typed on `kind`. `redige()` already has access to the full `Etape`
objects, which carry the order, reception and line rows in `ctx`. Add a `payloadPourU(x,
ctx)` helper that returns the correct payload for each kind.

The Edge Function (`supabase/functions/parcours/index.ts`) calls `redige()` and must be
redeployed after this change so it passes the new fields through. Run `npm run edge:sync`
after the change.

**Step B: Extract narrow blocks** from their parent screens. Each block is an exported
component that takes a typed props object derived from the new payload fields:

| Block to extract | Source file and approximate line range | Props it takes |
|---|---|---|
| `DevisBlock` | `FicheCommande.tsx`, the `renderC` 4-key ro section | `DevisBloc` from EtapeRedigee |
| `FournisseurValidéBlock` | `FicheCommande.tsx`, the C2 fournisseur read-only KV block | `FournisseurBloc` |
| `LignesValidéesBlock` | `FicheCommande.tsx`, the `renderCLignes` table section | order lines array + ro flag |
| `C1Block` (verif) | `FicheCommande.tsx`, the `renderC1` comparaison section (~60 lines) | comparaisons object |
| `C2Block` (paiement) | `FicheCommande.tsx`, the `renderC2` payment section | payment fields |
| `C3Block` (expedition) | `FicheCommande.tsx`, the `renderC3` shipping section | shipping fields |
| `C4Block` (facture) | `FicheCommande.tsx`, the `renderC4` invoice/avoirs section | invoice + avoirs |
| `GVideoBlock` | `ReceptionCommande.tsx`, the `renderGVideo` opening-video block | reception fields + peutMod |
| `GEchBlock` | `ReceptionCommande.tsx`, the `renderGEch` samples block | reception fields + peutMod |
| `GLigneBlock` | `ReceptionCommande.tsx`, the `renderGLigne` per-line block | line + reception fields |
| `RelierLiéBlock` | new (no existing component) | `r.cmdId`, `r.echantillons`, `r.id` + button callback |
| `PhotosEchBlock` | new (2-key block: Nombre d'échantillons + camera) | `r.echNombre`, `r.photosEchantillons`, `r.id` |
| `PresenceAttenduBlock` | new (Produit + État + `Pas reçu` button) | `l.refFournisseur`, `l.quantite`, `l.id` |
| `LitigeArbitréBlock` | new (2-key block: Décision + Tranché with `<Who>`) | `l.pretAProduire`, `l.commentaireLukasz`, `l.litigeTrancheLe` |

**Step C: Add the `Choisir le nom` wrapper to the `controle` case.** The mockup wraps
`renderO()` in a bordered `<div class="block">` with a `<h3>Choisir le nom</h3>` when
`etapeH(x.l) === 'O'`. `etapeH` is exported from `src/domain/parcours.ts` (line ~260). The
wrapper block has `style="border-color:var(--sel-line)"`. In React, the `controle` case
already embeds `<ControleQualite embedded>`. After adding `etapeH` result to the payload,
the `controle` case can conditionally append a `<Block style={{ borderColor: 'var(--sel-line)' }}><h3>Choisir le nom</h3><NomsProposes embedded /></Block>` when the payload says `etapeH === 'O'`.

**Step D: Update `EcranEtape.tsx`** case by case. Each case replaces the whole-screen embed
with the narrow block. The `relier` case gets the two-branch logic (linked vs. unlinked).
The `ech` case gets the `Après la vidéo.` empty state. The `presence`/`analyse` case gets
the colis-attendu branch with the `Pas reçu` button. The `litige` case gets the
arbitrated-vs-open branch.

**Files that change:**

| File | Nature of change |
|---|---|
| `src/domain/parcours.ts` | Add `payload?: UPayload` to `EtapeRedigee`; add `payloadPourU()` helper in `redige()` |
| `supabase/functions/parcours/index.ts` | Redeploy after `parcours.ts` change (new fields must pass through) |
| `src/screens/commandes/FicheCommande.tsx` (~1050 lines) | Export 7 block components |
| `src/screens/reception/ReceptionCommande.tsx` (~500 lines) | Export 3 block components |
| `src/screens/reception/CommandesAttendues.tsx` | Export `RelierBlock` |
| `src/screens/reception/ControleQualite.tsx` | Export `etapeH` result in component + enable O wrapper |
| `src/screens/reception/Litiges.tsx` | Export `LitigeArbitréBlock` |
| `src/screens/reception/NomsProposes.tsx` | Used as embedded in C wrapper |
| `src/screens/transverse/EcranEtape.tsx` | Replace 14 diverging cases with narrow blocks |

Total: 9 files. Expected new line count: ~800 to 1000 lines net across the extractions and
the updated dispatch.

### The cross-cutting consequence

Until U6 is done, the `verif` step shows the payment, shipping, invoice and avoirs blocks
as live controls alongside the verification table. That is "an order handled one step at a
time" broken in the most visible way: a person on the `verif` step can pay the order from
within it. All other diverging steps have the same structure; `verif` is the highest-risk
one because the controls it exposes are irreversible.

---

## Verification Report

### Verdict
**Status**: PASS (for W6-9 / W6-10 closure) / INCOMPLETE (wave 8 work not yet started)
**Confidence**: high
**Blockers**: 0 for the closure question; 13 open W6 items + U6 for wave 8

### Evidence

| Check | Result | Source | Output |
|---|---|---|---|
| W6-9 navigate fix | pass | `Stock.tsx:531` | `navigate('/parcours/nouvelle')` confirmed |
| W6-10 emplacement fix | pass | `Stock.tsx:832` | `{ligne.emplacement ?? ...}` confirmed |
| W6-1 4th header | fail | `FicheCommande.tsx:986-988` | 3 headers, not 4 |
| W6-2 resCell | fail | `FicheCommande.tsx:981` | `ecart` class, reason missing |
| W6-3 Réceptions key | fail | `FicheCommande.tsx` grep | 0 hits for "Réceptions" |
| W6-4 bandeauDerniers | fail | `src/` grep | 0 hits for "Derniers sachets" |
| W6-5 fin-variete pill | fail | `Stock.tsx:173-178` | pill block still present |
| W6-6 badge vs pill | fail | `Stock.tsx:183-184` | `<Pill>` for both badge markers |
| W6-7 Ventes 6th col | fail | `Stock.tsx:344-348` | 5 headers, no action cell |
| W6-8 SIM look | fail | all of `src/` | `.sim` and `.tag` used by 0 components |
| W6-11 truncated string | fail | `Stock.tsx:798` | `en attente` only |
| W6-12 reste pesé | fail | `Stock.tsx:715` | `{s.poids_g} g` only |
| W6-13 lossy mouvements | fail | `Stock.tsx:723-745` | 6-col, unsigned, no Who |
| W6-14 reprendre button | fail | `FileField.tsx:83-88` | `ouvrir`/`retirer` links only |
| W6-15 Who chip | fail | `Mouvements.tsx:234`, `Stock.tsx:443,459` | bare `{m.qui}` and `{f.qui}` |

### Acceptance Criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | W6-9 closed | VERIFIED | `Stock.tsx:531` uses `navigate(...)` |
| 2 | W6-10 closed | VERIFIED | `Stock.tsx:832` keys on `ligne.emplacement` |
| 3 | W6-1 through W6-8, W6-11 through W6-15 still open | VERIFIED | Source reads above, each divergence confirmed |
| 4 | U6 scope confirmed | VERIFIED | 14 diverging kinds, 6 missing strings, data gap analysed |

### Recommendation
APPROVE the W6-9/W6-10 closure, then proceed with wave 8 using the fix specs above.
