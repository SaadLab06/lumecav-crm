# Wave 8, fix lane D: what lanes A, B and C left open

Worklist: the "Left undone" / "Not done" / "Call sites left" sections of
`docs/fix-laneA-wave8.md`, `docs/fix-laneB-wave8.md` and `docs/fix-laneC-wave8.md`. Nothing
committed.

One new migration, `supabase/migrations/0708_pas_recu_et_scan.sql`. Sections 3 to 6 copy the
live `pg_get_functiondef` text and change only the lines marked `0708:`, as 0707 did.
Applied twice with `ON_ERROR_STOP=1` (both exit 0), applied twice more after the red-first
revert (below), then replayed from scratch by `supabase db reset`.

## Files touched

| File | Change |
|---|---|
| `supabase/migrations/0708_pas_recu_et_scan.sql` | new, 7 sections, see below |
| `src/lib/types.generated.ts` | regenerated: `c_pas_recu`, `f_ech_nombre` added, `m_corriger_dernier_oui` now returns `Json` |
| `src/hooks/reception.ts` | `usePasRecu` returns the order status; two stale "no migration yet" comments |
| `src/hooks/stock.ts` | `useCorrigerDernierOui` typed to the question it returns |
| `src/hooks/commandes.ts` | `rpcDate()` and the `dateDuJour` re-export deleted, 21 callers on `rpc()` |
| `src/screens/commandes/FicheCommande.tsx` | `Pas reçu` in `TableLignesRecap` |
| `src/screens/transverse/EcranEtape.tsx` | `. Commande Clôturée` toast suffix |
| `src/screens/reception/Receptions.tsx` | F `Reprendre la photo`; shared `VideoFichier` and `AideVideo` |
| `src/screens/reception/ReceptionCommande.tsx` | G video block `lire` and paragraph; G analyse `Remplacer` |
| `src/screens/reception/ControleQualite.tsx` | H photo `Reprendre la photo` |
| `src/screens/stock/Scan.tsx` | correction flow per `A.mCorrigerFin`; Sachet vide `Scanner` at col 102 |
| `tests/pas-recu.test.ts` | new, 7 tests |
| `tests/scan-annuler.test.ts` | new `m_corriger_dernier_oui` block (2 tests); two journal reads scoped to their bag |

## 1. From lane A

### Item 1: `c_pas_recu` and `f_ech_nombre`

`0708:21-95` **`public.c_pas_recu(p_ligne_id uuid) returns text`**, a port of `A.cPasRecu`
(actions 582-588):
- Guard: `app.peut_modifier('C') and app.peut_modifier('I')`, error `Réservé à Lukasz`. C is
  the screen the button sits on. I is the ruling desk: setting `pret_a_produire` is the same
  column `i_trancher` writes under `peut_modifier('I')`. Against the seeded matrix this is
  Lukasz and Admin, exactly the mockup's `qui: ['Lukasz']`. No role literal.
- Refuses unless `colisAttendu(l)` (presence `absent`, `pret_a_produire` null).
- Sets `pret_a_produire = 'Pas reçu'`, journal `Commande <id> · ligne <ref>`,
  `Prêt à produire ?`, `''`, `Pas reçu`, col 35. Closes each open `absent` task for the line
  with reason `Pas reçu`, journaled `Mon poste de X` / `Tâche retirée : <titre>` / `ouverte` /
  `Pas reçu` as Automatique, like the mockup.
- action_log in the 0701 shape: inverse `pret_a_produire: null` plus `taches_rouvrir` built
  from the tasks actually open at call time. Written **before** `verifier_cloture`, so when the
  click closes the order, the closure's own externe row is the caller's latest and Retour
  refuses ("la commande est clôturée automatiquement"), since the closure has no reverse RPC.
- Calls `verifier_cloture`, returns the order's `statut` afterwards (item 6).

`0708:98-139` **`public.f_ech_nombre(p_reception_id text, p_nombre integer) returns void`**,
a port of `A.fEchNombre` (actions 429): guard `peut_modifier('F')`, refused once
`photos_echantillons` is set, refuses a number below 1 (the input is `min=1`), no-op if
unchanged, journal `Réception <id>`, `Nombre d'échantillons`, old, new, col 32, action_log
with inverse `ech_nombre: <old>`.

Both: `search_path = public, pg_catalog`, `revoke execute from public, anon`,
`grant execute to authenticated, service_role`.

Verified in rolled back transactions (impersonating via `request.jwt.claims`):
- `c_pas_recu`: Karol and LUMECAV refused `Réservé à Lukasz`; Lukasz on a one-line order
  returns `Clôturée`, line `Pas reçu` version + 1, task closed `Pas reçu`, journal rows as
  above plus the Automatique `Statut commande … Clôturée` col 80; second call refused
  `Aucun colis attendu`. On a two-line order it returns `Réception en cours`, and `retour()`
  puts the line back to null and reopens the task.
- `f_ech_nombre`: Gauthier refused; LUMECAV 3 then 5, `retour()` back to 3; 0 refused; after
  the photos are set, refused.

### Item 3: `Pas reçu` in C's recap table

`FicheCommande.tsx:1258-1267`: a `sec` `Btn` `Pas reçu`, col 35, `qui={['Lukasz']}`, after
`colis attendu` in the Présent / absent cell when `!ro` (mockup `renderCLignes`, renders
106). New `onPasRecu` prop (`:1176`, `:1182`), wired in `BlocLignes` (`:291`, `:312-317`)
to `usePasRecu`, with the item 6 toast. Since `BlocLignes` is also what U's `lignes` step
renders, U gets it too, as in the mockup.

### Item 4: G's video block

The mockup has one `renderGVideo` (renders 372-380) that F's fiche colis and G both call. F
already had the paragraph, G had neither piece, and neither had `lire`. Both are now shared
from `Receptions.tsx:377` `VideoFichier` (file chip plus `lire` op, toast
`Lecture de la vidéo : simulation`, the mockup's `simToast`) and `Receptions.tsx:389`
`AideVideo` (the paragraph, verbatim). Used by F (`Receptions.tsx:276`, `:293`) and G
(`ReceptionCommande.tsx:239`, `:262`). U's video step renders G's block, so it inherits both.

### Item 6: toast suffix

`usePasRecu` (`reception.ts:586`) now resolves to the RPC's status.
`EcranEtape.tsx:384` and `FicheCommande.tsx:315` toast
`<ref> : Pas reçu` plus `. Commande Clôturée` when the status is `Clôturée`.

`useFEchNombre` (`reception.ts:519`) needed no change: its caller in `EcranEtape.tsx` works
now that the RPC exists.

## 2. From lane B

### W6-14 call sites (props from lane B's table)

- G analyse, `ReceptionCommande.tsx:477-490`: `reprendre="Remplacer" reprendreCol={39}
  reprendreQui={['LUMECAV', 'Karol']}` (also fixed the misindented `raison` prop there).
- H photo, `ControleQualite.tsx:625-627`: `reprendre={l.pret_a_produire ? undefined :
  'Reprendre la photo'} reprendreCol={nouveau ? 58 : 45} reprendreQui={['LUMECAV']}`.
- F photo étiquette, `Receptions.tsx:185-223`: this one is **not a `FileField`**, it is the
  simulated picker over `PHOTOS_ETIQ`, so the props do not apply. Rebuilt in the mockup's
  `camera()` shape instead: `div.up`, then either the file chip plus a `sec` `Reprendre la
  photo` (col 27, LUMECAV, `actif = !cmd_id && !echantillons`, no `raison`, exactly as
  `camera()` passes it) or the original `Prendre la Photo…` button; both toggle the same
  picker. `f_photo_etiquette` already accepts a retake and journals `… reprise`.

### W6-11

Checked every `en attente de …` string in `Etiquettes.tsx:127` and
`ReceptionCommande.tsx:407,420` against mockup renders 395, 397, 583: identical. No change.

### Scan divergences

- **`m_corriger_dernier_oui`**, `0708:145-281`. The impl keeps the 0501 checks and the Oui
  undo (reopen the group, delete the exit movement, take back small bud / trim), but the bag
  now **stays Vide** (no `lieu`, `vide_le` or `version` change), and the journal row is the
  mockup's `Fin de sachet corrigée`, answer, `question posée de nouveau`, col 102. The
  version is left alone on purpose: `m_annuler_dernier` compares it with the version its
  scan left, and the mockup keeps "Annuler le dernier scan" active after a correction. Also
  restores `dernier_oui_le` to the reference's previous Oui (mockup `f.dernierOuiAvant`)
  instead of null. The wrapper now returns the question to re-ask in `m_scan_vide`'s shape
  (`question`, `ref`, `force` at 4 bags, `groupe`), so its return type went void to jsonb:
  guarded drop (only while it still returns void) then create, grants re-stated.
  Client, `Scan.tsx:151-163`: on success it re-opens the question block with that answer,
  clears the small / trim inputs, keeps `dernierScan` (the mockup's `S.ui.mDernier`) and
  the result, and toasts `Réponse annulée, réponds de nouveau` (was `Scan annulé` and a
  cleared screen). Hook typed at `stock.ts:789`.
- **`fermer_groupe` Non branch**, `0708:284-386`: runs `app.verifier_fin_variete(v_ref,
  batch)` before returning, skipped when the bag has no Réf. CBDOO (the mockup's
  `alertesFinVariete` returns on `!sa.refCbdoo`). Verified: scanning TARMAC's local bag
  empty and answering Non now writes `Derniers sachets`, `2 sachet(s) non vide(s)`, col 113.
- **`m_scan_local` category**, `0708:388-496`: the local maximum's category now comes from
  `dernierBatchRef` (lines with a batch, newest by `coalesce(etiquettes_imprimees,
  date_creation_ligne)`, then `created_at`), the same ordering 0706 gave
  `verifier_fin_variete`.
- **Sachet vide `Scanner` at col 102**: `SelecteurCandidats` takes a `col` prop
  (`Scan.tsx:214` passes 95 for Au local, `:227` 102 for Sachet vide).

## 3. From lane C

### `p_aujourdhui` callers

`commandes.ts`: `rpcDate()` deleted with its doc comment, the 21 callers now use `rpc()`,
the `dateDuJour` import and re-export deleted (nothing imported it from there;
`produits.ts` and `transverse.ts` import it from `horloge` directly and still need it). One
comment at `commandes.ts:36` says why the argument is gone. Checked in the DB first: every
public RPC that takes `p_aujourdhui` has `DEFAULT NULL` (only the internal `b1_creer_impl`
does not, and `b1_creer` fills it). `tests/inverses.test.ts` still sends it in 12 places;
harmless and left, as lane C said.

### The 21 `app.role_in(...)` literals in the 0200 RPCs

`0708:498-1633`, same technique as 0707 section 1 (a second matrix read when the literal
narrowed the screen right, removal when the screen right is already exact):

| Guard was | Now | Seeded result |
|---|---|---|
| `peut_modifier('C')` + `role_in('Lukasz')`: b1_creer_impl, b2_fournisseur, b3_valider_lignes, c_corriger_fournisseur, c_corriger_lignes, c_annuler, c_debloquer | `+ peut_modifier('B')` | Lukasz, Admin |
| `peut_modifier('C')` + `role_in(Lukasz, Karol)`: c_avoir, c_cocher, c_corriger_expedition, c_corriger_paiement, c_corriger_verif, c_date_facture_manuelle, c_expedier, c_facture, c_payer, c_signaler, c_verifie | literal dropped | Lukasz, Karol, Admin |
| `peut_modifier('C')` + `role_in(Lukasz, Karol, LUMECAV)`: c_ligne_corriger | literal dropped (LUMECAV holds C = voir) | Lukasz, Karol, Admin |
| `peut_modifier('D')` + `role_in('Lukasz')`: d_creer_fournisseur, d_modifier_fournisseur | literal dropped | Lukasz, Admin |

B is the Nouvelle commande screen, held by Lukasz alone. Error messages unchanged. The patch
was applied by a regex over the live definitions; 21 hits, 0 `role_in('` left.
`q_tache_fait_impl`'s `role_in(v_t.pour)` compares against data, not a literal, and stays.
The C1 exception (`o_choisir`, `o_proposer`) is untouched.

Verified: six roles x five representative RPCs (b2_fournisseur, c_annuler, c_verifie,
c_ligne_corriger, d_modifier_fournisseur) in a rolled back transaction; each allow set is
exactly the one in the table. The migration's closing `do $verif$` (`0708:1635`) fails if
any `public` function still contains `app.role_in('`, if any is anon executable (0707
NEW-10), if any is missing a pinned search_path (0704), or if one of the three 0708 RPCs is
not executable by `authenticated`.

## Tests, and proof they fail against the old behaviour

- `tests/pas-recu.test.ts` (new): `c_pas_recu` guard, the one-absent-line order closing and
  returning `Clôturée` (task closed, journal row col 35), the second-call refusal, the
  two-line order staying `Réception en cours` with Retour restoring line and task;
  `f_ech_nombre` guard, write plus journal, freeze after photos. Uses two throwaway orders
  and one throwaway reception under ids no counter produces, so it cannot collide with
  `inverses.test.ts` or `rls.test.ts` running in parallel; afterAll deletes everything.
- `tests/scan-annuler.test.ts`, new `m_corriger_dernier_oui` block: after a Non, the
  correction returns a question, the bag is still `Vide`, no fin row, journal
  `Fin de sachet corrigée`; then the question can be answered again and
  `m_annuler_dernier` still works (proves the version is untouched). Put in this file, not
  a new one, because both RPCs check "nothing else scanned since" against the whole table
  and vitest runs files in parallel.
- **Red first**: dropped `c_pas_recu` and `f_ech_nombre` and restored the 0501 impl plus
  the void 0702 wrapper of `m_corriger_dernier_oui` in the live DB, then ran both files:
  9 failed, 7 passed (all 7 pas-recu tests; both corriger tests, the second on the semantic
  point: `Ce sachet n'attend pas de réponse`, because the old RPC had put the bag back to
  local). Re-applied 0708 twice, green.
- A parallel run exposed that "latest journal row" assertions race with other files. Both
  journal reads in `scan-annuler.test.ts` (the new one and the pre-existing
  `Dernier scan vide annulé` one) are now filtered on `objet = 'Sachet <id>'`. Three
  consecutive runs of the two files: 16/16.

## Gates

- `npx tsc --noEmit`: clean.
- `npx eslint .`: clean.
- `./node_modules/.bin/vitest run`: 9 files, 315 tests, all passed.
- `./node_modules/.bin/vite build`: built (the usual >500 kB chunk warning only).
- `supabase db reset`: every migration replays from scratch, 0708 included; then
  `npm run edge:sync` exit 0. Baseline back (0 receptions, 1 seeded fin_de_sachet).
- Em dash scan over every touched file: 0.

## Left, and why

- **`dernier_oui_seq` after correcting a Oui** is only reset when there is no earlier Oui;
  when there is one, `dernier_oui_le` goes back to it but the sales sequence of that Oui is
  not stored anywhere, so the seq keeps the corrected Oui's value. It only matters for the
  preview in `previsualiserFermeture`; storing it would need a `fin_de_sachet` column.
- **Retour after `c_pas_recu`** does not touch the order when the click closed it, by design
  (refused, see item 1).
- **`m_scan_local` still clears `derniers_sachets_le` on any lot**, where the mockup only
  clears it when the scanned bag's batch differs (`S.derniersSachets[ref].batch !==
  sa.batch`). The column stores no batch, so this needs a schema change; outside this
  worklist.
- **Lane A item 2** (freeze `dernier` into `comparaisons.prix` in `b3_valider_lignes`) and
  **lane A item 5** were not in this worklist. Lane C's `Btn qui` lists in
  `FichesProduit.tsx` likewise.
- **Not mine**: `supabase/migrations/0709_storage_fichiers.sql` and `deploy/` appeared in
  the tree while this lane ran (untracked, not written by this lane). 0709 replayed cleanly
  in the `db reset` above.
