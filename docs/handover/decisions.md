# Decisions, limitations and open work

Why the CRM is built the way it is, what it deliberately does not do, and what is left.
Sources: `PLAN.md` sections 0, 8, 9 and 10; `HANDOFF.md` ("Decisions already made", "How
this project is built", "The six deferred blockers", "The plan: what is left");
`SECURITY_AUDIT.md`; `docs/gaps.md`; the wave 14 reports' "Defaults" and "Known limits".
`HANDOFF.md` asks: do not relitigate a recorded decision without asking the owner.

## 1. Architecture decisions

| Decision | Why | Where |
|---|---|---|
| Faithful 1:1 rebuild of the owner's mockup (same 21 screens, French labels, flows, permission matrix) | The owner's acceptance bar: indistinguishable from the mockup except that data persists and is shared | `HANDOFF.md`, "What this project is" |
| The Parcours (step list) is derived from facts, never stored | Several steps can be "yellow" at once; one source of truth; no `current_step` to drift | `PLAN.md` section 0 |
| Pure `src/domain/` shared by browser, Deno edge function and tests | One implementation of the step rules, the verdict, the reminders; ESLint forbids imports there | `PLAN.md` risk R2 |
| Self-hosted Supabase in Docker on one VPS, no Supabase Cloud, no paid service at build time | Portable to a docker-compose with env-var changes only; owner's choice | `PLAN.md` A1, `HANDOFF.md` |
| Writes only through `security definer` RPCs, one per user action | One door per state change: guards, Journal, undo and tasks cannot be bypassed (audit finding H-1 proved direct PATCH/DELETE could) | `PLAN.md` section 3, `0712`, `SECURITY_AUDIT.md` H-1 |
| Redaction for LUMECAV and Gauthier enforced server side (edge function + redacting views), not by hiding markup | Supabase puts every user on one database role, so column grants cannot vary by app role; the client cannot render what it never received | `PLAN.md` section 1.6, `0705`, `0713`, `0742` |
| Two separate correction mechanisms: global "Retour" (undo stack in `action_log`, version check under lock) and per-step "Corriger cette étape" | Exactly as the spec defines them; the version check fixes a race the mockup could not handle | `PLAN.md` section 4 |
| Tasks deduplicated by a unique partial index | "Never two identical open tasks" becomes an invariant | `PLAN.md` section 1.3, C5 |
| Stock as one append-only ledger, figures computed in SQL views | Stock pipeline v10: nobody edits stock, mistakes are inverse rows; screens never recompute stock | `0725`, `docs/changelog.md` |
| Status ladders as native enums, other closed lists as `text` + check constraints | Enums give ordering; checks are easy to change when the spec moves | `PLAN.md` section 1.1 |
| jsonb for question sets and price grids (`checklist`, `cases`, `prix`, ...) | Most likely to change with the next spec; nothing queries one key | `PLAN.md` A6 |
| Adapters chosen by `VITE_*_DRIVER` | Local work without accounts; switching to real services is configuration | `PLAN.md` section 6 |
| n8n in front of every external API (Mistral, WooCommerce, Slack) | Keys stay in n8n credentials, never in the browser or the database; workflows can change without a CRM deploy | `deploy/README.md`, "n8n" |
| Nothing but Caddy on the internet; n8n, Studio and Postgres only through an SSH tunnel | Smallest attack surface; sales are pulled, so no public webhook is needed | `deploy/ACCESS.md`, `docs/wave14/woo.md` |
| No Realtime; Mon poste polls every 30 s while visible | Six users; no websocket or publication to maintain | `PLAN.md` R9 |
| A switchable business clock (simulated for dev and tests, real Paris date in production) | Reminders and alerts can be walked through locally with "Jour suivant" | `0010`, `0720` |
| Backups encrypted to a public GPG key; the VPS can encrypt but never decrypt | A compromised VPS does not expose the backups; the private key stays off the box | `SECURITY_AUDIT.md` M-5, `deploy/README.md` section 4 |
| Deploy by script from a laptop, migrations tracked in `lumecav_deploy.migrations`, encrypted dump before any migration, one transaction per file | Simple, no CI to run; a failed migration leaves nothing half applied | `deploy/remote-install.sh` |
| Supabase CLI pinned at 1.226.4 | `supabase@2.x` installs without its binary on that machine | `CLAUDE.md` |

## 2. Product decisions recorded with the owner

| Code | Decision | Source |
|---|---|---|
| C1 | The name commit buttons ("Choisir ce nom", "Proposer ce nom") stay LUMECAV-only although the task goes to Gauthier: the mockup is right | `PLAN.md` section 9 |
| C2 | No hardcoded role checks anywhere; the `acces` matrix gates everything. Jay seeded `modifier` on screen N, the only deviation from the mockup matrix | `PLAN.md` section 9 |
| C3 | `COEF_PRIX` dropped (dead in the mockup); prices typed by hand until LU-17 | `PLAN.md` section 9 |
| C4 | `Facture présente` kept at both order and line level; payment skips the per-line reset for invoice-first orders | `PLAN.md` section 9 |
| C5 | The late-parcel reminder is a no-op after the first task (unique index) | `PLAN.md` section 9 |
| C6 | Resolved by stock v10: écart = théorique minus vendables, logged without alert until LU-19 | `HANDOFF.md` |
| C7 | The product sheet steps are part of the order's Parcours, as in the mockup's `suivi(c)` (an open spec question: whether steps 81 to 99 belong on the order or on a separate track) | `PLAN.md` section 9 |
| C8 | Spec cross-references: trust the card bodies, not the stale "doublon N" ribbon | `PLAN.md` section 9, `CLAUDE.md` |
| A2 | Role is an authenticated identity, not a dropdown; a dev-only switcher re-authenticates | `PLAN.md` section 10 |
| A3 | One account per role (`profil.role` unique) | `PLAN.md` section 10 |
| R7 | Carriers: CHRONOPOST, COLISSIMO, GLS, plus DPD, UPS, DHL, MONDIAL RELAY (owner default 2026-09-28) | `PLAN.md` R7, `0732` |
| H-3 | Every role may use "Jour suivant" on the simulated clock; hidden and refused on the real clock | `SECURITY_AUDIT.md` section 6 |
| Wave 12 | The "who is next" block names the expected actor for every role, LUMECAV and Gauthier included (user decision 2026-09-26) | `HANDOFF.md` wave 12, `docs/wave12/noms-suivants.md` |
| Wave 14 defaults | Slack off until activated, backlog skipped; page checks honest "Non vérifié"; new bags from S-1401; one open reminder task per person; Admin resets passwords at aal2, never its own; server alerts only to Admin in the CRM; dates hidden from Gauthier and Jay | `HANDOFF.md`, "Owner defaults applied" |
| 0744 | Mandatory 2FA at sign-in switched off by default (user decision 2026-09-29); sensitive actions still need a code | `0744_2fa_facultative.sql` |
| J0 (2026-10-16) | Saad's defaults in place of Lukasz's answers: J0 dated 2026-10-16, every v3 label taken as stuck, Trim CTF Heaven left out (no invented weight in the append-only ledger), 47 unlabelled local bags and carton 4438 / resins as follow-ups, Fruity Jack and Lifter USA one product each with each bag keeping its batch, Emplacement stored verbatim in `sachet.emplacement` and not treated as the LU-06 box map. Imported the same day | `deploy/stock-j0.md`, "Decided by Saad 2026-10-16", in commits `3f2c18b` and `cd93db3` (not in this copy) |
| J0 scope | J0 counts labelled bags only (pipeline v10 column 20): unlabelled bags are reported by the tool, never inserted | commit `a092fed` message |
| The 47 local bags (2026-10-16) | Saad: full bags at their "Par produit" row's Grammage, name and batch, En stock local, numbered by the CRM's own counter S-1401 to S-1447 in row order, one Inventaire row per variety written the way `app.j0_stock` writes its rows (reference "J0 16/10/2026", author Lukasz); `l_sac_entame` not used (it fits an opened bag); no schema change | `deploy/stock-j0.md` "After J0: the bags Ramenés au local", commit `d372291` (not in this copy) |
| Wave 15 defaults (2026-10-16; Saad asked for sensible defaults without waiting for Lukasz) | Box-return history read from `action_log`, so six months deep (the Journal keeps the scans forever); a variety filter, no grouping; **Annuler** checks a code server side as a bcrypt hash, no rate limit or lockout on purpose (it stops a mistaken tap, not an attacker); the cancel itself cannot be undone with **Retour** (scan again instead); the "à ramener du box" badge removed from the Stock table (`355d542`) and then from the variety page too (`2cdf9ac`); the "À ramener" lists stay | `docs/wave15/lukasz-retours.md`, commits `355d542` and `2cdf9ac` (not in this copy) |

## 3. Process decisions (rules learnt from failures, `HANDOFF.md`)

1. Only the orchestrator resets or starts the shared local database; agents read freely and
   re-apply only their own migration. Two concurrent resets once wiped the schema.
2. A shared database is shared data: reset before any fidelity review.
3. Treat a clean `db reset` as the truth: incremental applies hide cross-migration
   dependencies and duplicate numbers.
4. Keep two independent review lanes after every fix wave: code correctness and fidelity to
   the mockup (with a table-header pass). Never self-approve.
5. A green suite is evidence about the layer it covers only; a new guard counts once seen red.
6. Order fixes by reachability, not severity: a partial fix can make a dormant bug live.

## 4. Known limitations

| Limitation | Detail | Source |
|---|---|---|
| Single server, no staging, no CI | One VPS; tests run on a laptop; deploy ships the working tree | `deploy/deploy.sh` |
| Off-box backups not running | Laptop pull disabled; backups only on the VPS until re-registered on a company PC | `HANDOVER.md` section 10 |
| Backup private key on one laptop, no passphrase | Losing it makes every encrypted backup unreadable | `HANDOVER.md` section 8 |
| Forced 2FA panels are enforced by the client | A modified client can skip the sign-in panels, not the server's aal2 gates; currently the switch is off anyway | `SECURITY_AUDIT.md` section 7 |
| Step 84 `p_id_verifie` comes from the browser | Records where the WooCommerce ID came from; not a server proof (internal users only) | `SECURITY_AUDIT.md` section 7 |
| A reset password's old access token stays valid up to one hour | GoTrue revokes sessions; PostgREST accepts issued tokens until expiry | `docs/wave14/comptes.md`, "Known limits" |
| Admin's own lost phone needs SQL on the VPS | No other account can modify Accès | `deploy/ACCESS.md` |
| No self-service password reset by email | Needs real addresses and SMTP | `docs/wave14/comptes.md` |
| One account per role, no user creation screen | A second warehouse person needs a schema change | `docs/gaps.md` P2-4 |
| No correction path for the opening video, présent/absent and sample evaluation (step 79) | Matches the mockup; step 79 gates closure | `PLAN.md` section 4.2 |
| Retour covers the order, not the reception, for actions spanning both | Acceptable because only LUMECAV touches a reception | `PLAN.md` R8 |
| Local Postgres 15 vs production 17 | `supabase/config.toml` `major_version = 15`; VPS dumps are PG 17 format and restore with the VPS `pg_restore` | `HANDOFF.md` plan item 3 |
| `edge:sync` path hardcoded to Saad's checkout | Must be adapted in another folder | `package.json`, `HANDOFF.md` |
| Stale wording in older docs | `deploy/ACCESS.md` and `deploy/README.md` section 3 still say TOTP is mandatory at sign-in (off since `0744`); `deploy/README.md` and `ACCESS.md` point at Saad's personal GitHub repo and laptop key; `docs/wave14/*.md` examples use the retired `sslip.io` address | `HANDOVER.md` section 10, item 12 |
| The newest J0 tool, the J0 record and wave 15 are not in this repo copy | Seven commits of 2026-10-16 (`a092fed`, `e3aa40f`, `3f2c18b`, `cd93db3`, `d372291`, `355d542`, `2cdf9ac`) exist only on Saad's machine and personal GitHub; here `HANDOFF.md` and `docs/changelog.md` still say J0 is not done, and migration number `0745` looks free although it is taken | [README.md](README.md) |
| `HANDOVER.md` status lines are dated | It says last commit `1ff8e61`, 59 commits, J0 from the v2-3 list (1393 bags) not done: the state of 2026-09-29 | [README.md](README.md) |
| The offline `_HANDOVER` zip of this project is older than GitHub | `Lumecav.zip` was built 2026-10-13, before the label v3 commits and J0 | [README.md](README.md) |

## 5. Open work, in order (`HANDOFF.md`, "The plan: what is left", updated)

| # | Work | Waits on |
|---|---|---|
| 1 | Access hand-over: the successor's SSH key on the VPS, the backup GPG private key, the Hostinger login, the n8n owner login, the CRM Admin account, the Mistral account, the GitHub repo | Saad, the owner (`HANDOVER.md` section 13) |
| 2 | Push the seven commits of 2026-10-16 (`a092fed`, `e3aa40f`, `3f2c18b`, `cd93db3`, `d372291`, `355d542`, `2cdf9ac`) to this repo, merged with `4e7c608` | Saad |
| 3 | J0 is done (2026-10-16). Check it on the live Scan screen (S-0001). Run the 47 local bags file (S-1401 to S-1447) **before any CRM label print** ([operations.md](operations.md) 6.5). Then the other follow-ups: Trim CTF Heaven S-0853 to S-0856 (weights, name, batch), carton 4438 and the resins ([operations.md](operations.md) 6.4) | the server holder (47 bags), Lukasz (weights, labels), then whoever enters them |
| 3b | Wave 15: run pgTAP `16_retours_box_test.sql` on a real local stack, the live dry run `deploy/rehearsal-0745.sql`, then deploy ([deploy.md](deploy.md) 6b) | developer, the owner's yes |
| 4 | Re-register the backup pull on a company PC, passphrase and offline copy of the private key | the owner |
| 5 | Retire `/root/lumecav-comptes.txt` once everyone changed their password | Admin, then the owner's yes |
| 6 | Switch-ons: Slack, WooCommerce ID lookup, sales export (J0 done; its `premiere_commande` and `exportees_avant_j0` must match the J0 count of 2026-10-16), page checks; Zebra settings on the production PC | Lukasz (accounts, keys, approvals) |
| 7 | The six deferred decisions LU-06 (box map), LU-13 (export inputs), LU-17 (pricing, "Pépé"), LU-18 (product swap, external CRM SAV webhook, which would need a public HTTPS address for n8n), LU-19 (shrinkage thresholds), LU-20 (photos and Drive) | Lukasz (`docs/gaps.md` P2) |
| 8 | Questions for Lukasz from the wave 14 reports: Retour option B for a queued Slack message, whether a returned new product still needs its name, new batch numbers after 4492, numbering of "sac entamé" labels, a category line on labels, the small bud option on an order line, non-stock products, export days, the scanner model and LUMECAV's phone | Lukasz (`HANDOFF.md`, "Left after wave 14"; each `docs/wave14/*.md`) |
| 9 | Fix the stale wording listed in section 4 | developer |
| 10 | Re-diff when Lukasz ships the next spec version | Lukasz, then developer |
