import { describe, expect, it } from 'vitest';
import {
  echEvalAttendue,
  echEvalComplet,
  echNombre,
  etapeH,
  grammageDe,
  peutCloturer,
  questionsPour,
  raisonsNonCloture,
  quantiteManquante,
  repartitionSachets,
  verdict,
} from '@/domain/verdict';
import { CHECKLIST } from '@/domain/constants';

/**
 * Pure functions only, no DB and no React: reads `src/domain/verdict.ts` in isolation, the
 * same way the Supabase Edge Function will. PLAN.md risk R2.
 */

function ligneOk(overrides: Partial<Parameters<typeof verdict>[0]> = {}) {
  const checklistOk = Object.fromEntries(CHECKLIST.map(([cle, , , attendu]) => [cle, attendu]));
  return {
    presence: 'présent',
    quantite_kg: 10,
    quantite_recue_kg: 10,
    checklist: checklistOk,
    sachets_diff: 'non',
    nouveau: 'non',
    ...overrides,
  };
}

describe('verdict', () => {
  it('all-pass line is Prêt à produire with no motifs', () => {
    const r = verdict(ligneOk());
    expect(r.pretAProduire).toBe('Prêt à produire');
    expect(r.motifs).toEqual([]);
  });

  it('absent line fails on présence', () => {
    const r = verdict(ligneOk({ presence: 'absent' }));
    expect(r.pretAProduire).toBe('Litige');
    expect(r.motifs).toContain('présence');
  });

  it('a shortfall of a single gram is already a Litige: zero tolerance', () => {
    const r = verdict(ligneOk({ quantite_kg: 10, quantite_recue_kg: 9.999 }));
    expect(r.pretAProduire).toBe('Litige');
    expect(r.motifs).toContain('quantité');
  });

  it('a surplus (received more than ordered) is not itself a verdict failure', () => {
    const r = verdict(ligneOk({ quantite_kg: 10, quantite_recue_kg: 10.5 }));
    expect(r.pretAProduire).toBe('Prêt à produire');
  });

  it('missing received quantity fails on quantité', () => {
    const r = verdict(ligneOk({ quantite_recue_kg: null }));
    expect(r.pretAProduire).toBe('Litige');
    expect(r.motifs).toContain('quantité');
  });

  it('one wrong checklist answer fails with that question label, lowercase', () => {
    const checklist = Object.fromEntries(CHECKLIST.map(([cle, , , attendu]) => [cle, attendu]));
    checklist.moisi = 'oui'; // wrong: expected 'non'
    const r = verdict(ligneOk({ checklist }));
    expect(r.pretAProduire).toBe('Litige');
    expect(r.motifs).toContain('moisi');
  });

  it('a missing checklist answer also fails that question', () => {
    const checklist = Object.fromEntries(CHECKLIST.map(([cle, , , attendu]) => [cle, attendu]));
    delete (checklist as Record<string, string>).graines;
    const r = verdict(ligneOk({ checklist }));
    expect(r.pretAProduire).toBe('Litige');
    expect(r.motifs).toContain('graines');
  });

  it('a difference between supplier bags fails the verdict', () => {
    const r = verdict(ligneOk({ sachets_diff: 'oui' }));
    expect(r.pretAProduire).toBe('Litige');
    expect(r.motifs).toContain('différence entre sachets fournisseur');
  });

  it('several failing conditions all appear in motifs', () => {
    const r = verdict(ligneOk({ presence: 'absent', sachets_diff: 'oui', quantite_recue_kg: 5 }));
    expect(r.pretAProduire).toBe('Litige');
    expect(r.motifs).toEqual(
      expect.arrayContaining(['présence', 'quantité', 'différence entre sachets fournisseur']),
    );
  });
});

describe('questionsPour: 12 questions for an existing product, 11 for a new one', () => {
  it('an existing product (nouveau = non) gets all 12 questions, including identique', () => {
    const qs = questionsPour('non');
    expect(qs).toHaveLength(12);
    expect(qs.some(([cle]) => cle === 'identique')).toBe(true);
  });

  it('a new product (nouveau = oui) drops the identique au lot précédent question, 11 left', () => {
    const qs = questionsPour('oui');
    expect(qs).toHaveLength(11);
    expect(qs.some(([cle]) => cle === 'identique')).toBe(false);
  });

  it('a new product with an otherwise all-pass checklist (11 answers) still verdicts Prêt à produire', () => {
    const checklist = Object.fromEntries(
      questionsPour('oui').map(([cle, , , attendu]) => [cle, attendu]),
    );
    const r = verdict(ligneOk({ nouveau: 'oui', checklist }));
    expect(r.pretAProduire).toBe('Prêt à produire');
  });
});

describe('grammageDe', () => {
  it('Cher is 250 g', () => expect(grammageDe('Cher')).toBe(250));
  it('Moyen is 500 g', () => expect(grammageDe('Moyen')).toBe(500));
  it('Destock is 1000 g', () => expect(grammageDe('Destock')).toBe(1000));
  it('an unknown or missing category defaults to Cher (250 g)', () => {
    expect(grammageDe(null)).toBe(250);
    expect(grammageDe('inconnu')).toBe(250);
  });
});

describe('quantiteManquante: sign convention', () => {
  it('a shortfall (commandée > reçue) is positive', () => {
    expect(quantiteManquante({ quantite_kg: 10, quantite_recue_kg: 9 })).toBe(1);
  });
  it('a surplus (reçue > commandée) is negative, which triggers the step 42/55 Slack', () => {
    expect(quantiteManquante({ quantite_kg: 10, quantite_recue_kg: 10.5 })).toBe(-0.5);
  });
  it('an exact match is zero', () => {
    expect(quantiteManquante({ quantite_kg: 10, quantite_recue_kg: 10 })).toBe(0);
  });
});

describe('repartitionSachets', () => {
  it('splits a received weight into full bags plus a remainder', () => {
    expect(repartitionSachets(1.04, 250)).toEqual({ n: 4, reste: 40 });
  });
  it('is null until both the weight and the bag size are known', () => {
    expect(repartitionSachets(null, 250)).toBeNull();
    expect(repartitionSachets(1, null)).toBeNull();
  });
});

describe('etapeH', () => {
  const base = {
    pret_a_produire: null,
    quantite_recue_kg: null,
    checklist: null,
    sachets_diff: null,
    photo_produit: null,
    nouveau: 'non',
    caracteristiques: null,
    nom_propose_id: null,
  };

  it('starts at 1, pesée', () => expect(etapeH(base)).toBe(1));
  it('moves to 4 once weighed, checklist and sachets are done, for an existing product', () => {
    expect(
      etapeH({ ...base, quantite_recue_kg: 10, checklist: {}, sachets_diff: 'non' }),
    ).toBe(4);
  });
  it('a new product with the photo done still needs caractéristiques (5)', () => {
    expect(
      etapeH({
        ...base,
        nouveau: 'oui',
        quantite_recue_kg: 10,
        checklist: {},
        sachets_diff: 'non',
        photo_produit: 'x.jpg',
      }),
    ).toBe(5);
  });
  it('a new product with caractéristiques but no name yet is at O', () => {
    expect(
      etapeH({
        ...base,
        nouveau: 'oui',
        quantite_recue_kg: 10,
        checklist: {},
        sachets_diff: 'non',
        photo_produit: 'x.jpg',
        caracteristiques: { odeur: 'x' },
      }),
    ).toBe('O');
  });
  it('a verdict already set is fin regardless of anything else', () => {
    expect(etapeH({ ...base, pret_a_produire: 'Litige' })).toBe('fin');
  });
});

describe('echEvalAttendue', () => {
  it('is false with no reception', () => expect(echEvalAttendue(null)).toBe(false));
  it('is true when samples were found in the order parcel and photographed (step 37)', () => {
    expect(
      echEvalAttendue({
        ech_colis: { oui: true, nombre: 3, photo: 'e.jpg' },
        echantillons: false,
        photos_echantillons: null,
      }),
    ).toBe(true);
  });
  it('is false when the samples question was answered oui but no photo yet', () => {
    expect(
      echEvalAttendue({
        ech_colis: { oui: true, nombre: 3, photo: null },
        echantillons: false,
        photos_echantillons: null,
      }),
    ).toBe(false);
  });
  it('is true for an order-less samples package once its photo is taken (step 32)', () => {
    expect(
      echEvalAttendue({ ech_colis: null, echantillons: true, photos_echantillons: 'e.jpg' }),
    ).toBe(true);
  });
});

describe('echNombre', () => {
  it('reads the in-order sample count first', () => {
    expect(echNombre({ ech_colis: { nombre: 3 }, ech_nombre: null })).toBe(3);
  });
  it('falls back to the reception-level count for the order-less path', () => {
    expect(echNombre({ ech_colis: null, ech_nombre: 2 })).toBe(2);
  });
  it('is never less than 1', () => {
    expect(echNombre({ ech_colis: null, ech_nombre: null })).toBe(1);
  });
});

describe('echEvalComplet', () => {
  const rangComplet = { type: 'Fleur', taille: 'Grande', note: 8, menu: 'Oui' };

  it('accepts when every row has type, taille, note and menu', () => {
    expect(echEvalComplet([rangComplet, { ...rangComplet, note: 0 }])).toBe(true);
  });
  it('rejects when a row is missing menu', () => {
    expect(echEvalComplet([{ ...rangComplet, menu: null }])).toBe(false);
  });
  it('rejects when note is an empty string', () => {
    expect(echEvalComplet([{ ...rangComplet, note: '' }])).toBe(false);
  });
  it('a note of 0 counts as answered, not missing', () => {
    expect(echEvalComplet([{ ...rangComplet, note: 0 }])).toBe(true);
  });
});

describe('peutCloturer', () => {
  const commandeEnCours = { id: 'CMD-2026-014', statut: 'Réception en cours' };
  const ligneReglee = {
    pret_a_produire: 'Prêt à produire',
    ref_cbdoo: 'AMNESIA-1',
    nouveau: 'non',
    fiche_statut: null,
  };

  it('refuses when the order is not Réception en cours', () => {
    expect(peutCloturer({ id: 'CMD-2026-014', statut: 'Payé' }, [ligneReglee], [])).toBe(false);
  });

  it('accepts when every line is settled and no reception still needs a sample evaluation', () => {
    expect(peutCloturer(commandeEnCours, [ligneReglee], [])).toBe(true);
  });

  it('refuses while a reception of this order still needs its sample evaluation (step 79 hard gate)', () => {
    const receptionEnAttente = {
      cmd_id: 'CMD-2026-014',
      ech_colis: { oui: true, nombre: 2, photo: 'e.jpg' },
      echantillons: false,
      photos_echantillons: null,
      ech_eval_le: null,
    };
    expect(peutCloturer(commandeEnCours, [ligneReglee], [receptionEnAttente])).toBe(false);
  });

  it('accepts once that evaluation is recorded', () => {
    const receptionEvaluee = {
      cmd_id: 'CMD-2026-014',
      ech_colis: { oui: true, nombre: 2, photo: 'e.jpg' },
      echantillons: false,
      photos_echantillons: null,
      ech_eval_le: '2026-09-20',
    };
    expect(peutCloturer(commandeEnCours, [ligneReglee], [receptionEvaluee])).toBe(true);
  });

  it('refuses while a line is stuck in Problème fournisseur', () => {
    const ligne = { ...ligneReglee, pret_a_produire: 'Problème fournisseur' };
    expect(peutCloturer(commandeEnCours, [ligne], [])).toBe(false);
  });

  it('refuses when a settled line is still missing its Réf. CBDOO', () => {
    const ligne = { ...ligneReglee, ref_cbdoo: null };
    expect(peutCloturer(commandeEnCours, [ligne], [])).toBe(false);
  });

  it('a Pas reçu line does not need a Réf. CBDOO', () => {
    const ligne = { ...ligneReglee, pret_a_produire: 'Pas reçu', ref_cbdoo: null };
    expect(peutCloturer(commandeEnCours, [ligne], [])).toBe(true);
  });

  it('refuses a Prêt à produire new product whose sheet is not yet En ligne or Terminé', () => {
    const ligne = { ...ligneReglee, nouveau: 'oui', fiche_statut: 'Nom validé' };
    expect(peutCloturer(commandeEnCours, [ligne], [])).toBe(false);
  });

  it('accepts a Prêt à produire new product once its sheet is En ligne', () => {
    const ligne = { ...ligneReglee, nouveau: 'oui', fiche_statut: 'En ligne' };
    expect(peutCloturer(commandeEnCours, [ligne], [])).toBe(true);
  });

  it('refuses an order with no lines at all', () => {
    expect(peutCloturer(commandeEnCours, [], [])).toBe(false);
  });
});

describe('raisonsNonCloture, what the Clôturée step says it waits for (wave 14 P1-10)', () => {
  const cmd = { id: 'CMD-2026-014', statut: 'Réception en cours' };
  const reglee = { pret_a_produire: 'Prêt à produire', ref_cbdoo: 'AMNESIA-1', nouveau: 'non', fiche_statut: null, ref_fournisseur: 'AMN' };

  it('nothing blocks a settled order', () => {
    expect(raisonsNonCloture(cmd, [reglee], [])).toEqual([]);
  });

  it('a new product sent back without its name: exactly one reason, step 74, Gauthier', () => {
    const retour = { ...reglee, ref_fournisseur: 'NEW', nouveau: 'oui', pret_a_produire: 'Retour fournisseur', ref_cbdoo: null };
    expect(raisonsNonCloture(cmd, [reglee, retour], [])).toEqual([
      { etape: 74, texte: 'NEW : Retour fournisseur, nom du nouveau produit à valider', qui: ['Gauthier'] },
    ]);
    // Named, it no longer blocks, whatever its sheet says: step 80 asks a returned product
    // for its name only, never for its page.
    expect(raisonsNonCloture(cmd, [{ ...retour, ref_cbdoo: 'NEW-1', fiche_statut: 'Nom validé' }], [])).toEqual([]);
  });

  it('a line whose nouveau is unknown waits for its sheet like a new one, as verifier_cloture does', () => {
    // SQL: `l.nouveau <> 'oui'` is null for a null nouveau, so only the sheet can settle it.
    const inconnu = { ...reglee, nouveau: null };
    expect(raisonsNonCloture(cmd, [inconnu], [])).toEqual([
      { etape: 89, texte: 'AMN : fiche produit pas encore En ligne', qui: [] },
    ]);
    expect(raisonsNonCloture(cmd, [{ ...inconnu, fiche_statut: 'En ligne' }], [])).toEqual([]);
    // Returned or not received, a null nouveau needs nothing more than a known one.
    expect(raisonsNonCloture(cmd, [{ ...inconnu, pret_a_produire: 'Retour fournisseur' }], [])).toEqual([]);
    expect(raisonsNonCloture(cmd, [{ ...inconnu, pret_a_produire: 'Pas reçu', ref_cbdoo: null }], [])).toEqual([]);
    // And an explicit 'non' still needs no sheet at all.
    expect(raisonsNonCloture(cmd, [reglee], [])).toEqual([]);
  });

  it('a Pas reçu line needs no name', () => {
    expect(raisonsNonCloture(cmd, [{ ...reglee, pret_a_produire: 'Pas reçu', ref_cbdoo: null }], [])).toEqual([]);
  });

  it('samples still to evaluate come first, step 79, LUMECAV', () => {
    const ech = { cmd_id: cmd.id, ech_colis: { oui: true, photo: 'e.jpg' }, echantillons: false, photos_echantillons: null, ech_eval_le: null };
    expect(raisonsNonCloture(cmd, [reglee], [ech])).toEqual([{ etape: 79, texte: 'Échantillons à évaluer', qui: ['LUMECAV'] }]);
    // Another order's parcel does not count.
    expect(raisonsNonCloture(cmd, [reglee], [{ ...ech, cmd_id: 'CMD-2026-099' }])).toEqual([]);
  });

  it('a new product Prêt à produire waits for its sheet, step 89, with whoever the reminder names', () => {
    const nouveau = { ...reglee, nouveau: 'oui', fiche_statut: 'Fiche rédigée' };
    expect(raisonsNonCloture(cmd, [nouveau], [])).toEqual([
      { etape: 89, texte: 'AMN : fiche produit pas encore En ligne (Fiche rédigée)', qui: ['Karol'] },
    ]);
    expect(raisonsNonCloture(cmd, [{ ...nouveau, fiche_statut: 'En ligne' }], [])).toEqual([]);
  });

  it('one reason per line, in the order the spec lists them', () => {
    const lignes = [
      { ...reglee, ref_fournisseur: 'A', pret_a_produire: null, presence: 'absent' },
      { ...reglee, ref_fournisseur: 'B', pret_a_produire: 'Litige', nouveau: 'oui' },
      { ...reglee, ref_fournisseur: 'C', pret_a_produire: 'Problème fournisseur' },
      { ...reglee, ref_fournisseur: 'D', pret_a_produire: null, presence: 'présent' },
      { ...reglee, ref_fournisseur: 'E', pret_a_produire: null, presence: null },
    ];
    expect(raisonsNonCloture(cmd, lignes, []).map((r) => [r.etape, r.texte, r.qui.join('+')])).toEqual([
      [35, 'A : colis attendu, ou Pas reçu', 'Lukasz'],
      [67, 'B : litige à trancher', 'Lukasz'],
      [48, 'C : Problème fournisseur, à retrancher', 'Lukasz'],
      [46, 'D : contrôle qualité à terminer', 'LUMECAV'],
      [35, 'E : Présent / absent à cocher', 'LUMECAV'],
    ]);
  });

  it('peutCloturer is exactly "no reason and Réception en cours", on every case above', () => {
    const cas = [
      [reglee],
      [{ ...reglee, nouveau: 'oui', pret_a_produire: 'Retour fournisseur', ref_cbdoo: null }],
      [{ ...reglee, pret_a_produire: 'Litige' }],
      [{ ...reglee, nouveau: 'oui', fiche_statut: 'Terminé' }],
      [],
    ];
    for (const lignes of cas) {
      expect(peutCloturer(cmd, lignes, [])).toBe(raisonsNonCloture(cmd, lignes, []).length === 0);
      expect(peutCloturer({ ...cmd, statut: 'Payé' }, lignes, [])).toBe(false);
    }
  });
});
