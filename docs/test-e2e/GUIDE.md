# End-to-end test guide

One order, followed from the supplier's quote (step 1) to the last stockout alert (step 116),
exactly in the order Lukasz's spec (v58) lays it out. Every step says **who** logs in, **what** to
click, **what** must happen, and has a box to tick.

## How to use this guide

1. Pick the environment (next section). Read "Before you start" in part 1.
2. Keep this page open next to the app. Tick `Pass` as you go: the ticks are saved in this
   browser, so you can close the page and come back.
3. When something fails, write the step number and what you saw in the notes, then carry on if the
   next step is still reachable. Use the bug template at the bottom.
4. Deferred items (LU-06, LU-13, LU-17, LU-18, LU-19, LU-20) show a yellow "waiting for Lukasz"
   panel. That panel **is** the expected result: it is not a failure.

## Where to run it

| | Local dev build | Live site |
|---|---|---|
| Address | `http://localhost:5173` (dashboard at `/dashboard.html`) | `https://72-62-233-218.sslip.io` |
| Data | Seeded demo data, reset any time with `npm run db:reset` | **Real business data since 2026-09-25** |
| Document reading (steps 3, 4, 21, 29) | Canned results: you pick a file name from buttons | **Real OCR** on the file you upload |
| Clock | Demo date, `Jour suivant (dev)` button on Stock moves it forward | Real Paris date, `Jour suivant` hidden |
| Timed alerts (reminders, restock, stockout) | Testable at once with `Jour suivant` | Only after the nightly job (04:00 UTC) and real days passing |
| Slack, WordPress | Log only / no-op | Log only / no-op |

**Recommendation.**

- **Full run (steps 1 to 116): local.** Nothing you do can hurt real data, and you can reset and
  replay. Start from a fresh `npm run db:reset`.
- **Live: OCR smoke test only.** Every order created on live takes a real number (CMD-2026-00X),
  writes to the Journal and cannot be deleted from the app. Cancelling (`Annulée`, step 10) is
  Lukasz-only, asks for his authenticator code, and is **refused once the order is `Payé`**
  (`Annulation impossible après Payé`). So on live, test only what happens before payment:
  1. Steps 1 to 3 with `Devis_GreenValley_2026-014.pdf`: check the OCR read (table below).
  2. Step 4 on a second order with `Facture_GreenValley_2026-014.pdf` (invoice first): checks the
     invoice reading, including the date.
  3. `Mauvais_format.txt` on either upload: must be refused.
  4. As Lukasz, cancel both test orders, then tell Lukasz which two numbers they were.
  The shipping label read (step 29) needs a parcel record that stays on live: only do it if Lukasz
  is fine with one test parcel in `Colis`.

## Test files

All in `docs/test-e2e/fichiers/`: fictional documents for a fictional supplier, **Green Valley SAS**
(quote GV-2026-014, Amnesia 10 kg and Lemon Haze 5 kg, 7 000 €). The quote, invoice and labels are
the ones the OCR workflow was tuned on; regenerate the others with
`python docs/test-e2e/make_fichiers.py`. Which file goes where, and what the OCR must read from
each, is in part 1 under "Test files and what the OCR must read".

The steps are written for a **clean database** (live as it is since go-live: no suppliers, no
products, no proposed names). Where the seeded local data behaves differently, a `Local:` line
says so (for example, locally Amnesia already exists, so it takes the "déjà en ligne" path).

## The whole process on one page

Colour = who acts. Dashed boxes = deferred by Lukasz (a waiting panel is the expected result).
The loop at the bottom is the point of the system: a stockout alert sends Karol back to step 1.

```mermaid
flowchart TB
  classDef lk fill:#e8eefc,stroke:#2e5e9e,color:#1f2a1e
  classDef ka fill:#fdf1e3,stroke:#b06a1f,color:#1f2a1e
  classDef lu fill:#e6f3ea,stroke:#2e7d4f,color:#1f2a1e
  classDef ga fill:#f3e8f7,stroke:#7b4b94,color:#1f2a1e
  classDef ja fill:#fbe9e6,stroke:#c2452e,color:#1f2a1e
  classDef au fill:#f1f1ee,stroke:#66715f,color:#1f2a1e
  classDef lu_def fill:#fffbe8,stroke:#b8a000,stroke-dasharray:5 4,color:#1f2a1e

  subgraph A["Phase A: order and payment (1-25)"]
    direction LR
    a1["1-3 Quote in<br/>Lukasz: Nouvelle commande<br/>upload quote, OCR reads it"]:::lk
    a4["4 Invoice first<br/>(alternative intake)"]:::lk
    a5["5-6 Validate supplier (Lukasz)<br/>and lines (Karol)"]:::ka
    a7["7-10 Karol verifies<br/>problem: Lukasz unblocks<br/>or cancels (Annulée)"]:::ka
    a11["11-16 Karol pays, proof<br/>status Payé, batch and<br/>Réf. CBDOO generated"]:::ka
    a17["17-18 Tracking, Expédiée<br/>(optional, never yellow)"]:::ka
    a19["19-23 Invoice upload<br/>OCR date, credit notes"]:::ka
    a24["24-25 Late / missing<br/>invoice reminders"]:::au
    a1 --> a5
    a4 -.-> a5
    a5 --> a7 --> a11 --> a17 --> a19
    a11 -.-> a24
  end

  subgraph B1["Phase B1: reception and quality control (26-52)"]
    direction LR
    b26["26-30 Parcel received<br/>photos, damage, label OCR<br/>opening video"]:::lu
    b30["30-33 Link to order<br/>or mark as samples"]:::lu
    b34["34-37 Samples in parcel<br/>Pas reçu (Lukasz)"]:::lu
    b38["38-47 Per product: analysis<br/>weigh, checklist, verdict"]:::lu
    b48["48 Dispute ruling<br/>(Lukasz): orange"]:::lk
    b49["49-52 Bag weight<br/>print labels, bagging"]:::lu
    b26 --> b30 --> b34 --> b38
    b38 --> b49
    b38 -- Litige --> b48 --> b49
  end

  subgraph B2["Phase B2: new product, naming (53-80)"]
    direction LR
    c53["53-59 New product QC<br/>Caractéristiques"]:::lu
    c60["60-64, 73-74 Name<br/>Gauthier proposes, LUMECAV picks<br/>Gauthier + Lukasz validate"]:::ga
    c65["65-72, 75-76 Verdict, labels<br/>bags set aside until named"]:::lu
    c77["77-78 Photos<br/>LU-20"]:::lu_def
    c79["79 Samples evaluated"]:::lu
    c80["80 Order Clôturée"]:::au
    c53 --> c60 --> c65 --> c77 --> c79 --> c80
  end

  subgraph CD["Phase C and D: product page, prices, stock placement (81-99)"]
    direction LR
    d81["81-85 Gauthier writes page<br/>WP link, Fiche rédigée, AI check"]:::ga
    d86["86 Photos to WordPress<br/>LU-20"]:::lu_def
    d87["87-88 Prices: Karol proposes<br/>(LU-17), Lukasz approves"]:::ka
    d89["89-93 Karol: En ligne, carousel<br/>Terminé, 2nd AI check"]:::ka
    d94["94-99 LUMECAV: local vs box split<br/>scan to local, box map LU-06"]:::lu
    d81 --> d86 --> d87 --> d89
    d89 --> d94
  end

  subgraph E["Phase E: sales, movements, stockouts (100-116)"]
    direction LR
    e100["100-101 Sale ingested<br/>movements (gap LU-19)"]:::au
    e102["102 LUMECAV scans<br/>bag empty: Oui / Non"]:::lu
    e103["103-104 Jay: samples, losses<br/>returns (swap LU-18)"]:::ja
    e105["105-106 Small bud<br/>stockout forecast"]:::au
    e107["107-110 Restock / reorder<br/>alerts (export LU-13)"]:::ka
    e111["111-112 Box pick sheet<br/>round trip"]:::lu
    e113["113-116 Stockout, end of<br/>variety, back in stock"]:::ka
    e100 --> e102 --> e105 --> e107 --> e111 --> e113
    e103 --> e105
  end

  A --> B1 --> B2 --> CD --> E
  e107 ==>|Karol: Nouvelle commande| a1
```

### Order status and product page status

These are what the status pills must show, in this order. Anything else is a bug.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Devis_recu: steps 1-3
  Devis_recu --> Verifie: 7-9 Karol
  Verifie --> Paye: 11-13 Karol
  Paye --> Expedie: 18 optional
  Paye --> Reception_en_cours: 26+ parcel linked
  Expedie --> Reception_en_cours: 26+
  Reception_en_cours --> Cloturee: 80 all lines settled
  Devis_recu --> Annulee: 10 Lukasz
  Verifie --> Annulee: 10 Lukasz
  Cloturee --> [*]
  Devis_recu: Devis reçu
  Verifie: Vérifié
  Paye: Payé
  Expedie: Expédié
  Reception_en_cours: Réception en cours
  Cloturee: Clôturée
  Annulee: Annulée (archived)
```

```mermaid
stateDiagram-v2
  direction LR
  [*] --> Carac: 59 LUMECAV
  Carac --> Nom: 74 Gauthier + Lukasz
  Nom --> Redigee: 84 Gauthier
  Redigee --> Photos: 86
  Photos --> Enligne: 89 Karol
  Enligne --> Termine: 91 Karol
  Termine --> [*]
  Carac: Caractéristiques remplies
  Nom: Nom validé
  Redigee: Fiche rédigée
  Photos: Photos OK
  Enligne: En ligne
  Termine: Terminé
```

## Rules to check on every screen

Tick these once you have seen each hold at least once during the run.

- [ ] **Mon poste** is the home page. A task appears only when the person must click or decide, never twice, most recent on top, supplier large, no date.
- [ ] **Yellow dot** = actionable now; several can be yellow at once. Opening an order lands on your first yellow step.
- [ ] **Other people's steps** show only as a bar with `En attente de ...` for LUMECAV and Gauthier: no files, amounts, who or when.
- [ ] **Expédiée** is never yellow; once passed it turns grey.
- [ ] **Disputes are orange** in the Parcours and on the kanban card (`Litige`, `Problème fournisseur`).
- [ ] **Right arrow** turns yellow when the displayed step is finished.
- [ ] **`Retour`** undoes your own last click, and is refused (with the reason on the button) after a Slack or a printed label, or when someone else acted since.
- [ ] **`Corriger cette étape`** appears under each finished step until the next one starts.
- [ ] **Journal** (Lukasz, Admin only) records every change with who, when, what.
- [ ] **Menus** match the role: Lukasz 8 entries, Karol 6, LUMECAV `Colis` `Scan` `Stock` `Mon poste`, Gauthier `Produits` `Parcours` `Mon poste`, Jay `Mouvements` `Mon poste`.

## Bug report template

Copy one per problem into the notes or a message to Saad:

```
Step:        (number and title)
Role:        (who was logged in)
Environment: local / live, browser
Did:         (the clicks)
Expected:    (from this guide)
Got:         (what happened, error text word for word)
Screenshot:  (attach)
```


---

# Part 1: spec steps 1 to 70 (order, payment, reception, naming)

Target: the **live** app at **https://72-62-233-218.sslip.io** as deployed on 2026-09-25 (wave 10,
go-live). Spec: v58 (`docs/phases/phase-A-order-and-payment.md`, `phase-B1-reception-and-qc.md`,
`phase-B2-new-products-and-naming.md`). Each step also says, in a `Local:` line, what the local dev
build (`http://localhost:5173`, fixtures driver, demo clock) shows instead when it differs.

Every French label in backticks was checked against the React source (`src/screens/**`,
`src/components/**`, `src/components/ecrans.ts`, `src/hooks/**`, `src/adapters/**`) and, for tasks,
toasts, refusals and Journal rows, against the SQL functions in `supabase/migrations/`. Where the
app differs from the spec, or a label could not be found, it is said plainly and repeated in the
list at the end.

---

## Before you start

### What is different on the live build

- **Real data.** The demo data was purged at go-live (2026-09-25). Only the six accounts and the
  access matrix were kept. No supplier, no product, no proposed name, no order, no task existed
  after go-live. Everything you create here **stays in the production database**: orders can only
  be cancelled (Lukasz, before `Payé`), avoirs cannot be deleted, printed labels create bags in
  `Stock`, batch numbers are consumed, and a validated Réf. CBDOO is taken for good. Agree the run
  with Lukasz first, and prefix every name you invent with `TEST`.
- **Numbering restarted.** The first order after go-live is **CMD-2026-001**, the first parcel
  **REC-2026-001**. The batch counter was deliberately **not** reset (a batch number is printed on
  physical bags), so the first new-product batch is the next free number (143 if nobody paid an
  order on the server before go-live). If orders were created after go-live, read your numbers from
  the toasts and substitute them below. `Mon poste` shortens `CMD-2026-001` to `CMD-001`.
- **Real document reading.** The build uses `VITE_AI_DRIVER=n8n` (`deploy/deploy.sh`): the quote
  (step 3), the invoice-first intake (step 4), the invoice (steps 20 and 21) and the shipping label
  photo (steps 27 and 29) are **real uploads** read by Mistral OCR through n8n. There are no canned
  file buttons. Formats: PDF, JPEG, PNG or WebP, at most 10 MB (the quote must be a PDF).
  While a file is read the page shows `Lecture en cours...` (a few seconds, up to about 100 s).
- **Real clock.** The top bar reads `Date` followed by today's Paris date (`2026-09-26` style), not
  `Date simulée`. The `Jour suivant (dev)` button on `Stock` is hidden, and the server refuses it
  with `Horloge réelle : la date suit le calendrier, rien à avancer`. Anything that depends on days
  passing (late delivery, reminders) needs real days on live. Below, **D** means the day you run
  the test.
- **Slack is log-only** (`VITE_SLACK_DRIVER=log`) and **WordPress is a no-op**. No message reaches
  anyone. The browser does not print them either: the notification rows stay in the database. The
  visible trace of every event is the `Journal` (Lukasz and Admin), filter `Objet` with the order
  or parcel number.
- **Two-factor for Lukasz and Admin.** Passwords are at least 12 characters (ask the owner; they
  are not in this document). Lukasz's and Admin's sensitive actions (cancelling an order, changing
  `Accès`) are refused with `MFA requise` until the session has passed an authenticator code. In
  this part, the first one is `Annuler la commande` at step 4. What happens:
  - With no authenticator enrolled: a panel `Double authentification requise` with
    `Configurer la 2FA`. It opens the panel `Double authentification`
    (`La double authentification n'est pas encore activée.`): click `Activer la 2FA`. Panel
    `Activer la double authentification`: scan the QR code with an authenticator app (or type the
    `Clé manuelle`), type the 6 digits in `Code de vérification`, click `Activer`. Toast
    `Double authentification activée`.
  - Once enrolled: a panel `Double authentification`, field `Code`, button `Confirmer`. After it,
    click the action again.
  - You can enrol ahead of time: top bar button `Double authentification`, then `Activer la 2FA`.
  - Once enrolled, the code prompt opens by itself after each sign-in (deploy README section 3).

**Sanity check before step 1.** Log in as Lukasz, menu `Journal`: one row from go-live,
`Qui` = Admin, `Objet` = `Mise en service`, `Quoi` =
`Données de démo supprimées, horloge passée de la date simulée à la date réelle`. The top bar
says `Date`, and menu `Commandes` shows no order older than go-live.

- [ ] Pass   Notes: ____

### After the wave 11 deploy: photos, files and the opening video

Wave 11 (2026-09-26, `docs/wave11/medias.md`) changes every photo and file field and makes the
opening video real. It is **not on live yet**: it arrives with the next deploy. Until then the steps
read as written. After it, read the `Wave 11:` line of steps 13, 18, 23, 27, 28, 32, 33, 37, 39,
45, 48 and 58 instead of their `Do`.

- **Every file field is three moves: choose, look, confirm.** The step's label
  (`Déposer la preuve de virement (PDF ou capture)`, `Prendre la photo du carton`,
  `Uploader l'analyse`...) becomes a title above the buttons, no longer a button. The buttons are
  `Prendre une photo` (the camera, in the page) and `Importer un fichier` (the file picker: on a
  computer, use it with the test files). The chosen file is shown back: the photo, a video with its
  controls, or a PDF's name and size with `ouvrir`. **Nothing is stored until `Confirmer`**;
  `Reprendre` drops the file and goes back to the buttons. After `Confirmer`, the chip appears as
  before.
- **A wrong format or a file over 50 MB** is refused as soon as it is chosen, with a red line under
  the buttons (not a toast), for example
  `Format non pris en charge : photo (JPEG, PNG, WebP, HEIC), vidéo (MP4, MOV, WebM) ou PDF.`
- **Replacing** (`Reprendre la photo`, `Remplacer`) opens the same buttons, plus `Annuler`.
- **The camera** asks for the browser's permission the first time. If it is refused or missing,
  the page says why in French and points to `Importer un fichier`.
- **On a phone** the side menu keeps 150 px (`docs/gaps.md` P0-4), so on a 375 px screen the camera
  view, the preview and the buttons are narrow until that is fixed.

### Accounts and how to switch

Six accounts: `lukasz`, `karol`, `lumecav`, `gauthier`, `jay`, `admin`. Each step says which
**role** to log in as.

- Login page: fields `Adresse e-mail` and `Mot de passe`, button `Se connecter`.
- After login everyone lands on `Mon poste`.
- To switch account: top bar, far right, red button `Se déconnecter`, then log in again. The live
  build has **no** role dropdown (the `Je suis` selector exists only in the local dev build).
- The top bar shows the connected role next to a coloured dot, `Date` and today's date, then the
  buttons `Retour`, `Double authentification`, `Se déconnecter`.

**One browser window per role does not work in the same browser profile.** The session is stored
per site, so logging in as Karol in a second tab silently replaces Lukasz in the first. Log out and
in each time, or use separate browsers or browser profiles (one per role).

What each role sees in the left menu (from the access matrix and `Nav.tsx`):

| Role | Menu entries |
|---|---|
| Lukasz | `Commandes`, `Fournisseurs`, `Produits`, `Stock`, `Mouvements`, `Mon poste`, `Journal`, `Accès` |
| Karol | `Commandes`, `Fournisseurs`, `Produits`, `Stock`, `Mouvements`, `Mon poste` |
| LUMECAV | `Colis`, `Scan`, `Stock`, `Mon poste` |
| Gauthier | `Produits`, `Parcours`, `Mon poste` (the code gives him a `Parcours` entry, which `CLAUDE.md` does not list) |
| Jay | `Mouvements`, `Mon poste` |
| Admin | everything |

Tip: Lukasz's `Mon poste` has one tab per person (`Lukasz`, `Karol`, `LUMECAV`, `Gauthier`, `Jay`).
Staying logged in as Lukasz lets you check everybody's task list without switching. He cannot
click someone else's `Fait` button.

### The Parcours screen (how you move through an order)

Clicking an order card on the `Commandes` kanban (Lukasz, Karol), or an order row under `Colis`
(LUMECAV), opens the **Parcours**: one step at a time.

- Header: supplier, order number, a status pill; on the right `Retour aux commandes` (Lukasz,
  Karol), `Retour aux colis` (LUMECAV) or `Retour à la liste` (Gauthier), and `Suivi` (Lukasz).
- The step bar: `←` / `→` arrows, `Étape N / M`, the step title with a dot. The `→` arrow turns
  yellow when the current step is done.
- Under the title, when a finished step can still be corrected: `Corriger cette étape` (toast
  `Étape corrigée`).
- A row of small dots grouped as `Commande`, `Colis`, one group per product and `Fin`. Each dot is
  clickable and its tooltip is the step title. Yellow = actionable now, green = done, grey =
  skipped.
- A step you cannot act on shows a panel `En attente de CBDOO`, `En attente de LUMECAV` or
  `En attente de LUMECAV ou CBDOO` and the content below it is read-only. The panel never names a
  person. LUMECAV and Gauthier see other people's steps only as a bar, without the detail.
- A step whose prerequisite is not met shows a panel `À venir`.

Opening a `Mon poste` task lands directly on the step the task belongs to.

### The `Retour` button (undo)

`Retour` (top bar) undoes **your own** last click. Its label names the action, for example
`Retour : cocher` or `Retour : payer`. When it is refused it is greyed out and its tooltip (hover)
gives the reason, verbatim from `retour_etat()`:

- `Impossible: un message Slack est parti` (the action sent a Slack, even log-only),
- `Impossible: des étiquettes sont imprimées`,
- `Impossible: quelqu'un d'autre a agi depuis`,
- `Rien à annuler`.

Avoid clicking it during the walkthrough unless a step asks you to.

### Test files and what the OCR must read

All in `docs/test-e2e/fichiers/`. Use exactly these files.

| File | Used at | What must be read or shown |
|---|---|---|
| `Devis_GreenValley_2026-014.pdf` | Steps 3 and 5 to 8 | Supplier `GREEN VALLEY SAS`, quote GV-2026-014 of 12/09/2026, lines `Amnesia` 10 kg at 0,45 €/g (4 500 €) and `Lemon Haze` 5 kg at 0,50 €/g (2 500 €), total **7 000 €**, IBAN `FR76 3000 6000 0112 3456 7890 189` |
| `Facture_GreenValley_2026-014.pdf` | Steps 4, 20, 21 | Invoice FA-2026-0314, **date 13/09/2026**, same supplier, same two lines, total 7 000 € |
| `Preuve_virement_GV-2026-014.pdf` | Step 13 | Stored only (no OCR), shown as a chip |
| `etiquette_green_valley.jpg` | Steps 27, 29, 31 | `Expéditeur` `GREEN VALLEY SAS`, `Transporteur` `CHRONOPOST`, supplier matched |
| `etiquette_floue.jpg` | Steps 27 and 29 (unreadable path), step 21 (unreadable invoice) | `étiquette illisible`, `fournisseur inconnu`; as an invoice, `Lecture impossible : saisir la Date facture à la main` |
| `Photo_carton.jpg` | Step 28 (optional detour) | Stored only |
| `Analyse_Amnesia.pdf`, `Analyse_LemonHaze.pdf` | Step 39 | Stored only |
| `Photo_produit_Amnesia.jpg`, `Photo_produit_LemonHaze.jpg` | Steps 45 and 58 | Stored only |
| `Photo_echantillon_1.jpg`, `Photo_echantillon_2.jpg` | Steps 32 and 37 (detours) | Stored only |
| `Avoir_GreenValley_2026-014.pdf` | Step 23 (optional) | Stored only; you type the amount (500) |
| `Mauvais_format.txt` | Negative checks at steps 3, 4, 20, 27 | Refused before anything is read or stored |

The file pickers only list the accepted types. To pick `Mauvais_format.txt`, switch the picker's
type filter to "All files" (Windows: "Tous les fichiers").

Below, **`Amnesia`** and **`Lemon Haze`** stand for the `Réf. Fournisseur` exactly as the OCR read
it from the quote. Every label that contains the product name (`[Amnesia] Contrôle qualité`,
`Analyse manquante Lemon Haze CMD-001`) uses that text.

### The scenario, and why it differs from the local walkthrough

- Main order **CMD-2026-001** from the quote, parcel **REC-2026-001**, throw-away invoice-first
  order **CMD-2026-002** (step 4), optional samples parcel **REC-2026-002** (step 32).
- **On live both products are new.** "Déjà en ligne" means "this supplier already sold us this
  Réf. Fournisseur, with a batch" (`app.dernier_achat`). The purge left no purchase history, so on
  the first Green Valley order both lines are `Nouveau produit` and both follow steps 53 to 70.
  The "déjà en ligne" branch (steps 40 to 52) is covered by a **second order** at the end of this
  part ("Steps 40 to 52 on live"), placed after both names are validated.
- **Local:** the seed has Amnesia (Réf. CBDOO AMNESIA, last batch 142A), so Amnesia follows the
  "déjà en ligne" path at once (batch 142B) and only Lemon Haze is new (batch 143). The local
  order number is CMD-2026-014 on a fresh `npm run db:reset`.
- **Where to stop on live.** Steps 1 to 10 can be fully undone by cancelling the order. From
  step 13 (`Payé`) the order can no longer be cancelled (`Annulation impossible après Payé`).
  Continue past step 10 on live only with Lukasz's agreement; otherwise run steps 13 to 70 locally.

---

## Phase A: order and payment (steps 1 to 25)

### Step 1: Supplier sends the Devis (role: none)
- Do: nothing in the CRM. On live the quote is the real PDF `Devis_GreenValley_2026-014.pdf`.
- Expect: nothing.
- [ ] Pass   Notes: ____

### Step 2: `+ Nouvelle commande` (role: Lukasz)
- Do:
  1. Menu `Commandes` (kanban columns `Devis reçu`, `Vérifié`, `Payé`, `Expédié`,
     `Réception en cours`, `Clôturée`).
  2. Click the big button `+ Nouvelle commande` next to the title.
- Expect: a page titled `Nouvelle commande` with an `Annuler` button and a frozen step bar reading
  `Étape 1` / `Devis` / Lukasz. Nothing is saved yet (matches the spec).
- [ ] Pass   Notes: ____

### Step 3: Upload the Devis and `Créer` (role: Lukasz)
- Do:
  1. Line `Fichier`: leave the radio on `Devis`.
  2. Under the hint `Déposer le devis (PDF)`, click the dashed button `Déposer le devis (PDF)`.
     Your computer's file picker opens (PDF only). Pick `Devis_GreenValley_2026-014.pdf`.
  3. A chip with the file name and a `changer` link replace the button.
  4. Click `Créer` (active only when a file is chosen and no read is running).
- Expect:
  - `Lecture en cours...` while the OCR reads, then the toast
    `Commande CMD-2026-001 créée, Statut commande = Devis reçu`.
  - The page moves to the supplier step, titled `Nouvelle commande CMD-2026-001`. Status
    `Devis reçu`.
  - `Journal` (Lukasz, `Objet` = CMD-2026-001): `Commande créée`, and an `Automatique` row
    `Lecture IA du devis : fournisseur pas trouvé (GREEN VALLEY SAS), Montant = 7000` on the first
    live order (no supplier exists yet), or `fournisseur trouvé` once the fiche exists. The text in
    brackets is the exact supplier name the OCR read: note it, you need it at step 5.
- Negative checks:
  - Click `changer`, switch the picker to all files, pick `Mauvais_format.txt`: the note
    `Fichier non PDF : refusé.` appears and `Créer` stays disabled. (In `Devis` mode the refusal is
    this note, not the `Format non pris en charge` toast.)
  - Any file over 10 MB (none in the test set) gives the toast `Fichier trop gros (10 Mo au plus)`
    before anything is read or stored.
  - If the reading service is down you get `Service de lecture indisponible (...). Réessayer plus
    tard.`, the file stays chosen and **no order is created**. Click `Créer` again later.
  - An unreadable quote (not in the test set) gives the toast `Lecture impossible` and creates the
    order anyway on the unreadable path: step 5 then shows `rien lu` / `lecture impossible`, and
    step 6 `Montant, devis illisible`.
  - `Retour` does nothing useful here: order creation is not undoable (cancel it instead).
- Local: no file picker. A row of canned file buttons (`Devis_GreenValley_2026-014.pdf`,
  `Devis_SunnyFarms.pdf`, `Devis_AlpineHemp_2026-09.pdf`, `photo.jpg`); `photo.jpg` gives
  `Fichier non PDF : refusé.`. Pick `Devis_GreenValley_2026-014.pdf`; the order is CMD-2026-014.
- [ ] Pass   Notes: ____

### Step 4 (optional alternate): Invoice arrives before any quote (role: Lukasz)
Do this **after** step 5 of the main order (so the supplier exists), as a separate throw-away
order: it consumes the next order number (CMD-2026-002). It is also where Lukasz first meets the
two-factor prompt.
- Do:
  1. Menu `Commandes`, `+ Nouvelle commande`.
  2. Line `Fichier`: select the radio `Facture`. The hint becomes
     `Déposer la facture (PDF ou photo)`.
  3. Click `Déposer la facture (PDF ou photo)`, pick `Facture_GreenValley_2026-014.pdf`, click
     `Créer`.
  4. Finish the supplier step (`Valider ce fournisseur`) and the lines step (`Valider`).
  5. Open the order's step `Vérifiée`, click `Annuler la commande`. The browser asks
     `Annuler la commande CMD-2026-002 ? Elle sera archivée.`: confirm.
  6. First time: the two-factor panel opens (see "Before you start"). Enrol or type the code, then
     click `Annuler la commande` again and confirm.
- Expect:
  - Toast `Commande CMD-2026-002 créée, Statut commande = Devis reçu`.
  - Supplier step: `Fournisseur lu sur le devis` = `GREEN VALLEY SAS`, `Résultat` = `trouvé`.
  - Parcours step `Devis créé` shows `facture sans devis`; the Parcours has **no**
    `Facture reçue` step (steps 20 to 22 never fire for it). The order's `Facture` block shows
    `Facture présente` `Oui` and `Date facture` **13/09/2026** (read from the document).
  - `Journal`: `Commande créée avec la facture, sans devis` and
    `Lecture IA du fichier facture : fournisseur trouvé, Montant = 7000`.
  - After cancelling: toast `CMD-2026-002 annulée et archivée, tâche dans le Mon poste de Karol`.
    Karol's `Commande CMD-002 à vérifier` task is withdrawn and he gets `Commande annulée CMD-002`.
    Journal: `Statut commande`, `Devis reçu` -> `Annulée`.
- Negative checks:
  - In `Facture` mode, pick `Mauvais_format.txt`: toast
    `Format non pris en charge : PDF, JPEG, PNG ou WebP`, nothing chosen.
  - Without two-factor, `Annuler la commande` is refused with `MFA requise` and the order stays at
    `Devis reçu`.
  - After cancelling, Lukasz's `Retour` is greyed out: `Impossible: un message Slack est parti`.
- Local: canned button `Facture_AH_2026-118.pdf` (Alpine Hemp, 4 kg Zkittlez), invoice date read
  as the demo date. The two-factor gate is in the database (migration 0715), so the local build
  asks for it too.
- [ ] Pass   Notes: ____

### Step 5: Validate the Fournisseur (role: Lukasz)
- Expect before clicking (page `Nouvelle commande CMD-2026-001`): `Fournisseur lu sur le devis` =
  `GREEN VALLEY SAS`. On the first live order: `Résultat` = `pas trouvé` and the `Fournisseurs`
  dropdown on `choisir...`. Once the fiche exists (later orders): `trouvé`, the dropdown already on
  it and a read-only block `Fiche fournisseur` (`Nom`, `IBAN de référence`, `Téléphone WhatsApp`,
  `Commentaire`).
- Do (first live order):
  1. Click `Créer un fournisseur`. Block `Nouveau fournisseur`.
  2. `Nom`: the supplier name exactly as the Journal row of step 3 shows it (expected
     `GREEN VALLEY SAS`). `IBAN de référence`: `FR76 3000 6000 0112 3456 7890 189`, with the spaces,
     as printed on the quote. `Téléphone WhatsApp`: `+33 6 12 34 56 78`. `Commentaire`: `TEST`.
  3. Click `Créer la fiche`.
- Do (supplier found): click `Valider ce fournisseur`.
- Expect: toast `Fiche fournisseur créée : GREEN VALLEY SAS` (creation only), then the lines table
  appears (same page title).
- Negative checks:
  - `Créer la fiche` with `Nom` or `IBAN de référence` empty: toast
    `Nom et IBAN de référence obligatoires`.
  - Why the exact spelling matters: step 8 compares the name and IBAN read on the quote with the
    fiche **character for character** (case and spaces included). A fiche named `Green Valley`
    still matches the parcel label at step 29 (legal forms like SAS are ignored there), but gives
    `écart` on `Fournisseur` at step 8.
- Local: Green Valley is seeded, so `trouvé` and `Valider ce fournisseur`.
- [ ] Pass   Notes: ____

### Step 6: Validate the product lines, `Valider` (role: Lukasz)
- Expect before clicking: table columns `Réf. Fournisseur`, `Quantité commandée (kg)`,
  `Prix d'achat / g`, `Catégorie de prix`, `Type produit`, `Nouveau produit`, `Trouvé`.
  - Amnesia: 10, 0.45, `Cher`, `Fleur`, `oui`, `Trouvé` = tag `Nouveau produit`.
  - Lemon Haze: 5, 0.5, `Cher`, `Fleur`, `oui`, `Trouvé` = tag `Nouveau produit`.
  - `Fournisseur` `GREEN VALLEY SAS`, `Montant` = 7 000 €.
- Do: change **nothing** (keep `Cher` so both products get 250 g bags later; do not retype the
  `Réf. Fournisseur`, the invoice double check at step 21 matches on it). Click the big `Valider`.
  (`Ajouter une ligne` and `Supprimer` exist; do not use them.)
- Expect: toast `Lignes validées, tâche créée dans le Mon poste de Karol`. You land on the order
  sheet `Fiche commande CMD-2026-001` (lead: `GREEN VALLEY SAS · 7 000 € · Devis reçu`, supplier
  as named at step 5). Status stays `Devis reçu`. Journal: `Lignes produits validées` and
  `3 comparaisons calculées`.
- Negative checks: Lukasz's `Retour` now reads `Retour : valider lignes` and is greyed out with
  `Impossible: un message Slack est parti`.
- Local: Amnesia shows `non` and `Trouvé` = `Réf. CBDOO AMNESIA, dernier Batch 142A`.
- [ ] Pass   Notes: ____

### Step 7: Slack to Karol creates a task (role: Karol, or Lukasz on the `Karol` tab)
- Do: open `Mon poste`.
- Expect: a card with `GREEN VALLEY SAS` in large capitals, the title `Commande CMD-001 à vérifier`
  and a `Fait` button. No Slack arrives (log-only).
- [ ] Pass   Notes: ____

### Step 8: Karol checks the 4 boxes (role: Karol)
- Do:
  1. In `Mon poste`, click the title `Commande CMD-001 à vérifier`. The Parcours opens on step
     `Vérifiée`.
  2. In block `Vérification`, tick the four boxes `Prix d'achat / g`, `TVA`, `Fournisseur`, `IBAN`.
- Expect before ticking, block `Vérification IA`:
  - table `Prix, par ligne` / `Prix d'achat / g lu` / `dernier Prix d'achat / g connu` /
    `Résultat`: Amnesia 0,45 €/g and Lemon Haze 0,50 €/g, both `jamais acheté` (first purchase).
  - second table `Lu sur le devis` / `Fiche fournisseur` / `Résultat`: `Fournisseur` and `IBAN`
    each `OK` if step 5 used the exact spelling, else `écart` (compare the two columns: they show
    the raw read and the fiche). `TVA` = `pas de contrôle automatique, à vérifier sur le devis`.
- Negative checks:
  - Tick one box, then click `Retour` (label `Retour : cocher`): the box unticks. Tick it again.
  - Optional, needs two accounts: Karol ticks a box, then Lukasz ticks another box on the same
    order; back as Karol, `Retour` is greyed out with `Impossible: quelqu'un d'autre a agi depuis`.
  - The restricted view (LUMECAV sees this step only as a bar, no amounts) is checked at step 15,
    once the order is visible to LUMECAV.
- Local: Amnesia's last known price is 0,45 €/g and its `Résultat` `OK`; Fournisseur and IBAN `OK`.
- [ ] Pass   Notes: ____

### Step 9: `Passer en Vérifié` (role: Karol, Lukasz can too)
- Do: click `Passer en Vérifié` (active only when the 4 boxes are ticked).
- Expect: toast `CMD-2026-001 : Vérifié`. Status `Vérifié`. Karol's task disappears from
  `Mon poste`. The card moves to the `Vérifié` column. The block now offers `Annuler la commande`
  (Lukasz) and `Corriger la vérification`.
- Negative checks: with a box unticked, `Passer en Vérifié` is disabled and its tooltip says
  `Actif seulement si les 4 cases sont cochées`. On the finished step, `Corriger cette étape`
  appears under the title until the payment step starts.
- [ ] Pass   Notes: ____

### Steps 9 and 10 (optional detour): `Signaler un problème` then `Débloquer` (roles: Karol, Lukasz)
Do this **instead of** `Passer en Vérifié`, then come back to step 8. Safe on live (before payment).
- Do:
  1. Karol, step `Vérifiée`: leave at least one box unticked (for example `IBAN`). Click
     `Signaler un problème` (active only if at least one box is unticked).
  2. Block `Signaler un problème`: `Case en cause` (the 4 box names), `Commentaire (obligatoire)`.
     Pick `IBAN`, type `TEST`, click `Envoyer`.
  3. Lukasz: `Mon poste`, card `Problème sur CMD-001`. Click it: the Parcours opens on `Vérifiée`
     with a note `Problème signalé par Karol le DD/MM/YYYY · case en cause : iban · commentaire :
     TEST` (today's date), a link `Fiche fournisseur` and a field `Ce qui a été corrigé`. Type
     something, click `Débloquer`.
- Expect:
  - After `Envoyer`: toast `Problème signalé, badge Problème, tâche dans le Mon poste de Lukasz`.
    Orange badge `Problème` on the kanban card. The boxes are frozen and `Passer en Vérifié` says
    `Désactivé jusqu'à Débloquer`.
  - After `Débloquer`: toast
    `Débloquée : comparaisons recalculées, cases décochées, tâche dans le Mon poste de Karol`.
    Boxes unticked, badge gone, Karol gets `Commande CMD-001 à re-vérifier`, and the block shows
    `Problème résolu le DD/MM/YYYY.`. Go back to step 8.
- Negative checks: `Envoyer` with an empty comment shows `Commentaire obligatoire.`. Karol's
  `Retour` after `Envoyer` is refused (`Impossible: un message Slack est parti`). As Karol, while
  the problem is open, the step shows the panel `En attente de CBDOO` (the old walkthrough said
  `En attente de Lukasz`; the panel only ever names LUMECAV or CBDOO). Do **not** click
  `Annuler la commande` on the main order.
- [ ] Pass   Notes: ____

### Steps 11 and 12: Karol pays and sends the proof on WhatsApp (role: none)
- Do: nothing in the CRM (bank and WhatsApp).
- Expect: nothing.
- [ ] Pass   Notes: ____

### Step 13: `Marquer comme payé` (role: Karol)
Point of no return on live: after this the order cannot be cancelled.
- Do:
  1. `Commandes`, click the card in column `Vérifié`. The Parcours lands on step `Payée`.
  2. `Date paiement`: leave the default (today, D). Changing it changes `Livraison attendue`.
  3. `Preuve de virement`: click `Déposer la preuve de virement (PDF ou capture)`, pick
     `Preuve_virement_GV-2026-014.pdf`. A chip with `ouvrir` and `retirer` appears.
  4. Click `Marquer comme payé` (active only at `Vérifié` with a proof loaded).
- Expect before clicking: block `Paiement`: `Montant` 7 000 €, `IBAN de référence`
  `FR76 3000 6000 0112 3456 7890 189`, `Statut commande` `Vérifié`.
- Expect: toast `CMD-2026-001 : Payé.` Status `Payé`. The block shows `Date paiement` D,
  `payé par Karol`, the proof chip, `Livraison attendue` and the yellow note
  `Il faut que tu transmettes l'information au fournisseur.` plus `Corriger le paiement`.
  Journal: `Marquer comme payé : Date paiement, Preuve de virement`, `Statut commande`
  `Vérifié` -> `Payé`.
- Negative checks: without a proof, the button's tooltip says
  `Actif seulement si la Preuve de virement est chargée`. Karol's `Retour` reads `Retour : payer`
  and is **enabled** (no Slack): do not click it.
- Wave 11: in 3, `Déposer la preuve de virement (PDF ou capture)` is the title: click
  `Importer un fichier`, pick `Preuve_virement_GV-2026-014.pdf`, check its name and size, click
  `Confirmer`. The chip appears only then.
- [ ] Pass   Notes: ____

### Step 14 (automatic): Livraison attendue = payment + 7 days (role: Karol or Lukasz)
- Do: look at the `Paiement` block and the kanban card.
- Expect: `Livraison attendue` = **D + 7**. On the kanban card (column `Payé`):
  `Livraison attendue : DD/MM/YYYY`. Not editable anywhere (matches the 16/09 decision). Journal
  (`Automatique`): `Livraison attendue = Date paiement + 7 jours`.
- [ ] Pass   Notes: ____

### Step 15 (automatic): LUMECAV sees the order on Colis (role: LUMECAV)
- Do: menu `Colis`. Click the order row, then the button `Commandes attendues`.
- Expect: block `Commandes` lists `GREEN VALLEY SAS` / `CMD-2026-001` / pill `Payé` / current step
  `Colis reçu`. No amount anywhere. Opening it shows the order steps as bars reading
  `En attente de CBDOO`, and the `Colis reçu` step with `Livraison attendue`, `+ Réception` and
  `Commandes attendues`. In `Commandes attendues` both lines read
  `Fleur · Nouveau produit · Batch N` (N, N+1). No task for LUMECAV at payment.
- Local: Amnesia reads `Réassort · Batch 142B`, Lemon Haze `Nouveau produit · Batch 143`.
- [ ] Pass   Notes: ____

### Step 16 (automatic): Batch and Réf. CBDOO generated (role: Lukasz or Karol)
- Do: in the Parcours, click the dot of step `Lignes validées` (or open `Fiche commande
  CMD-2026-001`).
- Expect: table `Lignes produits` now has `Batch` and `Réf. CBDOO`. Batches: the next free
  numbers, one per line (143 and 144 if the counter was untouched since the seed). While the order
  is `Payé` or `Expédié` both cells are editable text boxes and `Réf. CBDOO` is empty (the
  placeholder `Nom à proposer` is stored as empty since migration 0711); after reception it reads
  the tag `Nom à proposer`. Journal: `Batch et Réf. CBDOO générés` per line (`N / Nom à proposer`).
- Negative checks: **do not edit** these cells: each blur writes a correction.
- Local: Amnesia `142B` / `AMNESIA`, Lemon Haze `143`.
- [ ] Pass   Notes: ____

### Step 17: Supplier sends the tracking (role: none)
- Do: nothing in the CRM (WhatsApp).
- Expect: nothing.
- [ ] Pass   Notes: ____

### Step 18 (optional in the spec, do it here): `Marquer comme expédié` (role: Karol)
- Do:
  1. `Commandes`, card in column `Payé`. The Parcours opens on `Colis reçu` (the yellow goes there,
     never to `Expédiée`). Click `←` once to reach step `Expédiée`.
  2. Block `Expédition`: type `XY123456789FR` in `Tracking (optionnel)` (the number on the label).
     Leave `Déposer une capture` empty.
  3. Click `Marquer comme expédié`.
- Expect: toast `CMD-2026-001 : Expédié, tâche dans le Mon poste de LUMECAV`. Status `Expédié`,
  button `Corriger l'expédition`. **The toast is wrong: no task is created for LUMECAV** (the
  database call has no task recipient, which matches the spec's "information only" rule). LUMECAV
  only sees the status pill change on `Colis`.
- Negative checks: Karol's `Retour` (`Retour : expedier`) is greyed out with
  `Impossible: un message Slack est parti`. If you skip this step, `Expédiée` turns grey with
  `sautée : colis reçu sans expédition marquée` once the parcel is linked at step 31.
- Wave 11: `Déposer une capture` is a title with `Prendre une photo` and `Importer un fichier`
  under it; left empty here, as before.
- [ ] Pass   Notes: ____

### Step 19: Supplier sends the invoice (role: none)
- Do: nothing in the CRM (WhatsApp).
- Expect: nothing.
- [ ] Pass   Notes: ____

### Step 20: Upload the Facture (role: Karol, Lukasz can too)
Possible any time from `Payé` to `Clôturée`. This step first exercises the unreadable path with
the blurry label image, then replaces it with the real invoice.
- Do:
  1. The order's Parcours, step `Facture reçue` (group `Fin`, just before `Clôturée`; use the dots
     or `→`). Same block on `Fiche commande`.
  2. Block `Facture`, `Facture présente` = `Non`. Click `Déposer la facture (PDF ou photo)` (real
     file picker). Pick `etiquette_floue.jpg`. Click `Uploader la facture`.
  3. Then click `changer` next to the chip, pick `Facture_GreenValley_2026-014.pdf`, click
     `Remplacer la facture`.
- Expect:
  - After 2: toast `Lecture impossible : saisir la Date facture à la main`. `Facture présente` =
    `Oui`, `Facture (fichier)` = a chip named `YYYYMMDDhhmmss_etiquette_floue.jpg` (the CRM
    prefixes a UTC time stamp so a replacement never overwrites the previous file) with `ouvrir`.
    `Date facture` shows `lecture impossible` in orange plus a date input. No double check table.
    Journal: `Facture (fichier) uploadée, Facture présente = Oui` and
    `Lecture IA de la facture : lecture impossible`.
  - Optional: type 13/09/2026 in that date input and click outside it: `Date facture` shows
    13/09/2026 and the Journal gets `Date facture saisie à la main`.
  - After 3: the chip becomes `YYYYMMDDhhmmss_Facture_GreenValley_2026-014.pdf`; Journal
    `Facture (fichier) remplacée`. Step 21 below.
- Negative checks:
  - Pick `Mauvais_format.txt`: toast `Format non pris en charge : PDF, JPEG, PNG ou WebP`, nothing
    chosen, nothing stored.
  - A file over 10 MB: toast `Fichier trop gros (10 Mo au plus)`.
  - Reading service down: `Service de lecture indisponible (...). Réessayer plus tard.`; the file
    stays chosen, nothing recorded. Click the button again later.
  - Before `Payé` the button is disabled with `Actif dès Statut commande = Payé, jusqu'à Clôturée`.
  - LUMECAV and Gauthier never see this block's file or date.
- Local: no file picker; the drop button opens three canned names `Facture_GreenValley.pdf`,
  `Facture_GreenValley_ecart.pdf`, `facture_floue.jpg`. Pick `facture_floue.jpg` first, then
  `Facture_GreenValley.pdf`; chips show those names without a time stamp.
- [ ] Pass   Notes: ____

### Step 21 (automatic): AI reads the date and double-checks (role: Karol)
- Do: nothing; read the `Facture` block after the replacement at step 20.
- Expect: `Date facture` = **13/09/2026** (read from the invoice, not today's date) and a table
  `Double check facture / devis` (`Réf. Fournisseur`, `Quantité commandée (kg)`,
  `Prix d'achat / g`, `Résultat`) with `OK` on both lines. Journal (`Automatique`):
  `Lecture IA : Date facture, double check facture / devis`, value `2026-09-13`.
- Negative checks:
  - If the invoice was read but no date found: toast `Date facture non lue : la saisir à la main`,
    `Date facture` shows `date non lue` with a date input.
  - A readable invoice keeps its date: the server refuses a hand-typed date with
    `Saisie manuelle réservée à une facture illisible ou sans date lue`.
- Local: `Date facture` is the demo date (the fixture uses "today").
- [ ] Pass   Notes: ____

### Step 22 (optional detour): A gap between invoice and quote (roles: Karol, Lukasz)
- Do: there is **no gap invoice in the live test set**. To test it on live you need a copy of the
  invoice with one quantity or price changed. Otherwise do it locally.
- Expect (whatever the file): each differing line turns orange with `écart (Quantité commandée
  (kg))` or `écart (Prix d'achat / g)` and `facture : ...`. Karol **and** Lukasz each get one
  `Écart facture` card per line in `Mon poste` (card shows the supplier large, `Écart facture`,
  `CMD-001`). No badge on the kanban card (matches spec). Re-uploading a clean invoice with
  `Remplacer la facture` closes the `Écart facture` tasks by themselves.
- Live observation to watch: the double check pairs invoice and quote lines by product name
  (case, accents and punctuation ignored). If the OCR spells a product differently on the invoice
  than on the quote, that line shows a quantity gap with `facture : 0`.
- Negative checks: after an upload with a gap, `Retour` is refused
  (`Impossible: un message Slack est parti`).
- Local: `Facture_GreenValley_ecart.pdf` gives one quantity gap (0.5 kg less) and one price gap
  (0.02 €/g more); `Facture_GreenValley.pdf` clears it.
- [ ] Pass   Notes: ____

### Step 23 (optional): Add an Avoir (role: Karol)
Warning: an avoir cannot be deleted and `Retour` refuses to undo it. It permanently lowers the net
amount of the order in the production database.
- Do:
  1. Same `Facture` block, click `Ajouter un avoir` (active from `Payé`).
  2. Block `Ajouter un avoir`: `Fichier` via `Déposer l'avoir (PDF ou photo)`, pick
     `Avoir_GreenValley_2026-014.pdf`. `Montant` 500. `Motif` `litige` (choices `écart facture`,
     `litige`, `retour fournisseur`, `autre`). `Date` 20/09/2026 (as on the document).
  3. Click `Ajouter`.
- Expect: toast `Avoir ajouté, montant net recalculé`. Table `Avoirs` (`Avoir (fichier)`,
  `Montant`, `Motif`, `Date`) with the row, and `Montant net : 6 500 €`. The Slack to #achats is
  information only: no task. The avoir file is not read by the OCR.
- Negative checks: `Ajouter` without file or amount shows `Fichier et montant obligatoires.`.
  Karol's `Retour` is refused (`Impossible: un message Slack est parti`).
- Wave 11: in 2, under the title `Déposer l'avoir (PDF ou photo)`, click `Importer un fichier`,
  pick `Avoir_GreenValley_2026-014.pdf`, click `Confirmer` (the file counts only then), then fill
  `Montant`, `Motif` and `Date`.
- [ ] Pass   Notes: ____

### Step 24: Delivery late (Retard) (role: Lukasz or Karol)
- Do (live): nothing to click. The orange `Retard N j` badge appears on the kanban card, and
  `(N j de retard)` next to `Livraison attendue`, only once today's real date is **after**
  `Livraison attendue` (so from D + 8) while the order is still `Payé` or `Expédié`. Either come
  back on D + 8 before linking the parcel, or skip.
- Expect: badge `Retard 1 j` on D + 8.
- Not implemented: the spec's reminder task every 2 days. No job creates a `retard` task (the
  daily pg_cron job on live only runs the stock jobs of steps 107, 108, 110).
- Local: press `Jour suivant (dev)` on `Stock` 8 times (it moves the shared demo clock for
  everybody).
- [ ] Pass   Notes: ____

### Step 25: Invoice still missing one day after the parcel (role: none)
- Do: nothing. **Not implemented**: no job creates the reminder task, on live or local. The only
  related UI is the note `Commande clôturée, facture manquante.` on a closed order that has no
  invoice. Our order already has its invoice from step 20.
- Expect: nothing.
- [ ] Pass   Notes: ____

---

## Phase B, part 1: reception and quality control (steps 26 to 52)

All of phase B is done as **LUMECAV** unless stated. The order must be `Payé` or `Expédié`.

### Step 26: `+ Réception` (role: LUMECAV)
- Do: menu `Colis`, click the big button `+ Réception` next to the title `Colis`. (Also on the
  order's `Colis reçu` step.)
- Expect: a Parcours headed `Colis REC-2026-001`, step 1 `Fiche colis REC-2026-001`, then
  `Vidéo d'ouverture` and `Relier à une commande`. `Date réception` = D.
- [ ] Pass   Notes: ____

### Step 27: Photo étiquette d'expédition (role: LUMECAV)
This parcel first gets the blurry label (unreadable path), then the good one.
- Do:
  1. Step `Fiche colis REC-2026-001`, block `Photo étiquette d'expédition`, click
     `Prendre la Photo étiquette d'expédition`. On a phone this opens the camera; on a computer,
     the file picker (JPEG, PNG, WebP). Pick `etiquette_floue.jpg`.
  2. Read step 29's unreadable expectations, then click `Reprendre la photo` and pick
     `etiquette_green_valley.jpg`.
- Expect: `Lecture en cours...`, then a chip `YYYYMMDDhhmmss_etiquette_floue.jpg` (time stamp
  prefix, as at step 20) and a `Reprendre la photo` button; after the retake the chip becomes
  `YYYYMMDDhhmmss_etiquette_green_valley.jpg`. Journal (`Objet` = REC-2026-001):
  `Photo étiquette d'expédition prise`, then `Photo étiquette d'expédition reprise`.
- Negative checks:
  - `Mauvais_format.txt`: toast `Format non pris en charge : PDF, JPEG, PNG ou WebP`, nothing
    stored.
  - Reading service down: the error toast, and under the block the file name with a `réessayer`
    link; nothing is stored or recorded until it succeeds.
  - Once the parcel is linked (step 31), `Prendre la Photo étiquette d'expédition` /
    `Reprendre la photo` is disabled (`Actif tant que la réception n'est pas reliée`).
- Local: the button opens a row of canned names (`etiquette_green_valley.jpg`,
  `etiquette_alpine_hemp.jpg`, `etiquette_expediteur_inconnu.jpg`, `etiquette_floue.jpg`); chips
  have no time stamp.
- Wave 11: 1. Two buttons: `Prendre la Photo étiquette d'expédition` (camera in the page) and
  `Importer un fichier` (pick `etiquette_floue.jpg`). The photo is shown back; `Confirmer` reads
  it, then stores it (`Lecture en cours...`). 2. `Reprendre la photo` opens the same two buttons
  (plus `Annuler`, which keeps the first photo); pick `etiquette_green_valley.jpg`, `Confirmer`.
  Chips and Journal as above. `Mauvais_format.txt` gives the red line
  `Format non pris en charge : photo (JPEG, PNG, WebP, HEIC), vidéo (MP4, MOV, WebM) ou PDF.`,
  nothing read or stored. Reading service down: the photo stays on screen with the error under it
  (no `réessayer` link any more): click `Confirmer` again, no retake needed.
- [ ] Pass   Notes: ____

### Step 28 (optional): Colis abîmé (role: LUMECAV)
- Do (main path): leave the checkbox `Colis abîmé` unticked. To test it, use the samples parcel of
  step 32 instead: tick `Colis abîmé`, click `Prendre la photo du carton`, pick `Photo_carton.jpg`.
- Expect: once ticked, the carton photo is mandatory: `Relier à une commande` and
  `Aucune commande` stay disabled until it is uploaded (tooltip `Photo du carton obligatoire`). No
  Slack at this point (matches spec).
- Wave 11: `Prendre la photo du carton` is the title: `Prendre une photo` or `Importer un fichier`
  (`Photo_carton.jpg`), then `Confirmer`. The photo counts as uploaded only after `Confirmer`.
- [ ] Pass   Notes: ____

### Step 29 (automatic): AI reads the label (role: LUMECAV)
- Expect with `etiquette_floue.jpg`: `Expéditeur` = `étiquette illisible` (orange), `Transporteur`
  empty, `Fournisseur` = `fournisseur inconnu` (orange). Journal: `Lecture IA de l'étiquette :
  illisible` with value `fournisseur inconnu`. If Mistral manages to read something from the
  blurry image instead, write down what it read: that is a finding, not a crash.
- Expect with `etiquette_green_valley.jpg`: `Expéditeur` = `GREEN VALLEY SAS`, `Transporteur` =
  `CHRONOPOST`, `Fournisseur` = the fiche of step 5 (`GREEN VALLEY SAS`). Journal:
  `Lecture IA de l'étiquette : Expéditeur, Transporteur`, value
  `GREEN VALLEY SAS · CHRONOPOST · GREEN VALLEY SAS`.
- Notes: the carrier is one of `CHRONOPOST`, `COLISSIMO`, `GLS`, or empty for any other. The
  supplier match ignores case, accents and legal forms (SAS, SARL, ...).
- Local: `etiquette_green_valley.jpg` gives `GREEN VALLEY SAS` / `CHRONOPOST` / `Green Valley`;
  `etiquette_expediteur_inconnu.jpg` gives `HEMP LOGISTICS BV` / `GLS` / `fournisseur inconnu`.
- [ ] Pass   Notes: ____

### Step 33: Vidéo d'ouverture (the spec requires it before linking) (role: LUMECAV)
- Where: same page, block `Vidéo d'ouverture` (appears once a label photo exists).
- Negative checks: without the video, `Relier à une commande` and `Aucune commande` stay disabled
  with the tooltip `Vidéo d'ouverture d'abord`.
- The video is recorded for real (wave 11, live since 2026-09-26).
  - Do: click `Enregistrer la Vidéo`. The browser asks for the camera and microphone the first
    time; then the camera view opens and recording starts at once, with a red dot, the time and
    the size so far. There is no `Annuler` while recording. Film a few seconds, click
    `Arrêter la Vidéo`. The video plays back in the page: check it, then click `Confirmer`
    (`Envoi en cours...`, keep the page open). `Importer une vidéo` takes a clip filmed with the
    phone's own camera app instead (50 MB at most, about 25 s of 1080p).
  - Expect: toast `Vidéo d'ouverture enregistrée`; a chip
    `YYYYMMDDhhmmss_video_YYYYMMDD-hhmmss.webm` (`.mp4` on an iPhone) with `lire`, which plays the
    stored video in the page. Journal (`Objet` = the parcel): `Vidéo d'ouverture enregistrée`.
  - Negative checks: `Reprendre` asks `Supprimer cette vidéo et recommencer ?` first. Clicking a
    menu link while filming or before `Confirmer` asks
    `Cette vidéo n'est pas encore enregistrée dans le CRM : en quittant la page, elle sera perdue. Quitter quand même ?`.
    Microphone refused: the note `Micro refusé ou absent : la vidéo est enregistrée sans le son.`
- [ ] Pass   Notes: ____

### Step 30: Sélection de la réception (role: LUMECAV)
- Do: menu `Colis`, block `Colis à traiter`, row `REC-2026-001` / `GREEN VALLEY SAS` / its current
  step. Click it to reopen its Parcours if you left it.
- Expect: the parcel's Parcours opens on its first yellow step.
- [ ] Pass   Notes: ____

### Step 31: Relier à la commande (role: LUMECAV)
- Do:
  1. Click `Relier à une commande` (step 1, block `Commande`) or work in step
     `Relier à une commande`.
  2. The linking view shows `N° réception`, `Expéditeur`, `Date réception`, and `Fournisseur`
     pre-selected on `GREEN VALLEY SAS`. Click the card for `CMD-2026-001` (its radio gets
     selected; it lists Amnesia 10 kg and Lemon Haze 5 kg). The cancelled CMD-2026-002 is not
     offered.
  3. Click `Relier` (active only with an order selected).
- Expect: toast `REC-2026-001 reliée à CMD-2026-001 : Réception en cours`. You land on
  `Réception de commande REC-2026-001`. Order status `Réception en cours` (the kanban card moves).
  If you did step 18, nothing else; otherwise `Expédiée` turns grey (skipped). The "Nouveau
  produit reçu" Slack to Lukasz is log-only: nothing visible, no task (matches spec).
- Negative checks: the parcel's label photo can no longer be retaken; `Corriger cette étape` on
  `Relier à une commande` is available until the next step starts.
- [ ] Pass   Notes: ____

### Step 32 (optional detour): Aucune commande, a samples-only parcel (role: LUMECAV)
Use a **second** parcel. It stays in the live database.
- Do:
  1. `Colis`, `+ Réception` (REC-2026-002). `Prendre la Photo étiquette d'expédition` with
     `etiquette_floue.jpg`. Optionally tick `Colis abîmé` and upload `Photo_carton.jpg` (step 28).
     `Enregistrer la Vidéo`, `Arrêter la Vidéo`.
  2. Block `Commande`: click `Aucune commande`.
  3. The block now shows `Photos échantillons` with `Prendre les Photos échantillons`: pick
     `Photo_echantillon_1.jpg`.
- Expect: toast `REC-2026-002 : Échantillons`, then `Échantillons : tâche dans le Mon poste de
  Lukasz`. Lukasz gets `Colis sans commande (échantillons) REC-2026-002`; LUMECAV gets
  `Évaluer les échantillons · REC-2026-002` (step 79, outside this part).
- Negative checks: before the photo, `Corriger : il y a une commande` (step
  `Relier à une commande`) turns it back into a normal parcel. After the photo the parcel's blocks
  are read-only.
- Wave 11: the label photo as in step 27, the carton photo as in step 28, the video as in step 33.
  In 3, under the title `Prendre les Photos échantillons`, `Prendre une photo` or
  `Importer un fichier` (`Photo_echantillon_1.jpg`), then `Confirmer`.
- [ ] Pass   Notes: ____

### Step 37: Échantillons dans le colis ? (role: LUMECAV)
- Do: page `Réception de commande REC-2026-001`, block `Échantillons dans le colis ?` (Parcours
  step `Échantillons REC-2026-001`). Main path: click `non`.
- Optional `oui` (only on a throw-away order: it makes step 79 mandatory before the order can
  ever close): click `oui`, type 2 in `Nombre d'échantillons` and click outside; the grey panel
  `LU-20 En attente de Lukasz : Processus photos et Drive` and `Prendre les Photos échantillons`
  appear; pick `Photo_echantillon_2.jpg`.
- Expect: nothing on the products can be touched before this answer. With `oui`: toast
  `Échantillons : tâche dans le Mon poste de Lukasz`; tasks Lukasz
  `Échantillons dans le colis CMD-001`, LUMECAV `Évaluer les échantillons · REC-2026-001 CMD-001`.
- Wave 11: with `oui`, under the title `Prendre les Photos échantillons`, `Prendre une photo` or
  `Importer un fichier` (`Photo_echantillon_2.jpg`), then `Confirmer`.
- [ ] Pass   Notes: ____

### Step 34: The sorted product list (role: LUMECAV)
- Do: look at block `Produits`.
- Expect: both lines tagged `Nouveau produit` (live), each with its quantity and `Batch N`. The
  sort puts known products before new ones; with two new products they keep the order of the
  quote (Amnesia, then Lemon Haze). Each line has four controls: `Présent / absent`,
  `Analyse Fournisseur OK ?`, `Analyse`, `Contrôle`. In the Parcours: `[Amnesia] Présent / absent`,
  `[Amnesia] Analyse fournisseur`, `[Amnesia] Contrôle qualité`, then the same for `[Lemon Haze]`.
- Local: Amnesia first without the tag (`Réf. CBDOO AMNESIA`, `10 kg`, `Batch 142B`), then Lemon
  Haze with `Nouveau produit` (`5 kg`, `Batch 143`).
- [ ] Pass   Notes: ____

### Step 35: Présent / absent (role: LUMECAV)
- Do: on both lines click `présent`.
- Optional detour: click `absent` on a line: it shows `colis attendu` in orange and Lukasz gets
  `Produit absent <product> CMD-001`. Click `présent` again: the task closes by itself.
- Negative checks: **do not** let Lukasz click `Pas reçu` (order's `Lignes produits` table or the
  `Présent / absent` step): the product is then settled as `Pas reçu` and drops out of this
  walkthrough.
- [ ] Pass   Notes: ____

### Step 36: Slack: produit absent (role: none)
- Do: nothing. Automatic, only on the detour above. The Slack is log-only; the visible effect is
  Lukasz's `Produit absent` task.
- [ ] Pass   Notes: ____

### Step 38: Analyse Fournisseur OK ? (role: LUMECAV)
- Do (covers both branches):
  - Amnesia: click `Reçue OK`.
  - Lemon Haze: click `Manquante`.
- Expect: Karol gets `Analyse manquante Lemon Haze CMD-001` (Slack log-only). `Manquante` alone
  unlocks `Contrôler` on Lemon Haze (matches spec).
- [ ] Pass   Notes: ____

### Step 39: Upload de l'analyse (role: LUMECAV)
- Do: on Amnesia, column `Analyse`, click `Uploader l'analyse` (enabled only after `Reçue OK`),
  pick `Analyse_Amnesia.pdf`. (`Analyse_LemonHaze.pdf` is used in "Steps 40 to 52 on live".)
- Expect: a chip and a `Remplacer` button. `Contrôler` becomes active on Amnesia (needs `présent`
  plus an analysis that is `Manquante`, or `Reçue OK` with a file). The analysis file is stored,
  not read by the OCR.
- Wave 11: `Uploader l'analyse` is the title: click `Importer un fichier` (or `Prendre une photo`
  of a paper analysis), pick `Analyse_Amnesia.pdf`, check its name and size (`ouvrir` opens the
  local copy), click `Confirmer`. `Remplacer` opens the same buttons, plus `Annuler`.
- [ ] Pass   Notes: ____

### Steps 40 to 52 on the main order
On live the main order has no "déjà en ligne" line (see "The scenario"): **Amnesia follows the
new-product path**, steps 53 to 70, exactly like Lemon Haze, with its own name. Steps 40 to 52
are tested on a second order at the end of this part. Locally, Amnesia runs them now, as written
below.

### Step 40: Pesée (déjà en ligne) (role: LUMECAV)
- Do: on the déjà-en-ligne line click `Contrôler`. Page `Contrôle qualité Amnesia` (Parcours step
  `[Amnesia] Contrôle qualité`). Block `Pesée`: type **10** in `Quantité reçue (kg)`, click
  `Enregistrer la pesée`.
- Expect: top block `Réf. Fournisseur`, `Batch`, `Réf. CBDOO`, `Quantité commandée (kg)` 10. After
  saving: `Quantité reçue (kg)` 10, a `Modifier la pesée` button and `Commentaire (optionnel)`.
- [ ] Pass   Notes: ____

### Step 41 (automatic): Quantité manquante (role: LUMECAV)
- Expect: with 10 received, no `Quantité manquante (kg)` line (zero). With less (9.5) it shows 0,5
  in orange and the verdict will be `Litige` for `quantité`.
- [ ] Pass   Notes: ____

### Step 42 (optional): Slack: quantité en plus (role: LUMECAV)
- Do: `Modifier la pesée`, enter 10.5, `Valider`. Then set it back to 10.
- Expect: `Quantité manquante (kg)` shows `-0,5 (quantité en plus)` in orange and Lukasz gets
  `Quantité en plus Amnesia CMD-00N`. A surplus does not cause a Litige. (The code creates a task;
  the spec only speaks of a Slack.)
- [ ] Pass   Notes: ____

### Step 43: Checklist qualité (12 questions) (role: LUMECAV)
- Do: block `Checklist qualité`, give exactly these answers (source `CHECKLIST` in
  `src/domain/constants.ts`), then click `Enregistrer la checklist` (active once every question
  has an answer).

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

- Expect: all rows saved without `à revoir`.
- Litige detour (steps 47 and 48): answer `Graines` = `oui`; after saving that row shows
  `à revoir`.
- [ ] Pass   Notes: ____

### Step 44: Sachet par sachet (role: LUMECAV)
- Do: block `Sachet par sachet`, `Différence de qualité entre les sachets fournisseur ?` = `non`,
  `Enregistrer`.
- Negative checks: `oui` makes `Commentaire (obligatoire)` mandatory (toast
  `Commentaire obligatoire`) and leads to a Litige.
- [ ] Pass   Notes: ____

### Step 45: Photo produit ouvert (role: LUMECAV)
- Do: block `Photo` (grey panel `LU-20 En attente de Lukasz : Processus photos et Drive`), click
  `Prendre la Photo produit ouvert`, pick `Photo_produit_Amnesia.jpg`. Then click
  `Valider le contrôle qualité` (active once the photo exists).
- Expect: the photo chip, then the verdict (step 46).
- Wave 11: under the title `Prendre la Photo produit ouvert`, `Prendre une photo` or
  `Importer un fichier` (`Photo_produit_Amnesia.jpg`), check the photo, `Confirmer`. Then
  `Valider le contrôle qualité`.
- [ ] Pass   Notes: ____

### Step 46 (automatic): Verdict Prêt à produire (role: LUMECAV)
- Expect: block `Verdict`, green pill `Prêt à produire`, `Grammage sachet` **250 g**, `Sachets`
  `40 sachets de 250 g`, buttons `Modifier le Grammage sachet` and `Imprimer les étiquettes`. No
  Slack. In the Parcours `[Amnesia] Contrôle qualité` is green and
  `[Amnesia] Étiquettes imprimées` is yellow.
- [ ] Pass   Notes: ____

### Step 47 (detour): Verdict Litige (role: LUMECAV)
- Only after a flipped answer at step 43 (or less than 10 kg, or `oui` at step 44).
- Expect: pill `Litige : graines` (the failing conditions). The reception page line shows the same.
  Lukasz gets `Litige Amnesia CMD-00N`. The kanban card shows the orange badge `Litige`. As
  LUMECAV, step `[Amnesia] Litige tranché` shows an orange block `Litige en cours` /
  `Appelle CBDOO pour le régler.`.
- [ ] Pass   Notes: ____

### Step 48 (detour): Lukasz tranche le litige (role: Lukasz)
- Do: `Mon poste`, click `Litige Amnesia CMD-00N`. The Parcours opens on
  `[Amnesia] Litige tranché` with the dispute card (`Batch`, `Motifs`, `Colis abîmé`, quantities,
  `Checklist`, `Sachets fournisseur`, `Commentaire LUMECAV`, `Photo produit ouvert`, `Vidéo`,
  `Fournisseur`). Click `Prêt à produire`.
- Expect: toast `Amnesia : Prêt à produire, tâches dans le Mon poste de LUMECAV et Karol`.
  Grammage 250 g set. LUMECAV gets `Litige tranché Prêt à produire Amnesia CMD-00N` (close it
  with `Fait`). **Karol only gets a task for `Retour fournisseur`**, despite the toast.
- Negative checks: `Problème fournisseur` and `Retour fournisseur` need the `Commentaire` field
  (toast `Commentaire obligatoire`). `Corriger cette étape` stays available until labels are
  printed. LUMECAV cannot click the ruling buttons.
- The card's `Vidéo` line shows the stored video's name with `lire`, which plays the opening
  video in the page before ruling.
- [ ] Pass   Notes: ____

### Step 49 (automatic): Grammage sachet (role: LUMECAV)
- Expect: `Verdict` block, `Grammage sachet` = 250 g (from `Catégorie de prix` = Cher). Optional
  override before printing: `Modifier le Grammage sachet`, pick 250 g / 500 g / 1 kg, `Valider`
  (Lukasz or LUMECAV). Keep 250 g.
- [ ] Pass   Notes: ____

### Step 50: Étiquettes (role: LUMECAV)
- Do: on `Réception de commande`, the line's `Imprimer les étiquettes` (the labels page then keeps
  `Retour à la réception`), or Parcours step `[Amnesia] Étiquettes imprimées`. Card
  `Amnesia · Batch ...`: click `Imprimer`.
- Expect: before printing, `Réf. CBDOO`, `Grammage sachet` 250 g, `Sachets`
  `40 sachets de 250 g`, `N° commande`, and a label preview (Réf. CBDOO, batch, 250 g, 1/40, QR).
  After: toast `40 étiquettes imprimées`, `Imprimées le DD/MM/YYYY` (D), the note
  `Colle une étiquette sur chaque sachet.`, and a 40-row table (`Sachet`, `Poids`, `Réf. CBDOO`,
  `QR code`, `Lieu`, each with `Réimprimer`). The 40 bags now exist in `Stock`.
- Negative checks: LUMECAV's `Retour` is refused with `Impossible: des étiquettes sont imprimées`.
- Note: the spec wants printing after the "all labelled" confirmation; the app prints first, then
  asks for it (step 52).
- [ ] Pass   Notes: ____

### Step 51: Ensachage (role: none)
- Do: nothing in the CRM (physical bagging).
- [ ] Pass   Notes: ____

### Step 52: Étiquettes collées (role: LUMECAV)
- Do: on the same card click `Tous les sachets sont étiquetés`.
- Expect: toast `Étiquetage confirmé`, line `Tous les sachets étiquetés le DD/MM/YYYY`. Parcours
  `[Amnesia] Étiquettes imprimées` turns green; the reception page shows the pill
  `étiquettes imprimées`.
- [ ] Pass   Notes: ____

---

## Phase B, part 2: new products (steps 53 to 70)

On live, run these steps for **Lemon Haze and Amnesia** on CMD-2026-001, one after the other
(locally, Lemon Haze only). Start from `Réception de commande REC-2026-001` (LUMECAV). Lemon Haze
is `présent` with analysis `Manquante`, Amnesia `présent` with `Reçue OK` and its file. Click
`Contrôler`: page `Contrôle qualité Lemon Haze` with the tag `Nouveau produit`, `Réf. CBDOO`
shown as `Nom à définir`, `Batch` N+1.

### Step 53: Nouveau produit: pesée (role: LUMECAV)
- Do: `Quantité reçue (kg)` = **5** for Lemon Haze (**10** for Amnesia), `Enregistrer la pesée`.
- Expect: as step 40.
- [ ] Pass   Notes: ____

### Step 54 (automatic): Quantité manquante (role: LUMECAV)
- Expect: no `Quantité manquante (kg)` line (zero), as at step 41.
- [ ] Pass   Notes: ____

### Step 55 (automatic, optional): Slack quantité en plus (role: LUMECAV)
- Expect: only if you enter more than ordered: as step 42 (a `Quantité en plus Lemon Haze CMD-001`
  task for Lukasz; the spec says information only).
- [ ] Pass   Notes: ____

### Step 56: Nouveau produit: checklist (11 questions) (role: LUMECAV)
- Do: the table of step 43 **without** `Identique au lot précédent`: `Graines` non, `Moisi` non,
  `Humidité` OK, `À nettoyer` non, `Branches` non, `Odeur OK` oui, `Même odeur tête écrasée` oui,
  `Têtes qui se désagrègent` non, `Couleur OK` oui, `Présence de small bud` non,
  `Présence de trim` non. Click `Enregistrer la checklist`.
- Litige detour (steps 66 and 67): flip one answer, for example `Moisi` = `oui`.
- [ ] Pass   Notes: ____

### Step 57: Nouveau produit: sachet par sachet (role: LUMECAV)
- Do: `Différence de qualité entre les sachets fournisseur ?` = `non`, `Enregistrer`.
- [ ] Pass   Notes: ____

### Step 58: Nouveau produit: photo produit ouvert (role: LUMECAV)
- Do: block `Photo`, `Prendre la Photo produit ouvert`, pick `Photo_produit_LemonHaze.jpg`
  (`Photo_produit_Amnesia.jpg` for Amnesia).
- Expect: **no `Valider le contrôle qualité` button here** for a new product (matches spec): the
  page moves on to the characteristics.
- Wave 11: under the title `Prendre la Photo produit ouvert`, `Prendre une photo` or
  `Importer un fichier` (`Photo_produit_LemonHaze.jpg`), check the photo, `Confirmer`.
- [ ] Pass   Notes: ____

### Step 59: Caractéristiques (role: LUMECAV)
- Do: block `Caractéristiques`, five yellow mandatory fields `Odeur`, `Aspect`, `Goût`, `Couleur`,
  `Taille des fleurs`. Example: `citronnée`, `dense, trichomes visibles`, `agrume`, `vert clair`,
  `moyenne`. Click `Enregistrer les caractéristiques`.
- Expect: the block turns read-only and a block `Nom proposé` appears with `Choisir le nom`.
- Negative checks: a missing field gives the toast `Les 5 champs sont obligatoires`.
- [ ] Pass   Notes: ____

### Step 60: Gauthier maintains the proposed names list (role: Gauthier, or Lukasz)
**Mandatory on live**: the go-live purge emptied the list, so without this step LUMECAV has no name
to choose at step 61 (only `Autre nom`).
- Do:
  1. There is **no menu entry** for this screen: type **https://72-62-233-218.sslip.io/noms**.
     Page `Noms proposés`, table `Nom` / `Origine` / `Ajouté par` / `Date` (empty on live).
  2. `Ajouter un nom`, block `Nouveau nom`: `Nom` = `TEST Citron 01`, `Origine` = `nouveau nom`,
     `Ajouter`. Again with `TEST Amnesia 01`.
- Expect: two rows, `Ajouté par` Gauthier, `Date` D, each with `Retirer`.
- Negative checks: `Ajouter` with an empty `Nom`: toast `Nom obligatoire`. A name already chosen
  shows greyed with `choisi · Batch ...` and has no `Retirer`. LUMECAV cannot add names here.
- Local: seeded names `Purple Haze`, `Mango Kush`, `Cheese`; address `http://localhost:5173/noms`.
- [ ] Pass   Notes: ____

### Step 61: Nom proposé (role: LUMECAV)
- Do: page `Contrôle qualité Lemon Haze`, block `Nom proposé`, click `Choisir le nom`. The reduced
  list opens (`Noms proposés pour Lemon Haze · Batch N+1`, one column `Nom`, `Choisir ce nom` next
  to each free name, and `Retour au contrôle`). Click `Choisir ce nom` on `TEST Citron 01`. (For
  Amnesia later: `TEST Amnesia 01`.) Alternative: block `Autre nom`, type a unique `TEST ...` name
  in `Nom`, `Proposer ce nom`.
- Expect: back on `Contrôle qualité Lemon Haze`, the `Nom proposé` block shows `TEST Citron 01`. In
  the Parcours the same list is inside a block `Choisir le nom` on `[Lemon Haze] Contrôle qualité`.
- Negative checks: `Proposer ce nom` with an empty field: toast `Nom obligatoire`.
- [ ] Pass   Notes: ____

### Step 62: Valider le contrôle qualité (nouveau produit) (role: LUMECAV)
- Do: block `Nom proposé`, click `Valider le contrôle qualité`.
- Expect: the verdict is computed at once (steps 63 and 65). Gauthier gets
  `Nouveau produit, choisir le nom Lemon Haze CMD-001`. Lukasz gets **no** task (only named in the
  log-only Slack), which matches the spec.
- [ ] Pass   Notes: ____

### Step 63 (automatic): Product sheet and Slack thread created (role: Gauthier, Lukasz or Karol)
- Do: menu `Produits` (LUMECAV cannot see it).
- Expect: column `Caractéristiques remplies` has a card `TEST Citron 01` / `Lemon Haze · Batch N+1`
  / `GREEN VALLEY SAS · CMD-2026-001` / `Nom proposé : TEST Citron 01` / the five characteristics /
  the photo / `#produits · TEST Citron 01` / `Statut depuis 0 jour`. The "thread" is only this
  text; no Slack exists.
- [ ] Pass   Notes: ____

### Step 64: Lukasz and Gauthier agree on the name (role: none)
- Do: nothing in the CRM (Slack, not connected).
- [ ] Pass   Notes: ____

### Step 65 (automatic): Verdict Prêt à produire (role: LUMECAV)
- Expect (`Contrôle qualité Lemon Haze`): block `Verdict`, pill `Prêt à produire`,
  `Grammage sachet` 250 g, `Sachets` `20 sachets de 250 g` (`40 sachets de 250 g` for Amnesia). In
  the Parcours, steps `[Lemon Haze] Nom validé`, `Fiche rédigée`, `Photos OK`, `Prix proposés`,
  `Prix validés`, `En ligne`, `Terminé` now exist.
- [ ] Pass   Notes: ____

### Step 66 (detour): Verdict Litige (role: LUMECAV)
- Expect: only after the flipped answer at step 56: pill `Litige : moisi`, Lukasz gets
  `Litige Lemon Haze CMD-001`, orange `Litige` badge on the kanban card.
- [ ] Pass   Notes: ____

### Step 67 (detour): Litige tranché (role: Lukasz)
- Do: exactly as step 48, on `[Lemon Haze] Litige tranché`. Click `Prêt à produire`.
- Expect: toast `Lemon Haze : Prêt à produire, tâches dans le Mon poste de LUMECAV et Karol`
  (same toast inconsistency as step 48).
- [ ] Pass   Notes: ____

### Step 68 (automatic): Grammage sachet (role: LUMECAV)
- Expect: `Grammage sachet` = 250 g in the `Verdict` block.
- [ ] Pass   Notes: ____

### Step 69: Étiquettes (nouveau produit) (role: LUMECAV)
- Do: `Réception de commande REC-2026-001`, Lemon Haze line, `Imprimer les étiquettes` (or step
  `[Lemon Haze] Étiquettes imprimées`). Click `Attendre le nom`.
- Expect: while the name is not validated the card shows `Réf. CBDOO` =
  `en attente de la Réf. CBDOO`, the note `Le nom n'est pas encore choisi. Appelle CBDOO : s'il
  peut l'être maintenant, tu imprimes une seule fois et tu n'as rien à recoller.` and two buttons:
  - `Attendre le nom`: information-only Slack, you stay on the step. The path the spec prefers.
  - `Imprimer sans nom`: prints now with `Réf. CBDOO à venir` (toast
    `20 étiquettes imprimées, sans Réf. CBDOO`) and sets the batch aside in a carton (step 72);
    after step 74 you reprint and reglue (steps 75 and 76).
- Recommended: `Attendre le nom`, then step 74, then come back and print.
- [ ] Pass   Notes: ____

### Step 74 (after 70 in the spec, done here so the labels print once): Gauthier validates the name (role: Gauthier)
- Do: `Mon poste`, click `Nouveau produit, choisir le nom Lemon Haze CMD-001`. The Parcours opens
  on `[Lemon Haze] Nom validé` with block `Nom validé` and a yellow field `Réf. CBDOO` pre-filled in
  capitals (`TEST CITRON 01`). Click `Nom validé` (active only when the field is filled). Same
  block via `Produits`, card in `Caractéristiques remplies`.
- Expect: the sheet moves to `Nom validé`, the task closes, a new task
  `Fiche à rédiger TEST CITRON 01` appears (step 84, part 2). Journal:
  `Réf. CBDOO écrite sur le Batch`, value `TEST CITRON 01`.
- Negative checks: a name already used as a Réf. CBDOO (and not a recycled name) is refused with
  `Nouveau nom déjà utilisé comme Réf. CBDOO : refusé`. `Nom validé` is active only for Gauthier
  and Lukasz; the server refuses anyone else.
- [ ] Pass   Notes: ____

### Step 69, continued: Print with the real name (role: LUMECAV)
- Do: back on the Lemon Haze labels card: `Réf. CBDOO` = `TEST CITRON 01`, `Grammage sachet`
  250 g, `20 sachets de 250 g`. Click `Imprimer`.
- Expect: toast `20 étiquettes imprimées`, the note `Colle une étiquette sur chaque sachet.` and
  the 20-row bag table with Réf. CBDOO `TEST CITRON 01`.
- [ ] Pass   Notes: ____

### Step 70: Ensachage (role: LUMECAV)
- Do: nothing for the bagging itself. To finish the line click `Tous les sachets sont étiquetés`
  (step 71, "Étiquettes collées").
- Expect: toast `Étiquetage confirmé`; `[Lemon Haze] Étiquettes imprimées` turns green.
- Then, on live: repeat steps 53 to 70 for **Amnesia** (10 kg, `Photo_produit_Amnesia.jpg`, name
  `TEST Amnesia 01`, 40 bags).
- [ ] Pass   Notes: ____

State at the end: CMD-2026-001 at `Réception en cours`. It will not close yet (step 80 needs each
new product's sheet at `En ligne` or `Terminé`, and step 79 if you answered `oui` to samples).

---

## Steps 40 to 52 on live: a second order with a known product

Only if Lukasz agrees to a second paid test order. Prerequisites: CMD-2026-001 is at least `Payé`
and **both names were validated at step 74** (otherwise the new order finds the batch but no
Réf. CBDOO, and the labels would print without one).

- Do:
  1. Lukasz: steps 2, 3 and 5 with `Devis_GreenValley_2026-014.pdf` again (CMD-2026-003).
  2. Step 6: both lines now show `Nouveau produit` `non` and `Trouvé` =
     `Réf. CBDOO TEST AMNESIA 01, dernier Batch N` and `Réf. CBDOO TEST CITRON 01, dernier Batch
     N+1`. `Valider`.
  3. Karol: steps 8, 9 (Prix `OK`, last known 0,45 and 0,50 €/g), 13 with the same proof.
  4. Step 16: batches `NA` and `(N+1)A`, Réf. CBDOO filled in.
  5. LUMECAV: steps 26 to 31 with a new parcel (REC-2026-003) and `etiquette_green_valley.jpg`,
     step 37 `non`, step 35 `présent` on both.
  6. Step 38: Amnesia `Reçue OK` + `Analyse_Amnesia.pdf`; Lemon Haze `Reçue OK` +
     `Analyse_LemonHaze.pdf`.
  7. Steps 40 to 52 on Amnesia as written above (main path, 40 bags).
  8. Optional: steps 43 (with `Graines` = `oui`), 47 and 48 on Lemon Haze for the Litige branch.
- Expect: as written at steps 40 to 52; no `Nouveau produit` tag, no characteristics, no naming,
  and `Valider le contrôle qualité` directly under the photo.
- The dependency on an exact match: `dernier_achat` pairs lines by supplier and exact
  `Réf. Fournisseur`. If the OCR spells a product differently the second time, that line is
  `Nouveau produit` again: note it as a finding.
- [ ] Pass   Notes: ____

---

## Known differences from the spec (re-verified 2026-09-26)

Not implemented:
- **Step 24:** no reminder task or job for a late delivery; only the `Retard N j` badge. On live it
  needs real days (from D + 8); the daily pg_cron job only runs the stock jobs (107, 108, 110).
  Locally it needs `Jour suivant (dev)`, which moves the shared demo clock.
- **Step 25:** no missing-invoice reminder job; only the `Commande clôturée, facture manquante.`
  note on a closed order.
- **Steps 1, 11, 12, 17, 19, 51, 64, 70 (bagging):** outside the CRM by design.
- **Slack:** log-only on live; notification rows are written but nothing is delivered or printed.

Behaves differently from the spec or from its own messages:
- **Steps 3, 4, 20, 27 (live):** real OCR reads. Unreadable quote or label files are still
  recorded (unreadable path); only a reading-service failure records nothing. Chips of invoices and
  label photos show a UTC time stamp prefix (`YYYYMMDDhhmmss_`).
- **Step 3:** in `Devis` mode a non-PDF is refused with the note `Fichier non PDF : refusé.`, not
  with the `Format non pris en charge` toast used everywhere else.
- **Step 8:** `Fournisseur` and `IBAN` comparisons are exact string comparisons: a different case,
  a missing legal form or missing spaces gives `écart`, while the label match at step 29 ignores
  those differences.
- **Step 18:** toast `... Expédié, tâche dans le Mon poste de LUMECAV`, but no task is created.
- **Step 21 / 22:** invoice and quote lines are paired by product name; a name the OCR spells
  differently becomes a quantity gap `facture : 0`.
- **Step 42 / 55:** a surplus creates a `Quantité en plus` task for Lukasz; the spec describes a
  Slack only (step 55 explicitly information only).
- **Step 48 / 67:** toast `... tâches dans le Mon poste de LUMECAV et Karol`, but Karol only gets a
  task on `Retour fournisseur`.
- **Step 50:** the app prints first and asks for `Tous les sachets sont étiquetés` afterwards.
- **Step 60:** the `Noms proposés` screen has no menu entry and no tab in `Produits`; reachable only
  at `/noms`. On live the list starts empty.
- **Steps 18 and 48 toasts** are copied verbatim from the mockup, which has the same inconsistency.
  Worth raising with Lukasz rather than changing unilaterally.
- **Menus:** Gauthier has a `Parcours` entry that `CLAUDE.md` does not list. Karol has no `Colis`
  entry and reaches the Parcours only through the kanban or tasks.
- **"En attente de ..." panel:** it only ever says `CBDOO`, `LUMECAV` or `LUMECAV ou CBDOO`. The old
  walkthrough's `En attente de Lukasz` at step 10 was wrong; the only "Lukasz" waiting panel is the
  deferred `LU-20 En attente de Lukasz : Processus photos et Drive`.
- **Known gap (wave 10):** when Mistral is down or its API key is wrong, n8n still answers HTTP 200
  with an error, so the CRM records the invoice or label as unreadable instead of showing
  `Service de lecture indisponible`. If an obviously readable file comes back unreadable, check the
  `n8n` container log before blaming the document.
- **Fixed on 2026-09-23:** step 62 showed the internal id of the proposed name, and step 69 never
  offered `Attendre le nom` / `Imprimer sans nom` because the placeholder `Nom à proposer` counted
  as a real Réf. CBDOO. Migration 0711 stores the placeholder as empty.

Labels and values not verifiable from the code:
- What Mistral actually returns for each test file (exact supplier spelling, IBAN spacing, product
  names, whether `etiquette_floue.jpg` is judged unreadable). The expectations above are what the
  documents print and what the n8n workflow asks for; confirm on the first run and note any
  difference.
- The exact order, parcel and batch numbers on live, which depend on what was created after
  go-live, and whether the batch counter was touched before it.
- The error text shown when storage refuses a file type in a plain upload field (proof, analysis,
  photos, avoir): it comes from the storage server, not from the CRM.
- Every button, tab, field, toast, task and Journal text quoted above was found in `src/` or in the
  SQL functions of `supabase/migrations/` (task titles as `Mon poste` shows them, which shortens
  `CMD-2026-001` to `CMD-001` and drops the supplier name).


---

# Part 2: spec steps 71 to 116 (naming aftermath, product page, stock, sales)

Target: the **live** app at **https://72-62-233-218.sslip.io** as deployed on 2026-09-25 (wave 10,
go-live). Spec: v58 (`docs/phases/phase-B2-new-products-and-naming.md`,
`phase-CD-publishing-and-stock.md`, `phase-E-sales-and-stockouts.md`). A `Local:` line says what the
local dev build (`http://localhost:5173`, fixtures driver, demo clock) shows instead when it differs.

Every French label in backticks was checked against the React source (`src/screens/produits/**`,
`src/screens/stock/**`, `src/screens/transverse/**`, `src/screens/reception/**`,
`src/components/**`, `src/components/ecrans.ts`, `src/hooks/**`, `src/adapters/**`) and, for tasks,
refusals, Journal rows and status changes, against the SQL functions in `supabase/migrations/`
(latest definition of each function). Where the app differs from the spec, or a label could not be
found, it is said plainly and repeated in the lists at the end.

This part assumes you have read the "Before you start" section of part 1 (accounts, menus, the
Parcours screen, the `Retour` button, 2FA for Lukasz and Admin). It is not repeated here.

---

## Before you start (part 2)

### Live environment facts that matter from step 71 on

- **Real clock.** The top bar reads `Date` and today's Paris date. `Jour suivant (dev)` is hidden
  (it only renders on the `Stock` > `Plan du box` tab when the clock is simulated) and the server
  refuses it with `Horloge réelle : la date suit le calendrier, rien à avancer`. Everything that
  needs days to pass is marked **"Live: wait"** below, with the local alternative.
- **Nightly job.** pg_cron runs `app.jobs_quotidiens()` every day at **04:00 UTC** (06:00 Paris in
  summer, 05:00 in winter). It covers only three steps: **107** (`À ramener du box` task, and only
  on a **Monday or Thursday**), **108** (`À recommander ...` task) and **110**
  (`Box produit touché ...` tasks). Steps 106, 113 and 114 are **not** nightly: they are evaluated
  live, at every sale and every `Oui` answer. Step 93's reminders have no job at all (see step 93).
  Locally, each click on `Jour suivant (dev)` moves the shared demo date by one day and runs the
  same three jobs at once.
- **Slack is log-only.** The notification rows are written to the database but no screen shows
  them, not even the `Journal`. For every "Slack" in the spec, check instead the `Journal` row of
  the same event (Lukasz, filter `Objet`) and the `Mon poste` task when the spec names one.
- **WordPress is not connected yet** (`VITE_WP_DRIVER=noop`, wave 14). The CRM never writes to
  WordPress. Until Lukasz gives a read-only WooCommerce key it does not read it either, and it no
  longer invents the `ID produit WooCommerce`: the link is saved with the ID `à retrouver`
  (details at step 84). The two AI page checks (steps 85 and 92) are not switched on: they say
  `Non vérifié` in orange, never a green `OK` (details at step 85). `En ligne` and `Terminé` only
  change the status in the CRM; nothing appears on cbdoo.fr.
- **Deferred decisions render a placeholder.** An orange-bordered panel with the code on the left
  (`LU-06`, `LU-13`, `LU-17`, `LU-18`, `LU-19`, `LU-20`), then `En attente de Lukasz : <titre>`,
  then a line starting `Manque :`. Where a step below says "placeholder", check that the panel is
  there with the right code and title, and **do not mark the step failed** because the missing
  behaviour is missing. The six titles are: `LU-06` `Cartographie du box`, `LU-13`
  `Automatisation de l'export des commandes`, `LU-17` `Logique de prix`, `LU-18`
  `Flux d'échange produit`, `LU-19` `Seuils écart de démarque`, `LU-20`
  `Processus photos et Drive` (`src/components/EnAttenteDeLukasz.tsx`).
- **Production data.** Everything below is written to the live database: statuses, stock
  movements, simulated sales, box products. Movements and simulated sales **cannot be undone**
  (`Retour` refuses them). Use only the two test references created in part 1
  (`TEST CITRON 01`, `TEST AMNESIA 01`), prefix anything you create with `TEST`, and agree the run
  with Lukasz first, as in part 1.
- **No file upload happens in steps 71 to 116.** The photo steps (77, 78, 86) are `LU-20`
  placeholders, and every upload control from part 1 is locked once a line has a verdict. The test
  files only show up here as chips already stored in part 1 (`Photo_produit_LemonHaze.jpg`,
  `Photo_produit_Amnesia.jpg`). `Mauvais_format.txt` has no use in this part.

### Names used below (substitute yours)

| Placeholder | Meaning (from part 1) |
|---|---|
| `CMD-2026-001` | the main order (Mon poste shows `CMD-001`) |
| `REC-2026-001` | its parcel; `REC-2026-002` is the optional samples-only parcel of step 32 |
| `N`, `N+1` | Amnesia's and Lemon Haze's batch numbers |
| `TEST CITRON 01` | Lemon Haze's Réf. CBDOO, validated at step 74 (20 bags of 250 g) |
| `TEST AMNESIA 01` | Amnesia's Réf. CBDOO (40 bags of 250 g) |
| `Lemon Haze`, `Amnesia` | the `Réf. Fournisseur` as the OCR read it |

On live **both lines are new products**, so both have a product sheet. The walkthrough follows
Lemon Haze; every product-sheet step (84 to 93) must be repeated for Amnesia, or the order cannot
close. Phase D and E use `TEST CITRON 01` only.

Local: order CMD-2026-014, only Lemon Haze is new (batch 143, name from the seeded list, for
example `MANGO KUSH`); Amnesia is `AMNESIA`, batch 142B.

### Recommended order of execution

The spec numbers are kept in the headings, but run them in this order, because step 80 (closure)
needs both product sheets at `En ligne`, and several phase E alerts depend on what was done before:

1. Steps 71 to 78 (end of phase B for the labels and photos).
2. Steps 81 to 93 (phase C), for Lemon Haze then Amnesia.
3. Steps 79 and 80 (samples, closure).
4. Steps 94 to 99 (phase D).
5. Phase E in the order written below: 100, 101, 103, 104, 109, 113, 110, 114, 106, 107, 111,
   115, 112, 108, 116, then 102 and 105 last (an `Oui` answer changes how later sales are counted,
   see step 102).

---

## State you should have after step 70

Check each item before starting. Log in as Lukasz unless stated.

- `Commandes`: card `GREEN VALLEY SAS` / `CMD-2026-001` in column `Réception en cours`.
- Parcours of CMD-2026-001: groups `Commande` and `Colis` all green (except `Expédié` grey or
  green); in group `Lemon Haze`, `[Lemon Haze] Contrôle qualité` green with detail
  `Prêt à produire`, `[Lemon Haze] Étiquettes imprimées` green (`20 sachets de 250 g, tous
  étiquetés`), `[Lemon Haze] Nom validé` green (detail `TEST CITRON 01`), then
  `[Lemon Haze] Fiche rédigée` yellow and `Photos OK`, `Prix proposés`, `Prix validés`,
  `En ligne`, `Terminé` not done. Same shape for `Amnesia` with `TEST AMNESIA 01`.
- `Produits` kanban: both cards in column `Nom validé`.
- `Mon poste`, tab `Gauthier`: `Fiche à rédiger TEST CITRON 01` and `Fiche à rédiger TEST AMNESIA 01`.
- `Stock` (tab `Stock`, block `Par Réf. CBDOO`): rows `TEST CITRON 01` (Total 5000, Local 0,
  Box 5000, `local 0 · box 20 · vides 0`) and `TEST AMNESIA 01` (10000, 0, 10000,
  `local 0 · box 40 · vides 0`). Block `Batchs`: both batches marked `à ranger`.
- Samples: if you answered `oui` at step 37, LUMECAV has `Évaluer les échantillons · REC-2026-001`;
  if you ran the step 32 detour, LUMECAV has `Évaluer les échantillons · REC-2026-002`.
- If one line was printed with `Imprimer sans nom` at step 69 instead of `Attendre le nom`, its
  label card says `sans Réf. CBDOO, Batch mis de côté dans un carton`: steps 72, 75 and 76 below
  apply to that line only.
- [ ] Pass   Notes: ____

---

## Phase B, end: labels, name, photos (steps 71 to 78)

### Step 71: Étiquettes collées (role: LUMECAV)
Done in part 1 (step 70 clicks `Tous les sachets sont étiquetés`, which the code records as both
the bagging and the label sticking). Only verify.
- Do: `Colis`, open CMD-2026-001, go to `[Lemon Haze] Étiquettes imprimées` (or the address
  `/etiquettes/<ligne>` from `Imprimer les étiquettes` on `Réception de commande REC-2026-001`).
- Expect: the label card `Lemon Haze · Batch N+1` with the tag `Nouveau produit`, `Réf. CBDOO`
  `TEST CITRON 01`, `Grammage sachet` 250 g, `Sachets` `20 sachets de 250 g`, the line
  `Imprimées le <D>`, the green line `Tous les sachets étiquetés le <D>`, and the table `Sachet` /
  `Poids` / `Réf. CBDOO` / `QR code` / `Lieu` with 20 rows `1/20` ... `20/20`, `250 g`,
  `TEST CITRON 01`, in `QR code` 20 consecutive bag IDs `S-xxxx` (S-1401 or above; note the
  first one as `<S1>`, the others are `<S2>` ... `<S20>` in `1/20` ... `20/20` order), `Au box`,
  each with `Réimprimer`. Journal (`Objet` =
  CMD-2026-001): `Tous les sachets étiquetés`, value `20 sachets de 250 g`.
- Negative checks: `Retour` right after this click would be allowed (no Slack); later it shows
  `Impossible: quelqu'un d'autre a agi depuis` or another action's reason. `Réimprimer` on one bag
  adds `×1` next to it and a Journal row `Étiquette réimprimée (abîmée)` with the same QR code.
- [ ] Pass   Notes: ____

### Step 72: Carton de côté (role: LUMECAV)
Only for a line printed with `Imprimer sans nom` at step 69. Otherwise mark N/A (and run it locally
on a fresh order if you need the coverage).
- Do: open that line's label card before step 74 is done for it.
- Expect: under the card, `Imprimées le <D> · sans Réf. CBDOO, Batch mis de côté dans un carton`;
  the bag table shows `à venir` in `Réf. CBDOO`; the button `Imprimer` (reprint) is greyed with the
  tooltip `Actif seulement à Nom validé`. Journal: `Étiquettes imprimées, 20 Sachet créés (Au box)`
  with value `sans Réf. CBDOO, Batch mis de côté dans un carton`, then
  `Batch mis de côté, en attente de la Réf. CBDOO` / `carton de côté`. On `Stock`, block
  `Par Réf. CBDOO`, the batch appears as a row named `Batch N+1` (its movements carry no
  reference yet).
- Negative checks: do not scan these bags on `Scan` before the reprint. The scan code looks the
  bag's reference up and has none; the outcome was not verified from the code (see the list at the
  end).
- [ ] Pass   Notes: ____

### Step 73: Produits kanban and SEO check (role: Gauthier)
- Do: menu `Produits`.
- Expect: the kanban `K · Fiches produit` with six columns `Caractéristiques remplies`,
  `Nom validé`, `Fiche rédigée`, `Photos OK`, `En ligne`, `Terminé`, each with a count; empty
  columns show `vide`. Both cards are now in `Nom validé` (they passed through
  `Caractéristiques remplies` in part 1). Card content: `TEST CITRON 01` / `Lemon Haze · Batch N+1`
  / `GREEN VALLEY SAS · CMD-2026-001` / `Nom proposé : TEST Citron 01` / the five
  characteristics / the chip `Photo_produit_LemonHaze.jpg` / `#produits · TEST Citron 01` /
  `Statut depuis 0 jour`. The SEO check itself happens outside the CRM (nothing to click).
- Negative checks: log in as LUMECAV: no `Produits` in the menu, and typing `/produits` shows
  `Fiches produit` / `Écran pas visible pour LUMECAV.` Same for Jay.
- [ ] Pass   Notes: ____

### Step 74: Nom validé, Réf. CBDOO (role: Gauthier)
Done in part 1 for both lines. Verify, and run the negative checks.
- Do: `Produits`, click the `TEST CITRON 01` card. Page `K · Fiche produit TEST CITRON 01` with the
  status pill `Nom validé` and `Retour au kanban`.
- Expect: the read-only block lists `Réf. Fournisseur` (`Lemon Haze · Batch N+1 · GREEN VALLEY SAS
  · CMD-2026-001`), `Nom proposé` (`TEST Citron 01`, origin `nouveau nom`), `Caractéristiques`
  (`Odeur : ... · Aspect : ...`), `Photo produit ouvert` (chip `Photo_produit_LemonHaze.jpg`),
  `Thread Slack produit` (`#produits · TEST Citron 01`), `Réf. CBDOO` `TEST CITRON 01`. Below it,
  the block `Fiche rédigée` (step 84). Journal (`Objet` = `Fiche produit TEST CITRON 01`):
  `Statut fiche produit`, `Caractéristiques remplies` -> `Nom validé`, `Qui` Automatique; and
  (`Objet` = CMD-2026-001) `Réf. CBDOO écrite sur le Batch` -> `TEST CITRON 01`.
- Negative checks:
  - `Retour` right after `Nom validé` is refused: `Impossible: un message Slack est parti`.
  - In the Parcours, `[Lemon Haze] Nom validé` carries `Corriger cette étape` (Gauthier, Lukasz)
    until `Fiche rédigée` is clicked. **Do not click it on live once the labels are printed.** It
    empties the batch's Réf. CBDOO, and re-validating the same name is then refused with
    `Nouveau nom déjà utilisé comme Réf. CBDOO : refusé`, because the 20 printed bags still carry
    it (code check, see "Known differences"). Test the correction locally on a line whose labels
    are not printed yet: expected toast `Étape corrigée`, card back in
    `Caractéristiques remplies`, Gauthier's `Fiche à rédiger` task gone.
  - LUMECAV's Parcours shows `[Lemon Haze] Nom validé` only as a bar with `En attente de CBDOO`
    and no content.
- [ ] Pass   Notes: ____

### Step 75: Étiquettes réimprimées (role: LUMECAV)
Only for a line printed with `Imprimer sans nom` (step 72). Otherwise N/A.
- Do: after step 74 for that line, open its label card. Click `Imprimer` (under the bag table).
- Expect: no toast (the code shows none for this click). The line now reads `Imprimées le <D> ·
  réimprimées avec la Réf. CBDOO, étiquettes à recoller`; the bag table shows `TEST CITRON 01`
  with the **same** QR codes; `Imprimer` greyed with `Rien à réimprimer`. LUMECAV gets
  `Recoller les étiquettes TEST CITRON 01 · Batch N+1`. Journal:
  `Étiquettes réimprimées avec la Réf. CBDOO, mêmes Sachet, même QR code` /
  `TEST CITRON 01 · étiquettes à recoller`. On `Stock` the row `Batch N+1` is replaced by
  `TEST CITRON 01`.
- Negative checks: `Retour` refused with `Impossible: des étiquettes sont imprimées`.
- [ ] Pass   Notes: ____

### Step 76: Étiquettes recollées (role: LUMECAV)
Only after step 75. Otherwise N/A.
- Do: `Mon poste`, task `Recoller les étiquettes TEST CITRON 01 · Batch N+1`: clicking its title
  opens the Parcours on `[Lemon Haze] Étiquettes imprimées`; there is no "recollé" button there.
  Back in `Mon poste`, click `Fait` on the task.
- Expect: toast `Fait`, the task disappears. Journal: `Fait : Recoller les étiquettes ...`
  (`Objet` = `Mon poste de LUMECAV`) and `Étiquettes recollées` with today's date. The carton flag
  is cleared.
- [ ] Pass   Notes: ____

### Steps 77 and 78: Photos to Drive, déjà en ligne different / nouveau produit (role: LUMECAV)
No CRM action exists: the Drive process is deferred (LU-20). Placeholder check only.
- Do: open `Contrôle qualité Lemon Haze` (from `Réception de commande REC-2026-001`, `Contrôler`,
  or the Parcours step `[Lemon Haze] Contrôle qualité`).
- Expect: block `Photo` starts with the `LU-20` panel `En attente de Lukasz : Processus photos et
  Drive` (`Manque : le chemin des photos entre le CRM, Drive et WordPress. ...`). The stored chip
  `Photo_produit_LemonHaze.jpg` has `ouvrir`; the upload is locked because the line has a verdict.
  Do not mark the missing Drive transfer as a failure.
- [ ] Pass   Notes: ____

---

## Phase C: product page and pricing (steps 81 to 93)

Do these for Lemon Haze, then again for Amnesia. Local only: for Amnesia, use a link containing
`brouillon` at step 84 if you want to see the "points signalés" branch of both AI checks
(explained at step 85; live has no such branch until the checks are switched on).

### Steps 81 to 83: WordPress page, recycled name / new page / formatting (role: Gauthier)
Outside the CRM. Nothing to click, nothing to check in the CRM. WordPress is not connected.
- [ ] Pass   Notes: ____

### Step 84: Fiche rédigée, lien WordPress et ID WooCommerce (role: Gauthier)
How the link works on this build (wave 14, `docs/wave14/woo.md`): the spec has the CRM ask the
WooCommerce API for the product ID. That needs a read-only WooCommerce key Lukasz has not given
yet, so the CRM does not ask, and it no longer computes a number from the link either (it did
until wave 14, and those numbers were invented). Three link shapes are recognised: the product
page `https://cbdoo.fr/produit/<nom>/`, the short link `https://cbdoo.fr/?p=<ID>` and the
WordPress edit link `.../wp-admin/post.php?post=<ID>` (all a draft page has). Only the hosts
`cbdoo.fr` and `www.cbdoo.fr` are accepted, and a link pasted in `http://` is saved in
`https://`. The link is saved with the ID `à retrouver`; once the key exists, `Retrouver l'ID
produit WooCommerce` fills it in, and writes at once any exported sale that was waiting on that
ID (Stock > Ventes). A tab left open since before the deploy can still click `Fiche rédigée`: its
old invented number is then saved with an orange `(non vérifié)`, never as a verified ID.
- Do: `Mon poste`, task `Fiche à rédiger TEST CITRON 01`: the Parcours opens on
  `[Lemon Haze] Fiche rédigée` (yellow) with the sheet embedded. In block `Fiche rédigée`, paste
  `https://cbdoo.fr/produit/test-citron-01/` in `Lien fiche WordPress`. Check `ID produit
  WooCommerce` shows, in orange, `à retrouver plus tard : WooCommerce pas encore relié`. Click
  `Fiche rédigée`.
- Expect: status `Fiche rédigée` (kanban card moves), Gauthier's `Fiche à rédiger` task closes,
  Karol gets `Photos à mettre TEST CITRON 01`. The read-only block now has `Lien fiche WordPress`
  (the link, then `ID produit WooCommerce` and an orange `à retrouver`), `Modifier le lien`, and a
  greyed `Retrouver l'ID produit WooCommerce` (tooltip `WooCommerce pas encore relié : l'ID se
  retrouve dès que la clé de lecture existe`). The step 85 block appears at once. Journal
  (`Objet` = `Fiche produit TEST CITRON 01`): `Lien fiche WordPress et ID produit WooCommerce`,
  value `<lien> · ID produit WooCommerce à retrouver`. Parcours: `[Lemon Haze] Fiche rédigée`
  green, `Corriger cette étape` under it.
- Sheets saved before wave 14 show their old number in bold followed by an orange
  `(non vérifié)`, and the same greyed `Retrouver l'ID produit WooCommerce`: that number was
  computed from the link and is no longer used to match sales.
- Negative checks:
  - Before pasting: `ID produit WooCommerce` reads `retrouvé à partir du lien` and `Fiche rédigée`
    is greyed (tooltip `Actif seulement si le lien est collé et reconnu, et qu'un produit
    WooCommerce est derrière (ou WooCommerce pas encore relié)`).
  - Paste `https://example.com/produit/x`: orange `Lien hors de la boutique : cbdoo.fr ou
    www.cbdoo.fr`, button stays greyed. Paste `https://cbdoo.fr/boutique/`: orange `lien non
    reconnu : adresse de la fiche (.../produit/nom/) ou lien d'édition (post.php?post=ID)`.
  - `Modifier le lien`, type `https://example.com/produit/x`, `Enregistrer`: toast
    `Lien hors de la boutique : cbdoo.fr ou www.cbdoo.fr`. With a good link: Journal
    `Lien fiche WordPress corrigé`, old and new `lien · ...`, the new one ending
    `ID produit WooCommerce à retrouver`. `Retour` is allowed right after this one (no Slack).
    `Modifier le lien` disappears once the sheet is `En ligne`, except when the saved link is an
    edit link (`post.php?post=` or `?p=`): the button then reads `Remplacer le lien d'édition par
    l'adresse de la fiche`, and only a `.../produit/<nom>/` address is accepted (another edit link
    or any change of a page address after `En ligne`: toast `Lien non modifiable`).
  - Local (fixtures driver): identical, the local build has no WooCommerce either.
  - `Corriger cette étape` (Gauthier or Lukasz) before step 86: toast `Étape corrigée`, back to
    `Nom validé`, Karol's `Photos à mettre` task gone, Journal `Statut fiche produit corrigé`.
    Click `Fiche rédigée` again to continue.
  - Karol on this block: `Fiche rédigée` greyed `Réservé à : Gauthier ou Lukasz`.
- [ ] Pass   Notes: ____

### Step 85: Vérification IA de la description (role: Gauthier)
Live (wave 14, `docs/wave14/woo.md`): the check runs on the server (edge function
`verifier-fiche`, then the n8n workflow `verification-fiche`), and it is not switched on yet: the
Mistral cost waits for Lukasz's approval and the workflow is imported inactive. Nothing may show a
green `OK` that no service produced, so the block says so in orange.
- Expect (live): block `Vérification IA de la description` with orange `Non vérifié :
  vérification automatique pas encore branchée. À vérifier sur la page.` and `le <D>` (today),
  and an active `Relancer la vérification`. No task, no Slack. Journal: `Vérification IA de la
  description` = `Non vérifié : vérification automatique pas encore branchée`, `Qui`
  Automatique. The status does not change. If the deploy did not install `verifier-fiche` yet,
  the reason reads `service de vérification indisponible` instead: same colour, same button.
- Sheets checked before wave 14 showed a green `OK` that the canned driver had written without
  reading the page. They now read `Non vérifié : vérification non faite. À vérifier sur la page.`
  with `Relancer la vérification`. This is expected, not a regression.
- Local (fixtures driver, simulated clock): the canned check still answers. Normal link: green
  `OK` and `le <D>`, no task, Journal `OK`. Flagged branch (Amnesia with
  `https://cbdoo.fr/produit/test-amnesia-01-brouillon`): orange `Points signalés : orthographe :
  2 fautes, allégation santé : « apaise »`, `Relancer la vérification`, and Gauthier gets
  `Description à corriger TEST AMNESIA 01`. To clear it: `Modifier le lien` to a link without
  `brouillon`, `Enregistrer`, then `Relancer la vérification`: `OK`, and the task closes.
  **Clear it before step 89**: after `En ligne` the link can no longer be changed.
- Once switched on without the Mistral check, a health word found in the description (for
  example `apaise`) is listed as `allégation santé à relire : « apaise »` in the orange line, never
  as a point: no Slack, no task. A `Relancer` that finds no point any more closes an open
  `Description à corriger` task even when some checks stay `Non vérifié` (they are not
  Gauthier's to fix).
- Negative checks: `Relancer la vérification` is Gauthier only (Lukasz and Karol see it greyed,
  `Réservé à : Gauthier`). Live: `Relancer` records `Non vérifié` again, with no task. If the
  step was saved but its check could not be recorded, a toast says `Fiche rédigée, vérification
  non enregistrée : <raison>` and the status stays `Fiche rédigée`.
- [ ] Pass   Notes: ____

### Step 86: Photos OK (role: Karol)
The photo process is deferred (LU-20): placeholder, then a plain button.
- Do: `Mon poste`, task `Photos à mettre TEST CITRON 01` (opens `[Lemon Haze] Photos OK`). Block
  `Photos`: check the `LU-20` panel, then click `Photos OK`.
- Expect: status `Photos OK`, Karol's `Photos à mettre` closes, Karol gets
  `Prix et mise en ligne TEST CITRON 01`. The block `Prix de vente` appears (step 87). Journal:
  `Statut fiche produit`, `Fiche rédigée` -> `Photos OK`.
- Negative checks: Gauthier sees `Photos OK` greyed `Réservé à : Karol ou Lukasz`.
  `Corriger cette étape` on `[Lemon Haze] Photos OK` (Karol, Lukasz) is offered only while no price
  is proposed; it brings the sheet back to `Fiche rédigée`.
- [ ] Pass   Notes: ____

### Step 87: Karol saisit les prix (role: Karol)
Pricing logic is deferred (LU-17): the six fields start empty. Placeholder check plus hand entry.
- Do: same page, block `Prix de vente`. Check the line `Catégorie de prix Cher · Prix d'achat / g
  0,50 €/g` and the `LU-17` panel `En attente de Lukasz : Logique de prix`. Type the six prices
  under `1 g`, `4 g`, `10 g`, `20 g`, `50 g`, `100 g`: **10**, **36**, **80**, **150**, **350**,
  **650**. Under each, the price per gram appears: `10,00 €/g`, `9,00 €/g`, `8,00 €/g`,
  `7,50 €/g`, `7,00 €/g`, `6,50 €/g`. Click `Valider les prix`.
- Expect: the fields stay editable, and an orange `en attente` appears under the table. Lukasz gets
  `Prix à valider TEST CITRON 01`. Karol's `Prix et mise en ligne` task stays open (it closes at
  step 89). Journal: `Prix de vente proposés`, value `1 g 10.00 €, 4 g 36.00 €, ...`. Parcours:
  `[Lemon Haze] Prix proposés` green with `1 g 10 € · 4 g 36 € · ...`, `[Lemon Haze] Prix validés`
  yellow.
- Negative checks:
  - With one field empty, `Valider les prix` is greyed (`Actif si chaque variation a un prix`).
  - Lukasz on this block before the proposal: greyed `Réservé à : Karol`.
  - Once proposed, `Corriger cette étape` (Karol, Lukasz) appears in the block and under the
    Parcours step: prices back to editable, Lukasz's `Prix à valider` closes, Journal
    `Prix proposés corrigé` (`en attente` -> `à saisir de nouveau`). Re-propose to continue.
- [ ] Pass   Notes: ____

### Step 88: Lukasz valide les prix (role: Lukasz)
- Do: `Mon poste`, `Prix à valider TEST CITRON 01` (opens `[Lemon Haze] Prix validés`). Change
  `100 g` from 650 to **640** (shows `6,40 €/g`). Click `Valider les prix`.
- Expect: the table becomes read-only with the six amounts, green `validés` under it. Lukasz's task
  closes, Karol gets `Prix validés, mise en ligne TEST CITRON 01`. Journal: one row
  `Prix de vente 100 g modifié par Lukasz`, `650.00 €` -> `640.00 €`, then
  `Prix de vente validés`. Parcours: `[Lemon Haze] Prix validés` green, `[Lemon Haze] En ligne`
  yellow.
- Negative checks:
  - Karol sees `Valider les prix` greyed `Réservé à : Lukasz`.
  - `Corriger la validation des prix` (block, Lukasz only) and `Corriger cette étape` (Parcours,
    Lukasz only) do the same thing: back to `en attente`, Karol's task closes, Lukasz gets
    `Prix à valider ...` again, Journal `Validation des prix corrigée` (`validés` -> `en attente`).
    Both disappear once the sheet is `En ligne`. Re-validate to continue.
- [ ] Pass   Notes: ____

### Step 89: En ligne (role: Karol)
WordPress is not connected: this only changes the status in the CRM. Nothing is published, and the
CRM cannot check what prices are on the site.
- Do: `Mon poste`, `Prix validés, mise en ligne TEST CITRON 01`. Block `Mise en ligne`, click
  `En ligne`.
- Expect: status `En ligne` (kanban card moves), Karol's `Prix et mise en ligne` and
  `Prix validés, mise en ligne` both close, Karol gets `Carrousel TEST CITRON 01`. Journal:
  `Statut fiche produit`, `Photos OK` -> `En ligne`. `Modifier le lien` is gone. Parcours:
  `[Lemon Haze] En ligne` green, `[Lemon Haze] Terminé` yellow.
- Negative checks: before step 88, `En ligne` is greyed `Actif seulement si les prix sont validés`.
  `Retour` refused (`Impossible: un message Slack est parti`). Gauthier sees the button greyed
  (`Réservé à : Karol ou Lukasz`).
- **Order closure (spec, step 80):** per spec, once the last new product is `En ligne` and nothing
  else is pending, CMD-2026-001 becomes `Clôturée` at this click. **Code check: this build does
  not re-check closure when a sheet goes `En ligne`** (see step 80). Note the order status after
  Amnesia's `En ligne` click.
- [ ] Pass   Notes: ____

### Step 90: Carrousel accueil (role: Karol)
Outside the CRM (WordPress homepage). The CRM only carries Karol's task `Carrousel TEST CITRON 01`.
- Do: nothing in the CRM. Leave the task open: step 91 closes it.
- [ ] Pass   Notes: ____

### Steps 91 and 92: Terminé, then the second AI check (role: Karol)
The second check follows step 85: live, it is not switched on and says `Non vérifié` in orange.
- Do: `Mon poste`, `Carrousel TEST CITRON 01` (opens `[Lemon Haze] Terminé`). Block `Terminé`,
  click `Terminé`.
- Expect (live): status `Terminé`, the page is read-only, Karol's `Carrousel` task closes. Block
  `Second contrôle IA de la fiche` with orange `Non vérifié : vérification automatique pas encore
  branchée. À vérifier sur la page.` `le <D>`, and an active `Relancer le contrôle` (Karol). No
  `Fiche à corriger` task. Journal: `Statut fiche produit`, `En ligne` -> `Terminé`;
  `Second contrôle IA de la fiche` = `Non vérifié : vérification automatique pas encore
  branchée`. Check the seven points of spec card 92 by hand on the page. The card stays in
  column `Terminé` for 30 days, then disappears from the kanban.
- Once the check is switched on, a green `OK` needs every point checked. Until Lukasz answers
  LU-20 (photos from Drive) and says how to recognise the homepage carousel, those two points
  are listed as `Non vérifié : ...` in orange even when everything else passes. Such a report
  sends no Slack, and a `Relancer le contrôle` with no point left closes an open `Fiche à
  corriger` task. A step 91 saved while its check could not be recorded shows the toast
  `Terminé, vérification non enregistrée : <raison>`.
- Local (fixtures driver): green `OK` for a normal link; for a link containing `brouillon`,
  `Points signalés : prix 10 g différent des prix validés, produit absent du carrousel`, button
  `Relancer le contrôle` (Karol only), Karol gets `Fiche à corriger TEST ...`.
- Negative checks: Gauthier sees `Terminé` greyed `Réservé à : Karol ou Lukasz`.
- [ ] Pass   Notes: ____

### Step 93: Statut depuis, relances (role: Gauthier, Karol)
- Expect now: every kanban card shows `Statut depuis 0 jour` in the normal colour.
- **Live: wait** until the next day. Expect `Statut depuis 1 jour` in orange on any card whose
  status did not change (not on `Terminé` cards).
- Per spec, a reminder also goes to the owner of the status (Gauthier for
  `Caractéristiques remplies` / `Nom validé`, Karol for `Fiche rédigée` / `Photos OK` /
  `En ligne`) the day after, then every 2 days. **Code check: no job creates these reminder
  tasks** (the task type exists and is closed by steps 84 to 91, but nothing opens it). Expect no
  reminder task; record it as a spec gap, not a test error.
- Local: press `Jour suivant (dev)` on `Stock` > `Plan du box` once, then reload `Produits`.
- [ ] Pass   Notes: ____

Now repeat steps 84 to 92 for **Amnesia** (`TEST AMNESIA 01`).

---

## Phase B, end: samples and closure (steps 79 and 80)

### Step 79: Échantillons évalués par LUMECAV (role: LUMECAV)
Applies to each parcel that recorded samples with a photo: REC-2026-001 if step 37 was `oui`,
REC-2026-002 if the step 32 detour was run. If neither, mark N/A.
- Do: `Mon poste`, task `Évaluer les échantillons · REC-2026-001` (supplier `GREEN VALLEY SAS`
  shown large). It opens the Parcours on `Échantillons évalués REC-2026-001` (for REC-2026-002, the
  parcel's own Parcours, last step `Échantillons évalués`). Block `Évaluation des échantillons`:
  `Un questionnaire par échantillon reçu (2). Type, taille, note et menu sont obligatoires.` and a
  table `#`, `Nom donné par le fournisseur`, `Fleur ou Résine`, `Taille des buds`,
  `Aspect des buds (ou résine)`, `Odeur des buds (ou résine)`, `Goût`, `Note /10`,
  `Rajouter au menu ?`, `Commentaire`. Row 1: `TEST Sample A`, `Fleur`, `Grande`, `dense`,
  `fruitée`, `sucré`, 7, `Oui`. Row 2: `TEST Sample B`, `Résine`, `Small bud`, `friable`, `terreuse`,
  `poivré`, 4, `Non`. Click `Enregistrer l'évaluation`.
- Expect: toast `Évaluation enregistrée, Lukasz est prévenu`. The table becomes read-only with the
  line `Évalués le <D> par LUMECAV · Lukasz prévenu` (the date prints as `2026-09-26`, not
  `26/09/2026`). LUMECAV's task closes. Lukasz gets `Échantillons : décider · REC-2026-001`
  (supplier shown large). Journal (`Objet` = `Commande CMD-2026-001`, or `Réception REC-2026-002`):
  `Échantillons évalués (REC-2026-001)`, value
  `1. TEST Sample A · Fleur · Grande · 7/10 · menu Oui ; 2. TEST Sample B · Résine · Small bud · 4/10 · menu Non`.
- Then Lukasz: `Mon poste`, `Fait` on `Échantillons : décider ...`: toast `Fait`.
- Negative checks:
  - With a mandatory cell empty, `Enregistrer l'évaluation` is greyed
    (`Type, taille, note et menu pour chaque échantillon.`).
  - Karol and Lukasz see the button greyed `Réservé à : LUMECAV`.
  - `Retour` after saving is refused (`Impossible: un message Slack est parti`) and there is no
    `Corriger cette étape` on this step (a documented spec gap).
- [ ] Pass   Notes: ____

### Step 80: Commande Clôturée (role: automatic, check as Lukasz)
Per spec the order closes by itself when: every line is `Prêt à produire`, `Retour fournisseur` or
`Pas reçu`; no batch lacks its Réf. CBDOO; every new product that is `Prêt à produire` has its
sheet at `En ligne` or `Terminé`; every parcel with samples has its evaluation.

**Code check, read before testing.** The closure check (`verifier_cloture`) runs only after these
clicks: `Valider le contrôle qualité`, proposing a name at step 61, a litige ruling,
`Enregistrer l'évaluation` (step 79) and `Pas reçu`. It does **not** run after `En ligne` (step 89)
or `Nom validé` (step 74); the mockup runs it at both. Consequences:
- If step 79 was the last condition to be met (you did 79 after both `En ligne` clicks), the order
  closes at the `Enregistrer l'évaluation` click. This passes.
- On the part 1 main path (step 37 `non`, no samples on REC-2026-001), the last condition is
  Amnesia's `En ligne`, and nothing re-checks: the order stays `Réception en cours`. Record this
  as a **Fail** (defect, not a test error). No UI action can close it afterwards.
- Do: `Commandes` kanban, then the Parcours of CMD-2026-001, then `Journal` with `Objet` =
  `CMD-2026-001`.
- Expect (when it closes): card in column `Clôturée`; status pill `Clôturée`; Parcours step
  `Clôturée` green with `Qui` Automatique, block `Statut commande` `Clôturée` and
  `Clôturée le <D>`. Journal: `Statut commande`, `Réception en cours` -> `Clôturée`, `Qui`
  Automatique. No Slack, no task. LUMECAV: the order no longer appears in `Colis`, block
  `Commandes`. If no invoice was uploaded in part 1, the header also shows the pill
  `facture manquante`.
- Negative checks: right after the click that closed the order, that person's `Retour` is refused
  with `Impossible: la commande est clôturée automatiquement`. A closed order stays readable in
  `Commandes`.
- [ ] Pass   Notes: ____

---

## Phase D: local warehouse and rented box (steps 94 to 99)

All on `TEST CITRON 01` (batch N+1, category `Cher`, 20 bags of 250 g, all `Au box` since
printing). The plan below keeps **one** bag local so that phase E can reach the "à ramener" state.

### Step 96: Sachets créés Au box (role: Karol)
Automatic at label printing (part 1, step 69). Checked first because the split proposal reads it.
- Do: menu `Mouvements`, filters `Réf. CBDOO : toutes` -> `TEST CITRON 01`, `Type : tous` ->
  `entrée box`.
- Expect: 20 rows, `Date` D (the printing day), `Batch / Sachet` `<S1>` ... `<S20>`, `Type`
  `entrée box`, `Grammes` `+250`, `Qui` Automatique. No `sortie` yet: nothing was deducted.
- [ ] Pass   Notes: ____

### Step 94: Répartition proposée local / box, emplacement local (role: LUMECAV)
- Do (emplacement): `Stock`, tab `Stock`, block `Par Réf. CBDOO`, row `TEST CITRON 01`, column
  `Emplacement local`: type `TEST-A05` in the field (placeholder `A-05`), click `Enregistrer`.
- Expect: the column shows `TEST-A05`. No toast. Journal (`Objet` = `Stock TEST CITRON 01`):
  `Emplacement au local`, (empty) -> `TEST-A05`.
- Do (split): block `Batchs`, click the row `N+1` / `TEST CITRON 01` / `20 sachet(s)` /
  `à ranger`. Page `L · Batch N+1` with `Étiquettes` and `Retour au stock`.
- Expect: `Réf. CBDOO` `TEST CITRON 01`, `Fournisseur` `GREEN VALLEY SAS · CMD-2026-001`,
  `Catégorie de prix` `Cher`, `Grammage sachet` `250 g · 20 sachets`. Block
  `Répartition local / box`: `À garder au local` **2** `sachet(s) (maximum 500 g)`, `Pour le box`
  **18**, `Emplacement au local` `TEST-A05`. Buttons `Scanner`, `Modifier la répartition`. Block
  `Sachets`: `Local 0 g · box 5000 g`, 20 rows `Au box`.
- Do: `Modifier la répartition`, type **1**, `Valider`.
- Expect: `À garder au local` 1, `Pour le box` 19, and a line `Modifiée` `par LUMECAV le <D>`.
  Journal (`Objet` = CMD-2026-001 · ligne Lemon Haze): `Répartition local / box modifiée`,
  `2 au local` -> `1 au local, 19 au box`.
- Negative checks:
  - Karol and Lukasz see `Enregistrer` (emplacement) greyed `Réservé à : LUMECAV`; Lukasz can
    `Modifier la répartition` (LUMECAV or Lukasz), Karol cannot (`Réservé à : LUMECAV ou Lukasz`).
  - Type 25 in the split and `Valider`: the server refuses (`La répartition locale doit être entre
    0 et 20 sachets`) but **the screen shows no message** and the value simply does not change
    (errors on this screen are not surfaced). Same for an empty emplacement.
  - `Retour` right after the split is allowed and restores `2 / 18`; redo `1` if you try it.
  - Gauthier and Jay: `/stock` shows `Écran pas visible pour Gauthier.` / `... pour Jay.`
- [ ] Pass   Notes: ____

### Step 95: Scan au local (role: LUMECAV)
The "camera" is a list of bags plus a `Scanner` button (the mockup does the same).
- Do: on `L · Batch N+1`, click `Scanner` (opens `Scan`, tab `Au local`, with `Batch N+1` under
  `Scanner QR`). In the list `choisir un sachet...`, pick
  bag `<S1>` (TEST CITRON 01, 1/20, Au box), click `Scanner`.
- Expect: block with `Sachet` `<S1> · 1/20`, `Réf. CBDOO` `TEST CITRON 01`, `Batch` `N+1`,
  `Résultat` green `passé En stock local`, `Emplacement` `TEST-A05`, a line
  `TEST CITRON 01` `local 1 · box 19`, then the `LU-06` placeholder
  (`En attente de Lukasz : Cartographie du box`). Mouvements: `sortie box` `-250` and
  `entrée local` `+250`, `Qui` LUMECAV. Journal (`Objet` = `Sachet <S1>`):
  `Scan au local : Au box vers En stock local`, `Au box` -> `En stock local · TEST-A05`.
- Negative checks:
  - Scan `<S1>` again: orange `déjà au local`, nothing written.
  - The over-maximum warning (`Avertissement` `plus de sachets au local que le maximum (500 g)`) is
    tested at step 112, not here (keep one bag local).
  - Karol, Lukasz: no `Scan` menu; `/scan` shows `Écran pas visible pour Karol.`
  - `Retour` right after a local scan is allowed. **Code check:** its undo patch restores the bag
    to `Au box` but does not remove the two movements, so `Local` / `Box` grams on `Stock` would
    stay moved. Only try it if you are ready to record that; then rescan the bag.
- [ ] Pass   Notes: ____

### Steps 97 and 98: Plan du box, dépôt au box (role: LUMECAV)
The box map is deferred (LU-06): the sheet is unsorted and has no slots. Placeholder check.
- Do: `Stock`, tab `Plan du box`.
- Expect: the `LU-06` panel at the top; `À déposer` table (`Sachet`, `Réf. CBDOO`, `Poids`,
  `Emplacement au box`) listing the 19 `TEST CITRON 01` bags and the 40 `TEST AMNESIA 01` bags
  (plus any other batch printed since go-live, for example the part 1 second order),
  each row with its own `LU-06` panel in `Emplacement au box`; `À ramener` `Rien à ramener.`; the
  button `Imprimer le plan du box`; **no** `Jour suivant (dev)` button (real clock).
- Do: click `Imprimer le plan du box`.
- Expect: no print dialog opens (the app records the plan, it does not print). The line
  `Dernier plan imprimé le <D>` appears and `À déposer` becomes `Rien à déposer.` Journal
  (`Objet` = `Stock`): `Plan du box imprimé`, value `59 sachet(s) à déposer, 0 référence(s) à
  ramener` (more if other batches were listed).
- Step 98 (dropping bags at the box): physical only; each bag's box slot is the `LU-06`
  placeholder. Do not mark failed.
- Negative checks: with nothing to drop or bring back, `Imprimer le plan du box` is greyed
  (`Actif s'il y a au moins un sachet à déposer ou à ramener`). `Retour` is refused
  (`Impossible: la feuille du box est imprimée`).
- [ ] Pass   Notes: ____

### Step 99: Stock à jour (role: Karol)
- Do: `Stock`, tab `Stock`.
- Expect: block `Par Réf. CBDOO`, columns `Réf. CBDOO`, `Total (g)`, `Local (g)`, `Box (g)`,
  `Sachets`, `Emplacement local`, `Dernier Batch`, `Catégorie`, `Small bud (g)`,
  `Rupture estimée`, `Théorique (g)`. Row `TEST CITRON 01`: `5000`, `250`, `4750`,
  `local 1 · box 19 · vides 0`, `TEST-A05`, `N+1`, `Cher`, empty, `pas de vitesse`, `5000`. Row
  `TEST AMNESIA 01`: `10000`, `0`, `10000`, `local 0 · box 40 · vides 0`. Block `Batchs`: `N+1`
  now `rangé`, `N` still `à ranger`. Click `TEST CITRON 01`: page `L · TEST CITRON 01` with
  `Stock` `5000 g · local 250 g · box 4750 g`, `Vendables` `5000 g`, `Stock théorique` `5000 g`,
  `Emplacement local` `TEST-A05`, the 20 bags and their movements.
- [ ] Pass   Notes: ____

---

## Phase E: sales, movements, stockouts (steps 100 to 116)

Sales enter the stock at the morning order export, never at payment (stock spec v10). Wave 14
built that path (`docs/wave14/woo.md`): the n8n workflow `ventes-export` reads the WooCommerce
orders marked exported and writes their `Vente` lines through `vente_export_lot`. It is
installed **switched off** (mode `arret`) until Lukasz gives the read-only WooCommerce key, says
how an exported order is marked and how grams are written on a variation, and J0 has run. So on
live no sale reaches the stock yet: on `Stock`, tab `Ventes`, check the `LU-13` panel
(`Manque : la clé WooCommerce en lecture seule, ...`) and that no `Simulation` button appears on
`Stock` or `Mouvements` (the server refuses them on the real clock: `Simulation désactivée en
production`).

**Out of date below:** the walk-throughs of steps 100 and 103 describe the v58 simulation
buttons (`Vente site (WooCommerce)`, `Annulée sur le site`) that wave 13 replaced by the v10
ledger. They need rewriting against the v10 `Stock` screens; until then walk the local stack by
the v10 labels on screen and note any difference.

### Step 100: Vente enregistrée (role: Karol)
- Do: `Stock`, tab `Ventes`. First select `TEST CITRON 01`, second `10 g`, third `big bud`, click
  `Simulation` `Vente site (WooCommerce)`.
- Expect: a row `<D>` / `310nn` (31000 plus the number of sales already listed, plus 1) / `TEST CITRON 01` / `10 g` / `enregistrée` / button
  `Simulation` `Annulée sur le site`. On tab `Stock`, `Total (g)` is still `5000` (a sale is not a
  movement). On `L · TEST CITRON 01`, `Vendables` `4990 g`. Journal (`Objet` =
  `Stock TEST CITRON 01`): `Vente site enregistrée`, `10 g · commande 310nn`, `Qui` Automatique.
- Do: click `Annulée sur le site` on that row.
- Expect: `État` `annulée`, the button disappears, `Vendables` back to `5000 g`. Journal
  `Vente annulée (site)`.
- Negative checks: `Retour` after either click is refused (`Impossible: une vente du site est
  enregistrée`, `Impossible: une annulation du site est enregistrée`). The spec's orange
  `produit non relié` state for an unknown WooCommerce ID does not exist: sales are entered by
  Réf. CBDOO.
- [ ] Pass   Notes: ____

### Step 101: Stock théorique et stock physique (role: Karol)
- Do: `Stock`, click `TEST CITRON 01`.
- Expect: both numbers side by side: `Vendables` (the physical, sellable figure: bags not closed by
  an `Oui`, minus sales since the last `Oui`) and `Stock théorique` (label printing, minus samples,
  losses and replacements, plus customer returns). In the table, `Théorique (g)` shows
  ` écart <n>` only when it differs from `Total (g)`. Tab `Small bud`, block `Fins de sachet`
  starts with the `LU-19` placeholder (`Seuils écart de démarque`): the gap is logged, never
  alerted. Do not mark the missing alert as failed.
- [ ] Pass   Notes: ____

### Step 103: Échantillons, CRM SAV (role: Jay)
The CRM SAV itself is outside the CRM; its webhook is simulated on `Mouvements`.
- Do: log in as Jay. Menu: `Mouvements`, `Mon poste` only. `Mouvements`, block `CRM SAV`: check the
  `LU-18` panel (`Flux de remplacement produit`). Select `sortie échantillon`, `TEST CITRON 01`,
  type 5 in `g`, `TEST-C1` in `réf. client`, click `Simulation` `Saisie CRM SAV (webhook)`.
- Expect: toast `Mouvement CRM SAV enregistré`. New row: `TEST CITRON 01`, type
  `sortie échantillon`, `-5`, `Qui` Jay followed by `CRM SAV`, `Commentaire` `client TEST-C1`.
  Stock row: `Total` 4995, `Local` 245, `Théorique` 4995. Journal (as Lukasz):
  `Mouvement CRM SAV : sortie échantillon`, `5 g · client TEST-C1`.
- Negative checks (Jay's permissions on screen N):
  - `Ajouter un mouvement` is visible but greyed `Réservé à : Karol ou Lukasz`.
  - `/stock`, `/scan`, `/produits` show `Écran pas visible pour Jay.`
  - `Retour` after the SAV entry is refused
    (`Impossible: un mouvement de stock est écrit, ajoutez un mouvement compensatoire`).
  - With the grams left empty the button does nothing (no message).
  - The type list also offers `remplacement`, although `LU-18` says no screen can create one:
    record it, do not use it.
- [ ] Pass   Notes: ____

### Step 104: Autres mouvements (role: Karol, then Jay)
- Do (Karol): `Mouvements`, `Ajouter un mouvement`. Block `Nouveau mouvement`: `Type` `perte`,
  `Réf. CBDOO` `TEST CITRON 01`, `Grammes` 5, `Commentaire (obligatoire)` `TEST perte`, `Ajouter`.
- Expect: toast `Mouvement ajouté`; row `perte` `-5`, `Qui` Karol, `TEST perte`. Stock: `Total`
  4990, `Local` 240, `Théorique` 4990. Journal `Mouvement ajouté : perte`, `5 g · TEST perte`.
- Do (Jay, optional): `CRM SAV`, `reconditionnement small bud / trim`, `TEST CITRON 01`, no
  grams, `Saisie CRM SAV (webhook)`.
- Expect: a `0` g movement and the pill `promo` on the `TEST CITRON 01` row of `Stock`.
- Negative checks: `Ajouter` with the comment empty shows the inline note
  `Type, Réf. CBDOO, grammes et commentaire obligatoires.` Filters `Type : tous` / date range
  narrow the table. `Retour` refused as at step 103.
- [ ] Pass   Notes: ____

### Step 109: Composition des Box produit (role: Karol)
- Do: `Stock`, tab `Box produit` (or `/box-produits`). `Ajouter un Box produit`. Block
  `Nouveau Box produit`: `ID produit WooCommerce` `TEST-9001`, `Nom` `TEST Box E2E`, `Ajouter`.
  The composition editor opens: `Ajouter une Réf. CBDOO`, pick `TEST CITRON 01`, set `Grammes`
  to **4600**, `Valider`.
- Expect: block `TEST Box E2E` `ID TEST-9001`, table `Réf. CBDOO` / `Grammes` / `Stock total (g)`
  with `TEST CITRON 01` / `4600 g` / `4990`, and `Composition du <D> par Karol`. Button
  `Modifier la composition`.
- Negative checks: `Ajouter` with a field empty: toast `ID produit WooCommerce et nom
  obligatoires`. `Valider` with no line: toast `Au moins une Réf. CBDOO avec des grammes`. Lukasz
  sees `Ajouter un Box produit` greyed `Réservé à : Karol` but can `Modifier la composition`.
  LUMECAV sees the tab read-only.
- [ ] Pass   Notes: ____

### Step 113: Fin de variété proche, alerte 10 % (role: Karol, check Lukasz)
Two triggers exist: sellable grams at or under 10 % of the last lot, or 2 bags or fewer left.
The 10 % one is reached here with one bundle sale (vendables 5000 - 4600 = 400 g, under 500 g).
- Do: `Stock`, tab `Ventes`, first select `TEST Box E2E (Box produit)`, click
  `Vente site (WooCommerce)`.
- Expect: row `TEST CITRON 01 (Box produit)` / `4600 g` / `enregistrée`. `Vendables` 400 g.
  Karol **and** Lukasz get `Réassort à prévoir TEST CITRON 01` (clicking it opens the `Stock` list,
  not the reference). Journal (`Objet` = `Stock TEST CITRON 01`):
  `Vente site enregistrée (Box produit)`, then `Alerte 10 % du lot`,
  `400 g vendables sur 5000 g achetés`, `Qui` Automatique.
- Negative checks: the `Derniers sachets` banner does **not** appear (the code shows it only for the
  2-bag trigger). A second 10 % alert cannot fire until a bag of this reference is scanned local.
- 2-bag trigger (optional, long): empty bags at step 102 until 2 non-empty bags remain, answering
  `Oui` on the last one. Expect the banner `Derniers sachets : TEST CITRON 01 : 2 sachet(s)
  restant(s)` on `Stock` and `Scan`, and the same two tasks.
- [ ] Pass   Notes: ____

### Step 110: Alerte Box produit (role: Karol, Lukasz)
- Expect now (live, no wait): nothing yet on `Box produit` (the reference is neither at risk nor
  out of stock after one sale).
- After step 114 below: the `TEST Box E2E` block turns dark orange with `TEST CITRON 01 en rupture`
  and its line orange.
- **Live: wait** for the next 04:00 UTC run after step 114: Karol and Lukasz each get
  `Box produit touché TEST Box E2E` (opens `Box produit`). No automatic fix is expected.
- Local: `Jour suivant (dev)` once.
- [ ] Pass   Notes: ____

### Step 114: Rupture de la variété (role: Karol)
- Do: sell `TEST Box E2E (Box produit)` a second time.
- Expect: `Vendables` 0 g. Karol gets `Couper TEST CITRON 01 sur le site`. Journal
  `Rupture de la variété`, value `grammes vendables à 0`. Tab `Stock`: the row turns orange with
  the badge `rupture depuis le <D>`. `L · TEST CITRON 01`: line `Rupture` `depuis le <D>` and the
  button `Fait, coupée du site`.
- Negative checks: a third sale does not create a second `Couper` task.
- [ ] Pass   Notes: ____

### Step 106: Rupture estimée (role: Karol)
Computed live: grams sold over 30 days / 30 = speed; total stock / speed = days; at risk at 14 days
or fewer. Total stock is still 4990 g (sales do not move stock).
- Expect after two bundle sales: `Rupture estimée` = today + 16 days `(16 j, 306.7 g/j)`, not
  orange.
- Do: sell `TEST Box E2E (Box produit)` a third time.
- Expect: `(10 j, 460 g/j)`, the date in orange, and the note at the top of tab `Stock`:
  `À risque : TEST CITRON 01 (rupture estimée <D+10>)`. With no sale in 30 days a reference
  shows `pas de vitesse` (see `TEST AMNESIA 01`).
- [ ] Pass   Notes: ____

### Step 107: À ramener du box (role: Lukasz)
Rule: at risk, local stock at one full bag or less (250 g in `Cher`), something at the box.
`TEST CITRON 01` now has local 240 g, box 4750 g.
- Expect now (live list): `Stock`, tab `À ramener / à recommander`, block `À ramener du box`:
  `TEST CITRON 01` / `240` (orange) / `4750` / `<D+10>` / `19` / `LU-06` panel in `Emplacement`.
  The row on tab `Stock` gets the badge `à ramener du box`. `Scan`, tab `Au local`: block
  `À ramener` `TEST CITRON 01 : 19 sachet(s) au box, ramenés 1`. The block below the lists holds the
  `LU-13` panel (`Automatisation de export des commandes`): placeholder, do not fail.
- **Live: wait** for the next **Monday or Thursday** 04:00 UTC run: Lukasz gets `À ramener du box`
  (opens `Stock`). Other days the job does nothing. The spec's "twice a week" days are marked "à
  définir" in the spec itself.
- Local: `Jour suivant (dev)` until the demo date is a Monday or Thursday.
- [ ] Pass   Notes: ____

### Step 111: Plan du box before a visit (role: LUMECAV)
- Do: `Stock`, tab `Plan du box`.
- Expect: `Dernier plan imprimé le <D>`, `À déposer` `Rien à déposer.`, `À ramener`
  `TEST CITRON 01` / `19` / `LU-06` panel. `Imprimer le plan du box` is active (something to bring
  back). Click it.
- Expect: Journal `Plan du box imprimé`, `0 sachet(s) à déposer, 1 référence(s) à ramener`. The
  sheet is not sorted by slot (LU-06): placeholder, do not fail.
- [ ] Pass   Notes: ____

### Step 115: Karol coupe la variété sur le site (role: Karol)
- Do: `Mon poste`, `Couper TEST CITRON 01 sur le site` (lands on the `Stock` list), click
  `TEST CITRON 01`, then `Fait, coupée du site`. (Equivalent: `Fait` on the task in `Mon poste`.)
- Expect: the `Couper` task closes. Journal `Variété coupée du site`, `le <D> par Karol`. The
  reference page now shows `Fait, remise en ligne`.
- Negative checks:
  - Lukasz sees `Fait, coupée du site` greyed `Réservé à : Karol`.
  - **Code check:** after the cut, the reference is no longer shown as in rupture (no badge, no
    orange row, no `Rupture` line), while the spec keeps it flagged until step 116. Record what you
    see.
- [ ] Pass   Notes: ____

### Step 112: Scan retour du box (role: LUMECAV)
The same `Au local` scan as step 95, used for bags coming back from the box.
- Do: `Scan`, tab `Au local` (no batch filter). Scan `<S2>`.
- Expect: `passé En stock local`. Because the reference was cut from the site, Karol gets
  `Remettre TEST CITRON 01 en ligne` (step 116) at this first scan. Journal also shows
  `Bandeau derniers sachets retiré` / `nouveau lot` (the 10 % flag of step 113 is cleared by any
  local scan, not only a new lot).
- Do: scan `<S3>`, then the remaining bags `<S4>` to `<S20>`.
- Expect: from the third local bag (750 g local), the `Avertissement` line
  `plus de sachets au local que le maximum (500 g)` (a warning, the scan still happens). After the
  last one, `Stock` shows `local 20 · box 0 · vides 0`, `Local` 4990, `Box` 0; the `À ramener`
  lists are empty (`Rien à ramener.`).
- [ ] Pass   Notes: ____

### Step 108: À recommander (role: Lukasz)
Rule: at risk and nothing left at the box.
- Expect now (live list): tab `À ramener / à recommander`, block `À recommander`:
  `TEST CITRON 01` / `4990` / `<date>` in orange / `GREEN VALLEY SAS · Lemon Haze · 0,50 €/g ·
  Batch N+1` / button `Nouvelle commande chez ce fournisseur`. Badge `à recommander` on the stock
  row.
- Do: click `Nouvelle commande chez ce fournisseur`.
- Expect per spec: the ordering Parcours opens at the quote step with this supplier. **Code:** it
  opens a blank `Nouvelle commande` (`/parcours/nouvelle`), supplier not pre-filled. Click
  `Annuler`; do not create an order.
- **Live: wait** for the next 04:00 UTC run: Lukasz gets `À recommander TEST CITRON 01`. First
  close Lukasz's open `Réassort à prévoir TEST CITRON 01` with `Fait`: both tasks share one task
  type and reference, so the open one blocks the new one (one open task per person, type and
  reference).
- Negative checks: Karol sees `Nouvelle commande chez ce fournisseur` greyed `Réservé à : Lukasz`.
- [ ] Pass   Notes: ____

### Step 116: Retour en stock (role: Karol)
- Do: `Mon poste`, `Remettre TEST CITRON 01 en ligne` (lands on `Stock`), click `TEST CITRON 01`,
  `Fait, remise en ligne` (or `Fait` in `Mon poste`).
- Expect: the task closes, Journal `Variété remise en ligne`, `le <D> par Karol`; the reference
  loses its rupture and cut marks.
- Spec difference: the spec fires this only when a **new lot** is scanned local; the code fires it
  at any local scan of a cut reference, including a bag back from the box (as at step 112).
- Negative checks: do not simulate more sales of `TEST CITRON 01` after this: `Vendables` is
  still 0 (the bundle sales exceed the bags), so the next sale re-opens a rupture.
- [ ] Pass   Notes: ____

### Steps 102 and 105: Sachet vide, Oui / Non, small bud et trim (role: LUMECAV, then Lukasz)
Run last: after an `Oui`, the database ignores sales dated the same day as that `Oui` when it
checks steps 113 and 114 (see "Known differences"), which would hide the alerts above.
- Do: `Scan`, tab `Sachet vide`. Pick bag `<S1>` (TEST CITRON 01, 1/20, En stock local),
  `Scanner`.
- Expect: block `Définir la small et la trim ?` with `TEST CITRON 01 · 1 sachet(s) vidé(s) depuis
  le dernier Oui`, buttons `Oui` and `Non`. `Scanner` is greyed
  (`Réponds à la question du sachet précédent`) until you answer. Journal `Scan sachet vide`,
  `En stock local` -> `Vide`.
- Do: click `Non`.
- Expect: the result block, `Résultat` `passé en Vide`, `Restants` `local 4990 g · box 0 g`, and
  `Corriger la réponse Oui / Non`. Journal `Fin de sachet : Non`,
  `le fond passe dans le sachet suivant`. No movement.
- Do: `Corriger la réponse Oui / Non`.
- Expect: toast `Réponse annulée, réponds de nouveau`, the question again. Journal
  `Fin de sachet corrigée`, `Non` -> `question posée de nouveau`.
- Do: `Oui`: the `LU-19` panel, fields `Small bud (g)` and `Trim (g)`. Type 30 and 10, `Valider`.
- Expect:
  - Mouvements: `sortie vide` `-210` on `local`, comment `fin de groupe, 1 sachet(s), Oui`. Stock:
    `Total` 4780, `Local` 4780, `local 19 · box 0 · vides 1`, `Théorique (g)` 4990 with
    ` écart -210`.
  - Tab `Small bud`, block `Fonds de sachet par variété`: `TEST CITRON 01`, `Sachet small bud`
    `QR-TEST CITRON 01-SM`, `Small bud (g)` 30, `Vendus (option)` 0,
    `Stock option small bud (g)` 30, `Sachet trim` `QR-TEST CITRON 01-TR`, `Trim (g)` 10,
    `Option small bud sur la fiche` orange `demandée à Lukasz`.
  - Block `Fins de sachet`: row `<D>` / `<S1>` / `TEST CITRON 01` / **Oui** / 30 / 10 /
    `Attendu (g)` 0 / `Écart (g)` -40 / LUMECAV. (Attendu is 0 because the 13 800 g of bundle
    sales count as sold since the last `Oui`; on a normal reference it would be 250.)
  - Journal: `Sachet small bud créé pour TEST CITRON 01`, `Sachet trim créé pour ...`,
    `Fin de sachet : Oui`, `small 30 g, trim 10 g, attendu 0 g, écart -40 g`.
  - Lukasz gets `Créer l'option small bud sur TEST CITRON 01`.
- Do (Lukasz, step 105): open `TEST CITRON 01` on `Stock`, click `Option créée sur la fiche`.
- Expect: the task closes, the column shows green `créée`, Journal
  `Option small bud créée sur la fiche produit`.
- Do (Karol, optional): tab `Ventes`, `TEST CITRON 01`, `4 g`, `option small bud`,
  `Vente site (WooCommerce)`. An option sale only lowers the small bud bag and does not run the
  rupture check, so it does not re-open the rupture closed at step 116.
- Expect per spec: `Small bud (g)` 26, `Vendus (option)` 4, `Stock option small bud (g)` 26.
  **Code check:** the database already takes the 4 g off the small bud bag and the screen subtracts
  the option sales again, so `Stock option small bud (g)` probably shows 22. Record the value.
- Negative checks:
  - `Retour` after `Oui` or `Non` is refused:
    `Impossible: la fin de sachet se corrige avec Corriger cette étape`.
  - Scan `<S2>` empty, answer `Non`, then `Annuler le dernier scan`: toast `Scan annulé`, the bag is
    `En stock local` again. After an `Oui`, `Annuler le dernier scan` is refused with
    `Impossible : ce sachet est fermé par un Oui, passe par Corriger la réponse Oui / Non`.
  - `Corriger la réponse Oui / Non` after scanning another bag: `Impossible : un autre sachet a été
    scanné depuis`. The button is page state: it is gone after a reload.
  - Forced `Oui`: empty three more bags answering `Non`; at the fourth the question adds
    `· 4 sachets : le Oui est obligatoire` and has no `Non` button.
  - Mode `Sachet vide` on a bag still `Au box` (use one of `TEST AMNESIA 01`'s): orange
    `ce sachet est au box, passe par le retour du box`. Mode `Au local` on an empty bag:
    `Sachet vide : refusé`.
- [ ] Pass   Notes: ____

---

## End state: what a fully closed order looks like

Check as Lukasz, then spot-check as the other roles.

- **Order.** CMD-2026-001 in column `Clôturée`, pill `Clôturée`, Parcours all green except
  `Expédié` (grey if skipped) and the invoice step if no invoice was uploaded (then the pill
  `facture manquante`). Journal: `Statut commande` -> `Clôturée`, `Qui` Automatique. LUMECAV no
  longer sees it under `Colis`. On the part 1 main path (no samples), expect it still at
  `Réception en cours` because of the closure defect (step 80).
- **Product sheets.** `TEST CITRON 01` and `TEST AMNESIA 01` in column `Terminé` (read-only, prices
  `validés`, `Second contrôle IA de la fiche` `OK`), gone from the kanban after 30 days.
- **Stock split.** `TEST AMNESIA 01`: 10000 g, all 40 bags `Au box` (local 0), untouched by phase E.
  `TEST CITRON 01`: all 20 bags local after step 112, one empty after step 102 (more if you ran
  the optional forced-`Oui` check): `Total` 4780,
  `Local` 4780, `Box` 0, emplacement `TEST-A05`, special bags small bud (30 g, less any option
  sale) and trim (10 g).
- **Sales recorded.** On tab `Ventes`: one cancelled 10 g sale, three `TEST Box E2E (Box produit)`
  sales of 4600 g, and the optional 4 g small bud option sale. None of them moved stock.
- **Movements.** 20 `entrée box` (+250) per batch at printing; `sortie box` / `entrée local` per
  scanned bag; `sortie échantillon` -5 (Jay, CRM SAV); `perte` -5 (Karol); `sortie vide` -210.
- **Tasks.** Nothing left open for this scenario except what the nightly job created
  (`À ramener du box`, `À recommander TEST CITRON 01`, `Box produit touché TEST Box E2E`) and the
  flagged-check tasks if you used a `brouillon` link. Close them with `Fait`.
- [ ] Pass   Notes: ____

---

## Known differences from the spec (from the code, 2026-09-26)

Defects likely to fail a step:
- **Step 80 / 89 / 74: closure not re-checked.** `k_en_ligne` and `k_nom_valide` never call
  `verifier_cloture` (the mockup calls it in both). An order whose last missing condition is a sheet
  going `En ligne` (the live main path) never closes; only `Enregistrer l'évaluation`,
  `Valider le contrôle qualité`, a name proposal, a litige ruling or `Pas reçu` trigger the check.
- **Step 74: `Corriger cette étape` after printing is a dead end.** The correction is offered until
  `Fiche rédigée` even when the labels are printed; it clears the batch's Réf. CBDOO, and
  `Nom validé` then refuses the same name because the printed bags carry it.
- **Steps 102, 113, 114: same-day sales after an `Oui` are ignored by the database.**
  `app.vendable_ref` and the `Oui` group close count sales with `date > dernier_oui_le`, so a sale
  dated the same day as the last `Oui` is never counted there (the screen counts it, by sequence).
  The 10 % and rupture alerts can be missed.
- **Step 105: small bud option stock counted twice.** The option sale lowers the small bud bag in
  the database and the screen subtracts the option sales again.
- **Step 95: `Retour` of a local scan** restores the bag's place but not its two movements.
- **Step 115: after `Fait, coupée du site`** the reference no longer shows as in rupture, although
  the spec keeps it flagged until step 116.

Not implemented, or implemented differently:
- **Step 93:** no reminder job; only the orange `Statut depuis N jours` from 1 day.
- **Steps 84, 85, 92:** no WordPress or WooCommerce call. The ID is a local hash of a
  `cbdoo.fr/produit/<slug>` link; both page checks are canned (`brouillon` in the link flags fixed
  points). A flag at step 92 can never clear, since the link is locked after `En ligne`.
- **Step 89:** `En ligne` checks only CRM state; nothing compares the prices on the site.
- **Steps 72 to 76:** the reprint (75) shows no toast; the "recollé" confirmation (76) exists only as
  `Fait` on the `Recoller les étiquettes` task.
- **Step 79:** the evaluation date prints as `2026-09-26` (ISO) instead of `26/09/2026`.
- **Step 94:** refusals on `Stock` (split out of range, empty emplacement) are not shown to the user.
- **Steps 97, 111:** `Imprimer le plan du box` records a plan and opens no printable sheet.
- **Step 100:** no webhook; sales come from `Simulation` buttons, which are hidden and refused on
  the live build since wave 12, so live receives no sales at all yet. The `produit non relié`
  state does not exist.
- **Step 101:** `Stock théorique` does not subtract site sales (spec: "minus site sales").
- **Step 104:** `remplacement` is offered in both movement lists although `LU-18` says no screen
  creates one.
- **Step 105:** special bags are named `<ref>-SM` / `<ref>-TR` (mockup `-SB` / `-TRIM`).
- **Steps 107, 108, 110:** the lists and colours on screen are live; the tasks come only from the
  nightly job (107 on Monday and Thursday only). The 108 task is blocked while a
  `Réassort à prévoir` task for the same reference is open for Lukasz.
- **Step 108:** `Nouvelle commande chez ce fournisseur` opens a blank `Nouvelle commande`.
- **Step 113:** the `Derniers sachets` banner shows only for the 2-bag trigger, and any local scan
  clears the flag (not only a new lot).
- **Step 116:** fired by any local scan of a cut reference, not only a new lot.
- **Stock tasks** (`Réassort à prévoir`, `Couper ...`, `Remettre ... en ligne`, `À recommander`,
  `À ramener du box`) open the `Stock` list, not the reference.
- **Slack:** log-only and invisible in every screen, including the `Journal`.
- **Deferred, placeholder only (do not fail):** LU-06 (Scan result, `À ramener`, `Plan du box`),
  LU-13 (`À ramener / à recommander`), LU-17 (`Prix de vente`), LU-18 (`CRM SAV`), LU-19
  (`Fins de sachet`, `Oui` weighing), LU-20 (`Photo` on `Contrôle qualité`, `Photos` on the sheet,
  samples photo on `Réception de commande`).

Labels and values not verifiable from the code:
- The outcome of scanning a bag printed without a Réf. CBDOO before the reprint (step 72): the scan
  function looks up a reference it does not have; the resulting message was not traced.
- The Retour tooltip for a scan undo, and the exact label text `Retour : ...` for each action.
- Numbers on live (order, parcel, batch, `3100x` site order numbers) depend on what was created
  before; read them from the screen.
- Every other button, tab, field, toast, task and Journal text quoted above was found in `src/` or
  in the latest SQL definition in `supabase/migrations/` (task titles as `Mon poste` shows them,
  which drops the supplier name and shortens `CMD-2026-001` to `CMD-001`).
