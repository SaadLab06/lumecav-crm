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
