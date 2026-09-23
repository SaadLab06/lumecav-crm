# Wave 8, fix lane A: W6-1, W6-2, W6-3 and U6

Scope: screen C (Commandes) items W6-1 to W6-3 from `docs/verification-wave8.md` section 2,
and U6 (screen U embeds one block per step) from section 3, under the orchestrator's design
decision: no change to `EtapeRedigee`, `src/domain/parcours.ts` or the Edge Function; the
blocks take ids and fetch with the hooks the parent screens already use.

Gates run by this lane: `npx eslint` on every touched file clean; `npx tsc --noEmit` has zero
errors in this lane's files (it was fully clean after my last edit; a final run shows three
TS2554 errors in `tests/parcours.test.ts` lines 778, 790, 796, from another lane's in-flight
signature change, not from this lane).
No vitest, no database command, no rendering. No em dash in any touched file.

## Files touched

| File | Nature |
|---|---|
| `src/screens/commandes/FicheCommande.tsx` | C split into five exported blocks, W6-1, W6-2, W6-3 |
| `src/screens/reception/ReceptionCommande.tsx` | three exported U wrappers around G's existing blocks |
| `src/screens/transverse/EcranEtape.tsx` | one block per step kind, missing strings, `Choisir le nom` wrapper |
| `src/hooks/commandes.ts` | `useReceptionsCommande`, `useDerniersPrix` |
| `src/hooks/reception.ts` | `useFEchNombre`, `usePasRecu` (both need an RPC, see below) |

Not touched: `CommandesAttendues.tsx`, `Litiges.tsx`, `ControleQualite.tsx`,
`NomsProposes.tsx`, `NouvelleCommande.tsx`, `Receptions.tsx`. Where the mockup calls a whole
screen's render from `renderEtapeU` (`renderB`, `renderRelier`, `renderH`, `renderO`,
`renderI`), those screens already render exactly that when embedded, so U keeps reaching
them through `Embarque` and their `peutVoir` gates stay in force.

## W6-1: 4th column in the C1 prices table

- `FicheCommande.tsx:1110`: header `dernier Prix d'achat / g connu` between `Prix d'achat / g lu`
  and `Résultat` (mockup 1759).
- `FicheCommande.tsx:1116-1123`: third cell, the last known price or
  `<span class="muted">jamais acheté</span>` (mockup 1760). Empty while the lookup loads, so
  "jamais acheté" never flashes on a reference that has a price.
- `hooks/commandes.ts:203` `useDerniersPrix(c)`: the stored `comparaisons.prix[]` has no
  `dernier` field (`b3_valider_lignes` in `0200_rpc_commandes.sql` stores `ligne_id, ref,
  prix, res` only), and this lane may not write SQL. The hook re-derives it the way the
  mockup's `dernierAchat` (helpers 158) and `app.dernier_achat` do: same supplier, same Réf.
  Fournisseur, `batch` not null, another order, most recent by `date_creation` then `id`.
  Orders created after this one are excluded, since the mockup freezes the value at the
  Valider des lignes click. Reads `commande_lisible` and `ligne_lisible`; C1 is only
  rendered for C modifiers, who see `prix_achat_g` unredacted.
  Keyed under `['commande', id, ...]`, so every order mutation refreshes it.

**Recommended follow-up (orchestrator, SQL):** add `'dernier', <prix_achat_g of
app.dernier_achat's row>` to each element of `comparaisons.prix` in `b3_valider_lignes`
(and wherever the comparaisons are recomputed on Débloquer). That freezes the value exactly
as the mockup does; `ComparaisonsIA` can then read `p.dernier` and the hook can go.

## W6-2: `resCell` fallback

- `FicheCommande.tsx:1098-1102`: fallback is now `<span className="adef">à définir : devis
  illisible</span>`, the mockup's `ADEF('devis illisible')` (mockup 1796).

## W6-3: `Réceptions` key in C3's read only branch

- `FicheCommande.tsx:1041-1058`: after `Expédié`, when the order has parcels,
  `Réceptions` lists each as an underlined link to `/receptions/<id>` (the route that
  dispatches to F or G, like `A.fOuvrir`) followed by `(dd/mm/yyyy)`, comma separated
  (mockup 1824).
- `hooks/commandes.ts:179` `useReceptionsCommande(cmdId)`: `reception.id, date_reception`
  for the order, ordered by id. Keyed under `['reception', ...]` so every reception write
  refreshes it.
- C3's `Corriger l'expédition` gate now reads `recs.length > 0` from this same query instead
  of `useReceptionLiee`. Same predicate (a reception row with this `cmd_id` exists), but
  `['reception-liee', id]` is not under any prefix a reception mutation invalidates, so the
  new source is the fresher one. C2's `Corriger le paiement` still uses `useReceptionLiee`,
  unchanged.

## Screen C refactor: one implementation for C and U

`FicheCommande.tsx` now exports five blocks, each taking `cmdId`, reading
`useFicheCommande(cmdId)` (the same query key as the page, so the same cache entry) and
holding its own local state and mutations, which moved verbatim out of the page component:

| Export | Line | Mockup |
|---|---|---|
| `BlocLignes` | 285 | `renderCLignes`, 1705 |
| `BlocVerification` | 317 | `renderC1`, 1753 (both the "Vérification IA" block and the "Vérification" block) |
| `BlocPaiement` | 548 | `renderC2`, 1798 |
| `BlocFacture` | 653 | `renderC4`, 1829 |
| `BlocExpedition` | 977 | `renderC3`, 1810 |

The page (`FicheCommande`, line 142) keeps the header, the "fournisseur ou lignes pas
encore validés" note, the two Corriger links and "Ajouter une ligne", and stacks the blocks
in the same order and under the same conditions as before: lignes, `!ro` C1, `!ro` C2, C4,
C3. Every block computes `ro` with the page's own rule (`Annulée || !peutModifier('C')`),
which is also what the mockup passes `renderCLignes` from U. JSX inside each block is the
previous JSX unchanged apart from the three W6 items. A whitespace-insensitive diff of the
file is +304 / -175, almost all of it the moved state and handlers.

## U6: step kind to block

All mockup line numbers are in `crm-lumecav-maquette-31.html`. "Local" means a component
private to `EcranEtape.tsx`, because the mockup writes that panel inline in `renderEtapeU`.

| `kind` | Renders now | Where | Mockup |
|---|---|---|---|
| `devis` | 4-key ro block: Fichier (file chip or muted `facture sans devis`), Fournisseur lu, Montant (`non lu` or amount), Créée (`Who` chip of `cree_par`, default Lukasz, plus date) | local `EtapeDevis`, `EcranEtape.tsx:214` | 2635 |
| `fournisseur`, not done | B2 via `NouvelleCommande embedded` (unchanged) | `EcranEtape.tsx:107-113` | 2637 |
| `fournisseur`, done | 4-key ro block: Fournisseur (bold uppercase), IBAN de référence, Téléphone WhatsApp, Commentaire | local `EtapeFournisseur`, `:235` | 2638 |
| `lignes`, not done | B3 via `NouvelleCommande embedded` (unchanged) | `:107-113` | 2641 |
| `lignes`, done | `BlocLignes` alone | `FicheCommande.tsx:285` | 2642 |
| `verif` | `BlocVerification` alone | `FicheCommande.tsx:317` | 2644 |
| `paiement` | `BlocPaiement` alone | `FicheCommande.tsx:548` | 2645 |
| `expedition` | `BlocExpedition` alone | `FicheCommande.tsx:977` | 2646 |
| `facture` | `BlocFacture` alone | `FicheCommande.tsx:653` | 2647 |
| `colis_attente` | unchanged 2-key block + 2 buttons | `EcranEtape.tsx:117` | 2648 |
| `colis`, `fiche_colis` | `FicheColis` (unchanged) | `:141` | 2629, 2649 |
| `relier`, linked or samples | ro block, key `Commande`: `<b>cmd_id</b>` or pill `Échantillons sans commande`; plus `Corriger : il y a une commande` (sec, col 32, qui LUMECAV, `f_aucune_commande_corriger`) while `echantillons && !photos_echantillons` | local `EtapeRelier`, `:258` | 2631 |
| `relier`, unlinked | `renderRelier` via `CommandesAttendues embedded ?relier=` (unchanged path) | `:266-272` | 2632 |
| `photos_ech` | block (ro once photos taken): `Nombre d'échantillons` number input (min 1, `next` while empty) and `Photos échantillons` file field `Prendre les Photos échantillons`; both frozen once photos exist or without F's edit right | local `EtapePhotosEch`, `:302` | 2634 |
| `video` | G's `Video` block, `peut = peutModifier('G') \|\| peutModifier('F')`, `enCours = !r.cmd_id \|\| statut === 'Réception en cours'` | `BlocVideo`, `ReceptionCommande.tsx:163` | 2650 |
| `ech` | G's `Echantillons` block once `r.video`, else ro block `Après la vidéo.` | `BlocEchantillons`, `ReceptionCommande.tsx:178` | 2651 |
| `ech_eval` | `EvaluationEchantillons` (unchanged) | `:162` | 2652 |
| `presence`/`analyse`, colis attendu | block: Produit (`<b>ref</b> · qty kg`), État (orange `colis attendu`), button `Pas reçu` (col 35, qui Lukasz) | local `EtapePresence`, `:359` | 2654 |
| `presence`/`analyse`, otherwise | G's `LigneG` alone in a block, ro without G's edit right | `BlocLigneG`, `ReceptionCommande.tsx:193` | 2655 |
| `controle` | `ControleQualite embedded`, plus, when `etapeH(l) === 'O'`, a `.block` with `border-color: var(--sel-line)`, title `Choisir le nom`, around `NomsProposes embedded ?ligne=` | local `EtapeControle`, `:400` | 2656 |
| `litige`, ruled | ro block: `Décision` (`<b>pret_a_produire</b>` plus ` · commentaire_lukasz`), `Tranché` (`Who` Lukasz plus date) when `litige_tranche_le` is set and the line is out of Litige / Problème fournisseur | local `EtapeLitige`, `:429` | 2657 |
| `litige`, open | `renderI` narrowed to the line, via `Litiges embedded ?ligne=` (unchanged path) | `:436-441` | 2657 |
| `etiquettes` | `Etiquettes embedded` (unchanged) | | 2658 |
| `fiche` | `FichesProduit embedded` (unchanged) | | 2659 |
| `cloture` | unchanged status pill + date | | 2660 |
| default, and every redacted step | `Rien à afficher.` (unchanged) | | 2661 |

Missing strings now present: `Nombre d'échantillons`, `Après la vidéo.`,
`Corriger : il y a une commande`, `Échantillons sans commande` as a pill, `Décision`,
`Tranché`, `Pas reçu` as a button, `État` as a key, U's `Choisir le nom` wrapper.
Removed: the invented `En attente d'un colis.`; `presence` / `analyse` without a reception
now render the line itself (the colis attendu block or `LigneG`), as the mockup does.

The design constraint holds: `EcranEtape` is still mounted by `Parcours.tsx` only where it
was before (non external steps, inside the `ro` wrapper for non actors), and a redacted
step still has no `kind`, so no new detail reaches a person who sees the step only as a
bar. Permission checks go through `useAcces` (`peutModifier('C' | 'F' | 'G')`); the only
role names written are `Btn` actor lists and two display-only `Who` chips, as the mockup.

## Left undone, and why

1. **Two RPCs do not exist. Both buttons are wired but will fail with the PostgREST error
   toast until the orchestrator adds them** (I may not write SQL):
   - `public.c_pas_recu(p_ligne_id uuid) returns void`, called by `usePasRecu`
     (`hooks/reception.ts:587`). Port of `A.cPasRecu` (actions 582): only when
     `presence = 'absent'` and `pret_a_produire is null`; set `pret_a_produire = 'Pas reçu'`;
     journal `'Commande <id> · ligne <ref>'`, `'Prêt à produire ?'`, `''`, `'Pas reçu'`,
     col `'35'`; close any open `absent` task for that line with reason `Pas reçu`; call
     `verifier_cloture`; reserve to Lukasz via the C or G edit right as the orchestrator
     sees fit; action log for Retour. Nothing in the migrations currently writes
     `'Pas reçu'`, so an order with an absent line can never close today.
   - `public.f_ech_nombre(p_reception_id text, p_nombre int) returns void`, called by
     `useFEchNombre` (`hooks/reception.ts:520`). Port of `A.fEchNombre` (actions 429):
     refuse once `photos_echantillons` is set; write `reception.ech_nombre`; journal
     `'Réception <id>'`, `'Nombre d''échantillons'`, old, new, col `'32'`; assert
     `app.peut_modifier('F')`. `ech_evaluer` already reads `ech_nombre`, but nothing writes
     it, so a samples-only parcel is always evaluated as one sample.
   Please also `grant execute ... to authenticated` on both.
2. **`dernier` is derived client side** (W6-1 above). Recommended SQL follow-up given there.
3. **`Pas reçu` in C's recap table.** Mockup `renderCLignes` (1716) also puts a sec
   `Pas reçu` button (col 35, qui Lukasz) next to `colis attendu` in the Présent / absent
   cell when not `ro`. `TableLignesRecap` does not have it. Out of this wave's list and it
   needs the same missing RPC; once `c_pas_recu` exists it is a three line addition.
4. **G's video block** lacks the mockup's `lire` op on the video file and the explanatory
   paragraph under "Enregistrer la Vidéo" (mockup 1986-1988); F's own video block has the
   paragraph. Left alone because the brief says the parent screens must look exactly as
   before; U now shows G's block, so it inherits the same gap.
5. **Small U-only differences inherited from sharing the parent's `ro`.** The mockup calls
   `renderC3` / `renderC4` from U with `ro = annulée` only, where screen C also folds in the
   C edit right. The visible difference is that a non C modifier would not see the disabled
   `Ajouter un avoir` button in U. Only Lukasz and Karol act on those steps, and both hold
   C's edit right, so no actor sees a difference.
6. **Toast after `Pas reçu`**: the mockup appends `. Commande Clôturée` when the click
   closes the order. The client cannot know that without the RPC's answer; once
   `c_pas_recu` returns the new status, the suffix is one line.

## Changes needed in files I do not own

- `supabase/migrations/*`: the two RPCs in item 1, and optionally the `dernier` field in
  item 2. Nothing else.
- No change needed in `src/domain/*`, `src/lib/*`, `src/components/*`, `Parcours.tsx` or
  the Edge Function. (`Block` has no `style` prop, so the `Choisir le nom` wrapper is a
  plain `div.block` with an inline border colour, the same way `Parcours.tsx` writes its
  orange "Litige en cours" block.)
