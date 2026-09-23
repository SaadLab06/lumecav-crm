# Wave 8 code review (wave 7 changes)

**Verdict: PASS.**

Reviewer lane. Nothing under `src/`, `supabase/` or `tests/` was modified by this pass. No
`supabase db reset`, `start` or `stop` was run, `vitest` was not run, and every database
query below was a SELECT or ran inside a transaction that was rolled back. The database is
still at the clean seeded baseline.

Wave 7 closes the blocker (NEW-1) and the three functional findings (NEW-2, NEW-3, NEW-4),
plus the two fidelity slips W6-9 and W6-10. All four NEW findings are genuinely closed.
Two new findings, neither blocking.

---

## NEW-1 to NEW-4: closure status

| Finding | Status | Evidence |
|---|---|---|
| NEW-1 (blocker: LUMECAV reads 0 rows) | **closed** | Three security definer views added in 0705. All 28 direct `.from('commande')` / `.from('ligne')` / `.from('avoir')` calls moved to the `_lisible` views. Grep for `.from('commande')`, `.from('ligne')`, `.from('avoir')` in `src/` returns zero matches outside the views. Five new RLS tests assert rows present, money absent, and were proved to fail by re-introducing the row denial. Views owned by `postgres`, `security_invoker = false`, granted SELECT only to `authenticated`, no grant to `anon` or `public`. |
| NEW-2 (stock invalidation) | **closed** | `src/hooks/stock.ts:643` calls `invaliderParcours(client)` inside `useInvalidateStock`, which feeds all 18 stock mutations. `invaliderParcours` at `transverse.ts:65-71` invalidates `CLE_PARCOURS_TOUS`, `CLE_PARCOURS_LISTE`, `CLE_SUIVI`, `CLE_TACHES` and `CLE_RETOUR`. |
| NEW-3 (bool_and skips NULL) | **closed** | `0705:90-96` wraps the per-line expression in `coalesce(..., false)`. An uncontrolled line now contributes `false` instead of being dropped, which matches `verdict.ts` `peutCloturer` if-not-reglee-return-false. The `v_ok is not true` guard at line 99 still catches zero-row orders. |
| NEW-4 (verifier_cloture wrapper) | **closed** | 0705 renames the 0702 wrapper to `verifier_cloture_client` and the impl back to `verifier_cloture`. Live: `verifier_cloture_impl` no longer exists. `verifier_cloture` is revoked from `authenticated`, `anon` and `public` (line 113); only `postgres` and `service_role` hold EXECUTE. `verifier_cloture_client` is granted to `authenticated` (line 127) and delegates with `perform public.verifier_cloture(p_cmd_id)` (line 122). The four internal callers in 0300 resolve `verifier_cloture` by name at runtime and now reach the shared path directly, with no hidden assertion gate. Tracing (`app.tracer`) lives inside `verifier_cloture` at line 108, so a closure is recorded however it was triggered. Client at `reception.ts:739` correctly calls `verifier_cloture_client`. |

## W6-9 and W6-10: closure status

| Finding | Status | Evidence |
|---|---|---|
| W6-9 (window.location.hash under createBrowserRouter) | **closed** | `Stock.tsx:531` now calls `navigate('/parcours/nouvelle')` via `useNavigate()` (imported at line 469). |
| W6-10 (batch emplacement condition inverted) | **closed** | `useLigneBatch` at `stock.ts:501-505` fetches the reference emplacement via a second query on `reference` by `ref_cbdoo`. `Stock.tsx:832` renders `ligne.emplacement` with a fallback to the muted prompt, so the stored value displays when present and the placeholder displays when absent. |

---

## The three security definer views

### Column redaction

Verified column by column against the wave 4 finding 2 list:

| Sensitive column | Table | View | Redaction |
|---|---|---|---|
| `montant` | `commande` | `commande_lisible:163` | `case when app.peut_voir('A')` |
| `iban_lu` | `commande` | `commande_lisible:164` | `case when app.peut_voir('A')` |
| `devis_fichier` | `commande` | `commande_lisible:165` | `case when app.peut_voir('A')` |
| `facture_fichier` | `commande` | `commande_lisible:166` | `case when app.peut_voir('A')` |
| `preuve_virement` | `commande` | `commande_lisible:167` | `case when app.peut_voir('A')` |
| `prix_achat_g` | `ligne` | `ligne_lisible:179` | `case when app.peut_voir('A')` |
| `montant` | `avoir` | `avoir_lisible:198` | `case when app.peut_voir('A')` |

Every money and file column named in wave 4 finding 2 is redacted. No other money column
exists in these three tables. `avoir.fichier` (the credit note document) is not redacted;
this is correct because screen C grants LUMECAV `voir`, and a credit note with no document
link looks broken.

### Ownership, grants, search_path

- All three views owned by `postgres`.
- `security_invoker = false` (they run as owner, bypassing base table RLS).
- `revoke all ... from public, anon, authenticated` then `grant select ... to authenticated`.
- No INSERT, UPDATE or DELETE grant on any view.
- The base table policies stay as 0703 left them: `commande_select` and `ligne_select` gate
  on `app.peut_voir('A')`, `avoir_select` on `app.peut_voir('A')`. Writes go to the base
  tables under their own `peut_modifier` policies.
- All columns in each base table are present in the corresponding view (35/35 for
  `commande`, 44/44 for `ligne`, 8/8 for `avoir`). No column dropped, no column added.

### No write wrongly pointed at a view

Grep for `.update(`, `.insert(`, `.delete(`, `.upsert(` after `commande_lisible`,
`ligne_lisible` or `avoir_lisible` in `src/`: zero matches. All writes go to base tables.

---

## New findings

### R8-1. Embedded joins from views resolve against base tables, losing fournisseur name for LUMECAV
**Severity: medium.**

`src/hooks/stock.ts:232` reads `ligne_lisible` with an embedded join
`commande:cmd_id ( fournisseur:fournisseur_id ( nom ) )`. PostgREST resolves this through the
FK `ligne.cmd_id -> commande.id`, which joins against the base `commande` table, not
`commande_lisible`. The base `commande` SELECT policy gates on `app.peut_voir('A')`, which
LUMECAV lacks. Verified live: a SQL join of `ligne_lisible` to `commande` as LUMECAV returns
null for all `commande` columns.

The code handles this gracefully with optional chaining (`commande?.fournisseur?.nom` with
a fallback to empty string at line 238 and line 517), so the stock screens do not crash.
LUMECAV sees the stock rows but with empty fournisseur names. Same pattern at `stock.ts:494`
(`useLigneBatch`).

**Fix.** Replace the embedded `commande:cmd_id(...)` join with a separate
`.from('commande_lisible')` query for the fournisseur names, the way `reception.ts` already
does its joins as two queries. PostgREST cannot redirect an FK-based embed from a view to a
different view.

### R8-2. Embedded join in produits.ts reads ligne through base table, will crash for Gauthier when fiche_produit rows exist
**Severity: high (dormant, becomes spec-breaking when fiche_produit rows are created).**

`src/hooks/produits.ts:66-71` reads `fiche_produit` with an embedded join
`ligne:ligne_id ( ... commande:cmd_id ( ... ) )`. This resolves against the base `ligne`
table, whose SELECT policy gates on `app.peut_voir('A')`. Gauthier has `K=modifier`
(can read `fiche_produit`) but `A=rien` (`peut_voir('A')=false`), so the `ligne` embed
comes back null. `aplatir()` at line 127 accesses `f.ligne.id` without a null guard, which
throws.

This is pre-existing from 0703 (wave 5), not introduced by wave 7. It is dormant because the
seeded baseline has zero `fiche_produit` rows. Verified by inserting a test row in a rolled
back transaction: Gauthier reads the `fiche_produit` row but gets null for the `ligne` embed.

Wave 7 moved all 28 direct `.from('commande')` and `.from('ligne')` reads to the views but
did not address embedded joins inside other tables. `produits.ts` was not touched by wave 7.

**Fix.** Either restructure `useFichesProduit` to do a separate `.from('ligne_lisible')` query
for the line data, or create a `fiche_produit_lisible` view that includes the needed `ligne`
columns directly, avoiding the embedded join. The separate query approach is consistent with
how `reception.ts` handles its joins.

---

## Positive observations

- The view design is clean. `security_invoker = false` is the correct setting: the view
  runs as its owner (`postgres`), bypasses the base table RLS that would block LUMECAV, and
  redacts per column through `app.peut_voir('A')`. The `case when` expressions are uniform
  and the five sensitive columns match the wave 4 finding exactly.

- The `verifier_cloture` / `verifier_cloture_client` split is well structured. The rename
  is idempotent (guarded by a `do` block checking for `verifier_cloture_impl`), the revoke
  is total (`from public, anon, authenticated`), and the client wrapper delegates with a
  fully qualified `public.verifier_cloture` call rather than a bare name. This prevents the
  runtime name resolution problem that caused NEW-4 in the first place.

- The `coalesce(..., false)` fix for NEW-3 is the minimal correct change: it affects only
  the SQL twin (the TypeScript twin was already correct) and preserves the `v_ok is not true`
  zero-row guard.

- The five new RLS tests assert the direction the suite was missing (rows present, money
  absent) and were proved to fail, which is the standard HANDOFF demands after the wave 5
  incident where 268 green tests hid a spec-breaking regression.

- The `invaliderParcours` addition to the stock slice is one line in the right place,
  backed by a comment explaining what it invalidates and why.

- The `.returns<T>()` annotations on every view read site are load bearing and correctly
  documented at HANDOFF:76-77.

---

## Recommendation

**PASS with two carried findings.**

R8-1 (medium) degrades LUMECAV stock screens by showing empty fournisseur names. It does
not crash and does not leak sensitive data. R8-2 (high, dormant) will crash Gauthier screen
K when the first `fiche_produit` row is created. Both are embedded join issues that the
28-site view migration did not cover, because PostgREST resolves FK-based embeds against
the base table even when the parent query goes through a view.

Neither blocks wave 8. R8-2 should be fixed as part of wave 8 item 6 (the C2 and quality
pass), before any test run creates `fiche_produit` rows. R8-1 can go with it or with the
fidelity backlog.

All four NEW findings and both W6 functional slips are genuinely closed.