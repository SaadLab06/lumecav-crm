import { useQuery } from '@tanstack/react-query';
import { supabase } from './supabase';
import { queryClient } from './queryClient';
import type { Role } from '@/domain/constants';

/**
 * Who is signed in, and what role that identity carries.
 *
 * This file and `src/lib/acces.ts` are the only two places in the app where a role name
 * may be written as a literal. Everywhere else a screen or a panel is gated on
 * `peutVoir(ecran)` / `peutModifier(ecran)`, never on a person's name. That is decision C2
 * in PLAN.md section 9, and `eslint.config.js` enforces it with a `no-restricted-syntax`
 * rule that exempts exactly these two files.
 *
 * Role is an authenticated identity and never a mutable UI field: assumption A2. The
 * mockup's "Je suis" dropdown survives only as a dev build switcher that signs out and
 * signs back in as another seeded account.
 */

export const CLE_SESSION = ['session'] as const;

export interface SessionCRM {
  userId: string;
  email: string;
  role: Role;
  nom: string | null;
}

/**
 * The six seeded local accounts, one per role. PLAN.md section 7.
 * Guarded by import.meta.env.DEV so Vite replaces it with `false` at build time and
 * the dead-code eliminator removes the .local email addresses and the seed password
 * from the production bundle (L-6).
 */
export const COMPTES_DEV: readonly { role: Role; email: string }[] = import.meta.env.DEV
  ? [
      { role: 'Lukasz', email: 'lukasz@lumecav.local' },
      { role: 'Karol', email: 'karol@lumecav.local' },
      { role: 'LUMECAV', email: 'lumecav@lumecav.local' },
      { role: 'Gauthier', email: 'gauthier@lumecav.local' },
      { role: 'Jay', email: 'jay@lumecav.local' },
      { role: 'Admin', email: 'admin@lumecav.local' },
    ]
  : [];

/** Local only. The seed sets this password on all six accounts. */
export const MOT_DE_PASSE_DEV: string = import.meta.env.DEV ? 'lumecav' : '';

async function chargerSession(): Promise<SessionCRM | null> {
  const { data: auth } = await supabase.auth.getUser();
  const user = auth.user;
  if (!user) return null;

  const { data, error } = await supabase
    .from('profil')
    .select('id, role, nom')
    .eq('id', user.id)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  return {
    userId: user.id,
    email: user.email ?? '',
    role: data.role as Role,
    nom: data.nom,
  };
}

/**
 * Registered once, at module scope, rather than per component: every sign in, sign out and
 * token refresh drops the cached session and the cached access matrix, so a role switch
 * can never leave a stale matrix behind.
 */
supabase.auth.onAuthStateChange(() => {
  void queryClient.invalidateQueries({ queryKey: CLE_SESSION });
  void queryClient.invalidateQueries({ queryKey: ['acces'] });
});

export function useSession() {
  return useQuery({
    queryKey: CLE_SESSION,
    queryFn: chargerSession,
    staleTime: Infinity,
    retry: false,
  });
}

export async function seConnecter(email: string, motDePasse: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({ email, password: motDePasse });
  if (error) throw error;
}

export async function seDeconnecter(): Promise<void> {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
  queryClient.clear();
}

/**
 * Dev build only, wired to the "Je suis" select in the top bar. It re-authenticates rather
 * than mutating a field, so the role stays a real identity and every RLS policy and every
 * RPC guard sees the same person the UI does.
 */
export async function changerDeRole(role: Role): Promise<void> {
  if (!import.meta.env.DEV) return;
  const compte = COMPTES_DEV.find((c) => c.role === role);
  if (!compte) throw new Error('Compte de démonstration introuvable pour ' + role);
  await supabase.auth.signOut();
  queryClient.clear();
  await seConnecter(compte.email, MOT_DE_PASSE_DEV);
}

/** The single role comparison in the app. Admin sees and edits everything. */
export function estAdmin(role: Role | null | undefined): boolean {
  return role === 'Admin';
}
