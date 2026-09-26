# Wave 11: live photo and video, review before confirming

Lane: live capture, upload, and review before confirming. Date: 2026-09-26.

The user's request: "for the video recording and image, I need an option to record a video
or take a photo live or upload a video/photo, and of course an option to check the image and
review it or the video before confirming it".

Nothing here is deployed. The code, the migration and the Caddy header ship together with the
next `bash deploy/deploy.sh root@72.62.233.218` (see "Caddy and deploy" below).

## What changed, in one paragraph

Every file field in the CRM now works in three moves: choose a source, look at the result,
then confirm. The sources depend on what the field takes: "Prendre une photo" (live camera in
the page) when photos are allowed, "Filmer" when videos are, and "Importer un fichier"
always. The chosen file is shown back (the photo, the video with play controls, or for a PDF
its name and size with an "ouvrir" link to the local copy). "Confirmer" uploads it,
"Reprendre" drops it and goes back to the sources. Nothing reaches storage before
"Confirmer". Step 33, the parcel opening video, is now real: it used to be simulated (a fake
file name, no file at all), it now records the video in the page, plays it back, uploads it
and records its path through a new RPC that checks the file is really there.

## The flow as LUMECAV sees it on a phone

1. Step 27, "Photo étiquette d'expédition": "Prendre la Photo étiquette d'expédition" opens
   the back camera in the page; the shot is shown; "Confirmer" sends it to the label reader
   (OCR) and stores it. A failed read keeps the photo on screen with the message, and
   "Confirmer" retries without retaking it (this replaces the old "réessayer" link).
   "Importer un fichier" takes a photo from the gallery instead.
2. Step 28, "Colis abîmé": "Prendre la photo du carton", same three moves.
3. Step 33, "Vidéo d'ouverture": "Enregistrer la Vidéo" opens the camera and starts
   recording at once, with a red timer and the size so far; "Arrêter la Vidéo" stops; the
   video plays back; "Confirmer" uploads it. "Importer une vidéo" takes a clip filmed with
   the phone's own camera app. If the microphone is refused, the video is recorded silent
   and a note says so. Recording stops by itself just under 50 MiB (about 4 minutes).
4. Steps 37, 39, 45/58: samples photos, supplier analysis (PDF or photo), product photo, same
   three moves. "Reprendre la photo" / "Remplacer" open the same flow.

Under 640 px the buttons stack full width with a 44 px touch height, and the camera view and
the preview take the whole width of the content column. That is not yet a usable phone
layout: the app shell keeps its side menu 150 px wide below 980 px, so on a 375 px phone the
column is about 170 to 225 px wide. That is `docs/gaps.md` P0-4 (collapse the menu under about
640 px), outside this lane, and it should be fixed before LUMECAV films on a phone.

When the camera cannot open, the page says why in French and points to "Importer un
fichier": access refused, no camera, camera busy in another app, or a non-https page.

## Files

New:

| File | What it is |
|---|---|
| `src/lib/medias.ts` | Pure helpers: bucket types and 50 MiB limit (mirrors 0714), `accept` parsing, source choice, recorder format choice, capture file names, French refusal, camera and upload messages. No React, tested in node. |
| `src/components/Camera.tsx` | Live camera with native APIs only: `getUserMedia` (`facingMode: environment`), photo through `canvas.toBlob('image/jpeg', 0.9)`, video through `MediaRecorder`. Stops every track on capture, on cancel and on unmount. |
| `src/components/ChoixMedia.tsx` | Sources, camera, preview, Confirmer / Reprendre. Checks the file when chosen and again before sending. Revokes every object URL. |
| `src/components/medias.css` | The styles for the two components, from the existing tokens, no new colour. Its own file so `src/index.css` (shared with another lane) is untouched. |
| `src/hooks/video.ts` | `useVideoFichier`: upload to `reception/{id}/video/` under a name unique to the attempt (`nomUnique`), then `f_video_fichier`; a refused RPC removes the new object, a lost answer removes nothing. |
| `src/screens/reception/VideoOuverture.tsx` | Step 33's block, shared by F (fiche colis), G and screen U, plus `VideoFichier` (real "lire" or the legacy note) and `AideVideo`, moved from `Receptions.tsx`. |
| `supabase/migrations/0722_video_reelle.sql` | `public.f_video_fichier(p_reception_id text, p_chemin text)`. |
| `tests/medias.test.ts` | 23 unit tests for the helpers. |
| `tests/video-reelle.test.ts` | 8 DB-backed tests for the RPC. |
| `tests/video-envoi.test.ts` | 4 unit tests for `enregistrerVideo` with storage and PostgREST simulated (review fix, see below). |

Changed:

| File | Change |
|---|---|
| `src/components/FileField.tsx` | No upload on selection: ChoixMedia first. The chip with "ouvrir", "retirer", the `reprendre` button (now opening the same flow), `disabled` / `raison` / `next`, and French errors are kept. |
| `src/components/index.ts` | Exports `ChoixMedia`, `ChoixMediaProps`, `Camera`. |
| `src/adapters/storage.ts` | Sends the bare MIME type (`video/webm`, not `video/webm;codecs=vp9,opus`); the extension map moved to `src/lib/medias.ts`. |
| `src/hooks/lecture.ts` | `retirerApresRefus` exported for `src/hooks/video.ts`. |
| `src/lib/types.generated.ts` | `f_video_fichier` added after `f_video`, in the generator's shape. |
| `src/screens/reception/Receptions.tsx` | Step 27 through ChoixMedia when the real label reader is on; step 33 through `VideoOuverture`; accepts on its two FileFields; `useVideo` no longer used. |
| `src/screens/reception/ReceptionCommande.tsx` | Step 33 through `VideoOuverture`; accepts on its two FileFields. |
| `src/screens/reception/Litiges.tsx` | The dispute sheet's "Vidéo" line uses `VideoFichier`, so Lukasz can play the opening video when ruling. |
| `src/screens/reception/ControleQualite.tsx`, `src/screens/transverse/EcranEtape.tsx`, `src/screens/commandes/FicheCommande.tsx` | Explicit `accept` on each FileField. |
| `deploy/Caddyfile`, `deploy/README.md` | Permissions-Policy allows camera and microphone for this origin. |

## Every FileField call site and its accept

| Screen and step | Field | accept | Sources offered |
|---|---|---|---|
| `Receptions.tsx` F, step 28 | `reception.photo_carton` | `image/*` | Prendre une photo, Importer un fichier |
| `Receptions.tsx` F, step 32 | `reception.photos_echantillons` | `image/*` | Prendre une photo, Importer un fichier |
| `EcranEtape.tsx` U, step 32 | `reception.photos_echantillons` | `image/*` | Prendre une photo, Importer un fichier |
| `ReceptionCommande.tsx` G, step 37 | `reception.ech_colis` photo (storage field `ech_colis_photo`) | `image/*` | Prendre une photo, Importer un fichier |
| `ReceptionCommande.tsx` G, step 39 | `ligne.analyse_fichier` | `application/pdf,image/*` | Prendre une photo, Importer un fichier |
| `ControleQualite.tsx` H, steps 45/58 | `ligne.photo_produit` | `image/*` | Prendre une photo, Importer un fichier |
| `FicheCommande.tsx` C, step 13 | `commande.preuve_virement` | `application/pdf,image/*` | Prendre une photo, Importer un fichier |
| `FicheCommande.tsx` C, "Ajouter un avoir" | credit note file (storage field `avoir`) | `application/pdf,image/*` | Prendre une photo, Importer un fichier |
| `FicheCommande.tsx` C, shipping | `commande.tracking_capture` | `application/pdf,image/*` | Prendre une photo, Importer un fichier |

Not FileFields, also reviewed:

| Screen and step | How it works now |
|---|---|
| `Receptions.tsx` F, step 27, label photo (real reader) | ChoixMedia, `image/jpeg,image/png,image/webp` (what the label reader takes), live photo or import, review, then read and store. The simulated reader (`VITE_AI_DRIVER` other than n8n) keeps its picker of sample labels. |
| Step 33, opening video (F, G, U) | ChoixMedia, `video/*`: "Enregistrer la Vidéo", "Importer une vidéo". |
| `NouvelleCommande.tsx` line 228 (quote or invoice at order creation, steps 3/4) and `FicheCommande.tsx` line 864 (invoice, step 20) | Unchanged: raw `<input type="file">` feeding the OCR, used at a desk with PDFs. Out of this lane; they could take ChoixMedia the same way if Lukasz wants a preview there too. |

## Step 33 in the database: 0722

`public.f_video_fichier(p_reception_id text, p_chemin text)`, SECURITY DEFINER,
`search_path public, pg_catalog`, execute revoked from PUBLIC and anon, granted to
authenticated and service_role.

Guards copied from `f_video`: rights through `app.peut_modifier('F') or app.peut_modifier('G')`
(no role literal), reception exists, no video yet, order at `Réception en cours` when linked.
Checks on the file, mirroring 0721's `c_facture_lue`: `p_chemin` starts with
`reception/{id}/video/` (with `starts_with`, not LIKE), has one file name and no deeper
path, and exists in `storage.objects` for bucket `fichiers` with a stored type `video/%`. It
then sets `video = p_chemin`, `enregistrement = null`, `version + 1`, writes the same two
Journal lines as `f_video` (reception, and order when linked) and the same Retour inverse
under the same action name `f_video`, so the Retour label and behaviour are unchanged.

`public.f_video` stays in the database: live REC-2026-001 holds its fake name
`video_REC-2026-001.mp4`, its Retour depends on it, and `tests/inverses.test.ts` walks
through it. The screens no longer call it. A stored value with no `/` (that old fake name)
now shows as the name followed by "(simulation, aucun fichier)" instead of a "lire" link.
There is still no "Corriger cette étape" on step 33; Retour undoes it.

Retour of a real video sets the column back to null and leaves the uploaded object in
storage, as for every other file.

## Caddy and deploy

`deploy/Caddyfile` now sends
`Permissions-Policy "camera=(self), microphone=(self), geolocation=(), payment=()"`; the
comment above it and `deploy/README.md` section 2 say so. `SECURITY_AUDIT.md` had no line
about the camera. `caddy validate` with the local `caddy:2` image: "Valid configuration".
The CSP needed no change: `media-src 'self' blob:` already covers the preview of a local
video and the playback of a signed storage link on the same origin, `img-src blob:` the
photo preview, and a live camera stream is not a URL.

Does a redeploy apply it? Yes, nothing is missing:

- `deploy/deploy.sh` packs the whole `deploy/` folder in both passes (`pack` lists
  `deploy`), so the new Caddyfile reaches `/opt/lumecav/release/deploy/Caddyfile`.
- `deploy/remote-install.sh`, on the second pass (the one with `dist/`), copies it to
  `/opt/lumecav/Caddyfile`, then `docker rm -f lumecav-caddy` and starts a fresh `caddy:2`
  container with that file mounted. The header therefore changes on every full deploy (a
  recreated container, not a reload: a few seconds without the site; the certificate is kept
  in the `lumecav_caddy_data` volume).
- The same script applies migrations not yet recorded, so 0722 goes out with it.

Until that deploy the live site has none of this code, and the old header would block the
camera anyway. `docs/gaps.md` (another lane) lists this as P0-5; the header half is done here,
the redeploy is Saad's.

## Gates

Run on 2026-09-26 in this checkout:

- `npx tsc --noEmit`: "TypeScript: No errors found".
- `npx eslint` on every file listed above plus both test files: exit 0, no message.
- `./node_modules/.bin/vitest run tests/medias.test.ts`: 23 passed.
- `./node_modules/.bin/vitest run tests/video-reelle.test.ts` (with `LUMECAV_API`, see
  below): 8 passed. Together: "Test Files 2 passed (2), Tests 31 passed (31)".
- Proof that the test guards the RPC, on the local database copy of the function only:
  - (a) storage check removed: 5 failed, 3 passed ("refuse un chemin sans objet stocké"
    failed first, then the cascade).
  - (b) folder check removed: 6 failed, 2 passed ("refuse un chemin hors de
    reception/<id>/video/" failed first).
  - Real 0722 re-applied: 8 passed. The function source checked for both `starts_with` and
    `storage.objects` afterwards.
  - After each run the database was back at baseline: 0 receptions, 0 `reception_seq`
    rows, 0 objects under `reception/`.
- Bucket probe (why the MIME parameters are stripped before upload): `video/webm` gets 200,
  `video/webm;codecs=vp9,opus` and `video/mp4;codecs=avc1,opus` get 400.
- `vite build` into the scratchpad (not `dist/`): built, `medias-*.css` emitted and wired
  through Vite's preload map for the lazy screens.

### Local environment finding: the stack's ports are not reachable

The Lumecav containers are up, but `docker port supabase_kong_Lumecav` is empty and
`http://127.0.0.1:54321` refuses connections. Windows has reserved TCP ports 53998 to 54997
(`netsh interface ipv4 show excludedportrange protocol=tcp`), which covers 54321 (API) and
54322 (database), so Docker cannot publish them. Every DB-backed test that hardcodes
`127.0.0.1:54321` (rls, storage, inverses, lecture, horloge...) cannot reach the stack from
the host until this is fixed. I did not change anything on the machine: I ran my test through
a throwaway `caddy:2` reverse proxy on `127.0.0.1:55921` inside the `supabase_network_Lumecav`
network (container removed afterwards), which is why `tests/video-reelle.test.ts` reads an
optional `LUMECAV_API`.

Fix, for Saad (it is a system setting): in an administrator terminal
`net stop winnat` then `net start winnat` usually releases the reservation, then restart the
stack; or move the stack's ports out of that range in `supabase/config.toml`.

## Known ceilings

- **50 MiB per file.** Set three times and all three agree: the bucket (0714,
  `file_size_limit = 52428800`), `supabase/config.toml` (`[storage] file_size_limit = "50MiB"`)
  and the self-hosted storage container (upstream default `FILE_SIZE_LIMIT` 52428800, not
  checked on the VPS). Raising it means raising all three together.
- **In-page video**: recorded at about 1280x720 and 1.5 Mbit/s plus 64 kbit/s sound, so about
  4 minutes; it stops itself at 48 MiB with a message, and the timer shows the size as it grows.
- **Clips from the phone's own camera app** are much heavier: 1080p at 30 fps is about
  16 Mbit/s, so 50 MiB is roughly 25 seconds; 4K is a few seconds. "Importer une vidéo"
  refuses them before any upload with "Vidéo trop lourde (… Mo) : 50 Mo au plus. Filmez-la ici
  avec le bouton de la caméra, qui enregistre plus léger, ou raccourcissez-la." Recording in
  the page is the reliable path for the opening video.
- **No upload progress bar**: storage-js's standard upload reports none. The button reads
  "Envoi en cours..." and a video adds "gardez cette page ouverte jusqu'à la fin". Resumable
  (TUS) uploads would bring progress and survive a flaky mobile connection, if needed later.
- **Gateway timeouts**: the VPS gateway is Envoy; its route timeout starts once the body is
  received, so a slow upload is not cut by it, but a stalled one can hit the stream idle
  timeout (Envoy default 5 minutes). Not observed; check
  `/opt/lumecav/supabase/volumes/api/envoy/lds.template.yaml` if long uploads fail on live.
- **Preview limits**: a HEIC photo (iPhone) or an HEVC `.mov` may not display in Chrome or
  Firefox; the preview then says "Aperçu impossible dans ce navigateur : le fichier peut quand
  même être envoyé". A WebM recorded by Chrome has no duration in its header, so its preview
  shows no total time until played through.
- **Photos** ask for about 1920x1080 (the label reader needs legible text); a JPEG at 0.9 is
  well under the reader's 10 MiB limit.
- **Drive** is still LU-20: files stop at Supabase Storage (another lane covers this).

## Open questions

1. The 50 MiB cap: keep it with in-page recording as the normal path, or raise the bucket, the
   storage container and `config.toml` together so longer camera-app clips import?
2. Should the quote and invoice inputs used with the OCR (order creation, step 20) also get
   the preview and live photo? They are desk steps with PDFs today.
3. Should "Reprendre" after a live capture reopen the camera directly instead of going back to
   the three sources? It goes back to the sources now, as the brief says.

## Review fixes

Five findings from the independent review (2026-09-26). Each was checked against the code
before changing anything. All five were real; four are fixed in this lane, and the fifth
(phone layout) is corrected in this report and in a CSS comment, since its root cause is P0-4.

### 1. A retry after a lost answer deleted the recorded video (medium, fixed)

Confirmed by reading the code: `enregistrerVideo` uploaded under the capture's own name
(`video_20260926-101530.webm`, fixed when the recording stops) with `upsert: true`. postgrest-js
2.116 turns a failed fetch into an error with `code: ''` (checked in
`node_modules/@supabase/postgrest-js/dist/index.mjs`, the `res.catch` branch), so a committed RPC
whose answer is lost removed nothing and showed the raw `TypeError: Failed to fetch`. A second
"Confirmer" overwrote the same path, got `P0001 Vidéo déjà enregistrée`, and `retirerApresRefus`
then removed the object `reception.video` pointed at.

Fix, `src/hooks/video.ts`:
- the upload goes through `nomUnique` (`src/hooks/lecture.ts`, as the invoice and the label photo
  do), so each attempt has its own path: `reception/{id}/video/{UTC yyyymmddhhmmss}_video_....webm`.
  A refusal now only ever removes the attempt's own copy;
- an RPC error without a code (no answer) removes nothing and throws `messageEnvoi`'s French
  sentence, `Envoi interrompu : vérifiez la connexion, puis appuyez de nouveau sur « Confirmer ».`;
- `useVideoFichier` refreshes the queries `onSettled` instead of `onSuccess`, so after a hidden
  commit the reception reloads and shows the recorded video (with `lire`) in place of Confirmer.

I did not add the optional "do not remove on Vidéo déjà enregistrée": with unique names that
removal only drops the retry's duplicate, which would otherwise stay in storage as an orphan of
up to 48 MiB. Two attempts collide only if both start within the same UTC second, which the
upload time plus the person's reaction rule out.

New `tests/video-envoi.test.ts` (4 tests, storage and PostgREST simulated with `vi.mock`, as in
`tests/ai-lecture.test.ts`): the lost-answer-then-retry sequence keeps the recorded object and
removes only the retry's copy; a lost answer removes nothing and reads in French; a refusal
removes the new object, uploaded under the unique name; a success records the stored path.
Proof the test guards the fix: with the upload back on `a.fichier`, 3 of 4 fail (the retry case
first); with the code-less branch removed, 2 of 4 fail. Restored, 4 of 4 pass.

### 2. One tap could throw away a long opening video (medium, fixed)

Confirmed: `annuler()` in `Camera.tsx` nulled `onstop` and stopped the recorder, and "Annuler"
sat under "Arrêter la Vidéo"; "Reprendre" dropped the preview without asking; nothing guarded a
route change.

Fix:
- `src/components/Camera.tsx`: no "Annuler" while recording. The only way out is "Arrêter la
  Vidéo", which hands the file to the preview. "Annuler" is back once the camera is not recording
  (before starting, or in the error state).
- `src/components/ChoixMedia.tsx`: the file remembers whether it came from the camera in the
  page. "Reprendre" on a video filmed in the page asks `Supprimer cette vidéo et recommencer ?`
  (an imported file is still on the phone, so it does not ask).
- `src/components/ChoixMedia.tsx`, `GardeSortie`: while the video camera is open, or a video
  filmed in the page is in the preview or being sent, leaving asks first. In-app navigation (menu
  links, the Parcours arrows, the back button) goes through react-router's `useBlocker` (the app
  uses `createBrowserRouter`, a data router) with `window.confirm`: `Cette vidéo n'est pas encore
  enregistrée dans le CRM : en quittant la page, elle sera perdue. Quitter quand même ?`; closing
  or reloading the tab gets the browser's own `beforeunload` prompt. `GardeSortie` is mounted only
  while a video is at stake, because the router consults only the last blocker registered and a
  page holds several ChoixMedia. Every `navigate()` in the screens is user triggered (checked), so
  no automatic navigation trips the guard.

### 3. No wake lock while recording (medium, fixed)

Plausible as reported and not testable here without a phone. `Camera.tsx` now requests
`navigator.wakeLock.request('screen')` when recording starts, where the browser has it (Chrome
Android 84+, Safari 16.4+), and releases it in `onstop` (including the 48 MiB auto stop), in
`annuler` and in the unmount cleanup; a lock granted after the recording already ended is
released at once. When there is no wake lock (API missing or request refused), a note shows
under the camera while recording: `Gardez l'écran allumé pendant l'enregistrement : s'il se met
en veille, la vidéo peut être coupée.` Not re-requested after the tab is hidden: a hidden page has
already cut the camera.

### 4. The end-to-end guide was stale (medium, fixed)

Confirmed. The guide targets the live build of 2026-09-25, and wave 11 is not deployed yet, so
rewriting the steps in place would make the guide wrong for the site the user is walking through
today. Instead, in `docs/test-e2e/parts/01-steps-1-70.md`:
- a new section "After the wave 11 deploy: photos, files and the opening video" (under "Before
  you start") explains choose, look, `Confirmer`, the red format line, replacing, camera
  permission, and the phone layout (P0-4);
- a `Wave 11:` line in steps 13, 18, 23, 27, 28, 32, 33, 37, 39, 45, 48 and 58 gives the new
  clicks and expectations. Step 33's records in the page and expects the toast `Vidéo
  d'ouverture enregistrée`, a chip `YYYYMMDDhhmmss_video_YYYYMMDD-hhmmss.webm` (`.mp4` on an
  iPhone) with a working `lire`, and says the live REC-2026-001 keeps
  `video_REC-2026-001.mp4 (simulation, aucun fichier)`. Step 27's replaces the `réessayer` link
  and the old toast with `Confirmer` again and the red line. Step 48's notes that the dispute card
  now plays the video;
- the "Known differences" entry for step 33 says the simulation ends with the wave 11 deploy.

`docs/test-e2e/GUIDE.md` and `guide.html` rebuilt with `python docs/test-e2e/build.py` ("3
sections, 125 checkboxes, 3 diagrams"; same 125 checkbox ids as before, so saved ticks survive).
`docs/walkthrough-steps-1-70.md` (the older walkthrough against the pre-go-live server) gets a
note at the top pointing to those `Wave 11:` lines.

### 5. "The phone works" overstated the layout (medium, report corrected)

Confirmed: `#nav` is 196 px, narrowed to 150 px under 980 px (`src/index.css`), so on a 375 px
phone the content column is about 170 to 225 px. Not introduced by this lane and tracked as
`docs/gaps.md` P0-4. The flow section above and the comment at the top of
`src/components/medias.css` now say the capture block fills the content column, not the screen,
and point to P0-4; the guide's new section says the same. Fixing P0-4 (collapse the menu under
about 640 px) is out of this lane.

### Gates after the fixes

Run on 2026-09-26:
- `npx tsc --noEmit`: no errors.
- `npx eslint` on `Camera.tsx`, `ChoixMedia.tsx`, `FileField.tsx`, `index.ts`, `video.ts`,
  `medias.ts`, `VideoOuverture.tsx`, `ReceptionCommande.tsx`, `Receptions.tsx` and the three test
  files: no issues.
- `./node_modules/.bin/vitest run tests/medias.test.ts tests/video-envoi.test.ts
  tests/video-reelle.test.ts` with `LUMECAV_API` through a throwaway `caddy:2` proxy on
  `127.0.0.1:55921` (the 54321 port reservation described above still stands; proxy removed
  afterwards): 3 files, 35 tests passed. Database back at baseline: 0 receptions, 0 objects
  under `reception/`.
- `0722_video_reelle.sql` is unchanged by these fixes, so it was not re-applied.
- No em dash in any file touched.
