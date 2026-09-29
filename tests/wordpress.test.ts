/**
 * Step 84, the ID produit WooCommerce (gap P1-1, wave 14, docs/wave14/woo.md). The CRM never
 * invents that ID any more:
 *  1. the link parser, identical in the browser adapter and the edge function;
 *  2. the two drivers: noop never answers a number, serveur maps woo-produit's statuses;
 *  3. supabase/functions/woo-produit/logique.ts, the very file Deno serves, against fakes;
 *  4. deploy/n8n/workflows/woo-produit.json's two Code nodes;
 *  5. a source guard: no slug hash and no idWooDepuisLien left anywhere under src/.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FunctionsFetchError as ErreurReseau, FunctionsHttpError as ErreurHttp } from '@supabase/supabase-js';
import {
  analyserLienProduit,
  estLienEdition,
  HOTES_BOUTIQUE_DEFAUT,
  normaliserLien,
  hotesBoutique,
  interpreterWoo,
  refusLien,
  MESSAGE_INTROUVABLE as MESSAGE_INTROUVABLE_CLIENT,
  NoopWordPressDriver,
  RAISON_NON_RELIE,
  RAISON_WOO_INDISPONIBLE,
  ServeurWordPressDriver,
  wordpressDriver,
} from '@/adapters/wordpress';
import * as serveur from '../supabase/functions/woo-produit/logique';
import type { Dependances } from '../supabase/functions/woo-produit/logique';
import { codeDe, executerCode, lireWorkflow, noeud, suite } from './fixtures/woo/n8n';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke } } }));

beforeEach(() => invoke.mockReset());

const LIENS: [string, ReturnType<typeof analyserLienProduit>][] = [
  ['https://cbdoo.fr/produit/lemon-haze/', { slug: 'lemon-haze' }],
  ['https://cbdoo.fr/produit/lemon-haze', { slug: 'lemon-haze' }],
  ['  https://www.cbdoo.fr/produit/fleurs/Lemon-Haze/?utm=x  ', { slug: 'lemon-haze' }],
  ['https://cbdoo.fr/?p=4821', { id: '4821' }],
  ['https://cbdoo.fr/wp-admin/post.php?post=4821&action=edit', { id: '4821' }],
  ['https://cbdoo.fr/wp-admin/post.php?post=abc&action=edit', null],
  ['https://cbdoo.fr/boutique/', null],
  ['https://cbdoo.fr/produit/', null],
  ['cbdoo.fr/produit/lemon-haze/', null],
  ['javascript:alert(1)//produit/x/', null],
  ['ftp://cbdoo.fr/produit/x/', null],
  ['', null],
];

describe('analyserLienProduit : le même dans le navigateur et dans la fonction', () => {
  it.each(LIENS)('%s', (lien, attendu) => {
    expect(analyserLienProduit(lien)).toEqual(attendu);
    expect(serveur.analyserLienProduit(lien)).toEqual(attendu);
  });
});

describe('driver noop : jamais un numéro', () => {
  it('un lien valide est "à retrouver", un lien invalide est refusé', async () => {
    const d = new NoopWordPressDriver();
    expect(d.relie).toBe(false);
    expect(await d.resolveProductId('https://cbdoo.fr/produit/lemon-haze/')).toEqual({ etat: 'non_relie', raison: RAISON_NON_RELIE });
    expect(await d.resolveProductId('https://www.cbdoo.fr/wp-admin/post.php?post=4821&action=edit')).toEqual({ etat: 'non_relie', raison: RAISON_NON_RELIE });
    expect(await d.resolveProductId('https://cbdoo.fr/boutique/')).toEqual({ etat: 'lien_invalide' });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("un lien d'un autre site est refusé, comme le faisait le motif cbdoo.fr de la maquette", async () => {
    const hors = { etat: 'lien_invalide', message: 'Lien hors de la boutique : cbdoo.fr ou www.cbdoo.fr' };
    expect(await new NoopWordPressDriver().resolveProductId('https://example.com/produit/x')).toEqual(hors);
    expect(await new ServeurWordPressDriver().resolveProductId('https://example.com/produit/x')).toEqual(hors);
    expect(invoke).not.toHaveBeenCalled();
    expect(refusLien('https://example.com/produit/x', [])).toBeNull();
    expect(hotesBoutique(HOTES_BOUTIQUE_DEFAUT)).toEqual(serveur.hotesBoutique(HOTES_BOUTIQUE_DEFAUT));
  });

  it('est le driver par défaut', () => {
    expect(wordpressDriver()).toBeInstanceOf(NoopWordPressDriver);
  });
});

describe('normaliserLien et estLienEdition (revue de la vague 14)', () => {
  it("l'étape 84 enregistre le lien en https : la vérification des pages ne lit que https", () => {
    expect(normaliserLien('  http://cbdoo.fr/produit/x/ ')).toBe('https://cbdoo.fr/produit/x/');
    expect(normaliserLien('HTTP://cbdoo.fr/produit/x/')).toBe('https://cbdoo.fr/produit/x/');
    expect(normaliserLien('https://cbdoo.fr/produit/x/')).toBe('https://cbdoo.fr/produit/x/');
    expect(normaliserLien('ftp://cbdoo.fr/produit/x/')).toBe('ftp://cbdoo.fr/produit/x/');
    expect(normaliserLien(null)).toBe('');
  });

  it("un lien d'édition (post.php?post=, ?p=) se remplace encore après En ligne, l'adresse de la fiche non", () => {
    expect(estLienEdition('https://cbdoo.fr/wp-admin/post.php?post=4821&action=edit')).toBe(true);
    expect(estLienEdition('https://cbdoo.fr/?p=4821')).toBe(true);
    expect(estLienEdition('https://cbdoo.fr/produit/lemon-haze/')).toBe(false);
    expect(estLienEdition('https://cbdoo.fr/boutique/')).toBe(false);
    expect(estLienEdition(null)).toBe(false);
  });
});

describe('interpreterWoo', () => {
  it('seul un 2xx avec un ID numérique est "trouvé"', () => {
    expect(interpreterWoo(200, { id: 4821, nom: 'Lemon Haze', statut: 'publish' })).toEqual({ etat: 'trouve', id: '4821', nom: 'Lemon Haze', statut: 'publish' });
    expect(interpreterWoo(200, { id: '4821' })).toMatchObject({ etat: 'trouve', id: '4821' });
    expect(interpreterWoo(200, { id: '48a' })).toEqual({ etat: 'non_relie', raison: RAISON_WOO_INDISPONIBLE });
    expect(interpreterWoo(200, {})).toEqual({ etat: 'non_relie', raison: RAISON_WOO_INDISPONIBLE });
    expect(interpreterWoo(200, null)).toEqual({ etat: 'non_relie', raison: RAISON_WOO_INDISPONIBLE });
  });

  it('404 refuse, 400 dit pourquoi, 503 et les pannes laissent l\'ID à retrouver', () => {
    expect(interpreterWoo(404, { message: 'x' })).toEqual({ etat: 'introuvable' });
    expect(interpreterWoo(400, { message: 'Lien hors de la boutique : cbdoo.fr' })).toEqual({ etat: 'lien_invalide', message: 'Lien hors de la boutique : cbdoo.fr' });
    expect(interpreterWoo(400, null)).toEqual({ etat: 'lien_invalide' });
    expect(interpreterWoo(503, {})).toEqual({ etat: 'non_relie', raison: RAISON_NON_RELIE });
    for (const s of [401, 403, 500, 502, 504, null]) {
      expect(interpreterWoo(s, {})).toEqual({ etat: 'non_relie', raison: RAISON_WOO_INDISPONIBLE });
    }
  });
});

describe('driver serveur, contre un woo-produit simulé', () => {
  const d = new ServeurWordPressDriver();
  const lien = 'https://cbdoo.fr/produit/lemon-haze/';
  const http = (status: number, body: unknown) =>
    new ErreurHttp(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

  it('200 : trouvé, avec le lien envoyé tel quel (sans espaces)', async () => {
    invoke.mockResolvedValue({ data: { id: '4821', nom: 'Lemon Haze' }, error: null, response: new Response(null, { status: 200 }) });
    expect(await d.resolveProductId('  ' + lien)).toMatchObject({ etat: 'trouve', id: '4821' });
    expect(invoke).toHaveBeenCalledWith('woo-produit', { body: { lien } });
  });

  it('404 : introuvable ; 503 : pas encore relié ; réseau : indisponible', async () => {
    invoke.mockResolvedValueOnce({ data: null, error: http(404, { message: 'Aucun produit' }) });
    expect(await d.resolveProductId(lien)).toEqual({ etat: 'introuvable' });
    invoke.mockResolvedValueOnce({ data: null, error: http(503, { message: 'WooCommerce pas encore relié' }) });
    expect(await d.resolveProductId(lien)).toEqual({ etat: 'non_relie', raison: RAISON_NON_RELIE });
    invoke.mockResolvedValueOnce({ data: null, error: new ErreurReseau(new Error('offline')) });
    expect(await d.resolveProductId(lien)).toEqual({ etat: 'non_relie', raison: RAISON_WOO_INDISPONIBLE });
    invoke.mockRejectedValueOnce(new Error('boom'));
    expect(await d.resolveProductId(lien)).toEqual({ etat: 'non_relie', raison: RAISON_WOO_INDISPONIBLE });
  });

  it("un lien que l'analyse refuse n'appelle pas le serveur", async () => {
    expect(await d.resolveProductId('https://cbdoo.fr/boutique/')).toEqual({ etat: 'lien_invalide' });
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('supabase/functions/woo-produit/logique.ts', () => {
  const ENV: Record<string, string> = { N8N_WOO_URL: 'http://n8n:5678/webhook/lumecav/woo-produit', N8N_LECTURE_SECRET: 's3cr3t', SHOP_HOSTS: 'cbdoo.fr, www.cbdoo.fr' };
  function dep(options: { appelant?: string | null; k?: boolean; env?: Record<string, string>; n8n?: Dependances['n8n'] } = {}) {
    const journal: string[] = [];
    const appels: unknown[] = [];
    const d: Dependances = {
      appelant: async () => (options.appelant === undefined ? 'uid-gauthier' : options.appelant),
      peutModifierK: async () => options.k ?? true,
      env: (cle) => (options.env ?? ENV)[cle],
      n8n:
        options.n8n ??
        (async (_u, _s, corps) => {
          appels.push(corps);
          return { statut: 200, texte: JSON.stringify({ trouve: true, id: 4821, statut: 'publish', nom: 'Lemon Haze', extra: 'x' }) };
        }),
      journal: (m) => journal.push(m),
    };
    return { d, journal, appels };
  }
  const lien = 'https://cbdoo.fr/produit/lemon-haze/';

  it('refuse sans POST, sans session, sans droit sur K', async () => {
    expect((await serveur.traiter('GET', { lien }, dep().d)).statut).toBe(405);
    expect((await serveur.traiter('POST', { lien }, dep({ appelant: null }).d)).statut).toBe(401);
    expect((await serveur.traiter('POST', { lien }, dep({ k: false }).d)).statut).toBe(403);
  });

  it('400 pour un lien illisible ou hors de la boutique, sans appeler n8n', async () => {
    const x = dep();
    expect(await serveur.traiter('POST', { lien: 'https://cbdoo.fr/boutique/' }, x.d)).toEqual({ statut: 400, corps: { message: serveur.MESSAGE_LIEN_INVALIDE } });
    expect(await serveur.traiter('POST', { lien: 'https://autre-boutique.fr/produit/lemon-haze/' }, x.d)).toEqual({
      statut: 400,
      corps: { message: 'Lien hors de la boutique : cbdoo.fr ou www.cbdoo.fr' },
    });
    expect(await serveur.traiter('POST', {}, x.d)).toMatchObject({ statut: 400 });
    expect(x.appels).toEqual([]);
  });

  it.each(['N8N_WOO_URL', 'N8N_LECTURE_SECRET', 'SHOP_HOSTS'])('503 "pas encore relié" sans %s', async (cle) => {
    const env = { ...ENV, [cle]: '' };
    const x = dep({ env });
    expect(await serveur.traiter('POST', { lien }, x.d)).toEqual({ statut: 503, corps: { message: serveur.MESSAGE_NON_RELIE } });
    expect(x.appels).toEqual([]);
  });

  it("envoie à n8n le slug ou l'ID, jamais le lien, et ne renvoie que les champs connus", async () => {
    const x = dep();
    expect(await serveur.traiter('POST', { lien }, x.d)).toEqual({ statut: 200, corps: { id: '4821', statut: 'publish', nom: 'Lemon Haze' } });
    await serveur.traiter('POST', { lien: 'https://www.cbdoo.fr/wp-admin/post.php?post=77&action=edit' }, x.d);
    expect(x.appels).toEqual([{ slug: 'lemon-haze' }, { id: '77' }]);
  });

  it("n8n : trouve false donne 404 ; son propre 404 (workflow inactif) donne 503, jamais « aucun produit »", async () => {
    const reponse = (statut: number, texte: string) => dep({ n8n: async () => ({ statut, texte }) }).d;
    expect(await serveur.traiter('POST', { lien }, reponse(200, '{"trouve":false}'))).toEqual({ statut: 404, corps: { message: serveur.MESSAGE_INTROUVABLE } });
    expect(await serveur.traiter('POST', { lien }, reponse(404, 'The requested webhook is not registered'))).toEqual({ statut: 503, corps: { message: serveur.MESSAGE_NON_RELIE } });
    expect((await serveur.traiter('POST', { lien }, reponse(500, '{}'))).statut).toBe(502);
    expect((await serveur.traiter('POST', { lien }, reponse(200, 'pas du json'))).statut).toBe(502);
    expect((await serveur.traiter('POST', { lien }, reponse(200, '{"trouve":true,"id":"12a"}'))).statut).toBe(502);
    expect((await serveur.traiter('POST', { lien }, reponse(200, '{"id":4821}'))).statut).toBe(502);
  });

  it('délai dépassé : 504 ; n8n injoignable : 502 ; le journal ne contient pas le secret', async () => {
    const expire = dep({
      n8n: async () => {
        const e = new Error('abort');
        e.name = 'AbortError';
        throw e;
      },
    });
    expect((await serveur.traiter('POST', { lien }, expire.d)).statut).toBe(504);
    const panne = dep({ n8n: async () => Promise.reject(new TypeError('fetch failed')) });
    expect((await serveur.traiter('POST', { lien }, panne.d)).statut).toBe(502);
    expect([...expire.journal, ...panne.journal].join(' ')).not.toContain('s3cr3t');
  });

  it('le message du client et du serveur pour "aucun produit" est le même', () => {
    expect(serveur.MESSAGE_INTROUVABLE).toBe(MESSAGE_INTROUVABLE_CLIENT);
    expect(serveur.MESSAGE_NON_RELIE).toBe(RAISON_NON_RELIE);
  });
});

describe('woo-produit.json', () => {
  const { brut, wf } = lireWorkflow('woo-produit.json');

  it('livré inactif, protégé par le secret partagé, sans secret dans le fichier', () => {
    expect(wf.id).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(wf.active).toBe(false);
    const webhook = noeud(wf, 'Webhook produit');
    expect(webhook.parameters).toMatchObject({ httpMethod: 'POST', path: 'lumecav/woo-produit', authentication: 'headerAuth', responseMode: 'responseNode' });
    expect(webhook.credentials?.httpHeaderAuth?.name).toBe('lumecav-webhook');
    expect(brut).not.toMatch(/\bck_[0-9a-f]{20,}|\bcs_[0-9a-f]{20,}|eyJ[A-Za-z0-9_-]{10,}/);
    for (const nom of ['Produit par ID', 'Produit par slug']) {
      const n = noeud(wf, nom);
      expect(n.credentials?.wooCommerceApi?.name).toBe('woocommerce-lecture');
      expect(n.onError).toBe('continueRegularOutput');
      expect(n.alwaysOutputData).toBe(true);
    }
    expect(suite(wf, 'Entrée valide ?', 1)).toEqual(['Réponse']);
    expect(suite(wf, 'Format CRM')).toEqual(['Réponse']);
  });

  it('Valider : un slug ou un ID, rien d\'autre', () => {
    const v = (body: unknown) => executerCode(codeDe(wf, 'Valider'), [{ body }])[0];
    expect(v({ slug: 'Lemon-Haze' })).toEqual({ mode: 'slug', slug: 'lemon-haze' });
    expect(v({ id: '4821' })).toEqual({ mode: 'id', id: '4821' });
    expect(v({ slug: '../etc' })).toMatchObject({ erreur: 'entrée invalide', http: 400 });
    expect(v({})).toMatchObject({ http: 400 });
  });

  it('Format CRM : un produit, aucun, plusieurs, une variation, une erreur', () => {
    const f = (demande: unknown, lus: unknown[]) => executerCode(codeDe(wf, 'Format CRM'), lus, { Valider: [demande] })[0];
    const slug = { mode: 'slug', slug: 'lemon-haze' };
    expect(f(slug, [{ id: 4821, slug: 'lemon-haze', status: 'draft', name: 'Lemon Haze' }])).toEqual({ http: 200, corps: { trouve: true, id: 4821, statut: 'draft', nom: 'Lemon Haze' } });
    expect(f(slug, [{}])).toEqual({ http: 200, corps: { trouve: false } });
    expect(f(slug, [{ id: 1, slug: 'lemon-haze-2' }])).toEqual({ http: 200, corps: { trouve: false } });
    expect(f(slug, [{ id: 1, slug: 'lemon-haze' }, { id: 2, slug: 'lemon-haze' }])).toMatchObject({ http: 502 });
    expect(f({ mode: 'id', id: '4822' }, [{ id: 4822, parent_id: 4821, status: 'publish', name: 'Lemon Haze - 1 g' }])).toMatchObject({ corps: { trouve: true, id: 4821 } });
    expect(f({ mode: 'id', id: '9' }, [{ id: 9, status: 'trash' }])).toEqual({ http: 200, corps: { trouve: false } });
    expect(f({ mode: 'id', id: '9' }, [{ error: { message: '404 - Invalid ID. woocommerce_rest_product_invalid_id' } }])).toEqual({ http: 200, corps: { trouve: false } });
    expect(f(slug, [{ error: { message: '401 - Unauthorized' } }])).toMatchObject({ http: 502 });
  });
});

describe('garde : le CRM ne calcule plus jamais un ID à partir du lien', () => {
  // Every source file under src/, as text (Vite's glob import, eager and raw).
  const sources = import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

  it('les sources sont bien lues', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    expect(Object.keys(sources)).toContain('/src/adapters/wordpress.ts');
  });

  it("aucun fichier ne contient idWooDepuisLien ni le petit hachage du slug de la maquette", () => {
    const fautifs = Object.entries(sources)
      .filter(([, texte]) => /idWooDepuisLien|\* ?31 ?\+ ?ch\.charCodeAt|% ?9000/.test(texte))
      .map(([f]) => f);
    expect(fautifs).toEqual([]);
  });
});
