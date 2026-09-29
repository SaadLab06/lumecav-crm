/**
 * docs/gaps.md P1-4 (wave 14): Mon poste and the Nav badge pick up a task somebody else
 * created without a manual reload. No Realtime (PLAN.md R9): the two task queries poll every
 * 30 s while the tab is visible, and refetch as soon as the tab regains focus.
 *
 * No browser: it reads src/hooks/transverse.ts as text, isolates the two hooks and checks
 * the exact TanStack Query v5 option names, so a later edit cannot quietly drop the refresh
 * or turn it into a background poll. It also pins that the polling stays scoped to the tasks
 * and never becomes a global default in src/lib/queryClient.ts.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const transverse = readFileSync(new URL('../src/hooks/transverse.ts', import.meta.url), 'utf8');
const queryClient = readFileSync(new URL('../src/lib/queryClient.ts', import.meta.url), 'utf8');

function sansCommentaires(ts: string): string {
  return ts.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/** The body of `export function <nom>(`, braces balanced, '' when absent. */
function corps(ts: string, nom: string): string {
  const texte = sansCommentaires(ts);
  const debut = texte.search(new RegExp(`export function ${nom}\\(`));
  if (debut < 0) return '';
  const ouverture = texte.indexOf('{', texte.indexOf(')', debut));
  let profondeur = 0;
  for (let i = ouverture; i < texte.length; i++) {
    if (texte[i] === '{') profondeur++;
    else if (texte[i] === '}' && --profondeur === 0) return texte.slice(ouverture + 1, i);
  }
  return '';
}

/** The number a constant named `nom` is declared with, NaN when absent. */
function constante(ts: string, nom: string): number {
  const m = sansCommentaires(ts).match(new RegExp(`const ${nom}\\s*=\\s*([\\d_]+)`));
  return m ? Number((m[1] ?? '').replace(/_/g, '')) : NaN;
}

/** The value of `refetchInterval` in a hook body: a literal or the named constant. */
function intervalle(bloc: string): number {
  const m = bloc.match(/refetchInterval\s*:\s*([A-Z_]+|[\d_]+)\s*[,}\n]/);
  if (!m) return NaN;
  const v = m[1] ?? '';
  return /^[\d_]+$/.test(v) ? Number(v.replace(/_/g, '')) : constante(transverse, v);
}

describe.each(['useTaches', 'useCompteursTaches'])('%s', (hook) => {
  const bloc = corps(transverse, hook);

  it('exists and still reads the task table', () => {
    expect(bloc.length).toBeGreaterThan(0);
    expect(bloc).toContain(".from('tache')");
    expect(bloc).toContain('CLE_TACHES');
  });

  it('polls every 10 to 60 s (a new task shows up without a reload, at negligible load)', () => {
    const ms = intervalle(bloc);
    expect(ms).toBeGreaterThanOrEqual(10_000);
    expect(ms).toBeLessThanOrEqual(60_000);
  });

  it("refetches when the tab regains focus, ignoring the global 30 s staleTime", () => {
    expect(bloc).toMatch(/refetchOnWindowFocus\s*:\s*'always'/);
  });

  it('does not poll a hidden tab', () => {
    expect(bloc).not.toMatch(/refetchIntervalInBackground\s*:\s*true/);
  });
});

describe('src/lib/queryClient.ts', () => {
  it('keeps polling out of the global defaults (only the task queries poll)', () => {
    const texte = sansCommentaires(queryClient);
    expect(texte).not.toMatch(/refetchInterval\s*:/);
    expect(texte).toMatch(/refetchOnWindowFocus\s*:\s*false/);
  });
});
