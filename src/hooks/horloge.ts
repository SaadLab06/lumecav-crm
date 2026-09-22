import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { queryClient } from '@/lib/queryClient';

/**
 * One clock, and it is the database's.
 *
 * `app.aujourd_hui()` (migration 0010, exposed as `public.aujourd_hui()`) is the only
 * "today" the app reads. `jour_suivant()` advances it, so the host's wall clock and the
 * frozen `DATE_DEMO` constant must never reach a business date: wave 4's review found three
 * clocks nine days apart, and this module is the single one that replaces them.
 *
 * Two shapes over one cache entry:
 *   - `useAujourdhui()` for a screen that renders the date or a date-dependent predicate,
 *   - `dateDuJour()` for a mutation, which needs the value inside `mutationFn` and cannot
 *     call a hook there.
 *
 * `src/domain/**` never imports this: those modules stay pure and take `aujourdhui` as an
 * argument, exactly as `suivi()` and `joursDepuisStatut()` already do.
 */

export const CLE_AUJOURDHUI = ['aujourdhui'] as const;

async function lire(): Promise<string> {
  const { data, error } = await supabase.rpc('aujourd_hui' as never, {} as never);
  if (error) throw new Error(error.message);
  return data as unknown as string;
}

const OPTIONS = {
  queryKey: CLE_AUJOURDHUI,
  queryFn: lire,
  staleTime: 60_000,
} as const;

/** The simulated today, for rendering. `undefined` while the first read is in flight. */
export function useAujourdhui() {
  return useQuery(OPTIONS);
}

/**
 * The simulated today, for a mutation. Reads the same cache entry `useAujourdhui()` fills,
 * so a screen and the RPC it calls can never disagree about the date.
 */
export function dateDuJour(): Promise<string> {
  return queryClient.ensureQueryData(OPTIONS);
}
