// supabase/functions/comptes/logique.ts
//
// Everything the comptes edge function decides, with no Deno global and no import, so
// vitest runs the very same code (tests/comptes.test.ts) that Deno serves. index.ts only
// wires real clients into `Dependances`.
//
// Two Admin actions on another person's account (docs/gaps.md P1-5):
//   reinitialiser_mdp  GoTrue gets a fresh provisional password, returned once to the caller
//   retirer_2fa        every TOTP factor of the account is deleted (lost phone)
//
// Authorisation is asked of the database with the caller's own JWT: s_compte_cible checks
// S modifier, then aal2, then that the target exists and is not the caller (migration
// 0740). No role name here. Only after it answers does the service role touch GoTrue, and
// only then is s_compte_journal asked, again with the caller's JWT, to write the Journal.
//
// The provisional password never reaches a log, the Journal or the database: it goes back
// in the one response, sent with Cache-Control: no-store.

export const ACTIONS = ['reinitialiser_mdp', 'retirer_2fa'] as const;
export type ActionCompte = (typeof ACTIONS)[number];

export interface ErreurRpc {
  message: string;
  code?: string;
}

export interface Dependances {
  /** The caller's user id, read through their own JWT; null when there is no valid session. */
  appelant(): Promise<string | null>;
  /** An RPC run with the caller's JWT. */
  rpc(fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: ErreurRpc | null }>;
  /** GoTrue admin calls with the service role key; null when the key is not configured. */
  admin: null | {
    changerMotDePasse(id: string, motDePasse: string): Promise<{ error: { status?: number } | null }>;
    listerFacteurs(id: string): Promise<{ data: { id: string }[] | null; error: { status?: number } | null }>;
    supprimerFacteur(id: string, facteurId: string): Promise<{ error: { status?: number } | null }>;
  };
  /** n cryptographically random bytes. */
  aleatoire(n: number): Uint8Array;
  /** Server log. Receives statuses only, never a password. */
  journaliser(message: string): void;
}

export interface Resultat {
  statut: number;
  corps: Record<string, unknown>;
}

/* ---------- provisional passwords ---------- */

// No 0/O, 1/l/I: the password is read off a screen and typed on another device.
const MINUSCULES = 'abcdefghijkmnpqrstuvwxyz';
const MAJUSCULES = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const CHIFFRES = '23456789';
export const ALPHABET_MDP = MINUSCULES + MAJUSCULES + CHIFFRES;

/** 16 characters over 56 symbols: about 93 bits. */
export const LONGUEUR_MDP = 16;

/** True when the password meets both GoTrue rules: 12 characters on the VPS, and lower,
 *  upper and digit locally (supabase/config.toml password_requirements). */
export function motDePasseConforme(mdp: string): boolean {
  return mdp.length >= 12 && /[a-z]/.test(mdp) && /[A-Z]/.test(mdp) && /[0-9]/.test(mdp);
}

/**
 * A provisional password. Rejection sampling keeps every symbol equally likely (a byte
 * at or above the largest multiple of the alphabet size is thrown away), and a draw
 * missing one of the three character classes is drawn again.
 */
export function genererMotDePasse(aleatoire: (n: number) => Uint8Array, longueur = LONGUEUR_MDP): string {
  const n = ALPHABET_MDP.length;
  const plafond = 256 - (256 % n);
  for (let essai = 0; essai < 100; essai++) {
    let mdp = '';
    while (mdp.length < longueur) {
      for (const octet of aleatoire(longueur * 2)) {
        if (octet >= plafond) continue;
        mdp += ALPHABET_MDP[octet % n];
        if (mdp.length === longueur) break;
      }
    }
    if (motDePasseConforme(mdp)) return mdp;
  }
  throw new Error('Générateur aléatoire défaillant');
}

/* ---------- CORS and headers ---------- */

/** Same rule as parcours and lire-document: ALLOWED_ORIGINS, else SITE_URL plus the two
 *  local dev addresses. */
export function originesAutorisees(env: (cle: string) => string | undefined): string[] {
  const liste = env('ALLOWED_ORIGINS');
  if (liste) return liste.split(',').map((s) => s.trim()).filter(Boolean);
  const site = env('SITE_URL') ?? '';
  const locaux = ['http://localhost:5173', 'http://127.0.0.1:5173'];
  return site ? [site, ...locaux] : locaux;
}

/** Every answer of this function: JSON, never cached, CORS echoed only for an allowed origin. */
export function entetes(origine: string | null, autorisees: string[]): Record<string, string> {
  const h: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  };
  if (origine !== null && autorisees.includes(origine)) {
    h['Access-Control-Allow-Origin'] = origine;
    h['Vary'] = 'Origin';
  }
  return h;
}

/* ---------- the request ---------- */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** HTTP status for a refusal from the database, by SQLSTATE (migration 0740). */
export function statutRefus(e: ErreurRpc): number {
  if (e.code === '42501') return 403;
  if (e.code === 'P0002') return 404;
  if (e.code === '22023') return 400;
  return 500;
}

/** POST { action, id } from an authenticated caller. */
export async function traiter(corps: unknown, dep: Dependances): Promise<Resultat> {
  const appelant = await dep.appelant();
  if (!appelant) return { statut: 401, corps: { message: 'Connexion requise' } };

  const demande = corps !== null && typeof corps === 'object' ? (corps as Record<string, unknown>) : {};
  const action = demande.action;
  const id = demande.id;
  if (typeof action !== 'string' || !(ACTIONS as readonly string[]).includes(action)) {
    return { statut: 400, corps: { message: 'Action inconnue' } };
  }
  if (typeof id !== 'string' || !UUID.test(id)) {
    return { statut: 400, corps: { message: 'Compte invalide' } };
  }

  // Authorisation: S modifier, aal2, an existing account that is not the caller's.
  const cible = await dep.rpc('s_compte_cible', { p_id: id, p_action: action });
  if (cible.error) {
    return { statut: statutRefus(cible.error), corps: { message: cible.error.message } };
  }
  const role = typeof cible.data === 'string' ? cible.data : '';

  if (!dep.admin) {
    return { statut: 503, corps: { message: 'Gestion des comptes non configurée' } };
  }

  if (action === 'reinitialiser_mdp') {
    const motDePasse = genererMotDePasse(dep.aleatoire);
    const r = await dep.admin.changerMotDePasse(id, motDePasse);
    if (r.error) {
      dep.journaliser('comptes: mot de passe refusé par GoTrue, HTTP ' + (r.error.status ?? '?'));
      return { statut: 502, corps: { message: 'Le service d\'authentification a refusé le changement' } };
    }
    // The password is changed: whatever happens next, it must reach the caller, or the
    // account is left with a password nobody knows.
    const j = await dep.rpc('s_compte_journal', { p_id: id, p_action: action });
    if (j.error) dep.journaliser('comptes: Journal non écrit après une réinitialisation');
    return { statut: 200, corps: { role, mot_de_passe: motDePasse, journal: !j.error } };
  }

  const liste = await dep.admin.listerFacteurs(id);
  if (liste.error) {
    dep.journaliser('comptes: facteurs illisibles, HTTP ' + (liste.error.status ?? '?'));
    return { statut: 502, corps: { message: 'Le service d\'authentification ne répond pas' } };
  }
  const facteurs = liste.data ?? [];
  if (facteurs.length === 0) {
    return { statut: 409, corps: { message: 'Aucune double authentification à retirer' } };
  }
  let retires = 0;
  for (const f of facteurs) {
    const d = await dep.admin.supprimerFacteur(id, f.id);
    if (d.error) {
      dep.journaliser('comptes: facteur non supprimé, HTTP ' + (d.error.status ?? '?'));
      break;
    }
    retires++;
  }
  if (retires === 0) {
    return { statut: 502, corps: { message: 'Le service d\'authentification a refusé le retrait' } };
  }
  // Something was removed, so the Journal says it; a partial removal is journaled as such,
  // never as the whole 2FA gone (0740 s_compte_journal, 'retirer_2fa_partiel').
  const restants = facteurs.length - retires;
  const j = await dep.rpc('s_compte_journal', {
    p_id: id,
    p_action: restants > 0 ? 'retirer_2fa_partiel' : action,
  });
  if (j.error) dep.journaliser('comptes: Journal non écrit après un retrait de 2FA');
  return {
    statut: 200,
    corps: { role, retires, restants, journal: !j.error },
  };
}
