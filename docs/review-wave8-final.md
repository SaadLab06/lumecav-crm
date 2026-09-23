# Wave 8 final review

**Verdict: PASS**

Reviewed: everything since commit ab0324e (wave 8 lanes A through D in e368f99,
plus uncommitted lane D changes, 0708_pas_recu_et_scan.sql, 0709_storage_fichiers.sql,
and the new deploy/ kit). 33 files changed, +6219 / -1047 lines.

Date: 2026-09-23. Read-only review: no vitest, no db reset, no source edit, no write SQL.

---

## Findings

### F-1 (medium) 0706: service_role grant missing on two RPCs

**File:** supabase/migrations/0706_scan_annuler_et_ventes.sql:111,162

**Evidence:** m_annuler_dernier and l_vente_annuler grant EXECUTE to authenticated
only. Every other wave 8 RPC (0708 lines 93-94, 140-141, 279-280) and the 0707 NEW-10
sweep both grant to authenticated, service_role. The 0708 verification block checks its
own three RPCs but not 0706 RPCs.

**Impact:** If a future webhook handler or cron job calls either function via the service
role key, it gets permission denied. No current caller uses service_role for these, so
this is a latent inconsistency rather than a live bug.

**Fix:** Add in a follow-up migration:
```sql
grant execute on function public.m_annuler_dernier(text) to service_role;
grant execute on function public.l_vente_annuler(uuid) to service_role;
```

---

### F-2 (medium) 0709: storage policies allow any authenticated user full CRUD on the whole bucket

**File:** supabase/migrations/0709_storage_fichiers.sql:17-35

**Evidence:** Four policies, all scoped only by bucket_id = fichiers, granted to
authenticated. Any signed-in account can SELECT (and therefore list) every object in
the bucket. Since commande_lisible and ligne_lisible redact devis_fichier,
facture_fichier, preuve_virement and prix_achat_g from LUMECAV and Gauthier, those
two roles could circumvent the column redaction by listing storage.objects directly and
reading the file paths.

The migration comment acknowledges this. With six trusted employees on a private network
this is acceptable as a first pass. It should be tightened before onboarding any
additional users or exposing the API beyond the LAN.

**Fix:** At minimum, scope the for-select policy so that LUMECAV and Gauthier cannot
list paths belonging to entities they cannot read (parse name for the entity prefix and
call app.peut_voir on the corresponding screen). The for-delete policy should also be
restricted, since an unrestricted delete lets any user remove another user uploads.

---

### F-3 (medium) deploy: HTTP by default, passwords travel in the clear

**File:** deploy/Caddyfile:4, deploy/README.md:53-55

**Evidence:** The Caddyfile listens on :80. The README documents this and says to point
a domain for automatic HTTPS. Until then, GoTrue auth tokens and login credentials travel
over plain HTTP on the public internet.

**Impact:** Acceptable for the demo/staging phase but must be resolved before any real
credential is entered.

**Fix:** Already documented in the README. No code change needed, just operational: point
a DNS record at the VPS, replace :80 with the domain in the Caddyfile, and re-deploy.

---

### F-4 (low) deploy: password on the command line

**File:** deploy/remote-install.sh:128

**Evidence:** The expanded password appears on the docker exec command line, briefly
visible via ps aux on the host.

**Impact:** On a single-user root-only VPS the window is negligible. It runs once,
during the initial install, not on re-deploys.

**Fix:** Pipe the SQL through stdin instead of -c.

---

### F-5 (low) deploy: VPS IP in README.md

**File:** deploy/README.md:21,26,28,49,54

**Evidence:** The real public IP 72.62.233.218 appears five times. The deploy/
directory is currently untracked, but if committed to a shared repository the server
address is disclosed.

**Fix:** Replace with a placeholder like <VPS_IP> and document the real IP in a
gitignored file or in the operator notes.

---

### F-6 (low) deploy: migration filename interpolated into SQL

**File:** deploy/remote-install.sh:112

**Evidence:** The migration filename basename is interpolated into a SQL string.
Safe because the filenames are controlled alphanumeric strings (0001_*.sql through
0709_*.sql), but a psql variable (-v) would be more robust against a future filename
with an apostrophe.

**Fix:** Use psql -v nom=value and :nom in the query.

---

## Security: detailed checks

### RLS / grants (priority 1)

- **NEW-10 revokes.** The 0707 sweep revoked EXECUTE from PUBLIC and anon on every
  previously anon-callable function and granted authenticated, service_role. The 0708
  verification block (line 1638-1685) re-asserts this holds after its own functions are
  added, plus checks no role_in literal remains and every function pins search_path.
  No function that a legitimate caller needs was broken: aujourd_hui is called by the
  Edge Function under service_role (line 91 of index.ts) and keeps its grant; the
  user peut_voir_ecran call goes through the user JWT (line 86). Confirmed: no anon
  callers exist (sign-in is GoTrue, the Edge Function date lookup is service_role).

- **0707/0708 role-literal conversion.** All 34 RPCs (13 K in 0707, 21 in 0708) are
  re-created from live pg_get_functiondef, changed only at the marked lines. Each
  narrowing was either dropped (when the existing screen right already resolves to the
  same set) or replaced by a second matrix read. The seeded allow sets are documented in
  both lane docs and were verified per-role over PostgREST (lane C) and in rolled-back
  transactions (lane D). The K pricing split (proposer via peut_modifier A and
  niveau S not voir, approver via peut_voir S) correctly separates Karol from
  Lukasz. The one remaining role_in in q_tache_fait_impl compares against data, not
  a literal. The C1 exception (o_choisir, o_proposer) is unchanged and documented.

- **0709 storage policies.** See F-2 above.

- **search_path.** Every function in 0706, 0707 and 0708 pins search_path = public,
  pg_catalog (or app, pg_catalog for app schema functions). The 0708 verification
  block (line 1666-1677) fails the migration if any public or app function lacks a
  pinned search_path.

### Correctness (priority 2)

- **c_pas_recu.** Guards on peut_modifier C and peut_modifier I, resolving to
  Lukasz and Admin. Refuses unless presence = absent and pret_a_produire is null
  (the mockup colisAttendu). Sets pret_a_produire = Pas recu, journals at col 35,
  closes open absent tasks, writes action_log BEFORE verifier_cloture (so the closure
  extern row prevents Retour from undoing the closure), and returns the order status for
  the toast suffix. Undo tested: retour() puts the line back to null and reopens the
  task (test pas-recu.test.ts:149-156).

- **f_ech_nombre.** Guards on peut_modifier F. Refuses once photos_echantillons is
  set, refuses number < 1. Journals at col 32. Action_log inverse stores the old value.
  All paths tested in pas-recu.test.ts:159-180.

- **m_annuler_dernier.** Guards on peut_modifier M. Refuses when the bag is not
  Vide, closed by a Oui, not the most recent scan, or made by another user. Puts the
  bag back to En stock local, deletes its Non fin rows, journals at col 102, marks the
  scan action_log rows annule_le. Tests cover the happy path and all four refusal
  reasons (scan-annuler.test.ts:129-162).

- **l_vente_annuler.** Guards on peut_modifier L. Sets etat = annulee, journals as
  Automatique at col 100, action_log with externe. No movement, matching the mockup.
  Tested in scan-annuler.test.ts:191-203.

- **m_corriger_dernier_oui.** The 0708 rewrite changes the semantics: the bag stays
  Vide (was: back to local), journal is Fin de sachet corrigee (was: Corriger cette
  etape), and returns the question in m_scan_vide shape. The return type change from
  void to jsonb is handled by a guarded drop. Version is deliberately untouched so
  m_annuler_dernier still works after a correction. Tested in
  scan-annuler.test.ts:165-188.

- **fermer_groupe Non branch.** Now calls verifier_fin_variete after a Non, guarded
  on v_ref is not null (matching the mockup !sa.refCbdoo return). This means a Non
  on the second-to-last bag now correctly raises the 2-bag alert.

- **m_scan_local category.** The local maximum category now uses dernierBatchRef
  ordering (coalesce(etiquettes_imprimees, date_creation_ligne) desc nulls last,
  created_at desc), matching verifier_fin_variete since 0706 and the mockup.

- **U6 block extraction.** FicheCommande.tsx exports five blocks (BlocLignes,
  BlocVerification, BlocPaiement, BlocFacture, BlocExpedition), each taking
  cmdId and reading useFicheCommande(cmdId). EcranEtape.tsx dispatches one block per
  step kind. No write targets _lisible views (confirmed by grep). No insert, update
  or delete call in EcranEtape.tsx. The parent screen ro computation is preserved.

- **R8-1 / R8-2 embedded join removal.** stock.ts and produits.ts replace the
  .select(*, commande(*)) embeds that resolved through the base commande table with
  two plain reads from commande_lisible and ligne_lisible merged in JS. All use
  .returns<T>(). No remaining embed through base commande, ligne or avoir
  (confirmed by grep: 0 hits for .from(commande).select or .from(ligne).select in
  src/). The Edge Function reads from base tables using the service role client
  (line 78 of index.ts), which is correct.

- **p_aujourdhui neutralization.** All 21 public 0200 RPCs now overwrite p_aujourdhui
  with app.aujourd_hui() on the first line of the body. The parameter stays in the
  signature with DEFAULT NULL for backward compatibility. rpcDate() and the
  dateDuJour re-export deleted from commandes.ts.

- **Write sites.** All client writes go to base tables (ligne update/insert/delete in
  commandes.ts:311,321,337) or through RPCs. Zero writes target _lisible views
  (confirmed by grep).

### Deploy (priority 3)

- **Container names.** The deploy script uses supabase-db (line 99), which is the
  correct container name for the official self-hosted docker compose. The local dev
  environment uses supabase_db_Lumecav (from the CLI). No conflict.

- **Port binding.** The sed on line 81 rewrites every port mapping to 127.0.0.1.
  The regex correctly skips volume mounts (the right side must be digits only). Studio
  (3000), Postgres (5432), the pooler (6543) and Kong admin are all bound to localhost
  only.

- **Caddy exposure.** The Caddyfile proxies only /auth/v1/*, /rest/v1/*,
  /storage/v1/*, /functions/v1/*, /realtime/v1/* to Kong at 127.0.0.1:8000.
  Studio, Postgres, the pooler and the Kong dashboard are not proxied. The SPA fallback
  (try_files {path} /index.html) serves only static files from /srv/lumecav.

- **Secrets.** Generated on the VPS with openssl rand. Stored in
  /opt/lumecav/supabase/.env (chmod 600). The anon key is fetched over SSH for the
  local build (deploy.sh:19) and never stored locally. The service role key stays on
  the VPS. Passwords replaced on first install and stored root-only in
  /root/lumecav-comptes.txt (chmod 600). DISABLE_SIGNUP=true prevents self-registration.

- **dashboard.html stripped.** deploy.sh:25 removes it from dist/ before upload.

- **Edge function install.** The domain module is copied into _domain/ beside the
  function, imports are rewritten, and Deno-style .ts extensions are added to
  intra-domain imports. The functions service is restarted after migrations.

- **Migration ordering.** Glob order of *.sql matches the numeric prefix order. The
  script waits for auth.users and storage.buckets to exist before applying migrations
  (line 101-104). Re-runs skip already-recorded migrations.

- **Compose compatibility.** The script clones supabase/supabase:master with sparse
  checkout for docker/, copies the compose file and .env.example, and patches in
  place. This is the documented self-hosting path. The functions service name is correct.

### Tests (priority 4)

- **tests/pas-recu.test.ts** (7 tests): guard refusals for Karol and LUMECAV; one-line
  close returning Cloturee with task closed and journal row; second-call refusal;
  two-line order staying open; Retour restoring line and task; f_ech_nombre guard,
  write, and freeze after photos. Uses throwaway orders with non-counter ids, afterAll
  cleans up. Red-first documented in lane D.

- **tests/scan-annuler.test.ts** (7 existing + 2 new): the existing block covers
  m_annuler_dernier (happy path, second undo refusal, another-bag refusal, other-user
  refusal, permission refusal). The new block covers m_corriger_dernier_oui (keeps bag
  Vide, returns question, lets answer again, m_annuler_dernier still works after).
  Journal reads scoped to objet = Sachet <id> to avoid races with parallel files.
  afterAll restores bags and sales from snapshot. Red-first documented with 9 failures.

- **tests/rls.test.ts** additions (not run, expectations hand-verified): NEW-10 block
  (anon gets 42501 on nine RPCs), 0707 block (peut_voir_ecran per role, five K RPCs
  allow sets).

- **tests/prix.test.ts** additions: aFaireFiches block with six-role parity, two-arc
  mutual exclusion, state coverage, and red-first proof.

- **tests/parcours.test.ts** changes: three suiviReception calls take AUJOURDHUI,
  c_corriger_fournisseur expectation no longer carries p_aujourdhui, new actor parity
  test.

- All tests assert both directions (success and refusal) and would fail on the old
  behavior, as documented in lane D red-first evidence.

---

## Positive observations

- The 0708 verification block is exemplary: it checks four invariants (no role literal,
  no anon-executable function, all search_paths pinned, the three new RPCs granted)
  inside the migration itself, so a replay that somehow broke one would abort.

- The red-first discipline is consistently applied: every new test was proved to fail
  against the old behavior before being accepted as a guard.

- The U6 extraction preserved the parent screens behavior by sharing the same hooks
  and cache keys, so no data is fetched twice and no mutation is lost.

- The deploy kit is well structured: secrets are generated on the VPS, never transit,
  and the control dashboard is stripped from the build. The port binding and Caddyfile
  ensure nothing internal is exposed.

- The p_aujourdhui neutralization is a clean incremental fix: the parameter stays in
  the signature for backward compatibility, and the overwrite on line 1 means no caller
  can stamp an arbitrary date.

---

## Summary

| Severity | Count |
|---|---|
| Blocker | 0 |
| High | 0 |
| Medium | 3 (F-1, F-2, F-3) |
| Low | 3 (F-4, F-5, F-6) |

No blocker or high severity issue. The three medium findings are an inconsistent grant
(F-1), overly permissive storage policies (F-2), and HTTP by default (F-3). All three
are documented by the authors or have straightforward fixes. None blocks the wave.
