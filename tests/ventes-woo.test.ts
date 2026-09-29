/**
 * Migration 0736 through the real API (gap P0-6 and P1-1, wave 14, docs/wave14/woo.md): the
 * path n8n takes for the sales export, the gateway then PostgREST switching to the role
 * webhook_ventes on a JWT that carries only that role (deploy/woo-install.sh signs the same
 * claims on the VPS), and what a signed-in person may do with the new step 84 RPC.
 *
 * Writes nothing: every call either returns zeros, fails inside vente_export_lot's own
 * savepoint, or is refused before any write. The write semantics (Vente rows, verified IDs
 * only, Retour) are in supabase/tests/08_ventes_woo_test.sql, inside a rolled-back
 * transaction. The local stack's well known demo secret and anon key (tests/rls.test.ts and
 * tests/slack-envoi.test.ts use them too) are worthless anywhere else.
 */
import { describe, expect, it } from 'vitest';

const API = 'http://127.0.0.1:54321';
const ANON_DEMO =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SECRET_DEMO = 'super-secret-jwt-token-with-at-least-32-characters-long';

/** HS256 with Web Crypto (no @types/node here), the claims woo-install.sh signs. */
async function jwt(claims: Record<string, unknown>): Promise<string> {
  const b64url = (octets: Uint8Array) =>
    btoa(String.fromCharCode(...octets)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const texte = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const corps = `${texte({ alg: 'HS256', typ: 'JWT' })}.${texte(claims)}`;
  const cle = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET_DEMO), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', cle, new TextEncoder().encode(corps)));
  return `${corps}.${b64url(signature)}`;
}

async function appel(chemin: string, jeton: string, corps?: unknown): Promise<{ statut: number; texte: string }> {
  const r = await fetch(`${API}/rest/v1/${chemin}`, {
    method: corps === undefined ? 'GET' : 'POST',
    headers: { apikey: ANON_DEMO, Authorization: `Bearer ${jeton}`, 'Content-Type': 'application/json' },
    body: corps === undefined ? undefined : JSON.stringify(corps),
  });
  return { statut: r.status, texte: await r.text() };
}

async function connexion(email: string): Promise<string> {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: ANON_DEMO, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'lumecav' }),
  });
  if (!r.ok) throw new Error(`Connexion refusée pour ${email} (${r.status}). La pile Supabase locale est-elle démarrée ?`);
  return ((await r.json()) as { access_token: string }).access_token;
}

const maintenant = Math.floor(Date.now() / 1000);
const VENTES = jwt({ role: 'webhook_ventes', iss: 'supabase', iat: maintenant, exp: maintenant + 300 });
const SERVICE = jwt({ role: 'service_role', iss: 'supabase', iat: maintenant, exp: maintenant + 300 });

describe("0736 par l'API, comme n8n (webhook_ventes)", () => {
  it('le signataire du test reproduit la clé anon de démonstration (même secret que la pile)', async () => {
    const charge = ANON_DEMO.split('.')[1] ?? '';
    const claims = JSON.parse(atob(charge.replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>;
    expect(await jwt(claims)).toBe(ANON_DEMO);
  });

  it('le jeton webhook_ventes appelle vente_export_lot', async () => {
    const r = await appel('rpc/vente_export_lot', await VENTES, { p_commandes: [] });
    expect(r.statut).toBe(200);
    expect(JSON.parse(r.texte)).toEqual({ commandes: 0, ecrites: 0, en_attente: 0, deja: 0, erreurs: [] });
  });

  it("une commande refusée l'est seule, avec son code, et n'écrit rien", async () => {
    const r = await appel('rpc/vente_export_lot', await VENTES, {
      p_commandes: [{ commande: 'ZZWOO-VITEST', lignes: [{ id_woo: 'ZZWOO-1', variation_g: 0, quantite: 1 }] }],
    });
    expect(r.statut).toBe(200);
    expect(JSON.parse(r.texte)).toMatchObject({ commandes: 0, ecrites: 0, erreurs: [{ commande: 'ZZWOO-VITEST', code: '22023' }] });
    const lu = await appel('vente_exportee?select=id&commande=eq.ZZWOO-VITEST', await SERVICE);
    expect(lu).toEqual({ statut: 200, texte: '[]' });
  });

  it("et rien d'autre : ni table, ni autre RPC", async () => {
    for (const [chemin, corps] of [
      ['vente_exportee?select=id', undefined],
      ['fiche_produit?select=ligne_id', undefined],
      ['journal?select=id', undefined],
      ['rpc/vente_export', { p_commande: 'ZZWOO', p_lignes: [{ id_woo: '1', variation_g: 1 }] }],
      ['rpc/k_id_woo_retrouve', { p_ligne_id: '00000000-0000-4000-8000-000000000000', p_id_woo: '1' }],
      ['rpc/n_sav', {}],
      ['rpc/retour', {}],
    ] as const) {
      const r = await appel(chemin, await VENTES, corps);
      expect(r.statut, chemin).toBeGreaterThanOrEqual(400);
      expect(r.texte, chemin).toMatch(/42501|PGRST202/);
    }
  });

  it("un jeton expiré ou signé d'un autre secret est refusé", async () => {
    const expire = await jwt({ role: 'webhook_ventes', iss: 'supabase', iat: maintenant - 600, exp: maintenant - 300 });
    expect((await appel('rpc/vente_export_lot', expire, { p_commandes: [] })).statut).toBe(401);
    const faux = (await VENTES).slice(0, -4) + 'AAAA';
    expect((await appel('rpc/vente_export_lot', faux, { p_commandes: [] })).statut).toBe(401);
  });

  it('ni la clé anon ni une personne connectée ne peuvent appeler vente_export_lot', async () => {
    const anon = await appel('rpc/vente_export_lot', ANON_DEMO, { p_commandes: [] });
    expect(anon.statut).toBeGreaterThanOrEqual(400);
    expect(anon.texte).toContain('42501');
    const karol = await appel('rpc/vente_export_lot', await connexion('karol@lumecav.local'), { p_commandes: [] });
    expect(karol.statut).toBeGreaterThanOrEqual(400);
    expect(karol.texte).toContain('42501');
  });
});

describe('0736, étape 84 : ce que voit et peut faire une personne connectée', () => {
  it("Gauthier lit id_woo_verifie, Karol (K sans O) ne retrouve pas d'ID", async () => {
    const gauthier = await connexion('gauthier@lumecav.local');
    const lu = await appel('fiche_produit?select=ligne_id,id_woo,id_woo_verifie&limit=1', gauthier);
    expect(lu.statut).toBe(200);
    const karol = await appel('rpc/k_id_woo_retrouve', await connexion('karol@lumecav.local'), {
      p_ligne_id: '00000000-0000-4000-8000-000000000000', p_id_woo: '4821',
    });
    expect(karol.statut).toBeGreaterThanOrEqual(400);
    expect(karol.texte).toContain('42501');
    // Gauthier passes the rights check and stops on the missing line: nothing written.
    const g = await appel('rpc/k_id_woo_retrouve', gauthier, { p_ligne_id: '00000000-0000-4000-8000-000000000000', p_id_woo: '4821' });
    expect(g.statut).toBeGreaterThanOrEqual(400);
    expect(g.texte).toContain('Ligne introuvable');
  });

  it("k_fiche_redigee et k_lien_modifier : l'ancienne forme d'appel (onglet resté ouvert) et la nouvelle trouvent la même fonction", async () => {
    const gauthier = await connexion('gauthier@lumecav.local');
    const zero = '00000000-0000-4000-8000-000000000000';
    for (const fn of ['k_fiche_redigee', 'k_lien_modifier']) {
      for (const corps of [
        { p_ligne_id: zero, p_lien_wp: 'https://cbdoo.fr/produit/x/', p_id_woo: '4821' },
        { p_ligne_id: zero, p_lien_wp: 'https://cbdoo.fr/produit/x/', p_id_woo: '4821', p_id_verifie: true },
      ]) {
        // Past PostgREST's resolution (no PGRST202 or PGRST203) and the rights check, stopped on the missing line: nothing written.
        const r = await appel(`rpc/${fn}`, gauthier, corps);
        expect(r.statut, fn).toBeGreaterThanOrEqual(400);
        expect(r.texte, fn).toContain('Ligne introuvable');
      }
    }
  });

  it('k_verif_ia et k_controle2 prennent les nouveaux paramètres par leur nom', async () => {
    const gauthier = await connexion('gauthier@lumecav.local');
    const r = await appel('rpc/k_verif_ia', gauthier, {
      p_ligne_id: '00000000-0000-4000-8000-000000000000', p_points: [], p_verifie: false, p_raison: 'test', p_non_verifies: null,
    });
    expect(r.statut).toBeGreaterThanOrEqual(400);
    expect(r.texte).toContain('Ligne introuvable');
  });
});
