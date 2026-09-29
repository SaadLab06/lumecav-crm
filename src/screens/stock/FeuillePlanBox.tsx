import type { FeuillePlan } from '@/domain/planBox';
import { fmtDate, g } from './format';

/**
 * The box plan on an A4 sheet (spec step 111), printed by the Plan tab through
 * `imprimer(..., 'a4')`. Wave 14, P3-2.
 *
 * "À déposer": the bags to take to the box, grouped by Réf. CBDOO (by product: LU-06, the
 * box map, is not decided, so there is no slot order), with an empty "Emplacement au box"
 * column to fill by hand. "À ramener": the varieties to bring back, with their bags at the
 * box and at the local, their slot at the local when one is set, and the same empty
 * "Emplacement au box" column. No slot is invented, and nothing is marked as dropped or
 * brought back: v58 col 111 says "Pas de marquage « déposé »", the sheet only lists. Plain
 * markup, black on white (components/impression.css, `.feuille-plan-box`), every value a
 * React text node.
 */

export interface FeuillePlanBoxProps {
  feuille: FeuillePlan;
  date: string | null;
  par: string | null;
}

export default function FeuillePlanBox({ feuille, date, par }: FeuillePlanBoxProps) {
  const nbRetraits = feuille.retraits.length;
  return (
    <div className="feuille-plan-box">
      <h1>
        Plan du box{date ? `, ${fmtDate(date)}` : ''}
        {par ? `, ${par}` : ''}
      </h1>
      <div className="sous-titre">
        {feuille.nbDepots} sachet{feuille.nbDepots > 1 ? 's' : ''} à déposer, {nbRetraits} variété{nbRetraits > 1 ? 's' : ''} à
        ramener.
      </div>

      <h2>
        À déposer ({feuille.nbDepots} sachet{feuille.nbDepots > 1 ? 's' : ''})
      </h2>
      {feuille.depots.length ? (
        <table>
          <thead>
            <tr>
              <th>Sachet</th>
              <th>Batch</th>
              <th>Poids</th>
              <th>Emplacement au box</th>
            </tr>
          </thead>
          <tbody>
            {feuille.depots.flatMap((groupe) => [
              <tr key={`groupe-${groupe.ref ?? ''}`} className="groupe">
                <td colSpan={4}>
                  {groupe.ref ?? 'Sans Réf. CBDOO'}, {groupe.sachets.length} sachet{groupe.sachets.length > 1 ? 's' : ''}
                  {groupe.poidsG ? `, ${g(groupe.poidsG)}` : ''}
                </td>
              </tr>,
              ...groupe.sachets.map((s) => (
                <tr key={s.id}>
                  <td>{s.id}</td>
                  <td>{s.batch ?? ''}</td>
                  <td className="nombre">{s.poids_g !== null ? g(s.poids_g) : ''}</td>
                  <td className="a-remplir" />
                </tr>
              )),
            ])}
          </tbody>
        </table>
      ) : (
        <p className="vide">Rien à déposer.</p>
      )}

      <h2>
        À ramener ({nbRetraits} variété{nbRetraits > 1 ? 's' : ''})
      </h2>
      {nbRetraits ? (
        <table>
          <thead>
            <tr>
              <th>Réf. CBDOO</th>
              <th>Au box</th>
              <th>Au local</th>
              <th>Emplacement au local</th>
              <th>Emplacement au box</th>
            </tr>
          </thead>
          <tbody>
            {feuille.retraits.map((r) => (
              <tr key={r.ref}>
                <td>{r.ref}</td>
                <td className="nombre">{r.nbBox ?? ''}</td>
                <td className="nombre">{r.nbLocal ?? ''}</td>
                <td>{r.emplacement ?? ''}</td>
                <td className="a-remplir" />
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="vide">Rien à ramener.</p>
      )}

      <div className="pied">Cartographie du box en attente (LU-06) : note l&apos;emplacement à la main.</div>
    </div>
  );
}
