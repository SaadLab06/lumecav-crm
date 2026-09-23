import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { ai, wordpress } from '@/adapters';
import type { StatutFiche } from '@/domain/constants';
import type { EtatPrix, Prix } from '@/domain/prix';
import { dateDuJour } from './horloge';
import { invaliderParcours } from './transverse';

/**
 * Data access for screen K, Fiches produit: the kanban list and the one product sheet
 * detail, plus one mutation hook per RPC in `supabase/migrations/0401_rpc_produits.sql`.
 *
 * `supabase.rpc()` is typed against `src/lib/types.generated.ts`, which this slice does not
 * own and which was generated before these RPCs existed (`npm run db:types` needs a clean
 * `db reset`, currently blocked by another agent's migration -- not mine to fix, reported
 * separately). `rpc()` calls below go through the small `appeler()` helper, which isolates
 * the one `as never` cast this needs to a single place rather than scattering it. Once
 * `types.generated.ts` is regenerated these calls stay correct as-is: the cast only widens
 * the function name, it never changes what is sent over the wire.
 */

async function appeler<T = null>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}

/* ---------- reading ---------- */

export interface FicheProduitLigne {
  id: string;
  cmdId: string;
  refFournisseur: string;
  batch: string | null;
  refCbdoo: string | null;
  categorie: string | null;
  caracteristiques: Record<string, string> | null;
  photoProduit: string | null;
  prixAchatG: number | null;
  nomPropose: { nom: string; origine: string | null } | null;
  commandeId: string;
  fournisseurNom: string;
}

export interface FicheProduit {
  ligneId: string;
  statut: StatutFiche;
  statutDepuis: string | null;
  thread: string | null;
  lienWp: string | null;
  idWoo: string | null;
  prix: Prix | null;
  prixEtat: EtatPrix;
  prixProposePar: string | null;
  prixValidePar: string | null;
  prixDate: string | null;
  verifIa: { points: string[]; date: string; relance?: boolean } | null;
  controle2: { points: string[]; date: string; relance?: boolean } | null;
  version: number;
  ligne: FicheProduitLigne;
}

const SELECT_FICHE = `
  ligne_id, statut, statut_depuis, thread, lien_wp, id_woo, prix, prix_etat,
  prix_propose_par, prix_valide_par, prix_date, verif_ia, controle2, version
`;

const SELECT_LIGNE = `
  id, cmd_id, ref_fournisseur, batch, ref_cbdoo, categorie, caracteristiques,
  photo_produit, prix_achat_g, nom_propose_id
`;

// The row shapes PostgREST returns for the three reads below, cast at the boundary with
// `.returns<T>()`: the views carry no generated relationship types to infer from.
//
// Why three reads and not one embed (review-wave8 R8-2): an embed such as
// `fiche_produit?select=*,ligne:ligne_id(...)` resolves through the foreign key against the
// base `ligne` and `commande` tables, whose select policies need `peut_voir('A')`. Gauthier
// reads `fiche_produit` (K) but not A, so the embed came back null and `aplatir` threw on
// `f.ligne.id` the first time a sheet existed. `ligne_lisible` and `commande_lisible` are
// readable by everyone signed in and redact the sensitive columns themselves.
interface FicheLue {
  ligne_id: string;
  statut: StatutFiche;
  statut_depuis: string | null;
  thread: string | null;
  lien_wp: string | null;
  id_woo: string | null;
  prix: Prix | null;
  prix_etat: string;
  prix_propose_par: string | null;
  prix_valide_par: string | null;
  prix_date: string | null;
  verif_ia: { points: string[]; date: string; relance?: boolean } | null;
  controle2: { points: string[]; date: string; relance?: boolean } | null;
  version: number;
}

interface LigneLue {
  id: string;
  cmd_id: string | null;
  ref_fournisseur: string | null;
  batch: string | null;
  ref_cbdoo: string | null;
  categorie: string | null;
  caracteristiques: Record<string, string> | null;
  photo_produit: string | null;
  prix_achat_g: number | null;
  nom_propose_id: string | null;
}

interface NomLu {
  id: string;
  nom: string;
  origine: string | null;
}

interface CommandeLue {
  id: string;
  fournisseur: { nom: string } | null;
}

/**
 * Reads the given sheets' lines, proposed names and orders, and flattens each sheet. Every
 * lookup is null-safe: a row the caller cannot read (a name without O, a supplier without
 * C or D) leaves its field empty instead of dropping the sheet or throwing.
 */
async function completer(fiches: readonly FicheLue[]): Promise<FicheProduit[]> {
  if (fiches.length === 0) return [];

  const { data: lignes, error: eLignes } = await supabase
    .from('ligne_lisible')
    .select(SELECT_LIGNE)
    .in('id', fiches.map((f) => f.ligne_id))
    .returns<LigneLue[]>();
  if (eLignes) throw new Error(eLignes.message);
  const parLigne = new Map((lignes ?? []).map((l) => [l.id, l]));

  const idsNoms = [...new Set((lignes ?? []).map((l) => l.nom_propose_id).filter((x): x is string => !!x))];
  const idsCmd = [...new Set((lignes ?? []).map((l) => l.cmd_id).filter((x): x is string => !!x))];

  const [noms, commandes] = await Promise.all([
    idsNoms.length
      ? supabase.from('nom_propose').select('id, nom, origine').in('id', idsNoms).returns<NomLu[]>()
      : Promise.resolve({ data: [] as NomLu[], error: null }),
    idsCmd.length
      ? supabase.from('commande_lisible').select('id, fournisseur(nom)').in('id', idsCmd).returns<CommandeLue[]>()
      : Promise.resolve({ data: [] as CommandeLue[], error: null }),
  ]);
  if (noms.error) throw new Error(noms.error.message);
  if (commandes.error) throw new Error(commandes.error.message);
  const parNom = new Map((noms.data ?? []).map((n) => [n.id, n]));
  const parCmd = new Map((commandes.data ?? []).map((c) => [c.id, c]));

  return fiches.map((f) => {
    const l = parLigne.get(f.ligne_id);
    const nom = l?.nom_propose_id ? parNom.get(l.nom_propose_id) : undefined;
    const cmd = l?.cmd_id ? parCmd.get(l.cmd_id) : undefined;
    return aplatir(f, l, nom, cmd);
  });
}

function aplatir(f: FicheLue, l: LigneLue | undefined, nom: NomLu | undefined, cmd: CommandeLue | undefined): FicheProduit {
  return {
    ligneId: f.ligne_id,
    statut: f.statut,
    statutDepuis: f.statut_depuis,
    thread: f.thread,
    lienWp: f.lien_wp,
    idWoo: f.id_woo,
    prix: f.prix,
    prixEtat: (f.prix_etat as EtatPrix) ?? 'à proposer',
    prixProposePar: f.prix_propose_par,
    prixValidePar: f.prix_valide_par,
    prixDate: f.prix_date,
    verifIa: f.verif_ia,
    controle2: f.controle2,
    version: f.version,
    ligne: {
      id: l?.id ?? f.ligne_id,
      cmdId: l?.cmd_id ?? '',
      refFournisseur: l?.ref_fournisseur ?? '',
      batch: l?.batch ?? null,
      refCbdoo: l?.ref_cbdoo ?? null,
      categorie: l?.categorie ?? null,
      caracteristiques: l?.caracteristiques ?? null,
      photoProduit: l?.photo_produit ?? null,
      prixAchatG: l?.prix_achat_g ?? null,
      nomPropose: nom ? { nom: nom.nom, origine: nom.origine } : null,
      commandeId: cmd?.id ?? l?.cmd_id ?? '',
      fournisseurNom: cmd?.fournisseur?.nom ?? '',
    },
  };
}

export const CLE_FICHES_PRODUIT = ['fiches-produit'] as const;

/**
 * The whole kanban: every `fiche_produit` row, across every `statut_fiche`. `actif` lets
 * the nav badge share this query (and its cache) without firing it for someone who cannot
 * see K.
 */
export function useFichesProduit(actif = true) {
  return useQuery({
    queryKey: CLE_FICHES_PRODUIT,
    enabled: actif,
    queryFn: async () => {
      const { data, error } = await supabase.from('fiche_produit').select(SELECT_FICHE).returns<FicheLue[]>();
      if (error) throw new Error(error.message);
      return completer(data ?? []);
    },
  });
}

/** One product sheet, screen K's detail view (`renderFicheProduit`). */
export function useFicheProduit(ligneId: string | null | undefined) {
  return useQuery({
    queryKey: [...CLE_FICHES_PRODUIT, ligneId],
    enabled: Boolean(ligneId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fiche_produit')
        .select(SELECT_FICHE)
        .eq('ligne_id', ligneId as string)
        .maybeSingle()
        .returns<FicheLue>();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const [fiche] = await completer([data]);
      return fiche ?? null;
    },
  });
}

/* ---------- writing ---------- */

/**
 * Every mutation invalidates the same two query keys: the kanban list and this one sheet.
 * Six seeded roles, no realtime on `fiche_produit` (PLAN.md risk R9), so invalidation after
 * the write is what keeps the screen current.
 */
function useFicheMutation<A extends unknown[]>(rpc: (...args: A) => Promise<void>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: A) => rpc(...args),
    onSuccess: (_data, args) => {
      const ligneId = args[0] as string;
      void client.invalidateQueries({ queryKey: CLE_FICHES_PRODUIT });
      void client.invalidateQueries({ queryKey: [...CLE_FICHES_PRODUIT, ligneId] });
      invaliderParcours(client);
    },
  });
}

/** Step 74. */
export function useNomValide() {
  return useFicheMutation((ligneId: string, refCbdoo: string) =>
    appeler('k_nom_valide', { p_ligne_id: ligneId, p_ref_cbdoo: refCbdoo }),
  );
}

/**
 * Step 84. Resolves the WooCommerce id client side (the CRM never writes to WordPress,
 * PLAN.md section 6), refuses before calling the RPC at all when it does not resolve, then
 * chains straight into the AI description check so it "auto-fires" from the user's point of
 * view while every network-shaped call stays in the browser.
 */
export function useFicheRedigee() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ ligneId, lien }: { ligneId: string; lien: string }) => {
      const aujourdhui = await dateDuJour();
      const idWoo = await wordpress.resolveProductId(lien);
      if (!idWoo) throw new Error('Aucun produit WooCommerce trouvé pour ce lien');
      await appeler('k_fiche_redigee', { p_ligne_id: ligneId, p_lien_wp: lien, p_id_woo: idWoo });
      const rapport = await ai.verifierDescription(lien, aujourdhui);
      await appeler('k_verif_ia', { p_ligne_id: ligneId, p_points: rapport.points, p_date: rapport.date });
    },
    onSuccess: (_d, { ligneId }) => {
      void client.invalidateQueries({ queryKey: CLE_FICHES_PRODUIT });
      void client.invalidateQueries({ queryKey: [...CLE_FICHES_PRODUIT, ligneId] });
      invaliderParcours(client);
    },
  });
}

/** "Modifier le lien", until the page goes live. Not a `statut_fiche` transition. */
export function useLienModifier() {
  return useFicheMutation((ligneId: string, lien: string, idWoo: string) =>
    appeler('k_lien_modifier', { p_ligne_id: ligneId, p_lien_wp: lien, p_id_woo: idWoo }),
  );
}

/** "Relancer la vérification": re-runs the same client-side AI check and persists it. */
export function useRelancerVerif() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ ligneId, lien }: { ligneId: string; lien: string }) => {
      const aujourdhui = await dateDuJour();
      const rapport = await ai.verifierDescription(lien, aujourdhui);
      await appeler('k_verif_ia', { p_ligne_id: ligneId, p_points: rapport.points, p_date: rapport.date });
    },
    onSuccess: (_d, { ligneId }) => {
      void client.invalidateQueries({ queryKey: CLE_FICHES_PRODUIT });
      void client.invalidateQueries({ queryKey: [...CLE_FICHES_PRODUIT, ligneId] });
      invaliderParcours(client);
    },
  });
}

/** Step 86. */
export function usePhotosOk() {
  return useFicheMutation((ligneId: string) => appeler('k_photos_ok', { p_ligne_id: ligneId }));
}

/** Step 87. */
export function useProposerPrix() {
  return useFicheMutation((ligneId: string, prix: Prix) =>
    appeler('k_proposer_prix', { p_ligne_id: ligneId, p_prix: prix }),
  );
}

/** Step 88. */
export function useValiderPrix() {
  return useFicheMutation((ligneId: string, prix: Prix) =>
    appeler('k_valider_prix', { p_ligne_id: ligneId, p_prix: prix }),
  );
}

/** Step 89. Unblocks order closing (step 80): the Reception agent's own RPC reads the
 * status this writes. Nothing more to signal from here. */
export function useEnLigne() {
  return useFicheMutation((ligneId: string) => appeler('k_en_ligne', { p_ligne_id: ligneId }));
}

/**
 * Step 91, chained into the second AI check (92) the same way `useFicheRedigee` chains into
 * the first: the click reads as one action, the network stays client side.
 */
export function useTermine() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ ligneId, lien }: { ligneId: string; lien: string }) => {
      const aujourdhui = await dateDuJour();
      await appeler('k_termine', { p_ligne_id: ligneId });
      const rapport = await ai.controleFinal(lien, aujourdhui);
      await appeler('k_controle2', { p_ligne_id: ligneId, p_points: rapport.points, p_date: rapport.date });
    },
    onSuccess: (_d, { ligneId }) => {
      void client.invalidateQueries({ queryKey: CLE_FICHES_PRODUIT });
      void client.invalidateQueries({ queryKey: [...CLE_FICHES_PRODUIT, ligneId] });
      invaliderParcours(client);
    },
  });
}

/** "Relancer le contrôle". */
export function useRelancerControle() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ ligneId, lien }: { ligneId: string; lien: string }) => {
      const aujourdhui = await dateDuJour();
      const rapport = await ai.controleFinal(lien, aujourdhui);
      await appeler('k_controle2', { p_ligne_id: ligneId, p_points: rapport.points, p_date: rapport.date });
    },
    onSuccess: (_d, { ligneId }) => {
      void client.invalidateQueries({ queryKey: CLE_FICHES_PRODUIT });
      void client.invalidateQueries({ queryKey: [...CLE_FICHES_PRODUIT, ligneId] });
      invaliderParcours(client);
    },
  });
}

/** "Corriger cette étape" on Nom validé / Fiche rédigée / Photos OK. */
export function useCorrigerFiche() {
  return useFicheMutation((ligneId: string, cible: StatutFiche) =>
    appeler('k_corriger_fiche', { p_ligne_id: ligneId, p_cible: cible }),
  );
}

/** "Corriger cette étape" on Prix proposés. */
export function useCorrigerPrixProposes() {
  return useFicheMutation((ligneId: string) => appeler('k_corriger_prix_proposes', { p_ligne_id: ligneId }));
}

/** "Corriger la validation des prix" / "Corriger cette étape" on Prix validés. */
export function useCorrigerPrixValides() {
  return useFicheMutation((ligneId: string) => appeler('k_corriger_prix_valides', { p_ligne_id: ligneId }));
}
