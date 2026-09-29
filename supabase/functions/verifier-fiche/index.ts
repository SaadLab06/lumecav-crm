// supabase/functions/verifier-fiche/index.ts
//
// Steps 85 and 92, the two AI page checks (gap P1-2, wave 14). Every decision is in
// ./logique.ts, which vitest runs as is (tests/ai-verif.test.ts); this file only wires the
// real clients in.
//
// Request, POST { ligne_id, etape: 85 | 92 } with the caller's Supabase JWT. Answers
// 200 { ecrit: true, rapport } once the report is stored (verified or "non vérifié"), 400,
// 401, 403, 404, 409 when the RPC refuses, 503 without a service key: see ./logique.ts.
//
// Env: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (set by the edge runtime),
// N8N_VERIF_URL, N8N_LECTURE_SECRET, SHOP_HOSTS, plus the CORS allowlist of parcours
// (ALLOWED_ORIGINS, else SITE_URL). Logs carry statuses only: never the secret, the page or
// the report.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { entetes, originesAutorisees, traiter } from './logique.ts';
import type { Dependances, FicheLue, LigneLue } from './logique.ts';

const SANS_SESSION = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

Deno.serve(async (req: Request) => {
  const h = entetes(req.headers.get('origin'), originesAutorisees((cle) => Deno.env.get(cle)));
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const utilisateur = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: SANS_SESSION,
  });
  const admin = service ? createClient(url, service, { auth: SANS_SESSION }) : null;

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
    lireFiche: async (ligneId) => {
      const [f, l] = await Promise.all([
        utilisateur
          .from('fiche_produit')
          .select('lien_wp, id_woo, id_woo_verifie, prix, prix_etat, statut')
          .eq('ligne_id', ligneId)
          .maybeSingle(),
        utilisateur.from('ligne_lisible').select('ref_cbdoo, caracteristiques').eq('id', ligneId).maybeSingle(),
      ]);
      return {
        fiche: f.error ? null : ((f.data as FicheLue | null) ?? null),
        ligne: l.error ? null : ((l.data as LigneLue | null) ?? null),
      };
    },
    ecrire: admin
      ? async (fn, args) => {
          const { data, error } = await admin.rpc(fn, args);
          return { data, error: error ? { message: error.message, code: error.code } : null };
        }
      : null,
    env: (cle) => Deno.env.get(cle),
    n8n: async (cible, secret, envoi, delaiMs) => {
      const arret = new AbortController();
      const minuteur = setTimeout(() => arret.abort(), delaiMs);
      try {
        const rep = await fetch(cible, {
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
