# Architecture

How the pieces fit, in production and locally. Sources: `PLAN.md`, `HANDOFF.md`
("Architecture"), `deploy/README.md`, `deploy/remote-install.sh`, `deploy/Caddyfile`,
`deploy/n8n/docker-compose.yml`, `supabase/migrations/`, `supabase/functions/`.

## 1. Components

| Component | Where it runs | What it does |
|---|---|---|
| React single page app | Built by Vite on the deploying laptop, served as static files from `/srv/lumecav` on the VPS | The 21 screens. Talks only to the same origin (`/rest/v1`, `/auth/v1`, `/storage/v1`, `/functions/v1`) |
| Caddy 2 (container `lumecav-caddy`, `--network host`) | VPS, ports 80 and 443 | HTTPS with Let's Encrypt for `lume33.cloud`, security headers and CSP, serves the app, reverse-proxies the API paths to `127.0.0.1:8000` (`deploy/Caddyfile`) |
| Self-hosted Supabase (upstream docker compose in `/opt/lumecav/supabase`) | VPS, every port bound to `127.0.0.1` | Postgres 17 (`supabase-db`), GoTrue auth with TOTP (`supabase-auth`), PostgREST (`supabase-rest`), Storage (`supabase-storage`, bucket `fichiers`), edge runtime (`supabase-edge-functions`), Envoy gateway (`supabase-envoy`), Realtime, Studio |
| Edge functions (Deno) | `supabase-edge-functions` container, code under `/opt/lumecav/supabase/volumes/functions/` | `parcours`, `lire-document`, `comptes`, `woo-produit`, `verifier-fiche` (`supabase/functions/`) |
| pg_cron | Inside Postgres | `lumecav_jobs_quotidiens` 04:00 UTC daily, `lumecav_purge_historique` Sunday 04:30 UTC (`0720`, `0731`, `0732`) |
| n8n 2.40.5 and `n8n-runners` | VPS, `/opt/lumecav/n8n`, editor on `127.0.0.1:5678` only | OCR workflow (Mistral), Slack drain, WooCommerce lookup, page checks, sales export (`deploy/n8n/workflows/`) |
| Host cron scripts | VPS, `/opt/lumecav/bin/`, `/etc/cron.d/lumecav-*` | Backup 03:30 UTC, n8n backup 03:40 UTC, restore drill Sunday 05:15 UTC, watchdog every 10 minutes at minute 7 |
| Laptop pull task `LumecavBackupPull` | A Windows PC (was Saad's laptop; currently disabled) | Copies encrypted backups off the VPS daily (`deploy/backup/pull-backups.ps1`) |
| Production PC and phones | Warehouse | Chrome on a PC with the Zebra label printer and a keyboard-wedge QR scanner; phones for photos, opening videos and camera scans |

## 2. Runtime topology (production)

```mermaid
flowchart LR
  subgraph Users
    B["Browser on a PC or a phone"]
  end
  subgraph VPS["Hostinger VPS 72.62.233.218, Ubuntu 24.04"]
    C["Caddy lumecav-caddy, ports 80 and 443"]
    S["/srv/lumecav, the built app"]
    subgraph SB["Supabase compose, 127.0.0.1 only"]
      G["supabase-envoy gateway, port 8000"]
      A["supabase-auth GoTrue"]
      R["supabase-rest PostgREST"]
      ST["supabase-storage, bucket fichiers"]
      F["supabase-edge-functions"]
      DB[("supabase-db Postgres 17 with pg_cron")]
    end
    subgraph N8N["n8n compose"]
      N["n8n, 127.0.0.1 port 5678"]
      NR["n8n-runners"]
    end
    CR["host cron: backup, drill, watchdog"]
    BK[("/var/backups/lumecav")]
  end
  M["Mistral OCR API"]
  W["WooCommerce cbdoo.fr, read only"]
  SL["Slack API"]
  L["Laptop pull task, disabled"]

  B -->|HTTPS| C
  C --> S
  C -->|"API paths: auth, rest, storage, functions, realtime"| G
  G --> A
  G --> R
  G --> ST
  G --> F
  R --> DB
  A --> DB
  ST --> DB
  F -->|"caller JWT or service key"| G
  F -->|"webhooks lumecav/*"| N
  N -->|"via supabase-envoy:8000"| G
  N --> M
  N -.->|"when switched on"| W
  N -.->|"when switched on"| SL
  N --- NR
  CR --> DB
  CR --> BK
  L -.->|"ssh and sftp"| BK
```

Only ports 22, 80 and 443 are open (`deploy/ACCESS.md`). Studio, Postgres and n8n are reached
through an SSH tunnel. n8n joins the external Docker network `supabase_default` so it reaches
the API gateway and the gateway reaches n8n, without either leaving the box
(`deploy/n8n/docker-compose.yml`). The runners container sits only on the n8n network: workflow
code cannot reach the database or the CRM API.

Locally the same app runs against the Supabase CLI stack (`supabase start`, project id
`Lumecav`, API on `127.0.0.1:54321`), with the `fixtures` AI driver instead of n8n
(see [setup.md](setup.md)).

## 3. The core design rules

1. **The Parcours is derived, never stored** (`PLAN.md` section 0). `suivi()` in
   `src/domain/parcours.ts` walks an order, its receptions, its lines and their product
   sheets and emits the step list; `dispoDe()` marks each step yellow from current row state.
   Several steps can be yellow at once. Tables hold facts (dates, files, verdicts, statuses),
   never "which step are we on".
2. **One implementation, three runtimes.** `src/domain/` has no imports, so the same code runs
   in the browser, in the Deno edge function `parcours`, and in Vitest.
   `deploy/remote-install.sh` copies `src/domain/*.ts` next to the function as `_domain/` and
   rewrites the imports with `.ts` extensions.
3. **Writes go through RPCs only** (`0712_ecritures_par_rpc_seulement.sql`). Every business
   action is one `security definer` Postgres function, named after the mockup action and
   prefixed with its screen letter (`c_payer`, `h_valider_controle`, `m_scan_local`). One
   transaction each: lock, guard, write, bump `version`, Journal, notification, tasks,
   `action_log` with its inverse (`PLAN.md` section 3). The only direct table writes left are
   the line draft columns while an order is at `Devis reçu` (column grants, `0712`).
4. **No role literals** (decision C2): rights come from the `acces` matrix through
   `app.peut_voir(ecran)` / `app.peut_modifier(ecran)`; Admin short-circuits to true.
5. **Redaction is server side.** LUMECAV and Gauthier see other people's steps only as a bar
   "En attente de CBDOO". Supabase puts every user on the one `authenticated` database role, so
   column privileges cannot vary by app role; instead they read orders through the `parcours`
   edge function (which runs `redige()`) and the security definer views `commande_lisible`,
   `ligne_lisible`, `avoir_lisible`, which null money, who, when and file columns unless
   `app.peut_voir('A')` (`0705`, `0713`, `0742`).
6. **Stock is an append-only ledger** (`0725`): `public.mouvement`, 13 types each tied to one
   source; UPDATE/DELETE/TRUNCATE refused by trigger unless the transaction sets
   `app.purge = 'on'` (only `deploy/nettoyage-test.sql` and `deploy/mise-en-service.sql` do).
   Figures are computed once in the views `v_stock` and `v_reachat`.
7. **One business clock**: `app.aujourd_hui()` (`0010`, `0720`). On the simulated clock the
   date only moves with `jour_suivant()` (dev); on the real clock (`app.horloge.reel = true`,
   production since go-live) it is the Paris date and `jour_suivant()` refuses.

## 4. Data flows

### 4.1 An order from quote to stock

```mermaid
flowchart TD
  A1["B: Nouvelle commande<br/>quote or invoice read by OCR, steps 1 to 5"] --> A2["C: Vérifié<br/>Karol ticks the 4 checks"]
  A2 --> A3["C: Payé, proof of transfer<br/>batch and Réf. CBDOO generated"]
  A3 --> A4["C: Expédié, optional, tracking"]
  A4 --> B1
  A3 --> B1["F: Réception<br/>label photo read by OCR, opening video"]
  B1 --> B2["E and G: Relier à une commande<br/>samples, présent or absent, analysis"]
  B2 --> B3["H: Contrôle qualité<br/>weighing, checklist, bags, photo"]
  B3 -->|verdict| B4{"Prêt à produire?"}
  B4 -->|Litige| B5["I: Lukasz rules<br/>Prêt à produire, Problème fournisseur, Retour fournisseur"]
  B5 --> B6
  B4 -->|yes| B6["J: Imprimer les étiquettes, Zebra, S-1401 upward<br/>Tous les sachets sont étiquetés"]
  B3 -->|new product| C1["O and K: name proposed by LUMECAV<br/>Nom validé by Gauthier or Lukasz"]
  C1 --> C2["K: Fiche rédigée, Photos OK, prices proposed and validated<br/>En ligne, Terminé"]
  B6 --> D1["L: Emplacement local, répartition local and box"]
  D1 --> D2["M: Scan Au local<br/>L: Plan du box printed"]
  D2 --> E1["Sales export LU-13, off<br/>SAV on N, end of bag on M, daily alerts"]
  B6 --> CL["Clôturée when every line is settled<br/>new products named, samples evaluated"]
```

Order statuses (`statut_commande`): `Devis reçu` -> `Vérifié` -> `Payé` -> `Expédié`
(optional, never yellow) -> `Réception en cours` -> `Clôturée`, plus `Annulée`. Product sheet
statuses (`statut_fiche`): `Caractéristiques remplies` -> `Nom validé` -> `Fiche rédigée` ->
`Photos OK` -> `En ligne` -> `Terminé` (`CLAUDE.md`). The forward and reverse RPC of every
transition are tabulated in `PLAN.md` section 3. Closure (`verifier_cloture`) requires every
line settled, every batch named, every new `Prêt à produire` product `En ligne` or `Terminé`,
and every sample evaluation done (step 79).

### 4.2 Document reading (OCR)

```mermaid
sequenceDiagram
  participant U as Browser, AI driver n8n
  participant F as Edge function lire-document
  participant N as n8n workflow Lecture document
  participant M as Mistral OCR API
  U->>F: POST type, name, mime, base64 data, with the user JWT
  F->>F: checks the right on screen B, C or F with the caller JWT
  F->>N: POST webhook lumecav/lecture with header X-Lumecav-Secret
  N->>M: OCR call, credential mistral-key
  M-->>N: text
  N-->>F: 200 with the read fields, or 200 with erreur, or 502
  F-->>U: same answer, or 502, 503, 504 when the service fails
  U->>U: 200 fills the form, a 5xx shows Service de lecture indisponible
```

Sources: `supabase/functions/lire-document/index.ts`, `deploy/README.md` "n8n",
`src/adapters/ai.ts`. A document Mistral refuses answers 200 `{ erreur }` and is typed by hand;
a Mistral outage answers 502 and nothing is recorded (wave 14, P1-9). The function's worker
timeout is raised to 4 minutes by `remote-install.sh` because a read can take up to 100 s.

### 4.3 Redacted Parcours

```mermaid
sequenceDiagram
  participant U as Browser, LUMECAV or Gauthier
  participant P as Edge function parcours
  participant DB as Postgres
  U->>P: POST an order id, or a list request, with the user JWT
  P->>DB: reads the raw rows with the service key
  P->>P: suivi then redige strip files, who, when and amounts from steps not theirs
  P-->>U: step list where other people's steps say En attente de CBDOO
```

Every role asks the `parcours` function. When the function cannot be reached, roles without
the restricted view fall back to deriving the Parcours in the browser from the same module,
while LUMECAV and Gauthier get the error ("Parcours indisponible (HTTP ...)") instead of
unredacted data. Source: `supabase/functions/parcours/index.ts`, `src/hooks/transverse.ts`
(`useParcours`, `viaFonction`).

### 4.4 Undo ("Retour") and correction

- Every mutating RPC calls `app.tracer(...)`, which writes one `action_log` row with a narrow
  `inverse` patch (`{table, id, set, aussi, taches_fermer, taches_rouvrir}`) and, if the action
  queued something outward (a Slack message, printed labels), an `externe` reason.
- `retour()` takes the caller's newest un-annulled row, refuses with a reason ("Rien à
  annuler", "Impossible: quelqu'un d'autre a agi depuis", or the `externe` reason), checks the
  scope row's `version` under a lock, then `app.appliquer_inverse` applies the patch and writes
  a Journal row. `retour_etat()` runs the same checks so the button shows why it is grey
  (`PLAN.md` section 4.1, `0601`, `0743`).
- "Corriger cette étape" is different: it reads current state, is offered until the next step
  starts, and is not blocked by a sent message or someone else's action. 13 correctable
  states plus the last Scan answer (`PLAN.md` section 4.2, `correctionPour` in
  `src/domain/parcours.ts`).

### 4.5 Notifications (Slack drain, built and off)

```mermaid
sequenceDiagram
  participant RPC as Any business RPC
  participant DB as notification outbox table
  participant N as n8n Envoi Slack, every minute
  participant S as Slack chat.postMessage
  RPC->>DB: app.notifier in the same transaction as the business write
  N->>DB: rpc notif_reserver as role lumecav_notif, up to 20 rows, 5 minute lease
  N->>S: one post every 1.1 s with the bot token credential slack-bot
  N->>DB: rpc notif_marquer with Slack's answer
```

Nothing is sent until `select app.slack_activer(...)` runs on the VPS; kill switch
`update app.slack_reglage set actif = false;` (`0730_slack_envoi.sql`, `docs/wave14/slack.md`).
Tasks (`tache`) are created by the RPCs whatever Slack does: Mon poste is the real inbox and
polls every 30 s while visible (`src/hooks/transverse.ts`, PLAN.md R9: no Realtime).

### 4.6 WooCommerce (built and off)

- Step 84 lookup: browser -> `woo-produit` edge function (checks K right) -> n8n
  `lumecav/woo-produit` -> WooCommerce REST (read-only key, credential `woocommerce-lecture`).
  Without the key a link is saved with the ID `à retrouver`; the CRM never invents an ID
  (`fiche_produit.id_woo_verifie`, `0736`).
- Sales export (LU-13): n8n `ventes-export` (every 10 minutes 06:00 to 21:50 Paris time, cron
  `*/10 6-21 * * *`, plus a webhook `lumecav/ventes-export` for tests from the box) pulls
  orders marked exported and calls `rpc/vente_export_lot` as the NOLOGIN role
  `webhook_ventes` with a JWT signed on the box (`/opt/lumecav/n8n/ventes.jwt`, credential
  `lumecav-crm-ventes`). Ships in mode `arret` (`docs/wave14/woo.md`). It is imported but
  inactive on the VPS (wave 14 VPS step 7).
- Page checks (steps 85, 92): `verifier-fiche` -> n8n `lumecav/verification`; until switched on
  the sheet shows `Non vérifié` (`0737`, `src/domain/verifIa.ts`).

### 4.7 Backups and monitoring

```mermaid
flowchart LR
  DB[("supabase-db")] -->|"03:30 UTC pg_dump, gpg"| D["YYYY-MM-DD.dump.gpg"]
  VOL[("storage volume")] -->|"03:30 UTC one tar.gpg per new file"| MI["stockage mirror and nightly manifest"]
  N8[("n8n volume and .env")] -->|"03:40 UTC tar, gpg"| NB["n8n-YYYY-MM-DD.tgz.gpg"]
  D --> DR["Sunday 05:15 UTC restore drill<br/>exercice-YYYY-MM-DD.txt"]
  D --> P["laptop pull, disabled<br/>LumecavBackups folder, 60 days"]
  MI --> P
  NB --> P
  W["watchdog every 10 minutes<br/>14 checks"] --> BAND["app.veille_noter, Admin band in the CRM"]
  W --> SYS["syslog tag lumecav-veille"]
```

Encryption uses the public key `/etc/lumecav/backup-pubkey.asc`; the VPS cannot decrypt. The
private key (`lumecav-backup@local`) was on Saad's laptop only (`HANDOVER.md` section 8).
Details: `deploy/backup/restore.md`, [operations.md](operations.md) section 3.

## 5. External services and how they are called

| Service | Called by | How | Account / credential name |
|---|---|---|---|
| Mistral OCR | n8n workflows `lecture-document`, `verification-fiche` | n8n Mistral node | n8n credential `mistral-key` |
| WooCommerce `cbdoo.fr` | n8n `woo-produit`, `ventes-export` | WooCommerce REST, read-only key | n8n credential `woocommerce-lecture` (not created yet) |
| Slack | n8n `slack-envoi`; watchdog's own incoming webhook | `chat.postMessage`; webhook POST | n8n credential `slack-bot`; `VEILLE_SLACK_WEBHOOK` in `/etc/lumecav/veille.env` (empty) |
| Let's Encrypt | Caddy | HTTP-01 | automatic, certificate in Docker volume `lumecav_caddy_data` |
| Dead-man ping (healthchecks.io style) | watchdog | HTTPS GET | `VEILLE_PING_URL` (empty) |
| GitHub `github.com/supabase/supabase` | `remote-install.sh`, first install only | sparse `git clone` of `docker/` | none |
| Docker Hub images | compose files | `docker compose pull` | none |
| Hostinger | humans | hPanel | the Hostinger account holding the VPS and domain (owner unverified) |

## 6. Data model

All in schema `public` unless noted. Money is `numeric(12,2)`, prices per gram
`numeric(8,4)`, weights `numeric(10,3)` kg or integer grams, business dates are `date`
(`PLAN.md` section 1). Status values are the exact French strings.

| Area | Tables | Notes |
|---|---|---|
| Identity | `profil` (id = `auth.users.id`, `role` unique, `nom`), `acces` (`ecran` x `role` -> `niveau`) | `acces` Admin rows immutable by trigger; 126 rows (21 x 6) |
| Orders (A) | `fournisseur`, `commande` (id `CMD-YYYY-NNN`), `ligne` (uuid), `avoir` | jsonb: `commande.cases`, `comparaisons`, `probleme`; `ligne.checklist`, `caracteristiques`, `repartition`, `trouve` |
| Reception (B) | `reception` (id `REC-YYYY-NNN`), `echantillon`, `nom_propose` | `reception.lecture` holds the OCR read |
| Product sheets (C) | `fiche_produit` (1:1 with `ligne`) | `prix` jsonb over sizes 1, 4, 10, 20, 50, 100 g; `verif_ia`, `controle2`; `id_woo`, `id_woo_verifie` |
| Stock (D, E) | `sachet` (bag, id `S-NNNN` or legacy), `mouvement` (ledger, `n` identity), `reference` (one row per Réf. CBDOO), `fin_de_sachet`, `box_produit`, `box_composition`, `plan_box`, `vente_exportee`, `instruction_expedition`, `retour_attendu`, `retour_client` | `mouvement_v58` and `vente_v58` are the frozen v2-58 tables, read by nothing. Since J0 (2026-10-16) the VPS holds 885 bags S-0001 to S-0889 (all but S-0853 to S-0856) "Au box" with `plan_id = 'J0'` and their Box 1 / Box 2 slot verbatim in `sachet.emplacement`, plus one Inventaire `mouvement` per reference with `reference = 'J0 16/10/2026'` (`deploy/stock-j0.md`, newer copy) |
| Cross-cutting | `journal` (append-only), `tache` (unique open task per person/type/scope), `notification` (outbox), `action_log` (undo) | |
| Counters | `_compteur` (`commande_<year>`, `batch`, `fournisseur`, `sachet` starting at 1400 so the first CRM bag is S-1401) | no API access. The pending 47-bag file of `d372291` needs `sachet` at exactly 1400 and moves it to 1447 ([operations.md](operations.md) 6.5) |
| Views | `v_stock`, `v_reachat` (security invoker), `commande_lisible`, `ligne_lisible`, `avoir_lisible` (security definer, redacting) | |
| `app` schema | `horloge`, `slack_reglage`, `slack_canal`, `slack_membre`, `slack_fil`, `webhook_ventes_jeton`, `mdp_a_changer`, `veille`, `reglage_2fa`, plus the internal helper functions (`app.jl`, `app.tracer`, `app.notifier`, `app.peut_voir`, `app.ecrire_mouvement`, `app.jobs_quotidiens`, ...) | not exposed through PostgREST. Wave 15 (`0745`, commit `355d542`, not in this copy) adds `app.reglage_retour_box` (bcrypt hash of the **Annuler** code) and the RPCs `public.m_retours_box()` and `public.m_annuler_retour(p_sachet_id, p_code)`, which read and reverse `m_scan_local` rows of `action_log` |
| `lumecav_deploy` schema (VPS only) | `migrations (nom, quand)` | which migration files the VPS has applied |
| Storage | bucket `fichiers`, path `{entity}/{id}/{field}/{filename}` (e.g. `commande/CMD-2026-014/devis/...`), 50 MiB, 9 MIME types | `0709`, `0710`, `0714`; columns store the path, never a URL |

The 41 numbered spec fields and their columns: `PLAN.md` section 1.4. The full schema as a
TypeScript type: `src/lib/types.generated.ts`.

## 7. Security model

- Authentication: GoTrue email + password (12 characters with lower, upper and digit), signup
  disabled; TOTP factors. Sessions are aal1 until a TOTP code is passed (aal2).
- Authorisation: RLS forced on every table; SELECT policies on `app.peut_voir`; no write
  grants to `authenticated` except the line draft (`0712`); `anon` has no privilege at all
  (`0717`); `app` functions least-privilege (`0716`).
- aal2 gates (`app.exiger_aal2()`): Accès writes and `c_annuler` (`0715`), the account actions
  of the `comptes` function (`0740`), the watchdog band (`0741`). Mandatory enrolment at
  sign-in is a switch, off since `0744`.
- Technical roles: `lumecav_notif` (Slack drain, executes two functions only) and
  `webhook_ventes` (sales export, executes `vente_export_lot` only), both NOLOGIN, reached
  through PostgREST with JWTs signed on the box.
- Edge functions echo CORS only for allowlisted origins (`ALLOWED_ORIGINS`, else `SITE_URL` plus
  `http://localhost:5173` and `http://127.0.0.1:5173`).
- Caddy: HSTS, `X-Frame-Options DENY`, strict CSP (`script-src 'self'`), camera and
  microphone allowed for this origin only.
- Full audit and status: `SECURITY_AUDIT.md` sections 2, 6 and 7.
