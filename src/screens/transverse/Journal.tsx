import { useState } from 'react';
import { Block, Empty, Table, TitreEcran, Tr, Who } from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import { useJournal } from '@/hooks/transverse';
import type { FiltresJournal } from '@/hooks/transverse';

/**
 * R. Journal. Port of `renderR` and `tableJournal`, mockup-v31-renders.js lines 1118 to
 * 1133.
 *
 * The audit trail records every change: who, when, what. It is append only in the database
 * (migration 0009 grants it no update and no delete policy, ever), which is what makes
 * that claim defensible rather than decorative, and RLS already limits reading it, so this
 * screen only paints rows and filters.
 */

const FILTRES_VIDES: FiltresJournal = { qui: '', date: '', objet: '' };

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export default function Journal({ embedded }: ScreenProps) {
  const { peutVoir } = useAcces();
  const [filtres, setFiltres] = useState<FiltresJournal>(FILTRES_VIDES);
  const { data, isPending } = useJournal(filtres);

  if (!peutVoir('R')) {
    return (
      <>
        <TitreEcran lettre="R" embedded={embedded} />
        <Empty>Écran R &middot; Journal non accessible.</Empty>
      </>
    );
  }

  const lignes = data ?? [];
  const personnes = [...new Set(lignes.map((j) => j.qui).filter((q): q is NonNullable<typeof q> => !!q))];

  return (
    <>
      <TitreEcran lettre="R" embedded={embedded} />

      <div className="filters">
        <select value={filtres.qui} onChange={(e) => setFiltres({ ...filtres, qui: e.target.value })}>
          <option value="">Personne : toutes</option>
          {personnes.map((q) => (
            <option key={q} value={q}>
              {q}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={filtres.date}
          onChange={(e) => setFiltres({ ...filtres, date: e.target.value })}
        />
        <input
          type="text"
          placeholder="Objet"
          value={filtres.objet}
          onChange={(e) => setFiltres({ ...filtres, objet: e.target.value })}
        />
      </div>

      {isPending ? <Empty>Chargement...</Empty> : null}
      {!isPending && lignes.length === 0 ? <Empty /> : null}

      {lignes.length ? (
        <Block>
          <Table>
            <tbody>
              <tr>
                <th>Quand</th>
                <th>Qui</th>
                <th>Objet</th>
                <th>Quoi</th>
                <th>Ancienne valeur</th>
                <th>Nouvelle valeur</th>
              </tr>
              {lignes.map((j) => (
                <Tr key={j.id}>
                  <td className="small">
                    {fmtDate(j.quand)} {(j.heure ?? '').slice(0, 5)}
                  </td>
                  <td>{j.qui ? <Who role={j.qui} /> : null}</td>
                  <td className="small">{j.objet}</td>
                  <td>{j.quoi}</td>
                  <td className="small muted">{j.ancienne}</td>
                  <td className="small">{j.nouvelle}</td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </Block>
      ) : null}
    </>
  );
}
