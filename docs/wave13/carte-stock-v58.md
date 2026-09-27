# Map of the stock implementation before wave 13 (v2-58 model)

Written 2026-09-27 by a read-only exploration pass, as the starting point for the switch to
the stock pipeline v10. File:line references are to the tree at commit a5a1ea6.

## 1. Schema (0006_stock.sql unless noted)

- `sachet` (0006:8): id text PK, ligne_id FK, batch, n, total, poids_g, ref_cbdoo, qr unique,
  imprime_le, reimpressions, lieu CHECK ('Au box','En stock local','Vide'), emplacement,
  plan_id, vide_le, ferme_oui, reste_pese jsonb, special CHECK ('smallbud','trim'), version.
- `mouvement` (0006:37): id uuid, date, ref_cbdoo, batch, sachet_id FK, type, lieu ('local' or
  'box'), grammes, qui acteur, commentaire, col, special bool. Type CHECK redefined at
  0501:56-68 (11 types incl. 'entrée trim'). Called append-only but NOT enforced:
  m_corriger_dernier_oui_impl DELETEs, j_reimprimer UPDATEs ref_cbdoo.
- `box_produit` (0006:70) id, nom, id_woo, type. `vente` (0006:81) + option_vente (0501:40).
- `reference` (0006:94): ref_cbdoo PK, emplacement, derniers_sachets_le, rupture_le,
  coupee_le, remise_en_ligne_le, option_small_bud, promo, relance_ramener_le,
  a_recommander_le, dernier_oui_le, dernier_oui_seq, version.
- `fin_de_sachet` (0006:116), `box_composition` (0006:135, append-only history, lignes jsonb
  [{ref_cbdoo, grammes}]), `plan_box` (0006:147).
- Indexes 0008:8-12, 0718:13-14.
- `app.signe_mouvement` (0006:163), `public.v_stock_ref` (0006:178): read by nothing but a
  comment, types.generated.ts and pgTAP 05_catalogue_test.sql:21.
- Reception handoff: `j_imprimer` (0300:1189) inserts one sachet per bag and one 'entrée box'
  mouvement per bag (1221, 1230), ref placeholder 'Batch ' || batch when no ref yet.
  `j_reimprimer` (0300:1326) rewrites sachet.ref_cbdoo (1354) and mouvement.ref_cbdoo (1355).
- `fiche_produit.id_woo` (0005:10) is field 74, one per order line.
- `ligne.quantite_recue_kg` (0003:93) is field 4.
- QC: `h_valider_controle` (0300:830), `h_corriger_controle` (latest 0701:223),
  dispute ruling `i_trancher` (0300:1082).

## 2. RPCs (latest definition)

Wrapper pattern (0702): original renamed `<name>_impl`, a same-name wrapper adds the
action_log row.

| Function | Latest | Stock writes |
|---|---|---|
| l_repartition | 0501:196 | ligne.repartition |
| l_emplacement | 0501:247 | reference.emplacement, sachet.emplacement |
| m_scan_local | 0708:391 | sachet to 'En stock local'; mouvement 'sortie box' + 'entrée local' col 95; clears a_recommander_le / derniers_sachets_le; 'remettre' task if coupee_le |
| m_scan_vide | 0501:401 | sachet to 'Vide'; ref-less or special bags go through fermer_groupe 'Non' |
| app.fermer_groupe | 0708:287 | Oui: ferme_oui on group, dernier_oui_le/seq, mouvement 'sortie vide' = groupe - small - trim, deposer_special, fin_de_sachet, option_sb task; then verifier_fin_variete |
| app.deposer_special | 0501:553 | special bag `<REF>-SM` / `<REF>-TR`, poids_g +=, mouvement 'entrée small bud'/'entrée trim' special |
| m_repondre_oui / m_repondre_non | wrappers 0702:147 / 0702:163, impl 0501:584 / 0501:601 | via fermer_groupe; Non refused at 4+ bags |
| m_corriger_dernier_oui | wrapper 0708:249, impl 0708:166 | DELETEs mouvement rows and fin_de_sachet |
| m_annuler_dernier | 0706:42 | sachet back to local, DELETE fin_de_sachet 'Non' |
| n_ajouter_mouvement | 0702:199 | any type, col 104 |
| n_sav | wrapper 0724:126, impl 0501:744 | SAV mouvement col 103/104 |
| p_creer_box / p_composition | 0702:261 / 0702:282 | box_produit, box_composition |
| vente_webhook | wrapper 0724:64, impl 0501:850 | vente rows (box explodes), smallbud option sale writes 'sortie vide' special |
| l_vente_annuler | 0724:87 | vente.etat |
| app.verifier_fin_variete | 0706:179 | derniers_sachets_le, 'recommander' task, then declencher_rupture |
| app.declencher_rupture | 0501:1011 | rupture_le, 'couper' task (Karol) |
| l_option_small_bud_creee, l_couper_variete, l_remettre_en_ligne | 0702:341/370/399 | reference flags, tasks |
| l_plan_box | 0702:433 | plan_box |
| jour_suivant | impl 0720:67 | clock +1, runs the jobs |
| app.refuser_simulation_en_production | 0724:37 | refuses on the real clock unless JWT role service_role |

## 3. Helpers (0501)

app.stock_ref (0501:77, same arithmetic as v_stock_ref, used by m_scan_local and every job),
app.vitesse_vente (0501:95, from vente), app.rupture_ref (0501:111), app.vendable_ref
(0501:132, from bags and vente), app.derniere_composition (0501:160), app.plein_sachet
(0501:173), app.rupture_estimee_risque (0501:1189), app.alerte_export_shortfall (0501:1321,
unused). The front recomputes the same figures in src/domain/stock.ts.

## 4. Jobs

app.job_a_ramener (0501:1205, Mon/Thu), app.job_a_recommander (0501:1243),
app.job_box_produit_touche (0501:1279), run by app.jobs_quotidiens (0720:100) under pg_cron
'lumecav_jobs_quotidiens' (0720:152) on the real clock, by jour_suivant on the simulated one.
All read app.stock_ref.

## 5. Undo

retour() 0601:467, app.appliquer_inverse 0601:294, app.appliquer_patch 0601:233 (tables
allowed 0601:158-163, mouvement included). Real inverses: l_repartition, l_emplacement,
m_scan_local (leaves its 2 mouvement rows behind: ledger desync), m_scan_vide, p_creer_box,
p_composition, l_option_small_bud_creee, l_couper_variete, l_remettre_en_ligne. Marked
externe (Retour refuses): m_repondre_oui/non, m_corriger_dernier_oui, m_annuler_dernier,
n_ajouter_mouvement, n_sav, vente_webhook, l_vente_annuler, l_plan_box, jour_suivant,
q_tache_fait, j_imprimer, j_reimprimer.

## 6. RLS and access

0712 dropped all write policies and revoked DML on stock tables; only SELECT policies from
0009 remain: sachet (L or M or J), mouvement (N or L), vente (L), reference (L),
fin_de_sachet (L), plan_box (L), box_produit and box_composition (P). Screen letters
(src/components/ecrans.ts:38-41): L Stock, M Scan, N Mouvements, P Box produit, J Étiquettes.
Seed matrix seed.sql:140-148.

## 7. Front

src/hooks/stock.ts (reads :160-369, derived :437-830, mutations per RPC), src/domain/stock.ts,
src/domain/constants.ts (TYPES_MVT :164), src/screens/stock/{Stock,Scan,Mouvements,BoxProduits}.tsx,
src/components/EnAttenteDeLukasz.tsx:26-39, src/hooks/reception.ts:395/685/689/699,
src/hooks/transverse.ts:517-542, src/lib/types.generated.ts.

## 8. Tests that assert on the old model

vitest: tests/stock.test.ts, tests/scan-annuler.test.ts, tests/rls.test.ts (:369-416 counts,
:576-645 direct writes, :696), tests/simulations-fermees.test.ts, tests/horloge.test.ts,
tests/scenario-1-70.test.ts (:351, :420-444), tests/inverses.test.ts (:170-191).
pgTAP: supabase/tests/05_catalogue_test.sql (:14-21, :64-66, :86-92),
01_ecritures_directes_test.sql (:46-52).

## 9. Seed and deploy

supabase/seed.sql: access matrix :111-157, references :279-283, `$seed_stock$` :290-405,
dernier_oui :408-411, TARMAC small bud :418-436, box :444-451.
deploy/mise-en-service.sql:150-168 truncates stock tables. deploy/nettoyage-test.sql:244-302
and :368-381 delete stock rows by batch or ref.
