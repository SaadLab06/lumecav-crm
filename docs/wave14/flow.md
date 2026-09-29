# Wave 14, lane "flow"

Gap items: P1-3, P1-10, P1-11, P3-7, P3-3 (a) and (b) (part (c), the `qui` lists of screen K,
is not this lane's), and P3-4/F8. Migrations 0732 to 0735. The first run resumed an
interrupted one: the partial work found in the tree was read, diffed against the base bodies,
kept where right, finished, and every migration re-applied to the local database. A review
fix pass followed; what it changed is in "Review fixes" at the end, and the sections below
describe the state after it.

## What was built, per gap

### P1-3: the three automatic reminders (steps 24, 25, 93)

Nothing ever created the task types `retard`, `facture_manquante` and `relance_fiche`; they
were only ever closed. Migration 0732 ports the mockup's `A.nextDay` (maquette-31 lines 676 to
713) against the spec cards 24, 25 and 93:

- `app.relance_due(depuis, jour)`: the one cadence rule, the day after `depuis`, then every
  2 days. `src/domain/delais.ts relanceDue()` is the same rule; `tests/relances.test.ts`
  holds the two to the same answers day by day.
- `app.job_relances()`: the daily check.
  - Step 24: `Payé` or `Expédié`, from Livraison attendue. Notification col 24 on #achats
    (`@Karol @Lukasz`, Fournisseur, Payée le / Livraison attendue, Tracking or "capture
    jointe", N° commande), a `retard` task for Karol and Lukasz, a Journal row.
  - Step 25: not `Annulée`, no Facture (fichier), a line with `facture_presente = 'Non'`,
    from Date réception. Col 25, `facture_manquante` tasks for Karol and Lukasz.
  - Step 93: every sheet not `Terminé` (order not `Annulée`), from `statut_depuis`. Col 93
    on #produits, one line "Relance : statut X depuis N jours, <qui> à toi", a
    `relance_fiche` task linked to `/produits?ligne=`. Who: Gauthier on Caractéristiques
    remplies and Nom validé, Karol otherwise (`RELANCE_FICHE` in `src/domain/constants.ts`,
    the spec's "Personne relancée selon le statut"). A new product ruled Retour fournisseur
    is reminded like any other sheet, before and after its name (review fix: no filter on
    the verdict any more, see P1-10).
  - Same-day idempotent: each reminder first looks for its own Journal row of the day. Tasks
    go through `app.notifier` and the `tache_ouverte_unique` index (C5): while a task is
    open, a new reminder day only queues the message; after Fait the next reminder day opens
    a new task.
  - Each loop locks the row it reminds about with `FOR UPDATE ... SKIP LOCKED`: a relier, a
    cancellation or a sheet status change still in flight is skipped instead of reminded on
    the state it is leaving (its trigger could not close a task created after it ran); one
    that commits first is re-checked against the loop's WHERE by the lock. A skipped row is
    reminded on its next reminder day if its reason still holds. The job never waits.
- Two triggers close a reminder when its reason goes away:
  `commande_relances_fin` (Payé / Expédié to Réception en cours, Clôturée or Annulée closes
  `retard`, reason "Colis reçu" or "Commande X"; Annulée also closes `facture_manquante`),
  `fiche_relance_fin` (a sheet changing status closes its `relance_fiche`, journaled as
  Automatique). c_facture and the OCR path already closed `facture_manquante`.
- `app.jobs_quotidiens()` (pg_cron, real clock) and `public.jour_suivant_impl()` (simulated
  clock) now call it. Bodies copied from 0720. In `jobs_quotidiens` the call runs in its own
  `begin ... exception` block: a failing reminder is rolled back alone, raised as a WARNING
  ("lumecav_jobs_quotidiens : relances non faites : ...") and written to the Journal
  ("Contrôle quotidien", "Relances non faites", Automatique), and the stock alerts of steps
  107, 108 and 110 of that morning still commit. Jour suivant lets an error through: the
  person who clicked sees it and the day does not move. The cron schedule does not change.

### P1-10: an order held by a new product sent back to the supplier

The spec keeps the rule. Step 80 consigne: "un Retour fournisseur d'un nouveau produit sans
Réf. CBDOO bloque la clôture"; step 74: after Nom validé, "clôture possible (colonne 80)".
Built around it:

- `raisonsNonCloture(commande, lignes, receptions)` in `src/domain/verdict.ts`: every reason
  the order cannot close, in the spec's order, with the step and whose turn it is.
  `peutCloturer` is now "Réception en cours and no reason", so the list the screen prints
  and the predicate cannot drift. It mirrors `verifier_cloture` (0705) condition by
  condition, including a line whose `nouveau` is null: SQL's `l.nouveau <> 'oui'` is then
  null, so such a line waits for its sheet like a new product, and the TypeScript now does
  the same (review fix; `tests/cloture-retour.test.ts` holds SQL and TS to the same answer on
  nine combinations).
- The Clôturée step of the Parcours (`EcranEtape.tsx`, `EtapeCloture`), while the order is
  Réception en cours, prints "Clôture en attente :" and that list, each line naming who acts
  next (for the returned product: "NEW : Retour fournisseur, nom du nouveau produit à
  valider, Gauthier"). Read through `useClotureEnAttente` (`src/hooks/commandes.ts`). It is
  only mounted for someone who already sees that step's detail (LUMECAV and Gauthier get the
  bar); a role configured without K, F or G is told the list may be partial. With no blocker
  in view it says "Aucun blocage trouvé." and promises nothing; whoever may modify G or H
  (the gate of `verifier_cloture_client`, 0705) also gets "Vérifier la clôture", which runs
  step 80 now and toasts "<id> : Clôturée" or "<id> : clôture pas encore possible"
  (`useVerifierClotureCommande`, `messageVerifierCloture`). A failed read prints "Clôture en
  attente : lecture impossible (...)" instead of nothing. Spec column numbers are not
  printed (same rule as `Btn`'s hidden `col`).
- Migration 0733:
  - Found while testing: nothing ever closed the order once the name was validated.
    `verifier_cloture` ran from the control, the ruling, the samples and Pas reçu, never
    from a product sheet RPC. The same gap kept every order with a new product Prêt à
    produire open for good after its sheet went En ligne (step 80: "la fiche produit doit
    être En ligne ou Terminé"). A deferred constraint trigger `fiche_cloture` on
    `fiche_produit` runs `verifier_cloture` at the end of the transaction when a sheet
    reaches Nom validé, En ligne or Terminé. It fires under the caller's JWT, so the
    action_log row of the closure is the caller's and their Retour answers "Impossible: la
    commande est clôturée automatiquement" (tested at COMMIT time under Gauthier's claims).
  - `k_corriger_fiche` refuses "Corriger le nom" (Nom validé back to Caractéristiques
    remplies) on a Clôturée order: "Commande clôturée : correction impossible". That order
    may have closed on this very name, and the correction would null the Réf. CBDOO step 80
    granted the closure on. The two other corrections (Fiche rédigée, Photos OK) touch
    nothing step 80 reads and stay allowed.
  - `k_nom_valide` is not redefined (review fix): it keeps its 0707 body, so a named
    product, returned or not, gets its "Fiche à rédiger" task as spec card 74 says, whichever
    of the ruling and the naming came first.
- The ruling toast (P1-11) says so when a returned new product still needs its name.

### P1-11: toasts that promised tasks the server does not create

`src/domain/messages.ts`:

- `messageExpedie(id)`: "<id> : Expédié. LUMECAV la voit sur Colis (pas de tâche)". Step 18
  card: "information seule : pas de tâche, LUMECAV voit la commande sur Colis (règle du
  21/09)"; `c_expedier` queues a notification with no `pour`.
- `messageLitigeTranche(ref, decision, nomAValider)`: "tâche dans le Mon poste de LUMECAV",
  or "tâches dans le Mon poste de LUMECAV et Karol" on Retour fournisseur only (cards 48 /
  67: "Karol n'est dans la boucle que pour un retour (décision du 18/09)"), plus ". Nom à
  valider par Gauthier avant la clôture" for a returned new product without its name.
- `MESSAGE_DEBLOQUE` ("Débloquée : comparaisons recalculées, ..."), now true since
  `c_debloquer` recomputes the comparisons (0734).
- `LIGNES_DEJA_VALIDEES`, `exigerLigneTouchee` and `messageErreur` for F8,
  `messageVerifierCloture` for step 80.

`FicheCommande.tsx` and `Litiges.tsx` use them. None of the texts claims a Slack was sent.
The SuiteEtapes one-shot toast that may follow ("... Colis reçu par LUMECAV") agrees with the
new step 18 text.

### P3-7: waiting times

- Step 93: 1 day, then every 2 days (the job above). The automatic card's "12 h" cannot be
  stored on a date column; the Saad lane says "Relance 1 jour" and the kanban already turns
  orange at 1 day.
- Step 29 (owner default): DPD, UPS, DHL and MONDIAL RELAY join CHRONOPOST, COLISSIMO, GLS.
  `TRANSPORTEURS` in `src/domain/constants.ts`; 0732 section 5 widens
  `reception_transporteur_check` (the 0004 check held the three, so a DPD label could not
  be stored at all). Screens F and G print "non reconnu" instead of a blank when the label
  was read OK but no known carrier matched (`transporteurAffiche`, `src/domain/delais.ts`).
  The n8n label schema must offer the same values (snippet below).
- Step 35 (owner default): the "colis attendu" line of the Parcours reads "colis attendu
  depuis N jours", counted from the Présent / absent click (the step's own date), orange
  after `SEUIL_COLIS_ATTENDU_JOURS = 14` days, so from day 15 (review fix: it was orange on
  day 14). No message, never an automatic Pas reçu. Without a known date it stays "colis
  attendu".

### P3-3 (a) and (b)

Migration 0734.

- (a) `app.calc_comparaisons(cmd)` builds the 3 comparisons once, for both callers. Each
  prix item now freezes `dernier`, the price of the line `app.dernier_achat` picks, and
  `res` compares against that same price ('OK' equal, 'écart' otherwise, 'jamais acheté'
  without a previous purchase), as the mockup's `calcComparaisons` does. Before, `res` was
  'OK' when any line of that batch had the price, which could print OK next to a different
  "dernier". `b3_valider_lignes` calls it. `c_debloquer` recomputes them (spec step 10
  "Les 3 comparaisons recalculées", mockup `cDebloquer`), journals "3 comparaisons
  calculées" (col 10, Automatique) and keeps the old comparisons and cases in its inverse.
  Screen C reads the frozen value (`dernierPrixConnu`, `src/domain/prix.ts`) and fetches the
  old derivation (`useDerniersPrix`) only for an order validated before 0734. No backfill.
- (b) `m_scan_local` clears `a_recommander_le` (and closes the recommander tasks) and
  `derniers_sachets_le` only for a bag of a lot printed on or after the day that flag was
  raised (`sachet.imprime_le >= flag date`; a bag with no print date is not a new lot).
  When it clears them, the action_log inverse restores the flags and reopens the tasks, so
  Retour undoes the whole scan. The step 116 block is unchanged.

### P3-4/F8: a B3 draft write racing Valider les lignes

- Migration 0735: `app.ligne_brouillon_verrou()`, a BEFORE INSERT OR UPDATE OR DELETE row
  trigger on `ligne`, `when (current_user = 'authenticated')`, that takes FOR SHARE on the
  parent commande row: it waits for b3's FOR UPDATE and, under READ COMMITTED, re-reads the
  committed row, so a racing draft write is refused ("Lignes déjà validées : rechargez la
  commande", 42501) instead of landing. The other order is covered too: a draft write
  holding FOR SHARE makes b3 wait, and b3 then reads the committed lines. RPC writes
  (owner postgres), service scripts (service_role) and deploy scripts never fire it.
- Client half (`src/hooks/commandes.ts`): the draft update and delete ask for the ids back
  and call `exigerLigneTouchee`: once validated they match zero rows and PostgREST still
  answers 200, which used to read as "saved". The three draft hooks (modifier, ajouter,
  supprimer) now handle the refusal themselves (`onError` -> `surEchecBrouillon`): a toast
  with the server's words and a reload of the order, so the stale B3 table shows the
  validated lines. The table fires these hooks on every field change and never awaits them,
  which is why the error has to be surfaced in the hook (review fix). Screen C calls them
  with `mutate`; `NouvelleCommande.tsx` still uses `void mutateAsync` (not this lane's file:
  the toast now shows there too, a snippet below removes the console's unhandled
  rejection).
- Deviation from the scout plan: it exposed a helper `app.brouillon_lignes_ouvert` to
  authenticated (and so changed 05_catalogue's L-1 list). The trigger's `when` clause does
  the caller test instead, and the definer function is granted to nobody (firing a trigger
  checks no EXECUTE), so no new function is callable by authenticated and 05_catalogue
  stays as it is. The earlier local draft's helper is dropped by 0735.

## Files

Changed: `src/domain/verdict.ts`, `src/domain/constants.ts`, `src/domain/prix.ts`,
`src/screens/transverse/EcranEtape.tsx`, `src/screens/commandes/FicheCommande.tsx`,
`src/screens/reception/Litiges.tsx`, `src/screens/reception/ReceptionCommande.tsx`,
`src/screens/reception/Receptions.tsx`, `src/hooks/commandes.ts`, `tests/verdict.test.ts`,
`tests/prix.test.ts`, `tests/rls.test.ts`.

New: `src/domain/delais.ts`, `src/domain/messages.ts`,
`supabase/migrations/0732_relances.sql`, `0733_cloture_retour.sql`,
`0734_comparaisons_scan_local.sql`, `0735_brouillon_verrou.sql`,
`supabase/tests/13_brouillon_verrou_test.sql`, `supabase/tests/15_relances_test.sql`,
`tests/relances.test.ts`, `tests/cloture-retour.test.ts`, `tests/comparaisons-scan.test.ts`,
`tests/messages.test.ts`, `tests/delais.test.ts`, this report.

`npm run edge:sync` was run after the `src/domain` changes of both passes (the parcours edge
function imports `src/domain`).

## Migrations and database objects

| Migration | Creates | Redefines (base) |
|---|---|---|
| 0732_relances | `app.relance_due(date, date)`, `app.job_relances()`, `app.commande_relances_fin()` + trigger `commande_relances_fin` on `commande`, `app.fiche_relance_fin()` + trigger `fiche_relance_fin` on `fiche_produit` | `public.jour_suivant_impl()` (0720), `app.jobs_quotidiens()` (0720), check `reception_transporteur_check` (0004) |
| 0733_cloture_retour | `app.fiche_cloture()` + deferred constraint trigger `fiche_cloture` on `fiche_produit` | `public.k_corriger_fiche(uuid, statut_fiche)` (0707) |
| 0734_comparaisons_scan_local | `app.calc_comparaisons(text)`, `app.resume_comparaisons(jsonb)` | `public.b3_valider_lignes(text, date)` (0708), `public.c_debloquer(text, text, date)` (0708), `public.m_scan_local(text)` (0729) |
| 0735_brouillon_verrou | `app.ligne_brouillon_verrou()` + trigger `ligne_brouillon_verrou` on `ligne`; drops `app.brouillon_lignes_ouvert(text)` if an earlier local draft left it | none |

`public.k_nom_valide(uuid, text)` is no longer redefined by 0733. The first pass had applied
a redefinition to the local database; the review pass re-applied the 0707 body there (the
live body now differs from 0707's text by nothing but the trailing semicolon, checked). The
VPS never received the first-pass 0733, so nothing is needed there.

Every redefined body was diffed against its latest definition; only the marked lines
differ. All four files are re-appliable (create or replace, drop ... if exists) and were
applied to the local database with `docker exec -i supabase_db_Lumecav psql -U postgres -v
ON_ERROR_STOP=1 < supabase/migrations/<file>`. I own `app.jobs_quotidiens` and
`public.jour_suivant_impl`; no other 073x/074x file redefines any object above (checked
again in the review pass, including `k_corriger_fiche`).

Grants: `app.relance_due`, `app.job_relances`, `app.calc_comparaisons`,
`app.resume_comparaisons` to service_role only (0716 convention); the trigger functions to
nobody. **No grant to authenticated was added.** `create or replace` keeps the existing
grants of `k_corriger_fiche` (authenticated, service_role, re-stated in 0733),
`b3_valider_lignes`, `c_debloquer`, `m_scan_local`.

## Tests, and how each guard was proved red

Green now: `tests/relances.test.ts` 20, `tests/cloture-retour.test.ts` 13,
`tests/comparaisons-scan.test.ts` 7, `tests/messages.test.ts` 17, `tests/delais.test.ts` 8,
`tests/verdict.test.ts` 55, `tests/prix.test.ts` 45, `tests/rls.test.ts` 75 (3 F8). With the
neighbours (horloge, inverses, parcours, commandes, suite-etapes, pas-recu): 395 tests over
14 files, all green. pgTAP: the whole suite passes, 15 files, 1690 tests, 05_catalogue
included; `13_brouillon_verrou_test.sql` 15, `15_relances_test.sql` 44. `tsc --noEmit` is
clean over the whole project; eslint on every file of this lane is clean.

Red runs. For the database tests, the real assertions ran with the pre-fix definitions
re-created inside each test's own rolled-back transaction (nothing committed); for the
client, a file was mutated then restored and byte-compared. First pass:

- 0732 whole (0720 bodies, a no-op job, both triggers dropped, the old carrier check):
  12 relances tests red on their assertions (24, 25, 93, real clock, step 29); the "not
  paid / Annulée", simulated clock and privilege tests stay green, as they must.
- Triggers only dropped: relier leaves the `retard` tasks open; Annulée leaves
  `facture_manquante` open; a sheet status change leaves `relance_fiche` open. All red.
- Job without its same-day Journal check: "rejoué le même jour" red (3 messages, not 1).
- `fiche_cloture` dropped: "Nom validé clôture la commande" and "clôture quand la fiche
  passe En ligne" red.
- `b3_valider_lignes` and `c_debloquer` of 0708: 3 comparison tests red (no `dernier`, IBAN
  still écart after Débloquer).
- `m_scan_local` of 0729: 4 scan tests red (an old bag clears both flags).
- pgTAP 13 with the trigger dropped: the trigger shape and "un ajout est refusé avec la
  raison" red (RLS alone gives the generic policy message).
- F8 race: the trigger dropped on the local database for the length of one run, then
  re-applied: both race tests red (the draft update lands after validation; b3's message
  lists the old quantity); the no-race client test stays green.
- Client guards: `exigerLigneTouchee` as a no-op, the old step 18 literal back in
  FicheCommande, `raisonsNonCloture` letting a returned product close unnamed,
  `dernierPrixConnu` preferring today's derivation, the cadence off by one (which also turns
  the SQL/TS parity test red). Each red, each restored.

Review pass (each new or changed guard):

- `k_corriger_fiche` of 0707 plus the first-pass `k_nom_valide` in the prelude:
  `cloture-retour` 4 red (ruling then name gives no Fiche à rédiger; the other-line case;
  the correction accepted on the closed order; the JWT case); "name first then ruling",
  "toujours permis sur une commande ouverte" and "les deux autres corrections" green both
  ways, as they must.
- `raisonsNonCloture` with `nouveau === 'oui'` only (the old reading): the verdict test and
  the SQL/TS parity test red.
- The JWT test itself: with `set constraints all immediate` moved after `reset role` (the
  old harness shape) it goes red (`acteur` null), so it does exercise the caller's context.
- Step 35 back to `>=`: red on day 14.
- The first-pass step 93 predicate: both step 93 tests red (ZZ NUL and ZZ RETN not
  reminded); `jobs_quotidiens` without its block: the panne test red
  (`ERR:P0001:relance en panne`).
- The job without `SKIP LOCKED`, in the lock race test's second session only: red (the
  order being linked and the sheet being moved both reminded).
- pgTAP 15 with every pre-fix definition in its transaction: 8 of 44 red.
- F8 client: `onError` removed from one hook, the toast silenced in `surEchecBrouillon`,
  `void mutateAsync` back in screen C: 3 red. The Clôturée panel with its old promise and no
  error line: red.

## Defaults applied (owner's, reversible)

- C5: one open reminder task per person, a new one only after Fait (tache_ouverte_unique).
- Step 93: the day after a status stops moving, then every 2 days, to the actor the spec
  lists (`RELANCE_FICHE`), a returned new product included.
- Step 29: DPD, UPS, DHL and MONDIAL RELAY recognised (one check constraint, one constant,
  one enum in n8n).
- Step 35: orange after 14 days (from day 15), no message (`SEUIL_COLIS_ATTENDU_JOURS`).
- Slack: a reminder is a notification row; nothing reaches Slack until the drain (0730) is
  switched on, which skips the backlog queued before activation.
- Dates hidden from Gauthier and Jay: the closure list and the step 35 age only render on
  steps whose detail the person already sees.

## VPS steps (nothing done there by this lane)

1. `bash deploy/deploy.sh root@72.62.233.218` applies 0732 to 0735 and ships the front end.
2. Check the cron jobs are unchanged:
   `docker exec supabase-db psql -U postgres -tAc "select jobname, schedule, active from cron.job order by 1"`
   (still one `lumecav_jobs_quotidiens`; `lumecav_purge_historique` comes from 0731).
3. Before the first 06:00 Paris run, preview what may be reminded (read only). Each row is
   reminded on its next reminder day (odd number of days past its date), so the first burst
   spreads over two mornings:
   ```
   docker exec supabase-db psql -U postgres -c "
   select 'retard' as relance, c.id as objet from public.commande c
    where c.statut in ('Payé','Expédié') and c.livraison_attendue < app.aujourd_hui()
   union all
   select 'facture', c.id from public.commande c
    where c.statut <> 'Annulée' and c.facture_fichier is null and c.date_reception < app.aujourd_hui()
      and exists (select 1 from public.ligne l where l.cmd_id = c.id and l.facture_presente = 'Non')
   union all
   select 'fiche ' || fp.statut, l.cmd_id || ' / ' || l.ref_fournisseur from public.fiche_produit fp
     join public.ligne l on l.id = fp.ligne_id join public.commande c on c.id = l.cmd_id
    where fp.statut <> 'Terminé' and c.statut <> 'Annulée' and fp.statut_depuis < app.aujourd_hui();"
   ```
   Warn Karol and Lukasz. The test order CMD-2026-001 may get a "Facture manquante" if it was
   received without an invoice file (cleaning it needs Lukasz's yes).
4. Orders already stuck in Réception en cours although everything is done (a new product's
   sheet went En ligne or Terminé before 0733): the trigger only acts on the next status
   change, and a sheet already Terminé has none. Lukasz or Karol can now close one order at
   a time from its Parcours ("Vérifier la clôture" on the Clôturée step). For all of them at
   once, dry run first, changes nothing:
   ```
   docker exec -i supabase-db psql -U postgres <<'SQL'
   begin;
   create temp table avant as select id from public.commande where statut = 'Réception en cours';
   select public.verifier_cloture(id) from avant;
   select c.id from public.commande c join avant a on a.id = c.id where c.statut = 'Clôturée';
   rollback;
   SQL
   ```
   Only with Lukasz's yes (it closes live orders), the same with `commit` instead of
   `rollback`.
5. After step 1, import the n8n label workflow change below.
6. The first week, look at the Journal after the 06:00 run: a failed reminder run leaves a
   row "Contrôle quotidien / Relances non faites" (and a WARNING in the Postgres log) while
   the cron run itself still reports success, so the watchdog's `taches_quotidiennes` check
   stays green.

## Changes needed in files I do not own

1. `deploy/n8n/workflows/lecture-document.json`, node "Préparer la requête", `jsCode`,
   `schemaEtiquette.properties.transporteur` (apply after 0732 is on the database, then
   re-import the workflow in n8n):
   ```
   transporteur: { type: 'string', enum: ['CHRONOPOST', 'COLISSIMO', 'GLS', 'AUTRE', ''], description: 'Transporteur visible sur l étiquette' }
   ```
   becomes
   ```
   transporteur: { type: 'string', enum: ['CHRONOPOST', 'COLISSIMO', 'GLS', 'DPD', 'UPS', 'DHL', 'MONDIAL RELAY', 'AUTRE', ''], description: 'Transporteur visible sur l étiquette' }
   ```
   Optional guard for the owner of that file, in a test that reads the JSON: every value of
   `TRANSPORTEURS` appears in that enum.
2. `src/adapters/ai.ts`, `interpreterEtiquette` (defensive: a value outside the list would
   hit the check constraint and lose the whole label read):
   ```ts
   import { transporteurReconnu } from '@/domain/delais';
   // ...
   return { nom, exp, transp: transporteurReconnu(texte(r.transp)) ?? undefined };
   ```
3. Withdrawn: the first pass's K badge snippet (`retourFournisseur` in
   `src/hooks/produits.ts` and `src/components/Nav.tsx`) is no longer wanted. Do not apply it;
   `chaineFicheArretee` no longer exists.
4. `src/screens/commandes/NouvelleCommande.tsx`, lines 518, 519 and 530 (B3 draft table and
   its add button). The hooks already toast a refusal and reload the order; `mutate`
   instead of `void mutateAsync` also stops the console's unhandled rejection:
   ```tsx
   onChamp={(l, patch) => modifierLigne.mutate({ id: l.id, cmdId, champs: patch })}
   onSupprimer={(l) => supprimerLigne.mutate({ id: l.id, cmdId })}
   // ...
   <Btn kind="sec" qui={['Lukasz']} col={6} onClick={() => ajouterLigne.mutate(cmdId)}>
   ```
5. `src/domain/parcours.ts`, `correctionPour`, case `'fiche'`, first branch: mirror the 0733
   refusal so the Parcours does not offer "Corriger cette étape" on the name of a closed
   order (today the server refuses it with "Commande clôturée : correction impossible"):
   ```ts
   if (x.etape.endsWith('Nom validé') && f.statut === 'Nom validé' && c.statut !== 'Clôturée')
   ```
   Then `npm run edge:sync`. Screen K (`FichesProduit.tsx`) has no order status in its data
   and relies on the server's message, which its error toast shows.
6. `SECURITY_AUDIT.md` (secu lane): F8 fixed by 0735 (a definer BEFORE trigger on `ligne`
   for authenticated writes, FOR SHARE on the parent order) plus the client half (row-count
   check, and the three draft hooks toast the refusal and reload the order); no new
   function is executable by authenticated.
7. `docs/gaps.md` / `HANDOFF.md`: P1-3, P1-10, P1-11, P3-3 (a, b), P3-7 and F8 done as
   above; open questions below.
8. Ops lane, `deploy/backup/lumecav-exercice.sh`: during the first run the local database
   deadlocked across processes. The exercise's snapshot session (`idle in transaction`,
   AccessShare on every table) waited for its `pg_dump`; `pg_dump`'s `LOCK TABLE
   mouvement IN ACCESS SHARE MODE` queued behind a pgTAP `truncate public.mouvement` (01)
   waiting for AccessExclusive, which waited for the snapshot session. Postgres cannot see
   such a cycle and `pg_dump` has a 3600 s timeout, so every lane stalled. I ran
   `select pg_cancel_backend(<the pgTAP backend>)` (a rolled-back test transaction; its run
   failed and needs a rerun), nothing else. Suggest `pg_dump --lock-wait-timeout=30s` in
   the exercise, or not running it next to `supabase test db`.

## Questions for Lukasz

1. A new product you rule Retour fournisseur: does it still need a validated name (Réf.
   CBDOO) before the order closes? The spec (step 80) says yes, and that is what is built.
   If no, the change is one predicate in `verifier_cloture` and in `raisonsNonCloture`.
2. Once named, a returned product still gets Gauthier's "Fiche à rédiger" task, the page
   steps in its Parcours and the step 93 reminders, as spec card 74 says (it makes no
   exception). Should the product page chain stop for a product that goes back? If yes, it
   has to stop everywhere at once (task, reminders, Parcours step, kanban card, K badge).
3. Step 93, a sheet at Photos OK whose prices are proposed and waiting for your
   validation: the reminder goes to Karol, as the spec lists. Should it go to you?
4. Step 35: a line "colis attendu" turns orange after 14 days (from day 15), with no
   message. Do you want a reminder to click Pas reçu, and after how many days?
5. May we close, once, the live orders that are complete but stayed in Réception en cours
   (VPS step 4)? One order at a time is now possible from its Parcours.
6. Step 93 opens a "Relance fiche" task in Mon poste as the mockup does, next to the task
   the person usually already holds for that step (for example "Fiche à rédiger"). Should
   the reminder be the Slack thread message only when such a task is already open?

## Known limits

- Until snippet 1 is applied, n8n still answers AUTRE for a DPD, UPS, DHL or Mondial Relay
  label, and the screen says "non reconnu".
- Until snippet 5 is applied, the Parcours still shows "Corriger cette étape" on the name of
  a closed order; the click is refused with "Commande clôturée : correction impossible".
- The closure list reads under the person's own rights; a role without K, F or G is told
  it may be partial.
- The click that completes a closure (Nom validé, En ligne, Terminé) is followed in the same
  transaction by the automatic closure, so that person's Retour answers "Impossible: la
  commande est clôturée automatiquement", exactly as after the other clicks that close an
  order.
- A reminder whose row was locked at 06:00 (a click in flight) waits for its next reminder
  day, two days later, if its reason still holds.
- With `>=` on the print date, a J0-import bag scanned on the very day a flag was raised
  still clears it (one-off edge).
- Orders validated before 0734 keep their stored comparisons (no backfill) and screen C
  derives "dernier" for them as before.
- The two-session races (F8 and the reminder locks) are proved in vitest (`rls.test.ts`,
  `relances.test.ts`), not in pgTAP: `dblink` exists but the local postgres role is not a
  superuser, so it would need a password in the test file.

## Review fixes

Two reviewers, 14 findings (2 major, 12 minor, several duplicated). All were addressed:
fixed, or turned into a question where the reviewer offered that option.

| Finding | Outcome |
|---|---|
| Major: P1-10 stopped the page chain in `k_nom_valide` only; Parcours, kanban and K badge still showed it (0733:151) | Fixed with option (a). The Retour fournisseur branch is gone and `k_nom_valide` is not redefined (0707 body re-applied locally), the step 93 skip is gone from 0732, and `chaineFicheArretee` and its tests are gone from `prix.ts`. Snippet 3 is withdrawn. Everything is back to spec card 74; question 2 now asks whether to stop the chain everywhere. `fiche_cloture` and the `relance_fiche` closure stay. |
| Major: the F8 client refusal never reached the user (`void mutateAsync`, no `onError`) | Fixed in the hooks: `surEchecBrouillon` toasts the server's words and reloads the order, wired as `onError` on the modifier, ajouter and supprimer draft hooks, so every caller shows it, NouvelleCommande included. Screen C uses `mutate`. Snippet 4 covers NouvelleCommande's console noise. Tests are in `messages.test.ts` (runtime toast and invalidation, plus the wiring), proved red. |
| `k_corriger_fiche` could null the Réf. CBDOO of an order just closed on it | Fixed in 0733: the name correction is refused on a Clôturée order. Both directions are tested (refused with the Réf. intact; still allowed on an open order; the other two corrections still allowed). Parcours mirror in snippet 5. |
| Name validated before the ruling left Gauthier a task the job no longer reminded | Resolved by the major fix: both click orders now end in the same state (tested). |
| Three-valued step 93 predicate (0732:153, and the VPS preview) | Resolved: the predicate is gone from both places. A fixture line with a null verdict and its sheet at Nom validé now expects Gauthier's reminder. |
| Client half of P1-10 (snippet 3) not landed | Resolved by withdrawal: no client half is needed any more. |
| "Aucun blocage trouvé : la clôture est automatique." was false (stuck orders, TS/SQL drift, silent read error) | Fixed. The text is now "Aucun blocage trouvé." with no promise, and G/H modifiers get "Vérifier la clôture". `raisonsNonCloture` treats a null `nouveau` as SQL does (the hook now reads the sheet of such lines), with a nine-case SQL/TS parity test. A failed read is printed. |
| `job_relances` read rows unlocked; its errors rolled back the stock jobs | Fixed. `FOR UPDATE OF c / fp SKIP LOCKED` on the three loops (two-session race test, proved red). `jobs_quotidiens` isolates the call (warning plus Journal row), tested in vitest and pgTAP. |
| Step 35 orange on day 14 while the default says "after 14 days" | Fixed: `>`, so day 14 is not orange and day 15 is. The test was rewritten (it had encoded the off-by-one). |
| `cloture-retour` never ran the deferred closure under the caller's JWT | Fixed: a case sets Gauthier's claims and role, calls `k_nom_valide` and fires the deferred trigger in that context, then asserts the action_log row carries his uid, role and externe, and that his Retour is refused with the closure message. Moving the trigger after the role reset turns it red. |
| Step 93 task next to an existing task for the same step | Kept as built, because it is the mockup's `A.nextDay` (`threadMsg` with `pour` and a `relance_fiche` task on every reminder day) and the unique index already prevents two identical open tasks. Added as question 6. |
