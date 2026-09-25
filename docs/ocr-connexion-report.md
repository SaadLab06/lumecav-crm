# OCR connection report (Mistral OCR through n8n)

Date: 2026-09-23. Nothing committed, nothing deployed. The VPS was touched only for the
read-only secret fetch and an SSH tunnel on local port 15679, both closed afterwards.

## What changed

### New files

| File | What |
|---|---|
| `supabase/functions/lire-document/index.ts` | Edge Function. POST `{ type, nom, mime, data }` from the signed-in app. Verifies the caller with `auth.getUser()` on their own JWT (line 83 onwards), validates type, MIME (PDF, JPEG, PNG, WebP), base64 shape and decoded size (15 MB, `TAILLE_MAX` line 57, plus a `content-length` pre-check), asks the access matrix through `peut_modifier_ecran` with the caller's JWT (`ECRANS` line 62: devis needs B, facture needs B or C, etiquette needs F; the RPC call is line 113), forwards to `N8N_LECTURE_URL` with header `X-Lumecav-Secret: N8N_LECTURE_SECRET` and a 100 s abort (`DELAI_MS` line 60), and returns n8n's JSON unchanged. n8n failures come back as `{ erreur, detail }` with 502 or 504. It logs only a status or "délai dépassé", never the document or the secret. CORS copies the allowlist approach of the current `parcours` (ALLOWED_ORIGINS, else SITE_URL plus the two localhost:5173 origins, echo only a match, `Vary: Origin`). `parcours` itself was not edited. |
| `supabase/migrations/0719_lecture_ocr.sql` | See below. |
| `src/hooks/lecture.ts` | `useFactureLue()`: uploads the invoice to `commande/{cmdId}/facture/{name}`, reads it through `ai.lirePiece('facture', file)` at the same time, then calls `c_facture_lue`, invalidates the order, the order list and the Parcours. Ready for FicheCommande, not used yet. |
| `tests/lecture-ocr.test.ts` | 15 database tests, each in a rolled-back transaction through `docker exec psql`, caller set with `request.jwt.claims`. |
| `tests/ai-lecture.test.ts` | 10 unit tests on the adapter's pure mapping. |

### Migration `0719_lecture_ocr.sql`

- Lines 25-78: `app.texte_normalise` (upper case, accents folded by `translate` since
  `unaccent` is not installed, dots dropped so `S.A.S.` becomes `SAS`, other punctuation to
  spaces, trimmed), `app.nom_normalise` (the same, then SASU SAS SARL EURL SA GMBH AG BV NV
  SL SRL SPA LTD LLC INC removed as whole words, spaces collapsed) and
  `app.fournisseur_par_nom` (SECURITY DEFINER; compares against `fournisseur.nom` and every
  `fournisseur.expediteurs` entry; the name wins, then the smallest id). All three:
  search_path `public, pg_catalog`, execute revoked from public, anon and authenticated,
  granted to service_role only (0716 convention).
- Lines 82-91: `public.peut_modifier_ecran(text)`, the edit-level twin of
  `public.peut_voir_ecran` (SECURITY INVOKER, calls `app.peut_modifier`, which authenticated
  may execute since 0716). Granted to authenticated and service_role. The Edge Function
  needs it: `app` is not an exposed schema and there was no public edit-right RPC.
- Lines 95-181: `b1_creer_impl`, live body from `pg_get_functiondef` after a reset with
  0001-0718, one line changed (line 117): `v_fournisseur_id := app.fournisseur_par_nom(p_fournisseur_lu)`
  instead of `where nom = p_fournisseur_lu`.
- Lines 184-228: `f_photo_etiquette`, live body, one line changed (line 211):
  `app.fournisseur_par_nom(p_expediteur)` instead of `p_expediteur = any(expediteurs)`.
  `create or replace` keeps both functions' existing grants.
- Lines 241-342: `public.c_facture_lue(p_cmd_id, p_fichier, p_date, p_lignes, p_illisible default false)`,
  SECURITY DEFINER, a port of `c_facture`'s live body: same guard (`app.peut_modifier('C')`,
  same message), same status window (Payé to Clôturée), stores the real path in
  `facture_fichier`, sets `ligne.facture_presente = 'Oui'` when the order is not in Facture
  mode, same journal lines (steps 20 and 21), closes `facture_manquante` tasks, and the same
  `app.tracer` inverse and "un message Slack est parti" external marker (under the action
  name `c_facture_lue`). Differences from `c_facture`, all driven by the real read:
  - the date is `p_date` (the invoice date read), not today;
  - each quote line is matched to the first invoice line (`p_lignes`, n8n's `{ ref, q, p }`)
    with the same `app.texte_normalise` product name; quantity compared at 3 decimals,
    price at 4, zero tolerance (the fixture variant's rule: any difference is an écart);
  - the écart JSON is exactly what `lireDoubleCheck` in FicheCommande parses:
    `{"champ":"Quantité commandée (kg)" | "Prix d'achat / g","devis":n,"facture":n}`. One
    field per line; if both differ the quantity is reported. A quote line missing from the
    invoice is a quantity écart with `facture: 0`;
  - every écart line gets the same `app.notifier` call as `c_facture` (Slack #achats,
    tasks for Karol and Lukasz, type `ecart`); with no écart, open `ecart` tasks are closed
    ("Facture sans écart re-uploadée"), so a later conforming invoice clears them;
  - unreadable (`p_illisible`, or no line at all) takes `c_facture`'s illisible path:
    `double_check = 'illisible'`, no date, lines' double check cleared, and
    `c_date_facture_manuelle` then lets Karol type the date.
  Granted to authenticated and service_role, revoked from public and anon. `c_facture`
  stays for fixtures mode.

### Edited files

- `src/adapters/ai.ts`: `TypeDocument` and `LecturePiece` types (lines 28-31); on the
  interface `reel`, `lirePiece(type, file)`, `lireEtiquetteFichier(file)` (lines 38-43);
  `FixturesAiDriver.reel = false` and the two file methods reject (lines 56-64);
  `mimeDocument` (line 104), `enBase64` in 32 KB slices (line 110), `interpreterPiece`
  (line 129: `erreur`, or no supplier, no amount and no line, means unreadable; bad dates
  dropped) and `interpreterEtiquette` (line 157: `erreur`, `illisible` or no sender means
  unreadable); `N8nAiDriver` (line 164) extends the fixtures driver, so the ref-based
  methods and the two page checks (85, 92) are unchanged, and calls
  `supabase.functions.invoke('lire-document')` (supabase imported lazily so the helpers stay
  testable); a 502/504 carrying `{ erreur }` is treated as unreadable, other errors surface
  the function's `message`. `DRIVERS.n8n` (line 202). The fixtures driver stays the default.
- `src/adapters/index.ts`: exports `N8nAiDriver`, `LecturePiece`, `TypeDocument`.
- `src/screens/commandes/NouvelleCommande.tsx`: new state `fichierReel`, a hidden file input
  and a draft storage id (line 75 on); `enregistrer()` (line 113) is the b1_creer call that
  `creer()` used to inline, now shared, with `illisible: lu === null`; `creerReel()`
  (line 136) uploads to `commande/nouvelle-{draft}/devis|facture/{name}` and reads through
  `ai.lirePiece` in parallel, then `enregistrer()` with the stored path; unreadable toasts
  "Lecture impossible" and creates the order on the illisible path. `choisirFichierReel()`
  (line 154): Devis mode refuses a non-PDF with the existing "Fichier non PDF : refusé."
  note; Facture mode accepts PDF or photo. The JSX at line 214 is `ai.reel ? <real input> :
  <the old picker, unchanged>`; the Créer button's `actif`/`onClick` pick the right path
  (line 287). `git diff -w` is 98 insertions, 12 deletions; the rest is re-indentation of the
  untouched fixture block.
- `src/screens/reception/Receptions.tsx`: `inputEtiquette` and `lectureEtiquette` (line 115);
  `enregistrerEtiquette()` (line 124) shared by the fixture picker and
  `photoEtiquetteReelle()` (line 146), which uploads to `reception/{id}/photo_etiquette/{name}`
  and reads in parallel, then `f_photo_etiquette` with `ok` or `illisible`, the read
  expéditeur and transporteur. `ouvrirEtiquette` (line 161) opens the camera input when
  `ai.reel`, the picker otherwise. Hidden `<input capture="environment">` only when
  `ai.reel` (line 249), "Lecture en cours..." while reading (line 264). The label chip now
  prints `photo_etiquette.split('/').pop()`, identical for fixture names (no slash).
- `src/lib/types.generated.ts`: regenerated from the local stack. It also picks up the
  schema changes of 0712-0718 (the other session's), since those are applied locally.

## How each piece was verified

- **Migration**: applied twice with `psql -v ON_ERROR_STOP=1` (idempotent), then a clean
  replay: `supabase db reset` applied 0001-0719 and the seed without error; `npm run
  edge:sync`, kong restarted.
- **Database tests** (`tests/lecture-ocr.test.ts`), run red first, before 0719 existed: 12
  failed (every matching case answered `<aucun>`, every `c_facture_lue` case "function does
  not exist"), 3 passed (the unknown-name cases, correct both before and after). After the
  migration: 15 passed. They cover 'GREEN VALLEY SAS', 'green valley', 'Green Valley
  S.A.S.', 'Green  Valley, SARL' giving f1 and 'ALPINE HEMP GMBH' f2 through b1_creer,
  'Sunny Farms SL' and 'SAS' giving none; the label path ('Green Valley S.A.S.' and 'GREEN
  VALLEY' give f1, 'HEMP LOGISTICS BV' none); a conforming invoice (OK, date stored,
  Facture présente = Oui on every line, no open écart task); a quantity gap plus a price gap
  (exact écart JSON on each line, two open tasks each for Karol and Lukasz), then a
  conforming invoice closing them all; a missing quote line (quantity écart at 0); the
  illisible path followed by `c_date_facture_manuelle`; empty lines treated as illisible;
  LUMECAV refused; ACL has authenticated and neither anon nor PUBLIC.
- **Adapter tests** (`tests/ai-lecture.test.ts`): proved red by neutering the two
  unreadable checks in `interpreterPiece` and `interpreterEtiquette` (2 failed), restored,
  10 passed.
- **Edge Function end to end, locally**: SSH tunnel `15679 -> VPS 127.0.0.1:5678`, secret
  fetched into `supabase/functions/.env` without printing (gitignored by
  `supabase/.gitignore:4`, checked with `git check-ignore`), `supabase stop && start` so the
  CLI registers the new function and loads that env file (v1.226 reads
  `supabase/functions/.env` for the edge runtime on `start`). Results through
  `http://127.0.0.1:54321/functions/v1/lire-document`, Origin `http://localhost:5173`
  echoed on every answer:
  - Lukasz, devis PDF: 200, `GREEN VALLEY SAS`, 7000, IBAN, Amnesia 10 kg 0.45, Lemon Haze
    5 kg 0.5 (9 s, first call);
  - Karol, facture PDF: 200, same plus `dateFacture: 2026-09-13` (3.6 s);
  - LUMECAV, label JPEG: 200, `GREEN VALLEY SAS`, `CHRONOPOST`, `illisible: false`;
    blurred label: 200, `illisible: true`;
  - no JWT 401; LUMECAV asking a devis 403 "Écran B non modifiable"; Gauthier asking a label
    403 "Écran F non modifiable"; `text/html` 415; unknown type 400; 21 MB of base64 413.
  - Edge runtime logs: no base64 PDF or JPEG content (`JVBERi0`, `/9j/` count 0).
  Tunnel closed afterwards (no listener on 15679) and `supabase/functions/.env` deleted.
  The wrong-secret path (n8n answers 403, the function turns it into 502 `{ erreur }`) was
  not exercised locally.
- **Gates**: `npx tsc --noEmit` clean; `npx eslint .` clean; `vitest run` 13 files, 348
  tests passed; `npm run test:scenario` on a fresh reset 50 passed, then reset again;
  `vite build` built. Local DB left at the seeded baseline (5 orders, 0 receptions, 0719
  applied). No em dash in any file written.

Not verified in a browser (no rendering by rule): the two screens' real-file branches were
checked by type checking, lint and reading, and the whole chain they call (storage path,
function, RPC) was exercised piece by piece above. Try it with `VITE_AI_DRIVER=n8n` in
`.env.local` and the tunnel plus env file described above.

## FicheCommande change still to make (left alone: another session's uncommitted edits)

In `src/screens/commandes/FicheCommande.tsx`, `BlocFacture` (currently around line 661):

1. Imports: `import { ai } from '@/adapters/ai';` and
   `import { useFactureLue } from '@/hooks/lecture';`. Add `useRef` to the React import.
2. In `BlocFacture`, next to `uploaderFacture`:
   ```tsx
   const factureLue = useFactureLue();
   const [factureReelle, setFactureReelle] = useState<File | null>(null);
   const inputFacture = useRef<HTMLInputElement>(null);
   ```
3. In `uploaderFactureAction`, before the fixtures branch:
   ```tsx
   if (ai.reel) {
     if (!factureReelle) return;
     try {
       const { illisible } = await factureLue.mutateAsync({ cmdId: c.id, fichier: factureReelle });
       if (illisible) toast('Lecture impossible : saisir la Date facture à la main');
       setFactureReelle(null);
     } catch (e) {
       toast(e instanceof Error ? e.message : 'Envoi impossible');
     }
     return;
   }
   ```
4. In the `<div className="up">` of the upload block (currently around line 787), wrap the
   existing variante/picker JSX in `ai.reel ? ... : (existing)`, the real branch being a
   hidden `<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp">`
   that sets `factureReelle`, the `.drop` button "Déposer la facture (PDF ou photo)" that
   clicks it, and once chosen `<span className="file">{factureReelle.name}</span>` with the
   same `changer` link.
5. The `Btn` at step 20: `actif={Boolean(ai.reel ? factureReelle : factureVariante) && !factureLue.isPending}`.
   Everything else (the double check table, `lireDoubleCheck`, the illisible date input,
   avoirs) works unchanged, since `c_facture_lue` writes the same columns and JSON.
6. The `facture_fichier` chips print the stored value; with real paths they will show
   `commande/CMD-.../facture/x.pdf`. Print `c.facture_fichier.split('/').pop()` there, and
   optionally wire the existing `ouvrirFichier(c.facture_fichier)` as an `ouvrir` link.

`src/hooks/commandes.ts` needs no change: `useFactureLue` lives in `src/hooks/lecture.ts`.
If that session prefers it in commandes.ts, move the function as is (it only uses
`CLE_COMMANDE`, `CLE_COMMANDES`, `invaliderParcours`, `declencherStepUp`).

## Deploy changes needed later (not made: deploy/* belongs to the other session)

1. **`deploy/remote-install.sh`**, after the parcours block (around line 118): install the
   second function. It imports nothing local, so a plain copy is enough:
   ```bash
   log "Installing the lire-document edge function"
   fn=$SB/volumes/functions/lire-document
   rm -rf "$fn" && mkdir -p "$fn"
   cp "$REL/supabase/functions/lire-document/index.ts" "$fn/index.ts"
   ```
   `deploy.sh` already packs `supabase/functions`, and the existing
   `docker compose ... restart functions` at the end picks it up.
2. **Env for the functions container**: in the `docker-compose.override.yml` heredoc that
   remote-install.sh writes, add under a `functions:` service:
   ```yaml
   functions:
     environment:
       N8N_LECTURE_URL: http://n8n:5678/webhook/lumecav/lecture
       N8N_LECTURE_SECRET: ${N8N_LECTURE_SECRET}
   ```
   and have remote-install.sh put the secret into `$SB/.env` (root only) from the file n8n
   already uses, without echoing it:
   ```bash
   if [ -r /opt/lumecav/n8n/lecture.secret ]; then
     sed -i '/^N8N_LECTURE_SECRET=/d' "$SB/.env"
     printf 'N8N_LECTURE_SECRET=%s\n' "$(cat /opt/lumecav/n8n/lecture.secret)" >> "$SB/.env"
   fi
   ```
   `n8n` resolves from the functions container because the n8n compose file already joins
   the external `supabase_default` network. Keep `ALLOWED_ORIGINS` or `SITE_URL` as for
   parcours (same-origin behind Caddy needs nothing more).
3. **`deploy/deploy.sh` line 26**: `VITE_AI_DRIVER=fixtures` becomes `VITE_AI_DRIVER=n8n`.
   Only once 1 and 2 are live: with n8n selected and no function or secret, every quote,
   invoice and label read fails ("Lecture de documents non configurée", HTTP 503).
4. Migration 0719 is applied by the existing migration loop. Then update `deploy/README.md`
   section "n8n": the workflow is now wired to the CRM through `lire-document`.
