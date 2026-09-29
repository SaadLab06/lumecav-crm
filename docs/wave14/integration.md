# Wave 14, integration of the lanes' hand-offs

The eight build lanes (slack, woo, impression, scan, flow, comptes, ops, secu) could not edit
files they did not own, so each report ends with "Changes needed in files I do not own". This
pass applied every snippet whose target is code, SQL, a deploy script, an n8n workflow, an
edge function or a test, and leaves the documentation snippets to the docs pass.

This run resumed an interrupted integrator run. Every target was re-read and checked for its
snippet before anything was applied, so nothing is applied twice: the earlier run had already
landed almost every snippet, and this run verified each one against its report, fixed one
formatting defect, re-applied `0743_integration.sql`, synced the edge runtime and ran the
checks below. Nothing was run against the VPS; `supabase db reset` was not run (the
orchestrator's clean reset comes next); `src/lib/types.generated.ts` was not regenerated.

A completeness critic then found no missed snippet and two low-severity defects in snippets
applied verbatim: the Retour wording ignored messages the drain gave up on, and the Slack
watchdog check's "migration absente" arm was unreachable. Both are closed below (0743 and
`deploy/veille/lumecav-veille.sh`), each with a test proved red on the old shape.

## Applied

Each line: lane, snippet, target. "Merged" means two lanes' snippets touch the same file and
both intents hold.

### Database: `supabase/migrations/0743_integration.sql` (new, the only new number)

- slack F12, option A (owner default, wording only): `app.retour_refus` redefined from its
  latest body (0601, never redefined since). For an action whose `externe` is
  `un message Slack est parti`, the rows it queued (same `created_at`, the transaction
  timestamp) decide the text: one sent, `Impossible: un message Slack est parti` as before;
  else one still pending, `Impossible: un message Slack attend l'envoi`; else every one given
  up by the drain (`abandonne_le`: the backlog `app.slack_activer` skips, 8 failed tries, a
  channel never mapped), `Impossible: un message Slack était prévu, il ne partira pas`; else no
  row left (0731 purges sent and given-up rows after 90 days, never a pending one),
  `Impossible: un message Slack était prévu`. The lane's snippet only tested `sent_at`, so a
  given-up message kept "waiting" forever (completeness critic, applied in this run). The undo
  stays refused either way (option B needs Lukasz).
- slack F12, same intent: `public.retour()` (0601, never redefined since) had its own copy of
  the externe refusal (`'Impossible: %', v_a.externe`). It now raises
  `app.retour_refus(v_a)`, so the RPC and the top bar button (`retour_etat`) always give the
  same text. Only that line differs from 0601.
- slack, step 63 Journal text: `public.h_proposer_nom` (0300, never redefined since) writes
  `Caractéristiques remplies, thread Slack produit demandé` instead of `créé`. The body
  carries `search_path = public, pg_catalog`, which 0704 set on every function.
- Diffed against 0601 and 0300: only the marked lines differ. `create or replace` keeps
  owners and grants; the file is re-appliable and was applied to the local database with
  `docker exec -i supabase_db_Lumecav psql -U postgres -v ON_ERROR_STOP=1 -1`.
- `tests/lecture-ocr.test.ts` pinned the old wording: it now asserts the four cases
  (`attend l'envoi` from `retour()` and `retour_etat()` while the écart's message is queued,
  `est parti` once it is marked sent, `était prévu, il ne partira pas` once it is given up,
  `était prévu` once its rows are gone). With the lane's snippet put back in place of the
  new body, exactly the last two fail; the real file was then re-applied.

### Deploy scripts and n8n

- woo + comptes + ops, merged, `deploy/remote-install.sh`:
  - the per-function install blocks of comptes, woo-produit and verifier-fiche are **not**
    added: the ops lane's generic loop already copies every `supabase/functions/<name>/`
    with an `index.ts` (tests left out), as ops snippet 6 asks;
  - `functions` environment in the override heredoc: `N8N_WOO_URL`, `N8N_VERIF_URL`,
    `SHOP_HOSTS: ${SHOP_HOSTS:-cbdoo.fr,www.cbdoo.fr}` (woo); `N8N_LECTURE_SECRET` is shared
    by the three functions;
  - `auth` environment: `GOTRUE_PASSWORD_REQUIRED_CHARACTERS` (comptes snippet 2, the rule
    the CRM form and local config already enforce; new passwords only);
  - the post-start env check covers `GOTRUE_PASSWORD_REQUIRED_CHARACTERS`, `N8N_WOO_URL`,
    `N8N_VERIF_URL` and `SHOP_HOSTS`. This run rewrapped that `for` list onto continuation
    lines (the earlier run had left it as one line with runs of spaces; same words);
  - no JWT minting or role password is needed here: `slack-install.sh` and `woo-install.sh`
    sign their own NOLOGIN-role tokens.
- woo, `deploy/deploy.sh`: `VITE_WP_DRIVER=noop` kept (switch to `serveur` only at "Mise en
  service" step 3), with a comment saying so and that `VITE_SLACK_DRIVER` is inert since 0730.
  The ops lane's own changes (the verbose watchdog run at the end) stay.
- slack + woo, merged, `deploy/veille/lumecav-veille.sh`: `verif_slack` (reads the tables,
  never `public.slack_etat()`) and `verif_ventes_export` (n8n's SQLite read only, skipped when
  n8n, python3 or the volume is absent, a non-numeric answer is an alert, never a silent ok);
  both appended to `TOUTES` and to the header's "Checks:" list; `tests/veille.test.ts` pins
  the list (14 checks) and both functions' read-only shape. `verif_slack` probes for 0730
  (`to_regprocedure('app.slack_actif()')`) in a query of its own before the status query:
  the lane's single statement could never reach its "absent" arm, since Postgres resolves
  every function, table and column of a statement before it evaluates a CASE, so a database
  without 0730 would have raised an alert instead of the intended skip (completeness critic;
  harmless on the VPS, where remote-install.sh applies every migration before it installs
  the watchdog). The test now requires the separate probe and goes red on the old shape.
- flow + ops, `deploy/n8n/workflows/lecture-document.json`: the label schema's `transporteur`
  enum is `CHRONOPOST, COLISSIMO, GLS, DPD, UPS, DHL, MONDIAL RELAY, AUTRE, ''` (owner
  default); `tests/n8n-lecture.test.ts` holds it equal to `TRANSPORTEURS`.
- slack, `deploy/n8n/docker-compose.yml`: the network comment names the gateway container
  (`supabase-envoy:8000` here) instead of `kong`.
- slack + impression, merged, `deploy/mise-en-service.sql`: `sachet` counter kept and checked
  unchanged like `batch` (impression a to e); `app.slack_fil` in the TRUNCATE list;
  `app.slack_reglage`, `slack_canal`, `slack_membre` in the keep list (slack). The earlier run
  also classified the other wave 14 tables the fail-closed check would otherwise trip on:
  `app.webhook_ventes_jeton` (0736), `app.mdp_a_changer` (0740) and `app.veille` (0741) are
  kept, and the header lists them.
- ops, `deploy/slack-install.sh`: the "Alertes du serveur ... VEILLE_SLACK_WEBHOOK" line,
  printed once after the publish / not-published branch, so both paths show it.
- flow, `deploy/backup/lumecav-exercice.sh`: `pg_dump --lock-wait-timeout=30s` with the
  reason (the cross-process deadlock seen during the lanes' runs).

### Front end and domain

- secu 1, `src/components/TopBar.tsx`: `refusRetour`, `aria-describedby` on Retour, and the
  `span#raison-retour.raison-tel` as the last child of the tools, next to the comptes lane's
  "Mot de passe" button (both intents hold). `tests/telephone.test.ts` is now 24 of 24.
- secu 2 + flow 5, merged, `src/domain/parcours.ts`: `redige()` hands `livraisonAttendue` and
  `tracking` only to the `colis_attente` step (the payload leak to Gauthier), and
  `correctionPour` no longer offers "Corriger le nom" on a Clôturée order (mirror of 0733).
  Two tests in `tests/parcours.test.ts` (both directions for each). `npm run edge:sync` run
  after the change (the edge runtime container is stopped; `docker cp` still updates it, and
  the orchestrator's reset restarts it).
- secu 3, `src/hooks/commandes.ts`: `avoir_lisible` ordered by `created_at`, then `id`.
- secu 4, `src/components/MotDePasse.tsx`: `raisonTel={!nouveau}` on "Changer le mot de passe".
- secu 5 (optional, applied), `src/screens/reception/Receptions.tsx`: `raisonTel={false}` on
  "Aucune commande" (col 32), its twin "Relier à une commande" speaks for both.
- comptes 8, `src/components/Login.tsx`: "Mot de passe oublié ? Demandez à l'Admin de le
  réinitialiser." under the error line.
- flow 2, `src/adapters/ai.ts`: `interpreterEtiquette` keeps only a carrier
  `reception_transporteur_check` accepts (`transporteurReconnu`), so AUTRE or an unknown
  value no longer fails the whole label read.
- flow 4, `src/screens/commandes/NouvelleCommande.tsx`: the three B3 draft calls use `mutate`
  (the hooks already toast and reload on a refusal).
- woo, `src/screens/stock/Stock.tsx`: `DernierExport` ("Dernier export reçu : date (commande
  N)", orange once older than the last working day, "Aucun export reçu" when empty) under the
  LU-13 panel of the Ventes tab, shown once the query succeeded.
- scan 1, `src/screens/stock/Stock.tsx`: the Sac entamé label goes through `normaliserCode`
  (empty check, RPC and toast) and its input gets `autoComplete="off" spellCheck={false}
  autoCapitalize="characters"`.

## Checked, nothing to apply

- `src/components/index.ts`: the impression lane's exports are in; scan and ops say no change
  (ChampScan and AlertesServeur are imported by path).
- `src/hooks/produits.ts` and `src/components/Nav.tsx`: flow snippet 3 (K badge) was withdrawn
  by the flow lane (`chaineFicheArretee` no longer exists). Not applied.
- `supabase/functions/lire-document/index.ts`: only an anchor in the comptes snippet; it
  already turns any non-2xx from n8n into a 502 the CRM shows as "Service de lecture
  indisponible". Unchanged.
- `deploy/stock-j0.py`, `deploy/stock-j0.md`: no snippet targets them (the scan lane's own
  files, complete).

## Skipped, with the reason

- comptes 1, woo "function install loop": the named install blocks for comptes, woo-produit
  and verifier-fiche. Superseded by the ops lane's generic loop (ops snippet 6: do not merge).
  The comptes deploy blocker is closed by that loop.
- slack, `deploy/nettoyage-test.sql` (marked optional by the lane): deleting orphan
  `app.slack_fil` rows of deleted test lines. Harmless as they are (no foreign key, and a
  thread is only read for a pending message of its own line, deleted with it), and the script's inventory, fingerprint and exact-count checks
  cover `public` tables only: adding an `app` table there is a design change, not a snippet.
- woo, `VITE_WP_DRIVER=serveur`: deliberately not switched; it waits for the read-only
  WooCommerce key ("Mise en service" step 3).
- flow 3 (K badge, `produits.ts` and `Nav.tsx`): withdrawn by its lane.

## Doc snippets left for the docs pass

Exact texts are in each lane's report, section "Changes needed in files I do not own".

| Lane | Target file | What |
|---|---|---|
| slack | `deploy/README.md` | line 154 Adapters clause; line 172 gateway sentence (`supabase-envoy`, not `kong`); new "Envoi Slack" workflow paragraph |
| slack | `docs/integrations.md` | section 3.3, the first three bullets replaced by four |
| slack | `docs/gaps.md` | P0-1, P1-4, P3-5 |
| slack | `PLAN.md` | R9 (Realtime not used, tasks poll every 30 s) |
| slack | `HANDOFF.md` | gap lines, cron `lumecav_purge_historique` Sunday 04:30 UTC (0731), the slack-install.sh step |
| slack | `SECURITY_AUDIT.md` | role `lumecav_notif` and its revoke line |
| woo | `deploy/README.md` | three workflows paragraph (plus woo-install.sh finds the gateway and `--renouveler-jeton`); section 5 wording on page checks and WordPress |
| woo | `HANDOFF.md` | replace the stale `vente_webhook` note (lines 104-109) |
| woo | `CLAUDE.md` | deferred table, LU-13 row |
| woo | `docs/gaps.md` | P1-1, P0-6, P0-7, P1-2 |
| woo | `docs/integrations.md` | 2.1 row 100 (pull at the export), 2.2 step 84 |
| woo | `SECURITY_AUDIT.md` | `webhook_ventes`, the two edge functions, the rotation floor `iat_min`, secrets never on a command line, `p_id_verifie` browser-supplied |
| woo + impression | `docs/test-e2e/parts/02-steps-71-116.md`, then `python docs/test-e2e/build.py` | impression's 11-replacement script (S- bag IDs); regenerate GUIDE.md and guide.html after woo's edit too |
| impression | `HANDOFF.md` | P0-3 / P3-2 wave 14 line |
| impression | `docs/gaps.md` | P0-3 and P3-2 built; open item: sac entamé labels have no numbering source |
| scan | `docs/gaps.md`, `HANDOFF.md` | P1-12 done in the CRM, P2-5 hardware open; J0 tooling ready, blocked on Lukasz |
| scan | `docs/reference/sources/README.md` | at J0 time only: the returned workbook and its checksum |
| flow | `SECURITY_AUDIT.md` | F8 fixed by 0735 plus the client half |
| flow | `docs/gaps.md`, `HANDOFF.md` | P1-3, P1-10, P1-11, P3-3 (a, b), P3-7, F8, and the lane's 6 questions |
| comptes | `deploy/ACCESS.md` | the "Two-factor" paragraph |
| comptes | `deploy/README.md` | step 3b |
| comptes | `docs/gaps.md` | P1-5, P1-6 |
| comptes | `HANDOFF.md` | wave 14 line and the local-dev 2FA note (`VITE_MFA_DEV_OFF=1`) |
| ops | `deploy/README.md` | section 4 (three paragraphs, runbook steps 5 and 6 expected output); n8n section (importer-workflow.sh, the Mistral outage sentence) |
| ops | `deploy/ACCESS.md` | three "Technical logs" rows and the `--verbeux` line |
| ops | `HANDOFF.md`, `docs/gaps.md` | P1-7, P1-8, P1-9 and the open items |
| secu | `SECURITY_AUDIT.md` | section 7: W12-tel now **fixed** (TopBar landed, telephone.test.ts 24 of 24), and P3-4 dates closed end to end (the parcours payload fix landed) |
| secu | `docs/wave12/telephone.md` | known limit "Fixed in wave 14" for the top bar too (same commit as the audit flip) |
| all | `src/lib/types.generated.ts` | regenerate once (orchestrator) |

## Observation for a later pass (not a lane snippet)

- ops P1-9: n8n now answers 502 with `detail: 'Mistral HTTP <code>'`, but lire-document
  replaces a non-2xx body by `service de lecture HTTP 502` (it never echoes n8n's body), so
  the CRM shows "Service de lecture indisponible (service de lecture HTTP 502)", not the
  Mistral status the ops report quotes. Harmless; forwarding the whitelisted `detail` would
  need a change in lire-document.

## Checks

- `./node_modules/.bin/tsc --noEmit` (whole project): exit 0, no error.
- `./node_modules/.bin/eslint .` (whole project): exit 0, no finding.
- `bash -n deploy/remote-install.sh`: clean after the rewrap.
- `supabase test db`: 15 files, 1699 tests, `Result: PASS` (05_catalogue included: no new
  grant to authenticated), after 0743 was re-applied.
- `vitest run` (whole suite, 44 files, to cover every touched file and its neighbours):
  1132 passed, 17 skipped, 32 failed in 5 files. Every file covering a change of this pass is
  green: `parcours` 47, `telephone` 24 of 24 (the TopBar guard is green now), `veille` 32,
  `sauvegardes` 36 (2 opt-in skipped), `n8n-lecture` 44 (1 opt-in skipped), `ai-lecture` 54,
  `plan-box` 28, `scan-code` 56, `messages` 17, `cloture-retour` 13, `commandes` 45,
  `comptes` 47 (5 skipped: the edge runtime is stopped), `slack-envoi` 36, `ventes-woo` 9,
  `wordpress` 36; `lecture-ocr`'s two Retour wording tests pass (re-run on their own).
- The 32 failures (`inverses` 17, `lecture-ocr` 8 in "0719 correspondance fournisseur",
  `rls` 5 row counts, `stock` 2 seed figures, `video-reelle` setup) all come from leftover
  rows of an interrupted run on 2026-09-28 around 14:44, before this pass: `CMD-2026-014`,
  `CMD-2026-015` and `REC-2026-001` exist while `_compteur('commande_2026')` is 13 and
  `reception_seq` is empty (so `b1_creer` and `f_nouvelle` hit duplicate keys), and 60 bags
  of that hour add 60 to the `sachet` counts and 10000 g to AMNESIA. No failing test exercises a
  change of this pass. The orchestrator's clean `supabase db reset` removes them; this pass did
  not reset or hand-delete anything.
- Guards proved red: with the two `parcours.ts` fixes reverted, exactly the two new
  `tests/parcours.test.ts` cases fail (P3-4 payload, Clôturée correction); the file was then
  restored byte for byte (md5 checked).
- `npm run edge:sync` run after the `src/domain` change.
- After the critic's two fixes (this run): 0743 re-applied with `psql -1` (exit 0);
  `tsc --noEmit` exit 0; `eslint .` exit 0; `bash -n deploy/veille/lumecav-veille.sh` clean;
  `supabase test db` 15 files, 1699 tests, `Result: PASS`; vitest on the files that exercise
  Retour or the watchdog: `lecture-ocr` 32 passed (the four Retour wording cases included) and
  the same 8 "0719 correspondance fournisseur" debris failures as above, `veille` 32,
  `cloture-retour` 13, `retention` 9, `slack-envoi` 36, `telephone` 24.
- `verif_slack` run against the local database with its own `r` and `psql_db`: Slack off gives
  `ignore Slack éteint`; switched on inside a rolled-back transaction it gives `ok` with
  nothing waiting and `alerte Envoi Slack bloqué` with a row pending for an hour; a probe
  answering false gives `ignore migration 0730 absente`; a failing psql gives the alert
  `lecture du catalogue impossible`. `app.slack_reglage` and `app.slack_canal` are still
  empty afterwards.
- Guards proved red for the critic's fixes: the lane's `retour_refus` body applied from a
  scratch copy fails exactly the two new `lecture-ocr` cases (given up, no row), then the real
  0743 was re-applied and all four pass; the old single-query `verif_slack` fails the veille
  text test, then the script was restored byte for byte (md5 checked).
- No em dash in any changed or new file (scanned).
