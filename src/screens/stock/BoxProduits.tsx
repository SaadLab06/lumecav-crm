import { useState } from 'react';
import { Actions, Block, Btn, Empty, Hdr, Table, Texte, TitreEcran, Tr } from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import { toast } from '@/components/toastStore';
import { useAujourdhui, useBoxProduits, useComposition, useCreerBox, useStockRefs } from '@/hooks/stock';

/**
 * P. Box produit. Port of `renderP`, mockup-v31-renders.js lines 779-799. Step 109.
 *
 * Reachable standalone at `/box-produits` and embedded inside screen L's "Box produit" tab
 * (`renderL` renders `renderP()` the same way). `embedded` drops the page's own header,
 * exactly like every other screen this app can nest.
 */

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

interface LigneBrouillon {
  ref_cbdoo: string;
  grammes: number;
}

export default function BoxProduits({ embedded }: ScreenProps) {
  const { peutVoir, peutModifier } = useAcces();
  const { data: boxes, isPending } = useBoxProduits();
  const { data: refs } = useStockRefs();
  const aujourdhui = useAujourdhui();
  const creer = useCreerBox();
  const composition = useComposition();

  const [ajout, setAjout] = useState(false);
  const [idWoo, setIdWoo] = useState('');
  const [nom, setNom] = useState('');
  const [editionId, setEditionId] = useState<string | null>(null);
  const [lignes, setLignes] = useState<LigneBrouillon[]>([]);

  if (!peutVoir('P')) {
    return (
      <>
        <TitreEcran lettre="P" embedded={embedded} />
        <div className="block">
          <p className="empty">Écran P · Box produit non accessible.</p>
        </div>
      </>
    );
  }

  async function ajouter() {
    if (!idWoo.trim() || !nom.trim()) {
      toast('ID produit WooCommerce et nom obligatoires');
      return;
    }
    try {
      const id = await creer.mutateAsync({ idWoo: idWoo.trim(), nom: nom.trim() });
      setAjout(false);
      setIdWoo('');
      setNom('');
      setEditionId(id);
      setLignes([]);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Ajout impossible');
    }
  }

  function ouvrirEdition(boxId: string, courantes: readonly LigneBrouillon[]) {
    setEditionId(boxId);
    setLignes(courantes.map((l) => ({ ...l })));
  }

  async function valider(boxId: string) {
    const valides = lignes.filter((l) => l.ref_cbdoo && l.grammes > 0);
    if (!valides.length) {
      toast('Au moins une Réf. CBDOO avec des grammes');
      return;
    }
    try {
      await composition.mutateAsync({ boxId, lignes: valides });
      setEditionId(null);
      setLignes([]);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Enregistrement impossible');
    }
  }

  const contenu = (
    <>
      {ajout ? (
        <Block titre="Nouveau Box produit">
          <div className="form">
            <label htmlFor="pId">ID produit WooCommerce</label>
            <Texte id="pId" next value={idWoo} onChange={(e) => setIdWoo(e.target.value)} />
            <label htmlFor="pNom">Nom</label>
            <Texte id="pNom" next value={nom} onChange={(e) => setNom(e.target.value)} />
          </div>
          <Actions>
            <Btn col={109} qui={['Karol']} onClick={() => void ajouter()}>
              Ajouter
            </Btn>
            <Btn kind="sec" onClick={() => setAjout(false)}>
              Annuler
            </Btn>
          </Actions>
        </Block>
      ) : null}

      {isPending ? (
        <p className="empty">Chargement...</p>
      ) : (boxes ?? []).length === 0 ? (
        <Empty>Aucun Box produit.</Empty>
      ) : (
        (boxes ?? []).map((b) => {
          const touches = (b.composition?.lignes ?? [])
            .map((l) => {
              const r = refs.find((x) => x.ref === l.ref_cbdoo);
              return { ref: l.ref_cbdoo, rupture: r?.enRupture || (r?.totalG ?? 0) <= 0, risque: r?.risque ?? false };
            })
            .filter((x) => x.rupture || x.risque);
          const style = touches.some((x) => x.rupture)
            ? { borderColor: '#c26a3b', background: '#fbe3d6' }
            : touches.length
              ? { borderColor: 'var(--orange)', background: 'var(--orange-bg)' }
              : undefined;

          return (
            <div key={b.id} className="block" style={style}>
              <div className="bt">
                <h3>
                  {b.nom} <span className="small muted">ID {b.idWoo}</span>
                </h3>
              </div>
              {touches.length ? (
                <div className="ecart small" style={{ marginBottom: 6 }}>
                  {touches.map((x) => `${x.ref}${x.rupture ? ' en rupture' : ' à risque'}`).join(' · ')}
                </div>
              ) : null}

              {editionId === b.id ? (
                <>
                  <Table>
                    <Tr>
                      <th>Réf. CBDOO</th>
                      <th>Grammes</th>
                      <th></th>
                    </Tr>
                    {lignes.map((l, i) => (
                      <Tr key={i}>
                        <td>
                          <select
                            className={l.ref_cbdoo ? undefined : 'next'}
                            value={l.ref_cbdoo}
                            onChange={(e) =>
                              setLignes((prev) => prev.map((x, j) => (j === i ? { ...x, ref_cbdoo: e.target.value } : x)))
                            }
                          >
                            <option value="">choisir...</option>
                            {refs.map((r) => (
                              <option key={r.ref} value={r.ref}>
                                {r.ref}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <Texte
                            type="number"
                            value={l.grammes}
                            style={{ maxWidth: 80 }}
                            onChange={(e) =>
                              setLignes((prev) =>
                                prev.map((x, j) => (j === i ? { ...x, grammes: Number(e.target.value) } : x)),
                              )
                            }
                          />
                        </td>
                        <td>
                          <Btn kind="sec" col={109} qui={['Karol', 'Lukasz']} onClick={() => setLignes((prev) => prev.filter((_, j) => j !== i))}>
                            Retirer
                          </Btn>
                        </td>
                      </Tr>
                    ))}
                  </Table>
                  <Actions>
                    <Btn
                      kind="sec"
                      col={109}
                      qui={['Karol', 'Lukasz']}
                      onClick={() => setLignes((prev) => [...prev, { ref_cbdoo: '', grammes: 10 }])}
                    >
                      Ajouter une Réf. CBDOO
                    </Btn>
                    <Btn col={109} qui={['Karol', 'Lukasz']} onClick={() => void valider(b.id)}>
                      Valider
                    </Btn>
                    <Btn kind="sec" onClick={() => setEditionId(null)}>
                      Annuler
                    </Btn>
                  </Actions>
                </>
              ) : (
                <>
                  <Table>
                    <Tr>
                      <th>Réf. CBDOO</th>
                      <th>Grammes</th>
                      <th>Stock total (g)</th>
                    </Tr>
                    {(b.composition?.lignes ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={3} className="muted">
                          Composition à saisir.
                        </td>
                      </tr>
                    ) : (
                      (b.composition?.lignes ?? []).map((l) => {
                        const r = refs.find((x) => x.ref === l.ref_cbdoo);
                        return (
                          <Tr key={l.ref_cbdoo} etat={r?.enRupture || (r?.totalG ?? 0) <= 0 ? 'orange' : undefined}>
                            <td>
                              <b>{l.ref_cbdoo}</b>
                            </td>
                            <td>{l.grammes} g</td>
                            <td>{r?.totalG ?? ''}</td>
                          </Tr>
                        );
                      })
                    )}
                  </Table>
                  {b.composition ? (
                    <div className="small muted" style={{ marginTop: 6 }}>
                      Composition du {fmtDate(b.composition.date)} par {b.composition.par}
                      {b.historique.length > 1
                        ? ' · historique : ' + b.historique.slice(0, -1).map((h) => fmtDate(h.date)).join(', ')
                        : ''}
                    </div>
                  ) : null}
                  {peutModifier('P') ? (
                    <Actions>
                      <Btn
                        kind="sec"
                        col={109}
                        qui={['Karol', 'Lukasz']}
                        onClick={() => ouvrirEdition(b.id, b.composition?.lignes ?? [])}
                      >
                        Modifier la composition
                      </Btn>
                    </Actions>
                  ) : null}
                </>
              )}
            </div>
          );
        })
      )}
    </>
  );

  if (embedded) {
    return (
      <>
        {peutModifier('P') ? (
          <Actions>
            <Btn col={109} qui={['Karol']} onClick={() => setAjout(true)}>
              Ajouter un Box produit
            </Btn>
          </Actions>
        ) : null}
        {contenu}
      </>
    );
  }

  return (
    <>
      <Hdr>
        <div>
          <h2>
            <span className="let">P · </span>Box produit
          </h2>
        </div>
        {peutModifier('P') ? (
          <Actions>
            <Btn col={109} qui={['Karol']} onClick={() => setAjout(true)}>
              Ajouter un Box produit
            </Btn>
          </Actions>
        ) : null}
      </Hdr>
      {aujourdhui.isPending ? null : contenu}
    </>
  );
}
