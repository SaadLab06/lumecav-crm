import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Actions, Block, Btn, EcranNonVisible, EnAttenteDeLukasz, Hdr, SimBtn, Table, TitreEcran, Tr, Who } from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import { toast } from '@/components/toastStore';
import { SOURCES_MVT, TYPES_MVT, TYPES_SAV } from '@/domain/constants';
import { formeProduit, formesPermises } from '@/domain/stock';
import { useSimulationsOuvertes } from '@/hooks/horloge';
import { LIGNES_PAR_PAGE, useAjouterInventaire, useAnnoncerRetour, useMouvements, useSav, useVarietes } from '@/hooks/stock';
import type { FiltresMouvements, MouvementRow } from '@/hooks/stock';
import { fmtDate, sg } from './format';

/**
 * N. Mouvements. Port of `renderMvt` and `tableMvts`, crm-stock-maquette-06 (stock pipeline
 * v10, columns 9 to 13, 15 and 18).
 *
 * The ledger is append-only: no row can be edited or deleted, a mistake is fixed by an
 * inverse row. The only row typed by hand is Inventaire (plan decision 12).
 *
 * The CRM SAV panel stands in for the n8n webhook of the future CRM SAV 2.0 (mockup
 * `renderSim`). The mockup gates it on Jay's name; decision C2 replaces that with
 * `peutModifier('N')`, and `n_sav` / `n_annoncer_retour` check the same right server side.
 *
 * Filters (variété, type, source, période) live in the URL (`?ref=`, `?type=`, `?source=`,
 * `?du=`, `?au=`) and run in the database; a Mon poste task for Jay lands on
 * `?source=Réception`.
 */

type CleFiltre = 'ref' | 'type' | 'source' | 'du' | 'au';

const EN_COURS = 'Enregistrement en cours';

/** A Forme select limited to what fits the product, its own forme first (review M7). */
export function SelectForme({ refProduit, valeur, onChange, id }: { refProduit: string; valeur: string; onChange: (f: string) => void; id?: string }) {
  const permises = formesPermises(refProduit);
  return (
    <select id={id} value={(permises as string[]).includes(valeur) ? valeur : permises[0]} onChange={(e) => onChange(e.target.value)}>
      {permises.map((f) => (
        <option key={f} value={f}>
          {f}
        </option>
      ))}
    </select>
  );
}

export default function Mouvements({ embedded }: ScreenProps) {
  const { peutVoir, peutModifier } = useAcces();
  const refs = useVarietes();
  const [params, setParams] = useSearchParams();
  const filtres: FiltresMouvements = {
    ref: params.get('ref') ?? undefined,
    type: params.get('type') ?? undefined,
    source: params.get('source') ?? undefined,
    du: params.get('du') ?? undefined,
    au: params.get('au') ?? undefined,
  };

  const [ajout, setAjout] = useState(false);
  const [note, setNote] = useState(false);
  const [ref, setRef] = useState('');
  const [forme, setForme] = useState('');
  const [qte, setQte] = useState('');
  const [commentaire, setCommentaire] = useState('');

  const [savType, setSavType] = useState<string>(TYPES_SAV[0]);
  const [savRef, setSavRef] = useState('');
  const [savForme, setSavForme] = useState('');
  const [savG, setSavG] = useState('');
  const [savRefr, setSavRefr] = useState('');
  const [retourCmd, setRetourCmd] = useState('');

  const ajouter = useAjouterInventaire();
  const sav = useSav();
  const annoncer = useAnnoncerRetour();
  // On the real clock SimBtn renders nothing, so the whole SAV panel goes (0724).
  const simulations = useSimulationsOuvertes();

  if (!peutVoir('N')) {
    return (
      <>
        <EcranNonVisible nom="Mouvements" />
      </>
    );
  }

  const refInventaire = ref || refs[0] || '';
  const formeInventaire = forme || formeProduit(refInventaire);
  const refSav = savRef || refs[0] || '';
  const formeSav = savForme || formeProduit(refSav);

  function filtrer(cle: CleFiltre, valeur: string) {
    const suivants = new URLSearchParams(params);
    if (valeur) suivants.set(cle, valeur);
    else suivants.delete(cle);
    setParams(suivants);
  }

  function ouvrirAjout() {
    setAjout(true);
    setNote(false);
    setRef(refs[0] ?? '');
    setForme('');
    setQte('');
    setCommentaire('');
  }

  async function ajouterInventaire() {
    const gq = Number(qte);
    if (!refInventaire || !gq || !commentaire.trim()) {
      setNote(true);
      return;
    }
    setNote(false);
    try {
      await ajouter.mutateAsync({ ref: refInventaire, forme: formeInventaire, grammes: gq, commentaire: commentaire.trim() });
      setAjout(false);
      setParams({});
      toast('Ligne Inventaire écrite : ' + sg(gq) + ' g ' + refInventaire);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Ajout impossible');
    }
  }

  async function saisirSav() {
    const gq = Number(savG);
    if (!gq || gq <= 0) {
      toast('Grammes obligatoires');
      return;
    }
    try {
      await sav.mutateAsync({ type: savType, ref: refSav, grammes: gq, reference: savRefr.trim() || null, forme: formeSav });
      const signe = savType === 'Annulation vente' ? gq : -gq;
      toast(`SAV : ${savType}, ${sg(signe)} g ${refSav}`);
      setSavG('');
      setSavRefr('');
      setParams({ source: 'SAV' });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Enregistrement impossible');
    }
  }

  async function annoncerRetour() {
    const cmd = retourCmd.trim();
    if (!cmd) {
      toast('Numéro de commande obligatoire');
      return;
    }
    try {
      await annoncer.mutateAsync(cmd);
      toast(`Retour annoncé sur ${cmd} : le CRM Réception affiche « colis retour attendu ». Aucune ligne.`);
      setRetourCmd('');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Annonce impossible');
    }
  }

  return (
    <>
      <Hdr>
        <div>
          <TitreEcran lettre="N" nom="Mouvements" embedded={embedded} />
          <div className="small muted">
            une ligne par événement, aucune ligne modifiable ni effaçable, une erreur se corrige par une ligne inverse
          </div>
        </div>
        {peutModifier('N') ? (
          <Actions>
            <Btn col={18} qui={['Karol', 'Lukasz']} onClick={ouvrirAjout}>
              Ajouter un mouvement (Inventaire)
            </Btn>
          </Actions>
        ) : null}
      </Hdr>

      {ajout ? (
        <div className="block" style={{ borderColor: 'var(--ink)' }}>
          <h3>Nouvelle ligne Inventaire</h3>
          <div className="form">
            <label>Type</label>
            <div>
              <b>Inventaire</b> <span className="small muted">seul type qui se saisit à la main</span>
            </div>
            <label htmlFor="nRef">Réf. CBDOO</label>
            <select
              id="nRef"
              value={refInventaire}
              onChange={(e) => {
                setRef(e.target.value);
                setForme('');
              }}
            >
              {refs.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <label htmlFor="nForme">Forme</label>
            <SelectForme id="nForme" refProduit={refInventaire} valeur={formeInventaire} onChange={setForme} />
            <label htmlFor="nG">Quantité (g)</label>
            <input
              id="nG"
              type="number"
              className="next"
              style={{ maxWidth: 120 }}
              placeholder="+ ou -"
              value={qte}
              onChange={(e) => setQte(e.target.value)}
            />
            <label htmlFor="nCom">Commentaire (obligatoire)</label>
            <input id="nCom" type="text" className="next" value={commentaire} onChange={(e) => setCommentaire(e.target.value)} />
          </div>
          {note ? <div className="note">Quantité (différente de 0) et commentaire obligatoires.</div> : null}
          <Actions>
            <Btn col={18} qui={['Karol', 'Lukasz']} actif={!ajouter.isPending} raison={EN_COURS} onClick={() => void ajouterInventaire()}>
              Ajouter
            </Btn>
            <Btn kind="sec" onClick={() => setAjout(false)}>
              Annuler
            </Btn>
          </Actions>
        </div>
      ) : null}

      {peutModifier('N') && simulations ? (
        <div className="block" style={{ background: 'var(--sim-bg)' }}>
          <div className="bt">
            <h3>CRM SAV 2.0 : Jay saisit un cas client</h3>
            <span className="small muted">colonnes 9 à 12 · Source SAV · webhook n8n · prévient aussi le CRM Expédition</span>
          </div>
          <div className="actions" style={{ marginTop: 0 }}>
            <select value={savType} onChange={(e) => setSavType(e.target.value)}>
              {TYPES_SAV.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <select
              value={refSav}
              onChange={(e) => {
                setSavRef(e.target.value);
                setSavForme('');
              }}
            >
              {refs.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <SelectForme refProduit={refSav} valeur={formeSav} onChange={setSavForme} />
            <input type="number" placeholder="g" style={{ maxWidth: 80 }} value={savG} onChange={(e) => setSavG(e.target.value)} />
            <input
              type="text"
              placeholder="commande ou ticket"
              style={{ maxWidth: 160 }}
              value={savRefr}
              onChange={(e) => setSavRefr(e.target.value)}
            />
            <SimBtn disabled={sav.isPending} onClick={() => void saisirSav()}>
              Saisie CRM SAV
            </SimBtn>
          </div>
          <div className="actions">
            <input
              type="text"
              placeholder="commande"
              style={{ maxWidth: 120 }}
              value={retourCmd}
              onChange={(e) => setRetourCmd(e.target.value)}
            />
            <SimBtn disabled={annoncer.isPending} onClick={() => void annoncerRetour()}>
              Annoncer un retour client
            </SimBtn>
          </div>
          <div className="why">
            Annulation vente : seulement une commande déjà exportée. L&apos;annonce d&apos;un retour n&apos;écrit aucune ligne : elle
            prévient le CRM Réception.
          </div>
        </div>
      ) : null}
      {peutModifier('N') ? <EnAttenteDeLukasz code="LU-18" /> : null}

      <div className="filters">
        <select value={filtres.ref ?? ''} onChange={(e) => filtrer('ref', e.target.value)}>
          <option value="">Variété : toutes</option>
          {refs.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <select value={filtres.type ?? ''} onChange={(e) => filtrer('type', e.target.value)}>
          <option value="">Type : tous</option>
          {TYPES_MVT.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select value={filtres.source ?? ''} onChange={(e) => filtrer('source', e.target.value)}>
          <option value="">Source : toutes</option>
          {SOURCES_MVT.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <label className="small muted" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          Du
          <input type="date" value={filtres.du ?? ''} onChange={(e) => filtrer('du', e.target.value)} />
        </label>
        <label className="small muted" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          Au
          <input type="date" value={filtres.au ?? ''} onChange={(e) => filtrer('au', e.target.value)} />
        </label>
      </div>

      <Block>
        <MouvementsPagines filtres={filtres} />
      </Block>
    </>
  );
}

/**
 * The ledger table for a filter, newest first, `LIGNES_PAR_PAGE` rows at a time with an
 * "Afficher plus" button: nothing is cut silently by PostgREST's row cap. Shared by N, the
 * Ventes tab and the variety page.
 */
export function MouvementsPagines({ filtres }: { filtres: FiltresMouvements }) {
  const [limite, setLimite] = useState(LIGNES_PAR_PAGE);
  const { data, isPending, isFetching } = useMouvements(filtres, limite);
  if (isPending && !data) return <p className="empty">Chargement...</p>;
  return (
    <>
      <TableMouvements mouvements={data?.lignes ?? []} />
      {data?.plus ? (
        <Actions>
          <Btn kind="sec" actif={!isFetching} raison="Chargement" onClick={() => setLimite((l) => l + LIGNES_PAR_PAGE)}>
            Afficher plus
          </Btn>
        </Actions>
      ) : null}
    </>
  );
}

/**
 * `tableMvts(ms)`: the one ledger table. Signed Quantité, Source, Référence, the Auteur chip,
 * Commentaire. An inverse row says which row it cancels; the N° mouvement (field 52) is in
 * each row's tooltip.
 */
export function TableMouvements({ mouvements }: { mouvements: readonly MouvementRow[] }) {
  if (mouvements.length === 0) return <p className="empty">Aucune ligne.</p>;
  const parN = new Map(mouvements.map((m) => [m.n, m]));
  return (
    <Table>
      <Tr>
        <th>Date</th>
        <th>Réf. CBDOO</th>
        <th>Forme</th>
        <th>Type</th>
        <th>Quantité</th>
        <th>Source</th>
        <th>Référence</th>
        <th>Auteur</th>
        <th>Commentaire</th>
      </Tr>
      {mouvements.map((m) => {
        const annulee = m.inverse_de == null ? null : parN.get(m.inverse_de);
        return (
          <tr key={m.n} title={'N° mouvement ' + m.n}>
            <td className="small">{fmtDate(m.date)}</td>
            <td>{m.ref_cbdoo}</td>
            <td className="small">{m.forme}</td>
            <td>{m.type}</td>
            <td className={m.quantite_g < 0 ? undefined : 'ok'}>
              <b>{sg(m.quantite_g)}</b>
            </td>
            <td className="small">{m.source}</td>
            <td className="small">{m.reference ?? ''}</td>
            <td>
              <Who role={m.auteur} />
            </td>
            <td className="small">
              {m.commentaire ?? ''}
              {m.inverse_de != null ? (
                <span className="muted">
                  {m.commentaire ? ' ' : ''}(inverse de n° {m.inverse_de}
                  {annulee ? `, ${annulee.type} du ${fmtDate(annulee.date)}` : ''})
                </span>
              ) : null}
            </td>
          </tr>
        );
      })}
    </Table>
  );
}
