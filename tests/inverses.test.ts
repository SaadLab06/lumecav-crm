/**
 * tests/inverses.test.ts
 *
 * Finding 4 of docs/review-wave4.md: three correction RPCs nulled between three and seven
 * columns and recorded a single-key inverse restoring only the status, so pressing Retour
 * after a correction left the order in a state no screen could advance. `Expédié` with
 * `expedie_le` null is neither `fait` nor `sautee` in src/domain/parcours.ts, and
 * c_expedier refuses because the status is already `Expédié`: a dead end with no in-app
 * exit.
 *
 * The property that was violated, asserted once per correction RPC below: run the forward
 * call, snapshot the row, run the correction, apply the recorded inverse through retour(),
 * and the row is identical to the snapshot.
 *
 * Identical except `version`. The optimistic concurrency token is meant to move: the
 * correction bumps it and retour() bumps it again, which is precisely how retour() refuses
 * a second undo of the same row. Comparing it would be asserting that undo is invisible,
 * which is the opposite of what the design wants.
 *
 * Like tests/rls.test.ts this is an integration test against the local stack, and it fails
 * loudly in beforeAll when the stack is down rather than passing quietly.
 *
 * It works on a throwaway order (CMD-2026-014) and two throwaway receptions, walked
 * through the whole pipeline by the Admin account, whose "Admin can click everything" rule
 * makes one session enough. afterAll removes every row the run created and puts the two id
 * counters back, so the database is left at the clean seeded baseline: CMD-2026-013 at
 * Expédié, 0 receptions, the seeded sachets.
 *
 * Stock pipeline v10 (0725, 0726): a line that becomes Prêt à produire with its weight and its
 * Réf. CBDOO writes one Réception row to the append-only ledger, and a correction writes the
 * inverse row. So each correction below is also checked on the ledger: after the correction
 * and Retour, the line counts exactly once, as it did before. Those rows point at the
 * throwaway lines, so afterAll removes them first, under the one bypass the append-only
 * trigger allows (a transaction-local app.purge = 'on', through the db container).
 *
 * The tests are ordered on purpose. Each one is the correction of the step the previous
 * ones reached, which is also the only way to reach it: this is a Parcours, one order
 * handled one step at a time.
 */

import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const API = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.LUMECAV_API ?? 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

const CMD = 'CMD-2026-014';

type Rangee = Record<string, unknown>;

let jeton = '';
let aujourdhui = '';
let rec1 = '';
let rec2 = '';
let l1 = '';
let l2 = '';
let l3 = '';

/** Watermarks and snapshots taken before anything is written, used by afterAll. */
let journalAvant = 0;
let actionLogAvant = 0;
let notificationsAvant: string[] = [];
let tachesAvant: string[] = [];
let nomsAvant: Rangee[] = [];
let fournisseursAvant: Rangee[] = [];
let referencesAvant: string[] = [];

function entetesService(): Record<string, string> {
  return { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, 'Content-Type': 'application/json' };
}

/** One RPC as the connected user, the only door the client ever has. */
async function rpc<T = unknown>(nom: string, args: Rangee = {}): Promise<T> {
  const r = await fetch(`${API}/rest/v1/rpc/${nom}`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${jeton}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`rpc ${nom} a échoué (${r.status}) : ${await r.text()}`);
  const texte = await r.text();
  return (texte === '' ? null : JSON.parse(texte)) as T;
}

/** Reads go through the service key so a policy change can never make this file lie about
 *  what is in the table. What the six roles may read is tests/rls.test.ts's job. */
async function lire(chemin: string): Promise<Rangee[]> {
  const r = await fetch(`${API}/rest/v1/${chemin}`, { headers: entetesService() });
  if (!r.ok) throw new Error(`lecture ${chemin} (${r.status}) : ${await r.text()}`);
  return (await r.json()) as Rangee[];
}

async function uneRangee(chemin: string): Promise<Rangee> {
  const rows = await lire(chemin);
  const first = rows[0];
  if (!first) throw new Error(`aucune rangée pour ${chemin}`);
  return first;
}

async function ecrireService(chemin: string, corps: Rangee): Promise<void> {
  await fetch(`${API}/rest/v1/${chemin}`, {
    method: 'PATCH',
    headers: entetesService(),
    body: JSON.stringify(corps),
  });
}

async function supprimer(chemin: string): Promise<void> {
  await fetch(`${API}/rest/v1/${chemin}`, { method: 'DELETE', headers: entetesService() });
}

/** The ledger rows of the throwaway lines: append-only, so only the purge bypass deletes them. */
function purgerRegistre(lignes: string[]): void {
  const ids = lignes.filter((l) => /^[0-9a-f-]{36}$/.test(l));
  if (!ids.length) return;
  execFileSync('docker', ['exec', '-i', 'supabase_db_Lumecav', 'psql', '-U', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1'], {
    input: `begin;
      select set_config('app.purge', 'on', true);
      delete from public.mouvement where ligne_id in (${ids.map((i) => `'${i}'`).join(',')});
      commit;`,
    encoding: 'utf8',
  });
}

/** Signed grams of the Réception rows of one line, oldest first, and their net. */
async function receptions(ligne: string): Promise<{ lignes: number[]; net: number }> {
  const rows = await lire(`mouvement?select=quantite_g&type=eq.R%C3%A9ception&ligne_id=eq.${ligne}&order=n`);
  const lignes = rows.map((r) => Number(r.quantite_g));
  return { lignes, net: lignes.reduce((t, g) => t + g, 0) };
}

/** `version` is expected to move: see the file header. */
function sansVersion(r: Rangee): Rangee {
  const { version: _version, ...reste } = r;
  return reste;
}

/**
 * The shape of every test below. Snapshot, correct, undo, compare.
 * `retour()` is the real button, not a shortcut into app.appliquer_inverse, so the version
 * check and the journal check are exercised at the same time.
 */
async function allerRetour(chemin: string, correction: string, args: Rangee): Promise<void> {
  const avant = await uneRangee(chemin);
  await rpc(correction, args);
  await rpc('retour');
  const apres = await uneRangee(chemin);
  expect(sansVersion(apres)).toEqual(sansVersion(avant));
}

const CHECKLIST_OK = {
  graines: 'non', moisi: 'non', humidite: 'OK', nettoyer: 'non', branches: 'non',
  odeur: 'oui', odeurEcrasee: 'oui', desagregent: 'non', couleur: 'oui',
  identique: 'oui', smallbud: 'non', trim: 'non',
};
// One bad answer is enough to make verdict() return Litige, which is what i_corriger needs.
const CHECKLIST_LITIGE = { ...CHECKLIST_OK, graines: 'oui' };
// A new product answers eleven questions: "identique au lot précédent" has no previous lot.
const { identique: _identique, ...CHECKLIST_NEUF } = CHECKLIST_OK;

const PRIX = { '1': 12, '4': 11, '10': 10, '20': 9, '50': 8, '100': 7 };

beforeAll(async () => {
  let sonde: Response;
  try {
    sonde = await fetch(`${API}/rest/v1/profil?select=role&limit=1`, {
      headers: { apikey: ANON, Authorization: `Bearer ${ANON}` },
    });
  } catch (e) {
    throw new Error(
      `L'API locale ne répond pas sur ${API}. Démarrez la pile (supabase start) avant ce fichier. ${String(e)}`,
    );
  }
  // anon holds no privilege on profil since 0717, so 401 is the expected answer here and
  // still proves PostgREST is up; only a gateway error means the stack is incomplete.
  if (sonde.status >= 500) throw new Error(`L'API locale répond ${sonde.status} sur ${API}.`);

  const auth = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@lumecav.local', password: 'lumecav' }),
  });
  if (!auth.ok) throw new Error(`Connexion Admin refusée (${auth.status}).`);
  jeton = ((await auth.json()) as { access_token: string }).access_token;

  aujourdhui = await rpc<string>('aujourd_hui');

  const j = await lire('journal?select=id&order=id.desc&limit=1');
  journalAvant = Number(j[0]?.id ?? 0);
  const a = await lire('action_log?select=id&order=id.desc&limit=1');
  actionLogAvant = Number(a[0]?.id ?? 0);
  notificationsAvant = (await lire('notification?select=id')).map((n) => String(n.id));
  tachesAvant = (await lire('tache?select=id')).map((t) => String(t.id));
  nomsAvant = await lire('nom_propose?select=*');
  fournisseursAvant = await lire('fournisseur?select=*');
  referencesAvant = (await lire('reference?select=ref_cbdoo')).map((r) => String(r.ref_cbdoo));
}, 30_000);

afterAll(async () => {
  if (!jeton) return;

  // reception points at commande with no cascade, so it is detached first; deleting the
  // order then cascades to ligne and on to fiche_produit, which releases the ligne to
  // reception foreign key and lets the receptions go.
  await ecrireService(`reception?id=in.(${[rec1, rec2].filter(Boolean).join(',')})`, { cmd_id: null });
  purgerRegistre([l1, l2, l3]);
  await supprimer(`commande?id=eq.${CMD}`);
  if (rec1) await supprimer(`reception?id=eq.${rec1}`);
  if (rec2) await supprimer(`reception?id=eq.${rec2}`);

  const gardeNotif = notificationsAvant.length ? `id=not.in.(${notificationsAvant.join(',')})` : 'id=not.is.null';
  await supprimer(`notification?${gardeNotif}`);
  const gardeTache = tachesAvant.length ? `id=not.in.(${tachesAvant.join(',')})` : 'id=not.is.null';
  await supprimer(`tache?${gardeTache}`);
  await supprimer(`journal?id=gt.${journalAvant}`);
  await supprimer(`action_log?id=gt.${actionLogAvant}`);
  if (referencesAvant.length) {
    await supprimer(`reference?ref_cbdoo=not.in.(${referencesAvant.join(',')})`);
  }

  for (const n of nomsAvant) await ecrireService(`nom_propose?id=eq.${String(n.id)}`, n);
  for (const f of fournisseursAvant) await ecrireService(`fournisseur?id=eq.${String(f.id)}`, f);

  // The two id counters the run advanced, back to the values supabase/seed.sql assumes.
  await ecrireService('_compteur?cle=eq.commande_2026', { valeur: 13 });
  await ecrireService('_compteur?cle=eq.batch', { valeur: 142 });
  await supprimer('reception_seq?annee=not.is.null');
}, 30_000);

describe('tranche commandes (0200)', () => {
  it('c_corriger_fournisseur rend fournisseur_valide', async () => {
    await rpc('b1_creer', {
      p_mode: 'Devis',
      p_devis_fichier: 'devis_test.pdf',
      p_facture_fichier: null,
      p_fournisseur_lu: 'Green Valley',
      p_montant: 1000,
      p_iban_lu: 'FR76 3000 6000 0112 3456 7890 189',
      p_date_facture: null,
      p_illisible: false,
      p_lignes: [
        { ref_fournisseur: 'Amnesia', quantite_kg: 1, prix_achat_g: 0.45 },
        { ref_fournisseur: 'Gelato', quantite_kg: 1, prix_achat_g: 0.38 },
        { ref_fournisseur: 'GV-NOUVEAU', quantite_kg: 1, prix_achat_g: 0.4 },
      ],
      p_aujourdhui: aujourdhui,
    });
    await rpc('b2_fournisseur', { p_cmd_id: CMD, p_fournisseur_id: 'f1', p_aujourdhui: aujourdhui });

    const lg = await lire(`ligne?select=id,ref_fournisseur&cmd_id=eq.${CMD}`);
    l1 = String(lg.find((l) => l.ref_fournisseur === 'Amnesia')?.id);
    l2 = String(lg.find((l) => l.ref_fournisseur === 'Gelato')?.id);
    l3 = String(lg.find((l) => l.ref_fournisseur === 'GV-NOUVEAU')?.id);

    await allerRetour(`commande?select=*&id=eq.${CMD}`, 'c_corriger_fournisseur', {
      p_cmd_id: CMD,
      p_aujourdhui: aujourdhui,
    });
  });

  it('c_corriger_lignes rend lignes_validees', async () => {
    await rpc('b3_valider_lignes', { p_cmd_id: CMD, p_aujourdhui: aujourdhui });
    await allerRetour(`commande?select=*&id=eq.${CMD}`, 'c_corriger_lignes', {
      p_cmd_id: CMD,
      p_aujourdhui: aujourdhui,
    });
  });

  it('c_corriger_verif rend le statut, verifie_le et verifie_par', async () => {
    for (const cle of ['prix', 'tva', 'fournisseur', 'iban']) {
      await rpc('c_cocher', { p_cmd_id: CMD, p_cle: cle, p_val: true, p_aujourdhui: aujourdhui });
    }
    await rpc('c_verifie', { p_cmd_id: CMD, p_aujourdhui: aujourdhui });

    const avant = await uneRangee(`commande?select=*&id=eq.${CMD}`);
    expect(avant.verifie_le).not.toBeNull();

    await allerRetour(`commande?select=*&id=eq.${CMD}`, 'c_corriger_verif', {
      p_cmd_id: CMD,
      p_aujourdhui: aujourdhui,
    });
  });

  it('c_corriger_paiement rend les cinq colonnes commande et les deux colonnes ligne', async () => {
    await rpc('c_payer', {
      p_cmd_id: CMD,
      p_date_paiement: aujourdhui,
      p_preuve_virement: 'virement_test.pdf',
      p_aujourdhui: aujourdhui,
    });

    const avantCmd = await uneRangee(`commande?select=*&id=eq.${CMD}`);
    const avantLignes = await lire(`ligne?select=*&cmd_id=eq.${CMD}&order=ref_fournisseur`);
    expect(avantCmd.date_paiement).not.toBeNull();
    expect(avantCmd.livraison_attendue).not.toBeNull();

    await rpc('c_corriger_paiement', { p_cmd_id: CMD, p_aujourdhui: aujourdhui });
    await rpc('retour');

    const apresCmd = await uneRangee(`commande?select=*&id=eq.${CMD}`);
    expect(sansVersion(apresCmd)).toEqual(sansVersion(avantCmd));

    const apresLignes = await lire(`ligne?select=*&cmd_id=eq.${CMD}&order=ref_fournisseur`);
    expect(apresLignes.map(sansVersion)).toEqual(avantLignes.map(sansVersion));
  });

  it('c_corriger_expedition rend le statut, expedie_le et expedie_par', async () => {
    await rpc('c_expedier', {
      p_cmd_id: CMD,
      p_tracking: 'TRK-TEST',
      p_tracking_capture: null,
      p_aujourdhui: aujourdhui,
    });

    const avant = await uneRangee(`commande?select=*&id=eq.${CMD}`);
    expect(avant.statut).toBe('Expédié');
    expect(avant.expedie_le).not.toBeNull();

    await allerRetour(`commande?select=*&id=eq.${CMD}`, 'c_corriger_expedition', {
      p_cmd_id: CMD,
      p_aujourdhui: aujourdhui,
    });

    // The dead end the review reproduced: after the undo the order must be shippable
    // again, which means statut and expedie_le have to agree.
    const apres = await uneRangee(`commande?select=*&id=eq.${CMD}`);
    expect(apres.statut).toBe('Expédié');
    expect(apres.expedie_le).not.toBeNull();
  });
});

describe('tranche réception (0300)', () => {
  it('f_aucune_commande_corriger rend echantillons', async () => {
    rec1 = await rpc<string>('f_nouvelle');
    await rpc('f_video', { p_reception_id: rec1, p_demarrer: true });
    await rpc('f_video', { p_reception_id: rec1, p_demarrer: false });
    await rpc('f_aucune_commande', { p_reception_id: rec1 });
    await allerRetour(`reception?select=*&id=eq.${rec1}`, 'f_aucune_commande_corriger', {
      p_reception_id: rec1,
    });
  });

  it('relier_corriger rend cmd_id, et rend aussi le statut de la commande', async () => {
    rec2 = await rpc<string>('f_nouvelle');
    await rpc('f_photo_etiquette', {
      p_reception_id: rec2,
      p_photo: 'etq.jpg',
      p_lecture: 'GREEN VALLEY SAS',
      p_expediteur: 'GREEN VALLEY SAS',
      p_transporteur: 'GLS',
    });
    await rpc('f_video', { p_reception_id: rec2, p_demarrer: true });
    await rpc('f_video', { p_reception_id: rec2, p_demarrer: false });
    await rpc('relier', { p_reception_id: rec2, p_cmd_id: CMD });

    const avantRec = await uneRangee(`reception?select=*&id=eq.${rec2}`);
    const avantCmd = await uneRangee(`commande?select=*&id=eq.${CMD}`);
    expect(avantCmd.statut).toBe('Réception en cours');

    await rpc('relier_corriger', { p_reception_id: rec2 });
    await rpc('retour');

    expect(sansVersion(await uneRangee(`reception?select=*&id=eq.${rec2}`))).toEqual(
      sansVersion(avantRec),
    );
    // The half the old inverse dropped: the order walked back to Expédié and lost its
    // date_reception, and nothing put either back.
    expect(sansVersion(await uneRangee(`commande?select=*&id=eq.${CMD}`))).toEqual(
      sansVersion(avantCmd),
    );
  });

  it('h_corriger_controle rend le verdict, controle_le et motifs', async () => {
    // Step 79 is a hard gate on closing the order: a parcel that carried samples keeps
    // the order open until ech_evaluer runs, and it never runs here. Without it the first
    // h_valider_controle closes CMD-2026-014, because verifier_cloture aggregates the
    // lines with bool_and, which skips the NULL verdicts of the lines not yet controlled.
    // That aggregate is a defect of its own, reported in docs/fix-sql-wave5.md; this file
    // routes around it rather than depending on it.
    await rpc('g_ech', { p_reception_id: rec2, p_oui: true });
    await rpc('g_ech_nombre', { p_reception_id: rec2, p_nombre: 2 });
    await rpc('g_ech_photo', { p_reception_id: rec2, p_photo: 'echantillons.jpg' });
    await rpc('g_presence', { p_ligne_id: l1, p_valeur: 'présent' });
    await rpc('g_analyse', { p_ligne_id: l1, p_valeur: 'Reçue OK' });
    await rpc('h_pesee', { p_ligne_id: l1, p_reception_id: rec2, p_quantite_kg: 1.0 });
    await rpc('h_checklist', { p_ligne_id: l1, p_reponses: CHECKLIST_OK });
    await rpc('h_sachets', { p_ligne_id: l1, p_diff: 'non' });
    await rpc('h_photo', { p_ligne_id: l1, p_photo: 'produit1.jpg' });
    await rpc('h_valider_controle', { p_ligne_id: l1 });

    const avant = await uneRangee(`ligne?select=*&id=eq.${l1}`);
    expect(avant.pret_a_produire).toBe('Prêt à produire');

    await allerRetour(`ligne?select=*&id=eq.${l1}`, 'h_corriger_controle', { p_ligne_id: l1 });
  });

  it('h_corriger_controle puis Retour : la ligne compte une fois au registre, comme avant', async () => {
    // Validated (+1000), corrected (inverse -1000), the correction undone (+1000 again).
    expect(await receptions(l1)).toEqual({ lignes: [1000, -1000, 1000], net: 1000 });
  });

  it('i_corriger rend le verdict, litige_tranche_le et commentaire_lukasz', async () => {
    await rpc('g_presence', { p_ligne_id: l2, p_valeur: 'présent' });
    await rpc('g_analyse', { p_ligne_id: l2, p_valeur: 'Reçue OK' });
    await rpc('h_pesee', { p_ligne_id: l2, p_reception_id: rec2, p_quantite_kg: 1.0 });
    await rpc('h_checklist', { p_ligne_id: l2, p_reponses: CHECKLIST_LITIGE });
    await rpc('h_sachets', { p_ligne_id: l2, p_diff: 'non' });
    await rpc('h_photo', { p_ligne_id: l2, p_photo: 'produit2.jpg' });
    await rpc('h_valider_controle', { p_ligne_id: l2 });
    await rpc('i_trancher', {
      p_ligne_id: l2,
      p_decision: 'Prêt à produire',
      p_commentaire: 'accepté après échange fournisseur',
    });

    const avant = await uneRangee(`ligne?select=*&id=eq.${l2}`);
    expect(avant.litige_tranche_le).not.toBeNull();

    await allerRetour(`ligne?select=*&id=eq.${l2}`, 'i_corriger', { p_ligne_id: l2 });
  });

  it('i_corriger puis Retour : la ligne tranchée compte une fois au registre, comme avant', async () => {
    // Nothing while the dispute was open; ruled accepted (+1000), corrected, undone.
    expect(await receptions(l2)).toEqual({ lignes: [1000, -1000, 1000], net: 1000 });
  });
});

describe('tranche produits (0401)', () => {
  it('k_corriger_fiche rend statut_depuis et la Réf. CBDOO, pas seulement le statut', async () => {
    await rpc('g_presence', { p_ligne_id: l3, p_valeur: 'présent' });
    await rpc('g_analyse', { p_ligne_id: l3, p_valeur: 'Reçue OK' });
    await rpc('h_pesee', { p_ligne_id: l3, p_reception_id: rec2, p_quantite_kg: 1.0 });
    await rpc('h_checklist', { p_ligne_id: l3, p_reponses: CHECKLIST_NEUF });
    await rpc('h_sachets', { p_ligne_id: l3, p_diff: 'non' });
    await rpc('h_photo', { p_ligne_id: l3, p_photo: 'produit3.jpg' });
    await rpc('h_caracteristiques', {
      p_ligne_id: l3,
      p_caracteristiques: {
        odeur: 'citron', aspect: 'dense', gout: 'sucré', couleur: 'vert', taille: 'moyenne',
      },
    });
    await rpc('o_choisir', { p_ligne_id: l3, p_nom_id: 'n1' });
    await rpc('h_proposer_nom', { p_ligne_id: l3 });
    await rpc('k_nom_valide', { p_ligne_id: l3, p_ref_cbdoo: 'PURPLE HAZE' });

    const avantFiche = await uneRangee(`fiche_produit?select=*&ligne_id=eq.${l3}`);
    const avantLigne = await uneRangee(`ligne?select=*&id=eq.${l3}`);
    expect(avantFiche.statut).toBe('Nom validé');
    expect(avantLigne.ref_cbdoo).toBe('PURPLE HAZE');

    await rpc('k_corriger_fiche', { p_ligne_id: l3, p_cible: 'Caractéristiques remplies' });
    await rpc('retour');

    expect(sansVersion(await uneRangee(`fiche_produit?select=*&ligne_id=eq.${l3}`))).toEqual(
      sansVersion(avantFiche),
    );
    // The two halves the old inverse dropped: statut_depuis, which drives the orange
    // ageing threshold of src/domain/prix.ts, and the Réf. CBDOO the correction frees.
    expect(sansVersion(await uneRangee(`ligne?select=*&id=eq.${l3}`))).toEqual(
      sansVersion(avantLigne),
    );
  });

  it('k_corriger_fiche puis Retour : la Réf. CBDOO rendue compte une fois au registre, sous PURPLE HAZE', async () => {
    // No row before the name; named (+1000), the ref freed by the correction, given back by Retour.
    expect(await receptions(l3)).toEqual({ lignes: [1000, -1000, 1000], net: 1000 });
    const refs = await lire(`mouvement?select=ref_cbdoo&ligne_id=eq.${l3}`);
    expect([...new Set(refs.map((r) => r.ref_cbdoo))]).toEqual(['PURPLE HAZE']);
  });

  it('k_corriger_fiche depuis Fiche rédigée', async () => {
    await rpc('k_fiche_redigee', { p_ligne_id: l3, p_lien_wp: 'https://wp/ph', p_id_woo: '9001' });
    await allerRetour(`fiche_produit?select=*&ligne_id=eq.${l3}`, 'k_corriger_fiche', {
      p_ligne_id: l3,
      p_cible: 'Nom validé',
    });
  });

  it('k_corriger_fiche depuis Photos OK', async () => {
    await rpc('k_photos_ok', { p_ligne_id: l3 });
    await allerRetour(`fiche_produit?select=*&ligne_id=eq.${l3}`, 'k_corriger_fiche', {
      p_ligne_id: l3,
      p_cible: 'Fiche rédigée',
    });
  });

  it('k_corriger_prix_proposes rend prix_etat', async () => {
    await rpc('k_proposer_prix', { p_ligne_id: l3, p_prix: PRIX });
    const avant = await uneRangee(`fiche_produit?select=*&ligne_id=eq.${l3}`);
    expect(avant.prix_etat).toBe('proposé');

    await allerRetour(`fiche_produit?select=*&ligne_id=eq.${l3}`, 'k_corriger_prix_proposes', {
      p_ligne_id: l3,
    });
  });

  it('k_corriger_prix_valides rend prix_etat, prix_valide_par et prix_date', async () => {
    await rpc('k_valider_prix', { p_ligne_id: l3, p_prix: PRIX });
    const avant = await uneRangee(`fiche_produit?select=*&ligne_id=eq.${l3}`);
    expect(avant.prix_etat).toBe('validé');
    expect(avant.prix_valide_par).not.toBeNull();

    await allerRetour(`fiche_produit?select=*&ligne_id=eq.${l3}`, 'k_corriger_prix_valides', {
      p_ligne_id: l3,
    });
  });
});
