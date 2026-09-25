# Wave 10, lane OCR hardening: real document reading after review

Date: 2026-09-25. Nothing committed, nothing deployed, no database reset. Migration 0721 was
applied to the local database with `psql` (twice, to prove it idempotent); every other probe
and every database test ran inside `BEGIN ... ROLLBACK`. The earlier wave 10 work in the tree
(0720, the FicheCommande invoice upload, deploy wiring, go-live script) is kept; this lane
builds on it.

Files changed: `src/adapters/ai.ts`, `src/hooks/lecture.ts`, `src/hooks/horloge.ts`,
`supabase/functions/lire-document/index.ts`, `supabase/migrations/0721_lecture_ocr_durcie.sql`
(new), `tests/ai-lecture.test.ts`, `tests/lecture-ocr.test.ts`,
`src/screens/commandes/FicheCommande.tsx`, `src/screens/commandes/NouvelleCommande.tsx`,
`src/screens/reception/Receptions.tsx`, and one chip line each (item 8) in
`src/screens/transverse/EcranEtape.tsx`, `src/screens/reception/ReceptionCommande.tsx` (two),
`src/screens/reception/Litiges.tsx`, `src/screens/produits/FichesProduit.tsx` (two).

## 1. A service failure is no longer an unreadable document

`src/adapters/ai.ts`:
- `reponseLecture(statut, corps)` (line 187), pure and exported. A 2xx returns the body as
  is, so a 200 `{ erreur }` still becomes `illisible` through `interpreterPiece` /
  `interpreterEtiquette`. Everything else throws:
  - 5xx, or no status at all (network failure, `FunctionsFetchError`):
    `'Service de lecture indisponible (' + detail + '). Réessayer plus tard.'`, where
    `detail` is the body's `detail`, else its `message`, else `HTTP nnn` / `injoignable`.
    So a 502 `{ erreur, detail: 'service de lecture HTTP 500' }`, a 504 `délai dépassé` and a
    503 `Lecture de documents non configurée` all throw.
  - 4xx: the function's own `message` (`Fichier trop gros (10 Mo au plus)`, `Écran C non
    modifiable`, `Connexion requise`), else `Lecture refusée (HTTP nnn)`. Not an outage, so
    not worded as one.
- `N8nAiDriver.appeler` (line 199) now only gathers the status and body and hands them to
  `reponseLecture` (lines 209, 214). The old branch that returned any error body carrying
  `erreur` is gone.

The three callers, checked:

| Caller | Thrown read | File kept | Illisible recorded? |
|---|---|---|---|
| FicheCommande `BlocFacture` step 20 (via `useFactureLue`) | `catch` toasts `e.message` (line 730) | yes, `setFactureReelle(null)` only on success | no: the read is now first, so nothing is uploaded and `c_facture_lue` is never called |
| NouvelleCommande `creerReel` | `catch` toasts (line 150) | yes, `fichierReel` is never cleared on error | no: `b1_creer` is never reached. The read now runs before the upload (line 145), so a failure stores nothing either |
| Receptions `photoEtiquetteReelle` | `catch` toasts | new: the photo is kept in `etiquetteEnEchec` and a `réessayer` link (line 280) sends it again without retaking it; cleared on success | no: `f_photo_etiquette` is never reached. Read before upload (line 165), so a failed read can no longer overwrite the current photo through the upsert on a same-named file (`image.jpg` from a phone) |

`lire-document/index.ts` header now states the contract (200 for every processed document,
502/504/503 for the service).

## 2. Lines read but no date: the date can be typed

Migration `0721`, section 1, `public.c_date_facture_manuelle` from its live body
(`pg_get_functiondef`, 0708 version). Changed lines only:
- selects `date_facture` and `facture_fichier` too;
- refuses `Aucune facture chargée` when `facture_fichier` is null. The old test
  `v_double_check <> 'illisible'` evaluates to NULL for a NULL double check and let an order
  with no invoice at all take a hand-typed invoice date (confirmed on the live body);
- accepts when `double_check = 'illisible'` (as before, including re-typing a date already
  typed) or when `date_facture is null`; otherwise `Saisie manuelle réservée à une facture
  illisible ou sans date lue`.

Journal line, `app.tracer` inverse (`date_facture` back to null), signature, SECURITY DEFINER,
search_path and grants unchanged; the revoke/grant lines are restated idempotently.

Client:
- `useFactureLue` returns `{ illisible, sansDate }` (`lecture.ts` line 70); `sansDate` is true
  whenever no date was stored (illisible path, or a read with no date).
- FicheCommande toasts `Date facture non lue : la saisir à la main` when `sansDate` and not
  `illisible` (line 725), and the "Date facture" row (one `dateFacture` element, line 792)
  shows the date input whenever `!c.date_facture` and the block is editable, labelled
  `lecture impossible` (illisible) or `date non lue`. The same element serves the Facture mode
  branch (an order created at B1 from an invoice whose date was not read had the same dead
  end); there it renders only when `facture_fichier` is visible (line 832), because
  `commande_lisible` redacts both columns for a viewer without A and "date non lue" would be
  wrong for them.

## 3. c_facture_lue checks the file it records

Migration `0721`, section 2, `public.c_facture_lue` from its live 0719 body. After the status
check, two new refusals:
- `Fichier facture hors du dossier de la commande (commande/{id}/facture/)` unless the path
  starts with `commande/{p_cmd_id}/facture/` (`starts_with`, so an order id is never a LIKE
  pattern) with a non-empty file name and no further `/`;
- `Fichier facture introuvable dans le stockage` unless `storage.objects` has
  `bucket_id = 'fichiers' and name = p_fichier`. The function is SECURITY DEFINER owned by
  `postgres`, which has SELECT on `storage.objects` and BYPASSRLS, so the check sees every
  object.

`c_facture` (fixtures twin) is not touched: a test proves it still runs with no stored object.

Live definitions were dumped before and after applying; `diff -u` shows only the lines above,
and ACL, owner, `proconfig` and `prosecdef` are identical:
```
c_facture_lue(text,text,date,jsonb,boolean)|{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}|{"search_path=public, pg_catalog"}|t|postgres
c_date_facture_manuelle(text,date,date)|{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}|{"search_path=public, pg_catalog"}|t|postgres
```

Test fixtures: `tests/storage.test.ts` creates objects through the Storage HTTP API, which a
rolled-back transaction cannot undo. `tests/lecture-ocr.test.ts` instead inserts the row
directly with `stocke(chemin)`, as `postgres` before any role switch, inside the rolled-back
transaction. Running it before the switch matters: inserted as LUMECAV the row would be
refused by storage RLS and the "role without C" test would pass for the wrong reason, so that
test now also asserts the message `Réservé à Lukasz ou Karol`.

## 4. Invoice upload order and naming

`src/hooks/lecture.ts` `lireEtEnregistrerFacture` (line 47, the hook's `mutationFn`):
1. `ai.lirePiece('facture', file)` first: a thrown read leaves no object and no row;
2. `storage.upload(... nomUnique(file))`: `nomUnique` (line 35) renames to
   `{UTC yyyymmddhhmmss}_{name}` with `cheminFichier`'s path-safe rule, same bytes, type and
   lastModified;
3. `c_facture_lue`. On an error that carries a PostgREST `code` (the transaction rolled back,
   so nothing points at the object) the object is removed, best effort, a refused delete
   ignored (line 64). On an error without a code (network failure, where the RPC may have
   committed with the response lost) nothing is removed, so `facture_fichier` never points at
   a deleted file. That was the objection the previous pass raised against cleanup.

`horodater` is gone from FicheCommande; `nomUnique` is the only place that makes a name
unique (`grep toISOString().replace src` finds only lecture.ts:36), so no double prefix.

## 5. Size limit

- `lire-document`: `TAILLE_MAX = 10 MiB`, message `Fichier trop gros (10 Mo au plus)` in both
  413 checks (content-length at 1.4x, decoded size). 10 MiB of file is about 13.4 MiB of
  base64, under n8n's default 16 MiB body limit.
- `src/adapters/ai.ts`: `TAILLE_MAX_LECTURE`, `MESSAGE_TROP_GROS` and `tailleLectureOk()`
  (lines 114-120); `appeler` refuses before encoding (line 202).
- Screens, before any upload or read: FicheCommande `choisirFactureReelle` (line 750),
  NouvelleCommande `choisirFichierReel` (line 169), Receptions `photoEtiquetteReelle`
  (line 159, with a MIME check too, so a hopeless file is never offered for "réessayer").

## 6. dateDuJour honours the staleTime

`src/hooks/horloge.ts` line 49: `queryClient.fetchQuery(OPTIONS)` instead of
`ensureQueryData`, which returns any cached value however old. With the real clock (0720)
rolling over at Paris midnight, a tab left open overnight would have passed yesterday to every
mutation that asks `dateDuJour()` (hooks/transverse.ts, hooks/produits.ts).

## 7. ChipFichier `ouvrir`

`FicheCommande.tsx` line 150: `ouvrir` renders only when the value contains `/` (a storage
path; a fixture or seed name has no object and opened an error page) and, for `commande/`
paths, only when `peutVoir('A')` (storage RLS 0710 lets only A viewers read that prefix). The
name printed is unchanged.

## 8. Chip sites printing a raw path

`value.split('/').pop()` at EcranEtape.tsx:222 (`devis_fichier`), ReceptionCommande.tsx:139
(`photo_carton`) and :146 (`photo_etiquette`), Litiges.tsx:118 (`photo_produit`),
FichesProduit.tsx:147 and :263 (`photoProduit`). `git diff -U0` on those four files shows
exactly these six lines and nothing else.

## Tests

`tests/ai-lecture.test.ts` (10 tests before, 36 now). `@/lib/supabase` and
`@/adapters/storage` are replaced with `vi.mock`, so nothing touches the network:
- `reponseLecture`: 200 `{ erreur }` returned and read as illisible, 200 with lines returned;
  502 (two details), 504, 503 and a bodiless 502 throw `Service de lecture indisponible (...)`;
  no status throws; 413, 403, 401 throw the function's message.
- `N8nAiDriver` end to end with real `FunctionsHttpError` / `FunctionsFetchError` objects:
  200 with lines readable, 200 `{ erreur }` illisible, 502 and 504 throw, 503 throws, network
  failure throws, label read follows the same rule, a file one byte over 10 MiB is refused
  before `invoke`.
- `tailleLectureOk`: 10 MiB passes, 10 MiB + 1 does not.
- `nomUnique`: prefix, sanitised name, same content.
- `lireEtEnregistrerFacture`: read before upload before RPC with a unique path; outage stores
  and records nothing; lines without date give `sansDate`; illisible recorded as illisible;
  a refused RPC removes the object and survives a refused delete; a too-big file reaches
  neither storage nor the RPC; a network error on the RPC removes nothing.
- `dateDuJour`: cached for 20 s, re-read 70 s later across Paris midnight.

`tests/lecture-ocr.test.ts` (19 tests before, 37 now): every existing `c_facture_lue` case
now stores its object first; new cases:
- 0721 file check: accepted with a unique name; refused (object stored every time) for another
  field's folder, another order's folder, a subfolder, the folder alone, another entity, and
  an id that only starts the same (`CMD-2026-0130`); refused for a missing object and for an
  object of the same name in another bucket; `c_facture` still runs with no object.
- 0721 manual date: lines without date then a typed date, for double check OK and for écart
  (both directions of the fix); a readable invoice with its date still refused; an illisible
  invoice's typed date can still be corrected; no invoice refused; LUMECAV refused; Retour
  after the typed date restores the state before it; grants unchanged.

### Each new guard made to fail once

| Guard | Deliberate break | Result |
|---|---|---|
| 502/504 throw | `if (typeof r.erreur === 'string') return corps;` put back in `reponseLecture` | `PASS (21) FAIL (6)`: the 502/504 mapping cases, the driver's 502/504 cases and the label case |
| size limit | `fichier.size < TAILLE_MAX_LECTURE` | `1 failed | 26 passed`: "10 Mo passent, un octet de plus non" |
| read before upload | `Promise.all([lirePiece, upload])` put back | `1 failed | 33 passed`: "une panne du service de lecture ne dépose rien et n'enregistre rien" |
| cleanup on RPC error | `if (error.code && false)` | `1 failed | 33 passed`: "un refus de la RPC retire le fichier déposé..." |
| dateDuJour | `ensureQueryData` put back | `1 failed | 35 passed`: `AssertionError: expected '2026-09-25' to be '2026-09-26'` |
| 0721 SQL | tests run before applying 0721 | `13 failed | 24 passed (37)`: exactly the eight file-check refusals and the five manual-date cases that depend on 0721; every existing case and every "still works" case passed |

Each break was reverted and the file re-run green.

## Verification (final state)

```
$ docker exec -i supabase_db_Lumecav psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/0721_lecture_ocr_durcie.sql
CREATE FUNCTION / REVOKE / GRANT / CREATE FUNCTION / REVOKE / GRANT
apply 1 exit: 0
apply 2 (idempotent) exit: 0

$ npx vitest run tests/lecture-ocr.test.ts tests/ai-lecture.test.ts tests/horloge.test.ts
 ✓ tests/ai-lecture.test.ts (36 tests)
 ✓ tests/lecture-ocr.test.ts (37 tests)
 ✓ tests/horloge.test.ts (17 tests)
 Test Files  3 passed (3)
      Tests  90 passed (90)

$ ./node_modules/supabase/bin/supabase.exe test db
./01_ecritures_directes_test.sql .. ok
./02_anon_test.sql ................ ok
./03_vues_lisibles_test.sql ....... ok
./04_mfa_aal2_test.sql ............ ok
./05_catalogue_test.sql ........... ok
All tests successful.
Files=5, Tests=821
Result: PASS

$ npm run typecheck
> tsc --noEmit
typecheck exit: 0

$ npx eslint <the 13 touched files>
eslint exit: 0   (no output)
```

After the database tests: `CMD-2026-013` still has `facture_fichier`, `double_check` and
`date_facture` all null, `storage.objects` has 0 rows in `fichiers`, and the test bucket
`autre-test-0721` does not exist. No em dash in any touched file (Grep: 0 matches).

Not verified: the Edge Function is outside `tsc` (Deno, and `deno` is not installed here);
its change is two constants and two call sites, linted by ESLint. Nothing was rendered in a
browser (rule); the screens were checked by typecheck, lint and the flow tests above.

## Open risks and findings outside this lane

1. **n8n still turns a Mistral outage into an unreadable document.** In
   `deploy/n8n/workflows/lecture-document.json` the `Mistral OCR` HTTP node has
   `onError: continueRegularOutput`, and `Format CRM` answers
   `{ erreur: 'lecture impossible', detail: r.error?.message }` through the single `Réponse`
   node, which always answers HTTP 200. So Mistral down, a bad API key, a 429 or the 90 s
   timeout reach the CRM as a 200 `{ erreur }`, which this lane (by the contract in the brief)
   records as illisible, skipping the double check and the step 22 Slack. Fix, outside this
   lane: in `Format CRM`, throw when `r.error` is set (the webhook then fails, n8n answers
   500, lire-document answers 502, the client throws), or route that case to a second
   Respond node with `responseCode: 502`. Keep 200 `{ erreur }` for "no annotation" and
   "annotation illisible", which really are the document.
2. **Other orphans.** NouvelleCommande uploads after a successful read, so if `b1_creer` then
   fails the draft object (`commande/nouvelle-{uuid}/...`) stays; retries reuse the same
   path (upsert), so at most one per draft. Receptions: if `f_photo_etiquette` fails after
   the upload, the upsert on `reception/{id}/photo_etiquette/{name}` may already have replaced
   a same-named current photo. Every `FileField` upload keeps the same pre-existing upsert
   pattern (noted in ocr-ui.md).
3. **`c_date_facture_manuelle` is stricter in one way.** It now refuses an order with no
   invoice on file, which the old NULL comparison let through. No screen offers the input in
   that state and no test relied on it; the UI never shows the input without an invoice.
4. **Retour after re-typing an illisible invoice's date** sets the date back to null, not to
   the previously typed one. Pre-existing inverse, kept as instructed.
5. **`dateDuJour` now costs one `aujourd_hui` read per mutation after 60 s idle**, and if that
   read fails the mutation fails instead of using a stale date. Rendering through
   `useAujourdhui` can still show yesterday in a tab left open past midnight until the query
   refetches (no interval, `refetchOnWindowFocus: false` globally); only mutations are fixed.
6. **Deploy.** 0721 is applied locally only. The VPS needs it before the n8n driver is used
   against real invoices, and together with the new client (an old client calling the new
   `c_facture_lue` works, since it uploads before calling; a new client against the old
   function also works, minus the checks).
7. **Wording.** An outage toast reads `Service de lecture indisponible (délai dépassé).
   Réessayer plus tard.`: `detail` comes from lire-document in lower case French, printed as is.

## Review fixes

Seven findings, two of them duplicates (1 and 3 on the n8n workflow, 5 and 7 on the joined
line). Each was confirmed by reading or a probe before any change.

### n8n turns a Mistral failure into a 200 `{ erreur }` (findings 1 and 3, medium): confirmed, not fixed here

Read in `deploy/n8n/workflows/lecture-document.json`: `Mistral OCR` has
`"onError": "continueRegularOutput"` (line 62), `Format CRM` returns
`{ erreur: 'lecture impossible', detail: r.error?.message ?? 'aucune annotation' }` when
`r.error` is set, and the single `Réponse` node has no `responseCode`, so n8n answers 200.
`lire-document/index.ts` turns only a non-2xx from n8n into 502 (line 148); a 200 passes
through, and `reponseLecture(200, corps)` rightly returns it as a document. So Mistral down, a
bad key, a 429 or the 90 s timeout still store the invoice as illisible in production.

The file is outside this lane's owned files and no other wave 10 lane has touched it, so it is
left for a follow-up lane. The patch, for `Format CRM` (first lines of its `jsCode`):

```js
const r = $input.first().json;
// A Mistral failure is the service, not the document: fail the execution, so the webhook
// answers 500, lire-document 502 and the CRM throws instead of recording "illisible".
if (r.error) throw new Error('Mistral : ' + (r.error.message ?? 'erreur'));
if (!r.document_annotation) {
  return [{ json: { erreur: 'lecture impossible', detail: 'aucune annotation' } }];
}
```

`annotation illisible` (JSON.parse failure) keeps its 200 `{ erreur }`. Also for that lane:
`Préparer la requête` answers 200 `{ erreur }` for `type inconnu`, `fichier manquant`,
`fichier trop gros` and `format non pris en charge`, which describe the request, not the
document. The CRM cannot send any of them today (fixed type, MIME and 10 MiB checks before the
call), so they are harmless, but they belong on a 4xx too. The workflow must be re-imported on
the VPS together with 0721.

### Impossible invoice date blocks the invoice for good (finding 2, medium): fixed

Confirmed: `node` shows `/^\d{4}-\d{2}-\d{2}$/` accepting `2026-02-30`, `2026-13-05` and
`2026-00-10`, and `psql` refuses all three (`ERROR: date/time field value out of range`), so
every retry of step 20 (or B1 in Facture mode, `p_date_facture`) failed the same way.

`src/adapters/ai.ts` `dateLue` (line 143), used by `interpreterPiece` (line 177): a date is
kept only when it is a real calendar day (the `Date.UTC` round trip gives back the same year,
month and day) of years 2000 to 2099. The year window also sends a misread century
(`1926-09-12`, `0000-01-01`, the latter refused by Postgres too) to hand entry. Anything else
leaves `dateFacture` undefined, so `lireEtEnregistrerFacture` calls `c_facture_lue` with
`p_date: null`, returns `sansDate: true`, the screen toasts `Date facture non lue : la saisir à
la main` and shows the manual date input (items 2 of the brief, unchanged).

Tests (`tests/ai-lecture.test.ts`): seven impossible or out-of-century dates give
`dateFacture` undefined while the read stays readable with its line; four real dates are kept,
leap day `2028-02-29` included; end to end through `N8nAiDriver`, a 200 carrying
`2026-02-30` records the invoice with `p_date: null` and returns `sansDate: true`.

### Label photo overwritten by a same-named retake (finding 4, medium): fixed

Confirmed by reading: `photoEtiquetteReelle` uploaded under the original name with the adapter's
`upsert: true`, and `f_photo_etiquette` (live body) stores `v_avant.photo_etiquette` as its
Retour inverse. A second `image.jpg` replaced the bytes of the current photo whatever happened
next, and Retour then restored a path showing the new photo.

- `src/hooks/lecture.ts` `lireEtEnregistrerEtiquette` (line 98) and its hook `useEtiquetteLue`
  (line 112): read, then upload `nomUnique(fichier)` to `reception/{id}/photo_etiquette/`, then
  `f_photo_etiquette`. The RPC is called here, not through `usePhotoEtiquette`, because
  `hooks/reception.ts` `rpc()` keeps only the message and so cannot tell a PostgREST refusal
  (code set: remove the new object) from a lost answer (no code: remove nothing, the row may
  point at it). `useEtiquetteLue` invalidates what `invaliderTout` does.
- The cleanup is shared with the invoice: `retirerApresRefus` (line 49), same rule as before
  (remove only on a coded error, ignore a refused delete, step up on `MFA requise`).
- `nomUnique` now falls back on `fichier` instead of `facture` for a name that cleans to
  nothing, since it serves both.
- `Receptions.tsx` line 168 calls `etiquetteLue.mutateAsync`; the size and MIME checks, the
  toast, the kept file and `réessayer` are unchanged. The fixtures picker still goes through
  `usePhotoEtiquette`.

Tests: read before upload before RPC with a `\d{14}_image.jpg` path (never the bare name) and
the exact RPC arguments; an illisible label recorded illisible; an outage uploads and records
nothing; a coded refusal removes the object and survives a refused delete; a network error
removes nothing.

### Two statements on one line in `reponseLecture` (findings 5 and 7, low): fixed

Split: the `if (statut !== null && statut < 500)` branch now starts on its own line (ai.ts
line 204). No behaviour change; the `reponseLecture` tests still pass.

### b1_creer records an unchecked invoice path (finding 6, low): comment narrowed

Confirmed on the live functions: `b1_creer` and `b1_creer_impl` never read `storage.objects`
while both take `p_facture_fichier`. The brief kept `b1_creer` out, and the fixtures driver
passes names with no object there, so the check was not added. The 0721 header (lines 17 to
21) now says the storage invariant holds for step 20 only, that `c_date_facture_manuelle`
accepts a typed date on such a B1 order too, and that setting the path takes a role that can
edit B (Lukasz and Admin in the default Accès: `acces` rows B/Lukasz and B/Admin are
`modifier`, every other role `rien`). Comment only; the function bodies are byte for byte the
same.

### Each new guard made to fail once

| Guard | Deliberate break | Result |
|---|---|---|
| real calendar date | `return reelle \|\| true ? x : undefined` | `8 failed \| 45 passed (53)`: the seven impossible dates and the end-to-end `2026-02-30` case |
| label unique name | `storage.upload(..., a.fichier)` | `1 failed \| 52 passed`: "lit d'abord, puis dépose sous un nom unique..." |
| label cleanup | `if (error) throw new Error(error.message)` | `1 failed \| 52 passed`: "un refus de f_photo_etiquette retire la photo déposée..." |
| label read first | upload moved before the read | `2 failed \| 51 passed`: the order case (`expected 40 to be less than 39`) and the outage case |

Each break was reverted and the file re-run green.

### Verification after the review fixes

The first probes (the `f_photo_etiquette` and `b1_creer` definitions, the storage policies, the
Accès rows, the three refused casts) ran against the local database. Then Docker Desktop's
engine went down mid-lane: `docker version` answers
`open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified`, the
Docker Desktop processes are running but `wsl -l -v` shows the `docker-desktop` VM `Stopped`,
and two bounded waits (about 20 minutes in all) did not bring it back. It was not restarted
from here (no stack start or stop allowed, and it would disturb other lanes), so every
database step is **not re-run**:

```
$ docker exec -i supabase_db_Lumecav psql ... < supabase/migrations/0721_lecture_ocr_durcie.sql
request returned 500 Internal Server Error for API route ... /containers/supabase_db_Lumecav/json
apply 1 exit: 1 / apply 2 exit: 1

$ npx vitest run tests/lecture-ocr.test.ts tests/ai-lecture.test.ts tests/horloge.test.ts
 ✓ tests/ai-lecture.test.ts (53 tests)
 ❯ tests/lecture-ocr.test.ts (37 tests | 37 failed)   every one: Command failed: docker exec -i supabase_db_Lumecav psql
 ❯ tests/horloge.test.ts (0 test)                     module level docker exec (line 99)
      Tests  37 failed | 53 passed (90)

$ ./node_modules/supabase/bin/supabase.exe test db
failed to connect to postgres: ... dial tcp 127.0.0.1:54322: connectex: No connection could be made
test db exit: 1

$ npm run typecheck
> tsc --noEmit
typecheck exit: 0

$ npx eslint src/adapters/ai.ts src/hooks/lecture.ts src/screens/reception/Receptions.tsx tests/ai-lecture.test.ts
ESLint: No issues found
eslint exit: 0
```

What the outage leaves uncovered is small: the only 0721 change in this pass is the header
comment (lines 17 to 21, outside both function bodies), and no other SQL moved, so the
database results recorded above for this lane (37/37, 821 pgTAP) still describe the SQL. The
client changes are covered by the 53 unit tests, which mock Supabase and ran green. Still to
do once the engine is back: re-apply 0721 twice, then
`npx vitest run tests/lecture-ocr.test.ts tests/ai-lecture.test.ts tests/horloge.test.ts` and
`supabase.exe test db`.

No em dash in any file touched by this pass (Grep: 0 in ai.ts, lecture.ts, Receptions.tsx,
ai-lecture.test.ts, 0721, this report).
