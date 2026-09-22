# Slice A: PHASE A, Commande & paiement (steps 1-25), v58

Source: `phase-a-crm-horizontal-v2-58-2.html`, cards at lines 350-696, global rules at lines 181-349.

## 1. Plain-English walkthrough

### Quote intake (1-3)
1. **Supplier sends the "Devis" (quote, a file)** to Lukasz over WhatsApp. Nothing in the CRM yet.
2. **Lukasz clicks "+ Nouvelle commande"** ("new order") on the Commandes screen. This only opens the Parcours ("journey", the single-screen step-by-step order view) at the Devis step (step 3); nothing is written to the database until "Créer" is clicked there.
3. **Lukasz uploads the PDF quote and clicks "Créer"**. The AI reads it: finds the Fournisseur ("supplier"), the Montant ("amount"), and per product line the Réf. Fournisseur, Quantité commandée (kg), Prix d'achat / g; it also reads the IBAN and pre-fills Catégorie de prix = "Cher" ("expensive"), Type produit, and Nouveau produit ("is this a new product"). The order is created: N° commande, Statut commande = "Devis reçu" ("quote received"). Per the new visibility rule, this newly opened order lands on step 3 as Lukasz's current yellow ("act now") step.

### Alternate intake: invoice arrives first (4)
4. **Rare case: the supplier's invoice arrives before any quote.** Same AI-read logic is applied to the invoice instead of a quote; the order is created without a Devis file, with Facture présente ("invoice present") = "Oui" and Date facture read from it. Steps 20-22 (invoice upload/double-check/gap) and 25 (missing-invoice reminder) never fire for this order. Confirmed 18/09: an invoice alone is enough, a quote is not required.

### Supplier and lines validation (5-6)
5. **Lukasz validates the Fournisseur.** If the AI found a match, he confirms it; otherwise he picks one from a dropdown or creates a new one (name, reference IBAN, phone, comment). Per the new "several yellow steps at once" rule, this can be happening on one order while Lukasz is also doing something else on another.
6. **Lukasz reviews each product line** (Catégorie de prix, Type produit, Nouveau produit) and clicks "Valider". This writes those fields, fires the Slack to Karol (step 7), triggers the 3 automatic comparisons used in step 8, and leaves Statut commande = "Devis reçu". Lines stay editable, with comparisons recalculated, as long as the order is in "Devis reçu".

### Karol's verification loop (7-10)
7. **A Slack to Karol ("new order to verify") opens a task in his Mon poste** ("my station", the home screen). Under the new task-creation rule, this qualifies because Karol must click/decide (unlike a pure-information Slack, which creates no task).
8. **Karol opens the Vérifiée step from his task**, reviews the 3 auto-comparisons (price vs. last known price, supplier name vs. record, IBAN vs. record), manually checks the VAT himself, and ticks all 4 checkboxes (Prix, TVA, Fournisseur, IBAN). The boxes are only clickable while Statut commande = "Devis reçu" and no problem is currently flagged.
9. **With all 4 boxes checked**, Karol or Lukasz clicks "Passer en Vérifié": Statut commande = "Vérifié", the task clears, and the Parcours advances to step 13 (Payée). If a box fails, "Signaler un problème" opens a form (pick one faulty box, mandatory comment), records a Problème signalé, adds an orange badge, and Slacks/tasks Lukasz; Karol's view then shows "En attente de Lukasz".
10. **Lukasz reviews the flagged problem**, fixes the root cause (e.g. the supplier record), then clicks "Débloquer" (clears the problem, recalculates the 3 comparisons, unchecks all 4 boxes, Slacks/tasks Karol to re-verify, returns the order to step 8) or "Annuler la commande" (Statut commande = "Annulée", order archived, every open task for it removed, Slack to Karol). Cancellation is only possible up through "Vérifié"; never after "Payé".

### Payment (11-16)
11. **Karol pays the supplier by bank transfer**, outside the CRM.
12. **Karol sends the proof of payment to the supplier via WhatsApp**, outside the CRM.
13. **Karol or Lukasz uploads the Preuve de virement ("transfer proof") and clicks "Marquer comme payé"** (active only once Statut commande = "Vérifié" and the proof is loaded). This sets Statut commande = "Payé", logs who/when, triggers steps 14-16, and advances the Parcours to the optional Expédiée step (18). "Corriger le paiement" can roll the order back to "Vérifié" as long as no parcel is linked yet.
14. **The system auto-computes Livraison attendue** ("expected delivery") = payment date + a fixed 7 days, never manually adjustable (16/09 decision), and stamps each product line's Date création ligne and sets Facture présente = "Non" on it.
15. **LUMECAV's Colis ("parcels") screen shows the new order** (supplier, quantity) once payment triggers it, alongside every other in-flight order; LUMECAV never sees the Commandes screen or any amounts.
16. **The system auto-generates the Batch and Réf. CBDOO**: a new sequence number for a genuinely new product, or the existing batch number plus the next letter for a known one; Réf. CBDOO is reused from the last batch of that product, or set to "Nom à proposer" ("name to be proposed") for a new product.

### Shipping (17-18)
17. **Supplier sends the tracking info via WhatsApp.**
18. **Karol pastes the tracking or uploads a screenshot and clicks "Marquer comme expédié"** (active once Statut commande = "Payé"; tracking itself is optional). Sets Statut commande = "Expédié", sends a purely informational Slack to LUMECAV (per the 21/09 rule this creates no task, since LUMECAV already sees the order on Colis). This step is the new optional "Expédiée" step from the global rules: it is never yellow, and turns gray ("sautée", skipped) if a parcel ends up linked without this click ever happening. "Corriger l'expédition" can roll the order back to "Payé" as long as no parcel is linked yet.

### Invoice and reconciliation (19-23)
19. **Supplier sends the Facture (invoice, a file) via WhatsApp.**
20. **Karol uploads the Facture** any time from "Payé" through "Clôturée"; this sets Facture présente = "Oui" and triggers the AI read (step 21). Per the 20/09 rule the invoice never blocks reception or closing; an order closed without one gets a "facture manquante" ("missing invoice") badge.
21. **The AI reads the invoice date and double-checks it line by line against the quote** (quantity, price). An unreadable invoice falls back to Karol typing the date by hand, with no automated comparison.
22. **A mismatched line is flagged orange** with both values shown side by side, and a Slack plus a Mon poste task go to both Karol and Lukasz (no card badge on the kanban). The task clears automatically once a corrected invoice with no gap is re-uploaded, or manually via "Fait" if the gap is simply accepted (the line stays orange as an informational flag, not a blocker).
23. **Karol can attach one or more Avoir ("credit note") files** with amount, reason, and date, any time from "Payé" onward; the net amount is recalculated and an information-only Slack posts to #achats (no task).

### Delay and reminders (24-25)
24. **If Livraison attendue passes with no parcel linked**, an orange "Retard" ("delay") badge appears and an n8n job Slacks/tasks Karol and Lukasz starting the day after the deadline (payment + 8 days), repeating every 2 days until a parcel arrives; the expected date itself is never changed. Cleared once reception starts (Phase B).
25. **If a parcel is received but there is still no invoice one day later**, an n8n job Slacks/tasks Karol and Lukasz, repeating every 2 days until the invoice is uploaded. This step sits right at the Phase A/B boundary (its card is system-only: no CRM screen, no human actor card).

## 2. Who does what

| Actor | What they own in this slice | Screens they touch |
|---|---|---|
| Fournisseur (Supplier) | Sends Devis (1), optionally Facture before Devis (4), tracking (17), Facture (19) | WhatsApp only, outside the CRM |
| Lukasz | Creates orders (2-3), validates/creates supplier (5), resolves problems / debloque or cancels (10) | Commandes, Parcours, Fournisseurs, Mon poste, Journal |
| Karol | Validates lines (6), verifies and checks the 4 boxes (8-9), pays supplier and sends proof (11-12), marks paid (13), marks shipped (18), uploads invoice (20), adds credit notes (23), chases the supplier (24) | Commandes, Parcours, Fournisseurs (read), Mon poste |
| LUMECAV | Sees the incoming order appear (15); receives an informational Slack at shipping (18) with no task | Colis (their home screen); never Commandes |
| Automatique (System/AI) | Reads Devis/Facture (3, 4, 21), runs the 3 verification comparisons (8), generates Batch/Réf. CBDOO (16), computes Livraison attendue (14), sends every Slack, runs the retard/missing-invoice reminders (24-25) | No screen of its own; writes into the Parcours and BDD |
| Gauthier, Jay | No role in this slice | n/a |

## 3. Data written

| Field (French) | Field # | Written at step | Table/entity |
|---|---|---|---|
| Devis (fichier) | 18 | 3 | Commande |
| Fournisseur (trouvé / validé) | 7 | 3 (found), 5 (validated/created) | Commande |
| Montant | 22 | 3 | Commande |
| Statut commande | 14 | 3 ("Devis reçu"), 9 ("Vérifié"), 10 ("Annulée"), 13 ("Payé"), 18 ("Expédié") | Commande |
| IBAN (lu sur le devis) | no number | 3 | Commande |
| Réf. Fournisseur | 3 | 3 | Ligne produit |
| Quantité commandée (kg) | 23 | 3 | Ligne produit |
| Prix d'achat / g | 12 | 3 | Ligne produit |
| Catégorie de prix | 20 | 3 (pré-rempli), 6 (validé) | Ligne produit |
| Type produit | 2 | 3 (pré-rempli), 6 (validé) | Ligne produit |
| Nouveau produit | 19 | 3 (pré-rempli), 6 (validé) | Ligne produit |
| 4 cases cochées (Prix / TVA / Fournisseur / IBAN) | no number | 8 | Commande (verification state) |
| Problème signalé (case, commentaire, date) | no number | 9 | Commande |
| Problème résolu + date | no number | 10 | Commande |
| Preuve de virement | 49 | 13 | Commande |
| Date paiement | no number | 13 | Commande |
| Livraison attendue | no number | 14 | Commande |
| Date création ligne | 1 | 14 | Ligne produit |
| Facture présente | 10 | 4 ("Oui", alt path), 14 ("Non", default per line at payment), 20 ("Oui") | Commande and/or Ligne produit (see 6) |
| Batch | 5 | 16 | Ligne produit |
| Réf. CBDOO | 6 | 16 | Ligne produit |
| Tracking (texte ou capture) | no number | 18 | Commande |
| Facture (fichier) | 11 | 4 (alt path), 20 | Commande |
| Date facture | 9 | 4 (alt path, read), 21 (AI read) | Commande |
| Résultat double check (OK / écart par ligne) | no number | 21 | Ligne produit |
| Avoir (fichier), montant, motif, date | 51 | 23 | Commande |
| Montant net | no number | 23 | Commande |

## 4. Flow graph

```mermaid
flowchart LR
  S1["1. Supplier sends Devis via WhatsApp"] --> S2
  S2["2. Lukasz clicks + Nouvelle commande"] --> S3
  S3["3. Upload Devis, AI reads it, click Creer: Statut = Devis recu"] --> S5
  S3 -. Rare case.-> S4["4. Invoice arrives before quote: same AI read, Facture presente = Oui"]
  S4 --> S5
  S5["5. Lukasz validates or creates Fournisseur"] --> S6
  S6["6. Lukasz validates product lines, clicks Valider"] --> S7
  S7["7. Slack to Karol opens a task in Mon poste"] --> S8
  S8["8. Karol checks 4 boxes: Prix, TVA, Fournisseur, IBAN"] --> D9
  D9{"9. All 4 boxes checked?"}
  D9 -- yes --> S9y["Passer en Verifie: Statut = Verifie"]
  D9 -- no --> S9n["Signaler un probleme: orange badge, Slack to Lukasz"]
  S9y --> S11
  S9n --> S10
  S10{"10. Lukasz decides"}
  S10 -- Debloquer --> S8
  S10 -- Annuler --> CANCEL["Statut = Annulee, archived, end"]
  S11["11. Karol pays supplier by bank transfer"] --> S12
  S12["12. Karol sends payment proof via WhatsApp"] --> S13
  S13["13. Upload Preuve de virement, click Marquer comme paye: Statut = Paye"] --> S14
  S13 --> S15
  S13 --> S16
  S13 --> S17
  S14["14. Livraison attendue = paiement plus 7 fixed days, auto"]
  S15["15. LUMECAV sees the order on Colis screen"]
  S16["16. Batch and Ref CBDOO auto-generated"]
  S17["17. Supplier sends tracking via WhatsApp"] --> S18
  S18["18 optional. Marquer comme expedie: Statut = Expedie, info Slack to LUMECAV, no task"] --> S19
  S18 -. Skipped if parcel linked without this click.-> S26
  S19["19. Supplier sends Facture via WhatsApp"] --> S20
  S20["20. Karol uploads Facture: Facture presente = Oui"] --> S21
  S21["21. AI reads invoice date, double-checks vs Devis"] --> D22
  D22{"22. Gap found?"}
  D22 -- yes --> S22y["Line flagged orange, Slack plus task to Karol and Lukasz"]
  S22y -. Corrected invoice re-uploaded.-> S20
  S22y -- gap accepted via Fait --> S23
  D22 -- no --> S23
  S23["23. Karol adds Avoir if needed, net amount recalculated"] --> S26
  S14 --> S24
  S24{"24. Livraison attendue passed, no parcel yet?"}
  S24 -- yes --> S24y["Retard badge, Slack every 2 days to Karol and Lukasz"]
  S24y -. Repeats until parcel arrives.-> S24
  S24 -- no --> S26
  S20 --> S25
  S25{"25. Parcel received, still no Facture at J+1?"}
  S25 -- yes --> S25y["Reminder every 2 days to Karol and Lukasz"]
  S25y -. Repeats until invoice uploaded.-> S25
  S25 -- no --> S26
  S26["Phase B: reception starts at step 26"]
```

## 5. Open questions

- Step 3: no "Corriger cette étape" is listed for the Devis/commande-creation step itself in the global rules (the listed correctable steps start at "fournisseur"). If Lukasz uploads the wrong PDF or the AI misreads it, the only documented recovery is "Retour" (only works before anything left the system, i.e. before step 6's Slack) or cancel-and-recreate (step 10) once Statut commande allows it. Not specified for anything after Créer but before step 6.
- Step 9: the "Signaler un problème" form has a single "case en cause" (one faulty checkbox) with one mandatory comment. Not specified what happens if more than one of the 4 checks fails at once (does Karol flag them one at a time, sequentially, with separate Débloquer round-trips?).
- Step 10: not specified whether Lukasz can act on a second, newly-arrived problem on the same order while an earlier one is still open, or whether problems are strictly serialized.
- Step 13/18: "Corriger le paiement" / "Corriger l'expédition" are described as available "tant qu'aucun colis n'est relié" (until a parcel is linked). Not specified what happens to Livraison attendue, Batch, and Réf. CBDOO (already auto-generated at step 13) if the order is rolled back this way, then re-paid: are they regenerated, kept, or does this create duplicates?
- Step 16: not specified how the system disambiguates "produit déjà en ligne" (existing product) from "nouveau produit" beyond the Nouveau produit flag set back in step 3/6; no fallback described if that flag was set wrong.
- Step 18: not specified how the kanban's "Expédié" column behaves for an order whose Expédiée step was skipped (grayed "sautée") and jumps straight from "Payé" to "Réception en cours": does the card ever appear in the "Expédié" kanban column at all in that case?
- Step 20: the 20/09 rule allows the invoice up to two weeks after reception with reminders every 2 days; not specified whether reminders stop after some cap, or escalate, if it is still missing well beyond that window.
- Step 22: accepting a gap via "Fait" only removes the task (per the global Mon poste rule); no comment or reason field is described for that acceptance, so the "why was this accepted" is not captured anywhere beyond the Journal knowing who clicked and when.
- Step 24/25: the n8n daily job's exact trigger time, and who configures the thresholds (J+8, "every 2 days"), are not specified.

## 6. Contradictions and smells

- **Duplicate-task rule vs. delay reminders (step 24).** The global rule states "Jamais deux tâches identiques ouvertes pour la même personne" (never two identical open tasks for the same person). But step 24's own text says the "Livraison en retard" reminder creates "une nouvelle [tâche] à chaque relance" (a new task each time), i.e. every 2 days for as long as the parcel is missing. Taken literally, that piles up multiple identical "Livraison en retard" tasks for Karol and Lukasz, directly contradicting the no-duplicates rule. Needs a decision: does each new reminder replace the previous task, or truly add another?
- **Facture présente (field 10) has an inconsistent granularity.** Step 4 sets it at what reads as commande level ("Oui") when an invoice precedes the quote. Step 14 then writes it "Non" per product line automatically at payment time, regardless of whether an invoice already exists on the order (the commande-first-invoice path from step 4 is not excluded from step 14's per-line reset). Step 20 sets it "Oui" again on normal invoice upload. The doc never states whether this field lives on the Commande or on each Ligne produit, and the step-4/step-14 sequence as written could silently overwrite a true "Oui" back to "Non" for an order that already has its invoice.
- **"(colonne N)" cross-references, checked in this slice.** The document defines "Une colonne = une étape" (one column = one step), so prose references like "(colonne 10)" are meant to cite step numbers, not the literal CSS `grid-column` attribute (which is always step number + 1, e.g. step 10's card sits at `grid-column:11`). Sampled against the step-title ribbon: "badge orange Problème (colonne 10)" and "badge orange Retard (colonne 24)" in step 2's card, "l'étape Devis (B1, colonne 3)" in step 2, "colonne 5" / "colonne 6" in step 3's Saad notes, "colonnes 20 à 22" and "25" in step 4, "colonnes 14, 15 et 16" and "colonne 18" in step 13, "colonne 21" in step 20, "colonne 22" in step 21, and "colonnes 48, 67" in step 23: every one of these resolves correctly to the step number named in the ribbon. No off-by-one found in slice A of v58; the historical off-by-one issue appears fixed here (at least for this slice).
- **Step 4 duplicates its "18/09" note.** Both the r-crm card and the r-saad card for step 4 state "une facture suffit, le devis n'est pas exigé" almost verbatim. Redundant, not contradictory, but worth deduplicating if this doc is ever cleaned up.
- **Cancellation cutoff vs. correction cutoff use different anchors.** "Annuler la commande" (step 10) is disabled once Statut commande passes "Payé". "Corriger le paiement" / "Corriger l'expédition" (steps 13, 18) are disabled once a parcel is linked, which happens later (Phase B) and is a different, looser condition than "not yet Payé". A developer implementing button-enablement logic needs to keep these as two genuinely separate guards, not conflate them.
