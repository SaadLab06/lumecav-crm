/**
 * The Zebra bag label, 98 x 150 mm, as geometry. Pure: no DOM, no React.
 *
 * A port of `disposition_zebra()` and `couper()` in docs/etiquettes/generer.py, the script
 * that drew the J0 labels already stuck on the existing bags (S-0001 to S-1393), so a bag
 * the CRM labels looks like the one next to it in the box: the current CBDOO label without
 * the logo, the strain name as big as it fits on one or two lines, the batch under it (since
 * 2026-10-21 as large as the room under the name allows, never smaller than the name), the
 * weight and the bag ID on the bottom row and the QR bottom right with its
 * 4-module quiet zone. Everything is in points (1/72 in), in the landscape design's own
 * coordinates, top-down: 150 x 98 mm, drawn a quarter turn inside the 98 x 150 mm page the
 * printer feeds (src/components/EtiquetteZebra.tsx does the turn).
 *
 * Text is measured with the Helvetica-Bold metrics reportlab used (the AFM widths, the same
 * as Arial Bold, which is what the browser draws with), so the fitting is identical to the
 * script and does not depend on the browser. Two additions for labels the CRM prints:
 *  - `rang`, the "n/N" v2-58 column 50 asks for, after the weight on the bottom row (the J0
 *    labels from list v3 print it too). The QR module is chosen so that row still fits, as
 *    the script now does.
 *  - the QR may be larger than version 1 (a special bag's ID, "<Réf. CBDOO>-SM", is longer
 *    than "S-1401"): `modulesQr` is its side without the quiet zone. Such an ID can also be
 *    too long for the bottom row at 24 pt next to the larger QR: it then takes a smaller QR,
 *    and only next to the smallest one shrinks half a point at a time, never below 8 pt. An
 *    S- ID always fits at 24 pt, so its label is the script's.
 * The small category line is measured with the bold widths although it is drawn regular:
 * bold is never narrower, so the QR clearance can only be more generous than the script's.
 */

/** Points per millimetre. */
export const MM = 72 / 25.4;

/** The page as the printer sees it: 98 mm across, 150 mm long, portrait. */
export const PAGE_L = 98 * MM;
export const PAGE_H = 150 * MM;
/** The design, landscape: 150 x 98 mm. */
export const DESSIN_L = PAGE_H;
export const DESSIN_H = PAGE_L;
export const MARGE = 7 * MM;

/** Module sizes that are whole dots on a 203 dpi Zebra (8 dots/mm): 20, 18, 16, 14, 12. */
export const MODULES_QR = [2.5 * MM, 2.25 * MM, 2.0 * MM, 1.75 * MM, 1.5 * MM] as const;

/** Font sizes in points; `nom` and `id` are ceilings, shrunk until they fit. `id` and `rang`
 * went from 16 to 24 and 22 (Lukasz, 2026-10-14, "bottom info bigger"); `poids` sets the
 * bottom row's height, so it stays at 26 and the name keeps its size. */
export const TAILLES = { nom: 72, categorie: 13, id: 24, poids: 26, rang: 22 } as const;
/** The batch's ceiling (Lukasz, 2026-10-20, "increase the size of batch"): it grows from the
 * name's size into the room left under the name, never below it, so the name keeps the size
 * the J0 labels gave it. docs/etiquettes/generer.py still prints the batch at the name's size. */
export const TAILLE_BATCH_MAX = 110;
/** The smallest the bag ID may get on the bottom row (a long special-bag ID). */
export const TAILLE_ID_MIN = 8;

/** The name printed while the Réf. CBDOO is not chosen yet (spec column 69). */
export const NOM_A_VENIR = 'Réf. CBDOO à venir';

/**
 * Helvetica-Bold advance widths per 1000 units (Adobe AFM, as reportlab reads them), for
 * U+0020 to U+007E then U+00A0 to U+00FF.
 */
const LARGEURS_ASCII = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611,
  611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];
const LARGEURS_LATIN1 = [
  278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 611, 556, 278,
  333, 333, 365, 556, 834, 834, 834, 611, 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278,
  722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 556,
  556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556,
];
const LARGEURS_AUTRES: Record<string, number> = { '€': 556, '’': 278, '‘': 278, '–': 556, 'œ': 944, 'Œ': 1000 };
/** Anything else counts as a wide capital, so an unexpected character never overflows. */
const LARGEUR_INCONNUE = 778;

function largeurCaractere(c: string): number {
  const code = c.codePointAt(0) ?? 0;
  if (code >= 0x20 && code <= 0x7e) return LARGEURS_ASCII[code - 0x20] ?? LARGEUR_INCONNUE;
  if (code >= 0xa0 && code <= 0xff) return LARGEURS_LATIN1[code - 0xa0] ?? LARGEUR_INCONNUE;
  return LARGEURS_AUTRES[c] ?? LARGEUR_INCONNUE;
}

/** Width in points of `texte` in Helvetica-Bold at `taille` points (reportlab's stringWidth). */
export function largeurTexte(texte: string, taille: number): number {
  let somme = 0;
  for (const c of texte) somme += largeurCaractere(c);
  return 0.001 * taille * somme;
}

/**
 * Word wrap to `largeur`, at most `maxLignes` lines; a longer text is shrunk half a point at
 * a time, never cut (generer.py `couper`).
 */
export function couper(texte: string, taille: number, largeur: number, maxLignes: number): { lignes: string[]; taille: number } {
  const mots = texte.split(/\s+/).filter(Boolean);
  for (;;) {
    const lignes: string[] = [];
    let courante = '';
    for (const mot of mots) {
      const essai = (courante + ' ' + mot).trim();
      if (largeurTexte(essai, taille) <= largeur) {
        courante = essai;
      } else {
        if (courante) lignes.push(courante);
        courante = mot;
      }
    }
    lignes.push(courante);
    const tropLarge = lignes.some((l) => largeurTexte(l, taille) > largeur);
    if ((lignes.length <= maxLignes && !tropLarge) || taille <= 6) return { lignes, taille };
    taille -= 0.5;
  }
}

export interface ContenuEtiquette {
  /** The bag ID, printed and held alone by the QR. */
  id: string;
  /** The Réf. CBDOO, or NOM_A_VENIR. */
  nom: string;
  /** The small line under the name, upper case (the J0 labels' category; a special bag's forme). */
  categorie?: string | null;
  batch?: string | null;
  poidsG?: number | null;
  /** "n/N". */
  rang?: string | null;
}

export interface LigneTexte {
  texte: string;
  /** Baseline, points from the design's top edge. */
  base: number;
}

export interface DispositionZebra {
  nom: LigneTexte[];
  tailleNom: number;
  categorieBase: number | null;
  batchBase: number | null;
  /** The batch's font size: the name's, or larger where the label has room. */
  tailleBatch: number;
  /** Top left corner of the QR's dark area (quiet zone outside it), side, module, in points. */
  qr: { gauche: number; haut: number; cote: number; module: number };
  /** Baseline of the bottom row. */
  rangBase: number;
  /** Font size of the bag ID: TAILLES.id unless a long ID had to shrink. */
  tailleId: number;
  /** Right end of the bottom row: the ID is right-aligned here. */
  droite: number;
  /** Left of the "n/N", after the weight. */
  rangX: number;
  /** False only when nothing fits (never for a real label; the tests hold that). */
  tient: boolean;
}

export function poidsTexte(g: number | null | undefined): string {
  return g ? `${g}g` : '';
}

/** Width of the bottom row, weight, "n/N" and the ID with their gaps, the ID at `tailleId`. */
function largeurRang(c: ContenuEtiquette, tailleId: number): { poids: number; rang: number; id: number; total: number } {
  const poids = largeurTexte(poidsTexte(c.poidsG), TAILLES.poids);
  const rang = c.rang ? largeurTexte(c.rang, TAILLES.rang) : 0;
  const id = largeurTexte(c.id, tailleId);
  const total = (poids ? poids : 0) + (rang ? (poids ? 3 * MM : 0) + rang : 0) + 4 * MM + id;
  return { poids, rang, id, total };
}

/** The largest ID size, TAILLES.id down to TAILLE_ID_MIN, whose bottom row ends by `droite`; null if none. */
function tailleIdQuiTient(c: ContenuEtiquette, droite: number): number | null {
  for (let t: number = TAILLES.id; t >= TAILLE_ID_MIN; t -= 0.5) {
    if (MARGE + largeurRang(c, t).total <= droite) return t;
  }
  return null;
}

/**
 * Every position on one label (generer.py `disposition_zebra`). The name as big as it fits
 * on one or two lines under a ceiling, the category, the largest batch from TAILLE_BATCH_MAX
 * down to the name's size; then the largest QR module whose quiet zone clears every text block it lines up with and whose
 * bottom row fits; else a lower ceiling.
 */
export function dispositionZebra(c: ContenuEtiquette, modulesQr = 21): DispositionZebra {
  const largeur = DESSIN_L - 2 * MARGE;
  const rangBase = DESSIN_H - MARGE - 0.25 * TAILLES.poids;
  const rangHaut = rangBase - TAILLES.poids;
  const categorie = (c.categorie ?? '').toUpperCase();
  const categorieL = largeurTexte(categorie, TAILLES.categorie);
  const poidsL = largeurRang(c, TAILLES.id).poids;
  const batch = c.batch ?? '';

  let dernier: DispositionZebra | null = null;
  for (let plafond = TAILLES.nom; plafond > 20; plafond -= 2) {
    // The larger of one line and two lines under this ceiling; one line on a tie.
    const un = couper(c.nom, plafond, largeur, 1);
    const deux = couper(c.nom, plafond, largeur, 2);
    const { lignes, taille: t } = deux.taille > un.taille ? deux : un;
    let y = MARGE;
    const nom: LigneTexte[] = [];
    for (const texte of lignes) {
      nom.push({ texte, base: y + 0.75 * t });
      y += t;
    }
    y += 0.05 * t;
    // (bottom edge, right edge) of each centred block, for the QR clearance.
    const blocs: [number, number][] = [[y, DESSIN_L]];
    let categorieBase: number | null = null;
    if (categorie) {
      categorieBase = y + 1.5 * MM + 0.75 * TAILLES.categorie;
      y = categorieBase + 0.25 * TAILLES.categorie;
      blocs.push([y, (DESSIN_L + categorieL) / 2]);
    }
    // The batch from TAILLE_BATCH_MAX down to the name's size: the last try is the J0 layout.
    const taillesBatch: number[] = [];
    if (batch) for (let tb = TAILLE_BATCH_MAX; tb > t; tb -= 2) taillesBatch.push(tb);
    taillesBatch.push(t);

    for (const tb of taillesBatch) {
      let bas = y;
      const blocsB = [...blocs];
      let batchBase: number | null = null;
      if (batch) {
        const batchL = largeurTexte(batch, tb);
        if (batchL > largeur) continue;
        batchBase = bas + 1.5 * MM + 0.75 * tb;
        bas = batchBase + 0.22 * tb;
        blocsB.push([bas, (DESSIN_L + batchL) / 2]);
      }
      if (rangHaut < bas + 2 * MM) continue;

      for (const module of MODULES_QR) {
        const cote = modulesQr * module;
        const zone = 4 * module;
        const retrait = Math.max(zone, MARGE);
        const qrHaut = DESSIN_H - retrait - cote;
        const zoneGauche = DESSIN_L - retrait - cote - zone;
        const dessus = Math.max(...blocsB.filter(([, droiteBloc]) => droiteBloc > zoneGauche).map(([b]) => b));
        const qrGauche = DESSIN_L - retrait - cote;
        const droite = qrGauche - zone - 2 * MM;
        const tailleId = tailleIdQuiTient(c, droite);
        const disposition: DispositionZebra = {
          nom,
          tailleNom: t,
          categorieBase,
          batchBase,
          tailleBatch: tb,
          qr: { gauche: qrGauche, haut: qrHaut, cote, module },
          rangBase,
          tailleId: tailleId ?? TAILLE_ID_MIN,
          droite,
          rangX: MARGE + (poidsL ? poidsL + 3 * MM : 0),
          tient: true,
        };
        dernier = { ...disposition, tient: false };
        // A smaller QR before a smaller ID: the ID shrinks only next to the smallest QR.
        const pleineTaille = tailleId === TAILLES.id || module === MODULES_QR[MODULES_QR.length - 1];
        if (qrHaut - zone >= dessus && tailleId !== null && pleineTaille) return disposition;
      }
    }
  }
  // Nothing fits (no real label gets here): the smallest attempt, flagged.
  return (
    dernier ?? {
      nom: [{ texte: c.nom, base: MARGE + 0.75 * 20 }],
      tailleNom: 20,
      categorieBase: null,
      batchBase: null,
      tailleBatch: 20,
      qr: { gauche: DESSIN_L - MARGE - modulesQr * MODULES_QR[4], haut: MARGE, cote: modulesQr * MODULES_QR[4], module: MODULES_QR[4] },
      rangBase,
      tailleId: TAILLE_ID_MIN,
      droite: DESSIN_L - MARGE,
      rangX: MARGE,
      tient: false,
    }
  );
}

/** A bag as the label needs it, from a `sachet` row. */
export interface SachetEtiquette {
  id: string;
  qr?: string | null;
  ref_cbdoo: string | null;
  batch: string | null;
  poids_g: number | null;
  n?: number | null;
  total?: number | null;
}

/** The six-letter code 0747 gives every bag (app.code_sachet): what its label prints. */
export const FORMAT_CODE_SACHET = /^[BCDEFGHJKNPRSTUVXY]{6}$/;

/** What a bag's label prints and its QR holds: its code, or its ID before it has one. */
export function codeEtiquette(s: Pick<SachetEtiquette, 'id' | 'qr'>): string {
  return s.qr && FORMAT_CODE_SACHET.test(s.qr) ? s.qr : s.id;
}

/**
 * The label's content for a bag printed on screen J (col 50, 69, 75) or reprinted. Lukasz,
 * 2026-10-19: the label prints the bag's code, not its S- number, and no n/N, so it never
 * tells how many bags there are. A legacy qr ('QR-142A-3') is never printed.
 */
export function contenuSachet(s: SachetEtiquette): ContenuEtiquette {
  return {
    id: codeEtiquette(s),
    nom: s.ref_cbdoo?.trim() ? s.ref_cbdoo.trim() : NOM_A_VENIR,
    batch: s.batch,
    poidsG: s.poids_g,
    rang: null,
  };
}
