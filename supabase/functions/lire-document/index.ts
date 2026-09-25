// supabase/functions/lire-document/index.ts
//
// Real document reading (spec steps 3, 4, 21 and 29). The browser never talks to n8n: it
// posts the file here with its Supabase JWT, this function checks who is calling and what
// they may edit, then forwards the file to the n8n workflow `LUMECAV · Lecture document
// (Mistral OCR)` (deploy/n8n/workflows/lecture-document.json) with the shared secret, and
// returns n8n's JSON as is:
//   devis, facture  { mode, nom, fournisseurLu, montant, iban?, dateFacture?, lignes: [{ ref, q, p }] }
//   etiquette       { nom, exp?, transp?, illisible }
//   unreadable      { erreur, detail? }
// All three with HTTP 200: n8n processed the document. 502 or 504 { erreur, detail } means
// the service failed (n8n error, bad answer, unreachable, timeout) and 503 that it is not
// configured; the client (src/adapters/ai.ts reponseLecture) throws on those and never
// records them as an unreadable document.
//
// Request, POST: { type: 'devis' | 'facture' | 'etiquette', nom, mime, data: base64 }.
//
// Authorisation asks the access matrix with the caller's own JWT, never a role name:
//   devis      edit right on B (Nouvelle commande, step 3)
//   facture    edit right on B (step 4, order created from an invoice) or C (step 20-21)
//   etiquette  edit right on F (Réceptions, step 29)
//
// The document and the secret are never logged. Env: N8N_LECTURE_URL, N8N_LECTURE_SECRET.
// CORS mirrors supabase/functions/parcours: only an allowlisted Origin is echoed.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const ENTETES_FIXES = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
} as const;

/** Same rule as parcours: ALLOWED_ORIGINS, else SITE_URL plus the two local dev addresses. */
function originesAutorisees(): string[] {
  const liste = Deno.env.get('ALLOWED_ORIGINS');
  if (liste) return liste.split(',').map((s) => s.trim()).filter(Boolean);
  const site = Deno.env.get('SITE_URL') ?? '';
  const locaux = ['http://localhost:5173', 'http://127.0.0.1:5173'];
  return site ? [site, ...locaux] : locaux;
}

function entetesAvecOrigine(origine: string | null): Record<string, string> {
  const h: Record<string, string> = { ...ENTETES_FIXES };
  if (origine !== null && originesAutorisees().includes(origine)) {
    h['Access-Control-Allow-Origin'] = origine;
    h['Vary'] = 'Origin';
  }
  return h;
}

function reponse(corps: unknown, statut: number, entetes: Record<string, string>): Response {
  return new Response(JSON.stringify(corps), { status: statut, headers: entetes });
}

const TYPES = ['devis', 'facture', 'etiquette'] as const;
type TypeDocument = (typeof TYPES)[number];

const MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

/**
 * 10 MiB of file. It goes on base64 inside JSON (4/3 of its size, about 13.4 MiB), and n8n
 * refuses a request body over 16 MiB by default. The client holds the same figure and message
 * (src/adapters/ai.ts TAILLE_MAX_LECTURE) and checks it before any upload or read.
 */
const TAILLE_MAX = 10 * 1024 * 1024;
const TROP_GROS = 'Fichier trop gros (10 Mo au plus)';

/** n8n's own Mistral call times out at 90 s. */
const DELAI_MS = 100_000;

const ECRANS: Record<TypeDocument, string[]> = {
  devis: ['B'],
  facture: ['B', 'C'],
  etiquette: ['F'],
};

/** Decoded size of a base64 string, without decoding it. */
function tailleDecodee(b64: string): number {
  const rembourrage = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - rembourrage;
}

Deno.serve(async (req: Request) => {
  const entetes = entetesAvecOrigine(req.headers.get('origin'));

  if (req.method === 'OPTIONS') return new Response('ok', { headers: entetes });
  if (req.method !== 'POST') return reponse({ message: 'POST attendu' }, 405, entetes);

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const autorisation = req.headers.get('Authorization') ?? '';

  // Who is calling, read through the caller's own JWT.
  const clientUtilisateur = createClient(url, anon, {
    global: { headers: { Authorization: autorisation } },
  });
  const { data: auth } = await clientUtilisateur.auth.getUser();
  if (!auth?.user) return reponse({ message: 'Connexion requise' }, 401, entetes);

  const longueur = Number(req.headers.get('content-length') ?? '0');
  if (longueur > TAILLE_MAX * 1.4) return reponse({ message: TROP_GROS }, 413, entetes);

  let corps: { type?: unknown; nom?: unknown; mime?: unknown; data?: unknown };
  try {
    corps = await req.json();
  } catch {
    return reponse({ message: 'JSON invalide' }, 400, entetes);
  }

  const type = corps.type as TypeDocument;
  if (!TYPES.includes(type)) return reponse({ message: 'Type de document inconnu' }, 400, entetes);
  const mime = typeof corps.mime === 'string' ? corps.mime : '';
  if (!MIMES.includes(mime)) return reponse({ message: 'Format non pris en charge : PDF, JPEG, PNG ou WebP' }, 415, entetes);
  const data = typeof corps.data === 'string' ? corps.data : '';
  if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return reponse({ message: 'Fichier manquant' }, 400, entetes);
  if (tailleDecodee(data) > TAILLE_MAX) return reponse({ message: TROP_GROS }, 413, entetes);
  const nom = typeof corps.nom === 'string' ? corps.nom.slice(0, 200) : '';

  // The access matrix, asked with the caller's JWT (Admin rule included).
  let autorise = false;
  for (const ecran of ECRANS[type]) {
    const { data: ok } = await clientUtilisateur.rpc('peut_modifier_ecran', { p_ecran: ecran });
    if (ok === true) {
      autorise = true;
      break;
    }
  }
  if (!autorise) {
    return reponse({ message: 'Écran ' + ECRANS[type].join(' ou ') + ' non modifiable' }, 403, entetes);
  }

  const cible = Deno.env.get('N8N_LECTURE_URL') ?? '';
  const secret = Deno.env.get('N8N_LECTURE_SECRET') ?? '';
  if (!cible || !secret) return reponse({ message: 'Lecture de documents non configurée' }, 503, entetes);

  const arret = new AbortController();
  const minuteur = setTimeout(() => arret.abort(), DELAI_MS);
  try {
    const r = await fetch(cible, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Lumecav-Secret': secret },
      body: JSON.stringify({ type, nom, mime, data }),
      signal: arret.signal,
    });
    if (!r.ok) {
      // Status only: the body could echo the request.
      console.error('lire-document: n8n a répondu HTTP ' + r.status);
      return reponse({ erreur: 'lecture impossible', detail: 'service de lecture HTTP ' + r.status }, 502, entetes);
    }
    // Size-capped before parsing, and only the fields the CRM reads go back to the browser
    // (docs/review-ocr.md O-1, O-3): whatever else n8n might return stays here.
    const texte = await r.text();
    if (texte.length > 1_000_000) {
      return reponse({ erreur: 'lecture impossible', detail: 'réponse trop volumineuse' }, 502, entetes);
    }
    let lu: Record<string, unknown> | null = null;
    try {
      const brut: unknown = JSON.parse(texte);
      if (brut && typeof brut === 'object' && !Array.isArray(brut)) lu = brut as Record<string, unknown>;
    } catch {
      lu = null;
    }
    if (!lu) {
      return reponse({ erreur: 'lecture impossible', detail: 'réponse illisible' }, 502, entetes);
    }
    const champs =
      type === 'etiquette'
        ? ['nom', 'exp', 'transp', 'illisible', 'erreur', 'detail']
        : ['mode', 'nom', 'fournisseurLu', 'montant', 'iban', 'dateFacture', 'lignes', 'erreur', 'detail'];
    const resultat = Object.fromEntries(champs.filter((k) => k in lu!).map((k) => [k, lu![k]]));
    return reponse(resultat, 200, entetes);
  } catch (e) {
    const expire = e instanceof DOMException && e.name === 'AbortError';
    console.error('lire-document: ' + (expire ? 'délai dépassé' : 'n8n injoignable'));
    return reponse(
      { erreur: 'lecture impossible', detail: expire ? 'délai dépassé' : 'service de lecture injoignable' },
      expire ? 504 : 502,
      entetes,
    );
  } finally {
    clearTimeout(minuteur);
  }
});
