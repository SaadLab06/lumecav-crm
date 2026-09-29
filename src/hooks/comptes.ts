import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { Role } from '@/domain/constants';
import { declencherStepUp, executerStepUp } from './mfa';
import { CLE_JOURNAL, CLE_RETOUR } from './transverse';

/**
 * Passwords and accounts (wave 14, docs/gaps.md P1-5 and P1-6).
 *
 * Two halves. The person's own password: checked, then changed through GoTrue by the
 * person themselves, then noted with mot_de_passe_change() (0740). Admin actions on
 * another person's account: the Comptes block of the Accès screen, through the comptes
 * edge function for what needs GoTrue's service role (a reset, removing a lost phone) and
 * straight RPCs for the rest. Every Admin half is gated server side on S modifier and
 * aal2; nothing here decides who may act.
 *
 * The RPCs are newer than src/lib/types.generated.ts, hence the one narrow cast in rpc(),
 * as in src/hooks/commandes.ts.
 */

type SupabaseRpc = (
  fn: string,
  args?: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const appel = supabase.rpc.bind(supabase) as unknown as SupabaseRpc;
  const { data, error } = await appel(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/* ---------------------------------------------------------------------------
 * Pure rules, tested in tests/comptes.test.ts
 * ------------------------------------------------------------------------- */

export const MDP_LONGUEUR_MIN = 12;

/**
 * Why a new password would be refused, or null. The stricter of the two GoTrue rules in
 * force (12 characters on the VPS; lower, upper and digit locally, supabase/config.toml),
 * so a password chosen here is accepted everywhere.
 */
export function problemeMotDePasse(nouveau: string, confirmation: string, actuel = ''): string | null {
  if (!nouveau) return 'Choisissez un nouveau mot de passe';
  if (nouveau.length < MDP_LONGUEUR_MIN) return 'Au moins ' + MDP_LONGUEUR_MIN + ' caractères';
  if (!/[a-z]/.test(nouveau) || !/[A-Z]/.test(nouveau) || !/[0-9]/.test(nouveau)) {
    return 'Au moins une minuscule, une majuscule et un chiffre';
  }
  if (actuel && nouveau === actuel) return 'Le nouveau mot de passe doit être différent de l\'actuel';
  if (nouveau !== confirmation) return 'Les deux saisies ne correspondent pas';
  return null;
}

/** GoTrue's password and sign-in errors, in French. */
export function messageErreurAuth(e: { code?: string; message: string }): string {
  switch (e.code) {
    case 'weak_password':
      return 'Mot de passe trop faible : au moins ' + MDP_LONGUEUR_MIN + ' caractères, avec une minuscule, une majuscule et un chiffre';
    case 'same_password':
      return 'Le nouveau mot de passe doit être différent de l\'actuel';
    case 'insufficient_aal':
      return 'Entrez aussi le code de votre application d\'authentification';
    case 'invalid_credentials':
      return 'Mot de passe actuel incorrect';
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return 'Trop de tentatives : réessayez dans quelques minutes';
    case 'session_not_found':
      return 'Session expirée : reconnectez-vous';
    default:
      return e.message;
  }
}

/** Carries GoTrue's error code to the form, which asks for the TOTP code on insufficient_aal. */
export class ErreurCompte extends Error {
  readonly code: string | undefined;
  constructor(message: string, code?: string) {
    super(message);
    this.name = 'ErreurCompte';
    this.code = code;
  }
}

/** '28/09/2026 10:50', local time; '' for none. */
export function dateHeure(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function pluriel(n: number, mot: string): string {
  return n + ' ' + mot + (n > 1 ? 's' : '');
}

/**
 * A 2FA removal GoTrue refused half-way (the comptes function answers 200 with
 * `restants` > 0): said as a failure, never as done, since the account is still asked for
 * a code it may not be able to produce.
 */
export function texteRetraitPartiel(qui: string, retires: number, restants: number): string {
  return (
    qui + ' : ' + pluriel(retires, 'téléphone') + ' ' + (retires > 1 ? 'retirés' : 'retiré') + ', ' +
    pluriel(restants, 'téléphone') + ' encore ' + (restants > 1 ? 'actifs' : 'actif') +
    '. La double authentification n\'est pas retirée : réessayez.'
  );
}

/* ---------------------------------------------------------------------------
 * One's own password
 * ------------------------------------------------------------------------- */

const URL_API: string = import.meta.env.VITE_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const CLE_ANON: string = import.meta.env.VITE_SUPABASE_ANON_KEY ?? '';

/**
 * Is `motDePasse` the account's current one? Asked of GoTrue with a throwaway sign-in, on
 * plain HTTP so no second supabase-js client touches the app's stored session; that
 * throwaway session is then ended on its own (scope local), never the person's others.
 */
export async function verifierMotDePasse(
  email: string,
  motDePasse: string,
  api = URL_API,
  cle = CLE_ANON,
): Promise<boolean> {
  const r = await fetch(api + '/auth/v1/token?grant_type=password', {
    method: 'POST',
    headers: { apikey: cle, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: motDePasse }),
  });
  const corps = (await r.json().catch(() => ({}))) as {
    access_token?: string;
    error_code?: string;
    msg?: string;
    error_description?: string;
  };
  if (r.ok && corps.access_token) {
    await fetch(api + '/auth/v1/logout?scope=local', {
      method: 'POST',
      headers: { apikey: cle, Authorization: 'Bearer ' + corps.access_token },
    }).catch(() => undefined);
    return true;
  }
  if (corps.error_code === 'invalid_credentials' || corps.error_description === 'Invalid login credentials') {
    return false;
  }
  throw new ErreurCompte(
    messageErreurAuth({ code: corps.error_code, message: corps.msg ?? 'Vérification impossible (HTTP ' + r.status + ')' }),
    corps.error_code,
  );
}

export interface ChangementMotDePasse {
  email: string;
  actuel: string;
  nouveau: string;
  /** With a 2FA factor and an aal1 session GoTrue wants the code first. */
  code?: { facteurId: string; valeur: string } | null;
}

/**
 * After GoTrue accepted a new password: what mot_de_passe_change() said.
 * enregistre  the Journal row is written and any "à changer" request cleared
 * a-refaire   an Admin asked for a new password after this one was set (0740 refuses with
 *             'Mot de passe inchangé'): the request stands, another change is needed
 * en-attente  the call failed (network, PostgREST): the password is changed, the record is
 *             not yet, and calling again is enough since the stored hash did change
 */
export type Enregistrement = 'enregistre' | 'a-refaire' | 'en-attente';

/** Messages for the two outcomes the person must act on. */
export const MESSAGE_ENREGISTREMENT: Record<Exclude<Enregistrement, 'enregistre'>, string> = {
  'a-refaire':
    'Mot de passe changé, mais l\'Admin vient d\'en demander un nouveau : entrez celui que vous venez de choisir comme mot de passe actuel, puis un autre.',
  'en-attente':
    'Mot de passe changé, mais pas encore enregistré : cliquez sur Réessayer, ou reconnectez-vous avec le nouveau mot de passe.',
};

/**
 * mot_de_passe_change(), tried twice before giving up (a transient failure would
 * otherwise leave an imposed panel asking for a change that already happened).
 * `appeler` defaults to the RPC; tests pass a fake.
 */
export async function noterMotDePasseChange(
  appeler: () => Promise<unknown> = () => rpc<null>('mot_de_passe_change'),
): Promise<Enregistrement> {
  for (let essai = 0; essai < 2; essai++) {
    try {
      await appeler();
      return 'enregistre';
    } catch (e) {
      // A refusal on the merits does not change on a second call.
      if (e instanceof Error && e.message.includes('Mot de passe inchangé')) return 'a-refaire';
    }
  }
  return 'en-attente';
}

/**
 * Change one's own password. GoTrue ends the person's other sessions and keeps this one
 * (checked on v2.164). The answer says whether the change is also recorded (Journal,
 * "à changer" request cleared), see Enregistrement.
 */
export async function changerMonMotDePasse(c: ChangementMotDePasse): Promise<Enregistrement> {
  const probleme = problemeMotDePasse(c.nouveau, c.nouveau, c.actuel);
  if (probleme) throw new ErreurCompte(probleme);
  if (!(await verifierMotDePasse(c.email, c.actuel))) {
    throw new ErreurCompte(messageErreurAuth({ code: 'invalid_credentials', message: '' }), 'invalid_credentials');
  }
  if (c.code) await executerStepUp(c.code.facteurId, c.code.valeur);
  const { error } = await supabase.auth.updateUser({ password: c.nouveau });
  if (error) throw new ErreurCompte(messageErreurAuth(error), error.code);
  return noterMotDePasseChange();
}

/* ---------------------------------------------------------------------------
 * Admin: the Comptes block of the Accès screen
 * ------------------------------------------------------------------------- */

export interface Compte {
  id: string;
  role: Role;
  nom: string | null;
  email: string;
  derniere_connexion: string | null;
  facteurs: number;
  dernier_facteur: string | null;
  obligatoire: boolean;
  mdp_a_changer: boolean;
}

export const CLE_COMPTES = ['comptes'] as const;

/** Refused below aal2: the screen offers the code rather than opening it on its own. */
export function useComptes(actif: boolean) {
  return useQuery({
    queryKey: CLE_COMPTES,
    queryFn: () => rpc<Compte[]>('comptes_etat'),
    enabled: actif,
    retry: false,
  });
}

export type ActionCompte = 'reinitialiser_mdp' | 'retirer_2fa' | 'exiger_mdp';

export interface ResultatCompte {
  role?: string;
  mot_de_passe?: string;
  retires?: number;
  restants?: number;
  journal?: boolean;
}

/** The edge function's answer, or the error it carries, in the ai.ts style. */
async function appelerFonction(action: 'reinitialiser_mdp' | 'retirer_2fa', id: string): Promise<ResultatCompte> {
  const { data, error } = await supabase.functions.invoke('comptes', { body: { action, id } });
  if (!error) return (data ?? {}) as ResultatCompte;
  const contexte = (error as { context?: unknown }).context;
  const http = contexte instanceof Response ? contexte : null;
  const corps = http ? ((await http.clone().json().catch(() => null)) as { message?: unknown } | null) : null;
  const message = typeof corps?.message === 'string' ? corps.message : null;
  throw new Error(message ?? (http ? 'Refusé (HTTP ' + http.status + ')' : 'Service des comptes injoignable'));
}

export function useActionCompte() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { action: ActionCompte; id: string }): Promise<ResultatCompte> => {
      try {
        if (a.action === 'exiger_mdp') {
          await rpc<null>('s_compte_exiger_mdp', { p_id: a.id });
          return { journal: true };
        }
        return await appelerFonction(a.action, a.id);
      } catch (e) {
        if (e instanceof Error && e.message.includes('MFA requise')) declencherStepUp();
        throw e;
      }
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: CLE_COMPTES });
      void qc.invalidateQueries({ queryKey: CLE_RETOUR });
      void qc.invalidateQueries({ queryKey: CLE_JOURNAL });
    },
  });
}
