# Security review: OCR connection (0719)

**Verdict: PASS**

Date: 2026-09-23. Reviewer: independent security agent (did not write the code).
Risk level: LOW. No blocker, no high. Two medium, three low.

## Summary

| Severity | Count |
|----------|-------|
| Blocker  | 0     |
| High     | 0     |
| Medium   | 2     |
| Low      | 3     |

Scope: `supabase/functions/lire-document/index.ts`, `supabase/migrations/0719_lecture_ocr.sql`,
`src/adapters/ai.ts`, `src/adapters/index.ts`, `src/hooks/lecture.ts`,
`src/screens/commandes/NouvelleCommande.tsx`, `src/screens/reception/Receptions.tsx`,
`tests/lecture-ocr.test.ts`, `tests/ai-lecture.test.ts`.

Cross-referenced against the live database (`docker exec supabase_db_Lumecav psql`):
`pg_get_functiondef` for `b1_creer_impl`, `f_photo_etiquette`, `c_facture`, `c_facture_lue`,
`app.tracer`, `retour`, `retour_libelle`, `retour_refus`; `pg_proc.proacl` for all eight
new/modified functions; direct execution of `app.nom_normalise` and `app.fournisseur_par_nom`
with edge-case inputs (NULL, empty, whitespace, `SAS` alone, legal-suffix-only strings).

---

## Findings

### O-1. n8n response forwarded verbatim to the client (medium)

**Category:** A04 Insecure Design / A03 Injection (indirect)
**Location:** `supabase/functions/lire-document/index.ts:141-145`
**Exploitability:** Requires n8n to be compromised or to return unexpected JSON. n8n is not
internet-facing and the webhook is secret-authenticated, so the surface is narrow.
**Blast radius:** Arbitrary JSON reaches the browser. The client's `interpreterPiece` and
`interpreterEtiquette` only extract typed fields, so practical risk is low today. A future
consumer that trusts the raw response could be caught off guard.
**Evidence:** Line 145 does `return reponse(lu, 200, entetes)` where `lu` is whatever n8n
returned, parsed but not filtered.
**Fix:** Validate or strip the response to only the expected fields before returning.

```typescript
// BAD
return reponse(lu, 200, entetes);

// GOOD
const r = lu as Record<string, unknown>;
const resultat = type === 'etiquette'
  ? { nom: r.nom, exp: r.exp, transp: r.transp, illisible: r.illisible, erreur: r.erreur }
  : { mode: r.mode, nom: r.nom, fournisseurLu: r.fournisseurLu, montant: r.montant,
      iban: r.iban, dateFacture: r.dateFacture, lignes: r.lignes,
      erreur: r.erreur, detail: r.detail };
return reponse(resultat, 200, entetes);
```

### O-2. No inverse test for c_facture_lue (medium)

**Category:** A04 Insecure Design (undo correctness)
**Location:** `tests/inverses.test.ts` (absent case), `supabase/migrations/0719_lecture_ocr.sql:287,334`
**Exploitability:** Not a vulnerability per se, but the Retour button's correctness for the
`c_facture_lue` action is untested. If the stored inverse JSON were wrong (for example,
missing a column), undo would silently corrupt data.
**Blast radius:** An undo that restores incorrect state on an order's invoice fields.
**Evidence:** `c_facture_lue` calls `app.tracer('c_facture_lue', ...)` with an inverse that
restores `facture_fichier`, `double_check` and `date_facture`. The generic `retour` function
applies it. `retour_refus` correctly blocks undo when `externe` is set (Slacks sent).
`retour_libelle` produces "facture lue" from the action name. All structurally correct, but
`tests/inverses.test.ts` has no case for `c_facture_lue`, so the round-trip is not proven.
**Fix:** Add an inverse test in `tests/inverses.test.ts` that calls `c_facture_lue`, then
`retour`, and verifies `facture_fichier`, `double_check`, `date_facture` and each
`ligne.double_check` are restored. Also verify that when ecart notifications were sent, the
undo is refused with the external marker message.

### O-3. No response size cap on n8n answer (low)

**Category:** A05 Security Misconfiguration
**Location:** `supabase/functions/lire-document/index.ts:141`
**Evidence:** `r.json()` streams the full n8n response body with no size guard. A
malfunctioning or compromised n8n could return an extremely large JSON payload, consuming
edge-function memory. The 100 s timeout limits duration but not response size.
**Fix:**

```typescript
const texte = await r.text();
if (texte.length > 1_000_000) {
  return reponse({ erreur: 'lecture impossible', detail: 'reponse trop volumineuse' }, 502, entetes);
}
const lu: unknown = JSON.parse(texte);
```

Low because n8n is internal, secret-authenticated, and Deno's edge runtime has its own
memory limits.

### O-4. Draft storage path uses Math.random() (low)

**Category:** A02 Cryptographic Failures
**Location:** `src/screens/commandes/NouvelleCommande.tsx:78`
**Evidence:** `brouillonId` is built with `Date.now().toString(36) + Math.random().toString(36).slice(2, 8)`.
`Math.random()` is not cryptographically secure, so draft IDs are predictable in theory.
**Blast radius:** Minimal. The path is a Supabase Storage key under the user's own JWT. RLS
and the bucket policies govern access, not the path's unpredictability. The draft file is
overwritten by `upsert: true` once the real order ID is assigned. No sensitive operation
depends on this value being secret.
**Fix:** Replace with `crypto.randomUUID()` if desired, or accept since the storage path is
not a security boundary.

### O-5. content-length pre-check can be bypassed (low)

**Category:** A05 Security Misconfiguration
**Location:** `supabase/functions/lire-document/index.ts:91-92`
**Evidence:** The `content-length` header is advisory and can be absent, forged, or stripped
by proxies. A request with a small or missing `content-length` but a large body would pass
the pre-check.
**Blast radius:** None. The actual decoded size is validated at line 107
(`tailleDecodee(data) > TAILLE_MAX`), which is the real gate. The pre-check is defense in
depth that saves parsing time for obviously oversized requests.
**Fix:** No code change needed. Line 92 is an optimization, not the security boundary.

---

## Security checklist

- [x] **Authentication.** `auth.getUser()` at edge-function line 88 verifies the JWT with
  the auth service (not just decoding it).
- [x] **Authorization.** `peut_modifier_ecran` checks the caller's edit rights against the
  access matrix per document type. Screen mapping (`ECRANS`) is correct: devis needs B,
  facture needs B or C, etiquette needs F. `c_facture_lue` guards on `app.peut_modifier('C')`
  with errcode `42501`, identical to `c_facture`.
- [x] **No type confusion bypass.** `TYPES.includes(type)` at line 102 validates before
  `ECRANS[type]` is used. No way to reach an unguarded screen code.
- [x] **Input validation.** MIME allowlist (4 values), base64 regex, decoded size check,
  `nom` truncated to 200 chars.
- [x] **No SQL injection.** `p_lignes` is processed through `jsonb_array_elements` with
  `->>`/`->` operators and parameterized inserts. All RPC arguments go through parameterized
  paths.
- [x] **No SSRF.** The n8n URL comes from an env var, never from user input. User-controlled
  fields go in the JSON body only.
- [x] **No header injection.** The `X-Lumecav-Secret` header value comes from an env var.
  `Content-Type` is a literal. No user input in headers.
- [x] **Secrets not logged.** Line 138 logs the n8n HTTP status only. Lines 148 log
  timeout or unreachable. The secret and document content never appear.
- [x] **CORS.** Exact match against allowlist, only the matched origin echoed, `Vary: Origin`
  set. No origin means no `Access-Control-Allow-Origin` header. Matches `parcours` exactly.
- [x] **Grants.** `texte_normalise`, `nom_normalise`, `fournisseur_par_nom` executable by
  `service_role` only (not `authenticated`, not `anon`, not `PUBLIC`). `c_facture_lue` and
  `peut_modifier_ecran` executable by `authenticated` and `service_role` only. Verified
  against `pg_proc.proacl`. `b1_creer_impl` keeps its existing grants (service_role only,
  called through `b1_creer` wrapper).
- [x] **Normalisation safety.** `SAS` alone normalizes to NULL. Empty, null, whitespace-only
  all normalize to NULL. `fournisseur_par_nom` has `where lu.n is not null`, so degenerate
  input never matches any supplier. Equality comparison, not `LIKE`.
- [x] **b1_creer_impl body.** Matches the live definition exactly, with only line 117
  changed (`app.fournisseur_par_nom(p_fournisseur_lu)` instead of
  `nom = p_fournisseur_lu`). Verified by reading `pg_get_functiondef`.
- [x] **f_photo_etiquette body.** Matches the live definition exactly, with only line 211
  changed. Verified.
- [x] **Status window.** `c_facture_lue` accepts Paye, Expedie, Reception en cours,
  Cloturee, same as `c_facture`.
- [x] **Journal coverage.** `c_facture_lue` writes journal entries at steps 20 and 21, same
  steps as `c_facture`. Task closure (`fermer_taches`) covers `facture_manquante` and `ecart`.
- [x] **Undo coverage.** `app.tracer` called with action name `c_facture_lue`, correct
  inverse JSON, and the external marker when ecarts trigger notifications. `retour_refus`
  blocks undo on the external marker. Generic undo applies the stored inverse. (Not tested:
  see O-2.)
- [x] **Idempotency.** `create or replace function` on all functions. `revoke`/`grant` are
  idempotent. Migration safe to re-apply.
- [x] **Client paths.** File goes to `storage.upload` (Supabase Storage bucket) and
  `ai.lirePiece`/`ai.lireEtiquetteFichier` (edge function) only. No other destination.
- [x] **Fixture mode unchanged.** `FixturesAiDriver.reel = false`, `lirePiece` and
  `lireEtiquetteFichier` reject. `N8nAiDriver` extends it and overrides only the real-file
  methods. Ref-based lookups and page checks are inherited.
- [x] **Error paths do not corrupt.** Unreadable file creates the order on the `illisible`
  path (`lu === null`). Network errors throw before `enregistrer` is called, so no
  half-created order. `c_facture_lue` with an empty lines array takes the illisible path.
- [x] **No hardcoded secrets.** Searched for `api[_-]?key`, `password`, `secret`, `token`
  across the reviewed files. `N8N_LECTURE_SECRET` is read from env, never hardcoded. No
  secrets in test files.
- [x] **Tests assert both directions.** `lecture-ocr.test.ts` tests positive matches (various
  name forms finding f1/f2), negative matches (unknown name, SAS alone), conforming
  invoice (OK), ecart invoice (gap JSON verified), ecart then conforming (tasks closed),
  illisible, empty lines as illisible, LUMECAV refused, ACL check. `ai-lecture.test.ts` tests
  happy path, error responses, empty responses, bad date format, empty lines filtered, MIME
  detection, base64 encoding, and the fixtures driver. Both proven red first.

## OWASP Top 10 evaluation

| Category | Applicable | Status |
|----------|-----------|--------|
| A01 Broken Access Control | Yes | Pass. Authorization checked per document type. Grants restrict execution to authenticated only. |
| A02 Cryptographic Failures | Minor | Pass. Math.random() in draft path (O-4) is cosmetic. |
| A03 Injection | Yes | Pass. All database access through parameterized RPCs. |
| A04 Insecure Design | Yes | Pass with notes (O-1, O-2). |
| A05 Security Misconfiguration | Yes | Pass. search_path pinned on all SECURITY DEFINER functions. |
| A06 Vulnerable Components | N/A | No new dependencies. |
| A07 Auth Failures | Yes | Pass. JWT verified with auth.getUser(), not decoded. |
| A08 Integrity Failures | N/A | No CI/CD changed. |
| A09 Logging Failures | Yes | Pass. Journal entries for every action. Secrets excluded. |
| A10 SSRF | Yes | Pass. n8n URL from env var only. |
---

## Outcome (orchestrator, 2026-09-23)

- **O-1 fixed.** `lire-document` returns only the fields the CRM reads (per document type).
- **O-2 fixed, and it found a real bug.** Writing the undo test showed Retour was refused
  after every `c_facture_lue` ("quelqu'un d'autre a agi depuis"): one click bumped the order's
  version three times, and Retour expects exactly one. The inverse also reset the invoice
  fields to null instead of their previous values and did not restore the lines or reopen the
  tasks the click closed. Now: one version bump per click, and the inverse restores the order's
  previous invoice fields, every line's `facture_presente` and `double_check`, and reopens the
  closed `facture_manquante` / `ecart` tasks. Three tests in `tests/lecture-ocr.test.ts` (undo
  after a conforming invoice, undo after a replacing invoice, refusal after an écart); the first
  was proved red by reinjecting the extra version bump. The fixture-mode `c_facture` had the
  same defect and got the same fix in 0719, with its own red-then-green test.
- **O-3 fixed.** n8n's answer is capped at 1 MB before parsing.
- **O-4 fixed.** `crypto.randomUUID()` for the draft storage id.
- **O-5** needs no change (the decoded-size check is the real gate).

Gates after the fixes: `vitest run` 13 files, 351 tests; `test:scenario` 50; tsc, eslint, build clean.
