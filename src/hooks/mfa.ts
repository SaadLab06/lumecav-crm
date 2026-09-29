import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { queryClient } from '@/lib/queryClient';

// ---------------------------------------------------------------------------
// Module-level store (same pattern as toastStore)
// ---------------------------------------------------------------------------

/**
 * Overlays the person must get through before using the CRM (wave 14, P1-5 and P1-6).
 * inscription-obligatoire = the account must enrol a TOTP factor (mfa_obligatoire, 0740)
 * code-obligatoire        = the account has one and must type its code at sign-in
 * mot-de-passe-impose     = an Admin reset or asked for a new password
 * None of them can be dismissed: the only other way out is "Se déconnecter".
 */
export type ModeImpose = 'inscription-obligatoire' | 'code-obligatoire' | 'mot-de-passe-impose';

/**
 * The active overlay.
 * null         = no overlay
 * step-up      = enter TOTP code to elevate the session from aal1 to aal2
 * gestion      = manage TOTP enrollment (enroll, change phone, remove a factor)
 * mot-de-passe = change one's own password (top bar button)
 */
export type ModeMfa = null | 'step-up' | 'gestion' | 'mot-de-passe' | ModeImpose;

type Abonne = (mode: ModeMfa) => void;
const abonnes = new Set<Abonne>();
let modeCourant: ModeMfa = null;
let impose: ModeImpose | null = null;

/** While an obligation stands, every other request lands on it: a background 'MFA
 *  requise', the top bar buttons and a backdrop click cannot get around it. */
function diffuser(m: ModeMfa): void {
  modeCourant = impose ?? m;
  for (const a of abonnes) a(modeCourant);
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

/** Called from the TopBar button to change one's own password. */
export function ouvrirMotDePasse(): void {
  diffuser('mot-de-passe');
}

/** Close any MFA overlay (an obligation, if one stands, stays). */
export function fermerMfa(): void {
  diffuser(null);
}

export function imposerMfa(m: ModeImpose): void {
  impose = m;
  diffuser(m);
}

/** The obligation is met: close its overlay, and leave any other one open. */
export function leverObligation(): void {
  const etait = impose;
  impose = null;
  if (etait !== null && modeCourant === etait) diffuser(null);
}

/** Signed out: forget everything, the next person starts clean. */
export function reinitialiserMfa(): void {
  impose = null;
  diffuser(null);
}

// ---------------------------------------------------------------------------
// What the account must do before using the CRM
// ---------------------------------------------------------------------------

export interface EtatCompte {
  /** mfa_obligatoire (0740): the account can reach an aal2-gated operation. */
  obligatoire: boolean;
  /** An Admin reset or asked for a new password, not yet changed. */
  mdpAChanger: boolean;
}

export interface SituationCompte extends EtatCompte {
  facteurVerifie: boolean;
  aal: string | null;
}

/**
 * The overlay the account must go through, in order: enrol (no factor yet), then the code
 * (a factor, but the session is not proven aal2: aal1, or a level GoTrue did not report),
 * then a new password. null when nothing is owed. Pure, so the four MFA combinations are
 * tested one by one (tests/comptes.test.ts).
 */
export function obligationCompte(s: SituationCompte): ModeImpose | null {
  if (s.obligatoire && !s.facteurVerifie) return 'inscription-obligatoire';
  if (s.obligatoire && s.aal !== 'aal2') return 'code-obligatoire';
  if (s.mdpAChanger) return 'mot-de-passe-impose';
  return null;
}

export async function lireEtatCompte(): Promise<EtatCompte> {
  const { data, error } = await supabase.rpc('mon_compte_etat' as never, {} as never);
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as { obligatoire?: unknown; mdp_a_changer?: unknown };
  return { obligatoire: d.obligatoire === true, mdpAChanger: d.mdp_a_changer === true };
}

/**
 * Reads the account's state and imposes or lifts the matching overlay. Run at sign-in and
 * after every enrolment, code or password change. A failed read (the RPC or either GoTrue
 * call) changes no obligation: none is added, and one already imposed is not lifted. The
 * aal2 gates on the operations themselves (0715, 0740) still hold, and a CRM that locks
 * everyone out on a network hiccup is worse than one that asks again at the next check.
 * Returns the account state, or null when it could not be read. `auth` and `lire` default
 * to the app's own; tests pass fakes.
 */
export async function verifierObligations(
  auth: Auth = supabase.auth,
  lire: () => Promise<EtatCompte> = lireEtatCompte,
): Promise<EtatCompte | null> {
  let etat: EtatCompte | null = null;
  try {
    etat = await lire();
  } catch {
    etat = null;
  }
  const [{ data: niveau, error: eNiveau }, { data: liste, error: eListe }] = await Promise.all([
    auth.mfa.getAuthenticatorAssuranceLevel(),
    auth.mfa.listFactors(),
  ]);
  // Same rule for GoTrue: without the factor list an account that has a phone would be
  // sent to enrol a second one. Leave the overlays as they are and ask again next time.
  if (eNiveau || eListe) return etat;
  // Not obliged, or not known to be: with a factor enrolled, offer the code once, as before
  // 0740. Only when no overlay is open, so an imposed one is never replaced by it.
  const proposerLeCode = (): void => {
    if (niveau?.nextLevel === 'aal2' && niveau.currentLevel !== 'aal2' && modeCourant === null) {
      declencherStepUp();
    }
  };
  if (!etat) {
    proposerLeCode();
    return null;
  }
  const mode = obligationCompte({
    obligatoire: etat.obligatoire,
    mdpAChanger: etat.mdpAChanger,
    facteurVerifie: (liste?.totp.length ?? 0) > 0,
    aal: niveau?.currentLevel ?? null,
  });
  if (mode) {
    imposerMfa(mode);
  } else {
    leverObligation();
    proposerLeCode();
  }
  return etat;
}

/** The part of a DOM element figerArrierePlan touches, so tests pass plain objects. */
export interface ElementFigeable {
  readonly previousElementSibling: ElementFigeable | null;
  hasAttribute(nom: string): boolean;
  setAttribute(nom: string, valeur: string): void;
  removeAttribute(nom: string): void;
}

/**
 * While an obligation stands the CRM behind the overlay must not be reachable: every
 * element rendered before `overlay` in the same parent (the top bar, the alert band and
 * #layout, see src/components/Layout.tsx) gets `inert`, so neither Tab nor a click nor a
 * screen reader reaches it. Elements after it (the #toast status line) stay live. Returns
 * the undo, which only touches what this call made inert.
 */
export function figerArrierePlan(overlay: ElementFigeable): () => void {
  const figes: ElementFigeable[] = [];
  for (let e = overlay.previousElementSibling; e; e = e.previousElementSibling) {
    if (e.hasAttribute('inert')) continue;
    e.setAttribute('inert', '');
    figes.push(e);
  }
  return () => {
    for (const e of figes) e.removeAttribute('inert');
  };
}

/**
 * The person changed their own 2FA: a new phone ('inscription'), a phone swapped
 * ('changement') or removed ('retrait'). Writes the Journal row (0740 mfa_journal), whose
 * wording the server derives from the factors GoTrue holds. Best effort: the change is
 * done either way, so a failure is reported, never thrown.
 */
export async function noterMfa(
  quoi: 'inscription' | 'changement' | 'retrait',
  appeler: (quoi: string) => PromiseLike<{ error: { message: string } | null }> = (q) =>
    supabase.rpc('mfa_journal' as never, { p_quoi: q } as never),
): Promise<boolean> {
  try {
    const { error } = await appeler(quoi);
    return !error;
  } catch {
    return false;
  }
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

/**
 * List the caller's verified TOTP factors (supabase-js `totp` holds verified ones only).
 * `chargement` covers the first read only: a refresh keeps the open panel mounted, so an
 * enrolment QR on screen is never swapped for a new one mid-scan.
 */
export function useFacteursMfa() {
  const [facteurs, setFacteurs] = useState<FacteurTotp[]>([]);
  const [charge, setCharge] = useState(false);

  const charger = useCallback(async (): Promise<void> => {
    const { data } = await supabase.auth.mfa.listFactors();
    setFacteurs((data?.totp ?? []) as unknown as FacteurTotp[]);
    setCharge(true);
  }, []);

  useEffect(() => {
    void charger();
  }, [charger]);

  return { facteurs, chargement: !charge, rafraichir: charger };
}

// ---------------------------------------------------------------------------
// Enrolment and step-up. `auth` defaults to the app's client; tests pass their own.
// ---------------------------------------------------------------------------

type Auth = typeof supabase.auth;

/** What GoTrue's MFA errors mean, in French. */
export function messageMfa(e: { code?: string; message: string }): string {
  switch (e.code) {
    case 'insufficient_aal':
      return 'Entrez d\'abord le code de votre application d\'authentification';
    case 'mfa_verification_failed':
    case 'mfa_challenge_expired':
      return 'Code incorrect ou expiré';
    case 'too_many_enrolled_mfa_factors':
      return 'Trop de téléphones enregistrés : retirez-en un d\'abord';
    case 'mfa_factor_name_conflict':
      return 'Un téléphone porte déjà ce nom : réessayez dans une seconde';
    default:
      return e.message;
  }
}

/** A name GoTrue accepts: unique per account ('' twice is refused), readable in the list. */
export function nomDeFacteur(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    'Téléphone du ' + p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() +
    ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())
  );
}

/** `base`, or `base (2)`, `base (3)`... whichever no factor of the account carries yet. */
export function nomLibre(base: string, pris: readonly string[]): string {
  if (!pris.includes(base)) return base;
  for (let i = 2; ; i++) {
    const nom = base + ' (' + i + ')';
    if (!pris.includes(nom)) return nom;
  }
}

export interface DonneesInscription {
  id: string;
  qr: string;
  secret: string;
}

/**
 * Start enrolling a phone. An abandoned enrolment leaves an unverified factor behind, and
 * before 0740 the next attempt failed on GoTrue's name check; those are removed first
 * (GoTrue allows it at aal1). With a verified factor, GoTrue refuses a new enrolment
 * below aal2 (checked on v2.164), so a stolen password alone cannot add a phone.
 */
export async function demarrerInscription(auth: Auth = supabase.auth): Promise<DonneesInscription> {
  const { data: liste, error: eListe } = await auth.mfa.listFactors();
  if (eListe) throw new Error(messageMfa(eListe));
  const pris: string[] = [];
  for (const f of liste?.all ?? []) {
    if (f.factor_type === 'totp' && f.status !== 'verified') {
      await auth.mfa.unenroll({ factorId: f.id });
    } else {
      pris.push(f.friendly_name ?? '');
    }
  }
  const { data, error } = await auth.mfa.enroll({
    factorType: 'totp',
    friendlyName: nomLibre(nomDeFacteur(new Date()), pris),
    issuer: 'LUMECAV CRM',
  });
  if (error) throw new Error(messageMfa(error));
  return { id: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

/**
 * Perform a TOTP challenge then verify with the given 6-digit code. On success the
 * supabase-js client updates its own session to aal2, and all TanStack Query caches are
 * invalidated so screens that depend on the session level re-render.
 */
export async function executerStepUp(facteurId: string, code: string, auth: Auth = supabase.auth): Promise<void> {
  const { data: defi, error: eChal } = await auth.mfa.challenge({ factorId: facteurId });
  if (eChal) throw new Error(messageMfa(eChal));
  const { error: eVer } = await auth.mfa.verify({
    factorId: facteurId,
    challengeId: defi.id,
    code,
  });
  if (eVer) throw new Error(messageMfa(eVer));
  void queryClient.invalidateQueries();
}

/**
 * Confirm a new phone with its first code. With `ancienId` ("Changer de téléphone") the
 * old factor is removed once the new one is verified, the session being aal2 by then;
 * `ancienRetire` is false when GoTrue refused, and the new phone works regardless. The
 * Journal row is the caller's (noterMfa), so tests can drive this with their own client.
 */
export async function terminerInscription(
  facteurId: string,
  code: string,
  ancienId: string | null = null,
  auth: Auth = supabase.auth,
): Promise<{ ancienRetire: boolean }> {
  await executerStepUp(facteurId, code, auth);
  if (!ancienId) return { ancienRetire: false };
  const { error } = await auth.mfa.unenroll({ factorId: ancienId });
  return { ancienRetire: !error };
}
