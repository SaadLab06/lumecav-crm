/**
 * The Parcours, derived and never stored. PLAN.md section 0.
 *
 * `suivi()` walks an order, its receptions, its lines and their product sheets and emits a
 * step list; `dispoDe()` then marks each step yellow or not, purely from current entity
 * state. There is no `current_step` column anywhere, which is exactly why "several steps
 * can be yellow at once" works. Port of the mockup's `suivi`, `suiviReception`, `dispoDe`,
 * `prerequisU`, `indexU`, `attenteDe` and `correctionU`
 * (`docs/reference/mockup-v31-renders.js` lines 803 to 953,
 * `docs/reference/mockup-v31-actions.js` lines 287 to 308).
 *
 * ## Why this module imports nothing at all
 *
 * The same code runs in three places: the browser over TanStack Query's cached rows, a
 * Supabase Edge Function on Deno that produces the redacted step list for LUMECAV and
 * Gauthier, and vitest. Deno resolves local modules by exact file URL and rejects an
 * extensionless specifier, while `tsconfig.json` has no `allowImportingTsExtensions`, so
 * `./constants` and `./constants.ts` are each unusable in one of the two runtimes. A
 * handful of constants and four small predicates are therefore restated here rather than
 * imported, and that duplication is the price of one module running in both runtimes with
 * no bundler, no import map and no build step in between. The siblings they mirror are
 * named at each definition.
 *
 * Everything below is pure: plain rows in, plain results out. No React, no supabase-js, no
 * TanStack Query, no node builtin. `eslint.config.js` enforces the import ban.
 */

/* ---------------------------------------------------------------------------
 * Constants restated from src/domain/constants.ts. See the header.
 * ------------------------------------------------------------------------- */

/** Mirrors `STATUTS_FICHE`. The index in this array is the product sheet's progress. */
export const STATUTS_FICHE = [
  'Caractéristiques remplies',
  'Nom validé',
  'Fiche rédigée',
  'Photos OK',
  'En ligne',
  'Terminé',
] as const;

/** Mirrors `VARIATIONS`: sale sizes in grams, used for the "Prix proposés" detail line. */
const VARIATIONS = [1, 4, 10, 20, 50, 100] as const;

/** Mirrors `GRAMMAGE`: grams per bag, by category. */
const GRAMMAGE: Record<string, number> = { Cher: 250, Moyen: 500, Destock: 1000 };

/** Mirrors `SEUIL_RETARD`: days without progress before an order counts as blocked. */
export const SEUIL_RETARD = 2;

/**
 * The technical account that passes every actor list, as `estAdmin` in
 * `src/lib/session.ts`. Named rather than inlined so no comparison in this file reads as a
 * role literal in a permission check (PLAN.md decision C2).
 */
const ACTEUR_TOTAL = 'Admin';

/**
 * Lukasz, 2026-10-20: "I must have all access" (he could not print LUMECAV's labels). He may
 * act on every step like Admin; his own steps still decide where an order opens and whether
 * there is something for him (`estSonEtape`).
 */
const ACTEUR_PROPRIETAIRE = 'Lukasz';

/** The non human actor of "Clôturée", as the step's own `qui2` and the Journal name it. */
const ACTEUR_AUTOMATIQUE = 'Automatique';

/**
 * The two roles that see other people's steps as a bar and nothing more. This is the
 * spec's "everyone sees every step, but not every detail" rule, not a permission check:
 * what they may open is decided by `peutVoir` / `peutModifier` against the `acces` table
 * like everywhere else.
 */
const ROLES_EXTERNES: readonly string[] = ['LUMECAV', 'Gauthier'];

/**
 * Whether the restricted view applies to a role at all, independently of any one step.
 * Exported so the client can refuse to derive a Parcours in the browser for someone whose
 * detail must be withheld: deriving it there would read the very fields the server exists
 * to strip. View scoping, not a permission check (PLAN.md decision C2).
 */
export function vueRestreinte(role: string | null | undefined): boolean {
  return !!role && ROLES_EXTERNES.includes(role);
}

/** The warehouse, as it appears in a step's own `qui2` actor list throughout this module. */
const LE_MAGASIN = 'LUMECAV';

/**
 * Is this step one the warehouse can act on? Port of `(x.qui2||[]).includes('LUMECAV')`,
 * which the mockup uses for the nav badge on U (line 1602) and for the "Litige en cours"
 * panel. Reading a step's own actor list, which is what "is this step mine" means; screen
 * and panel permissions go through `peutVoir` / `peutModifier` (PLAN.md decision C2).
 */
export function etapeDuMagasin(x: { qui2?: readonly string[] | null } | null | undefined): boolean {
  return !!x && (x.qui2 ?? []).includes(LE_MAGASIN);
}

/* ---------------------------------------------------------------------------
 * Rows. Structural subsets of the generated table types, so a caller can hand over
 * whatever it already fetched.
 * ------------------------------------------------------------------------- */

export interface ProblemeCommande {
  enCours?: boolean;
  caseEnCause?: string;
  commentaire?: string;
  date?: string;
  par?: string;
}

export interface CommandeRow {
  id: string;
  statut: string;
  mode: string | null;
  date_creation: string | null;
  cree_par: string | null;
  fournisseur_id: string | null;
  fournisseur_lu: string | null;
  /** Joined supplier name. Falls back to `fournisseur_lu` when the join is absent. */
  fournisseur_nom?: string | null;
  fournisseur_valide: boolean;
  lignes_validees: boolean;
  devis_fichier: string | null;
  facture_fichier: string | null;
  double_check: string | null;
  probleme: ProblemeCommande | null;
  verifie_le: string | null;
  verifie_par: string | null;
  date_paiement: string | null;
  paye_par: string | null;
  preuve_virement: string | null;
  livraison_attendue: string | null;
  tracking: string | null;
  expedie_le: string | null;
  expedie_par: string | null;
  date_cloture: string | null;
}

export interface EchColis {
  oui?: boolean;
  nombre?: number | string | null;
  photo?: string | null;
}

export interface ReceptionRow {
  id: string;
  cmd_id: string | null;
  date_reception: string | null;
  cree_par: string | null;
  expediteur: string | null;
  transporteur: string | null;
  photo_etiquette: string | null;
  colis_abime: boolean;
  photo_carton: string | null;
  video: string | null;
  echantillons: boolean;
  photos_echantillons: string | null;
  ech_nombre: number | null;
  ech_colis: EchColis | null;
  ech_eval_le: string | null;
  ech_eval_par: string | null;
}

export interface LigneRow {
  id: string;
  cmd_id: string;
  ref_fournisseur: string;
  quantite_kg: number | null;
  quantite_recue_kg: number | null;
  categorie: string | null;
  nouveau: string | null;
  batch: string | null;
  ref_cbdoo: string | null;
  presence: string | null;
  analyse: string | null;
  analyse_fichier: string | null;
  checklist: Record<string, string> | null;
  sachets_diff: string | null;
  photo_produit: string | null;
  caracteristiques: Record<string, string> | null;
  nom_propose_id: string | null;
  pret_a_produire: string | null;
  motifs: string[] | null;
  controle_le: string | null;
  litige_tranche_le: string | null;
  commentaire_lukasz: string | null;
  grammage_sachet: number | null;
  etiquettes_imprimees: string | null;
  sachets_etiquetes: string | null;
}

export interface FicheRow {
  ligne_id: string;
  statut: string;
  prix: Record<string, number> | null;
  prix_etat: string;
  prix_propose_par: string | null;
  prix_valide_par: string | null;
  prix_date: string | null;
}

export interface JournalRow {
  qui: string | null;
  quand: string | null;
  objet: string | null;
  quoi: string | null;
  nouvelle: string | null;
}

/* ---------------------------------------------------------------------------
 * Small predicates. Each mirrors a sibling that cannot be imported here; the sibling is
 * named so the two stay in step by hand.
 * ------------------------------------------------------------------------- */

/** Mirrors `echOK` in `src/screens/reception/regles.ts`. */
export function echOK(r: { ech_colis: EchColis | null } | null | undefined): boolean {
  const e = r?.ech_colis ?? null;
  if (!e) return false;
  if (!e.oui) return true;
  return !!e.photo && Number(e.nombre) > 0;
}

/** Mirrors `analyseFaite` in `src/screens/reception/regles.ts`. */
export function analyseFaite(l: { analyse: string | null; analyse_fichier: string | null }): boolean {
  return l.analyse === 'Manquante' || (l.analyse === 'Reçue OK' && !!l.analyse_fichier);
}

/**
 * A line screen H can still act on: present, its supplier analysis settled, and no verdict
 * recorded yet. This is case `controle` of `dispoDe` plus that step's own `fait`, which is
 * `!!l.pret_a_produire`, and it is the one owner of the condition: screen H's index and the
 * Contrôler button on screen G both call it (wave 4 drift 3).
 */
export function controlable(l: {
  presence: string | null;
  analyse: string | null;
  analyse_fichier: string | null;
  pret_a_produire: string | null;
}): boolean {
  return l.presence === 'présent' && analyseFaite(l) && !l.pret_a_produire;
}

/** Mirrors `colisAttendu` in `src/screens/reception/regles.ts`. */
export function colisAttendu(l: { presence: string | null; pret_a_produire: string | null }): boolean {
  return l.presence === 'absent' && !l.pret_a_produire;
}

/** Mirrors `echEvalAttendue` in `src/domain/verdict.ts`. */
export function echEvalAttendue(r: ReceptionRow | null | undefined): boolean {
  if (!r) return false;
  if (r.ech_colis && r.ech_colis.oui && r.ech_colis.photo) return true;
  return !!(r.echantillons && r.photos_echantillons);
}

/**
 * Mirrors `echNombre` in `src/domain/verdict.ts`: how many samples a parcel declared.
 *
 * The mockup's own detail line also counts how many were flagged for the menu, which needs
 * the committed `echantillon` rows. `suivi`'s signature does not carry them, so the count
 * of samples is all this step's detail states.
 */
export function echNombre(r: ReceptionRow): number {
  const parColis = Number(r.ech_colis?.nombre);
  const parReception = Number(r.ech_nombre);
  const n = Number.isFinite(parColis) && parColis > 0 ? parColis : parReception;
  return Math.max(1, Number.isFinite(n) && n > 0 ? n : 1);
}

/** Mirrors `etapeH` in `src/domain/verdict.ts`: where a line sits on screen H. */
export function etapeH(l: LigneRow): 'fin' | 'O' | number {
  if (l.pret_a_produire) return 'fin';
  if (l.quantite_recue_kg == null) return 1;
  if (!l.checklist) return 2;
  if (!l.sachets_diff) return 3;
  if (!l.photo_produit) return 4;
  if (l.nouveau !== 'oui') return 4;
  if (!l.caracteristiques) return 5;
  if (!l.nom_propose_id) return 'O';
  return 6;
}

function problemeEnCours(c: CommandeRow): boolean {
  return !!(c.probleme && c.probleme.enCours);
}

/**
 * A closed order that was opened on a quote and never received its invoice. Written out by
 * hand in three places before wave 4; this is the one owner, and screens A and C call it.
 */
export function factureAttendue(c: { statut: string; mode: string | null; facture_fichier: string | null }): boolean {
  return c.statut === 'Clôturée' && c.mode !== 'Facture' && !c.facture_fichier;
}

/** Days between two `YYYY-MM-DD` strings, UTC so no timezone drift. */
export function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86_400_000);
}

function enRetard(c: CommandeRow, aujourdhui: string): boolean {
  return (
    (c.statut === 'Payé' || c.statut === 'Expédié') &&
    !!c.livraison_attendue &&
    c.livraison_attendue < aujourdhui
  );
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function eur(x: number | null | undefined): string {
  if (x == null) return '';
  return x.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' €';
}

function fournNom(c: CommandeRow): string {
  return c.fournisseur_nom || c.fournisseur_lu || '';
}

/** Mirrors `sachetsTxt` in `src/domain/verdict.ts`, taking the line directly. */
function sachetsTxt(l: LigneRow): string {
  const grammage = l.grammage_sachet ?? GRAMMAGE[l.categorie ?? 'Cher'] ?? GRAMMAGE.Cher;
  if (l.quantite_recue_kg == null || !grammage) return '';
  const totalG = Math.round(Number(l.quantite_recue_kg) * 1000);
  const n = Math.floor(totalG / grammage);
  const reste = totalG - n * grammage;
  const taille = grammage >= 1000 ? (grammage / 1000).toLocaleString('fr-FR') + ' kg' : grammage + ' g';
  const base = `${n} sachet${n > 1 ? 's' : ''} de ${taille}`;
  return reste ? `${base} + 1 sachet de ${reste} g` : base;
}

function dernier<T>(xs: readonly T[]): T | null {
  return xs.length ? (xs[xs.length - 1] as T) : null;
}

/* ---------------------------------------------------------------------------
 * The step list
 * ------------------------------------------------------------------------- */

export type KindEtape =
  | 'devis'
  | 'fournisseur'
  | 'lignes'
  | 'verif'
  | 'paiement'
  | 'expedition'
  | 'colis'
  | 'colis_attente'
  | 'video'
  | 'ech'
  | 'ech_eval'
  | 'presence'
  | 'analyse'
  | 'controle'
  | 'litige'
  | 'etiquettes'
  | 'fiche'
  | 'facture'
  | 'cloture'
  | 'fiche_colis'
  | 'relier'
  | 'photos_ech';

/** Where the step's "Ouvrir" lands. The mockup's `{screen, arg}`, kept verbatim. */
export interface LienEtape {
  screen: string;
  arg?: string | null;
}

export interface Etape {
  etape: string;
  fait: boolean;
  qui: string;
  quand: string;
  detail: string;
  lien: LienEtape | null;
  kind: KindEtape;
  qui2: readonly string[];
  /** Orange: a dispute, a reported problem or a parcel that has not arrived. */
  bloque: boolean;
  retard: boolean;
  /** Grey: `Expédié` passed without ever being marked. Never yellow. */
  sautee: boolean;
  /** The "waiting for a parcel" placeholder step, which is never counted as late work. */
  attente: boolean;
  /** Set on the seven product sheet steps, which survive an order's closure as unfinished. */
  fiche: boolean;
  /** Yellow dot: this person, or someone, can act on it now. Filled by `suivi`. */
  dispo: boolean;
  /** The reception this step belongs to, when it has one. */
  r: ReceptionRow | null;
  /** The line this step belongs to, when it has one. */
  l: LigneRow | null;
  /** The product sheet of `l`, when it has one. */
  f: FicheRow | null;
}

export interface ContexteParcours {
  commande: CommandeRow;
  lignes: readonly LigneRow[];
  receptions: readonly ReceptionRow[];
  fiches: Readonly<Record<string, FicheRow>>;
  aujourdhui: string;
}

export interface Suivi {
  etapes: Etape[];
  courant: Etape | null;
  dispos: Etape[];
  dernier: string;
  jours: number;
  bloque: boolean;
  faites: number;
  factureManquante: boolean;
  ctx: ContexteParcours;
}

/**
 * A reception that is not attached to an order has no order at all, yet its Parcours still
 * runs through the same `dispoDe` / `correctionPour` machinery. This stands in for the
 * missing order: every field null, so every order-level guard reads false and none of the
 * five order corrections is ever offered on a parcel, which is what the mockup does too.
 */
function commandePlaceholder(id: string): CommandeRow {
  return {
    id,
    statut: '',
    mode: null,
    date_creation: null,
    cree_par: null,
    fournisseur_id: null,
    fournisseur_lu: null,
    fournisseur_valide: false,
    lignes_validees: false,
    devis_fichier: null,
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
  };
}

/**
 * The derived step list for one order. Port of `suivi(c)`, in the mockup's exact order and
 * with its exact `etape` labels.
 *
 * `fiches` is keyed on `ligne_id`: a line with no entry has no product sheet yet, which is
 * the same thing as the mockup's absent `l.ficheProduit`.
 */
export function suivi(
  commande: CommandeRow,
  lignes: readonly LigneRow[],
  receptions: readonly ReceptionRow[],
  fiches: Readonly<Record<string, FicheRow>>,
  journal: readonly JournalRow[],
  // "Today" from app.aujourd_hui(), always passed in: this module never reads a clock.
  aujourdhui: string,
): Suivi {
  const c = commande;
  const ctx: ContexteParcours = { commande: c, lignes, receptions, fiches, aujourdhui };

  const J = journal.filter((j) => (j.objet ?? '').startsWith('Commande ' + c.id));
  const jf = (quoi: string, filtre?: (j: JournalRow) => boolean): JournalRow | null =>
    dernier(J.filter((j) => (j.quoi ?? '').includes(quoi) && (!filtre || filtre(j))));

  const st: Etape[] = [];
  const add = (
    etape: string,
    fait: boolean,
    qui: string | null | undefined,
    quand: string | null | undefined,
    detail: string | null | undefined,
    lien: LienEtape | null,
    opts: Partial<Etape> & { kind: KindEtape; qui2: readonly string[] },
  ) => {
    st.push({
      etape,
      fait: !!fait,
      qui: qui || '',
      quand: quand || '',
      detail: detail || '',
      lien: lien || null,
      bloque: false,
      retard: false,
      sautee: false,
      attente: false,
      fiche: false,
      dispo: false,
      r: null,
      l: null,
      f: null,
      ...opts,
    });
  };

  const lienC: LienEtape = { screen: 'C', arg: c.id };

  add(
    'Devis créé',
    true,
    c.cree_par,
    c.date_creation,
    c.devis_fichier || (c.mode === 'Facture' ? 'facture sans devis' : ''),
    lienC,
    { kind: 'devis', qui2: ['Lukasz'] },
  );

  const jF = jf('Fournisseur validé') ?? jf('Fournisseur rattaché');
  add('Fournisseur validé', c.fournisseur_valide, jF?.qui, jF?.quand, fournNom(c), lienC, {
    kind: 'fournisseur',
    qui2: ['Lukasz'],
  });

  const jL = jf('Lignes produits validées');
  add(
    'Lignes validées',
    c.lignes_validees,
    jL?.qui,
    jL?.quand,
    lignes.map((l) => l.ref_fournisseur).join(', '),
    lienC,
    { kind: 'lignes', qui2: ['Lukasz'] },
  );

  const annulee = c.statut === 'Annulée';
  const probleme = problemeEnCours(c);
  add(
    'Vérifiée',
    !!c.verifie_le,
    c.verifie_par,
    c.verifie_le,
    probleme ? 'problème signalé par ' + (c.probleme?.par ?? '') + ' : ' + (c.probleme?.commentaire ?? '') : '',
    lienC,
    { bloque: probleme, kind: 'verif', qui2: probleme ? ['Lukasz'] : ['Karol', 'Lukasz'] },
  );

  add('Payée', !!c.date_paiement, c.paye_par, c.date_paiement, c.preuve_virement, lienC, {
    kind: 'paiement',
    qui2: ['Karol', 'Lukasz'],
  });

  const recs = receptions.filter((r) => r.cmd_id === c.id);

  add(
    'Expédiée',
    !!c.expedie_le || recs.length > 0,
    c.expedie_par,
    c.expedie_le,
    c.expedie_le
      ? c.tracking
        ? 'tracking ' + c.tracking
        : ''
      : recs.length
        ? 'sautée : colis reçu sans expédition marquée'
        : '',
    lienC,
    {
      retard: enRetard(c, aujourdhui),
      kind: 'expedition',
      qui2: ['Karol', 'Lukasz'],
      sautee: !c.expedie_le && recs.length > 0,
    },
  );

  if (recs.length) {
    for (const r of recs) {
      add(
        'Colis reçu ' + r.id,
        true,
        r.cree_par,
        r.date_reception,
        (r.transporteur || '') + (r.colis_abime ? ' · colis abîmé' : ''),
        { screen: 'G', arg: r.id },
        { kind: 'colis', r, qui2: ['LUMECAV'] },
      );

      const jV = dernier(
        journal.filter(
          (j) => j.objet === 'Réception ' + r.id && j.quoi === "Vidéo d'ouverture enregistrée",
        ),
      );
      add('Vidéo ' + r.id, !!r.video, jV?.qui, jV?.quand, r.video, { screen: 'G', arg: r.id }, {
        kind: 'video',
        r,
        qui2: ['LUMECAV'],
      });

      const jE = jf('Échantillons dans le colis (' + r.id + ')');
      add(
        'Échantillons ' + r.id,
        echOK(r),
        jE?.qui,
        jE?.quand,
        r.ech_colis ? (r.ech_colis.oui ? 'oui, ' + (r.ech_colis.nombre || '?') + ' échantillon(s)' : 'non') : '',
        { screen: 'G', arg: r.id },
        { kind: 'ech', r, qui2: ['LUMECAV'] },
      );
    }
  } else {
    add(
      'Colis reçu',
      false,
      '',
      '',
      c.statut === 'Expédié' ? 'livraison attendue le ' + fmtDate(c.livraison_attendue) : '',
      { screen: 'E' },
      { attente: true, retard: enRetard(c, aujourdhui), kind: 'colis_attente', qui2: ['LUMECAV'] },
    );
  }

  for (const l of lignes) {
    const pre = '[' + l.ref_fournisseur + '] ';
    const rl = recs.length ? (recs[recs.length - 1] as ReceptionRow) : null;
    const lienG: LienEtape = rl ? { screen: 'G', arg: rl.id } : { screen: 'E' };
    const surLigne = (j: JournalRow) => (j.objet ?? '').endsWith('ligne ' + l.ref_fournisseur);

    const jP = jf('Présent / absent', surLigne);
    add(
      pre + 'Présent / absent',
      !!l.presence || l.pret_a_produire === 'Pas reçu',
      jP?.qui,
      jP?.quand,
      colisAttendu(l) ? 'colis attendu' : l.presence,
      colisAttendu(l) ? lienC : lienG,
      { bloque: colisAttendu(l), kind: 'presence', l, r: rl, qui2: ['LUMECAV'] },
    );

    if (l.pret_a_produire === 'Pas reçu') continue;

    const jA = jf('Analyse Fournisseur OK ?', surLigne);
    add(
      pre + 'Analyse fournisseur',
      analyseFaite(l),
      jA?.qui,
      jA?.quand,
      l.analyse ? l.analyse + (l.analyse_fichier ? ' · ' + l.analyse_fichier : '') : '',
      lienG,
      { kind: 'analyse', l, r: rl, qui2: ['LUMECAV', 'Karol'] },
    );

    const et = etapeH(l);
    const enCours = l.presence === 'présent' && !l.pret_a_produire && et !== 1;
    add(
      pre + 'Contrôle qualité',
      !!l.pret_a_produire,
      l.pret_a_produire ? 'LUMECAV' : '',
      l.controle_le,
      l.pret_a_produire
        ? l.pret_a_produire + (l.motifs && l.motifs.length ? ' : ' + l.motifs.join(', ') : '')
        : enCours
          ? 'en cours, étape ' + (et === 'O' ? 'nom' : et)
          : '',
      { screen: 'H', arg: l.id },
      { kind: 'controle', l, r: rl, qui2: ['LUMECAV'] },
    );

    if (l.pret_a_produire === 'Litige' || l.pret_a_produire === 'Problème fournisseur' || l.litige_tranche_le) {
      add(
        pre + 'Litige tranché',
        !!l.litige_tranche_le && l.pret_a_produire !== 'Problème fournisseur',
        l.litige_tranche_le ? 'Lukasz' : '',
        l.litige_tranche_le,
        l.litige_tranche_le
          ? (l.pret_a_produire ?? '') + (l.commentaire_lukasz ? ' · ' + l.commentaire_lukasz : '')
          : '',
        { screen: 'I' },
        {
          bloque: l.pret_a_produire === 'Litige' || l.pret_a_produire === 'Problème fournisseur',
          kind: 'litige',
          l,
          qui2: ['Lukasz'],
        },
      );
    }

    if (l.pret_a_produire === 'Prêt à produire') {
      const jI = jf('Étiquettes imprimées', surLigne);
      add(
        pre + 'Étiquettes imprimées',
        !!l.etiquettes_imprimees && !!l.sachets_etiquetes,
        jI?.qui,
        l.sachets_etiquetes || l.etiquettes_imprimees || '',
        l.etiquettes_imprimees
          ? sachetsTxt(l) + (l.sachets_etiquetes ? ', tous étiquetés' : ", étiquetage à confirmer")
          : '',
        { screen: 'J', arg: l.id },
        { kind: 'etiquettes', l, qui2: ['LUMECAV'] },
      );
    }

    const f = fiches[l.id] ?? null;
    if (l.nouveau === 'oui' && f) {
      const JF = journal.filter((j) => (j.objet ?? '').startsWith('Fiche produit '));
      const objetRef = 'Fiche produit ' + (l.ref_cbdoo ?? '');
      const jS = (stt: string) =>
        dernier(
          JF.filter(
            (j) =>
              j.quoi === 'Statut fiche produit' &&
              j.nouvelle === stt &&
              (j.objet === objetRef || j.objet === 'Fiche produit ' + l.batch),
          ),
        );
      const jFP = (quoi: string) => dernier(JF.filter((j) => j.quoi === quoi && j.objet === objetRef));
      const idx = (STATUTS_FICHE as readonly string[]).indexOf(f.statut);

      const QF: Record<string, readonly string[]> = {
        'Nom validé': ['Gauthier'],
        'Fiche rédigée': ['Gauthier'],
        'Photos OK': ['Karol'],
        'En ligne': ['Karol'],
        'Terminé': ['Karol'],
      };

      const paliers: readonly (readonly [string, number])[] = [
        ['Nom validé', 1],
        ['Fiche rédigée', 2],
        ['Photos OK', 3],
        ['En ligne', 4],
        ['Terminé', 5],
      ];

      for (const [stt, i] of paliers) {
        const j = jS(stt);
        add(
          pre + stt,
          idx >= i,
          j?.qui,
          j?.quand,
          stt === 'Nom validé' && idx >= 1 ? l.ref_cbdoo : '',
          { screen: 'K', arg: l.id },
          { fiche: true, kind: 'fiche', l, f, qui2: QF[stt] ?? [] },
        );

        if (stt !== 'Photos OK') continue;

        const jp = jFP('Prix de vente proposés');
        const jv = jFP('Prix de vente validés');
        const prixSaisis = f.prix_etat === 'proposé' || f.prix_etat === 'validé';
        add(
          pre + 'Prix proposés',
          prixSaisis,
          f.prix_propose_par,
          jp?.quand,
          prixSaisis ? VARIATIONS.map((v) => v + ' g ' + eur(f.prix?.[String(v)])).join(' · ') : '',
          { screen: 'K', arg: l.id },
          { fiche: true, kind: 'fiche', l, f, qui2: ['Karol'] },
        );
        add(
          pre + 'Prix validés',
          f.prix_etat === 'validé',
          f.prix_valide_par,
          f.prix_date || jv?.quand,
          '',
          { screen: 'K', arg: l.id },
          { fiche: true, kind: 'fiche', l, f, qui2: ['Lukasz'] },
        );
      }
    }
  }

  for (const r of recs.filter(echEvalAttendue)) {
    add(
      'Échantillons évalués ' + r.id,
      !!r.ech_eval_le,
      r.ech_eval_par,
      r.ech_eval_le,
      r.ech_eval_le ? echNombre(r) + ' échantillon(s)' : '',
      { screen: 'U', arg: c.id },
      { kind: 'ech_eval', r, qui2: ['LUMECAV'] },
    );
  }

  if (c.mode !== 'Facture') {
    const jFa = jf('Facture (fichier)');
    add(
      'Facture reçue',
      !!c.facture_fichier,
      jFa?.qui,
      jFa?.quand,
      c.facture_fichier ? c.facture_fichier + (c.double_check ? ' · ' + c.double_check : '') : '',
      lienC,
      { kind: 'facture', qui2: ['Karol', 'Lukasz'] },
    );
  }

  add('Clôturée', c.statut === 'Clôturée', c.statut === 'Clôturée' ? 'Automatique' : '', c.date_cloture, '', lienC, {
    kind: 'cloture',
    qui2: ['Automatique'],
  });

  /* Commande clôturée : tout est fait, sauf la fiche produit, les étiquettes et la facture. */
  if (c.statut === 'Clôturée') {
    for (const x of st) {
      if (!x.fiche && x.kind !== 'etiquettes' && x.kind !== 'facture') {
        x.fait = true;
        x.bloque = false;
        x.retard = false;
      }
    }
  }

  const factureManquante = factureAttendue(c);

  let derniereDate = '';
  for (const x of st) if (x.fait && x.quand && x.quand > derniereDate) derniereDate = x.quand;

  for (const x of st) x.dispo = dispoDe(x, ctx);
  const dispos = st.filter((x) => x.dispo);

  let courant: Etape | null = dispos[0] ?? null;
  if (!courant) {
    for (const x of st) {
      if (!x.fait && x.kind !== 'expedition') {
        courant = x;
        break;
      }
    }
  }

  const jours = derniereDate ? diffDays(aujourdhui, derniereDate) : 0;
  const bloque =
    !annulee &&
    (c.statut !== 'Clôturée'
      ? st.some((x) => x.bloque || x.retard) || (!!courant && !courant.attente && jours > SEUIL_RETARD)
      : factureManquante && jours > SEUIL_RETARD);

  return {
    etapes: st,
    courant,
    dispos,
    dernier: derniereDate,
    jours,
    bloque,
    faites: st.filter((x) => x.fait).length,
    factureManquante,
    ctx,
  };
}

/**
 * The yellow-dot predicate. Port of the `dispoDe(x)` closure inside `suivi`, switching on
 * `kind` and reading nothing but current entity state, which is what lets several steps be
 * yellow at once.
 *
 * `expedition` returns false unconditionally: `Expédié` is optional and never yellow, the
 * yellow goes to "Colis reçu" instead.
 */
export function dispoDe(x: Etape, ctx: ContexteParcours): boolean {
  if (x.fait || x.sautee) return false;
  const c = ctx.commande;
  const l = x.l;
  const f = x.f;
  const recs = ctx.receptions.filter((r) => r.cmd_id === c.id);
  const recOK = recs.some((r) => !!r.video && echOK(r));

  switch (x.kind) {
    case 'devis':
      return true;
    case 'fournisseur':
      return true;
    case 'lignes':
      return !!c.fournisseur_valide;
    case 'verif':
      return !!c.lignes_validees;
    case 'paiement':
      return c.statut === 'Vérifié';
    case 'expedition':
      return false;
    case 'colis_attente':
      return !!c.date_paiement;
    case 'colis':
      return true;
    case 'video':
      return true;
    case 'ech':
      return !!(x.r && x.r.video);
    case 'presence':
      return recOK;
    case 'analyse':
      return !!l && l.presence === 'présent';
    case 'controle':
      return !!l && controlable(l);
    case 'litige':
      return true;
    case 'etiquettes':
      return !!l && l.pret_a_produire === 'Prêt à produire' && !l.sachets_etiquetes;
    case 'fiche': {
      if (!f) return false;
      // The title is '[' + Réf. Fournisseur + '] ' + status, and since 0750 the reference may
      // hold brackets itself ("[TK/I] Teriyaki Sauce"): cut that exact prefix, never up to the
      // first "]", or no sheet step of such a line is ever yellow (Gauthier, 2026-10-21).
      const e = l ? x.etape.slice(('[' + l.ref_fournisseur + '] ').length) : x.etape;
      if (e === 'Nom validé') return f.statut === 'Caractéristiques remplies';
      if (e === 'Fiche rédigée') return f.statut === 'Nom validé';
      if (e === 'Photos OK') return f.statut === 'Fiche rédigée';
      if (e === 'Prix proposés') return f.statut === 'Photos OK' && f.prix_etat === 'à proposer';
      if (e === 'Prix validés') return f.prix_etat === 'proposé';
      if (e === 'En ligne') return f.statut === 'Photos OK' && f.prix_etat === 'validé';
      if (e === 'Terminé') return f.statut === 'En ligne';
      return false;
    }
    case 'ech_eval':
      return true;
    case 'facture':
      return !!c.date_paiement;
    case 'cloture':
      return false;
    default:
      return false;
  }
}

/**
 * The parcel's own shorter step list, for a reception that is not attached to an order
 * yet. Port of `suiviReception(r)`. Only one step is ever actionable here, so `dispo` is
 * set directly rather than through `dispoDe`.
 *
 * `aujourdhui` is required, as it is for `suivi`: it feeds the context `correctionPour`
 * reads, and this module never falls back to the host clock.
 */
export function suiviReception(r: ReceptionRow, journal: readonly JournalRow[], aujourdhui: string): Suivi {
  const J = journal.filter((j) => j.objet === 'Réception ' + r.id);
  const jf = (q: string) => dernier(J.filter((j) => (j.quoi ?? '').includes(q)));

  const base = (etape: string, fait: boolean, qui: string | null, quand: string | null, detail: string | null, kind: KindEtape): Etape => ({
    etape,
    fait: !!fait,
    qui: qui || '',
    quand: quand || '',
    detail: detail || '',
    lien: { screen: 'F', arg: r.id },
    kind,
    qui2: ['LUMECAV'],
    bloque: false,
    retard: false,
    sautee: false,
    attente: false,
    fiche: false,
    dispo: false,
    r,
    l: null,
    f: null,
  });

  const st: Etape[] = [];
  const ficheOk = !!r.photo_etiquette && (!r.colis_abime || !!r.photo_carton);
  const jp = jf('Photo étiquette');
  st.push(base('Fiche colis ' + r.id, ficheOk, jp?.qui ?? '', jp?.quand ?? '', r.expediteur, 'fiche_colis'));

  const jv = jf("Vidéo d'ouverture enregistrée");
  st.push(base("Vidéo d'ouverture", !!r.video, jv?.qui ?? '', jv?.quand ?? '', r.video, 'video'));

  const jr = jf('Reliée') ?? jf('Aucune commande');
  st.push(
    base(
      'Relier à une commande',
      !!r.cmd_id || r.echantillons,
      jr?.qui ?? '',
      jr?.quand ?? '',
      r.cmd_id || (r.echantillons ? 'échantillons sans commande' : ''),
      'relier',
    ),
  );

  if (r.echantillons) {
    const je = jf('Photos échantillons');
    st.push(
      base('Photos échantillons', !!r.photos_echantillons, je?.qui ?? '', je?.quand ?? '', r.photos_echantillons, 'photos_ech'),
    );
    if (r.photos_echantillons) {
      st.push(
        base(
          'Échantillons évalués',
          !!r.ech_eval_le,
          r.ech_eval_par ?? '',
          r.ech_eval_le ?? '',
          r.ech_eval_le ? echNombre(r) + ' échantillon(s)' : '',
          'ech_eval',
        ),
      );
    }
  }

  let courant: Etape | null = null;
  for (const x of st) {
    if (!x.fait) {
      courant = x;
      break;
    }
  }
  for (const x of st) x.dispo = x === courant;

  return {
    etapes: st,
    courant,
    dispos: courant ? [courant] : [],
    dernier: '',
    jours: 0,
    bloque: false,
    faites: st.filter((x) => x.fait).length,
    factureManquante: false,
    ctx: { commande: commandePlaceholder(r.id), lignes: [], receptions: [r], fiches: {}, aujourdhui },
  };
}

/**
 * "Not yet reachable": the step exists but the thing before it has not happened, so U
 * shows an "À venir" panel instead of the embedded screen. Port of `prerequisU(x,c)`.
 */
export function prerequisU(x: Etape, ctx: ContexteParcours): boolean {
  const c = ctx.commande;
  const r = x.r;
  const l = x.l;
  switch (x.kind) {
    case 'video':
      return !!(r && r.photo_etiquette && (!r.colis_abime || r.photo_carton));
    case 'relier':
      return !!(r && r.photo_etiquette && (!r.colis_abime || r.photo_carton) && r.video);
    case 'photos_ech':
      return !!(r && r.echantillons);
    case 'presence':
    case 'analyse':
      return !!(r && r.video && echOK(r));
    case 'controle':
      return !!l && l.presence === 'présent' && analyseFaite(l);
    case 'litige':
      return (
        !!l &&
        (l.pret_a_produire === 'Litige' || l.pret_a_produire === 'Problème fournisseur' || !!l.litige_tranche_le)
      );
    case 'etiquettes':
      return !!l && l.pret_a_produire === 'Prêt à produire' && !!l.grammage_sachet;
    case 'fiche':
      return !!x.f;
    case 'paiement':
      return !!c.verifie_le;
    case 'expedition':
      return !!c.date_paiement;
    case 'facture':
      return !!c.date_paiement;
    default:
      return true;
  }
}

/** Is this step the connected person's? The step's own `qui2`, never a screen permission. */
export function estSonEtape(qui2: readonly string[] | null | undefined, role: string | null | undefined): boolean {
  if (!role) return false;
  if (role === ACTEUR_TOTAL) return true;
  return (qui2 ?? []).includes(role);
}

/** May the connected person act on this step: their own, or any step for the owner. */
export function peutAgir(qui2: readonly string[] | null | undefined, role: string | null | undefined): boolean {
  return role === ACTEUR_PROPRIETAIRE || estSonEtape(qui2, role);
}

/**
 * Which step U lands on. Port of `indexU(c,et)`, minus its `S.ui.uStep` memory, because
 * the step index lives in the URL here.
 *
 * First yellow step the connected person can act on, else the first yellow overall, else
 * the first unfinished, else the last. "Facture reçue" is skipped by the first two passes
 * while it is not late: it is secondary work that would otherwise hijack the landing.
 */
export function indexU(etapes: readonly Etape[], role: string | null | undefined): number {
  const sec = (x: Etape) => x.kind === 'facture' && !x.retard;

  let i = etapes.findIndex((x) => x.dispo && !sec(x) && estSonEtape(x.qui2, role));
  if (i < 0) i = etapes.findIndex((x) => x.dispo && !sec(x));
  if (i < 0) i = etapes.findIndex((x) => x.dispo);
  if (i < 0) i = etapes.findIndex((x) => !x.fait);
  if (i < 0) i = etapes.length - 1;
  return Math.max(0, i);
}

/**
 * Where U goes once the step on screen is done. Spec: after the quality control "le Parcours
 * passe à l'étape suivante du produit (Étiquettes, ou Litige tranché), puis au produit
 * suivant", after the labels "au produit suivant, ou à la fin". Lukasz, 2026-10-21: "I
 * clicked here and nothing happen for next step".
 *
 * The step right after it when it is yellow and the person may act on it (the product's next
 * step; Lukasz passes every actor list, so after LUMECAV's control he gets its labels). Else
 * their next yellow step after `i`, else their first one before it, else -1: the same steps
 * as `indexU`'s first pass (their own, "Facture reçue" left out until late).
 */
export function prochaineEtape(
  etapes: readonly Pick<EtapeRedigee, 'dispo' | 'kind' | 'retard' | 'qui2'>[],
  i: number,
  role: string | null | undefined,
): number {
  const ouverte = (x: (typeof etapes)[number]) => x.dispo && !(x.kind === 'facture' && !x.retard);
  const juste = etapes[i + 1];
  if (juste && ouverte(juste) && peutAgir(juste.qui2, role)) return i + 1;
  const aMoi = (x: (typeof etapes)[number]) => ouverte(x) && estSonEtape(x.qui2, role);
  const apres = etapes.findIndex((x, k) => k > i && aMoi(x));
  return apres >= 0 ? apres : etapes.findIndex((x, k) => k < i && aMoi(x));
}

/**
 * Collapses a step's real actor list into the three coarse labels LUMECAV and Gauthier are
 * allowed to see. CBDOO is the company's own domain, so it stands for "someone here other
 * than LUMECAV". Port of `attenteDe(qui2)`.
 */
export function attenteDe(qui2: readonly string[] | null | undefined): string {
  const q = qui2 ?? [];
  if (q.includes('LUMECAV') && q.length === 1) return 'LUMECAV';
  if (q.includes('LUMECAV')) return 'LUMECAV ou CBDOO';
  return 'CBDOO';
}

/** LUMECAV and Gauthier, on a step that is not theirs. Port of `externe` in `renderU`. */
export function estExterne(role: string | null | undefined, x: Etape): boolean {
  if (!role) return false;
  return ROLES_EXTERNES.includes(role) && !peutAgir(x.qui2, role);
}

/* ---------------------------------------------------------------------------
 * "Corriger cette étape"
 * ------------------------------------------------------------------------- */

export interface Correction {
  /** The RPC name, exactly as `supabase/migrations/0[2-5]*.sql` declares it. */
  act: string;
  /** Named arguments, exactly as that RPC declares its parameters. */
  args: Record<string, string>;
  /**
   * Roles allowed to press the button, from the mockup's own `qui` lists. The three sheet
   * corrections all go through `k_corriger_fiche`, whose own assertion is the wider
   * Gauthier / Karol / Lukasz: the button is the stricter of the two, on purpose.
   */
  qui: readonly string[];
}

/**
 * The "Litige tranché" step's own `fait`: an arbitration is recorded and it did not rule
 * "Problème fournisseur", which leaves the step open rather than closing it.
 */
export function litigeTranche(l: { litige_tranche_le: string | null; pret_a_produire: string | null }): boolean {
  return !!l.litige_tranche_le && l.pret_a_produire !== 'Problème fournisseur';
}

/**
 * Case `litige` of `correctionPour`, whole. The one owner of "can this ruling still be
 * corrected", including the two guards `correctionPour` applies to every kind before
 * reaching its switch: the step must be `fait`, and the order must not be `Annulée`.
 *
 * Screen I copied only the switch-case tail and so offered the button after a "Problème
 * fournisseur" ruling, where screen U on the same line offered nothing (wave 4 drift 1).
 */
export function peutCorrigerLitige(
  l: { litige_tranche_le: string | null; pret_a_produire: string | null; etiquettes_imprimees: string | null },
  statutCommande: string,
): boolean {
  return (
    litigeTranche(l) &&
    statutCommande !== 'Annulée' &&
    !l.etiquettes_imprimees &&
    statutCommande !== 'Clôturée'
  );
}

/**
 * Port of `correctionU(x,c)`: the narrow compensating action offered on a completed step
 * for as long as the next step has not started. The 13 correctable states of PLAN.md
 * section 4.2, and `null` for everything else.
 *
 * Not blocked by a Slack having gone out, and not blocked by another actor having acted
 * since. Only by the pipeline moving on. That is what makes it a different mechanism from
 * the global "Retour" undo.
 *
 * The opening video, présent / absent and sample evaluation (step 79) have no correction
 * path here, matching the mockup exactly. Each is a real gap in the spec, flagged in
 * PLAN.md section 9, not an oversight of this port.
 */
export function correctionPour(x: Etape, ctx: ContexteParcours): Correction | null {
  const c = ctx.commande;
  if (!x || !x.fait || x.sautee || !c || c.statut === 'Annulée') return null;

  const recu = ctx.receptions.some((r) => r.cmd_id === c.id);
  const l = x.l;
  const f = x.f;
  // No p_aujourdhui: since 0707 the order RPCs stamp app.aujourd_hui() themselves.
  const surCommande = { p_cmd_id: c.id };

  switch (x.kind) {
    case 'fournisseur':
      return c.statut === 'Devis reçu'
        ? { act: 'c_corriger_fournisseur', args: surCommande, qui: ['Lukasz'] }
        : null;
    case 'lignes':
      return c.statut === 'Devis reçu' ? { act: 'c_corriger_lignes', args: surCommande, qui: ['Lukasz'] } : null;
    case 'verif':
      return c.statut === 'Vérifié'
        ? { act: 'c_corriger_verif', args: surCommande, qui: ['Karol', 'Lukasz'] }
        : null;
    case 'paiement':
      return c.statut === 'Payé' && !recu
        ? { act: 'c_corriger_paiement', args: surCommande, qui: ['Karol', 'Lukasz'] }
        : null;
    case 'expedition':
      return c.statut === 'Expédié' && !recu
        ? { act: 'c_corriger_expedition', args: surCommande, qui: ['Karol', 'Lukasz'] }
        : null;
    case 'colis':
      return x.r && x.r.cmd_id && !x.r.ech_colis && !ctx.lignes.some((y) => y.presence || y.pret_a_produire)
        ? { act: 'relier_corriger', args: { p_reception_id: x.r.id }, qui: ['LUMECAV'] }
        : null;
    case 'controle':
      return l && l.controle_le && !l.etiquettes_imprimees && !l.litige_tranche_le && !ctx.fiches[l.id]
        ? { act: 'h_corriger_controle', args: { p_ligne_id: l.id }, qui: ['LUMECAV'] }
        : null;
    case 'litige':
      return l && peutCorrigerLitige(l, c.statut)
        ? { act: 'i_corriger', args: { p_ligne_id: l.id }, qui: ['Lukasz'] }
        : null;
    case 'fiche': {
      if (!l || !f) return null;
      // Not on a closed order: it may have closed on this very name (0733 refuses it too).
      if (x.etape.endsWith('Nom validé') && f.statut === 'Nom validé' && c.statut !== 'Clôturée')
        return {
          act: 'k_corriger_fiche',
          args: { p_ligne_id: l.id, p_cible: 'Caractéristiques remplies' },
          qui: ['Gauthier', 'Lukasz'],
        };
      if (x.etape.endsWith('Fiche rédigée') && f.statut === 'Fiche rédigée')
        return {
          act: 'k_corriger_fiche',
          args: { p_ligne_id: l.id, p_cible: 'Nom validé' },
          qui: ['Gauthier', 'Lukasz'],
        };
      if (x.etape.endsWith('Photos OK') && f.statut === 'Photos OK' && f.prix_etat === 'à proposer')
        return {
          act: 'k_corriger_fiche',
          args: { p_ligne_id: l.id, p_cible: 'Fiche rédigée' },
          qui: ['Karol', 'Lukasz'],
        };
      if (x.etape.endsWith('Prix proposés') && f.prix_etat === 'proposé')
        return { act: 'k_corriger_prix_proposes', args: { p_ligne_id: l.id }, qui: ['Karol', 'Lukasz'] };
      if (
        x.etape.endsWith('Prix validés') &&
        f.prix_etat === 'validé' &&
        f.statut !== 'En ligne' &&
        f.statut !== 'Terminé'
      )
        return { act: 'k_corriger_prix_valides', args: { p_ligne_id: l.id }, qui: ['Lukasz'] };
      return null;
    }
    default:
      return null;
  }
}

/**
 * Which step kind a Mon poste task lands on. Port of the `parType` / `kindOf` maps inside
 * `A.qOuvrir`, mockup-v31-actions.js line 877.
 */
const KIND_PAR_TYPE_TACHE: Record<string, KindEtape> = {
  a_verifier: 'verif',
  a_reverifier: 'verif',
  probleme: 'verif',
  ecart: 'facture',
  facture_manquante: 'facture',
  retard: 'colis_attente',
  colis: 'colis_attente',
  absent: 'presence',
  qte_plus: 'controle',
  ech_colis: 'ech',
  analyse: 'analyse',
  litige: 'litige',
  litige_tranche: 'controle',
  nouveau_recu: 'presence',
  nom: 'fiche',
  prix: 'fiche',
  prix_valider: 'fiche',
  prix_valides: 'fiche',
  fiche: 'fiche',
  photos: 'fiche',
  carrousel: 'fiche',
  relance_fiche: 'fiche',
  ech_eval: 'ech_eval',
  ech_decision: 'ech_eval',
  recoller: 'etiquettes',
  pret: 'etiquettes',
};

const KIND_PAR_ECRAN: Record<string, KindEtape> = {
  H: 'controle',
  J: 'etiquettes',
  K: 'fiche',
  I: 'litige',
  G: 'presence',
  E: 'colis_attente',
  C: 'verif',
};

export function kindPourTache(type: string | null, ecran: string | null): KindEtape | null {
  if (type && KIND_PAR_TYPE_TACHE[type]) return KIND_PAR_TYPE_TACHE[type] as KindEtape;
  if (ecran && KIND_PAR_ECRAN[ecran]) return KIND_PAR_ECRAN[ecran] as KindEtape;
  return null;
}

/**
 * The step index a task card opens on: the first unfinished step of that kind, on that
 * line when the task names one, and failing that the first step of that kind at all.
 * Returns -1 so the caller can fall back to `indexU`.
 *
 * It reads the redacted shape rather than the full one, because the only caller is a Mon
 * poste card opening a Parcours it has already been served.
 */
export interface EtapeIdentifiable {
  kind?: KindEtape;
  fait: boolean;
  ligneId?: string | null;
}

export function indexPourTache(
  etapes: readonly EtapeIdentifiable[],
  kind: KindEtape | null,
  ligneId: string | null,
): number {
  if (!kind) return -1;
  const surLigne = (x: EtapeIdentifiable) => !ligneId || x.ligneId === ligneId;
  let i = etapes.findIndex((x) => x.kind === kind && surLigne(x) && !x.fait);
  if (i < 0) i = etapes.findIndex((x) => x.kind === kind && surLigne(x));
  return i;
}

/* ---------------------------------------------------------------------------
 * The restricted view
 * ------------------------------------------------------------------------- */

/**
 * One step as it leaves the server.
 *
 * An external step carries its number, its title, whether it is done, the `attente` flag,
 * the collapsed `attenteDe` label and the three flags that paint its dot. It carries no
 * `qui`, no `quand`, no `detail`, no `lien`, no `kind`, no line or reception id and no
 * correction descriptor. The client cannot render what the server did not send (PLAN.md
 * section 1.6).
 *
 * The dot flags stay because the spec's own restricted bar is "number, dot, title, and
 * En attente de CBDOO": without `fait`, `dispo` and `sautee` there is no dot to draw.
 *
 * One relaxation, decided by the user on 2026-09-26 ("i think its good to know who is the
 * next user who gonna do the action"): a step that is neither done nor skipped also keeps
 * `qui2`, the role(s) expected to act on it, so the "who is next" block can name them. A
 * done or skipped step keeps no actor at all, because that would say who did it. The bar
 * itself still prints only `attenteDe`, as the spec asks.
 */
export interface EtapeRedigee {
  numero: number;
  etape: string;
  fait: boolean;
  attente: boolean;
  attenteDe: string;
  externe: boolean;
  bloque: boolean;
  sautee: boolean;
  dispo: boolean;
  /**
   * `kind === 'litige'`, carried separately because `kind` itself is stripped from a
   * redacted step. Screen U paints the orange title, the `warn` dot and the "Litige en
   * cours / Appelle CBDOO" panel on this and on nothing else, which is the mockup's own
   * condition; it used to widen them to `bloque`, which is also set on `verif` when a
   * problem is signalled and on `presence` when a parcel is still expected (wave 4 U3).
   *
   * It is not actor information: it says what kind of step this is, which the step title
   * already states in French.
   */
  litige: boolean;
  kind?: KindEtape;
  qui?: string;
  quand?: string;
  detail?: string;
  lien?: LienEtape | null;
  qui2?: readonly string[];
  retard?: boolean;
  /** False when the step exists but what comes before it has not happened yet. */
  prerequis?: boolean;
  ligneId?: string | null;
  receptionId?: string | null;
  correction?: Correction | null;
  /**
   * The two values the `colis_attente` panel prints, carried because that step has no
   * reception and no line to read them from. Only on the unredacted branch, and the step
   * is LUMECAV's own, so nobody sees it who should not.
   */
  livraisonAttendue?: string | null;
  tracking?: string | null;
}

/**
 * Applies the restriction to a whole step list. Called server side by
 * `supabase/functions/parcours`, so LUMECAV and Gauthier never receive the fields they must
 * not see, and called client side by screen U over its own cached rows, so the two agree.
 */
export function redige(
  etapes: readonly Etape[],
  role: string | null | undefined,
  ctx?: ContexteParcours,
): EtapeRedigee[] {
  return etapes.map((x, numero) => {
    const commun = {
      numero,
      etape: x.etape,
      fait: x.fait,
      attente: x.attente,
      attenteDe: attenteDe(x.qui2),
      bloque: x.bloque,
      sautee: x.sautee,
      dispo: x.dispo,
      litige: x.kind === 'litige',
    };

    if (estExterne(role, x)) {
      // Who is expected next, on a step still to do (user decision of 2026-09-26). Never on
      // a done or skipped step: there it would read as who did it.
      return x.fait || x.sautee ? { ...commun, externe: true } : { ...commun, externe: true, qui2: [...x.qui2] };
    }

    return {
      ...commun,
      externe: false,
      kind: x.kind,
      qui: x.qui,
      quand: x.quand,
      detail: x.detail,
      lien: x.lien,
      qui2: x.qui2,
      retard: x.retard,
      prerequis: ctx ? prerequisU(x, ctx) : true,
      ligneId: x.l ? x.l.id : null,
      receptionId: x.r ? x.r.id : null,
      correction: ctx ? correctionPour(x, ctx) : null,
      // Only on the parcel step that prints them: every other step a role may act on would
      // otherwise hand Gauthier the order's delivery date and tracking (wave 14, P3-4).
      livraisonAttendue: ctx && x.kind === 'colis_attente' ? ctx.commande.livraison_attendue : null,
      tracking: ctx && x.kind === 'colis_attente' ? ctx.commande.tracking : null,
    };
  });
}

/* ---------------------------------------------------------------------------
 * "Votre partie est terminée": who acts next. Wave 11, asked for by the user on
 * 2026-09-26, beyond the 1:1 mockup.
 * ------------------------------------------------------------------------- */

/**
 * The fields `suiteEtapes` reads, which is a subset of `EtapeRedigee`: it runs on the list
 * as the server sent it, so it can never name more than the payload already carries.
 */
export interface EtapeSuite {
  numero: number;
  etape: string;
  fait: boolean;
  dispo: boolean;
  externe: boolean;
  attenteDe: string;
  sautee?: boolean;
  /** On an unredacted step, and on a redacted step still to do, as `redige` sends it. */
  qui2?: readonly string[];
  /** Only on an unredacted step, as `redige` sends it. */
  kind?: KindEtape;
  /** Only on an unredacted step, as `redige` sends it. */
  retard?: boolean;
  /** Carried on every step, redacted or not (`EtapeRedigee.litige`). */
  litige?: boolean;
}

export interface ProchaineEtape {
  /** 1-based, as screen U prints "Étape N / total". */
  numero: number;
  /** 0-based, for the `/parcours/:id/etape/:idx` link. */
  index: number;
  etape: string;
  /**
   * The people expected to act, from the step's own `qui2`, which `redige` now keeps on a
   * step still to do for every viewer (user decision of 2026-09-26). Admin is left out (it
   * can do everything, so naming it says nothing) and so is the automatic actor, which is
   * `automatique` instead. Null when the payload carried no actor list at all.
   */
  acteurs: readonly string[] | null;
  /** The step happens by itself ("Clôturée"): printed as "automatiquement", never as a person. */
  automatique: boolean;
  /** The collapsed label of the restricted bar: "CBDOO", "LUMECAV ou CBDOO" or "LUMECAV". */
  attenteDe: string;
  /** False on the fallback: nothing is yellow and this is only the next unfinished step. */
  dispo: boolean;
}

export interface Suite {
  /**
   * The connected person still has a yellow step on this order that is not secondary (a
   * "Facture reçue" that is not late, the rule `indexU` applies to the landing).
   */
  aMoi: boolean;
  /** Every yellow step that is not the person's, in column order; several at once is normal. */
  prochaines: ProchaineEtape[];
  /** The person's own yellow steps that were set aside as secondary, listed under the block. */
  secondaires: ProchaineEtape[];
  /** At least one step of this order, done or not, is the person's. Without one: no block. */
  participe: boolean;
  /**
   * "Votre partie est terminée" can be said: the person did at least one step, none of
   * theirs is still open, and nothing still pending can create new work (see `suiteEtapes`).
   */
  finie: boolean;
  /** `Annulée`, or `Clôturée` with nothing yellow left: there is nothing more to do. */
  terminee: boolean;
  statut: string;
}

const STATUT_ANNULEE = 'Annulée';
const STATUT_CLOTUREE = 'Clôturée';

/**
 * What comes after the connected person's part of one order, from the derived Parcours
 * alone (never a stored state).
 *
 * "Mine" is the same test screen U uses for its own "can act here": the step reached the
 * client unredacted and its own `qui2` names the person (`peutAgir`). Who takes a next step
 * is read from the payload's `qui2`, never from a role name: `redige` keeps it on every step
 * still to do, redacted or not (user decision of 2026-09-26), and strips it from done ones.
 * A payload without it falls back to the bar's `attenteDe` label.
 *
 * A "Facture reçue" that is not late is secondary, as in `indexU`: it stays yellow from
 * payment until the invoice arrives, and would otherwise hide the handoff after "Payée".
 * It is returned in `secondaires` instead of blocking the message.
 *
 * "Your part is over" (`finie`) is a strong claim, so it needs proof from the payload: the
 * person did at least one step, none of theirs is still open (yellow or not yet reachable),
 * and nothing pending can still create steps. A quality control or a dispute ruling can
 * (a product sheet, labels, a ruling), and a redacted step's kind is unknown, so while one of
 * those is open the message stays "Rien à faire pour vous pour l'instant".
 */
export function suiteEtapes(
  etapes: readonly EtapeSuite[],
  role: string | null | undefined,
  statut: string,
): Suite {
  const annulee = statut === STATUT_ANNULEE;
  const aMoi = (x: EtapeSuite) => !x.externe && estSonEtape(x.qui2, role);
  const secondaire = (x: EtapeSuite) => x.kind === 'facture' && !x.retard;
  const ouverte = (x: EtapeSuite) => !x.fait && !x.sautee;
  const versProchaine = (x: EtapeSuite): ProchaineEtape => ({
    numero: x.numero + 1,
    index: x.numero,
    etape: x.etape,
    acteurs: x.qui2 ? x.qui2.filter((q) => q !== ACTEUR_TOTAL && q !== ACTEUR_AUTOMATIQUE) : null,
    automatique: (x.qui2 ?? []).includes(ACTEUR_AUTOMATIQUE),
    attenteDe: x.attenteDe,
    dispo: x.dispo,
  });

  const participe = etapes.some(aMoi);
  if (annulee) {
    return { aMoi: false, prochaines: [], secondaires: [], participe, finie: false, terminee: true, statut };
  }

  const jaunesAMoi = etapes.filter((x) => x.dispo && aMoi(x));
  const toujoursAMoi = jaunesAMoi.some((x) => !secondaire(x));
  const jaunes = etapes.filter((x) => x.dispo && !aMoi(x));
  const terminee = statut === STATUT_CLOTUREE && !etapes.some((x) => x.dispo);

  const aFait = etapes.some((x) => aMoi(x) && x.fait && !x.sautee);
  const aVenir = etapes.some((x) => aMoi(x) && ouverte(x));
  const enSuspens = etapes.some(
    (x) => ouverte(x) && (x.externe || !!x.litige || x.kind === 'litige' || x.kind === 'controle'),
  );

  let prochaines = jaunes.map(versProchaine);
  if (!prochaines.length && !terminee) {
    // Nothing yellow for anyone else: name the next unfinished step, flagged as not yet open.
    const suivante = etapes.find((x) => ouverte(x) && !(x.dispo && aMoi(x)));
    if (suivante) prochaines = [versProchaine(suivante)];
  }

  return {
    aMoi: toujoursAMoi,
    prochaines: terminee ? [] : prochaines,
    secondaires: terminee ? [] : jaunesAMoi.filter(secondaire).map(versProchaine),
    participe,
    finie: !terminee && aFait && !aVenir && !enSuspens,
    terminee,
    statut,
  };
}

/**
 * Who takes one next step, in French: "par X" or "par X ou Y", "automatiquement" for a step
 * nobody clicks, and the restricted bar's waiting label when the payload named nobody.
 */
export function quiSuite(p: ProchaineEtape): string {
  if (p.acteurs && p.acteurs.length) return 'par ' + p.acteurs.join(' ou ');
  if (p.automatique) return 'automatiquement';
  return 'en attente de ' + p.attenteDe;
}

/** One next step as a line of French text: number, title, then who or the waiting label. */
export function ligneSuite(p: ProchaineEtape): string {
  const qui = quiSuite(p);
  return `${p.numero} · ${p.etape}, ${qui}${p.dispo ? '' : ' (pas encore ouverte)'}`;
}

/** The block's title, and the start of the toast. */
export function titreSuite(s: Suite, sujet: 'commande' | 'colis' = 'commande'): string {
  if (s.terminee) {
    const quoi = sujet === 'colis' ? 'Colis' : 'Commande';
    return `${quoi} ${s.statut === STATUT_ANNULEE ? 'annulée' : 'clôturée'} : plus rien à faire.`;
  }
  const ici = sujet === 'colis' ? 'ce colis' : 'cette commande';
  if (s.finie) return `Votre partie est terminée pour ${ici}.`;
  if (s.secondaires.length) return `Rien d'urgent pour vous sur ${ici} pour l'instant.`;
  return `Rien à faire pour vous sur ${ici} pour l'instant.`;
}

/**
 * The message on one line, for the toast. The toast lasts 2.6 s, so it names the first
 * next step and counts the others; the block on screen lists them all.
 */
export function texteSuite(s: Suite, sujet: 'commande' | 'colis' = 'commande'): string {
  const titre = titreSuite(s, sujet);
  const [premiere, ...autres] = s.prochaines;
  if (s.terminee || !premiere) return titre;
  const reste = autres.length ? ` (+ ${autres.length} autre${autres.length > 1 ? 's' : ''})` : '';
  return `${titre} Étape suivante : ${ligneSuite(premiere)}${reste}.`;
}
