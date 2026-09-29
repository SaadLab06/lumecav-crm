// supabase/functions/comptes/index.ts
//
// Admin actions on another person's account: reset the password, remove a lost phone's
// 2FA (docs/gaps.md P1-5). Every decision is in ./logique.ts, which vitest runs as is;
// this file only wires the real clients in.
//
// Request, POST { action: 'reinitialiser_mdp' | 'retirer_2fa', id: <profil uuid> } with the
// caller's Supabase JWT. Answers:
//   200 { role, mot_de_passe, journal }        reset done; the password is shown once
//   200 { role, retires, restants, journal }   factors removed (restants > 0: only in part,
//                                              the client says so, the Journal too)
//   400 bad request, 401 no session, 403 not S modifier / not aal2 ('MFA requise') / own
//   account, 404 unknown account, 409 nothing to remove, 502 GoTrue refused, 503 no key.
//
// Env: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (all set by the edge
// runtime), plus the CORS allowlist of parcours (ALLOWED_ORIGINS, else SITE_URL).
// Logs carry statuses only.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import { entetes, originesAutorisees, traiter } from './logique.ts';
import type { Dependances } from './logique.ts';

const SANS_SESSION = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

Deno.serve(async (req: Request) => {
  const h = entetes(req.headers.get('origin'), originesAutorisees((cle) => Deno.env.get(cle)));
  const reponse = (corps: unknown, statut: number) =>
    new Response(JSON.stringify(corps), { status: statut, headers: h });

  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });
  if (req.method !== 'POST') return reponse({ message: 'POST attendu' }, 405);

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

  const utilisateur = createClient(url, anon, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    auth: SANS_SESSION,
  });
  const admin = service ? createClient(url, service, { auth: SANS_SESSION }) : null;

  let corps: unknown = null;
  try {
    corps = await req.json();
  } catch {
    corps = null;
  }

  const dep: Dependances = {
    appelant: async () => {
      const { data } = await utilisateur.auth.getUser();
      return data?.user?.id ?? null;
    },
    rpc: async (fn, args) => {
      const { data, error } = await utilisateur.rpc(fn, args);
      return { data, error: error ? { message: error.message, code: error.code } : null };
    },
    admin: admin
      ? {
          changerMotDePasse: async (id, motDePasse) => {
            const { error } = await admin.auth.admin.updateUserById(id, { password: motDePasse });
            return { error: error ? { status: error.status } : null };
          },
          listerFacteurs: async (id) => {
            const { data, error } = await admin.auth.admin.mfa.listFactors({ userId: id });
            return {
              data: data ? data.factors.map((f: { id: string }) => ({ id: f.id })) : null,
              error: error ? { status: error.status } : null,
            };
          },
          supprimerFacteur: async (id, facteurId) => {
            const { error } = await admin.auth.admin.mfa.deleteFactor({ id: facteurId, userId: id });
            return { error: error ? { status: error.status } : null };
          },
        }
      : null,
    aleatoire: (n) => crypto.getRandomValues(new Uint8Array(n)),
    journaliser: (message) => console.error(message),
  };

  const r = await traiter(corps, dep);
  return reponse(r.corps, r.statut);
});
