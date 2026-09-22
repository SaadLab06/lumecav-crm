# Fix wave 5, database lane

Scope: the database-side findings of `docs/review-wave4.md`. Four new forward-only
migrations and two new integration test files. No existing migration, no file under `src/`,
no `supabase/seed.sql`, no `PLAN.md` and no other document was edited.

| File | Finding |
|---|---|
| `supabase/migrations/0701_inverses_completes.sql` | 4, lossy inverses |
| `supabase/migrations/0702_action_log_couverture.sql` | 6, uneven action_log coverage, and 9, the missing assertion on `verifier_cloture` |
| `supabase/migrations/0703_rls_compteurs_et_redaction.sql` | 5, `reception_seq` without RLS, and 2, the redaction leak |
| `supabase/migrations/0704_search_path.sql` | 10, the `search_path` convention |
| `tests/rls.test.ts` | new, 42 assertions, guards 2 and 5 |
| `tests/inverses.test.ts` | new, 14 assertions, guards 4 |

## Gate

```
./node_modules/.bin/tsc --noEmit        exit 0
npx eslint .                            No issues found
./node_modules/.bin/vitest run          7 files, 268 tests, all green
```

The four migrations each applied cleanly through
`docker exec -i supabase_db_Lumecav psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f -`.
After the full suite the database reads: 5 commandes with CMD-2026-013 at `Expédié`, 7
lignes, 0 receptions, 99 sachets, 126 acces, 315 mouvements, 50 ventes, 4 references, 3
noms proposés all free, 1 journal row, 1 notification, 0 taches, 0 action_log, 0
reception_seq, `_compteur` at commande_2026=13 / batch=142 / fournisseur=2, and
`app.horloge` at 2026-09-13. That is the clean seeded baseline.

---

## Finding 4, lossy inverses

The property now enforced, and asserted once per correction RPC in `tests/inverses.test.ts`:
**the recorded `inverse` restores every column the forward call touched**, so that after
`retour()` the row is identical to its pre-correction snapshot, `version` excepted (the
concurrency token is meant to move; comparing it would assert that undo is invisible).

The three named in the review:

- **`c_corriger_verif`** nulled `verifie_le` and `verifie_par` alongside the status and
  restored only the status. Now restores all three.
- **`c_corriger_paiement`** nulled `date_paiement`, `paye_par`, `preuve_virement` and
  `livraison_attendue` on the order plus `date_creation_ligne` and `facture_presente` on
  every line, and restored only the status. Now restores the five order columns and carries
  **one patch element per line** rather than a blanket `where cmd_id` patch, because
  `facture_presente` differs per line (`Oui` on the step 4 invoice path, `Non` on the step
  14 payment path). It also closed the `colis` and `retard` tasks, which are now reopened.
- **`c_corriger_expedition`** nulled `expedie_le` and `expedie_par` and restored only the
  status. This is the dead end the review reproduced: `Expédié` with `expedie_le` null is
  neither `fait` nor `sautee` in `src/domain/parcours.ts` and `c_expedier` refuses because
  the status is already `Expédié`. Now restores all three, plus the `colis` task.

`c_corriger_fournisseur` and `c_corriger_lignes` were already correct and are untouched.

### Which correction RPCs had the same bug beyond the three named

I audited all thirteen. Two more were genuinely lossy on columns:

- **`relier_corriger`** (`0300:368`). It restored `reception.cmd_id` and nothing else, while
  the forward call also walks the order back from `Réception en cours` to `Payé` or
  `Expédié`, nulls `commande.date_reception`, and closes the `nouveau_recu` task. Undo left
  the reception pointing at an order that no longer considered itself under reception. The
  inverse now carries an `aussi` element restoring the order's `statut` and
  `date_reception`, and a `taches_rouvrir` entry.
- **`k_corriger_fiche`** (`0401:157`). It restored `statut`, `prix` and `prix_etat` but not
  `statut_depuis`, which the forward call rewrites to `current_date` and which drives the
  orange ageing threshold in `src/domain/prix.ts`. On the `Nom validé` branch it also frees
  the Réf. CBDOO on `public.ligne` and that was not in the inverse either, so an undo left
  the sheet back at `Nom validé` with the line reading `Nom à proposer`. Both are restored
  now, the line through a conditional `aussi` element built only on the branch that touches
  it.

Three more were complete on columns but dropped the tasks they moved, which is the same
failure one layer up (undo restores the aggregate and leaves Mon poste showing work that no
longer exists, or hiding work that does):

- **`h_corriger_controle`** closed the `litige` and `pret` tasks. Now reopened.
- **`i_corriger`** closes `litige_tranche` and, when none is open, creates a fresh `litige`
  task. The inverse now reopens the first and closes the second, and records the second
  **only when it actually created one**, so an undo cannot close a `litige` task that was
  already standing.
- **`k_corriger_prix_valides`** closes `prix_valides` and reopens Lukasz's `prix_valider`.
  Same treatment, same runtime guard.

Every `taches_rouvrir` list in this migration is built from the tasks that were open at the
moment of the correction, read before the closure runs. A static list would have let an undo
resurrect a task closed weeks earlier for an unrelated reason.

Correct as shipped, no change: `c_corriger_fournisseur`, `c_corriger_lignes`,
`c_ligne_corriger`, `f_aucune_commande_corriger`, `k_corriger_prix_proposes`.
`m_corriger_dernier_oui` has no inverse by design and is handled under finding 6.

### A latent bug the test found

`relier_corriger` had **never executed**. Its
`update commande set statut = case ... 'Expédié' ... 'Payé' end` resolves to `text`, and
plpgsql refuses to assign `text` to a `statut_commande` column: any call raised
`42804 column "statut" is of type statut_commande but expression is of type text`. Nothing
in the seed and no test had reached the branch. The replacement carries an explicit
`::statut_commande` cast, commented in place.

---

## Finding 6, action_log coverage

`retour()` takes the newest un-annulled row for the connected user **whatever its scope**,
so an untraced mutation is not "not undoable", it is invisible, and the next Retour silently
undoes an older action on a different aggregate.

The rule now holds across all five RPC slices: **every mutating RPC granted to
`authenticated` writes exactly one `action_log` row.** Verified by query, not by reading:

```sql
select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prokind = 'f'
   and has_function_privilege('authenticated', p.oid, 'execute')
   and p.prosrc ~* '(update |insert into |delete from )'
   and p.prosrc !~* '(action_log|app\.tracer)'
   and p.proname not like '%\_impl';
-- 0 rows
```

Sixteen functions changed. Six got a real inverse patch, ten got `externe`, the reason
string, so `retour()` refuses with a readable sentence instead of walking past them.

**Real inverses.** `p_creer_box` (the review's own worked example: undo deletes the
composition rows, then the box, which is the order the foreign key needs),
`p_composition` (deletes the history row that call appended, identified by set difference
rather than by `created_at`, which ties inside one transaction), and the three reference
lifecycle writers `l_option_small_bud_creee`, `l_couper_variete`, `l_remettre_en_ligne`,
each restoring its columns and reopening the task it closed. `app.scope_table` gained
`box_produit`, exactly as `0601` anticipated ("a ninth aggregate is one row in a case
expression").

**`externe`, with the reason.**

| RPC | Reason, as the button will read it |
|---|---|
| `b1_creer` | une commande créée ne s'annule qu'avec Annuler la commande |
| `verifier_cloture` | la commande est clôturée automatiquement |
| `m_repondre_oui`, `m_repondre_non` | la fin de sachet se corrige avec Corriger cette étape |
| `m_corriger_dernier_oui` | une correction de fin de sachet ne se réannule pas |
| `n_ajouter_mouvement`, `n_sav` | un mouvement de stock est écrit, ajoutez un mouvement compensatoire |
| `vente_webhook` | une vente du site est enregistrée |
| `l_plan_box` | la feuille du box est imprimée |
| `jour_suivant` | l'horloge de simulation a avancé |
| `q_tache_fait` | une tâche a été marquée faite |
| `s_acces` | la matrice des accès se modifie sur l'écran S |

Two of those choices are worth stating rather than assuming.

**`q_tache_fait`** dispatches `j_recolle_faite`, `l_couper_variete` or
`l_remettre_en_ligne` for three task types, and those now write rows of their own. Undoing
only the task closure would leave the dispatched write standing; undoing only the dispatched
write would leave the task closed. Marking "Fait" irreversible is the honest answer, and the
task is not lost: it is closed, with its `retiree_le` and its `raison`.

**`s_acces`** could trivially restore the previous `niveau`, but its inverse would have to
name `public.acces` in a patch, and `app.appliquer_inverse` applies whatever table and
column the patch names under `security definer`. The review is explicit that keeping the
permission table out of that reach is what closes the arbitrary-inverse escalation. Screen S
is the door.

**`n_ajouter_mouvement`** already wrote a row, but its `inverse` was a jsonb object carrying
only a `note` key. `app.appliquer_patch` reads no `table` there and returns immediately, so
`retour()` reported success, marked the row `annulé` and changed nothing. A no-op undo that
claims to have worked is worse than a refusal. The note became the `externe` string it
always was.

### Why 0702 wraps instead of rewriting

Most of those functions needed nothing changed except one row appended, and retyping four
hundred lines of business logic to append it is how a fix wave introduces the bug it was
sent to remove. Each is renamed to `<name>_impl`, execute is revoked from `public`, `anon`
and `authenticated` on the impl, and a wrapper of the original name and signature calls it
and writes the row. The diff is exactly the behaviour change and nothing else. Confirmed
that no `_impl` is reachable by `anon` or `authenticated`. `n_ajouter_mouvement` is the one
exception and is replaced in full, because its row had to be changed rather than added.

Smoke test, in a rolled-back transaction as Lukasz:

```
retour_etat() before            {"actif": false, "raison": "Rien à annuler"}
p_creer_box('W-999','Box test')
retour_etat()                   {"actif": true,  "label": "Retour : creer box"}
retour()                        "creer box"      -> the box row is gone
jour_suivant()                  2026-09-14
retour_etat()                   {"actif": false, "raison": "Impossible: l'horloge de simulation a avancé"}
```

The second half is the finding: before this migration that last `retour()` would have rolled
the box creation back instead, silently, on a completely different aggregate.

---

## Finding 5, reception_seq

`public.reception_seq` was the only table in `public` reading `false` and `false` in
`pg_class`. It now has RLS enabled **and** forced, no policy at all, and
`revoke all ... from anon, authenticated`, so the refusal happens at the privilege check
rather than at the policy. `reception_next_id()` keeps working because it is only reached
from `f_nouvelle()`, which is `security definer` owned by `postgres`, and `postgres` holds
`BYPASSRLS`.

Proof, both directions, in rolled-back transactions:

```
set local role anon;          insert into public.reception_seq ...  ERROR: permission denied
set local role authenticated; select from public.reception_seq      ERROR: permission denied
set local role authenticated; select public.f_nouvelle()            REC-2026-001
```

The audit over every other helper table:

- **`public._compteur`** already had RLS enabled and forced in `0200`, so it was never
  reachable, but the default grants were still sitting on it. Revoked, so the two counters
  are protected the same way rather than one by policy and one by accident.
- **`app.horloge`** was the third. Schema `app` is not published over PostgREST and no table
  grant was ever issued on it, so this was never a live hole, but it now has RLS enabled and
  forced too. That makes "every table in this database has RLS on" true with no exception to
  remember. `app.aujourd_hui()` and `jour_suivant()` are unaffected, both being
  `security definer` owned by `postgres`.
- The three helpers `0300` declares before its RPCs, `reception_next_id`, `reception_jl` and
  `reception_action_log`, kept the default `PUBLIC` execute grant, which put
  `reception_next_id()` on the PostgREST RPC surface as a second door to the same counter.
  Revoked.

---

## Finding 2, the redaction leak

**Before**, as LUMECAV's own session against PostgREST:

```
GET /rest/v1/commande?select=id,montant,iban_lu,preuve_virement,devis_fichier,facture_fichier
[{"id":"CMD-2026-009","montant":6400.00,"iban_lu":"FR76 3000 6000 0112 3456 7890 189",
  "preuve_virement":"virement_009.pdf","devis_fichier":"Devis_GreenValley_2026-009.pdf",
  "facture_fichier":"Facture_GV_2026-071.pdf"}, ... 5 orders ]

GET /rest/v1/ligne?select=id,prix_achat_g
[{"id":"a0000000-...-0002","prix_achat_g":0.3800}, ... 7 lines ]
```

**After:**

```
GET /rest/v1/commande?select=id,montant,iban_lu,preuve_virement,devis_fichier,facture_fichier  ->  []
GET /rest/v1/ligne?select=id,prix_achat_g                                                      ->  []
GET /rest/v1/avoir?select=*                                                                    ->  []
```

Row counts per role, all six accounts, after the change:

| | commande | ligne | avoir |
|---|---|---|---|
| Lukasz | 5 | 7 | 0 |
| Karol | 5 | 7 | 0 |
| LUMECAV | **0** | **0** | 0 |
| Gauthier | 0 | 0 | 0 |
| Jay | 0 | 0 | 0 |
| Admin | 5 | 7 | 0 |

Lukasz, Karol and Admin are unaffected.

### How it is expressed, and why

`commande_select`, `ligne_select` and `avoir_select` are now `app.peut_voir('A')`. No role
literal: decision C2 forbids one and this does not need one.

The rule we have to express is "this role is one the Parcours redacts". That set is not
arbitrary. `externe` is true for exactly the people who do not own the orders board, and
screen A, the Commandes kanban, is the matrix cell that separates the two groups: Lukasz,
Karol and Admin hold it, LUMECAV, Gauthier and Jay do not. Requiring `peut_voir('A')`
therefore states the rule in the access matrix's own vocabulary and stays editable on screen
S: grant somebody A and they become an orders person, with the direct read that goes with
it. Screen C keeps its meaning, the order detail permission, and still governs every write
through `peut_modifier('C')`; it simply stops being a read key for the three tables that
carry the amounts. The reasoning is written into the migration as a comment.

The RPC path is untouched. `parcours_etapes` and every `*_corriger_*` function is
`security definer` and does not consult these policies, so LUMECAV's Parcours, Colis, Scan
and Stock screens keep working.

**One consequence worth naming for the client lane.** LUMECAV holds `peut_modifier('H')` and
still passes `ligne_update`, but Postgres runs the SELECT policies as well for an UPDATE that
names rows in a `WHERE` clause, so a direct PostgREST write on `ligne` is now refused for
LUMECAV too. Screens G and H must reach `ligne` through the `security definer` RPCs, which is
what they already do and what PLAN 1.6 asks for, but any direct `.from('ligne').update(...)`
in `src/` will now come back with zero rows rather than an error. `tests/rls.test.ts` records
this expectation explicitly so it reads as a decision rather than a surprise.

---

## Finding 9, verifier_cloture

It was the only writing `security definer` function with no permission assertion, granted to
`authenticated`, so Gauthier and Jay could call it on any order id. It now asserts what its
siblings assert, through the access matrix and never a role name:

```sql
if not (app.peut_modifier('G') or app.peut_modifier('H')) then
  raise exception 'Réservé à la réception de commande' using errcode = '42501';
end if;
```

Lukasz, Karol, LUMECAV and Admin hold G and H; Gauthier and Jay hold neither, which is
exactly the set the review wanted shut out. The four internal callers inside `0300`
(`h_valider_controle`, `i_trancher`, `h_corriger_controle`'s neighbour at `:990`,
`ech_evaluer`) all run as actors who hold both, so none of them is affected.

---

## Finding 10, search_path

All 38 functions of `0300` pinned `search_path` to `public` alone, and its three internal
helpers pinned nothing. Aligned to `public, pg_catalog` with an `alter function` sweep driven
off `pg_proc`, rather than by retyping 38 bodies. The migration ends with its own assertion
block, so it fails rather than reporting success if anything is left unpinned:

```sql
-- 0 functions in public or app without search_path = 'public, pg_catalog'
--   (or 'app, pg_catalog' for app.aujourd_hui, which pins the schema it actually reads)
```

Re-verified after everything else applied: 0 divergent.

---

## The two test files

**`tests/rls.test.ts`**, 42 tests. Signs in all six seeded accounts against
`http://127.0.0.1:54321` and asserts the exact readable and writable set per table. It fails
in `beforeAll` with a sentence naming the stack if the API does not answer, so it cannot pass
quietly while the stack is down.

- Three dedicated tests on finding 2 (LUMECAV and Gauthier read nothing on the three tables,
  Lukasz / Karol / Admin still read everything).
- Three on finding 5 (anon cannot write or read `reception_seq`, no signed-in account can
  read either counter). The insert probe cleans itself up with the service key if the fix
  ever regresses and the row actually lands.
- Sixteen read tests with an exact per-role row count, derived by hand from the policy
  crossed with the seeded matrix, never read back from the database, so a policy that changes
  without this file changing fails here.
- Six read tests on the tables `tests/inverses.test.ts` writes to while this file runs. Their
  counts move, so the assertion is on shape: a denied role sees zero rows, a scoped role sees
  only its own. Vitest runs files in parallel and a count that moves under the assertion is a
  flaky test, not a strict one.
- Twelve write tests. The probe sets one primary key to the value it already holds; Postgres
  skips referential integrity checks when a key does not change and no probed table carries a
  trigger, so it answers "would this role be allowed" without changing a byte. Three
  outcomes are distinguished: `privilège` (42501, the grant itself is missing),
  `refusé` (grant present, policy hides the row), `écrit`.

**`tests/inverses.test.ts`**, 14 tests, one per correction RPC that records an inverse. It
creates a throwaway order CMD-2026-014 with three lines and two throwaway receptions, walks
the whole Parcours with the Admin account, and at each correctable step snapshots the row,
runs the correction, presses `retour()` and asserts the row is identical to the snapshot.
`retour()` is the real button rather than a shortcut into `app.appliquer_inverse`, so the
version check and the journal check are exercised at the same time.

Covered: `c_corriger_fournisseur`, `c_corriger_lignes`, `c_corriger_verif`,
`c_corriger_paiement` (order row and all three lines), `c_corriger_expedition`,
`f_aucune_commande_corriger`, `relier_corriger` (reception row and order row),
`h_corriger_controle`, `i_corriger`, `k_corriger_fiche` on all three branches,
`k_corriger_prix_proposes`, `k_corriger_prix_valides`. That is twelve of the thirteen
correction RPCs; the thirteenth, `m_corriger_dernier_oui`, deletes `fin_de_sachet` rows and
movements and has no inverse by construction, so it is covered by finding 6 instead.

`afterAll` detaches the receptions, deletes the order (cascading to lines and sheets), deletes
the receptions, deletes every journal, action_log, notification and tache row created above a
watermark taken in `beforeAll`, restores `nom_propose` and `fournisseur` from snapshots, puts
`_compteur` back to commande_2026=13 and batch=142, and empties `reception_seq`. Verified by
hand after the run: the baseline above.

---

## What I could not fix, and why

1. **`c_payer`'s own inverse is lossy.** It sets `ligne.batch` and `ligne.ref_cbdoo` on every
   line and its inverse restores only `date_creation_ligne` and `facture_presente`, so
   undoing a payment leaves the batches allocated and the `_compteur` batch counter
   advanced. It is not a dead end (re-paying overwrites both and the order moves on), only
   counter drift and a stale batch in between, and it is a forward RPC rather than a
   correction RPC, so it sits outside finding 4's stated scope. Worth a one-line fix in the
   next wave: the per-line `aussi` shape that `c_corriger_paiement` now uses is exactly what
   it needs.

2. **`verifier_cloture` closes orders too early.** Its line gate is
   `select bool_and(...) into v_ok from ligne where cmd_id = ...`, and `bool_and` **skips
   NULL inputs**. A line whose `pret_a_produire` is still null, meaning nobody has controlled
   it yet, contributes nothing to the aggregate instead of blocking it. So an order with
   three lines closes as soon as the first one is validated. I reproduced this while writing
   the tests: `h_valider_controle` on line 1 closed CMD-2026-014 outright, and the following
   `i_corriger` then refused with "Commande clôturée". This is a real defect, it is not one
   of the six findings I was sent to fix, and its twin `peutCloturer` in
   `src/domain/verdict.ts` is the other lane's file, so changing one without the other would
   break the "same code" property PLAN 4.2 relies on. `tests/inverses.test.ts` routes around
   it by using the spec's own step 79 gate (a parcel that carried samples keeps the order
   open until `ech_evaluer` runs) and says so in a comment at the line that does it. **Flag
   this to whoever owns the next wave**: the fix is `coalesce(bool_and(...), false)` plus a
   `count(*) filter (where pret_a_produire is null) = 0` clause, in both the SQL and the
   domain twin.

3. **Role literals inside the produits slice's guards.** `k_corriger_fiche`,
   `k_corriger_prix_proposes` and `k_corriger_prix_valides` read
   `app.role() <> 'Admin' and app.role() not in ('Gauthier', 'Karol', 'Lukasz')` after their
   `app.peut_modifier('K')` check. I carried them over verbatim because rewriting a guard is
   not a fix-wave change and the review did not flag them, but they are the shape decision C2
   argues against, and the orders slice already has the idiom that replaces them:
   `app.role_in(variadic role_app[])`, which is membership in a data-carried array rather
   than a comparison against a literal. Worth a sweep of its own.

4. **Findings 1, 3, 7, 8 and 11 to 16** are client-side or cross-cutting and belong to the
   other lane. Nothing in this migration set depends on them, with one ordering caveat the
   review already names: finding 4 had to land before the Retour button is wired, and it has.
