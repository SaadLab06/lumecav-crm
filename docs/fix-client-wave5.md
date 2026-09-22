# Wave 5 client fix pass

Client lane. Everything below is in `src/**`, `supabase/functions/parcours/**` and
`package.json`. Nothing in `supabase/migrations/**`, `supabase/seed.sql`, `tests/**`,
`PLAN.md` or `CLAUDE.md` was touched. No `supabase db reset`, `start` or `stop` was run;
the stack was only read from, plus one temporary probe described under finding 3 that was
reverted in full.

## Gate, fresh

| Check | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit` | `TypeScript: No errors found` |
| Lint | `npx eslint .` | `ESLint: No issues found` |
| Tests | `./node_modules/.bin/vitest run` | 7 files, **268 passed, 0 failed** |
| Build | `./node_modules/.bin/vite build` | `built in 3.86s` |
| Em dash | recursive grep for the character over `src/`, `supabase/functions/` and `package.json` | no match |
| Role literal | grep for `role ===` and `=== '<role>'` outside `src/lib/acces.ts` and `src/lib/session.ts` | only inside comments quoting the mockup, plus one pre-existing data filter noted at the end |

The 268 includes the SQL lane's `tests/inverses.test.ts` and `tests/rls.test.ts`, which
were red mid-session and are green now. The 212 domain tests all still pass unchanged.

---

## review-wave4.md

### 1. The global "Retour" button was a stub. Wired.

`src/components/TopBar.tsx`. The handler now calls `useRetour()`, and every piece of the
button's state comes from `useRetourEtat()`: `actif` drives `disabled`, `raison` is the
`title` on a disabled button, `label` is the title on an enabled one. Nothing is guessed
client side, which is what makes it safe to ship before the lossy inverses (finding 4) and
the `action_log` coverage gaps (finding 6) land: if `retour_etat()` says no, the button is
dead, and the reason it prints is the server's own words. While the query is in flight the
button is disabled with `Vérification en cours`; if the RPC itself errors, it is disabled
carrying that error.

`useRetour().onSuccess` invalidates everything, and `CLE_RETOUR` is now part of
`invaliderParcours` (finding 8), so the button re-evaluates after any write.

Smoke test against the running stack, as Lukasz:
`POST /rest/v1/rpc/retour_etat` returns `{"actif": false, "label": "Retour", "raison": "Rien à annuler"}`,
which is exactly the disabled-with-a-reason case the spec asks for.

`src/components/TopBar.tsx` also stopped printing `DATE_DEMO` as the simulated date; it now
prints `useAujourdhui()` (finding 7).

### 3. The redaction enforcement point. Fallback narrowed on two axes.

`src/hooks/transverse.ts`. `useParcours` and `useParcoursListe` both go through one new
helper, `viaFonction(corps, role, secours)`:

- **Only a transport failure falls back.** `supabase-js` raises `FunctionsFetchError` when
  no HTTP answer came back at all. Anything the function or the gateway *did* answer, 401,
  403, 4xx or 5xx, is a decision: it is rethrown with the message the function put in the
  body (read off `error.context`, which is the `Response`), and screen U renders that
  message instead of silently degrading.
- **Never for a role the restricted view applies to.** Even a genuine transport failure
  does not fall back for LUMECAV or Gauthier, because the browser derivation reads
  `commande`, `ligne` and `journal` and redacts afterwards, which is precisely the leak.
  The test is `vueRestreinte(role)`, a new export of `src/domain/parcours.ts` wrapping the
  existing `ROLES_EXTERNES` list. That is view scoping, not a permission check; permissions
  still go through `peutVoir` / `peutModifier` (decision C2).

The local derivation is still there for Lukasz, Karol and Admin on a stack with no edge
runtime, and it now derives the landing list properly (`courant`, `bloque`) instead of
returning empty strings, because the nav badges need those numbers.

#### Does the Edge Function genuinely import `src/domain/parcours.ts` under Deno?

**Yes, the module imports and runs unchanged under Deno. No, the function does not boot as
the stack is currently mounted.** Both halves are proven, not inferred.

The container is up and serving, and it fails at graph construction:

```
worker boot error: failed to create the graph:
  Module not found "file:///Saad/Lumecav/src/domain/parcours.ts".
    at file:///Saad/Lumecav/supabase/functions/parcours/index.ts:30:8
```

`docker inspect supabase_edge_runtime_Lumecav` shows why. The only bind mount is:

```
/run/desktop/mnt/host/e/Saad/Lumecav/supabase/functions  ->  /Saad/Lumecav/supabase/functions  (ro)
```

`src/` is not inside the container at all, so `../../../src/domain/parcours.ts` resolves to
a path that does not exist. This is a property of the Supabase CLI version pinned in
`package.json` (`supabase@^1.226.4`), which mounts the functions directory rather than the
project root. It is not a property of the module.

To separate the two, I copied `src/domain/parcours.ts` to
`supabase/functions/parcours/_domaine_probe.ts`, pointed the import at it, exercised the
function, then deleted the copy and restored the original import. `supabase/functions/parcours/`
now contains `index.ts` and nothing else. With the module reachable:

| Call | Result |
|---|---|
| no `Authorization` | `401 {"message":"Connexion requise"}` |
| Jay (`acces U = rien`) | `403 {"message":"Écran U · Parcours non accessible"}` |
| Gauthier, `{"liste": true}` | `200 {"colis":[],"commandes":[]}` |
| Gauthier, `{"id":"CMD-2026-013"}` | `200`, 12 steps, every one `externe: true` with no `qui`, no `quand`, no `detail` |

So: the module is dependency-free enough for Deno, `redige` runs server side, `estExterne`
strips the detail, and the 401 / 403 / 200 ladder the new client error handling depends on
is real. The shared-module property holds. Only the mount is wrong.

I did not work around it, per the brief. The fix is outside my lane and is one of:

1. upgrade the pinned Supabase CLI to a version that mounts the project root (cleanest, no
   source change), or
2. add a bind mount for `src/domain` in whatever brings the stack up, or
3. move the shared module to `supabase/functions/_shared/parcours.ts` and have
   `src/domain/parcours.ts` re-export it, which needs `tsconfig.json` and `vite.config.ts`
   to resolve outside `src/`. I would avoid this one: it inverts which directory owns the
   module for the sake of a container detail.

Until one of those happens, screen U shows `Parcours indisponible (HTTP 503)` rather than
quietly serving a browser-redacted view. That is the intended behaviour of the fix and it
is louder than what was there before, deliberately.

### 7. Three clocks. One clock now, and it is the database's.

New module `src/hooks/horloge.ts`, the single owner:

- `useAujourdhui()` for anything rendered,
- `dateDuJour()` for anything inside a `mutationFn`, which cannot call a hook. Both read
  the same TanStack cache entry through `ensureQueryData`, so a screen and the RPC it calls
  can never disagree.

Removed:

- `src/hooks/commandes.ts:37` `export const aujourdhui = DATE_DEMO` is gone. All 21 RPC
  calls that stamped a business date now go through a new `rpcDate()` helper that fills
  `p_aujourdhui` from `await dateDuJour()`. An arbitrary client date can no longer reach
  `journal.quand`, `commande.date_paiement` or `livraison_attendue`.
- `src/hooks/transverse.ts:126` and `:321`, the two `DATE_DEMO` arguments to `suivi()`, now
  `await dateDuJour()`.
- `src/screens/produits/FichesProduit.tsx:98` and the local `aujourdhui()` helper at `:176`.
  The four `useXxx({ ligneId, lien, aujourdhui })` mutations in `src/hooks/produits.ts` no
  longer take a date at all; they read it themselves.
- `src/screens/reception/CommandesAttendues.tsx:76`, covered under drift 2 below.
- `src/components/TopBar.tsx:78`.

`useAujourdhui` moved out of `src/hooks/stock.ts` into `horloge.ts` and is re-exported from
`stock.ts`, so that slice's call sites are untouched. `DATE_DEMO` still exists in
`src/domain/constants.ts` but has zero importers now; I left the constant in place because
`supabase/seed.sql` is dated relative to it and that file is not mine.

Verified live: `POST /rest/v1/rpc/aujourd_hui` returns `"2026-09-13"`, and it moves with
`jour_suivant()`, which is the point.

**I could not remove `p_aujourdhui` from the RPC signatures.** They are all
`p_aujourdhui date` with no default, so dropping the parameter is a signature change in
`supabase/migrations/0200_rpc_commandes.sql`. The 21 exact signatures are listed at the end
of this document for the SQL agent. Today they always carry the database's own answer, so
the practical hole is closed; removing the parameter closes the structural one.

### 8. Screen U never refreshed after an action on screen U.

`src/hooks/transverse.ts` gains `invaliderParcours(qc)`, which invalidates the four derived
views together: `['parcours']` (so every `CLE_PARCOURS(id)` matches by prefix),
`['parcours-liste']`, `CLE_SUIVI` and `CLE_TACHES`, plus `CLE_RETOUR`. Called from:

- `src/hooks/commandes.ts` `invalidateCommande()`, which every phase-A mutation already used,
- `src/hooks/reception.ts` `invaliderTout()`,
- `src/hooks/produits.ts` `useFicheMutation()` and the four chained AI mutations.

The step list is derived from the rows, so anything that writes a row can move a step;
rather than have each hook guess which view it touched, they all invalidate the four.

Task keys unified. `reception.ts:62` invalidated `['taches-ouvertes']`, which was only the
nav badge, while screen Q read `['taches']`. The badge query now lives under the same
`CLE_TACHES` prefix (`['taches', 'compteurs', role]` against Q's `['taches', role]`), so one
invalidation feeds both, and `['taches-ouvertes']` no longer exists anywhere.

### The five live predicate-drift divergences, plus 6

1. **`Litiges.tsx:152`.** `src/domain/parcours.ts` now exports `litigeTranche(l)` (the
   litige step's own `fait`) and `peutCorrigerLitige(l, statutCommande)`, which is case
   `litige` of `correctionPour` *including* the two guards `correctionPour` applies before
   its switch: the step must be `fait`, and the order must not be `Annulée`.
   `correctionPour` case `litige` now delegates to it, and screen I calls the same
   function. After a `Problème fournisseur` ruling, screens I and U now agree that there is
   nothing to correct.
2. **`CommandesAttendues.tsx:73-76`.** The shadowing local const is gone. The screen calls
   `enRetard` from `src/screens/commandes/regles.ts` with `useAujourdhui()`, the same
   predicate and the same clock as screens A, C and U.
3. **`useLignesAControler`.** New export `controlable(l)` in `src/domain/parcours.ts`:
   present, analysis settled, no verdict yet. `dispoDe` case `controle` delegates to it and
   `src/hooks/reception.ts:294` filters on it, so screen H's index and screen G's Contrôler
   button are gated identically.
4. **The "Litige en cours / Appelle CBDOO" panel.** Fixed by carrying what the panel needs
   through the redaction rather than by widening the test, as instructed. `EtapeRedigee`
   gains `litige: boolean` on the *common* (unredacted) part of the payload, set from
   `x.kind === 'litige'`. It is not actor information: it says what kind of step this is,
   which the French step title already states. `Parcours.tsx` then matches the mockup
   exactly: the panel is `x.litige && !x.fait && entreeParLesColis`, the orange title is
   `x.litige && !x.fait`, and the `warn` dot in `.udots` is `y.litige && !y.fait` (it was
   `y.bloque`, the same widening one level down). Verified against the running function:
   Gauthier's redacted steps come back with `litige: false` and no `kind`, as intended.
5. **`FichesProduit.tsx:98,176`.** Subsumed by finding 7 above.
6. **`Mouvements.tsx:35-39`.** The hand-copied `signe()` with its two member lists is
   deleted; the screen imports `signeMouvement` from `src/domain/stock.ts`, the same
   function `stockParRef` and the `v_stock_ref` view agree with.

**Sweep for more.** Two other hand-copies in the same class, both fixed:

- `factureManquante` was written out three times (`src/domain/parcours.ts:800`,
  `Commandes.tsx:194`, `FicheCommande.tsx:628`). Extracted as `factureAttendue(c)` in
  `src/domain/parcours.ts`; all three call it.
- `FicheCommande.tsx:1005`'s local `const colisAttendu` that shadowed the identical
  predicate is renamed and the screen now imports the real `colisAttendu`.
- `FichesProduit.tsx:572/578` (drift item 7): the "En ligne" button's `actif` is now
  `peutMettreEnLigne({ statut, prix_etat })` rather than half of that predicate, so a third
  clause added to it lands in the button. The block is still rendered on `statut === 'Photos OK'`
  because the mockup renders a *disabled* button there, which is the point of the reason line.

The exported-and-never-imported list dropped from 19 to 6. What is left, with why:
`exploserBoxProduit` (a one-line alias over `compositionActive`, which the hooks do call),
`grammageDe` and `quantiteManquante` (server-owned, SQL twins), `genererBatchRefCbdoo` and
`comparerLigneFacture` (server-owned: the payment RPC generates the batch and the ref, the
double check compares the lines), `JOURS_BOX` and `NOMS_DEFAUT` (constants). No screen
reimplements any of them; I checked each against its would-be caller.

### 12 to 16, smaller

- **12, `Btn.tsx`.** The pending window is closed: a button with a `qui` list starts
  disabled and is released only once the role is known, so nobody can press a restricted
  control on first paint. The `qui`-over-`actif` precedence is **kept on purpose**: it is
  `B(o)`'s own `if / else if` at mockup line 618-619, and "Réservé à : Lukasz" is the more
  useful of the two answers when both hold. The button is disabled either way, so nothing
  is lost but the wording. Stated here rather than silently diverging.
- **13, `attenteDe`.** `src/components/attente.ts` is now the re-export its own TODO asked
  for, pointing at `src/domain/parcours.ts`. The bare re-export at `transverse.ts:265`,
  which had zero call sites, is deleted. `AttenteDe.tsx` is kept because PLAN section 2
  lists it among the shared primitives; it now shares the one implementation.
- **14, `alertesFinVariete`.** Now called. `useStockRefs` computes `finVariete` per
  reference from the sellable grams, the printed weight of the reference's last lot, the
  count of non-empty bags and `reference.derniers_sachets_le`, and screen L's "Par Réf.
  CBDOO" table shows a `fin de variété proche (10 %)` or `(2 sachets)` pill. The bare
  re-export from `src/hooks/stock.ts` is gone. **Half of step 113 is still server side**:
  the mockup fires a journal row, a Slack and a Karol/Lukasz task from inside the "Oui"
  answer, which in our architecture belongs in `m_repondre_oui` in
  `0501_rpc_stock.sql`. Whether that half exists is the SQL lane's to confirm; the client
  half is now reachable and visible.
- **15, LU-20.** Placed on all three screens PLAN section 9 names: G (the samples photo
  block in `ReceptionCommande.tsx`), H (the product photo block in `ControleQualite.tsx`)
  and K (the "Photos" block at step 86 in `FichesProduit.tsx`).
- **16, `npm run verify`.** Now `typecheck && test && lint && vite build`.

---

## verification-wave4.md

### E1, the blocker: no way to create a reception

New component `src/screens/reception/BoutonNouvelleReception.tsx`, one place for the label,
the column number and the `qui:['LUMECAV']` gate. `useNouvelleReception` is retyped to
return the id `f_nouvelle()` returns, and the button navigates to `/parcours/<id>`, which is
what the mockup's `fNouvelle` does. Placed in all four:

| Where | Mockup line | Form |
|---|---|---|
| E header | 1904 | `kind="big"` |
| F header | 1940 | default kind, in the `.actions` row |
| U landing list | 2582 | `kind="big"`, rendered on `peutModifier('F')` |
| U `colis_attente` step | 2652 | default kind, alongside "Commandes attendues" |

### X1, the visible `.why` line

Dropped from `src/components/Btn.tsx`. The reason lives in `title` only, as `B(o)` has it.
The comment that caused it is corrected in place. `FileField` keeps a visible line for an
*upload error*, which is a different thing and has no mockup equivalent either way.

### X2, the "screen not visible" wording

New `src/components/EcranNonVisible.tsx`, a port of `pasVisible(k)`: the heading is the
screen name with the letter prefix stripped, and the sentence is
`Écran pas visible pour {role}.` Applied to all seventeen screens; the seventeen bespoke
`Écran X · Name non accessible.` paragraphs are gone, and the `TitreEcran` that preceded
them (which the mockup does not print in this branch) with them.

### NAV1, NAV2, NAV3, U1

- **NAV1.** New `ECRANS_NAV` in `src/domain/constants.ts`, a port of the mockup's own `NAV`.
  It differs from `ECRANS_ACCES` on exactly one entry, `['U','Colis']`. `ECRANS_ACCES` keeps
  `Colis / Parcours` and is still what screen S's matrix rows read, which is correct there.
- **NAV2 and U1, same root cause.** `useAcces()` gains `entreeParLesColis`, documented as
  the matrix-derived form of the mockup's three `S.role==='LUMECAV'` tests: `peutVoir('M')`
  and not `peutVoir('A')`. With the seeded matrix that is LUMECAV and nobody else, Admin
  included, which is what those tests mean. Used for the nav relabel (U reads "Parcours" for
  Gauthier), for the U list title, and for the litige panel. No role literal.
- **NAV3.** `aFaire(k)` ported for six of the seven badges. Q, L (`L` + `P`), M and N come
  from a new `useCompteursTaches()` that counts the person's open tasks by the screen their
  `lien` points at, which is the mockup's `by(sc)` exactly. A (blocked orders) and U (parcels
  plus orders whose current step is the warehouse's) come from `useParcoursListe`, whose
  payload gains `courantLumecav`, computed by a new `etapeDuMagasin(step)` export of
  `src/domain/parcours.ts` (`(x.qui2||[]).includes('LUMECAV')`, the step's own actor list).
  **K's badge is not done**, see "could not fix" below.

### A1 to A4

- **A1.** Kanban cards navigate to `/parcours/<id>`, the mockup's `uOuvrir`, not to C.
- **A2.** `<span className="adef">à définir : Montant non lu</span>`.
- **A3.** The archived branch reuses the same header, so "+ Nouvelle commande" is in both views.
- **A4.** `renderTListe()` is extracted from `Suivi.tsx` as an exported `LignesSuivi`
  component, and screen A's "Blocages" tab renders it. The invented badge block is deleted.

### B1, C1 to C5

- **B1.** `TitreEcran`'s `nom` now takes a `ReactNode`, and B2/B3 pass
  `Nouvelle commande <span className="muted small">{cmdId}</span>`.
- **C1.** The disabled "Uploader la facture" with
  `raison="Actif dès Statut commande = Payé, jusqu'à Clôturée"` is restored for an order that
  is neither `Clôturée` nor `Annulée`.
- **C2.** Both inline `.note` errors are back, with their trailing periods:
  `Commentaire obligatoire.` in the signal panel, `Fichier et montant obligatoires.` in the
  avoir panel. The toasts are gone.
- **C3.** The two invented `raison="Impossible une fois la commande payée"` strings deleted;
  the guard stays.
- **C4.** The devis filename carries an `ouvrir` link, going through the storage adapter.
- **C5.** The facture control is a `.drop` button that opens the `.picker` on click, with a
  `changer` link once a file is chosen, which is `upload()`'s own shape.
- **N1.** Same treatment as C2: `Type, Réf. CBDOO, grammes et commentaire obligatoires.`
  renders inline in the manual-movement form instead of as a toast.

### G1, G2, J1

- **G1.** The "Prêt à produire" line has its five parts back: grammage, `sachetsTxt(...)`,
  the "nom proposé le" suffix, and then either the `étiquettes imprimées` pill with its
  `, à recoller` and `, en attente de la Réf. CBDOO` variants or the
  `Imprimer les étiquettes` button at col 69 / 50. The `contrôle en cours, étape N` hint
  line from mockup line 2009 is restored too.
- **G2.** `FileField` gains a `raison` prop, rendered in `title` when disabled, and the
  analyse upload passes `Actif si Analyse Fournisseur OK ? = Reçue OK`.
- **J1.** `Retour au batch` (arrived from L, `?batch=`) and `Retour à la réception`
  (arrived from G, `?reception=`) are both in J's header, driven off the query string, which
  is this app's equivalent of `S.ui.jRetourL` / `S.ui.jRetourG`. The invented
  `Retour au contrôle` link is deleted. G and L both pass the right parameter now.

### L1 to L5

- **L1.** "Fonds de sachet par variété" has its eight columns. New `useFondsDeSachet()` hook
  supplies `Vendus (option)` via `ventesDepuisOui(..., 'smallbud')`, `Stock option small bud (g)`
  via the mockup's `stockOption` arithmetic, and `Option small bud sur la fiche` reading
  `reference.option_small_bud` with its `créée` / `demandée à Lukasz` states.
- **L2.** "À recommander" has its `Dernier achat` column;
  `LigneStockAffichee` gains `dernierAchat { fournisseur, refFournisseur, prixG, batch }`.
- **L3.** The "Plan du box" tab has its `Dernier plan imprimé le` line and the whole
  `À déposer` half back (new `useADeposer()` and `useDernierPlanBox()` hooks), including
  `Emplacement au box` and `Rien à déposer.`, and the print button's `actif` now counts both
  halves.
- **L4.** The button is relabelled `Option créée sur la fiche` and is gated on the option
  having been requested and not yet created, as mockup line 2327 gates it.
- **L5.** `Scanner` (col 94, LUMECAV) is first in the batch's "Répartition local / box"
  actions row and opens `/scan?batch=<batch>`; `Étiquettes` (col 75, LUMECAV or Karol) is in
  the batch header when the line is `Prêt à produire` with a grammage.

### M2, S1, U3, U4, U5

- **M2.** The scan result block regains `Réf. CBDOO`, `Batch`, the bag's `n/total`, the
  per-reference `local N · box M` line keyed on the reference itself, and the `Restants`
  line in "vide" mode. The LU-06 panel stays where it is, next to `Emplacement`, which is
  the sanctioned X3 substitution.
- **S1.** `const verrouille = cle === 'S' && estAdmin(r)`. One cell, not the column.
- **U3, U4.** Covered under drift 4 above; U4's invented `raison="Correction en cours"` is
  replaced by a plain `disabled` while the mutation is in flight.
- **U5.** New `src/screens/transverse/EnteteNouvelleCommande.tsx`: at `/parcours/nouvelle`,
  B1 is wrapped in `U · Nouvelle commande`, an `Annuler` button and a frozen step bar
  reading `Étape 1` / `Devis` / Lukasz, and B1's own header is suppressed. It lives in
  `screens/transverse/` rather than in `Parcours.tsx` because `Parcours.tsx` already renders
  `NouvelleCommande` through `EcranEtape`.
- **U6 tail.** The `cloture` step prints the order's actual status rather than a hardcoded
  pill, and the `default` case has its `block ro` wrapper back.

---

## What I need from the SQL agent

### 1. Drop `p_aujourdhui` from the 0200 signatures

Every one of these is `p_aujourdhui date` with no default. All 21 call sites now pass
`app.aujourd_hui()`'s own answer, so the change is behaviour-preserving; what it buys is
that a client cannot pass anything else. Each body should read `app.aujourd_hui()` directly
where it reads `p_aujourdhui` today, including `app.next_cmd_id(p_aujourdhui)` at
`0200:344` and the `to_char(p_aujourdhui, 'YYYY')` at `0200:58`.

```
public.b1_creer(p_mode text, p_devis_fichier text, p_facture_fichier text,
                p_fournisseur_lu text, p_montant numeric, p_iban_lu text,
                p_date_facture date, p_illisible boolean, p_lignes jsonb,
                p_aujourdhui date) returns text
public.b2_fournisseur(p_cmd_id text, p_fournisseur_id text, p_aujourdhui date) returns void
public.b3_valider_lignes(p_cmd_id text, p_aujourdhui date) returns void
public.c_corriger_fournisseur(p_cmd_id text, p_aujourdhui date) returns void
public.c_corriger_lignes(p_cmd_id text, p_aujourdhui date) returns void
public.c_cocher(p_cmd_id text, p_cle text, p_val boolean, p_aujourdhui date) returns void
public.c_verifie(p_cmd_id text, p_aujourdhui date) returns void
public.c_corriger_verif(p_cmd_id text, p_aujourdhui date) returns void
public.c_signaler(p_cmd_id text, p_case_en_cause text, p_commentaire text, p_aujourdhui date) returns void
public.c_debloquer(p_cmd_id text, p_corrige text, p_aujourdhui date) returns void
public.c_annuler(p_cmd_id text, p_aujourdhui date) returns void
public.c_payer(p_cmd_id text, p_date_paiement date, p_preuve_virement text, p_aujourdhui date) returns void
public.c_corriger_paiement(p_cmd_id text, p_aujourdhui date) returns void
public.c_expedier(p_cmd_id text, p_tracking text, p_tracking_capture text, p_aujourdhui date) returns void
public.c_corriger_expedition(p_cmd_id text, p_aujourdhui date) returns void
public.c_facture(p_cmd_id text, p_variante text, p_aujourdhui date) returns void
public.c_date_facture_manuelle(p_cmd_id text, p_date date, p_aujourdhui date) returns void
public.c_avoir(p_cmd_id text, p_fichier text, p_montant numeric, p_motif text, p_date date, p_aujourdhui date) returns void
public.c_ligne_corriger(p_ligne_id uuid, p_champ text, p_valeur text, p_aujourdhui date) returns void
public.d_creer_fournisseur(p_nom text, p_iban text, p_tel text, p_commentaire text, p_aujourdhui date) returns text
public.d_modifier_fournisseur(p_id text, p_nom text, p_iban text, p_tel text, p_commentaire text, p_aujourdhui date) returns void
```

Note that `c_payer(p_date_paiement)` and `c_avoir(p_date)` are genuine user input and must
stay. Only `p_aujourdhui` goes.

When they land, the client change is one line: delete the `rpcDate()` helper in
`src/hooks/commandes.ts` and point those 21 call sites back at `rpc()`. Tell me and I will
do it, or leave `rpcDate()` passing nothing extra and it degrades to `rpc()` on its own.

### 2. A new RPC for "Annuler le dernier scan" (verifier M1)

Mockup line 2355 puts a second control in screen M's "Sachet vide" scanner block:
`B({label:'Annuler le dernier scan', col:102, qui:['LUMECAV'], kind:'sec', actif:!!S.ui.mDernier, raison:"Actif tant que rien d'autre n'a été scanné"})`.
`A.mAnnulerDernier` (actions line 820) puts the bag back to `En stock local`, clears
`vide_le`, drops the `Non` row from `fin_de_sachet`, and journals
`Sachet <id> / Dernier scan vide annulé / Vide -> En stock local` at column 102. It refuses
once the bag carries `ferme_oui`.

There is no `m_annuler_dernier` in `0501_rpc_stock.sql` and I cannot add one. **I left the
control out rather than shipping a dead button.** The existing
`Corriger la réponse Oui / Non` is a different control for a different purpose (it is the
PLAN 4.2 correction, `m_corriger_dernier_oui`) and the mockup has both; only the second one
exists today.

### 3. Confirm step 113's server half

See finding 14 above. The client predicate now fires and is visible on screen L; the
journal row, the Slack and the Karol/Lukasz task belong inside `m_repondre_oui`.

---

## Could not fix, and why

1. **The Edge Function still 503s.** Diagnosed in full under finding 3, proven not to be a
   property of the module, and the three possible fixes are listed there. All three are
   outside `src/**` and `supabase/functions/parcours/**`.
2. **Removing `p_aujourdhui`.** Signature change, listed above.
3. **"Annuler le dernier scan" (M1).** Needs an RPC, specified above.
4. **The K nav badge (part of NAV3).** The mockup's `aFaire('K')` is defined purely by role
   name: Gauthier counts sheets at `Caractéristiques remplies` and `Nom validé`, Karol counts
   `Fiche rédigée`, `En ligne` and `Photos OK` with prices not yet proposed, Lukasz counts
   `prix_etat = 'proposé'`. Decision C2 forbids that shape, and unlike the U and litige cases
   there is no step-level `qui2` to read instead: `transitionsFiche` in `src/domain/prix.ts`
   carries `id`, `col`, `sens`, `axe`, `de`, `a` and `guard`, but no actor list. The right fix
   is to add `qui` to each of the eleven arcs, which would also let `FichesProduit.tsx` stop
   hand-writing `qui={['Gauthier','Lukasz']}` at eight call sites (verifier drift item 8). That
   touches `tests/prix.test.ts`, which I do not own, so I left it. Six of seven badges work;
   K's is always 0.
5. **U6, the embedded dispatch.** Left alone as instructed. Size estimate below.
6. **Findings 2, 4, 5, 6, 9, 10 and 11 of the review** are the SQL lane's.
7. **One pre-existing role literal I did not touch:** `src/screens/stock/Mouvements.tsx:223`
   reads `m.qui === 'Jay' && (m.col === '103' || m.col === '104')` to mark which historical
   movement rows came in through the SAV. That is classifying a stored row's author, not
   gating the connected person, so it is not a permission check and eslint's rule does not
   catch it. Flagging it so nobody re-reports it, but it should probably become a `col`-only
   test.

---

## U6: how big is it

Asked for, not acted on.

The mockup's `renderEtapeU` shows, per step, the one block that step is about. `EcranEtape.tsx`
embeds the whole underlying screen on 15 of 19 kinds. Closing it means extracting twelve
blocks into exported components with narrow props:

- from `FicheCommande.tsx` (about 1050 lines): `renderCLignes`, `renderC1`, `renderC2`,
  `renderC3`, `renderC4`, plus a new four-key `devis` block and a four-key `fournisseur` block
  that do not exist as components today,
- from `ReceptionCommande.tsx` (about 500 lines): `renderGVideo`, `renderGEch`, `renderGLigne`,
- from `NouvelleCommande.tsx` (about 445 lines): the B2 and B3 slices, which are already
  separate branches and are the easy two,
- from `Litiges.tsx`: the two-key "Décision / Tranché" block shown once a ruling exists,
- from `CommandesAttendues.tsx`: the `relier` control and its "Corriger : il y a une commande"
  variant,
- a `Choisir le nom` wrapper around screen O that only U renders, on `etapeH(l) === 'O'`.

Plus the five French strings the verifier lists as absent (`Après la vidéo.`,
`Corriger : il y a une commande`, `Nombre d'échantillons`, U's `Choisir le nom` wrapper,
`État` as a key) and a `Pas reçu` button on the `presence` step.

Two things make it more than a mechanical extraction. First, each block needs the rows it
renders, and `VueParcours` carries only a redacted step list: today the blocks get their data
by being a whole screen with its own hooks. Either the extracted components keep taking a hook
each (simple, more round trips, and it reintroduces the direct selects the Edge Function
exists to avoid for LUMECAV and Gauthier), or the U payload grows to carry what each step's
block needs, which is a real design decision and touches the Edge Function. Second, screens C,
G and H currently pass the verifier's mechanical label pass with zero divergences, and cutting
them up is exactly the kind of change that loses a label.

My estimate: one focused session for one agent, roughly 700 to 1000 lines moved across six
files, plus the payload decision. The regression risk sits on C and G. I would take it
**after** the SQL lane lands, so that a red test is attributable to one of the two.
