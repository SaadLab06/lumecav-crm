# LUMECAV CRM: manual test walkthrough, spec steps 1 to 70

Target: the deployed app at **http://72.62.233.218**. Spec: v58 (`docs/phases/phase-A-order-and-payment.md`,
`phase-B1-reception-and-qc.md`, `phase-B2-new-products-and-naming.md`).

Every French label in backticks below was checked against the React source (`src/screens/**`,
`src/components/**`, `src/router.tsx`, `src/components/ecrans.ts`) and, for tasks and toasts, against the
SQL functions in the database. Where the app differs from the spec, or a label could not be found, it is
said plainly, and the full list is repeated at the end.

> **Superseded for the file, photo and video steps.** Wave 11 (2026-09-26, `docs/wave11/medias.md`)
> turns every file field into choose, look, `Confirmer` (`Prendre une photo` / `Importer un fichier`,
> a preview, nothing stored before `Confirmer`) and records the step 33 opening video for real. For
> steps 13, 18, 23, 27, 28, 32, 33, 37, 39, 45, 48 and 58, follow the `Wave 11:` lines of
> `docs/test-e2e/parts/01-steps-1-70.md` (built into `docs/test-e2e/guide.html`) instead of this file.

---

## Before you start

### Accounts and how to switch

Six accounts, all `@lumecav.local`: `lukasz`, `karol`, `lumecav`, `gauthier`, `jay`, `admin`. Passwords are
not in this document (ask the owner). Each step says which **role** to log in as.

- Login page: fields `Adresse e-mail` and `Mot de passe`, button `Se connecter`.
- After login everyone lands on `Mon poste`.
- To switch account: top bar, far right, red button `Se déconnecter`, then log in again. The deployed build
  has **no** role dropdown (the `Je suis` selector exists only in the local dev build).
- The top bar shows the connected role next to a coloured dot, and `Date simulée`.

**One browser window per role does not work in the same browser profile.** The session is stored per site
in the browser, so logging in as Karol in a second tab silently replaces Lukasz in the first tab. Either log
out and in each time, or use separate browsers / browser profiles (for example Chrome for Lukasz, Firefox for
Karol, a Chrome guest profile for LUMECAV, Edge for Gauthier).

What each role sees in the left menu (from the access matrix and `Nav.tsx`):

| Role | Menu entries |
|---|---|
| Lukasz | `Commandes`, `Fournisseurs`, `Produits`, `Stock`, `Mouvements`, `Mon poste`, `Journal`, `Accès` |
| Karol | `Commandes`, `Fournisseurs`, `Produits`, `Stock`, `Mouvements`, `Mon poste` |
| LUMECAV | `Colis`, `Scan`, `Stock`, `Mon poste` |
| Gauthier | `Produits`, `Parcours`, `Mon poste` (the code gives him a `Parcours` entry, which `CLAUDE.md` does not list) |

Tip: Lukasz's `Mon poste` has one tab per person (`Lukasz`, `Karol`, `LUMECAV`, `Gauthier`, `Jay`). Staying
logged in as Lukasz lets you check everybody's task list without switching. He cannot click someone else's
`Fait` button.

### The Parcours screen (how you move through an order)

Clicking an order card on the `Commandes` kanban (Lukasz, Karol), or an order row under `Colis` (LUMECAV),
opens the **Parcours**: one step at a time. Its parts:

- Header: supplier, order number, a status pill; on the right `Retour aux commandes` (Lukasz, Karol),
  `Retour aux colis` (LUMECAV) or `Retour à la liste` (Gauthier), and `Suivi` (Lukasz only).
- The step bar: `←` / `→` arrows, `Étape N / M`, the step title with a dot. The `→` arrow turns yellow when the
  current step is done.
- Under the title, when a finished step can still be undone: `Corriger cette étape`.
- A row of small dots grouped as `Commande`, `Colis`, one group per product (`Amnesia`, `Lemon Haze`) and
  `Fin`. Each dot is clickable and its tooltip is the step title. Yellow = actionable now, green = done.
- A step that is not yours shows a panel `En attente de ...` and the content below it is read-only.
- A step whose prerequisite is not met shows a panel `À venir`.

Opening a Mon poste task lands directly on the step the task belongs to.

### Fixtures, fake Slack, real files

- **AI is in fixtures mode.** Nothing is really read. On the quote step you do not upload a file: you pick one
  of a few canned file names shown as buttons. The same applies to the shipping label photo and to the
  supplier invoice. Details at steps 3, 20 and 27.
- **Slack is log-only.** No message arrives anywhere. Where the spec says "Slack + task", you only see the
  task in `Mon poste`. Where the spec says "Slack" only, nothing visible happens. You can still see that the
  event happened in the `Journal` (Lukasz), filter `Objet` = the order number.
- **Real uploads.** Proof of payment, carton photo, analysis file, product photo, sample photos and credit
  note go to real storage. Any small image or PDF from your computer works. The control is a dashed button;
  clicking it opens your computer's file picker. Once uploaded you see a chip with the file name, `ouvrir`
  and `retirer` (or a `Reprendre la photo` / `Remplacer` button).
- **The opening video is simulated**: `Enregistrer la Vidéo`, then `Arrêter la Vidéo`, which stores a file
  named `video_REC-....mp4`.
- **The clock is a demo clock** fixed at `2026-09-13`. All dates you see are 13/09/2026 unless the clock was
  moved. Do not press `Jour suivant (dev)` on the `Stock` screen: it moves the shared clock for everybody.
- **Numbers.** The seed holds orders CMD-2026-009 to CMD-2026-013 and no receptions. Order numbers come from a
  per-year counter: on a freshly seeded server your order is **CMD-2026-014** and your parcel
  **REC-2026-001**; the new-product batch is **143**. If someone already tested on this server you get the next
  free numbers; read them from the toast and substitute them below.
- **`Retour`** (top bar) undoes your own last click, and is refused once a Slack has "gone out", labels were
  printed, or someone else acted since. Avoid it during the walkthrough unless you mean it.
- The scenario uses quote **`devis_gv`** (Green Valley: 10 kg Amnesia + 5 kg Lemon Haze). Amnesia already
  exists in the seed (last batch 142A, Réf. CBDOO AMNESIA), so it follows the "déjà en ligne" path
  (steps 38 to 52). Lemon Haze is new, so it follows the "nouveau produit" path (steps 53 to 70).

---

## Phase A: order and payment (steps 1 to 25)

### Step 1. Supplier sends the Devis
Nothing to click. Happens on WhatsApp. The quote is simulated by the fixture you pick at step 3.

### Step 2. `+ Nouvelle commande`
- **Log in as:** Lukasz.
- **Where:** menu `Commandes` (kanban with columns `Devis reçu`, `Vérifié`, `Payé`, `Expédié`,
  `Réception en cours`, `Clôturée`).
- **Do:** click the big button `+ Nouvelle commande` next to the title.
- **Expect:** a page titled `Nouvelle commande` with an `Annuler` button, a frozen step bar reading
  `Étape 1` / `Devis` / Lukasz. Nothing is saved yet (matches the spec).

### Step 3. Upload the Devis and `Créer`
- **Log in as:** Lukasz (same page).
- **Do:**
  1. Line `Fichier`: leave the radio on `Devis`.
  2. Under the hint `Déposer le devis (PDF)` there is a row of buttons, one per canned file. They show **file
     names only**, not the description. Click `Devis_GreenValley_2026-014.pdf` (this is `devis_gv`). A chip
     with that name appears. (The other buttons are `Devis_SunnyFarms.pdf`, `Devis_AlpineHemp_2026-09.pdf`
     and `photo.jpg`; `photo.jpg` is refused with the note `Fichier non PDF : refusé.`)
  3. Click `Créer` (active only when a file is picked).
- **Expect:** toast `Commande CMD-2026-014 créée, Statut commande = Devis reçu`. The page moves to the supplier
  step, titled `Nouvelle commande CMD-2026-014`. The order now exists with status `Devis reçu`.

### Step 4 (optional alternate). Invoice arrives before any quote
Do this **after** step 3, as a separate throw-away order, because it consumes the next order number.
- **Log in as:** Lukasz. Menu `Commandes`, `+ Nouvelle commande`.
- **Do:** line `Fichier`, select the radio `Facture`. The hint becomes `Déposer la facture (PDF ou photo)` and
  there is one button: `Facture_AH_2026-118.pdf` (this is `fact_ah`, Alpine Hemp, 4 kg Zkittlez). Click it,
  then `Créer`.
- **Expect:** a new order (CMD-2026-015 on a fresh server) at `Devis reçu`. Its Parcours step `Devis créé` shows
  `facture sans devis`, and the Parcours has **no** `Facture reçue` step (steps 20 to 22 never fire for it).
  The invoice date is read as 12/09/2026. To keep the board clean afterwards, finish its supplier and lines
  steps, open its `Vérifiée` step and click `Annuler la commande` (Lukasz; the browser asks to confirm).

### Step 5. Validate the Fournisseur
- **Log in as:** Lukasz (you are on `Nouvelle commande CMD-2026-014`).
- **Expect before clicking:** `Fournisseur lu sur le devis` = `GREEN VALLEY`, `Résultat` = `trouvé`, the
  `Fournisseurs` dropdown already on Green Valley, and a read-only block `Fiche fournisseur` (`Nom`,
  `IBAN de référence`, `Téléphone WhatsApp`, `Commentaire`).
- **Do:** click `Valider ce fournisseur`.
- **Alternate (not needed here):** when the supplier is not found (quote `Devis_SunnyFarms.pdf`), use
  `Créer un fournisseur`, fill `Nom` and `IBAN de référence` (both mandatory), `Téléphone WhatsApp`,
  `Commentaire`, then `Créer la fiche`.
- **Expect:** the lines table appears (same page title).

### Step 6. Validate the product lines, `Valider`
- **Log in as:** Lukasz.
- **Expect before clicking:** table columns `Réf. Fournisseur`, `Quantité commandée (kg)`, `Prix d'achat / g`,
  `Catégorie de prix`, `Type produit`, `Nouveau produit`, `Trouvé`.
  - Amnesia: 10, 0.45, `Cher`, `Fleur`, `non`, `Trouvé` = `Réf. CBDOO AMNESIA, dernier Batch 142A`.
  - Lemon Haze: 5, 0.5, `Cher`, `Fleur`, `oui`, `Trouvé` = tag `Nouveau produit`.
  - `Montant` = 7 000 €.
- **Do:** change nothing (keep `Cher` so both products get 250 g bags later). Click the big `Valider`.
  (`Ajouter une ligne` and `Supprimer` exist; do not use them.)
- **Expect:** toast `Lignes validées, tâche créée dans le Mon poste de Karol`. You land on the order sheet
  titled `Fiche commande CMD-2026-014` (lead: `Green Valley · 7 000 € · Devis reçu`). Status stays `Devis reçu`.
  The 3 automatic comparisons are computed now.

### Step 7. Slack to Karol creates a task
- **Log in as:** Karol (or stay as Lukasz and open the `Karol` tab of `Mon poste`).
- **Where:** `Mon poste`.
- **Expect:** a card with `GREEN VALLEY` in large capitals and the title `Commande CMD-014 à vérifier`, plus a
  `Fait` button. No Slack arrives (log-only driver).

### Step 8. Karol checks the 4 boxes
- **Log in as:** Karol.
- **Do:** in `Mon poste`, click the title `Commande CMD-014 à vérifier`. The Parcours opens on step `Vérifiée`.
- **Expect:** block `Vérification IA`:
  - table `Prix, par ligne` / `Prix d'achat / g lu` / `dernier Prix d'achat / g connu` / `Résultat`: Amnesia
    0,45 €/g, last known 0,45 €/g, `OK`; Lemon Haze `jamais acheté`.
  - second table: `Fournisseur` `OK`, `IBAN` `OK`, `TVA` = `pas de contrôle automatique, à vérifier sur le devis`.
- **Do:** in block `Vérification`, tick the four boxes `Prix d'achat / g`, `TVA`, `Fournisseur`, `IBAN`.

### Step 9. `Passer en Vérifié`
- **Log in as:** Karol (Lukasz can too).
- **Do:** click `Passer en Vérifié` (active only when the 4 boxes are ticked).
- **Expect:** toast `CMD-2026-014 : Vérifié`. Status `Vérifié`. Karol's task disappears from `Mon poste`. The
  order card moves to the `Vérifié` column. The block now offers `Annuler la commande` and
  `Corriger la vérification`.

### Steps 9 and 10 (optional detour). `Signaler un problème` then `Débloquer`
Do this **instead of** clicking `Passer en Vérifié`, then come back to step 8.
1. **Karol**, step `Vérifiée`: leave at least one box unticked (for example `IBAN`). Click
   `Signaler un problème` (active only if at least one box is unticked).
2. A block `Signaler un problème` opens: `Case en cause` (dropdown with the 4 box names), `Commentaire
   (obligatoire)`. Pick `IBAN`, type a comment, click `Envoyer`. (Empty comment shows `Commentaire obligatoire.`)
3. **Expect:** toast `Problème signalé, badge Problème, tâche dans le Mon poste de Lukasz`. Orange badge
   `Problème` on the kanban card. The boxes are frozen. For Karol the step now shows `En attente de Lukasz`.
4. **Lukasz**: `Mon poste`, card `Problème sur CMD-014`. Click it: the Parcours opens on `Vérifiée` and shows a
   note `Problème signalé par Karol le 13/09/2026 · case en cause : iban · commentaire : ...`, a link
   `Fiche fournisseur`, and a field `Ce qui a été corrigé` (optional). Type something, click `Débloquer`.
5. **Expect:** toast `Débloquée : comparaisons recalculées, cases décochées, tâche dans le Mon poste de Karol`.
   All 4 boxes unticked, badge gone. Karol gets `Commande CMD-014 à re-vérifier`. Go back to step 8.
   (`Annuler la commande` here would cancel and archive the order: do not click it on the main order.)

### Steps 11 and 12. Karol pays and sends the proof on WhatsApp
Nothing to click. Happens at the bank and on WhatsApp.

### Step 13. `Marquer comme payé`
- **Log in as:** Karol.
- **Where:** `Commandes`, click the card in column `Vérifié`. The Parcours lands on step `Payée`.
- **Expect:** block `Paiement`: `Montant` 7 000 €, `IBAN de référence`, `Statut commande` `Vérifié`.
- **Do:**
  1. `Date paiement`: leave the default (13/09/2026). Changing it changes the expected delivery date.
  2. `Preuve de virement`: click `Déposer la preuve de virement (PDF ou capture)` and pick any small PDF or image.
  3. Click `Marquer comme payé` (active only at `Vérifié` with a proof loaded).
- **Expect:** toast `CMD-2026-014 : Payé.` Status `Payé`. The block now shows `Date paiement` 13/09/2026, payé
  par Karol, the proof file, `Livraison attendue` and a yellow note
  `Il faut que tu transmettes l'information au fournisseur.` plus a `Corriger le paiement` button.

### Step 14 (automatic). Livraison attendue = payment + 7 days
- **Check:** in the `Paiement` block, `Livraison attendue` = **20/09/2026**. On the kanban card (column `Payé`):
  `Livraison attendue : 20/09/2026`. Not editable anywhere (matches the 16/09 decision).
- Lukasz can also see `Livraison attendue = Date paiement + 7 jours` in `Journal` (filter `Objet` = CMD-2026-014).

### Step 15 (automatic). LUMECAV sees the order on Colis
- **Log in as:** LUMECAV. Menu `Colis`.
- **Check:** block `Commandes` lists a row `Green Valley` / `CMD-2026-014` / pill `Payé` / current step
  `Colis reçu`. No amount is shown anywhere to LUMECAV. Opening it shows the order steps as bars reading
  `En attente de CBDOO`, and the `Colis reçu` step with `Livraison attendue`, `+ Réception` and
  `Commandes attendues`. The button `Commandes attendues` opens a list where the order shows its lines,
  `Réassort · Batch 142B` for Amnesia and `Nouveau produit · Batch 143` for Lemon Haze.
- No task is created for LUMECAV at payment (the code creates none).

### Step 16 (automatic). Batch and Réf. CBDOO generated
- **Log in as:** Lukasz or Karol.
- **Check:** in the Parcours, click the dot or go back to step `Lignes validées`: table `Lignes produits` now
  has `Batch` and `Réf. CBDOO` columns. Amnesia: `142B`, `AMNESIA`. Lemon Haze: `143`, `Nom à proposer`.
  (Same on `Fiche commande CMD-2026-014`.) While the order is `Payé` or `Expédié` these two cells are editable
  text boxes: **do not edit them**, each blur writes a correction.

### Step 17. Supplier sends the tracking
Nothing to click. Happens on WhatsApp.

### Step 18 (optional in the spec, do it here). `Marquer comme expédié`
- **Log in as:** Karol.
- **Where:** `Commandes`, card in column `Payé`. The Parcours opens on `Colis reçu` (the yellow goes there,
  never to `Expédiée`, as the spec says). Click `←` once to reach step `Expédiée`.
- **Do:** block `Expédition`: optionally type anything in `Tracking (optionnel)` (for example `XY123456789FR`)
  and/or upload a screenshot via `Déposer une capture`. Click `Marquer comme expédié`.
- **Expect:** toast `CMD-2026-014 : Expédié, tâche dans le Mon poste de LUMECAV`. Status `Expédié`. A
  `Corriger l'expédition` button appears. **The toast is wrong: no task is created for LUMECAV** (the database
  call has no task recipient, which matches the spec's 21/09 "information only" rule). Nothing visible happens
  for LUMECAV except the status pill on `Colis`.
- If you skip this step, the `Expédiée` step turns grey with `sautée : colis reçu sans expédition marquée` once
  the parcel is linked at step 31.

### Step 19. Supplier sends the invoice
Nothing to click. Happens on WhatsApp.

### Step 20. Upload the Facture
- **Log in as:** Karol (Lukasz can too). Possible any time from `Payé` to `Clôturée`; do it now.
- **Where:** the order's Parcours, step `Facture reçue` (group `Fin`, just before `Clôturée`; use the dots or
  the `→` arrow). Same block on `Fiche commande`.
- **Expect before clicking:** block `Facture`, `Facture présente` = `Non`.
- **Do:** click `Déposer la facture (PDF ou photo)`. This is **not** a real upload: a row of three canned files
  appears: `Facture_GreenValley.pdf` (no gap), `Facture_GreenValley_ecart.pdf` (gap),
  `facture_floue.jpg` (unreadable). For the main path pick `Facture_GreenValley.pdf`, then click
  `Uploader la facture`.
- **Expect:** `Facture présente` = `Oui`, `Facture (fichier)` = `Facture_GreenValley.pdf`.

### Step 21 (automatic). AI reads the date and double-checks
- **Check:** `Date facture` = 13/09/2026 (the fixture uses today), and a table `Double check facture / devis`
  with `Résultat` = `OK` on both lines.
- Unreadable variant (`facture_floue.jpg`, via `Remplacer la facture`): `Date facture` shows
  `lecture impossible` and a date input to type the date by hand; no comparison table.

### Step 22 (optional detour). A gap between invoice and quote
- **Log in as:** Karol, step `Facture reçue`.
- **Do:** click `changer` next to the file chip (or the drop button), pick `Facture_GreenValley_ecart.pdf`,
  click `Remplacer la facture`.
- **Expect:** both lines turn orange: one shows a quantity gap (`facture : ...` 0.5 kg less, `écart (Quantité
  commandée (kg))`), the other a price gap (0.02 €/g more, `écart (Prix d'achat / g)`). Which line gets which
  is not fixed. Karol **and** Lukasz each get one `Écart facture` card per line in `Mon poste` (card shows
  `GREEN VALLEY`, `Écart facture`, `CMD-014`). No badge on the kanban card (matches spec).
- **Clear it:** pick `Facture_GreenValley.pdf` again and click `Remplacer la facture`: the `Écart facture` tasks
  close by themselves. Alternatively click `Fait` on each task (the lines stay orange).

### Step 23 (optional). Add an Avoir
Warning: there is no delete for an avoir and `Retour` refuses to undo it. It permanently lowers the net amount
of the test order.
- **Log in as:** Karol, same `Facture` block.
- **Do:** `Ajouter un avoir` (active from `Payé`). In block `Ajouter un avoir`: `Fichier` via
  `Déposer l'avoir (PDF ou photo)` (real upload), `Montant` (for example 50), `Motif` (`écart facture`,
  `litige`, `retour fournisseur`, `autre`), `Date`. Click `Ajouter`.
- **Expect:** toast `Avoir ajouté, montant net recalculé`. Table `Avoirs` with the row, and
  `Montant net : 6 950 €`. Slack to #achats is information only: no task.

### Step 24. Delivery late (Retard)
Not testable in practice. The orange `Retard N j` badge appears only when the demo date passes
`Livraison attendue` (20/09/2026) while the order is still `Payé` or `Expédié`, and the clock only moves with
`Jour suivant (dev)`, which is shared by every user. The spec's reminder task every 2 days is **not
implemented**: no job creates a `retard` task. Skip.

### Step 25. Invoice still missing one day after the parcel
**Not implemented.** No job creates the reminder task. The only related UI is the pill `facture manquante` on a
closed order that has no invoice. Skip (our order already has its invoice from step 20).

---

## Phase B, part 1: reception and quality control (steps 26 to 52)

All of phase B is done as **LUMECAV** unless stated. The order must be `Payé` or `Expédié`.

### Step 26. `+ Réception`
- **Log in as:** LUMECAV. Menu `Colis`.
- **Do:** click the big button `+ Réception` next to the title `Colis`. (Also available on the order's
  `Colis reçu` step.)
- **Expect:** a Parcours headed `Colis REC-2026-001`, step 1 `Fiche colis REC-2026-001`, then
  `Vidéo d'ouverture` and `Relier à une commande`. The `Date réception` is today (13/09/2026).

### Step 27. Photo étiquette d'expédition
- **Where:** step `Fiche colis REC-2026-001`, block `Photo étiquette d'expédition`.
- **Do:** click `Prendre la Photo étiquette d'expédition`. This is **not** a file picker: a row of canned photos
  appears: `etiquette_green_valley.jpg`, `etiquette_alpine_hemp.jpg`, `etiquette_expediteur_inconnu.jpg`,
  `etiquette_floue.jpg`. Click `etiquette_green_valley.jpg` (this is `gv`).
- **Expect:** a file chip and a `Reprendre la photo` button.

### Step 28 (optional). Colis abîmé
- Block `Colis abîmé`: checkbox `Colis abîmé`. **Main path: leave it unticked.**
- If you tick it, a button `Prendre la photo du carton` appears (real file picker) and becomes mandatory:
  `Relier à une commande` stays disabled until the carton photo is uploaded. No Slack at this point (matches
  spec).

### Step 29 (automatic). AI reads the label
- **Check:** under the photo: `Expéditeur` = `GREEN VALLEY SAS`, `Transporteur` = `CHRONOPOST`,
  `Fournisseur` = `Green Valley`.
- Variants: `etiquette_expediteur_inconnu.jpg` gives `HEMP LOGISTICS BV` / `GLS` and `fournisseur inconnu`;
  `etiquette_floue.jpg` gives `étiquette illisible`.

### Step 33. Vidéo d'ouverture (the spec requires it before linking)
- **Where:** same step 1 page, block `Vidéo d'ouverture` (appears once the label photo exists), or step
  `Vidéo d'ouverture`.
- **Do:** click `Enregistrer la Vidéo`. The block shows `● Enregistrement en cours`. Click `Arrêter la Vidéo`.
- **Expect:** a chip `video_REC-2026-001.mp4` with a `lire` link (it only shows a toast
  `Lecture de la vidéo : simulation`). Without the video, `Relier à une commande` and `Aucune commande` stay
  disabled with the reason `Vidéo d'ouverture d'abord`.

### Step 30. Sélection de la réception
- In the app this is choosing the parcel in the list: menu `Colis`, block `Colis à traiter`, row
  `REC-2026-001` / `GREEN VALLEY SAS` / its current step. Click it to reopen its Parcours if you left it.

### Step 31. Relier à la commande
- **Where:** step `Fiche colis REC-2026-001` (block `Commande`) or step `Relier à une commande`.
- **Do:**
  1. Click `Relier à une commande` (from step 1) or work directly in step `Relier à une commande`.
  2. The linking view shows `N° réception`, `Expéditeur`, `Date réception`, and `Fournisseur` pre-selected on
     `GREEN VALLEY`. Below it, one card per waiting Green Valley order: click the card for `CMD-2026-014` (its
     radio gets selected; it lists Amnesia 10 kg and Lemon Haze 5 kg).
  3. Click `Relier` (active only with an order selected).
- **Expect:** toast `REC-2026-001 reliée à CMD-2026-014 : Réception en cours`. You land on the page
  `Réception de commande REC-2026-001`. The order status is now `Réception en cours` (kanban column moves too).
  The "Nouveau produit reçu" Slack to Lukasz is log-only: nothing visible, no task (matches spec).

### Step 32 (optional detour). Aucune commande: a samples-only parcel
Use a **second** parcel, not REC-2026-001.
1. LUMECAV, `Colis`, `+ Réception`. Take a label photo (any, for example `etiquette_expediteur_inconnu.jpg`),
   then `Enregistrer la Vidéo` / `Arrêter la Vidéo`.
2. Block `Commande`: click `Aucune commande`. Toast `REC-2026-002 : Échantillons`.
3. The block now shows `Photos échantillons` with a button `Prendre les Photos échantillons`: upload any
   image. (The parcel's own step `Photos échantillons` also has a field `Nombre d'échantillons`;
   fill it first there if you want more than one sample row later.)
4. **Expect:** toast `Échantillons : tâche dans le Mon poste de Lukasz`. Lukasz gets
   `Colis sans commande (échantillons) REC-2026-002`; LUMECAV gets `Évaluer les échantillons · REC-2026-002`
   (that evaluation is step 79, outside this walkthrough). Before the photo, `Corriger : il y a une commande`
   (step `Relier à une commande`) turns it back into a normal parcel.

### Step 37. Échantillons dans le colis ?
- **Where:** page `Réception de commande REC-2026-001`, block `Échantillons dans le colis ?` (in the order's
  Parcours: step `Échantillons REC-2026-001`). Nothing on the products can be touched before this answer.
- **Main path:** click `non`.
- **Optional `oui`:** click `oui`, type a number in `Nombre d'échantillons` (for example 2) and click outside
  the field; a grey panel `LU-20 En attente de Lukasz : Processus photos et Drive` and the button
  `Prendre les Photos échantillons` appear; upload an image. Toast
  `Échantillons : tâche dans le Mon poste de Lukasz`. Tasks: Lukasz `Échantillons dans le colis CMD-014`,
  LUMECAV `Évaluer les échantillons · REC-2026-001 CMD-014`. This makes step 79 mandatory before the order can
  ever close.

### Step 34. The sorted product list
- **Check:** block `Produits` now lists **Amnesia first** (with `Réf. CBDOO AMNESIA`, `10 kg`, `Batch 142B`),
  then **Lemon Haze** with the tag `Nouveau produit` (`5 kg`, `Batch 143`). Each line has four controls:
  `Présent / absent`, `Analyse Fournisseur OK ?`, `Analyse`, `Contrôle`.
- In the Parcours the same controls sit in steps `[Amnesia] Présent / absent`, `[Amnesia] Analyse fournisseur`,
  `[Amnesia] Contrôle qualité`, then the same three for `[Lemon Haze]`.

### Step 35. Présent / absent
- **Do:** on both lines click `présent`.
- **Optional detour (absent):** click `absent` on a line. It shows `colis attendu` in orange; Lukasz gets
  `Produit absent <product> CMD-014`. To undo, click `présent` again: the task closes by itself. **Do not** let
  Lukasz click `Pas reçu` (on the order's `Lignes produits` table or on the `Présent / absent` step) unless you
  accept that the product is settled as `Pas reçu` and drops out of the rest of this walkthrough.

### Step 36. Slack: produit absent
Automatic, only on the detour above. The Slack is log-only; the visible effect is Lukasz's `Produit absent`
task.

### Step 38. Analyse Fournisseur OK ?
- **Do (to cover both branches):**
  - Amnesia: click `Reçue OK`.
  - Lemon Haze: click `Manquante`. Karol gets `Analyse manquante Lemon Haze CMD-014` (Slack log-only).
    `Manquante` alone is enough to unlock `Contrôler` (matches spec).

### Step 39. Upload de l'analyse
- **Do:** on Amnesia, column `Analyse`, click `Uploader l'analyse` (enabled only after `Reçue OK`) and pick any
  file. A chip and a `Remplacer` button appear.
- **Expect:** `Contrôler` becomes active on Amnesia (it needs `présent` plus an analysis that is either
  `Manquante` or `Reçue OK` with a file).

### Step 40. Pesée (déjà en ligne)
- **Do:** on Amnesia click `Contrôler`. Page `Contrôle qualité Amnesia` opens (in the Parcours this is the step
  `[Amnesia] Contrôle qualité`). Top block: `Réf. Fournisseur`, `Batch` 142B, `Réf. CBDOO` AMNESIA,
  `Quantité commandée (kg)` 10.
- Block `Pesée`: type **10** in `Quantité reçue (kg)`, click `Enregistrer la pesée`.
- **Expect:** `Quantité reçue (kg)` 10, a `Modifier la pesée` button, and a `Commentaire (optionnel)` field.

### Step 41 (automatic). Quantité manquante
- **Check:** with 10 received, no `Quantité manquante (kg)` line is shown (zero). With less (for example 9.5) it
  shows 0,5 in orange, and the verdict will be `Litige` for `quantité`.

### Step 42 (optional). Slack: quantité en plus
- Via `Modifier la pesée`, enter 10.5 and `Valider`: `Quantité manquante (kg)` shows `-0,5 (quantité en plus)`
  in orange and Lukasz gets a task `Quantité en plus Amnesia CMD-014`. A surplus does not cause a Litige. Set it
  back to 10 before continuing if you want a clean record. (The code creates a task here; the spec only speaks
  of a Slack.)

### Step 43. Checklist qualité (12 questions)
- Block `Checklist qualité`. Each question is a row of buttons. Give exactly these answers to get
  `Prêt à produire` (source: `CHECKLIST` in `src/domain/constants.ts`, last field = the passing answer):

| Question (verbatim) | Buttons | Answer to click |
|---|---|---|
| `Graines` | `oui` / `non` | `non` |
| `Moisi` | `oui` / `non` | `non` |
| `Humidité` | `trop sec` / `OK` / `trop humide` | `OK` |
| `À nettoyer` | `oui` / `non` | `non` |
| `Branches` | `oui` / `non` | `non` |
| `Odeur OK` | `oui` / `non` | `oui` |
| `Même odeur tête écrasée` | `oui` / `non` | `oui` |
| `Têtes qui se désagrègent` | `oui` / `non` | `non` |
| `Couleur OK` | `oui` / `non` | `oui` |
| `Identique au lot précédent` | `oui` / `non` | `oui` |
| `Présence de small bud` | `oui` / `non` | `non` |
| `Présence de trim` | `oui` / `non` | `non` |

- **Do:** click `Enregistrer la checklist` (active once every question has an answer).
- **To trigger a Litige on purpose (detour for steps 47 and 48):** answer `Graines` = `oui` instead (any single
  flipped answer works). After saving, that row shows `à revoir`.

### Step 44. Sachet par sachet
- Block `Sachet par sachet`, question `Différence de qualité entre les sachets fournisseur ?`.
- **Do:** click `non`, then `Enregistrer`. (`oui` makes `Commentaire (obligatoire)` mandatory and leads to a
  Litige.)

### Step 45. Photo produit ouvert
- Block `Photo` (with the grey panel `LU-20 En attente de Lukasz : Processus photos et Drive`).
- **Do:** click `Prendre la Photo produit ouvert`, pick any image. Then click `Valider le contrôle qualité`
  (active once the photo exists).

### Step 46 (automatic). Verdict Prêt à produire
- **Check:** block `Verdict` with a green pill `Prêt à produire`, `Grammage sachet` **250 g**, `Sachets`
  `40 sachets de 250 g`, buttons `Modifier le Grammage sachet` and `Imprimer les étiquettes`. No Slack. In the
  Parcours, `[Amnesia] Contrôle qualité` is done and `[Amnesia] Étiquettes imprimées` becomes yellow.

### Step 47 (detour). Verdict Litige
- Only if you flipped an answer at step 43 (or entered less than 10 kg, or answered `oui` at step 44).
- **Check:** pill `Litige : graines` (the failing condition names). On the reception page the line shows
  `Litige : graines`. Lukasz gets `Litige Amnesia CMD-014`. The kanban card shows the orange badge `Litige`.
  As LUMECAV, the Parcours step `[Amnesia] Litige tranché` shows an orange block `Litige en cours` /
  `Appelle CBDOO pour le régler.`

### Step 48 (detour). Lukasz tranche le litige
- **Log in as:** Lukasz. `Mon poste`, click `Litige Amnesia CMD-014`. The Parcours opens on
  `[Amnesia] Litige tranché` with the dispute card (`Batch`, `Motifs`, `Colis abîmé`, quantities, `Checklist`,
  `Sachets fournisseur`, `Commentaire LUMECAV`, `Photo produit ouvert`, `Vidéo`, `Fournisseur`).
- **Do:** click `Prêt à produire` to put the line back on the main path (no comment needed). `Problème
  fournisseur` and `Retour fournisseur` need the `Commentaire` field filled and take the line off the main path.
- **Expect:** toast `Amnesia : Prêt à produire, tâches dans le Mon poste de LUMECAV et Karol`. Grammage 250 g is
  set. LUMECAV gets `Litige tranché Prêt à produire Amnesia CMD-014` (close it with `Fait`). **Karol only gets a
  task for `Retour fournisseur`**, despite the toast. `Corriger cette étape` stays available until labels are
  printed. Then continue at step 49.

### Step 49 (automatic). Grammage sachet
- **Check:** `Verdict` block, `Grammage sachet` = 250 g (from `Catégorie de prix` = Cher). Optional override:
  `Modifier le Grammage sachet`, pick 250 g / 500 g / 1 kg, `Valider` (Lukasz or LUMECAV, before printing).
  Keep 250 g.

### Step 50. Étiquettes
- **Do:** go back to the page `Réception de commande REC-2026-001` (button `Retour à la réception` on the
  control page) and, on the Amnesia line, click `Imprimer les étiquettes` (this route keeps a
  `Retour à la réception` button on the labels page). Or use the Parcours step `[Amnesia] Étiquettes imprimées`.
- Page `Étiquettes`, card `Amnesia · Batch 142B`: `Réf. CBDOO` AMNESIA, `Grammage sachet` 250 g, `Sachets`
  `40 sachets de 250 g`, `N° commande`, and a label preview (AMNESIA, Batch 142B, 250 g, 1/40, QR).
- Click `Imprimer`.
- **Expect:** toast `40 étiquettes imprimées`. `Imprimées le 13/09/2026`, a note
  `Colle une étiquette sur chaque sachet.`, and a table of the 40 bags (`Sachet`, `Poids`, `Réf. CBDOO`,
  `QR code`, `Lieu`, each with `Réimprimer`).
- Note: the spec wants printing as the last action after the "all labelled" confirmation; the app prints first,
  then asks for the confirmation (step 52).

### Step 51. Ensachage
Nothing to click. Physical bagging.

### Step 52. Étiquettes collées
- **Do:** on the same card click `Tous les sachets sont étiquetés`.
- **Expect:** toast `Étiquetage confirmé`, line `Tous les sachets étiquetés le 13/09/2026`. In the Parcours,
  `[Amnesia] Étiquettes imprimées` turns green; on the reception page the line shows the pill
  `étiquettes imprimées`. Amnesia is finished for this walkthrough.

---

## Phase B, part 2: the new product Lemon Haze (steps 53 to 70)

Start from the page `Réception de commande REC-2026-001` (LUMECAV). Lemon Haze is already `présent` with
analysis `Manquante` (steps 35 and 38). Click `Contrôler` on it: page `Contrôle qualité Lemon Haze` with the tag
`Nouveau produit`, `Réf. CBDOO` shown as `Nom à définir`, `Batch` 143.

### Step 53. Nouveau produit: pesée
- **Do:** `Quantité reçue (kg)` = **5**, `Enregistrer la pesée`.

### Step 54 (automatic). Quantité manquante
- **Check:** no `Quantité manquante (kg)` line (zero), as at step 41.

### Step 55 (automatic, optional). Slack quantité en plus
- Only if you enter more than 5 kg: same as step 42 (a `Quantité en plus Lemon Haze CMD-014` task for Lukasz).

### Step 56. Nouveau produit: checklist (11 questions)
- Same table as step 43 **without** `Identique au lot précédent`. Answers: `Graines` non, `Moisi` non,
  `Humidité` OK, `À nettoyer` non, `Branches` non, `Odeur OK` oui, `Même odeur tête écrasée` oui,
  `Têtes qui se désagrègent` non, `Couleur OK` oui, `Présence de small bud` non, `Présence de trim` non.
- Click `Enregistrer la checklist`.
- **Litige detour for steps 66 and 67:** flip one answer, for example `Moisi` = `oui`.

### Step 57. Nouveau produit: sachet par sachet
- `Différence de qualité entre les sachets fournisseur ?` = `non`, `Enregistrer`.

### Step 58. Nouveau produit: photo produit ouvert
- Block `Photo`: `Prendre la Photo produit ouvert`, pick an image. **There is no `Valider le contrôle qualité`
  button here** for a new product (matches spec): the page moves on to the characteristics.

### Step 59. Caractéristiques
- Block `Caractéristiques`, five yellow fields, all mandatory: `Odeur`, `Aspect`, `Goût`, `Couleur`,
  `Taille des fleurs`. Example values: `citronnée`, `dense, trichomes visibles`, `agrume`, `vert clair`,
  `moyenne`.
- Click `Enregistrer les caractéristiques` (with a missing field the toast says
  `Les 5 champs sont obligatoires`).
- **Expect:** the block turns read-only and a block `Nom proposé` appears with a button `Choisir le nom`.

### Step 60 (optional). Gauthier maintains the proposed names list
- **Log in as:** Gauthier (or Lukasz).
- **Where:** there is **no menu entry** for this screen. Type the address **http://72.62.233.218/noms**. Page
  `Noms proposés`, table `Nom` / `Origine` / `Ajouté par` / `Date` with the seeded names `Purple Haze`,
  `Mango Kush`, `Cheese`.
- **Do (optional):** `Ajouter un nom`, fill `Nom` (use something unique, for example `Citron Test`), `Origine`
  (`nouveau nom` or `nom recyclé d'un produit en rupture`), click `Ajouter`. `Retirer` removes a free name.
  A name already taken shows greyed with `choisi · Batch ...`.

### Step 61. Nom proposé
- **Log in as:** LUMECAV, page `Contrôle qualité Lemon Haze`.
- **Do:** block `Nom proposé`, click `Choisir le nom`. The reduced list opens (`Noms proposés pour Lemon Haze ·
  Batch 143`): one column `Nom`, and `Choisir ce nom` next to each free name. Click `Choisir ce nom` on
  `Mango Kush`. If it is already taken (greyed) because someone tested before you, use block `Autre nom`:
  type a unique name in `Nom` and click `Proposer ce nom`.
- In the Parcours the same list appears inside a block `Choisir le nom` on step `[Lemon Haze] Contrôle
  qualité`.
- **Expect:** you are sent back to `Contrôle qualité Lemon Haze`. The `Nom proposé` block now shows
  `Mango Kush`.

### Step 62. Valider le contrôle qualité (nouveau produit)
- **Do:** in block `Nom proposé`, click `Valider le contrôle qualité`.
- **Expect:** the verdict is computed immediately (steps 63 and 65 below). Gauthier gets
  `Nouveau produit, choisir le nom Lemon Haze CMD-014`. Lukasz gets **no** task (he is only mentioned in the
  log-only Slack), which matches the spec.

### Step 63 (automatic). Product sheet and Slack thread created
- **Log in as:** Gauthier, Lukasz or Karol (LUMECAV cannot see this screen). Menu `Produits`.
- **Check:** kanban column `Caractéristiques remplies` has a card `Mango Kush` / `Lemon Haze · Batch 143` /
  `Green Valley · CMD-2026-014` / `Nom proposé : Mango Kush` / the five characteristics / the photo /
  `#produits · Mango Kush` / `Statut depuis 0 jour`. The "thread" is only this text; no Slack exists.

### Step 64. Lukasz and Gauthier agree on the name
Nothing to click. Happens in Slack (not connected here).

### Step 65 (automatic). Verdict Prêt à produire
- **Check (LUMECAV, `Contrôle qualité Lemon Haze`):** block `Verdict`, pill `Prêt à produire`,
  `Grammage sachet` 250 g, `Sachets` `20 sachets de 250 g`. In the Parcours, steps `[Lemon Haze] Nom validé`,
  `Fiche rédigée`, `Photos OK`, `Prix proposés`, `Prix validés`, `En ligne`, `Terminé` now exist.

### Step 66 (detour). Verdict Litige
- Only after the flipped answer at step 56: pill `Litige : moisi`, Lukasz gets `Litige Lemon Haze CMD-014`.

### Step 67 (detour). Litige tranché
- Exactly as step 48, on step `[Lemon Haze] Litige tranché`. Click `Prêt à produire` to rejoin the main path.

### Step 68 (automatic). Grammage sachet
- **Check:** `Grammage sachet` = 250 g in the `Verdict` block.

### Step 69. Étiquettes (nouveau produit)
- **Log in as:** LUMECAV. On `Réception de commande REC-2026-001`, Lemon Haze line, click
  `Imprimer les étiquettes` (or Parcours step `[Lemon Haze] Étiquettes imprimées`).
- While the name is not validated yet, the card shows `Réf. CBDOO` = `en attente de la Réf. CBDOO`, the note
  `Le nom n'est pas encore choisi. Appelle CBDOO : s'il peut l'être maintenant, tu imprimes une seule fois et tu
  n'as rien à recoller.` and two buttons:
  - `Attendre le nom`: information-only Slack (nothing visible here), you stay on the step. This is the path the
    spec prefers: print once, nothing to reglue.
  - `Imprimer sans nom`: prints now with `Réf. CBDOO à venir` on the labels and marks the batch as set aside in
    a carton (step 72). After the name is validated (step 74) you reprint and reglue (steps 75 and 76).
- **Recommended:** click `Attendre le nom`, then do step 74 below, then come back and print.

### Step 74 (after 70 in the spec, done here so the labels print once). Gauthier validates the name
- **Log in as:** Gauthier.
- **Do:** `Mon poste`, click `Nouveau produit, choisir le nom Lemon Haze CMD-014`. The Parcours opens on step
  `[Lemon Haze] Nom validé`, showing the product sheet with block `Nom validé` and a yellow field `Réf. CBDOO`
  pre-filled in capitals (`MANGO KUSH`). Click `Nom validé` (active only when the field is filled). (Same block
  via menu `Produits`, card in column `Caractéristiques remplies`.)
- **Expect:** the sheet moves to `Nom validé`, the Gauthier task closes, a new task `Fiche à rédiger MANGO KUSH`
  appears (step 84, outside this walkthrough). If the name is already used as a Réf. CBDOO by an earlier test
  and is not a recycled name, the error is `Nouveau nom déjà utilisé comme Réf. CBDOO : refusé`: go back to
  step 61 on a fresh order with another name.

### Step 69, continued. Print with the real name
- **Log in as:** LUMECAV, back on the Lemon Haze labels card. It now shows `Réf. CBDOO` = `MANGO KUSH`,
  `Grammage sachet` 250 g, `20 sachets de 250 g`. Click `Imprimer`.
- **Expect:** toast `20 étiquettes imprimées`, then the note `Colle une étiquette sur chaque sachet.` and the
  20-row bag table with Réf. CBDOO MANGO KUSH.

### Step 70. Ensachage
Nothing to click for the bagging itself. To finish the line, click `Tous les sachets sont étiquetés` (this is
step 71, "Étiquettes collées"): toast `Étiquetage confirmé`, and `[Lemon Haze] Étiquettes imprimées` turns green
in the Parcours.

State at the end: order CMD-2026-014 at `Réception en cours`. It will not close yet (step 80 needs the Lemon Haze
sheet at `En ligne` or `Terminé`, and step 79 if you answered `oui` to samples).

---

## Spec steps not implemented, differing, or with unverified labels

Not implemented:
- **Step 24:** no reminder task or job for a late delivery; only the `Retard N j` badge, which needs the shared
  demo clock moved past `Livraison attendue`.
- **Step 25:** no missing-invoice reminder job; only the `facture manquante` pill on a closed order.
- **Steps 1, 11, 12, 17, 19, 51, 64, 70 (bagging):** outside the CRM by design.

Behaves differently from the spec or from its own messages:
- **Step 3, 20, 27:** quote, invoice and shipping label are canned fixture pickers showing file names only, not
  real uploads. The invoice "AI date" is always the demo date.
- **Step 18:** toast `... Expédié, tâche dans le Mon poste de LUMECAV`, but no task is created.
- **Step 42 / 55:** a surplus creates a `Quantité en plus` task for Lukasz; the spec describes a Slack only
  (step 55 explicitly information only).
- **Step 48 / 67:** toast `... tâches dans le Mon poste de LUMECAV et Karol`, but Karol only gets a task on
  `Retour fournisseur`.
- **Step 50:** the app prints first and asks for `Tous les sachets sont étiquetés` afterwards.
- **Step 60:** the full `Noms proposés` screen has no menu entry and no tab in `Produits`; reachable only at
  `/noms`.
- **Fixed on 2026-09-23 after this walkthrough was first written:** step 62 showed the internal id of the
  proposed name, and step 69 never offered `Attendre le nom` / `Imprimer sans nom` because the placeholder
  `Nom à proposer` counted as a real Réf. CBDOO (which also let step 80 close an order whose new product had
  no name). Migration 0711 stores the placeholder as an empty reference.
- **Steps 18 and 48 toasts** are copied verbatim from the mockup, which has the same inconsistency (its own code
  comment says no task is created). Worth raising with Lukasz rather than changing unilaterally.
- **Menus:** Gauthier has a `Parcours` menu entry that `CLAUDE.md` does not list. Karol has no `Colis` entry and
  reaches the Parcours only through the kanban or tasks.

Labels: every button, tab, field and screen name quoted above was found in the React source. The toast and
task texts were taken from the source and from the SQL functions in the local database (task titles as shown
by `Mon poste`, which shortens `CMD-2026-014` to `CMD-014` and removes the supplier name from the title). The
only values not checkable from code are the exact numbers on the deployed server (order, parcel and batch
numbers), which depend on whether anyone tested there before.
