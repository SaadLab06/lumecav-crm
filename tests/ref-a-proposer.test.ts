/**
 * 0711: the 'Nom à proposer' placeholder is stored as a null Réf. CBDOO, so every
 * "no name yet" check (labels step 69, closure step 80) sees a new product as unnamed.
 *
 * Runs inside a transaction that is rolled back, through the local db container: a REST
 * write would race tests/inverses.test.ts, which snapshots the same seed lines in parallel.
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

function refApres(valeur: string): string {
  const sql = `begin;
    update public.ligne set ref_cbdoo = '${valeur}'
      where id = (select id from public.ligne where ref_cbdoo is not null order by id limit 1)
      returning coalesce(ref_cbdoo, '<null>');
    rollback;`;
  const sortie = execFileSync('docker', ['exec', '-i', 'supabase_db_Lumecav', 'psql', '-U', 'postgres', '-tA'], {
    input: sql,
    encoding: 'utf8',
  });
  return sortie.split('\n').map((s) => s.trim()).find((s) => s && !/^(BEGIN|ROLLBACK|UPDATE)/.test(s)) ?? '';
}

describe('Réf. CBDOO à proposer', () => {
  it('stocke le texte de remplacement comme une référence absente', () => {
    expect(refApres('Nom à proposer')).toBe('<null>');
  });

  it('garde une vraie référence telle quelle', () => {
    expect(refApres('MANGO KUSH')).toBe('MANGO KUSH');
  });
});
