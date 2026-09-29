# First reception guide (Word, with screenshots)

`Guide-premiere-reception.docx` is the illustrated version of the first-reception guide
("First reception, step by step", 29/09/2026): 16 steps in four phases, each with the role
that clicks, the French button names verbatim, and one or more screenshots. English prose,
A4 portrait, 14 pages, 26 screenshots. No credentials anywhere in it.

## Regenerate

```
python docs/guides/premiere-reception/build_guide.py
```

Needs `python-docx` (1.2.0) and Pillow. All the text lives in `build_guide.py` (the
`AVANT`, `PHASES`, `BON_A_SAVOIR`, `EN_CAS_DE_SOUCI` tables); `**...**` marks a French UI
label, printed in bold. Each image line names a file in `captures/` and its caption. Never
use the em dash character in the text.

## How the screenshots were taken

Against the **local** stack only (Vite on `localhost:5173`, Supabase on `127.0.0.1:54321`,
`VITE_AI_DRIVER=fixtures`), never the VPS. The app was driven in the built-in browser pane
at 1280 px wide; each capture is the DOM rendered to PNG with html-to-image 1.11.11
(pixelRatio 1.5) and posted to a small local receiver that wrote `captures/NN-name.png`.
Before every capture the dev-only controls were hidden so the pictures match the live
build: the `SimBtn` simulation buttons (`.sim`), "Jour suivant (dev)", the dev "Je suis"
role select (shown as the bold role name, as in production) and the "Date simulée" label
(shown as "Date").

Two captures needed a touch to look like production:

- `02-nouvelle-commande.png`: locally the fixtures driver shows a picker of sample quotes;
  the picker was replaced in the page by the production markup (the chosen file name and
  "changer").
- `31-emplacement-local.png`: the product page opened from Stock crashed at the time (see
  below); it was captured with the fix that has since been committed.

Known limit: in `06-verification.png` the four checkboxes render unticked (html-to-image
does not copy the checked state of React-controlled boxes; later captures sync it). The
caption reads as the "before" state.

## Demo rows created in the local database (not reset)

- Order **CMD-2026-015**, Green Valley, 7 000 EUR, lines Amnesia 10 kg (batch 142C),
  Lemon Haze 5 kg (MANGO KUSH, 143A) and a new product Blue Dream 3 kg (batch 144, named
  PURPLE HAZE, fiche produit at Nom validé). Status Réception en cours; tracking
  XR458201936FR; payment proof uploaded; invoice not uploaded.
- Reception **REC-2026-002** (label fixture etiquette_green_valley.jpg, a 1.5 s generated
  webm as the opening video), linked to CMD-2026-015, no samples.
- Quality control done on all three lines; Amnesia went to Litige (seeds) and Lukasz ruled
  Prêt à produire.
- Bags **S-1621 to S-1640** (Lemon Haze / MANGO KUSH 143A), all labelled; split 2 local /
  18 box; S-1621 and S-1622 scanned Au local; Emplacement local of MANGO KUSH set to B-03.
- One `plan_box` row from "Imprimer le plan du box", three Réception movements, the tasks
  and journal rows these clicks write, and 8 storage objects (proof, analyses, photos,
  video).

## Issues found while capturing (both fixed 2026-09-29, guarded by `tests/premiere-reception.test.ts`)

1. `src/screens/stock/Stock.tsx` lines 114 and 1014: `<VueReference ref={ref} />` passes
   the Réf. CBDOO string as React's reserved `ref` prop. React 18 rejects it ("Function
   components cannot have string refs"; minified error #290 in production), so the product
   page opened from Stock (where the Emplacement local is typed, step 14) shows "Unexpected
   Application Error". Rename the prop, e.g. `refCbdoo`.
2. `src/screens/reception/CommandesAttendues.tsx` line 135:
   `useCommandesPourFournisseur(fournId)` uses the local state, which stays null when the
   supplier was read from the label, so "Relier à une commande" says "Aucune commande
   attendue pour Green Valley" until the supplier is picked again in the list (step 8).
   It should query with `fournId ?? reception.fournisseur_id`.
