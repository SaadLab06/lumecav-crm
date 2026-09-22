# Slice B1: Parcel reception and quality control (steps 26 to 52), v58 numbering

Source: `phase-a-crm-horizontal-v2-58-2.html`, lines 697 to 1023 (cards), header/global rules at lines 181 to 349, step-title ribbon at lines 217 to 335.

## 1. Plain-English walkthrough

### Receiving a parcel (26-30)
**26. + Réception.** LUMECAV clicks "+ Réception" (on the "Colis" screen or from a Parcours' "Colis reçu" step). The CRM creates a reception record: "N° réception" (field 48, format REC-AAAA-NNN) and "Date réception" (field 30, today). This opens the parcel's own Parcours starting at "Fiche colis".

**27. Photo étiquette d'expédition.** LUMECAV photographs the shipping label (field 31, mandatory). No photo, no progressing to "Relier".

**28. Colis abîmé.** LUMECAV optionally checks "Colis abîmé" (field 32); if checked, a mandatory photo of the damaged carton is taken. No Slack message fires here directly, this flag is echoed later in the messages of steps 36, 42 and 47.

**29. Lecture IA.** The system (AI) reads the shipping label photo to extract "Expéditeur" (field 33) and "Transporteur" (field 8), and tries to match the Expéditeur to a known "Fournisseur" (field 7). If no match, the label shows "fournisseur inconnu" and LUMECAV picks the supplier manually at step 31. Carrier list is fixed: CHRONOPOST, COLISSIMO, GLS.

**30. Sélection de la réception.** LUMECAV picks, from the unified "Colis à traiter" list on the Colis screen, which reception to work on next (list shows N° réception, Expéditeur, Fournisseur or "inconnu", date, damaged flag). This is the first half of what the cards internally call "étape Relier"; the actual linking button lives on step 31.

### Linking to an order, or marking as samples (30-33)
**31. Relier à la commande.** LUMECAV links the reception to one of the supplier's orders whose "Statut commande" (field 14) is Payé, Expédié, or Réception en cours with an expected parcel. On click: "N° commande" (field 47) and Transporteur are written on the reception, order status becomes "Réception en cours", the "Colis en route" task is cleared from LUMECAV's Mon poste, and if the order has a new product, a one-time information-only Slack to Lukasz fires ("Nouveau produit reçu", no task created, replacing the old dead "créneau" slot). The parcel's Parcours becomes the order's Parcours, landing on "Échantillons" (since the video is already done). A "Corriger" option exists to detach a wrongly linked parcel, but only before the samples question is answered and before any product line has been processed.

**32. Aucune commande (échantillons).** If no matching order exists, LUMECAV clicks "Aucune commande", then takes mandatory photos of all sample sachets (field 37, one photo for the whole set). The reception is marked "Échantillons" with no order number, and Slack notifies Lukasz (with a task in his Mon poste). This closes the parcel's journey via the (separately numbered, undefined in this slice) "Photos échantillons évalués" step.

**33. Vidéo d'ouverture.** Per the rule added 21/09, LUMECAV must film the parcel opening before linking it to an order, because the contents (not the paperwork) determine which order it belongs to. Recording is enabled once the parcel's photo/damage fields are complete; the video (field 35) is written to the reception's journal and gets copied onto the order once linked. Mandatory: without it, "Relier" and "Aucune commande" both stay disabled. v1 is phone recording only; a fixed camera is a later idea.

### Samples inside an order's own parcel (34-37)
**34. Liste des produits triée.** Once the samples question (step 37) is answered, the system displays the order's product list, already-online products first, new products last, each showing Réf. Fournisseur (field 3), Réf. CBDOO (field 6), Quantité commandée (field 23). Per product, the Parcours walks through: Présent/absent, Analyse fournisseur, Contrôle qualité, then Litige tranché if needed, Étiquettes, plus a product sheet for new products.

**35. Présent / absent.** LUMECAV marks each line present or absent (field 36). Present unlocks "Contrôler". Absent Slacks Lukasz, puts the line into "colis attendu" (waiting for another parcel) without triggering a dispute or a control, and keeps the order open under "Commandes attendues". If the parcel never arrives, Lukasz clicks "Pas reçu" on that line (from the order sheet or from the Présent/absent step of the Parcours), setting "Prêt à produire ?" (field 13) to "Pas reçu" so the line can close and the order can eventually be closed (step 80).

**36. Slack: produit absent.** Automatic message to Lukasz on the #reception channel when a line is marked absent, carrying order, supplier, Réf. Fournisseur, Batch, damaged-parcel flag, and a link to the order sheet.

**37. Échantillons dans le colis?** First question on the order's Parcours after linking (before the product list): were there samples in this parcel? If yes, LUMECAV enters a sample count then takes one photo of all samples (field 37); this Slacks Lukasz (once, after the photo) and creates two tasks: "Échantillons dans le colis" for Lukasz and "Évaluer les échantillons" for LUMECAV (at step 79 in the ribbon numbering, which is not itself given a title in this document, see section 6). If no, or once the sample photo/count is done, the product list (step 34) appears and the per-product loop starts. Nothing on individual products can be touched until this question is answered.

### Per product: supplier analysis and quality control (38-48)
**38. Analyse Fournisseur OK?** For each present line, LUMECAV or Karol marks the supplier's lab analysis as "Reçue OK" or "Manquante". "Manquante" Slacks Karol (to chase the supplier). Analysis status is a prerequisite for "Contrôler" (step 34) but "Manquante" alone is enough to unlock it, the physical control does not have to wait for the paperwork.

**39. Upload de l'analyse.** Once "Reçue OK", LUMECAV or Karol uploads the analysis file/photo onto that line; the file is stored to the Drive and linked as "Analyse fournisseur (fichier)" (field 16).

**40. Pesée (déjà en ligne).** LUMECAV weighs the product and records "Quantité reçue (kg)" (field 4). If a second parcel for the same batch arrives before the verdict, the new weight is added to the first. Visible to LUMECAV, Lukasz and Karol (an explicit exception to the general LUMECAV-restricted-visibility rule, see cross-cutting notes).

**41. Quantité manquante.** Automatic calculation: commanded minus received (field 15). Under-delivery is flagged in orange on the line (no message needed, the dispute at step 47 covers it); over-delivery (negative value) triggers the Slack at step 42.

**42. Slack: quantité en plus.** Automatic message to Lukasz when the missing-quantity calculation is negative (more received than ordered).

**43. Checklist qualité.** LUMECAV answers 12 fixed yes/no (or sec/OK/humide) questions about the product (seeds, mould, humidity, needs cleaning, branches, smell OK, smell after crushing, heads crumbling, colour OK, matches previous batch, small bud present, trim present). Guided one question at a time; a wrong answer is later flagged "à revoir" and feeds the verdict.

**44. Sachet par sachet.** LUMECAV opens every supplier sachet in the batch and answers whether there is a quality difference between them; "yes" requires a mandatory comment (field 17).

**45. Photo produit ouvert.** LUMECAV takes a mandatory photo of the opened product (field 38). This is the last input before the verdict button ("Valider le contrôle qualité") becomes available.

**46/47. Verdict.** Clicking "Valider le contrôle qualité" computes the outcome automatically from all conditions: present, received quantity at least equal to ordered (zero tolerance for shortfall), all 12 checklist answers correct, and no inter-sachet difference. All true: "Prêt à produire ?" = Prêt à produire (step 46), no Slack, moves to labelling. Any one false: "Prêt à produire ?" = Litige (step 47), the line is stopped (LUMECAV puts the product back in its sealed supplier bag), Slack to Lukasz naming the failing condition(s), and it shows as an orange "Litige" badge in the Parcours, the Blocages tab and the kanban card.

**48. Lukasz tranche le litige.** Lukasz alone resolves the dispute with one of three buttons: "Prêt à produire" (line resumes, Slack to LUMECAV), "Problème fournisseur" (no bagging, order can't close until re-resolved, Slack to LUMECAV, button then hides itself), or "Retour fournisseur" (line closed for good, Slack to both LUMECAV and Karol, Karol only enters the loop for an actual return). A required comment (field 17) accompanies "Problème fournisseur" and "Retour fournisseur". The decision stays correctable until labels are printed. Note: for LUMECAV, while the dispute is open, this step shows a special orange notice ("Litige en cours. Appelle CBDOO pour le régler." then "En attente de CBDOO") rather than the plain restricted bar described by the global visibility rule.

### Bagging and labelling (49-52)
**49. Grammage sachet.** The system derives the bag weight per product from "Catégorie de prix" (field 20): Cher to 250g, Moyen to 500g, Destock to 1kg. Lukasz or LUMECAV can override it by hand until labels are printed; who and when is journalled.

**50. Étiquettes.** LUMECAV prints one label per bag (Réf. CBDOO, Batch, Grammage sachet, n/N, QR code) once "Prêt à produire" is set; this creates one "Sachet" (field 41) record per label, each carrying its own weight (remainder bag gets the leftover weight and is sold last). Printing is only the last action once LUMECAV confirms "Tous les sachets sont étiquetés"; only then does the Parcours move to the next product. Visible to LUMECAV, Lukasz and Karol.

**51. Ensachage.** LUMECAV physically bags the batch according to the printed grammage.

**52. Étiquettes collées.** LUMECAV sticks one label per Sachet, in printed order (1/N, 2/N...).

## 2. Who does what

| Actor | What they own in this slice | Screens they touch |
|---|---|---|
| LUMECAV | Parcel intake, photos, damage flag, opening video, linking to order or marking samples, présent/absent, weighing, checklist, sachet comparison, opened-product photo, printing/applying labels, bagging | Colis, Parcours du colis, Parcours de la commande (screens H: Contrôle qualité; J: Étiquettes) |
| Karol | Alternate actor for "Analyse Fournisseur OK?" (step 38) and analysis upload (step 39); receiver of "Analyse manquante" Slack (step 38); joins the loop only for "Retour fournisseur" (step 48) | Parcours de la commande |
| Lukasz | Receives absent/surplus/samples/litige Slacks and tasks; clicks "Pas reçu" for a parcel that never arrives (step 35); decides the dispute verdict Prêt à produire / Problème fournisseur / Retour fournisseur (step 48); can override Grammage sachet (step 49) | Parcours de la commande, Mon poste |
| Automatique (system/AI) | Reads shipping label (Expéditeur, Transporteur, Fournisseur match, step 29); calculates Quantité manquante (step 41); calculates the Prêt à produire/Litige verdict (steps 46-47); derives Grammage sachet from Catégorie de prix (step 49); sends every Slack message in this slice | CRM background, Slack |
| BDD (database) | N° réception, Date réception, photos, Colis abîmé, Expéditeur, Transporteur, Fournisseur link, N° commande, Statut commande, Vidéo, Échantillons fields, Présent/absent, Analyse Fournisseur OK?, Analyse fournisseur (fichier), Quantité reçue, Quantité manquante, checklist answers, Commentaire, Photo produit ouvert, Prêt à produire ?, Grammage sachet, Sachet records | (data layer, no screen) |

## 3. Data written

| Field name (French) | Field number | Written at step | Table/entity |
|---|---|---|---|
| N° réception | 48 | 26 | Réception |
| Date réception | 30 | 26 (created), 40 (also written) | Réception |
| Photo étiquette d'expédition | 31 | 27 | Réception |
| Colis abîmé (case + photo carton) | 32 | 28 | Réception |
| Expéditeur | 33 | 29 (read), 31 (added to Fournisseur sheet if new) | Réception / Fournisseur |
| Transporteur | 8 | 29 (read), 31 (written) | Réception |
| Fournisseur (link to Expéditeur) | 7 | 29 | Réception / Fournisseur |
| N° commande (written on the reception) | 47 | 31 | Réception |
| Statut commande | 14 | 31 (to Réception en cours), 46/47 (implicit reference) | Commande |
| Réception marked Échantillons, no N° commande | 47 (absence of) | 32 | Réception |
| Photos échantillons | 37 | 32 (no-order path), 37 (order path) | Réception |
| Vidéo d'ouverture | 35 | 33 | Réception, then Commande once linked |
| Présent / absent | 36 | 35 | Ligne produit (Batch) |
| Prêt à produire ? = Pas reçu | 13 | 35 (by Lukasz, "Pas reçu") | Batch |
| Analyse Fournisseur OK? (Reçue OK / Manquante) | 21 | 38 | Batch |
| Analyse fournisseur (fichier) | 16 | 39 | Batch |
| Quantité reçue (kg) | 4 | 40 | Batch |
| Quantité manquante (kg) | 15 | 41 (calculated) | Batch |
| Checklist qualité (12 answers) | (unnumbered, 12 fields) | 43 | Batch |
| Commentaire | 17 | 43, 44, 48 (optional/conditional) | Batch |
| Différence entre sachets fournisseur (oui/non) | (unnumbered) | 44 | Batch |
| Photo produit ouvert | 38 | 45 | Batch |
| Prêt à produire ? = Prêt à produire / Litige | 13 | 46, 47 | Batch |
| Prêt à produire ? updated (verdict) | 13 | 48 | Batch |
| Grammage sachet | 40 | 49 | Batch |
| Sachet (one per label, with its weight) | 41 | 50 | Sachet |

## 4. Flow graph

```mermaid
flowchart TD
  S26["26. LUMECAV clicks + Reception: N° réception created"] --> S27["27. Photo étiquette d'expédition"]
  S27 --> S28{"28. Colis abîmé?"}
  S28 -->|oui| S28p["Photo carton, flag stored"]
  S28 -->|non| S29
  S28p --> S29["29. AI reads Expéditeur, Transporteur, matches Fournisseur"]
  S29 --> S33["33. Vidéo d'ouverture recorded, mandatory"]
  S33 --> S30["30. LUMECAV selects réception in Colis à traiter"]
  S30 --> S31{"31. Relier à la commande?"}
  S31 -->|fournisseur inconnu| S31u["LUMECAV picks fournisseur manually"]
  S31u --> S31
  S31 -->|no matching order| S32["32. Aucune commande: samples path"]
  S32 --> S32a["Photos échantillons taken, Slack Lukasz"]
  S32a --> S79["Undefined step: Échantillons évalués"]
  S31 -->|linked| S37{"37. Échantillons dans le colis?"}
  S37 -->|oui| S37y["Count plus photo, Slack Lukasz, task LUMECAV eval"]
  S37 -->|non| S34
  S37y --> S34["34. Product list displayed, per product loop"]
  S34 --> S35{"35. Présent ou absent?"}
  S35 -->|absent| S36["36. Slack Lukasz: produit absent"]
  S36 --> S35b["Lukasz clicks Pas reçu if never arrives, line closes"]
  S35 -->|présent| S38{"38. Analyse fournisseur OK?"}
  S38 -->|Manquante| S38m["Slack Karol to chase supplier"]
  S38m --> S40
  S38 -->|Reçue OK| S39["39. Upload analyse file"]
  S39 --> S40["40. Pesée: Quantité reçue kg"]
  S40 --> S41["41. Quantité manquante calculated"]
  S41 -->|négative, surplus| S42["42. Slack Lukasz: quantité en plus"]
  S41 -->|zéro ou positive| S43
  S42 --> S43["43. Checklist qualité, 12 questions"]
  S43 --> S44["44. Sachet par sachet: diff qualité?"]
  S44 --> S45["45. Photo produit ouvert"]
  S45 --> S46{"46 slash 47. Verdict: all conditions met?"}
  S46 -->|oui| S46y["46. Prêt à produire"]
  S46 -->|non, une condition fausse| S47["47. Litige: line stopped, Slack Lukasz"]
  S47 --> S48{"48. Lukasz tranche"}
  S48 -->|Prêt à produire| S48a["Slack LUMECAV, line resumes"]
  S48 -->|Problème fournisseur| S48b["No bagging, order stays open"]
  S48 -->|Retour fournisseur| S48c["Line closed, Slack LUMECAV and Karol"]
  S46y --> S49
  S48a --> S49["49. Grammage sachet from Catégorie de prix"]
  S49 --> S50["50. Print labels, N Sachet records created"]
  S50 --> S51["51. Ensachage: product bagged"]
  S51 --> S52["52. Étiquettes collées per sachet"]
  S52 --> NEXT["Next product, or step 80 Commande Clôturée"]
```

## 5. Open questions

- Step 32/37 reference a step "Échantillons évalués" at ribbon position 79 (grid-column 80), but the stepnum ribbon has no title for that column at all (it jumps from step 78 "Photos: nouveau produit" straight to step 80 "Commande Clôturée"). A developer cannot know what screen or fields this step needs. Cited at steps 32 and 37.
- Step 33: recording is "depuis le téléphone (v1)... Caméra fixe : plus tard". No spec for what happens if the phone has no storage/connectivity, or how a fixed camera would integrate later. Not specified.
- Step 29: carrier list is a fixed enumeration (CHRONOPOST, COLISSIMO, GLS). Unclear what happens for a genuinely unlisted carrier, does "Transporteur" stay empty, free text, or force manual entry. Not specified.
- Step 35/step "Pas reçu": no time limit or reminder cadence is defined for how long a line can sit in "colis attendu" before Lukasz is expected to click "Pas reçu". Not specified.
- Step 38: "Contrôler" is unlocked with "Manquante" already, meaning quality control can be validated (and, per step 46, contribute to "Prêt à produire") before the supplier's lab analysis ever arrives. Whether this is intentional or an oversight (a batch could ship as "Prêt à produire" with a permanently missing certificate of analysis) is not addressed.
- Global rule: "Jamais deux tâches identiques ouvertes pour la même personne." No definition of what makes two tasks "identical" (same step + same order? same step alone regardless of order?) is given, which matters for this slice since several steps (36, 38, 42) generate near-identical repeated Slack/task types across different products of the same order.
- Global rule: "Corriger cette étape" is described for person-driven steps but this slice contains several automatic (r-auto) steps (29 AI reading, 41 quantity calculation, 46/47 verdict). Whether these automatic steps also expose a "Corriger cette étape" button, or only the surrounding human steps do, is not specified.
- Step 48: the special LUMECAV-facing orange banner ("Litige en cours. Appelle CBDOO...", then "En attente de CBDOO") is described only for this one step. Whether other steps outside this slice that are not LUMECAV's own also get a custom message instead of the generic restricted bar is not addressed here.
- Step 40: "Deuxième colis... nouvelle pesée additionnée à la première" says weights sum automatically, but does not say whether LUMECAV is shown a running total before saving, or whether the audit trail records both individual weighings.

## 6. Contradictions and smells

- **Check (a), dead "Supprimée" placeholder:** a full-document search for "Supprimée" returns zero matches anywhere in `phase-a-crm-horizontal-v2-58-2.html`. The old v56 step 34 ("Supprimée : créneau") has been physically removed, not just hidden or renumbered around. The only visible trace is a run of blank lines between the step 33 card block and the `<!-- 34 -->` comment (source lines ~83-89), which is pure whitespace, not a leftover empty card. Confirmed clean.
- **Check (b), "(colonne N)" cross-references:** every inline "(colonne N)" reference inside the card text of this slice was checked against the step-title ribbon and matches the *step number* (not the CSS grid-column) correctly under v58 numbering. Examples: step 26's card says "(colonne 27)" for Fiche colis, and step 27 is indeed titled "Photo étiquette d'expédition" under the "étape Fiche colis" grouping; step 31's card says "Aucune commande (colonne 32)" and step 32 is indeed "Colis abîmé... Aucune commande : échantillons"; step 46's consigne says "colonnes 46 et 65" and step 65 is indeed the "nouveau produit" duplicate of the verdict; step 47 says "colonnes 47 et 66" (matches), step 48 says "colonnes 48 et 67" (matches), step 50 says "colonnes 50 et 69" (matches). So the renumbering correctly updated all the inline "(colonne N)" pointers found in this slice.
- **However, the stepnum ribbon's own "(doublon N)" suffixes were NOT updated and are now off by one.** Ribbon titles: step 65 "Verdict Prêt à produire (doublon 47)", step 66 "Verdict Litige (doublon 48)", step 67 "Litige tranché (doublon 49)", step 68 "Grammage sachet 40 (doublon 50)". Under current v58 numbering the products of these doublons are actually step 46 ("Verdict Prêt à produire"), step 47 ("Verdict Litige"), step 48 ("Lukasz tranche le litige"), step 49 ("Grammage sachet"), i.e. the "(doublon N)" labels should read 46, 47, 48, 49, not 47, 48, 49, 50. This is exactly the kind of stale artifact the renumbering was supposed to fix: it was fixed for the inline card-text cross-references but missed in the ribbon's own title suffixes. A developer using only the ribbon titles to navigate would land one step off.
- **"Relier" spans two step numbers with the same label.** The card at step 30 (grid-column 31) and the card at step 31 (grid-column 32) both self-identify in their `where` field as "Parcours du colis, étape Relier", even though the ribbon gives them different titles ("Sélection de la réception" for 30, "Relier à la commande" for 31). Step 33's card text says the Parcours "passe à Relier (colonne 30)" after the video, pointing at step 30, the selection half, not step 31, the button-click half. This is not strictly wrong (step 30 is the first screen of the same UI flow) but is a genuine ambiguity for whoever builds screen routing: is "Relier" one step or two adjacent ones sharing a name.
- **Task-creation rule illustrated inconsistently within the same step.** Step 31's card explicitly calls out the "Nouveau produit reçu" Slack as "information seule, sans tâche" (a direct, well-flagged example of the new "task only when someone must click or decide" rule), while nearly every other Slack in this slice (steps 32, 36, 38, 42, 47, 48) is followed by the boilerplate line "Chaque Slack ci-dessus crée aussi une tâche dans le Mon poste de la personne mentionnée (règle globale)". The document does not spell out the general test for which Slacks are informational versus actionable beyond this one worked example; a developer has to infer the rule per message rather than being given a checklist.
- **Duplicate calculation note.** The "Quantité manquante (kg)" consigne card (grid-column 42, step 41) is explicitly headed "Consigne, colonnes 41 et 54", pre-announcing its own doublon at step 54 (outside this slice, in slice B2), while the ribbon title for step 41 itself carries no "(doublon N)" suffix. So the doublon relationship is asserted one-directionally, from the consigne text, not from the ribbon title, unlike the 46/47/48/49 group above which is asserted from the ribbon (with the stale numbering noted above). The two mechanisms for marking "this step has a nouveau-produit twin" are inconsistent with each other.
