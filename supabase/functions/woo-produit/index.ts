// supabase/functions/woo-produit/index.ts
//
// Step 84's WooCommerce lookup (gap P1-1, wave 14). Every decision is in ./logique.ts, which
// vitest runs as is (tests/wordpress.test.ts); this file only wires the real clients in.
//
// Request, POST { lien } with the caller's Supabase JWT. Answers 200 { id, statut?, nom? },
// 404 no product, 400 bad link, 401, 403, 503 not configured, 502 or 504 on failure: see
// ./logique.ts for the full contract.
//
// Env: N8N_WOO_URL, N8N_LECTURE_SECRET, SHOP_HOSTS, plus the CORS allowlist of parcours
// (ALLOWED_ORIGINS, else SITE_URL). The secret is never logged; logs carry statuses only.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { entetes, originesAutorisees, traiter } from './logique.ts';
import type { Dependances } from './logique.ts';

const SANS_SESSION = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

Deno.serve(async (req: Request) => {
  const h = entetes(req.headers.get('origin'), originesAutorisees((cle) => Deno.env.get(cle)));
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });

  const utilisateur = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: SANS_SESSION,
  });

  let corps: unknown = null;
  if (req.method === 'POST' && Number(req.headers.get('content-length') ?? '0') <= 10_000) {
    try {
      corps = await req.json();
    } catch {
      corps = null;
    }
  }

  const dep: Dependances = {
    appelant: async () => {
      const { data } = await utilisateur.auth.getUser();
      return data?.user?.id ?? null;
    },
    peutModifierK: async () => {
      const { data } = await utilisateur.rpc('peut_modifier_ecran', { p_ecran: 'K' });
      return data === true;
    },
    env: (cle) => Deno.env.get(cle),
    n8n: async (url, secret, envoi, delaiMs) => {
      const arret = new AbortController();
      const minuteur = setTimeout(() => arret.abort(), delaiMs);
      try {
        const rep = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Lumecav-Secret': secret },
          body: JSON.stringify(envoi),
          signal: arret.signal,
          redirect: 'manual',
        });
        return { statut: rep.status, texte: await rep.text() };
      } catch (e) {
        if (arret.signal.aborted) {
          const err = new Error('délai dépassé');
          err.name = 'AbortError';
          throw err;
        }
        throw e;
      } finally {
        clearTimeout(minuteur);
      }
    },
    journal: (message) => console.error(message),
  };

  const res = await traiter(req.method, corps, dep);
  return new Response(JSON.stringify(res.corps), { status: res.statut, headers: h });
});
