# Phase E (steps 100-116): sales, stock movements, after-sales, restock alerts, running out of a strain

Source: `phase-a-crm-horizontal-v2-58-2.html`, cards from line 1485 to 1799 (end of file), step titles from lines 217-335 (v58 numbering, phase E = 100 to 116; the old dead placeholder step, "Supprimée: pesée du reste," is gone in v58, so the phase now has 17 steps instead of 18).

## 1. Plain-English walkthrough

### Sale ingestion (100-101)
**100. "Vente: enregistrée" (sale recorded).** Every paid WooCommerce order comes in through a webhook. For each order line the CRM finds the product by its WooCommerce product ID (entered back at step 84) to get its "Réf. CBDOO" (field 6). Grams sold = the variation weight (1g/4g/10g/20g/50g/100g) times quantity. A sale is pure information: it does **not** decrement stock. A sale of a variety's "small bud" option decrements that variety's small-bud pouch (step 105), not the main big-bud stock. A Box produit (bundle) sale explodes into one sale record per Réf. CBDOO in that day's bundle composition (step 109). A cancelled/refunded WooCommerce order cancels the sale record. If the WooCommerce product ID is unknown to the CRM, the sale shows in orange as "produit non relié," to be linked by Karol on the product sheet (step 84); the doc does not say this raises a Slack or task (see section 7).

**101. "Karol: mouvements de stock et CRM SAV."** The Stock screen shows two parallel numbers side by side for each Réf. CBDOO: "stock théorique" (Karol's own paper-style running total: bagged-at-reception grams minus site sales, Box produit sales, samples/gifts, replacements, plus customer returns) and "stock physique" (LUMECAV's number: weight of bags (field 41) not yet closed by a "Oui" answer, minus grams sold since the last "Oui"; this is the "vendable"/sellable figure). At each "Oui" (step 102) an "expected vs actual" gap is computed and logged, but **no alert fires** on it: Lukasz is meant to watch the logged gaps for a few weeks before setting real thresholds (task LU-19). The downstream alerts for "fin de variété proche" (113) and "rupture" (114) are based on LUMECAV's (physical) number, not Karol's theoretical one. Karol also owns defining the CRM SAV (after-sales mini-CRM) intake process for every movement type (sales, gifts, samples, returns, losses, small bud); this process is explicitly still undefined in v58 (red-flagged text).

### Bag closing and the loop it feeds (102)
**102. "Scan: Sachet vide, Oui / Non."** LUMECAV scans a bag's QR when it's finished. The screen shows the bag, Réf. CBDOO, Batch, and marks it "Vide" (empty), then blocks on a mandatory question: "Définir la small et la trim ?" (Define the small bud and trim?), Oui/Non, with a running counter of bags emptied since the last "Oui." From the 4th bag onward the "Non" button disappears entirely: an answer of "Oui" becomes mandatory. **Non**: the preparer pours the whole leftover (small bud and trim mixed) into the new bag, weighs nothing, no stock movement. **Oui**: the preparer weighs the small bud into the variety's small-bud bag, the trim into the variety's trim bag, types both weights; the whole group of bags emptied since the last "Oui" closes, an exit movement fires for the group's weight minus small minus trim, and the sales-since-last-Oui counter resets to zero. Scanning a bag that is "Au box" here is refused with a message pointing to the box-return screen (112). This step is explicitly the one named in the v58 global rules as the exception handled by "Corriger cette étape": the last bag's Oui/Non answer can be corrected (undoing the small-bud/trim entries, the group closure and its movements) as long as nothing else has been scanned since, even though the ordinary "Retour" button cannot undo it (a scan/weighing is not a simple "last click").

### After-sales movements entered outside the CRM (103-104)
**103. "Échantillons CRM SAV."** Jay logs samples given to customers in the CRM SAV; each entry becomes a "sortie échantillon" (sample exit) stock movement on local stock via an n8n webhook. The actual data-entry workflow inside the CRM SAV is explicitly still undefined ("à définir par Karol").

**104. "Autres mouvements (CRM SAV)."** The Mouvements screen lists every stock movement (entrée local, entrée box, sortie vide, transfert box→local, sortie échantillon, perte, retour client, reconditionnement small bud/trim), filterable by Réf. CBDOO, type, period. Karol or Lukasz can add a movement directly in the CRM for anything that didn't come through the CRM SAV. Jay separately enters losses, customer returns, and small-bud/trim "reconditionnement" (repackaging, same product, marked "promo," grams unchanged) in the CRM SAV. Same undefined-workflow caveat as 103, plus the product-replacement flow is explicitly deferred to task LU-18.

### Two kinds of small bud, and rupture forecasting (105-106)
**105. "Small bud et trim: sachets par variété."** There are two entirely separate "small bud" stocks that must never be mixed: the website's own "Small bud" product (bought and bagged normally from a supplier) and a variety's own small-bud/trim "leftover" bags, filled at every "Oui" (102) and sold via a "small bud" option on that variety's own product page. On a variety's first-ever "Oui," the CRM auto-creates the special small-bud and trim bags (their own QR codes, never scanned empty, reused forever). If the variety's product page has no small-bud option yet, a Slack goes to Lukasz with a task to create it on WordPress; clicking "Option créée" clears the task. Trim from a "cheap" variety's leftovers is meant to eventually feed a generic "Trim CBDOO" website product, but which price category counts as "cheap," and what to do with trim from other varieties, are both explicitly parked ("mis de côté") by Lukasz pending further decisions.

**106. "Rupture estimée."** Every day, for each Réf. CBDOO, the CRM computes a sale velocity (grams sold over a 30-day window, divided by days), days remaining (combined local+box stock divided by velocity), and an estimated rupture date. A reference is "at risk" once days-remaining drops under 14. No sales in the window means "pas de vitesse" and no date.

### Restock and reorder alerts (107-110)
**107. "Slack: à ramener du box" (bring back from storage box).** A reference is added to a "to bring back" list once it's at-risk (106) *and* local stock is low (one full bag or fewer, where a "full bag" is 250g/500g/1kg depending on price category). The full list goes to Lukasz by Slack twice a week (interim visit days: Monday and Thursday, itself still marked "à définir"). A separate, still-undefined (LU-13) export-time check is supposed to alert #stock/@LUMECAV/@Lukasz if an order needs more of a variety than local stock holds.

**108. "Slack: à recommander" (reorder from supplier).** Once a reference is at-risk and nothing is left at the box either, Lukasz gets a Slack with the last purchase's supplier, supplier reference, and buy price. A "Nouvelle commande chez ce fournisseur" button opens the ordering Parcours directly at step 2 (Devis/quote), **this is the explicit loop back into Phase A.**

**109. "Karol: composition des Box produit."** Karol manually maintains which Réf. CBDOO (and how many grams of each) sit inside each Box produit (bundle product), since bundles are plain WooCommerce products the CRM cannot read via API. Every composition change is timestamped; past sales keep whatever composition was active when they happened.

**110. "Alerte Box produit."** If a Réf. CBDOO inside a bundle becomes at-risk or hits 0g, the affected bundles show orange (at-risk) or dark orange (ruptured) on the Box produit tab, and Lukasz and Karol both get a Slack listing the affected bundles. There is no automatic fix; Karol has to remove or swap the variety by hand, both on WordPress and in the composition table (109).

### The physical box round trip (111-112)
**111. "Plan du box."** LUMECAV can print a pick sheet before a box visit: bags to drop off (created "Au box" since the last printed sheet) and bags to bring back (from the list in 107), ordered by storage location. The button is disabled when there's nothing to do either way. Which physical slot each Réf. CBDOO lives in ("cartographie du box") is explicitly not yet defined, deferred to task LU-06.

**112. "Scan: retour du box."** The doc calls this a literal duplicate of step 95 (scan at local): LUMECAV scans each returned bag, its status flips from "Au box" to "En stock local," and a transfer movement (exit box + entry local, quantity = that bag's fixed weight) fires. Once no bag of a reference remains at the box, it drops off the "à ramener" list.

### Running out of a strain and coming back (113-116)
**113. "Fin de variété proche: alertes 10 % et 2 sachets."** Two independent triggers, each capped at one alert per Réf. CBDOO until a new lot is scanned at local (95): (a) sellable grams (101) fall to 10% or less of the last lot's bagged weight, checked at every sale and every empty-bag scan; (b) after an empty-bag scan, 2 or fewer non-empty bags remain (local+box, special small-bud/trim bags excluded). Either way, a "Derniers sachets" banner appears on Scan and Stock, and Karol and Lukasz get a Slack plus a "Réassort à prévoir" task. This replaces the old manual "red carton" system entirely.

**114. "Rupture de la variété."** Once sellable grams hit 0, or the last bag is scanned empty, the variety shows dark orange with "rupture depuis le [date]" on Stock (and on the Box produit tab if it's inside a bundle). Karol and Lukasz get a Slack; Karol gets a task, "Couper [variété] sur le site." The variety stays flagged as ruptured until step 116.

**115. "Karol coupe la variété sur le site."** Karol's Mon poste task links straight to the variety on Stock. Karol removes the product from WordPress by hand (the CRM never pushes anything to the site) and clicks "Fait," which logs "coupée du site" with a date in the Journal.

**116. "Retour en stock."** Once a new lot of a previously-cut variety is scanned at local (95), Karol gets a Slack and a "remettre [variété] en ligne" task. Karol republishes it on WordPress by hand and clicks "Fait," logging "en ligne" with a date. **This is the other side of the loop**: it only fires once a reorder placed at step 108 has worked its way all the way back through Phase A/B/C/D to a fresh scan at local.

## 2. Who does what

| Actor | What they own in this slice | Screens they touch |
|---|---|---|
| Karol | Reviews/defines stock movement types and the CRM SAV process (101); receives restock/reorder/rupture Slacks and tasks (107, 108, 110, 113, 114, 116); maintains Box produit composition (109); clicks "Nouvelle commande" to reorder (108); cuts/republishes varieties on WordPress (115, 116) |
| Lukasz | Receives at-risk/restock/reorder/Box-produit/rupture/fin-de-variété Slacks and tasks (105, 107, 108, 110, 113, 114); creates the small-bud option on WordPress (105); sets the still-undefined "Oui" gap thresholds (LU-19, 101) and box-visit days (107) |
| Jay | Enters samples (103) and other movements: losses, customer returns, small-bud/trim "reconditionnement" (104), via the CRM SAV |
| LUMECAV | Scans bags empty and answers Oui/Non, including the small-bud/trim weigh-in (102); prints and works the box pick sheet (111); scans bags back from the box (112) |
| Automatique (system) | Ingests WooCommerce sales (100); computes rupture forecasts (106); fires all Slack alerts and tasks except the direct human clicks (105, 107, 108, 110, 113, 114, 116) |
| Site (WooCommerce, external) | Source of the sale webhook (100); never receives stock pushes from the CRM (101, 115) |

## 3. Data written

| Field name (French) | Field number | Written at step | Table/entity |
|---|---|---|---|
| Réf. CBDOO | 6 | 100, 102, 103, 104, 105, 106, 107, 108, 109, 111 | Sale record / movement / bag / forecast / lists |
| Sachet | 41 | 102, 112 | Bag status (Vide, En stock local, Au box) |
| Batch | 5 | 102 | Movement reference |
| Grammage sachet | 40 | 102, 112 | Exit and transfer movement quantity |
| Commentaire | 17 | 104 | Movement record |
| Fournisseur | 7 | 108 | "À recommander" list (last batch's supplier) |
| Réf. Fournisseur | 3 | 108 (displayed, not newly written) | Reorder list reference |
| Prix d'achat / g | 12 | 108 (displayed, not newly written) | Reorder list reference |
| Catégorie de prix | 20 | 107 (referenced for threshold, not itself written) | Determines "stock local bas" threshold |
| n° de commande site | (unnumbered) | 100 | Sale record |
| grammes vendus | (unnumbered) | 100 | Sale record |
| grammes (small/trim weighed) | (unnumbered) | 102 | Bag-close log, small-bud/trim bags |
| écart (gap) | (unnumbered) | 101/102 | Bag-close log only, no threshold applied |
| vitesse de vente, jours restants, date de rupture estimée | (unnumbered) | 106 | Per-Réf. CBDOO forecast |
| Small bud (g) | (unnumbered) | 105 | Per-Réf. CBDOO, dated |
| Composition des Box produit | (unnumbered) | 109 | Réf. CBDOO list per Box produit, dated |
| Plan du box imprimé, date | (unnumbered) | 111 | Print log |
| Variété marquée "derniers sachets", date | (unnumbered) | 113 | Variety flag |
| Variété en rupture, date | (unnumbered) | 114 | Variety flag |
| Variété coupée du site, date, par Karol | (unnumbered) | 115 | Variety flag |
| Variété remise en ligne, date, par Karol | (unnumbered) | 116 | Variety flag |

Note: steps 101 and 110 have no dedicated "BDD" (r-data) card in the doc at all; their outputs (the two stock numbers, and which bundles are affected) are described only in prose, not itemized as fields.

## 4. The alert and threshold catalogue

| Trigger | Exact threshold as written | Notified | Expected action |
|---|---|---|---|
| Unknown WooCommerce product ID on a sale (100) | Not numeric ("ID produit WooCommerce inconnu du CRM") | **Not specified**: no Slack/task described for this state | Karol links the product on its fiche (84) |
| Gap at "Oui" close (101/102) | **Not numerically specified.** Text: "Seuils d'écart au Oui: à fixer par Lukasz après quelques semaines de suivi (LU-19)." No interim number at all | None: explicitly "Pas d'alerte," gap only displayed and logged | Lukasz reviews logged gaps later to define real thresholds |
| Rupture estimée / "à risque" (106) | Sales window: 30 days. At-risk when days-remaining < 14 days | Orange listing at top of Stock screen; feeds 107/108/110/113 | None direct at this step; downstream alerts act on it |
| Stock local bas (107) | 1 full bag or fewer, where full = 250g (Cher), 500g (Moyen), or 1kg (Destock) per Catégorie de prix (20) | Slack #stock, @Lukasz, twice/week | Bring the reference back from the box; task auto-created (global rule) |
| Box visit days (107) | **Not fixed.** Interim value given: Monday and Thursday. Text explicitly red-flagged: "à définir par Lukasz quand tout sera optimisé" | n/a | n/a: placeholder with a working default |
| Order-export shortfall (107, task LU-13) | Grams needed for an order > local stock | Slack #stock, @LUMECAV, @Lukasz | "Should never happen" given buffer stock; automation itself still undefined |
| Nothing left at box, still at-risk (108) | Box stock = 0g | Slack #achats, @Lukasz | Click "Nouvelle commande chez ce fournisseur," reopens Parcours at step 2 |
| Box produit affected (110) | Contained Réf. CBDOO at-risk (106) or at 0g total stock | Slack #stock, @Lukasz, @Karol | Manual removal/replacement on WordPress and in composition (109) |
| Fin de variété proche: quantity path (113) | Sellable grams ≤ 10% of last lot's bagged-at-reception weight | Slack #stock, @Karol, @Lukasz, once per Réf. CBDOO | "Réassort à prévoir" task; cleared at next local scan (95) |
| Fin de variété proche: physical path (113) | ≤ 2 non-empty bags (local+box, special bags excluded) after an empty scan | Same as above | Same as above |
| Rupture de la variété (114) | Sellable grams = 0, OR last bag scanned empty | Slack #stock, @Karol, @Lukasz | Task at Karol: "Couper [variété] sur le site" |
| Retour en stock (116) | New lot of a previously-cut variety scanned at local (95) | Slack #stock, @Karol | Task: republish the variety, click "Fait" |
| Missing small-bud option (105) | First-ever "Oui" of a variety with no small-bud option on its product sheet | Slack #stock, @Lukasz | Create the option on WordPress, click "Option créée" |

The "fin de variété proche" thresholds (10% of lot, ≤2 bags) are stated as concrete numbers right in the step title itself ("alertes 10 % et 2 sachets"), the same document pattern used elsewhere for settled decisions. This reads as a threshold that has been finalized, unlike the "Oui" gap (LU-19), the box-visit days, and the export-shortfall automation (LU-13), all three of which are still explicitly red-flagged "à définir" in v58. This slice does not contain the earlier v56 wording to confirm what number, if any, preceded "10 %"/"2 sachets," but the doc's own internal convention (a red, bold "à définir" span) is present on the still-open items and conspicuously absent from 113's thresholds.

## 5. Flow graph

```mermaid
flowchart LR
  S95["95. Scan: at local (Phase D)"] --> S100["100. Sale recorded via WooCommerce webhook"]
  S100 --> S101["101. Karol: stock theorique vs stock physique"]
  S103["103. Samples entered by Jay (CRM SAV)"] --> S101
  S104["104. Other movements: loss, return, repack (Jay, CRM SAV)"] --> S101
  S101 --> S102{"102. Scan bag empty: define small/trim?"}
  S95 -.feeds bags into.-> S102
  S102 -->|"Non"| S102b["Pour residue into new bag, no weighing"]
  S102b --> S101
  S102 -->|"Oui (mandatory at 4th bag)"| S105["105. Fill variety small-bud and trim bags"]
  S105 --> S101
  S101 --> S106["106. Estimate rupture: 30-day window, 14-day threshold"]
  S106 --> D1{"At risk and local stock low?"}
  D1 -->|"box stock remains"| S107["107. Slack: bring back from box (2x/week)"]
  D1 -->|"nothing left at box"| S108["108. Slack: reorder"]
  S107 --> S111["111. Print box plan"]
  S111 --> S112["112. Scan: return from box (duplicate of 95)"]
  S112 --> S101
  S108 -->|"click: Nouvelle commande"| PA["Step 2: new Devis (loop into Phase A)"]
  S109["109. Karol: Box produit composition"] --> D2
  S106 --> D2{"110. Contained Ref at risk or ruptured?"}
  D2 -->|"yes"| S110["110. Alert: Box produit affected"]
  S110 --> Manual["Karol fixes composition and WordPress by hand"]
  S101 --> D3{"113. Sellable under 10% of lot, or 2 bags or fewer left?"}
  S102 --> D3
  D3 -->|"yes, once per Ref"| S113["113. Fin de variete proche alert"]
  S113 --> S108
  S101 --> D4{"114. Sellable at zero, or last bag scanned empty?"}
  S102 --> D4
  D4 -->|"yes"| S114["114. Rupture de la variete"]
  S114 --> S115["115. Karol cuts variety on WordPress"]
  S115 --> Cut["Variety marked cut from site"]
  Cut --> D5{"New lot of this variety scanned at 95?"}
  S95 --> D5
  D5 -->|"yes"| S116["116. Retour en stock: Slack to Karol"]
  S116 --> Online["Karol republishes on WordPress"]
  Online --> S100
```

The loop has two closing paths: the short internal one (sale/scan feeds 101, which feeds forecasts, which feed the next sale) and the long external one (108 reorders through Phase A, the order travels through Phases B-D, a fresh scan at 95 both restocks and, if the variety had been cut, triggers 116 to bring it back online, after which sales at 100 resume).

## 6. Open questions

- **Shrinkage/gap thresholds (LU-19), step 101/102.** Still unresolved in v58. The doc states the gap at each "Oui" is logged with no alert and that Lukasz will set real thresholds "après quelques semaines de suivi." No interim number, no formula for what counts as an acceptable gap. A developer cannot build any gap-triggered alerting from this doc today.
- **CRM SAV data-entry workflow, steps 101/103/104.** Still unresolved. Repeated red-flagged text: "Processus de saisie dans le CRM SAV: à définir par Karol." The doc names the movement types (échantillon, perte, retour client, reconditionnement, remplacement) and says each fires a webhook into the CRM, but never describes the CRM SAV's own screens, forms, or validation.
- **Product swap flow (LU-18), steps 101/103/104.** Still unresolved. Only one sentence exists: "Jay choisit quel produit on retire et par quoi on le remplace, mouvement 'remplacement' dans le CRM Stock (LU-18)." No screen, no field list, no rule for how it reconciles with Box produit composition (109) if a swapped product is inside a bundle.
- **Box cartography (LU-06), step 111.** Still unresolved. "Plan du box" already assumes each bag has an "emplacement" (location) used for sort order and printed on the pick sheet, but the actual location scheme is explicitly deferred: "Cartographie du box: à définir par Lukasz après la mise en place du calcul du stock." Not clear how "emplacement" values get assigned before that.
- **Order export automation (LU-13), step 107.** Still unresolved. Mentioned only as a cross-reference: "Alerte à l'export de commandes: dans le process export (LU-13 Automatiser l'export des commandes)." The export process itself is out of this slice's scope entirely, referenced but not specified.
- **Box visit days, step 107.** Not finalized: "Lundi et jeudi en attendant," explicitly marked "à définir par Lukasz quand tout sera optimisé." Unlike the four items above, this one at least has a concrete interim default a developer can hardcode temporarily.
- **"Produit non relié" (100).** No Slack or task is described for an unlinked WooCommerce product ID; a developer has no spec for how Karol is supposed to notice this state exists, beyond presumably seeing it in orange on the Ventes tab.
- **Small-bud/trim policy for "non-cheap" varieties (105).** Explicitly parked by Lukasz ("mis de côté... Pas bloquant"): which varieties are "pas chère" (by Catégorie de prix cutoff, unspecified), and what happens to trim from other varieties. Bags are tracked "en attendant" with no destination product defined.
- **"Dernier lot" ambiguity (113).** The 10% threshold is against "la quantité achetée du dernier lot," but the doc does not say what happens if two lots (old + newly arrived) of the same Réf. CBDOO are in stock simultaneously; which one is "dernier" for the percentage calculation is not spelled out.

## 7. Contradictions and smells

- **(a) Dead "Supprimée: pesée du reste" placeholder: confirmed removed.** Neither the stepnum ribbon (lines 217-335) nor the card range 1485-1799 contains any trace of it. The v58 stepnum block goes straight from step 113 ("Fin de variété proche") to step 114 ("Rupture de la variété," grid-column 115) with no gap, no orphaned comment, no leftover empty grid-column. The phase now legitimately ends at column 117 / step 116 ("Retour en stock," marked with the `last` CSS class). No dead cards survive in this range.
- **(b) Stock accounting is not closed.** Two independently-maintained numbers exist per Réf. CBDOO: "stock théorique" (Karol, built from CRM SAV entries whose intake workflow is undefined per LU-18) and "stock physique" (LUMECAV, built from bag weights and the Oui/Non close). The doc gives **no stated rule for which one wins when they disagree.** It states that alerts (106, 113, 114) are computed off the physical number, and separately, in an unrelated sentence at step 101, that "le stock fiable est celui du CRM", but that line contrasts the CRM's number against the *website's* own stock, not théorique against physique inside the CRM. Nothing reconciles the two CRM-internal numbers; the only mechanism that even measures their divergence (the "écart" logged at each Oui) explicitly does not alert and has no threshold (LU-19). Given that "stock théorique" is described as "calcul de Karol, sur le papier" (a paper-style manual running total) while "stock physique" is scan/weight-driven, the two can drift indefinitely with nothing in this slice that forces a reconciliation or write-down. This is a genuine open accounting gap, not just a documentation gap.
- **Task-creation rule inconsistency, step 100.** The v58 global rule states a task is created "seulement quand la personne doit cliquer dans le CRM ou décider." The "produit non relié" (unlinked product) state at step 100 clearly requires Karol to decide/act (link the product), yet no Slack or task is described for it anywhere in this slice, unlike every other actionable state (105, 107, 108, 110, 113, 114, 116), which do get an explicit Slack + task. This looks like a spec gap rather than an intentional omission.
- **112 is a stated, not incidental, duplicate.** The doc itself labels step 112 "Doublon de la colonne 95" and repeats it again in the r-auto card ("Doublon de la colonne 95"). This is intentional (same scan mode reused for box returns) but is worth flagging to a developer building screens, since it means step 112 should probably not be a separate component, just the same "Scan: Au local" screen entered from a different context.
- **"Small bud" naming collision, step 105.** The doc explicitly calls out that the website's standalone "Small bud" product and a variety's own small-bud leftover bag share the same human name ("small bud") but are unrelated stocks with unrelated bags/QRs. This is documented as a real risk ("jamais mélangés"), not resolved by any naming convention in the data model shown here (both are just "Small bud (g)" per Réf. CBDOO in the BDD card at 105); a developer needs a schema-level distinction (e.g., a `type` or `kind` flag) that the doc does not spell out.

## Footer

The file footer (line 267) reads: "Phases A à E · Process réception LUMECAV · v33 (v2-58) · 21/09/2026 · 116 colonnes, à jour de la maquette cliquable du CRM." No glossary/legend block appears in the footer; field-number definitions are not restated here (per the project's CLAUDE.md, that legend lives only in `docs/dictionary.md`, reconstructed separately). The trailing `<script>` block (lines 270-313) is pure UI behavior for the board, not business logic: click-and-drag horizontal scrolling, shift+wheel/trackpad horizontal scroll at 3x speed, and Left/Right arrow keys to jump one column at a time. Nothing in the script touches data or alerts.
