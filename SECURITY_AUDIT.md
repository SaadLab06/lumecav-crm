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
| Dependency audit | PARTIAL | L-4 |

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
| L-4 | open | dependency bump not approved | |
| F8 | open (Low) | draft edit racing "Valider les lignes"; documented in the review | |

Totals: `supabase test db` 821 pass; `npm test` 323 pass; `npm run test:scenario` 50 pass;
typecheck (app), lint, build clean. Lint `security_definer_view` on the three `*_lisible`
views is an accepted exception (see section 4).

Not yet in scope, raise with the owner: `etiquettes_imprimees`, `etiquettes_recollees`,
`sachets_etiquetes` are dates still visible to Gauthier and Jay.
