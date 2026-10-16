import { useState } from 'react';
import { Actions, Block, Btn, Select, Table, Texte, Tr, Who } from '@/components';
import { toast } from '@/components/toastStore';
import { useAcces } from '@/lib/acces';
import { LIGNES_PAR_PAGE, useAnnulerRetour, useRetoursBox, useVarietes } from '@/hooks/stock';
import { raisonNonAnnulable } from '@/domain/retoursBox';
import type { RetourBox } from '@/domain/retoursBox';
import { fmtDate } from './format';

/**
 * The bags brought back from the box (Lukasz, 2026-10-16, docs/wave15/lukasz-retours.md,
 * migration 0745): screen L, tab "Retours du box", and screen M, block "Derniers retours".
 * Each row is one scan on M, tab "Au local". "Annuler" asks for the code in the row itself;
 * the server checks it (m_annuler_retour), the screen never knows it.
 */

/** Screen L, tab "Retours du box": every scan, one variety or all, paged like Mouvements. */
export function OngletRetoursBox() {
  const varietes = useVarietes();
  const [ref, setRef] = useState('');
  const [limite, setLimite] = useState(LIGNES_PAR_PAGE);
  const { data, isPending, isFetching } = useRetoursBox(ref, limite);
  return (
    <Block titre="Retours du box" extra={<span className="small muted">chaque sachet scanné au local, le plus récent d&apos;abord</span>}>
      <div className="actions" style={{ marginTop: 0 }}>
        <Select
          value={ref}
          options={varietes}
          vide="Toutes les variétés"
          aria-label="Variété"
          onChange={(e) => {
            setRef(e.target.value);
            setLimite(LIGNES_PAR_PAGE);
          }}
        />
      </div>
      {isPending && !data ? <p className="empty">Chargement...</p> : <TableRetoursBox lignes={data?.lignes ?? []} />}
      {data?.plus ? (
        <Actions>
          <Btn kind="sec" actif={!isFetching} raison="Chargement" onClick={() => setLimite((l) => l + LIGNES_PAR_PAGE)}>
            Afficher plus
          </Btn>
        </Actions>
      ) : null}
    </Block>
  );
}

/** Screen M, under the scan field: the last five. */
export function DerniersRetours() {
  const { data } = useRetoursBox('', 5);
  return (
    <Block titre="Derniers retours" extra={<span className="small muted">tout l&apos;historique : Stock, onglet Retours du box</span>}>
      <TableRetoursBox lignes={data?.lignes ?? []} />
    </Block>
  );
}

export function TableRetoursBox({ lignes }: { lignes: readonly RetourBox[] }) {
  const { peutModifier } = useAcces();
  const annuler = useAnnulerRetour();
  // The row whose code field is open, and what was typed. One at a time.
  const [ouvert, setOuvert] = useState<number | null>(null);
  const [code, setCode] = useState('');

  if (lignes.length === 0) return <p className="empty">Aucun sachet ramené du box.</p>;
  const peutAnnuler = peutModifier('M') || peutModifier('L');

  function ouvrir(id: number | null) {
    setOuvert(id);
    setCode('');
  }

  async function confirmer(r: RetourBox) {
    if (!code || annuler.isPending) return;
    try {
      await annuler.mutateAsync({ sachetId: r.sachetId, code });
      toast(`Retour annulé : ${r.sachetId} remis Au box`);
      ouvrir(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Annulation impossible');
      setCode('');
    }
  }

  return (
    <Table>
      <Tr>
        <th>Date</th>
        <th>Qui</th>
        <th>Sachet</th>
        <th>Réf. CBDOO</th>
        <th>Batch</th>
        <th>Emplacement au box</th>
        <th>Maintenant</th>
        <th />
      </Tr>
      {lignes.map((r) => {
        const raison = raisonNonAnnulable(r);
        return (
          <tr key={r.id}>
            <td className="small">
              {fmtDate(r.le)} {r.heure}
            </td>
            <td>
              <Who role={r.qui} />
            </td>
            <td>
              <b>{r.sachetId}</b>
            </td>
            <td>{r.ref ?? <span className="muted">·</span>}</td>
            <td className="small">{r.batch ?? ''}</td>
            <td className="small">{r.emplacementBox ?? <span className="muted">aucun</span>}</td>
            <td className="small">
              {r.annuleLe ? (
                <span className="muted">
                  annulé le {fmtDate(r.annuleLe)}
                  {r.annuleQui ? ` par ${r.annuleQui}` : ''}
                </span>
              ) : (
                r.lieu ?? ''
              )}
            </td>
            <td>
              {r.annuleLe || !peutAnnuler ? null : ouvert === r.id ? (
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <Texte
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    aria-label="Code d'annulation"
                    placeholder="code"
                    autoFocus
                    style={{ maxWidth: 80 }}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void confirmer(r);
                    }}
                  />
                  <Btn col={95} actif={Boolean(code) && !annuler.isPending} raison="Saisir le code" onClick={() => void confirmer(r)}>
                    Confirmer
                  </Btn>
                  <Btn kind="sec" onClick={() => ouvrir(null)}>
                    Fermer
                  </Btn>
                </div>
              ) : (
                <Btn kind="sec" col={95} actif={raison === null} raison={raison ?? undefined} onClick={() => ouvrir(r.id)}>
                  Annuler
                </Btn>
              )}
            </td>
          </tr>
        );
      })}
    </Table>
  );
}
