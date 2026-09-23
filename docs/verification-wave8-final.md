# Wave 8 final verification

**Verdict: PASS**

Read-only pass against the working tree (uncommitted wave 8 changes, post-lane-D). No source
edits, no `vitest`, no `db reset`, no browser rendering. All mockup line numbers refer to
`crm-lumecav-maquette-31.html` (2733 lines).

---

## 1. W6 items: all 13 closed

### W6-1. C prices table 4th column. CLOSED.

Mockup line 1759: four headers including `dernier Prix d'achat / g connu`.
`FicheCommande.tsx:1118`: `<th>dernier Prix d&apos;achat / g connu</th>` present as 3rd header.
`FicheCommande.tsx:1128-1130`: data cell shows `derniers?.[p.ref]` value or
`<span className="muted">jamais acheté</span>` when null. Four headers confirmed.

### W6-2. `resCell` fallback. CLOSED.

Mockup line 1796: `ADEF('devis illisible')` renders `<span class="adef">à définir : devis illisible</span>`.
`FicheCommande.tsx:1109`: fallback is `<span className="adef">à définir : devis illisible</span>`. Exact match.

### W6-3. `Réceptions` key in C3 read-only branch. CLOSED.

Mockup line 1824: every parcel linked to the order, each a link with its date.
`FicheCommande.tsx` (BlocExpedition, around line 1051): `KvLigne k="Réceptions"` present,
each `r.id` is an underlined link calling `navigate('/receptions/' + r.id)`, followed by
`fmtDate(r.date)`, comma-separated. Gated on `recs.length > 0`.

### W6-4. `bandeauDerniers()` on L and M. CLOSED.

Mockup line 2277: `.note` block with `border-left-color: var(--auto)`, text
`Derniers sachets : REF : n sachet(s) restant(s)`.
`Stock.tsx:127-135`: `BandeauDerniers` component matches the structure exactly.
`Stock.tsx` renders it under tabs; `Scan.tsx:19` imports `BandeauDerniers` from `./Stock`,
`Scan.tsx:193` renders it under the mode tabs. Correct placement on both screens.

### W6-5. Invented `fin de variété proche` pill. CLOSED.

`Stock.tsx:196-198`: only `<Badge key="ramener">`, `<Badge key="recommander">` and
`<Pill key="promo">`. The `if (r.finVariete.declenchee)` pill block from the old code is
gone. Comment at line 194 confirms the deletion.

### W6-6. `.badge` markers for `à ramener` and `à recommander`. CLOSED.

Mockup line 2294: `.badge` for both, `.pill` for promo only.
`Stock.tsx:196`: `<Badge key="ramener">à ramener du box</Badge>`.
`Stock.tsx:197`: `<Badge key="recommander">à recommander</Badge>`.
`Stock.tsx:198`: `<Pill key="promo">promo</Pill>`. Exact match.

### W6-7. Ventes table 6th column and `Annulée sur le site`. CLOSED.

Mockup line 2304: six headers (last is `<th></th>`), per-row `SimBtn` when
`v.etat === 'enregistrée'`.
`Stock.tsx:362-367`: six `<th>` cells (Date, N° commande site, Réf. CBDOO, Grammes, État,
empty). `Stock.tsx:383-391`: `SimBtn` labelled `Annulée sur le site` when
`v.etat === 'enregistrée' && peutModifier('L')`. `v.etat` cell is `muted` on `annulée`.

### W6-8. `SIM(...)` look via `SimBtn`. CLOSED.

`src/components/SimBtn.tsx` exists, exports `SimBtn` rendering
`<button className="sim"><span className="tag">Simulation</span>...`.
`src/components/index.ts:14`: exported.
Used at `Stock.tsx:357` (Vente site WooCommerce), `Stock.tsx:384` (Annulée sur le site),
`Mouvements.tsx:2` import confirmed, used in that file at `Mouvements.tsx:172`.

### W6-11. Batch fiche truncated string. CLOSED.

Mockup line 2335: `en attente de la Réf. CBDOO`.
`Stock.tsx:808`: `<span className="orange">en attente de la Réf. CBDOO</span>`. Exact match.

### W6-12. `(reste pesé)` suffix. CLOSED.

Mockup line 2328: `(reste pesé)` in small muted span when `x.restePese`.
`Stock.tsx:747`: `{s.reste_pese ? <span className="small muted"> (reste pesé)</span> : null}`. Exact match.

### W6-13. One shared `TableMouvements`. CLOSED.

Mockup line 2329: calls shared `tableMouvements(ms)`, 7 columns.
`Mouvements.tsx:216-252`: `export function TableMouvements` with 7 headers:
Date | Réf. CBDOO | Batch / Sachet | Type | Grammes | Qui | Commentaire.
Signed grammes (`s < 0 ? '-' : s > 0 ? '+' : ''`), `Who` chip on `m.qui`, CRM SAV suffix.
`Stock.tsx:759`: `<TableMouvements mouvements={mouvements} />`. Both N and L reference fiche
now use the same implementation.

### W6-14. `camera()` `reprendre` button call sites. CLOSED.

`Receptions.tsx:187-201`: F shipping-label photo rebuilt as mockup's `camera()` shape: div
with `Reprendre la photo` sec `Btn` (col 27, LUMECAV) when photo taken, `Prendre la Photo`
button otherwise.
`ReceptionCommande.tsx:485-487`: G analyse `FileField` carries `reprendre="Remplacer"
reprendreCol={39} reprendreQui={['LUMECAV', 'Karol']}`.
`ControleQualite.tsx:625-627`: H photo `FileField` carries
`reprendre={l.pret_a_produire ? undefined : 'Reprendre la photo'} reprendreCol={nouveau ? 58 : 45}
reprendreQui={['LUMECAV']}`.

### W6-15. `Who` chip in three `Qui` columns. CLOSED.

Mockup line 2374 (`tableMouvements`), line 2310 (L fins de sachet).
`Mouvements.tsx:243` (inside `TableMouvements`): `{m.qui ? <Who role={m.qui} /> : null}`.
`Stock.tsx:488` (Fins de sachet): `{f.qui ? <Who role={f.qui} /> : null}`.
The L reference fiche mouvements site inherits the fix through `TableMouvements`.

---

## 2. U6: step-kind dispatch

Comparison of mockup `renderEtapeU` (lines 2623-2667) against `EcranEtape.tsx`.

### Step kinds, one by one

| kind | Mockup renders | React renders | Status |
|---|---|---|---|
| `devis` | 4-key ro block: Fichier, Fournisseur lu, Montant, Créée+who (2635) | `EtapeDevis` local component (EcranEtape.tsx:213): same 4 keys | MATCH |
| `fournisseur`, not done | `renderB()` at B2 (2637) | `NouvelleCommande embedded` (EcranEtape.tsx:107-113) | MATCH |
| `fournisseur`, done | 4-key ro block: Fournisseur bold uppercase, IBAN, Téléphone, Commentaire (2638) | `EtapeFournisseur` (EcranEtape.tsx:235): same 4 keys | MATCH |
| `lignes`, not done | `renderB()` at B3 (2641) | `NouvelleCommande embedded` (EcranEtape.tsx:107-113) | MATCH |
| `lignes`, done | `renderCLignes` alone (2642) | `BlocLignes` from FicheCommande (EcranEtape.tsx:113) | MATCH |
| `verif` | `renderC1` alone (2644) | `BlocVerification` from FicheCommande (EcranEtape.tsx:92) | MATCH |
| `paiement` | `renderC2` alone (2645) | `BlocPaiement` from FicheCommande (EcranEtape.tsx:94) | MATCH |
| `expedition` | `renderC3` alone (2646) | `BlocExpedition` from FicheCommande (EcranEtape.tsx:96) | MATCH |
| `facture` | `renderC4` alone (2647) | `BlocFacture` from FicheCommande (EcranEtape.tsx:99) | MATCH |
| `colis_attente` | 2-key block + 2 buttons (2648) | same inline block (EcranEtape.tsx:116-139) | MATCH |
| `colis` | `renderFiche(x.r)` (2649) | `FicheColis recId={recId} embedded` (EcranEtape.tsx:143) | MATCH |
| `fiche_colis` | `renderFiche(x.r)` (2629) | `FicheColis recId={recId} embedded` (EcranEtape.tsx:143) | MATCH |
| `relier`, linked/samples | ro block, key Commande: `<b>cmd_id</b>` or `Échantillons sans commande` pill; `Corriger : il y a une commande` button when `echantillons && !photos_ech` (2631) | `EtapeRelier` (EcranEtape.tsx:258): same structure | MATCH |
| `relier`, unlinked | `renderRelier()` via screen E (2633) | `CommandesAttendues embedded ?relier=` (EcranEtape.tsx:266-270) | MATCH |
| `photos_ech` | block: `Nombre d'échantillons` input + `Photos échantillons` camera (2634) | `EtapePhotosEch` (EcranEtape.tsx:302): same 2 keys | MATCH |
| `video` | `renderGVideo` alone (2650) | `BlocVideo` from ReceptionCommande (EcranEtape.tsx:152) | MATCH |
| `ech` | `renderGEch` once video; else `Après la vidéo.` block (2651) | `BlocEchantillons` from ReceptionCommande (EcranEtape.tsx:155); `Après la vidéo.` in BlocEchantillons line 187 | MATCH |
| `ech_eval` | `renderEchEval(x.r)` (2652) | `EvaluationEchantillons` (EcranEtape.tsx:188) | MATCH |
| `presence`/`analyse`, colis attendu | 2-key block: Produit, État orange + `Pas reçu` button col 35 qui Lukasz (2654) | `EtapePresence` (EcranEtape.tsx:359): same block | MATCH |
| `presence`/`analyse`, otherwise | `renderGLigne` alone in block (2655) | `BlocLigneG` from ReceptionCommande (EcranEtape.tsx:365) | MATCH |
| `controle` | `renderH()` + optional `Choisir le nom` wrapper around `renderO()` (2656) | `EtapeControle` (EcranEtape.tsx:400): ControleQualite embedded + NomsProposes in bordered block when `etapeH === 'O'` | MATCH |
| `litige`, ruled | 2-key ro block: Décision, Tranché+who (2657) | `EtapeLitige` (EcranEtape.tsx:429): same structure | MATCH |
| `litige`, open | `renderI()` (2657) | `Litiges embedded ?ligne=` (EcranEtape.tsx:438-441) | MATCH |
| `etiquettes` | `renderJ()` (2658) | `Etiquettes embedded` (EcranEtape.tsx:168) | MATCH |
| `fiche` | `renderK()` (2659) | `FichesProduit embedded ?ligne=` (EcranEtape.tsx:177) | MATCH |
| `cloture` | status pill + date (2660) | same inline block (EcranEtape.tsx:191-202) | MATCH |
| default | `Rien à afficher.` (2661) | `<Empty>Rien à afficher.</Empty>` in `<Block ro>` (EcranEtape.tsx:207) | MATCH |

### Required French strings

| String | Required | Found | Where |
|---|---|---|---|
| `Nombre d'échantillons` | mockup 2634 | PRESENT | `EcranEtape.tsx:314` |
| `Après la vidéo.` | mockup 2651 | PRESENT | `ReceptionCommande.tsx:187` (BlocEchantillons) |
| `Corriger : il y a une commande` | mockup 2631 | PRESENT | `EcranEtape.tsx:289` |
| `Échantillons sans commande` as pill | mockup 2631 | PRESENT | `EcranEtape.tsx:275` |
| `Décision` | mockup 2657 | PRESENT | `EcranEtape.tsx:447` |
| `Tranché` | mockup 2657 | PRESENT | `EcranEtape.tsx:451` |
| `Pas reçu` as button | mockup 2654 | PRESENT | `EcranEtape.tsx:387` |
| `Choisir le nom` wrapper | mockup 2656 | PRESENT | `EcranEtape.tsx:414` |
| `En attente d'un colis.` (invented) | must be ABSENT | ABSENT | grep over `src/` returns 0 hits |

---

## 3. Table-header and label regression pass

Wave 8 touched `FicheCommande.tsx`, `Stock.tsx`, `Mouvements.tsx`, `Scan.tsx`,
`ReceptionCommande.tsx`, `Receptions.tsx`, `ControleQualite.tsx`, `EcranEtape.tsx`.

### FicheCommande.tsx, screen C

C1 prices table (`ComparaisonsIA`): 4 headers: Prix par ligne | Prix d'achat/g lu |
dernier Prix d'achat/g connu | Résultat. Matches mockup 1759. No regression.

C1 fournisseur/IBAN small table: 4 headers (empty | Lu sur le devis | Fiche fournisseur |
Résultat). Matches mockup 1779. No regression.

Parent screen C stacks all blocks in order: `BlocLignes`, `BlocVerification` (if `!ro`),
`BlocPaiement` (if `!ro`), `BlocFacture`, `BlocExpedition` (lines 252-264). No block dropped.

### Stock.tsx, screens L and M

L ventes table: 6 headers. L fins de sachet table: unchanged (now has `Who` chip at col 6).
L par Réf. CBDOO table: 11 headers (Réf. CBDOO, Total(g), Local(g), Box(g), Sachets,
Emplacement local, Dernier Batch, Catégorie, Small bud(g), Rupture estimée, Théorique(g)).
M fonds de sachet block: unchanged.

`BandeauDerniers` renders at top of each tab on L (before `OngletStock`, etc.) and at
`Scan.tsx:193` on M. Correct per mockup (renderL line 2287, renderM line 2347).

### Mouvements.tsx, screen N

`TableMouvements`: 7 headers (Date, Réf. CBDOO, Batch / Sachet, Type, Grammes, Qui,
Commentaire). Signed grammes, `Who` chip, CRM SAV suffix. Matches mockup `tableMouvements`
line 2374. No regression.

### ReceptionCommande.tsx, screen G

`BlocVideo`, `BlocEchantillons`, `BlocLigneG` exported without removing existing blocks from
the full `ReceptionCommande` default export. The extraction is additive.

### ControleQualite.tsx, screen H

`reprendre` prop added to the photo `FileField` without removing other content.

---

## 4. Access matrix: 21 x 6, one differing cell

`supabase/seed.sql:103` comment: "One single change against the mockup: screen N, Jay,
`voir` becomes `modifier`."
`seed.sql:143`: `('N','Jay','modifier')` confirming the seeded value.
No other Jay row grants `modifier` where the mockup's `accesDefaut()` would give `voir`.
The matrix still has exactly one differing cell: N / Jay (decision C2). VERIFIED.

---

## 5. Evidence table

| Check | Result | Source | Finding |
|---|---|---|---|
| W6-1 4th header | pass | `FicheCommande.tsx:1118,1128-1130` | Header and jamais acheté present |
| W6-2 resCell fallback | pass | `FicheCommande.tsx:1109` | `.adef` class and reason present |
| W6-3 Réceptions key | pass | `FicheCommande.tsx` BlocExpedition ~1051 | KvLigne with links confirmed |
| W6-4 bandeauDerniers | pass | `Stock.tsx:127`, `Scan.tsx:193` | Component present, rendered on both screens |
| W6-5 fin-variété pill deleted | pass | `Stock.tsx:194-198` | Only Badge/Pill for promo remain |
| W6-6 badge markers | pass | `Stock.tsx:196-197` | `<Badge>` for ramener and recommander |
| W6-7 ventes 6th col | pass | `Stock.tsx:362-391` | 6 headers, SimBtn for Annulée sur le site |
| W6-8 SimBtn component | pass | `src/components/SimBtn.tsx`, `index.ts:14` | Exists, exported, used at 3 sites |
| W6-11 truncated string | pass | `Stock.tsx:808` | Full string confirmed |
| W6-12 reste pesé | pass | `Stock.tsx:747` | Suffix rendered when `s.reste_pese` |
| W6-13 TableMouvements | pass | `Mouvements.tsx:216`, `Stock.tsx:759` | 7-col shared component used on both screens |
| W6-14 reprendre call sites | pass | `Receptions.tsx:200`, `ReceptionCommande.tsx:485`, `ControleQualite.tsx:625` | All 3 call sites confirmed |
| W6-15 Who chip | pass | `Mouvements.tsx:243`, `Stock.tsx:488` | Who chip at all 3 sites |
| U6 all step kinds | pass | `EcranEtape.tsx:85-210` | Every kind verified against mockup 2623-2667 |
| U6 French strings | pass | `EcranEtape.tsx`, `ReceptionCommande.tsx` | All 8 required strings present |
| U6 invented string gone | pass | grep `src/` | 0 hits for `En attente d'un colis.` |
| Parent screen C intact | pass | `FicheCommande.tsx:252-264` | All 5 blocks stacked, none dropped |
| Access matrix 1 diff cell | pass | `supabase/seed.sql:103,143` | N/Jay modifier, confirmed sole deviation |

---

## 6. New divergences (W8-n)

None found. No new divergence was introduced by the wave 8 lanes.

---

## Verdict

**PASS**

All 13 W6 items (W6-1 through W6-8, W6-11 through W6-15) are closed with fresh evidence from
the current working tree. U6 renders exactly the one block per step kind the mockup renders,
all 8 required French strings are present, and the invented `En attente d'un colis.` is gone.
The parent screens C, F, G, H remain intact: no block was dropped during the extractions.
The access matrix has exactly one differing cell (N / Jay, modifier vs. voir), unchanged from
the wave 6 baseline.
