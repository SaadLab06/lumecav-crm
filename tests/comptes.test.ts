/**
 * tests/comptes.test.ts
 *
 * Wave 14, lane comptes (docs/gaps.md P1-5 and P1-6): passwords, mandatory 2FA, and the
 * Admin actions on another person's account.
 *
 * Three layers:
 *  1. Pure rules, always run: the provisional password generator and the whole decision
 *     logic of the comptes edge function (supabase/functions/comptes/logique.ts, the very
 *     file Deno serves) against fake clients, the password rule, the overlay state machine.
 *  2. The local stack (GoTrue + PostgREST): the 0740 RPCs through real sessions, a real TOTP
 *     factor enrolled on Admin with the app's own enrolment code, and the GoTrue behaviours
 *     the design relies on (checked on v2.164, and re-checked here on every run).
 *  3. The comptes edge function on the local edge runtime. Skipped, and reported as such,
 *     only when no runtime serves it at all: the CLI's runtime serves only the functions that
 *     existed when `supabase start` created it, so after adding a function restart the stack
 *     (then `npm run edge:sync`), or serve it from a second runtime and set
 *     LUMECAV_FUNCTIONS (docs/wave14/comptes.md has the one-line docker run). A function
 *     that answers anything but its own 401 fails the file, and with LUMECAV_FUNCTIONS set
 *     so does a runtime that does not answer.
 *
 * Side effects on the shared local database, all undone in afterAll: a TOTP factor on Admin
 * (deleted through the GoTrue admin API; the factors Admin and Jay held before the run are
 * put back as they were), and in layer 3 Jay's password (put back to the seed's `lumecav`,
 * as is Admin's should a regression have let the function reset it), a factor on Jay, and
 * the Journal and action_log rows the resets and mfa_journal wrote (deleted through the db
 * container, as tests/ref-a-proposer.test.ts does). GoTrue ends Admin's other sessions when
 * the factor is verified and Jay's when his password is reset: a browser signed in as Admin
 * is signed out, and a token another file holds keeps working on PostgREST, not on
 * /auth/v1/user.
 */

import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import {
  ALPHABET_MDP,
  LONGUEUR_MDP,
  entetes,
  genererMotDePasse,
  motDePasseConforme,
  originesAutorisees,
  statutRefus,
  traiter,
} from '../supabase/functions/comptes/logique';
import type { Dependances } from '../supabase/functions/comptes/logique';
import {
  dateHeure,
  messageErreurAuth,
  noterMotDePasseChange,
  problemeMotDePasse,
  texteRetraitPartiel,
  verifierMotDePasse,
} from '@/hooks/comptes';
import {
  declencherStepUp,
  demarrerInscription,
  fermerMfa,
  figerArrierePlan,
  imposerMfa,
  leverObligation,
  messageMfa,
  modeMfa,
  nomDeFacteur,
  nomLibre,
  noterMfa,
  obligationCompte,
  ouvrirGestionMfa,
  ouvrirMotDePasse,
  reinitialiserMfa,
  terminerInscription,
  verifierObligations,
} from '@/hooks/mfa';
import type { ElementFigeable } from '@/hooks/mfa';

/* ===========================================================================
 * 1. Pure rules
 * ========================================================================= */

/** Bytes served from a queue, one aleatoire(n) call at a time. */
function aleatoireDe(...tirages: number[][]): (n: number) => Uint8Array {
  const file = [...tirages];
  return (n: number) => {
    const t = file.shift() ?? [];
    const octets = new Uint8Array(n);
    octets.set(t.slice(0, n));
    return octets;
  };
}

const vraiAleatoire = (n: number) => crypto.getRandomValues(new Uint8Array(n));

describe('mot de passe provisoire', () => {
  it('a 16 caractères de l alphabet sans ambiguïté, les trois classes, et ne se répète pas', () => {
    const vus = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const mdp = genererMotDePasse(vraiAleatoire);
      expect(mdp).toHaveLength(LONGUEUR_MDP);
      expect(motDePasseConforme(mdp)).toBe(true);
      for (const c of mdp) expect(ALPHABET_MDP).toContain(c);
      expect(mdp).not.toMatch(/[0O1lI]/);
      vus.add(mdp);
    }
    expect(vus.size).toBe(300);
  });

  it('écarte les octets au-dessus du dernier multiple de l alphabet (pas de biais)', () => {
    const n = ALPHABET_MDP.length; // 56, plafond 224
    // 224..255 are thrown away; 0 -> 'a', 24 -> 'A', 48 -> '2'.
    const octets = [224, 255, 230, 0, 24, 48, ...Array.from({ length: 13 }, (_, i) => i + 1)];
    const mdp = genererMotDePasse(aleatoireDe(octets));
    expect(mdp.slice(0, 3)).toBe('aA2');
    expect(mdp).toHaveLength(16);
    expect(n).toBe(56);
  });

  it('tire à nouveau quand une classe manque, et abandonne sur un aléa cassé', () => {
    const toutMinuscule = Array.from({ length: 32 }, () => 0);
    const bon = [0, 24, 48, ...Array.from({ length: 29 }, (_, i) => i)];
    expect(genererMotDePasse(aleatoireDe(toutMinuscule, bon)).slice(0, 3)).toBe('aA2');
    expect(() => genererMotDePasse(() => new Uint8Array(32))).toThrow('Générateur aléatoire défaillant');
  });

  it('motDePasseConforme suit la plus stricte des deux règles GoTrue', () => {
    expect(motDePasseConforme('Abcdefghijk2')).toBe(true);
    expect(motDePasseConforme('Abcdefghij2')).toBe(false); // 11
    expect(motDePasseConforme('abcdefghijk2')).toBe(false); // no upper
    expect(motDePasseConforme('ABCDEFGHIJK2')).toBe(false); // no lower
    expect(motDePasseConforme('Abcdefghijkl')).toBe(false); // no digit
  });
});

describe('fonction comptes : en-têtes', () => {
  it('ne met jamais la réponse en cache, et n écho l origine que si elle est autorisée', () => {
    const autorisees = ['https://crm.example'];
    expect(entetes(null, autorisees)['Cache-Control']).toBe('no-store');
    expect(entetes('https://crm.example', autorisees)['Access-Control-Allow-Origin']).toBe('https://crm.example');
    expect(entetes('https://pirate.example', autorisees)['Access-Control-Allow-Origin']).toBeUndefined();
    expect(entetes('https://pirate.example', autorisees)['Cache-Control']).toBe('no-store');
  });

  it('ALLOWED_ORIGINS, sinon SITE_URL et les deux adresses locales', () => {
    expect(originesAutorisees((k) => ({ ALLOWED_ORIGINS: 'https://a, https://b' })[k])).toEqual(['https://a', 'https://b']);
    expect(originesAutorisees((k) => ({ SITE_URL: 'https://site' })[k])).toEqual([
      'https://site',
      'http://localhost:5173',
      'http://127.0.0.1:5173',
    ]);
  });

  it('traduit les refus de la base en statuts HTTP', () => {
    expect(statutRefus({ message: 'MFA requise', code: '42501' })).toBe(403);
    expect(statutRefus({ message: 'Compte introuvable', code: 'P0002' })).toBe(404);
    expect(statutRefus({ message: 'Action inconnue', code: '22023' })).toBe(400);
    expect(statutRefus({ message: 'boom' })).toBe(500);
  });
});

const ID_JAY = '55555555-5555-4555-8555-555555555555';

interface Faux {
  dep: Dependances;
  appels: string[];
  journal: string[];
  mdpDonne: string | null;
}

/** Fake clients: every call is recorded in order; each answer can be overridden. */
function faux(o: {
  appelant?: string | null;
  cible?: { data: unknown; error: { message: string; code?: string } | null };
  journalRpc?: { message: string } | null;
  admin?: boolean;
  changement?: { status?: number } | null;
  facteurs?: { id: string }[] | null;
  suppressionRefusee?: string[];
} = {}): Faux {
  const f: Faux = { appels: [], journal: [], mdpDonne: null, dep: undefined as unknown as Dependances };
  f.dep = {
    appelant: async () => (o.appelant === undefined ? 'appelant-admin' : o.appelant),
    rpc: async (fn, args) => {
      f.appels.push('rpc:' + fn + ':' + String(args.p_action));
      if (fn === 's_compte_cible') return o.cible ?? { data: 'Jay', error: null };
      return { data: null, error: o.journalRpc ?? null };
    },
    admin:
      o.admin === false
        ? null
        : {
            changerMotDePasse: async (id, mdp) => {
              f.appels.push('admin:mdp:' + id);
              f.mdpDonne = mdp;
              return { error: o.changement ?? null };
            },
            listerFacteurs: async (id) => {
              f.appels.push('admin:lister:' + id);
              return o.facteurs === null
                ? { data: null, error: { status: 500 } }
                : { data: o.facteurs ?? [{ id: 'f1' }, { id: 'f2' }], error: null };
            },
            supprimerFacteur: async (_id, facteurId) => {
              f.appels.push('admin:supprimer:' + facteurId);
              return { error: (o.suppressionRefusee ?? []).includes(facteurId) ? { status: 500 } : null };
            },
          },
    aleatoire: vraiAleatoire,
    journaliser: (m) => {
      f.journal.push(m);
    },
  };
  return f;
}

describe('fonction comptes : décisions', () => {
  it('401 sans session, sans rien demander à la base', async () => {
    const f = faux({ appelant: null });
    expect(await traiter({ action: 'reinitialiser_mdp', id: ID_JAY }, f.dep)).toEqual({
      statut: 401,
      corps: { message: 'Connexion requise' },
    });
    expect(f.appels).toEqual([]);
  });

  it('400 sur une demande mal formée, sans rien demander à la base', async () => {
    for (const corps of [null, 'texte', {}, { action: 'supprimer', id: ID_JAY }, { action: 'retirer_2fa', id: 'jay' },
      { action: 'retirer_2fa', id: ID_JAY + ' or 1=1' }]) {
      const f = faux();
      expect((await traiter(corps, f.dep)).statut).toBe(400);
      expect(f.appels).toEqual([]);
    }
  });

  it('403 MFA requise : GoTrue n est jamais touché', async () => {
    const f = faux({ cible: { data: null, error: { message: 'MFA requise', code: '42501' } } });
    const r = await traiter({ action: 'reinitialiser_mdp', id: ID_JAY }, f.dep);
    expect(r).toEqual({ statut: 403, corps: { message: 'MFA requise' } });
    expect(f.appels).toEqual(['rpc:s_compte_cible:reinitialiser_mdp']);
  });

  it('404 compte inconnu, 403 propre compte : GoTrue n est jamais touché', async () => {
    const inconnu = faux({ cible: { data: null, error: { message: 'Compte introuvable', code: 'P0002' } } });
    expect((await traiter({ action: 'retirer_2fa', id: ID_JAY }, inconnu.dep)).statut).toBe(404);
    const soi = faux({ cible: { data: null, error: { message: 'Pas sur votre propre compte', code: '42501' } } });
    expect((await traiter({ action: 'retirer_2fa', id: ID_JAY }, soi.dep)).statut).toBe(403);
    expect([...inconnu.appels, ...soi.appels].filter((a) => a.startsWith('admin:'))).toEqual([]);
  });

  it('503 quand la clé de service manque, après l autorisation seulement', async () => {
    const f = faux({ admin: false });
    expect(await traiter({ action: 'reinitialiser_mdp', id: ID_JAY }, f.dep)).toEqual({
      statut: 503,
      corps: { message: 'Gestion des comptes non configurée' },
    });
  });

  it('réinitialisation : autorisation, puis GoTrue, puis Journal, et le mot de passe une seule fois', async () => {
    const f = faux();
    const r = await traiter({ action: 'reinitialiser_mdp', id: ID_JAY }, f.dep);
    expect(r.statut).toBe(200);
    expect(r.corps.role).toBe('Jay');
    expect(r.corps.journal).toBe(true);
    expect(r.corps.mot_de_passe).toBe(f.mdpDonne);
    expect(motDePasseConforme(String(r.corps.mot_de_passe))).toBe(true);
    expect(f.appels).toEqual([
      'rpc:s_compte_cible:reinitialiser_mdp',
      'admin:mdp:' + ID_JAY,
      'rpc:s_compte_journal:reinitialiser_mdp',
    ]);
    expect(f.journal).toEqual([]);
  });

  it('réinitialisation : un Journal en échec rend quand même le mot de passe, jamais dans les logs', async () => {
    const f = faux({ journalRpc: { message: 'boom' } });
    const r = await traiter({ action: 'reinitialiser_mdp', id: ID_JAY }, f.dep);
    expect(r.statut).toBe(200);
    expect(r.corps.journal).toBe(false);
    expect(typeof r.corps.mot_de_passe).toBe('string');
    expect(f.journal.length).toBe(1);
    expect(f.journal.join(' ')).not.toContain(String(r.corps.mot_de_passe));
  });

  it('réinitialisation refusée par GoTrue : 502, rien au Journal', async () => {
    const f = faux({ changement: { status: 422 } });
    const r = await traiter({ action: 'reinitialiser_mdp', id: ID_JAY }, f.dep);
    expect(r.statut).toBe(502);
    expect(r.corps.mot_de_passe).toBeUndefined();
    expect(f.appels.some((a) => a.startsWith('rpc:s_compte_journal'))).toBe(false);
    expect(f.journal).toEqual(['comptes: mot de passe refusé par GoTrue, HTTP 422']);
    expect(f.journal.join(' ')).not.toContain(String(f.mdpDonne));
  });

  it('retrait de 2FA : tous les facteurs, puis Journal', async () => {
    const f = faux();
    const r = await traiter({ action: 'retirer_2fa', id: ID_JAY }, f.dep);
    expect(r).toEqual({ statut: 200, corps: { role: 'Jay', retires: 2, restants: 0, journal: true } });
    expect(f.appels).toEqual([
      'rpc:s_compte_cible:retirer_2fa',
      'admin:lister:' + ID_JAY,
      'admin:supprimer:f1',
      'admin:supprimer:f2',
      'rpc:s_compte_journal:retirer_2fa',
    ]);
  });

  it('retrait de 2FA : 409 sans facteur, 502 si rien n est retiré, partiel dit ce qui reste', async () => {
    const aucun = faux({ facteurs: [] });
    expect((await traiter({ action: 'retirer_2fa', id: ID_JAY }, aucun.dep)).statut).toBe(409);
    const illisible = faux({ facteurs: null });
    expect((await traiter({ action: 'retirer_2fa', id: ID_JAY }, illisible.dep)).statut).toBe(502);
    const refuse = faux({ suppressionRefusee: ['f1'] });
    expect((await traiter({ action: 'retirer_2fa', id: ID_JAY }, refuse.dep)).statut).toBe(502);
    const partiel = faux({ suppressionRefusee: ['f2'] });
    expect((await traiter({ action: 'retirer_2fa', id: ID_JAY }, partiel.dep)).corps).toEqual({
      role: 'Jay',
      retires: 1,
      restants: 1,
      journal: true,
    });
    for (const f of [aucun, illisible, refuse]) {
      expect(f.appels.some((a) => a.startsWith('rpc:s_compte_journal'))).toBe(false);
    }
  });

  it('retrait partiel : le Journal dit partiel, jamais la 2FA retirée ; le client le dit comme un échec', async () => {
    const partiel = faux({ suppressionRefusee: ['f2'] });
    await traiter({ action: 'retirer_2fa', id: ID_JAY }, partiel.dep);
    expect(partiel.appels.filter((a) => a.startsWith('rpc:s_compte_journal'))).toEqual([
      'rpc:s_compte_journal:retirer_2fa_partiel',
    ]);
    const complet = faux();
    await traiter({ action: 'retirer_2fa', id: ID_JAY }, complet.dep);
    expect(complet.appels.filter((a) => a.startsWith('rpc:s_compte_journal'))).toEqual([
      'rpc:s_compte_journal:retirer_2fa',
    ]);
    expect(texteRetraitPartiel('Jay', 1, 1)).toBe(
      'Jay : 1 téléphone retiré, 1 téléphone encore actif. La double authentification n\'est pas retirée : réessayez.',
    );
    expect(texteRetraitPartiel('Lukasz', 2, 3)).toBe(
      'Lukasz : 2 téléphones retirés, 3 téléphones encore actifs. La double authentification n\'est pas retirée : réessayez.',
    );
  });
});

describe('règle du nouveau mot de passe', () => {
  it('refuse chaque défaut, dans l ordre, et accepte un bon mot de passe', () => {
    expect(problemeMotDePasse('', '')).toBe('Choisissez un nouveau mot de passe');
    expect(problemeMotDePasse('Court1a', 'Court1a')).toBe('Au moins 12 caractères');
    expect(problemeMotDePasse('toutenminuscule1', 'toutenminuscule1')).toBe('Au moins une minuscule, une majuscule et un chiffre');
    expect(problemeMotDePasse('SansChiffreIci', 'SansChiffreIci')).toBe('Au moins une minuscule, une majuscule et un chiffre');
    expect(problemeMotDePasse('Identique-2026', 'Identique-2026', 'Identique-2026')).toBe(
      'Le nouveau mot de passe doit être différent de l\'actuel',
    );
    expect(problemeMotDePasse('Nouveau-Mot-2026', 'Nouveau-Mot-2025')).toBe('Les deux saisies ne correspondent pas');
    expect(problemeMotDePasse('Nouveau-Mot-2026', 'Nouveau-Mot-2026', 'Ancien-Mot-2025')).toBeNull();
  });

  it('traduit les erreurs de GoTrue', () => {
    expect(messageErreurAuth({ code: 'weak_password', message: 'x' })).toContain('trop faible');
    expect(messageErreurAuth({ code: 'same_password', message: 'x' })).toContain('différent');
    expect(messageErreurAuth({ code: 'insufficient_aal', message: 'x' })).toContain('code');
    expect(messageErreurAuth({ code: 'invalid_credentials', message: 'x' })).toBe('Mot de passe actuel incorrect');
    expect(messageErreurAuth({ code: 'autre', message: 'Message brut' })).toBe('Message brut');
    expect(messageMfa({ code: 'insufficient_aal', message: 'x' })).toContain('code');
    expect(messageMfa({ code: 'mfa_verification_failed', message: 'x' })).toBe('Code incorrect ou expiré');
  });

  it('dates lisibles, heure locale', () => {
    expect(dateHeure(new Date(2026, 8, 28, 9, 5).toISOString())).toBe('28/09/2026 09:05');
    expect(dateHeure(null)).toBe('');
    expect(dateHeure('pas une date')).toBe('');
    expect(nomDeFacteur(new Date(2026, 8, 28, 9, 5, 7))).toBe('Téléphone du 28/09/2026 09:05:07');
  });

  it('un nom de téléphone jamais déjà pris (GoTrue refuse un doublon)', () => {
    expect(nomLibre('Téléphone', [])).toBe('Téléphone');
    expect(nomLibre('Téléphone', ['Téléphone'])).toBe('Téléphone (2)');
    expect(nomLibre('Téléphone', ['Téléphone', 'Téléphone (2)', ''])).toBe('Téléphone (3)');
  });
});

describe('ce que le compte doit faire avant d utiliser le CRM', () => {
  const base = { obligatoire: false, facteurVerifie: false, aal: 'aal1', mdpAChanger: false };

  it('obligatoire : d abord le téléphone, puis le code', () => {
    expect(obligationCompte({ ...base, obligatoire: true })).toBe('inscription-obligatoire');
    expect(obligationCompte({ ...base, obligatoire: true, aal: 'aal2' })).toBe('inscription-obligatoire');
    expect(obligationCompte({ ...base, obligatoire: true, facteurVerifie: true })).toBe('code-obligatoire');
    expect(obligationCompte({ ...base, obligatoire: true, facteurVerifie: true, aal: null })).toBe('code-obligatoire');
    expect(obligationCompte({ ...base, obligatoire: true, facteurVerifie: true, aal: 'aal2' })).toBeNull();
  });

  it('pas obligatoire : rien d imposé, avec ou sans téléphone', () => {
    expect(obligationCompte(base)).toBeNull();
    expect(obligationCompte({ ...base, facteurVerifie: true })).toBeNull();
    expect(obligationCompte({ ...base, facteurVerifie: true, aal: 'aal2' })).toBeNull();
  });

  it('un nouveau mot de passe vient après la 2FA, pour tout compte', () => {
    expect(obligationCompte({ ...base, mdpAChanger: true })).toBe('mot-de-passe-impose');
    expect(obligationCompte({ ...base, obligatoire: true, mdpAChanger: true })).toBe('inscription-obligatoire');
    expect(obligationCompte({ ...base, obligatoire: true, facteurVerifie: true, aal: 'aal2', mdpAChanger: true })).toBe(
      'mot-de-passe-impose',
    );
  });

  it('un panneau imposé ne se contourne pas, et se lève quand l obligation est remplie', () => {
    reinitialiserMfa();
    imposerMfa('code-obligatoire');
    declencherStepUp();
    expect(modeMfa()).toBe('code-obligatoire');
    ouvrirGestionMfa();
    ouvrirMotDePasse();
    fermerMfa();
    expect(modeMfa()).toBe('code-obligatoire');
    leverObligation();
    expect(modeMfa()).toBeNull();
    // Lifting closes only the imposed panel, never one the person opened.
    ouvrirGestionMfa();
    leverObligation();
    expect(modeMfa()).toBe('gestion');
    imposerMfa('mot-de-passe-impose');
    reinitialiserMfa();
    expect(modeMfa()).toBeNull();
    ouvrirMotDePasse();
    expect(modeMfa()).toBe('mot-de-passe');
    fermerMfa();
  });

  /** GoTrue as verifierObligations sees it: the session level and the verified factors. */
  function authDe(o: { aal: string; facteurs: number; panne?: 'niveau' | 'liste' }) {
    const totp = Array.from({ length: o.facteurs }, (_, i) => ({ id: 'f' + i, status: 'verified' }));
    return {
      mfa: {
        getAuthenticatorAssuranceLevel: async () =>
          o.panne === 'niveau'
            ? { data: null, error: { message: 'réseau' } }
            : { data: { currentLevel: o.aal, nextLevel: o.facteurs > 0 ? 'aal2' : 'aal1' }, error: null },
        listFactors: async () =>
          o.panne === 'liste' ? { data: null, error: { message: 'réseau' } } : { data: { totp, all: totp }, error: null },
      },
    } as unknown as Parameters<typeof verifierObligations>[0];
  }
  const oblige = async () => ({ obligatoire: true, mdpAChanger: false });

  it('verifierObligations : GoTrue muet, rien d imposé ; GoTrue clair, l obligation posée puis levée', async () => {
    reinitialiserMfa();
    // Without the factor list, an account that has a phone would be sent to enrol another.
    await verifierObligations(authDe({ aal: 'aal1', facteurs: 1, panne: 'liste' }), oblige);
    expect(modeMfa()).toBeNull();
    await verifierObligations(authDe({ aal: 'aal1', facteurs: 1, panne: 'niveau' }), oblige);
    expect(modeMfa()).toBeNull();
    // GoTrue answers: Admin with no phone yet must enrol, at aal1 (never locked out).
    await verifierObligations(authDe({ aal: 'aal1', facteurs: 0 }), oblige);
    expect(modeMfa()).toBe('inscription-obligatoire');
    await verifierObligations(authDe({ aal: 'aal1', facteurs: 1 }), oblige);
    expect(modeMfa()).toBe('code-obligatoire');
    await verifierObligations(authDe({ aal: 'aal2', facteurs: 1 }), oblige);
    expect(modeMfa()).toBeNull();
    reinitialiserMfa();
  });

  const panne = async (): Promise<never> => {
    throw new Error('réseau');
  };

  it('verifierObligations : état du compte illisible, rien d imposé, le code seulement proposé', async () => {
    reinitialiserMfa();
    expect(await verifierObligations(authDe({ aal: 'aal1', facteurs: 0 }), panne)).toBeNull();
    expect(modeMfa()).toBeNull();
    await verifierObligations(authDe({ aal: 'aal1', facteurs: 1 }), panne);
    expect(modeMfa()).toBe('step-up');
    fermerMfa();
    expect(modeMfa()).toBeNull();
  });

  it('verifierObligations : état du compte illisible, une obligation déjà posée reste posée', async () => {
    reinitialiserMfa();
    imposerMfa('code-obligatoire');
    await verifierObligations(authDe({ aal: 'aal1', facteurs: 1 }), panne);
    expect(modeMfa()).toBe('code-obligatoire');
    fermerMfa();
    expect(modeMfa()).toBe('code-obligatoire');
    // Even once the session is aal2: whether a new password is owed is not known either.
    imposerMfa('mot-de-passe-impose');
    await verifierObligations(authDe({ aal: 'aal2', facteurs: 1 }), panne);
    expect(modeMfa()).toBe('mot-de-passe-impose');
    // And once the state reads again, the check lifts it as usual.
    await verifierObligations(authDe({ aal: 'aal2', facteurs: 1 }), oblige);
    expect(modeMfa()).toBeNull();
    reinitialiserMfa();
  });
});

describe('panneau imposé : le CRM derrière hors d atteinte', () => {
  /** A DOM element as figerArrierePlan sees it, with its attributes in a Map. */
  function element(nom: string, precedent: ElementFigeable | null, deja = false) {
    const attributs = new Map<string, string>(deja ? [['inert', '']] : []);
    return {
      nom,
      previousElementSibling: precedent,
      hasAttribute: (a: string) => attributs.has(a),
      setAttribute: (a: string, v: string) => void attributs.set(a, v),
      removeAttribute: (a: string) => void attributs.delete(a),
    };
  }

  it('fige ce qui est rendu avant le panneau, pas ce qui vient après, et défait seulement ce qu il a figé', () => {
    const top = element('#top', null);
    const alertes = element('alertes', top, true); // already inert for another reason
    const layout = element('#layout', alertes);
    const overlay = element('overlay', layout);
    const toast = element('#toast', overlay);
    const defaire = figerArrierePlan(overlay);
    expect([top, alertes, layout].map((e) => e.hasAttribute('inert'))).toEqual([true, true, true]);
    expect(overlay.hasAttribute('inert')).toBe(false);
    expect(toast.hasAttribute('inert')).toBe(false);
    defaire();
    expect([top, alertes, layout].map((e) => e.hasAttribute('inert'))).toEqual([false, true, false]);
  });
});

describe('enregistrement d un changement fait', () => {
  it('mot_de_passe_change : réessayé une fois, un refus sur le fond jamais', async () => {
    let n = 0;
    const echecs = (k: number, message = 'réseau') => async () => {
      n++;
      if (n <= k) throw new Error(message);
      return null;
    };
    n = 0;
    expect(await noterMotDePasseChange(echecs(0))).toBe('enregistre');
    expect(n).toBe(1);
    n = 0;
    expect(await noterMotDePasseChange(echecs(1))).toBe('enregistre');
    expect(n).toBe(2);
    n = 0;
    expect(await noterMotDePasseChange(echecs(5))).toBe('en-attente');
    expect(n).toBe(2);
    n = 0;
    expect(await noterMotDePasseChange(echecs(5, 'Mot de passe inchangé'))).toBe('a-refaire');
    expect(n).toBe(1);
  });

  it('noterMfa : le changement est fait de toute façon, un échec est dit, jamais levé', async () => {
    const appels: string[] = [];
    expect(await noterMfa('inscription', async (q) => (appels.push(q), { error: null }))).toBe(true);
    expect(await noterMfa('retrait', async () => ({ error: { message: 'refusé' } }))).toBe(false);
    expect(
      await noterMfa('changement', async () => {
        throw new Error('réseau');
      }),
    ).toBe(false);
    expect(appels).toEqual(['inscription']);
  });
});

/* ===========================================================================
 * 2. The local stack
 * ========================================================================= */

const ENV = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const API = ENV.LUMECAV_API ?? 'http://127.0.0.1:54321';
/** The functions base. The CLI's runtime only serves functions that existed when it was
 *  created, so a new one can be served by a second runtime: LUMECAV_FUNCTIONS points there. */
const FONCTIONS = ENV.LUMECAV_FUNCTIONS ?? API + '/functions/v1';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';
const MOT_DE_PASSE_SEED = 'lumecav';
const COMPTE = {
  Lukasz: { email: 'lukasz@lumecav.local', uid: '11111111-1111-4111-8111-111111111111' },
  Karol: { email: 'karol@lumecav.local', uid: '22222222-2222-4222-8222-222222222222' },
  Jay: { email: 'jay@lumecav.local', uid: ID_JAY },
  Admin: { email: 'admin@lumecav.local', uid: '66666666-6666-4666-8666-666666666666' },
} as const;
type Qui = keyof typeof COMPTE;

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits), what an authenticator app computes. */
async function codeTotp(secret: string, t = Date.now()): Promise<string> {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secret.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  const cle = new Uint8Array(Math.floor(bits.length / 8));
  for (let i = 0; i < cle.length; i++) cle[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  const compteur = new ArrayBuffer(8);
  new DataView(compteur).setUint32(4, Math.floor(t / 30_000));
  const k = await crypto.subtle.importKey('raw', cle, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', k, compteur));
  const o = h[19]! & 15;
  const n = ((h[o]! & 127) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, '0');
}

function aalDe(jeton: string): string {
  const b64 = jeton.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/');
  return (JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))) as { aal?: string }).aal ?? '';
}

async function gotrue(chemin: string, init: { method?: string; jeton?: string; cle?: string; corps?: unknown } = {}) {
  const cle = init.cle ?? ANON;
  const r = await fetch(API + '/auth/v1' + chemin, {
    method: init.method ?? 'GET',
    headers: { apikey: cle, Authorization: 'Bearer ' + (init.jeton ?? cle), 'Content-Type': 'application/json' },
    body: init.corps === undefined ? undefined : JSON.stringify(init.corps),
  });
  const texte = await r.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(texte) as Record<string, unknown>;
  } catch {
    json = { texte };
  }
  return { statut: r.status, json };
}

async function jeton(qui: Qui, motDePasse = MOT_DE_PASSE_SEED): Promise<string> {
  const r = await gotrue('/token?grant_type=password', {
    method: 'POST',
    corps: { email: COMPTE[qui].email, password: motDePasse },
  });
  if (r.statut !== 200) {
    throw new Error(`Connexion refusée pour ${qui} (${r.statut}). La pile Supabase locale est-elle démarrée ?`);
  }
  return String(r.json.access_token);
}

/** An RPC through PostgREST: the value, or the error message prefixed with 'ERR:'. */
async function appel(jeton: string, fn: string, args: Record<string, unknown> = {}): Promise<unknown> {
  const r = await fetch(`${API}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: 'Bearer ' + jeton, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const texte = await r.text();
  const json = texte ? (JSON.parse(texte) as unknown) : null;
  if (!r.ok) return 'ERR:' + String((json as { message?: string } | null)?.message ?? r.status);
  return json;
}

/** A supabase-js client signed in as `qui`, to drive the app's own enrolment code. */
async function clientDe(qui: Qui) {
  const c = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email: COMPTE[qui].email, password: MOT_DE_PASSE_SEED });
  if (error) throw new Error(`Connexion refusée pour ${qui} : ${error.message}`);
  return c;
}

/** Every factor of an account, verified or not, from the GoTrue admin API. */
async function facteursDe(uid: string): Promise<{ id: string; status: string }[]> {
  const r = await gotrue(`/admin/users/${uid}/factors`, { cle: SERVICE });
  if (!Array.isArray(r.json)) throw new Error(`Facteurs illisibles (${r.statut})`);
  return r.json as { id: string; status: string }[];
}

async function supprimerFacteurs(uid: string): Promise<void> {
  for (const f of await facteursDe(uid)) {
    await gotrue(`/admin/users/${uid}/factors/${f.id}`, { method: 'DELETE', cle: SERVICE });
  }
}

function psql(sql: string): string {
  return execFileSync('docker', ['exec', '-i', 'supabase_db_Lumecav', 'psql', '-U', 'postgres', '-tA', '-v', 'ON_ERROR_STOP=1'], {
    input: sql,
    encoding: 'utf8',
  });
}

/** Several bcrypt sign-ins and docker exec calls per test: slow while other files run. */
const LENT = 30_000;

/** Where the Journal and action_log stood before this file wrote to them. */
let repere = { journal: 0, actionLog: 0 };

/** The Admin session raised to aal2 by a factor enrolled through the app's own code. */
let admin2: { jeton: string; secret: string; facteurId: string } | null = null;

/**
 * The factors Admin and Jay held before this file ran (a developer's own enrolment, since
 * Admin must use 2FA), as JSON rows of auth.mfa_factors. The enrolment tests need Admin
 * without a verified factor, so they are removed first and put back as they were, secret
 * included, in afterAll. Lost only if the process is killed mid-run.
 */
let facteursAvant = '[]';

/** 0744: mandatory 2FA is a switch, off by default. This file tests the rule, so it turns the
 * switch on for its own run and puts back whatever it found. */
let obligatoireAvant = 'f';

beforeAll(async () => {
  obligatoireAvant = psql('select obligatoire from app.reglage_2fa;').trim() || 'f';
  psql('update app.reglage_2fa set obligatoire = true;');
  facteursAvant = psql(`select coalesce(json_agg(f), '[]'::json) from auth.mfa_factors f
                         where f.user_id in ('${COMPTE.Admin.uid}', '${COMPTE.Jay.uid}');`).trim();
  await supprimerFacteurs(COMPTE.Admin.uid);
  await supprimerFacteurs(COMPTE.Jay.uid);
  const [j, a] = psql('select coalesce(max(id), 0) from public.journal; select coalesce(max(id), 0) from public.action_log;')
    .trim()
    .split('\n');
  repere = { journal: Number(j), actionLog: Number(a) };
}, LENT);

afterAll(async () => {
  psql(`update app.reglage_2fa set obligatoire = ${obligatoireAvant === 't'};`);
  await supprimerFacteurs(COMPTE.Admin.uid);
  await supprimerFacteurs(COMPTE.Jay.uid);
  // Jay back to the seed's password, no pending request, and the rows this file wrote gone.
  // Admin too, but only if it changed: that happens when a regression lets the function act
  // on the caller's own account, and every other test file signs in as Admin. Then the
  // factors that were there before this file ran.
  psql(`
    update auth.users set encrypted_password = extensions.crypt('${MOT_DE_PASSE_SEED}', extensions.gen_salt('bf'))
     where id in ('${COMPTE.Jay.uid}', '${COMPTE.Admin.uid}')
       and encrypted_password is distinct from extensions.crypt('${MOT_DE_PASSE_SEED}', encrypted_password);
    delete from app.mdp_a_changer where id in ('${COMPTE.Jay.uid}', '${COMPTE.Admin.uid}');
    delete from public.journal where id > ${repere.journal} and objet = 'Accès'
       and (quoi like 'Mot de passe%' or quoi like 'Double authentification%' or quoi like 'Nouveau mot de passe%'
            or quoi like 'Téléphone%');
    delete from public.action_log where id > ${repere.actionLog}
       and action in ('s_compte_reinitialiser_mdp', 's_compte_retirer_2fa', 's_compte_exiger_mdp', 'mot_de_passe_change',
                      'mfa_journal');
    insert into auth.mfa_factors
      select * from json_populate_recordset(null::auth.mfa_factors, $lumecav_facteurs$${facteursAvant}$lumecav_facteurs$::json)
      on conflict (id) do nothing;
  `);
}, LENT);

describe('pile locale : RPC de 0740', { timeout: LENT }, () => {
  it('mon_compte_etat : Lukasz doit avoir la 2FA, Karol non', async () => {
    expect(await appel(await jeton('Lukasz'), 'mon_compte_etat')).toEqual({ obligatoire: true, mdp_a_changer: false });
    expect(await appel(await jeton('Karol'), 'mon_compte_etat')).toEqual({ obligatoire: false, mdp_a_changer: false });
  });

  it('comptes_etat : Karol refusé, Admin en aal1 renvoyé vers la 2FA', async () => {
    expect(await appel(await jeton('Karol'), 'comptes_etat')).toBe('ERR:Non autorisé sur l\'écran S');
    expect(await appel(await jeton('Admin'), 'comptes_etat')).toBe('ERR:MFA requise');
  });

  it('verifierMotDePasse : le bon mot de passe oui, un autre non, sans toucher aux sessions', async () => {
    const j = await jeton('Karol');
    expect(await verifierMotDePasse(COMPTE.Karol.email, MOT_DE_PASSE_SEED, API, ANON)).toBe(true);
    expect(await verifierMotDePasse(COMPTE.Karol.email, 'pas-le-bon-2026', API, ANON)).toBe(false);
    // The throwaway session ended on its own: Karol's session is still alive.
    expect((await gotrue('/user', { jeton: j })).statut).toBe(200);
  });
});

describe('pile locale : 2FA d Admin avec le code d inscription de l application', { timeout: LENT }, () => {
  it('inscrit un téléphone et passe la session en aal2', async () => {
    const c = await clientDe('Admin');
    // An abandoned enrolment first: before 0740 it blocked the next one on GoTrue's name check.
    await c.auth.mfa.enroll({ factorType: 'totp', friendlyName: '' });
    const d = await demarrerInscription(c.auth);
    const liste = await facteursDe(COMPTE.Admin.uid);
    expect(liste.map((f) => f.status)).toEqual(['unverified']);
    expect(liste[0]!.id).toBe(d.id);

    await terminerInscription(d.id, await codeTotp(d.secret), null, c.auth);
    const { data } = await c.auth.getSession();
    const j = data.session!.access_token;
    expect(aalDe(j)).toBe('aal2');
    admin2 = { jeton: j, secret: d.secret, facteurId: d.id };
  });

  it('comptes_etat en aal2 : les six comptes, Admin avec son téléphone', async () => {
    const lignes = (await appel(admin2!.jeton, 'comptes_etat')) as { role: string; facteurs: number; obligatoire: boolean }[];
    expect(lignes.map((l) => l.role)).toEqual(['Lukasz', 'Karol', 'LUMECAV', 'Gauthier', 'Jay', 'Admin']);
    expect(lignes.find((l) => l.role === 'Admin')?.facteurs).toBe(1);
    expect(lignes.filter((l) => l.obligatoire).map((l) => l.role)).toEqual(['Lukasz', 'Admin']);
  });

  it('mfa_journal : l inscription d Admin au Journal, avec le compte que GoTrue tient ; Karol sans téléphone refusé', async () => {
    expect(await appel(admin2!.jeton, 'mfa_journal', { p_quoi: 'inscription' })).toBeNull();
    const ligne = psql(`select qui || '|' || quoi || '|' || nouvelle from public.journal
                         where id > ${repere.journal} and objet = 'Accès' order by id desc limit 1`).trim();
    expect(ligne).toBe('Admin|Double authentification activée|1 téléphone actif');
    expect(await appel(await jeton('Karol'), 'mfa_journal', { p_quoi: 'inscription' })).toBe(
      'ERR:Changement de double authentification inconnu, ou sans téléphone vérifié',
    );
  });

  it('GoTrue : un mot de passe seul (aal1) ne peut ni ajouter un téléphone ni changer le mot de passe', async () => {
    const j1 = await jeton('Admin');
    expect(aalDe(j1)).toBe('aal1');
    const ajout = await gotrue('/factors', { method: 'POST', jeton: j1, corps: { factor_type: 'totp', friendly_name: 'intrus' } });
    expect([ajout.statut, ajout.json.error_code]).toEqual([403, 'insufficient_aal']);
    const mdp = await gotrue('/user', { method: 'PUT', jeton: j1, corps: { password: 'Intrus-Mot-2026' } });
    expect([mdp.statut, mdp.json.error_code]).toEqual([401, 'insufficient_aal']);
    expect((await facteursDe(COMPTE.Admin.uid)).length).toBe(1);
  });

  it('Changer de téléphone : le nouveau vérifié, l ancien retiré', async () => {
    const c = createClient(API, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    await c.auth.signInWithPassword({ email: COMPTE.Admin.email, password: MOT_DE_PASSE_SEED });
    const { data: defi } = await c.auth.mfa.challenge({ factorId: admin2!.facteurId });
    const v = await c.auth.mfa.verify({ factorId: admin2!.facteurId, challengeId: defi!.id, code: await codeTotp(admin2!.secret) });
    expect(v.error).toBeNull();

    const d = await demarrerInscription(c.auth);
    const r = await terminerInscription(d.id, await codeTotp(d.secret), admin2!.facteurId, c.auth);
    expect(r.ancienRetire).toBe(true);
    const liste = await facteursDe(COMPTE.Admin.uid);
    expect(liste.map((f) => [f.id, f.status])).toEqual([[d.id, 'verified']]);
    const { data } = await c.auth.getSession();
    admin2 = { jeton: data.session!.access_token, secret: d.secret, facteurId: d.id };
  });
});

/* ===========================================================================
 * 3. The comptes edge function on the local runtime
 * ========================================================================= */

async function fonction(jeton: string | null, corps: unknown): Promise<{ statut: number; json: Record<string, unknown>; cache: string | null }> {
  const r = await fetch(FONCTIONS + '/comptes', {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json', ...(jeton ? { Authorization: 'Bearer ' + jeton } : {}) },
    body: JSON.stringify(corps),
  });
  const texte = await r.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(texte) as Record<string, unknown>;
  } catch {
    json = { texte };
  }
  return { statut: r.status, json, cache: r.headers.get('cache-control') };
}

type EtatEdge = 'pret' | 'absent' | 'casse';

/**
 * What the functions base answered to a POST without a session. Only a runtime that is
 * not there at all may skip layer 3: connection refused (statut null), the CLI router's
 * 404 for a function it does not serve, or Kong's answer while the runtime container is
 * stopped. Any other answer (a boot error, a 500) is a broken function, never a skip.
 */
function classerEdge(statut: number | null, texte: string): EtatEdge {
  if (statut === null) return 'absent';
  if (statut === 401) {
    try {
      return (JSON.parse(texte) as { message?: unknown }).message === 'Connexion requise' ? 'pret' : 'casse';
    } catch {
      return 'casse';
    }
  }
  if (statut === 404 && texte.trim() === 'Function not found') return 'absent';
  if ((statut === 502 || statut === 503) && /name resolution failed|invalid response was received from the upstream/i.test(texte)) {
    return 'absent';
  }
  return 'casse';
}

async function sonderEdge(): Promise<{ etat: EtatEdge; statut: number | null; texte: string }> {
  try {
    const r = await fetch(FONCTIONS + '/comptes', {
      method: 'POST',
      headers: { apikey: ANON, 'Content-Type': 'application/json' },
      body: '{}',
    });
    const texte = await r.text();
    return { etat: classerEdge(r.status, texte), statut: r.status, texte: texte.slice(0, 300) };
  } catch {
    return { etat: 'absent', statut: null, texte: '' };
  }
}

const SONDE = await sonderEdge();
const EDGE = SONDE.etat === 'pret';

describe('fonction comptes : le runtime edge local', () => {
  it('classe ses réponses : absent, prêt, ou cassé (jamais sauté quand il est cassé)', () => {
    expect(classerEdge(null, '')).toBe('absent');
    expect(classerEdge(404, 'Function not found')).toBe('absent');
    expect(classerEdge(503, '{"message":"name resolution failed"}')).toBe('absent');
    expect(classerEdge(401, '{"message":"Connexion requise"}')).toBe('pret');
    expect(classerEdge(401, '{"message":"Invalid JWT"}')).toBe('casse');
    expect(classerEdge(500, '{"code":"BOOT_ERROR","message":"Worker failed to boot"}')).toBe('casse');
    expect(classerEdge(404, '{"code":"PGRST205"}')).toBe('casse');
  });

  it('sert la fonction, ou n est pas là du tout ; avec LUMECAV_FUNCTIONS, il doit la servir', () => {
    const vu = `${FONCTIONS}/comptes a répondu ${SONDE.statut ?? 'rien'} ${SONDE.texte}`;
    if (ENV.LUMECAV_FUNCTIONS) expect(SONDE.etat, vu).toBe('pret');
    else expect(SONDE.etat, vu).not.toBe('casse');
  });
});

describe.skipIf(!EDGE)('fonction comptes sur le runtime edge local (runtime requis)', { timeout: LENT }, () => {
  it('401 sans session, et jamais de cache', async () => {
    const r = await fonction(null, { action: 'reinitialiser_mdp', id: ID_JAY });
    expect([r.statut, r.json.message, r.cache]).toEqual([401, 'Connexion requise', 'no-store']);
  });

  it('403 pour Karol (pas S modifier) et pour Admin en aal1 (MFA requise)', async () => {
    const karol = await fonction(await jeton('Karol'), { action: 'reinitialiser_mdp', id: ID_JAY });
    expect([karol.statut, karol.json.message]).toEqual([403, 'Non autorisé sur l\'écran S']);
    const aal1 = await fonction(await jeton('Admin'), { action: 'reinitialiser_mdp', id: ID_JAY });
    expect([aal1.statut, aal1.json.message]).toEqual([403, 'MFA requise']);
    expect(await jeton('Jay')).toBeTruthy(); // Jay's password untouched by the refusals
  });

  it('403 sur son propre compte, même en aal2', async () => {
    const r = await fonction(admin2!.jeton, { action: 'reinitialiser_mdp', id: COMPTE.Admin.uid });
    expect(r.statut).toBe(403);
    expect(String(r.json.message)).toContain('Pas sur votre propre compte');
  });

  it('réinitialisation de Jay en aal2 : mot de passe provisoire, sessions fermées, changement demandé', async () => {
    const ancienneSession = await jeton('Jay');
    const r = await fonction(admin2!.jeton, { action: 'reinitialiser_mdp', id: ID_JAY });
    expect(r.statut).toBe(200);
    expect(r.cache).toBe('no-store');
    expect(r.json.role).toBe('Jay');
    expect(r.json.journal).toBe(true);
    const provisoire = String(r.json.mot_de_passe);
    expect(motDePasseConforme(provisoire)).toBe(true);

    // The old password no longer works, the provisional one does, Jay's session is gone.
    const ancien = await gotrue('/token?grant_type=password', {
      method: 'POST',
      corps: { email: COMPTE.Jay.email, password: MOT_DE_PASSE_SEED },
    });
    expect(ancien.statut).toBe(400);
    expect((await gotrue('/user', { jeton: ancienneSession })).statut).toBe(403);
    const jNouveau = await jeton('Jay', provisoire);
    expect(await appel(jNouveau, 'mon_compte_etat')).toEqual({ obligatoire: false, mdp_a_changer: true });

    // The Journal says it happened, never the password.
    const journal = psql(`select qui || '|' || quoi || '|' || ancienne || '|' || nouvelle from public.journal
                           where id > ${repere.journal} and quoi = 'Mot de passe réinitialisé pour Jay'`).trim();
    expect(journal).toBe('Admin|Mot de passe réinitialisé pour Jay||');
    expect(psql(`select count(*) from public.journal where id > ${repere.journal} and (quoi || ancienne || nouvelle) like '%${provisoire}%'`).trim()).toBe('0');

    // Jay's own change clears the request (0740 mot_de_passe_change).
    const maj = await gotrue('/user', { method: 'PUT', jeton: jNouveau, corps: { password: 'Jay-Nouveau-2026x' } });
    expect(maj.statut).toBe(200);
    expect(await appel(jNouveau, 'mot_de_passe_change')).toBeNull();
    expect(await appel(jNouveau, 'mon_compte_etat')).toEqual({ obligatoire: false, mdp_a_changer: false });
  });

  it('retrait de la 2FA de Jay en aal2 : tous ses facteurs, puis 409 quand il n y en a plus', async () => {
    psql(`update auth.users set encrypted_password = extensions.crypt('${MOT_DE_PASSE_SEED}', extensions.gen_salt('bf'))
           where id = '${COMPTE.Jay.uid}';`);
    const c = await clientDe('Jay');
    const d = await demarrerInscription(c.auth);
    await terminerInscription(d.id, await codeTotp(d.secret), null, c.auth);
    expect((await facteursDe(COMPTE.Jay.uid)).map((f) => f.status)).toEqual(['verified']);

    const r = await fonction(admin2!.jeton, { action: 'retirer_2fa', id: ID_JAY });
    expect([r.statut, r.json.retires, r.json.restants, r.json.journal]).toEqual([200, 1, 0, true]);
    expect(await facteursDe(COMPTE.Jay.uid)).toEqual([]);
    const encore = await fonction(admin2!.jeton, { action: 'retirer_2fa', id: ID_JAY });
    expect([encore.statut, encore.json.message]).toEqual([409, 'Aucune double authentification à retirer']);
  });
});
