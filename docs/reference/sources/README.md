# Sources of truth

Verbatim copies of the documents from Lukasz (the owner) that the CRM is built against.
Copied from `C:\Users\LENOVO\Downloads\` on 2026-09-26 (the two stock documents on
2026-09-27). **Never edit these files.** They
are stored byte for byte (`-text` in `.gitattributes`), in French, and they contain
characters (including em dashes) that the project's own writing rules do not apply to.

| File | What it is | MD5 |
|---|---|---|
| `phase-a-crm-horizontal-v2-58-2.html` | The spec: behaviour contract, 116 numbered steps x 10 actor lanes | `e2e72f5f4817bd8fc9fd0324d64108e3` |
| `crm-lumecav-maquette-31.html` | The mockup: UI contract, 21 screens A to U, 2733 lines | `97af156ce69701fea4b1f4520ae5288c` |
| `pipeline-stock-v1-10.html` | The stock spec, received 2026-09-26: 22 columns in five parts (reception, sales, SAV, screens, one-off go-live), same lane layout as the main spec, fields 52 to 74. Replaces the v2-58 stock model with a single append-only Mouvements ledger, and wins over v2-58 wherever they disagree. See `docs/changelog.md` | `b7f1462886869075d379f4891e116d32` |
| `crm-stock-maquette-06.html` | The stock mockup, received 2026-09-26: 5 screens (Stock, Mouvements, Scan, Mon poste, Simulations), built on the stock spec v10. All content is in its script, the markup is an empty shell | `73af577a8eda384e78222391b2218fbd` |
| `table-export-etiquettes-lumecav-v1.html` | Not a CRM document: v1 of 15/09/2026, 15 columns, the "Étiquettes du jour" button on the production PC (WooCommerce XLSX export, pasted into the Google Sheet, box and gift lines added, checks, Zebra print, order data E1 to E4 handed to the shipping station). Sits before column 1 of `table-expedition-lumecav-v12.html`, which we do not hold. Orange boxes are open points for Lukasz or Saad | `13068eb1a6ddfc46d28566046d550593` |
| `etiquettes_liste_v2-3.xlsx` | The label list for the existing stock bags: sheet "Étiquettes", one row per bag, S-0001 to S-1393 (80 products); sheet "Retour collage", per product counts and ID ranges. Column A is the QR content. 40 bags have no batch and/or no weight. Printable QR labels: `docs/etiquettes/` | `8867ef79a14223b014499fe9871c363c` |
| `B2-stock-etiquettes-v3.xlsx` | The label list v3, received 2026-10-14, replaces v2-3: sheet "Étiquettes", one row per bag, S-0001 to S-0889, columns ID, Contenu QR, Produit, Batch, Grammage (g), n/N, Box, Emplacement (no Catégorie); sheet "Par produit", per product counts, ID ranges and how many go on Box 1 / Box 2. Bags already brought back to the local are left out. Trim CTF Heaven (S-0853 to S-0856) has no batch or weight | `c9fec07f5f977776de918eb2e4ae5065` |

Both are very slow to `grep`: single lines run to tens of thousands of characters. Use
`sed -n 'START,ENDp'`, a node script, or the extracts one folder up (`../README.md`).

When Lukasz ships a new numbered version: add it here next to the old one (do not
overwrite), add its row and checksum to this table, and record what changed in
`docs/changelog.md`.
