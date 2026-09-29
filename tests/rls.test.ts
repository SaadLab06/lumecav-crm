/**
 * tests/rls.test.ts
 *
 * PLAN.md risk R4 names this file: "no RLS test, so a policy regression is invisible".
 * Wave 4's review found finding 2 (LUMECAV holding a direct select on commande, ligne and
 * avoir, and therefore on montant, iban_lu, preuve_virement, devis_fichier,
 * facture_fichier and prix_achat_g) and finding 5 (reception_seq shipped without RLS, so
 * anon held INSERT, UPDATE, DELETE and TRUNCATE on the counter reception_next_id reads).
 * Both are regression-guarded below.
 *
 * Unlike the five pure test files, this one is an integration test: it signs the six
 * seeded accounts into the local Supabase stack and talks to PostgREST. If the stack is
 * down it fails in beforeAll with a sentence saying so, rather than passing quietly.
 *
 * It is read-only except for the write probe, which sets one primary key to the value it
 * already holds. Postgres skips referential integrity checks when a key does not change,
 * and no table probed here carries a trigger, so the probe answers "would this role be
 * allowed to update this row" without changing a single byte.
 *
 * Counts are asserted exactly wherever the row set is stable. The tables tests/inverses
 * writes to (journal, notification, tache, action_log, fiche_produit, reception, and the
 * throwaway order in commande and ligne) are asserted differently and the comment on each
 * says how, because vitest runs test files in parallel and a count that moves under the
 * assertion is a flaky test rather than a strict one.
 */

import * as processus from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIGNES_DEJA_VALIDEES, exigerLigneTouchee } from '@/domain/messages';

// The local stack's well known demo keys. `supabase status` prints these exact strings;
// they are derived from the fixed local JWT secret and are worthless anywhere else.
const API = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.LUMECAV_API ?? 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

const ROLES = ['Lukasz', 'Karol', 'LUMECAV', 'Gauthier', 'Jay', 'Admin'] as const;
type Role = (typeof ROLES)[number];

const COMPTE: Record<Role, { email: string; uid: string }> = {
  Lukasz: { email: 'lukasz@lumecav.local', uid: '11111111-1111-4111-8111-111111111111' },
  Karol: { email: 'karol@lumecav.local', uid: '22222222-2222-4222-8222-222222222222' },
  LUMECAV: { email: 'lumecav@lumecav.local', uid: '33333333-3333-4333-8333-333333333333' },
  Gauthier: { email: 'gauthier@lumecav.local', uid: '44444444-4444-4444-8444-444444444444' },
  Jay: { email: 'jay@lumecav.local', uid: '55555555-5555-4555-8555-555555555555' },
  Admin: { email: 'admin@lumecav.local', uid: '66666666-6666-4666-8666-666666666666' },
};

const MOT_DE_PASSE = 'lumecav';

/** The five orders the seed ships. Every count below filters on them, so a throwaway order
 *  created by another test file in parallel cannot move the expected number. */
const CMD_SEED = ['CMD-2026-009', 'CMD-2026-010', 'CMD-2026-011', 'CMD-2026-012', 'CMD-2026-013'];
const FILTRE_CMD = `id=in.(${CMD_SEED.join(',')})`;
const FILTRE_LIGNE = `cmd_id=in.(${CMD_SEED.join(',')})`;

const jetons: Partial<Record<Role, string>> = {};

function entetes(jeton: string): Record<string, string> {
  return { apikey: ANON, Authorization: `Bearer ${jeton}` };
}

async function connexion(role: Role): Promise<string> {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: COMPTE[role].email, password: MOT_DE_PASSE }),
  });
  if (!r.ok) {
    throw new Error(
      `Connexion refusée pour ${role} (${r.status}). La pile Supabase locale est-elle démarrée ?`,
    );
  }
  const j = (await r.json()) as { access_token?: string };
  if (!j.access_token) throw new Error(`Pas de jeton pour ${role}`);
  return j.access_token;
}

/** Row count visible to one token, read from the Content-Range header so no row body is
 *  ever transferred. */
async function compte(jeton: string, chemin: string): Promise<number> {
  const r = await fetch(`${API}/rest/v1/${chemin}`, {
    headers: { ...entetes(jeton), Prefer: 'count=exact', Range: '0-0' },
  });
  if (!r.ok) {
    throw new Error(`Lecture refusée sur ${chemin} (${r.status}) : ${await r.text()}`);
  }
  const plage = r.headers.get('content-range') ?? '*/0';
  return Number(plage.split('/')[1] ?? '0');
}

async function lignes<T>(jeton: string, chemin: string): Promise<T[]> {
  const r = await fetch(`${API}/rest/v1/${chemin}`, { headers: entetes(jeton) });
  if (!r.ok) throw new Error(`Lecture refusée sur ${chemin} (${r.status}) : ${await r.text()}`);
  return (await r.json()) as T[];
}

type Verdict = 'écrit' | 'refusé' | 'privilège';

/**
 * Does this token pass the UPDATE policy on this row? The body sets one column to the
 * value it already holds, so the answer costs nothing.
 *
 *  - 'privilège' : the grant itself is missing, PostgREST answers 42501.
 *  - 'refusé'    : the grant exists, the policy hides the row, zero rows updated.
 *  - 'écrit'     : one row updated, with its contents unchanged.
 */
async function sondeEcriture(
  jeton: string,
  table: string,
  filtre: string,
  corps: Record<string, unknown>,
): Promise<Verdict> {
  const r = await fetch(`${API}/rest/v1/${table}?${filtre}`, {
    method: 'PATCH',
    headers: { ...entetes(jeton), 'Content-Type': 'application/json', Prefer: 'count=exact' },
    body: JSON.stringify(corps),
  });
  if (r.status === 401 || r.status === 403) return 'privilège';
  if (!r.ok) {
    const texte = await r.text();
    if (texte.includes('42501') || texte.includes('permission denied')) return 'privilège';
    throw new Error(`PATCH ${table} inattendu (${r.status}) : ${texte}`);
  }
  const plage = r.headers.get('content-range') ?? '*/0';
  return Number(plage.split('/')[1] ?? '0') > 0 ? 'écrit' : 'refusé';
}

beforeAll(async () => {
  let sonde: Response;
  try {
    sonde = await fetch(`${API}/rest/v1/profil?select=role&limit=1`, { headers: entetes(ANON) });
  } catch (e) {
    throw new Error(
      `L'API locale ne répond pas sur ${API}. Démarrez la pile (supabase start) avant ce fichier. ${String(e)}`,
    );
  }
  // Since 0717 anon holds no privilege on profil, so this probe answers 401 (42501): that
  // is the expected refusal and proves PostgREST is up. Only a gateway error means the
  // stack is incomplete.
  if (sonde.status >= 500) {
    throw new Error(`L'API locale répond ${sonde.status} sur ${API}. Pile incomplète ?`);
  }
  for (const role of ROLES) jetons[role] = await connexion(role);
}, 30_000);

function jeton(role: Role): string {
  const t = jetons[role];
  if (!t) throw new Error(`Pas de session pour ${role}`);
  return t;
}

// ---------------------------------------------------------------------------
// Finding 2. The regression guard the review asked for by name.
// ---------------------------------------------------------------------------

describe('finding 2 : la redaction ne passe plus par le navigateur', () => {
  const COLONNES_ARGENT = 'id,montant,iban_lu,preuve_virement,devis_fichier,facture_fichier';

  it('LUMECAV ne lit aucune commande en direct', async () => {
    const vues = await lignes(jeton('LUMECAV'), `commande?select=${COLONNES_ARGENT}`);
    expect(vues).toEqual([]);
  });

  it('LUMECAV ne lit aucun prix d achat en direct', async () => {
    const vues = await lignes(jeton('LUMECAV'), 'ligne?select=id,prix_achat_g');
    expect(vues).toEqual([]);
  });

  it('LUMECAV ne lit aucun avoir en direct', async () => {
    const vues = await lignes(jeton('LUMECAV'), 'avoir?select=*');
    expect(vues).toEqual([]);
  });

  it('Gauthier non plus, sur les trois tables', async () => {
    expect(await lignes(jeton('Gauthier'), `commande?select=${COLONNES_ARGENT}`)).toEqual([]);
    expect(await lignes(jeton('Gauthier'), 'ligne?select=id,prix_achat_g')).toEqual([]);
    expect(await lignes(jeton('Gauthier'), 'avoir?select=*')).toEqual([]);
  });

  it('Lukasz, Karol et Admin gardent la lecture complète', async () => {
    for (const role of ['Lukasz', 'Karol', 'Admin'] as const) {
      const vues = await lignes<{ id: string; montant: number | null }>(
        jeton(role),
        `commande?select=${COLONNES_ARGENT}&${FILTRE_CMD}`,
      );
      expect(vues).toHaveLength(5);
      expect(vues.some((c) => c.montant !== null)).toBe(true);
      expect(await compte(jeton(role), `ligne?select=id&${FILTRE_LIGNE}`)).toBe(7);
    }
  });
});

// ---------------------------------------------------------------------------
// Wave 6 NEW-1. The redacted read path, and the half of finding 2 that was
// missing until migration 0704.
//
// The block above asserts that the three base tables are shut to LUMECAV and
// Gauthier. That is right and it stays. What it did NOT assert, and what let a
// spec-breaking regression ship behind 268 green tests, is that those two roles
// can still READ what their own screens need. 0703 denied the whole row; every
// phase B screen reads commande and ligne through PostgREST, so screens E, F, G,
// H, J, L, M and O went dark for the one role that performs phase B, and the
// suite recorded the zero-row result as the expectation.
//
// So this block asserts the other direction on purpose: rows present, money
// absent. A future change that closes the rows again fails here, and a future
// change that leaks an amount fails above. Neither test alone is sufficient.
// ---------------------------------------------------------------------------

describe('NEW-1 : les vues rédigées rendent les lignes sans rendre les montants', () => {
  interface CommandeRedigee {
    id: string;
    montant: number | null;
    iban_lu: string | null;
    devis_fichier: string | null;
    facture_fichier: string | null;
    preuve_virement: string | null;
  }
  const COLONNES = 'id,montant,iban_lu,devis_fichier,facture_fichier,preuve_virement';

  it('LUMECAV voit les commandes, sans aucune colonne d argent', async () => {
    const vues = await lignes<CommandeRedigee>(jeton('LUMECAV'), `commande_lisible?select=${COLONNES}&${FILTRE_CMD}`);
    expect(vues).toHaveLength(5);
    for (const c of vues) {
      expect(c.montant).toBeNull();
      expect(c.iban_lu).toBeNull();
      expect(c.devis_fichier).toBeNull();
      expect(c.facture_fichier).toBeNull();
      expect(c.preuve_virement).toBeNull();
    }
  });

  it('LUMECAV voit les lignes, sans le prix d achat', async () => {
    const vues = await lignes<{ id: string; prix_achat_g: number | null }>(
      jeton('LUMECAV'),
      `ligne_lisible?select=id,prix_achat_g&${FILTRE_LIGNE}`,
    );
    expect(vues).toHaveLength(7);
    expect(vues.every((l) => l.prix_achat_g === null)).toBe(true);
  });

  it('Gauthier aussi : screen Q lit commande pour le nom du fournisseur', async () => {
    const vues = await lignes<CommandeRedigee>(jeton('Gauthier'), `commande_lisible?select=${COLONNES}&${FILTRE_CMD}`);
    expect(vues).toHaveLength(5);
    expect(vues.every((c) => c.montant === null)).toBe(true);
  });

  it('Lukasz, Karol et Admin lisent les montants à travers la vue', async () => {
    for (const role of ['Lukasz', 'Karol', 'Admin'] as const) {
      const vues = await lignes<CommandeRedigee>(jeton(role), `commande_lisible?select=${COLONNES}&${FILTRE_CMD}`);
      expect(vues).toHaveLength(5);
      expect(vues.some((c) => c.montant !== null)).toBe(true);
    }
  });

  it('ce que les écrans E, G et H demandent arrive bien à LUMECAV', async () => {
    // Screen E: the orders awaiting a parcel. Screens G and H: the order behind a
    // reception, and the lines behind a control. All three read these two relations
    // and all three threw or rendered empty between 0703 and 0704.
    const attendues = await lignes<{ id: string; statut: string; livraison_attendue: string | null }>(
      jeton('LUMECAV'),
      'commande_lisible?select=id,statut,livraison_attendue&statut=in.("Payé","Expédié","Réception en cours")',
    );
    expect(attendues.length).toBeGreaterThan(0);

    const lignesDe013 = await lignes<{ id: string; ref_fournisseur: string; pret_a_produire: string | null }>(
      jeton('LUMECAV'),
      'ligne_lisible?select=id,ref_fournisseur,pret_a_produire&cmd_id=eq.CMD-2026-013',
    );
    expect(lignesDe013.length).toBeGreaterThan(0);
    expect(lignesDe013.every((l) => typeof l.ref_fournisseur === 'string')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Finding 5. reception_seq and the other two helper tables.
// ---------------------------------------------------------------------------

describe('finding 5 : les compteurs internes sont hors de portée', () => {
  it('anon ne peut pas écrire dans reception_seq', async () => {
    const r = await fetch(`${API}/rest/v1/reception_seq`, {
      method: 'POST',
      headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ annee: 1900, n: 4242 }),
    });
    expect(r.ok).toBe(false);

    // If this ever regresses the insert lands, so it is taken back straight away.
    if (r.ok) {
      await fetch(`${API}/rest/v1/reception_seq?annee=eq.1900`, {
        method: 'DELETE',
        headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` },
      });
    }
  });

  it('anon ne peut pas lire reception_seq ni _compteur', async () => {
    for (const table of ['reception_seq', '_compteur']) {
      const r = await fetch(`${API}/rest/v1/${table}?select=*`, {
        headers: { apikey: ANON, Authorization: `Bearer ${ANON}` },
      });
      expect(r.ok).toBe(false);
    }
  });

  it('un compte connecté non plus', async () => {
    for (const table of ['reception_seq', '_compteur']) {
      const r = await fetch(`${API}/rest/v1/${table}?select=*`, { headers: entetes(jeton('Admin')) });
      expect(r.ok).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// The readable set, table by table.
//
// `attendu` is the exact number of seeded rows each role sees. It is derived by hand from
// the policy of migration 0009 (amended by 0703) crossed with the seeded access matrix,
// never read back from the database, so a policy that changes without this file changing
// fails here.
// ---------------------------------------------------------------------------

type Attendu = Record<Role, number>;

const tous = (n: number): Attendu => ({
  Lukasz: n, Karol: n, LUMECAV: n, Gauthier: n, Jay: n, Admin: n,
});

const LECTURES: { table: string; chemin: string; regle: string; attendu: Attendu }[] = [
  {
    table: 'profil',
    chemin: 'profil?select=id',
    regle: 'true',
    attendu: tous(6),
  },
  {
    table: 'acces',
    chemin: 'acces?select=ecran',
    regle: "peut_voir('S') ou role = app.role()",
    // Lukasz and Admin hold S, so they read the whole matrix; everyone else reads their
    // own 21 cells through acces_select_own, which is what the nav needs.
    attendu: { Lukasz: 126, Karol: 21, LUMECAV: 21, Gauthier: 21, Jay: 21, Admin: 126 },
  },
  {
    table: 'fournisseur',
    chemin: 'fournisseur?select=id',
    regle: "peut_voir('D') ou peut_voir('C')",
    attendu: { Lukasz: 2, Karol: 2, LUMECAV: 2, Gauthier: 0, Jay: 0, Admin: 2 },
  },
  {
    table: 'commande',
    chemin: `commande?select=id&${FILTRE_CMD}`,
    regle: "peut_voir('A'), resserré par 0703",
    attendu: { Lukasz: 5, Karol: 5, LUMECAV: 0, Gauthier: 0, Jay: 0, Admin: 5 },
  },
  {
    table: 'ligne',
    chemin: `ligne?select=id&${FILTRE_LIGNE}`,
    regle: "peut_voir('A'), resserré par 0703",
    attendu: { Lukasz: 7, Karol: 7, LUMECAV: 0, Gauthier: 0, Jay: 0, Admin: 7 },
  },
  {
    table: 'nom_propose',
    chemin: 'nom_propose?select=id',
    regle: "peut_voir('O')",
    attendu: { Lukasz: 3, Karol: 0, LUMECAV: 3, Gauthier: 3, Jay: 0, Admin: 3 },
  },
  {
    table: 'sachet',
    chemin: 'sachet?select=id',
    regle: "peut_voir('L') ou peut_voir('M') ou peut_voir('J')",
    // 98 labelled bags plus TARMAC's two special bags (small bud, trim), stock v10 seed.
    attendu: { Lukasz: 100, Karol: 100, LUMECAV: 100, Gauthier: 0, Jay: 0, Admin: 100 },
  },
  // Stock pipeline v10 (0725): the ledger starts at J0, and the v2-58 vente table is gone
  // (renamed vente_v58, no privilege left). The seed writes 27 ledger rows on its four
  // varieties, 16 exported order lines, 2 CRM Expédition instructions and 1 announced return.
  {
    table: 'mouvement',
    chemin: 'mouvement?select=n&ref_cbdoo=in.(AMNESIA,GELATO,TARMAC,ZKITTLEZ)',
    regle: "peut_voir('N') ou peut_voir('L') (0725)",
    attendu: { Lukasz: 27, Karol: 27, LUMECAV: 27, Gauthier: 0, Jay: 27, Admin: 27 },
  },
  {
    table: 'vente_exportee',
    chemin: 'vente_exportee?select=id',
    regle: "peut_voir('L') (0725)",
    attendu: { Lukasz: 16, Karol: 16, LUMECAV: 16, Gauthier: 0, Jay: 0, Admin: 16 },
  },
  {
    table: 'instruction_expedition',
    chemin: 'instruction_expedition?select=id',
    regle: "peut_voir('L') (0725)",
    attendu: { Lukasz: 2, Karol: 2, LUMECAV: 2, Gauthier: 0, Jay: 0, Admin: 2 },
  },
  {
    table: 'retour_attendu',
    chemin: 'retour_attendu?select=commande',
    regle: "peut_voir('F') ou peut_voir('N') (0725)",
    attendu: { Lukasz: 1, Karol: 1, LUMECAV: 1, Gauthier: 0, Jay: 1, Admin: 1 },
  },
  {
    table: 'retour_client',
    chemin: 'retour_client?select=id',
    regle: "peut_voir('F') ou peut_voir('N') (0725), table vide au départ",
    attendu: tous(0),
  },
  {
    table: 'v_stock',
    chemin: 'v_stock?select=ref_cbdoo',
    regle: "security_invoker, lignes seulement pour qui tient L (0727)",
    attendu: { Lukasz: 4, Karol: 4, LUMECAV: 4, Gauthier: 0, Jay: 0, Admin: 4 },
  },
  {
    table: 'v_reachat',
    chemin: 'v_reachat?select=ref_cbdoo',
    regle: "security_invoker, lignes seulement pour qui tient L (0727)",
    attendu: { Lukasz: 4, Karol: 4, LUMECAV: 4, Gauthier: 0, Jay: 0, Admin: 4 },
  },
  {
    table: 'reference',
    chemin: 'reference?select=ref_cbdoo',
    regle: "peut_voir('L')",
    attendu: { Lukasz: 4, Karol: 4, LUMECAV: 4, Gauthier: 0, Jay: 0, Admin: 4 },
  },
  {
    table: 'fin_de_sachet',
    chemin: 'fin_de_sachet?select=id',
    regle: "peut_voir('L')",
    // The historical answer on 140A-2 and the seed's v10 Oui on TARMAC 140A-30.
    attendu: { Lukasz: 2, Karol: 2, LUMECAV: 2, Gauthier: 0, Jay: 0, Admin: 2 },
  },
  {
    table: 'plan_box',
    chemin: 'plan_box?select=id',
    regle: "peut_voir('L'), table vide au départ",
    attendu: tous(0),
  },
  {
    table: 'box_produit',
    chemin: 'box_produit?select=id',
    regle: "peut_voir('P')",
    attendu: { Lukasz: 1, Karol: 1, LUMECAV: 1, Gauthier: 0, Jay: 0, Admin: 1 },
  },
  {
    table: 'box_composition',
    chemin: 'box_composition?select=id',
    regle: "peut_voir('P')",
    attendu: { Lukasz: 1, Karol: 1, LUMECAV: 1, Gauthier: 0, Jay: 0, Admin: 1 },
  },
  {
    table: 'avoir',
    chemin: 'avoir?select=id',
    regle: "peut_voir('A'), table vide au départ",
    attendu: tous(0),
  },
  {
    table: 'echantillon',
    chemin: 'echantillon?select=id',
    regle: "peut_voir('G'), table vide au départ",
    attendu: tous(0),
  },
];

describe('ensemble lisible, table par table', () => {
  for (const cas of LECTURES) {
    it(`${cas.table} : ${cas.regle}`, async () => {
      const obtenu: Partial<Attendu> = {};
      for (const role of ROLES) obtenu[role] = await compte(jeton(role), cas.chemin);
      expect(obtenu).toEqual(cas.attendu);
    });
  }
});

/**
 * The six tables another test file writes to while this one runs. Their counts move, so
 * the assertion is on the shape of what comes back rather than on how much of it does.
 * The security question is identical: a denied role must see zero rows, and a scoped role
 * must see only its own.
 */
describe('ensemble lisible, tables mouvantes', () => {
  it('journal : Lukasz et Admin seulement', async () => {
    for (const role of ['Karol', 'LUMECAV', 'Gauthier', 'Jay'] as const) {
      expect(await compte(jeton(role), 'journal?select=id')).toBe(0);
    }
    for (const role of ['Lukasz', 'Admin'] as const) {
      expect(await compte(jeton(role), 'journal?select=id')).toBeGreaterThan(0);
    }
  });

  it('notification : Admin seulement', async () => {
    for (const role of ['Lukasz', 'Karol', 'LUMECAV', 'Gauthier', 'Jay'] as const) {
      expect(await compte(jeton(role), 'notification?select=id')).toBe(0);
    }
    expect(await compte(jeton('Admin'), 'notification?select=id')).toBeGreaterThan(0);
  });

  it('tache : la sienne, sauf Lukasz et Admin', async () => {
    for (const role of ['Karol', 'LUMECAV', 'Gauthier', 'Jay'] as const) {
      const vues = await lignes<{ pour: string }>(jeton(role), 'tache?select=pour');
      expect(vues.every((t) => t.pour === role)).toBe(true);
    }
  });

  it('action_log : la sienne, sauf Admin', async () => {
    for (const role of ['Lukasz', 'Karol', 'LUMECAV', 'Gauthier', 'Jay'] as const) {
      const vues = await lignes<{ acteur: string | null }>(jeton(role), 'action_log?select=acteur');
      expect(vues.every((a) => a.acteur === COMPTE[role].uid)).toBe(true);
    }
  });

  it('fiche_produit : peut_voir(K), donc rien pour LUMECAV ni Jay', async () => {
    for (const role of ['LUMECAV', 'Jay'] as const) {
      expect(await compte(jeton(role), 'fiche_produit?select=ligne_id')).toBe(0);
    }
  });

  it('reception : peut_voir(F) ou peut_voir(G), donc rien pour Gauthier ni Jay', async () => {
    for (const role of ['Gauthier', 'Jay'] as const) {
      expect(await compte(jeton(role), 'reception?select=id')).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------
// The writable set, table by table.
// ---------------------------------------------------------------------------

/** One ledger row to probe, read once from the service client because its key (the N°
 *  mouvement, an identity) is not fixed by the seed. */
let unMouvement = 0;

beforeAll(async () => {
  const r = await fetch(`${API}/rest/v1/mouvement?select=n&order=n&limit=1`, {
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` },
  });
  const [m] = (await r.json()) as { n: number }[];
  if (!m) throw new Error('Aucun mouvement dans le seed : la sonde écriture n a rien à viser.');
  unMouvement = m.n;
});

const UUID_NUL = '00000000-0000-4000-8000-000000000000';

const ECRITURES: {
  table: string;
  filtre: () => string;
  corps: () => Record<string, unknown>;
  regle: string;
  attendu: Record<Role, Verdict>;
}[] = [
  // SECURITY_AUDIT.md H-1 (migration 0712). Until 0712 these probes answered 'écrit' for
  // every role holding the screen, which is exactly the hole the audit proved: a direct
  // PATCH skipped the RPC state machine, the version check and the Journal. Every business
  // write now goes through a SECURITY DEFINER RPC, so the table grant itself is gone.
  {
    table: 'commande',
    filtre: () => 'id=eq.CMD-2026-013',
    corps: () => ({ id: 'CMD-2026-013' }),
    regle: 'RPC seulement (0712)',
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
  {
    table: 'ligne',
    filtre: () => 'cmd_id=eq.CMD-2026-013',
    corps: () => ({ cmd_id: 'CMD-2026-013' }),
    // The B3 draft keeps a column UPDATE grant on the six columns TableLignesEdit sends;
    // cmd_id is not one of them, so moving a line is refused by privilege for everyone.
    regle: 'brouillon B3 seulement, et cmd_id hors des colonnes du brouillon (0712)',
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
  {
    // H-2: a draft column on a line whose order is past the draft, set to the value the
    // seed already holds. The grant exists, the policy (A + C + commande still in draft)
    // hides the row, zero rows updated.
    table: 'ligne',
    filtre: () => 'cmd_id=eq.CMD-2026-013',
    corps: () => ({ ref_fournisseur: 'Tarmac' }),
    regle: 'colonne du brouillon, mais commande hors brouillon (0712)',
    attendu: {
      Lukasz: 'refusé', Karol: 'refusé', LUMECAV: 'refusé',
      Gauthier: 'refusé', Jay: 'refusé', Admin: 'refusé',
    },
  },
  {
    table: 'fournisseur',
    filtre: () => 'id=eq.f1',
    corps: () => ({ id: 'f1' }),
    regle: 'RPC seulement (0712)',
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
  {
    table: 'nom_propose',
    filtre: () => 'id=eq.n2',
    corps: () => ({ id: 'n2' }),
    regle: 'RPC seulement (0712)',
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
  {
    table: 'reference',
    filtre: () => 'ref_cbdoo=eq.AMNESIA',
    corps: () => ({ ref_cbdoo: 'AMNESIA' }),
    regle: 'RPC seulement (0712)',
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
  {
    table: 'mouvement',
    filtre: () => `n=eq.${unMouvement}`,
    corps: () => ({ commentaire: null }),
    regle: 'RPC seulement (0712), registre en ajout seul (0725)',
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
  {
    table: 'acces',
    filtre: () => 'ecran=eq.A&role=eq.Karol',
    corps: () => ({ niveau: 'modifier' }),
    regle: 's_acces seulement, avec MFA pour Admin et Lukasz (0712, 0715)',
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
  {
    table: 'profil',
    filtre: () => `id=eq.${UUID_NUL}`,
    corps: () => ({ nom: 'x' }),
    regle: 'aucun droit update, révoqué en 0009',
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
  {
    table: 'journal',
    filtre: () => 'id=eq.-1',
    corps: () => ({ quoi: 'x' }),
    regle: 'append-only : ni update ni delete, jamais',
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
  {
    table: 'notification',
    filtre: () => `id=eq.${UUID_NUL}`,
    corps: () => ({ titre: 'x' }),
    regle: 'service role seulement',
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
  // The v10 stock tables: SELECT only for authenticated, every write through an RPC (0725).
  {
    table: 'vente_exportee',
    filtre: () => `id=eq.${UUID_NUL}`,
    corps: () => ({ quantite: 1 }),
    regle: 'vente_export et l_id_woo seulement (0725)',
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
  {
    table: 'instruction_expedition',
    filtre: () => `id=eq.${UUID_NUL}`,
    corps: () => ({ message: 'x' }),
    regle: 'n_sav seulement (0725)',
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
  {
    table: 'retour_attendu',
    filtre: () => 'commande=eq.48212',
    corps: () => ({ commande: '48212' }),
    regle: 'n_annoncer_retour et f_retour_client seulement (0725)',
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
  {
    table: 'retour_client',
    filtre: () => `id=eq.${UUID_NUL}`,
    corps: () => ({ commande: 'x' }),
    regle: 'f_retour_client seulement (0725)',
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
  {
    table: 'action_log',
    filtre: () => 'id=eq.-1',
    corps: () => ({ externe: 'x' }),
    regle:
      "RPC seulement : c'est ce qui ferme l'escalade par inverse fabriqué que app.appliquer_inverse exposerait",
    attendu: {
      Lukasz: 'privilège', Karol: 'privilège', LUMECAV: 'privilège',
      Gauthier: 'privilège', Jay: 'privilège', Admin: 'privilège',
    },
  },
];

describe('ensemble modifiable, table par table', () => {
  for (const cas of ECRITURES) {
    it(`${cas.table} : ${cas.regle}`, async () => {
      const obtenu: Partial<Record<Role, Verdict>> = {};
      for (const role of ROLES) {
        obtenu[role] = await sondeEcriture(jeton(role), cas.table, cas.filtre(), cas.corps());
      }
      expect(obtenu).toEqual(cas.attendu);
    });
  }
});

// ---------------------------------------------------------------------------
// Wave 6 NEW-10 and the 0707 C2 pass. Every call below fails before any write (a missing
// grant, a guard, or an unknown line id), so this block changes nothing.
// ---------------------------------------------------------------------------

const LIGNE_ABSENTE = '00000000-0000-0000-0000-000000000000';

async function appelRpc(jetonOuAnon: string, fn: string, args: Record<string, unknown>) {
  const r = await fetch(`${API}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${jetonOuAnon}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const corps = (await r.json().catch(() => null)) as { code?: string; message?: string } | boolean | null;
  return { ok: r.ok, corps };
}

describe('NEW-10 : aucune RPC exécutable par anon', () => {
  // One RPC per migration family, each called with its real argument names so PostgREST
  // resolves it and the refusal can only be the missing EXECUTE grant.
  const RPCS: [string, Record<string, unknown>][] = [
    ['aujourd_hui', {}],
    ['c_annuler', { p_cmd_id: 'CMD-0000-000' }],
    ['h_valider_controle', { p_ligne_id: LIGNE_ABSENTE }],
    ['k_termine', { p_ligne_id: LIGNE_ABSENTE }],
    ['m_scan_local', { p_sachet_id: 'X' }],
    ['q_tache_fait', { p_tache_id: LIGNE_ABSENTE }],
    ['retour', {}],
    ['s_acces', { p_ecran: 'K', p_role: 'Jay', p_niveau: 'voir' }],
    ['peut_voir_ecran', { p_ecran: 'U' }],
  ];

  for (const [fn, args] of RPCS) {
    it(`anon reçoit 42501 sur ${fn}`, async () => {
      const r = await appelRpc(ANON, fn, args);
      expect(r.ok).toBe(false);
      expect((r.corps as { code?: string }).code).toBe('42501');
    });
  }

  it('un compte connecté atteint toujours la garde du corps de fonction', async () => {
    const r = await appelRpc(jeton('Karol'), 'k_termine', { p_ligne_id: LIGNE_ABSENTE });
    expect((r.corps as { message?: string }).message).toBe('Ligne introuvable');
  });
});

describe('0707 : les gardes de K et de U lisent la matrice', () => {
  it('peut_voir_ecran(U) suit la matrice semée, Admin compris', async () => {
    const obtenu: Partial<Record<Role, unknown>> = {};
    for (const role of ROLES) obtenu[role] = (await appelRpc(jeton(role), 'peut_voir_ecran', { p_ecran: 'U' })).corps;
    expect(obtenu).toEqual({ Lukasz: true, Karol: true, LUMECAV: true, Gauthier: true, Jay: false, Admin: true });
  });

  // The same allow set as the role literals 0707 replaced, step by step: 'passe' means the
  // guard let the caller through to the line lookup.
  const ETAPES: [string, Record<string, unknown>, Role[]][] = [
    ['k_nom_valide', { p_ligne_id: LIGNE_ABSENTE, p_ref_cbdoo: 'X' }, ['Lukasz', 'Gauthier', 'Admin']],
    ['k_photos_ok', { p_ligne_id: LIGNE_ABSENTE }, ['Lukasz', 'Karol', 'Admin']],
    ['k_proposer_prix', { p_ligne_id: LIGNE_ABSENTE, p_prix: {} }, ['Karol', 'Admin']],
    ['k_valider_prix', { p_ligne_id: LIGNE_ABSENTE, p_prix: {} }, ['Lukasz', 'Admin']],
    ['k_corriger_fiche', { p_ligne_id: LIGNE_ABSENTE, p_cible: 'Nom validé' }, ['Lukasz', 'Karol', 'Gauthier', 'Admin']],
  ];

  for (const [fn, args, passent] of ETAPES) {
    it(`${fn} laisse passer ${passent.join(', ')}`, async () => {
      const obtenu: Role[] = [];
      for (const role of ROLES) {
        const r = await appelRpc(jeton(role), fn, args);
        if ((r.corps as { message?: string }).message === 'Ligne introuvable') obtenu.push(role);
      }
      expect(obtenu.sort()).toEqual([...passent].sort());
    });
  }
});

// ---------------------------------------------------------------------------
// SECURITY_AUDIT.md F8, migration 0735: a B3 draft line write racing Valider les lignes.
//
// Two real sessions against the local database: one runs b3_valider_lignes and holds its
// transaction open a moment, the other writes a draft line meanwhile, as PostgREST would
// (role authenticated, the caller's claims). Each case uses its own committed throwaway
// order under an id no counter hands out; afterAll removes it and everything b3 wrote for
// it (Journal, task, notification, action_log). The trigger skips postgres, so the
// cleanup's own deletes are untouched by it.
// ---------------------------------------------------------------------------

const F8_LIGNE: Record<string, string> = {
  'CMD-ZZ-F8-A': '0735f800-0000-4000-8000-00000000000a',
  'CMD-ZZ-F8-B': '0735f800-0000-4000-8000-00000000000b',
  'CMD-ZZ-F8-C': '0735f800-0000-4000-8000-00000000000c',
};
const F8_CMD = Object.keys(F8_LIGNE);

function psql(script: string): string {
  return execFileSync(
    'docker',
    ['exec', '-i', 'supabase_db_Lumecav', 'psql', '-U', 'postgres', '-tA', '-q', '-v', 'ON_ERROR_STOP=1'],
    { input: script, encoding: 'utf8' },
  );
}

// tests/node-shim.d.ts declares only execFileSync; spawn is typed here, to the slice used.
interface Flux {
  on(evenement: 'data', f: (d: { toString(encodage: 'utf8'): string }) => void): void;
}
interface Enfant {
  stdout: Flux;
  stderr: Flux;
  stdin: { end(texte: string): void };
  on(evenement: 'error', f: (e: unknown) => void): void;
  on(evenement: 'close', f: () => void): void;
}
const { spawn } = processus as unknown as { spawn(cmd: string, args: string[]): Enfant };

/** A second session, started now and left running: resolves with its output once it ends. */
function psqlEnFond(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn('docker', ['exec', '-i', 'supabase_db_Lumecav', 'psql', '-U', 'postgres', '-tA', '-q']);
    let sortie = '';
    p.stdout.on('data', (d) => (sortie += d.toString('utf8')));
    p.stderr.on('data', (d) => (sortie += d.toString('utf8')));
    p.on('error', reject);
    p.on('close', () => resolve(sortie));
    p.stdin.end(script);
  });
}

/** What PostgREST sets for a signed-in person, for the rest of the transaction. */
function commeQui(uid: string): string {
  return `select set_config('request.jwt.claims', json_build_object('sub', '${uid}', 'role', 'authenticated', 'aal', 'aal2')::text, true);
set local role authenticated;`;
}

/**
 * One draft write as that person in its own transaction, its value or
 * 'ERR:<sqlstate>:<message>' on an R: line. `pause` seconds pass before the commit.
 */
function ecritureBrouillon(uid: string, requete: string, pause = 0): string {
  return `begin;
create function pg_temp.f8(p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  begin execute p_sql into v; exception when others then v := 'ERR:' || sqlstate || ':' || sqlerrm; end;
  return v;
end $f$;
-- Created by postgres: since 0716 a new function is executable by nobody until granted.
grant execute on function pg_temp.f8(text) to authenticated;
${commeQui(uid)}
select 'R:' || coalesce(pg_temp.f8($q$${requete}$q$), '<aucune ligne>');
${pause ? `select pg_sleep(${pause});` : ''}
commit;`;
}

function valider(uid: string, cmd: string, pause = 0): string {
  return `begin;
${commeQui(uid)}
select public.b3_valider_lignes('${cmd}');
${pause ? `select pg_sleep(${pause});` : ''}
commit;`;
}

function lignesR(sortie: string): string[] {
  return sortie
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.startsWith('R:'))
    .map((s) => s.slice(2));
}

function f8Nettoyer(): void {
  const cmds = F8_CMD.map((c) => `'${c}'`).join(',');
  psql(`
delete from public.notification where cmd_id in (${cmds});
delete from public.tache where cmd_id in (${cmds});
delete from public.journal where cmd_id in (${cmds});
delete from public.action_log where scope_id in (${cmds});
delete from public.ligne where cmd_id in (${cmds});
delete from public.commande where id in (${cmds});`);
}

function f8Fixture(cmd: string): void {
  psql(`
insert into public.commande (id, date_creation, statut, fournisseur_id, mode, fournisseur_lu, fournisseur_valide)
values ('${cmd}', '2026-09-13', 'Devis reçu', 'f1', 'Devis', 'Green Valley', true);
insert into public.ligne (id, cmd_id, ref_fournisseur, quantite_kg, prix_achat_g, categorie, type_produit, nouveau)
values ('${F8_LIGNE[cmd]}', '${cmd}', 'ZZ F8', 1, 0.5, 'Cher', 'Fleur', 'oui');`);
}

const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('F8 (0735) : le brouillon B3 ne passe plus après Valider les lignes', () => {
  beforeAll(() => {
    f8Nettoyer();
    for (const c of F8_CMD) f8Fixture(c);
  }, 30_000);
  afterAll(() => f8Nettoyer(), 30_000);

  it("une modification lancée pendant la validation attend, puis est refusée au lieu d'atterrir", async () => {
    const cmd = 'CMD-ZZ-F8-A';
    const b3 = psqlEnFond(valider(COMPTE.Lukasz.uid, cmd, 2.5));
    await attendre(800);
    const debut = Date.now();
    const karol = lignesR(
      psql(ecritureBrouillon(COMPTE.Karol.uid, `update public.ligne set quantite_kg = 9 where id = '${F8_LIGNE[cmd]}' returning 'modifiée'`)),
    );
    const attente = Date.now() - debut;
    await b3;
    expect(karol).toEqual([`ERR:42501:${LIGNES_DEJA_VALIDEES}`]);
    // It waited for the validation to commit rather than trusting the old draft state.
    expect(attente).toBeGreaterThan(1000);
    const etat = `select 'R:' || quantite_kg || '|' || (select lignes_validees from public.commande where id = '${cmd}')
      from public.ligne where id = '${F8_LIGNE[cmd]}';`;
    expect(lignesR(psql(etat))).toEqual(['1.000|true']);
  }, 30_000);

  it('dans l ordre inverse, la validation attend la modification et la compte', async () => {
    const cmd = 'CMD-ZZ-F8-B';
    const karol = psqlEnFond(
      ecritureBrouillon(COMPTE.Karol.uid, `update public.ligne set quantite_kg = 5 where id = '${F8_LIGNE[cmd]}' returning 'modifiée'`, 2.5),
    );
    await attendre(800);
    psql(valider(COMPTE.Lukasz.uid, cmd));
    expect(lignesR(await karol)).toEqual(['modifiée']);
    // Karol's "à vérifier" message lists the quantity that is stored, not the old one.
    const message = `select 'R:' || array_to_string(lignes, '/') from public.notification where cmd_id = '${cmd}' and col = '7';`;
    expect(lignesR(psql(message))[0]).toMatch(/^\s*ZZ F8 · 5(\.0+)? kg · /);
  }, 30_000);

  it('sans course : le brouillon marche encore, puis une fois validé la mise à jour touche 0 ligne et le client le dit', async () => {
    const cmd = 'CMD-ZZ-F8-C';
    const patch = (quantite: number) =>
      fetch(`${API}/rest/v1/ligne?id=eq.${F8_LIGNE[cmd]}&select=id`, {
        method: 'PATCH',
        headers: { ...entetes(jeton('Karol')), 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify({ quantite_kg: quantite }),
      });

    const avant = await patch(2);
    const lignesAvant = (await avant.json()) as unknown[];
    expect(avant.ok).toBe(true);
    expect(lignesAvant).toHaveLength(1);
    expect(() => exigerLigneTouchee(lignesAvant)).not.toThrow();

    psql(valider(COMPTE.Lukasz.uid, cmd));

    const apres = await patch(3);
    const lignesApres = (await apres.json()) as unknown[];
    // PostgREST still answers 200 with nothing touched: the client has to check.
    expect(apres.status).toBe(200);
    expect(lignesApres).toEqual([]);
    expect(() => exigerLigneTouchee(lignesApres)).toThrow(LIGNES_DEJA_VALIDEES);

    // An RPC or service write on the validated order is not the draft and still goes through.
    const direct = `update public.ligne set quantite_kg = 4 where id = '${F8_LIGNE[cmd]}';
      select 'R:' || quantite_kg from public.ligne where id = '${F8_LIGNE[cmd]}';`;
    expect(lignesR(psql(direct))[0]).toMatch(/^4(\.0+)?$/);
  }, 30_000);
});
