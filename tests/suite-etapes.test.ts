import { describe, expect, it } from 'vitest';
import { ligneSuite, redige, suiteEtapes, suivi, suiviReception, texteSuite, titreSuite } from '@/domain/parcours';
import type { CommandeRow, EtapeSuite, FicheRow, LigneRow, ReceptionRow } from '@/domain/parcours';

/**
 * Wave 11, "Votre partie est terminée". `suiteEtapes` is pure and runs on the step list as
 * the server sends it (`redige`), so these tests go through `suivi` and `redige` exactly as
 * `supabase/functions/parcours` does, with no database and no React.
 *
 * The fixture is the user's own case of 2026-09-26: CMD-2026-001 (supplier "test"),
 * reception REC-2026-001, two lines both present with the analysis received, both ruled
 * "Litige" by quality control, the first a new product whose sheet exists.
 */

const AUJOURDHUI = '2026-09-26';
const NOMS = ['Lukasz', 'Karol', 'Gauthier', 'Jay'];

function commande(over: Partial<CommandeRow> = {}): CommandeRow {
  return {
    id: 'CMD-2026-001',
    statut: 'Réception en cours',
    mode: 'Devis',
    date_creation: '2026-09-25',
    cree_par: 'Lukasz',
    fournisseur_id: 'f-test',
    fournisseur_lu: 'test',
    fournisseur_nom: 'test',
    fournisseur_valide: true,
    lignes_validees: true,
    devis_fichier: 'commande/CMD-2026-001/devis/devis.pdf',
    facture_fichier: null,
    double_check: null,
    probleme: null,
    verifie_le: '2026-09-25',
    verifie_par: 'Karol',
    date_paiement: '2026-09-25',
    paye_par: 'Lukasz',
    preuve_virement: 'commande/CMD-2026-001/preuve/virement.pdf',
    livraison_attendue: '2026-09-26',
    tracking: null,
    expedie_le: null,
    expedie_par: null,
    date_cloture: null,
    ...over,
  };
}

function ligne(over: Partial<LigneRow>): LigneRow {
  return {
    id: 'l-x',
    cmd_id: 'CMD-2026-001',
    ref_fournisseur: 'X',
    quantite_kg: 1,
    quantite_recue_kg: 1,
    categorie: 'Cher',
    nouveau: 'non',
    batch: null,
    ref_cbdoo: null,
    presence: 'présent',
    analyse: 'Reçue OK',
    analyse_fichier: 'ligne/l-x/analyse/coa.pdf',
    checklist: { odeur: 'non' },
    sachets_diff: 'non',
    photo_produit: 'ligne/l-x/photo/p.jpg',
    caracteristiques: null,
    nom_propose_id: null,
    pret_a_produire: 'Litige',
    motifs: ['aspect'],
    controle_le: '2026-09-26',
    litige_tranche_le: null,
    commentaire_lukasz: null,
    grammage_sachet: null,
    etiquettes_imprimees: null,
    sachets_etiquetes: null,
    ...over,
  };
}

const AMNESIA = ligne({
  id: 'l-amnesia',
  ref_fournisseur: 'Amnesia',
  quantite_kg: 10,
  quantite_recue_kg: 10,
  nouveau: 'oui',
  batch: '143',
  caracteristiques: { odeur: 'forte' },
  nom_propose_id: 'n-1',
});

const LEMON = ligne({
  id: 'l-lemon',
  ref_fournisseur: 'Lemon Haze',
  quantite_kg: 5,
  quantite_recue_kg: 5,
  batch: '144',
  ref_cbdoo: 'LEMON-HAZE',
});

const REC: ReceptionRow = {
  id: 'REC-2026-001',
  cmd_id: 'CMD-2026-001',
  date_reception: '2026-09-26',
  cree_par: 'LUMECAV',
  expediteur: 'test',
  transporteur: 'DHL',
  photo_etiquette: 'reception/REC-2026-001/etiquette/e.jpg',
  colis_abime: false,
  photo_carton: null,
  video: 'video_REC-2026-001.mp4',
  echantillons: false,
  photos_echantillons: null,
  ech_nombre: null,
  ech_colis: { oui: false },
  ech_eval_le: null,
  ech_eval_par: null,
};

/** `h_proposer_nom` creates the sheet for a new product before the verdict (0300 line 928). */
const FICHE_AMNESIA: FicheRow = {
  ligne_id: 'l-amnesia',
  statut: 'Caractéristiques remplies',
  prix: null,
  prix_etat: 'à proposer',
  prix_propose_par: null,
  prix_valide_par: null,
  prix_date: null,
};

/** The payload one role receives, built the way the Edge Function builds it. */
function payload(
  role: string,
  c: CommandeRow = commande(),
  lignes: LigneRow[] = [AMNESIA, LEMON],
  recs: ReceptionRow[] = [REC],
  fiches: Record<string, FicheRow> = { 'l-amnesia': FICHE_AMNESIA },
) {
  const sv = suivi(c, lignes, recs, fiches, [], AUJOURDHUI);
  return redige(sv.etapes, role, sv.ctx);
}

describe('suiteEtapes, the user case CMD-2026-001 (both lines in Litige after control)', () => {
  it('LUMECAV has no yellow step left: the block shows, the next step is the dispute ruling', () => {
    const s = suiteEtapes(payload('LUMECAV'), 'LUMECAV', 'Réception en cours');

    expect(s.aMoi).toBe(false);
    expect(s.terminee).toBe(false);

    const titres = s.prochaines.map((p) => p.etape);
    expect(titres).toContain('[Amnesia] Litige tranché');
    expect(titres).toContain('[Lemon Haze] Litige tranché');
    // The dispute ruling comes before anything else that is yellow on this order.
    expect(titres[0]).toBe('[Amnesia] Litige tranché');
    // Not "Votre partie est terminée": a "Prêt à produire" ruling would open Étiquettes for
    // LUMECAV, and stock placement is outside the derived Parcours.
    expect(s.participe).toBe(true);
    expect(s.finie).toBe(false);
    expect(titreSuite(s)).toBe("Rien à faire pour vous sur cette commande pour l'instant.");
  });

  it('several steps are yellow at once, and every one of them is listed', () => {
    const s = suiteEtapes(payload('LUMECAV'), 'LUMECAV', 'Réception en cours');
    expect(s.prochaines.map((p) => p.etape)).toEqual([
      '[Amnesia] Litige tranché',
      '[Amnesia] Nom validé',
      '[Lemon Haze] Litige tranché',
      'Facture reçue',
    ]);
    expect(s.prochaines.every((p) => p.dispo)).toBe(true);
  });

  it('a restricted viewer is told who takes each next step (user decision of 2026-09-26)', () => {
    // The user's own screenshot, signed in as LUMECAV, now reads "par ..." on every line.
    const lumecav = suiteEtapes(payload('LUMECAV'), 'LUMECAV', 'Réception en cours');
    expect(lumecav.prochaines.map(ligneSuite)).toEqual([
      '13 · [Amnesia] Litige tranché, par Lukasz',
      '14 · [Amnesia] Nom validé, par Gauthier',
      '24 · [Lemon Haze] Litige tranché, par Lukasz',
      '25 · Facture reçue, par Karol ou Lukasz',
    ]);
    expect(texteSuite(lumecav)).toBe(
      "Rien à faire pour vous sur cette commande pour l'instant. Étape suivante : " +
        '13 · [Amnesia] Litige tranché, par Lukasz (+ 3 autres).',
    );

    // Gauthier still has the name to validate, and the others are named the same way.
    const gauthier = suiteEtapes(payload('Gauthier'), 'Gauthier', 'Réception en cours');
    expect(gauthier.prochaines.map((p) => [p.etape, p.acteurs])).toEqual([
      ['[Amnesia] Litige tranché', ['Lukasz']],
      ['[Lemon Haze] Litige tranché', ['Lukasz']],
      ['Facture reçue', ['Karol', 'Lukasz']],
    ]);

    // The Parcours bar itself is unchanged: the collapsed label is still what it prints.
    for (const p of [...lumecav.prochaines, ...gauthier.prochaines]) expect(p.attenteDe).toBe('CBDOO');
  });

  it('never lists Admin, and "Clôturée" happens by itself rather than by a person', () => {
    // Every line ruled and labelled, invoice in: only the closure is left, and it is automatic.
    const c = commande({ facture_fichier: 'commande/CMD-2026-001/facture/f.pdf' });
    const lignes = [
      ligne({ ...LEMON_PRET, nouveau: 'non', etiquettes_imprimees: '2026-09-26', sachets_etiquetes: '2026-09-26' }),
    ];
    for (const role of ['LUMECAV', 'Karol']) {
      const s = suiteEtapes(payload(role, c, lignes, [REC], {}), role, c.statut);
      expect(s.prochaines).toHaveLength(1);
      expect(s.prochaines[0]).toMatchObject({ etape: 'Clôturée', acteurs: [], automatique: true, dispo: false });
      expect(ligneSuite(s.prochaines[0]!)).toMatch(/^\d+ · Clôturée, automatiquement \(pas encore ouverte\)$/);
    }

    const etapes: EtapeSuite[] = [
      { numero: 0, etape: 'X', fait: false, dispo: true, externe: false, attenteDe: 'CBDOO', qui2: ['Admin', 'Lukasz'] },
    ];
    const s = suiteEtapes(etapes, 'Karol', 'Payé');
    expect(s.prochaines[0]?.acteurs).toEqual(['Lukasz']);
    expect(ligneSuite(s.prochaines[0]!)).toBe('1 · X, par Lukasz');
  });

  it('the step number is the one screen U prints, "Étape N / total"', () => {
    const etapes = payload('LUMECAV');
    const s = suiteEtapes(etapes, 'LUMECAV', 'Réception en cours');
    const p = s.prochaines[0]!;
    expect(etapes[p.index]?.etape).toBe(p.etape);
    expect(p.numero).toBe(p.index + 1);
  });

  it('whoever still has a yellow step sees no block', () => {
    expect(suiteEtapes(payload('Lukasz'), 'Lukasz', 'Réception en cours').aMoi).toBe(true);
    expect(suiteEtapes(payload('Gauthier'), 'Gauthier', 'Réception en cours').aMoi).toBe(true);
    // Admin passes every actor list, so is never "done" while anything is yellow.
    expect(suiteEtapes(payload('Admin'), 'Admin', 'Réception en cours').aMoi).toBe(true);
  });

  it('a missing invoice is secondary, as in indexU: Karol sees the block, with the invoice listed under it', () => {
    const s = suiteEtapes(payload('Karol'), 'Karol', 'Réception en cours');
    expect(s.aMoi).toBe(false);
    expect(s.secondaires.map((p) => p.etape)).toEqual(['Facture reçue']);
    expect(s.prochaines.map((p) => p.etape)).not.toContain('Facture reçue');
    expect(titreSuite(s)).toBe("Rien d'urgent pour vous sur cette commande pour l'instant.");
  });
});

describe('suiteEtapes, a person who sees full detail', () => {
  it('names the actors of every next step', () => {
    const c = commande({ facture_fichier: 'commande/CMD-2026-001/facture/f.pdf' });
    const s = suiteEtapes(payload('Karol', c), 'Karol', c.statut);

    expect(s.aMoi).toBe(false);
    expect(s.prochaines.map((p) => [p.etape, p.acteurs])).toEqual([
      ['[Amnesia] Litige tranché', ['Lukasz']],
      ['[Amnesia] Nom validé', ['Gauthier']],
      ['[Lemon Haze] Litige tranché', ['Lukasz']],
    ]);
    expect(ligneSuite(s.prochaines[0]!)).toMatch(/Litige tranché, par Lukasz$/);
    // Photos OK, Prix proposés, En ligne and Terminé on the Amnesia sheet are still Karol's.
    expect(s.finie).toBe(false);
    expect(texteSuite(s)).toMatch(
      /^Rien à faire pour vous sur cette commande pour l'instant\. Étape suivante : .*par Lukasz \(\+ 2 autres\)\.$/,
    );
  });
});

describe('suiteEtapes, an order with nothing left to do', () => {
  it('Clôturée with nothing yellow: finished, no next step', () => {
    const c = commande({ statut: 'Clôturée', facture_fichier: 'f.pdf', date_cloture: '2026-09-26' });
    const lignes = [ligne({ id: 'l-ok', ref_fournisseur: 'OK', pret_a_produire: 'Retour fournisseur', litige_tranche_le: '2026-09-26' })];
    const sv = suivi(c, lignes, [REC], {}, [], AUJOURDHUI);
    const s = suiteEtapes(redige(sv.etapes, 'LUMECAV', sv.ctx), 'LUMECAV', c.statut);

    expect(s.terminee).toBe(true);
    expect(s.aMoi).toBe(false);
    expect(s.prochaines).toEqual([]);
    expect(titreSuite(s)).toBe('Commande clôturée : plus rien à faire.');
    expect(texteSuite(s)).toBe('Commande clôturée : plus rien à faire.');
  });

  it('Clôturée but a product sheet is still yellow: not finished, the sheet is next', () => {
    const c = commande({ statut: 'Clôturée', facture_fichier: 'f.pdf', date_cloture: '2026-09-26' });
    const sv = suivi(c, [AMNESIA], [REC], { 'l-amnesia': FICHE_AMNESIA }, [], AUJOURDHUI);
    const s = suiteEtapes(redige(sv.etapes, 'LUMECAV', sv.ctx), 'LUMECAV', c.statut);

    expect(s.terminee).toBe(false);
    expect(s.prochaines.map((p) => p.etape)).toEqual(['[Amnesia] Nom validé']);
  });

  it('Annulée: finished for everyone, whatever dispoDe still says', () => {
    const c = commande({ statut: 'Annulée' });
    for (const role of ['Lukasz', 'LUMECAV', 'Admin']) {
      const s = suiteEtapes(payload(role, c), role, 'Annulée');
      expect(s).toMatchObject({ aMoi: false, terminee: true, prochaines: [] });
      expect(titreSuite(s)).toBe('Commande annulée : plus rien à faire.');
    }
  });
});

describe('suiteEtapes, fallback when nothing is yellow', () => {
  it('names the next unfinished step, flagged as not yet open, skipping a sautée step', () => {
    const etapes: EtapeSuite[] = [
      { numero: 0, etape: 'A', fait: true, dispo: false, externe: false, attenteDe: 'LUMECAV', qui2: ['LUMECAV'] },
      { numero: 1, etape: 'Expédiée', fait: false, sautee: true, dispo: false, externe: true, attenteDe: 'CBDOO' },
      { numero: 2, etape: 'B', fait: false, dispo: false, externe: true, attenteDe: 'CBDOO' },
    ];
    const s = suiteEtapes(etapes, 'LUMECAV', 'Payé');
    expect(s.aMoi).toBe(false);
    expect(s.prochaines).toEqual([
      { numero: 3, index: 2, etape: 'B', acteurs: null, automatique: false, attenteDe: 'CBDOO', dispo: false },
    ]);
    expect(ligneSuite(s.prochaines[0]!)).toBe('3 · B, en attente de CBDOO (pas encore ouverte)');
  });

  it('a parcel with every step done reads "ce colis", with no next step', () => {
    const etapes: EtapeSuite[] = [
      { numero: 0, etape: 'Fiche colis', fait: true, dispo: false, externe: false, attenteDe: 'LUMECAV', qui2: ['LUMECAV'] },
    ];
    const s = suiteEtapes(etapes, 'LUMECAV', '');
    expect(s).toMatchObject({ aMoi: false, terminee: false, prochaines: [] });
    expect(texteSuite(s, 'colis')).toBe('Votre partie est terminée pour ce colis.');
  });
});

/* ---------------------------------------------------------------------------
 * Review fixes: "Votre partie est terminée" only when the payload proves it, a missing
 * invoice never hides the handoff, and no block for someone with no step on the order.
 * ------------------------------------------------------------------------- */

/** A line on an order whose parcel has not arrived yet. */
const EN_ATTENTE = ligne({
  id: 'l-attente',
  ref_fournisseur: 'Amnesia',
  quantite_recue_kg: null,
  nouveau: 'oui',
  presence: null,
  analyse: null,
  analyse_fichier: null,
  checklist: null,
  sachets_diff: null,
  photo_produit: null,
  pret_a_produire: null,
  motifs: null,
  controle_le: null,
});

/** A new product ruled "Prêt à produire", labels stuck. */
const AMNESIA_PRET = ligne({
  id: 'l-amnesia',
  ref_fournisseur: 'Amnesia',
  nouveau: 'oui',
  batch: '143',
  ref_cbdoo: 'AMNESIA',
  caracteristiques: { odeur: 'forte' },
  nom_propose_id: 'n-1',
  pret_a_produire: 'Prêt à produire',
  motifs: null,
  grammage_sachet: 10,
  etiquettes_imprimees: '2026-09-26',
  sachets_etiquetes: '2026-09-26',
});

/** Lemon Haze ruled "Prêt à produire", labels not stuck yet (LUMECAV's yellow step). */
const LEMON_PRET = ligne({
  id: 'l-lemon',
  ref_fournisseur: 'Lemon Haze',
  batch: '144',
  ref_cbdoo: 'LEMON-HAZE',
  pret_a_produire: 'Prêt à produire',
  motifs: null,
  grammage_sachet: 10,
});

const PRIX = { '1': 8, '4': 28, '10': 60, '20': 110, '50': 250, '100': 450 };

/** Karol proposed the prices; Lukasz has not validated them. */
const FICHE_PRIX_PROPOSES: FicheRow = {
  ligne_id: 'l-amnesia',
  statut: 'Photos OK',
  prix: PRIX,
  prix_etat: 'proposé',
  prix_propose_par: 'Karol',
  prix_valide_par: null,
  prix_date: null,
};

const AVANT_PAIEMENT = {
  facture_fichier: null,
  date_paiement: null,
  paye_par: null,
  preuve_virement: null,
};

describe("review fixes: the title is proved from the viewer's own steps", () => {
  it('Karol after "Prix proposés" is not told his part is over: En ligne and Terminé are still his', () => {
    const c = commande({ facture_fichier: 'commande/CMD-2026-001/facture/f.pdf' });
    const s = suiteEtapes(
      payload('Karol', c, [AMNESIA_PRET], [REC], { 'l-amnesia': FICHE_PRIX_PROPOSES }),
      'Karol',
      c.statut,
    );

    expect(s.aMoi).toBe(false);
    expect(s.finie).toBe(false);
    expect(titreSuite(s)).toBe("Rien à faire pour vous sur cette commande pour l'instant.");
    expect(s.prochaines.map((p) => [p.etape, p.acteurs])).toEqual([['[Amnesia] Prix validés', ['Lukasz']]]);
  });

  it('LUMECAV on an order at "Devis reçu" or "Vérifié" is not told its part is over', () => {
    for (const statut of ['Devis reçu', 'Vérifié']) {
      const c = commande({
        statut,
        ...AVANT_PAIEMENT,
        ...(statut === 'Devis reçu' ? { verifie_le: null, verifie_par: null } : {}),
      });
      const s = suiteEtapes(payload('LUMECAV', c, [EN_ATTENTE], [], {}), 'LUMECAV', statut);

      expect(s.aMoi).toBe(false);
      expect(s.participe).toBe(true);
      expect(s.finie).toBe(false);
      expect(titreSuite(s)).toBe("Rien à faire pour vous sur cette commande pour l'instant.");
    }
  });

  it('Gauthier on an order with no new product has no step on it: no block', () => {
    const s = suiteEtapes(payload('Gauthier', commande(), [LEMON], [REC], {}), 'Gauthier', 'Réception en cours');
    expect(s.participe).toBe(false);
    expect(s.finie).toBe(false);
  });

  it('Lukasz on a standalone parcel has no step on it: no block; LUMECAV does', () => {
    const r: ReceptionRow = { ...REC, cmd_id: null, video: null };
    const sv = suiviReception(r, [], AUJOURDHUI);

    const lukasz = suiteEtapes(redige(sv.etapes, 'Lukasz', sv.ctx), 'Lukasz', '');
    expect(lukasz.participe).toBe(false);
    expect(lukasz.finie).toBe(false);

    const lumecav = suiteEtapes(redige(sv.etapes, 'LUMECAV', sv.ctx), 'LUMECAV', '');
    expect(lumecav.participe).toBe(true);
    expect(lumecav.aMoi).toBe(true);
  });

  it('says "Votre partie est terminée" when nothing more can reach the viewer', () => {
    // Every line controlled and ruled, invoice in, only LUMECAV's labels left.
    const c = commande({ facture_fichier: 'commande/CMD-2026-001/facture/f.pdf' });
    const lignes = [ligne({ ...LEMON_PRET, nouveau: 'non' })];
    const s = suiteEtapes(payload('Karol', c, lignes, [REC], {}), 'Karol', c.statut);

    expect(s).toMatchObject({ aMoi: false, participe: true, finie: true, secondaires: [] });
    expect(titreSuite(s)).toBe('Votre partie est terminée pour cette commande.');
    expect(s.prochaines.map((p) => [p.etape, p.acteurs])).toEqual([['[Lemon Haze] Étiquettes imprimées', ['LUMECAV']]]);
  });

  it('never tells LUMECAV or Gauthier it is over while a step they cannot see is still open', () => {
    // LUMECAV has stuck every label: stock placement comes next, outside the Parcours, and
    // "Clôturée" (redacted to LUMECAV) is still open.
    const c = commande({ facture_fichier: 'commande/CMD-2026-001/facture/f.pdf' });
    const lignes = [
      ligne({ ...LEMON_PRET, nouveau: 'non', etiquettes_imprimees: '2026-09-26', sachets_etiquetes: '2026-09-26' }),
    ];
    const lumecav = suiteEtapes(payload('LUMECAV', c, lignes, [REC], {}), 'LUMECAV', c.statut);
    expect(lumecav.aMoi).toBe(false);
    expect(lumecav.finie).toBe(false);

    // Gauthier wrote the Amnesia sheet, but a second new line is still in quality control.
    const fiche: FicheRow = { ...FICHE_AMNESIA, statut: 'Fiche rédigée' };
    const autre = ligne({ ...EN_ATTENTE, id: 'l-autre', ref_fournisseur: 'Gelato', presence: 'présent' });
    const gauthier = suiteEtapes(
      payload('Gauthier', c, [AMNESIA_PRET, autre], [REC], { 'l-amnesia': fiche }),
      'Gauthier',
      c.statut,
    );
    expect(gauthier.aMoi).toBe(false);
    expect(gauthier.participe).toBe(true);
    expect(gauthier.finie).toBe(false);
  });
});

describe('review fixes: the Lukasz to LUMECAV handoff after "Payée"', () => {
  it('Lukasz right after "Payée" with no invoice: the block shows and names "Colis reçu" by LUMECAV', () => {
    const verifiee = commande({ statut: 'Vérifié', ...AVANT_PAIEMENT });
    const avant = suiteEtapes(payload('Lukasz', verifiee, [EN_ATTENTE], [], {}), 'Lukasz', 'Vérifié');
    expect(avant.aMoi).toBe(true);

    const payee = commande({ statut: 'Payé', facture_fichier: null });
    for (const role of ['Lukasz', 'Karol']) {
      const s = suiteEtapes(payload(role, payee, [EN_ATTENTE], [], {}), role, 'Payé');

      // The aMoi true to false transition is what fires the toast on the "Payée" click.
      expect(s.aMoi).toBe(false);
      expect(s.participe).toBe(true);
      expect(s.prochaines[0]).toMatchObject({ etape: 'Colis reçu', acteurs: ['LUMECAV'], dispo: true });
      expect(s.secondaires.map((p) => p.etape)).toEqual(['Facture reçue']);
      expect(titreSuite(s)).toBe("Rien d'urgent pour vous sur cette commande pour l'instant.");
      expect(texteSuite(s)).toContain('Colis reçu, par LUMECAV');
    }
  });

  it('Karol after "Prix proposés" with no invoice: the block shows, the invoice is listed under it', () => {
    const c = commande({ facture_fichier: null });
    const s = suiteEtapes(
      payload('Karol', c, [AMNESIA_PRET], [REC], { 'l-amnesia': FICHE_PRIX_PROPOSES }),
      'Karol',
      c.statut,
    );

    expect(s.aMoi).toBe(false);
    expect(s.finie).toBe(false);
    expect(s.secondaires.map((p) => p.etape)).toEqual(['Facture reçue']);
    expect(s.prochaines.map((p) => [p.etape, p.acteurs])).toEqual([['[Amnesia] Prix validés', ['Lukasz']]]);
  });
});

/* ---------------------------------------------------------------------------
 * Wave 12, the user's decision of 2026-09-26: the redacted payload now carries who is
 * expected on a step still to do, and still nothing else of someone else's step.
 * ------------------------------------------------------------------------- */

/** Every field of the restricted bar, sorted: number, dot flags, title, collapsed label. */
const BARRE = ['attente', 'attenteDe', 'bloque', 'dispo', 'etape', 'externe', 'fait', 'litige', 'numero', 'sautee'];

describe('the redacted payload names who is expected next, and nothing more', () => {
  // Verified by Karol and paid by Lukasz (dates, actors, proof file), Amnesia priced by
  // Karol (amounts), Lemon Haze still in Litige (a ruling to do), the invoice in (a file).
  const c = commande({ facture_fichier: 'commande/CMD-2026-001/facture/f.pdf', double_check: 'OK' });
  const lignes = [AMNESIA_PRET, LEMON];
  const fiches = { 'l-amnesia': FICHE_PRIX_PROPOSES };
  const RESTREINTS = ['LUMECAV', 'Gauthier'];

  it('the fixture really holds dates, files, amounts and actors on the steps that get redacted', () => {
    const complet = payload('Lukasz', c, lignes, [REC], fiches);
    for (const role of RESTREINTS) {
      const numeros = payload(role, c, lignes, [REC], fiches)
        .filter((x) => x.externe)
        .map((x) => x.numero);
      const texte = JSON.stringify(complet.filter((x) => numeros.includes(x.numero)));
      expect(texte).toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(texte).toContain('commande/CMD-2026-001/facture/f.pdf');
      expect(texte).toContain('€');
      expect(texte).toContain('"qui":"Karol"');
    }
  });

  it('a done or skipped step carries the bar only; a step still to do adds qui2 and nothing else', () => {
    for (const role of RESTREINTS) {
      const externes = payload(role, c, lignes, [REC], fiches).filter((x) => x.externe);
      const faites = externes.filter((x) => x.fait || x.sautee);
      const aFaire = externes.filter((x) => !x.fait && !x.sautee);
      // Both halves are populated, so neither assertion below is vacuous.
      expect(faites.length).toBeGreaterThan(0);
      expect(aFaire.length).toBeGreaterThan(0);

      for (const x of faites) expect(Object.keys(x).sort()).toEqual(BARRE);
      for (const x of aFaire) expect(Object.keys(x).sort()).toEqual([...BARRE, 'qui2'].sort());
      // The expected actors are role names and nothing else.
      for (const x of aFaire) {
        for (const q of x.qui2 ?? []) expect([...NOMS, 'LUMECAV', 'Automatique']).toContain(q);
      }
    }
  });

  it('no date, no file, no amount, and no actor on a done step, anywhere in a redacted step', () => {
    for (const role of RESTREINTS) {
      const externes = payload(role, c, lignes, [REC], fiches).filter((x) => x.externe);
      const texte = JSON.stringify(externes);
      expect(texte).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(texte).not.toMatch(/\.(pdf|jpe?g|png|mp4|webm)\b|commande\/|ligne\/|reception\//);
      expect(texte).not.toContain('€');

      // Who did a done step, or who was expected on it, is never sent.
      const faites = JSON.stringify(externes.filter((x) => x.fait || x.sautee));
      for (const nom of [...NOMS, 'Admin', 'Automatique']) expect(faites).not.toContain(`"${nom}"`);
    }
  });
});
