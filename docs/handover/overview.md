# Overview: what the LUMECAV CRM is, who uses it, what is live

## 1. Purpose

LUMECAV / CBDOO buys CBD (hemp) flowers and resins from suppliers, checks and bags them in a
local warehouse, keeps the overflow in a rented storage box, and sells through the CBDOO
WooCommerce shop (`cbdoo.fr`). Before this CRM the chain was tracked in a manual
spreadsheet. The CRM replaces it end to end (`CLAUDE.md`, first paragraph):

supplier quote, verification, payment, shipping, parcel reception, quality control, disputes,
naming of new products, the WooCommerce product page (read only), bagging and labels, stock
split between the local and the box, sales, after-sales movements, restock alerts.

Production address: **https://lume33.cloud** (`deploy/ACCESS.md`).

## 2. Where the requirements come from

The CRM is a deliberately faithful rebuild of documents written in French by Lukasz (the
owner and decision maker), saved byte for byte in `docs/reference/sources/` with their MD5
checksums in `docs/reference/sources/README.md`:

| Document | Role |
|---|---|
| `phase-a-crm-horizontal-v2-58-2.html` | The behaviour contract: a swimlane board of 116 numbered steps x 10 actor lanes |
| `crm-lumecav-maquette-31.html` | The UI contract: a clickable mockup, 21 screens keyed A to U |
| `pipeline-stock-v1-10.html`, `crm-stock-maquette-06.html` | The stock contract since wave 13; they win over v58 for stock (phases D and E) |
| `table-export-etiquettes-lumecav-v1.html` | Spec of the production PC's "Étiquettes du jour" button, outside this CRM |
| `etiquettes_liste_v2-3.xlsx`, `B2-stock-etiquettes-v3.xlsx` | Label lists of the bags that existed before the CRM (v3 of 2026-10-14 replaces v2-3) |

How to read the spec (`CLAUDE.md`, "Reading the spec"): one column = one step, one row = one
person, one card = one action. The top lane is what the screen shows, the second to last is
what is written to the database, and the last lane is named "Saad": instructions for the
developer. The successor inherits that lane. Small superscript numbers are field names; the
reconstructed list is `docs/dictionary.md`. Phases: **A** steps 1 to 25 (order and payment),
**B** 26 to 80 (reception and quality control), **C** 81 to 93 (product page and pricing),
**D** 94 to 99 (stock placement), **E** 100 to 116 (sales, movements, stockouts). English
summaries per phase: `docs/phases/*.md`.

The acceptance bar set by the owner: the React app must be indistinguishable from the mockup,
except that data persists in Postgres and is shared between users (`HANDOFF.md`, "What this
project is").

## 3. Users and roles

Six logins, one per role, created by the seed (`supabase/seed.sql`, section 1). The role is
an authenticated identity stored in `public.profil` (unique per role,
`supabase/migrations/0002_identity.sql`).

| Role | Who | Menus (`CLAUDE.md`, "Roles and their menus") |
|---|---|---|
| Lukasz | Owner, decides (disputes, prices, access) | Commandes, Fournisseurs, Produits, Stock, Mouvements, Mon poste, Journal, Accès |
| Karol | Buying, pricing, after-sales | Commandes, Fournisseurs, Produits, Stock, Mouvements, Mon poste |
| LUMECAV | Warehouse: receives parcels, quality control, bags, labels, scans | Colis, Scan, Stock, Mon poste |
| Gauthier | Product naming, SEO, copy | Produits, Mon poste |
| Jay | After-sales entries (samples, gifts, exchanges, returns) | Mouvements, Mon poste |
| Admin | Technical account, can click everything | everything |

The menus are not hardcoded: they come from the `acces` table (screen x role x
`rien`/`voir`/`modifier`), editable at runtime on screen S "Accès" (decision C2). The seeded
matrix as discovered on 2026-09-23 is in `SECURITY_AUDIT.md` section 1.

### The 21 screens

| Letter | French name | Route | Main users |
|---|---|---|---|
| A | Commandes | `/commandes` | Lukasz, Karol |
| B | Nouvelle commande | `/parcours/nouvelle` | Lukasz |
| C | Fiche commande | `/commandes/:cmdId` | Lukasz, Karol |
| D | Fournisseurs | `/fournisseurs` | Lukasz (Karol views) |
| E | Commandes attendues | `/commandes-attendues` | LUMECAV (Lukasz, Karol may too) |
| F | Réceptions | `/receptions` | LUMECAV (Lukasz, Karol may too) |
| G | Réception de commande | `/receptions/:recId` | LUMECAV (Lukasz, Karol may too) |
| H | Contrôle qualité | `/controle/:ligneId` | LUMECAV (Lukasz, Karol may too) |
| I | Litiges | `/litiges` | Lukasz |
| J | Étiquettes | `/etiquettes/:ligneId` | LUMECAV (Lukasz, Karol may too) |
| O | Noms proposés | `/noms` | LUMECAV, Gauthier, Lukasz |
| K | Fiches produit | `/produits` | Gauthier, Karol, Lukasz |
| L | Stock | `/stock` | Karol, Lukasz, LUMECAV |
| M | Scan | `/scan` | LUMECAV |
| N | Mouvements | `/mouvements` | Jay, Karol, Lukasz |
| P | Box produit | `/box-produits` | Karol, Lukasz |
| Q | Mon poste | `/mon-poste` | everyone (home page) |
| R | Journal | `/journal` | Lukasz, Admin |
| S | Accès | `/acces` | Admin (modify), Lukasz (view) |
| T | Suivi | `/suivi`, `/suivi/:cmdId` | Lukasz, Admin (view) |
| U | Parcours | `/parcours`, `/parcours/:id`, `/parcours/:id/etape/:idx` | everyone; LUMECAV's "Colis" |

Source: `src/components/ecrans.ts` (routes), `PLAN.md` section 2, and the seeded matrix in `SECURITY_AUDIT.md` section 1 for the users column (Admin can use every screen).

## 4. What is live today

| Item | State | Source |
|---|---|---|
| CRM | Live at `https://lume33.cloud` since 2026-09-29 (before: `72-62-233-218.sslip.io`, then retired) | `deploy/ACCESS.md` |
| Go-live | 2026-09-25: demo data purged, real Paris calendar clock switched on | `HANDOFF.md` wave 10, `deploy/mise-en-service.sh` |
| Test data | Removed from production 2026-09-28 (`deploy/nettoyage-test.sh`); next real order is CMD-2026-001 | `HANDOFF.md` wave 14 |
| Latest deployed code | Wave 14 on 2026-09-29; migration `0744` applied 2026-09-29; last recorded deploy 2026-10-14 around 16:12 UTC with commit `5fe56d3` (bigger bottom row on bag labels). Check the newest applied migration to see whether wave 15 went out since ([README.md](README.md), "Which branch is live") | `HANDOVER.md` section 2; Saad's Claude session transcript of 2026-10-14; `dist/` on Saad's laptop built 2026-10-14 17:11 local time against `https://lume33.cloud` |
| Real OCR | On: quotes, invoices and parcel labels (steps 3, 4, 21, 29) read by Mistral OCR through n8n | `deploy/README.md`, "n8n" |
| 2FA | Mandatory 2FA at sign-in is **switched off** (`app.reglage_2fa.obligatoire = false`, migration `0744`); sensitive actions (Accès, cancelling an order, account actions) still ask for a TOTP code | `supabase/migrations/0744_2fa_facultative.sql` |
| Backups | Nightly encrypted DB dump and storage mirror on the VPS (14 days), n8n backup, weekly restore drill. **Off-box copy is not running**: the laptop pull task was disabled by hand | `HANDOVER.md` section 10, item 2 |
| Watchdog | Every 10 minutes; on 2026-10-14 the only open alert was the laptop pull ("Copie hors serveur jamais faite") | Saad's session transcript of 2026-10-14 |
| Built but switched off | Slack notifications, WooCommerce product ID lookup (step 84), sales export from WooCommerce (LU-13), AI page checks (steps 85, 92) | `HANDOFF.md` wave 14 |
| J0 opening stock | **Imported on the VPS on 2026-10-16** around 16:25 (UTC+1) from label list v3: 885 bags "Au box" (Box 1 362 bags / 104,500 g, Box 2 523 bags / 160,500 g), 46 references, 46 Inventaire rows dated 2026-10-16. Stock screens now read the ledger and stock alerts can fire. Left out on purpose, to add later as Inventaire rows: Trim CTF Heaven (S-0853 to S-0856), carton 4438 and the resins. That scanning S-0001 answers on the live screen was not yet checked when recorded | Commit `cd93db3` (`HANDOFF.md`, `deploy/stock-j0.md` "Rehearsals and runs on record"), not yet in this repo copy, see [README.md](README.md) |
| The 47 bags at the local | Also left out of J0. Decided as full bags **S-1401 to S-1447**, En stock local, one Inventaire row per variety (18 rows, 16,250 g); file `deploy/stock-j0-local.sql` and the 47 Zebra labels ready, **not run** when recorded. Until it runs, almost every variety is "à ramener" | Commit `d372291` (`deploy/stock-j0.md` "After J0: the bags Ramenés au local", `HANDOFF.md` plan item 5), not yet in this copy; [operations.md](operations.md) 6.5 |
| Wave 15 | Committed 2026-10-16 20:08, **not deployed** when recorded: history of bags brought back from the box (Stock tab "Retours du box", Scan block "Derniers retours"), **Annuler** on a row behind a code, "à ramener du box" badge dropped from the Stock table's Alertes column and (`2cdf9ac`) from the variety page. Migration `0745_retours_box.sql` | Commits `355d542` and `2cdf9ac`, `docs/wave15/lukasz-retours.md`, not yet in this copy |
| Deferred decisions | LU-06 box map, LU-13 export inputs, LU-17 pricing, LU-18 product swap / external CRM SAV, LU-19 shrinkage thresholds, LU-20 photo and Drive process | `HANDOFF.md`, "The six deferred blockers" |

## 5. History

Built by Saad with Claude Code agents in "waves" (one plan, parallel "lanes", then two
independent review lanes). 62 commits on `main`, 2026-09-22 to 2026-10-16, plus seven on
Saad's personal copy not yet here ([README.md](README.md)). Per-wave reports are in `docs/`.

| Date | Wave / commit | What happened |
|---|---|---|
| 2026-09-22 | `f865ef4` wave 0 | `PLAN.md`: the build contract |
| 2026-09-22 | waves 1 to 3 | Schema, seed, app shell; screens A to U; derived Parcours, undo, 13 corrections |
| 2026-09-22 | waves 4 to 7 | Code review (16 findings) and fidelity check, both FAIL; fixes (`0701` to `0705`); local dashboard |
| 2026-09-23 | wave 8, `9b87eb1`, `e039c5f` | Fidelity backlog, storage bucket, VPS deploy kit; first deploy to the Hostinger VPS |
| 2026-09-23 | `3fb092f`, `d4c3ee3` | n8n installed on the VPS; OCR workflow with Mistral |
| 2026-09-25 | `d6616c7` | Security audit phase 2: RPC-only writes, redaction, MFA on sensitive actions (`0712` to `0718`) |
| 2026-09-25 | wave 10, `507a305` | Real invoice OCR, real clock, go-live script run (demo data purged) |
| 2026-09-25 | `7c97d62` | Encrypted off-box backups live |
| 2026-09-26 | waves 11, 12 | "Who is next" block, real photo/video capture, phone layout, simulations closed in production, QR labels for existing bags |
| 2026-09-27 | wave 13 | Stock rebuilt on the pipeline v10 append-only ledger (`0725` to `0729`), J0 tool |
| 2026-09-28 | (ops) | Test data removed from production |
| 2026-09-29 | wave 14, `f35261f`, `9a86d42` | Gap list closed (`0730` to `0743`): Slack drain, WooCommerce, labels printing, scanner field, reminders, passwords and 2FA, watchdog, restorable backups; dependency bump |
| 2026-09-29 | `93b3ca3`, `3dc3fd2`, `1ff8e61` | `0744` 2FA switch off by default; domain `lume33.cloud`; team guide |
| 2026-10-14 | `b360584`, `5fe56d3` | Label list v3 from Lukasz; bigger label bottom row; deployed |
| 2026-10-16 | `4e7c608` | `HANDOVER.md` added for the hand-over (this repo copy) |
| 2026-10-16 | `a092fed`, `e3aa40f`, `3f2c18b` (not in this copy) | J0 tool adapted to label list v3; VPS rehearsal (rolled back); Saad's defaults for J0 recorded |
| 2026-10-16 | `cd93db3` (not in this copy) | J0 imported on the VPS (885 bags, 46 references); follow-ups kept open |
| 2026-10-16 | `d372291` (not in this copy) | The 47 local bags as S-1401 to S-1447: file and labels ready, not run |
| 2026-10-16 | `355d542` (not in this copy) | Wave 15: Lukasz's three requests of that day (migration `0745`); not deployed when recorded |
| 2026-10-16 | `2cdf9ac` (not in this copy) | Wave 15 follow-up: the variety page drops the "à ramener du box" badge too |

## 6. Scope

In scope (this repo): the 21 screens, the database and its RPCs, five edge functions, the n8n
workflows the CRM calls, the VPS deploy/backup/watchdog kit, the bag label generator, the J0
import tool, the team and test guides.

Out of scope or not built (`HANDOFF.md`, `docs/integrations.md`, `PLAN.md` section 6):

- The CRM never writes to WordPress/WooCommerce; it only reads (step 84 lookup, sales export).
- Google Drive for photos and videos (LU-20): files stay in Supabase Storage on the VPS.
- The external "CRM SAV 2.0" and "CRM Expédition" named by the stock pipeline (LU-18).
- Self-service "forgotten password" by email (needs real addresses and SMTP;
  `docs/wave14/comptes.md`, "Questions for Lukasz").
- The production PC's "Étiquettes du jour" print page (lives in the `cbdoo-pipeline`
  project, `HANDOVER.md` section 12).
- Price suggestion (LU-17): prices are typed by hand.

## 7. Related projects (from `HANDOVER.md` section 12)

Org repository names are from the `france-cbdoo` copy (the folder names in `_HANDOVER` differ).

- `france-cbdoo/cbdoo-pipeline` (folder `cbdoo-pipeline`): its `label_button/PLAN.md` builds
  the production PC's "Étiquettes du jour" page from `table-export-etiquettes-lumecav-v1.html`.
  It is also where the expedition bench software ("Poste d'expédition") is developed.
- `france-cbdoo/cbdoo-station`: the published copy of that bench software (bench and tablet
  pages, "Étiquettes du jour", Catherine's remote photo check, Jay's SAV page). **The tablet
  and Catherine's access are documented there, not here** (`_HANDOVER/_docs/cbdoo-station/HANDOVER.md`
  section 1; see [README.md](README.md), "The two questions asked at hand-over time").
- `france-cbdoo/cbdoo-crm-sav` (folder `crm-sav`, project `crm-cbdoo`): a CBDOO after-sales
  CRM; possibly the "CRM SAV" LU-18 would connect to (unverified).
- `france-cbdoo/cbdoo-clarity-triage` (folder `cbdoo`): a Microsoft Clarity report tool for
  `cbdoo.fr`.

The repository names come from the org copy's metadata (the `name` and `src` of each
repository in the copy manifest: `cbdoo-crm-sav` from `crm-cbdoo`, `cbdoo-clarity-triage`
from `cbdoo`).
