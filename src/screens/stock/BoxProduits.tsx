import { useState } from 'react';
import { Actions, Block, Btn, EcranNonVisible, Empty, Hdr, Table, Texte, Tr } from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import { toast } from '@/components/toastStore';
import { useAujourdhui, useBoxIdWoo, useBoxProduits, useComposition, useCreerBox, useStock } from '@/hooks/stock';
import { fmtDate } from './format';

/**
 * P. Box produit, the "Box produit" tab of screen L. Port of the `box` tab of `renderStock`,
 * crm-stock-maquette-06 lines 189 to 197 (stock pipeline v10, column 5).
 *
 * A Box produit export writes one Vente Box produit row per contained variety, with the
 * composition of the export day (`app.derniere_composition`): changing the composition never
 * touches past sales. Reachable standalone at `/box-produits` and embedded in L; `embedded`
 * drops the page header.
 */

interface Formulaire {
  /** null: a new Box produit. */
  boxId: string | null;
  nom: string;
  idWoo: string;
  comp: { ref: string; g: string }[];
  erreur: boolean;
  /** What "Modifier" opened with, to call only the RPCs whose part changed. */
  idWooAvant: string;
  compAvant: string;
}

function signature(lignes: readonly { ref_cbdoo: string; grammes: number }[]): string {
  return JSON.stringify([...lignes].map((l) => [l.ref_cbdoo, l.grammes]).sort());
}

const LIGNES_FORM = 4;

export default function BoxProduits({ embedded }: ScreenProps) {
  const { peutVoir, peutModifier } = useAcces();
  const { data: boxes, isPending } = useBoxProduits();
  const { data: stock } = useStock();
  const aujourdhui = useAujourdhui();
  const creer = useCreerBox();
  const composition = useComposition();
  const boxIdWoo = useBoxIdWoo();
  const [form, setForm] = useState<Formulaire | null>(null);

  if (!peutVoir('P')) {
    return (
      <>
        <EcranNonVisible nom="Box produit" />
      </>
    );
  }

  const refs = (stock ?? []).map((v) => v.ref);
  const enRupture = new Set((stock ?? []).filter((v) => v.enRupture).map((v) => v.ref));

  function lignesVides(existantes: { ref: string; g: string }[]) {
    return [...existantes, ...Array.from({ length: Math.max(0, LIGNES_FORM - existantes.length) }, () => ({ ref: '', g: '' }))];
  }

  function nouveau() {
    setForm({ boxId: null, nom: '', idWoo: '', comp: lignesVides([]), erreur: false, idWooAvant: '', compAvant: '' });
  }

  function modifier(b: { id: string; nom: string; idWoo: string | null; composition: { lignes: { ref_cbdoo: string; grammes: number }[] } | null }) {
    setForm({
      boxId: b.id,
      nom: b.nom,
      idWoo: b.idWoo ?? '',
      comp: lignesVides((b.composition?.lignes ?? []).map((l) => ({ ref: l.ref_cbdoo, g: String(l.grammes) }))),
      erreur: false,
      idWooAvant: b.idWoo ?? '',
      compAvant: signature(b.composition?.lignes ?? []),
    });
  }

  async function enregistrer() {
    if (!form) return;
    const nom = form.nom.trim();
    const idWoo = form.idWoo.trim();
    const lignes = form.comp.map((c) => ({ ref_cbdoo: c.ref, grammes: Number(c.g) })).filter((c) => c.ref_cbdoo && c.grammes > 0);
    if (!nom || !idWoo || !lignes.length) {
      setForm({ ...form, erreur: true });
      return;
    }
    try {
      if (form.boxId == null) {
        const boxId = await creer.mutateAsync({ idWoo, nom });
        await composition.mutateAsync({ boxId, lignes });
        toast('Box produit créé : ' + nom);
      } else {
        const idChange = idWoo !== form.idWooAvant;
        const compChange = signature(lignes) !== form.compAvant;
        if (idChange) await boxIdWoo.mutateAsync({ boxId: form.boxId, idWoo });
        if (compChange) await composition.mutateAsync({ boxId: form.boxId, lignes });
        toast(
          compChange
            ? `Composition de ${nom} modifiée à partir du ${fmtDate(aujourdhui.data)}`
            : idChange
              ? `ID produit WooCommerce de ${nom} : ${idWoo}`
              : 'Rien à enregistrer',
        );
      }
      setForm(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Enregistrement impossible');
    }
  }

  const entete = (
    <Hdr>
      <div>
        {embedded ? (
          <h3 style={{ margin: 0 }}>Box produit</h3>
        ) : (
          <h2>
            <span className="let">P · </span>Box produit
          </h2>
        )}
        <div className="small muted">composition écrite par Karol, une ligne par variété contenue à chaque export</div>
      </div>
      {peutModifier('P') ? (
        <div className="actions" style={{ margin: 0 }}>
          <Btn col={109} qui={['Karol', 'Lukasz']} onClick={nouveau}>
            Nouveau Box produit
          </Btn>
        </div>
      ) : null}
    </Hdr>
  );

  return (
    <>
      {entete}

      {form ? (
        <div className="block" style={{ borderColor: 'var(--ink)' }}>
          <h3>{form.boxId == null ? 'Nouveau Box produit' : 'Modifier ' + form.nom}</h3>
          <div className="form">
            <label htmlFor="bNom">Nom</label>
            <Texte id="bNom" next value={form.nom} readOnly={form.boxId != null} onChange={(e) => setForm({ ...form, nom: e.target.value })} />
            <label htmlFor="bId">ID produit WooCommerce</label>
            <Texte
              id="bId"
              next
              style={{ maxWidth: 140 }}
              value={form.idWoo}
              onChange={(e) => setForm({ ...form, idWoo: e.target.value })}
            />
            <label>Composition</label>
            <div>
              {form.comp.map((c, i) => (
                <div key={i} className="actions" style={{ marginTop: 4 }}>
                  <select
                    value={c.ref}
                    onChange={(e) => setForm({ ...form, comp: form.comp.map((x, j) => (j === i ? { ...x, ref: e.target.value } : x)) })}
                  >
                    <option value="">variété</option>
                    {refs.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    placeholder="g"
                    style={{ maxWidth: 80 }}
                    value={c.g}
                    onChange={(e) => setForm({ ...form, comp: form.comp.map((x, j) => (j === i ? { ...x, g: e.target.value } : x)) })}
                  />
                </div>
              ))}
            </div>
          </div>
          {form.erreur ? <div className="note">Nom, ID et au moins une variété avec des grammes.</div> : null}
          <Actions>
            <Btn
              col={109}
              qui={['Karol', 'Lukasz']}
              actif={!(creer.isPending || composition.isPending || boxIdWoo.isPending)}
              raison="Enregistrement en cours"
              onClick={() => void enregistrer()}
            >
              Enregistrer
            </Btn>
            <Btn kind="sec" onClick={() => setForm(null)}>
              Annuler
            </Btn>
          </Actions>
        </div>
      ) : null}

      <Block>
        {isPending ? (
          <p className="empty">Chargement...</p>
        ) : (boxes ?? []).length === 0 ? (
          <Empty>Aucun Box produit.</Empty>
        ) : (
          <Table>
            <Tr>
              <th>Box produit</th>
              <th>ID produit WooCommerce</th>
              <th>Composition</th>
              <th>Depuis le</th>
              <th></th>
            </Tr>
            {(boxes ?? []).map((b) => {
              const lignes = b.composition?.lignes ?? [];
              const rupt = lignes.filter((c) => enRupture.has(c.ref_cbdoo)).map((c) => c.ref_cbdoo);
              // Every composition before the current one, newest first, each "jusqu'au" the date
              // the next one took over (mockup `histo`).
              const chrono = [...b.historique].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
              const indexCourant = b.composition ? chrono.indexOf(b.composition) : chrono.length;
              const avant = chrono
                .slice(0, Math.max(0, indexCourant))
                .map((h, i) => ({ h, fin: chrono[i + 1]?.date ?? null }))
                .reverse();
              return (
                <Tr key={b.id} etat={rupt.length ? 'orange' : undefined}>
                  <td>
                    <b>{b.nom}</b>
                    {rupt.length ? <div className="small orange">contient {rupt.join(', ')} en rupture</div> : null}
                  </td>
                  <td>{b.idWoo}</td>
                  <td>
                    {lignes.length ? lignes.map((c) => `${c.ref_cbdoo} ${c.grammes} g`).join(' + ') : <span className="muted">à saisir</span>}
                    {avant.length ? (
                      <div className="small muted">
                        avant : {avant.map(({ h, fin }) => h.lignes.map((c) => `${c.ref_cbdoo} ${c.grammes} g`).join(' + ') + ` (jusqu'au ${fmtDate(fin)})`).join(' · ')}
                      </div>
                    ) : null}
                  </td>
                  <td className="small">{fmtDate(b.composition?.date)}</td>
                  <td>
                    {peutModifier('P') ? (
                      <Btn kind="sec" col={109} qui={['Karol', 'Lukasz']} onClick={() => modifier(b)}>
                        Modifier
                      </Btn>
                    ) : null}
                  </td>
                </Tr>
              );
            })}
          </Table>
        )}
        <div className="info">
          Une composition modifiée ne change jamais les ventes passées : elles gardent la composition du jour de la commande.
        </div>
      </Block>
    </>
  );
}
