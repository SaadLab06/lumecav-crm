import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { queryClient } from '@/lib/queryClient';
import type { Tables } from '@/lib/types.generated';
import { toast } from '@/components/toastStore';
import { exigerLigneTouchee, messageErreur } from '@/domain/messages';
import { raisonsNonCloture } from '@/domain/verdict';
import type { LignePourCloture, RaisonNonCloture, ReceptionPourCloture } from '@/domain/verdict';
import { invaliderParcours } from './transverse';
import { declencherStepUp } from './mfa';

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
  if (error) {
    if (error.message.includes('MFA requise')) declencherStepUp();
    throw new Error(error.message);
  }
  return data as T;
}

// No `p_aujourdhui`: since 0707 the order RPCs stamp app.aujourd_hui() themselves and
// ignore that argument, so a business date never comes from the client (wave 4 finding 7).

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
          supabase.from('ligne_lisible').select('*').eq('cmd_id', cmdId!).order('created_at').order('id').returns<Ligne[]>(),
          // `id` breaks ties: created_at is null outside screen A since 0742 (LUMECAV reads C).
          supabase.from('avoir_lisible').select('*').eq('cmd_id', cmdId!).order('created_at').order('id').returns<Avoir[]>(),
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

/**
 * C3's "Réceptions" key, mockup line 1824: every parcel linked to the order, in creation
 * order. Keyed under `reception` so every reception write refreshes it (wave 6 W6-3).
 */
export function useReceptionsCommande(cmdId: string | undefined) {
  return useQuery({
    queryKey: ['reception', 'de-commande-c3', cmdId ?? ''],
    queryFn: async (): Promise<{ id: string; date_reception: string }[]> => {
      const { data, error } = await supabase
        .from('reception')
        .select('id, date_reception')
        .eq('cmd_id', cmdId!)
        .order('id');
      if (error) throw error;
      return data;
    },
    enabled: Boolean(cmdId),
  });
}

/**
 * Step 80's blockers for one order, for the Clôturée step of the Parcours while the order is
 * still Réception en cours (wave 14 P1-10). The same `raisonsNonCloture` that defines
 * `peutCloturer`, fed with what `verifier_cloture` reads: the lines, their product sheet's
 * status and the receptions' sample evaluation. Keyed under the order, so every order write
 * refreshes it; the panel mounts it only when that step is opened.
 *
 * It reads under the person's own rights. The step's detail is only shown to someone who
 * sees the order (never LUMECAV or Gauthier, who get the bar), and the seeded matrix gives
 * those people K, F and G; a role configured without them would not see a sheet's status or
 * a sample evaluation, which the panel says rather than guessing.
 */
export function useClotureEnAttente(cmdId: string | undefined, actif = true) {
  return useQuery({
    queryKey: [...CLE_COMMANDE(cmdId ?? ''), 'cloture-en-attente'],
    enabled: Boolean(cmdId) && actif,
    queryFn: async (): Promise<RaisonNonCloture[]> => {
      type LigneLue = LignePourCloture & { id: string };
      const [{ data: lignes, error: eL }, { data: receptions, error: eR }] = await Promise.all([
        supabase
          .from('ligne_lisible')
          .select('id, ref_fournisseur, pret_a_produire, ref_cbdoo, nouveau, presence')
          .eq('cmd_id', cmdId!)
          .order('created_at')
          .returns<Omit<LigneLue, 'fiche_statut'>[]>(),
        supabase
          .from('reception')
          .select('cmd_id, ech_colis, echantillons, photos_echantillons, ech_eval_le')
          .eq('cmd_id', cmdId!)
          .returns<ReceptionPourCloture[]>(),
      ]);
      if (eL) throw eL;
      if (eR) throw eR;

      // Every line whose sheet step 80 may read: new, or `nouveau` unknown (raisonsNonCloture).
      const avecFiche = (lignes ?? []).filter((l) => l.nouveau == null || l.nouveau === 'oui').map((l) => l.id);
      let statuts = new Map<string, string>();
      if (avecFiche.length) {
        const { data: fiches, error: eF } = await supabase
          .from('fiche_produit')
          .select('ligne_id, statut')
          .in('ligne_id', avecFiche)
          .returns<{ ligne_id: string; statut: string }[]>();
        if (eF) throw eF;
        statuts = new Map((fiches ?? []).map((f) => [f.ligne_id, f.statut]));
      }

      const pourCloture: LigneLue[] = (lignes ?? []).map((l) => ({ ...l, fiche_statut: statuts.get(l.id) ?? null }));
      return raisonsNonCloture({ id: cmdId!, statut: 'Réception en cours' }, pourCloture, receptions ?? []);
    },
  });
}

/**
 * C1's "dernier Prix d'achat / g connu" column, mockup line 1760, keyed by Réf.
 * Fournisseur, for an order validated before migration 0734. Since 0734 the Valider des
 * lignes click freezes `dernier` into each `comparaisons.prix` item, as the mockup's
 * `calcComparaisons` does, and screen C reads that (`dernierPrixConnu`, src/domain/prix.ts);
 * `actif` is true only when an item lacks it. This re-derives it the way `dernierAchat`
 * does: same supplier, same reference, a batch on record, another order, the most recent by
 * creation. Orders created after this one are left out, since they did not exist at the
 * click (wave 6 W6-1).
 */
export function useDerniersPrix(c: Commande | undefined, actif = true) {
  return useQuery({
    queryKey: [...CLE_COMMANDE(c?.id ?? ''), 'derniers-prix'],
    queryFn: async (): Promise<Record<string, number | null>> => {
      const { data: cmds, error } = await supabase
        .from('commande_lisible')
        .select('id, date_creation')
        .eq('fournisseur_id', c!.fournisseur_id!)
        .neq('id', c!.id)
        .returns<Pick<Commande, 'id' | 'date_creation'>[]>();
      if (error) throw error;
      const rang = new Map(
        cmds
          .filter((x) => x.date_creation < c!.date_creation || (x.date_creation === c!.date_creation && x.id < c!.id))
          .map((x) => [x.id, x.date_creation + ' ' + x.id]),
      );
      if (!rang.size) return {};
      const { data: lignes, error: eL } = await supabase
        .from('ligne_lisible')
        .select('cmd_id, ref_fournisseur, prix_achat_g')
        .in('cmd_id', [...rang.keys()])
        .not('batch', 'is', null)
        .returns<Pick<Ligne, 'cmd_id' | 'ref_fournisseur' | 'prix_achat_g'>[]>();
      if (eL) throw eL;
      const meilleur = new Map<string, { cle: string; prix: number | null }>();
      for (const l of lignes) {
        const cle = rang.get(l.cmd_id)!;
        const avant = meilleur.get(l.ref_fournisseur);
        if (!avant || cle > avant.cle) meilleur.set(l.ref_fournisseur, { cle, prix: l.prix_achat_g });
      }
      return Object.fromEntries([...meilleur].map(([ref, m]) => [ref, m.prix]));
    },
    enabled: actif && Boolean(c?.id && c.fournisseur_id),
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
      rpc<string>('b1_creer', {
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
      rpc<void>('b2_fournisseur', {
        p_cmd_id: a.cmdId,
        p_fournisseur_id: a.fournisseurId,
      }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/** C corriger fournisseur (reverse of B2). */
export function useCorrigerFournisseur() {
  return useMutation({
    mutationFn: (cmdId: string) => rpc<void>('c_corriger_fournisseur', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

/** B3 (step 6-7). */
export function useValiderLignes() {
  return useMutation({
    mutationFn: (cmdId: string) => rpc<void>('b3_valider_lignes', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

export function useCorrigerLignes() {
  return useMutation({
    mutationFn: (cmdId: string) => rpc<void>('c_corriger_lignes', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

/** B3 draft line editing, before Valider: a local draft, not an RPC. Direct RLS-guarded
 *  writes, matching "every field edit is a local draft; the commit button is the RPC"
 *  (PLAN.md section 4.1). `peut_modifier('C')` still gates the write server side.
 *
 *  SECURITY_AUDIT.md F8 (migration 0735): once the lines are validated, an update or delete
 *  the policy no longer lets through matches zero rows and PostgREST still answers 200, so
 *  both ask for the touched ids back and `exigerLigneTouchee` turns "nothing touched" into
 *  "Lignes déjà validées : rechargez la commande". A write racing the validation waits for
 *  it and gets the same words from the server's trigger.
 *
 *  The three draft hooks say it themselves (`surEchecBrouillon`): the table fires them on
 *  every field change and never awaits them, so an error left to the caller reached nobody. */
export function surEchecBrouillon(cmdId: string, e: unknown): void {
  toast(messageErreur(e, 'Enregistrement impossible'));
  // Reload the order: a stale B3 table then shows the validated lines, not the lost value.
  invalidateCommande(cmdId);
}

export function useModifierLigneBrouillon() {
  return useMutation({
    mutationFn: async (a: { id: string; cmdId: string; champs: Partial<Ligne> }) => {
      const { data, error } = await supabase.from('ligne').update(a.champs).eq('id', a.id).select('id');
      if (error) throw error;
      exigerLigneTouchee(data);
    },
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
    onError: (e, a) => surEchecBrouillon(a.cmdId, e),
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
    onError: (e, cmdId) => surEchecBrouillon(cmdId, e),
  });
}

export function useSupprimerLigneBrouillon() {
  return useMutation({
    mutationFn: async (a: { id: string; cmdId: string }) => {
      const { data, error } = await supabase.from('ligne').delete().eq('id', a.id).select('id');
      if (error) throw error;
      exigerLigneTouchee(data);
    },
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
    onError: (e, a) => surEchecBrouillon(a.cmdId, e),
  });
}

/** C1: the 4 verification checkboxes (step 8). */
export function useCocherCase() {
  return useMutation({
    mutationFn: (a: { cmdId: string; cle: string; val: boolean }) =>
      rpc<void>('c_cocher', { p_cmd_id: a.cmdId, p_cle: a.cle, p_val: a.val }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/** "Passer en Vérifié" (step 9). */
export function useVerifier() {
  return useMutation({
    mutationFn: (cmdId: string) => rpc<void>('c_verifie', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

export function useCorrigerVerif() {
  return useMutation({
    mutationFn: (cmdId: string) => rpc<void>('c_corriger_verif', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

/** "Signaler un problème" (step 9, else branch). */
export function useSignalerProbleme() {
  return useMutation({
    mutationFn: (a: { cmdId: string; caseEnCause: string; commentaire: string }) =>
      rpc<void>('c_signaler', {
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
      rpc<void>('c_debloquer', { p_cmd_id: a.cmdId, p_corrige: a.corrige }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/** "Annuler la commande" (step 10). */
export function useAnnulerCommande() {
  return useMutation({
    mutationFn: (cmdId: string) => rpc<void>('c_annuler', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

/** "Marquer comme payé" (step 13-16). */
export function usePayer() {
  return useMutation({
    mutationFn: (a: { cmdId: string; datePaiement: string; preuveVirement: string }) =>
      rpc<void>('c_payer', {
        p_cmd_id: a.cmdId,
        p_date_paiement: a.datePaiement,
        p_preuve_virement: a.preuveVirement,
      }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

export function useCorrigerPaiement() {
  return useMutation({
    mutationFn: (cmdId: string) => rpc<void>('c_corriger_paiement', { p_cmd_id: cmdId }),
    onSuccess: (_d, cmdId) => invalidateCommande(cmdId),
  });
}

/** "Marquer comme expédié" (step 18). */
export function useExpedier() {
  return useMutation({
    mutationFn: (a: { cmdId: string; tracking: string | null; trackingCapture: string | null }) =>
      rpc<void>('c_expedier', {
        p_cmd_id: a.cmdId,
        p_tracking: a.tracking,
        p_tracking_capture: a.trackingCapture,
      }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

export function useCorrigerExpedition() {
  return useMutation({
    mutationFn: (cmdId: string) => rpc<void>('c_corriger_expedition', { p_cmd_id: cmdId }),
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
      rpc<void>('c_facture', { p_cmd_id: a.cmdId, p_variante: a.variante }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/** Fallback when the invoice could not be read (step 21). */
export function useDateFactureManuelle() {
  return useMutation({
    mutationFn: (a: { cmdId: string; date: string }) =>
      rpc<void>('c_date_facture_manuelle', { p_cmd_id: a.cmdId, p_date: a.date }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/** Ajouter un avoir (step 23). */
export function useAjouterAvoir() {
  return useMutation({
    mutationFn: (a: { cmdId: string; fichier: string; montant: number; motif: string; date: string }) =>
      rpc<void>('c_avoir', {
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
      rpc<void>('c_ligne_corriger', {
        p_ligne_id: a.ligneId,
        p_champ: a.champ,
        p_valeur: a.valeur,
      }),
    onSuccess: (_d, a) => invalidateCommande(a.cmdId),
  });
}

/**
 * "Vérifier la clôture", the Clôturée step of the Parcours when no blocker is left in view
 * (wave 14 review). Step 80 runs from the RPCs that settle a line and, since 0733, from a
 * product sheet reaching Nom validé, En ligne or Terminé; an order whose last condition was
 * met before that (VPS step 4 of docs/wave14/flow.md) waits for a click. It goes through
 * `verifier_cloture_client`, gated server side on modifying G or H (0705), and answers the
 * order's status afterwards so the screen can say whether it closed.
 */
export function useVerifierClotureCommande() {
  return useMutation({
    mutationFn: async (cmdId: string): Promise<string | null> => {
      await rpc<void>('verifier_cloture_client', { p_cmd_id: cmdId });
      const { data, error } = await supabase
        .from('commande_lisible')
        .select('statut')
        .eq('id', cmdId)
        .returns<Pick<Commande, 'statut'>[]>()
        .maybeSingle();
      if (error) throw error;
      return data?.statut ?? null;
    },
    onSuccess: (_s, cmdId) => invalidateCommande(cmdId),
  });
}

/* ---------------------------------------------------------------------------
 * Screen D: suppliers.
 * ------------------------------------------------------------------------- */

export function useCreerFournisseur() {
  return useMutation({
    mutationFn: (a: { nom: string; iban: string; tel: string; commentaire: string }) =>
      rpc<string>('d_creer_fournisseur', {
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
      rpc<void>('d_modifier_fournisseur', {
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

/**
 * The Réf. CBDOO names offered on an order line (0749 noms_varietes): the varieties in stock,
 * then the other varieties of cbdoo.fr. Changes only when the catalogue is reloaded.
 */
/** The last batch number handed out (0752), for the numbers proposed on a draft. */
export function useDernierBatch() {
  return useQuery({
    queryKey: ['dernier-batch'],
    queryFn: () => rpc<number>('dernier_batch'),
    staleTime: 30_000,
  });
}

export function useNomsVarietes() {
  return useQuery({
    queryKey: ['noms-varietes'],
    queryFn: () => rpc<{ nom: string; source: 'stock' | 'site' }[]>('noms_varietes'),
    staleTime: 10 * 60_000,
  });
}
