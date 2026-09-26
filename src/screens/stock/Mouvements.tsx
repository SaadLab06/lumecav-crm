import { useState } from 'react';
import { Actions, Block, Btn, EcranNonVisible, EnAttenteDeLukasz, Hdr, SimBtn, Table, TitreEcran, Tr, Who } from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import { toast } from '@/components/toastStore';
import { TYPES_MVT } from '@/domain/constants';
import { signeMouvement } from '@/domain/stock';
import { useSimulationsOuvertes } from '@/hooks/horloge';
import { useAjouterMouvement, useMouvementsFiltres, useSav, useStockRefs } from '@/hooks/stock';
import type { FiltresMouvements, MouvementRow } from '@/hooks/stock';

/**
 * N. Mouvements. Port of `renderN` and `tableMouvements`, mockup-v31-renders.js lines
 * 760-776. Steps 101, 103, 104.
 *
 * The mockup gates the CRM SAV panel on `S.role==='Jay'||S.role==='Admin'`. Decision C2
 * replaces that: the panel renders on `peutModifier('N')`, never on a role name, and
 * `n_sav()` asserts the same server side. The seeded matrix grants Jay `modifier` on N
 * precisely so he keeps his phase E data entry (samples, losses, returns, small bud
 * reconditioning); Karol already had `modifier` and is the actor spec step 101 names.
 */

const TYPES_MANUELS = [
  'sortie échantillon',
  'perte',
  'retour client',
  'reconditionnement small bud / trim',
  'remplacement',
] as const;

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export default function Mouvements({ embedded }: ScreenProps) {
  const { peutVoir, peutModifier } = useAcces();
  const { data: refs } = useStockRefs();

  const [filtres, setFiltres] = useState<FiltresMouvements>({});
  const mouvements = useMouvementsFiltres(filtres);

  const [ajout, setAjout] = useState(false);
  const [note, setNote] = useState(false);
  const [type, setType] = useState<string>(TYPES_MANUELS[0]);
  const [ref, setRef] = useState('');
  const [g, setG] = useState('');
  const [commentaire, setCommentaire] = useState('');

  const [savType, setSavType] = useState<string>(TYPES_MANUELS[0]);
  const [savRef, setSavRef] = useState('');
  const [savG, setSavG] = useState('');
  const [savClient, setSavClient] = useState('');

  const ajouter = useAjouterMouvement();
  const sav = useSav();
  // The CRM SAV panel stands in for the SAV webhook: on the real clock SimBtn renders
  // nothing, so the whole panel goes and only the LU-18 marker it carried stays (0724).
  const simulations = useSimulationsOuvertes();

  if (!peutVoir('N')) {
    return (
      <>
        <EcranNonVisible nom="Mouvements" />
      </>
    );
  }

  async function ajouterMouvement() {
    const grammes = type === 'reconditionnement small bud / trim' ? null : Number(g);
    if (!type || !ref || (!grammes && type !== 'reconditionnement small bud / trim') || !commentaire.trim()) {
      setNote(true);
      return;
    }
    setNote(false);
    try {
      await ajouter.mutateAsync({ ref, type, grammes, commentaire: commentaire.trim() });
      setAjout(false);
      setRef('');
      setG('');
      setCommentaire('');
      toast('Mouvement ajouté');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Ajout impossible');
    }
  }

  async function saisirSav() {
    const grammes = savType === 'reconditionnement small bud / trim' ? null : Number(savG);
    if (!savType || !savRef || (!grammes && savType !== 'reconditionnement small bud / trim')) return;
    try {
      await sav.mutateAsync({ ref: savRef, type: savType, grammes, refClient: savClient.trim() || null });
      setSavG('');
      setSavClient('');
      toast('Mouvement CRM SAV enregistré');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Enregistrement impossible');
    }
  }

  return (
    <>
      <Hdr>
        <div>
          <TitreEcran lettre="N" nom="Mouvements" embedded={embedded} />
        </div>
        {peutModifier('N') ? (
          <Actions>
            <Btn col={104} qui={['Karol', 'Lukasz']} onClick={() => setAjout(true)}>
              Ajouter un mouvement
            </Btn>
          </Actions>
        ) : null}
      </Hdr>

      {ajout ? (
        <Block titre="Nouveau mouvement">
          <div className="form">
            <label htmlFor="nType">Type</label>
            <select id="nType" value={type} onChange={(e) => setType(e.target.value)}>
              {TYPES_MANUELS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <label htmlFor="nRef">Réf. CBDOO</label>
            <select id="nRef" value={ref} onChange={(e) => setRef(e.target.value)}>
              <option value="">choisir...</option>
              {refs.map((r) => (
                <option key={r.ref} value={r.ref}>
                  {r.ref}
                </option>
              ))}
            </select>
            <label htmlFor="nG">Grammes</label>
            <input id="nG" type="number" className="next" style={{ maxWidth: 100 }} value={g} onChange={(e) => setG(e.target.value)} />
            <label htmlFor="nCom">Commentaire (obligatoire)</label>
            <input id="nCom" type="text" className="next" value={commentaire} onChange={(e) => setCommentaire(e.target.value)} />
          </div>
          {/* Mockup line 2383 renders this inline, not as a toast (wave 4 N1). */}
          {note ? <div className="note">Type, Réf. CBDOO, grammes et commentaire obligatoires.</div> : null}
          <Actions>
            <Btn col={104} qui={['Karol', 'Lukasz']} onClick={() => void ajouterMouvement()}>
              Ajouter
            </Btn>
            <Btn kind="sec" onClick={() => setAjout(false)}>
              Annuler
            </Btn>
          </Actions>
        </Block>
      ) : null}

      {peutModifier('N') ? (
        <Block titre={simulations ? 'CRM SAV' : undefined}>
          <EnAttenteDeLukasz code="LU-18" />
          {simulations ? (
            <div className="actions" style={{ marginTop: 0 }}>
              <select value={savType} onChange={(e) => setSavType(e.target.value)}>
                {TYPES_MANUELS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <select value={savRef} onChange={(e) => setSavRef(e.target.value)}>
                <option value="">choisir...</option>
                {refs.map((r) => (
                  <option key={r.ref} value={r.ref}>
                    {r.ref}
                  </option>
                ))}
              </select>
              <input type="number" placeholder="g" style={{ maxWidth: 80 }} value={savG} onChange={(e) => setSavG(e.target.value)} />
              <input type="text" placeholder="réf. client" style={{ maxWidth: 120 }} value={savClient} onChange={(e) => setSavClient(e.target.value)} />
              <SimBtn onClick={() => void saisirSav()}>Saisie CRM SAV (webhook)</SimBtn>
            </div>
          ) : null}
        </Block>
      ) : null}

      <div className="filters">
        <select value={filtres.ref ?? ''} onChange={(e) => setFiltres((f) => ({ ...f, ref: e.target.value || undefined }))}>
          <option value="">Réf. CBDOO : toutes</option>
          {refs.map((r) => (
            <option key={r.ref} value={r.ref}>
              {r.ref}
            </option>
          ))}
        </select>
        <select value={filtres.type ?? ''} onChange={(e) => setFiltres((f) => ({ ...f, type: e.target.value || undefined }))}>
          <option value="">Type : tous</option>
          {TYPES_MVT.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={filtres.du ?? ''}
          onChange={(e) => setFiltres((f) => ({ ...f, du: e.target.value || undefined }))}
        />
        <input
          type="date"
          value={filtres.au ?? ''}
          onChange={(e) => setFiltres((f) => ({ ...f, au: e.target.value || undefined }))}
        />
      </div>

      <TableMouvements mouvements={mouvements} />
    </>
  );
}

/**
 * `tableMouvements(ms)`, mockup line 2374: the one movements table, shared by N and by the
 * reference fiche on L (`renderLRef` calls the same helper, wave 6 W6-13). Seven columns,
 * signed grammes, the `who()` chip and the "CRM SAV" suffix.
 */
export function TableMouvements({ mouvements }: { mouvements: readonly MouvementRow[] }) {
  if (mouvements.length === 0) return <p className="empty">Aucun mouvement.</p>;
  return (
    <Table>
      <Tr>
        <th>Date</th>
        <th>Réf. CBDOO</th>
        <th>Batch / Sachet</th>
        <th>Type</th>
        <th>Grammes</th>
        <th>Qui</th>
        <th>Commentaire</th>
      </Tr>
      {mouvements.map((m, i) => {
        const s = signeMouvement(m.type);
        const auSav = m.qui === 'Jay' && (m.col === '103' || m.col === '104');
        return (
          <Tr key={i}>
            <td className="small">{fmtDate(m.date)}</td>
            <td>{m.ref_cbdoo}</td>
            <td className="small">{m.sachet_id ?? m.batch ?? ''}</td>
            <td>{m.type}</td>
            <td>
              {s < 0 ? '-' : s > 0 ? '+' : ''}
              {m.grammes}
            </td>
            <td>
              {m.qui ? <Who role={m.qui} /> : null}
              {auSav ? <span className="small muted"> CRM SAV</span> : null}
            </td>
            <td className="small">{m.commentaire}</td>
          </Tr>
        );
      })}
    </Table>
  );
}
