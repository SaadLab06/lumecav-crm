# Wave 11: "Votre partie est terminée", who is next

Asked for by the user on 2026-09-26, after walking CMD-2026-001 as Lukasz, then signing in as
LUMECAV on `/receptions/REC-2026-001` and not knowing what to do next:

> at the end of each person step, it's good to show a message that he is done, and who is the
> next to do the work or who handles the next steps so he does not get confused

This is a deliberate addition beyond the 1:1 mockup. The mockup has no such block.

## What changed

| File | Change |
|---|---|
| `src/domain/parcours.ts` | New pure helpers at the end: `suiteEtapes`, `ligneSuite`, `titreSuite`, `texteSuite`, and the types `EtapeSuite`, `ProchaineEtape`, `Suite`. No import added: the module stays dependency free for Deno and vitest. |
| `src/components/SuiteEtapes.tsx` | New component: the pale green block, plus the one-shot toast. |
| `src/components/index.ts` | Exports `SuiteEtapes`. |
| `src/index.css` | Five lines appended: `.block.suite` out of the existing `--ok-bg`, `--sel-line`, `--ok`, `--ink` tokens. No new colour. |
| `src/screens/transverse/Parcours.tsx` (U) | Block at the top, right under the header. |
| `src/screens/reception/ReceptionCommande.tsx` (G) | Block under the header of `ReceptionOuverte`, which only renders for a reception linked to an order. |
| `src/screens/commandes/FicheCommande.tsx` (C) | Block under the header. |
| `src/screens/reception/ControleQualite.tsx` (H) | Block under the header of one line's page. |
| `src/screens/reception/Etiquettes.tsx` (J) | Reverted in review: outside this lane's owned files. See "Review fixes". |
| `src/screens/produits/FichesProduit.tsx` (K) | Reverted in review: outside this lane's owned files. See "Review fixes". |
| `src/screens/transverse/MonPoste.tsx` (Q) | Empty state now reads "Rien à faire pour vous en ce moment : une tâche apparaîtra ici dès qu'on aura besoin de vous." on the person's own tab, "Rien à faire pour Karol en ce moment." on someone else's tab (Lukasz, Admin). |
| `tests/suite-etapes.test.ts` | 11 pure tests, no database. |

On G, C, H, J and K the block renders only when the screen is not embedded, because screen U
already shows its own copy above the embedded step.

## How it works

### The helper (pure, on the payload as the server sent it)

`suiteEtapes(etapes, role, statut)` takes the `EtapeRedigee[]` list exactly as
`supabase/functions/parcours` (or the local fallback, which runs the same `redige`) delivered
it, and returns:

- `aMoi`: the connected person still has a yellow step on this order. "Mine" is the same test
  screen U already uses for "can act here": `!x.externe && peutAgir(x.qui2, role)`, that is the
  step reached the client unredacted and its own `qui2` names the person.
- `prochaines`: every yellow step that is not the person's, in column order, each with its
  1-based number (the one U prints in "Étape N / total"), its index for the
  `/parcours/:id/etape/:idx` link, its title, and either the actor list or the waiting label.
  If nothing is yellow at all and the order is not finished, the next unfinished non-skipped
  step is named instead, flagged "(pas encore ouverte)".
- `terminee`: `Annulée`, or `Clôturée` with nothing yellow left. A `Clôturée` order can still
  have yellow product sheet, label or invoice steps (the Parcours keeps those open past the
  closure), so closure alone does not mean "nothing to do".

### Redaction (unchanged, and not widened)

Whether actors can be named is read from the payload, per step: an `externe` step carries no
`qui2`, so `acteurs` is `null` and the only thing shown is `attenteDe`, the same three-value
label the restricted bar already shows ("CBDOO", "LUMECAV ou CBDOO", "LUMECAV"). There is no
role name literal anywhere in the new code, and the Edge Function payload is untouched: the
helper cannot name what the server did not send. For a person who sees full detail (Lukasz,
Karol, Admin), `qui2` is present and the block names the actors with the usual `Who` chips.

### The component

`SuiteEtapes({ id })` reads the Parcours through `useParcours` (same query key as screen U, so
no second fetch on U), only when `peutVoir('U')` (Jay, who has no U, gets nothing). It renders
nothing while the person still has a yellow step.

The toast: a ref remembers `{ order id, aMoi }` from the previous data. When the same order
goes from `aMoi = true` to `aMoi = false` and this tab had a successful mutation in the last
30 s (read from the TanStack mutation cache inside the effect, never a clock in render), the
one-line message is toasted once. The ref starts empty, so the first render never toasts, and
it is keyed on the order id, so switching orders on U never toasts. If the click itself had
just put a toast up, ours is appended after it rather than erasing it. The mutation hooks
already call `invaliderParcours` through their shared invalidators (`invaliderTout` in
`src/hooks/reception.ts`, `invalidateCommande` in `src/hooks/commandes.ts`, and the calls in
`produits.ts`, `stock.ts`, `lecture.ts`), which refetches the active Parcours query, so the
transition is seen on the same screen the click happened on. H stays on its page after both
verdict buttons ("Valider le contrôle qualité" through `h_valider_controle` and
`h_proposer_nom`), so the toast fires there.

## The user's exact case, traced

CMD-2026-001 is only on the VPS; the local database has no such order, so the trace is on
paper through the code, and the same fixture is the first `describe` of
`tests/suite-etapes.test.ts`, run through `suivi` then `redige` exactly as the Edge Function
does. Assumed from the user's description: statut `Réception en cours`, mode `Devis` (opened
on a quote), paid, no invoice uploaded yet, one reception with its video and "échantillons :
non", both lines `présent`, analysis `Reçue OK` with a file, both ruled `Litige` by control.
The first line is a new product, so `h_proposer_nom` created its `fiche_produit` at
`Caractéristiques remplies` before the verdict (`0300_rpc_reception.sql`, line 928).

The list LUMECAV receives (printed from the real module):

```
 1 fait   externe Devis créé                       | En attente de CBDOO
 2 fait   externe Fournisseur validé               | En attente de CBDOO
 3 fait   externe Lignes validées                  | En attente de CBDOO
 4 fait   externe Vérifiée                         | En attente de CBDOO
 5 fait   externe Payée                            | En attente de CBDOO
 6 fait   externe Expédiée                         | En attente de CBDOO
 7 fait   detail  Colis reçu REC-2026-001          | LUMECAV
 8 fait   detail  Vidéo REC-2026-001               | LUMECAV
 9 fait   detail  Échantillons REC-2026-001        | LUMECAV
10 fait   detail  [Amnesia] Présent / absent       | LUMECAV
11 fait   detail  [Amnesia] Analyse fournisseur    | LUMECAV/Karol
12 fait   detail  [Amnesia] Contrôle qualité       | LUMECAV
13 JAUNE  externe [Amnesia] Litige tranché         | En attente de CBDOO
14 JAUNE  externe [Amnesia] Nom validé             | En attente de CBDOO
15..20    externe [Amnesia] Fiche rédigée .. Terminé | En attente de CBDOO
21 fait   detail  [Lemon Haze] Présent / absent    | LUMECAV
22 fait   detail  [Lemon Haze] Analyse fournisseur | LUMECAV/Karol
23 fait   detail  [Lemon Haze] Contrôle qualité    | LUMECAV
24 JAUNE  externe [Lemon Haze] Litige tranché      | En attente de CBDOO
25 JAUNE  externe Facture reçue                    | En attente de CBDOO
26        externe Clôturée                         | En attente de CBDOO
```

Why each of LUMECAV's steps is no longer yellow (`dispoDe` returns false once `fait`):

- 7 `colis`: always `fait` once the reception exists.
- 8 `video`: `fait = !!r.video`, and the video is set.
- 9 `ech`: `fait = echOK(r)`, and `ech_colis = { oui: false }` makes it true.
- 10 and 21 `presence`: `fait = !!l.presence`, both `présent`.
- 11 and 22 `analyse`: `fait = analyseFaite(l)`, `Reçue OK` with a file.
- 12 and 23 `controle`: `fait = !!l.pret_a_produire`, both `Litige`. This is also why every
  control on G is greyed and "Contrôler" is disabled: `controlable(l)` needs no verdict yet.
- No `etiquettes` step (only for `Prêt à produire`), no `ech_eval` step (no samples).

So `suiteEtapes(payload, 'LUMECAV', 'Réception en cours')` gives `aMoi = false`, and the block
on G (and on U) reads (title as corrected in review, see "Review fixes"):

> **Rien à faire pour vous sur cette commande pour l'instant.**
> Étapes suivantes :
> 13 · [Amnesia] Litige tranché, en attente de CBDOO
> 14 · [Amnesia] Nom validé, en attente de CBDOO
> 24 · [Lemon Haze] Litige tranché, en attente de CBDOO
> 25 · Facture reçue, en attente de CBDOO

The dispute ruling (screen I, Litiges, Lukasz's) is the first line. LUMECAV is not told it is
Lukasz: the redacted bar only carries "En attente de CBDOO", and so does the block. Each line
links to that step of the Parcours, where U already shows LUMECAV the orange "Litige en cours,
Appelle CBDOO pour le régler." panel on step 13. The step titles use the line's
`ref_fournisseur` as stored on the VPS, so the exact bracketed name may differ from "Amnesia".

For the other roles on the same order, the block does not show, because each still has a
yellow step: Lukasz (13 and 24, the rulings), Gauthier (14, the name). Karol's only yellow step
is 25, the invoice, which review made secondary: he now sees the block, titled "Rien d'urgent
pour vous sur cette commande pour l'instant.", with the invoice listed under it. With the
invoice in, his block names "13 · [Amnesia] Litige tranché, par Lukasz",
"14 · [Amnesia] Nom validé, par Gauthier", "24 · [Lemon Haze] Litige tranché, par Lukasz".

## Screens covered, and the ones left out

| Screen | Covered | Why |
|---|---|---|
| U Parcours | yes | The one screen every role works an order from. Covers I (Litiges), the sample evaluation (step 79) and everything else embedded in U. |
| G Réception de commande | yes | The user's screen. Video, samples, presence and analysis end here. |
| C Fiche commande | yes | Verification, payment, shipping and invoice end here (Karol, Lukasz). |
| H Contrôle qualité | yes | LUMECAV's verdict ends here, which is the user's exact transition. |
| J Étiquettes | no (reverted in review) | Not an owned file of this lane; U covers the step. Follow-up below. |
| K Fiches produit | no (reverted in review) | Not an owned file of this lane; U covers the step. Follow-up below. |
| Q Mon poste | empty state only | Plain "nothing for you right now" line. |
| I Litiges | no | A cross-order list; Lukasz's litige task opens the Parcours (U), which is covered. |
| O Noms proposés | no | Not the end of anyone's part: the verdict comes after, on H. |
| F Fiche colis | no | A parcel not linked to an order has no order to report on; U covers its own list. |
| L Stock, M Mouvements, N Scan, P Box | no | Phase D and E are not steps of the derived Parcours (it ends at "Clôturée" and the product sheet), so there is no "next step" to derive there. |

## Gates

- `npx tsc --noEmit`: exit 0, no errors.
- `npx eslint` on the 11 touched source and test files: exit 0, no issues.
- `./node_modules/.bin/vitest run tests/suite-etapes.test.ts`: 11 passed (11). Together with
  `tests/parcours.test.ts`: 55 passed (55), so the existing Parcours module is unchanged.
- Proving the guard fails, twice, each restored before the next:
  1. `aMoi` computed without `x.dispo` (counting LUMECAV's finished steps as still theirs):
     5 failed, 6 passed, including "LUMECAV has no yellow step left" (`expected true to be
     false`).
  2. `acteurs` filled on a redacted step (`[...(x.qui2 ?? ['Lukasz'])]`): 2 failed, including
     "a restricted viewer gets the redacted bar only" (`expected [ 'Lukasz' ] to be null`).
- Em dash scan (U+2014) over every touched file: 0 hits.
- `npm run edge:sync`: not run. The local `supabase_edge_runtime_Lumecav` container has been
  stopped for two days (`Exited (137)`), and starting stack containers is orchestrator-only.
  The Edge Function does not call the new helpers and its payload is unchanged, so nothing it
  serves changes; the sync only refreshes the container's copy of `src/domain/`. Run it once
  the runtime is up. No migration, no Edge Function redeploy needed for this feature.

## Open questions

1. Resolved in review: a "Facture reçue" that is not late is now secondary, as in `indexU`.
   See "Review fixes".
2. A new product's "Nom validé" (Gauthier) is yellow even while its line is in Litige, because
   `dispoDe` case `fiche` does not look at the dispute. This predates wave 11 and matches the
   mockup, but it means Gauthier gets a task on a product that may go back to the supplier.
3. The toast lasts 2.6 s (the mockup's fixed duration), so it names only the first next step
   and counts the rest; the block on screen lists all of them.

## Review fixes

Six findings from independent review. Each was checked against the code first; all six were
real. Five were fixed in the helper and component. The sixth (files outside the lane) was
fixed by reverting.

### 1. The title claimed "your part is over" whenever nothing was yellow right now (high, three findings)

Confirmed: `suiteEtapes` only looked at the viewer's yellow steps. Karol after "Prix proposés"
was told his part was over while "En ligne" and "Terminé" (qui2 Karol) were still ahead.
LUMECAV on a quote was told its part was over before any parcel existed. Lukasz on a
standalone parcel was told the same although he has no step there.

Fix, in `src/domain/parcours.ts`, from the viewer's own unredacted steps only (nothing is
widened, no role literal):

- `participe`: at least one step of the order, done or not, is the viewer's. When there is
  none, the component renders nothing (unless the order is annulled or closed). This covers
  Gauthier on an order with no new product, and Lukasz or Karol on a standalone parcel.
- `finie` (the only case that says "Votre partie est terminée pour cette commande.") needs
  all three conditions:
  - `aFait`: the viewer has done at least one step.
  - `!aVenir`: none of the viewer's steps is still open, whether yellow or not reachable yet.
  - `!enSuspens`: nothing pending can still create steps. That means no open quality
    control, no open dispute ruling (the `litige` flag survives redaction), and no open
    redacted step, because a redacted step's kind is unknown to the client.
- Otherwise the title is "Rien à faire pour vous sur cette commande pour l'instant." (or "sur
  ce colis"), and the next steps are still listed.

For the user's REC-2026-001 case, LUMECAV now reads "Rien à faire pour vous sur cette commande
pour l'instant.", as the reviewer asked. Two dispute rulings are open, and a "Prêt à produire"
ruling would open "Étiquettes" for LUMECAV. The `enSuspens` rule treats every open redacted
step as uncertain, so LUMECAV and Gauthier are never told their part is over while "Facture
reçue" or "Clôturée" is still open. That is deliberate: stock placement ("à ranger" on L)
comes after the labels and lies outside the derived Parcours. The order's own "Commande
clôturée : plus rien à faire." still ends it.

### 2. A missing invoice hid the Lukasz to LUMECAV handoff (high and medium, two findings)

Confirmed: "Facture reçue" (qui2 Karol and Lukasz) is yellow from the moment of payment
(`dispoDe` case `facture`). So after "Payée", with no invoice yet, neither Lukasz nor Karol
ever got the block or the toast. That is exactly the transition the user walked.

Fix: a "Facture reçue" that is not late is secondary, the same rule `indexU` already applies
to the landing (`kind === 'facture' && !retard`). `kind` and `retard` reach the client only on
the viewer's own unredacted steps, so nothing is widened. It does not count towards `aMoi`,
it is returned in `secondaires`, and the block lists it under the next steps as "Sans urgence,
il vous reste aussi : 25 · Facture reçue", with a link. The title then reads "Rien d'urgent
pour vous sur cette commande pour l'instant." Clicking "Payée" now flips `aMoi` from true to
false, so the toast fires: "Rien d'urgent pour vous sur cette commande pour l'instant. Étape
suivante : 7 · Colis reçu, par LUMECAV." Open question 1 is resolved this way.

The fallback "next unfinished step" no longer picks the viewer's own yellow secondary step,
so the invoice is never listed twice.

### 3. J and K were edited outside the lane's owned files (medium)

Confirmed: `src/screens/reception/Etiquettes.tsx` and `src/screens/produits/FichesProduit.tsx`
are not in this lane's contract. The two insertions (the import and the block) were removed
with Edit, and both files now show no diff against HEAD. Screen U, which every "Mon poste"
task opens, still shows the block above the embedded J and K steps.

Follow-up for the orchestrator: if the block is wanted on the standalone J page
(`/etiquettes/:ligneId`, one line) and the standalone K sheet page, add
`<SuiteEtapes id={cmd_id} />` under the header when not `embedded`, in whichever lane owns
those files.

### Files touched by the review fixes

| File | Change |
|---|---|
| `src/domain/parcours.ts` | `EtapeSuite` gains optional `kind`, `retard`, `litige`, all already in `EtapeRedigee`. `Suite` gains `secondaires`, `participe`, `finie`. `suiteEtapes` and `titreSuite` changed as above. Still additive: no existing function touched. |
| `src/components/SuiteEtapes.tsx` | Hidden when `!participe` (unless the order is finished). Lists `secondaires`. Doc comment updated. |
| `src/screens/reception/Etiquettes.tsx`, `src/screens/produits/FichesProduit.tsx` | Back to HEAD. |
| `tests/suite-etapes.test.ts` | 3 expectations updated to the new titles, 9 tests added (20 in total). |

New tests are the reviewers' probe cases, each run through `suivi` then `redige`:

- Karol after "Prix proposés" (sheet at "Photos OK", labels done, invoice in): not "terminée".
- LUMECAV at "Devis reçu" and at "Vérifié": not "terminée", neutral title.
- Gauthier on an order with no new product: `participe` false, no block.
- Lukasz on a standalone parcel: `participe` false. LUMECAV on the same parcel: yellow.
- Lukasz and Karol right after "Payée" with no invoice: block shows, first next step is
  "Colis reçu" by LUMECAV, invoice listed as secondary. At "Vérifié", Lukasz's `aMoi` is
  true, so the click produces the true to false transition that fires the toast.
- Karol after "Prix proposés" with no invoice: block shows, invoice secondary.
- A positive case: Karol with every line ruled and the invoice in, only LUMECAV's labels
  left, reads "Votre partie est terminée pour cette commande."
- LUMECAV after every label, and Gauthier after "Fiche rédigée" while another new line is
  still in control: never "terminée".

### Gates after the review fixes

- `npx tsc --noEmit`: exit 0, no errors.
- `npx eslint` on the lane's source files, the two reverted files, and the test file: exit 0,
  no issues.
- `./node_modules/.bin/vitest run tests/suite-etapes.test.ts tests/parcours.test.ts`: 64
  passed (20 + 44).
- Proving the guards fail, five mutations, each applied and restored in the same command
  (the file was byte-identical afterwards):
  1. Invoice not secondary (`toujoursAMoi = jaunesAMoi.length > 0`): 3 failed.
  2. `finie` ignores `aVenir`: 2 failed, including "Karol after Prix proposés".
  3. `finie` ignores `enSuspens`: 2 failed, including the REC-2026-001 LUMECAV case.
  4. `enSuspens` ignores redacted steps: 1 failed ("never tells LUMECAV or Gauthier").
  5. `participe` always true: 2 failed (Gauthier with no new product, Lukasz on a parcel).
- Em dash scan (U+2014) over every touched file: 0 hits.
- No migration in this lane, so nothing to re-apply.
