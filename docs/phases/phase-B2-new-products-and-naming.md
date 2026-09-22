# Slice B2: steps 53-80 (v58 numbering)
"PHASE B part 2: quality control of NEW products, product naming, labelling, bagging, sample evaluation, and order closure"

## 1. Plain-English walkthrough

### Quality control of a brand-new product (mirrors steps 40-45, but for a product that has never been listed before)

**53. Nouveau produit: pesée.** LUMECAV weighs the new-product batch on the scale and enters "Quantité reçue (kg)" line by line, as the CRM proposes. Card explicitly calls itself "Doublon de la colonne 40" (duplicate of step 40, the equivalent weighing step for an already-listed "déjà en ligne" product).

**54. Quantité manquante (doublon 42).** System computes ordered minus received; if received is short, the line is flagged orange. Card text says it is a duplicate of step 41 ("Doublon de la colonne 41"), not of step 42 as its own ribbon title claims (see section 6).

**55. Slack quantité (doublon 43).** If the missing-quantity figure is negative (i.e. more was received than ordered), a Slack message goes to Lukasz. If less was received, no message: the Litige (dispute) verdict at step 66 already covers it. No task is described as being created here, so per the new "task only when someone must click or decide" rule this is informational only.

**56. Nouveau produit: checklist.** LUMECAV answers an 11-question quality checklist (seeds, mould, humidity, needs cleaning, branches, smell OK, same smell when a head is crushed, heads disintegrating, colour OK, presence of small bud, presence of trim). Unlike the "déjà en ligne" equivalent (step 43), the "identique au lot précédent" (same as previous batch) question is dropped, hence only 11 questions instead of 12.

**57. Nouveau produit: sachet par sachet.** LUMECAV opens every supplier bag of the Batch and compares quality between them, answering yes/no to whether there is a difference.

**58. Nouveau produit: Photo produit ouvert.** LUMECAV takes the mandatory "Photo produit ouvert" (open-product photo). Unlike the déjà-en-ligne equivalent (step 45), there is no "Valider le contrôle qualité" button here yet: the next step on the same page is Caractéristiques (59), because a new product still needs naming before validation can happen.

### Characteristics and naming loop

**59. Caractéristiques.** LUMECAV fills five free-text fields (odeur/smell, aspect, goût/taste, couleur/colour, taille des fleurs/flower size), shown in yellow until complete. Saving writes them to the batch's product-sheet row and moves to the proposed-names list (60) on the same page. Per an explicit dated note, the actual product-sheet record in "Produits" is only created at step 62 (Valider le contrôle qualité), not here.

**60. Gauthier: liste des noms proposés.** A separate tab on the Produits screen (not part of the Parcours page). Gauthier and Lukasz add/remove candidate names (name + origin: recycled from an out-of-stock product, or brand-new). A name already assigned to a batch is greyed out. LUMECAV does not see this full tab, only a reduced version embedded in its own step (61), illustrating the new visibility rule that LUMECAV only sees other people's detail through a restricted view.

**61. Nom proposé.** LUMECAV, from within the same quality-control page, picks a free name from the reduced list or types its own ("Proposer ce nom"). This writes "Nom proposé" and marks the chosen name greyed-out in the tab from step 60.

**62. Valider le contrôle qualité (nouveau produit).** LUMECAV clicks the button, active only once weighing, checklist, sachet comparison, photo, characteristics and proposed name are all done. This: writes the submitted name and date; creates the product-sheet row with status "Caractéristiques remplies" and opens the "Thread Slack produit"; posts to #produits tagging Lukasz and Gauthier with the five characteristics, the name and the photo; creates a task "Nouveau produit, choisir le nom" for Gauthier ONLY, with Lukasz only in copy of the Slack message and getting no task, a direct, explicit illustration of the new "a task exists only when someone must click or decide" rule.

**63. Thread Slack produit créé (automatic).** The product-sheet row moves to "Caractéristiques remplies" in the Produits kanban; the Thread Slack produit is created and Gauthier, LUMECAV and Lukasz are notified in it.

**64. Lukasz et Gauthier: choix du nom.** Whoever is available settles the name with the other inside the Thread Slack produit. If Lukasz is unavailable, Gauthier decides with LUMECAV to proceed without waiting, and the process continues without the Réf. CBDOO for now.

### Verdict (duplicated from the déjà-en-ligne branch)

**65. Verdict Prêt à produire (doublon 47 per its own ribbon, but doublon 46 per its card text).** If present, received quantity at least equals ordered quantity, all 11 checklist answers are correct, and no difference between supplier bags: "Prêt à produire ?" is set to "Prêt à produire".

**66. Verdict Litige (doublon 48/47, see above).** If quantity is short, or a checklist answer is wrong, or bags differ: "Prêt à produire ?" is set to "Litige", a message goes to Lukasz, and the line is stopped.

**67. Litige tranché.** Lukasz settles the dispute on the same "Litige tranché" screen used for déjà-en-ligne products, choosing "Prêt à produire", "Problème fournisseur" (supplier problem) or "Retour fournisseur" (return to supplier). A Slack message is then sent automatically to LUMECAV and Karol.

**68. Grammage sachet.** For each line, the system derives the bag weight (250 g "Cher", 500 g "Moyen", 1 kg "Destock") from the price category set back in step 6.

### Labels, bagging and the naming-not-ready fork

**69. Étiquettes (J).** This is where the "multiple simultaneous yellow steps" example from the global rules literally plays out: LUMECAV can be printing here while Gauthier is validating the name over at step 74. If the name is already validated (step 74 done), LUMECAV just prints with the Réf. CBDOO and there's nothing to redo. If not, the screen shows a warning ("the name isn't chosen yet: call CBDOO, if it can be settled now you print once and have nothing to reglue") with two buttons: "Attendre le nom" (wait; sends an informational-only Slack to #produits, since Gauthier's task already exists from step 62, and stays on this step until the name is validated, after which the ref-bearing label prints automatically) or "Imprimer sans nom" (print now with a "Réf. CBDOO à venir" placeholder, mark the line "en attente de la Réf. CBDOO", and set the batch aside in a carton per step 72). Printed labels carry Batch, Grammage, n/N and QR code.

**70. Ensachage.** LUMECAV bags the batch according to the Grammage sachet on the labels.

**71. Étiquettes collées.** LUMECAV sticks one label per bag, in numbering order (1/4, 2/4,...).

**72. Carton de côté.** If labels were printed without the Réf. CBDOO, the batch is physically set aside in a carton pending the reference.

**73. Produits kanban + SEO check.** The product sheet shows in the "Caractéristiques remplies" column of the Produits kanban (visible to Gauthier, Karol, Lukasz, Admin: explicitly NOT LUMECAV, again illustrating the visibility rule). Gauthier separately checks the proposed name's SEO traction outside the CRM; if nothing stands out anywhere, they trust LUMECAV's proposal. The result of this check is settled in the Thread Slack produit, not recorded as a CRM field.

**74. Nom validé, Réf. CBDOO.** On the product sheet, the Réf. CBDOO field is pre-filled in uppercase from the proposed name (editable, yellow). Gauthier or Lukasz clicks "Nom validé" (active only once the field is filled); a name already used as another in-stock product's Réf. CBDOO is rejected with an error. On click: the Réf. CBDOO is written to the batch, the sheet status becomes "Nom validé", a message posts in the Thread Slack produit, a "Fiche à rédiger" task is created for Gauthier, reprinting is unblocked (75) and closure becomes possible (80). "Corriger le nom" is available, as long as the sheet isn't written yet, sending the sheet back to "Caractéristiques remplies". This is the "Corriger cette étape" button the global rules promise for "nom validé".

**75. Étiquettes réimprimées.** For batches whose labels printed without the ref (69), LUMECAV can now reprint with the real Réf. CBDOO, keeping the same bag numbers and QR codes. This marks the line "étiquettes à recoller" and creates a task "Recoller les étiquettes" for LUMECAV. The card labels itself "Doublon de la colonne 69" (the original printing step).

**76. Étiquettes recollées.** LUMECAV peels/replaces and re-sticks the new label on every bag of the set-aside carton, in numbering order, then clicks "Fait" on the task. The batch then proceeds to local/box storage split (step 94, outside this slice).

### Photos

**77. Photos: déjà en ligne, différent.** For an already-listed product whose new batch looks visually different from the previous one, LUMECAV takes photos and drops them in the Drive. A red "to be defined by Karol" note (task LU-20) says the Drive deposit process itself is not yet specified.

**78. Photos: nouveau produit.** Same action (take photos, drop in Drive) but for a brand-new product.

### 79. NEW in v58, Échantillons évalués par LUMECAV

This step did not exist in v56. It fires whenever a reception recorded samples with a photo (condition set back at step 37), or for a package that is pure samples with no order attached (step 32). One instance of this step exists per concerned reception. A task "Évaluer les échantillons [fournisseur] · [N° réception]" appears in LUMECAV's Mon poste as soon as the photo is taken (i.e. before this step's screen is even opened).

The screen shows one questionnaire per sample (count taken from step 37): supplier-given name (text), Fleur/Résine, bud size (Grande/Small bud), appearance (text), smell (text), taste (text), a /10 score, "add to the menu?" (Oui/Non), and a free comment. Type, size, score and menu choice are mandatory (shown yellow until filled). "Enregistrer l'évaluation" activates once every sample has those four fields. On click: one row per sample is written to a new "échantillons" table with date and evaluator; LUMECAV's task disappears; a Slack goes to #reception tagging Lukasz with the list and which samples got "Oui", and a task "Échantillons [fournisseur]: décider" opens in Lukasz's Mon poste, closed by "Fait". The order cannot close (step 80) until this evaluation is recorded; for an order-less sample package, this is the last step of that package's own Parcours. Once saved the form becomes a read-only "évalués le [date] par LUMECAV" table; the global Retour (undo) button still works as long as the Slack hasn't gone out yet.

### 80. Commande Clôturée

Automatic: once every line is settled (Prêt à produire, Retour fournisseur or Pas reçu, none left in Problème fournisseur), AND no batch is still missing its Réf. CBDOO, AND any new product that is Prêt à produire has its sheet at "En ligne" or "Terminé" (a decision dated 18/09), AND every reception with samples has its evaluation recorded (79), the order's status becomes "Clôturée". No Slack is sent. The order leaves the Colis screen, stays read-only and visible 30 days in Commandes before being archived.

## 2. Who does what

| Actor | What they own in this slice | Screens they touch |
|---|---|---|
| LUMECAV | Weighs new-product batches (53), runs the 11-question checklist (56), compares supplier bags (57), takes the open-product photo (58), fills Caractéristiques (59), picks/proposes the name (61), clicks Valider le contrôle qualité (62), prints/reprints labels (69, 75), bags product (70), glues and re-glues labels (71, 76), sets batches aside pending the ref (72), takes photos for existing and new products (77, 78), tastes and scores samples (79) | Parcours (étape Contrôle qualité page, étape Étiquettes), Mon poste, CRM + balance, Sachets + étiquettes, Appareil photo + Drive |
| Gauthier | Maintains the proposed-names list (60), settles the name with Lukasz over Slack (64), runs the SEO check (73), validates the name jointly with Lukasz (74) | Produits (onglet Noms proposés, fiche produit), Thread Slack produit, Mon poste, outils SEO |
| Lukasz | Settles the name with Gauthier over Slack (64), arbitrates a Litige (67), validates the name jointly with Gauthier (74), reads and decides on sample evaluations (79) | Thread Slack produit, Parcours (étape Litige tranché), Produits (fiche produit), Slack, Mon poste |
| Karol | View-only: sees the Produits kanban (73) | Produits (K) |
| Système / Automatique / CRM | Computes missing-quantity (54), verdicts (65, 66), bag weight (68), creates the product sheet and Thread Slack produit (62-63), sends every automated Slack message, gates and executes closure (80) | CRM logic, Imprimante, Slack |

## 3. Data written

| Field (French, as written) | Field # | Written at step | Table/entity |
|---|---|---|---|
| Date réception | 30 | 53 | Batch/reception line |
| Quantité reçue (kg) | 4 | 53 | Batch/order line |
| Quantité manquante (kg) | 15 | 54 | Order line |
| Réponses à la checklist qualité (11 réponses) | n/a | 56 | QC record, per batch |
| Commentaire | 17 | 56, 57, 66, 67 | QC record / order line |
| Différence entre sachets fournisseur (oui/non) | n/a | 57 | QC record |
| Photo produit ouvert | 38 | 58 | Batch record |
| Caractéristiques (odeur, aspect, goût, couleur, taille des fleurs) | 42 | 59 | Product-sheet row |
| Liste des noms proposés | n/a | 60 | Separate "noms proposés" list |
| Nom proposé | 43 | 61, 62 | Product-sheet row |
| Statut fiche produit = Caractéristiques remplies | n/a | 63 | Product sheet |
| Thread Slack produit | 44 | 63 | Product sheet |
| Prêt à produire ? | 13 | 65, 66, 67 | Batch |
| Statut commande | 14 | 65, 66, 80 | Order |
| Grammage sachet | 40 | 68 | Batch |
| Sachet (created per label, with weight) | 41 | 69 | Sachet record |
| Batch mis de côté, en attente de la Réf. CBDOO | n/a | 72 | Batch |
| Statut fiche produit = Nom validé | n/a | 74 | Product sheet |
| Réf. CBDOO | 6 | 74 | Batch |
| Étiquettes réimprimées avec la Réf. CBDOO (mêmes Sachet) | 41 (ref) | 75 | Sachet/batch |
| Batch sorti du carton de côté | n/a | 76 | Batch |
| Photos produit déposées dans le Drive | n/a | 77, 78 | Product / Drive |
| Table échantillons: réception, commande, n°, nom fournisseur, type, taille, aspect, odeur, goût, note/10, menu, commentaire, évalué par, évalué le | 48 (réception), 47 (commande) | 79 | New "échantillons" table, one row per sample |
| Statut commande = Clôturée | 14 | 80 | Order |

## 4. Flow graph

```mermaid
flowchart LR
  EXTsamples["Context: sample flag set at 32 or 37"]
  S53["53. Nouveau produit: pesee"]
  S54["54. Quantite manquante calculee"]
  S55["55. Slack quantite en plus, info seule"]
  S56["56. Checklist qualite, 11 questions"]
  S57["57. Comparaison sachet par sachet"]
  S58["58. Photo produit ouvert"]
  S59["59. Caracteristiques saisies"]
  S60["60. Gauthier gere la liste des noms proposes"]
  S61["61. LUMECAV choisit ou propose un nom"]
  S62["62. Clic Valider le controle qualite"]
  S63["63. Statut Caracteristiques remplies, thread cree"]
  S64["64. Lukasz et Gauthier tranchent le nom, Slack"]
  D65{"Conditions qualite toutes bonnes"}
  S65["65. Verdict Pret a produire"]
  S66["66. Verdict Litige"]
  S67["67. Lukasz tranche le litige"]
  S68["68. Grammage sachet determine"]
  D69{"69. Nom deja valide"}
  S69a["69a. Imprime avec Ref CBDOO"]
  S69b["69b. Attendre le nom, aucune tache nouvelle"]
  S69c["69c. Imprimer sans nom, Ref CBDOO a venir"]
  S70["70. Ensachage"]
  S71["71. Etiquettes collees"]
  S72["72. Carton de cote"]
  S73["73. Kanban Produits, verif SEO Gauthier"]
  S74["74. Nom valide, Ref CBDOO ecrite"]
  S75["75. Reimpression avec Ref CBDOO"]
  S76["76. Recollage, tache Fait LUMECAV"]
  S77["77. Photos, deja en ligne different"]
  S78["78. Photos, nouveau produit"]
  S79["79. NOUVEAU Echantillons evalues par LUMECAV"]
  L79["Lukasz lit, decide, clique Fait"]
  S80["80. Commande Cloturee"]
  EXTdown["Downstream: repartition local box 94, Phase C fiche En ligne"]

  S53 --> S54
  S54 --> S55
  S54 --> S56
  S56 --> S57
  S57 --> S58
  S58 --> S59
  S59 --> S61
  S60 --> S61
  S61 --> S62
  S62 --> S63
  S62 --> D65
  S63 --> S64
  S64 --> S73
  D65 -->|oui| S65
  D65 -->|non| S66
  S66 --> S67
  S67 -->|Pret a produire| S68
  S67 -->|Probleme ou Retour fournisseur| S80
  S65 --> S68
  S68 --> D69
  D69 -->|oui| S69a
  D69 -->|non, attend| S69b
  D69 -->|non, urgent| S69c
  S69a --> S70
  S69b -.-> S74
  S69b -.-> S69a
  S69c --> S72
  S70 --> S71
  S71 --> EXTdown
  S72 --> S74
  S73 --> S74
  S74 --> S75
  S74 -.->|Corriger le nom| S59
  S75 --> S76
  S76 --> EXTdown
  S77 --> S80
  S78 --> S80
  EXTsamples -.-> S79
  S79 --> L79
  L79 --> S80
  EXTdown --> S80
```

## 5. Open questions

- Step 79: no correction path is named once the Slack to Lukasz has gone out. "Corriger cette étape" is not in the global rule's enumerated list of corrigible steps (fournisseur, lignes, vérification, paiement, expédition, colis relié, contrôle qualité, décision de litige, nom validé, fiche rédigée, photos OK, prix proposés, prix validés), and the global "Retour" button is explicitly blocked once "something has gone outside" (a Slack). So a data-entry mistake in a sample evaluation, discovered after the Slack fired, has no documented fix.
- Step 79: the "where" field says "Parcours, étape Échantillons évalués (avant la facture)", "before the invoice." The invoice steps are 19-23, much earlier in Phase A. It is not specified what "avant la facture" means positionally for a step that is triggered by reception (Phase B) and gates closure (step 80, end of Phase B). Not specified in the doc.
- Step 79: not specified whether a sample marked "Non" (do not add to the menu) has any further consequence (e.g. is it purged, kept only as history, does it ever reach Produits).
- Step 79: for a sample-only package (no order, triggered via step 32), the doc says this is "the last step of that package's own Parcours" but does not state whether that package's own status gets any terminal marker analogous to "Clôturée," or whether the Parcours simply stops rendering further steps.
- Step 79's ribbon entry (`grid-column:80`, `<span class="num">79</span>`) is physically located inline with its own card block (around what full-file line numbering places near the card content) instead of in the main "Ruban numéros" header block with every other step (grep confirms no `grid-column:80"` stepnum entry exists in the header region; the only one in the file sits beside the step's own cards). Whether this is a rendering bug (the column may not display in the header ribbon at all) is not verifiable from the spec text alone; flagged as unverified.
- Step 67: the automatic Slack "message à LUMECAV et Karol" after a litige is settled does not state whether it creates a task for either of them, so it is unclear whether this obeys the new "task only on click/decide" rule or is informational.
- Step 69: it is not specified whether the physical relabelling at step 76 requires peeling off the old "Réf. CBDOO à venir" label first, or whether the new label is simply stuck over it.
- Step 74: "Nom recyclé d'un produit en rupture accepté" (a name recycled from an out-of-stock product is accepted) is stated as a rule but the mechanism for finding/matching that prior product's own Réf. CBDOO and WordPress sheet is only asserted ("même fiche WordPress"), not described.
- Step 55: not specified whether the Slack to Lukasz for a surplus quantity creates a task or is informational-only (the card text never says "tâche"); inferred as informational per the new global rule, but not explicit.

## 6. Contradictions and smells

**Doublon steps: which earlier step, and what kind of duplication.**
This whole sub-slice (53-58, 65-69, 75) mirrors the "déjà en ligne" (already-listed product) quality-control flow from steps 40-51/69. In every case it is the same screen and same mechanism reused for a second, parallel fork of the process (new products vs. already-listed products), not a redundant re-run of the same batch. It represents genuinely repeated physical labour by design (LUMECAV weighs, checklists, photographs and labels a new-product batch exactly as it would an already-listed one), because the two batch categories are handled as separate branches of the same page:
- 53 doublon of 40 (pesée / weighing): same screen, correct match.
- 54 doublon of 41 (quantité manquante): card text correctly says "colonne 41"; the step's own ribbon title instead says "(doublon 42)", a mismatch (see below).
- 55 doublon of 42 (Slack quantité en plus): card text correctly says "colonne 42"; ribbon title says "(doublon 43)": mismatch.
- 56 doublon of 43 (checklist): card and ribbon agree implicitly (no bad ribbon annotation here).
- 57 doublon of 44 (sachet par sachet): consistent.
- 58 doublon of 45 (photo produit ouvert): consistent, though the button behaviour genuinely differs (no "Valider" here; new products route through naming first).
- 65 doublon of 46 (verdict Prêt à produire) per card text; ribbon title says "(doublon 47)": mismatch.
- 66 doublon of 47 (verdict Litige) per card text; ribbon says "(doublon 48)": mismatch.
- 67 doublon of 48 (litige tranché) per card text; ribbon says "(doublon 49)": mismatch.
- 68 doublon of 49 (grammage sachet) per card text; ribbon says "(doublon 50)": mismatch.
- 69: the r-auto (printer) card says "Doublon de la colonne 50" (correct: step 50 is "Étiquettes (déjà en ligne)"), but the r-crm card for the SAME step 69 says "Doublon de la colonne 51" (step 51 is "Ensachage (déjà en ligne)", the wrong target). This is a self-contradiction inside one step, not just a ribbon/card mismatch.
- 75 doublon of 69 (reprint doublons the original print, within the new-product fork itself): consistent and correctly self-referential.

Pattern: every "(doublon N)" annotation living in the ribbon title text is exactly one number too high compared to what the card body says and what the target step's own title actually describes (54, 55, 65, 66, 67, 68). This is very likely a leftover of the v56→v58 renumbering described in the brief: when old step 34 was removed and everything downstream shifted down by one, the inline "Doublon de la colonne N" prose inside the cards appears to have been corrected, but the short "(doublon N)" parenthetical baked into several ribbon titles was not. The v56-era off-by-one bug is not fixed; it has simply moved from the cross-references to the ribbon titles.

**Cross-reference check, "(colonne N)" in prose.** Sampled several:
- Step 61's card (grid-column 62) correctly writes "la liste des noms proposés (colonne 60)": 60 is indeed the noms-proposés step. Correct.
- Step 59's card (grid-column 60), however, refers to the very same target ("Étape suivante, sur la même page: la liste des noms proposés") as "(colonne 61)": one too high. Two cards point at the same destination step with two different numbers, one right (60) and one wrong (61).
- Step 59 and step 61 also both cite "Valider le contrôle qualité (colonne 62)" and "l'étape Nom proposé de la page de contrôle (colonne 62)" respectively: both correctly point at step 62.
- Step 74's card correctly cites "Réimpression des étiquettes débloquée (colonne 75)" and "clôture possible (colonne 80)": both match their targets (num75, num80).
- Step 75's own r-auto card, describing the very same unblocking event, instead writes "impression des étiquettes débloquée (76)": using the grid-column number (76) rather than the step number (75) used everywhere else for the identical fact. Minor but real: two different numbering conventions (step number vs. grid-column) are used for the same event within pages that are otherwise consistent about using step numbers.

Net effect for a developer: cross-references inside step titles and card prose cannot be trusted at face value in this slice; the actual target must be resolved by matching the referenced text/purpose against the step ribbon, not by taking the printed number.

**Label print / reprint / re-glue sequence.** The spec is aware of its own inefficiency and says so in its own UI copy at step 69: if the name can be settled immediately (a phone call to CBDOO), LUMECAV should wait and print once, "rien à recoller" (nothing to reglue). The fallback path ("Imprimer sans nom") is explicitly a second-best option that causes a full extra pass: print placeholder labels (69), bag (70), glue (71), physically set the batch aside (72), reprint the real labels only once the name is validated potentially much later (74→75), and hand-reglue every bag in numbered order (76). This is real, acknowledged waste (double printing, double gluing, a temporary storage detour), not a specification bug, but it is only a soft nudge ("if you can, call CBDOO") rather than an enforced workflow, so in practice the wasteful path may become the default whenever naming takes any time, which given the separate Gauthier/Lukasz Slack arbitration (step 64) with no deadline, seems likely to be often.

**Ribbon entry for step 79 is structurally misplaced.** Every other step's `<div class="stepnum"...>` title sits in the single "Ruban numéros" header block (lines ~181-349 range of the document). Step 79's stepnum div instead sits inline immediately above its own card content near the end of the file, and no `grid-column:80` stepnum entry exists anywhere in the header block (confirmed by search). Functionally the CSS grid may still place it correctly since grid-column is set explicitly, but structurally this is the one step in the whole document whose ribbon entry was not integrated into the canonical numbering block, a visible seam left by treating step 79 as an insertion rather than a native part of the sequence.

**Phase boundary.** The document's own phase legend ("Phases: A 1 à 25 · B 26 à 80 · C 81 à 93 · D 94 à 99 · E 100 à 116") is consistent with this slice: step 80 (Clôturée) is the last step of Phase B, matching the brief. No discrepancy found there for this slice.
