# Wave 14, lane comptes: passwords and mandatory 2FA (P1-5, P1-6)

Resumed run. The interrupted run had left most of the lane in the working tree; this run
re-read every file, fixed what was wrong, added the missing guards, re-applied the
migration, proved every guard red, and wrote this report. A fix pass then answered the two
reviews: see "Review fixes" at the end.

**Deploy blocker (not in this lane's files).** `deploy/remote-install.sh` still installs
only `parcours` and `lire-document` (checked again after the fix pass). Snippet 1 below
must ship in the same deploy as migration 0740 and the client, or "Réinitialiser le mot de
passe" and "Retirer la 2FA" fail on the VPS, and so does the "téléphone perdu" recovery the
imposed code panel points to.

## Defaults applied (owner's choices for this wave, reversible)

- TOTP is mandatory at sign-in for Lukasz and Admin. The rule is not a name: it is
  `app.mfa_obligatoire(role)`, true for whoever can reach an aal2-gated RPC (S modifier, or
  B and C modifier). With the seeded matrix that is exactly Admin and Lukasz. Reversible by
  changing the rule in one SQL function.
- Admin must enrol at sign-in, and can: with no verified factor GoTrue allows enrolment at
  aal1, so the forced panel is an enrolment, never a lock-out (tested on GoTrue v2.164 with
  the app's own enrolment code, and in the pure state machine).
- Admin can reset another person's password and remove a lost phone's 2FA, only at aal2,
  never on their own account (own account: the top bar buttons).
- An Admin reset makes the password provisional: the person must choose a new one at next
  sign-in. Admin can also ask for a new password without resetting it (to retire the
  passwords of `/root/lumecav-comptes.txt`).

## What was built, per gap

### P1-5: change or reset a password

- **Top bar "Mot de passe"** (`src/components/TopBar.tsx`) opens "Changer mon mot de passe"
  (`src/components/MotDePasse.tsx`) in the MFA overlay: current password, new, confirm.
  The current password is checked with a throwaway sign-in over plain HTTP, whose session
  is then ended with `logout?scope=local` (never the person's other sessions), then
  `supabase.auth.updateUser`. With a factor and an aal1 session GoTrue answers
  `insufficient_aal`: the form then asks for the 6-digit code too and runs the step-up
  itself, nothing typed is lost. Rule: 12 characters with a lower, an upper and a digit
  (the stricter of the local and VPS GoTrue rules). GoTrue keeps this session and ends the
  others; the form says so. Then `mot_de_passe_change()` writes the Journal and stops Retour.
- **Accès, block "Comptes"** (`src/screens/transverse/Acces.tsx`, rendered only when
  `peutModifier('S')`; the server decides): every account with its identifier, last
  sign-in, 2FA state and factor date ("Obligatoire, pas encore activée" in orange), a
  "À changer" flag, and per other account "Réinitialiser le mot de passe", "Retirer la 2FA
  (téléphone perdu)" (only when it has a factor) and "Demander un nouveau mot de passe".
  Each asks for confirmation. A reset shows the provisional password once, with "Copier"
  and "J'ai noté". Below aal2 the block offers "Entrer mon code" instead of the list.
- **Edge function `comptes`** (`supabase/functions/comptes/index.ts` wiring,
  `logique.ts` every decision, run as is by vitest). POST `{action, id}` with the caller's
  JWT. Authorisation is `s_compte_cible` asked with the caller's own JWT (S modifier, then
  aal2, then an existing account that is not the caller's); only then does the service
  role touch GoTrue (`auth.admin.updateUserById` or `mfa.listFactors` plus `deleteFactor`),
  and only then is `s_compte_journal` asked, again with the caller's JWT. Provisional
  password: 16 characters over a 56-symbol alphabet without 0/O/1/l/I, rejection sampling
  (no modulo bias), redrawn until it has the three classes. It goes back in the one
  response, `Cache-Control: no-store`, never in a log or the Journal. Statuses: 401, 400,
  403 (not S / "MFA requise" / own account), 404, 409 (no factor to remove), 502 (GoTrue
  refused), 503 (no service key). If the Journal write fails after the password changed,
  the password is still returned (`journal: false`), since otherwise nobody would know it.
- A reset ends the target's sessions (GoTrue revokes them; an access token already issued
  keeps working on PostgREST until it expires, so the UI says "dans l'heure au plus tard").

### P1-6: mandatory 2FA

- `mon_compte_etat()` tells the client whether the account must use 2FA and whether a new
  password is owed. The factor state and the session level come from GoTrue on the client.
- `verifierObligations()` (`src/hooks/mfa.ts`) runs on mount, `SIGNED_IN` and
  `INITIAL_SESSION`, and after every enrolment, code or password change. Pure rule
  `obligationCompte()`: obligatoire and no verified factor, "inscription-obligatoire";
  obligatoire and the session not proven aal2 (aal1, or a level GoTrue did not report),
  "code-obligatoire"; then a new password owed, "mot-de-passe-impose". Those three panels
  cannot be dismissed: no backdrop close, no Annuler, every other overlay request lands on
  them, and the only other way out is "Se déconnecter". While one stands, the backdrop is
  opaque (`var(--bg)`) and everything the Layout renders before the overlay (top bar, alert
  band, `#layout`) is `inert`, so Tab, a click or a screen reader cannot reach the CRM
  (`figerArrierePlan`, src/hooks/mfa.ts; `#toast` stays live). A failed read (the RPC or
  either GoTrue call) changes no obligation: none is added and one already imposed is not
  lifted. The aal2 gates on the operations still hold, and a network hiccup must not send
  an account that has a phone to enrol a second one.
- A person's own 2FA changes (a phone enrolled, swapped or removed from the top bar panel)
  are written to the Journal by `public.mfa_journal(p_quoi)`, whose wording and phone count
  come from `auth.mfa_factors`, so a row never claims a phone GoTrue does not hold.
- For an obligatoire account "Désactiver la 2FA" is replaced by "Changer de téléphone"
  (enrol the new one, verify it, then remove the old one at aal2) and "Ajouter un
  téléphone". An abandoned enrolment's unverified factor is removed before the next one.
- The Comptes block shows every account's 2FA state and factor date, so checking that
  Lukasz and Admin enrolled needs no SSH. The veille lane's `deux_facteurs` check calls
  `app.mfa_obligatoire(p.role)`; the signature matches.

### Deviations from the scout plan (the code proved them better)

- Migration `0740_comptes_2fa.sql` and test `11_comptes_2fa_test.sql` (the reserved
  numbers), not 0730 and 07.
- Account RPCs take the profile uuid, not a role: nothing makes `profil.role` unique.
- `mfa_etat` became `mon_compte_etat`: the server does not read the caller's factors, the
  client asks GoTrue, so the sign-in gate never depends on this role reading `auth`.
- Added `app.mdp_a_changer` plus "Demander un nouveau mot de passe" (not in the plan): it is
  how the plaintext passwords of `/root/lumecav-comptes.txt` get retired, and the flag
  clears only when the stored hash really changed (md5 of the bcrypt hash at request time).
- Fixed in this run: `obligationCompte` let an obligatoire account with a factor through
  when GoTrue did not report the session level (it tested `aal === 'aal1'`; now
  `aal !== 'aal2'`). `verifierObligations` sent such an account to enrol a second phone
  when `listFactors` failed; it now imposes nothing on a GoTrue error.

## Files

| File | State |
|---|---|
| `supabase/migrations/0740_comptes_2fa.sql` | new |
| `supabase/tests/11_comptes_2fa_test.sql` | new, 107 pgTAP tests |
| `supabase/functions/comptes/index.ts`, `logique.ts` | new |
| `src/components/MotDePasse.tsx` | new |
| `src/hooks/comptes.ts` | new |
| `src/hooks/mfa.ts` | imposed modes, `obligationCompte`, `verifierObligations`, `figerArrierePlan`, `noterMfa`, "Changer de téléphone", stale unverified factors |
| `src/components/MfaPortail.tsx` | imposed panels (opaque, background inert), password panels, Gestion without "Désactiver" when obligatoire, dev-only opt-out |
| `src/components/TopBar.tsx` | "Mot de passe" button |
| `src/screens/transverse/Acces.tsx` | Comptes block |
| `tests/comptes.test.ts` | new, 47 tests |

No change under `src/domain`, so no `edge:sync`. Types not regenerated: new RPCs go through
the narrow `rpc()` cast (`src/hooks/comptes.ts`) and `'mon_compte_etat' as never`.

## Migration 0740: every object

Re-runnable (create or replace, if not exists).

| Object | New or redefined |
|---|---|
| `app.peut_modifier_role(public.role_app, character)` | **redefined**: also created by 0737 (verif_ia lane). Body identical character for character to 0737's; only the comment differs (it names both users). Whichever runs last leaves the same function. |
| `app.mfa_obligatoire(public.role_app)` | new |
| `app.mdp_a_changer` (table) | new |
| `app.empreinte_mdp(uuid)` | new |
| `app.exiger_nouveau_mdp(uuid)` | new |
| `app.compte_cible(uuid, text)` | new |
| `public.mon_compte_etat()` | new |
| `public.mot_de_passe_change()` | new |
| `public.mfa_journal(text)` | new (review fix) |
| `public.s_compte_cible(uuid, text)` | new |
| `public.s_compte_journal(uuid, text)` | new; since the review fix it also takes `retirer_2fa_partiel` |
| `public.s_compte_exiger_mdp(uuid)` | new |
| `public.comptes_etat()` | new |

All functions are SECURITY DEFINER with a fixed `search_path`. Every `app.*` object above
is revoked from public, anon and authenticated (service_role only), so
`05_catalogue_test.sql` is not affected by this lane (its one red today is
`brouillon_lignes_ouvert`, another lane's). Uses, unchanged: `app.exiger_aal2` (0715),
`app.peut_modifier`, `app.role`, `app.jl`, `app.aujourd_hui`, `public.action_log`,
`public.retour_etat`.

### Grants to authenticated

`public.mon_compte_etat()`, `public.mot_de_passe_change()`, `public.mfa_journal(text)`,
`public.s_compte_cible(uuid, text)`, `public.s_compte_journal(uuid, text)`,
`public.s_compte_exiger_mdp(uuid)`, `public.comptes_etat()`. Revoked from anon. No `app.*`
function is granted to authenticated, so `05_catalogue_test.sql` is unaffected.

## Tests

- pgTAP `supabase/tests/11_comptes_2fa_test.sql`: 107 of 107. Full `supabase test db`
  after the fix pass: 15 files, 1643 tests, `Result: PASS`. Rolled back.
- vitest `tests/comptes.test.ts`: 47 of 47 with the function served
  (`LUMECAV_FUNCTIONS=http://127.0.0.1:54399`), 42 plus 5 skipped without it (the shared
  runtime is stopped and Kong answers 503 "name resolution failed", classed as absent).
  Three layers: pure rules and the edge function's whole decision logic against fakes; the
  0740 RPCs, a real TOTP enrolment of Admin at aal1 with the app's own code, `mfa_journal`
  through PostgREST, "Changer de téléphone", and GoTrue refusing an aal1 enrolment or
  password change once a factor exists; the edge function end to end (401, 403 Karol, 403
  Admin aal1, 403 own account, reset of Jay with the old password refused, his session
  ended, the Journal row without the password, his own change clearing the flag; 2FA
  removal then 409). Everything it writes is undone in `afterAll` (factors via the GoTrue
  admin API and the factors held before the run put back, Jay's password, and Admin's too
  if a regression changed it, the Journal and action_log rows). Verified after the runs:
  0 factors, 0 flags, 0 rows, all six seed passwords intact.
- `tsc --noEmit`: no error in this lane's files (the remaining errors are in
  `tests/etiquette.test.ts`, another lane's). ESLint clean on all lane files.

### Every guard proved red (mutation applied, test run, file restored)

| Mutation | Went red |
|---|---|
| `app.compte_cible` without `exiger_aal2` | 8 pgTAP (Admin aal1, Karol S aal1, `s_compte_journal` aal1, "aucun refus n a écrit", Journal counts) |
| `comptes_etat` without `exiger_aal2` | 2 pgTAP (Admin aal1, no aal claim) |
| `mfa_obligatoire` by role name (`in ('Admin','Lukasz')`) | 2 pgTAP (Karol with B and C, Karol with S); Admin and Lukasz stay green |
| own account allowed | 3 pgTAP (`s_compte_cible`, `s_compte_exiger_mdp`, Journal order) |
| `mot_de_passe_change` without the hash check | 2 pgTAP (refused while unchanged, flag stays) |
| `obligationCompte` with `aal === 'aal1'` | vitest "obligatoire : d abord le téléphone, puis le code" (this was the live bug) |
| `verifierObligations` ignoring GoTrue errors | vitest "GoTrue muet, rien d imposé" |
| imposed mode bypassable (`modeCourant = m`) | vitest "un panneau imposé ne se contourne pas" |
| edge function ignoring the `s_compte_cible` refusal | 6 vitest (2 pure, 4 end to end) |
| generator without rejection sampling | vitest "écarte les octets" |
| provisional password written to the log | vitest "jamais dans les logs" |
| password rule without the class check | vitest "refuse chaque défaut" |
| check sign-in logged out with `scope=global` | vitest "sans toucher aux sessions" |
| review fixes: see the "Review fixes" table below, column "Proved red" | |

Both directions are asserted: refusals (Lukasz, Karol, LUMECAV, Gauthier, Jay, aal1, own
account, unknown account, unknown action, anon) and what must still work (Admin aal2 on
Jay and on Lukasz, Karol at aal2 once granted S, enrolment at aal1 with no factor, the
password change of a flagged account).

**Incident during the mutation runs.** With the edge function's authorisation disabled,
the "own account" end-to-end test did what it guards against and reset the local Admin
password (about one minute, around 09:58 UTC on 2026-09-28). Restored at once to the seed `lumecav`;
`afterAll` now restores Admin as well. Another lane's DB-backed test signing in as Admin in
that minute may have seen HTTP 400; rerun it if so.

### Serving the function locally

The shared `supabase_edge_runtime_Lumecav` container was found stopped (Exited 255, not
touched by this lane), and the CLI runtime only serves functions that existed when
`supabase start` created it. After the next stack restart it serves `comptes` by itself.
Until then this lane runs its own runtime, `lumecav_comptes_edge` on
`127.0.0.1:54399` (left running; remove with `docker rm -f lumecav_comptes_edge`). To
recreate it (verified with a second copy):

```bash
T=$(mktemp)
docker inspect supabase_edge_runtime_Lumecav --format '{{range .Config.Env}}{{println .}}{{end}}' \
  | grep -v '^SUPABASE_INTERNAL_FUNCTIONS_CONFIG=\|^PATH=\|^$' > "$T"
echo 'SUPABASE_INTERNAL_FUNCTIONS_CONFIG={"comptes":{"verifyJWT":null,"entrypointPath":"supabase/functions/comptes/index.ts"}}' >> "$T"
MSYS_NO_PATHCONV=1 docker run -d --name lumecav_comptes_edge --network supabase_network_Lumecav \
  -p 127.0.0.1:54399:8081 -w /Saad/Lumecav --env-file "$T" \
  -v supabase_edge_runtime_Lumecav:/root/.cache/deno \
  -v /run/desktop/mnt/host/e/Saad/Lumecav/supabase/functions:/Saad/Lumecav/supabase/functions:ro \
  --entrypoint sh public.ecr.aws/supabase/edge-runtime:v1.65.3 \
  -c "$(docker inspect supabase_edge_runtime_Lumecav --format '{{index .Config.Entrypoint 2}}')"
rm -f "$T"
LUMECAV_FUNCTIONS=http://127.0.0.1:54399 ./node_modules/.bin/vitest run tests/comptes.test.ts
```

## VPS steps

1. Before deploying, read-only check (one session, read-only transaction). The second query
   lists who `app.mfa_obligatoire` will force on the live matrix, which Admin may have
   edited since the seed:
   ```bash
   ssh root@72.62.233.218 "docker exec -e PGOPTIONS='-c default_transaction_read_only=on' supabase-db psql -X -U postgres -d postgres -P pager=off -c 'select p.role, u.last_sign_in_at, f.factor_type, f.status, f.created_at as facteur_cree from public.profil p join auth.users u on u.id = p.id left join auth.mfa_factors f on f.user_id = u.id order by p.role' -c \"select role, string_agg(ecran::text, ',' order by ecran) as modifier from public.acces where niveau = 'modifier' and ecran in ('S', 'B', 'C') group by role order by role\"; docker inspect -f '{{.Config.Image}}' supabase-auth; docker exec supabase-auth printenv GOTRUE_MFA_TOTP_ENROLL_ENABLED GOTRUE_MFA_TOTP_VERIFY_ENABLED GOTRUE_PASSWORD_MIN_LENGTH"
   ```
   Expected today: no factor for anyone (checked 2026-09-28); then the roles with S, or
   with both B and C, in `modifier` (with the seed: Lukasz with B,C; Admin is obligatoire
   whatever the table says); then the GoTrue image tag, then `true`, `true`, `12`. If the
   tag is older than v2.164.0, the refusal of an aal1 enrolment once a factor exists was
   not verified on it (README step 3b has the check).
2. Before the deploy, tell every person the second query names (Lukasz with the seed; any
   other role listed with S, or with both B and C): at their next page load the CRM will ask
   them to install an authenticator app (Google Authenticator, Authy) and scan a QR code
   before they can use it.
3. Apply the ops snippets below (function install), then redeploy (standing permission).
4. Saad signs in as Admin: the enrolment panel opens at once; scan, type the code. Then
   Accès, block Comptes: Admin "Active", Lukasz "Obligatoire, pas encore activée" until he
   enrols.
5. Check the function is installed. The Authorization header carries the anon key, a valid
   JWT, so the request passes the gateway's `VERIFY_JWT` and reaches the function:
   ```bash
   curl -s -w ' HTTP%{http_code}\n' -X POST https://72-62-233-218.sslip.io/functions/v1/comptes -H 'Content-Type: application/json' -H "apikey: <ANON_KEY>" -H "Authorization: Bearer <ANON_KEY>" -d '{}'
   ```
   Only `{"message":"Connexion requise"} HTTP401` means it is installed (checked locally
   with the same headers). Anything else, including a 500 with a worker boot error, means
   it is not.
6. Re-run step 1: Admin and Lukasz each one `totp` row, `verified`.
7. To retire `/root/lumecav-comptes.txt`: Admin clicks "Demander un nouveau mot de passe"
   for each account; each person chooses one at next sign-in; the "À changer" flag clears
   by itself. Once none is left, ask the user before deleting the file.

## Changes needed in files I do not own

### 1. `deploy/remote-install.sh` (ops lane): install the comptes function

After the lire-document block (after `cp "$REL/supabase/functions/lire-document/index.ts" "$fn/index.ts"`):

```sh
# comptes imports only ./logique.ts (same folder, .ts already spelled) and supabase-js from
# esm.sh: copy both files. It needs SUPABASE_URL, SUPABASE_ANON_KEY and
# SUPABASE_SERVICE_ROLE_KEY, which the upstream compose already gives the functions container.
log "Installing the comptes edge function"
fn=$SB/volumes/functions/comptes
rm -rf "$fn" && mkdir -p "$fn"
cp "$REL/supabase/functions/comptes/index.ts" "$REL/supabase/functions/comptes/logique.ts" "$fn/"
```

(If the ops lane turned the installs into a generic loop over `supabase/functions/*`,
`comptes` needs nothing more than a plain copy of its folder.)

### 2. `deploy/remote-install.sh` (ops lane), optional: same password rule as local

In the `auth:` environment of the override heredoc, after `GOTRUE_PASSWORD_MIN_LENGTH: "12"`:

```yaml
      GOTRUE_PASSWORD_REQUIRED_CHARACTERS: "abcdefghijklmnopqrstuvwxyz:ABCDEFGHIJKLMNOPQRSTUVWXYZ:0123456789"
```

The CRM form already enforces this rule; this makes GoTrue enforce it too on the VPS. It
applies to new passwords only, existing ones keep working.

### 3. `deploy/ACCESS.md`, the "Two-factor" paragraph

Replace it with:

```md
**Two-factor (Admin, Lukasz).** Mandatory: at sign-in the CRM makes them enrol an
authenticator app, then asks for its 6-digit code at every sign-in (the rule is
`app.mfa_obligatoire`: whoever can modify Accès, or modify both B and C). Lost phone:
Admin, after passing its own code, opens Accès, block Comptes, "Retirer la 2FA (téléphone
perdu)"; the person enrols a new phone at next sign-in. Forgotten password: same block,
"Réinitialiser le mot de passe" (shown once, to be changed at next sign-in). Admin's own
lost phone is the one case left for SSH: delete Admin's rows in `auth.mfa_factors` from
the Studio SQL editor, and Admin enrols again at next sign-in.
```

### 4. `deploy/README.md`, step 3b

Replace the two sentences under "**Step 3b: Lukasz and Admin enroll TOTP immediately** (F5)"
(from "Log in as Lukasz" to "on the first login.") with:

```md
Enrolment is now forced: at sign-in the CRM opens the enrolment panel for every account
`app.mfa_obligatoire` names (Admin and Lukasz with the seeded matrix) and cannot be closed
except by signing out. Sign in as Admin right after the deploy and enrol; tell Lukasz to
have an authenticator app ready. Until both have enrolled, anyone with their password could
enrol first: check Accès, block Comptes (factor date per account), and remove any factor you
do not recognise with "Retirer la 2FA".
```

### 5. `docs/gaps.md`, rows P1-5 and P1-6

P1-5: status built in wave 14 (top bar "Mot de passe"; Accès, Comptes: reset, remove 2FA,
ask for a new password; edge function `comptes`). Self-service reset by email still
deferred (needs real addresses and SMTP). P1-6: built in wave 14 (mandatory enrolment and
code at sign-in for `app.mfa_obligatoire`), pending the two enrolments on the VPS.

### 6. `HANDOFF.md`

Add under wave 14: "comptes: migration 0740, edge function `comptes` (new install lines in
remote-install.sh), TOTP mandatory at sign-in for Admin and Lukasz, password change and
Admin reset. After deploy: Admin enrols at once, Lukasz at next sign-in."

And under the local dev notes:

```md
- **2FA in local dev (wave 14).** The seeded Lukasz and Admin must use 2FA, so a "Je suis"
  switch to either asks for an authenticator code, and every `supabase db reset` wipes the
  factors (enrol again once per reset). To skip it while developing, put
  `VITE_MFA_DEV_OFF=1` in `.env.local` (dev build only; the server's aal2 gates stay).
  `tests/comptes.test.ts` removes Admin's and Jay's factors while it runs and puts them
  back afterwards, but GoTrue ends Admin's other sessions when the test verifies its own
  factor: a browser signed in as Admin is signed out by a test run.
```

### 7. Secu lane snippet 1 for `TopBar.tsx`

`docs/wave14/secu.md` addresses a snippet to this lane's `TopBar.tsx` (Retour says why on a
phone). It does not conflict with the "Mot de passe" button: its three anchors
(`const libelleRetour`, the Retour `title=` line, the end of `<div className="ctl outils">`
after "Se déconnecter") are intact. Left for the orchestrator to apply, so it is applied
once.

### 8. `src/components/Login.tsx`: say where a forgotten password goes

The only recovery is an Admin reset, and the sign-in form never says so. After the error
line inside the `<form>`:

```tsx
            {erreur ? <p className="err">{erreur}</p> : null}
            <p className="muted small">Mot de passe oublié ? Demandez à l'Admin de le réinitialiser.</p>
```

No behaviour change.

## Questions for Lukasz

1. Do you want a self-service "mot de passe oublié" by email later? It needs real email
   addresses for everyone and an email sender.

The two other choices of this wave are the owner's own defaults, already decided and
reversible (see "Defaults applied"): TOTP mandatory at sign-in for you and Admin, and
Admin able to reset a password or remove a lost phone's 2FA at aal2, each in the Journal.
They are not asked again.

## Known limits

- The mandatory enrolment and code are enforced by the client; the server enforces aal2 on
  the operations that matter (Accès, cancelling an order, every account action). The
  imposed panels hide the page (opaque) and make it inert, but the routed screen behind
  still mounts and reads what RLS lets an aal1 session read. A modified client can skip
  the panel, not those gates, and a provisional password stays usable at aal1 by whoever
  holds it until it is changed (the Journal shows the reset, the Comptes block the flag).
- Until Lukasz and Admin enrol, whoever holds their password can enrol first. Mitigation:
  the factor date is visible in Accès, and "Retirer la 2FA" exists.
- `mot_de_passe_change()` without a pending request writes "Mot de passe changé" on each
  call, and `mfa_journal()` a 2FA row on each call that matches GoTrue's factors (own
  account only, Journal noise at worst). `s_compte_journal` can be called
  without the function having reset anything, by an S modifier at aal2 only (who could do
  the real thing anyway).
- An Admin reset ends the target's sessions at GoTrue; an access token already issued
  stays valid on PostgREST until it expires (one hour at most). The UI says so.
- Admin's own lost phone still needs SQL on the VPS (no other account can modify S).
- While `tests/comptes.test.ts` runs, Admin has a verified factor for a few seconds: another
  file signing in as Admin then gets an aal1 session (PostgREST calls unaffected).
- Local dev: see the HANDOFF note in "Changes needed", item 6 (enrol once per
  `supabase db reset`, or `VITE_MFA_DEV_OFF=1`; a test run signs a browser's Admin out).
  The factors a developer enrolled on Admin or Jay survive a test run: they are saved
  before and put back after, secret included (proved with a planted factor). They are lost
  only if the vitest process is killed mid-run.
- The dev opt-out `VITE_MFA_DEV_OFF` has no automated test: it is a build-time constant
  (`import.meta.env.DEV && ...`), which Vite folds to `false` in a production build.

## Review fixes

Two reviews, 19 findings, all minor; several were the same point twice. Each is fixed
unless the row says otherwise. "Proved red": the fix's guard was seen failing with the bug
put back (a scratch copy of the pgTAP file with the mutation inside its rolled-back
transaction, or the source file mutated then restored byte for byte), then green again.

| Finding | What changed | Proved red |
|---|---|---|
| `remote-install.sh` does not install `comptes` (both reviews) | Not this lane's file. Snippet 1 unchanged and re-checked against the file (still only `parcours` and `lire-document`); flagged as a deploy blocker at the top of this report. | n/a |
| `mfa.ts`: a failed `mon_compte_etat` read lifted an imposed obligation | `verifierObligations` returns before computing any mode when the state is unreadable; it only offers the optional code when no overlay is open. `MfaPortail` also keeps the last state read, so Gestion never offers "Désactiver" on a blip. New vitest: `code-obligatoire` and `mot-de-passe-impose` survive a failed read, then lift once it reads. | old code put back: the new test red |
| `Acces.tsx`: a partial 2FA removal shown as success | Client: `restants > 0` shows an orange line (`texteRetraitPartiel`, "... La double authentification n'est pas retirée : réessayez."), no success toast. Server: the function journals `retirer_2fa_partiel`, which `s_compte_journal` writes as "Double authentification retirée en partie pour X (un téléphone au moins reste actif)". | `logique.ts` journaling `retirer_2fa` for a partial: vitest red; `s_compte_journal` writing the full wording: pgTAP 67 red |
| `comptes.test.ts`: layer 3 could skip instead of failing | `classerEdge`: only connection refused, the CLI's 404 "Function not found" and Kong's 502/503 while the runtime is stopped count as absent. Any other answer fails the file; with `LUMECAV_FUNCTIONS` set, anything but the function's own 401 fails it. | `index.ts` made to throw at boot, run with `LUMECAV_FUNCTIONS`: the file failed ("a répondu 500 WORKER_ERROR") where the old code skipped 5 tests; classifier taking a 500 as absent: its unit test red |
| `MfaPortail.tsx`: imposed panels only visual (both reviews) | Imposed modes get an opaque `var(--bg)` backdrop, and `figerArrierePlan` sets `inert` on every element the Layout renders before the overlay (top bar, alert band, `#layout`), undone on exit. `#toast` (after the overlay) stays live. `Layout.tsx` untouched. The server-side limit stays documented. | undo clearing an `inert` it did not set: vitest red |
| `comptes.ts`: every `mot_de_passe_change` failure became "Journal non écrit" (both reviews) | `noterMotDePasseChange` retries once; the answer is `enregistre`, `a-refaire` (an Admin asked again in between: fields cleared, message says to change once more) or `en-attente` (the panel shows only the message, "Réessayer", which records without a second change, and "Se déconnecter" or "Fermer"). | no retry: vitest red |
| `11_comptes_2fa_test.sql`: no-profil caller tested on `mon_compte_etat` only | Six cases at aal2 for `s_compte_cible`, `comptes_etat`, `s_compte_exiger_mdp`, `s_compte_journal`, `mot_de_passe_change`, `mfa_journal`. | `app.peut_modifier` without `coalesce` (in the test transaction): the four S-gated ones red (36 to 39). The other two test `app.role()` directly, so they stay green by design. |
| Dev loop regression (both reviews) | Documented (HANDOFF snippet, Known limits). The tests now save Admin's and Jay's factors and put them back. Dev-only opt-out `VITE_MFA_DEV_OFF=1` (off by default, never in a production build). | restore: a factor planted on Admin before the run came back with the same id, name, status, secret and date |
| VPS step 5 could not prove the install | The curl sends `Authorization: Bearer <ANON_KEY>` and requires exactly `{"message":"Connexion requise"}` with 401. | checked against the local function |
| Imposed code panel's "Téléphone perdu" hint false for Admin | Hidden for an account that can modify S (nobody acts on their own account in Accès; Admin's own lost phone is a server operation). | read: `indicePerdu={!peutModifier('S')}` |
| Questions 1 and 2 re-ask decided defaults | Dropped; replaced by a note. Question 3 (email self-service) kept. | n/a |
| Pre-deploy check does not show who will be forced | Step 1 lists the roles with S, or B and C, in `modifier`; step 2 warns each of them. | n/a |
| `Login.tsx` gives no hint for a forgotten password | Not this lane's file: snippet 8. | n/a |
| Imposed enrolment error has no retry | "Réessayer" in the enrolment error state (imposed and optional), which starts a new enrolment in place. | read |
| Own 2FA changes not journaled | New `public.mfa_journal(p_quoi)`: `inscription`, `changement`, `retrait`; wording and count from `auth.mfa_factors` ("Double authentification activée", "Téléphone ajouté...", "Téléphone ... changé", "Double authentification désactivée", "Téléphone retiré..."), a claim with no verified phone refused, `action_log` with `externe` so Retour stops on it. Called after an enrolment, a phone change and a removal (`noterMfa`, best effort). pgTAP 68 to 79, vitest end to end through PostgREST. | the verified-phone check removed: pgTAP 71 and 72 red; `noterMfa` letting an error through: vitest red |

Nothing in the findings was judged wrong. Two were only partly in reach: the deploy lines
and the Login hint live in files this lane does not own (snippets 1 and 8), and the imposed
panels still cannot stop a modified client (documented; the aal2 gates are the server's
answer).
