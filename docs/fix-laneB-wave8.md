# Fix lane B, wave 8

Scope: the W6 fidelity items on L, M and N from `docs/verification-wave8.md` section 2,
M1 ("Annuler le dernier scan"), R8-1 and NEW-8. Nothing committed.

## Files touched

| File | Change |
|---|---|
| `supabase/migrations/0706_scan_annuler_et_ventes.sql` | new: `m_annuler_dernier`, `l_vente_annuler`, `app.verifier_fin_variete` replaced |
| `src/lib/types.generated.ts` | regenerated from the live DB (+12 lines, the two new RPCs only) |
| `src/hooks/stock.ts` | R8-1, NEW-8, three new hooks, `reste_pese` read |
| `src/components/SimBtn.tsx` | new |
| `src/components/index.ts` | one line, exports `SimBtn` |
| `src/components/FileField.tsx` | `reprendre` button |
| `src/screens/stock/Stock.tsx` | W6-4, 5, 6, 7, 8, 11, 12, 13, 15 |
| `src/screens/stock/Scan.tsx` | W6-4, M1 button |
| `src/screens/stock/Mouvements.tsx` | W6-8, 13, 15; exports the shared `TableMouvements` |
| `tests/scan-annuler.test.ts` | new, not run (per instructions) |

Note: Scan and Mouvements live in `src/screens/stock/`, not `reception/` and `transverse/`
as the brief said. The ones edited are the ones the router uses.

## Per item

### W6-4. `bandeauDerniers()` on L and M
- `src/hooks/stock.ts:632` `useDerniersSachets()`: references with
  `reference.derniers_sachets_le` set, each with its count of non-empty, non-special bags
  (mockup `nonVides(ref)`), sorted by flag date.
- One divergence handled here, not in SQL: the mockup keeps `S.derniersSachets` (2-bag
  trigger) separate from `S.alertes10` (10 % trigger), but `app.verifier_fin_variete` writes
  both into the one column `derniers_sachets_le`. The hook therefore also requires at most 2
  non-empty bags. That is exactly the state a mockup entry describes (created at 2 or fewer,
  the count only falls, a new lot scanned local clears the flag in `m_scan_local`). Splitting
  the column would be the cleaner fix; it is a schema change and was not asked for.
- `Stock.tsx:127` `BandeauDerniers` component (`.note`, `border-left-color: var(--auto)`,
  text `Derniers sachets : REF : n sachet(s) restant(s)` joined with ` · `). Rendered at
  `Stock.tsx:104` under the tabs on every tab except Box produit (mockup `renderL` returns
  before the banner on that tab), and at `Scan.tsx:190` under the mode tabs.

### W6-5. Invented `fin de variété proche` pill
Deleted (old `Stock.tsx:173-179`). `finVariete` is still computed by `useStockRefs` and
unused by the screen; left in place since other code or tests may read it.

### W6-6. `.badge` for `à ramener du box` and `à recommander`
`Stock.tsx:196-197`, `<Pill>` to `<Badge>`. `promo` stays a `<Pill>` as in the mockup.

### W6-7. Ventes 6th column and `Annulée sur le site`
- `Stock.tsx:367` sixth `<th></th>`; `Stock.tsx:380-392` the per-row cell: a `SimBtn`
  labelled `Annulée sur le site` when `etat === 'enregistrée'`, gated on
  `peutModifier('L')` like the existing "Vente site" row; errors go to a toast.
- État cell is now muted on `etat === 'annulée'` (mockup), was `!== 'enregistrée'`.
- New RPC `public.l_vente_annuler(p_vente_id uuid)` (0706 line 129). No existing RPC did
  this. The verification doc said it sets `'Annulée sur le site'` and calls `mvt`; the
  mockup's `A.lVenteAnnuler` (actions line 738) does neither: it sets `etat = 'annulée'` and
  writes only the Journal (`Stock REF`, `Vente annulée (site)`, `N g · commande X`,
  `annulée`, col 100, qui Automatique). The RPC follows the mockup. Every reader of `vente`
  counts `etat = 'enregistrée'` only, so the sale drops out of vendables and the sales
  speed. Guard `app.peut_modifier('L')`; action_log row marked `externe` like
  `vente_webhook`. Hook `useVenteAnnuler` at `stock.ts:946`.

### W6-8. `SIM(...)` look
`src/components/SimBtn.tsx`: `<button class="sim"><span class="tag">Simulation</span>…`.
Used at `Stock.tsx:357` (Vente site), `Stock.tsx:389` (Annulée sur le site) and
`Mouvements.tsx:172` (Saisie CRM SAV). Exported from `src/components/index.ts`.

### W6-11. Batch fiche string
`Stock.tsx:808`: `en attente de la Réf. CBDOO`.

### W6-12. `(reste pesé)`
`sachet.reste_pese` exists (jsonb, `0006_stock.sql:24`); now read by `useSachets`
(`stock.ts:180`, typed at `stock.ts:106`). `Stock.tsx:747` appends
`<span class="small muted"> (reste pesé)</span>` when set.

### W6-13. One `TableMouvements`
`Mouvements.tsx:216` exports `TableMouvements` (the 7-column mockup `tableMouvements`,
signed grammes, `Who` chip, CRM SAV suffix, `Aucun mouvement.` when empty). N uses it, and
the L reference fiche uses it at `Stock.tsx:759`. Co-located in `Mouvements.tsx` because
lane B owns only one new file under `src/components/`. `MouvementRow` is now exported from
`stock.ts:76`.

### W6-14. `camera()` reprendre button (FileField part only)
`FileField.tsx`: new optional props `reprendre`, `reprendreCol`, `reprendreQui`. When
`reprendre` is set and a file is stored, the `retirer` link is replaced by a `sec` `Btn`
with that label, col and actor list, which opens the file picker and uploads the
replacement. `ouvrir` stays. Without `reprendre` the component behaves exactly as before,
so no current caller changes.

**Left for the lanes that own the call sites** (values read from the mockup):

| File | Field | Props to pass |
|---|---|---|
| `Receptions.tsx` (F, shipping-label photo, mockup 1960) | photo étiquette | `reprendre="Reprendre la photo" reprendreCol={27} reprendreQui={['LUMECAV']}` |
| `ReceptionCommande.tsx` (G, analysis, mockup 2019) | analyse | `reprendre="Remplacer" reprendreCol={39} reprendreQui={['LUMECAV', 'Karol']}` |
| `ControleQualite.tsx` (H, product photo, mockup 2113) | photo produit | `reprendre={ligne.pretAProduire ? undefined : 'Reprendre la photo'} reprendreCol={nouveau ? 58 : 45} reprendreQui={['LUMECAV']}` |

### W6-15. `Who` chip
`Mouvements.tsx:243` (inside `TableMouvements`, so N and the L fiche), and
`Stock.tsx:488` (Fins de sachet). `Who` takes a `role` prop, not children; a null `qui`
renders nothing.

### M1. `m_annuler_dernier` and "Annuler le dernier scan"
- Mockup: `renderM` Sachet vide mode renders
  `B({label:'Annuler le dernier scan',col:102,act:'mAnnulerDernier',qui:['LUMECAV'],kind:'sec',actif:!!S.ui.mDernier,raison:"Actif tant que rien d'autre n'a été scanné"})`;
  `A.mAnnulerDernier` returns if the bag is closed by a Oui, else puts it back
  `En stock local`, clears `videLe`, drops its `Non` fins, journals
  `Dernier scan vide annulé` Vide to En stock local col 102, clears the result and the
  question, toasts `Scan annulé`.
- UI, `Scan.tsx:222-237`: the button, same label, `kind="sec"`, `col={102}`,
  `qui={['LUMECAV']}`, `actif`/`raison` as above, inside the Scanner QR block of the Sachet
  vide mode. New state `dernierScan` (`Scan.tsx:74`) mirrors `S.ui.mDernier`: set on every
  accepted empty scan, overwritten by the next, cleared on mode change and after the undo.
  `annulerDernierScan()` (`Scan.tsx:162`) clears result, question and state, toasts
  `Scan annulé`, and toasts the server's reason on refusal.
- RPC, 0706 line 42, `public.m_annuler_dernier(p_sachet_id text)`:
  - guard `app.peut_modifier('M')`;
  - refuses a bag that is not `Vide`, and a bag closed by a Oui (the mockup's
    `sa.fermeOui` return; the refusal names "Corriger la réponse Oui / Non");
  - refuses unless this bag's scan is the most recent `m_scan_vide` / `m_scan_local` in
    `action_log` ("rien d'autre n'a été scanné");
  - refuses unless the scan is the caller's and `sachet.version` is still the one the scan
    left, the same compare `retour()` makes ("quelqu'un d'autre a agi depuis");
  - nothing on this path has left the building (no notification, no label), so there is
    no externe check to make;
  - writes: bag back to `En stock local`, `vide_le` null, version + 1; deletes its `Non`
    `fin_de_sachet` rows; Journal row as in the mockup; marks the scan's action_log row and
    any following `m_repondre_non` row for that bag `annule_le`, so the top bar Retour no
    longer targets a scan that is gone; logs itself with `externe` = "un scan annulé se
    refait en scannant le sachet de nouveau" (same treatment as `m_corriger_dernier_oui`).
- Hook `useAnnulerDernierScan` at `stock.ts:797`.

### R8-1. Embedded joins from `ligne_lisible`
`stock.ts:238` `fournisseursParCommande(cmdIds)`: two plain reads,
`commande_lisible (id, fournisseur_id)` with `.returns<...>()` and `fournisseur (id, nom)`,
merged in JS, like `reception.ts`. Used by `useLignesStock` (`stock.ts:259`, embed removed,
`.returns<LigneStockSelect[]>()` kept) and `useLigneBatch` (`stock.ts:585`, embed removed,
now `.returns<LigneBatchSelect[]>()`, interface at `stock.ts:540`). Checked against the live
policies: `commande_lisible` has no row filter, and `fournisseur_select` is
`peut_voir('D') OR peut_voir('C')`; LUMECAV has C = voir, Karol and Lukasz have both.

### NEW-8. Fin-de-variété lot selection
Decided from the mockup, and **both sides were wrong**. `quantiteLot(ref)` sums the bags of
`dernierBatchRef(ref)`: the reference's lines with a batch, sorted by
`etiquettesImprimees || dateCreationLigne` descending. It never uses the scanned bag's
batch.
- SQL (0501) ordered by `created_at desc` and let `coalesce(p_batch, ...)` substitute the
  scanned bag's batch, which `fermer_groupe` always passes. Live proof it mattered: for
  GELATO the old query picks `137B` (no labels, 0 bags, so a 0 g lot and the 10 % trigger
  can never fire from a sale), the mockup ordering picks `137C` (10 bags).
- TS ordered by `etiquettes_imprimees` alone and, with no line, matched null-batch bags.
- Fix: `app.verifier_fin_variete` replaced in 0706 (line 179), body identical to 0501
  (diffed against the live definition first) except the lot query, which now uses
  `order by coalesce(etiquettes_imprimees, date_creation_ligne) desc nulls last,
  created_at desc` over lines with a batch, and ignores `p_batch` (kept in the signature).
  TS: `dernierLigneRef()` at `stock.ts:301` applies the same ordering and tie-break;
  `useLignesStock` now also reads `date_creation_ligne` and `created_at`; `poidsLotG`
  (`stock.ts:477`) is 0 when there is no batched line.
- Not changed: the mockup's lot weight uses `poidsInitial || poids`; both sides still use
  the current `poids_g`, which only differs after a remainder is weighed.

## Verification

- Migration applied twice with
  `docker exec -i supabase_db_Lumecav psql -U postgres -v ON_ERROR_STOP=1 -f - < …0706…`,
  both runs exit 0.
- RPCs exercised in one transaction ending in `ROLLBACK`, impersonating via
  `set local role authenticated` plus `request.jwt.claims`:
  - LUMECAV: scan empty, answer Non, undo: bag `En stock local`, `vide_le` null, 0 fin rows,
    scan and Non rows marked annulé, `retour_etat()` then reports the externe reason;
  - second undo of the same bag: refused "ce sachet n'est pas vide";
  - scan A, Non, scan B, undo A: refused "un autre sachet a été scanné depuis";
  - Admin undoing LUMECAV's scan: refused "quelqu'un d'autre a agi depuis";
  - Jay: refused "Réservé à Scan (M)";
  - LUMECAV after a Oui: refused "fermé par un Oui";
  - Karol `l_vente_annuler`: `etat` becomes `annulée`, Journal row
    `Automatique | Stock TARMAC | Vente annulée (site) | 100 g · commande 31007 | annulée | 100`;
    second call refused; Gauthier refused "Réservé à Stock (L)";
  - `has_function_privilege('anon', …)` false for both.
  After the rollback, `select count(*) from vente where etat <> 'enregistrée'` is 0.
- Types regenerated; the diff against the previous file is the two new RPC entries only.
- `npx tsc --noEmit`: exit 0 (whole project).
- `npx eslint` on every file above plus the new test: exit 0.
- Em dash scan over every touched file: 0 hits.
- `tests/scan-annuler.test.ts` written, not run (it writes to the shared DB). It restores
  the bags and the sale from a snapshot and deletes the fin/journal/action_log rows it made.

## Not done, and why

- W6-14 call sites (`Receptions.tsx`, `ReceptionCommande.tsx`, `ControleQualite.tsx`):
  owned by other lanes. Props listed above.
- W6-11 in files other than `Stock.tsx`: out of scope per the brief.
- Two divergences noticed and left alone, outside this lane's items:
  1. `m_corriger_dernier_oui` (0501) puts the bag back to `En stock local` and Scan.tsx
     toasts `Scan annulé` after it. The mockup's `A.mCorrigerFin` keeps the bag empty,
     re-asks the question and toasts `Réponse annulée, réponds de nouveau`. Fixing it means
     changing that RPC's semantics; worth a dedicated item.
  2. `fermer_groupe`'s Non branch returns before `app.verifier_fin_variete`, where the
     mockup's `finDeSachet` runs `alertesFinVariete` for Non too, so a Non on the
     second-to-last bag does not raise the 2-bag alert. Also `m_scan_local` still picks the
     category by `created_at desc` rather than `dernierBatchRef`.
- The Scan screen's Sachet vide "Scanner" button keeps `col={95}`; the mockup uses 102 in
  that mode. The col is hidden, so no visible difference.
