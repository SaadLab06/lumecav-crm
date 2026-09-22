import { QueryClient } from '@tanstack/react-query';

/**
 * One client for the whole app. Nothing is cached aggressively: PLAN.md risk R9 keeps
 * Realtime off the business tables and relies on invalidation after a mutation instead,
 * and the `acces` matrix is runtime editable on screen S, so it must never be pinned
 * beyond an ordinary query.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
    mutations: {
      retry: 0,
    },
  },
});
