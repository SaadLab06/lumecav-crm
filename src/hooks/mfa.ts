import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { queryClient } from '@/lib/queryClient';

// ---------------------------------------------------------------------------
// Module-level store (same pattern as toastStore)
// ---------------------------------------------------------------------------

/**
 * The active MFA overlay.
 * null      = no overlay
 * step-up   = enter TOTP code to elevate the session from aal1 to aal2
 * gestion   = manage TOTP enrollment (enroll or remove a factor)
 */
export type ModeMfa = null | 'step-up' | 'gestion';

type Abonne = (mode: ModeMfa) => void;
const abonnes = new Set<Abonne>();
let modeCourant: ModeMfa = null;

function diffuser(m: ModeMfa): void {
  modeCourant = m;
  for (const a of abonnes) a(m);
}

export function modeMfa(): ModeMfa {
  return modeCourant;
}

export function abonnerMfa(a: Abonne): () => void {
  abonnes.add(a);
  return () => {
    abonnes.delete(a);
  };
}

/**
 * Called from the appeler / rpc helpers when the server returns 'MFA requise'.
 * Opens the step-up code entry if the user has an enrolled factor; otherwise the
 * step-up component itself redirects them to the enrollment panel.
 */
export function declencherStepUp(): void {
  diffuser('step-up');
}

/** Called from the TopBar button to open the enrollment management panel. */
export function ouvrirGestionMfa(): void {
  diffuser('gestion');
}

/** Close any MFA overlay. */
export function fermerMfa(): void {
  diffuser(null);
}

// ---------------------------------------------------------------------------
// React hooks
// ---------------------------------------------------------------------------

/** Subscribe to the MFA overlay mode inside a component. */
export function useModeMfa(): ModeMfa {
  const [mode, setMode] = useState<ModeMfa>(modeCourant);
  useEffect(() => abonnerMfa(setMode), []);
  return mode;
}

export interface FacteurTotp {
  id: string;
  friendly_name: string | null;
  factor_type: string;
  status: 'unverified' | 'verified';
  created_at: string;
  updated_at: string;
}

/** List the caller's enrolled TOTP factors. */
export function useFacteursMfa() {
  const [facteurs, setFacteurs] = useState<FacteurTotp[]>([]);
  const [chargement, setChargement] = useState(true);

  async function charger(): Promise<void> {
    setChargement(true);
    const { data } = await supabase.auth.mfa.listFactors();
    setFacteurs(((data?.totp ?? []) as unknown as FacteurTotp[]));
    setChargement(false);
  }

  useEffect(() => {
    void charger();
  }, []);

  return { facteurs, chargement, rafraichir: charger };
}

/**
 * Perform a TOTP challenge then verify with the given 6-digit code. On success the
 * supabase-js client updates its own session to aal2, and all TanStack Query caches are
 * invalidated so screens that depend on the session level re-render.
 */
export async function executerStepUp(facteurId: string, code: string): Promise<void> {
  const { data: defi, error: eChal } = await supabase.auth.mfa.challenge({ factorId: facteurId });
  if (eChal) throw new Error(eChal.message);
  const { error: eVer } = await supabase.auth.mfa.verify({
    factorId: facteurId,
    challengeId: defi.id,
    code,
  });
  if (eVer) throw new Error(eVer.message);
  void queryClient.invalidateQueries();
}
