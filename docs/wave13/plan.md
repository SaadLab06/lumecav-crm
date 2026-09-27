# Wave 13: switch stock to the stock pipeline v10

Decided 2026-09-27: `pipeline-stock-v1-10.html` is the behaviour contract for stock and
`crm-stock-maquette-06.html` the UI contract. Where they contradict v2-58, they win. What
changes is listed in `docs/changelog.md`; what exists today is mapped in
`carte-stock-v58.md` (same folder).

Field numbers below are the pipeline's: 52 to 74 are new, 4, 5, 6, 17, 23, 40, 41 come from
v2-58.

## 1. Decisions

1. **One ledger, append-only, enforced.** The old `mouvement` and `vente` tables are renamed
   `mouvement_v58` and `vente_v58` (kept read-only, nothing reads them) and a new
   `mouvement` is created. A trigger refuses every UPDATE and DELETE, Admin and the
   service role included. The only bypass is `set local app.purge = 'on'`, used by the
   test-data cleanup script and nothing else. A mistake is fixed by an inverse row
   (`inverse_de`).
2. **No history is imported** (column 20). The new ledger starts empty. The stock of each
   variety starts at its J0 Inventaire row, written by `app.j0_stock` when the bags are
   stuck and counted. Until J0, théorique is 0 and the screens say so.
3. **Stock figures are computed once, in SQL.** A security-invoker view `v_stock` returns
   every per-variety figure the screens show (théorique, physique, vendables, écart, local,
   box, bag counts, small bud and trim stock, sorties depuis le dernier Oui, vitesse,
   rupture estimée, alert markers). The front reads it and stops recomputing stock in
   TypeScript. The pure functions in `src/domain/stock.ts` that duplicate it are deleted.
4. **Bags say where, never how much moved.** `sachet.lieu` is Statut 60, `emplacement` 61,
   `poids_g` 62, `special` 63. Scanning box to local writes no row. Physique 71 = sum of
   `poids_g` of non-empty, non-special bags. Special bags (small bud, trim) are location
   markers only; their stock is the ledger's forme small bud / trim.
5. **Reception writes one row** when quality control is validated, for
   `quantite_recue_kg × 1000`, and none during a dispute (written when Lukasz rules it
   accepted). If the line has no Réf. CBDOO yet (new product), the row is written the
   moment the ref is assigned. Exactly one Réception row per line, enforced by a partial
   unique index on `ligne_id`. Bagging writes nothing; the last bag takes the remainder at
   its real weight so the bags always add up to the weighing.
6. **Sales are Vente rows written at the order export** (LU-13), never at payment, through
   one RPC `vente_export(commande, lignes)` that the future n8n export calls with the
   service role and the simulation button calls on the simulated clock. Grams = variation
   grams × quantity. Product matched by `reference.id_woo` (field 74, pasted by Karol on the
   variety page), falling back to `fiche_produit.id_woo`, then `box_produit.id_woo`.
   Unmatched: the line waits in `vente_exportee` with statut 'en attente', Slack #stock to
   Karol @Lukasz, task for Karol; pasting the ID writes every waiting line. Idempotent on
   (commande, id_woo, option).
7. **Box produit** sale: one Vente Box produit row per contained variety, using the
   composition of the export day, plus the `vente_exportee` row (the "Box produit
   exportés" block).
8. **End of bag, Oui** (column 7): Attendu 68 = grams of the bags emptied since the last
   Oui, minus every exit since (Vente, Vente Box produit, Échantillon, Cadeau, Échange,
   Renvoi) plus Annulation vente and Retour, for the product's forme. Rows: Fin de sachet
   = −Attendu (skipped if 0), Small bud +small (forme small bud) if > 0, Trim +trim (forme
   trim) if > 0. A Small bud product ignores the small, a Trim product ignores both.
   Écart 69 = Attendu − small − trim, negative allowed with the comment "écart négatif",
   never blocking. First Oui after J0 (or for a variety with no Oui yet): écart marked
   "démarrage", it does not count. `reference.dernier_oui_seq` becomes the ledger's
   N° mouvement at that Oui.
9. **Correction of a Oui** writes the three inverse rows and restores the previous
   dernier Oui (stored on the `fin_de_sachet` row). Never a DELETE on the ledger.
10. **SAV** (columns 9 to 12): `n_sav` writes Annulation vente (+, only for an exported
    order), Échantillon, Cadeau, Échange, Renvoi (−), source SAV, auteur Jay, and one
    `instruction_expedition` row for the future "CRM Expédition" (shown on the Ventes tab
    as "Vers le CRM Expédition"). Callable by the service role (the future n8n webhook)
    and by the simulation panel on the simulated clock. The service-role check reads
    `auth.role()`, fixing the legacy-GUC refusal noted in wave 12.
11. **Customer returns** (column 13): Jay's announcement writes `retour_attendu` only.
    LUMECAV's "Retour client" on screen F writes one Retour row per resellable product
    (source Réception), nothing for the others, removes the announcement, creates a task for
    Jay and a Slack #stock @Lukasz.
12. **Mouvements screen**: the only manual row is Inventaire (+ or −, forme chosen, comment
    required). The database refuses a type that does not match its source.
13. **Alerts keep their rules**; only their inputs change. `app.stock_ref` returns local,
    box and total from the bags; `app.vendable_ref` and `app.vitesse_vente` read the
    ledger. Every stock Slack for Karol already mentions @Lukasz; every stock task for
    Karol is also created for Lukasz and closing one closes both.
14. **Réachat** (column 17): a view, live. Vendus = last calendar month's Vente and Vente
    Box produit minus Annulation vente; nécessaire = vendus × months left to December;
    physique; en transit = `quantite_kg` of supplier order lines paid and not yet received;
    à racheter = max(0, nécessaire − physique − transit); `reference.taux_recommande`,
    editable by Karol and Lukasz; totals by catégorie.
15. **Screens** follow mockup 06: Stock tabs Stock, Ventes, Small bud, Box produit, Réachat,
    Derniers sachets. The old Listes tab moves into the Stock tab (À ramener, À recommander
    blocks, as in the mockup). The Plan tab (step 111, not contradicted) stays, with the
    "Jour suivant (dev)" button. Simulation buttons stay inline (SimBtn), no separate
    Simulations screen. The access matrix is not touched: Admin edits it.
16. **Undo**: every RPC that writes ledger rows stays `externe` for Retour ("un mouvement de
    stock est écrit, corrigez par une ligne inverse"). `m_scan_local` keeps its real inverse,
    which is now correct because the scan no longer writes rows.

## 2. Database contract (migrations 0725 schema, 0726 functions)

### Tables

```
mouvement(
  n            bigint generated always as identity primary key,   -- 52
  date         date not null,                                      -- 59
  ref_cbdoo    text not null,                                      -- 6
  forme        text not null check in ('big bud','small bud','trim'),  -- 53
  quantite_g   integer not null check (quantite_g <> 0),           -- 54, signed
  type         text not null,                                      -- 55, 13 values
  source       text not null,                                      -- 56, must match type
  reference    text,                                               -- 57
  auteur       public.acteur not null,                             -- 58
  commentaire  text,                                               -- 17, required for Inventaire
  sachet_id    text references sachet(id),
  ligne_id     uuid references ligne(id),                          -- Réception only
  inverse_de   bigint unique references mouvement(n),
  created_at   timestamptz not null default now())
```

Type to source: Réception→Réception; Vente, Vente Box produit→Site; Fin de sachet, Small bud,
Trim→Scan; Annulation vente, Échantillon, Cadeau, Échange, Renvoi→SAV; Retour→Réception;
Inventaire→Inventaire. Unique partial index on `ligne_id` where type = 'Réception' and
inverse_de is null.

- `reference` gains `id_woo text unique`, `taux_recommande numeric`, `dernier_oui_j0 boolean
  not null default true`.
- `fin_de_sachet` gains `demarrage boolean not null default false`, `seq_avant bigint`,
  `le_avant date`, `j0_avant boolean`, `mouvements bigint[]`.
- New: `vente_exportee(id, date, commande, id_woo, variation_g, quantite, option check
  ('small bud'), ref_cbdoo, box_produit_id, statut check ('écrite','en attente'),
  created_at)`, unique on (commande, id_woo, coalesce(option,'')).
- New: `instruction_expedition(id, date, commande, message, created_at)`.
- New: `retour_attendu(commande primary key, date, par)`, `retour_client(id, date, commande,
  lignes jsonb, par)`.
- RLS: SELECT only, same pattern as 0009. mouvement: N or L. vente_exportee,
  instruction_expedition: L. retour_attendu, retour_client: F or N. No write privilege for
  authenticated or anon on any of them (0712 pattern).

### Views

- `v_stock` (security_invoker), one row per reference: ref_cbdoo, forme, categorie, batches
  (text[] of non-empty bags), theorique_g, physique_g, vendables_g, ecart_g (théorique −
  vendables), local_g, box_g, nb_local, nb_box, nb_vide, small_bud_g, trim_g (null for a
  variety that never had one), sorties_depuis_oui_g, dernier_oui_le, dernier_oui_j0,
  vitesse_g_jour, jours_restants, rupture_estimee_le, a_risque, en_rupture,
  derniers_sachets, a_ramener, a_recommander, rupture_le, option_small_bud, id_woo.
- `v_reachat` (security_invoker): ref_cbdoo, categorie, vendus_mois_g, mois_restants,
  necessaire_g, physique_g, transit_g, a_racheter_g, taux_recommande.

### Functions (public = RPC, app = internal)

| Function | Replaces | Notes |
|---|---|---|
| app.forme_produit(ref) | | 'small bud' if upper(ref) starts 'SMALL BUD', 'trim' if 'TRIM', else 'big bud' |
| app.ecrire_mouvement(...) returns bigint | every direct insert | the single writer |
| h_valider_controle, i_trancher, and the function that assigns a ref to a new-product line | 0300 | Réception row per decision 5 |
| j_imprimer | 0300:1189 | no mouvement, last bag = remainder |
| j_reimprimer | 0300:1326 | no mouvement update |
| m_scan_local | 0708:391 | no mouvement |
| app.fermer_groupe, app.deposer_special | 0708:287, 0501:553 | decision 8 |
| m_corriger_dernier_oui | 0708 | decision 9 |
| n_ajouter_mouvement(p_ref, p_forme, p_grammes, p_commentaire) | 0702:199 | Inventaire only |
| n_sav(p_type, p_ref, p_grammes, p_reference, p_forme default null) | 0724:126 | decision 10 |
| n_annoncer_retour(p_commande) | | decision 11 |
| f_retour_client(p_commande, p_lignes jsonb [{ref_cbdoo, grammes, revendable}]) | | decision 11 |
| vente_export(p_commande, p_lignes jsonb [{id_woo, variation_g, quantite, option}]) returns jsonb | vente_webhook | decision 6 |
| l_id_woo(p_ref, p_id_woo) | | sets reference.id_woo, writes waiting lines |
| l_taux_recommande(p_ref, p_taux) | | |
| app.j0_stock(p_date date, p_auteur acteur) | | one Inventaire per ref and forme = sum of non-empty non-special bags; dernier_oui_seq = that row, dernier_oui_j0 = true. Refuses if any Inventaire J0 row exists |
| l_sac_entame(p_ref, p_poids, p_sachet_id) | | column 22: bag En stock local + Inventaire row + dernier Oui reset |
| app.stock_ref, app.vendable_ref, app.vitesse_vente, app.rupture_ref | 0501 | same signatures, new inputs |
| dropped | | vente_webhook, l_vente_annuler, app.signe_mouvement, v_stock_ref |

## 3. Waves

| Wave | Who | Files owned | Gate |
|---|---|---|---|
| 13.1 SQL | one agent | supabase/migrations/0725*, 0726*, supabase/seed.sql, supabase/tests/*, deploy/*.sql | clean `db reset`, pgTAP green, the pipeline's worked example replayed in SQL |
| 13.2a Front | one agent | src/** (hooks, domain, screens, types.generated.ts) | `npm run build`, `npm run lint` |
| 13.2b Tests | one agent | tests/** | `npm test` green, every new guard seen failing once |
| 13.2c Go-live tool | one agent | deploy/stock-j0.* | dry run against the local database |
| 13.3 Review | two agents, separate lanes | read only | code review + fidelity against pipeline v10 and mockup 06 |
| 13.4 Fixes, then deploy | | | all gates again |

The database is orchestrator-only: agents apply their own migration with
`psql -v ON_ERROR_STOP=1 -f` and never run `db reset`; the orchestrator does.

## 4. Acceptance: the pipeline's own example

Replayed as a live test (Amnesia Haze, columns 1 to 14):

- Réception 10 000 g, 40 bags of 250 g, box to local scans write nothing.
- 720 g of Vente before the Oui; 3 bags emptied (750 g); Oui with small 20, trim 5:
  rows Fin de sachet −30, Small bud +20, Trim +5, écart 5 (démarrage on the first Oui).
- Then Vente 20 (48260), its Annulation +20, Cadeau −5, Échange −20, Renvoi −50:
  théorique 9 175, physique 37 × 250 = 9 250, vendables 9 175, écart 0.
- Retour +50: théorique 9 225, vendables 9 225, écart 0.
