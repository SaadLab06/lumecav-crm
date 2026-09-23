# Fix lane C, wave 8: the C2 and quality pass

Scope: HANDOFF.md plan item 6. `docs/review-wave6.md` NEW-5, NEW-6, NEW-7, NEW-9, NEW-10
(NEW-8 is lane B's), the eleven role literals in `0401_rpc_produits.sql`, the K nav badge,
`docs/review-wave8.md` R8-2, and dropping `p_aujourdhui` from the 0200 RPCs.

One new migration, `supabase/migrations/0707_c2_et_qualite.sql`, applied twice against the
live stack with `ON_ERROR_STOP=1` (both runs clean). Types regenerated. `npm run edge:sync`
run. No commit. No older migration edited. Data unchanged: every SQL probe below ran in a
transaction that was rolled back, and every PostgREST probe failed before any write.

## Per item

### NEW-6 and the eleven 0401 role literals (decision C2)

`0707_c2_et_qualite.sql:31-1057` (section 1). All thirteen K RPCs are re-created from their
**live** definitions (`pg_get_functiondef`), so the two bodies 0701 re-authored
(`k_corriger_fiche`, `k_corriger_prix_valides`) keep 0701's changes. Each literal guard is
replaced by a second matrix read, on top of the `peut_modifier('K')` every one already had:

| RPC | was | now | seeded result |
|---|---|---|---|
| k_nom_valide, k_fiche_redigee, k_lien_modifier | Gauthier, Lukasz | `peut_modifier('O')` | Lukasz, Gauthier, Admin |
| k_corriger_fiche | Gauthier, Karol, Lukasz | literal removed, K alone is exact | Lukasz, Karol, Gauthier, Admin |
| k_photos_ok, k_corriger_prix_proposes, k_en_ligne, k_termine | Karol, Lukasz | `peut_modifier('A')` | Lukasz, Karol, Admin |
| k_proposer_prix | Karol | `peut_modifier('A') and niveau('S') <> 'voir'` | Karol, Admin |
| k_valider_prix, k_corriger_prix_valides | Lukasz | `peut_voir('S')` | Lukasz, Admin |

The rationale for each screen (O the naming desk, A the buying side that sees purchase
prices, S read-only as the owner who approves) is in the migration header, lines 31-75.

**This is a design choice the orchestrator may want to confirm.** The matrix has no screen
that separates Karol from Lukasz positively (Lukasz holds `modifier` almost everywhere), so
the proposer/approver split of steps 87/88 is expressed through S. The alternative the wave 6
reviewer hinted at, `app.role_in(...)`, is still a role literal, so it was not used. A
consequence worth knowing: if Lukasz ever gives Karol read access to S on screen S, Karol
becomes a price approver and stops being a proposer. Verified below.

Also in section 1, each flagged in the header:
- `current_date` becomes `app.aujourd_hui()` in all thirteen. These were the last functions
  in `public` or `app` reading the host clock; the migration's final `do $verif$` block now
  fails if any function still contains `current_date`.
- `k_proposer_prix` also requires `statut = 'Photos OK'`: `prix_etat` defaults to
  `'à proposer'` at creation, so a price could be proposed on a sheet with no photos. Same
  guard added to `transitionsFiche` (needed by the badge, see below).
- `k_valider_prix` journals `app.role()` instead of the literal `'Lukasz'`, which mislabelled
  Admin's validations. (Data stamp, not a guard.)

The C1 exception (`o_choisir`, `o_proposer` in 0300, LUMECAV only) is untouched and
documented in the 0707 header, lines 22-26.

**Verified.** A probe (six seeded roles x thirteen K RPCs, bogus line id, "passe" when the
guard lets the caller reach `Ligne introuvable`) run before and after the migration gave
byte-identical tables. Matrix edit in a rolled back transaction (Karol gets `voir` on S):
Karol then passes `k_valider_prix` and is refused on `k_proposer_prix`, proving the guards
read the matrix. `k_proposer_prix` on a temporary fiche at `Caractéristiques remplies`:
refused; at `Photos OK`: accepted (rolled back). Over PostgREST, `k_valider_prix` as each
role: Lukasz and Admin reach the line lookup, Karol and Gauthier get `Réservé à : Lukasz`,
Jay and LUMECAV get `Non autorisé sur l'écran K`.

### NEW-5, the fourth clock

- `src/domain/parcours.ts`: `aujourdhuiParDefaut()` deleted; `suivi()`'s `aujourdhui` is now
  required (`:459`); `suiviReception()` takes a required `aujourdhui` (`:921`) and puts it in
  its context instead of the host clock.
- Callers updated: `src/hooks/transverse.ts:122` (`await dateDuJour()`) and `:321`,
  `supabase/functions/parcours/index.ts:115` and `:199`, `tests/parcours.test.ts` (three
  `suiviReception` calls).
- `supabase/functions/parcours/index.ts:90-93`: the Edge Function's
  `?? new Date().toISOString()` fallback is gone; without the app date it now answers 500
  `Date du jour introuvable` instead of computing against the host's day.
- Server side twin: the thirteen K RPCs above.

Verified: `tsc` clean, `tests/parcours.test.ts` green, Edge Function called as all six roles
after `edge:sync` (200 for the five U viewers on both request shapes, 403 for Jay).

### NEW-7, the "Colis à traiter" gate

`src/screens/transverse/Parcours.tsx:82-86`: `peutModifier('F') || peutVoir('R')` became
`entreeParLesColis || peutVoir('R')`. Checked against the mockup, line 2584:
`lum||S.role==='Lukasz'` with `lum = LUMECAV or Admin`. Against the seeded matrix the new
expression is LUMECAV, Lukasz and Admin, exactly; Karol no longer gets the block.

### NEW-9, the Edge Function gate on screen U

- `0707:2097-2115` adds `public.peut_voir_ecran(p_ecran text)`, security invoker, returning
  `app.peut_voir(p_ecran)`. Executable by `authenticated` and `service_role` only.
- `supabase/functions/parcours/index.ts:84-87` calls it with the caller's own JWT
  (`clientUtilisateur.rpc`) instead of `role === 'Admin' || niveau !== 'rien'`. No role
  literal remains in a permission check there; `LE_MAGASIN` / `LE_REDACTEUR` (view scoping,
  already ruled defensible by wave 4) are unchanged.

Verified over PostgREST: `peut_voir_ecran('U')` returns true for Lukasz, Karol, LUMECAV,
Gauthier, Admin and false for Jay; the Edge Function answers 403 for Jay only.

### NEW-10, PUBLIC EXECUTE on every RPC

`0707:2118-2183` (section 4): a `pg_proc` driven sweep over `public` revokes EXECUTE from
PUBLIC and anon on every function anon could execute and grants it to `authenticated` and
`service_role`. It only visits what anon could call, so it never widens anything: the `_impl`
functions and internal helpers that were postgres/service_role only stay that way.
Extension-owned functions are skipped. A `do $verif$` block fails the migration if any
function in `public` is still anon-executable. No genuine anon caller exists (sign-in is
GoTrue; the Edge Function's date lookup uses the service role, which keeps its grant).

Verified: after apply, 0 of 116 `public` functions are anon-executable, 97 are
authenticated-executable, and the 19 that are not are exactly the pre-existing restricted
set (`*_impl`, `reception_*` helpers, `verifier_cloture`). Anon over PostgREST gets
`42501 permission denied` on `aujourd_hui`, `retour`, `c_annuler`, `h_valider_controle`,
`k_termine`, `m_scan_local`, `q_tache_fait`, `s_acces`, `peut_voir_ecran`. Signed-in users
still reach the guard bodies (Karol on `k_termine`: `Ligne introuvable`). The Edge Function
still works (its `aujourd_hui` call is service role, its `peut_voir_ecran` call is the user).

### K nav badge

- `src/domain/prix.ts:100`: `ArcFiche` gains `acteurs: readonly Role[]`, filled on all twelve
  arcs. On a forward arc it is the Parcours' `qui2` for the step the arc completes (`QF` in
  `parcours.ts`, plus Karol / Lukasz on the two price steps); on a backward arc it is the
  `qui` `correctionPour` returns. Documented as data, not a permission check.
- `src/domain/prix.ts:199`: `k_proposer_prix`'s guard now also requires `statut ===
  'Photos OK'` (same as the SQL above). Without it Karol would be counted on every sheet from
  `Caractéristiques remplies` on.
- `src/domain/prix.ts:247`: `aFaireFiches(fiches, role)` counts sheets where a legal forward
  arc's `acteurs` include the role, through `peutAgir` (which already carries the Admin rule
  inside the domain).
- `src/components/Nav.tsx:62,77`: `case 'K'` returns `aFaireFiches(...)` over
  `useFichesProduit(peutVoir('K'))`. No role-name branch.
- `src/hooks/produits.ts:203`: `useFichesProduit(actif = true)`, backward compatible with the
  existing `FichesProduit.tsx` call.

Verified (pure domain tests only): `tests/prix.test.ts:173` transcribes the mockup's
`aFaire('K')` with its role branches and asserts equality for all six roles on every reachable
state, one by one and in total, plus "no reachable state enables two forward arcs" and "the
reachable list covers every status and price state". `tests/parcours.test.ts:730` holds the
new actor lists equal to the Parcours' own `qui2` and `correctionPour` `qui`, which live in
`parcours.ts` and cannot import `prix.ts` (Deno). **Proved red first**: with the old
`k_proposer_prix` guard and `acteurs: ['Gauthier', 'Lukasz']` on `k_nom_valide`, four tests
failed (the guard test, the Karol and Lukasz parity tests, the two-arcs test); restored, 42/42
and 44/44 pass.

### R8-2, Gauthier crash on the fiche embed

`src/hooks/produits.ts:63-231`: the three-level embed
`ligne:ligne_id(... commande:cmd_id(...))` is gone. `completer()` reads `fiche_produit`, then
`ligne_lisible` by id, then `nom_propose` and `commande_lisible` (with `fournisseur(nom)`) in
parallel, all with `.returns<T>()`, and merges in JS. `aplatir()` takes the four rows and is
null-safe on every one: a missing line or a name or supplier the caller cannot read leaves the
field empty, it never drops the sheet or throws. `FicheProduit`'s shape is unchanged.

Verified: in a rolled back transaction with one temporary `fiche_produit` row, as Gauthier:
the base `ligne` read (what the old embed resolved against) returns 0 rows, `ligne_lisible`
returns the line with `prix_achat_g` redacted, `commande_lisible` returns the order with a
null supplier name (Gauthier lacks C and D), which the new code maps to `''`.

### p_aujourdhui

`0707:1060-2094` (section 2). The 21 public 0200 RPCs that take `p_aujourdhui` keep it, now
`default null`, and overwrite it with `app.aujourd_hui()` on the first line of the body, so a
caller can no longer stamp an arbitrary date and may omit the argument entirely. Not dropped,
because the callers are in lane-owned files (see below). `b1_creer_impl` untouched (only
`b1_creer` reaches it and it overwrites first). `src/domain/parcours.ts:1156`:
`correctionPour` no longer sends `p_aujourdhui`.

Verified: as Lukasz in a rolled back transaction, `d_creer_fournisseur(..., '1999-01-01')`
journals `2026-09-13` (the app date), and the same call without the argument works and
journals the same date. Re-apply is clean (`create or replace` may add a default).

## Call sites left for the orchestrator

`p_aujourdhui` is now accepted and ignored, so none of these is broken; they can simply stop
sending it (and `rpcDate()` / `dateDuJour()` there become unnecessary for these RPCs):

- `src/hooks/commandes.ts:42-43` `rpcDate()` itself, and its 20 callers at `:209` b1_creer,
  `:228` b2_fournisseur, `:239` c_corriger_fournisseur, `:247` b3_valider_lignes, `:254`
  c_corriger_lignes, `:302` c_cocher, `:310` c_verifie, `:317` c_corriger_verif, `:326`
  c_signaler, `:339` c_debloquer, `:347` c_annuler, `:356` c_payer, `:367`
  c_corriger_paiement, `:376` c_expedier, `:387` c_corriger_expedition, `:399` c_facture,
  `:408` c_date_facture_manuelle, `:417` c_avoir, `:432` c_ligne_corriger, `:448`
  d_creer_fournisseur, `:461` d_modifier_fournisseur (line numbers as of this lane's read;
  that file is being edited by another lane).
- `tests/inverses.test.ts` sends `p_aujourdhui: aujourdhui` (the app date) in 12 places;
  harmless, left as is.

Neither `src/hooks/reception.ts` nor `src/hooks/stock.ts` calls a 0200 RPC with the date.

## Tests added or changed (not run where they touch the DB)

- `tests/prix.test.ts`: `k_proposer_prix` guard test updated to the Photos OK requirement;
  new `aFaireFiches` block. Run: green.
- `tests/parcours.test.ts`: three `suiviReception` calls take `AUJOURDHUI`; the
  `c_corriger_fournisseur` expectation no longer carries `p_aujourdhui`; new actor parity
  test. Run: green.
- `tests/rls.test.ts:665-735`: NEW-10 block (anon gets 42501 on nine RPCs across the
  migration families; a signed-in user still reaches a guard) and a 0707 block
  (`peut_voir_ecran('U')` per role; five K RPCs' allow sets per role). **Not run**, per
  instructions. Every expectation was checked by hand over PostgREST with the same arguments.
  Red-first by reasoning: before 0707, `aujourd_hui` and every RPC carried
  `PUBLIC,anon` in their ACL (captured from `pg_proc` at the start of this lane), so anon
  would have received a 200 or a guard error, never 42501.

`npx tsc --noEmit`: no errors. `npx eslint` on every touched file: no issues. Em dash scan
on every touched file: none.

## Not done, or worth a decision

- **The 21 `app.role_in(...)` literals in the 0200 RPCs** (`b2_fournisseur`, `c_*`, `d_*`,
  e.g. `role_in('Lukasz')`) are the same shape of C2 exception as the 0401 ones. Not in this
  lane's brief, not touched. The same matrix mapping technique would apply.
- **`Btn qui={[...]}` in `src/screens/produits/FichesProduit.tsx`** (drift item 8) still hand
  writes role lists. They are the "who may click" lists (Gauthier and Lukasz on step 74, for
  instance), which differ from `transitionsFiche.acteurs` (whose turn it is: Gauthier), so
  they were not mechanically swapped. Deriving them would need a second list on the arcs.
- The supplier name on screen K is empty for Gauthier and Karol-without-C/D, because
  `fournisseur` RLS needs C or D. Pre-existing behaviour, now explicit and null-safe; same
  family as R8-1.
- `app.vitesse_vente` and `app.rupture_ref` (app schema) still take a `p_aujourdhui`; they
  are internal helpers fed by server code, not 0200 RPCs, and were left alone.
