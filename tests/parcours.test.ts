import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  attenteDe,
  correctionPour,
  dispoDe,
  estExterne,
  indexU,
  peutAgir,
  prerequisU,
  prochaineEtape,
  redige,
  suivi,
  suiviReception,
} from '@/domain/parcours';
import { transitionsFiche } from '@/domain/prix';
import type {
  CommandeRow,
  Etape,
  FicheRow,
  JournalRow,
  LigneRow,
  ReceptionRow,
  Suivi,
} from '@/domain/parcours';

/**
 * The Parcours is derived, never stored (PLAN.md section 0), so this file is the primary
 * test surface of the whole slice: it exercises the same module the browser bundles and
 * the Supabase Edge Function imports under Deno, over plain rows, with no database and no
 * React anywhere.
 */

const AUJOURDHUI = '2026-09-13';

function commande(over: Partial<CommandeRow> = {}): CommandeRow {
  return {
    id: 'CMD-2026-014',
    statut: 'Devis reçu',
    mode: 'Devis',
    date_creation: '2026-09-01',
    cree_par: 'Lukasz',
    fournisseur_id: 'f1',
    fournisseur_lu: 'Green Valley',
    fournisseur_nom: 'Green Valley',
    fournisseur_valide: false,
    lignes_validees: false,
    devis_fichier: 'Devis_GreenValley_2026-014.pdf',
    facture_fichier: null,
    double_check: null,
    probleme: null,
    verifie_le: null,
    verifie_par: null,
    date_paiement: null,
    paye_par: null,
    preuve_virement: null,
    livraison_attendue: null,
    tracking: null,
    expedie_le: null,
    expedie_par: null,
    date_cloture: null,
    ...over,
  };
}

function ligne(over: Partial<LigneRow> = {}): LigneRow {
  return {
    id: 'l-amnesia',
    cmd_id: 'CMD-2026-014',
    ref_fournisseur: 'Amnesia',
    quantite_kg: 10,
    quantite_recue_kg: null,
    categorie: 'Moyen',
    nouveau: 'non',
    batch: '143',
    ref_cbdoo: 'AMN-143',
    presence: null,
    analyse: null,
    analyse_fichier: null,
    checklist: null,
    sachets_diff: null,
    photo_produit: null,
    caracteristiques: null,
    nom_propose_id: null,
    pret_a_produire: null,
    motifs: null,
    controle_le: null,
    litige_tranche_le: null,
    commentaire_lukasz: null,
    grammage_sachet: null,
    etiquettes_imprimees: null,
    sachets_etiquetes: null,
    ...over,
  };
}

function reception(over: Partial<ReceptionRow> = {}): ReceptionRow {
  return {
    id: 'REC-031',
    cmd_id: 'CMD-2026-014',
    date_reception: '2026-09-10',
    cree_par: 'LUMECAV',
    expediteur: 'GREEN VALLEY SAS',
    transporteur: 'CHRONOPOST',
    photo_etiquette: 'etiquette_green_valley.jpg',
    colis_abime: false,
    photo_carton: null,
    video: 'ouverture_REC-031.mp4',
    echantillons: false,
    photos_echantillons: null,
    ech_nombre: null,
    ech_colis: { oui: false },
    ech_eval_le: null,
    ech_eval_par: null,
    ...over,
  };
}

function fiche(over: Partial<FicheRow> = {}): FicheRow {
  return {
    ligne_id: 'l-lemon',
    statut: 'Caractéristiques remplies',
    prix: null,
    prix_etat: 'à proposer',
    prix_propose_par: null,
    prix_valide_par: null,
    prix_date: null,
    ...over,
  };
}

const SANS_JOURNAL: JournalRow[] = [];

function faire(
  c: CommandeRow,
  lignes: LigneRow[] = [],
  receptions: ReceptionRow[] = [],
  fiches: Record<string, FicheRow> = {},
  journal: JournalRow[] = SANS_JOURNAL,
): Suivi {
  return suivi(c, lignes, receptions, fiches, journal, AUJOURDHUI);
}

function parEtape(sv: Suivi, etape: string): Etape {
  const x = sv.etapes.find((y) => y.etape === etape);
  if (!x) throw new Error('Étape absente du Parcours : ' + etape + '\n' + sv.etapes.map((y) => y.etape).join('\n'));
  return x;
}

/* =========================================================================
 * The derived step list
 * ====================================================================== */

describe('suivi, la liste dérivée', () => {
  it('émet les étapes de la commande dans l ordre du mockup', () => {
    const sv = faire(commande());
    expect(sv.etapes.map((x) => x.etape)).toEqual([
      'Devis créé',
      'Fournisseur validé',
      'Lignes validées',
      'Vérifiée',
      'Payée',
      'Expédiée',
      'Colis reçu',
      'Facture reçue',
      'Clôturée',
    ]);
  });

  it('ajoute les étapes du colis, de la ligne et de la fiche produit', () => {
    const l = ligne({ id: 'l-lemon', ref_fournisseur: 'Lemon Haze', nouveau: 'oui', presence: 'présent' });
    const sv = faire(
      commande({ statut: 'Réception en cours', date_paiement: '2026-09-05', expedie_le: '2026-09-06' }),
      [l],
      [reception()],
      { 'l-lemon': fiche() },
    );

    expect(sv.etapes.map((x) => x.etape)).toEqual([
      'Devis créé',
      'Fournisseur validé',
      'Lignes validées',
      'Vérifiée',
      'Payée',
      'Expédiée',
      'Colis reçu REC-031',
      'Vidéo REC-031',
      'Échantillons REC-031',
      '[Lemon Haze] Présent / absent',
      '[Lemon Haze] Analyse fournisseur',
      '[Lemon Haze] Contrôle qualité',
      '[Lemon Haze] Nom validé',
      '[Lemon Haze] Fiche rédigée',
      '[Lemon Haze] Photos OK',
      '[Lemon Haze] Prix proposés',
      '[Lemon Haze] Prix validés',
      '[Lemon Haze] En ligne',
      '[Lemon Haze] Terminé',
      'Facture reçue',
      'Clôturée',
    ]);
  });

  it("n'émet pas d'étape Facture reçue quand la commande est arrivée en Facture", () => {
    const sv = faire(commande({ mode: 'Facture' }));
    expect(sv.etapes.some((x) => x.kind === 'facture')).toBe(false);
  });

  it('arrête la ligne à Présent / absent quand elle est Pas reçu', () => {
    const l = ligne({ pret_a_produire: 'Pas reçu' });
    const sv = faire(commande({ statut: 'Réception en cours' }), [l], [reception()]);
    const surLigne = sv.etapes.filter((x) => x.etape.startsWith('[Amnesia]'));
    expect(surLigne.map((x) => x.kind)).toEqual(['presence']);
  });

  it('lit qui et quand dans le journal', () => {
    const journal: JournalRow[] = [
      {
        qui: 'Lukasz',
        quand: '2026-09-02',
        objet: 'Commande CMD-2026-014',
        quoi: 'Fournisseur validé',
        nouvelle: 'Green Valley',
      },
    ];
    const sv = faire(commande({ fournisseur_valide: true }), [], [], {}, journal);
    const x = parEtape(sv, 'Fournisseur validé');
    expect(x.qui).toBe('Lukasz');
    expect(x.quand).toBe('2026-09-02');
  });
});

/* =========================================================================
 * Several steps yellow at once
 * ====================================================================== */

describe('dispoDe, le point jaune', () => {
  it('rend jaunes en même temps les étiquettes de LUMECAV et le nom de Gauthier', () => {
    // The spec's own example: LUMECAV prints labels while Gauthier validates a name.
    const aEtiqueter = ligne({
      id: 'l-amnesia',
      ref_fournisseur: 'Amnesia',
      presence: 'présent',
      analyse: 'Manquante',
      pret_a_produire: 'Prêt à produire',
      controle_le: '2026-09-11',
      grammage_sachet: 500,
      quantite_recue_kg: 10,
      etiquettes_imprimees: null,
      sachets_etiquetes: null,
    });
    const aNommer = ligne({
      id: 'l-lemon',
      ref_fournisseur: 'Lemon Haze',
      nouveau: 'oui',
      presence: 'présent',
      analyse: 'Manquante',
      pret_a_produire: 'Prêt à produire',
      controle_le: '2026-09-11',
    });

    const sv = faire(
      commande({ statut: 'Réception en cours', date_paiement: '2026-09-05' }),
      [aEtiqueter, aNommer],
      [reception()],
      { 'l-lemon': fiche({ ligne_id: 'l-lemon' }) },
    );

    const etiquettes = parEtape(sv, '[Amnesia] Étiquettes imprimées');
    const nom = parEtape(sv, '[Lemon Haze] Nom validé');

    expect(dispoDe(etiquettes, sv.ctx)).toBe(true);
    expect(dispoDe(nom, sv.ctx)).toBe(true);
    expect(etiquettes.qui2).toEqual(['LUMECAV']);
    expect(nom.qui2).toEqual(['Gauthier']);

    // And the derivation itself marks both, which is the whole point of the rule.
    expect(sv.dispos.filter((x) => x.kind === 'etiquettes' || x.kind === 'fiche').length).toBeGreaterThanOrEqual(2);
  });

  it("n'ouvre le contrôle qualité qu'une fois l'analyse faite", () => {
    const l = ligne({ presence: 'présent' });
    const sv = faire(commande({ statut: 'Réception en cours' }), [l], [reception()]);
    expect(dispoDe(parEtape(sv, '[Amnesia] Contrôle qualité'), sv.ctx)).toBe(false);

    const sv2 = faire(
      commande({ statut: 'Réception en cours' }),
      [ligne({ presence: 'présent', analyse: 'Manquante' })],
      [reception()],
    );
    expect(dispoDe(parEtape(sv2, '[Amnesia] Contrôle qualité'), sv2.ctx)).toBe(true);
  });
});

/* =========================================================================
 * Expédié is optional and never yellow
 * ====================================================================== */

describe("l'étape Expédiée", () => {
  it("n'est jamais jaune, même quand tout la précède", () => {
    const sv = faire(commande({ statut: 'Payé', date_paiement: '2026-09-05', verifie_le: '2026-09-03' }));
    const x = parEtape(sv, 'Expédiée');
    expect(x.fait).toBe(false);
    expect(x.sautee).toBe(false);
    expect(dispoDe(x, sv.ctx)).toBe(false);
    expect(prerequisU(x, sv.ctx)).toBe(true);
  });

  it('devient grise et sautée quand un colis est relié sans elle', () => {
    const sv = faire(
      commande({ statut: 'Réception en cours', date_paiement: '2026-09-05' }),
      [],
      [reception()],
    );
    const x = parEtape(sv, 'Expédiée');
    expect(x.sautee).toBe(true);
    expect(x.detail).toBe('sautée : colis reçu sans expédition marquée');
    expect(dispoDe(x, sv.ctx)).toBe(false);
  });

  it("garde l'étape Colis reçu jaune à sa place", () => {
    const sv = faire(commande({ statut: 'Payé', date_paiement: '2026-09-05' }));
    const colis = parEtape(sv, 'Colis reçu');
    expect(colis.kind).toBe('colis_attente');
    expect(dispoDe(colis, sv.ctx)).toBe(true);
  });
});

/* =========================================================================
 * indexU
 * ====================================================================== */

describe('indexU', () => {
  function scene(): Suivi {
    return faire(
      commande({ statut: 'Réception en cours', date_paiement: '2026-09-05' }),
      [
        ligne({
          id: 'l-amnesia',
          presence: 'présent',
          analyse: 'Manquante',
          pret_a_produire: 'Prêt à produire',
          controle_le: '2026-09-11',
          quantite_recue_kg: 10,
          grammage_sachet: 500,
        }),
        ligne({
          id: 'l-lemon',
          ref_fournisseur: 'Lemon Haze',
          nouveau: 'oui',
          presence: 'présent',
          analyse: 'Manquante',
          pret_a_produire: 'Prêt à produire',
          controle_le: '2026-09-11',
        }),
      ],
      [reception()],
      { 'l-lemon': fiche({ ligne_id: 'l-lemon' }) },
    );
  }

  it('ouvre sur la première étape jaune de la personne connectée', () => {
    const sv = scene();
    const pourGauthier = sv.etapes[indexU(sv.etapes, 'Gauthier')];
    expect(pourGauthier?.etape).toBe('[Lemon Haze] Nom validé');

    const pourLumecav = sv.etapes[indexU(sv.etapes, 'LUMECAV')];
    expect(pourLumecav?.qui2).toContain('LUMECAV');
    expect(pourLumecav?.dispo).toBe(true);
  });

  it('Lukasz agit sur toutes les étapes, mais ouvre sur les siennes (2026-10-20)', () => {
    const sv = scene();
    const etiquettes = sv.etapes.find((x) => x.dispo && x.qui2?.length === 1 && x.qui2[0] === 'LUMECAV');
    expect(etiquettes).toBeDefined();
    expect(peutAgir(etiquettes?.qui2, 'Lukasz')).toBe(true);
    expect(peutAgir(etiquettes?.qui2, 'Karol')).toBe(false);
    expect(peutAgir(['Lukasz'], 'LUMECAV')).toBe(false);

    const i = indexU(sv.etapes, 'Lukasz');
    const sienne = sv.etapes.findIndex((x) => x.dispo && x.kind !== 'facture' && (x.qui2 ?? []).includes('Lukasz'));
    expect(i).toBe(sienne >= 0 ? sienne : sv.etapes.findIndex((x) => x.dispo && x.kind !== 'facture'));
  });

  it("retombe sur la première étape jaune quand la personne n'en a aucune", () => {
    const sv = scene();
    const i = indexU(sv.etapes, 'Jay');
    const premiereJaune = sv.etapes.findIndex((x) => x.dispo);
    expect(i).toBe(premiereJaune);
  });

  it('retombe sur la première étape non faite quand rien n est jaune', () => {
    // A cancelled order has no yellow step at all: every dispoDe guard reads the status.
    const sv = faire(commande({ statut: 'Annulée' }));
    const i = indexU(sv.etapes, 'Lukasz');
    expect(sv.etapes[i]?.fait).toBe(false);
  });

  it('ignore Facture reçue tant qu elle n est pas en retard', () => {
    const sv = faire(commande({ statut: 'Payé', date_paiement: '2026-09-05' }));
    const facture = sv.etapes.findIndex((x) => x.kind === 'facture');
    expect(sv.etapes[facture]?.dispo).toBe(true);
    expect(indexU(sv.etapes, 'Karol')).not.toBe(facture);
  });
});

/* =========================================================================
 * attenteDe
 * ====================================================================== */

describe('attenteDe', () => {
  it('rend LUMECAV quand LUMECAV est seul', () => {
    expect(attenteDe(['LUMECAV'])).toBe('LUMECAV');
  });

  it('rend LUMECAV ou CBDOO quand LUMECAV partage l étape', () => {
    expect(attenteDe(['LUMECAV', 'Karol'])).toBe('LUMECAV ou CBDOO');
  });

  it('rend CBDOO pour tout le reste, y compris une liste vide', () => {
    expect(attenteDe(['Karol', 'Lukasz'])).toBe('CBDOO');
    expect(attenteDe([])).toBe('CBDOO');
    expect(attenteDe(null)).toBe('CBDOO');
  });
});

/* =========================================================================
 * The restricted view
 * ====================================================================== */

describe('redige, la vue restreinte', () => {
  function scene(): Suivi {
    return faire(
      commande({
        statut: 'Réception en cours',
        fournisseur_valide: true,
        lignes_validees: true,
        verifie_le: '2026-09-03',
        verifie_par: 'Karol',
        date_paiement: '2026-09-05',
        paye_par: 'Karol',
        preuve_virement: 'virement_014.pdf',
      }),
      [ligne({ presence: 'présent' })],
      [reception()],
      {},
      [
        {
          qui: 'Karol',
          quand: '2026-09-05',
          objet: 'Commande CMD-2026-014',
          quoi: 'Fournisseur validé',
          nouvelle: 'Green Valley',
        },
      ],
    );
  }

  it('retire qui, quand, détail et lien sur une étape qui n est pas la sienne', () => {
    const sv = scene();
    const vue = redige(sv.etapes, 'LUMECAV', sv.ctx);
    const paiement = vue.find((x) => x.etape === 'Payée');

    expect(paiement?.externe).toBe(true);
    expect(paiement?.qui).toBeUndefined();
    expect(paiement?.quand).toBeUndefined();
    expect(paiement?.detail).toBeUndefined();
    expect(paiement?.lien).toBeUndefined();
    expect(paiement?.correction).toBeUndefined();
    expect(paiement?.ligneId).toBeUndefined();
    expect(paiement?.receptionId).toBeUndefined();
    // Done: no actor list either, it would say who paid (user decision of 2026-09-26).
    expect(paiement?.qui2).toBeUndefined();
    // What the spec's own bar keeps: number, dot, title and the collapsed label.
    expect(paiement?.numero).toBeTypeOf('number');
    expect(paiement?.fait).toBe(true);
    expect(paiement?.attenteDe).toBe('CBDOO');
  });

  it('garde les rôles attendus sur une étape à faire qui n est pas la sienne, et rien d autre', () => {
    // User decision of 2026-09-26: the "who is next" block names who takes a step still to
    // do. The bar's own fields plus `qui2`, nothing more.
    const sv = scene();
    for (const role of ['LUMECAV', 'Gauthier']) {
      const facture = redige(sv.etapes, role, sv.ctx).find((x) => x.etape === 'Facture reçue');
      expect(facture?.fait).toBe(false);
      expect(facture?.externe).toBe(true);
      expect(facture?.qui2).toEqual(['Karol', 'Lukasz']);
      expect(Object.keys(facture ?? {}).sort()).toEqual(
        ['attente', 'attenteDe', 'bloque', 'dispo', 'etape', 'externe', 'fait', 'litige', 'numero', 'qui2', 'sautee'],
      );
    }
  });

  it('garde tout le détail sur ses propres étapes', () => {
    const sv = scene();
    const vue = redige(sv.etapes, 'LUMECAV', sv.ctx);
    const colis = vue.find((x) => x.etape === 'Colis reçu REC-031');

    expect(colis?.externe).toBe(false);
    expect(colis?.qui).toBe('LUMECAV');
    expect(colis?.quand).toBe('2026-09-10');
    expect(colis?.detail).toBe('CHRONOPOST');
    expect(colis?.lien).toEqual({ screen: 'G', arg: 'REC-031' });
    expect(colis?.receptionId).toBe('REC-031');
  });

  it('ne cache rien à Lukasz, Karol ou Admin', () => {
    const sv = scene();
    for (const role of ['Lukasz', 'Karol', 'Admin']) {
      const vue = redige(sv.etapes, role, sv.ctx);
      expect(vue.every((x) => x.externe === false)).toBe(true);
    }
  });

  it("ne donne la livraison attendue et le tracking qu'à l'étape du colis attendu (P3-4)", () => {
    // Gauthier's own sheet steps are unredacted; before wave 14 they carried the order's
    // expected delivery date and tracking number, which only the colis_attente panel prints.
    const envoi = { livraison_attendue: '2026-09-09', tracking: 'XT-123' };
    const l = ligne({
      id: 'l-lemon',
      ref_fournisseur: 'Lemon Haze',
      nouveau: 'oui',
      presence: 'présent',
      analyse: 'Manquante',
      pret_a_produire: 'Prêt à produire',
      controle_le: '2026-09-11',
      ref_cbdoo: 'LEM-144',
    });
    const sv = faire(commande({ statut: 'Réception en cours', ...envoi }), [l], [reception()], {
      'l-lemon': fiche({ ligne_id: 'l-lemon' }),
    });
    for (const role of ['Gauthier', 'Lukasz']) {
      const siennes = redige(sv.etapes, role, sv.ctx).filter((x) => !x.externe && x.kind !== 'colis_attente');
      expect(siennes.length, role).toBeGreaterThan(0);
      for (const x of siennes) {
        expect(x.livraisonAttendue, role + ' ' + x.etape).toBeNull();
        expect(x.tracking, role + ' ' + x.etape).toBeNull();
      }
    }

    // The parcel step itself still carries both, for LUMECAV who acts on it.
    const attendu = faire(commande({ statut: 'Expédié', date_paiement: '2026-09-05', expedie_le: '2026-09-06', ...envoi }));
    const colis = redige(attendu.etapes, 'LUMECAV', attendu.ctx).find((x) => x.kind === 'colis_attente');
    expect(colis?.externe).toBe(false);
    expect(colis?.livraisonAttendue).toBe('2026-09-09');
    expect(colis?.tracking).toBe('XT-123');
  });

  it('estExterne ne vise que LUMECAV et Gauthier', () => {
    const sv = scene();
    const paiement = parEtape(sv, 'Payée');
    expect(estExterne('LUMECAV', paiement)).toBe(true);
    expect(estExterne('Gauthier', paiement)).toBe(true);
    expect(estExterne('Karol', paiement)).toBe(false);
    expect(estExterne('Jay', paiement)).toBe(false);

    const colis = parEtape(sv, 'Colis reçu REC-031');
    expect(estExterne('LUMECAV', colis)).toBe(false);
  });
});

/* =========================================================================
 * "Corriger cette étape": the 13 correctable states
 * ====================================================================== */

describe('correctionPour', () => {
  it('fournisseur : renvoie c_corriger_fournisseur sur Devis reçu', () => {
    const sv = faire(commande({ fournisseur_valide: true }));
    const c = correctionPour(parEtape(sv, 'Fournisseur validé'), sv.ctx);
    expect(c).toEqual({
      act: 'c_corriger_fournisseur',
      args: { p_cmd_id: 'CMD-2026-014' },
      qui: ['Lukasz'],
    });
  });

  it('lignes : renvoie c_corriger_lignes sur Devis reçu', () => {
    const sv = faire(commande({ fournisseur_valide: true, lignes_validees: true }));
    expect(correctionPour(parEtape(sv, 'Lignes validées'), sv.ctx)?.act).toBe('c_corriger_lignes');
  });

  it('vérif : renvoie c_corriger_verif sur Vérifié', () => {
    const sv = faire(commande({ statut: 'Vérifié', verifie_le: '2026-09-03', verifie_par: 'Karol' }));
    const c = correctionPour(parEtape(sv, 'Vérifiée'), sv.ctx);
    expect(c?.act).toBe('c_corriger_verif');
    expect(c?.qui).toEqual(['Karol', 'Lukasz']);
  });

  it('paiement : renvoie c_corriger_paiement tant qu aucun colis n est relié', () => {
    const c = commande({ statut: 'Payé', date_paiement: '2026-09-05', paye_par: 'Karol' });
    const sv = faire(c);
    expect(correctionPour(parEtape(sv, 'Payée'), sv.ctx)?.act).toBe('c_corriger_paiement');

    const avecColis = faire(c, [], [reception()]);
    expect(correctionPour(parEtape(avecColis, 'Payée'), avecColis.ctx)).toBeNull();
  });

  it('expédition : renvoie c_corriger_expedition tant qu aucun colis n est relié', () => {
    const c = commande({
      statut: 'Expédié',
      date_paiement: '2026-09-05',
      expedie_le: '2026-09-06',
      expedie_par: 'Karol',
    });
    const sv = faire(c);
    expect(correctionPour(parEtape(sv, 'Expédiée'), sv.ctx)?.act).toBe('c_corriger_expedition');

    const avecColis = faire(c, [], [reception()]);
    expect(correctionPour(parEtape(avecColis, 'Expédiée'), avecColis.ctx)).toBeNull();
  });

  it('colis : renvoie relier_corriger tant que rien n a été touché sur la commande', () => {
    const r = reception({ ech_colis: null });
    const sv = faire(commande({ statut: 'Réception en cours' }), [ligne()], [r]);
    const c = correctionPour(parEtape(sv, 'Colis reçu REC-031'), sv.ctx);
    expect(c).toEqual({ act: 'relier_corriger', args: { p_reception_id: 'REC-031' }, qui: ['LUMECAV'] });

    const touchee = faire(commande({ statut: 'Réception en cours' }), [ligne({ presence: 'présent' })], [r]);
    expect(correctionPour(parEtape(touchee, 'Colis reçu REC-031'), touchee.ctx)).toBeNull();
  });

  it('contrôle : renvoie h_corriger_controle avant les étiquettes et avant la fiche', () => {
    const l = ligne({
      presence: 'présent',
      analyse: 'Manquante',
      pret_a_produire: 'Prêt à produire',
      controle_le: '2026-09-11',
    });
    const sv = faire(commande({ statut: 'Réception en cours' }), [l], [reception()]);
    expect(correctionPour(parEtape(sv, '[Amnesia] Contrôle qualité'), sv.ctx)).toEqual({
      act: 'h_corriger_controle',
      args: { p_ligne_id: 'l-amnesia' },
      qui: ['LUMECAV'],
    });

    const imprimees = faire(
      commande({ statut: 'Réception en cours' }),
      [{ ...l, etiquettes_imprimees: '2026-09-12' }],
      [reception()],
    );
    expect(correctionPour(parEtape(imprimees, '[Amnesia] Contrôle qualité'), imprimees.ctx)).toBeNull();
  });

  it('litige : renvoie i_corriger tant que la commande n est pas clôturée', () => {
    const l = ligne({
      presence: 'présent',
      analyse: 'Manquante',
      pret_a_produire: 'Prêt à produire',
      controle_le: '2026-09-11',
      litige_tranche_le: '2026-09-12',
      commentaire_lukasz: 'on garde',
    });
    const sv = faire(commande({ statut: 'Réception en cours' }), [l], [reception()]);
    expect(correctionPour(parEtape(sv, '[Amnesia] Litige tranché'), sv.ctx)).toEqual({
      act: 'i_corriger',
      args: { p_ligne_id: 'l-amnesia' },
      qui: ['Lukasz'],
    });

    const clot = faire(commande({ statut: 'Clôturée', date_cloture: '2026-09-13' }), [l], [reception()]);
    expect(correctionPour(parEtape(clot, '[Amnesia] Litige tranché'), clot.ctx)).toBeNull();
  });

  function scenarioFiche(f: Partial<FicheRow>): Suivi {
    const l = ligne({
      id: 'l-lemon',
      ref_fournisseur: 'Lemon Haze',
      nouveau: 'oui',
      presence: 'présent',
      analyse: 'Manquante',
      pret_a_produire: 'Prêt à produire',
      controle_le: '2026-09-11',
      ref_cbdoo: 'LEM-144',
    });
    return faire(
      commande({ statut: 'Réception en cours' }),
      [l],
      [reception()],
      { 'l-lemon': fiche({ ligne_id: 'l-lemon', ...f }) },
    );
  }

  it('fiche / Nom validé : k_corriger_fiche vers Caractéristiques remplies', () => {
    const sv = scenarioFiche({ statut: 'Nom validé' });
    expect(correctionPour(parEtape(sv, '[Lemon Haze] Nom validé'), sv.ctx)).toEqual({
      act: 'k_corriger_fiche',
      args: { p_ligne_id: 'l-lemon', p_cible: 'Caractéristiques remplies' },
      qui: ['Gauthier', 'Lukasz'],
    });
  });

  it('fiche / Nom validé : rien sur une commande clôturée, comme le refus de 0733', () => {
    // The order may have closed on this very name (step 80); the server refuses the
    // correction with "Commande clôturée : correction impossible", so the Parcours does not
    // offer it. The two other sheet corrections touch nothing step 80 reads.
    const l = ligne({
      id: 'l-lemon',
      ref_fournisseur: 'Lemon Haze',
      nouveau: 'oui',
      presence: 'présent',
      analyse: 'Manquante',
      pret_a_produire: 'Prêt à produire',
      controle_le: '2026-09-11',
      ref_cbdoo: 'LEM-144',
    });
    const cloturee = (f: Partial<FicheRow>) =>
      faire(commande({ statut: 'Clôturée', date_cloture: '2026-09-13' }), [l], [reception()], {
        'l-lemon': fiche({ ligne_id: 'l-lemon', ...f }),
      });

    const nom = cloturee({ statut: 'Nom validé' });
    expect(correctionPour(parEtape(nom, '[Lemon Haze] Nom validé'), nom.ctx)).toBeNull();
    const redigee = cloturee({ statut: 'Fiche rédigée' });
    expect(correctionPour(parEtape(redigee, '[Lemon Haze] Fiche rédigée'), redigee.ctx)?.act).toBe('k_corriger_fiche');
  });

  it('fiche / Fiche rédigée : k_corriger_fiche vers Nom validé', () => {
    const sv = scenarioFiche({ statut: 'Fiche rédigée' });
    expect(correctionPour(parEtape(sv, '[Lemon Haze] Fiche rédigée'), sv.ctx)).toEqual({
      act: 'k_corriger_fiche',
      args: { p_ligne_id: 'l-lemon', p_cible: 'Nom validé' },
      qui: ['Gauthier', 'Lukasz'],
    });
  });

  it('fiche / Photos OK : k_corriger_fiche vers Fiche rédigée, tant que les prix ne sont pas proposés', () => {
    const sv = scenarioFiche({ statut: 'Photos OK', prix_etat: 'à proposer' });
    expect(correctionPour(parEtape(sv, '[Lemon Haze] Photos OK'), sv.ctx)).toEqual({
      act: 'k_corriger_fiche',
      args: { p_ligne_id: 'l-lemon', p_cible: 'Fiche rédigée' },
      qui: ['Karol', 'Lukasz'],
    });

    const proposes = scenarioFiche({ statut: 'Photos OK', prix_etat: 'proposé' });
    expect(correctionPour(parEtape(proposes, '[Lemon Haze] Photos OK'), proposes.ctx)).toBeNull();
  });

  it('fiche / Prix proposés : k_corriger_prix_proposes', () => {
    const sv = scenarioFiche({ statut: 'Photos OK', prix_etat: 'proposé', prix_propose_par: 'Karol' });
    expect(correctionPour(parEtape(sv, '[Lemon Haze] Prix proposés'), sv.ctx)).toEqual({
      act: 'k_corriger_prix_proposes',
      args: { p_ligne_id: 'l-lemon' },
      qui: ['Karol', 'Lukasz'],
    });
  });

  it('fiche / Prix validés : k_corriger_prix_valides tant que la fiche n est pas en ligne', () => {
    const sv = scenarioFiche({ statut: 'Photos OK', prix_etat: 'validé', prix_valide_par: 'Lukasz' });
    expect(correctionPour(parEtape(sv, '[Lemon Haze] Prix validés'), sv.ctx)).toEqual({
      act: 'k_corriger_prix_valides',
      args: { p_ligne_id: 'l-lemon' },
      qui: ['Lukasz'],
    });

    const enLigne = scenarioFiche({ statut: 'En ligne', prix_etat: 'validé', prix_valide_par: 'Lukasz' });
    expect(correctionPour(parEtape(enLigne, '[Lemon Haze] Prix validés'), enLigne.ctx)).toBeNull();
  });

  it('couvre les 13 états corrigibles de la section 4.2', () => {
    const actions = new Set<string>();

    const parStatut: [Partial<CommandeRow>, string][] = [
      [{ fournisseur_valide: true }, 'Fournisseur validé'],
      [{ fournisseur_valide: true, lignes_validees: true }, 'Lignes validées'],
      [{ statut: 'Vérifié', verifie_le: '2026-09-03' }, 'Vérifiée'],
      [{ statut: 'Payé', date_paiement: '2026-09-05' }, 'Payée'],
      [{ statut: 'Expédié', date_paiement: '2026-09-05', expedie_le: '2026-09-06' }, 'Expédiée'],
    ];
    for (const [over, etape] of parStatut) {
      const sv = faire(commande(over));
      const c = correctionPour(parEtape(sv, etape), sv.ctx);
      expect(c, etape).not.toBeNull();
      actions.add(c!.act + ':' + (c!.args.p_cible ?? ''));
    }

    const colis = faire(commande({ statut: 'Réception en cours' }), [ligne()], [reception({ ech_colis: null })]);
    actions.add(correctionPour(parEtape(colis, 'Colis reçu REC-031'), colis.ctx)!.act + ':');

    const controle = faire(
      commande({ statut: 'Réception en cours' }),
      [ligne({ presence: 'présent', analyse: 'Manquante', pret_a_produire: 'Prêt à produire', controle_le: '2026-09-11' })],
      [reception()],
    );
    actions.add(correctionPour(parEtape(controle, '[Amnesia] Contrôle qualité'), controle.ctx)!.act + ':');

    const litige = faire(
      commande({ statut: 'Réception en cours' }),
      [
        ligne({
          presence: 'présent',
          analyse: 'Manquante',
          pret_a_produire: 'Prêt à produire',
          controle_le: '2026-09-11',
          litige_tranche_le: '2026-09-12',
        }),
      ],
      [reception()],
    );
    actions.add(correctionPour(parEtape(litige, '[Amnesia] Litige tranché'), litige.ctx)!.act + ':');

    const fiches: [Partial<FicheRow>, string][] = [
      [{ statut: 'Nom validé' }, '[Lemon Haze] Nom validé'],
      [{ statut: 'Fiche rédigée' }, '[Lemon Haze] Fiche rédigée'],
      [{ statut: 'Photos OK', prix_etat: 'à proposer' }, '[Lemon Haze] Photos OK'],
      [{ statut: 'Photos OK', prix_etat: 'proposé' }, '[Lemon Haze] Prix proposés'],
      [{ statut: 'Photos OK', prix_etat: 'validé' }, '[Lemon Haze] Prix validés'],
    ];
    for (const [f, etape] of fiches) {
      const sv = scenarioFiche(f);
      const c = correctionPour(parEtape(sv, etape), sv.ctx);
      expect(c, etape).not.toBeNull();
      actions.add(c!.act + ':' + (c!.args.p_cible ?? ''));
    }

    expect(actions.size).toBe(13);
  });

  // The actor lists on `transitionsFiche` (src/domain/prix.ts) drive the K nav badge. They
  // must stay equal to the Parcours' own: each fiche step's `qui2` is the actor of the
  // forward edge that completes it, each fiche correction's `qui` that of its backward edge.
  it('fiche : qui2 et qui sont les acteurs de transitionsFiche', () => {
    const acteurs = (id: string, a: string) => {
      const arc = transitionsFiche.find((x) => x.id === id && x.a === a);
      if (!arc) throw new Error('arc absent : ' + id + ' vers ' + a);
      return [...arc.acteurs];
    };

    const sv = scenarioFiche({ statut: 'Caractéristiques remplies' });
    const qui2 = (etape: string) => [...parEtape(sv, '[Lemon Haze] ' + etape).qui2];
    expect(qui2('Nom validé')).toEqual(acteurs('k_nom_valide', 'Nom validé'));
    expect(qui2('Fiche rédigée')).toEqual(acteurs('k_fiche_redigee', 'Fiche rédigée'));
    expect(qui2('Photos OK')).toEqual(acteurs('k_photos_ok', 'Photos OK'));
    expect(qui2('Prix proposés')).toEqual(acteurs('k_proposer_prix', 'proposé'));
    expect(qui2('Prix validés')).toEqual(acteurs('k_valider_prix', 'validé'));
    expect(qui2('En ligne')).toEqual(acteurs('k_en_ligne', 'En ligne'));
    expect(qui2('Terminé')).toEqual(acteurs('k_termine', 'Terminé'));

    const corrections: [Partial<FicheRow>, string, string, string][] = [
      [{ statut: 'Nom validé' }, 'Nom validé', 'k_corriger_fiche', 'Caractéristiques remplies'],
      [{ statut: 'Fiche rédigée' }, 'Fiche rédigée', 'k_corriger_fiche', 'Nom validé'],
      [{ statut: 'Photos OK', prix_etat: 'à proposer' }, 'Photos OK', 'k_corriger_fiche', 'Fiche rédigée'],
      [{ statut: 'Photos OK', prix_etat: 'proposé' }, 'Prix proposés', 'k_corriger_prix_proposes', 'à proposer'],
      [{ statut: 'Photos OK', prix_etat: 'validé' }, 'Prix validés', 'k_corriger_prix_valides', 'proposé'],
    ];
    for (const [f, etape, id, a] of corrections) {
      const s = scenarioFiche(f);
      const c = correctionPour(parEtape(s, '[Lemon Haze] ' + etape), s.ctx);
      expect(c?.act, etape).toBe(id);
      expect([...(c?.qui ?? [])], etape).toEqual(acteurs(id, a));
    }
  });
});

/* =========================================================================
 * Steps with no correction path at all
 * ====================================================================== */

describe('les étapes sans correction', () => {
  it("l'évaluation des échantillons (étape 79) n'en a pas", () => {
    const r = reception({ ech_colis: { oui: true, nombre: 2, photo: 'ech.jpg' }, ech_eval_le: '2026-09-12', ech_eval_par: 'LUMECAV' });
    const sv = faire(commande({ statut: 'Réception en cours' }), [], [r]);
    const x = parEtape(sv, 'Échantillons évalués REC-031');
    expect(x.fait).toBe(true);
    expect(correctionPour(x, sv.ctx)).toBeNull();
  });

  it("la vidéo d'ouverture n'en a pas", () => {
    const sv = faire(commande({ statut: 'Réception en cours' }), [], [reception()]);
    const x = parEtape(sv, 'Vidéo REC-031');
    expect(x.fait).toBe(true);
    expect(correctionPour(x, sv.ctx)).toBeNull();
  });

  it("présent / absent n'en a pas", () => {
    const sv = faire(
      commande({ statut: 'Réception en cours' }),
      [ligne({ presence: 'présent' })],
      [reception()],
    );
    const x = parEtape(sv, '[Amnesia] Présent / absent');
    expect(x.fait).toBe(true);
    expect(correctionPour(x, sv.ctx)).toBeNull();
  });

  it('le devis, les échantillons dans le colis et la clôture n en ont pas non plus', () => {
    const sv = faire(commande({ statut: 'Clôturée', date_cloture: '2026-09-13' }), [], [reception()]);
    for (const etape of ['Devis créé', 'Échantillons REC-031', 'Clôturée']) {
      expect(correctionPour(parEtape(sv, etape), sv.ctx), etape).toBeNull();
    }
  });

  it('aucune correction sur une commande annulée', () => {
    const sv = faire(commande({ statut: 'Annulée', fournisseur_valide: true }));
    expect(correctionPour(parEtape(sv, 'Fournisseur validé'), sv.ctx)).toBeNull();
  });
});

/* =========================================================================
 * The parcel's own shorter list
 * ====================================================================== */

describe('suiviReception', () => {
  it('émet la liste courte du colis et une seule étape actionnable', () => {
    const r = reception({ cmd_id: null, video: null });
    const sv = suiviReception(r, SANS_JOURNAL, AUJOURDHUI);
    expect(sv.etapes.map((x) => x.etape)).toEqual([
      'Fiche colis REC-031',
      "Vidéo d'ouverture",
      'Relier à une commande',
    ]);
    expect(sv.dispos).toHaveLength(1);
    expect(sv.courant?.etape).toBe("Vidéo d'ouverture");
  });

  it('ajoute les photos et l évaluation quand le colis est un envoi d échantillons', () => {
    const r = reception({ cmd_id: null, echantillons: true, photos_echantillons: 'ech.jpg' });
    const sv = suiviReception(r, SANS_JOURNAL, AUJOURDHUI);
    expect(sv.etapes.map((x) => x.kind)).toEqual(['fiche_colis', 'video', 'relier', 'photos_ech', 'ech_eval']);
  });

  it('exige la photo étiquette avant la vidéo', () => {
    const r = reception({ cmd_id: null, photo_etiquette: null, video: null });
    const sv = suiviReception(r, SANS_JOURNAL, AUJOURDHUI);
    const video = parEtape(sv, "Vidéo d'ouverture");
    expect(prerequisU(video, sv.ctx)).toBe(false);
  });
});

/* =========================================================================
 * prochaineEtape: where U goes once the step on screen is done
 * ====================================================================== */

describe('prochaineEtape', () => {
  const e = (dispo: boolean, qui2: string[], kind?: Etape['kind'], retard?: boolean) => ({ dispo, qui2, kind, retard });
  const etapes = [
    e(true, ['LUMECAV']),
    e(false, ['LUMECAV']),
    e(true, ['Gauthier']),
    e(true, ['Karol', 'Lukasz'], 'facture'),
    e(true, ['LUMECAV']),
  ];

  it("goes to the person's next yellow step after the one on screen (Lukasz, 2026-10-21)", () => {
    expect(prochaineEtape(etapes, 1, 'LUMECAV')).toBe(4);
    expect(prochaineEtape(etapes, 1, 'Gauthier')).toBe(2);
  });

  it('wraps to their first yellow step before it, else -1', () => {
    expect(prochaineEtape(etapes, 4, 'LUMECAV')).toBe(0);
    expect(prochaineEtape(etapes, 1, 'Jay')).toBe(-1);
  });

  it('leaves Facture reçue out until it is late, like indexU', () => {
    expect(prochaineEtape(etapes, 1, 'Karol')).toBe(-1);
    const tard = etapes.map((x) => (x.kind === 'facture' ? { ...x, retard: true } : x));
    expect(prochaineEtape(tard, 1, 'Karol')).toBe(3);
  });

  it("after a line's quality control, that line's labels (spec: Étiquettes, then the next product)", () => {
    const sv = faire(
      commande({ statut: 'Réception en cours', date_paiement: '2026-09-05' }),
      [
        ligne({
          id: 'l-amnesia',
          presence: 'présent',
          analyse: 'Manquante',
          pret_a_produire: 'Prêt à produire',
          controle_le: '2026-09-11',
          quantite_recue_kg: 10,
          grammage_sachet: 500,
        }),
      ],
      [reception()],
    );
    const qc = sv.etapes.findIndex((x) => x.kind === 'controle');
    const etiquettes = sv.etapes.findIndex((x) => x.kind === 'etiquettes');
    expect(qc).toBeGreaterThanOrEqual(0);
    expect(prochaineEtape(sv.etapes, qc, 'LUMECAV')).toBe(etiquettes);
    // Lukasz passes every actor list (0751): after LUMECAV's control, its labels too.
    expect(prochaineEtape(sv.etapes, qc, 'Lukasz')).toBe(etiquettes);
  });

  it("takes the step right after first when the person may act on it, even if it is not theirs", () => {
    expect(prochaineEtape(etapes, 1, 'Lukasz')).toBe(2);
  });

  it('embedded screens stay inside the Parcours instead of opening H or J alone', () => {
    const lire = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    const noms = lire('src/screens/reception/NomsProposes.tsx');
    expect(noms.match(/navigate\(`\/controle\//g)?.length).toBe(noms.match(/if \(!embedded\) navigate\(`\/controle\//g)?.length);
    expect(lire('src/screens/reception/ControleQualite.tsx')).toMatch(/!l\.etiquettes_imprimees && !embedded \?/);
    expect(lire('src/screens/transverse/Parcours.tsx')).toMatch(/<AvanceAuto /);
  });
});

/* =========================================================================
 * A Réf. Fournisseur that holds its own supplier code in brackets (0750)
 * ====================================================================== */

describe('fiche steps of a line named "[TK/I] Teriyaki Sauce"', () => {
  // Gauthier, 2026-10-21: "j'ai bien un truc à faire, mettre le lien de la fiche wordpress,
  // pourtant le récapitulatif en haut me dit que j'ai rien à faire".
  const scene = (statut: string) =>
    faire(
      commande({ statut: 'Réception en cours', date_paiement: '2026-09-05' }),
      [ligne({ id: 'l-tk', ref_fournisseur: '[TK/I] Teriyaki Sauce', nouveau: 'oui', presence: 'présent', analyse: 'Manquante', pret_a_produire: 'Prêt à produire', controle_le: '2026-09-11' })],
      [reception()],
      { 'l-tk': fiche({ ligne_id: 'l-tk', statut } as Partial<FicheRow>) },
    );

  it('"Fiche rédigée" is yellow for Gauthier once the name is validated', () => {
    const sv = scene('Nom validé');
    const x = sv.etapes.find((e) => e.etape === '[[TK/I] Teriyaki Sauce] Fiche rédigée');
    expect(x?.dispo).toBe(true);
    expect(sv.etapes[indexU(sv.etapes, 'Gauthier')]).toBe(x);
  });

  it('"Nom validé" is yellow before that', () => {
    const sv = scene('Caractéristiques remplies');
    expect(sv.etapes.find((e) => e.etape === '[[TK/I] Teriyaki Sauce] Nom validé')?.dispo).toBe(true);
  });

  it('the step ribbon groups it under its code, without a stray bracket', () => {
    const src = readFileSync(new URL('../src/screens/transverse/Parcours.tsx', import.meta.url), 'utf8');
    expect(src).toContain(String.raw`/^\[\[?([^\]]*)\]/`);
  });
});
