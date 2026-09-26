# Sources of truth

Verbatim copies of the two documents from Lukasz (the owner) that the CRM is built against.
Copied from `C:\Users\LENOVO\Downloads\` on 2026-09-26. **Never edit these files.** They
are stored byte for byte (`-text` in `.gitattributes`), in French, and they contain
characters (including em dashes) that the project's own writing rules do not apply to.

| File | What it is | MD5 |
|---|---|---|
| `phase-a-crm-horizontal-v2-58-2.html` | The spec: behaviour contract, 116 numbered steps x 10 actor lanes | `e2e72f5f4817bd8fc9fd0324d64108e3` |
| `crm-lumecav-maquette-31.html` | The mockup: UI contract, 21 screens A to U, 2733 lines | `97af156ce69701fea4b1f4520ae5288c` |
| `etiquettes_liste_v2-3.xlsx` | The label list for the existing stock bags: sheet "Étiquettes", one row per bag, S-0001 to S-1393 (80 products); sheet "Retour collage", per product counts and ID ranges. Column A is the QR content. 40 bags have no batch and/or no weight. Printable QR labels: `docs/etiquettes/` | `8867ef79a14223b014499fe9871c363c` |

Both are very slow to `grep`: single lines run to tens of thousands of characters. Use
`sed -n 'START,ENDp'`, a node script, or the extracts one folder up (`../README.md`).

When Lukasz ships a new numbered version: add it here next to the old one (do not
overwrite), add its row and checksum to this table, and record what changed in
`docs/changelog.md`.
