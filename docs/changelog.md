# Changelog: label list v2-3 to v3

Received 2026-10-14: `B2-stock-etiquettes-v3.xlsx` in `docs/reference/sources/`.

- 889 bags (S-0001 to S-0889) instead of 1393: the bags already brought back to the local are
  left out. From S-0085 on, an ID points to a different bag than in v2-3, so the v2-3 PDFs in
  `docs/etiquettes/` must not be printed.
- New columns n/N, Box, Emplacement; no Catégorie. Names in title case (Harlequin, not HARLEQUIN).
- The Zebra label (98 x 150 mm) now prints n/N after the weight, as the CRM's own label does.
- Second sheet "Par produit" replaces "Retour collage", with a different layout: 49 product
  rows, a Total row, then Lukasz's notes. Nb étiquettes, À coller Box 1 and À coller Box 2 are
  COUNTIFS formulas over Étiquettes; "Ramenés au local, hors liste" is typed (47 bags).

**J0 tool adapted 2026-10-16** (`deploy/stock-j0.py`, runbook `deploy/stock-j0.md`):

- Both sheets are read by header. Every Étiquettes row is a bag Au box with `plan_id = 'J0'`;
  Par produit is the cross-check (range, Nb étiquettes, Box 1 and Box 2 counts, Produit and
  Batch per bag), plus Contenu QR = ID, Box 1 or 2, Emplacement naming that box, no row outside
  every range, no ID twice. Kept: text numbers, overlaps, the two-row warning, `--expect-*`, the
  S-1401 floor, the built-in rehearsal, the sha256 lines, "Sacs à part".
- Box and Emplacement go verbatim into the existing `sachet.emplacement` ("Box 1, zone 4,
  niveau 2"); no new column. An empty Emplacement is stored as "Box 1" or "Box 2".
- The 47 bags "Ramenés au local, hors liste" have no label: v10 column 20 counts labelled
  bags only, so J0 writes nothing for them and reports them. Their fate is a question for Lukasz.
- A fourth listing: names that differ only by case or spacing from a Réf. CBDOO already in the
  CRM (v3 writes names in title case).
- v3 as delivered is refused on 4 problems: Trim CTF Heaven S-0853 to S-0856 have no weight.
- Dry run and SQL generation checked on a scratch copy with placeholder Trim CTF Heaven weights
  (480, 495, 510, 470 g): 889 bags, Box 1 366, Box 2 523, 266,955 g, 47 bags reported. The
  local rehearsal could not run (Docker down: WSL2 "not supported with your current machine
  configuration", CPU virtualization reported off). The same file was rehearsed **on the VPS**
  the same day, by the user, and rolled back: 889 bags, Box 1 366 / 106,455 g, Box 2 523 /
  160,500 g, listings 2 to 4 empty, no error (runbook, "Rehearsals on record").
- Open questions for Lukasz (Q1 to Q7): `deploy/stock-j0.md`, "Questions for Lukasz before J0".
  The same day Saad decided them in his place (runbook, "Decided by Saad 2026-10-16"): J0 dated
  2026-10-16 without Trim CTF Heaven (new option `--sans`), so 885 bags and 265,000 g; the 47
  unlabelled local bags, carton 4438 and the resins become follow-ups. **Imported on the VPS the
  same day** by the user (file sha256 `bf87df4f...9da7d8b`): 885 bags, 46 Inventaire rows, COMMIT.
- The 47 bags "Ramenés au local, hors liste" (Saad, 2026-10-16): full bags at their row's weight,
  En stock local, S-1401 to S-1447 from the CRM's counter (1400 to 1447), one Inventaire row per
  variety as J0 writes them. New `stock-j0.py --ramenes-local` (file `deploy/stock-j0-local.sql`,
  switch `executer_local`) and `generer.py --ramenes` (47 Zebra labels). Without them every
  variety stayed "À ramener" after J0. **Imported on the VPS 2026-10-17** by the user: 47 bags,
  16,250 g, 18 Inventaire rows (N° 65 to 82), counter 1447, 31 varieties left "À ramener".

# Changelog: stock pipeline v10 and stock mockup 06 against v58

Received 2026-09-26, compared on 2026-09-27. Files: `pipeline-stock-v1-10.html` (22
columns) and `crm-stock-maquette-06.html` (5 screens), both in `docs/reference/sources/`.

These are **new documents, not new versions** of the spec or the mockup. The pipeline's
footer says it is read alongside the reception pipeline v2-58. It rewrites the stock half
of v2-58 (phases D and E) on top of one rule: nobody edits stock, every event appends a row
to Mouvements, stock is the sum of the rows, a mistake is fixed by an inverse row.

**For stock, the stock pipeline is the contract** (decided 2026-09-27). Where it
contradicts v2-58, it wins. The six red "Change par rapport à la pipeline réception" boxes
(columns 2, 3, 4, 7, 15, 17) mark exactly those places.

## What changes against the live build

| Topic | Live build (v2-58) | Stock pipeline v10 |
|---|---|---|
| Movement types | 10: `entrée local`, `entrée box`, `sortie vide`, `sortie box`, `sortie échantillon`, `perte`, `retour client`, `reconditionnement small bud / trim`, `remplacement`, `entrée small bud` (`0006_stock.sql`) | 13, each tied to one source: Réception, Vente, Vente Box produit, Fin de sachet, Small bud, Trim, Annulation vente, Échantillon, Cadeau, Échange, Renvoi, Retour, Inventaire. No "perte": a shortfall is an écart logged on the end of bag |
| Reception (col 1, 2) | one `entrée box` row per bag (`0300_rpc_reception.sql:1232`) | one Réception row for the whole weighed quantity, written at "Valider le contrôle qualité", none during a dispute. Bagging writes no row; the last bag takes the remainder at its real weight |
| Box to local scan (col 3) | `sortie box` + `entrée local` (`0501_rpc_stock.sql:342`, `0708_pas_recu_et_scan.sql:433`) | no row: only the bag's status changes |
| Sales (col 4) | separate `vente` table, not a movement (v2-58: recorded at payment) | a Vente row in Mouvements, written at the LU-13 order export, never at payment. Grams read from the WooCommerce variation, product matched by ID produit WooCommerce (field 74). Unmatched product: row held, Slack #stock, task for Karol |
| Box produit (col 5) | exploded at read time | one Vente Box produit row per contained variety at export, plus a "Box produit exportés" log to cross-check |
| End of bag "Oui" (col 7) | `sortie vide` for the whole group's grams | Fin de sachet row for the remainder only: Attendu = bags emptied since the last Oui, minus every exit since (sales, Box, samples, gifts, exchanges, resends), plus cancellations and returns. Plus a Small bud (+) and a Trim (+) row. Écart = Attendu minus the two weighed amounts, negative allowed, never blocking |
| New columns | `lieu`, `special`, `col` on `mouvement` | N° mouvement 52, Forme 53 (big bud / small bud / trim, derived from the product name, never typed), Quantité 54, Type 55, Source 56, Référence 57, Auteur 58, Date 59 |
| Stock figures | `v_stock_ref`: local, box, total from signed movements | three side by side: Théorique 70 (sum of rows per ref and forme), Physique 71 (sum of non-empty, non-special bags), Vendables 72 (physical minus exits since the last Oui, plus returns). Their gap is "what nobody wrote" |
| Small bud option (col 8) | one small bud stock | two separate stocks: the variety's "small bud" option (forme small bud on the big bud ref) and the site's own "Small bud ..." products, never mixed |
| SAV (col 9 to 12) | `n_sav` RPC writing SAV movement types; the screen's CRM SAV panel stands in for the webhook | Jay types in a separate "CRM SAV 2.0". One n8n webhook per entry writes the row here **and** an instruction in a separate "CRM Expédition" (shipping station that scans a "récipient"): "annulée, ne pas envoyer", "ajouter 5 g en cadeau", or a SAV order to prepare with no Vente row |
| Customer returns (col 13) | `retour client` movement | a new reception type "Retour client" in the reception flow: no weighing, no QC, no batch; per product "revendable oui / non". Only "oui" writes a Retour row (source Réception). Jay's announcement in the SAV is information only ("retour attendu") |
| Mouvements screen (col 15) | "Ajouter un mouvement" takes any type (`n_ajouter_mouvement`), comment required | only an Inventaire row can be added by hand, with a mandatory comment. No row editable or deletable, Admin included. A type that does not match its source is refused |
| Alerts (col 16) | same rules | same rules, now read from the ledger and the bags. Adds a "remettre en ligne" task when a new batch is scanned in, and an orange alert on every Box produit that contains a variety in stockout |
| Réachat (col 17) | none | new Stock tab generated on the 1st of the month: sold last month, projection to December, physical stock, in transit (paid supplier orders), to rebuy, reorder rate. Replaces Lukasz's 16 manual month-start steps and two sheets |
| Go-live (col 19 to 22) | demo data purged, real clock on | import the label file (S-0001 to S-1393) then set each bag's status from "Retour collage"; on day J0 one Inventaire row per variety and forme, no history imported; opened bags labelled and weighed later, and until then the first écart per variety is marked "démarrage" and does not count |
| Karol notifications | | every stock Slack or task for Karol also goes to Lukasz |

## The stock mockup 06

- Five screens: Stock (tabs Stock, Ventes, Small bud, Box produit, Réachat, Derniers
  sachets), Mouvements, Scan (modes Au local and Sachet vide), Mon poste, Simulations.
- Roles: Lukasz, Karol, LUMECAV, Jay, Admin. No Gauthier.
- Access differs from v2-58: LUMECAV and Jay see Mouvements, Jay does not see Stock.
- Scan is still a picker, not a live camera ("la caméra lit l'ID, rien d'autre").
- Rules we already have are unchanged: the 4th bag in a row forces Oui, "Annuler le dernier
  scan" works until something else is scanned.

---

# Changelog: spec v56 to v58, mockup 25 to 31

Compared on 2026-09-22.

| | v56 / maquette 25 | v58 / maquette 31 |
|---|---|---|
| Spec steps | 117 | **116** |
| Spec file | `phase-a-crm-horizontal-v2-56-2.html` | `phase-a-crm-horizontal-v2-58-2.html` |
| Mockup file | `crm-lumecav-maquette-25.html` | `crm-lumecav-maquette-31.html` |
| Mockup screens | 21 | 21 (unchanged) |
| Numbered fields | 41, ten numbers unused | 41, same ten unused |

## 1. The headline: steps were renumbered

**Every step number from 34 onward has moved.** Any note, ticket or estimate written
against v56 numbers is now wrong for roughly half the document.

Two dead placeholder steps were physically deleted rather than left in place, and one
genuinely new step was inserted:

- **Removed:** old step 34, "Supprimée : créneau (voir 31, 63)". It was a deleted
  placeholder that still carried its full original cards as dead content.
- **Removed:** old step 114, "Supprimée : pesée du reste (voir 102)". Same situation.
- **Added:** new step 79, **"Échantillons évalués par LUMECAV"** (samples evaluated by
  LUMECAV). This is the only genuinely new step in the document.

This resolves a finding from the previous review: the two dead placeholders are gone and
no longer need to be explained away.

### Old to new number map

| Old range (v56) | New range (v58) | Shift |
|---|---|---|
| 1 to 33 | 1 to 33 | unchanged |
| 34 | removed | |
| 35 to 79 | 34 to 78 | minus 1 |
| | **79 inserted** (new step) | |
| 80 to 113 | 80 to 113 | unchanged |
| 114 | removed | |
| 115 to 117 | 114 to 116 | minus 1 |

Phase boundaries survive this almost intact, because the deletion and the insertion cancel
out inside phase B: **A** 1-25, **B** 26-80, **C** 81-93, **D** 94-99, and **E** which is
now **100-116** instead of 100-117.

## 2. New global rules

The "Règles valables partout" (rules valid everywhere) block roughly doubled. These are
cross-cutting: they change every screen, not one step. Five are entirely new.

### Visibility inside the Parcours (new)

Everyone now sees every step, but not every detail. LUMECAV and Gauthier see other
people's steps only as a bar: number, dot, title, and **"En attente de CBDOO"** (waiting
for CBDOO) when the step is not yet done. They never see the detail: no files, no who, no
when, no amounts. This is a real access-control requirement, not a cosmetic one, and it
needs enforcing server side rather than by hiding markup.

### Several steps can be actionable at once (new)

The yellow dot marks every step someone can act on right now, or a step that is blocked,
and **there can be more than one at a time**. The spec gives its own examples: LUMECAV
prints labels while Gauthier validates the name, Lukasz validates prices while LUMECAV
puts stock away. Opening an order lands on the connected person's first yellow step, and
failing that on the first yellow step overall.

This matters more than it looks. The previous version read as a strictly linear pipeline,
one active step at a time. It is now explicitly a partial order with parallel branches, so
"current step" is no longer a single value on the order.

### "Expédiée" became optional (new)

The shipped step is never yellow: the yellow goes to "Colis reçu" (parcel received)
instead. Once passed it turns grey, meaning skipped. Disputes now render orange in both
the Parcours and the kanban card, with a "Litige" badge and a "Problème fournisseur"
badge.

### Undo, in two different mechanisms (new)

- **"Retour"**, a global button at the top right of every screen. It undoes the connected
  person's last click, one at a time, and writes each undo to the "Journal". It is refused,
  and the button says why, if something already left the building (a Slack was sent, a
  label was printed) or if someone else has acted on the same order since.
- **"Corriger cette étape"** (correct this step), per step inside the Parcours. Every
  completed step carries it under its title until the next step starts. It returns the step
  to its prior state **even where "Retour" no longer can**, and the spec lists the
  reachable states explicitly: supplier, lines, verification, payment, shipping, linked
  parcel, quality control, dispute ruling, validated name, written page, photos OK,
  proposed prices, approved prices. On the "Scan" screen the last bag's Oui/Non answer is
  corrected the same way.

This is the single largest new build item in v58. It implies an append-only action log per
order with actor attribution, a notion of which effects are externally visible and
therefore irreversible, and a conflict check against other people's concurrent actions.

### Navigation (new)

The Parcours gets a context-dependent back button: "Retour aux commandes" for Lukasz and
Karol, "Retour aux colis" for LUMECAV, "Retour à la liste" for Gauthier. The "Suivi"
screen opened from a Parcours returns to that Parcours. Arrow behaviour is also specified:
the left arrow is neutral, the right arrow turns yellow when the displayed step is
finished.

### "Mon poste" tasks, rule changed

This is a **change, not an addition**, and it reverses the previous rule. v56 said plainly
that a Slack to one person equals a task in their "Mon poste". v58 says a task appears
**only when the person must click in the CRM or decide**. An informational Slack now
creates no task, and the spec names three: parcel on the way, new product received, name
validated. It also adds that there are never two identical open tasks for one person, and
specifies the card layout: supplier large, title, short number (CMD-014), no date, most
recent on top.

## 3. Content changes, step by step

Of the 115 steps that exist in both versions, 65 differ textually, but 41 of those differ
only because an inline "(colonne N)" cross-reference was renumbered. **24 steps have real
content changes.** They are listed below, most-changed first.

| Step (v58) | was (v56) | Title | Size | Extent |
|---|---|---|---|---|
| 69 | 70 | Étiquettes (nouveau produit) | 724 to 1787 chars | rewritten |
| 33 | same | Vidéo 35 d'ouverture | 1069 to 1115 chars | rewritten |
| 18 | same | Marquer comme expédié | 1435 to 1741 chars | substantial |
| 37 | 38 | Échantillons dans le colis | 1417 to 1901 chars | substantial |
| 20 | same | Upload de la facture | 736 to 1083 chars | substantial |
| 31 | same | Relier à la commande | 1780 to 2044 chars | substantial |
| 109 | same | Karol : composition des Box produit | 1180 to 1111 chars | substantial |
| 48 | 49 | Lukasz tranche le litige | 2252 to 2648 chars | substantial |
| 74 | 75 | Nom validé, Réf. CBDOO 6 | 1737 to 1846 chars | substantial |
| 50 | 51 | Étiquettes (déjà en ligne) | 1926 to 2104 chars | substantial |
| 80 | same | Commande Clôturée | 1580 to 1834 chars | substantial |
| 30 | same | Sélection de la réception | 773 to 894 chars | substantial |
| 26 | same | + Réception, N° réception 48 | 1130 to 1303 chars | substantial |
| 62 | 63 | Valider le contrôle qualité (nouveau produit) | 1412 to 1474 chars | edited |
| 28 | same | Colis abîmé 32 | 680 to 717 chars | edited |
| 13 | same | Marquer comme payé | 1063 to 1193 chars | edited |
| 32 | same | Aucune commande : échantillons | 1429 to 1594 chars | edited |
| 47 | 48 | Verdict Litige | 1876 to 1963 chars | edited |
| 88 | same | Lukasz valide les prix | 1347 to 1461 chars | edited |
| 34 | 35 | Liste des produits triée | 1715 to 1740 chars | edited |
| 102 | same | Scan : Sachet 41 vide, Oui / Non | 3398 to 3597 chars | edited |
| 40 | 41 | Déjà en ligne : pesée | 1443 to 1512 chars | edited |
| 43 | 44 | Déjà en ligne : checklist | 1524 to 1492 chars | edited |
| 116 | 117 | Retour en stock | 2630 to 2644 chars | edited |

The two largest are worth calling out. Step 69 "Étiquettes (nouveau produit)" grew from
724 to 1787 characters, roughly two and a half times, which is a rewrite rather than an
edit. Step 33 "Vidéo d'ouverture" is barely recognisable against its old text.

## 4. New bug introduced by the renumbering

**The step numbers were renumbered, and the card bodies were updated to match, but the
"doublon N" (duplicate of N) suffixes in the title ribbon were not.** Seven of the eight
are now stale, and each one points at a plausible-looking neighbouring step rather than at
nothing, so the error is silent.

Where the ribbon and the card disagree, **the card is right**. Step 54 is the clearest
case: its ribbon title says "doublon 42" while its own card text correctly reads
*"Doublon de la colonne 41"*. So this is cosmetic if you read the cards and actively
misleading if you skim the ribbon.

| Step | Title says | Which now resolves to | Should say | Intended target |
|---|---|---|---|---|
| 54 | doublon 42 | 42 "Slack : quantité en plus" | **41** | "Quantité manquante (kg)" |
| 55 | doublon 43 | 43 "Déjà en ligne : checklist" | **42** | "Slack : quantité en plus" |
| 65 | doublon 47 | 47 "Verdict Litige" | **46** | "Verdict Prêt à produire" |
| 66 | doublon 48 | 48 "Lukasz tranche le litige" | **47** | "Verdict Litige" |
| 67 | doublon 49 | 49 "Grammage sachet" | **48** | "Lukasz tranche le litige" |
| 68 | doublon 50 | 50 "Étiquettes (déjà en ligne)" | **49** | "Grammage sachet" |
| 75 | doublon 70 | 70 "Ensachage (nouveau produit)" | **69** | "Étiquettes (nouveau produit)" |
| 112 | doublon 95 | 95 "Scan : au local" | 95 | correct, this range kept its numbers |

Verified deterministically: each reference was resolved through the old-to-new step map
rather than by guessing, and confirmed against the target titles. Only step 112 survives
because phase D and E steps 80 to 113 kept their numbers.

The inline "(colonne N)" pointers in the card bodies went the other way: they were off by
one in several places in v56 and are now **correct** in v58. So v58 is a net improvement on
cross-references overall, with the ribbon titles the one place the sweep was missed.

## 5. Mockup changes

Maquette 31 is **purely additive**: no function present in maquette 25 was removed, the
screen list is identical at 21, and the constants are unchanged. It grew by 153 lines.

Everything new implements the new spec rules, which is a good sign that the two documents
were updated together:

| New identifier | Implements |
|---|---|
| `RETOUR`, `retourEtat`, `retourLabel` | The global "Retour" undo button and its refusal conditions |
| `correctionU` | "Corriger cette étape" |
| `attenteDe` | The "En attente de CBDOO" restricted view for LUMECAV and Gauthier |
| `pushTache`, `retirerTaches` | The new task rules, including never two identical open tasks |
| `NAV_ACTS` | The context-dependent navigation buttons |
| `renderEchEval`, `echEvalRows`, `echEvalComplet`, `echEvalAttendue`, `echNombre`, `_echEvaluer`, `_echEvalChamp`, `ECH_CHAMPS` | New step 79, sample evaluation |

## 5. What did not change

- **The field dictionary still does not ship.** Same 41 numbered fields, same ten numbers
  (24 to 29, 34, 39, 45, 46) never referenced anywhere. Fields 3 and 7 are still both
  labelled "Fournisseur" while meaning different things. This remains the first thing to
  ask Lukasz for.
- **The deferred tasks are still deferred**: LU-06 box map, LU-13 order export, LU-17
  pricing logic, LU-18 product swap, LU-19 shrinkage thresholds, LU-20 photo process.
  Confirm each against the regenerated per-phase notes.
- The remaining "doublon" (duplicate) steps are still present and still duplicated.
