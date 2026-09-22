import { useState } from 'react';
import { Actions, Block, Btn, Table, Tr, toast } from '@/components';
import { ECH_CHAMPS } from '@/domain/constants';
import { echEvalComplet, echNombre } from '@/domain/verdict';
import { useEchEvaluer, useEvaluationEchantillons } from '@/hooks/reception';
import type { LigneEvaluationEnvoi } from '@/hooks/reception';

/**
 * Step 79, "Échantillons évalués par LUMECAV". Port of `renderEchEval`, `ECH_CHAMPS`,
 * `echEvalAttendue`, `echNombre`, `echEvalComplet`, mockup-v31-helpers.js lines 118 to 146.
 *
 * Not a lettered screen: it renders inside screen U and from a Mon poste task, so it is an
 * exported component rather than a route, taking the reception id directly. Nine columns
 * from `ECH_CHAMPS`; type, taille, note and menu are mandatory, and "Enregistrer
 * l'évaluation" stays disabled until every row has all four (`echEvalComplet`).
 *
 * No "Corriger cette étape" here: a known, documented gap in the spec (PLAN.md section 4.2),
 * not an oversight of this port.
 */
export function EvaluationEchantillons({ receptionId }: { receptionId: string }) {
  const { data, isPending } = useEvaluationEchantillons(receptionId);
  const evaluer = useEchEvaluer();
  const [rows, setRows] = useState<Record<string, string | number>[]>([]);

  if (isPending || !data) return <p className="empty">Chargement...</p>;
  const { reception: r, echantillons } = data;
  const fait = !!r.ech_eval_le;
  const nombre = echNombre({ ech_colis: r.ech_colis as { nombre?: number | string | null } | null, ech_nombre: r.ech_nombre });

  const affichees: Record<string, string | number>[] = fait
    ? echantillons.map((e) => ({
        nom: e.nom ?? '',
        type: e.type ?? '',
        taille: e.taille ?? '',
        aspect: e.aspect ?? '',
        odeur: e.odeur ?? '',
        gout: e.gout ?? '',
        note: e.note ?? '',
        menu: e.menu ?? '',
        commentaire: e.commentaire ?? '',
      }))
    : Array.from({ length: nombre }, (_, i) => rows[i] ?? {});

  function champ(i: number, cle: string, valeur: string | number) {
    setRows((prev) => {
      const next = Array.from({ length: nombre }, (_, k) => prev[k] ?? {});
      next[i] = { ...next[i], [cle]: valeur };
      return next;
    });
  }

  const pretRows = Array.from({ length: nombre }, (_, i) => rows[i] ?? {});

  async function enregistrer() {
    if (!echEvalComplet(pretRows)) {
      toast('Type, taille, note et menu pour chaque échantillon.');
      return;
    }
    const lignes: LigneEvaluationEnvoi[] = pretRows.map((row) => ({
      nom: (row.nom as string) ?? null,
      type: String(row.type),
      taille: String(row.taille),
      aspect: (row.aspect as string) ?? null,
      odeur: (row.odeur as string) ?? null,
      gout: (row.gout as string) ?? null,
      note: Number(row.note),
      menu: String(row.menu),
      commentaire: (row.commentaire as string) ?? null,
    }));
    try {
      await evaluer.mutateAsync({ receptionId, lignes });
      toast('Évaluation enregistrée, Lukasz est prévenu');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Impossible');
    }
  }

  return (
    <Block ro={fait} titre="Évaluation des échantillons">
      {!fait ? (
        <p className="small muted">
          Un questionnaire par échantillon reçu ({nombre}). Type, taille, note et menu sont obligatoires.
        </p>
      ) : null}
      <div style={{ overflowX: 'auto' }}>
        <Table>
          <Tr>
            <th>#</th>
            {ECH_CHAMPS.map((f) => (
              <th key={f[0]}>{f[1]}</th>
            ))}
          </Tr>
          {affichees.map((row, i) => (
            <Tr key={i}>
              <td>{i + 1}</td>
              {ECH_CHAMPS.map(([cle, , type, options]) => {
                const v = row[cle] ?? '';
                if (fait) return <td key={cle}>{String(v)}</td>;
                if (type === 'select') {
                  return (
                    <td key={cle}>
                      <select
                        className={v ? undefined : 'next'}
                        value={String(v)}
                        onChange={(e) => champ(i, cle, e.target.value)}
                      >
                        <option value="" />
                        {(options ?? []).map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    </td>
                  );
                }
                if (type === 'number') {
                  return (
                    <td key={cle}>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        className={v === '' ? 'next' : undefined}
                        value={String(v)}
                        onChange={(e) => champ(i, cle, e.target.value === '' ? '' : Number(e.target.value))}
                        style={{ maxWidth: 70 }}
                      />
                    </td>
                  );
                }
                return (
                  <td key={cle}>
                    <input
                      type="text"
                      value={String(v)}
                      onChange={(e) => champ(i, cle, e.target.value)}
                      style={{ minWidth: 140 }}
                    />
                  </td>
                );
              })}
            </Tr>
          ))}
        </Table>
      </div>
      {fait ? (
        <div className="small muted" style={{ marginTop: 8 }}>
          Évalués le {r.ech_eval_le} par {r.ech_eval_par} &middot; Lukasz prévenu
        </div>
      ) : (
        <Actions>
          <Btn
            col={79}
            qui={['LUMECAV']}
            actif={echEvalComplet(pretRows)}
            raison="Type, taille, note et menu pour chaque échantillon."
            onClick={() => void enregistrer()}
          >
            Enregistrer l&apos;évaluation
          </Btn>
        </Actions>
      )}
    </Block>
  );
}

export default EvaluationEchantillons;
