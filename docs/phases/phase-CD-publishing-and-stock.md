# Slice C+D (steps 81-99): Product page publishing and pricing + stock split

Source: `phase-a-crm-horizontal-v2-58-2.html` (v58), header/rules lines 181-349, cards lines 1271-1484.

## 1. Plain-English walkthrough

### PHASE C: WordPress product page (81-86)

**81. WordPress: existing page (recycled name).** Gauthier reuses the WordPress page of an out-of-stock product instead of creating a new one, because the new batch got a recycled name. Same category: updates "Caractéristiques" (42), re-reads the short and long description and either lightly adapts them (taste, CBD rate, texture) if they were rewritten recently, or fully regenerates them like a new product otherwise; ends by checking the title and meta description. Different category (example given: THCV moving to hydro) follows the full new-product process. Photos are handled separately at step 86. This process was written by Gauthier on 18/09/2026, so it is a documented human procedure, not CRM logic.

**82. WordPress: new product.** Gauthier creates a brand-new WordPress product page (branch taken when the name is new, not recycled).

**83. WordPress: formatting.** Gauthier lays out the page: a bulleted list built from "Caractéristiques" (42), a short description, a full description.

**84. Fiche rédigée (page drafted).** The CRM's Parcours screen shows the product's known fields (Réf. CBDOO 6, Nom proposé 43, Caractéristiques 42, Photo produit ouvert 38, Thread Slack produit 44) plus an empty yellow "Lien fiche WordPress" field. Gauthier pastes the WordPress URL; the CRM calls the WooCommerce API to resolve the WooCommerce product ID automatically (Gauthier never types it) and shows it. If the link doesn't resolve to a product, the CRM refuses with an error and keeps the "Fiche rédigée" button inactive. Once the ID resolves and the product status is "Nom validé," Gauthier or Lukasz click "Fiche rédigée": the link and ID are saved, status becomes "Fiche rédigée" (card moves on the Produits kanban), a message posts to Thread Slack produit (44), and the AI description check (step 85) auto-fires. A "Modifier le lien" button lets Gauthier/Lukasz recompute the ID later (until the page goes live), logged in the Journal.

**85. AI description check.** Automatically, right after step 84's click, the CRM's AI checks spelling/grammar, consistency with the "Caractéristiques" (42) entered back at step 59 (odor, appearance, taste, color, flower size), and the absence of any health/therapeutic claim. Gauthier reviews the live WordPress text in parallel and fixes what's flagged. Result (OK in green, or an orange list of flagged points) is stored; a flag posts to Thread Slack produit (44); a "Relancer la vérification" button lets Gauthier re-run the check after fixing WordPress. Product status doesn't change either way.

**86. Photos OK.** Karol pulls the approved photos from Drive onto the WordPress page and clicks "Photos OK" (active once status = "Fiche rédigée"), which sets status = "Photos OK," moves the kanban card, and posts to the thread ("Karol, prix et mise en ligne"). The card itself flags in red that the actual photo workflow is still undefined: task LU-20, owned by Karol.

### PHASE C: Pricing and go-live (87-93)

**87. Karol enters sale prices.** The CRM shows 6 empty, yellow "Prix de vente" (50) fields, one per pack size (1g, 4g, 10g, 20g, 50g, 100g), that Karol fills by hand: per Lukasz's 18/09 decision, there's no pre-fill until the pricing logic is defined (task LU-17). Under each price the CRM live-computes and shows the price per gram. "Valider les prix" activates once every size has a price; clicking writes them with state = "proposé," pings Lukasz on #achats, and creates a "Prix à valider" task in his Mon poste.

**88. Lukasz approves prices.** Lukasz reviews the proposed prices, can edit any of them (old/new value logged in the Journal), and clicks "Valider les prix" (always enabled while state = "en attente"). This sets state = "validé" with his name and date, notifies Karol on #achats with a Mon poste task, and clears Lukasz's own pending task. A step-local "Corriger la validation des prix" reverts state back to "en attente" as long as the page isn't live yet. Lukasz only.

**89. Go live.** Karol pastes the validated prices onto WordPress and publishes the product, then clicks "En ligne," which is active only once status = "Photos OK" AND the prices are validated (step 88). This sets status = "En ligne" (kanban card moves), unblocks order closing (referenced as "colonne 80," i.e. step 80 "Commande Clôturée"), posts a thread message that creates a "carrousel" task for Karol, and confirms WooCommerce sales will sync going forward by the stored product ID (step 100). The doc notes Karol pastes the prices "before clicking," but nothing in the CRM itself confirms what actually landed on WordPress at this point: see section 7.

**90. Homepage carousel.** Karol manually updates the WordPress homepage carousel. No CRM interaction is described here at all.

**91. Terminé (closed).** Karol or Lukasz click "Terminé" once status = "En ligne." This sets status = "Terminé" (page becomes read-only, stays listed 30 days on the Produits kanban then archives), posts a closing message to the thread, and triggers the second AI check (step 92).

**92. Second AI check.** Automatically, a 7-point audit runs: (1) page is published, not draft; (2) page name = Réf. CBDOO of the batch; (3) at least one photo present, from the current batch's Drive folder; (4) price on every pack size = the validated prices from step 88; (5) published description still matches Caractéristiques and has no health claim; (6) WooCommerce ID on the page = the CRM's stored ID; (7) product appears in the homepage carousel. All OK: silent. Any point flagged: message to Karol in the thread with the list; a "Relancer le contrôle" button lets Karol re-run after fixing WordPress. Status stays "Terminé" regardless of the result.

**93. Stale-status reminders.** Every card on the Produits kanban shows "Statut depuis [n] jours," turning orange once unchanged for 1 day. Automatically (implemented as a daily n8n check per the dev note), a reminder posts in the thread to whoever owns the current status. Gauthier for "Caractéristiques remplies" or "Nom validé," Karol for "Fiche rédigée," "Photos OK," or "En ligne", the day after, then every 2 days. "Terminé" cards disappear from the kanban after 30 days. Note: "Terminé" is not in the reminder-owner list, see section 6.

### PHASE D: local warehouse vs. rented box (94-99)

**94. Local/box split proposal.** Once a batch is bagged, the CRM (on the batch's Stock record) proposes how many "Sachets" (41) stay at the local warehouse versus go to the box, using a per-price-tier weight cap (Cher: 500g, Moyen: 1kg, Destock: 2kg: restated as "two bags per Réf. CBDOO"), plus the local storage slot for that Réf. CBDOO (set once by LUMECAV, reused for every batch). LUMECAV, Lukasz, and Karol can all see this; LUMECAV can jump to a filtered Scan or reprint labels from here; LUMECAV or Lukasz can override the proposed split, logged in the Journal.

**95. Scan to local.** LUMECAV scans (phone camera, QR) each bag they're physically keeping in the local warehouse. Each scan flips that "Sachet" (41) from "Au box" to "En stock local," assigns it the Réf. CBDOO's local slot, and logs two stock movements (box exit + local entry, quantity = "Grammage sachet" 40): total stock is unchanged, it's a transfer. Scanning an already-local bag just says so and does nothing else; scanning an empty bag is refused. Exceeding the proposed local cap is allowed, with a warning shown.

**96. Bags created "Au box."** Automatically, the moment labels print (steps 50/69, upstream of this slice), every bag ("Sachet" 41) of the batch is created with status "Au box" and one stock-entry movement each. Nothing is deducted from the box total until a local scan (step 95) happens.

**97. Print box map / head to the box.** Before going to the storage box, LUMECAV prints the placement sheet ("Plan du box," explicitly a duplicate of step 111's screen) listing where to drop off each bag and what to bring back. The button is only active if there's at least one bag to move or retrieve.

**98. Drop-off at the box.** LUMECAV places each "Sachet" (41) at the slot given by the box map ("cartographie du box"). The card itself flags in red that this box mapping still needs to be defined by Lukasz, after the stock calculation is in place (task LU-06).

**99. Stock is current.** The Stock screen aggregates, per Réf. CBDOO (6): total/local/box grams, sellable grams (step 101), bag counts by status (local/box/empty), the local slot, the latest batch, the price category, small-bud stock and its estimated stockout date (step 106), and alert markers (to bring back from the box, to reorder, promo, out of stock). A reference's stock in grams = the sum of its movements (local/box entries from 95/96, minus Phase E sales); bags give physical position, movements give the grams.

## 2. Who does what

| Actor | What they own in this slice | Screens they touch |
|---|---|---|
| Gauthier | Product page content (existing-page recycling and new-page creation, 81-83), pasting the WordPress link and triggering "Fiche rédigée" (84), running/re-running the AI description check (85) | WordPress, CRM Produits/Parcours, #produits thread |
| Karol | Photos onto WordPress (86, process undefined), entering proposed prices (87), publishing prices + product live (89), homepage carousel (90), closing the page (91), fixing points flagged by the second AI check (92), physically scanning/moving stock is NOT his: he stays on Produits/Stock read side | WordPress, CRM Produits/Parcours, #achats, #produits thread |
| Lukasz | Approving or overriding sale prices (88), receiving the "prix à valider" escalation, can correct the price-validation step | CRM Parcours, #achats |
| LUMECAV | Physical local/box split: proposing/executing the split (94), scanning bags to local (95), printing the box map (97), physically depositing bags at the box (98) | Scan (M), Stock (L) batch record, physical box |
| Automatique (CRM/AI/n8n) | Posting every thread message, running the two AI checks (85, 92), auto-creating "Au box" bags at label printing (96), the daily stale-status reminder job (93), computing aggregate stock (99) | CRM backend, Slack, n8n |
| BDD (database) | Not an actor; every status/field change above is written here: see section 3 | n/a |

## 3. Data written

| Field (French) | Field # | Written at step | Table/entity |
|---|---|---|---|
| Lien fiche WordPress | (none) | 84 | Fiche produit |
| ID produit WooCommerce | (none) | 84 | Fiche produit |
| Statut fiche produit = Fiche rédigée | (none) | 84 | Fiche produit |
| Résultat de la vérification IA (description) | (none) | 85 | Fiche produit |
| Statut fiche produit = Photos OK | (none) | 86 | Fiche produit |
| Prix de vente, état = proposé | 50 | 87 | Fiche produit / variation |
| Prix de vente, état = validé, par qui, date | 50 | 88 | Fiche produit / variation |
| Statut fiche produit = En ligne | (none) | 89 | Fiche produit |
| Statut fiche produit = Terminé | (none) | 91 | Fiche produit |
| Résultat du second contrôle IA | (none) | 92 | Fiche produit |
| Répartition proposée (nombre au local, nombre au box, emplacement) | (none) | 94 | Batch (5) |
| Sachet = En stock local + emplacement | 41 | 95 | Sachet |
| Mouvement de stock transfert (sortie box + entrée local) | (none) | 95 | Mouvements |
| Sachets créés = Au box | 41 | 96 | Sachet |
| Mouvement de stock entrée box | (none) | 96 | Mouvements |
| Emplacement au box par Sachet | 41 | 98 | Sachet |
| Stock par Réf. CBDOO en grammes, local / box | 6 | 99 | Stock (aggregate) |

Read-only in this slice (written elsewhere, referenced here): Réf. CBDOO (6), Caractéristiques (42, written step 59), Photo produit ouvert (38), Nom proposé (43), Thread Slack produit (44, created step 63), Batch (5), Grammage sachet (40), Catégorie de prix (20), Prix d'achat/g (12).

## 4. Integration surface

- **CRM to WooCommerce (read, automatic).** At step 84, pasting the WordPress link makes the CRM call the WooCommerce API to resolve and store the product ID. This is the only WordPress-facing call explicitly described as automatic in this slice.
- **Humans to WordPress (manual, everywhere else).** Every actual content change on WordPress (81-83 page creation/formatting, 86 photo upload, 89 pasting validated prices and publishing, 90 carousel update) is done by Gauthier or Karol by hand in the WordPress admin. **The doc never specifies the CRM writing to WordPress.** It only ever reads or looks up (step 84's ID lookup, and implicitly the two AI checks at 85 and 92, which must read live page content to judge spelling, price fields, and carousel presence. The doc never says how: scraping, a WooCommerce/WordPress REST read, or something else). This is worth flagging explicitly as vague: the AI checks assume live access to WordPress content but the retrieval mechanism is unstated.
- **WooCommerce to CRM (sales sync, direction and mechanism unspecified here).** Step 89 states "les ventes du site sont reliées par l'ID produit WooCommerce (colonne 100)" pointing forward to step 100 (Phase E, outside this slice). Nothing in 81-99 says whether that's a webhook, a poll, or a manual import.
- **Physical stock locations.** Local warehouse slot per Réf. CBDOO and box slot per Sachet are recorded purely inside the CRM: the local slot is entered once by LUMECAV on Stock (L) and reused; the box slot comes from a "cartographie du box" that step 98 explicitly says is still undefined (task LU-06). No external system is involved for physical placement. It's CRM data only, driven by LUMECAV's QR scans.
- **Slack.** #achats and the per-product thread in #produits receive one-way push notifications from the CRM at nearly every step transition (84, 85, 86, 87, 88, 89, 91, 92, 93). No step in this slice reads anything back from Slack.
- **n8n.** Named explicitly as the implementation mechanism for the daily stale-status check (step 93).
- **Drive.** Referenced only implicitly (photos "from the current batch's Drive folder," step 92's check #3); no upload action appears in this slice (photos were presumably captured earlier, in Phase B).

## 5. Flow graph

```mermaid
flowchart LR
  S80["80. Commande Clôturée (gate)"]
  ensach["Ensachage (steps 53/72/77, upstream)"]
  S100["100. Vente enregistrée (Phase E)"]

  subgraph PhaseC["PHASE C: product page + pricing (81-93)"]
    S81["81. WordPress: fiche existante (nom recyclé)"]
    S82["82. WordPress: nouveau produit"]
    S83["83. WordPress: mise en forme"]
    S84["84. Fiche rédigée, lien + ID WooCommerce"]
    D84{"ID WooCommerce trouvé?"}
    S85["85. Vérif IA de la description"]
    D85{"Description OK?"}
    S86["86. Photos OK (process LU-20 non défini)"]
    S87["87. Karol saisit les prix"]
    S88["88. Lukasz valide les prix"]
    D88{"Prix validés par Lukasz?"}
    S89["89. En ligne"]
    D89{"Photos OK et prix validés?"}
    S90["90. Carrousel accueil"]
    S91["91. Terminé"]
    S92["92. Second contrôle IA, 7 points"]
    D92{"Second contrôle OK?"}
    S93["93. Relance dès 1 jour, n8n quotidien"]
  end

  subgraph PhaseD["PHASE D: repartition local / box (94-99)"]
    S94["94. Répartition proposée local / box"]
    S95["95. Scan: au local"]
    S96["96. Sachets créés Au box"]
    S97["97. Impression plan du box"]
    S98["98. Dépôt au box (cartographie LU-06 non définie)"]
    S99["99. Stock à jour"]
  end

  S81 --> S83
  S82 --> S83
  S83 --> S84
  S84 --> D84
  D84 -->|"Non: erreur, bouton inactif"| S84
  D84 -->|Oui| S85
  S85 --> D85
  D85 -->|"Points signalés: Gauthier corrige"| S85
  D85 -->|OK| S86
  S86 --> S87
  S87 --> S88
  S88 --> D88
  D88 -->|"Corrige: repasse en attente"| S88
  D88 -->|Validé| S89
  S89 --> D89
  D89 -->|"Non: bouton inactif"| S89
  D89 -->|Oui| S90
  S90 --> S91
  S91 --> S92
  S92 --> D92
  D92 -->|"Points signalés: Karol corrige"| S92
  D92 -->|OK| S93
  S89 -.->|"débloque la clôture"| S80
  S89 -.->|"sync ID WooCommerce"| S100

  ensach --> S94
  ensach --> S96
  S94 --> S95
  S94 --> S97
  S95 --> S99
  S96 --> S98
  S97 --> S98
  S98 --> S99
  S99 -.->|"alimente"| S100
```

## 6. Open questions

- **Step 92 trigger and failure path.** Trigger is clear: "au clic Terminé (colonne 91)." Failure path is only partial: a flagged point messages Karol in the thread and offers "Relancer le contrôle," but nothing forces Karol to act. Critically, step 93's reminder list (Gauthier for "Caractéristiques remplies"/"Nom validé," Karol for "Fiche rédigée"/"Photos OK"/"En ligne") **does not include "Terminé."** So a product that fails the second AI check after closing has no automated nag to get it fixed: not specified in the doc.
- **Step 93 trigger, exact threshold.** The automatic card (r-auto) says the reminder logic keys off "12 h" without a status change; the CRM-display card and the title/dev-note both say "dès 1 jour" / "depuis 1 jour." Which threshold actually governs (12h or 24h) is not specified consistently: see section 7.
- **Local stock cap (step 94): weight tier vs. "two bags."** v58 states both the weight caps (Cher 500g / Moyen 1kg / Destock 2kg) and "soit deux Sachet par Réf. CBDOO" as if equivalent, but nothing in this slice fixes "Grammage sachet" (40) per tier, so the doc doesn't show how a weight cap always resolves to exactly two bags. The dev note itself flags the numbers as provisional ("Maximums à adapter plus tard selon le nombre de ventes"). **Partially resolved**: a concrete rule exists now (v56 apparently didn't state weights), but the two phrasings aren't reconciled and are marked temporary.
- **Box map ("cartographie du box," task LU-06).** **Still deferred** in v58. Step 98's dev card explicitly says it is "à définir par Lukasz après la mise en place du calcul du stock."
- **Pricing logic (task LU-17).** **Still deferred.** Step 87's dev card: "Logique de prix: reportée, à définir par Pépé à partir des prix d'achat et de vente que Lukasz lui transmet." Karol keys in every price by hand for now.
- **Photo process (task LU-20).** **Still deferred.** Step 86's Karol card: "Processus photo: à définir par Karol."
- **Mechanism behind the two AI checks (85, 92).** Not specified how the CRM's AI reads live WordPress content (scrape vs. API vs. something else) to judge spelling, price fields, and carousel presence.
- **Is Phase C/D part of the order's own Parcours, or a separate Produits/Stock journey?** Most cards in 81-99 live on "Produits (K)" or "Stock (L)" screens rather than a Commande screen, yet the header's numbering and Phases table (81-93, 94-99) present them as a continuous extension of the same 1-116 step sequence as the order flow. Not resolved in the doc; matters for how "Parcours: une commande se traite sur un seul écran... Dans l'ordre des colonnes" is meant to apply here.

## 7. Contradictions and smells

- **Mis-numbered cross-reference inside the slice.** Step 89's Karol card says "L'IA les contrôle au clic Terminé (colonne 92)," but "Terminé" is step 91, not 92 (step 92 is the AI check itself, and both step 91's own card and step 92's dev card correctly say "colonne 91" for the Terminé click). This looks like a leftover from renumbering and should read "colonne 91."
- **Likely stale reference: "ligne Saad colonne 74."** Four cards in this slice (steps 84, 86, 89, 91) cite "(ligne Saad colonne 74)" for the wording of their Thread Slack produit messages. But step 74's current title is "Nom validé, Réf. CBDOO (6)," not a messaging-convention note; the thread itself is created at step 63 ("Thread Slack produit 44 créé"). This cross-reference sits outside the audited 81-99 range and, per the version note, may be a dangling pointer left over from the renumbering elsewhere in the document, worth checking against the actual content at step 74 before building the Slack integration.
- **Pricing approval chain has a real gap, not airtight.** 87 (Karol proposes) → 88 (Lukasz validates) reads as a clean two-person approval. But 89's "En ligne" button only checks CRM-side state (status = Photos OK + prices validated). It does not verify that what Karol actually pasted onto the live WordPress page matches the validated numbers. The only automated cross-check of "price on the page = validated price" is point 4 of the second AI audit (step 92), which fires only after Terminé (step 91), i.e. after go-live and after the carousel update (step 90), and possibly days later given step 93's reminder isn't even about pricing. A wrong price can go live and stay live for a while before anything catches it.
- **Duplicate correction mechanisms for price states.** Step 88's card documents a step-local "Corriger la validation des prix" (Lukasz only, reverts "validé" to "en attente" until live). The v58 global rules add a separate, general "Corriger cette étape" button whose correctable-state list explicitly includes both "prix proposés" and "prix validés." The doc never says whether these are the same control described twice, or two different affordances that could conflict (e.g., different actors, different scope of what gets reverted).
- **Order-closing dependency (step 80) vs. Parcours "one step at a time in column order."** Step 89 states the order can only close ("La commande peut clôturer") once the product goes live, even though "Commande Clôturée" is column 81 (step 80), earlier than columns 82-90 (steps 81-89) in the board's own ordering. V58's new global rule directly addresses this: multiple yellow ("jaune") steps can be active at once across different actors/tracks, and the rule's own worked example is exactly this pair of phases ("Lukasz valide les prix pendant que LUMECAV range"). So this is **no longer a bare contradiction** the way it would be under a strict single-column-at-a-time reading, but it only works if steps 81-99 run on a separate Produits/Stock track from the order's own Parcours (see section 6's open question), which the doc doesn't state outright.
- **Reminder threshold mismatch at step 93.** The automatic (r-auto) card's own trigger condition ("depuis 12 h") doesn't match the CRM-displayed label and the dev note's rule text (both say "dès 1 jour" / "depuis 1 jour"). Internally inconsistent within the same step.
- **"Terminé" excluded from the reminder-owner list (step 93) despite step 92 being able to leave it in a flagged state indefinitely.** Combined with the point above about step 92's failure path, this is a gap: once "Terminé," nothing chases outstanding AI-flagged issues.
