# Wave 12: name the next person in the "who is next" block

Asked for by the user on 2026-09-26, after the wave 11 block told LUMECAV only "en attente de
CBDOO" on every next step of REC-2026-001:

> i think its good to know who is the next user who gonna do the action

Their examples: "13 · [Amnesia] Litige tranché, par Lukasz", "14 · [Amnesia] Nom validé, par
Gauthier", "32 · Facture reçue, par Karol ou Lukasz".

This deliberately relaxes the spec's restricted view ("LUMECAV and Gauthier see other people's
steps only as a bar: number, dot, title, and En attente de CBDOO; never files, who, when,
amounts") for **one thing only**: the role name(s) expected to act on a step that is not done
yet. Everything else stays stripped.

## The rule, as implemented

| Redacted step (LUMECAV or Gauthier, someone else's step) | Before | Now |
|---|---|---|
| Still to do (neither `fait` nor `sautee`) | bar fields only | bar fields **plus `qui2`**, the expected role(s) |
| Done | bar fields only | bar fields only (unchanged) |
| Skipped (`sautee`, e.g. "Expédiée") | bar fields only | bar fields only (unchanged) |

The bar fields are `numero`, `etape`, `fait`, `attente`, `attenteDe`, `externe`, `bloque`,
`sautee`, `dispo`, `litige`. Still never sent for someone else's step: `qui` (who did it),
`quand`, `detail` (files, amounts, comments), `lien`, `kind`, `retard`, `prerequis`, `ligneId`,
`receptionId`, `correction`, `livraisonAttendue`, `tracking`. A done step keeps no actor at all,
not even the expected one, because on a done step that reads as "who did it".

`qui2` was reused rather than a new field because it already means "who may act on this step"
everywhere in the module, and every consumer that reads it on a payload step is guarded:

- `Parcours.tsx` `peutAgirIci = !x.externe && peutAgir(x.qui2, role)`, and `LigneDetail`
  returns on `x.externe` before reading `qui2`. The **Parcours bar keeps printing "En attente de
  CBDOO"** exactly as the spec says; only the block changes.
- `suiteEtapes` `aMoi = !x.externe && peutAgir(...)`, unchanged.
- `etapeParDefaut` (`src/hooks/transverse.ts`, used for reception payloads that carry no
  `defaut`) runs `indexU` on the payload's `qui2`. A redacted step is by definition one where
  `peutAgir(qui2, role)` is false (`estExterne`), so whether `qui2` is present or empty gives
  the same landing step.
- `Suivi.tsx` (T) reads `qui`, not `qui2`, and T is Lukasz and Admin only.

One subtle case checked: `verif` has `qui2 = ['Lukasz']` when a problem is signalled and
`['Karol', 'Lukasz']` otherwise, so the expected actors of a pending verification hint at a
problem. That is not new information: `bloque` (same condition) was already in the bar.

## What changed

| File | Change |
|---|---|
| `src/domain/parcours.ts` | `redige`: a redacted step that is neither done nor skipped keeps `qui2` (a copy). New constant `ACTEUR_AUTOMATIQUE`. `ProchaineEtape.acteurs` is now read from `qui2` for every viewer, minus Admin (`ACTEUR_TOTAL`) and minus the automatic actor; new field `automatique`. New exported helper `quiSuite` ("par X", "par X ou Y", "automatiquement", else "en attente de ..."), used by `ligneSuite`. Doc comments on `EtapeRedigee`, `EtapeSuite`, `ProchaineEtape`, `suiteEtapes` updated. Still no import: the module stays dependency free for Deno. |
| `src/components/SuiteEtapes.tsx` | Unchanged structure: persons still render as `Who` chips after "par"; when nobody is named it prints `quiSuite(p)`, so "automatiquement" for "Clôturée" and the old waiting label for a payload without `qui2`. Doc comment updated. |
| `supabase/functions/parcours/index.ts` | Header comment only: states the relaxation at the enforcement point. No code change; it already serves whatever `redige` returns. |
| `tests/suite-etapes.test.ts` | The wave 11 test "no actor name anywhere" replaced by the new rule; two new tests on the block; a new `describe` guarding the redacted payload (3 tests). 24 tests in the file. |
| `tests/parcours.test.ts` | `redige` tests: a done redacted step has no `qui2`; a new test that a to-do redacted step carries exactly the bar plus `qui2`. 45 tests in the file. |

No migration, no SQL, no role literal in any permission check (C2): the filters are on the
named constants `ACTEUR_TOTAL` and `ACTEUR_AUTOMATIQUE`, for display only.

## What the user will see

Signed in as LUMECAV on the REC-2026-001 case (fixture of `tests/suite-etapes.test.ts`, run
through `suivi` then `redige` exactly as the Edge Function does):

> **Rien à faire pour vous sur cette commande pour l'instant.**
> Étapes suivantes :
> 13 · [Amnesia] Litige tranché, par Lukasz
> 14 · [Amnesia] Nom validé, par Gauthier
> 24 · [Lemon Haze] Litige tranché, par Lukasz
> 25 · Facture reçue, par Karol ou Lukasz

(The fixture has one new product; on the live order both lines are new, so the live block also
lists "25 · [Lemon Haze] Nom validé, par Gauthier" and the invoice is step 32, as in the
screenshot.) The toast reads "... Étape suivante : 13 · [Amnesia] Litige tranché, par Lukasz
(+ 3 autres)." When only the closure is left: "N · Clôturée, automatiquement (pas encore
ouverte)". Admin is never listed.

## Tests, and the guards seen failing

`./node_modules/.bin/vitest run tests/suite-etapes.test.ts tests/parcours.test.ts`:
**69 passed (69)** (24 + 45), before and after the mutations below.

New guards:

1. "a restricted viewer is told who takes each next step": the four exact lines above for
   LUMECAV, the three next steps with their actors for Gauthier, and `attenteDe` still "CBDOO"
   (the bar is unchanged).
2. "never lists Admin, and Clôturée happens by itself": LUMECAV and Karol both get
   "Clôturée, automatiquement"; a hand-built step with `qui2: ['Admin', 'Lukasz']` gives
   "par Lukasz".
3. Redacted payload, on a fixture that really holds dates, files, amounts and actors on the
   redacted steps (asserted first, on the full view, so the checks are not vacuous):
   - a done or skipped redacted step has exactly the bar keys; a to-do one has exactly the bar
     keys plus `qui2`, whose values are role names only;
   - the redacted steps' JSON contains no ISO date, no file path or extension, no "€", and a
     done redacted step contains no role name at all (not who did it, not who could have).
4. `parcours.test.ts`: "Payée" (done) has no `qui2`; "Facture reçue" (to do) has exactly the
   bar plus `qui2: ['Karol', 'Lukasz']` for both LUMECAV and Gauthier.

Each mutation applied to `src/domain/parcours.ts`, run, then restored (md5 identical after):

| Mutation | Result |
|---|---|
| M1: keep `qui2` on done and skipped redacted steps too | 3 failed (both payload guards, and "retire qui, quand...") |
| M2: also send `quand` on a to-do redacted step | 2 failed (key whitelist in both files) |
| M3: back to wave 11, no `qui2` on any redacted step | 4 failed (the user's lines, Clôturée, both whitelists) |
| M4: stop filtering Admin | 1 failed ("never lists Admin") |
| M5: print the automatic actor as a person | 1 failed ("Clôturée happens by itself") |

## The local Edge Function, checked as LUMECAV and Gauthier

`npm run edge:sync` copied `src/domain` into `supabase_edge_runtime_Lumecav` (the new
`redige` line confirmed inside the container). Then, through the proxy
`http://127.0.0.1:55921`, signed in with the seeded test accounts (`/auth/v1/token`) and
POSTed `{ "id": ... }` to `/functions/v1/parcours`. Every redacted step's keys were compared
with the bar list; "extra keys" is what a step carries beyond the bar.

LUMECAV, CMD-2026-013 (Expédié):

```
 1 externe fait   Devis créé                     extra keys []
 2 externe fait   Fournisseur validé             extra keys []
 3 externe fait   Lignes validées                extra keys []
 4 externe fait   Vérifiée                       extra keys []
 5 externe fait   Payée                          extra keys []
 6 externe fait   Expédiée                       extra keys []
 7 detail  afaire Colis reçu
 8 detail  afaire [Tarmac] Présent / absent
 9 detail  afaire [Tarmac] Analyse fournisseur
10 detail  afaire [Tarmac] Contrôle qualité
11 externe afaire Facture reçue                  extra keys ["qui2"] qui2=["Karol","Lukasz"]
12 externe afaire Clôturée                       extra keys ["qui2"] qui2=["Automatique"]
HTTP 200, 12 steps, 0 unexpected redacted step(s)
```

Gauthier on the same order: steps 1 to 6 bar only; 7 to 12 bar plus `qui2` (`["LUMECAV"]`,
`["LUMECAV","Karol"]` on the analysis, `["Karol","Lukasz"]`, `["Automatique"]`); 0 unexpected.
LUMECAV on CMD-2026-009 (Clôturée): "Facture reçue" and "Clôturée" are done, bar only.

So the payload of a not-done step of someone else carries the actor and nothing more.

## Note (not changed): "Nom validé" is yellow for Gauthier during a Litige

**Still the case.** `dispoDe` case `fiche` (`src/domain/parcours.ts`) returns
`f.statut === 'Caractéristiques remplies'` for "Nom validé" and never looks at the line's
`pret_a_produire`. The mockup v31 (`crm-lumecav-maquette-31.html`, the highest version in
Downloads) has the identical rule. `h_proposer_nom` creates the sheet at "Caractéristiques
remplies" before the verdict, so on REC-2026-001 both new products' "Nom validé" steps are
yellow for Gauthier while their lines are in Litige. The existing tests pin it: "several steps
are yellow at once" lists `[Amnesia] Nom validé` as yellow, and "whoever still has a yellow
step sees no block" has Gauthier's `aMoi` true on that order. With this wave LUMECAV now reads
"Nom validé, par Gauthier" on a product that may still go back to the supplier. Whether the
name should wait for the ruling is Lukasz's call.

## Deploy notes (for the orchestrator)

- The VPS Edge Function must get the new `src/domain/parcours.ts` for the names to appear for
  LUMECAV and Gauthier; the frontend build must get it for the block to read them.
- Either order is safe. New frontend with the old function: redacted steps have no `qui2`, so
  the block falls back to "en attente de CBDOO". Old frontend with the new function: the old
  block ignores `qui2` on redacted steps (it tested `externe`), and the bar never read it.
- No migration.

## Gates

- `npx tsc --noEmit`: no errors.
- `npx eslint src/domain/parcours.ts src/components/SuiteEtapes.tsx supabase/functions/parcours/index.ts tests/suite-etapes.test.ts tests/parcours.test.ts`: no issues.
- vitest, the two files: 69 passed. DB-backed suites not run (other lanes use the shared local
  database; none of them reads `redige`).
- Em dash scan (U+2014) over every touched file and this report: 0 hits.

## Open questions

1. The Parcours bar right under the block still says "En attente de CBDOO" while the block now
   names the person. That follows the brief (spec kept for the bar), but the two can look
   inconsistent on the same screen. Should the bar name the expected role too?
2. The spec's restricted-view rule in `CLAUDE.md` ("never ... who") is now relaxed for the
   expected actor of a pending step. It may be worth recording in `docs/changelog.md` or
   PLAN.md as an owner decision, so a later review does not flag it as a leak.
3. "Nom validé" during a Litige (above): leave as the mockup has it, or hold the name step
   until the ruling is "Prêt à produire"?
