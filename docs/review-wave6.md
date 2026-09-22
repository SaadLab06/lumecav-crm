# Wave 6 code review

**Verdict: FAIL.**

Reviewer lane. Nothing under `src/`, `supabase/` or `tests/` was modified by this pass. No
`supabase db reset`, `start` or `stop` was run, `vitest` was not run, and every database
query below was a SELECT or ran inside a transaction that was rolled back. The database is
still at the clean seeded baseline.

Fifteen of the sixteen wave 4 findings are genuinely closed and both SQL lanes did careful
work: the inverses are complete and now round trip under test, the counters are locked down,
the tracing is provably total, and `search_path` is uniform across all 159 functions. The
verdict is FAIL on one thing only, and it is large.

**Wave 5 closed finding 2 at the policy layer and did not move the client to the path that
replaces it.** `commande_select`, `ligne_select` and `avoir_select` are now
`app.peut_voir('A')`, which is the right rule, but eight screens LUMECAV owns still read
`commande` and `ligne` straight through PostgREST. Verified live as LUMECAV's own uid:
`commande` 0 rows, `ligne` 0 rows. Screens E, F, G, H, J, L, M and O, and the panels screen
U embeds on LUMECAV's own steps, now render empty or throw. The whole of phase B is
unreachable for the one role that performs it. This is the failure HANDOFF rule 6 names: a
partial fix with negative value. The green suite does not see it, because `tests/rls.test.ts`
asserts the new zero-row behaviour as the expectation and there is still no component test.

---

## The 16 wave 4 findings

| # | Finding | Status | Evidence |
|---|---|---|---|
| 1 | Global "Retour" button is a stub | **closed** | `src/components/TopBar.tsx:33-34` calls `useRetourEtat()` / `useRetour()`; `:39-45` derives `disabled`, `title` and label from the RPC alone; `:103-111` renders it. Nothing is guessed client side. |
| 2 | LUMECAV direct select on the redacted fields | **closed at the policy, broken at the client** | Live: all three SELECT policies read `app.peut_voir('A'::bpchar)`; as LUMECAV, `commande` 0, `ligne` 0, `avoir` 0. See NEW-1: the client was never moved off the direct read. |
| 3 | Redaction enforcement point never runs, fails silently | **closed** | `src/hooks/transverse.ts:230-252` `viaFonction()`: only `FunctionsFetchError` falls back, and never for a role `vueRestreinte()` covers. `:210-223` surfaces the function's own message. The 503 is fixed out of band by `npm run edge:sync`. |
| 4 | Undo after a correction wedges the order | **closed** | `0701_inverses_completes.sql`. `c_corriger_verif:48-50` restores `verifie_le` and `verifie_par`; `c_corriger_paiement:104-110` restores five order columns plus one `aussi` element per line plus `taches_rouvrir`; `c_corriger_expedition:145-148` restores `expedie_le` and `expedie_par`. Extended to `relier_corriger`, `k_corriger_fiche`, `h_corriger_controle`, `i_corriger`, `k_corriger_prix_valides`. `app.appliquer_patch` already supports `delete`, `insert`, `set`, `where`, `aussi`, `taches_fermer` and `taches_rouvrir`, and `app.patch_table_permise` already lists `box_produit` and `box_composition`, so none of the new patch shapes is a silent no-op. |
| 5 | `reception_seq` has RLS off, anon holds full DML | **closed** | Live: zero tables in `public` or `app` read false for `relrowsecurity` or `relforcerowsecurity`. Live: zero rows in `information_schema.role_table_grants` for `reception_seq` or `_compteur` against `anon`, `authenticated` or `PUBLIC`. `0703` also revokes `reception_next_id`, `reception_jl` and `reception_action_log` from the PostgREST surface. |
| 6 | `action_log` coverage uneven, Retour hits the wrong action | **closed** | Live, the review's own query: zero mutating public functions reachable by `authenticated` that never touch `action_log` or `app.tracer`. Live: zero `%_impl` functions reachable by `authenticated`. |
| 7 | Three clocks, nine days apart | **closed in practice, one residue** | `src/hooks/horloge.ts` is the single owner; `src/hooks/commandes.ts:41-43` `rpcDate()` fills `p_aujourdhui` from `dateDuJour()` at all 21 call sites; `supabase/functions/parcours/index.ts:88-89` reads `aujourd_hui()`. `DATE_DEMO` has zero importers. Residue in NEW-5. |
| 8 | Screen U never refreshes after an action on screen U | **partial** | `src/hooks/transverse.ts:65-71` `invaliderParcours()` exists and is called from `commandes.ts:183`, `reception.ts:68` and five sites in `produits.ts`. Task keys are unified, so one `['taches']` invalidation feeds both Q and the nav badge. The entire stock slice was left out: see NEW-2. |
| 9 | `verifier_cloture` writes as security definer with no assertion | **closed, with a side effect** | Live body: `if not (app.peut_modifier('G') or app.peut_modifier('H')) then raise exception ... using errcode = '42501'`. Matrix check: G and H are held by Lukasz, Karol, LUMECAV and Admin; Gauthier and Jay hold neither, which is the set the review wanted shut out. See NEW-4 for what the wrapper did to the four internal callers. |
| 10 | `search_path` convention diverges in one slice | **closed** | Live: 158 functions at `search_path=public, pg_catalog` and one (`app.aujourd_hui`) at `app, pg_catalog`. No third value, no unpinned function. |
| 11 | Four idioms for action logging, three for cache invalidation | **partial, arguably worse** | Client invalidation is now unified except the stock slice (NEW-2). On the SQL side `0702` adds a fifth idiom, the `_impl` wrapper with a raw `insert into public.action_log`, alongside `app.tracer`, `reception_action_log` and the raw inserts of `0401` / `0501`. Defensible as the least risky way to append a row, but it is one more shape, not one fewer. |
| 12 | `Btn` drops the disabled reason, has an enabled window | **closed** | `src/components/Btn.tsx:62-63`: a button with a `qui` list starts disabled and is released only once the role resolves. The `qui` over `actif` precedence is kept deliberately and documented at `:14-16` as `B(o)`'s own `if / else if`. |
| 13 | `attenteDe` exists three times | **closed** | `src/components/attente.ts:13` is now a re-export from `@/domain/parcours`. The bare re-export at the old `transverse.ts:265` is gone. |
| 14 | Both step-113 alert triggers are unreachable | **closed** | `src/hooks/stock.ts:445-450` calls `alertesFinVariete(...)` per reference; `src/screens/stock/Stock.tsx:173-176` renders the pill. The server half the client lane asked about **does exist**: `0501_rpc_stock.sql:964-1000` fires both triggers with their journal row, two `recommander` tasks and the `#stock` notification at col 113. |
| 15 | LU-20 has a panel and no screen | **closed** | `ReceptionCommande.tsx:250` (G), `ControleQualite.tsx:617` (H), `FichesProduit.tsx:432` (K). |
| 16 | `npm run verify` is not the gate PLAN section 7 describes | **closed** | `package.json`: `verify` is `typecheck && test && lint && vite build`. |

### The twelve predicate-drift items

Spot checked, not re-derived in full. Live divergences 1 to 6 are closed: `litigeTranche` and
`peutCorrigerLitige` and `controlable` are exported from `src/domain/parcours.ts` and shared
by the screen and by `dispoDe`; `CommandesAttendues.tsx` calls `enRetard` from
`commandes/regles.ts`; `Mouvements.tsx` imports `signeMouvement`. Items 7, 9 and 11 are
closed (`peutMettreEnLigne` is called whole, the shadowing `colisAttendu` is gone,
`factureAttendue` is extracted and called from all three sites). Item 8, the hardcoded
backward direction in `transitionsFiche`, is **still open**, and is the same missing actor
list that leaves K's nav badge at 0. Items 10 and 12 were not re-checked.

---

## New findings

### NEW-1. LUMECAV lost the reads that every phase B screen still performs directly
**Severity: spec-breaking. Introduced by wave 5.**

`supabase/migrations/0703_rls_compteurs_et_redaction.sql:84-97` replaces the three SELECT
policies with `app.peut_voir('A')`. That is the correct rule and matches PLAN 1.6. What did
not happen is the other half of PLAN 1.6: routing LUMECAV's screens through the
security definer path.

Proven live, in a rolled back transaction, as LUMECAV's own uid:

    app.role() = LUMECAV, peut_voir('A') = f, peut_voir('C') = t, peut_modifier('H') = t
    commande 0   ligne 0   fiche_produit 0   sachet 99   nom_propose 3

LUMECAV holds `modifier` on E, F, G, H, J, L, M, O and U. Every one of those screens reads
`commande` or `ligne` with a plain PostgREST select:

- `src/hooks/reception.ts:99,106` screen E, `useCommandesAttendues`. Returns an empty list.
  The "Commandes attendues" screen is permanently empty.
- `src/hooks/reception.ts:133,138` `useCommandesPourFournisseur`, the Relier flow. Returns
  empty, so LUMECAV can never attach a parcel to an order. Phase B cannot start.
- `src/hooks/reception.ts:222` screen G, `useReceptionDeCommande`:
  `supabase.from('commande').select('*').eq('id', reception.cmd_id).single()`. Zero rows
  under `.single()` is PGRST116, and `:225` does `if (eC) throw eC`. The screen errors, it
  does not degrade.
- `src/hooks/reception.ts:268,272` screen H, `useLigneControle`. Same `.single()` throw, on
  `ligne` and then on `commande`.
- `src/hooks/reception.ts:311,316` `useLignesAControler`, H's index. Empty.
- `src/hooks/reception.ts:340,347` screen I, `:382,392` screen J. Empty.
- `src/hooks/stock.ts:215` `useLignesStock` and `:476` `useLigneBatch`, screens L and M.
  Empty, so the stock table loses batch, categorie and grammage for every reference.
- `src/hooks/commandes.ts:109-111` `useCommandeDetail`, which `EcranEtape` embeds through
  `FicheCommande`.

Screen U compounds it. `EcranEtape.tsx:104-156` embeds a whole screen on the step kinds that
survive redaction for LUMECAV, which are exactly LUMECAV's own steps: `relier` embeds
`CommandesAttendues`, `presence` / `analyse` / `video` / `ech` embed `ReceptionCommande`,
`controle` embeds `ControleQualite`, `etiquettes` embeds `Etiquettes`. All four read the
tables above.

**What it should be.** Either the reception and stock hooks gain a security definer RPC or an
Edge Function route for the rows they need, the way `useParcours` already does, or the policy
change is held back until that route exists. Holding it back alone reopens finding 2, so the
first is the real answer. Until one of them lands, `0703`'s three `drop policy` and
`create policy` pairs should not ship. The same cut also blocks LUMECAV's direct `.update()`
on `ligne`, which the SQL lane did flag; the reads are the larger half and were not flagged.

**Why nothing caught it.** `tests/rls.test.ts` asserts LUMECAV reads zero rows on those three
tables, so the regression is written into the suite as the expected outcome. There is still
no component test and no test that signs in as LUMECAV and walks a parcel.

### NEW-2. The stock slice never invalidates the Retour button or the task counts
**Severity: correctness. Introduced by wave 5, an incomplete finding 8 fix.**

`src/hooks/stock.ts:614-619` is the slice's only invalidator and it invalidates the prefix
`['stock']` and nothing else. Eighteen mutations use it (`:636` through `:869`) and none of
them calls `invaliderParcours`, so `CLE_RETOUR` and `CLE_TACHES` are never invalidated by a
stock write.

Two live consequences:

1. **The Retour button goes stale and stays stale.** `useRetourEtat` sets `staleTime: 0` but
   `refetchOnWindowFocus` is off globally and `TopBar` never unmounts, so the query only
   refetches when something invalidates it. Press "Ajouter un Box produit" on screen P
   (`p_creer_box`, which `0702:261-275` gave a real inverse precisely because it is the
   review's own worked example) and the top bar still reads "Rien à annuler", disabled. The
   one action wave 5 made undoable is the one the button will not offer.
2. **Mon poste and the nav badges go stale.** `0501_rpc_stock.sql` carries eleven
   `insert into public.tache` statements and two closures (`:358`, `:1070`). None of them
   refreshes `['taches']`.

**What it should be.** `useInvalidateStock` should also call `invaliderParcours(client)`,
exactly as `reception.ts:68` does. The Parcours keys are harmless extra work, since no step
kind derives from `sachet` or `mouvement`; `CLE_RETOUR` and `CLE_TACHES` are the two that
matter.

### NEW-3. `verifier_cloture` closes an order before every line has been controlled
**Severity: spec-breaking. Pre-existing, surfaced by wave 5's own tests, still open.**

`supabase/migrations/0300_rpc_reception.sql:1616-1623` gates the closure on
`select bool_and(l.pret_a_produire in ('Prêt à produire', 'Retour fournisseur', 'Pas reçu') and ...) into v_ok from ligne l where l.cmd_id = p_cmd_id;`

`bool_and` skips NULL inputs. A line whose `pret_a_produire` is still null, meaning nobody
has controlled it, makes the whole conjunct NULL and contributes nothing instead of blocking.
An order with three lines closes as soon as the first one is validated, and every later
action on it then refuses with "Commande clôturée".

Its twin does not agree. `src/domain/verdict.ts:263` uses `lignes.every(...)` with strict
`===` comparisons, so an uncontrolled line returns false. PLAN 4.2's "same code" property is
broken on exactly the predicate that ends an order.

The SQL lane reproduced this while writing `tests/inverses.test.ts`, routed around it with
the step 79 gate rather than fixing it, and flagged it for the next wave. It is repeated here
because it is live, spec-breaking, and now has a test file built to avoid it.

**What it should be.** `coalesce(bool_and(...), false)` plus
`and count(*) filter (where l.pret_a_produire is null) = 0`, in the SQL only:
`src/domain/verdict.ts` is already right.

### NEW-4. The `verifier_cloture` wrapper silently re-pointed four internal callers
**Severity: correctness. Introduced by wave 5.**

`0702:107` renames the original to `verifier_cloture_impl` and `:110` creates a new wrapper
under the old name. The four `perform verifier_cloture(v_c.id)` calls inside `0300` (at
`:889` in `h_valider_controle`, `:990` in `h_proposer_nom`, `:1137` in `i_trancher` and
`:1583` in `ech_evaluer`) resolve by name at runtime, so they now run the wrapper, not the
impl. Two effects neither wave 5 report mentions:

1. **The G and H assertion became a hidden second gate on those four RPCs.** It happens to
   hold today: `i_trancher` guards on `peut_modifier('I')` (Lukasz, Admin) and `ech_evaluer`
   on `peut_modifier('G')`, and both sets sit inside the G-and-H set. But the matrix is
   runtime editable by design. Grant somebody `I` without `G` or `H` on screen S and
   `i_trancher` will perform its whole ruling and then abort with
   `42501 Réservé à la réception de commande`, rolling the ruling back.
2. **An extra `externe` row lands on top of the caller's own row.** When
   `h_valider_controle` triggers the closure, `reception_action_log` writes the control row
   and then the wrapper writes `la commande est clôturée automatiquement`. `retour()` reads
   the newest row, so pressing Retour after validating the control that closed the order
   refuses instead of undoing the control. Arguably the right outcome, but it is a behaviour
   change nobody stated, and the control row underneath is now permanently buried: it can
   never become newest again, because the `externe` row above it can never be annulled.

**What it should be.** The four internal call sites should call
`public.verifier_cloture_impl(...)` directly. They are security definer owned by `postgres`,
so the revoke does not block them, and the impl is the pre-wrapper behaviour they were
written against.

### NEW-5. A fourth clock survives, reading the host wall clock
**Severity: quality, latent correctness.**

`src/domain/parcours.ts:411` defines
`function aujourdhuiParDefaut(): string { return new Date().toISOString().slice(0, 10); }`.
Two live wirings:

- `:462` `aujourdhui: string = aujourdhuiParDefaut()` is `suivi()`'s default parameter. All
  five call sites pass a date today, so it is dormant, but it is the exact shape finding 7
  was about and a sixth call site would reopen it with no test failing.
- `:1002` `suiviReception()` builds its context with `aujourdhui: aujourdhuiParDefaut()`
  unconditionally. That context feeds `correctionPour`, which at `:1155` builds
  `{ p_cmd_id: c.id, p_aujourdhui: ctx.aujourdhui }`, and `useCorriger`
  (`transverse.ts:640`) sends those args verbatim through plain `appeler`, not `rpcDate`. It
  is unreachable today only because a standalone parcel carries a placeholder order whose
  every status guard reads false. Nothing enforces that.

**What it should be.** `suiviReception` should take `aujourdhui` as a required argument the
way `suivi` does, `suivi`'s default should be removed, and `aujourdhuiParDefaut` deleted.

### NEW-6. Wave 5 reintroduced role literals in guards, in a new migration
**Severity: quality, decision C2.**

`0701_inverses_completes.sql:341` and `:440` carry
`app.role() <> 'Admin' and app.role() not in ('Gauthier', 'Karol', 'Lukasz')` and
`app.role() <> 'Admin' and app.role() <> 'Lukasz'` into `k_corriger_fiche` and
`k_corriger_prix_valides`. The migration's own header at `:22` says "no role literal in a
permission check; every guard below is carried over verbatim", so this was a conscious
carry-over, but `create or replace` re-authors the function and the literal now lives in a
wave 5 file. `0200:111` already ships `app.role_in(variadic role_app[])`, which the same
migration uses at `:37`, `:69` and `:126`.

The eleven originals in `0401_rpc_produits.sql:64,174,256,339,476,558,643,704,795,859,932`
are pre-existing and were missed by wave 4's guard audit, which reported `verifier_cloture`
as the only server side exception. See the invariant section.

### NEW-7. The "Colis à traiter" gate over-matches the mockup
**Severity: quality.**

`src/screens/transverse/Parcours.tsx:84` gates the block on
`d && d.colis.length && (peutModifier('F') || peutVoir('R'))`. The comment two lines above
states the mockup's own condition, `lum || S.role==='Lukasz'`, which is LUMECAV and Lukasz.
Against the seeded matrix the expression resolves to Lukasz, Karol, LUMECAV and Admin, so
Karol gains a block the mockup does not give him. This is narrower than what was there before
(unconditional), so it is an improvement, but it is not the mockup's set and it is a new
expression, so it should be stated rather than assumed. `entreeParLesColis || peutVoir('R')`
would be exact, reusing the derivation `acces.ts:90` already provides.

### NEW-8. The new fin-de-variété lot selection diverges from its SQL twin
**Severity: quality.**

`src/hooks/stock.ts:399-401` picks the reference's last line by `etiquettes_imprimees`
descending; `0501_rpc_stock.sql:958-961` picks it by `created_at desc`. Same intent, two
orderings, nothing compares them. `:409` also reads
`s.batch === (dernierLigne?.batch ?? null)`, which counts bags with a null `batch` toward
`poidsLotG` when the reference has no line at all, where the SQL's
`coalesce(p_batch, (select ...))` yields null and matches nothing.

**What it should be.** One ordering, stated once, ideally the SQL's since it owns the
authoritative trigger.

### NEW-9. The Edge Function gates screen U on a role literal
**Severity: quality, decision C2.**

`supabase/functions/parcours/index.ts:85` reads
`const voitU = role === 'Admin' || (acces?.niveau ?? 'rien') !== 'rien';`. That is a
permission check with a role literal, outside `src/lib/acces.ts`, `src/lib/session.ts` and
the documented C1 exception. It is the server side twin of `estAdmin`, so it is defensible,
but `supabase/functions/` is outside ESLint's reach and the gate wave 4 relies on does not
see it. `:58-59` and `:217-218` carry `LE_MAGASIN` and `LE_REDACTEUR`, which wave 4 already
ruled defensible as view scoping.

### NEW-10. Every RPC keeps the default `PUBLIC EXECUTE` grant
**Severity: quality, defence in depth. Pre-existing.**

88 mutating public functions are executable by `anon`, because the migrations issue
`grant execute ... to authenticated` without a matching `revoke ... from public`. I checked
for an actual hole and found none: zero anon-reachable writers whose body does not consult
`app.role()`, `peut_voir`, `peut_modifier` or `role_in`, and the two most privileged,
`jour_suivant_impl` and `vente_webhook_impl`, both assert (`Connexion requise`, and
`v_role <> 'service_role' and not app.peut_modifier('L')`). So this is one layer thin rather
than open. `0703:46-51` already applied the right treatment to the three `0300` helpers; the
same sweep over the RPC surface would make the grant list the statement of intent rather than
the guard bodies.

---

## Invariant greps

**Em dash.** Clean. Recursive search for the character over `*.ts`, `*.tsx`, `*.sql`, `*.md`,
`*.json`, `*.html`, `*.js` and `*.css`, excluding `node_modules/`, `dist/` and
`docs/reference/`: no match.

**Role literal in a permission check.** Not clean, and the stated invariant is narrower than
what the codebase does.

In `src/`, as wave 4 defined it, clean: the only `=== '<role>'` comparisons are
`src/lib/session.ts:109` (`estAdmin`), comments quoting the mockup in `Parcours.tsx:67,82,263`
and `Commandes.tsx:32`, `acces.ts:48`, `Mouvements.tsx:15` and `Acces.tsx:70`, plus the one
pre-existing data filter the client lane already flagged at `Mouvements.tsx:223`
(`m.qui === 'Jay'`, which classifies a stored row's author rather than gating the caller).

Three things the invariant as written does not cover:

1. **`Btn`'s `qui` prop is a permission check and is a role literal, at roughly 120 call
   sites.** `Btn.tsx:64` disables on `!qui.includes(role) && !estAdmin(role)`. This is a 1:1
   port of the mockup's `B({qui:[...]})` and wave 4 did not treat it as a violation, so it is
   noted, not reported. The verifier's drift item 8, `qui={['Gauthier','Lukasz']}` hand
   written at eight sites in `FichesProduit.tsx`, is the sharp end of it and is still open.
2. **`supabase/migrations/0401_rpc_produits.sql` carries eleven role literals in RPC guards**
   at lines 64, 174, 256, 339, 476, 558, 643, 704, 795, 859 and 932, all of the shape
   `app.role() <> 'Admin' and app.role() not in (...)`. Wave 4's guard audit missed these and
   reported `o_choisir` and `o_proposer` as the only server side exception. Wave 5's SQL lane
   found them and flagged rather than fixed them, which was the right call for a fix wave;
   they are now the largest C2 exception in the repo. Two are re-authored in `0701` (NEW-6).
3. **`0009_rls.sql:422,435,439,440,451,461` and `0002_identity.sql:79,93`** carry role
   literals in RLS policies (`journal`, `notification`, `acces`, `action_log`) and in
   `app.est_admin`. Pre-existing, described approvingly by wave 4's own RLS section, and
   arguably structural rather than configurable. Listed so the grep result is complete.

The documented C1 exception is confirmed in place and correctly commented:
`0300_rpc_reception.sql:1456` (`o_choisir`) and `:1486` (`o_proposer`), both
`if app.role() not in ('LUMECAV', 'Admin')`, each with the PLAN reference above it.

**Other invariants re-checked live.** Every table in `public` and `app` has RLS enabled and
forced, with no exception. All 159 functions in `public` and `app` pin `search_path`, 158 to
`public, pg_catalog` and `app.aujourd_hui` to `app, pg_catalog`. Zero mutating RPCs reachable
by `authenticated` are untraced. Zero `%_impl` functions are reachable by `authenticated`.

---

## Recommendation

**REQUEST CHANGES.**

In this order:

1. **NEW-1.** Decide whether to route LUMECAV's reception and stock reads through security
   definer RPCs or to hold `0703`'s three policy statements back until that route exists.
   Nothing else on this list matters while phase B is dead for LUMECAV. Add one test that
   signs in as LUMECAV and reads what screens E, G and H need, so the next pass cannot encode
   a regression as an expectation again.
2. **NEW-3**, one line in `0300` and nothing in the domain twin, which is already correct.
3. **NEW-4**, three words per call site: point the four internal callers at
   `verifier_cloture_impl`.
4. **NEW-2**, one line in `src/hooks/stock.ts:614-619`.
5. **NEW-5** and **NEW-7**, small and local.
6. **NEW-6**, **NEW-9**, **NEW-10** and the `0401` guard sweep as one C2 pass, together with
   the actor list on `transitionsFiche` that drift item 8 and the K nav badge both wait on.

### Positive observations

Worth stating, because most of wave 5 is good work.

- The inverse system is complete and round tripped by test rather than by inspection, and the
  SQL lane went past its brief to five more correction RPCs and to the task layer, which is
  the half that would have been missed.
- `app.appliquer_patch` turned out to already support every shape the new patches use, and
  `app.patch_table_permise` already whitelists `box_produit` and `box_composition`, so none
  of the new inverses is a silent no-op. That was checked, not assumed.
- Finding 6 is now provable by query instead of by reading, which is a better artefact than
  the fix itself.
- `search_path` is uniform across all 159 functions with no exception to remember, done by an
  `alter function` sweep rather than by retyping 38 bodies.
- The `0702` wrapper pattern was the correct instinct for a fix wave. The one place it bites,
  NEW-4, is a name resolution detail rather than a flaw in the approach.
- `tests/rls.test.ts` and `tests/inverses.test.ts` are the right two files, and the
  cleanup in `inverses.test.ts`'s `afterAll` is the reason the baseline survived.
- On the client, `viaFonction`'s two-axis narrowing is a better answer than the brief asked
  for: refusing to fall back for a restricted role even on a genuine transport failure is the
  property that makes the leak impossible rather than merely unlikely.
- Carrying `litige` through the redaction instead of widening the panel's test to `bloque`
  was the harder and the right fix.
