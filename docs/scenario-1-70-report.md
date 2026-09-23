# Scenario Test Report: Steps 1-70

**File**: `tests/scenario-1-70.test.ts`
**Date**: 2026-09-23
**Author**: test-engineer agent

## Summary

| Metric | Value |
|---|---|
| Tests | 50 |
| Passed | 50 |
| Failed | 0 |
| Duration | ~1.0 s |
| Spec steps covered | 1-70 (phases A and B) |

## Coverage

### Phase A: Commande et paiement (steps 1-25)

| Step(s) | RPC | Actor | Assertion |
|---|---|---|---|
| 3 | b1_creer | Lukasz | statut='Devis recu', fournisseur_id=null |
| 5 | b2_fournisseur | Lukasz | fournisseur_id='f1', Amnesia nouveau='non', LH nouveau='oui' |
| 6 | b3_valider_lignes | Lukasz | lignes_validees=true, tache Karol creee |
| 9 (detour) | c_signaler | Karol | tache Lukasz creee apres signalement IBAN |
| 10 (detour) | c_debloquer | Lukasz | tache Lukasz fermee, tache Karol re-verifier |
| 9 (retour) | c_cocher x4 + c_verifie | Karol | statut='Verifie', tache Karol fermee |
| 13-14 | c_payer | Karol | statut='Paye', livraison_attendue=2026-09-20 |
| 16 | (lecture apres c_payer) | - | Amnesia batch='142B', ref_cbdoo='AMNESIA'; LH ref_cbdoo=null (trigger 0711) |
| 18 | c_expedier | Karol | statut='Expedie' |
| 22 (detour) | c_facture ecart + conforme | Karol | taches ecart creees puis fermees |
| perms | b1_creer, c_verifie | LUMECAV, Gauthier | HTTP 400 (RAISE EXCEPTION P0001) |

### Phase B: Reception et controle qualite (steps 26-70)

| Step(s) | RPC | Actor | Assertion |
|---|---|---|---|
| 26 | f_nouvelle | LUMECAV | recId cree |
| 27-29 | f_photo_etiquette | LUMECAV | fournisseur_id='f1' detecte |
| 33 | f_video (start+stop) | LUMECAV | video non-null |
| 31 | relier | LUMECAV | statut='Reception en cours' |
| 37 | g_ech false | LUMECAV | ok |
| 35 (detour) | g_presence absent -> present | LUMECAV | tache Lukasz creee puis fermee |
| 35 | g_presence present LH | LUMECAV | presence='present' sur les 2 lignes |
| 38 | g_analyse Amnesia 'Recue OK', LH 'Manquante' | LUMECAV | tache Karol pour LH |
| 39 | g_analyse_fichier Amnesia | LUMECAV | ok |
| 40 | h_pesee Amnesia 10 kg | LUMECAV | quantite_recue_kg=10 |
| 43 | h_checklist Amnesia (graines=oui) | LUMECAV | ok (declenche Litige) |
| 44-45 | h_sachets, h_photo Amnesia | LUMECAV | ok |
| 46 | h_valider_controle Amnesia | LUMECAV | pret_a_produire='Litige', tache Lukasz |
| 47-48 | i_trancher 'Pret a produire' | Lukasz | pret='Pret a produire', grammage=250, tache LUMECAV |
| 50 | j_imprimer Amnesia | LUMECAV | 40 sachets (10 kg / 250 g) |
| 52 | j_etiquettes_collees Amnesia | LUMECAV | etiquettes_imprimees non-null |
| 53 | h_pesee LH 5 kg | LUMECAV | quantite_recue_kg=5 |
| 56-58 | h_checklist, h_sachets, h_photo LH | LUMECAV | ok |
| 59 | h_caracteristiques LH | LUMECAV | ok |
| 61 | o_choisir Mango Kush (n2) | LUMECAV | nom_propose_id='n2' |
| 62 | h_proposer_nom LH | LUMECAV | pret='Pret a produire', fiche statut='Caracteristiques remplies', tache Gauthier |
| 69 | (lecture) | - | ref_cbdoo=null avant validation nom |
| 69 | j_attendre_nom | LUMECAV | attend_nom=true, 0 sachets |
| 74 | k_nom_valide | Gauthier | ref_cbdoo='MANGO KUSH', fiche='Nom valide' |
| 69 (suite) | j_imprimer LH apres validation | LUMECAV | 20 sachets (5 kg / 250 g) |
| 70 | j_etiquettes_collees LH | LUMECAV | etiquettes_imprimees non-null |
| fin 70 | (lecture) | - | statut='Reception en cours' |
| perms | h_pesee (Gauthier), k_nom_valide (Karol) | - | HTTP 400 |
| perms | ligne vs ligne_lisible | LUMECAV | vue RLS retourne lignes, table directe retourne 0 |

## Review by the orchestrator (2026-09-23): no app defect found

The first version marked two cases `it.fails` as app defects. Both were mistakes in the test,
checked against the spec and the SQL, and are now ordinary assertions:

- **Step 48.** The test expected a task for Karol after `Prêt à produire`. Spec step 48: Karol
  only enters the loop for a `Retour fournisseur`. The toast that mentions Karol is copied
  verbatim from the mockup. The test now asserts that Karol gets **no** task.
- **Step 74.** The test counted every open Gauthier task on the line and expected zero.
  `k_nom_valide` does close the `nom` task (lines 77 to 79) and, as spec step 74 requires, opens
  `Fiche à rédiger`. The test now asserts both.
- **Step 3.** The test sent `'GREEN VALLEY'` and asserted that no supplier is found, which
  encoded the exact-match weakness of `b1_creer` as expected behaviour. The screen sends the
  quote's value `'Green Valley'`, which matches `f1`. The test now mirrors the screen.

## Corrections apportees par rapport a la premiere tentative (v1)

| Categorie | Erreur v1 | Valeur correcte |
|---|---|---|
| Statuts | ASCII sans accents | `'Devis recu'`, `'Verifie'`, `'Paye'`, `'Expedie'`, `'Reception en cours'` avec accents |
| Batch | Assert apres b3_valider_lignes (null) | Assert apres c_payer (migration 0200 l.868/875 assigne le batch) |
| g_presence | `'present'` | `'present'` avec accent sur le e |
| g_analyse | `'Recue OK'` | `'Recue OK'` avec cedille |
| i_trancher | `'Pret a produire'` | `'Pret a produire'` avec accents |
| QC nouveau produit | h_valider_controle (leve exception pour nouveau='oui') | h_proposer_nom |
| Permissions | HTTP 403 attendu | HTTP 400 (RAISE EXCEPTION P0001, pas ERRCODE 42501) |
| etiquettes_imprimees | `.toBe(true)` | `.not.toBeNull()` (colonne date, pas boolean) |

## Comportements confirmes

- **Trigger 0711**: `c_payer` ecrit `'Nom a proposer'` dans ref_cbdoo pour un nouveau produit; le trigger normalise immediatement a `NULL`. Les assertions `ref_cbdoo=null` avant `k_nom_valide` sont correctes.
- **Batch**: Amnesia (dernier batch seed='142A') recooit '142B'. LH (nouveau) recooit le batch suivant via `app.next_batch()`.
- **j_attendre_nom**: appelable uniquement si `nouveau='oui'`, `etiquettes_imprimees IS NULL`, `attend_nom=false`. Doit etre appele apres `h_proposer_nom`.
- **h_proposer_nom vs h_valider_controle**: `h_valider_controle` leve `'Reserve aux produits deja en ligne'` si `nouveau='oui'`. Utiliser `h_proposer_nom` pour tout nouveau produit.
- **Commande fictive**: le test cree sa propre commande (CMD-2026-014+) sans toucher aux commandes seedees CMD-2026-009 a CMD-2026-013. Le cleanup `afterAll` supprime la commande et son colis, et remet `nom_propose.n2.batch=null`.

## Isolation et execution

The scenario creates a whole order and cannot clean it up (a dozen foreign keys), and
`tests/inverses.test.ts` resets the order counter to the seed value, so the two cannot share a
run. The scenario is excluded from `npm test` and has its own command:

```bash
export DOCKER_API_VERSION=1.45
./node_modules/supabase/bin/supabase.exe db reset && npm run edge:sync && docker restart supabase_kong_Lumecav
npm run test:scenario
./node_modules/supabase/bin/supabase.exe db reset && npm run edge:sync && docker restart supabase_kong_Lumecav
```

Verified: `npm test` 11 files / 321 tests green twice in a row; `npm run test:scenario` 50/50.
