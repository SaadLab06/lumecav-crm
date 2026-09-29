/**
 * Steps 85 and 92, the AI page checks (gap P1-2, wave 14, docs/wave14/woo.md). Nothing may
 * show a green OK that no service produced:
 *  1. interpreterVerification (src/adapters/ai.ts): only a stored, well formed, verified
 *     report counts as verified; every failure is "non vérifié" with its reason;
 *  2. the n8n driver against a simulated verifier-fiche, and enregistrerVerif
 *     (src/hooks/produits.ts): what the browser posts, and that it posts nothing when the
 *     function already stored the report; redigerFiche and terminerFiche: a step that saved
 *     is never reported as failed because the check after it could not be recorded, and step
 *     84 says an ID is verified only when the lookup found it;
 *  3. supabase/functions/verifier-fiche/logique.ts, the very file Deno serves, against fakes;
 *  4. deploy/n8n/workflows/verification-fiche.json: shipped off, and its Code nodes on a
 *     synthetic WooCommerce page (tests/fixtures/woo/page-produit.html).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FunctionsFetchError as ErreurReseau, FunctionsHttpError as ErreurHttp } from '@supabase/supabase-js';
import { FixturesAiDriver, interpreterVerification, N8nAiDriver } from '@/adapters/ai';
import { RAISON_INDISPONIBLE, RAISON_NON_BRANCHEE, RAISON_NON_CONFIGUREE } from '@/domain/verifIa';
import { enregistrerVerif, modifierLien, redigerFiche, terminerFiche } from '@/hooks/produits';
import type { ResolutionWoo, WordPressDriver } from '@/adapters/wordpress';
import * as fn from '../supabase/functions/verifier-fiche/logique';
import type { Dependances, FicheLue } from '../supabase/functions/verifier-fiche/logique';
import { codeDe, executerCode, fixture, lireWorkflow, noeud, suite } from './fixtures/woo/n8n';

const { invoke, rpc } = vi.hoisted(() => ({ invoke: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke }, rpc } }));

beforeEach(() => {
  invoke.mockReset();
  rpc.mockReset();
  rpc.mockResolvedValue({ data: null, error: null });
});

const LIGNE = '0b7c1a52-3f1e-4c11-9a3d-5c1e2f3a4b5c';
const http = (status: number, body: unknown) =>
  new ErreurHttp(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

describe('interpreterVerification', () => {
  it('vérifié seulement si la fonction a écrit un rapport vérifié dont les points sont des textes', () => {
    expect(interpreterVerification(200, { ecrit: true, rapport: { points: [], date: '2026-09-28', verifie: true } })).toEqual({
      points: [], date: '2026-09-28', verifie: true, raison: undefined, nonVerifies: undefined, ecrit: true,
    });
    expect(interpreterVerification(200, { ecrit: true, rapport: { points: ['orthographe : x'], verifie: true, non_verifies: ['photos'] } })).toMatchObject({
      points: ['orthographe : x'], verifie: true, nonVerifies: ['photos'], ecrit: true,
    });
  });

  it('un rapport écrit mais non vérifié reste non vérifié, avec la raison stockée', () => {
    expect(interpreterVerification(200, { ecrit: true, rapport: { points: [], verifie: false, raison: 'page pas encore publiée' } })).toMatchObject({
      verifie: false, raison: 'page pas encore publiée', ecrit: true, points: [],
    });
  });

  it.each([
    ['verifie absent', { ecrit: true, rapport: { points: [] } }],
    ['points pas une liste', { ecrit: true, rapport: { points: 'OK', verifie: true } }],
    ['points pas des textes', { ecrit: true, rapport: { points: [1], verifie: true } }],
  ])('%s : non vérifié, jamais OK', (_nom, corps) => {
    const r = interpreterVerification(200, corps);
    expect(r.verifie).toBe(false);
    expect(r.points).toEqual([]);
  });

  it('rien d\'écrit : 503 "non configurée", toute autre réponse "indisponible", et la page recevra un non vérifié', () => {
    expect(interpreterVerification(503, { message: 'x' })).toEqual({ points: [], verifie: false, raison: RAISON_NON_CONFIGUREE, ecrit: false });
    for (const [s, c] of [[200, { verifie: true, points: [] }], [200, null], [409, { message: 'Fiche pas encore terminée' }], [500, {}], [502, {}], [504, {}], [null, null]] as const) {
      expect(interpreterVerification(s, c)).toEqual({ points: [], verifie: false, raison: RAISON_INDISPONIBLE, ecrit: false });
    }
  });
});

describe('enregistrerVerif avec le driver n8n', () => {
  const n8n = new N8nAiDriver();

  it('la fonction a écrit le rapport : le navigateur ne poste rien', async () => {
    invoke.mockResolvedValue({ data: { ecrit: true, rapport: { points: [], verifie: false, raison: RAISON_NON_BRANCHEE } }, error: null, response: new Response(null, { status: 200 }) });
    await enregistrerVerif(85, LIGNE, 'https://cbdoo.fr/produit/x/', n8n);
    expect(invoke).toHaveBeenCalledWith('verifier-fiche', { body: { ligne_id: LIGNE, etape: 85 } });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each([
    ['fonction non configurée (503)', { data: null, error: http(503, { message: 'Vérification non configurée' }) }, RAISON_NON_CONFIGUREE],
    ['fonction en panne (502)', { data: null, error: http(502, {}) }, RAISON_INDISPONIBLE],
    ['réseau coupé', { data: null, error: new ErreurReseau(new Error('offline')) }, RAISON_INDISPONIBLE],
  ])('%s : le navigateur enregistre "non vérifié" avec la raison, jamais vérifié', async (_nom, reponse, raison) => {
    invoke.mockResolvedValue(reponse);
    await enregistrerVerif(92, LIGNE, 'https://cbdoo.fr/produit/x/', n8n);
    expect(rpc).toHaveBeenCalledWith('k_controle2', {
      p_ligne_id: LIGNE, p_points: [], p_verifie: false, p_raison: raison, p_non_verifies: null,
    });
  });

  it('un driver qui lève quand même : "non vérifié", le bloc apparaît', async () => {
    const casse = new FixturesAiDriver();
    casse.verifierDescription = () => Promise.reject(new Error('boom'));
    await enregistrerVerif(85, LIGNE, 'https://cbdoo.fr/produit/x/', casse);
    expect(rpc).toHaveBeenCalledWith('k_verif_ia', expect.objectContaining({ p_verifie: false, p_raison: RAISON_INDISPONIBLE, p_points: [] }));
  });

  it("le driver de démonstration poste un résultat vérifié (l'horloge simulée l'accepte, la réelle le refuse : 0737)", async () => {
    await enregistrerVerif(85, LIGNE, 'https://cbdoo.fr/produit/brouillon-x/', new FixturesAiDriver());
    expect(rpc).toHaveBeenCalledWith('k_verif_ia', expect.objectContaining({ p_verifie: true, p_points: ['orthographe : 2 fautes', 'allégation santé : « apaise »'] }));
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('un résultat vérifié refusé par la base (horloge réelle) est enregistré "non vérifié", le bloc apparaît', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'Vérification IA : seul le service de vérification enregistre un résultat vérifié' } });
    await enregistrerVerif(85, LIGNE, 'https://cbdoo.fr/produit/brouillon-x/', new FixturesAiDriver());
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith('k_verif_ia', {
      p_ligne_id: LIGNE, p_points: [], p_verifie: false, p_raison: RAISON_NON_CONFIGUREE, p_non_verifies: null,
    });
  });
});

describe('étapes 84 et 91 : enregistrées même quand la vérification qui suit échoue', () => {
  const wp = (r: ResolutionWoo): WordPressDriver => ({ relie: true, resolveProductId: () => Promise.resolve(r) });
  const nonRelie = wp({ etat: 'non_relie', raison: 'WooCommerce pas encore relié' });
  const refusVerif = { data: null, error: { message: 'Fiche produit introuvable ou pas encore rédigée' } };

  it("84 : l'ID trouvé part vérifié, le lien en http part en https", async () => {
    invoke.mockResolvedValue({ data: { ecrit: true, rapport: { points: [], verifie: false, raison: RAISON_NON_BRANCHEE } }, error: null, response: new Response(null, { status: 200 }) });
    const r = await redigerFiche({ ligneId: LIGNE, lien: ' http://cbdoo.fr/produit/x/ ' }, wp({ etat: 'trouve', id: '4821' }), new N8nAiDriver());
    expect(r).toEqual({});
    expect(rpc).toHaveBeenCalledWith('k_fiche_redigee', { p_ligne_id: LIGNE, p_lien_wp: 'https://cbdoo.fr/produit/x/', p_id_woo: '4821', p_id_verifie: true });
    expect(invoke).toHaveBeenCalledWith('verifier-fiche', { body: { ligne_id: LIGNE, etape: 85 } });
  });

  it("84 : WooCommerce pas relié, aucun ID et rien de vérifié ; Modifier le lien pareil", async () => {
    await redigerFiche({ ligneId: LIGNE, lien: 'https://cbdoo.fr/produit/x/' }, nonRelie, new FixturesAiDriver());
    expect(rpc).toHaveBeenNthCalledWith(1, 'k_fiche_redigee', { p_ligne_id: LIGNE, p_lien_wp: 'https://cbdoo.fr/produit/x/', p_id_woo: null, p_id_verifie: false });
    rpc.mockClear();
    await modifierLien({ ligneId: LIGNE, lien: 'https://cbdoo.fr/produit/y/' }, wp({ etat: 'trouve', id: '77' }));
    expect(rpc).toHaveBeenCalledWith('k_lien_modifier', { p_ligne_id: LIGNE, p_lien_wp: 'https://cbdoo.fr/produit/y/', p_id_woo: '77', p_id_verifie: true });
  });

  it("84 : la vérification ne s'enregistre pas, l'étape reste faite et le dit", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValue(refusVerif);
    const r = await redigerFiche({ ligneId: LIGNE, lien: 'https://cbdoo.fr/produit/x/' }, nonRelie, new FixturesAiDriver());
    expect(r.avertissement).toBe('Fiche rédigée, vérification non enregistrée : Fiche produit introuvable ou pas encore rédigée');
  });

  it("84 : l'étape refusée est une erreur, et aucune vérification ne part", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'Fiche déjà rédigée ou introuvable' } });
    await expect(redigerFiche({ ligneId: LIGNE, lien: 'https://cbdoo.fr/produit/x/' }, nonRelie, new FixturesAiDriver())).rejects.toThrow('Fiche déjà rédigée ou introuvable');
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('91 : Terminé reste fait quand le contrôle 92 ne s\'enregistre pas', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValue(refusVerif);
    const r = await terminerFiche({ ligneId: LIGNE, lien: 'https://cbdoo.fr/produit/x/' }, new FixturesAiDriver());
    expect(rpc).toHaveBeenNthCalledWith(1, 'k_termine', { p_ligne_id: LIGNE });
    expect(r.avertissement).toMatch(/^Terminé, vérification non enregistrée : /);
    rpc.mockReset();
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await terminerFiche({ ligneId: LIGNE, lien: 'https://cbdoo.fr/produit/x/' }, new FixturesAiDriver())).toEqual({});
  });
});

describe('supabase/functions/verifier-fiche/logique.ts', () => {
  const ENV: Record<string, string> = { N8N_VERIF_URL: 'http://n8n:5678/webhook/lumecav/verification', N8N_LECTURE_SECRET: 's3cr3t', SHOP_HOSTS: 'cbdoo.fr' };
  const FICHE: FicheLue = {
    lien_wp: 'https://cbdoo.fr/produit/lemon-haze/', id_woo: '4821', id_woo_verifie: true,
    prix: { '1': 8, '4': 28 }, prix_etat: 'validé', statut: 'Terminé',
  };
  function dep(o: { env?: Record<string, string>; fiche?: FicheLue | null; n8n?: Dependances['n8n']; ecrire?: Dependances['ecrire'] | 'aucun'; k?: boolean } = {}) {
    const ecrits: { fn: string; args: Record<string, unknown> }[] = [];
    const envois: unknown[] = [];
    const journal: string[] = [];
    const d: Dependances = {
      appelant: async () => 'uid-gauthier',
      peutModifierK: async () => o.k ?? true,
      lireFiche: async () => ({ fiche: o.fiche === undefined ? FICHE : o.fiche, ligne: { ref_cbdoo: 'LEMON HAZE', caracteristiques: { odeur: 'citron' } } }),
      ecrire:
        o.ecrire === 'aucun'
          ? null
          : (o.ecrire ??
            (async (f, args) => {
              ecrits.push({ fn: f, args });
              return { data: { points: args.p_points, verifie: args.p_verifie, raison: args.p_raison ?? undefined }, error: null };
            })),
      env: (cle) => (o.env ?? ENV)[cle],
      n8n:
        o.n8n ??
        (async (_u, _s, corps) => {
          envois.push(corps);
          return { statut: 200, texte: JSON.stringify({ verifie: true, points: ['prix 10 g différent'], non_verifies: ['photos : origine Drive'] }) };
        }),
      journal: (m) => journal.push(m),
    };
    return { d, ecrits, envois, journal };
  }
  const corps = { ligne_id: LIGNE, etape: 92 };

  it('refuse sans POST, sans session, sans droit sur K, sur une entrée invalide', async () => {
    expect((await fn.traiter('GET', corps, dep().d)).statut).toBe(405);
    const sans = dep();
    sans.d.appelant = async () => null;
    expect((await fn.traiter('POST', corps, sans.d)).statut).toBe(401);
    expect((await fn.traiter('POST', corps, dep({ k: false }).d)).statut).toBe(403);
    expect((await fn.traiter('POST', { ligne_id: 'x', etape: 92 }, dep().d)).statut).toBe(400);
    expect((await fn.traiter('POST', { ligne_id: LIGNE, etape: 86 }, dep().d)).statut).toBe(400);
  });

  it('503 sans clé service (le navigateur enregistre alors "non configurée") ; 404 sans fiche', async () => {
    expect(await fn.traiter('POST', corps, dep({ ecrire: 'aucun' }).d)).toEqual({ statut: 503, corps: { message: 'Vérification non configurée' } });
    expect((await fn.traiter('POST', corps, dep({ fiche: null }).d)).statut).toBe(404);
  });

  it("vérifié seulement sur une réponse n8n bien formée, au nom de la personne qui a cliqué", async () => {
    const x = dep();
    const r = await fn.traiter('POST', corps, x.d);
    expect(r.statut).toBe(200);
    expect(r.corps.ecrit).toBe(true);
    expect(x.ecrits).toEqual([{
      fn: 'k_controle2',
      args: { p_ligne_id: LIGNE, p_points: ['prix 10 g différent'], p_verifie: true, p_raison: null, p_acteur: 'uid-gauthier', p_non_verifies: ['photos : origine Drive'] },
    }]);
    expect(x.envois).toEqual([{
      etape: 92, lien: FICHE.lien_wp, ref_cbdoo: 'LEMON HAZE', caracteristiques: { odeur: 'citron' }, prix_valides: FICHE.prix, id_woo: '4821',
    }]);
  });

  it("n'envoie ni des prix non validés ni un ID non vérifié", () => {
    expect(fn.demandeN8n(85, { ...FICHE, prix_etat: 'proposé', id_woo_verifie: false }, null)).toMatchObject({ prix_valides: null, id_woo: null, ref_cbdoo: null });
  });

  it.each([
    ['sans N8N_VERIF_URL', { ...ENV, N8N_VERIF_URL: '' }, undefined, RAISON_NON_BRANCHEE],
    ['sans SHOP_HOSTS', { ...ENV, SHOP_HOSTS: '' }, undefined, RAISON_NON_BRANCHEE],
    ['lien hors de la boutique', ENV, { ...FICHE, lien_wp: 'https://ailleurs.fr/produit/x/' }, fn.RAISON_HORS_BOUTIQUE],
    ['lien en http sur la boutique', ENV, { ...FICHE, lien_wp: 'http://cbdoo.fr/produit/x/' }, fn.RAISON_HTTP],
    ['lien en http hors de la boutique', ENV, { ...FICHE, lien_wp: 'http://ailleurs.fr/produit/x/' }, fn.RAISON_HORS_BOUTIQUE],
    ['lien avec identifiants', ENV, { ...FICHE, lien_wp: 'https://user:pw@cbdoo.fr/produit/x/' }, fn.RAISON_HORS_BOUTIQUE],
    ['sans lien', ENV, { ...FICHE, lien_wp: null }, fn.RAISON_SANS_LIEN],
  ])('%s : "non vérifié" enregistré, n8n jamais appelé', async (_nom, env, fiche, raison) => {
    const x = dep({ env, fiche });
    const r = await fn.traiter('POST', corps, x.d);
    expect(r.statut).toBe(200);
    expect(x.envois).toEqual([]);
    expect(x.ecrits[0]?.args).toMatchObject({ p_verifie: false, p_raison: raison, p_points: [], p_non_verifies: null });
  });

  it.each([
    ['workflow inactif (404)', 404, 'Not registered', RAISON_NON_BRANCHEE],
    ['n8n en erreur (500)', 500, '{}', RAISON_INDISPONIBLE],
    ['n8n répond 502 { erreur }', 502, '{"erreur":"vérification IA indisponible"}', RAISON_INDISPONIBLE],
    ['200 sans verifie', 200, '{"points":[]}', RAISON_INDISPONIBLE],
    ['200 verifie mais points absents', 200, '{"verifie":true}', RAISON_INDISPONIBLE],
    ['200 verifie, points pas des textes', 200, '{"verifie":true,"points":[{"a":1}]}', RAISON_INDISPONIBLE],
    ['200 verifie, non_verifies pas une liste', 200, '{"verifie":true,"points":[],"non_verifies":"x"}', RAISON_INDISPONIBLE],
    ['200 pas du JSON', 200, '<html>', RAISON_INDISPONIBLE],
    ['200 verifie false avec sa raison', 200, '{"verifie":false,"raison":"page pas encore publiée"}', 'page pas encore publiée'],
  ])('%s : non vérifié', async (_nom, statut, texte, raison) => {
    const x = dep({ n8n: async () => ({ statut, texte }) });
    await fn.traiter('POST', corps, x.d);
    expect(x.ecrits[0]?.args).toMatchObject({ p_verifie: false, p_raison: raison, p_points: [] });
  });

  it('délai dépassé ou n8n injoignable : non vérifié, et le journal ne contient pas le secret', async () => {
    const x = dep({ n8n: async () => { const e = new Error('abort'); e.name = 'AbortError'; throw e; } });
    await fn.traiter('POST', corps, x.d);
    expect(x.ecrits[0]?.args).toMatchObject({ p_verifie: false, p_raison: RAISON_INDISPONIBLE });
    expect(x.journal.join(' ')).not.toContain('s3cr3t');
  });

  it("borne les points : 20 au plus, 300 caractères chacun, vides retirés", () => {
    const v = fn.verdictN8n({ statut: 200, texte: JSON.stringify({ verifie: true, points: ['', ...Array.from({ length: 30 }, (_, i) => 'p' + i + 'x'.repeat(400))] }) });
    expect(v.verifie && v.points.length).toBe(20);
    expect(v.verifie && v.points.every((p) => p.length <= 300)).toBe(true);
  });

  it('409 quand la base refuse (la raison part au navigateur)', async () => {
    const x = dep({ ecrire: async () => ({ data: null, error: { message: 'Fiche pas encore terminée', code: 'P0001' } }) });
    expect(await fn.traiter('POST', corps, x.d)).toEqual({ statut: 409, corps: { message: 'Fiche pas encore terminée' } });
  });

  it('les raisons sont les mêmes que celles de src/domain/verifIa.ts', () => {
    expect(fn.RAISON_NON_BRANCHEE).toBe(RAISON_NON_BRANCHEE);
    expect(fn.RAISON_NON_CONFIGUREE).toBe(RAISON_NON_CONFIGUREE);
    expect(fn.RAISON_INDISPONIBLE).toBe(RAISON_INDISPONIBLE);
  });
});

describe('verification-fiche.json', () => {
  const { brut, wf } = lireWorkflow('verification-fiche.json');
  const page = fixture('page-produit.html');
  const accueil = fixture('accueil.html');

  const DEMANDE_92 = {
    ok: true, etape: 92, lien: 'https://cbdoo.fr/produit/lemon-haze/', accueil: 'https://cbdoo.fr/',
    ref_cbdoo: 'LEMON HAZE', caracteristiques: { odeur: 'citron' },
    prix_valides: { '1': 8, '4': 28, '10': 55, '20': 100, '50': 200, '100': 350 }, id_woo: '4821', ia: false, carrousel: 'carrousel-produits',
  };
  function controles(demande: Record<string, unknown>, pageRep: unknown, accueilRep: unknown = { statusCode: 200, body: accueil }) {
    return executerCode(codeDe(wf, 'Contrôles'), [accueilRep], { Entrée: [demande], 'Page produit': [pageRep] })[0] as {
      final: boolean; http?: number; reponse?: Record<string, unknown>; mistral_corps?: Record<string, unknown>; deterministe?: Record<string, unknown>;
    };
  }
  const ok = { statusCode: 200, body: page };

  it('livré inactif, IA coupée, boutique non réglée, sans secret', () => {
    expect(wf.active).toBe(false);
    expect(wf.id).toMatch(/^[A-Za-z0-9]{16}$/);
    const entree = codeDe(wf, 'Entrée');
    expect(entree).toMatch(/hotes: \[\],\s*ia: false,\s*carrousel: '',/);
    expect(brut).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}|Bearer\s+[A-Za-z0-9]/);
    expect(noeud(wf, 'Mistral').credentials?.mistralCloudApi?.name).toBe('mistral-key');
    expect(noeud(wf, 'Webhook vérification').credentials?.httpHeaderAuth?.name).toBe('lumecav-webhook');
  });

  it('ne suit aucune redirection et garde le code HTTP de la page', () => {
    for (const nom of ['Page produit', "Page d'accueil"]) {
      const o = noeud(wf, nom).parameters.options as { redirect: { redirect: { followRedirects: boolean } }; response: { response: Record<string, unknown> } };
      expect(o.redirect.redirect.followRedirects).toBe(false);
      expect(o.response.response).toMatchObject({ fullResponse: true, neverError: true, responseFormat: 'text' });
      expect(noeud(wf, nom).onError).toBe('continueRegularOutput');
    }
    expect(suite(wf, 'IA ?', 0)).toEqual(['Mistral']);
    expect(suite(wf, 'IA ?', 1)).toEqual(['Réponse']);
  });

  it("Entrée : boutique non réglée, hôte étranger, http, identifiants : jamais de lecture de page", () => {
    const e = (src: string, body: unknown) => executerCode(src, [{ body }])[0];
    const livre = codeDe(wf, 'Entrée');
    expect(e(livre, { etape: 85, lien: 'https://cbdoo.fr/produit/x/' })).toEqual({ ok: false, http: 200, reponse: { verifie: false, raison: 'boutique non réglée dans n8n' } });
    const regle = livre.replace('hotes: [],', "hotes: ['cbdoo.fr'],");
    expect(e(regle, { etape: 85, lien: 'https://evil.example/produit/x/' })).toMatchObject({ ok: false, reponse: { raison: 'lien hors de la boutique' } });
    expect(e(regle, { etape: 85, lien: 'http://cbdoo.fr/produit/x/' })).toMatchObject({ ok: false, http: 400 });
    expect(e(regle, { etape: 85, lien: 'https://u:p@cbdoo.fr/produit/x/' })).toMatchObject({ ok: false, http: 400 });
    expect(e(regle, { etape: 85, lien: 'https://cbdoo.fr:8443/produit/x/' })).toMatchObject({ ok: false, http: 400 });
    expect(e(regle, { etape: 86, lien: 'https://cbdoo.fr/produit/x/' })).toMatchObject({ ok: false, http: 400 });
    expect(e(regle, { etape: 92, lien: 'https://cbdoo.fr/produit/x/', id_woo: '4821' })).toMatchObject({ ok: true, etape: 92, accueil: 'https://cbdoo.fr/', id_woo: '4821', ia: false });
  });

  it('étape 92 sur la page de test : chaque point contrôlé ou dit non vérifié, jamais OK en silence', () => {
    const r = controles(DEMANDE_92, ok);
    expect(r).toMatchObject({ final: true, http: 200 });
    expect(r.reponse).toEqual({
      verifie: true,
      points: [
        'prix 10 g différent des prix validés (60 € au lieu de 55 €)',
        'variation 100 g absente de la page',
      ],
      non_verifies: [
        'photos : origine Drive du batch (LU-20)',
        "cohérence avec les caractéristiques (vérification IA en attente de l'accord de Lukasz)",
        'allégation santé à relire : « apaise »',
      ],
    });
  });

  it('étape 92 : nom, ID, carrousel et photos faux sont signalés', () => {
    const sansPhoto = page.replace(/woocommerce-product-gallery__image/g, 'autre');
    const r = controles({ ...DEMANDE_92, ref_cbdoo: 'GELATO', id_woo: '9999', prix_valides: null }, { statusCode: 200, body: sansPhoto }, { statusCode: 200, body: accueil.replace('post-4821 ', 'post-1 ').replace('/produit/lemon-haze/', '/produit/autre/') });
    expect(r.reponse?.points).toEqual([
      'nom sur la page « Lemon Haze » différent de la Réf. CBDOO « GELATO »',
      'aucune photo sur la page',
      'ID produit WooCommerce de la page (4821) différent de celui du CRM (9999)',
      "produit absent du carrousel de la page d'accueil",
    ]);
    expect(r.reponse?.non_verifies).toContain('prix : pas encore validés dans le CRM');
  });

  it("étape 92 sans réglage du carrousel ni ID vérifié : non vérifiés nommés", () => {
    const r = controles({ ...DEMANDE_92, carrousel: '', id_woo: null }, ok);
    expect(r.reponse?.non_verifies).toEqual(expect.arrayContaining([
      "carrousel de la page d'accueil (en attente de Lukasz)",
      'ID produit WooCommerce : pas encore vérifié dans le CRM',
    ]));
  });

  it("étape 92 page absente : point 1 signalé ; étape 85 page absente : non vérifié « page pas encore publiée »", () => {
    expect(controles(DEMANDE_92, { statusCode: 404, body: '' }).reponse).toMatchObject({ verifie: true, points: ['page non publiée ou introuvable (HTTP 404)'] });
    expect(controles({ ...DEMANDE_92, etape: 85 }, { statusCode: 404, body: '' }).reponse).toEqual({ verifie: false, raison: 'page pas encore publiée' });
    expect(controles({ ...DEMANDE_92, etape: 85 }, { statusCode: 301, body: '' }).reponse).toEqual({ verifie: false, raison: 'la page redirige vers une autre adresse' });
  });

  it('page en erreur ou injoignable : 502, jamais 200', () => {
    expect(controles(DEMANDE_92, { statusCode: 500, body: '' })).toMatchObject({ final: true, http: 502 });
    expect(controles(DEMANDE_92, { statusCode: 403, body: '' })).toMatchObject({ final: true, http: 502 });
    expect(controles(DEMANDE_92, { error: { message: 'timeout' } })).toMatchObject({ final: true, http: 502 });
  });

  it("étape 85 sans IA : un mot de santé est à relire (pas un point : ni Slack ni tâche), orthographe et cohérence non vérifiées ; le script et l'onglet voisin ne sont pas lus", () => {
    const r = controles({ ...DEMANDE_92, etape: 85 }, ok);
    expect(r.reponse).toEqual({
      verifie: true,
      points: [],
      non_verifies: [
        "orthographe (vérification IA en attente de l'accord de Lukasz)",
        "cohérence avec les caractéristiques (vérification IA en attente de l'accord de Lukasz)",
        'allégation santé à relire : « apaise »',
      ],
    });
  });

  it("étape 85 sans IA et sans mot de santé : les allégations restent non vérifiées, jamais OK", () => {
    const sansMot = page.replace(/apais\w*/gi, 'plaît');
    const r = controles({ ...DEMANDE_92, etape: 85 }, { statusCode: 200, body: sansMot });
    expect(r.reponse?.points).toEqual([]);
    expect(r.reponse?.non_verifies).toContain("allégations santé (vérification IA en attente de l'accord de Lukasz)");
  });

  it('avec IA : la demande Mistral porte la description décodée, les caractéristiques et un schéma strict', () => {
    const r = controles({ ...DEMANDE_92, etape: 85, ia: true }, ok);
    expect(r.final).toBe(false);
    const corps = r.mistral_corps as { model: string; temperature: number; response_format: { json_schema: { strict: boolean } }; messages: { content: string }[] };
    expect(corps.temperature).toBe(0);
    expect(corps.response_format.json_schema.strict).toBe(true);
    const envoi = JSON.parse(corps.messages[1]?.content ?? '{}') as { description: string; caracteristiques: unknown };
    expect(envoi.description).toContain('Une fleur au parfum citronné');
    expect(envoi.description).toContain('Odeur citronnée, goût frais');
    expect(envoi.description).not.toContain('Traitement du colis');
    expect(envoi.caracteristiques).toEqual({ odeur: 'citron' });
    expect(r.deterministe).toEqual({ points: [], non_verifies: [] });
  });

  it('Fusion : réponse Mistral conforme fusionnée ; toute autre réponse donne 502', () => {
    const fusion = (reponse: unknown, etape = 85) =>
      executerCode(codeDe(wf, 'Fusion'), [reponse], {
        Contrôles: [{ deterministe: { points: ['aucune photo sur la page'], non_verifies: ['photos : origine Drive du batch (LU-20)'] } }],
        Entrée: [{ etape }],
      })[0];
    const contenu = JSON.stringify({ orthographe: { points: ['« citroné » : citronné'] }, coherence: { points: [] }, allegation_sante: { points: ['« Elle apaise »'] } });
    expect(fusion({ choices: [{ message: { content: contenu } }] })).toEqual({
      http: 200,
      reponse: {
        verifie: true,
        points: ['aucune photo sur la page', 'orthographe : « citroné » : citronné', 'allégation santé : « Elle apaise »'],
        non_verifies: ['photos : origine Drive du batch (LU-20)'],
      },
    });
    expect((fusion({ choices: [{ message: { content: contenu } }] }, 92) as { reponse: { points: string[] } }).reponse.points).not.toContain('orthographe : « citroné » : citronné');
    for (const mauvais of [{ error: { message: '429' } }, {}, { choices: [{ message: { content: 'pas du json' } }] }, { choices: [{ message: { content: '{"orthographe":{"points":[]}}' } }] }]) {
      expect(fusion(mauvais)).toMatchObject({ http: 502 });
    }
  });
});
