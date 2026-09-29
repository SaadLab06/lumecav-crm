/**
 * Constants ported verbatim from `crm-lumecav-maquette-31.html` lines 239 to 330 plus
 * `ECH_CHAMPS` at line 447. Every French string, accent and casing is the mockup's, so a
 * label rendered here is byte for byte the label the spec prints.
 *
 * This module has no imports on purpose. `src/domain/**` is imported by a Supabase Edge
 * Function running on Deno as well as by the browser and by vitest, so it stays free of
 * React, supabase-js, TanStack Query and every node builtin. PLAN.md risk R2, enforced by
 * a `no-restricted-imports` rule in `eslint.config.js`.
 *
 * `COEF_PRIX` is deliberately absent: it is dead in the mockup and PLAN.md decision C3
 * drops it. Pricing is LU-17 and prices stay hand typed per spec step 87.
 */

/* ---------- roles ---------- */

export const ROLES = ['Lukasz', 'Karol', 'LUMECAV', 'Gauthier', 'Jay', 'Admin'] as const;
export type Role = (typeof ROLES)[number];

/** The five humans. `Admin` is a technical account and never owns a task. */
export const PERSONNES = ['Lukasz', 'Karol', 'LUMECAV', 'Gauthier', 'Jay'] as const;
export type Personne = (typeof PERSONNES)[number];

/**
 * Journal and chip colours. Wider than `Role` because the mockup also colours the two
 * non human actors that write to the Journal.
 */
export const ROLE_COLOR: Record<string, string> = {
  Lukasz: '#2e5e9e',
  Karol: '#7a4fa3',
  LUMECAV: '#2e7d4f',
  Gauthier: '#a8437a',
  Jay: '#6a7a2f',
  Admin: '#2b2f2d',
  Automatique: '#c2452e',
  Simulation: '#8b939a',
};

/* ---------- state machines ---------- */

export const STATUTS = [
  'Devis reçu',
  'Vérifié',
  'Payé',
  'Expédié',
  'Réception en cours',
  'Clôturée',
] as const;
export type Statut = (typeof STATUTS)[number];

/**
 * `STATUTS` is the kanban column list, which is exactly why `Annulée` is absent from it:
 * a cancelled order leaves the board and is archived, it does not sit in a column. That
 * matches the mockup, where `STATUTS` drives the columns and `'Annulée'` is handled out
 * of band.
 *
 * `StatutCommande` is every value `commande.statut` can actually hold, and it is what any
 * predicate reading that column must accept. Typing a guard as `Statut` compiles until a
 * cancelled order reaches it.
 */
export const STATUT_ANNULEE = 'Annulée' as const;
export type StatutCommande = Statut | typeof STATUT_ANNULEE;

export const STATUTS_FICHE = [
  'Caractéristiques remplies',
  'Nom validé',
  'Fiche rédigée',
  'Photos OK',
  'En ligne',
  'Terminé',
] as const;
export type StatutFiche = (typeof STATUTS_FICHE)[number];

/* ---------- product classification ---------- */

export const CATEGORIES = ['Cher', 'Moyen', 'Destock'] as const;
export type Categorie = (typeof CATEGORIES)[number];

export const TYPES = ['Fleur', 'Résine', 'Autres'] as const;
export type TypeProduit = (typeof TYPES)[number];

export const MOTIFS_AVOIR = ['écart facture', 'litige', 'retour fournisseur', 'autre'] as const;
export type MotifAvoir = (typeof MOTIFS_AVOIR)[number];

/* ---------- order verification checkboxes, spec step 11 ---------- */

/** `[key, label, spec field number or null]`. */
export type CaseVerification = readonly [key: string, label: string, champ: number | null];

export const CASES: readonly CaseVerification[] = [
  ['prix', "Prix d'achat / g", 12],
  ['tva', 'TVA', null],
  ['fournisseur', 'Fournisseur', 7],
  ['iban', 'IBAN', null],
];

/* ---------- quality control, spec steps 40 to 46 ---------- */

/** `[key, label, accepted answers, the answer that passes]`. */
export type LigneChecklist = readonly [
  key: string,
  label: string,
  options: readonly string[],
  attendu: string,
];

export const CHECKLIST: readonly LigneChecklist[] = [
  ['graines', 'Graines', ['oui', 'non'], 'non'],
  ['moisi', 'Moisi', ['oui', 'non'], 'non'],
  ['humidite', 'Humidité', ['trop sec', 'OK', 'trop humide'], 'OK'],
  ['nettoyer', 'À nettoyer', ['oui', 'non'], 'non'],
  ['branches', 'Branches', ['oui', 'non'], 'non'],
  ['odeur', 'Odeur OK', ['oui', 'non'], 'oui'],
  ['odeurEcrasee', 'Même odeur tête écrasée', ['oui', 'non'], 'oui'],
  ['desagregent', 'Têtes qui se désagrègent', ['oui', 'non'], 'non'],
  ['couleur', 'Couleur OK', ['oui', 'non'], 'oui'],
  ['identique', 'Identique au lot précédent', ['oui', 'non'], 'oui'],
  ['smallbud', 'Présence de small bud', ['oui', 'non'], 'non'],
  ['trim', 'Présence de trim', ['oui', 'non'], 'non'],
];

/** Free text characteristics captured for a new product. `[key, label]`. */
export const CARACS: readonly (readonly [key: string, label: string])[] = [
  ['odeur', 'Odeur'],
  ['aspect', 'Aspect'],
  ['gout', 'Goût'],
  ['couleur', 'Couleur'],
  ['taille', 'Taille des fleurs'],
];

/* ---------- sample evaluation, spec step 79 ---------- */

/** `[key, label, input kind, options when the kind is a select]`. */
export type ChampEchantillon = readonly [
  key: string,
  label: string,
  kind: 'text' | 'select' | 'number',
  options?: readonly string[],
];

export const ECH_CHAMPS: readonly ChampEchantillon[] = [
  ['nom', 'Nom donné par le fournisseur', 'text'],
  ['type', 'Fleur ou Résine', 'select', ['Fleur', 'Résine']],
  ['taille', 'Taille des buds', 'select', ['Grande', 'Small bud']],
  ['aspect', 'Aspect des buds (ou résine)', 'text'],
  ['odeur', 'Odeur des buds (ou résine)', 'text'],
  ['gout', 'Goût', 'text'],
  ['note', 'Note /10', 'number'],
  ['menu', 'Rajouter au menu ?', 'select', ['Oui', 'Non']],
  ['commentaire', 'Commentaire', 'text'],
];

/* ---------- stock ---------- */

/** Grams per bag, by category. */
export const GRAMMAGE: Record<Categorie, number> = { Cher: 250, Moyen: 500, Destock: 1000 };

/** Grams kept in the local warehouse before the rest goes to the box, by category. */
export const MAX_LOCAL: Record<Categorie, number> = { Cher: 500, Moyen: 1000, Destock: 2000 };

/** Sale sizes in grams, used for the price grid and for stock movements. */
export const VARIATIONS = [1, 4, 10, 20, 50, 100] as const;

/**
 * The 13 ledger types of the stock pipeline v10 (field 55), in the mockup's order, and the
 * one source (field 56) each must carry. The database refuses any other pair
 * (`mouvement_type_source`, migration 0725).
 */
export const TYPES_MVT = [
  'Réception',
  'Vente',
  'Vente Box produit',
  'Fin de sachet',
  'Small bud',
  'Trim',
  'Annulation vente',
  'Échantillon',
  'Cadeau',
  'Échange',
  'Renvoi',
  'Retour',
  'Inventaire',
] as const;
export type TypeMouvement = (typeof TYPES_MVT)[number];

/** Field 56, the filter list of screen N. */
export const SOURCES_MVT = ['Réception', 'Site', 'Scan', 'SAV', 'Inventaire'] as const;
export type SourceMouvement = (typeof SOURCES_MVT)[number];

export const SOURCE_DU_TYPE: Record<TypeMouvement, SourceMouvement> = {
  Réception: 'Réception',
  Vente: 'Site',
  'Vente Box produit': 'Site',
  'Fin de sachet': 'Scan',
  'Small bud': 'Scan',
  Trim: 'Scan',
  'Annulation vente': 'SAV',
  Échantillon: 'SAV',
  Cadeau: 'SAV',
  Échange: 'SAV',
  Renvoi: 'SAV',
  Retour: 'Réception',
  Inventaire: 'Inventaire',
};

/** The five types the CRM SAV writes (columns 9 to 12). */
export const TYPES_SAV = ['Annulation vente', 'Échantillon', 'Cadeau', 'Échange', 'Renvoi'] as const;

/** Field 53. */
export const FORMES = ['big bud', 'small bud', 'trim'] as const;

/** Days of the week someone goes to the rented storage box. 1 is Monday, 4 is Thursday. */
export const JOURS_BOX = [1, 4] as const;

/** Days between two automatic reminders on a late order, spec step 24. */
export const SEUIL_RETARD = 2;

/* ---------- reminders and waiting times, steps 24, 25, 29, 35, 93 ---------- */

/**
 * Step 35: a line "colis attendu" turns orange once it has waited more than this many days
 * for its next parcel (day 15 on). No message and never an automatic `Pas reçu`: Lukasz
 * decides. Owner default of 2026-09-28 ("orange after 14 days"), the spec sets no deadline.
 */
export const SEUIL_COLIS_ATTENDU_JOURS = 14;

/**
 * Step 93, "Personne relancée selon le statut" (Saad lane, column 93): who the daily
 * reminder names for a product sheet stuck in each status. `Terminé` is never reminded.
 * `app.job_relances()` (migration 0732) holds the same table in SQL.
 */
export const RELANCE_FICHE: Readonly<Record<StatutFiche, Role | null>> = {
  'Caractéristiques remplies': 'Gauthier',
  'Nom validé': 'Gauthier',
  'Fiche rédigée': 'Karol',
  'Photos OK': 'Karol',
  'En ligne': 'Karol',
  Terminé: null,
};

/**
 * Step 29, "Liste des transporteurs": the carriers the label reading recognises.
 * CHRONOPOST, COLISSIMO and GLS are Lukasz's list of 18/09; DPD, UPS, DHL and MONDIAL RELAY
 * are the owner default of 2026-09-28. The n8n label schema must list the same values.
 */
export const TRANSPORTEURS = ['CHRONOPOST', 'COLISSIMO', 'GLS', 'DPD', 'UPS', 'DHL', 'MONDIAL RELAY'] as const;
export type Transporteur = (typeof TRANSPORTEURS)[number];

/* ---------- access matrix ---------- */

/** Screens listed in the screen S matrix, in the mockup's order. Port of `ECRANS`. */
export const ECRANS_ACCES: readonly (readonly [ecran: string, label: string])[] = [
  ['A', 'Commandes'],
  ['U', 'Colis / Parcours'],
  ['D', 'Fournisseurs'],
  ['K', 'Produits'],
  ['M', 'Scan'],
  ['L', 'Stock'],
  ['N', 'Mouvements'],
  ['Q', 'Mon poste'],
  ['R', 'Journal'],
  ['S', 'Accès'],
];

/**
 * The left nav, port of the mockup's own `NAV` (line 1611). Same screens and same order as
 * `ECRANS_ACCES`, one label apart: U reads "Colis" in the menu and "Colis / Parcours" in
 * the screen S matrix, exactly as the mockup has it.
 */
export const ECRANS_NAV: readonly (readonly [ecran: string, label: string])[] = [
  ['A', 'Commandes'],
  ['U', 'Colis'],
  ['D', 'Fournisseurs'],
  ['K', 'Produits'],
  ['M', 'Scan'],
  ['L', 'Stock'],
  ['N', 'Mouvements'],
  ['Q', 'Mon poste'],
  ['R', 'Journal'],
  ['S', 'Accès'],
];

export const NIVEAUX = ['rien', 'voir', 'modifier'] as const;
export type Niveau = (typeof NIVEAUX)[number];

/* ---------- demo date ---------- */

/** The mockup's simulated "today". Seeded data is dated relative to it. */
export const DATE_DEMO = '2026-09-13';

/* ---------- proposed product names, spec step 60 ---------- */

export interface NomPropose {
  id: string;
  nom: string;
  origine: string;
  ajoutePar: string;
  date: string;
  batch: string | null;
}

export const NOMS_DEFAUT: readonly NomPropose[] = [
  {
    id: 'n1',
    nom: 'Purple Haze',
    origine: "nom recyclé d'un produit en rupture",
    ajoutePar: 'Gauthier',
    date: '2026-08-20',
    batch: null,
  },
  {
    id: 'n2',
    nom: 'Mango Kush',
    origine: 'nouveau nom',
    ajoutePar: 'Gauthier',
    date: '2026-08-20',
    batch: null,
  },
  {
    id: 'n3',
    nom: 'Cheese',
    origine: "nom recyclé d'un produit en rupture",
    ajoutePar: 'Lukasz',
    date: '2026-09-02',
    batch: null,
  },
];

/* ---------- AI fixture catalogues ---------- */

export interface LigneDevisLue {
  ref: string;
  q: number;
  p: number;
}

/** What the supplier sends on WhatsApp, as the fixtures driver reads it back. */
export interface FichierSimule {
  mode: 'Devis' | 'Facture';
  label: string;
  nom: string;
  fournisseurLu?: string;
  montant?: number;
  iban?: string;
  dateFacture?: string;
  nonPdf?: boolean;
  lignes?: readonly LigneDevisLue[];
}

export const FICHIERS: Record<string, FichierSimule> = {
  devis_gv: {
    mode: 'Devis',
    label: 'Devis Green Valley : 10 kg Amnesia + 5 kg Lemon Haze',
    nom: 'Devis_GreenValley_2026-014.pdf',
    fournisseurLu: 'Green Valley',
    montant: 7000,
    iban: 'FR76 3000 6000 0112 3456 7890 189',
    lignes: [
      { ref: 'Amnesia', q: 10, p: 0.45 },
      { ref: 'Lemon Haze', q: 5, p: 0.5 },
    ],
  },
  devis_sf: {
    mode: 'Devis',
    label: 'Devis Sunny Farms (fournisseur inconnu) : 3 kg Gorilla Glue',
    nom: 'Devis_SunnyFarms.pdf',
    fournisseurLu: 'Sunny Farms',
    montant: 1350,
    iban: 'ES91 2100 0418 4502 0005 1332',
    lignes: [{ ref: 'Gorilla Glue', q: 3, p: 0.45 }],
  },
  devis_ah: {
    mode: 'Devis',
    label: 'Devis Alpine Hemp : 4 kg Zkittlez, IBAN différent de la fiche',
    nom: 'Devis_AlpineHemp_2026-09.pdf',
    fournisseurLu: 'Alpine Hemp',
    montant: 2200,
    iban: 'CH56 0483 5012 3456 7800 9',
    lignes: [{ ref: 'Zkittlez', q: 4, p: 0.55 }],
  },
  devis_jpg: {
    mode: 'Devis',
    label: 'Fichier non PDF (photo.jpg)',
    nom: 'photo.jpg',
    nonPdf: true,
  },
  fact_ah: {
    mode: 'Facture',
    label: 'Facture Alpine Hemp reçue sans devis : 4 kg Zkittlez',
    nom: 'Facture_AH_2026-118.pdf',
    fournisseurLu: 'Alpine Hemp',
    montant: 2200,
    iban: 'CH93 0076 2011 6238 5295 7',
    dateFacture: '2026-09-12',
    lignes: [{ ref: 'Zkittlez', q: 4, p: 0.55 }],
  },
};

export interface PhotoEtiquetteSimulee {
  nom: string;
  exp?: string;
  transp?: string;
  illisible?: boolean;
}

export const PHOTOS_ETIQ: Record<string, PhotoEtiquetteSimulee> = {
  gv: { nom: 'etiquette_green_valley.jpg', exp: 'GREEN VALLEY SAS', transp: 'CHRONOPOST' },
  ah: { nom: 'etiquette_alpine_hemp.jpg', exp: 'ALPINE HEMP GMBH', transp: 'COLISSIMO' },
  inc: { nom: 'etiquette_expediteur_inconnu.jpg', exp: 'HEMP LOGISTICS BV', transp: 'GLS' },
  flou: { nom: 'etiquette_floue.jpg', illisible: true },
};
