# Wave 4 code review

Reviewer lane. Nothing in src/, supabase/ or tests/ was modified. Every database write
issued during this review ran inside a transaction that was rolled back; no `supabase db
reset`, `start` or `stop` was run. The database is still at the clean seeded baseline
(CMD-2026-009 to 013, 013 at Expédié, 0 receptions, 99 sachets, 126 acces rows).

Gate: `tsc --noEmit`, `eslint .`, `vitest run` (212/212) and `vite build` all pass. No em
dash outside docs/reference/. No float or money column, no stored stock quantity, journal
carries a select policy and nothing else so it is genuinely append-only, and src/domain/**
imports only siblings. Those five non-negotiables hold.

The green gate is the finding, not the reassurance: all five test files import only
src/domain/** and src/screens/*/regles.ts. There is no SQL test, no RLS test and no
component test, and every defect below lives in one of those three untested layers.

The coordinator's six independently confirmed behaviours are not re-derived here. I agree
with all six and found nothing contradicting them.

Coverage caveat: the parallel SQL sub-audit over 0300_rpc_reception.sql,
0401_rpc_produits.sql and 0501_rpc_stock.sql never reported back. The SQL material below is
my own. 0200 and 0601 were read in full; the other three received targeted spot checks
(n_sav, o_choisir, app.notifier, verifier_cloture, the correction guards) rather than a
systematic guard, lock and version pass over their ~72 functions. That pass is still
outstanding and worth reassigning.

---

## Breaks the spec

### 1. The global "Retour" button is a stub  [CONFIRMED]
`src/components/TopBar.tsx:39-44` - the handler toasts a "wired in wave 3" message and calls
nothing, while useRetour and useRetourEtat at `src/hooks/transverse.ts:468,476` have zero
importers anywhere in src/.
Failure: any user on any screen presses Retour; a toast appears, no action is undone, and
the button never disables or states a reason, so the whole server-side undo system you
confirmed is correct is unreachable from the UI.

### 2. LUMECAV has a direct select on the fields the restricted view must hide  [CONFIRMED]
`supabase/migrations/0009_rls.sql` (commande_select, ligne_select, avoir_select) - the
policies are peut_voir('A') or peut_voir('C'), and peut_voir('C'), and the seed grants
LUMECAV voir on screen C, contradicting PLAN 1.6 ("no direct select at all").
Failure: a PostgREST select run as LUMECAV's uid returns all five orders with montant,
iban_lu, preuve_virement, devis_fichier and facture_fichier, plus prix_achat_g on all seven
lines. Gauthier is correctly denied (rien on A and C) and fiche_produit is correctly denied
to LUMECAV (peut_voir('K')), so the gap is exactly these three tables.

### 3. The redaction enforcement point never runs, and its failure is silent  [CONFIRMED]
`src/hooks/transverse.ts:171-178` - useParcours wraps the Edge Function call in a try/catch
that swallows any error including a 403 and falls back to parcoursLocal, which selects
commande, ligne and journal in the browser and applies redige() client side; same pattern
for the list at `:209-246`.
Failure: only supabase_db_Lumecav is running, so the function endpoint returns HTTP 000 and
the fallback is the only path that has ever executed; combined with finding 2 the shipped
behaviour is fetch every field to the browser then decline to render some of them, which is
the markup-hiding the brief forbids. redige() is correct code in the wrong place.

### 4. Undo after a correction wedges the order  [CONFIRMED]
`supabase/migrations/0200_rpc_commandes.sql:942, 1015, 706` - c_corriger_paiement,
c_corriger_expedition and c_corriger_verif null three to seven columns each but record a
single-key inverse restoring only the status. (c_corriger_fournisseur at :500 and
c_corriger_lignes at :615 are correct: one column in, one column out.)
Failure: correct an expedition then press Retour. The row becomes statut Expédié with
expedie_le null, so in `src/domain/parcours.ts:500-512` the step is neither fait nor sautee,
dispoDe returns false for expedition unconditionally, and c_expedier refuses because the
status is already Expédié. Dead end with no in-app exit. The paiement case is worse: statut
Payé with date_paiement null kills colis_attente, facture and the Payée step at once, so
nothing on the order is yellow. The verif case produces a yellow paiement dot over an
"À venir" panel, because dispoDe wants statut Vérifié and prerequisU wants verifie_le.

### 5. reception_seq has RLS disabled and anon holds full DML on it  [CONFIRMED]
`supabase/migrations/0300_rpc_reception.sql:20` - the table is created without `enable row
level security`, so Supabase default privileges leave anon, authenticated and service_role
with INSERT, UPDATE, DELETE and TRUNCATE. It is the only table in public reading false and
false in pg_class; public._compteur is correctly enabled and forced.
Failure: proven by executing an anon INSERT inside a rolled-back transaction. An
unauthenticated holder of the public anon key can set or truncate the counter that
reception_next_id() reads at `:25-37`, poisoning or colliding the next reception id.

### 6. action_log coverage is uneven, so Retour undoes the wrong action  [CONFIRMED]
`supabase/migrations/0501_rpc_stock.sql` traces 5 of its 18 public RPCs and
`0601_rpc_transverse.sql` traces 0 of 4, while retour() at `0601:485-489` takes the newest
un-annulled row for the user regardless of scope.
Failure: pay an order (traced), walk to screen P and add a Box produit (p_creer_box,
untraced), press Retour intending to undo the box; retour() finds the payment row, passes
its version check and rolls the order back from Payé to Vérifié with no warning. This
becomes live the moment finding 1 is fixed.

### 7. The app runs three clocks, nine days apart today  [CONFIRMED]
`src/domain/constants.ts:211` (DATE_DEMO, frozen at 2026-09-13),
`supabase/migrations/0010_horloge.sql` (app.aujourd_hui(), advanceable by jour_suivant()
which `src/hooks/stock.ts:70` exposes as a button), and new Date() at
`src/screens/reception/CommandesAttendues.tsx:76` and
`src/screens/produits/FichesProduit.tsx:98,176`.
Failure: `src/hooks/commandes.ts:37` re-exports the frozen constant as aujourdhui and passes
it as p_aujourdhui into every 0200 RPC, and `src/hooks/transverse.ts:126,321` feeds it to
suivi() for screens U and T, while 0300, 0401 and 0501 all stamp from the database
singleton. Press "jour suivant" once: stock forecasts move to 2026-09-14 while the top bar
(TopBar.tsx:78), every commandes write and screens U and T stay on 2026-09-13. Separately,
p_aujourdhui being a client parameter at all means an arbitrary date reaches journal.quand,
commande.date_paiement and commande.livraison_attendue unchecked, even though the database
already owns the answer.

### 8. Screen U never refreshes after an action taken on screen U  [CONFIRMED]
`src/lib/queryClient.ts` sets a 30 second staleTime with refetchOnWindowFocus off, and
CLE_PARCOURS(id) is invalidated by nobody except the two blanket invalidateQueries() calls
in transverse.ts and `stock.ts:72`; the wave-2 hooks invalidate only their own keys
(`commandes.ts:162-163`, `produits.ts:189-301`, `reception.ts:59-63`).
Failure: open a Parcours, press a commit button in the screen EcranEtape embeds; the
embedded panel updates while the step bar above it keeps its old dot colour, title line,
right-arrow state and "Corriger cette étape" button until you navigate away. The mockup
re-renders everything on every action, so this is visible at the acceptance bar. Same class:
`reception.ts:62` invalidates the taches-ouvertes key, which is the Nav badge at
`Nav.tsx:53`, while screen Q reads the taches key at `transverse.ts:356`, so a reception
mutation refreshes the badge and not Mon poste, and a commandes or produits mutation
refreshes neither.

### 9. verifier_cloture writes as security definer with no permission assertion  [CONFIRMED]
`supabase/migrations/0300_rpc_reception.sql:1596`, granted to authenticated at `:1668` - it
is the only writing security definer function I found with no app.peut_modifier or
app.role_in check.
Failure: any signed-in role, Gauthier and Jay included, can call it on any order id. Impact
is bounded because every internal gate must still pass, so the outcome is only the automatic
closure that would have happened anyway and the journal row is correctly attributed to
Automatique, but the assertion is missing where its siblings all have one.

---

## Inconsistent but harmless

### 10. search_path convention diverges in one slice  [CONFIRMED]
`supabase/migrations/0300_rpc_reception.sql` - all 38 functions set search_path to public
alone while the other four slices set public plus pg_catalog. Safe today because Postgres
searches pg_catalog first regardless, but it is the pattern that makes schema shadowing
possible if anyone reorders it.

### 11. Four idioms for action logging, three for cache invalidation  [CONFIRMED]
app.tracer() helper in 0200, its own reception_action_log() helper in 0300, raw inserts in
0401 and 0501, nothing in 0601; blanket invalidateQueries(), named-key lists, and the
taches-ouvertes versus taches key mismatch on the client. Findings 6 and 8 are the
functional halves of this.

### 12. Btn drops the disabled reason and has an enabled window  [CONFIRMED]
`src/components/Btn.tsx:52-58` - when both qui and actif false are supplied the qui branch
wins and raison is silently discarded, and while the session query is pending role is
undefined so the qui check is skipped entirely and the button is briefly enabled.

### 13. attenteDe exists three times  [CONFIRMED]
`src/domain/parcours.ts:1031` is the owner; `src/components/attente.ts:12` is a
byte-identical copy carrying its own TODO to become a re-export; `src/hooks/transverse.ts:265`
is a bare re-export with zero call sites. Screen U reads the precomputed x.attenteDe off
EtapeRedigee, so neither the copy nor the AttenteDe component has a consumer.

### 14. Both step-113 alert triggers are unreachable  [CONFIRMED]
`src/hooks/stock.ts:7` imports alertesFinVariete and `:592` bare-re-exports it; it is never
called. The 10 percent and 2-sachet triggers at `src/domain/stock.ts:243-258` are tested and
never fire client side.

### 15. LU-20 has a panel and no screen  [CONFIRMED]
`src/components/EnAttenteDeLukasz.tsx:47` defines it and PLAN section 9 places it on G, H
and K; it renders nowhere. LU-06, LU-13, LU-17, LU-18 and LU-19 are all placed.

### 16. npm run verify is not the gate PLAN section 7 describes  [CONFIRMED]
`package.json` - it runs typecheck, test and lint, and omits `vite build`.

---

## RPC guard and RLS audit

What I could confirm directly, since the sub-audit did not return.

**Guards.** Of 97 public functions across the five RPC migrations, verifier_cloture
(finding 9) is the only writer I found without a permission assertion. The two decisions
most at risk are both honoured: n_sav at `0501:744` asserts app.peut_modifier('N') and never
a role name, which is decision C2, and o_choisir in 0300 asserts the role is LUMECAV or
Admin with a comment naming decision C1 as the documented exception. Every security definer
function pins search_path (see finding 10 for the one stylistic variant), so there is no
unpinned-search-path escalation vector.

**Correction guards versus the domain.** I diffed c_corriger_paiement (`0200:918`) against
correctionPour case paiement (`src/domain/parcours.ts:1094`): both require statut Payé and
no linked reception, under `select ... for update`. The RPC guards are duplicated in SQL
rather than shared, which PLAN 4.2 slightly oversells as "same code", but they agree.

**RLS.** Every table in public is relrowsecurity and relforcerowsecurity true except
reception_seq (finding 5). journal carries journal_select restricted to Lukasz and Admin and
no insert, update or delete policy at all, so append-only is structural. notification is
Admin-select only with no write policy. action_log is select-only for acteur equals
auth.uid() or Admin, which is what closes the arbitrary-inverse escalation that
app.appliquer_inverse would otherwise expose: a user who could insert an action_log row
could name any table and column in inverse and have retour() apply it as security definer.
Worth keeping in mind before anyone adds an insert policy there. acces refuses Admin rows on
insert, update and delete, and carries a second acces_select_own policy on role equals
app.role() that PLAN does not mention but which useAcces needs. tache has no insert policy
and a column-level update grant limited to ouverte, retiree_le and raison at
`0009_rls.sql:443`, which matches PLAN.

**Money and stock.** information_schema reports no double precision, real or money column in
public or app, and no column whose name suggests a stored stock or balance. Both invariants
hold.

---

## Tested predicate versus shipped guard

Beyond the FicheCommande peutAnnuler / peutExpedier case already fixed. The tell
generalises: 19 predicates are exported and imported nowhere, and two are imported and never
called.

**Live divergences.**

1. `src/screens/reception/Litiges.tsx:152` [CONFIRMED] - copies only the switch-case tail of
   correctionPour case litige (`src/domain/parcours.ts:1110`), dropping the x.fait
   precondition at `:1076`, which carries pret_a_produire not equal to Problème fournisseur
   via the step own fait at `:619`, and dropping the Annulée guard.
   Failure: i_trancher sets pret_a_produire to Problème fournisseur and litige_tranche_le in
   one UPDATE; after that ruling screen I offers "Corriger cette étape" and screen U on the
   same line offers nothing. `tests/parcours.test.ts:577,694` only exercise
   pret_a_produire Prêt à produire here.

2. `src/screens/reception/CommandesAttendues.tsx:73-76` [CONFIRMED] - declares a local const
   enRetard that shadows the predicate name from `src/screens/commandes/regles.ts:53-63` and
   hardcodes new Date(), although the file already imports colisAttendu from that same
   module at line 14.
   Failure: an order Payé with livraison_attendue 2026-09-18 is not late on screens A, C or
   U (all fed DATE_DEMO) and shows orange "(dépassée)" on screen E. Nine days of gap, live
   today.

3. `src/hooks/reception.ts:294-309` [CONFIRMED] - useLignesAControler filters on presence
   présent plus the order status, missing both analyseFaite(l) and the not-yet-settled check
   that dispoDe case controle owns at `src/domain/parcours.ts:842`, despite a docstring
   claiming "not-yet-settled".
   Failure: a present line with analyse null and an already-settled line both list in screen
   H index at `ControleQualite.tsx:60`, while screen G Contrôler button for the same line is
   correctly disabled because `ReceptionCommande.tsx:406` does call analyseFaite. Two entry
   points to one page, one gated, one not.

4. `src/screens/transverse/Parcours.tsx:255` and `:154` [CONFIRMED] - the "Litige en cours /
   Appelle CBDOO" panel fires on x.externe and x.bloque, and the orange title on kind litige
   or x.bloque, but bloque is also set on verif when a problem is signalled
   (`src/domain/parcours.ts:493`) and on presence when colisAttendu (`:584`). The mockup
   gates the panel on kind litige and on LUMECAV specifically.
   Failure: Karol signals a problem; LUMECAV opens the Parcours, arrows to "Vérifiée" and is
   told to call CBDOO about a litige that does not exist, and Gauthier sees it too. Lukasz
   gets an orange title on the same step. This reads as a workaround for redige stripping
   kind from redacted steps at `:1289`, which is a real constraint, but it widened the
   condition for every role rather than only for the redacted case.

5. `src/screens/produits/FichesProduit.tsx:98,176` [CONFIRMED] - joursDepuisStatut
   (`src/domain/prix.ts:224`) is called correctly but fed a third clock.
   Failure: with the orange threshold at one day (`src/domain/prix.ts:216`), a sheet whose
   statut_depuis is 2026-09-13 reads 0 days on the demo clock and 9 here, so every card is
   orange on arrival; the same date is passed into k_fiche_redigee and k_termine at
   `:407,437,597`, writing wall-clock dates into a demo-clock database.

**Equivalent today, one edit from divergence.**

6. `src/screens/stock/Mouvements.tsx:35-39` [CONFIRMED] - reimplements signeMouvement
   (`src/domain/stock.ts:55-59`) with hand-copied member lists. The Sets are what stockParRef
   and the v_stock_ref view read. The reconditionnement small bud / trim type is in
   TYPES_MANUELS and in neither sign list, so adding a type to one and not the other moves
   stock totals while the Mouvements table renders grams unsigned and nothing fails.

7. `src/screens/produits/FichesProduit.tsx:572` and `:578` [CONFIRMED] - splits
   peutMettreEnLigne (`src/domain/prix.ts:56-58`) into two halves six lines apart; the
   predicate has no importer, so a third clause would land in the tests and never in the
   button.

8. `src/screens/produits/FichesProduit.tsx:189-191` [CONFIRMED] - queries transitionsFiche
   with the backward direction hardcoded, bypassing all eight forward arcs at
   `src/domain/prix.ts:95-208`, each re-expressed inline at `:349,375,450,508,525,572,578,589`.
   I checked each of the seven against its arc; all match today. Half the guard table answers
   only the tests.

9. `src/screens/commandes/FicheCommande.tsx:1005` [CONFIRMED, low] - a local const
   colisAttendu shadows the identical predicate at `src/screens/reception/regles.ts:19-21`,
   so a future import collides. The real one is called at `CommandesAttendues.tsx:109` and
   `ReceptionCommande.tsx:323`.

10. `src/screens/reception/Receptions.tsx:128` [CONFIRMED, low] - pretePourSuite hand-copies
    the ficheOk expression inside suiviReception (`src/domain/parcours.ts:900`); the buttons
    at `:326,342` add the video check, making them equivalent to prerequisU case relier
    (`src/domain/parcours.ts:972`). Three hand-copies currently in agreement.

11. factureManquante [CONFIRMED, low] - written identically three times:
    `src/domain/parcours.ts:762` (inside suivi, not exported), `Commandes.tsx:194`,
    `FicheCommande.tsx:628`. Missing extraction rather than drift.

12. `src/screens/commandes/FicheCommande.tsx:184` [CONFIRMED, cosmetic] - recLiee comes from
    a separate round trip (useReceptionLiee, `src/hooks/commandes.ts:141`), so until it
    resolves peutCorrigerPaiement returns true and "Corriger le paiement" renders for an
    order that does have a linked reception, then disappears. The RPC still refuses.

**Dead predicate inventory.** Exported and imported nowhere in src/: addDays, diffDays,
livraisonAttendue, batchSuivant, genererBatchRefCbdoo, comparerLigneFacture
(commandes/regles.ts); dispoDe, prerequisU, estExterne (domain/parcours.ts, reached only
indirectly through redige); grammageDe, quantiteManquante, verdict, peutCloturer
(domain/verdict.ts); peutMettreEnLigne (domain/prix.ts); signeMouvement, ventesDepuisOui,
grammesVendus, vitesseDeVente, joursRestants, estARisque, exploserBoxProduit,
grammesPleinSachet (domain/stock.ts). Of these, verdict, peutCloturer and quantiteManquante
are legitimately server-owned: they have SQL twins (peutCloturer twin is named at
`supabase/migrations/0300_rpc_reception.sql:1593`) and tests. The rest are not. Imported and
never called: alertesFinVariete (`src/hooks/stock.ts:7`) and attenteDe
(`src/hooks/transverse.ts:265`).

**Verified equivalent, no action.** The hand-maintained mirrors in src/domain/parcours.ts of
echOK, analyseFaite, colisAttendu, echEvalAttendue, etapeH, sachetsTxt, diffDays, enRetard
and GRAMMAGE all agree with their siblings in reception/regles.ts, domain/verdict.ts,
commandes/regles.ts and domain/constants.ts. echNombre has two implementations using
different idioms (`src/domain/parcours.ts:215` versus `src/domain/verdict.ts:197`) but they
are identical across 0, NaN, null, negative and positive. This duplication is justified by
the documented Deno import constraint at `src/domain/parcours.ts:14-25` and should stay.

**Enforcement gap worth noting.** The no-restricted-syntax rule at `eslint.config.js:126-132`
only matches a BinaryExpression whose operand is literally named role against a Literal, plus
a switch on role. It does not catch ROLES_EXTERNES.includes(role)
(`src/domain/parcours.ts:1041`) or a comparison against a named constant, which is the shape
`supabase/functions/parcours/index.ts:215-216` uses. Those two are defensible as view scoping
rather than permission checks, and the Edge Function is outside src/, but the gate is weaker
than PLAN decision C2 advertises and a future screen could sidestep it the same way.

---

## Verdict

**Shippable as a faithful port: no.**

The domain layer is genuinely strong. src/domain/parcours.ts is a careful, near-line-accurate
port, the derive-do-not-store decision held, and the six behaviours you confirmed
independently all check out in the code. The 212 tests are good tests, including the hard
parts. The failures are all at the seams between the five slices, and in the three layers
nothing tests.

Top three to fix first:

1. **Wire `src/components/TopBar.tsx` to useRetour / useRetourEtat and fix the lossy inverses
   in `supabase/migrations/0200_rpc_commandes.sql` in the same change.** Order matters. The
   undo machinery is finished and correct in its locking, and completely unreachable; the
   moment the button works, findings 4 and 6 start corrupting orders. Fixing the button alone
   is worse than leaving the stub.

2. **Close the leak.** Decide what LUMECAV voir on C is meant to mean, then either tighten
   commande_select, ligne_select and avoir_select to match PLAN 1.6 or route LUMECAV through
   the RPC as planned. Stand the edge runtime up, and make useParcours fall back only on a
   genuine network error so a 403 is loud rather than silent. Add `enable row level security`
   to reception_seq in a new migration while you are there.

3. **Write tests/rls.test.ts and a first RPC test file.** Six roles, every table, the exact
   readable and writable set, as PLAN risk R4 specifies by name, plus one test per correction
   RPC asserting the recorded inverse restores every column the forward call touched. Those
   two files would have caught findings 2, 4 and 5 before this review opened the repo, and
   without them the next wave inherits the same blind spot.

Then, in order: the single clock (7), the parcours invalidation (8), then drift items 1 to 5
in the section above.
