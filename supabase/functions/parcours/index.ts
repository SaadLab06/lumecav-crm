// supabase/functions/parcours/index.ts
//
// The enforcement point for the restricted view. PLAN.md section 1.6.
//
// The `attenteDe()` rule hides *fields* (files, who, when, amounts) from LUMECAV and
// Gauthier, and only on steps that are not theirs. That is column level, row dependent and
// role dependent at once, and Postgres column privileges are granted to database roles
// while Supabase puts every logged in user on the single `authenticated` role. RLS cannot
// express it. So LUMECAV and Gauthier read an order's Parcours exclusively through this
// function, which applies `estExterne` and `redige` server side: the client cannot render
// what the server did not send. One relaxation (user decision, 2026-09-26): a step still to
// do keeps `qui2`, the role(s) expected on it, for the "who is next" block. A done or
// skipped step keeps no actor, date, file, amount or detail.
//
// It imports `src/domain/parcours.ts` by relative path, so Deno resolves the very same
// module the browser bundles and vitest exercises. That is why that module has no imports
// at all: Deno needs an exact file URL and rejects an extensionless specifier, while
// `tsconfig.json` (which this slice does not own) has no `allowImportingTsExtensions`, so
// neither `./constants` nor `./constants.ts` would work in both runtimes at once.
//
// Two request shapes, both POST:
//   { "id": "CMD-2026-014" }  ->  one Parcours, redacted for the caller
//   { "liste": true }         ->  the orders and parcels the caller may open

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import {
  echEvalAttendue,
  etapeDuMagasin,
  indexU,
  redige,
  suivi,
  suiviReception,
} from '../../../src/domain/parcours.ts';
import type {
  CommandeRow,
  FicheRow,
  JournalRow,
  LigneRow,
  ReceptionRow,
} from '../../../src/domain/parcours.ts';

const ENTETES_FIXES = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
} as const;

/**
 * The origins the function will echo in Access-Control-Allow-Origin.
 * Reads ALLOWED_ORIGINS (comma-separated) first, falling back to SITE_URL plus the
 * two local dev addresses. On the VPS the app and the API share one origin via Caddy,
 * so SITE_URL alone covers production and browsers there do not even send an Origin.
 */
function originesAutorisees(): string[] {
  const liste = Deno.env.get('ALLOWED_ORIGINS');
  if (liste) return liste.split(',').map((s) => s.trim()).filter(Boolean);
  const site = Deno.env.get('SITE_URL') ?? '';
  const locaux = ['http://localhost:5173', 'http://127.0.0.1:5173'];
  return site ? [site, ...locaux] : locaux;
}

/**
 * Builds the response headers for one request. If the request carries an Origin header
 * that matches the allowlist, that exact origin is echoed back with Vary: Origin.
 * Requests without an Origin header (server-to-server calls, the vitest suite) receive
 * no CORS header: the browser's same-origin policy does not require an
 * Access-Control-Allow-Origin response on same-origin fetches, and non-browser callers
 * never need it.
 */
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

/** Statuses at which a parcel is expected, so LUMECAV's list stays short. */
const STATUTS_COLIS = ['Payé', 'Expédié', 'Réception en cours'];

/**
 * The two roles whose step detail is collapsed, and whose landing list is narrowed. This
 * is the spec's restricted-view rule, not a screen permission: what they may open is still
 * decided by the `acces` matrix, checked above.
 */
const LE_MAGASIN = 'LUMECAV';
const LE_REDACTEUR = 'Gauthier';

Deno.serve(async (req: Request) => {
  const origine = req.headers.get('origin');
  const entetes = entetesAvecOrigine(origine);

  if (req.method === 'OPTIONS') return new Response('ok', { headers: entetes });

  const url = Deno.env.get('SUPABASE_URL') ?? '';
  const anon = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const autorisation = req.headers.get('Authorization') ?? '';

  // Who is calling. Read through the caller's own JWT, never from the request body.
  const clientUtilisateur = createClient(url, anon, {
    global: { headers: { Authorization: autorisation } },
  });
  const { data: auth } = await clientUtilisateur.auth.getUser();
  if (!auth?.user) return reponse({ message: 'Connexion requise' }, 401, entetes);

  // Everything below reads with the service role, because the whole point of this function
  // is to return rows the caller has no select on, minus the fields they may not see.
  const db = createClient(url, service);

  const { data: profil } = await db.from('profil').select('role').eq('id', auth.user.id).maybeSingle();
  const role: string | null = profil?.role ?? null;
  if (!role) return reponse({ message: 'Profil introuvable' }, 403, entetes);

  // Asked of the matrix with the caller's own JWT: app.peut_voir('U'), Admin rule included,
  // the same function every RLS policy reads. Never a role name (decision C2, NEW-9).
  const { data: voitU } = await clientUtilisateur.rpc('peut_voir_ecran', { p_ecran: 'U' });
  if (voitU !== true) return reponse({ message: 'Écran U · Parcours non accessible' }, 403, entetes);

  // One clock, the database's. No fallback to the host clock: without the app date the
  // step list would be computed against the wrong day, so refuse instead (NEW-5).
  const { data: dateDuJour } = await db.rpc('aujourd_hui');
  if (typeof dateDuJour !== 'string') return reponse({ message: 'Date du jour introuvable' }, 500, entetes);
  const aujourdhui: string = dateDuJour;

  let corps: { id?: string; liste?: boolean } = {};
  try {
    corps = await req.json();
  } catch {
    corps = {};
  }

  if (corps.liste) return reponse(await liste(db, role, aujourdhui), 200, entetes);
  if (!corps.id) return reponse({ message: 'Identifiant manquant' }, 400, entetes);

  return reponse(await unParcours(db, role, corps.id, aujourdhui), 200, entetes);
});

type Db = ReturnType<typeof createClient>;

async function unParcours(db: Db, role: string, id: string, aujourdhui: string) {
  if (id.startsWith('REC-')) {
    const { data: r } = await db.from('reception').select('*').eq('id', id).maybeSingle();
    if (!r) return { message: 'Réception introuvable' };
    const { data: journal } = await db.from('journal').select('*').eq('reception_id', id);
    const sv = suiviReception(r as unknown as ReceptionRow, (journal ?? []) as unknown as JournalRow[], aujourdhui);
    return {
      id,
      type: 'reception',
      titre: id,
      statut: '',
      echantillons: !!(r as { echantillons?: boolean }).echantillons,
      factureManquante: false,
      bloque: false,
      jours: 0,
      faites: sv.faites,
      etapes: redige(sv.etapes, role, sv.ctx),
    };
  }

  const { data: brut } = await db.from('commande').select('*, fournisseur(nom)').eq('id', id).maybeSingle();
  if (!brut) return { message: 'Commande introuvable' };

  const { data: lignes } = await db.from('ligne').select('*').eq('cmd_id', id).order('created_at');
  const { data: receptions } = await db.from('reception').select('*').eq('cmd_id', id);
  const { data: journal } = await db.from('journal').select('*');

  const ids = ((lignes ?? []) as unknown as LigneRow[]).map((l) => l.id);
  const { data: fichesRows } = ids.length
    ? await db.from('fiche_produit').select('*').in('ligne_id', ids)
    : { data: [] };

  const fiches: Record<string, FicheRow> = {};
  for (const f of (fichesRows ?? []) as unknown as FicheRow[]) fiches[f.ligne_id] = f;

  const jointure = brut as unknown as CommandeRow & { fournisseur?: { nom: string } | null };
  const commande: CommandeRow = {
    ...jointure,
    fournisseur_nom: jointure.fournisseur?.nom ?? jointure.fournisseur_lu,
  };

  const sv = suivi(
    commande,
    (lignes ?? []) as unknown as LigneRow[],
    (receptions ?? []) as unknown as ReceptionRow[],
    fiches,
    (journal ?? []) as unknown as JournalRow[],
    aujourdhui,
  );

  return {
    id,
    type: 'commande',
    titre: commande.fournisseur_nom ?? '',
    statut: commande.statut,
    echantillons: ((receptions ?? []) as unknown as ReceptionRow[]).some(echEvalAttendue),
    factureManquante: sv.factureManquante,
    bloque: sv.bloque,
    jours: sv.jours,
    faites: sv.faites,
    etapes: redige(sv.etapes, role, sv.ctx),
    defaut: indexU(sv.etapes, role),
  };
}

/**
 * The U landing list. Port of `renderU`'s no-argument branch: the parcels still to handle,
 * then the orders, filtered exactly as the mockup filters them.
 */
async function liste(db: Db, role: string, aujourdhui: string) {
  const { data: commandes } = await db
    .from('commande')
    .select('*, fournisseur(nom)')
    .order('date_creation');
  const { data: lignes } = await db.from('ligne').select('*');
  const { data: receptions } = await db.from('reception').select('*');
  const { data: fichesRows } = await db.from('fiche_produit').select('*');
  const { data: journal } = await db.from('journal').select('*');

  const fiches: Record<string, FicheRow> = {};
  for (const f of (fichesRows ?? []) as unknown as FicheRow[]) fiches[f.ligne_id] = f;
  const toutesLignes = (lignes ?? []) as unknown as LigneRow[];
  const toutesRecs = (receptions ?? []) as unknown as ReceptionRow[];
  const toutJournal = (journal ?? []) as unknown as JournalRow[];

  const colis = toutesRecs
    .filter((r) => !r.cmd_id && (!r.echantillons || !r.photos_echantillons))
    .sort((a, b) => (a.id < b.id ? 1 : -1))
    .map((r) => {
      const sv = suiviReception(r, toutJournal.filter((j) => j.objet === 'Réception ' + r.id), aujourdhui);
      return {
        id: r.id,
        type: 'reception' as const,
        titre: r.expediteur ?? '',
        statut: '',
        echantillons: r.echantillons,
        courant: sv.courant ? sv.courant.etape : '',
        bloque: false,
        courantLumecav: true,
      };
    });

  const ordres = (commandes ?? [])
    .map((brut) => {
      const jointure = brut as unknown as CommandeRow & { fournisseur?: { nom: string } | null };
      return { ...jointure, fournisseur_nom: jointure.fournisseur?.nom ?? jointure.fournisseur_lu };
    })
    .filter((c) => c.statut !== 'Annulée')
    .filter((c) => {
      // LUMECAV only sees an order once a parcel is expected; Gauthier only sees one that
      // carries a new product, because the sheet steps are the only ones that are his.
      if (role === LE_MAGASIN) return STATUTS_COLIS.includes(c.statut);
      if (role === LE_REDACTEUR) return toutesLignes.some((l) => l.cmd_id === c.id && l.nouveau === 'oui');
      return true;
    })
    .map((c) => {
      const sv = suivi(
        c,
        toutesLignes.filter((l) => l.cmd_id === c.id),
        toutesRecs.filter((r) => r.cmd_id === c.id),
        fiches,
        toutJournal,
        aujourdhui,
      );
      return {
        id: c.id,
        type: 'commande' as const,
        titre: c.fournisseur_nom ?? '',
        statut: c.statut,
        echantillons: false,
        courant: sv.courant ? sv.courant.etape : '',
        bloque: sv.bloque,
        // The nav badge on U counts the orders whose current step is the warehouse's.
        courantLumecav: etapeDuMagasin(sv.courant),
      };
    });

  return { colis, commandes: ordres };
}
