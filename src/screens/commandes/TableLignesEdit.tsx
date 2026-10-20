import { Btn, Select, Texte } from "@/components";
import { CATEGORIES, TYPES } from "@/domain/constants";
import type { Categorie, TypeProduit } from "@/domain/constants";
import { useDernierBatch, useNomsVarietes } from "@/hooks/commandes";
import type { Ligne } from "@/hooks/commandes";
import { batchsProposes } from "./regles";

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
  const noms = useNomsVarietes();
  const dernier = useDernierBatch();
  // Lukasz, 2026-10-20: the batch is chosen here too; an empty field shows what payment gives.
  const proposes = dernier.data === undefined ? [] : batchsProposes(lignes, dernier.data);
  return (
    <>
      {/* 0749: the names offered in every Réf. CBDOO field (stock first, then cbdoo.fr). */}
      <datalist id="noms-varietes">
        {(noms.data ?? []).map((n) => (
          <option
            key={n.nom}
            value={n.nom}
            label={n.source === "site" ? "sur cbdoo.fr" : "en stock"}
          />
        ))}
      </datalist>
      <table className="t lignes" style={{ marginTop: 10 }}>
        <thead>
          <tr>
            <th>Réf. Fournisseur</th>
            <th>Quantité commandée (kg)</th>
            <th>Prix d&apos;achat / g</th>
            <th>Catégorie de prix</th>
            <th>Type produit</th>
            <th>Nouveau produit</th>
            <th>Batch</th>
            <th>Réf. CBDOO</th>
            <th>Trouvé</th>
            {onSupprimer ? <th /> : null}
          </tr>
        </thead>
        <tbody>
          {lignes.map((l, i) => {
            const trouve = l.trouve as {
              batch?: string;
              ref_cbdoo?: string;
              source?: string;
            } | null;
            // Lukasz, 2026-10-20: the name is chosen here, for every line; yellow until it is.
            const nom = l.ref_cbdoo ?? trouve?.ref_cbdoo ?? "";
            return (
              <tr key={l.id}>
                <td className="ref">
                  <Texte
                    defaultValue={l.ref_fournisseur}
                    onBlur={(e) =>
                      onChamp(l, { ref_fournisseur: e.target.value })
                    }
                  />
                </td>
                <td>
                  <Texte
                    type="number"
                    step="0.1"
                    defaultValue={l.quantite_kg ?? ""}
                    onBlur={(e) =>
                      onChamp(l, {
                        quantite_kg:
                          e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                    style={{ maxWidth: 80 }}
                  />
                </td>
                <td>
                  <Texte
                    type="number"
                    step="0.01"
                    defaultValue={l.prix_achat_g ?? ""}
                    onBlur={(e) =>
                      onChamp(l, {
                        prix_achat_g:
                          e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                    style={{ maxWidth: 80 }}
                  />
                </td>
                <td>
                  <Select
                    options={CATEGORIES}
                    value={l.categorie ?? "Cher"}
                    onChange={(e) =>
                      onChamp(l, { categorie: e.target.value as Categorie })
                    }
                  />
                </td>
                <td>
                  <Select
                    options={TYPES}
                    value={l.type_produit ?? "Fleur"}
                    onChange={(e) =>
                      onChamp(l, {
                        type_produit: e.target.value as TypeProduit,
                      })
                    }
                  />
                </td>
                <td>
                  <select
                    value={l.nouveau ?? "oui"}
                    onChange={(e) => onChamp(l, { nouveau: e.target.value })}
                  >
                    <option value="oui">oui</option>
                    <option value="non">non</option>
                  </select>
                </td>
                <td>
                  {/* Never refused when two lines share a batch (big and small buds). */}
                  <Texte
                    key={l.id + ":" + (l.batch ?? "")}
                    placeholder={proposes[i] ?? "Batch"}
                    title={proposes[i] ? "Proposé : " + proposes[i] + " (vide = donné au paiement)" : undefined}
                    defaultValue={l.batch ?? ""}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v !== (l.batch ?? "")) onChamp(l, { batch: v || null });
                    }}
                    style={{ maxWidth: 90 }}
                  />
                </td>
                <td>
                  <Texte
                    key={l.id + ":" + nom}
                    next={!nom}
                    list="noms-varietes"
                    placeholder={
                      l.nouveau === "non"
                        ? "Réf. CBDOO"
                        : "Nom (nouveau produit)"
                    }
                    defaultValue={nom}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (
                        v !== (l.ref_cbdoo ?? "") &&
                        !(v === nom && !l.ref_cbdoo)
                      )
                        onChamp(l, { ref_cbdoo: v || null });
                    }}
                    style={{ minWidth: 150 }}
                  />
                </td>
                <td className="small trouve">
                  {trouve?.ref_cbdoo && !trouve.batch ? (
                    <>
                      sur {trouve.source === "site" ? "cbdoo.fr" : "le stock"} :{" "}
                      <b>{trouve.ref_cbdoo}</b>
                    </>
                  ) : trouve?.ref_cbdoo ? (
                    <>
                      Réf. CBDOO <b>{trouve.ref_cbdoo}</b>, dernier Batch{" "}
                      <b>{trouve.batch}</b>
                    </>
                  ) : (
                    <span className="tagnew">Nouveau produit</span>
                  )}
                </td>
                {onSupprimer ? (
                  <td>
                    <Btn
                      kind="sec"
                      qui={["Lukasz"]}
                      col={6}
                      onClick={() => onSupprimer(l)}
                    >
                      Supprimer
                    </Btn>
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
