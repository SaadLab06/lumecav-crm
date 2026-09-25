# Wave 10, lane DEPLOY: ship real OCR on the VPS

Scope: `deploy/remote-install.sh`, `deploy/deploy.sh`, `deploy/README.md`, `deploy/ACCESS.md`.
Nothing was deployed, nothing ran on the VPS, nothing was committed.

Diff summary after the review fixes (`git diff --stat -- deploy/`):

```
 deploy/ACCESS.md         | 20 +++++++++--
 deploy/README.md         | 58 ++++++++++++++++++++++++-------
 deploy/deploy.sh         |  4 ++-
 deploy/remote-install.sh | 90 +++++++++++++++++++++++++++++++++++++++++++++---
 4 files changed, 150 insertions(+), 22 deletions(-)
```

The first version of this report quoted `45` lines for remote-install.sh and `93 insertions`:
it was written before the worker-timeout block (168-189) was added, and before the review
fixes. Every line number below is the final one.

## What changed

### deploy/remote-install.sh

| Lines | Change |
|---|---|
| 5 | Header: "refresh the edge functions" (plural). |
| 97-115 | New block, after the every-run `setenv` calls and **before** `docker compose up -d` (line 192). Reads `$ROOT/n8n/lecture.secret` with `tr -d '\r\n'` (strips the trailing LF of the 65-byte file, and a CR if one ever sneaks in), checks it against `^[A-Za-z0-9+/=_-]+$` (hex or base64, nothing compose would interpolate or cut at `#` or whitespace), then `sed -i '/^N8N_LECTURE_SECRET=/d'` and `printf 'N8N_LECTURE_SECRET=%s\n' >> $SB/.env`, then `chmod 600`. The secret never reaches sed's replacement text, never an external command's argv (`printf` is a builtin), never stdout. Missing or empty file: `== WARNING: ... missing or empty; document reading answers 503 until it exists and deploy.sh runs again`, and the script continues. Bad characters: warning, previous value left untouched. |
| 117-135 | The override comment covers both services and (review fix) no longer claims Compose merges the file automatically. The quoted heredoc gains a `functions:` service: `SITE_URL: ${SITE_URL}`, `N8N_LECTURE_URL: http://n8n:5678/webhook/lumecav/lecture`, `N8N_LECTURE_SECRET: ${N8N_LECTURE_SECRET}`. Still `<<'YML'`, so compose interpolates from `$SB/.env`. |
| 137-148 | **Review fix.** Appends `docker-compose.override.yml` to `COMPOSE_FILE` in `$SB/.env` when that key is set and does not list it yet. See "Review fixes" below. |
| 150 | Section header "edge functions". |
| 162-166 | Installs `lire-document`: `rm -rf` + `mkdir` + plain `cp` of `index.ts` into `$SB/volumes/functions/lire-document`. Its only import is `https://esm.sh/@supabase/supabase-js@2.45.4` (read `supabase/functions/lire-document/index.ts:22`), no relative import, so no rewriting as parcours needs. |
| 168-179 | Worker wall clock. Rewrites the upstream-owned `volumes/functions/main/index.ts` on every run: `const workerTimeoutMs = 1 * 60 * 1000` becomes `4 * 60 * 1000` (sed on the whole line, so a second run writes the same line). No such line: WARNING, script continues. This applies to **every** function the main service starts (`parcours` included), not only `lire-document`. `memoryLimitMb = 150` is left as upstream ships it. |
| 180-189 | Gateway check, read only. An awk reads the first `timeout:` after `cluster: functions` in `volumes/api/envoy/lds.template.yaml`; under 110 s, or not found, it logs a WARNING. It never changes the file and never fails the deploy. |
| 191-192 | `docker compose pull -q && docker compose up -d` in `$SB` (unchanged; now also loads the override, see review fixes). |
| 229-231 | Comment on the existing `restart functions`: it picks up new function code and the new worker lifetime when `up -d` kept the container. |
| 233-239 | **Review fix.** After the restart, `docker inspect` checks that `supabase-auth` has `GOTRUE_PASSWORD_MIN_LENGTH` and `supabase-edge-functions` has `N8N_LECTURE_URL`; either missing logs a WARNING. |

Ordering on every run: `.env` secret (101-115), override written (123), override listed in
`COMPOSE_FILE` (141-148), both functions copied (154-166), worker lifetime (174-179), gateway
check (182-189), then `docker compose pull && up -d` (192, recreates `auth` and `functions`
whenever their merged environment changed), migrations, `restart functions` (231), env check
(235-239).

### deploy/deploy.sh

| Lines | Change |
|---|---|
| 25-26 | Comment: AI n8n reads steps 3, 4, 21, 29 through lire-document; without the secret those reads answer 503. Placed above the command, not inside the `\` continuation. |
| 28 | `VITE_AI_DRIVER=fixtures` becomes `VITE_AI_DRIVER=n8n` (driver name checked in `src/adapters/ai.ts:205-210`). |

Step 1/3 of deploy.sh runs remote-install.sh (function + secret + recreate) before step 2/3 builds with the n8n driver, so the published build never precedes its backend.

### deploy/README.md

| Lines | Change |
|---|---|
| 44-47 | The app URL is `https://72-62-233-218.sslip.io`; the old `http://72.62.233.218` no longer serves the app and the move logs everyone out once. |
| 62-69 | "What deploy.sh does": installs `parcours` and `lire-document`, copies the n8n secret into `.env`, builds with `VITE_AI_DRIVER=n8n`. |
| 89-95 | **Review fix.** The override is appended to `COMPOSE_FILE`; upstream's `.env` sets that key, so earlier deploys most likely ran GoTrue on its defaults; the deploy log now warns when a container lacks the settings. |
| 95-101 | Section 3 MFA rewritten from `MfaPortail.tsx` / `hooks/mfa.ts` / migration 0715: sensitive actions (access rights, cancelling an order) are refused with "MFA requise" below aal2; the CRM opens the code prompt, or with no factor sends the user through "Configurer la 2FA" to a QR code and a 6-digit code; the same panel sits under "Double authentification" in the top bar; once enrolled the prompt opens by itself after sign-in. |
| 150-155 | Section 5: `deploy/mise-en-service.sh` (one-off go-live: purges demo data and switches to the real clock), after which the business date follows the real calendar. Adapters bullet: AI reads real files for steps 3, 4, 21, 29; checks 85 and 92 stay on fixtures. |
| 183-192 | n8n section: "Not yet wired" replaced by how it is wired (lire-document, env names, where the secret comes from, 503 when it is missing, how to rotate it with the n8n credential `lumecav-webhook`). |
| 230-240 | Runbook step 3 mentions lire-document and its secret, and (review fix) gains the two checks: `grep -n '^COMPOSE_FILE'` in `.env`, then `printenv` of `GOTRUE_PASSWORD_MIN_LENGTH` in auth and `N8N_LECTURE_URL SITE_URL` in functions. |
| 242-245 | Step 3b points to the real UI ("Double authentification" then "Activer la 2FA") instead of a nonexistent "Auth settings" page. |

### deploy/ACCESS.md

| Lines | Change |
|---|---|
| 21-23 | Old `http://72.62.233.218` no longer serves the CRM; the move logged everyone out once. |
| 47-54 | Where `N8N_LECTURE_SECRET` lives. Two-factor note for Admin and Lukasz, and lost-phone recovery (delete the row in `auth.mfa_factors`). |
| 72, 76 | Log table: `supabase-edge-functions` now also `lire-document` (status only, never the file); `n8n` also document reading. |
| 108-111 | Redeploy section: real OCR is live; business date follows the real calendar once `deploy/mise-en-service.sh` has run. |

## Verification (first pass)

**Syntax.**

```
$ bash -n deploy/remote-install.sh && echo OK ; bash -n deploy/deploy.sh && echo OK
remote-install.sh: bash -n OK
deploy.sh: bash -n OK
```

**Override YAML against a stub compose** (Docker 29.7.2, Compose v5.5.0, `docker compose
config` only, nothing started). *Superseded*: the stub had no upstream `.env`, so it could not
see the `COMPOSE_FILE` problem the review found. The real-upstream check is under "Review
fixes". What the stub run still shows: the override merges into an explicit `environment`
map or list without dropping upstream keys, and with the key removed from `.env` compose
warns and passes an empty string (lire-document then answers 503, as documented):

```
level=warning msg="The \"N8N_LECTURE_SECRET\" variable is not set. Defaulting to a blank string."
      N8N_LECTURE_SECRET: ""
```

**Secret copy and idempotence.** The exact code of `setenv()` and of lines 87-115 was
extracted from remote-install.sh into a harness and sourced under `set -euo pipefail`
against scratch `$ROOT` and `$SB`:

```
--- case hex (65-byte file, trailing LF), with a stale old value in .env
idempotent: .env identical after run 2          (sha256 of .env after run 1 == after run 2)
no secret in output (run output: '')
1                                                (exactly one N8N_LECTURE_SECRET line)
value exact
--- case base64 with + / = _ - and CRLF
value exact, CR stripped
--- case missing file
== WARNING: .../n8n/lecture.secret missing or empty; document reading answers 503 until it exists and deploy.sh runs again
exit=0
--- case empty file
== WARNING: ... missing or empty; ...           exit=0
--- case bad chars (dollar, space), existing good value must survive
== WARNING: ... has characters .env cannot carry; N8N_LECTURE_SECRET left as it was
exit=0
N8N_LECTURE_SECRET=keepme
```

The guards were made to fail first: the same block with the `sed .../d` line removed leaves
**2** key lines after two runs, and the leak probe fires on a string that contains the
secret. A second run rewrites `.env` identically, so `up -d` sees no config change and does
not recreate the container needlessly (deploy.sh runs remote-install.sh twice per deploy, so
this path is exercised on every deploy).

`set -euo pipefail` review: the only new command substitution is guarded by
`[ -r ] && [ -s ]`; no `grep` without `if`; `$secret` and `$motif` are always set before use;
the regex sits in a variable so `[[ =~ ]]` does not need quoting tricks.

**Recovery note in ACCESS.md.** Checked locally inside `BEGIN ... ROLLBACK`:
`has_table_privilege('postgres','auth.mfa_factors','DELETE')` is `t` and
`delete from auth.mfa_factors where false` runs (`DELETE 0`), with `postgres` not superuser.

## Open risks (updated after the review fixes)

1. **Edge runtime worker limits.** The wall clock is handled: the script now sets
   `workerTimeoutMs` to 4 min (verified below against upstream `main/index.ts`). It applies to
   every function the main service runs, so a stuck `parcours` request can hold a worker for
   up to 4 min instead of 1 (low risk: parcours calls are short). Still open:
   `memoryLimitMb = 150` is unchanged; lire-document accepts 15 MB files (about 20 MB of
   base64, held several times while parsing and re-serialising), so a file near the cap could
   be killed by the runtime with a generic error. Typical invoices and labels (a few hundred
   KB) are far inside it. The comment's reading of the per_worker policy ("stops routing at
   half the wall clock") was not checked against edge-runtime source in this lane; 4 min
   leaves enough under either reading. The gateway check is an awk heuristic that only
   logs a WARNING. `main/index.ts` is upstream-owned: upstream's `update.sh` would put 60 s
   back, and the next `deploy.sh` rewrites it.
2. **Secret must equal the n8n credential.** The copied file has to match the value stored in
   the n8n credential `lumecav-webhook`, or n8n answers 403 and the CRM shows
   "service de lecture HTTP 403". Not checkable locally.
3. **Charset assumption.** The 65-byte file is consistent with 64 hex or 64 base64 chars plus
   LF, both accepted. Anything else is refused with a WARNING (on a first copy that means 503).
4. **deploy.sh now always builds with `VITE_AI_DRIVER=n8n`.** On a box without n8n or the
   secret, uploads at steps 3, 4, 21 and 29 fail (503 or 502) instead of falling back to
   fixtures. Intended, and the deploy log says so.
5. **CORS allowlist.** Only `SITE_URL` is set, not `ALLOWED_ORIGINS`, so both functions also
   echo `http://localhost:5173` and `http://127.0.0.1:5173` (the code's default). Low risk,
   since a session JWT is per origin; adding `ALLOWED_ORIGINS: ${SITE_URL}` to the override
   would make it strict.
6. **n8n network attachment.** n8n joins `supabase_default` as an external network. `up -d`
   keeps that network, but a `docker compose down` of the Supabase stack would detach n8n
   until n8n is restarted (pre-existing, unchanged here).
7. **`deploy/mise-en-service.sh`** is referenced by name in both docs; another lane writes it.
8. **First deploy after the COMPOSE_FILE fix changes auth too.** If the VPS `.env` has
   `COMPOSE_FILE` (very likely, see review fixes), the next `up -d` recreates `auth` with the
   M-4 settings for the first time: a 12-character minimum on passwords set from then on (the
   six 18-character passwords are unaffected) and the explicit TOTP flags. Whether the VPS
   really ran without them is unconfirmed (no SSH in this lane); README step 3's `grep`
   answers it before the deploy.

## Post-deploy checks for whoever deploys (none prints the secret)

```bash
# Before: expect a COMPOSE_FILE line (the deploy appends the override to it)
ssh root@72.62.233.218 "grep -n '^COMPOSE_FILE' /opt/lumecav/supabase/.env"
# After:
ssh root@72.62.233.218 "grep -n '^COMPOSE_FILE' /opt/lumecav/supabase/.env"   # ...:docker-compose.override.yml
ssh root@72.62.233.218 "docker exec supabase-auth printenv GOTRUE_PASSWORD_MIN_LENGTH"   # 12
ssh root@72.62.233.218 "docker exec supabase-edge-functions printenv N8N_LECTURE_URL SITE_URL"
ssh root@72.62.233.218 "docker exec supabase-edge-functions sh -c 'test -n \"\$N8N_LECTURE_SECRET\" && echo secret set'"
ssh root@72.62.233.218 "grep -n 'workerTimeoutMs =' /opt/lumecav/supabase/volumes/functions/main/index.ts"   # 4 * 60 * 1000
ssh root@72.62.233.218 "ls /opt/lumecav/supabase/volumes/functions/"   # expect lire-document  main  parcours ...
```

The deploy log itself now prints `== WARNING: supabase-... has no ...` if either container
misses its override. Then one real upload at step 3 as Karol or Lukasz.

## Review fixes

Four findings came back; two pairs describe the same defect.

### Findings 1 and 3 (blocker): the override never loaded. Confirmed, fixed.

**Confirmed.** Upstream `docker/.env.example:11` is `COMPOSE_FILE=docker-compose.yml`
(CHANGELOG 0.5.0, 2026-06-03: "Added `COMPOSE_FILE` to `.env.example`"). remote-install.sh
copies that file to `$SB/.env`, and with `COMPOSE_FILE` set Compose loads only the files it
lists, so `docker-compose.override.yml` was ignored by `up -d`. Reproduced on a copy of the
real upstream `docker/` directory (not a stub), `.env` from `.env.example`, running the
script's own `setenv()` and every-run block (from `# Every run` to `log "Starting Supabase"`,
extracted with awk) under `set -euo pipefail`, then `docker compose config` only:

```
--- before fix
COMPOSE_FILE=docker-compose.yml
N8N_LECTURE_URL=0 N8N_LECTURE_SECRET=0 GOTRUE_PASSWORD_MIN_LENGTH=0 GOTRUE_MFA_TOTP_ENROLL_ENABLED=0 functions.SITE_URL=0
merged functions env: JWT_SECRET SUPABASE_ANON_KEY SUPABASE_DB_URL SUPABASE_PUBLIC_URL
                      SUPABASE_PUBLISHABLE_KEYS SUPABASE_SECRET_KEYS SUPABASE_SERVICE_ROLE_KEY
                      SUPABASE_URL VERIFY_JWT
```

**Fix** (`deploy/remote-install.sh:137-148`), right after the override is written and before
`up -d`:

```bash
cf=$(awk '/^COMPOSE_FILE=/{v=substr($0,14)} END{print v}' "$SB/.env" | tr -d "\r\"'")
if [ -n "$cf" ]; then
  case ":$cf:" in
    *:docker-compose.override.yml:*) ;;
    *) log "Listing docker-compose.override.yml in COMPOSE_FILE"
       setenv COMPOSE_FILE "$cf:docker-compose.override.yml" ;;
  esac
fi
```

It appends rather than overwrites, so an override added with upstream's `./run.sh config add`
survives, and it puts ours last so its keys win. Quotes and CR are stripped the way upstream's
`run.sh` reads the key. awk reads the whole file, so no grep exit status or SIGPIPE can trip
`set -e`/`pipefail`. `setenv`'s sed uses `|`, which no compose file name contains. Also:
the comment at 117-119 is corrected, and a post-restart check (233-239) warns in the deploy
log if `supabase-auth` lacks `GOTRUE_PASSWORD_MIN_LENGTH` or `supabase-edge-functions` lacks
`N8N_LECTURE_URL`. It uses `docker inspect` (no tool needed inside the image) and `grep >
/dev/null` (reads all input, prints nothing, so the secret that `inspect` lists never shows).

**Verified.** Same harness, after the fix. Windows Compose splits `COMPOSE_FILE` on `;`, so
these runs set `COMPOSE_PATH_SEPARATOR=:` to match Linux, where the VPS runs; the before-fix
run above gives the same zeros with that setting.

```
--- (a) upstream .env, run 1
== Listing docker-compose.override.yml in COMPOSE_FILE
11:COMPOSE_FILE=docker-compose.yml:docker-compose.override.yml
config exit=0
N8N_LECTURE_URL=1 N8N_LECTURE_SECRET=1 GOTRUE_PASSWORD_MIN_LENGTH=1 GOTRUE_MFA_TOTP_ENROLL_ENABLED=1 functions.SITE_URL=1
      N8N_LECTURE_SECRET: <redacted>
      N8N_LECTURE_URL: http://n8n:5678/webhook/lumecav/lecture
      SITE_URL: https://72-62-233-218.sslip.io
      SUPABASE_URL: http://api-gw:8000
      GOTRUE_MFA_TOTP_ENROLL_ENABLED: "true"
      GOTRUE_MFA_TOTP_VERIFY_ENABLED: "true"
      GOTRUE_PASSWORD_MIN_LENGTH: "12"
(a) merged N8N_LECTURE_SECRET equals lecture.secret (value not printed)
--- (a) run 2
exit=0
(no COMPOSE_FILE log, no WARNING on run 2)
idempotent: .env, override and main/index.ts identical after run 2
1   (COMPOSE_FILE lines)
1   (N8N_LECTURE_SECRET lines)
0   (secret occurrences in run 2 output)
--- (c) COMPOSE_FILE="docker-compose.yml:docker-compose.logs.yml" (quoted, extra override)
before: analytics service=1 N8N_LECTURE_URL=0
== Listing docker-compose.override.yml in COMPOSE_FILE
11:COMPOSE_FILE=docker-compose.yml:docker-compose.logs.yml:docker-compose.override.yml
after:  analytics service=1 N8N_LECTURE_URL=1 GOTRUE_PASSWORD_MIN_LENGTH=1
run 2: .env unchanged
--- (d) no COMPOSE_FILE line (pre-0.5.0 .env)
    no COMPOSE_FILE log
    config: N8N_LECTURE_URL=1 GOTRUE_PASSWORD_MIN_LENGTH=1      (automatic merge, untouched)
--- (e) override already listed, in the middle
    no COMPOSE_FILE log
    COMPOSE_FILE untouched
    config: N8N_LECTURE_URL=1 GOTRUE_PASSWORD_MIN_LENGTH=1
```

An empty `COMPOSE_FILE=` is left alone: Compose itself refuses it (`docker compose config`
exits 1 on the directory path), so no stack could have started with it.

The post-restart check, extracted with awk and run with a stubbed `docker` under
`set -euo pipefail` (then its template run once against a real local container:
`supabase_edge_runtime_Lumecav` lists `N8N_LECTURE_URL` and matches `^SUPABASE_URL=`):

```
--- ok      (both keys present)          exit=0, no output
--- nofn    (functions lacks the key)    == WARNING: supabase-edge-functions has no N8N_LECTURE_URL; docker-compose.override.yml was not applied
--- gone    (containers missing)         both WARNINGs, exit=0
secret occurrences across all three outputs: 0
```

**Docs.** README section 3 (89-95) now says the override is listed in `COMPOSE_FILE` and why
earlier deploys probably missed it; runbook step 3 (233-240) has the `COMPOSE_FILE` grep and
the `printenv` checks for auth and functions. ACCESS.md makes no claim about the override and
is unchanged.

### Findings 2 and 4 (medium): report out of date. Confirmed, fixed.

**Confirmed.** The worker-timeout and gateway block was added to remote-install.sh at 12:11,
after this report was written at 11:54, so the report neither described nor verified it, its
line numbers were off (`up -d` cited at 156, `restart functions` at 193/194) and its stat said
45 lines / 93 insertions.

**Fixed** in this file: diff stat, every line reference (tables and ordering above), the
remote-install table now describes 168-179 and 180-189 and says the 4 min applies to every
function, open risk 1 is rewritten, and risk 8 is new. The block's verification, run with the
same harness on a copy of upstream `volumes/functions/main/index.ts` and
`volumes/api/envoy/lds.template.yaml`:

```
upstream:                 203:  const memoryLimitMb = 150
                          204:  const workerTimeoutMs = 1 * 60 * 1000
after run 1 and run 2:    203:  const memoryLimitMb = 150
                          204:  const workerTimeoutMs = 4 * 60 * 1000
upstream route timeout 150s: no WARNING
--- guard: route timeout set to 60s
== WARNING: gateway functions route timeout is 60s in .../lds.template.yaml; slow document reads need 110s or more
--- guard: workerTimeoutMs line deleted, lds.template.yaml removed
== WARNING: no workerTimeoutMs in .../main/index.ts; a slow document read can be cut by the runtime
== WARNING: no functions route timeout found in .../lds.template.yaml; check the gateway before relying on document reading
exit=0
```

### Final checks

```
$ bash -n deploy/remote-install.sh ; bash -n deploy/deploy.sh
remote-install.sh: bash -n OK
deploy.sh: bash -n OK
line endings (python byte count): remote-install.sh and deploy.sh LF only (.gitattributes eol=lf);
README.md and ACCESS.md CRLF throughout, as before
em dash (U+2014) in the four deploy files and this report: 0
```
