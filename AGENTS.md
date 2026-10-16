# AGENTS.md: LUMECAV CRM (`france-cbdoo/lumecav-crm`)

Entry point for AI coding agents and for any developer opening this repo for the first time.
Every statement here points at the file it comes from. If two files disagree, the newer one
wins: `HANDOFF.md` is newer than `PLAN.md`, and `docs/handover/*` (this set, written
2026-10-16) summarises both.

## What this repo is

- The internal order-to-stock CRM of LUMECAV / CBDOO, a CBD (hemp) wholesale operation:
  supplier quote, payment, parcel reception, quality control, product naming, WooCommerce
  product page (read only), stock split between a local warehouse and a rented storage box,
  sales and restock alerts (`CLAUDE.md`, `HANDOVER.md` section 1).
- Stack: React 18 + TypeScript + Vite single page app, self-hosted Supabase (Postgres 17 on
  the server, PostgREST, GoTrue, Storage, Deno edge functions, pg_cron), n8n for automations
  and Mistral OCR, Caddy for HTTPS (`package.json`, `deploy/README.md`).
- **Live in production** at `https://lume33.cloud` on one Hostinger VPS (`deploy/ACCESS.md`).
  Real business data since go-live on 2026-09-25 (`HANDOFF.md`, wave 10). The opening stock
  (J0, 885 bags) was imported on 2026-10-16 (commit `cd93db3`, not yet in this repo copy: see
  [docs/handover/README.md](docs/handover/README.md)).
- **Live branch: `main`.** Production runs the build of `5fe56d3` (2026-10-14); the only
  later commit here, `4e7c608`, adds `HANDOVER.md`. Seven newer commits exist only in
  `SaadLab06/lumecav-crm` `main` and Saad's local `master` (snapshot 2026-10-16 20:15 UTC+1):
  four J0 commits, `d372291` (the 47 local bags S-1401 to S-1447, file ready, not run) and
  `355d542` and `2cdf9ac` (wave 15: migration `0745_retours_box.sql` and a Stock tab,
  committed, not yet deployed). Check the VPS's newest migration before assuming either way (Quick reference,
  "Production"). If `supabase/migrations/0745_retours_box.sql` exists in your checkout, the
  seven commits have been merged since these docs were written, and every "not in this copy"
  note below is stale.
- It is a faithful rebuild of French specification documents written by the owner (Lukasz),
  kept verbatim in `docs/reference/sources/`. The UI is in French; code identifiers are
  French; comments and docs are English (`CLAUDE.md`, "Working notes").
- **Not in this repo:** the expedition bench ("Poste d'expédition"), its tablet and the remote
  photo checker's access link. Those are in `france-cbdoo/cbdoo-station` and
  `france-cbdoo/cbdoo-pipeline` (see [docs/handover/README.md](docs/handover/README.md),
  "The two questions asked at hand-over time").

## Read in this order

| # | File | Read it when |
|---|---|---|
| 1 | [docs/handover/README.md](docs/handover/README.md) | Always first: index and reading order per role. |
| 2 | [HANDOVER.md](HANDOVER.md) | Accounts and credentials by name, open questions. Its status lines (last commit `1ff8e61`, J0 not done, label list v2-3) describe 2026-09-29: the README above supersedes them. |
| 3 | [docs/handover/overview.md](docs/handover/overview.md) | You need the business context, who uses it, what is live, history. |
| 4 | [docs/handover/architecture.md](docs/handover/architecture.md) | Before touching anything: components, data flows, data model, security model. |
| 5 | [docs/handover/codebase.md](docs/handover/codebase.md) | Before editing code: module walkthrough, conventions, recipes for common changes, tests. |
| 6 | [docs/handover/setup.md](docs/handover/setup.md) | To run it on a Windows laptop from zero. |
| 7 | [docs/handover/configuration.md](docs/handover/configuration.md) | Every env var, config file, secret location and external account. |
| 8 | [docs/handover/deploy.md](docs/handover/deploy.md) | To ship a change to the VPS, roll back, or rebuild the server. |
| 9 | [docs/handover/operations.md](docs/handover/operations.md) | Day-to-day procedures: accounts, backups, J0 stock import, switch-ons, printing. |
| 10 | [docs/handover/troubleshooting.md](docs/handover/troubleshooting.md) | Something is broken: symptom, cause, check, fix. |
| 11 | [docs/handover/decisions.md](docs/handover/decisions.md) | Before "fixing" something that looks odd: it may be a recorded decision. |
| 12 | [HANDOFF.md](HANDOFF.md) | Detailed live status by wave (0 to 14), gates, environment gotchas. |
| 13 | [PLAN.md](PLAN.md) | The original build contract: schema, routes, state machines, undo. |
| 14 | [CLAUDE.md](CLAUDE.md) | Project rules, roles and menus, status flows, spec-reading rules. |
| 15 | [SECURITY_AUDIT.md](SECURITY_AUDIT.md) | Security findings and their status. |
| 16 | [deploy/README.md](deploy/README.md), [deploy/ACCESS.md](deploy/ACCESS.md), [deploy/backup/restore.md](deploy/backup/restore.md), [deploy/stock-j0.md](deploy/stock-j0.md) | Server runbooks. |

## Quick reference

All commands run from the repo root. On Windows use Git Bash for `.sh` scripts and `export`
lines; PowerShell only for `deploy/backup/*.ps1`.

### Local development (`package.json` scripts)

| Command | What it does |
|---|---|
| `npm install` | Installs dependencies, including the Supabase CLI binary pinned at exactly `1.226.4` |
| `cp .env.example .env.local` | Creates the local env file; paste the anon key `supabase start` prints into `VITE_SUPABASE_ANON_KEY` |
| `export DOCKER_API_VERSION=1.45` | Required when Docker's API is newer than the pinned CLI supports (`CLAUDE.md`) |
| `npm run db:start` | `supabase start && npm run edge:sync` (applies all migrations and `supabase/seed.sql`) |
| `npm run db:reset` | `supabase db reset && npm run edge:sync` (drop, replay every migration, reseed) |
| `npm run db:stop` | `supabase stop` |
| `npm run db:types` | `supabase gen types typescript --local > src/lib/types.generated.ts` |
| `npm run db:diff` | `supabase db diff` |
| `npm run edge:sync` | `docker cp src/domain supabase_edge_runtime_Lumecav:/Saad/Lumecav/src/` (see gotcha below) |
| `npm run dev` | Vite dev server on `http://localhost:5173`; control dashboard at `http://localhost:5173/dashboard.html` |
| `npm run dashboard` | Only prints the dashboard URL |
| `npm run build` | `tsc --noEmit && vite build` |
| `npm run preview` | `vite preview` of the last build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | `eslint .` |
| `npm test` | `vitest run` (serial, many files need the local stack up) |
| `npm run test:scenario` | Spec steps 1 to 70 end to end (`vitest.scenario.config.ts`); reset the database before and after |
| `npm run test:watch` | `vitest` watch mode |
| `npm run verify` | typecheck + vitest + lint + `vite build` (not pgTAP, not the scenario) |
| `./node_modules/supabase/bin/supabase.exe test db` | pgTAP suites in `supabase/tests/` (Windows; `./node_modules/.bin/supabase test db` elsewhere) |

On Saad's machine `npx vite` / `npx vitest` / `npx supabase` misresolved; he called
`./node_modules/.bin/vite`, `./node_modules/.bin/vitest` and
`./node_modules/supabase/bin/supabase.exe` directly (`HANDOFF.md`, "Environment gotchas").

### Python tools (no `requirements.txt`; packages listed in `HANDOVER.md` section 6)

| Command | What it does |
|---|---|
| `python docs/build.py` then `python docs/verify.py` | Regenerates `docs/brief.html`; verify must print `FINAL: OK` |
| `python docs/etiquettes/generer.py --zebra "<PRODUCT>" --un` | One Zebra test label; see `docs/etiquettes/README.md` for every option |
| `python deploy/stock-j0.py --selftest` | J0 import tool self test; must print `SELFTEST PASSED`. J0 already ran (2026-10-16): never generate or run an import file again. The `--ramenes-local` option (47 local bags) exists only from `d372291`, not in this copy |
| `python docs/guides/premiere-reception/build_guide.py` | Rebuilds the illustrated team guide `.docx` |

### Production (needs root SSH key access to the VPS; see `docs/handover/deploy.md`)

| Command | What it does |
|---|---|
| `npm run verify` then `bash deploy/deploy.sh root@72.62.233.218` | Full deploy: encrypted pre-migration dump, new migrations, edge functions, crons, app build, publish |
| `ssh -N -L 8000:127.0.0.1:8000 -L 5433:127.0.0.1:5432 -L 15678:127.0.0.1:5678 root@72.62.233.218` | Tunnel: Studio `http://localhost:8000`, Postgres `localhost:5433`, n8n `http://localhost:15678` |
| `ssh root@72.62.233.218 /opt/lumecav/bin/lumecav-veille.sh --verbeux` | Server health: every watchdog check, one line each |
| `ssh root@72.62.233.218 'ls -lh /var/backups/lumecav/'` | List backups |
| `ssh root@72.62.233.218 "docker exec supabase-db psql -U postgres -tAc 'select nom from lumecav_deploy.migrations order by nom desc limit 1'"` | Newest migration the VPS applied: `0744_2fa_facultative.sql` = this copy's code, `0745_retours_box.sql` = wave 15 deployed |

## Repo map

| Path | What |
|---|---|
| `src/main.tsx`, `src/App.tsx`, `src/router.tsx` | Entry, providers, routes (built from `src/components/ecrans.ts`) |
| `src/domain/` | Pure, dependency-free business logic shared with the Deno edge function `parcours`: `parcours.ts`, `verdict.ts`, `stock.ts`, `prix.ts`, `delais.ts`, `messages.ts`, `planBox.ts`, `verifIa.ts`, `constants.ts` |
| `src/screens/` | The 21 screens A to U, by area: `commandes/`, `reception/`, `produits/`, `stock/`, `transverse/` |
| `src/hooks/` | TanStack Query hooks, one file per area; every mutation calls one RPC |
| `src/lib/` | Supabase client, session, access matrix, scan, labels, media helpers; `types.generated.ts` is generated |
| `src/components/` | UI primitives and shared panels (top bar, nav, MFA overlay, print, camera, scan field) |
| `src/adapters/` | Seams to the outside world selected by `VITE_*_DRIVER`: notifications, storage, WordPress, AI |
| `supabase/migrations/` | 59 forward-only SQL files `0001` to `0744`: schema, RPCs, fixes |
| `supabase/functions/` | Five Deno edge functions: `parcours`, `lire-document`, `comptes`, `woo-produit`, `verifier-fiche` |
| `supabase/tests/` | 15 pgTAP files |
| `supabase/seed.sql`, `supabase/config.toml` | Local demo seed (six accounts, demo orders) and local CLI config |
| `tests/` | 46 Vitest files plus fixtures |
| `public/dashboard.html` | Local-only control dashboard; `deploy.sh` deletes it from the build |
| `deploy/` | The whole VPS kit: deploy, install, backup, restore, watchdog, n8n, Slack, WooCommerce, J0, cleanup scripts |
| `docs/` | Analysis, per-wave reports, spec extracts and sources, label generator, team guide, test guide |
| `HANDOVER.md`, `HANDOFF.md`, `PLAN.md`, `CLAUDE.md`, `SECURITY_AUDIT.md` | The existing project documents (see reading order) |

## Rules and gotchas for agents

Invariants (breaking one breaks the system even when tests pass):

1. **`src/domain/**` imports nothing** but other domain modules. The `parcours` edge function
   imports it under Deno; a stray import of React, supabase-js or a Node builtin breaks
   production at runtime, not at compile time. Enforced by `no-restricted-imports` in
   `eslint.config.js` (PLAN.md risk R2).
2. **No role literals in permission checks** (decision C2). Gate on `peutVoir(ecran)` /
   `peutModifier(ecran)` from `src/lib/acces.ts` and `app.peut_voir` / `app.peut_modifier`
   in SQL. Only `src/lib/acces.ts` and `src/lib/session.ts` may compare a role to a literal;
   `eslint.config.js` enforces it.
3. **Writes go through RPCs only.** Migration `0712` revoked direct INSERT/UPDATE/DELETE on
   business tables from `authenticated`. A mutating RPC locks its row (`for update`), checks
   its guard, bumps `version`, writes `journal` (`app.jl`), queues `notification`
   (`app.notifier`), opens or closes `tache`, and records `action_log` with an inverse patch
   (`app.tracer`) so the global "Retour" can undo it (`PLAN.md` sections 3 and 4).
4. **The Parcours (step list) is derived, never stored.** No `current_step` column anywhere
   (`PLAN.md` section 0).
5. **`public.mouvement` is append-only.** A trigger (`app.mouvement_append_only`) refuses
   UPDATE, DELETE and TRUNCATE for every role; a mistake is fixed by an inverse row. Its only
   bypass is a transaction-local `app.purge = 'on'`, set by `deploy/nettoyage-test.sql` and
   `deploy/mise-en-service.sql` and nothing else: never set it anywhere else. Stock figures
   come only from the views `v_stock` and `v_reachat` (`0725_stock_v10_schema.sql`). Never
   recompute stock in the front.
6. **LUMECAV and Gauthier see redacted data.** They read orders through the `parcours` edge
   function and the security definer views `commande_lisible`, `ligne_lisible`,
   `avoir_lisible` (`0705`, `0713`, `0742`). A new who/when/file/amount column must be
   classified in those views; pgTAP `supabase/tests/03_vues_lisibles_test.sql` checks it.

Files never edited by hand:

- `src/lib/types.generated.ts` (run `npm run db:types` against a freshly reset local stack).
- `docs/brief.html` (edit `docs/phases/*.md` or `docs/template.html`, then `python docs/build.py`).
- `docs/reference/sources/*` (Lukasz's documents, byte for byte, `-text` in `.gitattributes`).
- A committed migration. Add a new file with the next free number, and check the number is
  free first: two files once shared `0704` (`HANDOFF.md` gotcha 6). **`0746` is next, not
  `0745`**: `0745_retours_box.sql` (and pgTAP `16_retours_box_test.sql`) already exist in
  commit `355d542` upstream, not yet in this copy ([docs/handover/README.md](docs/handover/README.md)).
- `dist/` and the PDFs in `docs/etiquettes/` are build outputs.

Production and data:

- **`main` is the default and live branch of this repo copy.** Production is not deployed
  from git: `deploy/deploy.sh` tars the working tree of whoever runs it, so uncommitted edits
  ship too. It packs the whole `deploy/` folder from disk, so gitignored local files there
  (for example `deploy/stock-j0.sql`, `deploy/stock-j0-*.out`) are uploaded to
  `/opt/lumecav/release/deploy/` as well. There is no CI. Always deploy from a clean,
  committed checkout. Once the seven upstream commits are merged, the next deploy also applies
  migration `0745` (wave 15): its report asks for the live dry run `deploy/rehearsal-0745.sql`
  first (`docs/wave15/lukasz-retours.md`, "Rehearse on the VPS, then deploy").
- **Never run anything against the VPS** (`ssh root@72.62.233.218 ...`, a tunnel, Studio,
  n8n) unless the human explicitly asks in this session, and never change production data
  without the owner's explicit yes. Never re-run `deploy/mise-en-service.sh` (it purged demo
  data once; it refuses on the real clock). Never run the J0 import again (done 2026-10-16;
  the file and `app.j0_stock` both refuse a second run). `deploy/nettoyage-test.sh
  --executer` is a real-data deletion. `deploy/stock-j0-local.sql` with
  `-v executer_local=1` (the 47 local bags, from `d372291`) is a one-time real-data write
  for the human to run; `deploy/rehearsal-0745.sql` (from `355d542`) runs against the live
  database too, even though it rolls back.
- **Re-importing an n8n workflow from the repo** (`deploy/n8n/importer-workflow.sh`,
  `deploy/woo-install.sh --reimporter`) replaces the settings typed in the n8n editor
  (`REGLAGES` in the `Réglages` or `Entrée` Code node) with the repo's defaults, and
  `importer-workflow.sh` also publishes the workflow. Check the live settings first
  ([docs/handover/configuration.md](docs/handover/configuration.md), section 7).
- Every VPS migration runs in **one transaction per file** (`deploy/remote-install.sh`), so a
  migration must not contain `create index concurrently`, `vacuum`,
  `alter type ... add value`, `alter system` or `create database`.
- The deploy refuses to migrate the live database when `/etc/lumecav/backup-pubkey.asc` is
  missing (it takes an encrypted dump first).

Secrets:

- No secret value is in this repo. Production secrets live on the VPS (root only:
  `/opt/lumecav/supabase/.env`, `/opt/lumecav/n8n/.env`, `/opt/lumecav/n8n/*.secret`/`*.jwt`,
  `/root/lumecav-comptes.txt`, n8n credentials) and in the offline `_HANDOVER` / `_SECRETS`
  package. Full list: [docs/handover/configuration.md](docs/handover/configuration.md).
- `.env.local` is gitignored. Never commit it, a `.env`, `deploy/stock-j0.sql`,
  `deploy/stock-j0-*.out`, `deploy/stock-j0-*.sql` (the last two patterns are gitignored only
  from `3f2c18b` and `d372291`, not yet here: add them to `.gitignore` if those files appear)
  or any `*.asc` key. Never paste a key, token or password into a doc, a commit or a command
  line.
- The local demo anon key, service key and seed password hardcoded in `public/dashboard.html`,
  `supabase/seed.sql` and `tests/*.test.ts` are the Supabase CLI's public local values,
  valid only against `127.0.0.1` (`HANDOVER.md` section 8).

Local environment gotchas (`HANDOFF.md`, `CLAUDE.md`):

- `edge:sync` copies into `/Saad/Lumecav/src/` inside the edge container because that path
  mirrors Saad's checkout `E:\Saad\Lumecav`. In any other folder, read the real path with
  `docker inspect supabase_edge_runtime_Lumecav --format '{{.Config.WorkingDir}}'` and copy
  there, otherwise the `parcours` function answers 503.
- `[analytics] enabled = false` in `supabase/config.toml` is required on Docker Desktop for
  Windows. Do not bump the Supabase CLI without checking its binary lands in
  `node_modules/supabase/bin/`.
- After `db reset`, storage may answer 502 until `docker restart supabase_kong_Lumecav`.
- Vitest runs files serially (`fileParallelism: false`): they share one local database.
- Process rule kept through every wave: after a fix, two independent read-only reviews
  (code correctness and fidelity to the mockup) before calling it done (`HANDOFF.md`).
- Writing rules: UI strings in French verbatim from the spec; docs in English; never the em
  dash character (`docs/verify.py` checks for it).

## Glossary

| Term | Meaning |
|---|---|
| LUMECAV | The warehouse company and also the role/login of the warehouse operator who receives parcels |
| CBDOO | The brand and online shop (`cbdoo.fr`); in the UI "En attente de CBDOO" means "waiting for someone at the company" |
| Lukasz, Karol, Gauthier, Jay, Admin | The six app roles (`role_app` enum): owner and decision maker; buying, pricing and after-sales; product naming and SEO; after-sales entries; technical admin. One account per role (`profil.role` is unique) |
| Commande (CMD-2026-NNN) | Supplier order. Statuses: Devis reçu, Vérifié, Payé, Expédié (optional), Réception en cours, Clôturée, Annulée |
| Devis / Facture / Avoir | Supplier quote / invoice / credit note |
| Fournisseur | Supplier |
| Ligne | One product line of an order |
| Réception (REC-2026-NNN), Colis | A received parcel; "Colis" is the LUMECAV menu entry (screen U) |
| Contrôle qualité, Pesée, Checklist | Quality control, weighing, the 12 (or 11) quality questions |
| Prêt à produire / Litige / Problème fournisseur / Retour fournisseur / Pas reçu | Line verdicts and Lukasz's dispute rulings |
| Nouveau produit, Nom proposé, Nom validé | A product never bought before, the name LUMECAV proposes, the name Gauthier or Lukasz validates |
| Fiche produit | WooCommerce product page record. Statuses: Caractéristiques remplies, Nom validé, Fiche rédigée, Photos OK, En ligne, Terminé |
| Réf. CBDOO | The product name/reference used in the CRM and on the shop; stock is keyed on it |
| Batch | Lot number of a line, carried on every bag |
| Sachet, Étiquette, S-NNNN | Bag, its label, its ID (S-0001 to S-0889 pre-printed J0 labels; S-1401 upward numbered by the CRM's counter; S-1401 to S-1447 are reserved for the 47 local bags of `d372291`, labels generated) |
| Local / Box | The local warehouse / the rented storage box. Bag places: Au box, En stock local, Vide |
| Mouvement | One row of the append-only stock ledger (13 types: Réception, Vente, Vente Box produit, Fin de sachet, Small bud, Trim, Annulation vente, Échantillon, Cadeau, Échange, Renvoi, Retour, Inventaire) |
| Théorique / Physique / Vendables / Écart | Ledger sum / sum of non-empty bags / sellable / the gap "nobody wrote" (`v_stock`) |
| Big bud, Small bud, Trim | The three product forms (`forme`) |
| Fin de sachet | End-of-bag answer on screen Scan ("Oui"/"Non") that closes a group of bags |
| J0 | The one-time opening stock import of the existing labelled bags (`deploy/stock-j0.md`); done 2026-10-16, its ledger rows carry the reference `J0 16/10/2026` |
| Réachat | Monthly rebuy table (Stock tab) |
| À ramener / Plan du box | Bags to bring back from the box on Monday and Thursday / the printed box sheet |
| Box produit | A bundle product made of several varieties |
| SAV | After-sales (Annulation vente, Échantillon, Cadeau, Échange, Renvoi) |
| Mon poste | "My station": the per-person task inbox and home page (screen Q) |
| Tâche | A task in Mon poste |
| Journal | Append-only audit log of every change (screen R, Lukasz and Admin) |
| Accès | The runtime-editable screen x role permission matrix (screen S) and the Comptes block |
| Parcours | The derived step list of one order (screen U) |
| Suivi | Order follow-up list (screen T) |
| Retour | The global undo button (undoes your last click) |
| Corriger cette étape | Per-step correction, available until the next step starts |
| En attente de Lukasz (LU-06, LU-13, LU-17, LU-18, LU-19, LU-20) | Panels for decisions the owner has not made yet |
| Jour suivant, horloge réelle | Simulated-clock "next day" button (dev only) / real calendar clock (production since 0720) |
| Veille | The server watchdog (`deploy/veille/lumecav-veille.sh`) |
| Sauvegarde / Exercice / Rapatriement | Backup / weekly restore drill / pull of backups to a laptop |
| Relance | Automatic reminder (steps 24, 25, 93) |
| aal1 / aal2 | Supabase session assurance level without / with a passed TOTP code |
| Wave, lane | A build iteration and one parallel work stream inside it (`docs/waveNN/`) |
| P0 to P3 | Gap priorities in `docs/gaps.md` |
| Spec v58, maquette 31, pipeline v10, maquette 06 | The owner's source documents (`docs/reference/sources/`) |
| Saad lane | The last lane of the spec: instructions for the developer. The successor inherits it |
