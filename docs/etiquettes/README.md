# Bag labels (étiquettes sachets)

QR labels for the stock bags that existed before the CRM, and the tool that makes them.
Source: `docs/reference/sources/B2-stock-etiquettes-v3.xlsx` (Lukasz, 2026-10-14, sheet
"Étiquettes", one row per bag; it replaces `etiquettes_liste_v2-3.xlsx`). The QR holds the bag ID and nothing else (`S-0001`), which is
what `sachet.id` and `sachet.qr` hold once the J0 import has run (`deploy/stock-j0.md`), so
screen M (Scan) finds the bag.

## Bag codes (since 2026-10-19)

Lukasz: a sticker must not tell how many bags exist. Since migration 0747 every bag has a
random six-letter code in `sachet.qr` (letters identical in AZERTY and QWERTY, none read as a
digit, e.g. `KBXTRE`). The label prints that code and its QR holds it; no S- number, no n/N.
The S- ID below stays the internal key in the CRM, and an old S- label still scans.
The stickers for the stock of 2026-10-19 are `etiquettes-zebra-codes-box.pdf` and
`etiquettes-zebra-codes-local.pdf`, in old S- order, with `correspondance-codes-*.csv`
(page, new code, old label): not kept in git, rebuilt from the database.

## Bag IDs

| Range | What |
|---|---|
| S-0001 to S-0889 | Pre-printed labels of the existing stock (v3), in the workbook's order (product by product). Inserted by the J0 import, only the stuck ones. |
| S-0890 to S-1400 | Unused. |
| S-1401 upward | Bags the CRM numbers itself when it prints a line's labels (0738, counter `public._compteur` row `sachet`). `deploy/stock-j0.py` refuses any pre-printed ID in this range. |
| `137C-4`, `AMNESIA HAZE-SM`, ... | Bags created before wave 14 and special (small bud, trim) bags keep their IDs. |

## Files

| File | What |
|---|---|
| `generer.py` | Builds and verifies the PDFs below. |
| `etiquettes-zebra-harlequin-essai-s-0001.pdf` | One Zebra label from the v3 list (S-0001, Harlequin), for a test print. |
| `etiquettes-sachets-v2-3.pdf`, `etiquettes-zebra-white-widow-v3*.pdf` | Old v2-3 numbering (1393 bags). Do not print. |

The Zebra file for every bag is not kept here: it is rebuilt on demand (see below), about 12
minutes on the laptop including its verification, 1.9 MB.

## Commands

```
python docs/etiquettes/generer.py                        # A4, every bag, then verify
python docs/etiquettes/generer.py --zebra "WHITE WIDOW"  # Zebra, the matching products
python docs/etiquettes/generer.py --zebra "AMNESIA" --un # Zebra, one label for a test print
python docs/etiquettes/generer.py --zebra-tous           # Zebra, every bag in ID order
python docs/etiquettes/generer.py --premiers 100         # Zebra, S-0001 to S-0100
python docs/etiquettes/generer.py --depuis S-0101        # Zebra, S-0101 to the last bag
```

Batch files (`etiquettes-zebra-s-0001-a-s-0100.pdf`, ...) are not kept either: rebuild them.
The bottom row is weight 26 pt, n/N 22 pt, ID 24 pt (Lukasz, 2026-10-14: "bottom info
bigger"); `src/lib/etiquette.ts` uses the same sizes, so CRM labels match.

Add `--verifier` to check an existing PDF without rebuilding it, and `--sortie <file.pdf>` to
write it elsewhere. Every run ends with the verification: each page is rendered, each QR is
decoded by ZXing and by OpenCV and must equal its ID, the label text is checked, and on the
Zebra format no text may enter the QR's quiet zone or come closer than 3 mm to the edge. It
must print `OK`.

`--zebra-tous` writes `etiquettes-zebra-tous.pdf`: one label per page, page N is S-N, so the
print dialog's page range picks a batch (pages 1 to 84 are Harlequin, see "Premier ID" and
"Dernier ID" in "Par produit"). Each label goes on a bag at the place its "Étiquettes" row
says (Box, Emplacement): the J0 import reads every row as one bag at that place, so a label not
stuck must be reported by ID before J0 (`deploy/stock-j0.md`, question 1).

`--ramenes` writes `etiquettes-zebra-ramenes-s-1401-a-s-1447.pdf`: the 47 bags "Ramenés au local,
hors liste", which have no label in the sheet, numbered S-1401 to S-1447 by the CRM's counter in
"Par produit" row order (the list comes from `deploy/stock-j0.py`, which writes them to the CRM).
n/N is the bag's place among its product row's local bags.

Dependencies: `python -m pip install openpyxl segno reportlab pymupdf opencv-python zxing-cpp numpy`.

## Printing

- A4: adhesive sheets of 24 labels (70 x 37 mm, no border), scale 100 %, no margins.
- Zebra ("ZDesigner Étiquettes CBDOO"): label stock 98 x 150 mm, portrait, scale 100 %, no
  margins. The design is drawn a quarter turn inside the page, landscape like the current
  CBDOO bag label. Pure black only: a thermal printer dithers grey. Print one test label
  first (`--un`).

## Scanning

The CRM's scan field (screen M, `src/components/ChampScan.tsx`) takes a keyboard-wedge scanner
(USB or Bluetooth, set to send Enter after each code) or, on an Android phone in Chrome, the
camera. The scanner must read QR codes (a "2D" scanner) and should be set to the French
AZERTY layout. A scanner left in the US layout types `S)ààà&` for S-0001 on an AZERTY PC: the
CRM recognises that for the S- labels and for any known bag, but the setting is the real fix.
