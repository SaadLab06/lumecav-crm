# CRM LUMECAV mockup v31: developer map

Source: `C:\Users\LENOVO\Downloads\crm-lumecav-maquette-31.html` (2733 lines). All line numbers below are v31 line numbers, verified directly against this file (not carried over from v25).

## 1. What this file actually is

A single self-contained HTML file (no build step, no framework, inline CSS, one `<script>` block covering roughly lines 228-2732). All application state lives in one mutable global object `S`, first built by `seed()` and re-hydrated on load; every screen is a pure string-templating function (`renderA()`... `renderU()`) picked from a dispatch map in `render()` (line 1594) and re-rendered wholesale into `#screen` on every click (`data-act`) or field change (`data-change`), via two delegated listeners installed in `boot()` (lines 2726-2727). Persistence is real but narrow: `save()`/`load()` (lines 587-590) serialize the whole `S` object to `localStorage` under a versioned key, so a page refresh in the same browser survives, but nothing is shared across users, tabs, or devices, and there is no server. Logic that is genuinely real and portable: the order/reception/quality-control/product-sheet/stock state machines, the runtime-editable permission matrix (`S.acces`), the verdict/rupture/pricing math, and now the undo (`RETOUR`), per-step correction (`correctionU`), task (`pushTache`/`retirerTaches`) and sample-evaluation (`renderEchEval` family) systems added in this version. Everything else (`FICHIERS` demo catalogue, canned `CMD-2026-0xx` seed orders, fake Slack delivery) is throwaway demo data with no real I/O behind it: `slack()` (line 349) only pushes an object into `S.slack` and optionally into `S.taches`: no message is ever sent anywhere, and no screen reads `S.slack` back.

## 2. Screen map

21 screens, keyed by a single letter via `pasVisible('X ·...')` guards. "In main nav" = listed in `ECRANS_ACCES` (line 298) and shown only if `peutVoir(k)`. Roles come from `accesDefaut()` (lines 300-324), read at runtime through `S.acces` (editable live on screen S).

| Letter | Name (FR) | English gloss | In nav? | What the user does | Roles who can see it |
|---|---|---|---|---|---|
| A | Commandes | Orders (kanban) | Yes | Kanban of orders by `STATUTS`; open a card, start a new order, toggle archived | Lukasz, Karol modifier; Admin modifier |
| B | Nouvelle commande | New order (3-step wizard) | No | Upload devis/facture, choose/validate fournisseur, validate lines | Lukasz modifier; Admin modifier |
| C | Fiche commande | Order detail sheet | No | Full order record: lines, verification, payment, shipping, invoice/avoirs | Lukasz, Karol modifier; LUMECAV voir; Admin modifier |
| D | Fournisseurs | Suppliers | Yes | List/create/edit supplier cards | Lukasz modifier; Karol voir; Admin modifier |
| E | Commandes attendues | Expected orders / reception inbox | No | List orders awaiting a colis; "Relier" a reception to an order | Lukasz, Karol, LUMECAV modifier; Admin modifier |
| F | Réceptions | Receptions | No | List receptions "à relier"; per-reception photo/colis-abîmé/relier/échantillons | Lukasz, Karol, LUMECAV modifier; Admin modifier |
| G | Réception de commande | Order reception detail | No | Opening video, échantillons, per-line présent/absent, analyse, "Contrôler" | Lukasz, Karol, LUMECAV modifier; Admin modifier |
| H | Contrôle qualité | Quality control | No | Pesée, checklist, sachet diff, photo, (new products) caractéristiques + nom, verdict | Lukasz, Karol, LUMECAV modifier; Admin modifier |
| O | Noms proposés | Proposed names registry | No | List/add candidate names; choose a name for a line | Lukasz, Gauthier, LUMECAV modifier; Admin modifier |
| I | Litiges | Disputes | No | Lukasz decides Prêt à produire / Problème fournisseur / Retour fournisseur | Lukasz modifier; Admin modifier only |
| J | Étiquettes | Labels | No | Print labels, create `S.sachets`, reprint damaged/no-ref labels | Lukasz, Karol, LUMECAV modifier; Admin modifier |
| K | Fiches produit | Product sheets (kanban) | Yes | Kanban over `STATUTS_FICHE`; name, WordPress link, photos, price, publish, close | Lukasz, Karol, Gauthier modifier; Admin modifier (not LUMECAV) |
| L | Stock | Stock | Yes | Stock totals/rupture, ventes, small bud, à ramener/à recommander, plan du box, box produit | Lukasz, Karol, LUMECAV modifier; Admin modifier |
| M | Scan | QR scan | Yes | "Au local" (box→local) and "Sachet vide" (fin-de-sachet flow) | LUMECAV modifier; Admin modifier only |
| N | Mouvements | Stock movements ledger | Yes | Filterable ledger; manual "Ajouter un mouvement"; Jay/Admin get "CRM SAV" panel | Lukasz, Karol modifier; Jay voir; Admin modifier |
| P | Box produit | Bundle/box products | No | List/create Box produit, edit composition | Lukasz, Karol modifier; LUMECAV voir; Admin modifier |
| Q | Mon poste | My desk / task inbox | Yes | Personal open-task list; "Fait"; Lukasz/Admin can view any person's tab | Lukasz, Karol, LUMECAV, Gauthier, Jay modifier; Admin modifier |
| R | Journal | Audit log | Yes | Filterable global change log, read-only | Lukasz voir; Admin voir |
| S | Accès | Access matrix editor | Yes | Grid screen×role → rien/voir/modifier; edits `S.acces` at runtime | Lukasz voir; Admin modifier only (Admin's own row locked) |
| T | Suivi | Order timeline (read-only) | No | Step-by-step read-only timeline, links into underlying screens | Lukasz voir; Admin voir |
| U | Parcours | Guided step-by-step wizard, new undo/correction/wait-bar home | Replaces A/E in nav for roles without kanban access | One-step-at-a-time wizard, renders the underlying screen inline; hosts "Corriger cette étape" and the new "En attente de CBDOO" restricted bars | Lukasz, Karol, LUMECAV, Gauthier modifier; Admin modifier (not Jay) |

## 3. Data model

Only entities relevant to the v31 additions are detailed with full fields; others are summarized.

### `taches` (task inbox items)
Fields: `id`, `pour` (role), `titre`, `type`, `cmdId`, `ligneId`, `ref`, `lien` ({screen,arg}), `date`, `heure`, `ouverte`, `retireeLe`, `raison`. Created only via `pushTache()` (line 348, called from `slack()` when `o.pour` is set, or pushed directly by mutators such as `A.hProposerNom`, `A.fPhotosEch`, `A.gEchPhoto`, `A.iCorriger`, `A.kCorrigerPrixValides`). Closed only via `retirerTaches()` (line 906) or `fermerTaches`/`fermerTachesLigne`/`fermerTachesRef` (older, type-specific closers). Read/actioned in Q; `qOuvrir` routes a task's `lien` back into the right screen.

### `journal` (audit trail, append-only)
Fields via `jl()` (line 346): `id`, `qui`, `quand`, `heure`, `objet`, `quoi`, `ancienne`, `nouvelle`, `col` (spec step number). `RETOUR`'s undo detection reads `S.journal.length` deltas and `qui` values directly (§6). Read in R; rebuilt into timelines by `etapesU()`/`suivi()` (U/T).

### `receptions` (parcels)
New v31 fields on top of the v25 set: `echColis` ({oui, nombre, photo}) written in G (`A.gEch`/`A.gEchNombre`/`A.gEchPhoto`, lines ~1200-1210); `echNombre`, `photosEchantillons`, `echantillons` written in F (`A.fEchNombre`/`A.fPhotosEch`, lines 1068-1074); `echEval` (array of per-sample rows, see §7), `echEvalLe`, `echEvalPar` written by `_echEvaluer()` (line 453). Read by `echEvalAttendue()`/`echNombre()`/`echEvalRows()` (lines 448-450) and by `verifierCloture()` (line 476-479), which now blocks order closure until sample evaluation is done.

### `S.ui.echEval` (transient, per-reception draft rows)
`S.ui.echEval[receptionId] = [{}...]`, one row object per expected sample, built lazily by `echEvalRows()` (line 450) and cleared once `_echEvaluer()` commits (`delete S.ui.echEval[r.id]`, line 454). Not persisted as a real entity: it is scratch UI state, distinct from the committed `r.echEval`.

### `RETOUR` (undo stack, module-level array, not part of `S`)
Each entry: `{json (full JSON.stringify(S) snapshot before the click), role, name (action name), slackN, sachetsN, reimprN, journalN, externe}`. Capped at 30 entries (`if(RETOUR.length>30)RETOUR.shift()`, line 1535). Lives outside `S`, so it is lost on page reload: undo history does not survive a refresh even though `S` itself does via `localStorage`.

### Other entities (unchanged from prior versions, summarized)
`commandes` (STATUTS below), `lignes` (order lines / batches, carries `ficheProduit`), `ficheProduit` (STATUTS_FICHE below, nested in a ligne), `fournisseurs`, `avoirs`, `noms`, `sachets`, `mouvements` (append-only stock ledger via `mvt()`), `ventes`, `boxProduits`, `acces` (permission matrix).

## 4. State machines

### Order status: `STATUTS` (line 242)
`['Devis reçu','Vérifié','Payé','Expédié','Réception en cours','Clôturée']`, plus out-of-band `'Annulée'`.

| From → To | Trigger | New in v31 |
|---|---|---|
| (created) → Devis reçu | B1 "Créer" (`A.b1Creer`, line 718) |, |
| Devis reçu → Vérifié | C1 "Passer en Vérifié" (`A.cVerifie`, line 814) | reverse: `A.cCorrigerVerif` (line 924) |
| Vérifié → Payé | C2 "Marquer comme payé" (`A.cPayer`, line 863) | reverse: `A.cCorrigerPaiement` (line 907), blocked once a reception exists |
| Payé → Expédié | C3 "Marquer comme expédié" (`A.cExpedier`) | reverse: `A.cCorrigerExpedition` (line 908), blocked once a reception exists |
| Expédié → Réception en cours | E/F "Relier" (`A.relier`, line 1049) | reverse: `A.relierCorriger` (line 909), only while `!r.echColis` and no line has been touched |
| Réception en cours → Clôturée | automatic, `verifierCloture()` (line 475) | **now also blocked** while any linked reception has `echEvalAttendue(r)===true` and `!r.echEvalLe` (line 478): sample evaluation (step 79) is a hard gate on closing the order |

Devis reçu → Vérifié → Devis reçu, Payé → Vérifié, Expédié → Payé, Réception en cours → (line-level undo only, no single button reverts the whole order out of "Réception en cours") are all reachable exclusively through the new "Corriger cette étape" buttons, gated per `correctionU()` (§6). No new unreachable/dead states were introduced in v31.

### Product-sheet status: `STATUTS_FICHE` (line 276)
`['Caractéristiques remplies','Nom validé','Fiche rédigée','Photos OK','En ligne','Terminé']`. Transitions and their new-in-v31 reverse actions:

| From → To | Forward trigger | Reverse action (v31) |
|---|---|---|
| Caractéristiques remplies → Nom validé | K "Nom validé" (`A.kNomValide`, line 1277, col 75) | `A.kCorrigerNom` (line 915, col 74) |
| Nom validé → Fiche rédigée | K "Fiche rédigée" (`A.kFicheRedigee`, line 1295, col 84) | `A.kCorrigerFiche` (line 922, col 84) |
| Fiche rédigée → Photos OK | K "Photos OK" (`A.kPhotosOK`, line 1311, col 86) | `A.kCorrigerPhotos` (line 923, col 86), only while `prixEtat==='à proposer'` |
| Photos OK → En ligne | K "En ligne" (`A.kEnLigne`, line 1338, col 89) | none directly; the nested price sub-state has its own reverses below |
| En ligne → Terminé | K "Terminé" (`A.kTermine`, line 1344, col 91) | none |

Nested price sub-state (`ficheProduit.prixEtat`: 'à proposer' → 'proposé' → 'validé') also gained reverses: `A.kCorrigerPrixProposes` (line 924, col 87) and `A.kCorrigerPrixValides` (line 921, col 88, re-opens a `prix_valider` task for Lukasz if one isn't already open). No state in `STATUTS_FICHE` is unreachable; all reverses are guarded to only fire from the exact status they claim to undo.

## 5. Roles and permissions

`ROLES=['Lukasz','Karol','LUMECAV','Gauthier','Jay','Admin']` (line 239). `S.acces[screen][role]` = `'rien'|'voir'|'modifier'` (`NIVEAUX`, not re-verified by line but referenced in the task prompt and consistent with `niveau()`/`peutVoir()`/`peutModifier()`, lines 1487-1489). Screen S is a live editor over `S.acces`, gated so only Admin can write it and only Lukasz can additionally read it; Admin's own S row is hardcoded immutable in the render (not re-derived from `S.acces`).

### New in v31: `attenteDe(qui2)` restricted view (line 2530)
```
function attenteDe(qui2){const q=(qui2||[]);if(q.includes('LUMECAV')&&q.length===1)return 'LUMECAV';if(q.includes('LUMECAV'))return 'LUMECAV ou CBDOO';return 'CBDOO';}
```
It collapses the real actor list of a Parcours step (`qui2`, e.g. `['Lukasz']`, `['Karol','Lukasz']`, `['LUMECAV']`) into one of three coarse labels for display: `'LUMECAV'`, `'LUMECAV ou CBDOO'`, or `'CBDOO'` (CBDOO here means "someone at the company other than LUMECAV/Gauthier", i.e. Lukasz/Karol, since the CRM's own domain is `cbdoo.fr`, see `idWooDepuisLien`).

In `renderU` (lines 1580-1596), `externe = ['LUMECAV','Gauthier'].includes(S.role) && !peutAgir` where `peutAgir = S.role==='Admin' || (x.qui2||[]).includes(S.role)` (line 1580). When `externe` is true for the step LUMECAV/Gauthier are currently looking at:
- The step's detail line renders only `attenteDe(x.qui2)` (line 1585) instead of who/when/detail.
- `correctionU(x,c)` is skipped entirely (`const corr=externe?null:correctionU(x,c)`, line 2603): LUMECAV/Gauthier cannot even see, let alone use, the "Corriger cette étape" button on someone else's step.
- The function returns immediately after the step-bar block (`if(externe)return h;`, line 1592): none of the underlying form/file/amount content (`renderEtapeU`) is rendered for that role.
- The same collapsed label is reused for the ordinary "not yet actionable, not mine" wait state (`!x.fait&&!peutAgir`, line 1593), so even roles that *can* eventually act (Karol, Lukasz) but aren't in `qui2` for the current step see only the coarse "En attente de …" bar, not step detail, `attenteDe` is the single source of truth for "who is this waiting on" text everywhere in the wizard.

### Permission gaps still present in v31 (see §11 for full detail)
- Jay has `voir` only on N in `accesDefaut()` (line 316) yet `A.nSav()` (used by the CRM SAV panel) has no `peutModifier` guard and writes `S.mouvements` directly; the panel itself is gated by `S.role==='Jay'||S.role==='Admin'` (line 2384), not by the access matrix, and Karol: who has full `modifier` on N, cannot see or use it at all.
- The "Choisir ce nom"/"Proposer ce nom" buttons in O are gated `qui:['LUMECAV']` (lines 2153, 2156) even though `accesDefaut('O')` grants Lukasz and Gauthier `modifier` too, and it is Lukasz/Gauthier who receive the "choose the name" task.

## 6. The new undo and correction model

### `RETOUR`, the click-level undo stack (lines 1528-1546)
```js
const NAV_ACTS=['go','setRole','setDevice','uPrev','uNext','uOuvrir','uEtape','tOuvrir','tRetour','tDepuisParcours','reset','plusUnJour','nextDay','resetDemo','retour','aOnglet','fOuvrir','qOuvrir','kOuvrir','lOnglet','lOuvrir','lBatch','mMode','pickOuvrir','pickChoisir','pickFermer','uNouvelle','uNouvelleRec','jOuvrir','sOnglet','archivees','iOuvrir','oOuvrir','qOnglet','rFiltre','lRef','mFiltre'];
const RETOUR=[];
```
`act(name,...a)` (line 1531) is the single dispatcher every `data-act`/`data-change` handler goes through. It decides whether to snapshot with:
```js
const suivi=!NAV_ACTS.includes(name)&&!name.startsWith('pick')&&act.viaClic;
```
`act.viaClic` is set `true` only inside the real click listener (`document.addEventListener('click',...)`, line 2726) right before calling `act`; the `change` listener for `data-change` fields (line 2727) never sets it. **Consequence a developer must preserve or knowingly drop: only button clicks that are not pure navigation are undoable. Typing into a text/number field, or picking a `<select>` value (including every `echEvalChamp` cell of the new sample-evaluation table, §7), is never snapshotted**: only a subsequent commit *button* click (e.g. "Enregistrer l'évaluation") is. If a real click is about to run, `act` takes a full snapshot before calling the handler:
```js
let snap=null;if(suivi)snap={json:JSON.stringify(S),role:S.role,name,slackN:S.slack.length,sachetsN:S.sachets.length,reimprN:...,journalN:S.journal.length};
fn(...a);
if(snap&&S.journal.length>snap.journalN){
  snap.externe = S.slack.length>snap.slackN ? 'un message Slack est parti'
: (S.sachets.length>snap.sachetsN || <label-reprint counter grew> ? 'des étiquettes sont imprimées': null);
  RETOUR.push(snap); if(RETOUR.length>30)RETOUR.shift();
}
```
Two things gate whether a snapshot is even kept: (1) the action must actually have written to the journal (`S.journal.length>snap.journalN`), a click that does nothing (guard clause returns early) leaves no undo entry; (2) `snap.externe` is computed **after the fact** by diffing exactly two counters (Slack message count, and a "label was printed/reprinted" combined counter). This is a hardcoded, closed allow-list of "irreversible side effects", any future action that has a real-world effect outside the app (e.g. sending an email, calling a webhook) would silently be treated as undoable unless someone remembers to add it to this diff.

### `A.retour`, performing the undo (line 1537)
```js
A.retour=()=>{const snap=RETOUR[RETOUR.length-1];if(!snap){toast('Rien à annuler');return;}
  if(snap.role!==S.role&&S.role!=='Admin'){toast('La dernière action est de '+snap.role+', pas la tienne');return;}
  if(snap.externe){toast('Impossible: '+snap.externe);return;}
  const autre=S.journal.slice(snap.journalN).some(j=>j.qui&&j.qui!==snap.role&&j.qui!=='Automatique');if(autre){toast('Impossible: quelqu\'un d\'autre a agi depuis');return;}
  RETOUR.pop();const role=S.role,device=S.device;const annulees=S.journal.slice(snap.journalN).map(j=>j.quoi).slice(0,3).join(' · ');
  S=JSON.parse(snap.json);S.role=role;S.device=device;
  jl('Retour','Dernière action annulée','',annulees||snap.name,'','');toast('Action annulée');};
```
Exactly three conditions make undo impossible, checked in this order:
1. **No snapshot at all** (`!snap`): stack empty, e.g. right after a page load (`RETOUR` is a plain module variable, never persisted: see §3).
2. **The last action belongs to a different role than the one currently selected**, and the current role is not Admin (`snap.role!==S.role`). This is the mockup's stand-in for "you can only undo your own last click." Because `S.role` is a demo dropdown (not a real login), this check is trivially bypassable by switching the role selector, a real implementation must key this off an authenticated user id, not a mutable UI field.
3. **Something already "left the building"** (`snap.externe` set): a Slack was queued, or a label was (re)printed, during that action.
4. (checked after popping the *candidate* but before applying it) **Someone else acted since**: any journal entry after `snap.journalN` whose `qui` is neither the snapshot's role nor `'Automatique'` blocks the undo.

`retourEtat()` (line 1544) mirrors the same three checks to disable/annotate the `#btnRetour` button (markup at line 222) on every render, using `retourLabel(name)` (line 1530) to turn a camelCase action name like `cCorrigerPaiement` into a human label ("orrige paiement" style lowercase words) for the button's tooltip.

**What actually gets undone**: `A.retour` restores `S = JSON.parse(snap.json)`, i.e. the entire application state as it existed immediately before the click, except `role` and `device` (deliberately kept at their current UI values so switching the demo role selector doesn't get reverted too). This is a whole-state rollback, not a targeted compensating action.

**What a developer must persist against a real database**: a full `JSON.stringify(S)` snapshot per click is a browser-demo shortcut that does not translate to a multi-user backend. The real system needs, per mutating request: (a) a durable, per-mutation audit record (LUMECAV already has one in spirit: `journal`) that captures enough to compute a compensating operation, not a full-state clone; (b) an explicit, first-class "is this reversible" flag set by the code that performs the side effect (Slack send, label print) rather than a post-hoc diff of two counters, because the counter-diffing approach only catches the two side effects the mockup happens to track; (c) the "last actor" and "who else touched this order since" checks currently done by scanning `S.journal` in memory need to become a real optimistic-concurrency check (e.g. a row/aggregate version number compared and incremented inside a transaction), because in a real multi-client system two different users could both pass the "nobody else acted" check before either commits, **this is the race condition the mockup does not handle**: everything here runs synchronously against one shared in-memory object inside a single browser tab, so "concurrent" access only ever happens by manually switching the role dropdown, never by two real simultaneous writers. A production implementation needs actual locking or optimistic-concurrency (e.g. `WHERE version =:expected`) around both the mutating action and the undo itself, plus a decision on what happens when the undo target no longer exists (e.g. the order was deleted) since the mockup's `rec()`/`cmd()` lookups inside individual `Corriger` actions already null-guard for that but `A.retour` itself does not re-validate that the entities named in the diff still exist before restoring.

### `correctionU`, per-step "Corriger cette étape" (line 926)
```js
function correctionU(x,c){
  if(!x||!x.fait||x.sautee||!c||c.statut==='Annulée')return null;
  const recu=S.receptions.some(r=>r.cmdId===c.id);
  switch(x.kind){
    case 'fournisseur': return c.statut==='Devis reçu' ? {act:'cCorrigerFournisseur',args:[c.id],qui:['Lukasz']}: null;
    case 'lignes':       return c.statut==='Devis reçu' ? {act:'cCorrigerLignes',args:[c.id],qui:['Lukasz']}: null;
    case 'verif':         return c.statut==='Vérifié' ? {act:'cCorrigerVerif',args:[c.id],qui:['Karol','Lukasz']}: null;
    case 'paiement':      return c.statut==='Payé' && !recu ? {act:'cCorrigerPaiement',args:[c.id],qui:['Karol','Lukasz']}: null;
    case 'expedition':    return c.statut==='Expédié' && !recu ? {act:'cCorrigerExpedition',args:[c.id],qui:['Karol','Lukasz']}: null;
    case 'colis':  return x.r && x.r.cmdId && !x.r.echColis && !lignesDe(c.id).some(l=>l.presence||l.pretAProduire) ? {act:'relierCorriger',args:[x.r.id],qui:['LUMECAV']}: null;
    case 'controle': return x.l && x.l.controleLe && !x.l.etiquettesImprimees && !x.l.litigeTrancheLe && !x.l.ficheProduit ? {act:'hCorrigerControle',args:[x.l.id],qui:['LUMECAV']}: null;
    case 'litige': return x.l && x.l.litigeTrancheLe && !x.l.etiquettesImprimees && c.statut!=='Clôturée' ? {act:'iCorriger',args:[x.l.id],qui:['Lukasz']}: null;
    case 'fiche': { /* one branch per STATUTS_FICHE value, see §4 table */ }
    default: return null;
  }
}
```
`correctionU` is called once per rendered Parcours step (`const corr=externe?null:correctionU(x,c);`, line 2603) and, if it returns an object, `renderU` prints a "Corriger cette étape" button wired to that `act`/`args`/`qui` (line 2604).

**How it differs from `A.retour`**: `A.retour` is a single global stack that can only ever undo the *very last* click, by anyone, anywhere in the app, via a full-state rollback, and is refused the instant an external side effect or another actor's action intervenes. `correctionU`/"Corriger cette étape" is **per-step, targeted, and long-lived**: it looks at the *current persisted state* of one specific order/line/reception (not a saved snapshot) and offers a hand-written, narrow compensating action (e.g. `A.cCorrigerPaiement` resets exactly `datePaiement`/`payePar`/`preuveVirement`/`livraisonAttendue`/`c.statut` and clears two per-line fields, while re-opening the `colis`/`retard` tasks it had closed) for as long as the *next* step in the pipeline hasn't started (each guard is literally "this field's forward-successor hasn't been touched yet": `!recu` for paiement/expedition, `!r.echColis` for colis, `!l.etiquettesImprimees` for controle/litige, `!l.ficheProduit` for controle, per-status guard for fiche). It is not blocked by Slack having been sent (paiement/expedition/verif corrections all fire *after* a Slack already went out in the forward direction) and it is not blocked by a different role having acted since: only by the pipeline having moved on. Every `Corriger*` action also explicitly calls `retirerTaches(...)` to close whatever task its forward action had opened, and several (`A.iCorriger`, `A.kCorrigerPrixValides`) explicitly re-open the task that existed *before* the forward action, guarded by `if(!S.taches.some(t=>t.ouverte&&...))` so they don't duplicate an already-open one.

**Which steps/states each can reach**: `A.retour` can reach back exactly one click, whatever it was (any screen, any role's last action), as long as nothing external fired and nobody else touched the order since. `correctionU` only ever offers a reverse edge for the specific step kinds enumerated in its `switch` (fournisseur, lignes, verif, paiement, expedition, colis, controle, litige, and the five `fiche` sub-states), new-product name validation (`kCorrigerNom`, line 915) is wired the same way but invoked from the `fiche` branch. Steps outside this list (e.g. the video-opening step, the "présent/absent" per-line step, the sample-evaluation step itself) have **no** "Corriger cette étape" reverse at all in `correctionU`; the only way to unwind those is the generic `A.retour`, and only while it is still the very last click.

## 7. Sample evaluation, new step 79

```js
const ECH_CHAMPS=[['nom','Nom donné par le fournisseur','text'],['type','Fleur ou Résine','select',['Fleur','Résine']],['taille','Taille des buds','select',['Grande','Small bud']],['aspect','Aspect des buds (ou résine)','text'],['odeur','Odeur des buds (ou résine)','text'],['gout','Goût','text'],['note','Note /10','number'],['menu','Rajouter au menu ?','select',['Oui','Non']],['commentaire','Commentaire','text']]; // line 447
function echEvalAttendue(r){return !!(r&&((r.echColis&&r.echColis.oui&&r.echColis.photo)||(r.echantillons&&r.photosEchantillons)));}   // line 448
function echNombre(r){return Math.max(1,Number(r.echColis&&r.echColis.nombre)||Number(r.echNombre)||1);}                                // line 449
function echEvalRows(r){...Array.from({length:echNombre(r)},()=>({}))...}                                                                 // line 450
function echEvalComplet(rows){return rows.every(x=>x.type&&x.taille&&x.note!==''&&x.note!=null&&x.menu);}                                // line 451
```
`echEvalAttendue(r)` (line 448) is the gate: a reception is expected to be evaluated when either the G-screen "échantillons dans le colis" flow recorded `echColis.oui && echColis.photo`, or the older F-screen "aucune commande → échantillons" flow recorded `echantillons && photosEchantillons`. `echNombre(r)` (line 449) picks the declared sample count from either path, defaulting to 1. `echEvalRows(r)` (line 450) lazily builds `S.ui.echEval[r.id]`, one draft row object per expected sample, growing it if `echNombre` increases after the fact.

**Fields captured per sample** (`ECH_CHAMPS`, 9 columns): `nom` (name given by the supplier, free text), `type` (select: Fleur/Résine), `taille` (select: Grande/Small bud), `aspect` (free text), `odeur` (free text), `gout` (free text), `note` (number, HTML `min=0 max=10`, not enforced server-side beyond the input attributes), `menu` (select: Oui/Non, whether to add it to the sales menu), `commentaire` (free text).

**Validation / completion gate**: `echEvalComplet(rows)` (line 451) requires, per row, `type`, `taille`, a non-empty/non-null `note`, and `menu` to be set; `nom`, `aspect`, `odeur`, `gout`, `commentaire` are optional. `renderEchEval(r)` (lines 462-475) disables the "Enregistrer l'évaluation" button (`actif:echEvalComplet(rows)`) until every row satisfies this, with the same reason text used both in the button's disabled tooltip and in the inline warning paragraph: "Type, taille, note et menu pour chaque échantillon."

**Who can edit**: only `S.role==='LUMECAV'||S.role==='Admin'` gets live inputs (`lum` flag, line 463); every other role sees the same table with all fields `disabled`, and once `r.echEvalLe` is set the whole block renders read-only (`fait` branch prints plain `<td>` text instead of inputs).

**What it writes** (`_echEvaluer`, lines 453-461): on click of "Enregistrer l'évaluation" (`col:79`, `act:'echEvaluer'`, `qui:['LUMECAV']`, wired via `A.echEvalChamp=_echEvalChamp;A.echEvaluer=_echEvaluer;` at line 917), if `echEvalComplet` passes it copies the draft rows into `r.echEval` (array), sets `r.echEvalLe=S.date` and `r.echEvalPar=S.role`, deletes the scratch `S.ui.echEval[r.id]`, writes one `jl()` journal line (col `'79'`) summarizing every row, calls `retirerTaches()` to close the LUMECAV `ech_eval` task that prompted the evaluation, then fires a **new** Slack: `col:'79', canal:'#reception', mention:'@Lukasz'`, titled "Échantillons évalués", listing supplier, reception id (+order id if any), sample count and how many are flagged for the menu, per-sample one-liners, and this Slack **does** create a task (`pour:'Lukasz', tacheType:'ech_decision'`, titled `Échantillons {fournisseur}: décider · {receptionId}`) since Lukasz now has a real decision to make (add to menu or not), unlike most informational-only Slacks. Finally, if the reception is tied to an order, `verifierCloture(c)` is called, which is exactly the new gate described in §4, an order cannot reach "Clôturée" while any of its receptions still has `echEvalAttendue(r)&&!r.echEvalLe`.

**Where it appears**: `renderEchEval` is invoked from Q (task deep-link, `case 'ech_eval': S.screen='U';h=renderEchEval(x.r);break;`, line 2652) and is folded into the U "Parcours" step list as its own step (`'Échantillons évalués '+r.id`, `kind:'ech_eval'`, `qui2:['LUMECAV']`, line 2457), i.e. it behaves like any other Parcours step for the undo/correction/wait-bar machinery, but §6's `correctionU` switch has **no** `'ech_eval'` case, so this step has no "Corriger cette étape" reverse; once `_echEvaluer` commits, the only way back is the one-click `A.retour` (and only immediately after, before anything else happens).

## 8. Task model

```js
function pushTache(t){if(S.taches.some(x=>x.ouverte&&x.pour===t.pour&&x.titre===t.titre))return null;S.taches.push(t);return t;} // line 348
function retirerTaches(filtre,raison){S.taches.forEach(t=>{if(t.ouverte&&filtre(t)){t.ouverte=false;t.retireeLe=S.date;t.raison=raison;jl('Mon poste de '+t.pour,'Tâche retirée: '+t.titre,'ouverte',raison,'','Automatique');}});} // line 906
```
**When a task is created**: only via an explicit `pushTache(t)` call, either indirectly through `slack({pour:..., pour2:..., tacheTitre:..., tacheType:...,...})` (line 353-354, which builds a task object from those fields and pushes it, plus a second one for `pour2` if present), or directly by a mutator (e.g. `A.hProposerNom` pushing a second task for Gauthier at line 1188 in addition to the Lukasz one `slack()` already created; `A.gEchPhoto`/`A.fPhotosEch` pushing `ech_eval` tasks at lines 1205/1271; `A.iCorriger`/`A.kCorrigerPrixValides` re-opening a task after a correction). There is **no** implicit task creation path outside `pushTache`: every task in the system traces back to one explicit call site.

**Duplicate prevention**: `pushTache` checks, before inserting, whether an *open* task already exists with the same `pour` (role) **and** the exact same `titre` string (line 348); if so it silently returns `null` and does nothing. This is a string-equality dedupe on the title, not a structural key (type + cmdId/ligneId), two logically-identical tasks on two different orders won't collide (their titles differ by order id, which is fine), but it also means any code path that generates a slightly different title for what is conceptually the same task (e.g. a typo, a different id format) would defeat the dedupe and create a second open task. A developer rebuilding this against a database should key the uniqueness constraint on `(pour, type, cmdId, ligneId)` or similar, not on rendered title text.

**When a task disappears**: exclusively through `retirerTaches(filtre, raison)` (line 906) or the older per-order/-line/-ref variants (`fermerTaches`, `fermerTachesLigne`, `fermerTachesRef`) that follow the same shape, never deleted, only flagged `ouverte=false` with `retireeLe`/`raison` set, and every closure is itself journaled (`jl('Mon poste de '+t.pour, 'Tâche retirée: '+t.titre, 'ouverte', raison, '', 'Automatique')`). Every `Corriger*` action from §6 calls `retirerTaches` with a filter matching the task type/kind it is undoing, so correcting a step both rolls back the data and closes whatever task the forward action had opened, and, where appropriate (litige, prix validés), re-opens the *prior* task via a guarded `pushTache` call.

**Consistency with "informational Slacks create no task"**: confirmed directly in the code via inline comments the mockup's own author left at the relevant call sites, e.g. `A.cExpedier`'s "Colis en route" Slack: `/* info seule: LUMECAV le voit sur Colis, pas de tâche (règle du 21/09) */` (line ~955), and `A.relier`'s "Nouveau produit reçu" Slack: `/* info seule, pas de tâche (règle du 21/09) */` (line 1062). Both calls omit the `pour`/`tacheTitre`/`tacheType` fields entirely, so `slack()`'s `if(o.pour){...pushTache...}` branch (line 351) is simply never entered for them, the rule is enforced structurally (no `pour` = no task) rather than by a separate flag, and the sample-evaluation Slack (`ech_decision`, §7) is a positive example of the opposite case: it does supply `pour`, because Lukasz has a real decision to act on.

## 9. Automations simulated

33 distinct `slack({...})` call sites (verified by scanning the file programmatically, not estimated). "Task?" = whether that call site supplies `pour` (creates a task) or not (informational only, per §8).

| Line | Trigger | Canal | Mention | Task? (pour → type) | Content summary |
|---|---|---|---|---|---|
| 407 | H verdict = Litige (col 47) | #reception | @Lukasz | Yes (Lukasz → litige) | order/ref/batch, motifs, colis abîmé, photo |
| 445 | `threadMsg()` generic K/product-sheet thread helper, reused across several fiche transitions | #produits | varies (`@`+pour or none) | conditional, per call site | free-text thread message |
| 459 | **NEW v31**: `_echEvaluer()`, sample evaluation saved (col 79) | #reception | @Lukasz | Yes (Lukasz → ech_decision) | fournisseur, reception/order id, sample count, count flagged for menu, per-sample lines |
| 551 | Demo seed data (col 18) | #reception | @LUMECAV | No (seed only) | fournisseur, livraison attendue, tracking, lines |
| 685 | `nextDay()` daily job: livraison en retard (col 24) | #achats | @Karol @Lukasz | Yes (Karol → retard, +Lukasz) | fournisseur, payée le, livraison attendue, tracking |
| 696 | `nextDay()`: facture manquante (col 25) | #achats | @Karol @Lukasz | Yes (Karol → facture_manquante, +Lukasz) | fournisseur, montant, date réception |
| 709 | `nextDay()`: à ramener du box, `JOURS_BOX` weekdays (col 107) | #stock | @Lukasz | Yes (Lukasz → ramener) | per-ref local/box grams, rupture estimée, emplacement |
| 710 | `nextDay()`: à recommander, once/ref (col 108) | #achats | @Lukasz | Yes (Lukasz → recommander) | ref, stock total, rupture estimée, dernier achat |
| 711 | `nextDay()`: box produit touché, once/(ref,state) (col 110) | #stock | @Lukasz @Karol | Yes (Lukasz → box_alerte, +Karol via separate `pushTache`) | ref, situation, box produits concernés |
| 798 | B3 "Valider" lines (col 7) | #achats | @Karol | Yes (Karol → a_verifier) | fournisseur, montant, per-line qty/price, "Passer en Vérifié" |
| 829 | C1 "Signaler un problème" (col 10) | #achats | @Lukasz | Yes (Lukasz → probleme) | case en cause, commentaire |
| 844 | C1 "Débloquer" (col 10) | #achats | @Karol | Yes (Karol → a_reverifier) | what was corrected |
| 855 | C1 "Annuler la commande" (col 10) | #achats | @Karol | Yes (Karol → annulee) | fournisseur, montant, who/when |
| 952 | C3 "Marquer comme expédié" (col 18) | #reception | @LUMECAV | **No, informational** (comment: "règle du 21/09") | fournisseur, livraison attendue, tracking, lines |
| 990 | C4 facture upload, écart detected (col 22) | #achats | @Karol @Lukasz | Yes (Karol → ecart, +Lukasz) | per-line devis vs facture diff |
| 1011 | C4 "Ajouter un avoir" (col 23) | #achats | (none) | No (no `pour`) | order, fournisseur, avoir, montant net |
| 1062 | G "Relier", new product found on the order (col 31) | #reception | @Lukasz | **No, informational** (comment: "règle du 21/09") | order/reception id, fournisseur, new lines |
| 1074 | F "Aucune commande" → photos échantillons (col 32) | #reception | @Lukasz | Yes (Lukasz → ech_sans_cmd) | expéditeur, fournisseur, date, photo |
| 1086 | G "Présent/absent" = absent (col 36) | #reception | @Lukasz | Yes (Lukasz → absent) | order, ref, batch, colis abîmé |
| 1113 | H pesée, quantité en plus (col 42/55) | #reception | @Lukasz | Yes (Lukasz → qte_plus) | commandé/reçu/en plus, colis abîmé |
| 1187 | H "Valider le contrôle qualité", new product (col 63) | #produits | @Lukasz @Gauthier | Yes (task pushed separately to Gauthier, line 1188; Slack itself carries no `pour`) | order, ref, batch, caractéristiques, nom proposé, photo |
| 1206 | G échantillons dans le colis, photo taken (col 37) | #reception | @Lukasz | Yes (Lukasz → ech_colis) | order, reception, fournisseur, nombre, photo |
| 1214 | G "Analyse Fournisseur OK ?" = Manquante (col 38) | #achats | @Karol | Yes (Karol → analyse) | order, ref, batch, "à demander" |
| 1240 | I "Trancher" a dispute (col 42/67, `retour` variant adds Karol) | #reception | @LUMECAV (+@Karol if "Retour fournisseur") | Yes (LUMECAV → litige_tranche, +Karol conditionally) | order, ref, batch, décision, commentaire |
| 1262 | J "Attendre le nom" before printing (col 69) | #produits | @Gauthier @Lukasz | No (no `pour` on this call) | order, ref, batch, nom proposé state |
| 1325 | K price proposed (col 87) | #achats | @Lukasz | Yes (Lukasz → prix_valider) | ref, batch, catégorie, prix proposés |
| 1335 | K price validated (col 88) | #achats | @Karol | Yes (Karol → prix_valides) | ref, prix validés, "mets-les sur WordPress" |
| 1378 | `alertesFinVariete()`, 10% of lot left (col 113) | #stock | @Karol @Lukasz | Yes (Karol → recommander, +Lukasz) | vendables vs lot acheté |
| 1384 | `declencherRupture()` (col 114) | #stock | @Karol @Lukasz | Yes (Karol → couper) | ref, dernier lot batch, box produits |
| 1403 | Scan-to-local after a cut ref returns (col 116) | #stock | @Karol | Yes (Karol → remettre) | ref, nouveau lot, "remets en ligne" |
| 1441 | `finDeSachet()`, first small-bud weighed, no option yet (col 105) | #stock | @Lukasz | Yes (Lukasz → option_sb) | ref, explanation |
| 1452 | `alertesFinVariete()`, 10% variant (col 113) | #stock | @Karol @Lukasz | Yes (Karol → recommander, +Lukasz) | vendables, lot |
| 1453 | `alertesFinVariete()`, 2-sachets variant (col 113) | #stock | @Karol @Lukasz | Yes (Karol → recommander, +Lukasz) | sachets non vides, vendables |

None of the v31-specific mutators (`A.retour`, the `Corriger*` family, `correctionU`) send any Slack, corrections only write to `S.journal` via `jl()` and to `S.taches` via `retirerTaches`/`pushTache`. `S.slack` remains write-only: no screen renders the `#canal` feed back to the user; only the tasks a subset of these calls spawn are ever user-visible, via Q.

## 10. Flow graph

```mermaid
flowchart LR
 subgraph Ordering["Ordering (A-D)"]
 A["A Commandes"]
 B["B Nouvelle commande"]
 C["C Fiche commande"]
 D["D Fournisseurs"]
 end
 subgraph Reception["Reception and quality (E-J, O)"]
 E["E Commandes attendues"]
 F["F Receptions"]
 G["G Reception de commande"]
 H["H Controle qualite"]
 O["O Noms proposes"]
 I["I Litiges"]
 J["J Etiquettes"]
 end
 subgraph Publishing["Product publishing (K)"]
 K["K Fiches produit"]
 end
 subgraph Stock["Stock (L,M,N,P)"]
 L["L Stock"]
 M["M Scan"]
 N["N Mouvements"]
 P["P Box produit"]
 end
 subgraph Admin["Cross-cutting and orchestration"]
 Q["Q Mon poste"]
 R["R Journal"]
 S["S Acces"]
 T["T Suivi"]
 U["U Parcours"]
 end

 A -->|"plus Nouvelle commande"| B
 B -->|"Valider les lignes"| C
 B -->|"Creer un fournisseur"| D
 D -->|"retour au wizard"| B
 A -->|"ouvrir une carte"| C
 C -->|"Reprendre la creation"| B
 C -->|"lien Fiche fournisseur"| D
 E -->|"lien vers commande, lecture seule"| C
 E -->|"Relier"| G
 F -->|"reception deja reliee"| G
 F -->|"Relier a une commande"| E
 G -->|"Controler une ligne"| H
 H -->|"Choisir le nom, nouveau produit"| O
 O -->|"retour au controle"| H
 H -->|"verdict Litige ou Probleme fournisseur"| I
 I -->|"trancher, retour reception"| G
 H -->|"Imprimer les etiquettes"| J
 G -->|"Imprimer les etiquettes"| J
 J -->|"retour a la reception"| G
 H -->|"Valider le controle, nouveau produit"| K
 K -->|"Ajouter un nom"| O
 L -->|"onglet Box produit"| P
 L -->|"Scanner"| M
 U -->|"renders every underlying screen inline via renderEtapeU"| C
 U --> G
 U --> H
 U --> I
 U --> J
 U --> K
 U --> O
 U -->|"NEW v31: renderEchEval, step 79"| U
 Q -->|"qOuvrir, task deep link"| U
 Q -->|"qOuvrir, fallback"| C
 Q -->|"qOuvrir, fallback"| K
 Q -->|"qOuvrir, ech_eval task"| U
 T -->|"tOuvrir, lien vers l'etape"| C
 T -->|"tOuvrir"| G
 T -->|"tOuvrir"| H
 T -->|"tOuvrir"| J
 T -->|"tOuvrir"| K
 T -->|"tOuvrir"| I
 A -.->|"nav, badge aFaire"| Q
 U -.->|"bouton Suivi"| T
 A -.->|"onglet Blocages"| T

 classDef orphan fill:#fbe3d6,stroke:#c26a3b
 class R orphan
```

Notes: R (Journal) and S (Accès) are nav-only, never linked from any workflow screen (R flagged orphan; S is intentionally admin-only and likewise unreached from any business flow). The new sample-evaluation UI (§7) does not add a new lettered screen: `renderEchEval(r)` renders *inside* U (`S.screen='U'` is forced when opened from a task, line 2652) and inside U's own step-by-step body when the current step's `kind==='ech_eval'`, so it is drawn as a self-loop on U above rather than a new node. Every reception/order screen (E,F,G,H,I,J,O and now the sample-evaluation body) is reachable through U's inlined rendering, which is why `retourParcours()` (lines 1548-1571) exists purely to keep U's notion of "current step" in sync no matter which raw screen a click actually landed on.

## 11. Open questions and contradictions

- **Conflict (a) still present: name choice gated to LUMECAV, not Lukasz/Gauthier.** `A.hProposerNom` (line 1183) still sends the "choisir le nom" task to Gauthier (and Slack-mentions Lukasz), but the actual choosing actions in `renderO` are both gated `qui:['LUMECAV']`: "Choisir ce nom" (`A.oChoisir`, line 2153) and "Proposer ce nom" (`A.oProposer`, line 2156). `accesDefaut('O')` (line 310) grants Lukasz and Gauthier `modifier` on the O screen itself, but the specific commit buttons remain LUMECAV-only. Unresolved from v25, unchanged in v31.
- **Conflict (b) still present: CRM SAV gated to Jay, spec assigns it to Karol.** `renderN` still shows the "CRM SAV" block only for `S.role==='Jay'||S.role==='Admin'` (line 2384), calling `A.nSav()` (no permission guard, writes `S.mouvements` directly). `accesDefaut('N')` (line 316) gives Karol full `modifier` on N (manual "Ajouter un mouvement" only) and Jay only `voir`, so Jay can trigger a real stock-affecting action from a screen he otherwise cannot modify, while Karol: who spec step 101 explicitly names ("Karol: mouvements de stock et CRM SAV"), has no path to the SAV panel at all. Unresolved from v25, unchanged in v31.
- **`COEF_PRIX` is still a dead constant.** `const COEF_PRIX={Cher:12,Moyen:10,Destock:8};` (line 275) has exactly one occurrence in the file: its own definition. No pricing function (`prixDefaut`, K's `kProposerPrix`/`kValiderPrix` flow) reads it. Still unused in v31; a developer should confirm with the domain owner whether a price-suggestion formula was ever meant to consume it, or drop it.
- **`RETOUR` is process-memory-only.** It is declared as a bare module-level array (`const RETOUR=[];`, line 1529), not part of `S`, so it is not written by `save()`/not read by `load()`: a page refresh clears all undo history even though the underlying data (`S`) survives via `localStorage`. A developer porting this needs to decide whether undo history should survive a reload/reconnect, and if so, persist it explicitly and separately from the entity data it snapshots.
- **`act.viaClic` silently excludes every field edit from undo.** Only real `[data-act]` button clicks set `act.viaClic=true` (line 2726) before calling `act()`; the `[data-change]` listener for selects/inputs (line 2727) never does. This means typing a value into, e.g., an `echEvalChamp` cell (§7) is never itself undoable: only a subsequent commit button is snapshotted, which is consistent with the spec's framing ("undoes the connected person's last click") but is easy to lose sight of when reading `RETOUR` as if it tracked every mutation.
- **`correctionU`'s `fiche` branch and `A.kCorrigerNom` overlap only partially.** `correctionU`'s `case 'fiche'` (lines 936-941) covers Nom validé, Fiche rédigée, Photos OK, Prix proposés, Prix validés, but the underlying reverse actions (`A.kCorrigerNom` line 915, `A.kCorrigerFiche` line 922, `A.kCorrigerPhotos` line 923, `A.kCorrigerPrixProposes` line 924, `A.kCorrigerPrixValides` line 921) are five separate hand-written functions with independently duplicated guard logic (`!l.ficheProduit`, exact status match, `prixEtat` match) rather than one generic "reverse the last fiche transition" helper, a maintenance risk if a sixth `STATUTS_FICHE` state is ever added.
- **Sample evaluation (step 79) has no "Corriger cette étape".** `correctionU`'s switch (line 928) has no `case 'ech_eval'`, so once `_echEvaluer()` commits there is no per-step reverse for it: only the generic one-shot `A.retour`, and only if nothing else has happened since. Given that `verifierCloture()` now hard-gates order closure on this evaluation (§4), an evaluator who makes a mistake and doesn't catch it within the same click has no in-app way to correct it later in the flow; this looks like a gap the developer should flag back to the spec owner rather than silently work around.
- **`echNombre(r)` has two independent sources of truth for "how many samples".** It reads `r.echColis.nombre` (set in G via `A.gEchNombre`) OR `r.echNombre` (set in F via `A.fEchNombre`), preferring the G-path value. Nothing keeps the two fields in sync if both flows are somehow triggered for the same reception (the two paths are meant to be mutually exclusive, "échantillons dans le colis" vs "aucune commande, tout le colis est des échantillons", but the data model does not enforce that exclusivity beyond the calling code's own guard clauses, e.g. `A.fEchNombre` bails `if(!r||r.photosEchantillons)`).
- **`pushTache`'s dedupe key is fragile (see §8).** String-equality on `titre` rather than a structural `(pour,type,cmdId,ligneId)` key means the "never two identical open tasks" guarantee only holds as long as every call site renders titles identically for the same logical task; worth replacing with a structural key in a real rebuild.
