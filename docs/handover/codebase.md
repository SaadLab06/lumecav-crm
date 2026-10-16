# Codebase walkthrough

Folder by folder, then conventions, recipes for the most common changes, and tests. Read
[architecture.md](architecture.md) first for the why. Line counts are from the files on
`main` at the time of writing.

## 1. Top level

| Path | What |
|---|---|
| `package.json` | Scripts (see `AGENTS.md`, "Quick reference"), dependencies: React 18.3, react-router-dom 7.18, TanStack Query 5, Zustand 5, supabase-js 2, `qrcode-generator`, `@fontsource/archivo`; dev: Vite 6.4, Vitest 4.1, TypeScript 5.6, ESLint 9, Tailwind 3.4, Supabase CLI pinned `1.226.4` with a `tar` override |
| `vite.config.ts` | React plugin, alias `@` -> `/src`, dev port 5173 |
| `vitest.config.ts` | Node environment, `fileParallelism: false`, excludes `tests/scenario-*.test.ts` |
| `vitest.scenario.config.ts` | Only `tests/scenario-*.test.ts` (`npm run test:scenario`) |
| `tsconfig.json` | Strict, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, paths `@/*` -> `src/*`, includes `src` and `tests` |
| `eslint.config.js` | Recommended rules plus two project rules: the role-literal ban (decision C2) and `no-restricted-imports` on `src/domain/**` (risk R2). Ignores `dist`, `supabase/.temp`, `src/lib/types.generated.ts`, `docs/reference/**` |
| `tailwind.config.ts`, `postcss.config.js`, `src/index.css` | The mockup's `:root` colour tokens; pale yellow `--btn` means "do this now", light green `--sel` means "done" (`PLAN.md` section 2) |
| `index.html` | Mounts `#root`, loads `src/main.tsx` |
| `.env.example` | Local env template (see [configuration.md](configuration.md)) |
| `.gitattributes` | PDFs, images and xlsx binary; `*.sh` LF; `docs/reference/sources/*.html -text` |
| `.gitignore` | `node_modules/`, `dist/`, `.env`, `.env.local`, `.omc/`, `*.log`, `deploy/stock-j0.sql`. Upstream commits not yet here add `deploy/stock-j0-*.out` (`3f2c18b`) and `deploy/stock-j0-*.sql` (`d372291`) |

## 2. `src/`: the app

### 2.1 Shell

- `src/main.tsx`: loads the Archivo font weights 400, 500, 600, 800 and `index.css`, renders
  `<App/>` in StrictMode.
- `src/App.tsx`: `QueryClientProvider` + `RouterProvider` + `<Toast/>`.
- `src/router.tsx`: builds one route per path from `ECRANS` (`src/components/ecrans.ts`) through
  `import.meta.glob('/src/screens/**/*.tsx')`. A screen module at the path `ECRANS` names, with
  a default export taking `ScreenProps`, is all a route needs; a missing module renders
  `Placeholder`. `/login` is outside the `AuthGate`; `*` renders `Introuvable`.
- `src/components/ecrans.ts`: the table of 21 screens (letter, French name, module path,
  routes). `cheminDe(lettre)` gives the canonical link.

### 2.2 `src/lib/`

| File | Key exports | Notes |
|---|---|---|
| `supabase.ts` | `supabase` | The one client, typed with `Database` from `types.generated.ts`; defaults to `http://127.0.0.1:54321` |
| `session.ts` | `useSession`, `seConnecter`, `seDeconnecter`, `changerDeRole`, `estAdmin`, `COMPTES_DEV` | Session = auth user + `profil` row. The dev "Je suis" switcher signs out and back in (dev build only). One of the two files allowed to name a role |
| `acces.ts` | `useAcces()` -> `peutVoir`, `peutModifier`, `niveau`, `ecranParDefaut`, `entreeParLesColis` | Reads the `acces` table; Admin always `modifier` |
| `queryClient.ts` | `queryClient` | `staleTime` 30 s, no refetch on focus by default, 1 retry |
| `types.generated.ts` | `Database` | **Generated** by `npm run db:types`; never edit |
| `scan.ts` | `choisirCode`, `normaliserCode`, `remapAzerty`, `tamponScan`, `creerDetecteurQr` | Scanner burst detection, AZERTY/US remapping toward known bags or `S-NNNN`, browser QR detection |
| `etiquette.ts` | `dispositionZebra`, `contenuSachet` | Zebra 98 x 150 mm label geometry, a port of `docs/etiquettes/generer.py`; keep both in sync |
| `qr.ts` | `qrChemin` | QR as one SVG path (error correction H) |
| `medias.ts` | `TAILLE_MAX_FICHIER`, `TYPES_STOCKABLES`, `typeStockable`, `choisirFormatVideo`, ... | Upload limits mirror migration `0714` (50 MiB, 9 MIME types) |
| `defilement.ts` | `positionMenu` | Phone menu row scrolling |

### 2.3 `src/adapters/`: the seams to the outside world

Each adapter is an interface plus drivers chosen by an env var at build time
(`src/adapters/index.ts`):

| File | Env var | Drivers | Notes |
|---|---|---|---|
| `notifications.ts` | `VITE_SLACK_DRIVER` | `log` only | Inert since wave 14: Slack leaves through the server-side drain (`0730`) |
| `storage.ts` | `VITE_STORAGE_DRIVER` | `supabase` | Bucket `fichiers`, path `{entity}/{id}/{field}/{filename}` (`cheminFichier`) |
| `wordpress.ts` | `VITE_WP_DRIVER`, `VITE_SHOP_HOSTS` | `noop` (default), `serveur` (calls edge function `woo-produit`) | Read only; never invents a WooCommerce ID |
| `ai.ts` | `VITE_AI_DRIVER` | `fixtures` (canned mockup reads, default), `n8n` (edge functions `lire-document`, `verifier-fiche`) | 10 MB client cap for reads; 5xx answers throw "Service de lecture indisponible (...)" |

### 2.4 `src/domain/`: pure business logic (no imports allowed)

| File | Lines | Key exports | What |
|---|---|---|---|
| `parcours.ts` | 1603 | `suivi`, `suiviReception`, `dispoDe`, `prerequisU`, `indexU`, `attenteDe`, `estExterne`, `correctionPour`, `redige`, `suiteEtapes` | Port of the mockup's step derivation, yellow-step rule, landing step, redaction, corrections, "who is next". Imported by the `parcours` edge function |
| `verdict.ts` | 363 | `verdict`, `etapeH`, `echEvalAttendue`, `raisonsNonCloture`, `peutCloturer`, `repartitionSachets` | Quality-control verdict (zero tolerance on quantity, checklist, bag differences), closure reasons |
| `prix.ts` | 307 | `transitionsFiche`, `prixParGramme`, `peutMettreEnLigne`, `joursDepuisStatut`, `dernierPrixConnu` | Product sheet state machine and price helpers (no price formula: LU-17) |
| `stock.ts` | 90 | `formeProduit`, `repartitionProposee`, `compositionActive` | Only what the database does not compute; stock figures come from `v_stock` |
| `delais.ts` | 81 | `joursEntre`, `relanceDue`, `ageColisAttendu`, `transporteurReconnu` | Reminder cadence, held equal to SQL `app.relance_due()` by `tests/relances.test.ts` |
| `messages.ts` | 85 | `messageExpedie`, `messageLitigeTranche`, `messageErreur`, ... | Toast texts that promise server effects, tied to the RPCs by `tests/messages.test.ts` |
| `planBox.ts` | 100 | `feuillePlanBox` | Arranges a `plan_box` row for the A4 box sheet |
| `verifIa.ts` | 65 | `etatVerif`, `texteVerif` | The only place deciding green/orange for page checks 85 and 92 |
| `constants.ts` | 411 | `ROLES`, `STATUTS`, `STATUTS_FICHE`, `CHECKLIST`, `GRAMMAGE`, `MAX_LOCAL`, `VARIATIONS`, `TYPES_MVT`, `TRANSPORTEURS`, `ECRANS_ACCES`, `ECRANS_NAV`, `DATE_DEMO`, `FICHIERS` | French strings verbatim from the mockup; `COEF_PRIX` deliberately absent (C3) |

### 2.5 `src/hooks/`: data access, one file per area

Every query is a TanStack Query hook; every mutation calls exactly one RPC through a small
`rpc()` helper that turns a "MFA requise" error into the TOTP step-up panel
(`declencherStepUp`), then invalidates the affected keys and the Parcours.

| File | Lines | Covers |
|---|---|---|
| `commandes.ts` | 630 | Screens A to D: `useCommandes`, `useFicheCommande`, `useCreerCommande`, `useVerifier`, `usePayer`, `useExpedier`, `useAnnulerCommande`, the line draft hooks, corrections |
| `reception.ts` | 776 | Screens E to J and O: receptions, linking, presence, analysis, QC (`useHPesee`, `useHChecklist`, `useHValiderControle`), disputes (`useITrancher`), labels (`useJImprimer`), names |
| `produits.ts` | 488 | Screen K: name, sheet written, link and WooCommerce ID, photos, prices, online, page checks, corrections |
| `stock.ts` | 1021 | Screens L, M, N, P: `useStock` (reads `v_stock`), `useReachat`, `useMouvements`, scans (`useScanLocal`, `useScanVide`, `useRepondreOui`), SAV, returns, box plan, bundles, `useJ0Ecrit` |
| `transverse.ts` | 665 | Screens Q to U: `useParcours` (edge function for redacted roles), `useTaches` (polls every 30 s), `useJournal`, `useMatriceComplete`, `useRetour`, `useRetourEtat`, `useCorriger` |
| `lecture.ts` | 124 | Real invoice and label reads (`lireEtEnregistrerFacture`, `lireEtEnregistrerEtiquette`) |
| `video.ts` | 58 | Step 33 opening video upload then `f_video_fichier` |
| `comptes.ts` | 290 | Own password change, Admin account actions through the `comptes` function |
| `mfa.ts` | 374 | TOTP enrolment, step-up, imposed panels (`verifierObligations`) |
| `horloge.ts` | 78 | `useAujourdhui` (the database's date), `useHorlogeReelle`, `useSimulationsOuvertes` |
| `slack.ts` | 128 | Slack drain status line on the Journal |
| `veille.ts` | 85 | Server alerts band for Admin |

### 2.6 `src/components/`

Primitives ported from the mockup's CSS classes: `Btn` (with the "why is it grey" line on
phones), `Block`, `Pill`, `Dot`, `Who` (role chip), `Table`, `Row`, `Field`, `FileField`,
`Kanban`, `Empty`, `Hdr`, `Toast` + `toastStore.ts`, `Placeholder`, `EcranNonVisible`.
`index.ts` re-exports them (and `ECRANS`, `ScreenProps`); `types.ts` holds `ScreenProps` (`{ embedded?: boolean }`, the
contract every screen module honours); `alertes.css`, `medias.css`, `scan.css` and
`impression.css` are the component stylesheets.

Shared panels and behaviour:

| File | What |
|---|---|
| `Layout.tsx` | `AuthGate` (redirect to `/login`), `Layout` (top bar, alert band, nav, outlet), `EcranParDefaut` |
| `TopBar.tsx` | Title, role, date, "Retour" undo with its refusal reason, "Mot de passe", "Double authentification", "Se déconnecter", dev "Je suis" switcher |
| `Nav.tsx` | Menu from `ECRANS_NAV` filtered by `peutVoir`; U hidden for whoever sees A |
| `Login.tsx` | Sign-in form; "Mot de passe oublié ? Demandez à l'Admin de le réinitialiser." |
| `MfaPortail.tsx`, `MotDePasse.tsx` | MFA overlay (enrol, code, change phone) and password change; `VITE_MFA_DEV_OFF` dev opt-out |
| `AlertesServeur.tsx` | Watchdog band, only for S modifiers at aal2 |
| `SuiteEtapes.tsx` | "Votre partie est terminée" / "Rien à faire pour vous pour l'instant" block |
| `EnAttenteDeLukasz.tsx` | Orange panels for LU-06, LU-13, LU-17, LU-18, LU-19, LU-20 |
| `AttenteDe.tsx`, `attente.ts` | "En attente de CBDOO" bar label |
| `Camera.tsx`, `ChoixMedia.tsx` | Live photo and video capture with review before upload |
| `ChampScan.tsx` | Scanner and camera scan field (screen M) |
| `Impression.tsx`, `EtiquetteZebra.tsx`, `impression.css` | `window.print()` of Zebra labels and the A4 box plan |
| `SimBtn.tsx` | Simulation buttons; render nothing on the real clock |

### 2.7 `src/screens/`

| Folder | Files (letter) | Spec steps |
|---|---|---|
| `commandes/` | `Commandes.tsx` (A kanban), `NouvelleCommande.tsx` (B), `FicheCommande.tsx` (C, 1396 lines: verification, payment, shipping, invoice, credit notes, closure), `Fournisseurs.tsx` (D), `TableLignesEdit.tsx`, `regles.ts` (pure predicates: batch suffix, net amount, lateness) | 1 to 25 |
| `reception/` | `CommandesAttendues.tsx` (E), `Receptions.tsx` (F), `ReceptionCommande.tsx` (G), `ControleQualite.tsx` (H), `Litiges.tsx` (I), `Etiquettes.tsx` (J), `NomsProposes.tsx` (O), `EvaluationEchantillons.tsx` (step 79), `VideoOuverture.tsx` (step 33), `BoutonNouvelleReception.tsx`, `regles.ts` | 26 to 80 |
| `produits/` | `FichesProduit.tsx` (K) | 81 to 93 |
| `stock/` | `Stock.tsx` (L, 1536 lines: stock table, product page, batches, Réachat, Plan du box tab), `Scan.tsx` (M), `Mouvements.tsx` (N), `BoxProduits.tsx` (P), `FeuillePlanBox.tsx`, `format.ts`. Wave 15 (`355d542`, not here) adds `RetoursBox.tsx` (Stock tab "Retours du box", Scan block "Derniers retours") | 94 to 116 |
| `transverse/` | `MonPoste.tsx` (Q), `Journal.tsx` (R), `Acces.tsx` (S, matrix and Comptes block), `Suivi.tsx` (T), `Parcours.tsx` (U), `EcranEtape.tsx` (what each Parcours step embeds), `Embarque.tsx` (renders C/G/H/J/K inside U with their route params), `EnteteNouvelleCommande.tsx` | cross-cutting |

Screens accept `{ embedded?: boolean }`: inside the Parcours (U) they drop their own header.

## 3. `supabase/`

### 3.1 Migrations (`supabase/migrations/`, 59 files)

| Range | Content |
|---|---|
| `0001` to `0010` | Enums and `app` schema, identity and access helpers, orders, reception, product sheets, stock, cross-cutting tables, indexes, RLS on every table, business clock |
| `0200` | RPCs for orders and suppliers (A to D, steps 1 to 25), counters `_compteur`, `app.next_cmd_id`, `app.next_batch` |
| `0300` | RPCs for reception and quality control (E to J, O, steps 26 to 80) |
| `0401` | RPCs for product sheets (K, steps 81 to 93) |
| `0501` | RPCs for stock (L, M, N, P, steps 94 to 116), jobs |
| `0601` | `retour`, `retour_etat`, task closer, Accès writer |
| `0701` to `0711` | Waves 5 to 8 fixes: complete inverses, action log coverage, redacting views (`0705`), storage bucket and redaction (`0709`, `0710`) |
| `0712` to `0718` | Security audit phase 2: RPC-only writes, redaction of who/when/files, storage limits, aal2, least privilege, FK indexes |
| `0719` to `0724` | OCR, real clock, hardened OCR, real video, access closed by default, simulations closed in production |
| `0725` to `0729` | Stock pipeline v10: ledger, views, functions, J0 (`app.j0_stock`), locks |
| `0730` to `0743` | Wave 14: Slack drain, retention, reminders, closure, comparisons, draft lock, WooCommerce, page checks, bag numbering, box plan, accounts and 2FA, watchdog, dates hidden, integration |
| `0744` | Mandatory 2FA at sign-in becomes a switch, off |
| (`0745`, upstream only) | `0745_retours_box.sql`, wave 15, in commit `355d542`, not in this copy and not deployed when recorded. The next free number is therefore `0746` |

Each file's header comment states its purpose and the report it implements. RPC naming: the
prefix is the screen letter (`b1_creer`, `c_payer`, `f_photo_etiquette`, `h_valider_controle`,
`i_trancher`, `j_imprimer`, `k_nom_valide`, `l_plan_box`, `m_scan_local`, `n_sav`, `o_choisir`,
`p_creer_box`, `q_tache_fait`, `s_acces`), `*_corriger*` for corrections, `*_impl` for the
inner function a wrapper delegates to. Internal helpers live in schema `app`: `app.jl`
(Journal row), `app.tracer` (action log with inverse), `app.notifier` (outbox row),
`app.fermer_taches`, `app.peut_voir`/`app.peut_modifier`/`app.role`, `app.exiger_aal2`,
`app.ecrire_mouvement`, `app.aujourd_hui`.

### 3.2 Edge functions (`supabase/functions/`)

| Function | Files | Called by | Env vars |
|---|---|---|---|
| `parcours` | `index.ts` (imports `../../../src/domain/parcours.ts`) | `useParcours`, `useParcoursListe` (every role; unreachable function: local derivation except for the restricted roles) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ALLOWED_ORIGINS`, `SITE_URL` |
| `lire-document` | `index.ts` | `N8nAiDriver` (steps 3, 4, 21, 29) | plus `N8N_LECTURE_URL`, `N8N_LECTURE_SECRET` |
| `comptes` | `index.ts`, `logique.ts` | `useActionCompte` (Accès, Comptes) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ALLOWED_ORIGINS`, `SITE_URL` |
| `woo-produit` | `index.ts`, `logique.ts` | `ServeurWordPressDriver` (step 84) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `N8N_WOO_URL`, `N8N_LECTURE_SECRET`, `SHOP_HOSTS`, `ALLOWED_ORIGINS`, `SITE_URL` |
| `verifier-fiche` | `index.ts`, `logique.ts` | page checks 85 and 92 | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `N8N_VERIF_URL`, `N8N_LECTURE_SECRET`, `SHOP_HOSTS`, `ALLOWED_ORIGINS`, `SITE_URL` |

(`lire-document` reads `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `ALLOWED_ORIGINS`, `SITE_URL`,
`N8N_LECTURE_URL`, `N8N_LECTURE_SECRET`; full table in [configuration.md](configuration.md)
section 3.)

`logique.ts` holds every decision and is run as-is by Vitest; `index.ts` only wires clients.
Every function imports supabase-js from `https://esm.sh/@supabase/supabase-js@2.45.4`; `parcours` also imports `src/domain/parcours.ts` by relative path, which `remote-install.sh` rewrites to a copied `_domain/` folder on the VPS.

### 3.3 Other

- `supabase/seed.sql`: six accounts, the mockup's demo data (CMD-2026-009 to 013, stock,
  bundles), all relative to `DATE_DEMO` 2026-09-13. Loaded by `db reset`, and once on the
  VPS at first install (then purged by go-live).
- `supabase/config.toml`: local CLI config (ports, `enable_signup = false`, 12-character
  passwords, TOTP on, `[analytics] enabled = false`, `major_version = 15`).
- `supabase/tests/`: 15 pgTAP files (section 6).

## 4. `deploy/`

| File | Runs on | What |
|---|---|---|
| `deploy.sh` | Laptop (Git Bash) | The deploy (see [deploy.md](deploy.md)) |
| `remote-install.sh` | VPS (called by `deploy.sh`) | Installs Docker, Supabase compose, secrets on first run; migrations; edge functions; override file; crons; Caddy |
| `Caddyfile` | VPS | Site, headers, CSP, API reverse proxy |
| `ACCESS.md`, `README.md` | | Links, tunnel, password locations, logs; deploy and security runbook |
| `inventory.sh` | VPS | Read-only inventory of the box |
| `mise-en-service.sh` + `.sql` | VPS | One-off go-live (done 2026-09-25; refuses a second run) |
| `nettoyage-test.sh` + `.sql` | VPS | Removes named test data with inventory, fingerprint and backups |
| `n8n-install.sh`, `n8n/docker-compose.yml`, `n8n/backup.sh`, `n8n/importer-workflow.sh`, `n8n/workflows/*.json` | VPS | n8n install, nightly backup, workflow import with rollback, the five workflows |
| `slack-install.sh`, `woo-install.sh` | VPS | Wire the Slack drain and the WooCommerce workflows (both leave everything off) |
| `backup/lumecav-backup.sh`, `backup/lumecav-exercice.sh`, `backup/restore.md` | VPS | Nightly backup, weekly restore drill, restore runbook |
| `backup/setup-laptop.ps1`, `backup/pull-backups.ps1` | Windows PC | GPG keypair and pull task; the pull itself and the monthly `-Verifier` |
| `veille/lumecav-veille.sh`, `veille/veille.env.example` | VPS | Watchdog and its settings |
| `stock-j0.py`, `stock-j0.md` | Laptop then VPS | J0 import generator and runbook. J0 ran on 2026-10-16 with the v3 version, which is in the seven commits not yet in this copy ([README.md](README.md)); the copy here reads the older v2-3 workbook. Kept as a record: a second J0 is refused. From `d372291` it also has `--ramenes-local` (the 47 local bags file, see [operations.md](operations.md) 6.5). Options of the v3 tool: `--date`, `--dry-run`, `--output`, `--expect-bags`, `--expect-grams`, `--sans`, `--premier`, `--taux`, `--crm-floor`, `--ramenes-local`, `--selftest` |
| `rehearsal-0745.sql` (upstream only) | Laptop, streamed to the VPS | Wave 15's live dry run of migration `0745`, rolled back (commit `355d542`) |

## 5. `docs/`

| Path | What |
|---|---|
| `phases/*.md`, `template.html`, `build.py`, `verify.py`, `brief.html` | English brief of the spec; `brief.html` is generated |
| `dictionary.md`, `changelog.md` | Numbered fields; what changed between spec versions and label lists |
| `reference/` | Verbatim mockup extracts (`mockup-v31-actions.js`, `-helpers.js`, `-renders.js`, `-shell.html`, `mockup-v31.css`; `README.md` maps them to source lines) and `sources/` (the owner's documents with MD5s in `sources/README.md`, never edited: specs, mockups, `etiquettes_liste_v2-3.xlsx`, `B2-stock-etiquettes-v3.xlsx`) |
| `gaps.md`, `integrations.md` | Ranked gap list with wave 14 status; Drive/WordPress/Slack research |
| `review-*.md`, `verification-*.md`, `fix-*.md`, `wave10/` to `wave14/` | Per-wave reports: what was built, VPS steps, questions for Lukasz, known limits. `wave14/` also has `scout.json` and `build-results.json` (machine-readable scout plan and gate results). `wave15/lukasz-retours.md` arrives with `355d542` |
| `etiquettes/` | Label generator `generer.py` (options in its `README.md`: `--zebra`, `--un`, `--zebra-tous`, `--premiers N`, `--depuis S-NNNN`; `d372291` adds `--ramenes` for the 47 local bags), test PDFs. Branch `handover/uncommitted-2026-10-16` adds the two full Zebra PDFs S-0001 to S-0100 and S-0101 to S-0889 |
| `guides/premiere-reception/` | Team guide (`Guide-premiere-reception.docx`, 16 steps, lume33.cloud), the older `First reception guide.docx` (still shows the retired sslip.io address), the generator `build_guide.py`, its `README.md` and 26 screenshots in `captures/` |
| `test-e2e/` | End-to-end test guide steps 1 to 116 (`GUIDE.md`, `guide.html` built by `build.py` from `00-intro.md` and `parts/`), and `make_fichiers.py`, which generates the synthetic test documents in `fichiers/` (invented supplier "GreenValley") |
| `test-files/` | Synthetic quote, invoice and label images for OCR tests |
| `walkthrough-steps-1-70.md`, `scenario-1-70-report.md`, `ocr-connexion-report.md`, `review-ocr.md` | Walkthrough and OCR reports |

## 6. Tests

### Vitest (`tests/`, 46 files)

Run with `npm test` (serial). Two kinds:

- **Pure** (no stack needed): `parcours`, `verdict`, `prix`, `delais`, `commandes`,
  `suite-etapes`, `messages` (partly), `etiquette`, `qr`, `scan-code`, `medias`, `defilement`,
  `plan-box`, `telephone` (reads CSS and screens as text), `simbtn`, `verif-etat`,
  `wordpress`, `ai-lecture`, `ai-verif`, `video-envoi`, `mon-poste-rafraichi`,
  `premiere-reception`, and `n8n-slack-workflow` / `n8n-ventes-export` (read the workflow
  JSON as data).
- **Against the local stack** (`127.0.0.1:54321` unless `LUMECAV_API` is set): `rls`,
  `inverses`, `storage`, `stock`, `horloge`, `lecture-ocr`, `relances`, `retention`,
  `cloture-retour`, `comparaisons-scan`, `pas-recu`, `ref-a-proposer`, `scan-annuler`,
  `simulations-fermees`, `slack-envoi`, `ventes-woo`, `veille`, `video-reelle`, `comptes`,
  `sauvegardes`, `n8n-lecture`.
- Opt-in switches: `LUMECAV_FUNCTIONS` (URL of a served edge runtime; see
  `docs/wave14/comptes.md`, "Serving the function locally"), `LUMECAV_TEST_HORLOGE_COMMIT`,
  `LUMECAV_TEST_N8N`, `LUMECAV_TEST_N8N_JSON`, `LUMECAV_TEST_EXERCICE` (`HANDOVER.md`
  section 8). Some tests skip without pg_cron.
- `tests/scenario-1-70.test.ts`: spec steps 1 to 70 end to end, `npm run test:scenario`, on a
  freshly reset database; reset again after (it leaves an order behind).
- `tests/comptes.test.ts` removes and restores Admin's and Jay's TOTP factors while it runs; a
  browser signed in as Admin is signed out by it (`HANDOFF.md` gotcha 7).

### pgTAP (`supabase/tests/`, 15 files)

`01_ecritures_directes` (no direct writes, 6 roles x 21 tables), `02_anon`,
`03_vues_lisibles` (every date/time column classified), `04_mfa_aal2`, `05_catalogue` (which
functions `authenticated` may execute), `06_stock_v10`, `07_slack`, `08_ventes_woo`,
`09_etiquettes`, `10_plan_box`, `11_comptes_2fa`, `12_veille`, `13_brouillon_verrou`,
`14_verif_ia`, `15_relances`. Run: `./node_modules/supabase/bin/supabase.exe test db`.
Wave 15 (`355d542`, not in this copy) adds `16_retours_box_test.sql` and the Vitest file
`tests/retours-box.test.ts`; its report says the pgTAP file has not yet run on a real stack.

Last recorded gates (from commit messages and `HANDOFF.md`, not re-run for this handover):
pgTAP 1703 pass, Vitest 1179 passed, scenario 54, tsc, ESLint and build clean, `npm audit` 0
(`HANDOVER.md` section 2).

A rule learnt the hard way (`HANDOFF.md`, wave 7): a new guard counts only once it has been
seen failing. Wave 5 shipped a blocker behind 268 green tests because a test recorded the
wrong behaviour as the expectation.

## 7. Conventions

- Identifiers, UI strings and status values are French and verbatim from the spec; comments
  and docs English. Never the em dash character.
- Business dates come from `useAujourdhui()` / `app.aujourd_hui()`, never `new Date()`.
- Reading `commande`, `ligne` or `avoir` from the client goes through `commande_lisible`,
  `ligne_lisible`, `avoir_lisible`, with `.returns<T>()` naming the table's row type (a view
  column is always nullable to the type generator; these annotations are load-bearing,
  `HANDOFF.md` wave 7).
- A button's enabled state and the server guard use the same pure function where possible
  (`correctionPour`, `verdict`, `transitionsFiche`).
- Tasks: `insert ... on conflict do nothing` against the unique open-task index; never delete
  a task, close it with `retiree_le` and `raison`.
- Migrations: forward-only, numbered, idempotent where they redefine functions (`create or
  replace`), one transaction per file on the VPS.

## 8. Recipes for common changes

### Add or change a business action (button)

1. SQL: a new migration `07NN_<name>.sql` (`0746` or higher: see section 3.1) with `create or replace function public.<letter>_<action>(...)`
   `security definer set search_path = public, pg_catalog`. Inside: check
   `app.peut_modifier('<screen>')` (never a role name), `select ... for update` the row, check
   the source status, write, `version = version + 1`, `app.jl(...)` with the spec step number
   in `col`, `app.notifier(...)` if the spec sends a message, tasks, then `app.tracer(...)`
   with the inverse patch. Model: `public.c_payer` in `0200_rpc_commandes.sql`.
2. Grants: `revoke ... from public, anon` and `grant execute ... to authenticated`; update
   `supabase/tests/05_catalogue_test.sql`, which lists what `authenticated` may execute.
3. `npm run db:reset`, then `npm run db:types`.
4. Hook in `src/hooks/<area>.ts`: `useMutation` calling `rpc('<name>', {...})`, then invalidate
   the area keys and `invaliderParcours(queryClient)`.
5. Button in the screen with `Btn`; disabled state from the same predicate as the guard.
6. Tests: Vitest for the pure predicate, pgTAP or an HTTP test for the RPC; see it fail first.

### Add a screen

Add the module under `src/screens/<area>/<Name>.tsx` with a default export taking
`ScreenProps`, register it in `ECRANS` (`src/components/ecrans.ts`), add it to `ECRANS_ACCES` /
`ECRANS_NAV` in `src/domain/constants.ts` if it belongs in the menu, and insert its `acces`
rows for the six roles in a migration (access is closed by default since `0723`).

### Change who can see or do what

At runtime: Admin edits the matrix on screen S "Accès" (no deploy). As a default for fresh
installs: a migration updating `public.acces`. Never add a role check in code.

### Add a column that restricted roles must not see

Add it to the base table in a migration, then redefine `commande_lisible` / `ligne_lisible` /
`avoir_lisible` (same columns, same order, same types) with a `case when app.peut_voir('A')`
mask, and classify it in `supabase/tests/03_vues_lisibles_test.sql`. Pattern: `0742`.

### Add a carrier (or another constrained value)

Carriers live in three places that must agree: the check constraint on
`reception.transporteur` (last widened in `0732`), `TRANSPORTEURS` in
`src/domain/constants.ts`, and the label schema in
`deploy/n8n/workflows/lecture-document.json`. `deploy/n8n/importer-workflow.sh` refuses to
import a workflow whose carriers the database check would reject. Order: migration and
constants, deploy, then import the workflow (see [deploy.md](deploy.md) section 4).

### Change the bag label layout

Change `docs/etiquettes/generer.py` (the J0 labels) and `src/lib/etiquette.ts` (CRM labels)
together, run `tests/etiquette.test.ts` and `python docs/etiquettes/generer.py --zebra "<PRODUCT>" --un`
for a test print. Commit `5fe56d3` is a worked example.

### Change an n8n workflow

Edit `deploy/n8n/workflows/<name>.json` (keep the workflow id and credential ids), run the
JSON tests (`tests/n8n-*.test.ts`), deploy (ships the file to `/opt/lumecav/release`), then on
the VPS `bash /opt/lumecav/release/deploy/n8n/importer-workflow.sh <name>.json` (backs up the
live one, imports, publishes, smoke-tests, rolls back on failure). For the WooCommerce trio
`woo-install.sh --reimporter` replaces them with the repo version.

Two traps: the owner settings (`REGLAGES` in the `Réglages` node of `ventes-export.json`, in
the `Entrée` node of `verification-fiche.json`) are edited live in the n8n editor and are
**not** in git, so an import puts the repo defaults back (copy the live values first); and
`importer-workflow.sh` publishes what it imports, so importing `verification-fiche.json`
switches that workflow on. `slack-envoi.json` and `ventes-export.json` reference the gateway as `http://kong:8000`;
`woo-install.sh` and `slack-install.sh` rewrite it to the real gateway container
(`supabase-envoy:8000`) when they import (`deploy/README.md`, "n8n").

### Add an edge function

Create `supabase/functions/<name>/index.ts` (and `logique.ts` for testable logic). Import only
from the same folder and `https://esm.sh/...`. `remote-install.sh` installs every folder on the
next deploy; any env var it needs must be added to the `functions:` block of the
`docker-compose.override.yml` heredoc in `deploy/remote-install.sh`.

### A new version of Lukasz's spec arrives

Copy it into `docs/reference/sources/` next to the old one (never overwrite), add its MD5 to
`docs/reference/sources/README.md`, record the differences in `docs/changelog.md`, then diff the
behaviour against the build (`CLAUDE.md`, "Reading the spec"; use `sed -n` ranges, the files
have very long lines).

### Regenerate generated files

`npm run db:types` (types), `python docs/build.py && python docs/verify.py` (brief),
`python docs/guides/premiere-reception/build_guide.py` (team guide).
