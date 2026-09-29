# LUMECAV CRM: security audit (Phase 1)

Date: 2026-09-23. Scope: `supabase/migrations/0001..0711`, `supabase/config.toml`, `supabase/seed.sql`,
`supabase/functions/parcours`, `src/`, `deploy/`, `tests/`, git history, and the LOCAL database
(`supabase_db_Lumecav`), queried read-only. Every write probe ran inside `BEGIN ... ROLLBACK`.
Nothing was run against the VPS. No code or database object was changed.

Method: three recon passes (migrations, app/deploy, live catalog), then manual verification of
every High finding against the live local database.

**Headline.** The perimeter is solid: anon reads 0 rows everywhere, no secret is in the bundle
or in git history, the VPS generates fresh keys and disables signup, every table has RLS forced,
and the Journal is append-only. The weak spot is insider control. RLS gates writes on "can this
role modify screen X" only, so any role holding a screen can bypass the RPCs' business rules
**and** the Journal with a direct PostgREST write. Two cases are proven below.

---

## 1. Role to permission matrix (as discovered)

Roles live in `public.profil.role` (enum `role_app`), keyed on `auth.uid()`, read by
`app.role()` (SECURITY DEFINER, pinned search_path). Permissions come from the `acces` table
(screen x role x `rien|voir|modifier`, 126 rows) via `app.peut_voir(screen)` and
`app.peut_modifier(screen)`. Some RPCs add a hardcoded `app.role_in('Lukasz', ...)` check on top.
No policy or function reads `raw_user_meta_data` or `app_metadata`.

Screen access as seeded (`acces`, local DB):

| Role | modifier | voir |
|---|---|---|
| Lukasz | A B C D E F G H I J K L N O P Q U | R S T |
| Karol | A C E F G H J K L N P Q U | D |
| LUMECAV | E F G H J L M O Q U | C P |
| Gauthier | K O Q U | none |
| Jay | N Q | none |
| Admin | A B C D E F G H I J K L M N O P Q S U | R T |

What that means at the database level:

| Capability | Lukasz | Karol | LUMECAV | Gauthier | Jay | Admin |
|---|---|---|---|---|---|---|
| Read `commande` / `ligne` / `avoir` base tables | yes | yes | no | no | no | yes |
| Read `*_lisible` views (money nulled if no A) | full | full | redacted | redacted | redacted | full |
| **Direct write** `commande`, `avoir` (C) | yes | yes | no | no | no | yes |
| **Direct write** `ligne` (C or H) | yes | yes | **yes (blind)** | no | no | yes |
| **Direct write** `reception` (F/G), `sachet` (J/M), `reference`, `plan_box`, `fin_de_sachet` (L/M) | yes | yes | **yes** | no | no | yes |
| **Direct write** `fiche_produit` (K), `nom_propose` (O) | yes | yes | O only | **yes** | no | yes |
| **Direct write** `mouvement` (N) | yes | yes | no | no | **yes** | yes |
| **Direct write** `fournisseur` (D) | yes | no | no | no | no | yes |
| Write `profil` (own role) | no | no | no | no | no | no |
| Write `acces` (S), Admin rows immutable | no (voir) | no | no | no | no | yes |
| Read `journal` | yes | no | no | no | no | yes |
| Write `journal` / `action_log` / `notification` / `vente` | no | no | no | no | no | no |
| `jour_suivant()` (advance business clock) | **yes** | **yes** | **yes** | **yes** | **yes** | yes |
| Storage `commande/*` files | yes | yes | no | no | no | yes |
| Storage any other path in `fichiers` | yes | yes | yes | yes | yes | yes |

Bold = more than the spec intends (see findings).

---

## 2. Findings

| ID | Sev | Category | Location | Exploit scenario (one sentence) | Proposed fix |
|---|---|---|---|---|---|
| **H-1** | High | Broken access control / audit bypass | 48 INSERT/UPDATE/DELETE policies in `0009_rls.sql` + `0703`; no audit trigger on any business table (only `acces_admin_immuable`, `ligne_ref_a_proposer`) | Karol sends `PATCH /rest/v1/commande?id=eq.CMD-014 {"statut":"Clôturée","montant":1}` or `DELETE /rest/v1/commande?id=eq.CMD-014`; the RPC state machine, `version` check and Journal are all skipped and nothing records who did it. | Make writes RPC-only: new migration revokes INSERT/UPDATE/DELETE on every business table from `authenticated` (all RPCs are SECURITY DEFINER, so they keep working). Keep the one intended direct-write path (B3 line draft, `src/hooks/commandes.ts:308-342`) by narrowing `ligne` policies to "`peut_modifier('C')` AND parent commande is `Devis reçu` and lines not yet validated", with a column-level UPDATE grant on the draft columns only. Add a generic trigger that writes to `journal` for any row change not made inside an RPC, as a backstop. |
| **H-2** | High | Write-without-read | `ligne_update` (`C or H`) vs `ligne` SELECT (A only) | LUMECAV (holds H, not A) ran `update public.ligne set prix_achat_g = 0.01` as `authenticated`, saw 0 rows yet **modified all 7** purchase prices, and no Journal row was written (verified locally, rolled back). | Covered by the H-1 revoke. Until then, add `app.peut_voir('A')` to the `ligne` UPDATE/DELETE USING clause. Note: over HTTP, PostgREST `safeupdate` forces a filter, and a column filter triggers SELECT policies; the HTTP probe was blocked by the sandbox, so treat the HTTP variant as unconfirmed. The SQL-level hole is confirmed. |
| **H-3** | High | Broken access control | `public.jour_suivant()` (`0501_rpc_stock.sql:1352`, wrapper `0702:454-467`); button "Jour suivant (dev)" at `src/screens/stock/Stock.tsx:653` | Jay calls `rpc/jour_suivant` 60 times and the business date jumps two months: restock and "à ramener" jobs fire, tasks and Slack notifications are queued for every simulated day. | Gate the body with `app.role_in('Admin')` (or Lukasz+Admin), and hide the button unless `import.meta.env.DEV`. Decide whether the simulated clock should exist on the VPS at all. |
| **H-4** | High | Transport security | `deploy/Caddyfile:4` (`:80`), `deploy/ACCESS.md:10` | Anyone on the same Wi-Fi or any hop captures the `Authorization: Bearer` JWT and the login password in cleartext and replays them. | Point a domain at 72.62.233.218, replace `:80` with the domain (Caddy auto-TLS), update `SITE_URL`, `API_EXTERNAL_URL`, `SUPABASE_PUBLIC_URL`, then add HSTS. **Needs your decision (domain).** |
| M-1 | Medium | Data exposure (spec redaction rule) | `commande_lisible`, `ligne_lisible`, `avoir_lisible` (`0705:159-205`), `security_invoker=false` by design | Gauthier reads `commande_lisible` and gets `paye_par`, `verifie_par`, `expedie_par`, `date_paiement`, `tracking`, and on `ligne_lisible` `analyse_fichier`, `photo_produit`, for every order; the spec says other roles see steps only as a bar, "no files, no who, no when, no amounts". | Extend the per-column `case when app.peut_voir('A')` masking to the who/when/file columns (views are replaced, no data change). Keep the rows visible, as 0705 documents Mon poste needs them. |
| M-2 | Medium | Storage | `fichiers` bucket (`0709:12-14`); `app.fichier_lisible` (`0710:15-23`) | Any signed-in role uploads a 50 MB arbitrary-type file (HTML, executable) or reads any non-`commande/` path, e.g. quality-control photos and lab analyses. | New migration: `file_size_limit` (e.g. 25 MB, video included) and `allowed_mime_types` (jpeg, png, webp, mp4, quicktime, pdf). Optionally scope `ligne/`/`reception/` prefixes to the screens that own them. |
| M-3 | Medium | CORS | `supabase/functions/parcours/index.ts:41` | A page on any origin can call `parcours` with a stolen token and read the response; `*` removes the browser's origin barrier. | Echo only the app origin from `Deno.env.get('SITE_URL')` (or a short allowlist incl. `http://localhost:5173`). |
| M-4 | Medium | Auth hardening | GoTrue config (VPS `remote-install.sh`, `config.toml:110-119`) | A phished Admin or Lukasz password alone grants full control, including `acces` edits and cancellations; no second factor, and 6-char passwords are accepted. | Enforce TOTP (aal2) for Admin and Lukasz: RLS/RPC check `(auth.jwt()->>'aal') = 'aal2'` on `acces` writes and `c_annuler`; raise minimum password length to 12. **Changes login flow, needs your go-ahead.** |
| M-5 | Medium | Backups | `deploy/remote-install.sh:139-141` | A VPS compromise or disk loss exposes or destroys all 14 daily dumps at once (plaintext, same disk). | Encrypt (`age`/`gpg --symmetric`) and copy off-site nightly. **Needs a destination from you.** |
| L-1 | Low | Default grants | 28 SECURITY DEFINER functions in `app` executable by `anon` via PUBLIC (e.g. `app.jl`, `app.notifier`, `app.appliquer_patch`, `app.next_cmd_id`); `anon` has USAGE on `app` | Not reachable through the API (`app` is not exposed), but anyone with a SQL session as anon (e.g. a future misconfig adding `app` to exposed schemas) can write the Journal; `app.jl()` as anon inserted a row in the local test. | `revoke execute on all functions in schema app from public, anon; revoke usage on schema app from anon;` then re-grant `authenticated` where policies need them (`role`, `peut_voir`, `peut_modifier`, `niveau`, `fichier_lisible`). |
| L-2 | Low | Default grants | anon holds SELECT/INSERT/UPDATE/DELETE on 15 `public` tables; `pg_default_acl` gives anon+authenticated ALL on new objects in `public` | RLS is currently the only barrier: a future table created without RLS would be world-writable with the anon key embedded in the bundle. | `revoke all on all tables in schema public from anon;` and `alter default privileges ... revoke all ... from anon` (anon needs nothing: the app has no public page). |
| L-3 | Low | Headers | `deploy/Caddyfile` | The app can be framed (clickjacking) and has no CSP to contain an XSS. | Add `header { X-Content-Type-Options nosniff; X-Frame-Options DENY; Referrer-Policy strict-origin-when-cross-origin; Content-Security-Policy "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'" }`; HSTS after H-4. |
| L-4 | Low | Dependencies | `npm audit` | Dev: 2 critical + 2 high in `tar` via pinned `supabase@1.226.4` (local CLI only). Prod: 2 moderate in `react-router` 6.x (no SSR, no user-controlled redirects, not exploitable here). | Bump `react-router-dom` within 6.x when a patched release exists; keep the CLI pin (see CLAUDE.md) until a v2 binary installs cleanly. |
| L-5 | Low | Local config | `supabase/config.toml:110-119` | Only matters if someone deploys from `config.toml`: open signup + 6-char passwords; the VPS overrides with `DISABLE_SIGNUP=true`. | Set `enable_signup = false`, `minimum_password_length = 12` locally too so the two environments match. |
| L-6 | Low | Dev code in source | `src/lib/session.ts:40` (`MOT_DE_PASSE_DEV`, `changerDeRole`) | Not in the current `dist/` (verified), but only tree-shaking keeps the shared seed password out of the bundle. | Guard with `if (import.meta.env.DEV)`. |
| L-7 | Low | Performance (policy/FK) | 7 unindexed FKs: `commande.fournisseur_id`, `reception.fournisseur_id`, `ligne.nom_propose_id`, `ligne.pesee_rec_id`, `vente.box_produit_id`, `box_composition.box_produit_id`, `action_log.annule_par`; `action_log_select` uses bare `auth.uid()` | Slower deletes/joins and per-row re-evaluation; not exploitable. | Add the indexes; wrap as `(select auth.uid())`. |
| I-1 | Info | Accepted | `profil_select USING (true)` | Every signed-in user reads 6 rows of (id, nom, role); intended for role chips. | None. |

Not findings (verified PASS): see section 3.

---

## 3. Checklist (PASS / FAIL / N/A)

### Database and RLS
| Item | Result | Evidence |
|---|---|---|
| RLS enabled on every table in exposed schemas | PASS | 24/24 `public` tables + `app.horloge` enabled **and forced**; exposed schemas are `public`, `graphql_public` only |
| Policies but RLS disabled / RLS but no policy | PASS | none / `_compteur`, `reception_seq`, `app.horloge` intentionally policy-less with all grants revoked |
| Every policy has explicit `TO` | PASS | 70 policies, all `TO authenticated`, 0 on `{public}` |
| No `USING (true)` on sensitive tables | PASS | only `profil_select` (I-1) |
| UPDATE has USING + WITH CHECK; INSERT has WITH CHECK | PASS | 0 UPDATE without with_check |
| Rows cannot be written by a role that cannot read them | **FAIL** | H-2 |
| Writes cannot bypass business rules / audit | **FAIL** | H-1 |
| Self role escalation (role / owner columns) | PASS | INSERT/UPDATE/DELETE on `profil` revoked (`0009:67`); `acces` Admin rows immutable by trigger; `s_acces` refuses `p_role='Admin'` |
| No authz from `user_metadata` | PASS | 0 references; seed writes it but nothing reads it |
| `(select auth.uid())` wrapping + policy indexes | PASS (minor) | only `action_log_select` unwrapped (L-7); filter columns indexed |
| SECURITY DEFINER: pinned search_path | PASS | `0704` sweep asserts every function; linter: 0 mutable |
| SECURITY DEFINER: not executable by anon | **FAIL (Low)** | `public`: 0 by anon; `app`: 28 by anon via PUBLIC (L-1) |
| SECURITY DEFINER: re-check caller permission | **FAIL** | all client RPCs check `peut_modifier`/`role_in`, except `jour_suivant` (H-3) |
| Dynamic SQL uses `format(%I/%L)` or params | PASS | `scope_lock`, `scope_bump`, `appliquer_patch`, `patch_where`; table allowlist excludes `acces` |
| Views `security_invoker` | FAIL by design | 3 `*_lisible` views are definer views on purpose (column redaction); scope of redaction is M-1 |
| No view exposes `auth.users` | PASS | |
| anon has no unneeded grants | **FAIL (Low)** | L-1, L-2 (RLS still yields 0 rows for anon: verified live) |
| No extensions in `public` | PASS | `pgcrypto` in `extensions` |
| Central `authorize(permission)` helper backed by a table | PASS (mostly) | `app.peut_voir/peut_modifier(screen)` over `acces`; some RPCs add hardcoded `role_in(...)` strings on top |
| Storage scoped by bucket and path | PARTIAL | bucket private; `commande/` gated on A; other paths open to all signed-in roles (M-2) |
| Storage size and MIME limits | **FAIL** | M-2 |
| Realtime only delivers readable rows | N/A | `supabase_realtime` publishes 0 tables |

### Keys, auth and backend
| Item | Result | Evidence |
|---|---|---|
| service_role key never client-side / in git | PASS | `src/lib/supabase.ts:22` uses `VITE_SUPABASE_ANON_KEY`; 0 hits in `dist/`; `git log -S` finds names and public CLI demo keys only |
| VPS does not reuse demo keys / default JWT secret | PASS | `remote-install.sh:57-68` generates JWT secret, DB, dashboard password, anon and service keys with `openssl rand` |
| Server verifies user via `getUser()` | PASS | `parcours/index.ts:73`; `verify_jwt` default true |
| Edge Function checks role before acting | PASS | role read from `profil` by verified uid; `peut_voir_ecran` with caller JWT; service-role result passed through `redige()` |
| IDOR / BOLA | PASS | `parcours` redacts by DB-verified role; RPCs scope by `auth.uid()`; `retour()` limited to own actions |
| Mass assignment | **FAIL** | direct PATCH accepts any column (H-1); RPCs take typed params |
| Email confirmation, leaked-password, JWT expiry | PARTIAL | signup disabled on VPS, accounts admin-created (autoconfirm fine); leaked-password protection is a hosted-only GoTrue feature, N/A self-hosted; `jwt_expiry` 3600 |
| MFA (aal2) for privileged roles | **FAIL** | M-4 |
| Rate limiting / CAPTCHA | PARTIAL | GoTrue built-in auth rate limits only; no public signup so CAPTCHA N/A; no RPC rate limit (acceptable for 6 internal users) |
| TLS | **FAIL** | H-4 |
| Postgres / Studio not public | PASS | Docker ports rebound to 127.0.0.1, ufw allows 22/80/443 only, Studio via SSH tunnel |

### Frontend and app layer
| Item | Result | Evidence |
|---|---|---|
| UI role checks are cosmetic, DB enforces | PASS | `peutVoir` reads `acces`; DB policies enforce; `changerDeRole` re-authenticates |
| XSS | PASS | no raw-HTML injection props, no `innerHTML`, no `eval`; one DB-sourced href with `rel="noopener noreferrer"` |
| Security headers | **FAIL** | L-3 |
| CORS | **FAIL** | M-3 |
| Dependency audit | PASS | L-4 fixed 2026-09-29, `npm audit` 0 vulnerabilities |

### Insider-threat controls
| Item | Result | Evidence |
|---|---|---|
| Least privilege per role | **FAIL** | H-1, H-2, H-3, M-1 |
| No self or peer role escalation | PASS | `profil` read-only; `acces` writes need S (Admin only), Admin rows immutable |
| Append-only audit log | PASS for RPCs, **FAIL** for coverage | `journal`/`action_log` writes revoked from users, sequences revoked; but direct table writes are never logged (H-1) |
| Destructive ops need elevated role + aal2 | PARTIAL | `c_annuler` needs Lukasz; direct DELETE on `commande`/`ligne` needs only C (H-1); no aal2 anywhere (M-4) |

---

## 4. Advisor / linter summary

The Supabase MCP (hosted advisors) is not authorized in this session, and the project is self-hosted
anyway, so the splinter security lints were reproduced as catalog queries on the local DB.

| Lint | Level | Result |
|---|---|---|
| rls_disabled_in_public | ERROR | 0 |
| policy_exists_rls_disabled | ERROR | 0 |
| security_definer_view | ERROR | 3: `commande_lisible`, `ligne_lisible`, `avoir_lisible` (intentional, see M-1) |
| auth_users_exposed | ERROR | 0 |
| function_search_path_mutable | WARN | 0 |
| extension_in_public | WARN | 0 |
| rls_enabled_no_policy | INFO | 3, all with grants revoked (intended) |
| unindexed_foreign_keys | INFO | 7 (L-7) |
| auth_rls_initplan | WARN | 1 (`action_log_select`) |
| multiple_permissive_policies | WARN | 1 (`acces` SELECT: `acces_select` + `acces_select_own`) |

`supabase db lint --local` (plpgsql_check): 0 errors, 6 warnings, none security-related
(5 implicit `text` to `text[]` casts in `b3_valider_lignes`, `h_valider_controle`, `h_proposer_nom`,
`c_expedier`; 1 unused variable `v_poids` in `j_imprimer`).

Acceptance target "zero security-category ERRORs": the 3 `security_definer_view` hits are the
deliberate redaction design. Converting them to `security_invoker` would re-break Mon poste
(0705 header, Wave 6 NEW-1). Recommended: keep them, fix their column scope (M-1), and record the
lint as an accepted exception.

---

## 5. Proposed Phase 2 plan (awaiting approval)

Code/DB fixes I can do locally with pgTAP proof: **H-1, H-2, H-3, M-1, M-2, M-3, L-1, L-2, L-5, L-6, L-7**.

Need a decision or action from you before anything happens: **H-4** (domain for TLS), **M-4**
(enforcing TOTP changes how Lukasz and Admin log in), **M-5** (off-site backup destination),
**L-3** (CSP may need tuning after TLS), **L-4** (dependency bumps).

Open questions:
1. H-3: who may advance the business clock on the VPS, only Admin, or nobody (dev builds only)?
2. H-1: confirm that the B3 line draft is the only intended direct table write. The plan revokes all others.
3. M-1: which columns count as "who / when / files" for the redacted roles. The proposal masks
   `*_par`, `date_*` / `*_le`, `tracking*`, and every `*_fichier` / `photo_*` column.

---

## 6. Phase 2 status (2026-09-23, local only, uncommitted, not deployed)

Owner decisions: H-3 kept open (Lukasz to decide); H-1 design delegated; M-1 scope approved;
H-4 via `72-62-233-218.sslip.io` until a domain exists; M-4 approved; M-5 GPG public-key
encryption on the VPS, private key and nightly pull on the owner's laptop.

| ID | Status | Change | Proof |
|---|---|---|---|
| H-1 | fixed | `0712_ecritures_par_rpc_seulement.sql`: no INSERT/UPDATE/DELETE/TRUNCATE for authenticated on business tables; only the ligne draft stays (column grants, open while `Devis reçu` and lines not validated); `FicheCommande.tsx` editor gated on `!lignes_validees` | pgTAP `01` (444 checks, 6 roles x 21 tables); red before: Karol closed and deleted CMD-2026-013 by PATCH/DELETE |
| H-2 | fixed | `0712` ligne policies require A | pgTAP `01` "mise à jour aveugle de LUMECAV"; vitest `rls.test.ts` HTTP guard |
| M-1 | fixed | `0713`: who/when/file columns, jsonb keys (`qui`, `par`, `quand`, ...) and `comparaisons` (prices, IBAN) masked by owning screen | pgTAP `03` (203 checks, incl. recursive jsonb key scan) |
| M-2 | fixed | `0714`: 50 MiB, 9 MIME types; `adapters/storage.ts` extension fallback | pgTAP `05`; vitest "une page HTML est refusée" |
| M-3 | fixed | `parcours/index.ts` origin allowlist, preflight, `Vary: Origin` | typecheck, review |
| M-4 | fixed | `0715` `app.exiger_aal2()` on `s_acces_impl` and `c_annuler` for any caller; `MfaPortail.tsx`, `hooks/mfa.ts`; GoTrue override on the VPS | pgTAP `04` (28 checks, fails closed without claim) |
| M-5 | fixed | GPG public key on the VPS, CRM dump, storage and n8n archives encrypted; daily pull to the laptop (task LumecavBackupPull) | 2026-09-25: three .gpg files pulled, dump decrypts to PGDMP and lists 24 public tables via pg_restore |
| H-4, L-3 | ready | Caddyfile TLS host + headers/CSP; URL settings now applied on every deploy | `caddy validate`; live check pending deploy |
| L-1 | fixed | `0716`: anon executes nothing in `app`; authenticated 8 functions | pgTAP `02`, `05` |
| L-2 | fixed | `0717`: anon has no grant; default privileges closed for anon and for writes by authenticated | pgTAP `02`, `05` |
| L-5 | fixed | `config.toml`: signup off, 12-char minimum | live 422 `signup_disabled` |
| L-6 | fixed | `session.ts` dev code behind `import.meta.env.DEV` | 0 hits in `dist/` |
| L-7 | fixed | `0718`: 7 FK indexes, `(select auth.uid())` | pgTAP `05` |
| H-3 | accepted | owner decision 2026-09-25: every role may use Jour suivant; 0720 refuses it and hides the button on the real clock | `tests/horloge.test.ts` |
| L-4 | fixed 2026-09-29: vite 6.4.3, vitest 4.1.11, react-router-dom 7.18.4, supabase CLI pinned exactly at 1.226.4 with an override to tar 7.5.22; `npm audit` 0 vulnerabilities (was 9: 2 critical, 2 high, 5 moderate); no test needed a change | `npm run verify`, `supabase test db`, `npm run test:scenario` on a fresh reset |
| F8 | fixed (wave 14) | draft edit racing "Valider les lignes"; closed by `0735_brouillon_verrou.sql` plus the client half, see section 7 | pgTAP `13`; two-session race tests in `tests/rls.test.ts` |

Totals: `supabase test db` 821 pass; `npm test` 323 pass; `npm run test:scenario` 50 pass;
typecheck (app), lint, build clean. Lint `security_definer_view` on the three `*_lisible`
views is an accepted exception (see section 4).

Not yet in scope, raise with the owner: `etiquettes_imprimees`, `etiquettes_recollees`,
`sachets_etiquetes` are dates still visible to Gauthier and Jay. **Closed in wave 14 by 0742,
see section 7.**

---

## 7. Wave 14 status (2026-09-29, local only, not yet deployed)

Reports: `docs/wave14/secu.md` for the first four rows; the other rows come from the lanes
`flow`, `slack`, `woo`, `comptes` and `ops` (`docs/wave14/<lane>.md`) and the integration pass
(`docs/wave14/integration.md`), which applied the snippets the secu lane could not.

| ID | Status | Change | Proof |
|---|---|---|---|
| Dates visibles (M-1 follow-up) | fixed, end to end since the integration pass (the Parcours payload row below) | `0742_vues_lisibles_dates.sql` redefines the three `*_lisible` views (same columns, same order, same types) and masks the "when" 0713 left raw: `ligne.etiquettes_imprimees`, `sachets_etiquetes`, `etiquettes_recollees` (A G H I J L), `commande.livraison_attendue` (A E F, the tracking partition), `commande.created_at` (A, as `date_creation`), `ligne.created_at` (A C G L), `avoir.created_at` (A, as `avoir.date`). With the seeded matrix Gauthier and Jay lose every masked value; LUMECAV also loses `commande.created_at` and `avoir.created_at` (A only, like `date_creation` and `avoir.date`); Lukasz, Karol and Admin keep everything. No screen of Gauthier or Jay reads them, and no LUMECAV screen reads the two timestamps (the avoir list's sort now breaks ties on `id`, snippet 3, applied). The expected delivery date and the tracking number no longer reach Gauthier through the Parcours payload either (row below), so P3-4 is closed end to end | pgTAP `03` (260 checks): 16 red on 0713, green on 0742; new guard "every date / time column of the three views is classified", seen red with one row removed |
| Parcours payload (new, Low) | fixed (integration pass) | The parcours Edge Function (raw rows, service role) handed `livraisonAttendue` and `tracking` on every step a role may act on, so Gauthier got them on his product-sheet steps. `redige()` in `src/domain/parcours.ts` now hands them only to the `colis_attente` step, the only one that renders them; `npm run edge:sync` run, the Edge Function ships with the next deploy | a case in `tests/parcours.test.ts` asserting both directions (Gauthier gets neither field off the parcel step; LUMECAV still gets both on it), seen red with the fix reverted |
| W12-tel (phones) | fixed | A grey button says why under 760 px (`Btn`, `ChoixMedia`) and the menu row scrolls to its current entry (`Nav`); desktop unchanged. The top bar prints a refused "Retour"'s reason as `span#raison-retour.raison-tel`, with `aria-describedby` on the button, for the refusal of a named action only (secu snippet 1, applied in `TopBar.tsx` by the integration pass) | `tests/telephone.test.ts` 24 of 24 (render of `TopBar` with 4 `retour_etat()` answers) |
| F8 (draft edit race) | fixed | `0735_brouillon_verrou.sql`: `app.ligne_brouillon_verrou()`, a definer BEFORE INSERT/UPDATE/DELETE row trigger on `ligne` for authenticated writes only (`when (current_user = 'authenticated')`), takes FOR SHARE on the parent `commande`, so a draft write racing `b3_valider_lignes` is refused ("Lignes déjà validées : rechargez la commande", 42501) instead of landing. Client half: the draft update and delete ask for the ids back and fail on zero rows; the three draft hooks toast the server's words and reload the order. No new function is executable by authenticated (`05_catalogue` unchanged) | pgTAP `13_brouillon_verrou_test.sql` (15); `tests/rls.test.ts` two-session races, red with the trigger dropped |
| New role `lumecav_notif` (Slack drain) | new, by design | NOLOGIN NOINHERIT, member of `authenticator`, `statement_timeout 30s`; reached only through PostgREST with a 10-year JWT stored in the n8n credential `lumecav-notif-api`. EXECUTE on `public.notif_reserver` and `public.notif_marquer` only: it can read rendered Slack texts (amounts included) and mark rows sent, nothing else. Not a LOGIN role on purpose: a login role would inherit PUBLIC's pg_net grants (arbitrary outbound HTTP). The bot token lives only in n8n. Revoke without rotating `JWT_SECRET`: `revoke execute on function public.notif_reserver(integer), public.notif_marquer(uuid, boolean, text, text, text) from lumecav_notif;` | pgTAP `07_slack_test.sql` (94); `tests/slack-envoi.test.ts` (anon, authenticated, service_role, Jay and Gauthier refused; `lumecav_notif` through the real local gateway) |
| New role `webhook_ventes`, functions `woo-produit` and `verifier-fiche` | new, by design | `webhook_ventes`: NOLOGIN NOINHERIT, member of `authenticator`, `statement_timeout 60s`, EXECUTE on `public.vente_export_lot(jsonb)` only (no table, no other function); `app.est_webhook()` accepts its token only when its `iat` is at or above `app.webhook_ventes_jeton.iat_min` (one row, readable by nobody but that definer function), raised by `woo-install.sh --renouveler-jeton`, so a rotation revokes every older token; immediate stop `revoke webhook_ventes from authenticator;`. The service key never sits in n8n. `woo-produit` and `verifier-fiche` check the caller's K right with the caller's JWT, fetch only allowlisted shop hosts over https (no redirects, in n8n too) and never return raw upstream bodies; `verifier-fiche` writes with the service key but only through `k_verif_ia` / `k_controle2`, which re-check the named person's K right, and on the real clock a signed-in person can record only "non vérifié". The installers never put the token or the webhook secret on a command line. Known limit: the step 84 flag `p_id_verifie` is supplied by the browser (internal users only); it records where the ID came from and is not a server proof | pgTAP `08_ventes_woo_test.sql` (83), `14_verif_ia_test.sql` (53); `tests/ventes-woo.test.ts`, `tests/n8n-ventes-export.test.ts` (no `Bearer $(` or `--header=Authorization` in the installer) |
| M-4 follow-up: TOTP mandatory, account actions | fixed (client) plus aal2 gates (server) | `0740_comptes_2fa.sql` and the edge function `comptes`: TOTP is mandatory at sign-in for every account `app.mfa_obligatoire` names (S modifier, or B and C modifier: Admin and Lukasz with the seed). Admin resets a password or removes a lost phone's factor only at aal2 and never on its own account; the function asks `s_compte_cible` with the caller's JWT before the service key touches GoTrue, and the provisional password is returned once (`Cache-Control: no-store`), never logged or journaled. Limit: the imposed panels are enforced by the client (a modified client skips them, not the aal2 gates on Accès, cancellation and account actions). On 2026-09-28 no account on the VPS had a verified TOTP factor | pgTAP `11_comptes_2fa_test.sql` (107); `tests/comptes.test.ts` (47 with the function served) |
| Server watchdog band | new, by design | `0741_veille.sql`: `public.veille_alertes()` answers only S modifiers at aal2 (`app.exiger_aal2()`), `app.veille_noter()` is postgres and service_role only. The watchdog passes its secrets (anon key, Slack webhook, ping URL) to curl through root-only temp files, never argv | pgTAP `12_veille_test.sql` (52); `tests/veille.test.ts` |
| L-4 | fixed, plan below as executed | fixed 2026-09-29: vite 6.4.3, vitest 4.1.11, react-router-dom 7.18.4, supabase CLI pinned exactly at 1.226.4 with an override to tar 7.5.22; `npm audit` 0 vulnerabilities (was 9: 2 critical, 2 high, 5 moderate); no test needed a change. Step 2 (Vitest 4 fallout) needed nothing; step 3 went straight to v7 because the router has no relative links, forms, actions or fetchers | 1179 vitest, 54 scenario, 1697 pgTAP, tsc, lint, build |

**L-4 exact bump plan** (`npm audit` on 2026-09-28: 9 findings, 2 critical, 2 high, 5
moderate; Node 24.11.1). One commit per step, each gated by `npm run verify`,
`supabase test db` and `npm run test:scenario` on a freshly reset database.

1. Dev toolchain. In `package.json` `devDependencies`: `"vite": "^6.4.3"` (fixes the three
   vite advisories, <= 6.4.2, and pulls `esbuild ^0.25`, which fixes GHSA-67mh-4wv8-2f99;
   stay on Vite 6, whose default build target still covers older warehouse phones),
   `"vitest": "^4.1.11"` (fixes GHSA-82fw-gwwq-j7x9 and the vite-node chain; needs vite
   ^6 || ^7 || ^8 and Node ^20 || ^22 || >= 24), keep `@vitejs/plugin-react` 4.7.0 (accepts
   vite ^4.2 to ^7). Pin the CLI exactly, `"supabase": "1.226.4"` (1.226.4 pins `tar`
   7.4.3 exactly and is the last 1.x), and add
   `"overrides": { "supabase": { "tar": "7.5.22" } }` (same major; the CLI's postinstall only
   calls `extract` from `tar`). `npm install`, then
   `./node_modules/supabase/bin/supabase.exe --version` must print 1.226.4. If the
   postinstall fails with the override, drop it and record `tar` as an accepted dev-only
   risk: it only extracts the CLI's own GitHub release archive.
2. Vitest 4 fallout. `vi.restoreAllMocks()` no longer resets `vi.fn()` state: add
   `vi.clearAllMocks()` in `afterEach` where call counts are asserted
   (`tests/ai-lecture.test.ts`, `tests/video-envoi.test.ts`). Check first that the `'@'`
   alias (`vitest.config.ts`) and `import.meta.glob(..., { query: '?raw' })`
   (`tests/telephone.test.ts`) still resolve under Vite's module runner.
3. React Router, in two commits. (a) On 6.30.6, turn on the v7 behaviours:
   `createBrowserRouter(routes, { future: { v7_relativeSplatPath: true, v7_fetcherPersist: true,
   v7_normalizeFormMethod: true, v7_partialHydration: true, v7_skipActionErrorRevalidation: true } })`
   in `src/router.tsx` and `<RouterProvider router={router} future={{ v7_startTransition: true }} />`
   in `src/App.tsx`; run the gates. (b) `"react-router-dom": "^7.18.4"`, drop the flags. The
   v7 package re-exports `react-router`, so the import sites stay; `useBlocker`
   (`ChoixMedia.tsx`) and `UNSAFE_LocationContext` / `UNSAFE_RouteContext` (`Embarque.tsx`)
   are still exported (`tsc` confirms). The open-redirect advisory (GHSA-wrjc-x8rr-h8h6) is
   not reachable today: every `navigate` / `Link` target is a literal or `tache.lien`, which
   only definer RPCs write since 0712.
4. Expected result: `npm audit` 0 critical, 0 high after step 1, 0 findings after step 3.
   Update the L-4 row above and the pin wording in `CLAUDE.md`.
