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
 * so a screen and the RPC it calls can never disagree about the date. `fetchQuery` honours
 * the 60 s staleTime (`ensureQueryData` would hand back any cached value, however old): on
 * the real clock (0720) the date rolls over at Paris midnight, and a tab left open overnight
 * must not pass yesterday to a mutation.
 */
export function dateDuJour(): Promise<string> {
  return queryClient.fetchQuery(OPTIONS);
}

export const CLE_HORLOGE_REELLE = ['horloge_reelle'] as const;

async function lireReelle(): Promise<boolean> {
  const { data, error } = await supabase.rpc('horloge_reelle' as never, {} as never);
  if (error) throw new Error(error.message);
  return data as unknown as boolean;
}

/**
 * Which clock `app.aujourd_hui()` follows (migration 0720): `true` on the real calendar
 * (production), `false` on the simulated date `jour_suivant()` advances. `undefined` while
 * loading or on error, so a caller that shows a dev control must test `=== false`.
 */
export function useHorlogeReelle() {
  return useQuery({ queryKey: CLE_HORLOGE_REELLE, queryFn: lireReelle, staleTime: 5 * 60_000 });
}

/**
 * Whether a simulation control (`SimBtn`, the mockup's `SIM()`) and the inputs that feed it
 * may show: only once the database has confirmed the simulated clock. On the real clock
 * (production, real data) a click would write a fake WooCommerce sale or a fake SAV movement
 * into real stock, and while the flag is loading or failed nobody knows which clock runs, so
 * both answer false (fail closed). The RPCs refuse on the real clock too (0724).
 */
export function useSimulationsOuvertes(): boolean {
  return useHorlogeReelle().data === false;
}
