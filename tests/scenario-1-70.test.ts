/**
 * tests/scenario-1-70.test.ts
 *
 * Scenario bout-en-bout etapes 1-70 : phases A (commande/paiement) et B (reception/QC).
 * Fixture : devis_gv, Green Valley, Amnesia 10 kg (existant) + Lemon Haze 5 kg (nouveau).
 *
 * Corrections v2 :
 *   - Statuts DB en UTF-8 avec accents complets (Devis recu -> Devis recu avec cedille).
 *   - Batch assigne par c_payer (migration 0200 l.868/875), pas b3_valider_lignes.
 *   - g_presence : valeurs DB = "present" ou "absent" avec accents dans la migration 0300.
 *   - g_analyse : "Recue OK" avec cedille sur le c.
 *   - i_trancher : "Pret a produire" avec accents.
 *   - Nouveau produit LH : h_proposer_nom (pas h_valider_controle qui leve "Reserve aux produits deja en ligne").
 *   - Permissions : RAISE EXCEPTION P0001 -> HTTP 400 (pas 403).
 *
 * Stock pipeline v10 (migrations 0725 a 0727) : le registre Mouvements ne s'ecrit plus aux
 * etiquettes. Une seule ligne Reception par ligne de commande, de quantite_recue_kg x 1000 g,
 * quand la ligne est Pret a produire avec sa Ref. CBDOO (controle valide, litige tranche
 * accepte, ou nom valide pour un nouveau produit). Les etapes 48, 50, 62, 69 et 74 le verifient.
 */

import { beforeAll, describe, expect, it } from 'vitest';

const API = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.LUMECAV_API ?? 'http://127.0.0.1:54321';
const ANON =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

type Role = 'Lukasz' | 'Karol' | 'LUMECAV' | 'Gauthier';

const COMPTE: Record<Role, string> = {
  Lukasz: 'lukasz@lumecav.local',
  Karol: 'karol@lumecav.local',
  LUMECAV: 'lumecav@lumecav.local',
  Gauthier: 'gauthier@lumecav.local',
};

function hdr(jeton: string): Record<string, string> {
  return { apikey: ANON, Authorization: `Bearer ${jeton}` };
}
function sv(): Record<string, string> {
  return { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` };
}

async function connexion(role: Role): Promise<string> {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: COMPTE[role], password: 'lumecav' }),
  });
  if (!r.ok) throw new Error(`Connexion refusee ${role} (${r.status})`);
  const { access_token } = (await r.json()) as { access_token: string };
  return access_token;
}

async function rpc<T = void>(jeton: string, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(`${API}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { ...hdr(jeton), 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`RPC ${fn} (${r.status}): ${await r.text()}`);
  const text = await r.text();
  return (text ? JSON.parse(text) : null) as T;
}

async function rpc_statut(jeton: string, fn: string, args: Record<string, unknown> = {}): Promise<number> {
  const r = await fetch(`${API}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { ...hdr(jeton), 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  return r.status;
}

/** Les lignes Reception d'une ligne de commande au registre, "<ref> <grammes>", dans l'ordre. */
async function registre(ligneId: string): Promise<string[]> {
  const r = await fetch(`${API}/rest/v1/mouvement?select=ref_cbdoo,quantite_g,type&ligne_id=eq.${ligneId}&order=n`, { headers: sv() });
  if (!r.ok) throw new Error(`GET(sv) mouvement (${r.status}): ${await r.text()}`);
  const rows = (await r.json()) as { ref_cbdoo: string; quantite_g: number; type: string }[];
  return rows.map((m) => `${m.type} ${m.ref_cbdoo} ${m.quantite_g}`);
}

async function lire_sv<T>(chemin: string): Promise<T[]> {
  const r = await fetch(`${API}/rest/v1/${chemin}`, { headers: sv() });
  if (!r.ok) throw new Error(`GET(sv) ${chemin} (${r.status}): ${await r.text()}`);
  return r.json() as Promise<T[]>;
}

async function lire<T>(jeton: string, chemin: string): Promise<T[]> {
  const r = await fetch(`${API}/rest/v1/${chemin}`, { headers: hdr(jeton) });
  if (!r.ok) throw new Error(`GET ${chemin} (${r.status}): ${await r.text()}`);
  return r.json() as Promise<T[]>;
}

async function taches_ouvertes(cmdId: string, pour?: string) {
  let q = `tache?cmd_id=eq.${cmdId}&ouverte=eq.true&select=pour,titre,type,ligne_id`;
  if (pour) q += `&pour=eq.${encodeURIComponent(pour)}`;
  return lire_sv<{ pour: string; titre: string; type: string; ligne_id: string | null }>(q);
}

async function cmd_statut(cmdId: string) {
  const rows = await lire_sv<{ statut: string; livraison_attendue: string | null; fournisseur_id: string | null; lignes_validees: boolean }>(
    `commande?id=eq.${cmdId}&select=statut,livraison_attendue,fournisseur_id,lignes_validees`,
  );
  if (!rows.length) throw new Error(`Commande ${cmdId} introuvable`);
  return rows[0]!;
}

let L = '', K = '', M = '', G = '';
let cmdId = '', recId = '', ligneAmnesiaId = '', ligneLemonHazeId = '';

beforeAll(async () => {
  [L, K, M, G] = await Promise.all([connexion('Lukasz'), connexion('Karol'), connexion('LUMECAV'), connexion('Gauthier')]);
}, 20000);

// No cleanup on purpose: the order, parcel, bags and tasks cannot be deleted without
// unwinding a dozen foreign keys. Run on a freshly reset database and reset afterwards.


// ===================================================================
// Phase A
// ===================================================================

describe('Phase A : commande et paiement', () => {

  it('etape 3 - b1_creer cree la commande avec statut Devis recu', async () => {
    cmdId = await rpc<string>(L, 'b1_creer', {
      p_mode: 'Devis', p_devis_fichier: 'Devis_GreenValley_2026-014.pdf', p_facture_fichier: null,
      p_fournisseur_lu: 'Green Valley', p_montant: 7000, p_iban_lu: 'FR76 3000 6000 0112 3456 7890 189',
      p_date_facture: null, p_illisible: false,
      p_lignes: [
        { ref_fournisseur: 'Amnesia', quantite_kg: 10, prix_achat_g: 0.45 },
        { ref_fournisseur: 'Lemon Haze', quantite_kg: 5, prix_achat_g: 0.5 },
      ],
    });
    expect(cmdId).toMatch(/^CMD-\d{4}-\d{3,}$/);
    const cmd = await cmd_statut(cmdId);
    expect(cmd.statut).toBe('Devis re\u00e7u');
    // The quote fixture's supplier name matches the Green Valley record (walkthrough step 5).
    expect(cmd.fournisseur_id).toBe('f1');
  });

  it('etape 5 - b2_fournisseur associe Green Valley (f1) et recalcule les lignes', async () => {
    await rpc(L, 'b2_fournisseur', { p_cmd_id: cmdId, p_fournisseur_id: 'f1' });
    const cmd = await cmd_statut(cmdId);
    expect(cmd.fournisseur_id).toBe('f1');
    const lignes = await lire_sv<{ id: string; ref_fournisseur: string; nouveau: string; categorie: string }>(
      `ligne?cmd_id=eq.${cmdId}&select=id,ref_fournisseur,nouveau,categorie&order=ref_fournisseur`,
    );
    expect(lignes).toHaveLength(2);
    const amnesia = lignes.find((l) => l.ref_fournisseur === 'Amnesia')!;
    const lemon = lignes.find((l) => l.ref_fournisseur === 'Lemon Haze')!;
    expect(amnesia.nouveau).toBe('non');
    expect(lemon.nouveau).toBe('oui');
    expect(amnesia.categorie).toBe('Cher');
    ligneAmnesiaId = amnesia.id;
    ligneLemonHazeId = lemon.id;
  });

  it('etape 6 - b3_valider_lignes reste en Devis recu et cree la tache Karol', async () => {
    await rpc(L, 'b3_valider_lignes', { p_cmd_id: cmdId });
    const cmd = await cmd_statut(cmdId);
    expect(cmd.statut).toBe('Devis re\u00e7u');
    expect(cmd.lignes_validees).toBe(true);
    expect((await taches_ouvertes(cmdId, 'Karol')).length).toBeGreaterThanOrEqual(1);
  });

  it('etape 9 detour - c_signaler cree tache Lukasz (3 cases cochees, IBAN signale)', async () => {
    await rpc(K, 'c_cocher', { p_cmd_id: cmdId, p_cle: 'prix', p_val: true });
    await rpc(K, 'c_cocher', { p_cmd_id: cmdId, p_cle: 'tva', p_val: true });
    await rpc(K, 'c_cocher', { p_cmd_id: cmdId, p_cle: 'fournisseur', p_val: true });
    await rpc(K, 'c_signaler', { p_cmd_id: cmdId, p_case_en_cause: 'iban', p_commentaire: 'IBAN a verifier' });
    expect((await taches_ouvertes(cmdId, 'Lukasz')).length).toBeGreaterThanOrEqual(1);
  });

  it('etape 10 detour - c_debloquer ferme tache Lukasz et cree tache Karol re-verifier', async () => {
    const avant = (await taches_ouvertes(cmdId, 'Lukasz')).length;
    await rpc(L, 'c_debloquer', { p_cmd_id: cmdId, p_corrige: 'IBAN corrige' });
    expect((await taches_ouvertes(cmdId, 'Lukasz')).length).toBeLessThan(avant);
    expect((await taches_ouvertes(cmdId, 'Karol')).length).toBeGreaterThanOrEqual(1);
  });

  it('etape 9 retour - c_cocher 4 cases + c_verifie -> Verifie, tache Karol fermee', async () => {
    await rpc(K, 'c_cocher', { p_cmd_id: cmdId, p_cle: 'prix', p_val: true });
    await rpc(K, 'c_cocher', { p_cmd_id: cmdId, p_cle: 'tva', p_val: true });
    await rpc(K, 'c_cocher', { p_cmd_id: cmdId, p_cle: 'fournisseur', p_val: true });
    await rpc(K, 'c_cocher', { p_cmd_id: cmdId, p_cle: 'iban', p_val: true });
    await rpc(K, 'c_verifie', { p_cmd_id: cmdId });
    expect((await cmd_statut(cmdId)).statut).toBe('V\u00e9rifi\u00e9');
    expect((await taches_ouvertes(cmdId, 'Karol')).length).toBe(0);
  });

  it('etape 13-14 - c_payer -> Paye, livraison_attendue = paiement + 7 j', async () => {
    await rpc(K, 'c_payer', { p_cmd_id: cmdId, p_date_paiement: '2026-09-13', p_preuve_virement: 'preuve.pdf' });
    const cmd = await cmd_statut(cmdId);
    expect(cmd.statut).toBe('Pay\u00e9');
    expect(cmd.livraison_attendue).toBe('2026-09-20');
  });

  // Batch est assigne par c_payer (migration 0200 l.868/875), pas b3_valider_lignes
  it('etape 16 - apres c_payer : Amnesia batch=142B ref_cbdoo=AMNESIA, LH ref_cbdoo=null (migration 0711)', async () => {
    const lignes = await lire_sv<{ ref_fournisseur: string; batch: string | null; ref_cbdoo: string | null }>(
      `ligne?cmd_id=eq.${cmdId}&select=ref_fournisseur,batch,ref_cbdoo`,
    );
    const amnesia = lignes.find((l) => l.ref_fournisseur === 'Amnesia')!;
    const lemon = lignes.find((l) => l.ref_fournisseur === 'Lemon Haze')!;
    expect(amnesia.batch).toBe('142B');
    expect(amnesia.ref_cbdoo).toBe('AMNESIA');
    expect(lemon.ref_cbdoo).toBeNull();
    expect(lemon.batch).toBeTruthy();
  });

  it('etape 18 - c_expedier -> Expedie', async () => {
    await rpc(K, 'c_expedier', { p_cmd_id: cmdId, p_tracking: 'XY123456789FR', p_tracking_capture: null });
    expect((await cmd_statut(cmdId)).statut).toBe('Exp\u00e9di\u00e9');
  });

  it('etape 18 - aucune tache LUMECAV par c_expedier (toast incorrect, comportement conforme spec)', async () => {
    expect((await taches_ouvertes(cmdId, 'LUMECAV')).length).toBe(0);
  });

  it('etape 22 detour - c_facture ecart cree taches Karol et Lukasz', async () => {
    await rpc(K, 'c_facture', { p_cmd_id: cmdId, p_variante: 'ecart' });
    expect((await taches_ouvertes(cmdId, 'Karol')).length).toBeGreaterThanOrEqual(1);
    expect((await taches_ouvertes(cmdId, 'Lukasz')).length).toBeGreaterThanOrEqual(1);
  });

  it('etape 22 detour - c_facture conforme ferme les taches ecart', async () => {
    await rpc(K, 'c_facture', { p_cmd_id: cmdId, p_variante: 'conforme' });
    expect((await taches_ouvertes(cmdId, 'Lukasz')).length).toBe(0);
    expect((await taches_ouvertes(cmdId, 'Karol')).length).toBe(0);
  });

  it('permission - LUMECAV ne peut pas appeler b1_creer (400 ou 403)', async () => {
    const s = await rpc_statut(M, 'b1_creer', {
      p_mode: 'Devis', p_devis_fichier: 'x.pdf', p_facture_fichier: null,
      p_fournisseur_lu: 'X', p_montant: 100, p_iban_lu: 'x',
      p_date_facture: null, p_illisible: false, p_lignes: [],
    });
    expect([400, 403]).toContain(s);
  });

  it('permission - Gauthier ne peut pas appeler c_verifie (400 ou 403)', async () => {
    expect([400, 403]).toContain(await rpc_statut(G, 'c_verifie', { p_cmd_id: cmdId }));
  });
});

// ===================================================================
// Phase B
// ===================================================================

describe('Phase B : reception et controle qualite', () => {

  it('etape 26 - f_nouvelle cree une reception', async () => {
    recId = await rpc<string>(M, 'f_nouvelle', {});
    expect(recId).toMatch(/^REC-\d{4}-\d{3,}$/);
  });

  it('etape 27-29 - f_photo_etiquette detecte Green Valley', async () => {
    await rpc(M, 'f_photo_etiquette', {
      p_reception_id: recId, p_photo: 'etiquette_gv.jpg', p_lecture: 'ok',
      p_expediteur: 'GREEN VALLEY SAS', p_transporteur: 'CHRONOPOST',
    });
    const rows = await lire_sv<{ fournisseur_id: string | null }>(`reception?id=eq.${recId}&select=fournisseur_id`);
    expect(rows[0]!.fournisseur_id).toBe('f1');
  });

  it('etape 33 - f_video demarrer + arreter', async () => {
    await rpc(M, 'f_video', { p_reception_id: recId, p_demarrer: true });
    await rpc(M, 'f_video', { p_reception_id: recId, p_demarrer: false });
    const rows = await lire_sv<{ video: string | null }>(`reception?id=eq.${recId}&select=video`);
    expect(rows[0]!.video).toBeTruthy();
  });

  it('etape 31 - relier -> Reception en cours', async () => {
    await rpc(M, 'relier', { p_reception_id: recId, p_cmd_id: cmdId });
    expect((await cmd_statut(cmdId)).statut).toBe('R\u00e9ception en cours');
  });

  it('etape 37 - g_ech false', async () => {
    await rpc(M, 'g_ech', { p_reception_id: recId, p_oui: false });
  });

  it('etape 35 detour - g_presence absent sur Amnesia cree tache Lukasz', async () => {
    await rpc(M, 'g_presence', { p_ligne_id: ligneAmnesiaId, p_valeur: 'absent' });
    expect((await taches_ouvertes(cmdId, 'Lukasz')).some((t) => t.ligne_id === ligneAmnesiaId)).toBe(true);
  });

  it('etape 35 detour - g_presence present sur Amnesia ferme la tache absent', async () => {
    const avant = (await taches_ouvertes(cmdId, 'Lukasz')).length;
    await rpc(M, 'g_presence', { p_ligne_id: ligneAmnesiaId, p_valeur: 'pr\u00e9sent' });
    const apres = await taches_ouvertes(cmdId, 'Lukasz');
    expect(apres.filter((t) => t.ligne_id === ligneAmnesiaId).length).toBe(0);
    expect(apres.length).toBeLessThan(avant);
  });

  it('etape 35 - g_presence present sur Lemon Haze', async () => {
    await rpc(M, 'g_presence', { p_ligne_id: ligneLemonHazeId, p_valeur: 'pr\u00e9sent' });
    const lignes = await lire_sv<{ presence: string | null }>(`ligne?cmd_id=eq.${cmdId}&select=presence`);
    expect(lignes.every((l) => l.presence === 'pr\u00e9sent')).toBe(true);
  });

  it('etape 38 - g_analyse Amnesia Recue OK, LH Manquante -> tache Karol pour LH', async () => {
    await rpc(M, 'g_analyse', { p_ligne_id: ligneAmnesiaId, p_valeur: 'Re\u00e7ue OK' });
    await rpc(M, 'g_analyse', { p_ligne_id: ligneLemonHazeId, p_valeur: 'Manquante' });
    expect((await taches_ouvertes(cmdId, 'Karol')).some((t) => t.ligne_id === ligneLemonHazeId)).toBe(true);
  });

  it('etape 39 - g_analyse_fichier Amnesia', async () => {
    await rpc(M, 'g_analyse_fichier', { p_ligne_id: ligneAmnesiaId, p_fichier: 'analyse_amnesia.pdf' });
  });

  it('etape 40 - h_pesee Amnesia 10 kg', async () => {
    await rpc(M, 'h_pesee', { p_ligne_id: ligneAmnesiaId, p_reception_id: recId, p_quantite_kg: 10, p_correction: false });
    const rows = await lire_sv<{ quantite_recue_kg: number }>(`ligne?id=eq.${ligneAmnesiaId}&select=quantite_recue_kg`);
    expect(rows[0]!.quantite_recue_kg).toBe(10);
  });

  it('etape 43 detour - h_checklist Amnesia graines=oui -> Litige attendu', async () => {
    await rpc(M, 'h_checklist', {
      p_ligne_id: ligneAmnesiaId,
      p_reponses: {
        graines: 'oui', moisi: 'non', humidite: 'OK', nettoyer: 'non', branches: 'non',
        odeur: 'oui', odeurEcrasee: 'oui', desagregent: 'non', couleur: 'oui',
        identique: 'oui', smallbud: 'non', trim: 'non',
      },
      p_correction: false,
    });
  });

  it('etape 44 - h_sachets Amnesia non', async () => {
    await rpc(M, 'h_sachets', { p_ligne_id: ligneAmnesiaId, p_diff: 'non', p_commentaire: null, p_correction: false });
  });

  it('etape 45 - h_photo Amnesia', async () => {
    await rpc(M, 'h_photo', { p_ligne_id: ligneAmnesiaId, p_photo: 'photo_amnesia.jpg' });
  });

  it('etape 46 - h_valider_controle Amnesia (existant) -> Litige + tache Lukasz', async () => {
    await rpc(M, 'h_valider_controle', { p_ligne_id: ligneAmnesiaId });
    const rows = await lire_sv<{ pret_a_produire: string }>(`ligne?id=eq.${ligneAmnesiaId}&select=pret_a_produire`);
    expect(rows[0]!.pret_a_produire).toBe('Litige');
    expect((await taches_ouvertes(cmdId, 'Lukasz')).some((t) => t.ligne_id === ligneAmnesiaId)).toBe(true);
  });

  it('etape 48 - i_trancher Pret a produire -> pret=Pret, grammage=250, tache LUMECAV', async () => {
    await rpc(L, 'i_trancher', { p_ligne_id: ligneAmnesiaId, p_decision: 'Pr\u00eat \u00e0 produire', p_commentaire: null });
    const rows = await lire_sv<{ pret_a_produire: string; grammage_sachet: number }>(
      `ligne?id=eq.${ligneAmnesiaId}&select=pret_a_produire,grammage_sachet`,
    );
    expect(rows[0]!.pret_a_produire).toBe('Pr\u00eat \u00e0 produire');
    expect(rows[0]!.grammage_sachet).toBe(250);
    expect((await taches_ouvertes(cmdId, 'LUMECAV')).some((t) => t.ligne_id === ligneAmnesiaId)).toBe(true);
  });

  it('etape 48 - le litige tranche accepte ecrit une ligne Reception de 10 000 g (stock v10)', async () => {
    expect(await registre(ligneAmnesiaId)).toEqual(['R\u00e9ception AMNESIA 10000']);
  });

  // Spec etape 48 : Karol n'entre dans la boucle que pour un Retour fournisseur. Le toast
  // "taches dans le Mon poste de LUMECAV et Karol" est copie tel quel de la maquette.
  it('etape 48 - Pret a produire ne cree aucune tache pour Karol (spec)', async () => {
    expect((await taches_ouvertes(cmdId, 'Karol')).some((t) => t.ligne_id === ligneAmnesiaId)).toBe(false);
  });

  it('etape 50 - j_imprimer Amnesia -> 40 sachets (10 kg / 250 g)', async () => {
    await rpc(M, 'j_imprimer', { p_ligne_id: ligneAmnesiaId });
    expect((await lire_sv<{ id: string }>(`sachet?ligne_id=eq.${ligneAmnesiaId}&select=id`))).toHaveLength(40);
  });

  it("etape 50 - les etiquettes n'ecrivent aucune ligne de registre (stock v10)", async () => {
    expect(await registre(ligneAmnesiaId)).toEqual(['R\u00e9ception AMNESIA 10000']);
  });

  it('etape 52 - j_etiquettes_collees Amnesia', async () => {
    await rpc(M, 'j_etiquettes_collees', { p_ligne_id: ligneAmnesiaId });
    const rows = await lire_sv<{ etiquettes_imprimees: string | null }>(`ligne?id=eq.${ligneAmnesiaId}&select=etiquettes_imprimees`);
    expect(rows[0]!.etiquettes_imprimees).not.toBeNull();
  });

  it('etape 53 - h_pesee Lemon Haze 5 kg', async () => {
    await rpc(M, 'h_pesee', { p_ligne_id: ligneLemonHazeId, p_reception_id: recId, p_quantite_kg: 5, p_correction: false });
    const rows = await lire_sv<{ quantite_recue_kg: number }>(`ligne?id=eq.${ligneLemonHazeId}&select=quantite_recue_kg`);
    expect(rows[0]!.quantite_recue_kg).toBe(5);
  });

  it('etape 56 - h_checklist LH 11 questions (sans identique)', async () => {
    await rpc(M, 'h_checklist', {
      p_ligne_id: ligneLemonHazeId,
      p_reponses: {
        graines: 'non', moisi: 'non', humidite: 'OK', nettoyer: 'non', branches: 'non',
        odeur: 'oui', odeurEcrasee: 'oui', desagregent: 'non', couleur: 'oui', smallbud: 'non', trim: 'non',
      },
      p_correction: false,
    });
  });

  it('etape 57 - h_sachets LH non', async () => {
    await rpc(M, 'h_sachets', { p_ligne_id: ligneLemonHazeId, p_diff: 'non', p_commentaire: null, p_correction: false });
  });

  it('etape 58 - h_photo LH', async () => {
    await rpc(M, 'h_photo', { p_ligne_id: ligneLemonHazeId, p_photo: 'photo_lemon_haze.jpg' });
  });

  it('etape 59 - h_caracteristiques LH', async () => {
    await rpc(M, 'h_caracteristiques', {
      p_ligne_id: ligneLemonHazeId,
      p_caracteristiques: { odeur: 'citronnee', aspect: 'dense', gout: 'agrume', couleur: 'vert clair', taille: 'moyenne' },
    });
  });

  it('etape 61 - o_choisir Mango Kush (n2)', async () => {
    await rpc(M, 'o_choisir', { p_ligne_id: ligneLemonHazeId, p_nom_id: 'n2' });
    const rows = await lire_sv<{ nom_propose_id: string }>(`ligne?id=eq.${ligneLemonHazeId}&select=nom_propose_id`);
    expect(rows[0]!.nom_propose_id).toBe('n2');
  });

  // Nouveau produit : h_proposer_nom (h_valider_controle leve "Reserve aux produits deja en ligne" si nouveau=oui)
  it('etape 62 - h_proposer_nom LH -> Pret a produire + fiche Caracteristiques remplies + tache Gauthier', async () => {
    await rpc(M, 'h_proposer_nom', { p_ligne_id: ligneLemonHazeId });
    const rows = await lire_sv<{ pret_a_produire: string; grammage_sachet: number }>(
      `ligne?id=eq.${ligneLemonHazeId}&select=pret_a_produire,grammage_sachet`,
    );
    expect(rows[0]!.pret_a_produire).toBe('Pr\u00eat \u00e0 produire');
    expect(rows[0]!.grammage_sachet).toBe(250);
    const fiches = await lire_sv<{ statut: string }>(`fiche_produit?ligne_id=eq.${ligneLemonHazeId}&select=statut`);
    expect(fiches).toHaveLength(1);
    expect(fiches[0]!.statut).toBe('Caract\u00e9ristiques remplies');
    // 0743: the thread only exists once Slack is live and its first message delivered.
    const j63 = await lire_sv<{ nouvelle: string }>(`journal?ligne_id=eq.${ligneLemonHazeId}&col=eq.63&select=nouvelle`);
    expect(j63.map((j) => j.nouvelle)).toEqual(['Caract\u00e9ristiques remplies, thread Slack produit demand\u00e9']);
    expect((await taches_ouvertes(cmdId, 'Gauthier')).some((t) => t.ligne_id === ligneLemonHazeId)).toBe(true);
    expect((await taches_ouvertes(cmdId, 'Lukasz')).filter((t) => t.ligne_id === ligneLemonHazeId).length).toBe(0);
  });

  it('etape 62 - nouveau produit sans Ref. CBDOO : aucune ligne Reception encore (stock v10)', async () => {
    expect(await registre(ligneLemonHazeId)).toEqual([]);
  });

  it('etape 69 - avant validation du nom, ref_cbdoo est null (migration 0711)', async () => {
    const rows = await lire_sv<{ ref_cbdoo: string | null }>(`ligne?id=eq.${ligneLemonHazeId}&select=ref_cbdoo`);
    expect(rows[0]!.ref_cbdoo).toBeNull();
  });

  it('etape 69 - j_attendre_nom -> attend_nom=true, 0 sachets', async () => {
    await rpc(M, 'j_attendre_nom', { p_ligne_id: ligneLemonHazeId });
    expect((await lire_sv<{ id: string }>(`sachet?ligne_id=eq.${ligneLemonHazeId}&select=id`))).toHaveLength(0);
    const rows = await lire_sv<{ attend_nom: boolean }>(`ligne?id=eq.${ligneLemonHazeId}&select=attend_nom`);
    expect(rows[0]!.attend_nom).toBe(true);
  });

  it('etape 74 - k_nom_valide Gauthier -> ref_cbdoo=MANGO KUSH, fiche=Nom valide', async () => {
    await rpc(G, 'k_nom_valide', { p_ligne_id: ligneLemonHazeId, p_ref_cbdoo: 'MANGO KUSH' });
    const rows = await lire_sv<{ ref_cbdoo: string }>(`ligne?id=eq.${ligneLemonHazeId}&select=ref_cbdoo`);
    expect(rows[0]!.ref_cbdoo).toBe('MANGO KUSH');
    const fiches = await lire_sv<{ statut: string }>(`fiche_produit?ligne_id=eq.${ligneLemonHazeId}&select=statut`);
    expect(fiches[0]!.statut).toBe('Nom valid\u00e9');
  });

  it('etape 74 - le nom valide ecrit la ligne Reception de 5 000 g sous MANGO KUSH (stock v10)', async () => {
    expect(await registre(ligneLemonHazeId)).toEqual(['R\u00e9ception MANGO KUSH 5000']);
  });

  // Spec etape 74 : la tache "choisir le nom" se ferme et une tache "Fiche a rediger" s'ouvre.
  it('etape 74 - la tache nom de Gauthier se ferme, Fiche a rediger est creee', async () => {
    const t = (await taches_ouvertes(cmdId, 'Gauthier')).filter((x) => x.ligne_id === ligneLemonHazeId);
    expect(t.filter((x) => x.type === 'nom')).toHaveLength(0);
    expect(t.some((x) => x.titre.startsWith('Fiche à rédiger'))).toBe(true);
  });

  it('etape 69 suite - j_imprimer LH apres validation -> 20 sachets avec ref_cbdoo', async () => {
    await rpc(M, 'j_imprimer', { p_ligne_id: ligneLemonHazeId });
    expect((await lire_sv<{ id: string }>(`sachet?ligne_id=eq.${ligneLemonHazeId}&select=id`))).toHaveLength(20);
    expect(await registre(ligneLemonHazeId)).toEqual(['R\u00e9ception MANGO KUSH 5000']);
  });

  it('etape 70 - j_etiquettes_collees LH', async () => {
    await rpc(M, 'j_etiquettes_collees', { p_ligne_id: ligneLemonHazeId });
    const rows = await lire_sv<{ etiquettes_imprimees: string | null }>(`ligne?id=eq.${ligneLemonHazeId}&select=etiquettes_imprimees`);
    expect(rows[0]!.etiquettes_imprimees).not.toBeNull();
  });

  it('fin etape 70 - commande toujours en Reception en cours', async () => {
    expect((await cmd_statut(cmdId)).statut).toBe('R\u00e9ception en cours');
  });

  // Permissions : RAISE EXCEPTION sans errcode -> P0001 -> HTTP 400
  it('permission - Gauthier ne peut pas appeler h_pesee (400)', async () => {
    expect(await rpc_statut(G, 'h_pesee', { p_ligne_id: ligneLemonHazeId, p_reception_id: recId, p_quantite_kg: 5, p_correction: false })).toBe(400);
  });

  it('permission - Karol ne peut pas appeler k_nom_valide (400)', async () => {
    expect(await rpc_statut(K, 'k_nom_valide', { p_ligne_id: ligneLemonHazeId, p_ref_cbdoo: 'TENTATIVE' })).toBe(400);
  });

  it('permission - LUMECAV lit ligne via ligne_lisible (vue RLS) mais pas directement', async () => {
    const viaVue = await lire<{ id: string }>(M, `ligne_lisible?cmd_id=eq.${cmdId}&select=id`);
    const direct = await lire<{ id: string }>(M, `ligne?cmd_id=eq.${cmdId}&select=id`);
    expect(viaVue.length).toBeGreaterThan(0);
    expect(direct.length).toBe(0);
  });
});
