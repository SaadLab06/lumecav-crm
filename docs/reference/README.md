# Mockup v31 reference extracts

Verbatim slices of `C:\Users\LENOVO\Downloads\crm-lumecav-maquette-31.html` (2733 lines),
pulled out once so no agent has to scan the whole file. That file is very slow to grep
because single lines run to tens of thousands of characters.

**Nothing here is edited. Do not edit these files.** If you need a range that is not
covered, `sed -n 'START,ENDp'` the original. Never plain `grep` it.

| File | Original lines | Contents |
|---|---|---|
| `mockup-v31.css` | 9 to 227 | the full stylesheet, including the `:root` token block |
| `mockup-v31-shell.html` | 227 to 246 | the header and layout markup |
| `mockup-v31-helpers.js` | 330 to 525 | `jl`, `pushTache`, `slack`, `mvt`, verdict and stock helpers, `renderEchEval` and the `ECH_CHAMPS` family |
| `mockup-v31-actions.js` | 640 to 1535 | every `A.*` action handler, `correctionU`, `retirerTaches`, the `RETOUR` stack and `act()` |
| `mockup-v31-renders.js` | 1612 to 2734 | every `render*` function, `suivi`, `suiviReception`, `etapesU`, `indexU`, `prerequisU`, `attenteDe` |

## Mapping a reference line back to the original

```
helpers.js line N  ->  original line N + 329
actions.js line N  ->  original line N + 639
renders.js line N  ->  original line N + 1611
```

## Render function index, in original line numbers

| Function | Original lines | Screen |
|---|---|---|
| `renderEchEval` | 462 to 476 | step 79, renders inside U |
| `renderNav` | 1612 to 1626 | shell |
| `renderA` | 1627 to 1657 | A Commandes |
| `renderB` | 1658 to 1704 | B Nouvelle commande |
| `renderCLignes` | 1705 to 1724 | C |
| `renderC` | 1725 to 1752 | C Fiche commande |
| `renderC1` | 1753 to 1797 | C, verification block |
| `renderC2` | 1798 to 1809 | C, payment block |
| `renderC3` | 1810 to 1828 | C, shipping block |
| `renderC4` | 1829 to 1875 | C, invoice and avoirs block |
| `renderD` | 1876 to 1899 | D Fournisseurs |
| `renderE` | 1900 to 1918 | E Commandes attendues |
| `renderRelier` | 1919 to 1936 | E/F, the Relier control |
| `renderF` | 1937 to 1952 | F Réceptions |
| `renderFiche` | 1953 to 1982 | F, fiche colis |
| `renderGVideo` | 1983 to 1991 | G, opening video |
| `renderGEch` | 1992 to 1999 | G, samples in the parcel |
| `renderGLigne` | 2000 to 2024 | G, one product line |
| `renderG` | 2025 to 2050 | G Réception de commande |
| `renderH` | 2051 to 2139 | H Contrôle qualité |
| `renderO` | 2140 to 2157 | O Noms proposés |
| `renderI` | 2158 to 2182 | I Litiges |
| `renderJ` | 2183 to 2215 | J Étiquettes |
| `renderK` | 2216 to 2234 | K Fiches produit |
| `renderFicheProduit` | 2235 to 2277 | K, one product sheet |
| `renderL` | 2278 to 2323 | L Stock |
| `renderLRef` | 2324 to 2331 | L, one reference |
| `renderLBatch` | 2332 to 2342 | L, one batch |
| `renderM` | 2343 to 2375 | M Scan |
| `renderN` | 2376 to 2389 | N Mouvements |
| `renderP` | 2390 to 2484 | P Box produit |
| `renderT` | 2485 to 2490 | T Suivi |
| `renderTListe` | 2491 to 2498 | T, list |
| `renderTCommande` | 2499 to 2564 | T, one order |
| `renderU` | 2565 to 2622 | U Parcours |
| `renderEtapeU` | 2623 to 2667 | U, the embedded screen dispatch |
| `renderQ` | 2668 to 2685 | Q Mon poste |
| `renderR` | 2686 to 2698 | R Journal |
| `renderS` | 2699 to 2734 | S Accès |

Note: `suivi()` sits at original 2414 to 2484, inside the range the index above labels
`renderP`. The two overlap in the original file layout; `suivi`, `suiviReception`,
`etapesU`, `indexU`, `prerequisU` and `attenteDe` all live between 2414 and 2564.
