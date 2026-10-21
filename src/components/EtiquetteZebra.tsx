import { DESSIN_L, MARGE, PAGE_H, PAGE_L, TAILLES, contenuSachet, dispositionZebra, poidsTexte } from '@/lib/etiquette';
import type { ContenuEtiquette, SachetEtiquette } from '@/lib/etiquette';
import { qrChemin } from '@/lib/qr';
import type { FormatImpression } from './Impression';
import './impression.css';

/**
 * One Zebra bag label, 98 x 150 mm, one printed page. Wave 14, P0-3.
 *
 * The layout is src/lib/etiquette.ts (a port of docs/etiquettes/generer.py --zebra, the J0
 * labels): this component only draws it, as one SVG in points. The design is landscape
 * (150 x 98 mm) and turned a quarter inside the portrait page exactly like the script's
 * PDF: design point (x, y) lands on page point (y, 150 mm - x), so the text reads upward
 * with its top along the label's left edge, the way the J0 labels come out of the Zebra.
 *
 * Pure black only (a thermal printer dithers grey), Arial Bold (Helvetica's metrics, which
 * the layout measured), kerning off so the drawn width is the measured one. Every text is a
 * React text node; the QR is the path of `qrChemin(id)`, so it holds the bag ID alone, as
 * the scan expects. Printed through `imprimer(..., 'etiquette')` (Impression.tsx).
 */

const POLICE = 'Arial, Helvetica, "Liberation Sans", sans-serif';

export interface EtiquetteZebraProps {
  /** A bag row (screen J), or an explicit content (special bags). */
  sachet?: SachetEtiquette;
  contenu?: ContenuEtiquette;
}

export function EtiquetteZebra({ sachet, contenu }: EtiquetteZebraProps) {
  const c: ContenuEtiquette = contenu ?? contenuSachet(sachet ?? { id: '', ref_cbdoo: null, batch: null, poids_g: null });
  const qr = qrChemin(c.id);
  const d = dispositionZebra(c, qr.taille - 8);
  const poids = poidsTexte(c.poidsG);
  const texte = { fontFamily: POLICE, fontWeight: 700, fill: '#000' } as const;
  // qrChemin draws in modules with its 4-module quiet zone included: shift the origin back.
  const origineQr = `translate(${d.qr.gauche - 4 * d.qr.module} ${d.qr.haut - 4 * d.qr.module}) scale(${d.qr.module})`;

  return (
    <div className="etq-zebra" data-sachet={c.id}>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="98mm"
        height="150mm"
        viewBox={`0 0 ${PAGE_L} ${PAGE_H}`}
        role="img"
        aria-label={`Étiquette ${c.id}`}
      >
        <g transform={`translate(0 ${PAGE_H}) rotate(-90)`}>
          {d.nom.map((l, i) => (
            <text key={i} x={DESSIN_L / 2} y={l.base} textAnchor="middle" fontSize={d.tailleNom} {...texte}>
              {l.texte}
            </text>
          ))}
          {d.categorieBase !== null && c.categorie ? (
            <text x={DESSIN_L / 2} y={d.categorieBase} textAnchor="middle" fontSize={TAILLES.categorie} {...texte} fontWeight={400}>
              {c.categorie.toUpperCase()}
            </text>
          ) : null}
          {d.batchBase !== null && c.batch ? (
            <text x={DESSIN_L / 2} y={d.batchBase} textAnchor="middle" fontSize={d.tailleBatch} {...texte}>
              {c.batch}
            </text>
          ) : null}
          {poids ? (
            <text x={MARGE} y={d.rangBase} fontSize={TAILLES.poids} {...texte}>
              {poids}
            </text>
          ) : null}
          {c.rang ? (
            <text x={d.rangX} y={d.rangBase} fontSize={TAILLES.rang} {...texte}>
              {c.rang}
            </text>
          ) : null}
          <text x={d.droite} y={d.rangBase} textAnchor="end" fontSize={d.tailleId} {...texte}>
            {c.id}
          </text>
          <g transform={origineQr}>
            <path d={qr.d} fill="#000" shapeRendering="crispEdges" />
          </g>
        </g>
      </svg>
    </div>
  );
}

/**
 * The note under a print button: the printer settings the layout assumes. Chrome reopens its
 * dialog on the last printer used, so after the labels an A4 sheet would go to the Zebra
 * roll unless the note says otherwise.
 */
export function NoteImprimante({ format = 'etiquette' }: { format?: FormatImpression }) {
  return (
    <div className="small muted note-imprimante">
      {format === 'a4'
        ? 'Imprimante A4 (pas la Zebra), ou « Enregistrer au format PDF ».'
        : 'Imprimante ZDesigner Étiquettes CBDOO, 98 x 150 mm, marges aucune, échelle 100 %.'}
    </div>
  );
}
