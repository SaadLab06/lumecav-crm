/**
 * deploy/n8n/workflows/ventes-export.json, the n8n half of LU-13 (gap P0-6, wave 14,
 * docs/wave14/woo.md). No n8n here: the file is read as data, its chain and switches are
 * pinned, and its three Code nodes run on synthetic WooCommerce orders
 * (tests/fixtures/woo/commandes-exportees.json) the way n8n runs them.
 *
 * What must hold: shipped inactive and in mode 'arret'; no secret in the file; only orders
 * WooCommerce marks exported, not yet exported at J0 (premiere_commande and exportees_avant_j0),
 * any status since; grams read as integers (g or kg) and never guessed; a bad line keeps its
 * whole order out; duplicate lines summed; non-stock products dropped; lots of 500 orders at
 * most; a read that may have been cut is a failure; the CRM called only in mode 'actif'; a
 * failure never answers 200.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { codeDe, executerCode, fixture, lireWorkflow, noeud, suite } from './fixtures/woo/n8n';

const { brut, wf } = lireWorkflow('ventes-export.json');
const commandes = JSON.parse(fixture('commandes-exportees.json')) as Record<string, unknown>[];

const REGLAGES_ESSAI = {
  mode: 'actif',
  boutique: 'https://cbdoo.fr',
  marqueur_cle: 'export_etat',
  marqueur_valeur: '',
  premiere_commande: 48200,
  exportees_avant_j0: [] as string[],
  fenetre_jours: 30,
  ids_ignores: ['999'],
  cle_grammes: '',
  via_webhook: false,
  arret: false,
};

interface Lot {
  etape: string;
  echec?: string;
  lues: number;
  commandes: { commande: string; lignes: Record<string, unknown>[] }[];
  erreurs: { commande: string; raison: string }[];
  ignorees: number;
  hors_champ: number;
  lot: number;
  lots: number;
}

/** Every item Normaliser emits (one per lot of orders). */
function normaliserTout(reglages: Record<string, unknown>, entree: unknown[] = commandes) {
  return executerCode(codeDe(wf, 'Normaliser'), entree, { Réglages: [reglages] }) as unknown as Lot[];
}

function normaliser(reglages: Record<string, unknown>, entree: unknown[] = commandes) {
  return normaliserTout(reglages, entree)[0] as Lot;
}

/** A marked order with one 20 g line, numbered from 60000. */
const commandeSimple = (i: number) => ({
  id: 60000 + i, number: String(60000 + i), status: 'processing', meta_data: [{ key: 'export_etat', value: 'oui' }],
  line_items: [{ product_id: 501, quantity: 1, name: 'x', meta_data: [{ key: 'pa_poids', value: '20-g', display_value: '20 g' }] }],
});

/** Réglages with its REGLAGES constant replaced, the way Saad edits it in the n8n editor. */
function reglages(valeurs: Record<string, unknown>, via_webhook = false) {
  const src = codeDe(wf, 'Réglages').replace(/const REGLAGES = \{[\s\S]*?\n\};/, 'const REGLAGES = ' + JSON.stringify(valeurs) + ';');
  expect(src).toContain(JSON.stringify(valeurs));
  const [s] = executerCode(src, [via_webhook ? { via_webhook: true } : {}]);
  return s as Record<string, unknown>;
}

describe('ventes-export.json : forme', () => {
  it('se lit, est livré inactif, fuseau Europe/Paris, succès non conservés', () => {
    expect(wf.id).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(wf.active).toBe(false);
    expect(wf.settings.executionOrder).toBe('v1');
    expect(wf.settings.timezone).toBe('Europe/Paris');
    expect(wf.settings.saveDataSuccessExecution).toBe('none');
  });

  it("ne contient aucun secret : seulement des références d'identifiants n8n", () => {
    expect(brut).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/); // no JWT
    expect(brut).not.toMatch(/\bck_[0-9a-f]{20,}|\bcs_[0-9a-f]{20,}/); // no WooCommerce key
    expect(brut).not.toMatch(/Bearer\s+[A-Za-z0-9]/);
    expect(brut).not.toContain('service_role');
    const creds = wf.nodes.flatMap((n) => Object.values(n.credentials ?? {}).map((c) => c.name)).sort();
    expect(creds).toEqual(['lumecav-crm-ventes', 'lumecav-webhook', 'woocommerce-lecture']);
  });

  it('enchaîne les deux déclencheurs, la lecture, la normalisation, le CRM et le bilan', () => {
    expect(suite(wf, 'Toutes les 10 minutes')).toEqual(['Réglages']);
    expect(suite(wf, 'Webhook ventes')).toEqual(['Via webhook']);
    expect(suite(wf, 'Via webhook')).toEqual(['Réglages']);
    expect(suite(wf, 'Réglages')).toEqual(['À lancer ?']);
    expect(suite(wf, 'À lancer ?', 0)).toEqual(['Commandes WooCommerce']);
    expect(suite(wf, 'À lancer ?', 1)).toEqual(['Bilan']);
    expect(suite(wf, 'Commandes WooCommerce')).toEqual(['Normaliser']);
    expect(suite(wf, 'Normaliser')).toEqual(['Mode actif ?']);
    expect(suite(wf, 'Mode actif ?', 0)).toEqual(['Écrire les ventes']);
    expect(suite(wf, 'Mode actif ?', 1)).toEqual(['Bilan']);
    expect(suite(wf, 'Écrire les ventes')).toEqual(['Bilan']);
    expect(suite(wf, 'Via webhook ?', 0)).toEqual(['Réponse']);
    expect(suite(wf, 'Via webhook ?', 1)).toEqual(['Échec ?']);
    expect(suite(wf, 'Échec ?', 0)).toEqual(["Échec de l'export"]);
  });

  it('interroge WooCommerce en lecture, sans données client, et le CRM par vente_export_lot seulement', () => {
    const woo = noeud(wf, 'Commandes WooCommerce');
    expect(woo.parameters.method ?? 'GET').toBe('GET');
    expect(woo.parameters.nodeCredentialType).toBe('wooCommerceApi');
    const qs = (woo.parameters.queryParameters as { parameters: { name: string; value: string }[] }).parameters;
    const champs = qs.find((p) => p.name === '_fields')?.value.split(',') ?? [];
    expect(champs.sort()).toEqual(['date_created', 'id', 'line_items', 'meta_data', 'number', 'status']);
    expect(qs.find((p) => p.name === 'status')?.value).toBe('any');
    expect(woo.onError).toBe('continueRegularOutput');
    expect(woo.alwaysOutputData).toBe(true);

    // Read by last modification (the export marker modifies the order), in UTC.
    expect(qs.find((p) => p.name === 'modified_after')?.value).toBe('={{ $json.apres }}');
    expect(qs.find((p) => p.name === 'dates_are_gmt')?.value).toBe('true');
    expect(qs.find((p) => p.name === 'after')).toBeUndefined();

    // The gateway's address is rewritten at import by deploy/woo-install.sh; only the path is pinned.
    const crm = noeud(wf, 'Écrire les ventes');
    expect(crm.parameters.url).toMatch(/^http:\/\/[a-z0-9_.-]+:8000\/rest\/v1\/rpc\/vente_export_lot$/);
    expect(crm.parameters.genericAuthType).toBe('httpCustomAuth');
    const options = crm.parameters.options as { response: { response: { neverError: boolean; fullResponse: boolean } } };
    expect(options.response.response).toMatchObject({ neverError: true, fullResponse: true });
    // Only one node talks to the CRM, and only through the RPC.
    const versCrm = wf.nodes.filter((n) => String(n.parameters.url ?? '').includes('/rest/v1/'));
    expect(versCrm.map((n) => n.name)).toEqual(['Écrire les ventes']);
  });

  it('le CRM ne reçoit rien hors du mode actif', () => {
    const conditions = (noeud(wf, 'Mode actif ?').parameters.conditions as { conditions: { leftValue: string; rightValue: unknown }[]; combinator: string });
    expect(conditions.combinator).toBe('and');
    expect(conditions.conditions[0]).toMatchObject({ leftValue: "={{ $('Réglages').first().json.mode }}", rightValue: 'actif' });
  });
});

describe('Réglages', () => {
  it("livré en mode 'arret' : ne lit rien", () => {
    const [s] = executerCode(codeDe(wf, 'Réglages'), [{}]);
    expect(s).toMatchObject({ mode: 'arret', arret: true, raison: "export à l'arrêt", via_webhook: false });
  });

  it('refuse de lancer essai ou actif avec des réglages incomplets, et dit lesquels', () => {
    const s = reglages({ mode: 'essai', boutique: 'http://cbdoo.fr', marqueur_cle: '', marqueur_valeur: '', premiere_commande: 0, fenetre_jours: 30, ids_ignores: [], cle_grammes: '' });
    expect(s.arret).toBe(true);
    expect(s.raison).toBe('réglages incomplets : boutique, marqueur_cle, premiere_commande');
  });

  it('exportees_avant_j0 : une liste de numéros, absente vaut vide', () => {
    const { via_webhook: _v, arret: _a, ...valeurs } = REGLAGES_ESSAI;
    expect(reglages({ ...valeurs, exportees_avant_j0: ['48211', 48212] })).toMatchObject({ arret: false });
    expect(reglages({ ...valeurs, exportees_avant_j0: ['#48211'] })).toMatchObject({ arret: true, raison: 'réglages incomplets : exportees_avant_j0' });
    const { exportees_avant_j0: _e, ...sansListe } = valeurs;
    expect(reglages(sansListe)).toMatchObject({ arret: false, exportees_avant_j0: [] });
  });

  it('lance avec des réglages complets et calcule la fenêtre', () => {
    const { via_webhook: _v, arret: _a, ...valeurs } = REGLAGES_ESSAI;
    const s = reglages(valeurs, true);
    expect(s).toMatchObject({ arret: false, raison: '', via_webhook: true });
    const ecart = Date.now() - Date.parse(String(s.apres) + 'Z');
    expect(ecart).toBeGreaterThan(29.9 * 86400000);
    expect(ecart).toBeLessThan(30.1 * 86400000);
  });
});

describe('Normaliser', () => {
  const r = normaliser(REGLAGES_ESSAI);
  const par = (n: string) => r.commandes.find((c) => c.commande === n);

  it("garde les commandes marquées exportées à partir de la première après le J0, quel que soit leur statut", () => {
    expect(r.commandes.map((c) => c.commande)).toEqual(['48211', '48212', '48215', '48216']);
    expect(par('48212')).toBeDefined(); // cancelled after the export: still a sale (SAV cancels it)
    expect(r.hors_champ).toBe(3); // 48213 not marked, 48100 before J0, 48217 marked "non"
    expect(r.lues).toBe(commandes.length);
  });

  it('lit les grammes 20 g, 10g, 4-g et 20 G comme des entiers', () => {
    expect(par('48211')?.lignes).toEqual([
      { id_woo: '501', variation_g: 20, quantite: 1, option: null },
      { id_woo: '502', variation_g: 10, quantite: 2, option: null },
    ]);
    expect(par('48212')?.lignes).toEqual([{ id_woo: '501', variation_g: 4, quantite: 1, option: null }]);
  });

  it('additionne deux lignes identiques et reconnaît le small bud', () => {
    expect(par('48215')?.lignes).toEqual([
      { id_woo: '501', variation_g: 20, quantite: 3, option: null },
      { id_woo: '501', variation_g: 50, quantite: 1, option: 'small bud' },
    ]);
  });

  it('écarte les produits hors stock et envoie sans grammes un produit qui n\'en a pas (le CRM décide)', () => {
    expect(par('48216')?.lignes).toEqual([{ id_woo: '503', variation_g: null, quantite: 1, option: null }]);
    expect(r.ignorees).toBe(1);
  });

  it("n'arrondit jamais : 3,5 g met toute la commande en erreur, même sa bonne ligne", () => {
    expect(par('48214')).toBeUndefined();
    expect(r.erreurs).toEqual([{ commande: '48214', raison: 'grammes non entiers ou illisibles (ID 502 : 3,5 g)' }]);
  });

  it('3.5 g (point décimal) ou 0 g : erreur aussi, jamais envoyé', () => {
    const ligne = (display_value: string) => ({
      id: 48400, number: '48400', status: 'processing', meta_data: [{ key: 'export_etat', value: 'oui' }],
      line_items: [{ product_id: 502, quantity: 1, name: 'x', meta_data: [{ key: 'pa_poids', value: 'x', display_value }] }],
    });
    for (const g of ['3.5 g', '0 g', '2.0g']) {
      const r5 = normaliser(REGLAGES_ESSAI, [ligne(g)]);
      expect(r5.commandes, g).toEqual([]);
      expect(r5.erreurs[0]?.raison, g).toBe('grammes non entiers ou illisibles (ID 502 : ' + g + ')');
    }
  });

  it('le J0 exact : une commande créée avant le J0 mais exportée après compte, celles déjà exportées au J0 non', () => {
    // 48100 was still waiting for its bank transfer at the J0 count: premiere_commande is set
    // below it, and the orders above it already exported at J0 are listed.
    const r6 = normaliser({ ...REGLAGES_ESSAI, premiere_commande: 48100, exportees_avant_j0: ['48211', '48212'] });
    expect(r6.commandes.map((c) => c.commande)).toEqual(['48215', '48216', '48100']);
    expect(r6.hors_champ).toBe(4); // 48211 and 48212 exported at J0, 48213 not marked, 48217 marked "non"
  });

  it('lit les kilos : 1 kg, 1,5 kg, 0.25kg en grammes entiers ; 0,0005 kg en erreur', () => {
    const ligne = (display_value: string) => ({
      id: 48500, number: '48500', status: 'processing', meta_data: [{ key: 'export_etat', value: 'oui' }],
      line_items: [{ product_id: 501, quantity: 1, name: 'x', meta_data: [{ key: 'pa_poids', value: 'x', display_value }] }],
    });
    for (const [texte, g] of [['1 kg', 1000], ['1,5 kg', 1500], ['0.25kg', 250], ['2 Kilos', 2000], ['1,500 kg', 1500]] as const) {
      expect(normaliser(REGLAGES_ESSAI, [ligne(texte)]).commandes[0]?.lignes[0]?.variation_g, texte).toBe(g);
    }
    const r7 = normaliser(REGLAGES_ESSAI, [ligne('0,0005 kg')]);
    expect(r7.commandes).toEqual([]);
    expect(r7.erreurs[0]?.raison).toBe('grammes non entiers ou illisibles (ID 501 : 0,0005 kg)');
  });

  it('découpe en lots de 500 commandes au plus, chaque lot porte le même résumé', () => {
    const lots = normaliserTout(REGLAGES_ESSAI, Array.from({ length: 1201 }, (_, i) => commandeSimple(i)));
    expect(lots.map((l) => l.commandes.length)).toEqual([500, 500, 201]);
    expect(lots.map((l) => [l.lot, l.lots])).toEqual([[0, 3], [1, 3], [2, 3]]);
    expect(lots.every((l) => l.lues === 1201 && l.erreurs.length === 0)).toBe(true);
    expect(lots.flatMap((l) => l.commandes.map((c) => c.commande))).toEqual(Array.from({ length: 1201 }, (_, i) => String(60000 + i)));
    expect(normaliserTout(REGLAGES_ESSAI, [{}])).toHaveLength(1);
  });

  it('une lecture qui a pu être coupée (50 pages de 100) est un échec, rien n\'est envoyé', () => {
    const r8 = normaliser(REGLAGES_ESSAI, Array.from({ length: 5000 }, (_, i) => commandeSimple(i)));
    expect(r8.echec).toBe('plus de 5000 commandes lues dans la fenêtre : réduire fenetre_jours');
    expect(r8.commandes).toEqual([]);
    expect(normaliser(REGLAGES_ESSAI, Array.from({ length: 4999 }, (_, i) => commandeSimple(i))).echec).toBeUndefined();
  });

  it('avec une valeur de marqueur précise, seules les commandes qui la portent comptent', () => {
    const r2 = normaliser({ ...REGLAGES_ESSAI, marqueur_valeur: 'non' });
    expect(r2.commandes.map((c) => c.commande)).toEqual(['48217']);
  });

  it("avec l'attribut des grammes nommé, un autre attribut n'est pas lu comme des grammes", () => {
    const commande = {
      id: 48300, number: '48300', status: 'processing', meta_data: [{ key: 'export_etat', value: 'oui' }],
      line_items: [{ product_id: 501, quantity: 1, name: 'x', meta_data: [
        { key: 'pa_lot', value: '5g', display_value: '5 g' },
        { key: 'pa_poids', value: '20-g', display_value: '20 g' }] }],
    };
    expect(normaliser({ ...REGLAGES_ESSAI, cle_grammes: 'pa_poids' }, [commande]).commandes[0]?.lignes[0]?.variation_g).toBe(20);
    expect(normaliser(REGLAGES_ESSAI, [commande]).erreurs[0]?.raison).toBe('deux grammages sur une ligne (ID 501)');
  });

  it('un numéro de commande non numérique, une quantité ou un ID illisible : erreur, jamais envoyé', () => {
    const base = { status: 'processing', meta_data: [{ key: 'export_etat', value: 'oui' }] };
    const r3 = normaliser(REGLAGES_ESSAI, [
      { ...base, id: 1, number: 'CBD-48300', line_items: [{ product_id: 501, quantity: 1, meta_data: [] }] },
      { ...base, id: 2, number: '48301', line_items: [{ product_id: 501, quantity: 1.5, meta_data: [] }] },
      { ...base, id: 3, number: '48302', line_items: [{ product_id: 0, quantity: 1, meta_data: [] }] },
    ]);
    expect(r3.commandes).toEqual([]);
    expect(r3.erreurs.map((e) => e.raison)).toEqual([
      'numéro de commande non numérique',
      'quantité illisible (ID 501)',
      'ligne sans ID produit WooCommerce',
    ]);
  });

  it('une lecture WooCommerce en erreur donne un échec, pas une liste vide', () => {
    const r4 = normaliser(REGLAGES_ESSAI, [{ error: { message: '401 Unauthorized' } }]);
    expect(r4.echec).toBe('lecture WooCommerce impossible');
    expect(r4.commandes).toEqual([]);
  });

  it("aucune commande : l'objet vide que n8n émet (alwaysOutputData) ne compte pas", () => {
    expect(normaliser(REGLAGES_ESSAI, [{}])).toMatchObject({ commandes: [], erreurs: [], hors_champ: 0 });
  });
});

describe('Bilan', () => {
  const bilan = (entree: unknown, noeuds: Record<string, unknown[]>) => executerCode(codeDe(wf, 'Bilan'), [entree], noeuds)[0] as {
    http: number;
    echec: boolean;
    message: string;
    bilan: Record<string, unknown>;
  };
  const reg = (mode: string) => [{ ...REGLAGES_ESSAI, mode }];
  const norm = normaliser(REGLAGES_ESSAI);

  it("à l'arrêt : 200 et rien d'autre ; réglages incomplets en essai ou actif : échec", () => {
    expect(bilan({ arret: true, raison: "export à l'arrêt" }, { Réglages: reg('arret') })).toMatchObject({ http: 200, echec: false });
    expect(bilan({ arret: true, raison: 'réglages incomplets : boutique' }, { Réglages: reg('actif') })).toMatchObject({ http: 422, echec: true });
  });

  it('en essai : montre ce qui partirait, en échec si une commande est illisible', () => {
    const b = bilan(norm, { Réglages: reg('essai') });
    expect(b.http).toBe(422);
    expect(b.echec).toBe(true);
    expect((b.bilan.envoi_essai as unknown[]).length).toBe(4);
    const propre = { ...norm, erreurs: [] };
    expect(bilan(propre, { Réglages: reg('essai') })).toMatchObject({ http: 200, echec: false });
  });

  it('en actif : reprend la réponse de vente_export_lot et ses erreurs', () => {
    const b = bilan(
      { statusCode: 200, body: { commandes: 3, ecrites: 5, en_attente: 1, deja: 2, erreurs: [{ commande: '48216', code: '22023', message: 'Grammes de la variation obligatoires' }] } },
      { Réglages: reg('actif'), Normaliser: [{ ...norm, erreurs: [] }] },
    );
    expect(b.http).toBe(422);
    expect(b.bilan).toMatchObject({ ecrites: 5, en_attente: 1, deja: 2 });
    expect(b.bilan.erreurs).toEqual([{ commande: '48216', raison: 'Grammes de la variation obligatoires (22023)' }]);
    const ok = bilan({ statusCode: 200, body: { commandes: 4, ecrites: 6, en_attente: 0, deja: 0, erreurs: [] } }, { Réglages: reg('actif'), Normaliser: [{ ...norm, erreurs: [] }] });
    expect(ok).toMatchObject({ http: 200, echec: false, message: 'ok' });
  });

  it('un CRM qui refuse ou ne répond pas : 502, jamais 200', () => {
    const noeuds = { Réglages: reg('actif'), Normaliser: [{ ...norm, erreurs: [] }] };
    expect(bilan({ statusCode: 401, body: { message: 'JWT expired' } }, noeuds)).toMatchObject({ http: 502, echec: true });
    expect(bilan({ error: { message: 'ECONNREFUSED' } }, noeuds)).toMatchObject({ http: 502, echec: true });
    expect(bilan({ statusCode: 200, body: 'pas du json' }, noeuds)).toMatchObject({ http: 502, echec: true });
  });

  it('plusieurs lots : les réponses du CRM sont additionnées ; un lot en panne fait échouer le relevé', () => {
    const lots = normaliserTout(REGLAGES_ESSAI, Array.from({ length: 700 }, (_, i) => commandeSimple(i)));
    const noeuds = { Réglages: reg('actif'), Normaliser: lots };
    const rep = (ecrites: number) => ({ statusCode: 200, body: { commandes: ecrites, ecrites, en_attente: 0, deja: 0, erreurs: [] } });
    const executer = (entrees: unknown[]) =>
      executerCode(codeDe(wf, 'Bilan'), entrees, noeuds)[0] as { http: number; echec: boolean; message: string; bilan: Record<string, unknown> };
    expect(executer([rep(500), rep(200)])).toMatchObject({ http: 200, echec: false, bilan: { commandes: 700, ecrites: 700 } });
    expect(executer([rep(500), { statusCode: 504, body: '' }])).toMatchObject({ http: 502, echec: true, message: 'écriture des ventes impossible (CRM HTTP 504)' });
    expect(executer([rep(500)])).toMatchObject({ http: 502, echec: true });
  });

  it('en essai avec plusieurs lots : montre toutes les commandes', () => {
    const lots = normaliserTout(REGLAGES_ESSAI, Array.from({ length: 700 }, (_, i) => commandeSimple(i)));
    const b = executerCode(codeDe(wf, 'Bilan'), lots, { Réglages: reg('essai') })[0] as { http: number; bilan: { envoi_essai: unknown[]; commandes: number } };
    expect(b.http).toBe(200);
    expect(b.bilan.commandes).toBe(700);
    expect(b.bilan.envoi_essai).toHaveLength(700);
  });

  it('une lecture WooCommerce en échec : 502', () => {
    const echec = normaliser(REGLAGES_ESSAI, [{ error: { message: 'timeout' } }]);
    expect(bilan(echec, { Réglages: reg('actif') })).toMatchObject({ http: 502, echec: true, message: 'lecture WooCommerce impossible' });
  });
});

describe('deploy/woo-install.sh', () => {
  const script = readFileSync(new URL('../deploy/woo-install.sh', import.meta.url), 'utf8');

  it("importe ventes-export avec l'adresse de la passerelle trouvée sur le VPS, pas le nom kong du fichier", () => {
    expect(script).toContain('sed "s#http://kong:8000#$gw#g" "$fichier"');
    // The gateway is the container publishing the API port, as deploy/slack-install.sh finds it.
    expect(script).toContain(String.raw`/127\.0\.0\.1:8000->8000\/tcp/`);
  });

  it("ne met jamais le jeton sur une ligne de commande : il passe par l'environnement", () => {
    expect(script).not.toMatch(/--header=?["']?Authorization/i);
    expect(script).not.toMatch(/Bearer \$\(/);
    expect(script).toContain('docker exec -e ANON -e LUMECAV_GW -e LUMECAV_BEARER');
  });

  it("la rotation relève le plancher iat, et un nettoyage s'exécute à la sortie", () => {
    expect(script).toContain('update app.webhook_ventes_jeton set iat_min = greatest(iat_min, $IAT)');
    expect(script).toMatch(/^trap nettoyer EXIT$/m);
  });
});

describe('Stock, onglet Ventes : la ligne de santé LU-13', () => {
  // Wave 14 (docs/wave14/woo.md): under the LU-13 panel, the most recent exported sale, orange
  // once older than the last working day, so a stalled export shows on screen L.
  const stock = readFileSync(new URL('../src/screens/stock/Stock.tsx', import.meta.url), 'utf8');

  it('suit le panneau LU-13, une fois la liste lue', () => {
    expect(stock).toMatch(/<EnAttenteDeLukasz code="LU-13" \/>\s*\{ventes\.isSuccess \? <DernierExport liste=\{liste\} \/> : null\}/);
  });

  it('passe en orange après le dernier jour ouvré, et dit quand rien n est arrivé', () => {
    const bloc = stock.slice(stock.indexOf('function DernierExport('));
    expect(bloc).toContain("dernier.date < dernierJourOuvre(aujourdhui)");
    expect(bloc).toContain("ancien ? 'small orange' : 'small muted'");
    expect(bloc).toContain('Aucun export reçu');
    expect(stock).toMatch(/while \(d\.getUTCDay\(\) === 0 \|\| d\.getUTCDay\(\) === 6\)/);
  });
});
