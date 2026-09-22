import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { queryClient } from '@/lib/queryClient';
import type { Tables } from '@/lib/types.generated';
import { dateDuJour } from './horloge';
import { invaliderParcours } from './transverse';

/**
 * TanStack Query hooks for phase A (screens A, B, C, D). Every mutation calls one of the
 * RPCs in `supabase/migrations/0200_rpc_commandes.sql`: the client never UPDATEs
 * `commande.statut` or a generated field directly.
 *
 * `src/lib/types.generated.ts` is generated from the schema wave 1 shipped, before this
 * slice's RPCs existed, so `Database['public']['Functions']` carries none of them
 * (`{ [_ in never]: never }`). `rpc()` below is a single, narrowly typed escape hatch so
 * every call site still gets a typed return value without editing the generated file,
 * which this agent does not own.
 */

export type Commande = Tables<'commande'>;
export type Ligne = Tables<'ligne'>;
export type Fournisseur = Tables<'fournisseur'>;
export type Avoir = Tables<'avoir'>;

type SupabaseRpc = (
  fn: string,
  args?: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: { message: string } | null }>;

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const appel = supabase.rpc.bind(supabase) as unknown as SupabaseRpc;
  const { data, error } = await appel(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/**
 * The same call for an RPC that stamps a business date. `p_aujourdhui` is filled from
 * `app.aujourd_hui()` and never from the client, so an arbitrary date can no longer reach
 * `journal.quand`, `commande.date_paiement` or `livraison_attendue` (wave 4 finding 7).
 */
async function rpcDate<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  return rpc<T>(fn, { ...args, p_aujourdhui: await dateDuJour() });
}

/**
 * "Today" for every RPC that stamps a business date, read from `app.aujourd_hui()`.
 *
 * Wave 4 finding 7: this used to re-export the frozen `DATE_DEMO` constant, so the client
 * pushed a date of its own into `journal.quand`, `commande.date_paiement` and
 * `livraison_attendue` while `jour_suivant()` moved the database's own clock away from it.
 * One clock, and it is the database's. `p_aujourdhui` stays in the RPC signatures, which
 * this slice does not own; it now always carries the database's own answer.
 */
export { dateDuJour };

/* ---------------------------------------------------------------------------
 * Query keys
 * ------------------------------------------------------------------------- */

export const CLE_COMMANDES = ['commandes'] as const;
export const CLE_COMMANDE = (id: string) => ['commande', id] as const;
export const CLE_FOURNISSEURS = ['fournisseurs'] as const;

/* ---------------------------------------------------------------------------
 * Queries
 * ------------------------------------------------------------------------- */

/** Screen A: every order, kanban and archive both read from this one list. */
export function useCommandes() {
  return useQuery({
    queryKey: CLE_COMMANDES,
    queryFn: async (): Promise<Commande[]> => {
      const { data, error } = await supabase
        .from('commande_lisible')
        .select('*')
        .order('date_creation', { ascending: true })
        .returns<Commande[]>();
      if (error) throw error;
      return data;
    },
  });
}

export function useFournisseurs() {
  return useQuery({
    queryKey: CLE_FOURNISSEURS,
    queryFn: async (): Promise<Fournisseur[]> => {
      const { data, error } = await supabase.from('fournisseur').select('*').order('nom');
      if (error) throw error;
      return data;
    },
  });
}

export interface FicheCommande {
  commande: Commande;
  lignes: Ligne[];
  avoirs: Avoir[];
  fournisseur: Fournisseur | null;
}

/** Screen C (and B3, once an order exists): the full record in one round trip. */
export function useFicheCommande(cmdId: string | undefined) {
  return useQuery({
    queryKey: CLE_COMMANDE(cmdId ?? ''),
    queryFn: async (): Promise<FicheCommande> => {
      const [{ data: commande, error: eCmd }, { data: lignes, error: eLignes }, { data: avoirs, error: eAvoirs }] =
        await Promise.all([
          supabase.from('commande_lisible').select('*').eq('id', cmdId!).returns<Commande[]>().single(),
          supabase.from('ligne_lisible').select('*').eq('cmd_id', cmdId!).order('created_at').returns<Ligne[]>(),
          supabase.from('avoir_lisible').select('*').eq('cmd_id', cmdId!).order('created_at').returns<Avoir[]>(),
        ]);
      if (eCmd) throw eCmd;
      if (eLignes) throw eLignes;
      if (eAvoirs) throw eAvoirs;

      let fournisseur: Fournisseur | null = null;
      if (commande.fournisseur_id) {
        const { data, error } = await supabase
          .from('fournisseur')
          .select('*')
          .eq('id', commande.fournisseur_id)
          .maybeSingle();
        if (error) throw error;
        fournisseur = data;
      }

      return { commande, lignes: lignes ?? [], avoirs: avoirs ?? [], fournisseur };
    },
    enabled: Boolean(cmdId),
  });
}

export interface LigneBlocage {
  cmd_id: string;
  pret_a_produire: string | null;
  litige_tranche_le: string | null;
}

/** The two badge inputs the kanban card needs from `ligne` that Phase A itself does not
 *  own writing (Litige / Problème fournisseur come from screens H and I): read only,
 *  through the same `ligne_select` RLS policy screen A already reads under. */
export function useLignesBlocages() {
  return useQuery({
    queryKey: ['lignes-blocages'],
    queryFn: async (): Promise<LigneBlocage[]> => {
      const { data, error } = await supabase
        .from('ligne_lisible')
        .select('cmd_id, pret_a_produire, litige_tranche_le').returns<Ligne[]>();
      if (error) throw error;
      return data;
    },
  });
}

/** Whether an order already has a reception linked. Drives the paiement/expedition
 *  correction guards, which are the reception based anchor (never conflated with
 *  cancellation, which is statut based). */
export function useReceptionLiee(cmdId: string | undefined) {
  return useQuery({
    queryKey: ['reception-liee', cmdId],
    queryFn: async (): Promise<boolean> => {
      const { count, error } = await supabase
        .from('reception')
        .select('id', { count: 'exact', head: true })
        .eq('cmd_id', cmdId!);
      if (error) throw error;
      return (count ?? 0) > 0;
    },
    enabled: Boolean(cmdId),
  });
}

/* ---------------------------------------------------------------------------
 * Mutations. Every one invalidates the lists and the one order it touched; a mutation
 * that also creates/edits a fournisseur invalidates that list too.
 * ------------------------------------------------------------------------- */

function invalidateCommande(cmdId: string) {
  void queryClient.invalidateQueries({ queryKey: CLE_COMMANDES });
  void queryClient.invalidateQueries({ queryKey: CLE_COMMANDE(cmdId) });
  // Every write here can move a step, and screen U embeds these screens. Wave 4 finding 8.
  invaliderParcours(queryClient);
}

export interface LigneDevis {
  ref_fournisseur: string;
  quantite_kg: number | null;
  prix_achat_g: number | null;
}

export interface CreerCommandeArgs {
  mode: 'Devis' | 'Facture';
  devisFichier: string | null;
  factureFichier: string | null;
  fournisseurLu: string | null;
  montant: number | null;
  ibanLu: string | null;
  dateFacture: string | null;
  illisible: boolean;
  lignes: LigneDevis[];
}

/** B1 (step 2-3, alt 4). Returns the new N deg commande. */
export function useCreerCommande() {
  return useMutation({
    mutationFn: (a: CreerCommandeArgs) =>
      rpcDate<string>('b1_creer', {
        p_mode: a.mode,
        p_devis_fichier: a.devisFichier,
        p_facture_fichier: a.factureFichier,
        p_fournisseur_lu: a.fournisseurLu,
        p_montant: a.montant,
        p_iban_lu: a.ibanLu,
        p_date_facture: a.dateFacture,
        p_illisible: a.illisible,
        p_lignes: a.lignes,
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: CLE_COMMANDES }),
  });
}

/** B2 (step 5). */
export function useValiderFournisseur() {
  return useMutation({
    mutationFn: (a: { cmdId: string; fournisseurId: string }) =>
      rpcDate<void>('b2_fournisseur', {
        p_cmd_id: a.cmdId,
        p_fournisseur_id: a.fournisseurId,
      }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/** C corriger fournisseur (reverse of B2). */
export function useCorrigerFournisseur() {
  return useMutation({
    mutationFn: (cmdId: string) => rpcDate<void>('c_corriger_fournisseur', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

/** B3 (step 6-7). */
export function useValiderLignes() {
  return useMutation({
    mutationFn: (cmdId: string) => rpcDate<void>('b3_valider_lignes', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

export function useCorrigerLignes() {
  return useMutation({
    mutationFn: (cmdId: string) => rpcDate<void>('c_corriger_lignes', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

/** B3 draft line editing, before Valider: a local draft, not an RPC. Direct RLS-guarded
 *  writes, matching "every field edit is a local draft; the commit button is the RPC"
 *  (PLAN.md section 4.1). `peut_modifier('C')` still gates the write server side. */
export function useModifierLigneBrouillon() {
  return useMutation({
    mutationFn: async (a: { id: string; cmdId: string; champs: Partial<Ligne> }) => {
      const { error } = await supabase.from('ligne').update(a.champs).eq('id', a.id);
      if (error) throw error;
    },
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

export function useAjouterLigneBrouillon() {
  return useMutation({
    mutationFn: async (cmdId: string) => {
      const { error } = await supabase.from('ligne').insert({
        cmd_id: cmdId,
        ref_fournisseur: '',
        categorie: 'Cher',
        type_produit: 'Fleur',
        nouveau: 'oui',
      });
      if (error) throw error;
    },
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

export function useSupprimerLigneBrouillon() {
  return useMutation({
    mutationFn: async (a: { id: string; cmdId: string }) => {
      const { error } = await supabase.from('ligne').delete().eq('id', a.id);
      if (error) throw error;
    },
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/** C1: the 4 verification checkboxes (step 8). */
export function useCocherCase() {
  return useMutation({
    mutationFn: (a: { cmdId: string; cle: string; val: boolean }) =>
      rpcDate<void>('c_cocher', { p_cmd_id: a.cmdId, p_cle: a.cle, p_val: a.val }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/** "Passer en Vérifié" (step 9). */
export function useVerifier() {
  return useMutation({
    mutationFn: (cmdId: string) => rpcDate<void>('c_verifie', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

export function useCorrigerVerif() {
  return useMutation({
    mutationFn: (cmdId: string) => rpcDate<void>('c_corriger_verif', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

/** "Signaler un problème" (step 9, else branch). */
export function useSignalerProbleme() {
  return useMutation({
    mutationFn: (a: { cmdId: string; caseEnCause: string; commentaire: string }) =>
      rpcDate<void>('c_signaler', {
        p_cmd_id: a.cmdId,
        p_case_en_cause: a.caseEnCause,
        p_commentaire: a.commentaire,
      }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/** "Débloquer" (step 10). */
export function useDebloquer() {
  return useMutation({
    mutationFn: (a: { cmdId: string; corrige: string }) =>
      rpcDate<void>('c_debloquer', { p_cmd_id: a.cmdId, p_corrige: a.corrige }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/** "Annuler la commande" (step 10). */
export function useAnnulerCommande() {
  return useMutation({
    mutationFn: (cmdId: string) => rpcDate<void>('c_annuler', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

/** "Marquer comme payé" (step 13-16). */
export function usePayer() {
  return useMutation({
    mutationFn: (a: { cmdId: string; datePaiement: string; preuveVirement: string }) =>
      rpcDate<void>('c_payer', {
        p_cmd_id: a.cmdId,
        p_date_paiement: a.datePaiement,
        p_preuve_virement: a.preuveVirement,
      }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

export function useCorrigerPaiement() {
  return useMutation({
    mutationFn: (cmdId: string) => rpcDate<void>('c_corriger_paiement', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

/** "Marquer comme expédié" (step 18). */
export function useExpedier() {
  return useMutation({
    mutationFn: (a: { cmdId: string; tracking: string | null; trackingCapture: string | null }) =>
      rpcDate<void>('c_expedier', {
        p_cmd_id: a.cmdId,
        p_tracking: a.tracking,
        p_tracking_capture: a.trackingCapture,
      }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

export function useCorrigerExpedition() {
  return useMutation({
    mutationFn: (cmdId: string) => rpcDate<void>('c_corriger_expedition', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

/** C4: invoice upload + AI double check, combined (steps 20-21). `variante` stands in for
 *  the AI read, matching the fixture-driven `ai` adapter used elsewhere in the app: there
 *  is no real OCR service, so the picker offers the same three demo outcomes the mockup
 *  does (conforme / écart / illisible). */
export function useUploaderFacture() {
  return useMutation({
    mutationFn: (a: { cmdId: string; variante: 'conforme' | 'ecart' | 'illisible' }) =>
      rpcDate<void>('c_facture', { p_cmd_id: a.cmdId, p_variante: a.variante }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/** Fallback when the invoice could not be read (step 21). */
export function useDateFactureManuelle() {
  return useMutation({
    mutationFn: (a: { cmdId: string; date: string }) =>
      rpcDate<void>('c_date_facture_manuelle', { p_cmd_id: a.cmdId, p_date: a.date }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/** Ajouter un avoir (step 23). */
export function useAjouterAvoir() {
  return useMutation({
    mutationFn: (a: { cmdId: string; fichier: string; montant: number; motif: string; date: string }) =>
      rpcDate<void>('c_avoir', {
        p_cmd_id: a.cmdId,
        p_fichier: a.fichier,
        p_montant: a.montant,
        p_motif: a.motif,
        p_date: a.date,
      }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/** Batch / Réf. CBDOO hand correction on a Payé/Expédié line (step 16). */
export function useCorrigerLigneBatch() {
  return useMutation({
    mutationFn: (a: { ligneId: string; cmdId: string; champ: 'batch' | 'ref_cbdoo'; valeur: string }) =>
      rpcDate<void>('c_ligne_corriger', {
        p_ligne_id: a.ligneId,
        p_champ: a.champ,
        p_valeur: a.valeur,
      }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/* ---------------------------------------------------------------------------
 * Screen D: suppliers.
 * ------------------------------------------------------------------------- */

export function useCreerFournisseur() {
  return useMutation({
    mutationFn: (a: { nom: string; iban: string; tel: string; commentaire: string }) =>
      rpcDate<string>('d_creer_fournisseur', {
        p_nom: a.nom,
        p_iban: a.iban,
        p_tel: a.tel,
        p_commentaire: a.commentaire,
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: CLE_FOURNISSEURS }),
  });
}

export function useModifierFournisseur() {
  return useMutation({
    mutationFn: (a: { id: string; nom: string; iban: string; tel: string; commentaire: string }) =>
      rpcDate<void>('d_modifier_fournisseur', {
        p_id: a.id,
        p_nom: a.nom,
        p_iban: a.iban,
        p_tel: a.tel,
        p_commentaire: a.commentaire,
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: CLE_FOURNISSEURS }),
  });
}

/** Re-export so screens depending only on the query client shape do not import it twice. */
export function useCommandesQueryClient() {
  return useQueryClient();
}
