import { Btn, Select, Texte } from '@/components';
import { CATEGORIES, TYPES } from '@/domain/constants';
import type { Categorie, TypeProduit } from '@/domain/constants';
import type { Ligne } from '@/hooks/commandes';

/**
 * The editable product line table shared by B3 (`Valider`) and C's own line block while
 * an order is still `Devis reçu`. Port of `tableLignesEdit`, mockup-v31-renders.js line 78.
 * One control, used from both places, per PLAN.md risk R3.
 */
export function TableLignesEdit({
  lignes,
  onChamp,
  onSupprimer,
}: {
  lignes: readonly Ligne[];
  onChamp: (ligne: Ligne, patch: Partial<Ligne>) => void;
  /** Present only on B3, where a draft line can still be removed. */
  onSupprimer?: (ligne: Ligne) => void;
}) {
  return (
    <table className="t lignes" style={{ marginTop: 10 }}>
      <thead>
        <tr>
          <th>Réf. Fournisseur</th>
          <th>Quantité commandée (kg)</th>
          <th>Prix d&apos;achat / g</th>
          <th>Catégorie de prix</th>
          <th>Type produit</th>
          <th>Nouveau produit</th>
          <th>Trouvé</th>
          {onSupprimer ? <th /> : null}
        </tr>
      </thead>
      <tbody>
        {lignes.map((l) => {
          const trouve = l.trouve as { batch?: string; ref_cbdoo?: string } | null;
          return (
            <tr key={l.id}>
              <td className="ref">
                <Texte
                  defaultValue={l.ref_fournisseur}
                  onBlur={(e) => onChamp(l, { ref_fournisseur: e.target.value })}
                />
              </td>
              <td>
                <Texte
                  type="number"
                  step="0.1"
                  defaultValue={l.quantite_kg ?? ''}
                  onBlur={(e) => onChamp(l, { quantite_kg: e.target.value === '' ? null : Number(e.target.value) })}
                  style={{ maxWidth: 80 }}
                />
              </td>
              <td>
                <Texte
                  type="number"
                  step="0.01"
                  defaultValue={l.prix_achat_g ?? ''}
                  onBlur={(e) => onChamp(l, { prix_achat_g: e.target.value === '' ? null : Number(e.target.value) })}
                  style={{ maxWidth: 80 }}
                />
              </td>
              <td>
                <Select
                  options={CATEGORIES}
                  value={l.categorie ?? 'Cher'}
                  onChange={(e) => onChamp(l, { categorie: e.target.value as Categorie })}
                />
              </td>
              <td>
                <Select
                  options={TYPES}
                  value={l.type_produit ?? 'Fleur'}
                  onChange={(e) => onChamp(l, { type_produit: e.target.value as TypeProduit })}
                />
              </td>
              <td>
                <select value={l.nouveau ?? 'oui'} onChange={(e) => onChamp(l, { nouveau: e.target.value })}>
                  <option value="oui">oui</option>
                  <option value="non">non</option>
                </select>
              </td>
              <td className="small trouve">
                {trouve?.ref_cbdoo ? (
                  <>
                    Réf. CBDOO <b>{trouve.ref_cbdoo}</b>, dernier Batch <b>{trouve.batch}</b>
                  </>
                ) : (
                  <span className="tagnew">Nouveau produit</span>
                )}
              </td>
              {onSupprimer ? (
                <td>
                  <Btn kind="sec" qui={['Lukasz']} col={6} onClick={() => onSupprimer(l)}>
                    Supprimer
                  </Btn>
                </td>
              ) : null}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
