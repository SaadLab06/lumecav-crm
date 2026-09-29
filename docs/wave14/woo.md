# Wave 14, lane woo: WooCommerce ID, sales export, AI page checks

Gaps: **P1-1** (step 84, the CRM invented the ID produit WooCommerce), **P0-6** (LU-13, the
sales export), **P0-7** (simulation buttons on live), **P1-2** (steps 85 and 92 showed a green
OK nothing produced), and from **P3-3** only the hand-written `qui` lists of
`src/screens/produits/FichesProduit.tsx`. Plan: `docs/wave14/scout.json`. This run resumed an
interrupted one; the partial work in the tree was read, kept where right, and finished.

A review pass followed (two reviewers, 16 findings); what changed is in "Review fixes" at the
end, and the sections below describe the code as it now stands.

Everything is built **switched off by configuration**. Nothing reaches WooCommerce, n8n or
Mistral until the steps under "Mise en service" are done, and no screen shows a green OK that
no service produced.

## Defaults, reversible (owner's choices for this wave, applied here)

- AI page checks: honest `Non vérifié` now; the real check is built but off until Lukasz
  approves the Mistral cost (`Réglages` `ia: false` in the n8n workflow, and the workflow is
  imported inactive).
- Dates hidden from Gauthier and Jay: this lane adds no date to any screen they read.
- Nothing else of the wave's defaults applies to this lane.

## What was built, per gap

### P1-1: the CRM never invents an ID produit WooCommerce

- **Server (0736).** `fiche_produit.id_woo_verifie boolean not null default false`: every live
  row becomes "non vérifié" without any data rewrite. `k_fiche_redigee` and `k_lien_modifier`
  are dropped and re-created with a fourth argument `p_id_verifie boolean default false`. They
  accept a blank ID and store `NULL` ("ID produit WooCommerce à retrouver" in the Journal); an ID
  is stored verified only with `p_id_verifie = true`, any other ID is stored with
  `id_woo_verifie = false` (Journal `<ID> (non vérifié)`). A tab left open across the deploy
  sends the old 3-argument named call with its slug hash: it resolves to the same function and
  can never store a verified ID. The Retour inverse carries the flag. After `En ligne`,
  `k_lien_modifier` still lets an edit link (`post.php?post=`, `?p=`) be replaced by a
  `/produit/` address, and refuses everything else as before. The
  empty-link refusal now says `Lien fiche WordPress obligatoire`. New
  `k_id_woo_retrouve(p_ligne_id, p_id_woo)`: K and O modifier (Gauthier, Lukasz, Admin, via the
  access matrix, no role literal), any status as long as a link exists (live sheets are mostly
  En ligne or Terminé), Journal col 84 `ID produit WooCommerce retrouvé` (old value marked
  `(non vérifié)`), idempotent on the same ID. It then writes the export lines that waited on
  that ID ("Produit exporté non reconnu") to the variety a sale with that ID now reaches, the way
  `l_id_woo` (0728) does, closes the paste-the-ID tasks and notes `<ID> · n ligne(s) Vente
  écrite(s)` in the Journal; Retour is allowed unless a sale was written (then the stock line is
  corrected by an inverse line, as for `l_id_woo`). No uniqueness on the ID (a recycled page
  serves two batches).
- **Sales safety (0736).** `vente_export` and `app.refs_export` match a sale on
  `fiche_produit.id_woo` only when `id_woo_verifie`: an invented ID can no longer route a real
  sale to the wrong variety (the risk the scout found). An unverified ID behaves like an unknown
  product: the line waits "en attente" and Karol gets the paste-the-ID task.
- **Edge function `supabase/functions/woo-produit/`** (`logique.ts` pure, `index.ts` wiring,
  the comptes pattern). POST `{lien}` with the caller's JWT; K edit right asked of the access
  matrix; the link reduced to `{slug}` or `{id}` (product page, `?p=`, `post.php?post=`, all a
  draft has); host must be in `SHOP_HOSTS`; forwards to n8n with `X-Lumecav-Secret`. Answers
  200 `{id, statut, nom}`, 404 no product, 400 bad link or foreign host, 503 not configured
  (env missing, **or n8n's own 404 = workflow inactive**, never read as "no product"), 502 or
  504 on failure. Only whitelisted fields go back.
- **n8n `deploy/n8n/workflows/woo-produit.json`** (`LUMECAV · Produit WooCommerce (étape 84)`,
  id `LumecavWooProd84`, inactive): webhook (header auth `lumecav-webhook`), `Valider`,
  WooCommerce node product get by ID or getAll by slug (`status any`, limit 2, credential
  `woocommerce-lecture`, errors continue, always output), `Format CRM` (variation gives its
  parent, trash is not found, two products is a 502), respond. Never 200 on a failure.
- **Client.** `src/adapters/wordpress.ts`: the mockup's slug hash is gone.
  `resolveProductId` answers `trouve | introuvable | non_relie | lien_invalide`. Driver `noop`
  (default, live) never reaches WooCommerce: a valid link is `non_relie` ("à retrouver").
  Driver `serveur` calls `woo-produit`, 503 maps to `non_relie`. Both refuse a link outside
  the shop's hosts (`VITE_SHOP_HOSTS`, default `cbdoo.fr,www.cbdoo.fr`, checked on the live
  shop in docs/gaps.md), which keeps HEAD's refusal of foreign links.
  `normaliserLien` saves an `http://` link as `https://`; `estLienEdition` tells an edit link.
  `src/hooks/produits.ts`: `redigerFiche` and `modifierLien` (plain functions behind
  `useFicheRedigee` and `useLienModifier`) store the found ID with `p_id_verifie: true`, or
  `null` with `false`, and refuse on `introuvable` and bad links; new `useRetrouverIdWoo`;
  debounced `useResolutionWoo` for the live preview. `FichesProduit.tsx`: preview says `à retrouver plus
  tard : WooCommerce pas encore relié` (orange), the saved sheet shows `à retrouver` or the ID
  with an orange `(non vérifié)`, and `Retrouver l'ID produit WooCommerce` (col 84, Gauthier and
  Lukasz), greyed with its reason while no lookup can run. After `En ligne`, a sheet whose link
  is an edit link offers `Remplacer le lien d'édition par l'adresse de la fiche`. `.env.example` documents the drivers
  and `VITE_SHOP_HOSTS`.

### P0-6: the sales export (LU-13), built and at rest

- **Design: pull, not a WooCommerce webhook.** No public exposure, no domain needed, and it
  matches the v10 spec trigger (the morning export, never payment or status).
- **Least-privilege role (0736).** `webhook_ventes` NOLOGIN NOINHERIT, member of
  `authenticator`, `statement_timeout 60s`, usage on `public`, and EXECUTE on
  `public.vente_export_lot(jsonb)` **only** (no table, no other function). `app.est_webhook()`
  (service key or webhook_ventes) replaces the service-key-only check in
  `app.refuser_simulation_en_production` and in `vente_export`; it accepts a webhook_ventes
  token only when its `iat` is at or above `app.webhook_ventes_jeton.iat_min` (one row, read by
  nobody but this definer function), so a rotation revokes every older token. The service key
  never sits in n8n.
- **`public.vente_export_lot(p_commandes jsonb)` (new).** One call per poll:
  `[{commande, lignes: [...]}]`, every variety of the lot locked first in one sorted pass (same
  reason as 0729 L7), then `vente_export` per order inside its own savepoint: a bad order is
  rolled back alone and listed in `erreurs` with its SQL state, the others are written. An order
  already recorded line for line (the 0728 unique key: order, ID, grams, option) is counted in
  `deja` and skipped before the lock, so the work and the locks follow the new orders, not the
  30-day window each poll re-sends; it also stops a recorded line from being re-validated (a
  line that waited without grams, whose ID then became a known variety, used to fail its order
  on every poll). Refuses anything but a list and more than 2000 orders. Not granted to
  `authenticated` or `anon`.
- **n8n `deploy/n8n/workflows/ventes-export.json`** (`LUMECAV · Ventes exportées (LU-13)`, id
  `LumecavVentesExp`, inactive, timezone Europe/Paris, successes not stored). Two triggers:
  cron `*/10 6-21 * * *` and an internal webhook `lumecav/ventes-export` (header auth) for
  tests from the box. `Réglages` (Code) holds every value only Lukasz can give and ships
  `mode: 'arret'`; `essai` or `actif` with incomplete settings stops and says which. `Commandes
  WooCommerce` (HTTP Request, predefined `wooCommerceApi` credential `woocommerce-lecture`,
  `status=any`, `modified_after` = window start with `dates_are_gmt=true` (setting the export
  marker modifies the order, so a late export is still read), `_fields=id,number,status,
  date_created,meta_data,line_items` so no customer data enters n8n, pagination up to 50
  pages of 100). `Normaliser` (Code): keeps orders carrying the export marker, any status since
  (a cancellation after export is Jay's SAV, never automatic), not yet exported at J0
  (`premiere_commande`, the lowest order still unexported at the J0 count, plus the list
  `exportees_avant_j0` of the orders above it that were); grams read as integers from the
  variation attribute (`20 g`, `20g`, `20-g`, `20 G`, and `1 kg`, `1,5 kg`, `0.25kg` as 1000,
  1500, 250; `3,5 g`, `3.5 g`, `0 g`, `0,0005 kg` are errors, never rounded); `small bud`
  detected; duplicate lines summed; `ids_ignores` dropped; missing grams sent as null (the CRM
  decides: Box produit needs none, unknown waits, known variety refused); one bad line keeps the
  whole order out; 5000 orders read (the page cap) is a failure, nothing written; output in lots
  of 500 orders, one CRM call each. `Mode actif ?` gates the only CRM call
  (`<gateway>/rest/v1/rpc/vente_export_lot`: the file carries `http://kong:8000` and
  woo-install.sh rewrites it; credential `lumecav-crm-ventes`, full response, never error).
  `Bilan` adds up the lots' answers, answers the webhook 200 only when nothing failed (422 bad
  orders, 502 WooCommerce or CRM failure, or a lot without an answer) and ends a scheduled run
  red (`Stop and Error`) on any failure so the next poll retries and n8n shows it. In `essai`
  the webhook answer carries `envoi_essai`, every order that would have been sent.
- **`deploy/woo-install.sh` (new, VPS).** Signs once the 5-year JWT `{role: webhook_ventes}`
  with the stack's JWT_SECRET (python reads the secret from the .env, never on a command line),
  keeps it in `/opt/lumecav/n8n/ventes.jwt` (600). Finds the API gateway the way
  `slack-install.sh` does (the container publishing `127.0.0.1:8000`, Envoy on the VPS;
  `WOO_PASSERELLE` overrides) and checks the call from inside the n8n container with `node`
  fetch, the Bearer passed through the environment (`docker exec -e`), never argv (an empty
  list, writes nothing). Creates the n8n credential `lumecav-crm-ventes` (Custom Auth: `apikey`
  anon, `Authorization` Bearer JWT) through a pipe into the container, no host temp file; a
  `trap` removes the container copies whatever the exit. Imports the three workflows once each,
  inactive, `ventes-export` with its CRM address rewritten to the gateway, never overwriting an
  edited one (`--reimporter` to force). `--renouveler-jeton` signs a new token, imports it, then
  raises `app.webhook_ventes_jeton.iat_min` to its iat. The python and node pieces were run
  locally against the stack's PostgREST (HTTP 200 with the token, 401 with the anon key).
- **Client.** `EnAttenteDeLukasz` LU-13 now names what is really missing (read-only key, how
  WooCommerce marks an exported order, the grams attribute, then J0) and says, without tool
  names, that the CRM is ready to receive the sales and that nothing enters the stock until the
  export is connected. The `Dernier export reçu` line on the Ventes tab is a snippet
  for the impression lane (Stock.tsx), below.

### P0-7: simulation buttons on live

Done since 0724 and kept closed (scout evidence holds). This lane's change to
`app.refuser_simulation_en_production` lets `webhook_ventes` through the guard, but that role can
execute nothing but `vente_export_lot`; a signed-in person on the real clock is still refused
(`08_ventes_woo_test.sql`, last block; `tests/simulations-fermees.test.ts` still green). Nothing
built; the stale docs/gaps.md row is a snippet below.

### P1-2: the two AI page checks never show a fake green

- **Stage 1, server (0737).** `k_verif_ia` and `k_controle2` dropped and re-created as
  `(p_ligne_id, p_points, p_date default null, p_verifie default false, p_raison, p_acteur,
  p_non_verifies)`, returning the stored jsonb. Stored `{points, date, verifie, raison |
  non_verifies}`; the date is always `app.aujourd_hui()` (p_date ignored, as 0707 did). Not
  verified: Journal `Non vérifié : <raison>`, no Slack, no task, an open verif or controle2
  task stays open, Retour allowed. Verified with sub-checks not made (`non_verifies`): Journal
  `OK sauf, non vérifié : ...`, no Slack, and an open verif or controle2 task closes (reason
  `... relancé(e) : plus de point`): what is left unchecked is not Gauthier's or Karol's to fix.
  Points and clean OK keep the 0707 behaviour. On
  the real clock a signed-in person can record only "non vérifié"; a verified report needs the
  service key naming `p_acteur`, a person holding K modifier through `profil.role` and `acces`
  (`app.auteur_verification`, `app.peut_modifier_role`); `action_log.acteur` is that person,
  so Retour stays theirs. A person cannot sign for someone else. An old client sending the 0707
  shape now records "non vérifié".
- **Stage 1, client.** `src/domain/verifIa.ts` (`etatVerif`, `relancePossible`, `texteVerif`,
  the three reasons) is the only place deciding the colour: `ok` (green) only for `verifie ===
  true` with no point and nothing unchecked; `points`, `partiel` and `non_verifie` are orange
  (existing `.ecart` class) with Relancer. Rows written before wave 14 have no `verifie` and read
  `Non vérifié : vérification non faite`, so no data migration. `src/adapters/ai.ts`:
  `interpreterVerification` (only a 2xx `{ecrit: true, rapport}` whose report says verified with
  string points counts; 503 is "non configurée"; anything else "indisponible"; never throws);
  the n8n driver calls `verifier-fiche`. `src/hooks/produits.ts` `enregistrerVerif`: posts
  nothing when the function stored the report, otherwise records "non vérifié" with the reason,
  catches a throwing driver, and records a verified post the server refuses (the demo driver on
  the real clock) once more as "non vérifié", so the block always appears. `redigerFiche` and
  `terminerFiche` (behind `useFicheRedigee` and `useTermine`) never report a saved step as
  failed: a check that could not be recorded comes back as `avertissement`, shown as a toast
  (`Fiche rédigée, vérification non enregistrée : ...`), and the queries are refreshed.
- **Stage 2, built and off.** Edge function `supabase/functions/verifier-fiche/`: caller JWT,
  K edit right, reads the sheet with the caller's JWT, and without `N8N_VERIF_URL`, the secret
  or `SHOP_HOSTS` stores "vérification automatique pas encore branchée"; a link not https or
  outside `SHOP_HOSTS` (or with user info) stores "lien hors de la boutique" without calling
  n8n (an `http://` link on the shop's host says `lien enregistré en http (la vérification ne lit
  que l'adresse https)` instead); n8n's 404 (workflow inactive) is "pas encore branchée"; only a
  2xx `{verifie: true,
  points: string[]}` is stored verified (points capped at 20 x 300 chars); everything else
  "service de vérification indisponible". It writes with the service key naming the caller.
  n8n `deploy/n8n/workflows/verification-fiche.json` (`LUMECAV · Vérification fiche (étapes 85
  et 92)`, id `LumecavVerifFich`, inactive): `Entrée` holds `Réglages` (`hotes: []`, `ia:
  false`, `carrousel: ''`) and re-checks the input (https, host allowlist, no port, no user
  info); `Page produit` and `Page d'accueil` fetched as text, full response, **no redirect
  followed**, 20 s; `Contrôles` runs the deterministic checks of card 92 (point 1 published,
  2 name equals Réf. CBDOO, 3 at least one photo with "origine Drive (LU-20)" always listed as
  not checked, 4 every validated variation price, 6 WooCommerce ID when verified in the CRM,
  7 carousel once a marker is set) and, while `ia` is false, a French health-word scan whose
  hits are listed under `non_verifies` as `allégation santé à relire : « mot »` (a word is not
  a claim: no point, no Slack, no task); with `ia: true` it
  sends the decoded description and Caractéristiques to Mistral chat (`mistral-small-latest`,
  temperature 0, strict JSON schema: spelling, consistency, health claims) and `Fusion` merges;
  any Mistral or page failure answers 502. At step 85 a 404 page is "page pas encore publiée";
  at step 92 it is a point. With `ia: false` spelling and consistency are reported "non
  vérifié" by name, never OK.

### P3-3 (part): no hand-written `qui` list in FichesProduit.tsx

`QUI_CLIC_FICHE` (exported from `FichesProduit.tsx`, since `src/domain/prix.ts` belongs to
another lane) is one table keyed by the RPC each button calls, holding exactly the pre-wave-14
lists; all 14 buttons read it (13 before, plus `k_id_woo_retrouve`). `tests/verif-etat.test.ts`
holds every forward arc's `acteurs` inside its entry and forbids `qui={[` in the screen.

## Files

Created: `supabase/migrations/0736_ventes_woo.sql`, `supabase/migrations/0737_verif_ia.sql`,
`supabase/tests/08_ventes_woo_test.sql`, `supabase/tests/14_verif_ia_test.sql`,
`supabase/functions/woo-produit/{index,logique}.ts`,
`supabase/functions/verifier-fiche/{index,logique}.ts`,
`deploy/n8n/workflows/{ventes-export,woo-produit,verification-fiche}.json`,
`deploy/woo-install.sh`, `src/domain/verifIa.ts`, `tests/n8n-ventes-export.test.ts`,
`tests/ventes-woo.test.ts`, `tests/wordpress.test.ts`, `tests/ai-verif.test.ts`,
`tests/verif-etat.test.ts`, `tests/fixtures/woo/{n8n.ts,commandes-exportees.json,
page-produit.html,accueil.html}` (synthetic, labelled as such), this report.
Changed: `.env.example`, `src/adapters/{wordpress,ai,index}.ts`, `src/hooks/produits.ts`,
`src/screens/produits/FichesProduit.tsx`, `src/components/EnAttenteDeLukasz.tsx`,
`docs/test-e2e/parts/02-steps-71-116.md` (steps 84, 85, 91-92, Phase E intro, LU titles).
`tests/ai-lecture.test.ts` needed no change (53 pass).

## Migrations: every object created or redefined

`0736_ventes_woo.sql` (re-appliable):
- table `public.fiche_produit`: `add column if not exists id_woo_verifie` (+ comment).
- dropped (0401/0707, 3 arguments) and re-created with a fourth argument `p_id_verifie boolean
  default false`: `public.k_fiche_redigee(uuid,text,text,boolean)`,
  `public.k_lien_modifier(uuid,text,text,boolean)` (bodies from 0707; exactly one of each
  remains, so PostgREST resolves the old 3-argument named call to them).
- new: `public.k_id_woo_retrouve(uuid,text)` (also writes the export lines waiting on the ID).
- role `webhook_ventes` (created if missing; granted to `authenticator`; `nologin`;
  `statement_timeout 60s`; usage on schema public).
- new table `app.webhook_ventes_jeton` (one row, `iat_min bigint default 0`; no privilege for
  public, anon, authenticated or service_role).
- new: `app.est_webhook()` (SECURITY DEFINER, reads the rotation floor).
- redefined from 0724: `app.refuser_simulation_en_production()`.
- redefined from 0729: `app.refs_export(jsonb)`, `public.vente_export(text,jsonb)`.
- new: `public.vente_export_lot(jsonb)` (skips orders already recorded line for line).

`0737_verif_ia.sql` (re-appliable):
- `app.peut_modifier_role(role_app,character)`: also created by `0740_comptes_2fa.sql`; body,
  grants and comment are now identical character for character in both files, so either order
  leaves the same object.
- new: `app.auteur_verification(boolean,uuid)`, `app.rapport_verification(text[],boolean,text,text[])`.
- dropped and re-created (signature grows, returns jsonb): `public.k_verif_ia`,
  `public.k_controle2` (the 3-argument 0707 versions are gone; exactly one of each remains). A
  verified report with no point closes an open task even when some sub-checks were not made.

Both applied to the local stack with `docker exec -i supabase_db_Lumecav psql -U postgres -v
ON_ERROR_STOP=1 < ...` (no `supabase_migrations` insert).

## Grants to authenticated

- `public.k_id_woo_retrouve(uuid,text)` (new).
- `public.k_fiche_redigee(uuid,text,text,boolean)` and
  `public.k_lien_modifier(uuid,text,text,boolean)` (re-created; the 3-argument versions they
  replace were granted to authenticated since 0401).
- `public.k_verif_ia(uuid,text[],date,boolean,text,uuid,text[])` and
  `public.k_controle2(uuid,text[],date,boolean,text,uuid,text[])` (re-created; the old
  signatures were granted too).
- Not to authenticated: `vente_export_lot` (service_role, webhook_ventes), every new `app.*`
  function (service_role only), the table `app.webhook_ventes_jeton` (nobody).
  `supabase/tests/05_catalogue_test.sql` stays green.

## Tests, and how each guard was proved red

The figures below are the first pass; the review pass (see "Review fixes") brought the lane's
files to: pgTAP 08 83 tests, 14 53 tests; vitest n8n-ventes-export 34, wordpress 36, ai-verif
54, verif-etat 11, ventes-woo 9 (144). Full `supabase test db` after the review pass: 15 files,
1690 tests, all ok (05_catalogue included). Full vitest: 1140 pass, 9 skipped, 1 failure in
`tests/telephone.test.ts` (TopBar.tsx, the comptes lane's file in progress).

pgTAP (first pass, full `supabase test db`: 15 files, 1621 tests, **PASS**):
- `08_ventes_woo_test.sql`, 54 tests, rolled back. Red runs, each in one transaction that
  restored the old body then ran the file: 0707 `k_fiche_redigee`/`k_lien_modifier` -> tests 3-5
  fail (a link without an ID refused); 0729 `vente_export`/`refs_export` + 0724 guard -> tests
  27, 28, 29, 32, 41, 43, 44, 45 fail and the real-clock webhook call errors `Simulation
  désactivée en production`; `grant execute on vente_export` and `select on journal` to
  webhook_ventes -> tests 35, 36, 47, 48 fail.
- `14_verif_ia_test.sql`, 45 tests, rolled back. Red runs: 0707 bodies -> the new named
  arguments do not exist; `auteur_verification` without the real-clock check -> 23, 24, 25, 36
  fail (a person stores a verified report); unverified report allowed to close the task -> 8, 13
  fail.

Vitest (123 new tests, all pass; full suite 1001 pass, the 3 failures are in
`tests/scan-code.test.ts` and `tests/telephone.test.ts`, other lanes' work in progress):
- `n8n-ventes-export.test.ts` 24, `wordpress.test.ts` 34, `ai-verif.test.ts` 46,
  `verif-etat.test.ts` 11, `ventes-woo.test.ts` 8 (real PostgREST with a locally signed
  webhook_ventes JWT; writes nothing).
- 18 mutations, each applied alone then restored byte for byte, all turned the file red:
  fractional grams rounded (this one first stayed green: `3,5` was already caught by `Number`;
  a `3.5 g` / `0 g` / `2.0g` case was added, then red), export marker ignored, workflow shipped
  in mode actif, CRM failure answered 200, the HEAD slug hash back under src/, n8n's inactive 404
  read as "no product", noop driver answering an ID, foreign host accepted,
  `interpreterVerification` trusting any stored report, a 2xx without `verifie` counted, the hook
  posting after the function wrote, workflow shipped with a host, redirects followed, step 85 on
  a 404 page, legacy row read OK, green OK from the points length, a hand-written `qui` list, an
  actor dropped from `QUI_CLIC_FICHE`.
- Existing files re-run green: ai-lecture 53, prix 47, parcours 45, inverses 17 (the `9001` ID
  case), simulations-fermees 7, stock 74.

Edge runtime smoke (no Deno on this laptop): a throwaway `edge-runtime v1.65.3` container on the
stack's network served both functions (the comptes recipe). `woo-produit`: 401, 403 (Jay), 400,
503 (not configured). `verifier-fiche`: 401, 403, 400, 404, then end to end against a stub n8n:
a verified report stored through the service key with `action_log.acteur` = Gauthier, a foreign
host stored "lien hors de la boutique" without calling n8n (stub log shows one call), step 92 on
a sheet not Terminé answered 409. Scratch rows deleted, container removed.

Node configs of the three workflows validated with the n8n schema validator (all valid).
Typecheck and eslint clean on every file of the lane.

## Mise en service (VPS)

No ssh from this lane. Order:

1. Deploy as usual (`deploy.sh`, ops lane): applies 0736 and 0737; with the remote-install
   snippet below it installs `woo-produit` and `verifier-fiche` and their env. Live at once:
   step 84 saves links "à retrouver", old IDs read "(non vérifié)" and are ignored by sales;
   steps 85 and 92 show orange `Non vérifié : vérification automatique pas encore branchée`
   (or `service de vérification indisponible` if the functions are not installed yet); old
   green OKs read `Non vérifié : vérification non faite`. A browser tab left open since before
   the deploy keeps working: its step 84 saves its invented number as `(non vérifié)`, never as
   a verified ID. Ask everyone to reload the CRM after the deploy all the same.
2. Once, after that deploy: `ssh root@72.62.233.218 bash /opt/lumecav/release/deploy/woo-install.sh`
   (JWT, gateway found, credential `lumecav-crm-ventes`, three workflows imported inactive with
   the gateway's address). Expect the lines `http://supabase-envoy:8000` (or the name of the
   container publishing 127.0.0.1:8000) and `n8n atteint vente_export_lot avec le JWT
   webhook_ventes (HTTP 200, rien écrit)`.
3. When Lukasz gives the read-only WooCommerce key (Settings > Advanced > REST API, permission
   Read, dedicated user): in the n8n editor (SSH tunnel) create the credential
   `woocommerce-lecture` (WooCommerce API, URL `https://cbdoo.fr`), then publish `LUMECAV ·
   Produit WooCommerce (étape 84)` (`docker exec n8n n8n publish:workflow
   --id=LumecavWooProd84`, then `docker restart n8n`, as for lecture-document), then deploy with
   `VITE_WP_DRIVER=serveur`. Gauthier or Lukasz press `Retrouver l'ID produit WooCommerce` on
   each live sheet (no data fix on the VPS).
4. Sales, only after J0 and Lukasz's answers: edit `Réglages` of `ventes-export` (mode
   `essai`, `boutique`, `marqueur_cle`/`marqueur_valeur`, `premiere_commande` = the lowest
   order number still not exported at the J0 count, `exportees_avant_j0` = the numbers above it
   already exported at J0, `ids_ignores`, `cle_grammes`), publish. On the J0 morning, one essai
   run lists in `envoi_essai` every marked order of the window: the ones at or above
   `premiere_commande` go into `exportees_avant_j0`. Then for a week compare the essai answer
   with the manual export. The shared secret goes to curl on stdin, never on its command line:
   `{ printf 'X-Lumecav-Secret: '; cat /opt/lumecav/n8n/lecture.secret; } | curl -s -X POST -H @-
   http://127.0.0.1:5678/webhook/lumecav/ventes-export` (field `envoi_essai`). Then
   `mode: 'actif'` with Lukasz's go. Kill switch: `mode: 'arret'`, or unpublish, or
   `revoke webhook_ventes from authenticator;`.
5. Page checks: `Réglages` of `verification-fiche` `hotes: ['cbdoo.fr', 'www.cbdoo.fr']`, and
   `ia: true` only once Lukasz approves the Mistral cost; publish `LumecavVerifFich`. Without
   `ia` the report lists spelling and consistency as not checked (orange), never OK.

Rotate the sales JWT: `bash /opt/lumecav/release/deploy/woo-install.sh --renouveler-jeton`. It
signs a new token, imports it into the credential, then raises `app.webhook_ventes_jeton.iat_min`
to its iat: every older token, a leaked copy included, is refused by the database from then on.
Deleting `ventes.jwt` alone revokes nothing. Immediate stop for every webhook_ventes token:
`revoke webhook_ventes from authenticator;`.

## Changes needed in files I do not own

**deploy/remote-install.sh** (ops lane). After the lire-document install block:

```bash
# woo-produit (step 84) and verifier-fiche (steps 85, 92) import only ./logique.ts next to
# them (wave 14, docs/wave14/woo.md): a plain copy of the two files.
for f in woo-produit verifier-fiche; do
  log "Installing the $f edge function"
  fn=$SB/volumes/functions/$f
  rm -rf "$fn" && mkdir -p "$fn"
  cp "$REL/supabase/functions/$f/index.ts" "$REL/supabase/functions/$f/logique.ts" "$fn/"
done
```

In the `docker-compose.override.yml` heredoc, under `functions: environment:` (the n8n workflows
are imported inactive, so these URLs answer 404 and the functions say "pas encore relié" /
"pas encore branchée" until they are published):

```yaml
      N8N_WOO_URL: http://n8n:5678/webhook/lumecav/woo-produit
      N8N_VERIF_URL: http://n8n:5678/webhook/lumecav/verification
      SHOP_HOSTS: ${SHOP_HOSTS:-cbdoo.fr,www.cbdoo.fr}
```

In the env check loop, add `supabase-edge-functions:N8N_WOO_URL`:

```bash
for c in supabase-auth:GOTRUE_PASSWORD_MIN_LENGTH supabase-edge-functions:N8N_LECTURE_URL supabase-edge-functions:N8N_WOO_URL; do
```

**deploy/deploy.sh** (ops lane): nothing now; keep `VITE_WP_DRIVER=noop` until mise en service
step 3, then change it to `VITE_WP_DRIVER=serveur` in the vite build line.

**src/screens/stock/Stock.tsx** (impression lane), LU-13 health line. In `OngletVentes`, right
after `<EnAttenteDeLukasz code="LU-13" />`:

```tsx
      <DernierExport liste={liste} />
```

and next to `OngletVentes` (imports `useAujourdhui` from `@/hooks/horloge` and the
`VenteExporteeRow` type from `@/hooks/stock` if not already there):

```tsx
/** The last working day before `iso` (Monday gives Friday). */
function dernierJourOuvre(iso: string): string {
  const d = new Date(iso + 'T12:00:00Z');
  do {
    d.setUTCDate(d.getUTCDate() - 1);
  } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d.toISOString().slice(0, 10);
}

/** LU-13 health line (wave 14, docs/wave14/woo.md): the most recent exported sale. */
function DernierExport({ liste }: { liste: readonly VenteExporteeRow[] }) {
  const aujourdhui = useAujourdhui().data ?? '';
  const dernier = liste[0]; // useVentesExportees orders by created_at desc
  if (!dernier) return <p className="small muted">Aucun export reçu</p>;
  const ancien = aujourdhui !== '' && dernier.date < dernierJourOuvre(aujourdhui);
  return (
    <p className={ancien ? 'small orange' : 'small muted'}>
      Dernier export reçu : {dernier.date} (commande {dernier.commande})
    </p>
  );
}
```

**deploy/README.md**, n8n section, after the lecture-document paragraph:

> **Wave 14, lane woo (docs/wave14/woo.md).** Three more workflows, imported inactive by
> `deploy/woo-install.sh` (run once after the deploy that applies 0736): `LUMECAV · Produit
> WooCommerce (étape 84)` (`LumecavWooProd84`, webhook `lumecav/woo-produit`, called by the
> `woo-produit` edge function), `LUMECAV · Vérification fiche (étapes 85 et 92)`
> (`LumecavVerifFich`, webhook `lumecav/verification`, called by `verifier-fiche`) and
> `LUMECAV · Ventes exportées (LU-13)` (`LumecavVentesExp`, every 10 minutes 06:00 to 21:50,
> plus webhook `lumecav/ventes-export` for tests from the box). Credentials:
> `lumecav-webhook` (existing), `woocommerce-lecture` (WooCommerce API, read-only key, by hand
> when Lukasz gives it), `lumecav-crm-ventes` (created by woo-install.sh: anon key plus the
> `webhook_ventes` JWT kept in `/opt/lumecav/n8n/ventes.jwt`), `mistral-key` (existing). Each
> workflow's `Réglages` node holds what only Lukasz can give; `ventes-export` ships in mode
> `arret`. No public webhook is needed: sales are pulled.

In section 5, replace "the two page checks (steps 85, 92) still use fixtures" by "the two
page checks (steps 85, 92) go through `verifier-fiche` and say `Non vérifié` until the n8n
workflow is published (docs/wave14/woo.md)", and "WordPress is a no-op" by "WordPress is not
read until the read-only WooCommerce key exists; step 84 saves the link with the ID `à
retrouver`".

**HANDOFF.md**: replace the stale wave 12 note on `vente_webhook` (lines 104-109) with:

> Sales (LU-13): since wave 14 the n8n workflow `ventes-export` pulls WooCommerce orders
> marked exported and writes them through `vente_export_lot` as the role `webhook_ventes`
> (0736). Installed at rest (mode `arret`); needs the read-only WooCommerce key, the export
> marker, the grams attribute, J0 and Lukasz's go (docs/wave14/woo.md, "Mise en service").
> Step 84 never invents an ID (`fiche_produit.id_woo_verifie`, only verified IDs match sales);
> steps 85 and 92 show `Non vérifié` until `verifier-fiche` and its workflow are switched on.

**CLAUDE.md**, deferred table, LU-13 row:

> | LU-13 | The read-only WooCommerce key, how an exported order is marked, the grams attribute (CRM side and the n8n workflow exist since wave 14, at rest) | Sales reaching the ledger, the local-stock-shortfall alert |

**docs/gaps.md**: P1-1 -> built (0736, woo-produit, woo-produit.json; waits for the key);
P0-6 -> built at rest (0736 `webhook_ventes` + `vente_export_lot`, ventes-export.json; waits for
Lukasz and J0); P0-7 -> done (0724, re-checked wave 14; the Stock.tsx:358/385 references are
stale, the buttons no longer exist); P1-2 -> stage 1 done (0737, no fake green), stage 2 built
and off (verifier-fiche, verification-fiche.json; waits for the Mistral approval, the carousel
marker and LU-20).

**docs/integrations.md**: 2.1 row 100 still describes the v2-58 paid webhook with
cancellations; replace by "pull at the export (n8n `ventes-export`, `vente_export_lot`),
cancellations are Jay's SAV only". 2.2 (step 84): "WooCommerce REST product lookup through
`woo-produit` and n8n; without the key the link is saved `à retrouver`".

**docs/test-e2e/GUIDE.md and guide.html** are generated: run `python docs/test-e2e/build.py`
after this lane's edit of `parts/02-steps-71-116.md`.

**SECURITY_AUDIT.md** (secu lane), for the record: new NOLOGIN role `webhook_ventes` (EXECUTE on
`vente_export_lot` only, pgTAP 08 and tests/ventes-woo.test.ts hold it); two edge functions
(`woo-produit`, `verifier-fiche`) that check the caller's K right with the caller's JWT, fetch
only allowlisted hosts over https (no redirects, in n8n too) and never return raw upstream
bodies; `verifier-fiche` writes with the service key but only through `k_verif_ia` /
`k_controle2`, which re-check the named person's K right. The webhook_ventes token has a
rotation floor (`app.webhook_ventes_jeton.iat_min`, raised by `woo-install.sh
--renouveler-jeton`), and the installer never puts the token or the webhook secret on a
command line.

**deploy/veille/lumecav-veille.sh** (veille lane), so a sales export that keeps failing reaches
Admin in the CRM banner (review finding: unreadable orders never reached the CRM). n8n keeps
every failed execution (`saveDataErrorExecution: all`) and no successful one, so an error row
in the last 25 minutes means the last two polls did not both pass. Suggested check, untested
on the VPS (confirm the n8n volume name and the `execution_entity` column names of the
installed n8n first); add `ventes_export` to the list of checks:

```bash
verif_ventes_export() {
  local vol base n
  vol=$(dk volume inspect n8n_n8n_data -f '{{.Mountpoint}}' 2>/dev/null) || { r ignore "n8n n'est pas installé"; return; }
  base="$vol/database.sqlite"
  [ -r "$base" ] || { r ignore "base n8n introuvable"; return; }
  n=$(python3 - "$base" <<'PY'
import sqlite3, sys
c = sqlite3.connect('file:' + sys.argv[1] + '?mode=ro', uri=True)
print(c.execute("select count(*) from execution_entity where workflowId = 'LumecavVentesExp' "
                "and status in ('error', 'crashed') and startedAt > datetime('now', '-25 minutes')").fetchone()[0])
PY
  ) || { r alerte "Export des ventes non vérifié" "base n8n illisible"; return; }
  if [ "${n:-0}" -gt 0 ]; then
    r alerte "Export des ventes en échec" "LumecavVentesExp a échoué $n fois en 25 minutes : voir ses exécutions dans n8n"
  else
    r ok "Export des ventes" "aucun échec récent"
  fi
}
```

`src/lib/types.generated.ts` (not regenerated): the next regeneration picks up
`fiche_produit.id_woo_verifie`, `k_id_woo_retrouve`, `vente_export_lot` and the new
`k_verif_ia` / `k_controle2` arguments; the hooks already call them through the `as never`
escape hatch.

## Deviations from the scout plan, and why

- Migration and test numbers: 0736/0737 and pgTAP 08/14 (lane reservation), not 0730/07xx/07/08.
- The sales role executes **only** `vente_export_lot`, not `vente_export`, `n_sav` and
  `n_annoncer_retour`: cancellations and returns are Jay's SAV (LU-18), never automatic from
  WooCommerce (v10 spec), and one lot call isolates a bad order in a savepoint.
- `premiere_commande` (an order number) plus the list `exportees_avant_j0`, instead of
  `exporte_apres` on `date_modified`: an order exported before J0 is usually modified again after
  it (completed on shipping), so a date_modified cut would count it twice; the pair says exactly
  which orders were already out of the counted stock, including a bank transfer created before
  J0 and exported after it. The window itself does read by `modified_after`, so a late export
  is seen; the pair, not the window, decides what counts.
- Mode `essai` answers the payload on the webhook instead of writing a file: nothing with
  order data lands on disk, and `_fields` keeps customer data out of n8n entirely.
- The shop host is also checked in the browser (default `cbdoo.fr`), to keep HEAD's refusal of
  a foreign link on the `noop` driver.
- Without Mistral, stage 2 still runs the deterministic checks and a health-word scan whose
  hits are "à relire", and lists spelling, consistency and health claims as not checked: an
  orange partial report, never OK, never a Slack or a task.
- `QUI_CLIC_FICHE` lives in `FichesProduit.tsx`, not `src/domain/prix.ts` (not this lane's file).
- types.generated.ts not regenerated (wave rule).

## Questions for Lukasz

1. Can we create the read-only WooCommerce REST key (Réglages > Avancé > API REST, permission
   Lecture) on a dedicated user? It serves both the product ID lookup and the sales export.
2. How is an order marked as exported in WooCommerce (which plugin fills the "État d'export"
   column, and with which value)?
3. Which number identifies an order everywhere (export, preparation, Jay's SAV): the WooCommerce
   order number such as #48211? At the J0 count, which is the oldest order not yet exported (a
   bank transfer still waiting, for instance)?
4. On a variation, what is the grams attribute called and how is it written ("Poids : 20 g")?
   Are there fractional variations such as 3,5 g, or kilo ones such as 1 kg?
5. How does the small bud option appear on an order line?
6. Which shop products are not stock (accessories, gift cards, shipping extras)?
7. On which days and by what time is the export done (to flag a missing one)?
8. For a page not published yet, which link does Gauthier paste: the public `/produit/<nom>/`
   link or the WordPress edit link (`post.php?post=<ID>`)? Both are accepted now.
9. Are you OK with paying for Mistral chat for the page checks (about two small-model calls per
   product page, at "Fiche rédigée" and at "Terminé", plus each "Relancer")?
10. How can the CRM recognise the homepage carousel for point 7 of step 92 (a CSS class, a
    block name, a product category)?
11. Point 3 of step 92 needs photos from the batch's Drive folder (LU-20). Until Drive is set
    up, is "at least one photo on the page" enough, with "origine Drive non vérifiée" shown?
12. When the automatic check cannot run, should Gauthier (85) or Karol (92) get a Mon poste
    task to check by hand, or is the orange "Non vérifié" line on the sheet enough?
13. Until the CRM SAV 2.0 exists (LU-18), should Jay be able to enter samples, gifts, exchanges
    and cancellations directly in the CRM? Today he has no way to do it on live (P0-7).

## Known limits

- The step 84 flag trusts the ID the browser sends with `p_id_verifie` (internal users only):
  it records where the ID came from, it is not a server proof. A pre-wave-14 tab can no longer
  set it. The fully server-stamped variant (woo-produit calling `k_id_woo_retrouve` with the
  service key) is not built.
- The n8n workflows were not run in a real n8n: node configs pass the n8n schema validator and
  every Code node runs in vitest on synthetic data, but the WooCommerce node, the
  `wooCommerceApi` credential on an HTTP Request node, the pagination options, `$pageCount` and
  the Mistral call are untested until the key exists; so are `modified_after` and
  `dates_are_gmt` (WooCommerce 5.8 or later). woo-install.sh's `n8n import:credentials` (plain
  data encrypted on import) is untested on the VPS (the same call works for slack-install.sh);
  if it fails, create `lumecav-crm-ventes` by hand (Custom Auth JSON
  `{"headers": {"apikey": "<ANON_KEY>", "Authorization": "Bearer <ventes.jwt>"}}`).
- The page checks read standard WooCommerce markup (Storefront-like selectors); a custom theme
  may need other selectors. The health-word scan over-flags ("sans traitement chimique"); a hit
  is only a line to re-read, never a point.
- Step 92 cannot turn green until LU-20 and the carousel marker are answered; step 85 cannot
  until Mistral is approved. Both are orange by design.
- A scheduled `ventes-export` run with a permanently bad order ends red every 10 minutes until
  the order is fixed in WooCommerce or its product listed in `ids_ignores`, and it shows only in
  n8n until the veille lane adds the check above. Kilo variations no longer cause this.
- The Phase E walk-throughs of `docs/test-e2e/parts/02-steps-71-116.md` (steps 100 and 103)
  still describe the v58 simulation buttons; marked out of date, not rewritten.
- The Dernier export line waits for the impression lane (snippet above).

## Review fixes

Two reviewers, 16 findings (3 major, 13 minor). Every finding is fixed except one part of one,
explained below. Each new guard was seen red once: pgTAP by re-creating the pre-fix body inside
the test's own transaction (rolled back) and running the file; vitest by running the new tests
against the saved pre-fix file, or by one-line mutations applied and restored byte for byte.

1. **Major, P1-1, a stale tab could store an invented ID as verified (two reviewers).** Fixed as
   both reviewers proposed: `k_fiche_redigee` and `k_lien_modifier` dropped (3 arguments) and
   re-created with `p_id_verifie boolean default false`; `id_woo_verifie = (ID not blank and
   p_id_verifie)`; the Journal says `<ID> (non vérifié)`. The client sends `p_id_verifie: true`
   only on a lookup `trouve`. The old named call still resolves (tests/ventes-woo.test.ts
   through PostgREST, both shapes reach `Ligne introuvable`), so a stale tab keeps working but
   stores its hash non vérifié. pgTAP 08 no longer asserts the old behaviour: the old call shape
   with an ID now expects `false`. Red: with the flag ignored (pre-fix rule), tests 7, 8, 11 and
   18 fail; before the migration was applied the new 4-argument call did not exist (42883).
   Vitest mutation `p_id_verifie: true` always: red.
2. **Major, the webhook_ventes JWT on a command line.** woo-install.sh rewritten on the
   slack-install.sh pattern: the self-check runs `node` fetch inside n8n with the Bearer in the
   environment (`docker exec -e`), the credential JSON is piped into the container (no host
   temp file), and woo.md's curl example sends the webhook secret on stdin (`-H @-`). Guarded by
   tests/n8n-ventes-export.test.ts (`deploy/woo-install.sh` block: no `--header=Authorization`, no
   `Bearer $(`, the `-e LUMECAV_BEARER` form present), red against the pre-fix script (3 tests).
   The python and node pieces were run locally against PostgREST (200 with the token, 401 anon).
3. **Minor, kong hard-coded.** woo-install.sh finds the gateway as slack-install.sh does
   (`WOO_PASSERELLE` overrides), uses it for the check and rewrites `http://kong:8000` in
   ventes-export.json at import. The test now pins only the `/rest/v1/rpc/vente_export_lot`
   path, plus a guard that the installer does the rewrite (red against the old script).
4. **Minor, cost growing with the window.** `vente_export_lot` skips, before any lock, the
   orders already recorded line for line (counted in `deja`); Normaliser emits lots of 500
   orders (one CRM call each, Bilan adds them up, a lot without an answer fails the poll); 5000
   orders read (the page cap) is a failure instead of a silent cut; the window reads by
   `modified_after` with `dates_are_gmt=true`. The skip also fixed a real bug: a line that
   waited without grams, whose ID then became a known variety, failed its order on every poll
   (pgTAP 08 TW11/TW12, red with the pre-fix body). Vitest: lots, page cap and the multi-lot
   Bilan are red against the pre-fix workflow.
5. **Minor, trap for the temp files.** `trap nettoyer EXIT` removes the container copies; there
   is no host temp file any more (guarded, see 2).
6. **Minor, rotation without teeth.** New one-row table `app.webhook_ventes_jeton (iat_min)`;
   `app.est_webhook()` (now SECURITY DEFINER) accepts a webhook_ventes token only when its iat
   is at or above the floor; `woo-install.sh --renouveler-jeton` signs, imports, then raises the
   floor. pgTAP 08: a token before the floor, or without iat once a floor is set, is refused on
   both clocks; the token at the floor and the service key pass. Red with the pre-fix
   `est_webhook` (tests 74, 75, 80).
7. **Minor, Retrouver did not release waiting sales.** `k_id_woo_retrouve` now writes the lines
   waiting on the ID to the variety a sale with that ID reaches (same resolution as
   `vente_export`), as `l_id_woo` does (a line without grams keeps waiting), closes the
   paste-the-ID tasks (Karol and Lukasz), notes the count in the Journal and refuses Retour when a
   sale was written. pgTAP 08 tests 44-48 red with the pre-fix body.
8. **Minor, chained RPCs.** `enregistrerVerif` re-records a refused verified post as "non
   vérifié"; `redigerFiche`/`terminerFiche` return `avertissement` instead of throwing when the
   step saved but its check did not, the screen toasts it and the queries are refreshed. Vitest
   in tests/ai-verif.test.ts; mutations (rethrow, no retry) red.
9. **Minor, partial report left the task open.** 0737: a verified report with no point closes
   the open verif/controle2 task whatever `non_verifies` holds (reason `... : plus de point`),
   still no Slack, Journal still `OK sauf, non vérifié`. pgTAP 14 tests 13, 14 and 28 red with
   the pre-fix body.
10. **Minor, edit link frozen after En ligne.** Third option of the finding, since the first
    two need the WooCommerce key or another lane's function (`k_en_ligne`): `k_lien_modifier`
    accepts, after `En ligne`, only an edit link replaced by a `/produit/` address; the screen
    offers `Remplacer le lien d'édition par l'adresse de la fiche` on such sheets. pgTAP 08
    tests 26-27 red with the pre-fix condition; the helper `estLienEdition` mutation red.
11. **Minor, http reported as outside the shop.** Step 84 saves `http://` as `https://`
    (`normaliserLien`, client), and verifier-fiche gives an http link on the shop its own reason
    (`lien enregistré en http (la vérification ne lit que l'adresse https)`). Mutations red.
12. **Minor, premiere_commande loses a late export.** Réglages gets `exportees_avant_j0`;
    `premiere_commande` becomes the lowest order still unexported at J0. Vitest case with 48100
    (created before J0, exported after) red against the pre-fix workflow.
13. **Minor, kilo variations and unreported errors.** kg read exactly (integers only, up to
    three decimals, never rounded; red against the pre-fix workflow). Surfacing the Bilan errors
    to Admin is **not built here**: it needs the veille lane's table or script, and writing into
    `app.veille` from this lane while that lane writes it is unsafe. Snippet for the veille lane
    above (a check on n8n's failed executions).
14. **Minor, health words raised Slack and tasks.** While `ia` is false, a hit is
    `allégation santé à relire : « mot »` under `non_verifies`, and `allégations santé` is
    listed as not checked when nothing is found; never a point. Red against the pre-fix workflow.
15. **Minor, LU-13 panel wording.** Reworded as suggested, no tool name, no install claim.

Files touched by this pass: 0736, 0737, pgTAP 08 and 14, ventes-export.json,
verification-fiche.json, woo-install.sh, verifier-fiche/logique.ts, src/adapters/wordpress.ts
and index.ts, src/hooks/produits.ts, FichesProduit.tsx, EnAttenteDeLukasz.tsx, the four vitest
files of the lane, docs/test-e2e/parts/02-steps-71-116.md and this report. woo-produit.json,
woo-produit/, ai.ts, verifIa.ts and .env.example are unchanged.
