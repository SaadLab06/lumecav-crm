# LUMECAV CRM: build plan (Phase 0)

Target: a 1:1 reimplementation of `crm-lumecav-maquette-31.html` as a local React +
self-hosted Supabase app. Same 21 screens A to U, same French labels, same layout, same
flows, same state machines, same permission matrix. Data persists in Postgres and is
shared between users. Everything runs locally, and every choice stays portable to a
docker-compose on a VPS with env-var changes only.

Sources read: `CLAUDE.md`, `docs/phases/mockup-maquette-31.md`, the five phase docs,
`docs/dictionary.md`, `docs/changelog.md`, plus targeted ranges of
`crm-lumecav-maquette-31.html` (constants 239 to 330, `seed()` 526 to 600, `suivi()` 2414
to 2490, `etapesU`/`renderU` 2531 to 2620) and `phase-a-crm-horizontal-v2-58-2.html`.

Status: **awaiting approval. No application code written.** `git init` done, branch
`master`.

---

## 0. The one architectural decision everything else follows from

The mockup does not store the Parcours. It **derives** it. `suivi(c)` walks the order, its
receptions, its lines and their product sheets, and emits a step list; `dispoDe(x)` then
marks each step yellow or not, purely from current entity state. There is no `current_step`
column anywhere, which is exactly why "several steps can be yellow at once" works.

We keep that. The step list is a **pure function of the rows**, implemented once in
`src/domain/parcours.ts`, with no React and no `supabase-js` imports, so the same module
runs in three places:

1. the browser, over TanStack Query's cached rows, to render screen U,
2. a Supabase Edge Function (Deno), to produce the **redacted** step list for LUMECAV and
   Gauthier, so the `attenteDe()` restriction is enforced server side and not by hiding
   markup,
3. vitest, as the primary unit-test surface.

Storing a step pointer, or reimplementing the derivation in SQL, would create two sources
of truth. We do neither.

Consequence for the schema: tables hold **facts** (dates, files, verdicts, statuses).
They never hold "which step are we on".

---

## 1. Postgres schema

Migrations live in `supabase/migrations/`, numbered and forward-only. Demo data in
`supabase/seed.sql`, ported from `seed()` + `seedStock()` so the app boots with
CMD-2026-009 through CMD-2026-013 and the same stock picture.

### 1.1 Enums and constrained text

The two status ladders the brief names get **native enums**, because they are closed,
ordered, and read by `array_position()` for "is status at least X" comparisons:

```sql
create type statut_commande as enum
  ('Devis reçu','Vérifié','Payé','Expédié','Réception en cours','Clôturée','Annulée');
create type statut_fiche as enum
  ('Caractéristiques remplies','Nom validé','Fiche rédigée','Photos OK','En ligne','Terminé');
create type role_app as enum ('Lukasz','Karol','LUMECAV','Gauthier','Jay','Admin');
create type niveau_acces as enum ('rien','voir','modifier');
```

`Annulée` is inside `statut_commande` even though the mockup treats it as out-of-band,
because it is a value the column actually holds.

Everything else uses `text` with a `check` constraint. Rationale: Lukasz ships a new spec
version regularly, `alter type ... add value` cannot run inside a transaction and cannot
remove a value, whereas a check constraint is a one-line migration either way.

| Constrained column | Allowed values |
|---|---|
| `ligne.pret_a_produire` | `Prêt à produire`, `Litige`, `Problème fournisseur`, `Retour fournisseur`, `Pas reçu` |
| `ligne.categorie` | `Cher`, `Moyen`, `Destock` |
| `ligne.type_produit` | `Fleur`, `Résine`, `Autres` |
| `ligne.nouveau` | `oui`, `non` |
| `ligne.presence` | `présent`, `absent` |
| `ligne.analyse` | `Reçue OK`, `Manquante` |
| `reception.transporteur` | `CHRONOPOST`, `COLISSIMO`, `GLS` (nullable, see risk R7) |
| `fiche_produit.prix_etat` | `à proposer`, `proposé`, `validé` |
| `sachet.lieu` | `Au box`, `En stock local`, `Vide` |
| `mouvement.type` | the 9 `TYPES_MVT` values plus `entrée small bud` |
| `avoir.motif` | `écart facture`, `litige`, `retour fournisseur`, `autre` |

All values are the exact French strings from the mockup. No translation layer, no mapping
table, no risk of a label drifting from a stored value.

Money: `numeric(12,2)` in euros, `numeric(8,4)` for prix d'achat per gram. Weights:
`numeric(10,3)` kg, `integer` grams. Never `float`.

### 1.2 Tables

Every table carries `id`, `created_at timestamptz default now()`, and the aggregate roots
(`commande`, `reception`, `ligne`, `fiche_produit`, `sachet`, `reference`) also carry
`version integer not null default 0` for the optimistic-concurrency check that undo needs
(section 4).

**Identity and access**

| Table | Key columns | Notes |
|---|---|---|
| `profil` | `id uuid pk references auth.users`, `role role_app not null unique`, `nom text` | One row per seeded account, one account per role. `unique(role)` because the mockup's roles are people. |
| `acces` | `ecran char(1) pk-part`, `role role_app pk-part`, `niveau niveau_acces not null` | Seeded from `accesDefaut()`. Runtime-editable on screen S. Admin rows immutable via a `before update` trigger, not by client code. |

**Orders (Phase A)**

| Table | Columns |
|---|---|
| `fournisseur` | `id text pk` (f1...), `nom text not null`, `iban text`, `tel text`, `commentaire text`, `expediteurs text[] default '{}'` |
| `commande` | `id text pk` (`CMD-2026-014`), `date_creation date not null`, `cree_par role_app`, `mode text check (mode in ('Devis','Facture'))`, `statut statut_commande not null`, `fournisseur_id text references fournisseur`, `fournisseur_lu text`, `fournisseur_valide bool default false`, `lignes_validees bool default false`, `montant numeric(12,2)`, `iban_lu text`, `devis_fichier text`, `facture_fichier text`, `date_facture date`, `facture_presente text`, `cases jsonb default '{}'`, `comparaisons jsonb`, `probleme jsonb`, `date_paiement date`, `paye_par role_app`, `preuve_virement text`, `livraison_attendue date`, `tracking text`, `tracking_capture text`, `expedie_le date`, `expedie_par role_app`, `date_reception date`, `double_check text`, `date_cloture date`, `annulee_le date`, `version int` |
| `ligne` | `id uuid pk`, `cmd_id text references commande on delete cascade`, `ref_fournisseur text not null`, `quantite_kg numeric(10,3)`, `prix_achat_g numeric(8,4)`, `categorie text`, `type_produit text`, `nouveau text`, `batch text`, `ref_cbdoo text`, `date_creation_ligne date`, `facture_presente text`, `double_check text`, `trouve jsonb`, `presence text`, `analyse text`, `analyse_fichier text`, `quantite_recue_kg numeric(10,3)`, `quantite_manquante_kg numeric generated always as (quantite_kg - quantite_recue_kg) stored`, `checklist jsonb`, `sachets_diff text`, `sachets_com text`, `photo_produit text`, `pret_a_produire text`, `motifs text[]`, `controle_le date`, `litige_tranche_le date`, `commentaire text`, `commentaire_lukasz text`, `caracteristiques jsonb`, `nom_propose_id text references nom_propose`, `nom_propose_date date`, `grammage_sachet int`, `etiquettes_imprimees date`, `sachets_etiquetes date`, `etiquettes_sans_ref bool default false`, `attend_nom bool default false`, `carton_de_cote bool default false`, `etiquettes_recoller bool default false`, `etiquettes_recollees date`, `repartition jsonb`, `pesee_rec_id text references reception`, `version int` |
| `avoir` | `id uuid pk`, `cmd_id text references commande`, `fichier text`, `montant numeric(12,2)`, `motif text`, `date date`, `ajoute_par role_app` |

`cases` is `{prix:{coche,qui,quand}, tva:{...}, fournisseur:{...}, iban:{...}}` exactly as
the mockup builds it. `checklist` is `{graines:'non', moisi:'non', ...}` over the 12
`CHECKLIST` keys (11 for a new product, the `identique` key is simply absent). `trouve`
holds the AI-read result. jsonb rather than 12 columns because the question set is the
spec's most likely thing to change and nothing queries an individual answer.

**Reception (Phase B)**

| Table | Columns |
|---|---|
| `reception` | `id text pk` (`REC-2026-001`), `date_reception date not null`, `cree_par role_app`, `cmd_id text references commande`, `fournisseur_id text references fournisseur`, `expediteur text`, `transporteur text`, `photo_etiquette text`, `colis_abime bool default false`, `photo_carton text`, `video text`, `lecture jsonb`, `enregistrement jsonb`, `echantillons bool default false`, `photos_echantillons text`, `ech_nombre int`, `ech_colis jsonb`, `ech_eval_le date`, `ech_eval_par role_app`, `version int` |
| `echantillon` | `id uuid pk`, `reception_id text references reception on delete cascade`, `rang int`, `nom text`, `type text check (type in ('Fleur','Résine'))`, `taille text check (taille in ('Grande','Small bud'))`, `aspect text`, `odeur text`, `gout text`, `note int check (note between 0 and 10)`, `menu text check (menu in ('Oui','Non'))`, `commentaire text` |
| `nom_propose` | `id text pk`, `nom text not null`, `origine text`, `ajoute_par role_app`, `date date`, `batch text` (null = still free) |

`echantillon` is a real table, not the mockup's `r.echEval` array, because step 79 is a
hard gate on closing an order and the brief calls the sample rows out explicitly. The
draft rows (`S.ui.echEval`) stay client-side transient state and are never persisted.

**Product sheets (Phase C)**

| Table | Columns |
|---|---|
| `fiche_produit` | `ligne_id uuid pk references ligne on delete cascade`, `statut statut_fiche not null`, `statut_depuis date`, `thread text`, `lien_wp text`, `id_woo text`, `prix jsonb`, `prix_etat text`, `prix_propose_par role_app`, `prix_valide_par role_app`, `prix_date date`, `verif_ia jsonb`, `controle2 jsonb`, `version int` |

1:1 with `ligne` (the mockup nests it), keyed on `ligne_id` so the relation is enforced.
`prix` is `{"1":x,"4":x,"10":x,"20":x,"50":x,"100":x}` over `VARIATIONS`. One jsonb rather
than a `prix_vente` table with six rows, because the six sizes are fixed by the spec and
nothing queries a single size.

**Stock (Phases D and E)**

| Table | Columns |
|---|---|
| `sachet` | `id text pk` (`142A-3`), `ligne_id uuid references ligne`, `batch text`, `n int`, `total int`, `poids_g int not null`, `ref_cbdoo text`, `qr text unique`, `imprime_le date`, `reimpressions int default 0`, `lieu text not null`, `emplacement text`, `plan_id text`, `vide_le date`, `ferme_oui date`, `reste_pese jsonb`, `special text check (special in ('smallbud','trim'))`, `version int` |
| `mouvement` | `id uuid pk`, `date date not null`, `ref_cbdoo text not null`, `batch text`, `sachet_id text references sachet`, `type text not null`, `lieu text`, `grammes int not null`, `qui role_app`, `commentaire text`, `col text`, `special bool default false` |
| `vente` | `id uuid pk`, `date date not null`, `num_site text`, `ref_cbdoo text not null`, `grammes int not null`, `etat text`, `id_woo text`, `box_produit_id text`, `variation int` |
| `reference` | `ref_cbdoo text pk`, `emplacement text`, `derniers_sachets_le date`, `rupture_le date`, `coupee_le date`, `remise_en_ligne_le date`, `option_small_bud text`, `promo bool default false`, `relance_ramener_le date`, `a_recommander_le date` |
| `fin_de_sachet` | `id uuid pk`, `ref_cbdoo text`, `batch text`, `sachet_id text`, `date date`, `qui role_app`, `reponse text check (reponse in ('Oui','Non'))`, `small_g int`, `trim_g int`, `attendu_g int`, `ecart_g int`, `sachets int` |
| `box_produit` | `id text pk`, `nom text`, `id_woo text`, `type text` |
| `box_composition` | `id uuid pk`, `box_produit_id text references box_produit`, `date date`, `par role_app`, `lignes jsonb` (`[{ref_cbdoo, grammes}]`) |
| `plan_box` | `id uuid pk`, `date date`, `par role_app`, `depots jsonb`, `retraits jsonb` |

`reference` consolidates six of the mockup's loose maps (`S.emplacements`, `S.ruptures`,
`S.derniersSachets`, `S.aRecommander`, `S.optionsSmallBud`, `S.promos`) into one row per
Réf. CBDOO. Stock in grams is **never stored**; it is `sum(mouvement.grammes)` signed by
type, exposed through a view `v_stock_ref` and unit-tested in `src/domain/stock.ts`.

**Cross-cutting**

| Table | Columns |
|---|---|
| `journal` | `id bigserial pk`, `qui role_app`, `quand date`, `heure time`, `objet text`, `quoi text`, `ancienne text`, `nouvelle text`, `col text` (spec step number), `cmd_id text`, `reception_id text`, `ligne_id uuid` |
| `tache` | `id uuid pk`, `pour role_app not null`, `titre text not null`, `type text not null`, `cmd_id text`, `ligne_id uuid`, `reception_id text`, `ref text`, `lien jsonb`, `date date`, `heure time`, `ouverte bool default true`, `retiree_le date`, `raison text` |
| `notification` | `id uuid pk`, `col text`, `canal text`, `mention text[]`, `titre text`, `lignes text[]`, `cmd_id text`, `ligne_id uuid`, `reception_id text`, `pour role_app`, `pour2 role_app`, `tache_titre text`, `tache_type text`, `driver text default 'log'`, `sent_at timestamptz`, `erreur text` |
| `action_log` | `id bigserial pk`, `acteur uuid references profil`, `acteur_role role_app`, `action text`, `scope_type text`, `scope_id text`, `scope_version int`, `inverse jsonb`, `externe text`, `annule_le timestamptz`, `annule_par uuid` |

The mockup's `S.slack` array becomes `notification`, a real outbox. `journal.col` carries
the spec step number, which is how a row in the database traces back to a numbered step in
`phase-a-crm-horizontal-v2-58-2.html`.

### 1.3 Indexes

```sql
create index on ligne (cmd_id);
create index on reception (cmd_id);
create index on avoir (cmd_id);
create index on mouvement (ref_cbdoo, date);
create index on mouvement (sachet_id);
create index on vente (ref_cbdoo, date);
create index on sachet (ligne_id);
create index on sachet (ref_cbdoo, lieu);
create index on journal (cmd_id, id desc);
create index on journal (qui, id desc);
create index on echantillon (reception_id);
create index on action_log (acteur, id desc) where annule_le is null;
create index on commande (statut) where statut <> 'Clôturée';

-- the structural task dedupe the brief asks for, enforced by the database
create unique index tache_ouverte_unique on tache
  (pour, type, coalesce(cmd_id,''), coalesce(ligne_id::text,''),
   coalesce(reception_id,''), coalesce(ref,''))
  where ouverte;
```

That last index is the replacement for `pushTache`'s string-equality dedupe on `titre`.
Task creation becomes `insert ... on conflict do nothing`, and "never two identical open
tasks for one person" stops being a convention and becomes an invariant.

### 1.4 The 41 numbered fields, mapped

| # | Field as written in the spec | Column |
|---|---|---|
| 1 | Date création ligne | `ligne.date_creation_ligne` |
| 2 | Type produit | `ligne.type_produit` |
| 3 | Réf. Fournisseur | `ligne.ref_fournisseur` |
| 4 | Quantité reçue (kg) | `ligne.quantite_recue_kg` |
| 5 | Batch | `ligne.batch`, denormalised onto `sachet.batch`, `mouvement.batch` |
| 6 | Réf. CBDOO | `ligne.ref_cbdoo`, `reference.ref_cbdoo`, `sachet.ref_cbdoo`, `mouvement.ref_cbdoo`, `vente.ref_cbdoo` |
| 7 | Fournisseur | `commande.fournisseur_id`, `reception.fournisseur_id` -> `fournisseur` |
| 8 | Transporteur | `reception.transporteur` |
| 9 | Date facture | `commande.date_facture` |
| 10 | Facture présente | `commande.facture_presente` **and** `ligne.facture_presente` (see conflict C4) |
| 11 | Facture (fichier) | `commande.facture_fichier` |
| 12 | Prix d'achat / g | `ligne.prix_achat_g` |
| 13 | Prêt à produire ? | `ligne.pret_a_produire` |
| 14 | Statut commande | `commande.statut` |
| 15 | Quantité manquante (kg) | `ligne.quantite_manquante_kg` (generated, never written by hand) |
| 16 | Analyse fournisseur (fichier) | `ligne.analyse_fichier` |
| 17 | Commentaire | `ligne.commentaire`, `ligne.commentaire_lukasz`, `ligne.sachets_com`, `mouvement.commentaire`, `echantillon.commentaire` |
| 18 | Devis (fichier) | `commande.devis_fichier` |
| 19 | Nouveau produit | `ligne.nouveau` |
| 20 | Catégorie de prix | `ligne.categorie` |
| 21 | Analyse Fournisseur OK ? | `ligne.analyse` |
| 22 | Montant | `commande.montant` |
| 23 | Quantité commandée (kg) | `ligne.quantite_kg` |
| 30 | Date réception | `reception.date_reception` |
| 31 | Photo étiquette d'expédition | `reception.photo_etiquette` |
| 32 | Colis abîmé | `reception.colis_abime` + `reception.photo_carton` |
| 33 | Expéditeur | `reception.expediteur`, matched against `fournisseur.expediteurs[]` |
| 35 | Vidéo | `reception.video` |
| 36 | Présent / absent | `ligne.presence` |
| 37 | Photos échantillons | `reception.photos_echantillons` (no-order path), `reception.ech_colis` (in-order path) |
| 38 | Photo produit ouvert | `ligne.photo_produit` |
| 40 | Grammage sachet | `ligne.grammage_sachet`, frozen per bag as `sachet.poids_g` |
| 41 | Sachet | the `sachet` table |
| 42 | Caractéristiques | `ligne.caracteristiques` jsonb, 5 keys from `CARACS` |
| 43 | Nom proposé | `ligne.nom_propose_id` -> `nom_propose` |
| 44 | Message dans le Thread Slack produit | `fiche_produit.thread` + `notification` rows carrying that thread |
| 47 | N° commande | `commande.id` |
| 48 | N° réception | `reception.id` |
| 49 | Zone Déposer la preuve de virement | `commande.preuve_virement` |
| 50 | Prix de vente | `fiche_produit.prix` jsonb, one key per `VARIATIONS` size |
| 51 | Avoir (fichier) | `avoir.fichier` (+ `montant`, `motif`, `date`) |

**Dictionary correction to carry back to Lukasz.** `docs/dictionary.md` labels both 3 and
7 "Fournisseur" and flags it as the first thing to ask about. The phase A data table
settles it: 3 is **Réf. Fournisseur**, the supplier's own product reference on a line, and
7 is the **Fournisseur** entity. They are unrelated. Schema built on that reading.

### 1.5 Numbers with no field, and fields with no number

**Ten numbers are never referenced anywhere in the spec: 24, 25, 26, 27, 28, 29, 34, 39,
45, 46.** They get no column. Either they were retired or the legend was never written.
This stays on the ask-Lukasz list.

**Fields that exist in the flow but carry no number.** These are named here so nobody
thinks they were missed:

| Field | Column | Written at step |
|---|---|---|
| IBAN lu sur le devis | `commande.iban_lu` | 3 |
| 4 cases de vérification (Prix, TVA, Fournisseur, IBAN) | `commande.cases` | 8 |
| 3 comparaisons automatiques | `commande.comparaisons` | 6, recomputed at 10 |
| Problème signalé (case, commentaire, date, par) | `commande.probleme` | 9, 10 |
| Date paiement / payé par | `commande.date_paiement`, `paye_par` | 13 |
| Livraison attendue | `commande.livraison_attendue` | 14 (payment + 7 fixed days) |
| Tracking (texte ou capture) | `commande.tracking`, `tracking_capture` | 18 |
| Résultat double check | `commande.double_check`, `ligne.double_check` | 21 |
| Montant net | derived: `montant - sum(avoir.montant)` | 23 |
| Checklist qualité (12 / 11 réponses) | `ligne.checklist` | 43, 56 |
| Différence entre sachets fournisseur | `ligne.sachets_diff`, `ligne.sachets_com` | 44, 57 |
| Motifs du verdict | `ligne.motifs` | 46, 47, 65, 66 |
| Répartition local / box | `ligne.repartition` | 94 |
| Lien fiche WordPress / ID WooCommerce | `fiche_produit.lien_wp`, `id_woo` | 84 |
| Résultat vérif IA description | `fiche_produit.verif_ia` | 85 |
| Résultat du second contrôle IA (7 points) | `fiche_produit.controle2` | 92 |
| Emplacement local par Réf. CBDOO | `reference.emplacement` | 94, 95 |
| Emplacement au box par Sachet | `sachet.emplacement` | 98 (blocked on LU-06) |
| Vitesse de vente, jours restants, rupture estimée | derived in `src/domain/stock.ts` | 106 |
| Small bud (g) / trim (g) | `sachet` rows with `special` set, `fin_de_sachet.small_g/trim_g` | 102, 105 |
| Écart au "Oui" | `fin_de_sachet.ecart_g` | 101, 102 (logged, no alert, LU-19) |
| Composition des Box produit, datée | `box_composition` | 109 |
| Plan du box imprimé | `plan_box` | 97, 111 |
| Drapeaux variété (derniers sachets, rupture, coupée, remise en ligne) | `reference.*_le` | 113, 114, 115, 116 |
| N° commande site, grammes vendus | `vente.num_site`, `vente.grammes` | 100 |

### 1.6 RLS model

Three `stable security definer` helpers in schema `app`:

```sql
create function app.role() returns role_app language sql stable as
  $$ select role from public.profil where id = auth.uid() $$;

create function app.niveau(ecran char) returns niveau_acces language sql stable as
  $$ select coalesce((select niveau from public.acces a
                      where a.ecran = $1 and a.role = app.role()), 'rien') $$;

create function app.peut_voir(ecran char) returns bool language sql stable as
  $$ select app.role() = 'Admin' or app.niveau($1) in ('voir','modifier') $$;

create function app.peut_modifier(ecran char) returns bool language sql stable as
  $$ select app.role() = 'Admin' or app.niveau($1) = 'modifier' $$;
```

Admin short-circuits to true in both, which is the "Admin can click everything" rule, and
`acces` has a trigger refusing any update to an `Admin` row, which is "Admin's own row is
immutable". The matrix is data, not a compile-time constant, so screen S editing it takes
effect on the next query with no deploy.

Policy per table, `authenticated` role only, RLS forced on every table:

| Table | select | insert / update / delete |
|---|---|---|
| `commande` | `peut_voir('A') or peut_voir('C')` | `peut_modifier('C')` |
| `ligne` | same as `commande` | `peut_modifier('C') or peut_modifier('H')` |
| `avoir` | `peut_voir('C')` | `peut_modifier('C')` |
| `fournisseur` | `peut_voir('D') or peut_voir('C')` | `peut_modifier('D')` |
| `reception` | `peut_voir('F') or peut_voir('G')` | `peut_modifier('F') or peut_modifier('G')` |
| `echantillon` | `peut_voir('G')` | `peut_modifier('G')`, insert only through the step-79 RPC |
| `nom_propose` | `peut_voir('O')` | `peut_modifier('O')` |
| `fiche_produit` | `peut_voir('K')` | `peut_modifier('K')` |
| `sachet` | `peut_voir('L') or peut_voir('M') or peut_voir('J')` | `peut_modifier('J') or peut_modifier('M')` |
| `mouvement` | `peut_voir('N') or peut_voir('L')` | `peut_modifier('N')`, plus RPC-only inserts for scans |
| `vente` | `peut_voir('L')` | service role only (webhook) |
| `reference`, `fin_de_sachet`, `plan_box` | `peut_voir('L')` | `peut_modifier('L') or peut_modifier('M')` |
| `box_produit`, `box_composition` | `peut_voir('P')` | `peut_modifier('P')` |
| `tache` | `pour = app.role() or app.role() in ('Lukasz','Admin')` | update `ouverte` only, own rows or Admin |
| `journal` | `app.role() in ('Lukasz','Admin')` | insert: none (triggers / RPC under `security definer` only). No update, no delete, ever. |
| `notification` | `app.role() = 'Admin'` | service role only |
| `acces` | `peut_voir('S')` | `peut_modifier('S')` and `role <> 'Admin'` |
| `profil` | all authenticated | none |
| `action_log` | `acteur = auth.uid() or app.role() = 'Admin'` | RPC only |

`journal` being append-only with no update or delete policy is what makes "Journal records
every change" defensible rather than decorative.

**The one thing RLS cannot do, stated honestly.** The `attenteDe()` rule hides *fields*
(files, who, when, amounts) from LUMECAV and Gauthier, and only on steps that are not
theirs. That is column-level, row-dependent and role-dependent at once. Postgres
column privileges are granted to database roles, and Supabase puts every logged-in user on
the single `authenticated` role, so column grants cannot vary by app role.

Resolution: **LUMECAV and Gauthier get no direct `select` on `commande`, `ligne`, `avoir`
or `fiche_produit` at all.** Their policy is `peut_voir('C')`, which `accesDefaut()`
already grants LUMECAV as `voir` and Gauthier as `rien`; we tighten LUMECAV's to exclude
the amount columns by routing them through an RPC instead. They read orders exclusively
through `parcours_etapes(p_id text)`, a `security definer` Edge Function + RPC pair that
runs `src/domain/parcours.ts`, applies `externe = ['LUMECAV','Gauthier'].includes(role) &&
!peutAgir`, and returns a step bar with `attenteDe(qui2)` and nothing else for steps that
are not theirs. No file name, no actor, no date, no amount, no `Corriger cette étape`
descriptor. The client cannot render what the server did not send.

Everything else (Colis list, Scan, Stock, Étiquettes) is already scoped to screens LUMECAV
legitimately owns, so ordinary RLS covers it.

---

## 2. Routes and component tree

React Router, one route per mockup screen letter. The letter stays visible in the UI
header exactly as the mockup prints it (`<span class="let">U ·</span>`), so screens remain
identifiable against the spec.

| Letter | Route | Component | Standalone | Embedded in U |
|---|---|---|---|---|
| A | `/commandes` | `screens/commandes/Commandes.tsx` | yes | no |
| B | `/parcours/nouvelle` | `screens/commandes/NouvelleCommande.tsx` | no | yes (U forces it) |
| C | `/commandes/:cmdId` | `screens/commandes/FicheCommande.tsx` | yes | yes |
| D | `/fournisseurs` | `screens/commandes/Fournisseurs.tsx` | yes | no |
| E | `/commandes-attendues` | `screens/reception/CommandesAttendues.tsx` | yes | yes |
| F | `/receptions` | `screens/reception/Receptions.tsx` | yes | yes |
| G | `/receptions/:recId` | `screens/reception/ReceptionCommande.tsx` | yes | yes |
| H | `/controle/:ligneId` | `screens/reception/ControleQualite.tsx` | yes | yes |
| I | `/litiges` | `screens/reception/Litiges.tsx` | yes | yes |
| J | `/etiquettes/:ligneId` | `screens/reception/Etiquettes.tsx` | yes | yes |
| O | `/noms` | `screens/reception/NomsProposes.tsx` | yes | yes |
| K | `/produits` | `screens/produits/FichesProduit.tsx` | yes | yes |
| L | `/stock` | `screens/stock/Stock.tsx` | yes | no |
| M | `/scan` | `screens/stock/Scan.tsx` | yes | no |
| N | `/mouvements` | `screens/stock/Mouvements.tsx` | yes | no |
| P | `/box-produits` | `screens/stock/BoxProduits.tsx` | yes | no |
| Q | `/mon-poste` | `screens/transverse/MonPoste.tsx` | yes | no |
| R | `/journal` | `screens/transverse/Journal.tsx` | yes | no |
| S | `/acces` | `screens/transverse/Acces.tsx` | yes | no |
| T | `/suivi`, `/suivi/:cmdId` | `screens/transverse/Suivi.tsx` | yes | no |
| U | `/parcours`, `/parcours/:id`, `/parcours/:id/etape/:idx` | `screens/transverse/Parcours.tsx` | yes | n/a |

Every screen that U can embed takes `{ embedded?: boolean }`. Embedded mode drops its own
header and back button, because U supplies them. This is the direct equivalent of the
mockup's `S.ui.dansParcours` flag.

`etape/:idx` in the URL replaces `S.ui.uStep[cmdId]`. A bare `/parcours/:id` runs
`indexU()`: first yellow step the connected person can act on, else the first yellow step
overall, else the first unfinished step, else the last. Identical order to the mockup.

Shell (owned by wave 1):

```
App
├─ AuthGate                      redirect to /login when signed out
├─ Layout
│  ├─ TopBar                     title, role badge, date, "Retour" undo button
│  ├─ Nav                        ECRANS_ACCES filtered by peutVoir(), badge on Q
│  └─ <Outlet/>
└─ Toast
```

Shared primitives in `src/components/` (all from the mockup's CSS classes): `Btn` (`.btn`,
`.btn.sec`, `.btn.big`, `.btn.danger`, disabled with a `.why` reason line), `Block`,
`Pill`, `Dot` (`ok` / `cur` / `warn` / plain), `Who` (role chip in `ROLE_COLOR`),
`Table`, `Field`, `FileField`, `Kanban`, `Row` (`.rrow`), `Empty`, `AttenteDe`,
`EnAttenteDeLukasz`.

Tailwind theme: the mockup's `:root` block lifted verbatim into `tailwind.config.ts`
(`--bg #f4f6f3`, `--card #ffffff`, `--ink #1f2a1e`, `--muted #66715f`, `--line #dde3d8`,
per-role colours, `--orange #d9822b` + `--orange-bg #fff3e4`, `--ok #2e7d4f` +
`--ok-bg #e8f3ec`, `--btn #fff3b8` + `--btn-line #e0c65a` + `--btn-hover #ffec95` +
`--btn-ink #3d3100`, `--sel`, `--next`, `--pill`, `--sim`, `--data`). Font: Archivo 400 /
500 / 600 / 800, self-hosted so the app works offline and on a VPS with no Google Fonts
call. Base size 14px, line-height 1.45, same as the mockup. `--btn` pale yellow is the
"do this now" colour and `--sel` light green is "already done": colour is state, so those
two tokens are load-bearing, not decoration.

No component library. Nothing here needs one.

---

## 3. State machines: where they live and how reverses are enforced

**Where.** Transition *rules* live in `src/domain/` as pure predicates. Transition
*execution* lives in Postgres functions called over RPC, one per user-visible action, named
after the mockup's action (`c_verifie`, `c_payer`, `c_expedier`, `relier`,
`h_valider_controle`, `i_trancher`, `k_nom_valide`, ...). The client never `UPDATE`s a
status column directly; RLS grants update on the status columns to nobody. This is what
makes a reverse enforceable: there is exactly one door.

Each RPC, in one transaction:

1. `select ... for update` the aggregate row, read `version`
2. assert the guard (source status, prerequisites, caller's role in the step's `qui2`)
3. write the fields
4. `version = version + 1`
5. insert `journal` rows with `col` set to the spec step number
6. insert `notification` rows, and `tache` rows via `insert ... on conflict do nothing`
7. insert one `action_log` row carrying the `inverse` patch and, if step 6 produced an
   outward-facing effect, `externe`

**Order status** (`statut_commande`)

| From to To | Forward RPC | Reverse RPC | Reverse guard |
|---|---|---|---|
| (none) to `Devis reçu` | `b1_creer` | none | cancel and recreate only |
| `Devis reçu` to `Vérifié` | `c_verifie` | `c_corriger_verif` | `statut = 'Vérifié'` |
| `Vérifié` to `Payé` | `c_payer` | `c_corriger_paiement` | `statut = 'Payé'` and no reception linked |
| `Payé` to `Expédié` | `c_expedier` | `c_corriger_expedition` | `statut = 'Expédié'` and no reception linked |
| `Expédié` / `Payé` to `Réception en cours` | `relier` | `relier_corriger` | reception has no `ech_colis` and no line touched |
| `Réception en cours` to `Clôturée` | `verifier_cloture` (automatic) | none | line-level corrections only |
| to `Annulée` | `c_annuler` | none | only while status is at most `Vérifié` |

`Expédié` is optional and never yellow: `dispoDe` returns `false` for `kind:'expedition'`
unconditionally, and the step renders grey with `sautee: true` when
`!expedie_le && receptions.length > 0`. This is the mockup's exact logic and it is in
`parcours.ts`, tested.

`verifier_cloture` gates on: every line settled (`Prêt à produire`, `Retour fournisseur` or
`Pas reçu`, none left in `Problème fournisseur`), no batch missing its Réf. CBDOO, every
new product that is `Prêt à produire` at `En ligne` or `Terminé`, **and every reception
with `ech_eval_attendue(r)` having `ech_eval_le` set**. Step 79 is a hard gate, enforced in
the closing function, not in the UI.

Cancellation and correction use genuinely different anchors (`statut <= Vérifié` versus
`no reception linked`). Two separate guards, never conflated. Phase A doc flags this
explicitly and it is easy to get wrong.

**Product sheet status** (`statut_fiche`)

| From to To | Forward | Reverse | Reverse guard |
|---|---|---|---|
| `Caractéristiques remplies` to `Nom validé` | `k_nom_valide` (col 74) | `k_corriger_nom` | sheet not yet written |
| `Nom validé` to `Fiche rédigée` | `k_fiche_redigee` (84) | `k_corriger_fiche` | exact status match |
| `Fiche rédigée` to `Photos OK` | `k_photos_ok` (86) | `k_corriger_photos` | `prix_etat = 'à proposer'` |
| `Photos OK` to `En ligne` | `k_en_ligne` (89) | none | requires `prix_etat = 'validé'` |
| `En ligne` to `Terminé` | `k_termine` (91) | none | |
| `prix_etat`: `à proposer` to `proposé` | `k_proposer_prix` (87) | `k_corriger_prix_proposes` | |
| `prix_etat`: `proposé` to `validé` | `k_valider_prix` (88) | `k_corriger_prix_valides` | not yet live; reopens Lukasz's `prix_valider` task |

The mockup writes these five reverses as five hand-copied functions with duplicated guard
logic, and its own developer map flags that as a maintenance risk. We write one
`k_corriger_fiche(ligne_id, cible statut_fiche)` that reads the guard table, so a sixth
status is a data change rather than a sixth function.

**Line verdict** (`pret_a_produire`) is computed, never typed. `verdict(ligne)` in
`src/domain/verdict.ts`: present, `quantite_recue >= quantite` with zero tolerance, all 12
(or 11) checklist answers at their expected value, and no inter-bag difference. All true
gives `Prêt à produire` (steps 46 / 65), any one false gives `Litige` (47 / 66) with the
failing conditions in `motifs`. Lukasz's arbitration (48 / 67) overwrites it with
`Prêt à produire`, `Problème fournisseur` or `Retour fournisseur`, correctable until
labels are printed.

**Sachet lieu**: `Au box` at label print (96), `En stock local` on a scan (95 or 112, the
same RPC with a different entry context, since step 112 is a stated duplicate of 95),
`Vide` on an empty scan (102). Every transition writes paired movements so total stock is
unchanged by a transfer.

---

## 4. Undo and correction, server side

Two mechanisms, deliberately different, exactly as the spec has them.

### 4.1 "Retour", the global undo button

Top right of every screen. The mockup snapshots `JSON.stringify(S)` into a module array
that dies on reload, checks ownership against a mutable UI dropdown, and infers "something
left the building" by diffing two counters after the fact. All three are browser-demo
shortcuts. Our version:

**Storage.** `action_log`, durable, per authenticated user, survives reload and reconnect.
No full-state clone: each row carries a narrow `inverse` patch written by the mutation that
knows what it changed.

```json
{
  "table": "commande",
  "id": "CMD-2026-014",
  "set": { "statut": "Vérifié", "date_paiement": null, "paye_par": null,
           "preuve_virement": null, "livraison_attendue": null },
  "aussi": [{ "table": "ligne", "where": {"cmd_id":"CMD-2026-014"},
              "set": {"date_creation_ligne": null, "facture_presente": null} }],
  "taches_fermer": [{"type":"colis","cmd_id":"CMD-2026-014"}],
  "taches_rouvrir": []
}
```

One generic applier, `app.appliquer_inverse(jsonb)`, handles every shape. Not forty
hand-written reversers.

**`externe` is first class.** The function that queues a `notification` or creates
`sachet` rows for printed labels sets `action_log.externe` to the reason string in the same
transaction (`'un message Slack est parti'`, `'des étiquettes sont imprimées'`). It is not
inferred by diffing counters afterwards, so a future side effect (an email, a webhook, a
WooCommerce write) is irreversible by construction rather than by someone remembering to
extend a diff.

**`retour()` RPC**, in one transaction:

1. newest `action_log` row where `acteur = auth.uid()` and `annule_le is null`.
   None: `Rien à annuler`.
2. `externe` set: `Impossible: {externe}`.
3. `select ... for update` the scope row. If `scope.version <> action.scope_version + 1`:
   `Impossible: quelqu'un d'autre a agi depuis`. **This is the real fix for the race the
   mockup cannot handle**: two users both passing an in-memory "nobody else acted" check
   before either commits. The version compare happens under the row lock.
4. Any `journal` row on the same scope, after this action, whose `qui` is neither the
   actor's role nor `Automatique`: same refusal. Keeps the mockup's stated rule as well as
   the structural one.
5. Apply `inverse`, bump `version`, close and reopen the listed tasks.
6. `journal` row: objet `Retour`, quoi `Dernière action annulée`, nouvelle = the summary of
   what was rolled back. Undo is itself journaled, as the spec requires.
7. `annule_le = now()`.

**Button state.** `retour_etat()` returns `{ actif, raison, label }` computed by the same
checks, so the disabled button carries the reason, which is what the spec asks for. Never
guessed client side.

**Two intentional divergences from the mockup, both in the brief.** Ownership keys on
`auth.uid()`, not a dropdown, so switching role cannot bypass it. The stack survives
reload. The app is therefore stricter than the mockup here, on purpose.

**Scope.** Only mutating button clicks are undoable. Typing in a field and changing a
select are not, matching `act.viaClic` and the spec's own wording ("undoes the connected
person's last click"). Every field edit is a local draft; the commit button is the RPC.

### 4.2 "Corriger cette étape", per-step correction

Not a stack. It reads the **current** state of one order, line, reception or sheet and
offers a narrow compensating action for as long as the next step has not started. It is
**not** blocked by a Slack having gone out and **not** blocked by another actor having
acted since. Only by the pipeline moving on.

`correction_pour(step)` is a pure function in `src/domain/parcours.ts`, a direct port of
`correctionU`, returning `{act, args, qui} | null`. It is evaluated in two places for two
different jobs:

- client, to decide whether to draw the button,
- inside each `*_corriger_*` RPC, to refuse the call if the guard no longer holds.

Same code, so the button and the server can never disagree.

The 13 correctable states (from `docs/phases/mockup-maquette-31.md` section 6), each with
its guard:

| kind | Guard | RPC |
|---|---|---|
| `fournisseur` | `statut = 'Devis reçu'` | `c_corriger_fournisseur` |
| `lignes` | `statut = 'Devis reçu'` | `c_corriger_lignes` |
| `verif` | `statut = 'Vérifié'` | `c_corriger_verif` |
| `paiement` | `statut = 'Payé'` and no reception | `c_corriger_paiement` |
| `expedition` | `statut = 'Expédié'` and no reception | `c_corriger_expedition` |
| `colis` | reception has `cmd_id`, no `ech_colis`, no line with `presence` or `pret_a_produire` | `relier_corriger` |
| `controle` | line controlled, no labels printed, no `litige_tranche_le`, no `fiche_produit` | `h_corriger_controle` |
| `litige` | `litige_tranche_le` set, no labels printed, order not `Clôturée` | `i_corriger` |
| `fiche` / Nom validé | sheet at `Nom validé` | `k_corriger_fiche(ligne, 'Caractéristiques remplies')` |
| `fiche` / Fiche rédigée | sheet at `Fiche rédigée` | `k_corriger_fiche(ligne, 'Nom validé')` |
| `fiche` / Photos OK | sheet at `Photos OK`, `prix_etat = 'à proposer'` | `k_corriger_fiche(ligne, 'Fiche rédigée')` |
| `fiche` / Prix proposés | `prix_etat = 'proposé'` | `k_corriger_prix_proposes` |
| `fiche` / Prix validés | `prix_etat = 'validé'`, not live | `k_corriger_prix_valides`, reopens Lukasz's task |

Plus the Scan exception the spec calls out by name: the last bag's Oui/Non answer on screen
M is corrected the same way, `m_corriger_dernier_oui`, guarded on nothing having been
scanned since, undoing the small-bud and trim entries, the group closure and its movements.

Every correction calls the task closer with a structural filter, and the two that the
mockup reopens a prior task for (`i_corriger`, `k_corriger_prix_valides`) do so through the
same `on conflict do nothing` insert, so reopening cannot duplicate.

**Steps with no correction path**, matching the mockup exactly, and worth naming because
each is a real gap rather than an oversight on our side: the opening video, présent /
absent, and sample evaluation (step 79). Step 79 is the sharpest one, because
`verifier_cloture` now hard-gates on it, so a typo caught after the Slack has no in-app
fix. Flagged for Lukasz in section 9.

**`externe` for corrections.** They write to `journal` and to `tache`, never to
`notification`, so they leave `action_log.externe` null and remain undoable by `retour()`.
Same as the mockup.

---

## 5. "Mon poste": task rules

A task exists only when the person must click in the CRM or decide. An informational Slack
creates none. The rule is enforced structurally, as in the mockup: a `notification` row
with no `pour` produces no `tache`, so the three named informational messages (parcel on
the way at step 18, new product received at 31, name validated at 74) simply omit `pour`.
No separate boolean anybody can forget to set.

Dedupe is the partial unique index from section 1.3, keyed on
`(pour, type, cmd_id, ligne_id, reception_id, ref)` where `ouverte`. Structural, not title
string equality. This is a named divergence from the mockup and an improvement the brief
asks for.

Tasks are never deleted. `ouverte = false` with `retiree_le` and `raison`, and every
closure writes a `journal` row attributed to `Automatique`, exactly as `retirerTaches`
does.

Card layout: supplier large, title, short number (`CMD-014`), no date, most recent on top.
Clicking opens the Parcours on the relevant yellow step via the stored `lien` jsonb
(`{screen, arg}` becoming `{route, params, etape}`).

**Known spec conflict carried forward, not resolved.** Step 24's retard reminder says it
creates a new task at every relance, every 2 days. The global rule says never two identical
open tasks. The unique index makes the second insert a no-op, which is the reading that
satisfies the global rule. Flagged in section 9 as C5.

---

## 6. Adapters and stubs

All three behind an interface in `src/adapters/`, selected by an env var, so swapping the
local driver for a real one on the VPS is a config change.

**Notifications.** `notification` table plus
`NotificationDriver { send(n: Notification): Promise<void> }`. Local driver `LogDriver`
writes `sent_at` and logs to console. The insert happens inside the mutation transaction,
delivery is separate, so a Slack outage can never roll back a business write. The mockup
has 33 `slack()` call sites; all 33 become rows with their `col` (spec step number),
`canal`, `mention[]`, `titre`, `lignes[]` preserved verbatim so a future `SlackDriver`
renders them without touching call sites. `SLACK_DRIVER=log|slack`.

**Files and photos.** Supabase Storage, one bucket `fichiers`, path
`{entity}/{id}/{field}/{filename}` (`commande/CMD-2026-014/devis/Devis_GV.pdf`). Behind
`StorageAdapter { upload, url, remove }`. Columns store the storage path, never a URL, so
the base URL is an env var. Drive and WordPress photo transfer stay stubbed (LU-20).
Videos go through the same adapter; step 33's opening video is a phone recording uploaded
through the CRM, never by hand. `STORAGE_DRIVER=supabase|drive`.

**WordPress.** `WordPressDriver { resolveProductId(url): Promise<string|null> }`. Local
no-op driver ports `idWooDepuisLien`, matching the `cbdoo.fr/produit/...` pattern and
returning a deterministic fake ID, so step 84's "the CRM refuses if the link does not
resolve" branch is testable offline. The spec never has the CRM write to WordPress, only
read, so the interface has no publish method. Adding one later would be a new
capability, not a missing implementation. `WP_DRIVER=noop|woocommerce`.

**AI reads** (steps 3, 4, 21, 29, 85, 92). Same treatment:
`AiDriver { lireDevis, lireFacture, lireEtiquette, verifierDescription, controleFinal }`,
local driver returns the mockup's canned `FICHIERS` and `PHOTOS_ETIQ` fixtures so the demo
flows work end to end with no API key. Not in the brief's stub list, but it is the same
seam and the demo does not run without it.

**Scheduled jobs** (steps 24, 25, 93, 106, 107, 108, 113). The spec names n8n. Locally
these are one `pg_cron` entry per job calling a Postgres function, plus a manual
"jour suivant" button in dev that ports the mockup's `nextDay()` so a reviewer can walk the
reminders without waiting a day. On the VPS the same functions are callable by n8n over
RPC. The business logic lives in the database either way.

---

## 7. Local dev runbook

**Prerequisites**

- Node 20+ and npm
- Docker Desktop running (Supabase CLI starts Postgres, GoTrue, Storage, Realtime, Kong
  and Studio as containers). Windows: WSL2 backend.
- No account, no API key, no paid service. Nothing reaches the internet except
  `npm install`.

**First run**

```bash
npm install
npx supabase init
npx supabase start
npm run db:reset
npm run dev
```

`supabase start` prints the API URL, anon key and service-role key. They go into
`.env.local` (gitignored), with `.env.example` committed:

```
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_ANON_KEY=...
VITE_SLACK_DRIVER=log
VITE_STORAGE_DRIVER=supabase
VITE_WP_DRIVER=noop
VITE_AI_DRIVER=fixtures
```

Ports: app `5173`, API `54321`, Postgres `54322`, Studio `54323`, Inbucket `54324`.

**npm scripts**

| Script | Does |
|---|---|
| `dev` | Vite dev server |
| `db:reset` | `supabase db reset`: drop, replay every migration, run `seed.sql` |
| `db:diff` | `supabase db diff -f <name>`: capture a Studio change as a migration |
| `db:types` | `supabase gen types typescript --local > src/lib/types.generated.ts` |
| `typecheck` | `tsc --noEmit` |
| `test` | `vitest run` |
| `lint` | `eslint .` |
| `verify` | all four of the above, in order. This is the wave gate. |

**Reset.** `npm run db:reset` for data. `npx supabase stop --no-backup && npx supabase
start` for a clean container set. Never edit a migration that has been committed; add a
new one.

**Six seeded accounts**, one per role, password `lumecav` in local only:
`lukasz@lumecav.local`, `karol@`, `lumecav@`, `gauthier@`, `jay@`, `admin@`. The mockup's
role dropdown becomes a dev-only quick switcher that signs in as the chosen account, so
role is an authenticated identity and never a mutable UI field. See assumption A2.

**Portability to the VPS.** Same containers, same migrations, same seed (minus demo data).
Only the env vars change: real URL and keys, `SLACK_DRIVER=slack`, TLS in front. No code
change, no deploy config written now.

---

## 8. Agent split, build order, file ownership

Rule: within a wave, no two agents may open the same file. Ownership below is exhaustive.
An agent that needs a change in a file it does not own reports it instead of editing.

**Second rule, learned the hard way in Wave 2: disjoint files are not enough. The database
is a shared mutable resource and only the orchestrator may write to it.**

File ownership stops two agents editing one file. It does nothing about two agents running
`supabase db reset` against the same Postgres instance at the same time, which is exactly
what happened in Wave 2: two concurrent resets raced, one lost the `schema_migrations`
primary key, and the local database was briefly left with no schema at all. It recovered,
and no agent's work was lost, but the failure mode was invisible in the ownership table
because no file was contended.

For every wave from here:

- **No agent runs `supabase db reset`, `supabase start` or `supabase stop`.** Those are
  orchestrator-only. An agent that needs its migration re-applied asks, and the
  orchestrator runs one serialized reset and reports the result.
- **Reading is always free.** `docker exec -i supabase_db_Lumecav psql -U postgres -d
  postgres -c "..."` never mutates shared state.
- **An agent iterates on its own migration in isolation**, which is faster than a reset
  anyway:
  `docker exec -i supabase_db_Lumecav psql -U postgres -d postgres -v ON_ERROR_STOP=1 -f - < supabase/migrations/<its own file>.sql`
  Because every RPC migration contains only `create or replace function` and `grant`
  statements, re-running one is idempotent and touches nobody else's objects. It errors on
  a `create table` or `alter type`, which is a useful check that the file stayed in its
  lane.

The same reasoning applies to any other single shared resource a wave introduces: a dev
server port, a storage bucket, a generated file. Serialize it through the orchestrator
rather than trusting four agents to take turns.

### Wave 1, sequential, blocks everything

**1a. `supabase-schema-architect`**

Owns: `supabase/**` (`config.toml`, all `migrations/*.sql`, `seed.sql`),
`src/lib/types.generated.ts`.
Delivers: enums, 24 tables, indexes, the `app.*` helpers, RLS on every table, the
append-only `journal` policy, the `tache` partial unique index, the `acces` Admin trigger,
seed data ported from `seed()` + `seedStock()` (CMD-2026-009 to 013, four stocked
references, the Box Découverte bundle, `TARMAC-SB` small-bud bag), six auth users.
Gate: `npm run db:reset` clean, `npm run db:types` produces a file that typechecks.

**1b. `oh-my-claudecode:executor`**

Owns: repo root config (`package.json`, `vite.config.ts`, `tsconfig.json`,
`tailwind.config.ts`, `eslint.config.js`, `.env.example`, `.gitignore`), `src/main.tsx`,
`src/App.tsx`, `src/router.tsx`, `src/lib/supabase.ts`, `src/lib/queryClient.ts`,
`src/components/**`, `src/adapters/**`, `src/domain/constants.ts`.
Delivers: Vite + React 18 + TS strict, router with **all 21 routes declared up front**
pointing at lazy imports, layout, nav filtered by `peutVoir`, dev role switcher, Tailwind
theme from the mockup CSS, self-hosted Archivo, shared primitives, notification / storage /
WordPress / AI adapters with their local drivers, `constants.ts` (ROLES, PERSONNES,
ROLE_COLOR, STATUTS, STATUTS_FICHE, CATEGORIES, TYPES, CHECKLIST, CARACS, GRAMMAGE,
MAX_LOCAL, VARIATIONS, TYPES_MVT, JOURS_BOX, FENETRE=30, SEUIL_RISQUE=14, SEUIL_RETARD=2,
MOTIFS_AVOIR, ECH_CHAMPS, ECRANS_ACCES, NIVEAUX).

Declaring every route in wave 1 is what keeps four wave-2 agents out of `router.tsx`.

Note: `COEF_PRIX` is deliberately **not** ported. See conflict C3.

### Wave 2, four agents in parallel, disjoint folders

Each reads only its own phase doc plus the mockup ranges for its screens. Each owns one
screens folder, one hooks file, one migration range for RPCs, and at most one domain file.

| Agent | Screens | Owns | Reads |
|---|---|---|---|
| **Orders** | A B C D (steps 1 to 25) | `src/screens/commandes/**`, `src/hooks/commandes.ts`, `supabase/migrations/02xx_rpc_commandes.sql` | `phase-A-order-and-payment.md` |
| **Reception** | E F G H I J O (26 to 80) | `src/screens/reception/**`, `src/hooks/reception.ts`, `src/domain/verdict.ts`, `supabase/migrations/03xx_rpc_reception.sql` | `phase-B1-*.md`, `phase-B2-*.md` |
| **Produits** | K (81 to 93) | `src/screens/produits/**`, `src/hooks/produits.ts`, `src/domain/prix.ts`, `supabase/migrations/04xx_rpc_produits.sql` | `phase-CD-*.md` steps 81 to 93 |
| **Stock** | L M N P (94 to 116) | `src/screens/stock/**`, `src/hooks/stock.ts`, `src/domain/stock.ts`, `supabase/migrations/05xx_rpc_stock.sql` | `phase-CD-*.md` 94 to 99, `phase-E-*.md` |

Separate migration number ranges mean four agents writing SQL never collide on a filename
and the replay order is deterministic.

Vitest per agent: Reception owns `tests/verdict.test.ts`, Stock owns `tests/stock.test.ts`
(movements sum, vendable, vitesse, rupture estimée, 10 percent and 2-bag alerts,
fin-de-sachet group close and écart, bundle explosion), Produits owns `tests/prix.test.ts`.

### Wave 3, sequential, depends on all of wave 2

**Cross-cutting agent.** Owns `src/screens/transverse/**`, `src/hooks/transverse.ts`,
`src/domain/parcours.ts`, `supabase/functions/parcours/index.ts`,
`supabase/migrations/06xx_rpc_transverse.sql`, `tests/parcours.test.ts`.

Delivers: Q Mon poste, R Journal, S Accès, T Suivi, U Parcours, plus the whole undo and
correction system. `parcours.ts` is the port of `suivi`, `suiviReception`, `dispoDe`,
`prerequisU`, `indexU`, `attenteDe` and `correctionU`. The Edge Function imports it
relatively (`../../../src/domain/parcours.ts`), which Deno resolves directly, so there is
one implementation and no SQL duplicate.

Held to wave 3 because it touches every domain, which is exactly why no wave-2 agent may
open it.

### Wave 4, verification, separate lane

`oh-my-claudecode:code-reviewer`, then `oh-my-claudecode:verifier`. Neither wrote the code.
No self-approval in the same context.

Gate:

- `tsc --noEmit` clean
- `vitest run` green
- `eslint .` clean
- a written screen-by-screen fidelity check, A to U, against the mockup: labels, buttons,
  disabled reasons, column order, colours, and the permission matrix cell by cell
- no em dash in any file the build produced

UI verification reads generated markup, runs the test suite and greps. No Playwright, no
Puppeteer, no headless screenshot loop.

### Commits

`git init` is done. One commit per completed slice, per the brief: wave 1a, wave 1b, then
one per wave-2 agent, then wave 3, then the review pass.

---

## 9. Blockers and unresolved conflicts

### Six deferred decisions: build the seam, show the placeholder

Each gets an `<EnAttenteDeLukasz code="LU-xx" />` panel in the screen that would own it:
an orange bordered block naming the task and what is missing. The data path around it is
built; only the decision is absent.

| Code | Missing | Seam we build | Screen |
|---|---|---|---|
| LU-06 | Box map ("cartographie du box") | `sachet.emplacement` column and `plan_box` exist; the pick sheet prints unsorted with a placeholder where the slot goes | L, M (97, 98, 111) |
| LU-13 | Order export automation | the local-shortfall check is written as a function with no caller and no threshold | L (107) |
| LU-17 | Pricing logic (owner named "Pépé", not in the actor list) | the six `Prix de vente` fields stay empty and hand-typed, with live price-per-gram under each, exactly as step 87 specifies today | K (87) |
| LU-18 | Product swap flow | `remplacement` is a valid `mouvement.type` with no UI to create one | N (101, 103, 104) |
| LU-19 | Shrinkage gap thresholds | `fin_de_sachet.ecart_g` is computed and logged at every "Oui", with no alert, as the spec requires today | M, L (101, 102) |
| LU-20 | Photo and Drive process | `StorageAdapter` is the seam; photos upload to Supabase Storage and stop there, no Drive, no WordPress transfer | G, H, K (77, 78, 86) |

### Conflicts: resolved by Lukasz/Saad on 2026-09-22

**C1. Name choice gated to LUMECAV. RESOLVED: keep LUMECAV.**
`A.hProposerNom` sends the "choisir le nom" task to Gauthier and Slack-mentions Lukasz,
and `accesDefaut('O')` grants Lukasz and Gauthier `modifier` on screen O, but the two
commit buttons in `renderO` ("Choisir ce nom", "Proposer ce nom") are gated
`qui:['LUMECAV']`.
**Decision: the mockup is right. Only LUMECAV commits a name.** Gauthier and Lukasz still
see screen O and still maintain the proposed-names list (step 60), and the task still goes
to Gauthier, but the commit button stays LUMECAV-only. Port `qui:['LUMECAV']` verbatim on
`o_choisir` and `o_proposer`; the RPCs assert `app.role() in ('LUMECAV','Admin')`.

**C2. CRM SAV gated to Jay instead of Karol. RESOLVED: drive it from the access matrix.**
`renderN` gates the CRM SAV block on `S.role==='Jay'||S.role==='Admin'` and `A.nSav()` has
no permission guard at all.
**Decision: no hardcoded role checks anywhere. Every screen and every panel is gated by
`peut_voir` / `peut_modifier` against the `acces` table, so each person sees exactly the
dashboard that is theirs and nothing else.** Concretely:
- the CRM SAV panel renders on `peut_modifier('N')`, never on a role name,
- `n_sav()` asserts `peut_modifier('N')` server side,
- the seeded matrix changes Jay on screen N from `voir` to `modifier`, because phase E
  steps 103 and 104 have Jay entering samples, losses, customer returns and small-bud
  reconditionnement. Karol already has `modifier` and is the actor spec step 101 names.
- This is the only seeded-matrix change against `accesDefaut()`. Everything else is ported
  verbatim, and Lukasz can change any cell at runtime on screen S.

This rule is global, not local to screen N: **wave-2 agents must never write
`role === 'X'` in a permission check.** Use `peutVoir(ecran)` / `peutModifier(ecran)` from
the shared hook, and the step's own `qui2` list for "is this step mine". Grep gate in wave
4: no `role ===` or `role==='` outside `src/lib/acces.ts` and the dev role switcher.

**C3. `COEF_PRIX` is dead. RESOLVED: drop it.**
`const COEF_PRIX={Cher:12,Moyen:10,Destock:8}` has exactly one occurrence in the file, its
own definition, and no pricing function reads it. **Decision: leave it out of
`constants.ts` entirely.** Lukasz is sending a fully updated HTML, and pricing is LU-17
either way. Prices stay hand-typed per step 87.

### Spec-internal contradictions carried into the build, not silently resolved

**C4. `Facture présente` (field 10) has two granularities.** Step 4 writes it at order
level (`Oui`) when an invoice precedes the quote. Step 14 then writes `Non` per line at
payment, with no exclusion for the step-4 path, which would silently overwrite a true
`Oui`. The schema has both columns so nothing is lost, and the payment RPC skips the
per-line reset when `commande.mode = 'Facture'`. That is the least-surprising reading;
confirm it.

**C5. Retard reminders versus the no-duplicate-task rule.** Step 24 says a new task at each
relance, every 2 days. The global rule says never two identical open tasks. The unique
index makes the relance a no-op after the first. Confirm that is what you want, or the
reminder needs its own task type per relance.

**C6. Stock théorique versus stock physique.** Phase E describes two independently
maintained numbers per Réf. CBDOO with no stated rule for which wins, and the only thing
measuring their divergence (the écart at each "Oui") explicitly does not alert (LU-19).
We compute and display both, alerts key off the physical number as the spec says, and
nothing reconciles them. This is a real accounting gap in the spec, not something I can
close from the docs.

**C7. Are steps 81 to 99 on the order's Parcours or a separate track?** Most of phase C and
D live on Produits and Stock screens, yet the numbering presents them as one continuous
sequence. The v58 "several yellow steps at once" rule makes it work either way. The mockup
puts the fiche steps inside `suivi(c)` as order steps, so that is what we port. Noting it
because it is the single place where the spec and a strict reading of "one order, one
screen, in column order" are hardest to reconcile.

**C8. The ribbon is wrong, the cards are right.** Seven of the eight `doublon N` suffixes
in the step-title ribbon are stale after the v56 to v58 renumbering. Wave-2 agents resolve
every cross-reference from the card body, never from the ribbon. Written into each agent's
brief.

---

## 10. Risks and assumptions

**Assumptions I had to make**

- **A1. One Supabase project, local only.** No cloud, no deploy config, no CI. Every
  choice stays docker-compose portable.
- **A2. Role is an authenticated identity.** Six seeded accounts, one per role, and a
  dev-only switcher that re-authenticates. The mockup's mutable `S.role` dropdown is the
  hole its own developer map flags for the undo ownership check, so it cannot survive
  into a multi-user app. Flag if you want the plain dropdown back for demos.
- **A3. Roles are people and there is exactly one of each.** `profil.role` is unique. If
  a second warehouse operator ever exists, that becomes a role-to-user join table.
- **A4. `Réf. Fournisseur` is field 3, `Fournisseur` is field 7.** Resolves the dictionary's
  duplicate label from the phase A data table.
- **A5. The 116 spec steps are the behaviour contract; the Parcours steps are the UI
  units.** They do not map one to one (an order renders roughly 30 Parcours steps).
  `journal.col` carries the spec step number, which is the traceability link.
- **A6. jsonb for `cases`, `checklist`, `caracteristiques`, `prix`, `repartition`,
  `comparaisons`, `probleme`, `verif_ia`, `controle2`.** Nothing queries an individual key,
  and these are the shapes most likely to change with the next spec version.
- **A7. Stock is never a stored number.** Always `sum(mouvement)`. The two exceptions the
  spec itself keeps as flags (rupture, derniers sachets) live on `reference`.
- **A8. `Annulée` is a value of `statut_commande`, not a separate archived table.**
- **A9. Local dates, no timezones.** The mockup's `S.date` is a plain `YYYY-MM-DD` and
  every business date is a calendar date. `date` columns, not `timestamptz`, except
  `created_at` and the undo timestamps.

**Risks**

- **R1. Docker.** `supabase start` needs Docker Desktop with WSL2. If it is not available
  on this machine the whole stack is blocked at wave 1. Worth checking before I start.
- **R2. Two runtimes for one domain module.** `src/domain/parcours.ts` must stay free of
  React, `supabase-js` and Node built-ins so Deno can import it. An accidental import
  breaks the Edge Function at runtime, not at `tsc`. Mitigation: an ESLint
  `no-restricted-imports` rule scoped to `src/domain/**`, plus a vitest that imports the
  module in isolation.
- **R3. Fidelity drift across four parallel agents.** Four agents reading four docs can
  produce four slightly different button styles. Mitigation: every button, block, pill and
  dot comes from wave 1's primitives; no wave-2 agent writes raw Tailwind for a control
  that already exists.
- **R4. RLS lockout.** A policy that is too tight makes a screen silently empty rather than
  erroring. Mitigation: a `tests/rls.test.ts` that signs in as each of the six roles and
  asserts the exact readable and writable set, table by table. Cheaper than debugging an
  empty kanban.
- **R5. The spec moves.** Lukasz ships new numbered versions regularly. Mitigation: status
  values are the literal French strings, cross-cutting rules live in one module, and
  `journal.col` ties every write to a numbered step, so a renumber is a diff against
  `docs/changelog.md` rather than an archaeology exercise.
- **R6. Camera on the Scan screen.** `getUserMedia` needs a secure context. Fine on
  `localhost`; on the VPS it needs TLS before screen M works on a phone. Not a today
  problem, but it is a deployment constraint worth writing down now.
- **R7. Fixed carrier list.** `CHRONOPOST`, `COLISSIMO`, `GLS` only, and the spec does not
  say what an unlisted carrier does. Column is nullable with the check allowing null, so an
  unknown carrier stays empty rather than blocking a reception. Confirm.
  Wave 14 (owner default, 0732): DPD, UPS, DHL and MONDIAL RELAY join the three; the check,
  `TRANSPORTEURS` and the n8n label schema hold the same seven, and a label read OK with no
  known carrier shows "non reconnu".
- **R8. Undo across aggregates.** `retour()` locks one scope row. An action that wrote
  across two aggregates (relier touches both `reception` and `commande`) records the order
  as its scope and the reception in `inverse.aussi`. Correct, but it means the concurrency
  check covers the order and not the reception. Acceptable here because a reception is only
  ever touched by LUMECAV, and noted so nobody is surprised later.
- **R9. Realtime.** Not used (decided wave 14). Mon poste and the Nav badge poll the task
  queries every 30 s while the tab is visible and refetch on focus (`src/hooks/transverse.ts`);
  at six users that costs nothing and needs no publication or websocket. Business tables rely
  on TanStack Query invalidation after a mutation.

---

## 11. Definition of done, per wave

| Wave | Done when |
|---|---|
| 1a | `db:reset` replays clean, `db:types` typechecks, `tests/rls.test.ts` passes for all six roles |
| 1b | `npm run dev` boots, every one of the 21 routes renders a placeholder, nav filters by role, theme tokens match the mockup's `:root` |
| 2 | each agent's screens render real data from seed, its RPCs enforce their guards, its vitest file is green, `npm run verify` passes |
| 3 | U reproduces the mockup's step list for all five seeded orders, several steps can be yellow at once, `Expédiée` renders grey when skipped, the restricted bar shows only `En attente de CBDOO` for LUMECAV and Gauthier, `Retour` refuses with a stated reason, all 13 corrections work |
| 4 | reviewer and verifier sign off, screen-by-screen fidelity check written, gate green |

**Wave 4 precondition: run `supabase db reset` first.** Wave 2 smoke-tested RPCs against
the live database before database writes were serialized, and drove the seeded order
CMD-2026-013 all the way to `Clôturée` with 32 real sachets, plus created REC-2026-001
against it. The seed file is unchanged and correct; the running database has simply
drifted from it. A fidelity review compares the app against the mockup's seeded state, so
it has to start from a clean replay, not from whatever the smoke tests left behind.

This is also the argument for the serialization rule in section 8 being about more than the
migration race: a shared database is shared *data*, not just a shared schema, and an agent
exercising a happy path is indistinguishable from a user doing real work.

---

## Next step

Approve, or tell me what to change. I also need decisions on **C1**, **C2** and **C3**
before wave 2 starts, and a confirmation on **C4**, **C5** and **R7**. Nothing else is
blocked.
