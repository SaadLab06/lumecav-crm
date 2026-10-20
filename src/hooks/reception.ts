import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { Tables } from '@/lib/types.generated';
import { attendueParE } from '@/screens/reception/regles';
import { controlable } from '@/domain/parcours';
import { invaliderParcours } from './transverse';

/**
 * TanStack Query hooks for phase B1/B2 (screens E, F, G, H, I, J, O), spec steps 26 to 80.
 * Every mutation calls one of the RPCs in `supabase/migrations/0300_rpc_reception.sql`: the
 * client never `UPDATE`s a status column, a verdict or a generated field directly.
 *
 * `src/lib/types.generated.ts` predates this slice's RPCs, so `Database['public']['Functions']`
 * carries none of them (`{ [_ in never]: never }`). `rpc()` below is the same narrow, typed
 * escape hatch `src/hooks/commandes.ts` uses, so every call site still gets a typed return
 * value without editing the generated file, which this agent does not own.
 *
 * "Today" for every business date this slice writes is `app.aujourd_hui()`, computed inside
 * the RPCs themselves against the shared simulated clock (`app.horloge`), so no hook here
 * passes a client side date to an RPC.
 */

export type Reception = Tables<'reception'>;
export type Ligne = Tables<'ligne'>;
export type Commande = Tables<'commande'>;
export type Fournisseur = Tables<'fournisseur'>;
export type Echantillon = Tables<'echantillon'>;
export type NomPropose = Tables<'nom_propose'>;
export type Sachet = Tables<'sachet'>;
export type FicheProduitStatutSeul = Pick<Tables<'fiche_produit'>, 'ligne_id' | 'statut'>;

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

/* ---------------------------------------------------------------------------
 * Query keys
 * ------------------------------------------------------------------------- */

export const CLE_COMMANDES_ATTENDUES = ['reception', 'commandes-attendues'] as const;
export const CLE_RECEPTIONS = ['reception', 'receptions'] as const;
export const CLE_RECEPTION = (id: string) => ['reception', 'reception', id] as const;
export const CLE_RECEPTION_DE_COMMANDE = (cmdId: string) => ['reception', 'reception-commande', cmdId] as const;
export const CLE_LIGNE_CONTROLE = (ligneId: string) => ['reception', 'ligne-controle', ligneId] as const;
export const CLE_LITIGES = ['reception', 'litiges'] as const;
export const CLE_ETIQUETTES = ['reception', 'etiquettes'] as const;
export const CLE_NOMS = ['reception', 'noms'] as const;
export const CLE_FOURNISSEURS_R = ['reception', 'fournisseurs'] as const;
export const CLE_COMMANDES_POUR_FOURN = (fournId: string) => ['reception', 'commandes-fourn', fournId] as const;
export const CLE_EVALUATION_ECH = (recId: string) => ['reception', 'evaluation-ech', recId] as const;

function invaliderTout(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: ['reception'] });
  void qc.invalidateQueries({ queryKey: ['commandes'] });
  void qc.invalidateQueries({ queryKey: ['commande'] });
  void qc.invalidateQueries({ queryKey: ['produits'] });
  // Wave 4 finding 8: this used to invalidate `taches-ouvertes`, which was the Nav badge
  // only, so a reception write refreshed the badge and not Mon poste. Both now read the
  // same `taches` prefix, and the Parcours refreshes with them.
  invaliderParcours(qc);
}

/* ---------------------------------------------------------------------------
 * Queries
 * ------------------------------------------------------------------------- */

export function useFournisseursR() {
  return useQuery({
    queryKey: CLE_FOURNISSEURS_R,
    queryFn: async (): Promise<Fournisseur[]> => {
      const { data, error } = await supabase.from('fournisseur').select('*').order('nom');
      if (error) throw error;
      return data;
    },
  });
}

export interface CommandeAttendue {
  commande: Commande;
  fournisseur: Fournisseur | null;
  lignes: Ligne[];
}

/** Screen E: orders waiting for a parcel, plus their lines (for the "colis attendu" badge
 *  and the new-product tag), sorted by expected delivery date. */
export function useCommandesAttendues() {
  return useQuery({
    queryKey: CLE_COMMANDES_ATTENDUES,
    queryFn: async (): Promise<CommandeAttendue[]> => {
      const [{ data: commandes, error: eC }, { data: fournisseurs, error: eF }] = await Promise.all([
        supabase.from('commande_lisible').select('*').in('statut', ['Payé', 'Expédié', 'Réception en cours']).returns<Commande[]>(),
        supabase.from('fournisseur').select('*'),
      ]);
      if (eC) throw eC;
      if (eF) throw eF;
      const ids = commandes.map((c) => c.id);
      const { data: lignes, error: eL } = ids.length
        ? await supabase.from('ligne_lisible').select('*').in('cmd_id', ids).returns<Ligne[]>()
        : { data: [] as Ligne[], error: null };
      if (eL) throw eL;

      const fournParId = new Map(fournisseurs.map((f) => [f.id, f]));
      const lignesParCmd = new Map<string, Ligne[]>();
      for (const l of lignes) lignesParCmd.set(l.cmd_id, [...(lignesParCmd.get(l.cmd_id) ?? []), l]);

      return commandes
        .filter((c) => attendueParE(c, lignesParCmd.get(c.id) ?? []))
        .map((c) => ({
          commande: c,
          fournisseur: c.fournisseur_id ? (fournParId.get(c.fournisseur_id) ?? null) : null,
          lignes: lignesParCmd.get(c.id) ?? [],
        }))
        .sort((a, b) => (a.commande.livraison_attendue ?? '').localeCompare(b.commande.livraison_attendue ?? ''));
    },
  });
}

/** Eligible orders for the Relier flow, for a chosen fournisseur: same eligibility as
 *  screen E, filtered to one supplier. */
export function useCommandesPourFournisseur(fournId: string | null) {
  return useQuery({
    queryKey: CLE_COMMANDES_POUR_FOURN(fournId ?? ''),
    queryFn: async (): Promise<CommandeAttendue[]> => {
      const [{ data: commandes, error: eC }] = await Promise.all([
        supabase.from('commande_lisible').select('*').eq('fournisseur_id', fournId!).returns<Commande[]>(),
      ]);
      if (eC) throw eC;
      const ids = commandes.map((c) => c.id);
      const { data: lignes, error: eL } = ids.length
        ? await supabase.from('ligne_lisible').select('*').in('cmd_id', ids).returns<Ligne[]>()
        : { data: [] as Ligne[], error: null };
      if (eL) throw eL;
      const lignesParCmd = new Map<string, Ligne[]>();
      for (const l of lignes) lignesParCmd.set(l.cmd_id, [...(lignesParCmd.get(l.cmd_id) ?? []), l]);
      return commandes
        .filter((c) => attendueParE(c, lignesParCmd.get(c.id) ?? []))
        .map((c) => ({ commande: c, fournisseur: null, lignes: lignesParCmd.get(c.id) ?? [] }))
        .sort((a, b) => (a.commande.livraison_attendue ?? '').localeCompare(b.commande.livraison_attendue ?? ''));
    },
    enabled: Boolean(fournId),
  });
}

export interface ReceptionListe {
  reception: Reception;
  fournisseur: Fournisseur | null;
}

/** Screen F's two lists: "à relier" (no order, not samples) and "toutes les réceptions". */
export function useReceptions() {
  return useQuery({
    queryKey: CLE_RECEPTIONS,
    queryFn: async (): Promise<ReceptionListe[]> => {
      const [{ data: receptions, error: eR }, { data: fournisseurs, error: eF }] = await Promise.all([
        supabase.from('reception').select('*').order('id', { ascending: false }),
        supabase.from('fournisseur').select('*'),
      ]);
      if (eR) throw eR;
      if (eF) throw eF;
      const fournParId = new Map(fournisseurs.map((f) => [f.id, f]));
      return receptions.map((r) => ({
        reception: r,
        fournisseur: r.fournisseur_id ? (fournParId.get(r.fournisseur_id) ?? null) : null,
      }));
    },
  });
}

export interface FicheColis {
  reception: Reception;
  fournisseur: Fournisseur | null;
}

/** F's fiche colis, one reception in detail. */
export function useReception(recId: string | undefined) {
  return useQuery({
    queryKey: CLE_RECEPTION(recId ?? ''),
    queryFn: async (): Promise<FicheColis> => {
      const { data: reception, error } = await supabase.from('reception').select('*').eq('id', recId!).single();
      if (error) throw error;
      let fournisseur: Fournisseur | null = null;
      if (reception.fournisseur_id) {
        const { data, error: eF } = await supabase
          .from('fournisseur')
          .select('*')
          .eq('id', reception.fournisseur_id)
          .maybeSingle();
        if (eF) throw eF;
        fournisseur = data;
      }
      return { reception, fournisseur };
    },
    enabled: Boolean(recId),
  });
}

export interface ReceptionDeCommande {
  reception: Reception;
  commande: Commande;
  fournisseur: Fournisseur | null;
  lignes: Ligne[];
}

/** G: the reception's own commande, sorted product list (already-online first, new
 *  products last, per `comparerLignesG`). Looked up by reception id. */
export function useReceptionDeCommande(recId: string | undefined) {
  return useQuery({
    queryKey: ['reception', 'g', recId ?? ''],
    queryFn: async (): Promise<ReceptionDeCommande | null> => {
      const { data: reception, error } = await supabase.from('reception').select('*').eq('id', recId!).single();
      if (error) throw error;
      if (!reception.cmd_id) return null;
      const [{ data: commande, error: eC }, { data: lignes, error: eL }] = await Promise.all([
        supabase.from('commande_lisible').select('*').eq('id', reception.cmd_id).returns<Commande[]>().single(),
        supabase.from('ligne_lisible').select('*').eq('cmd_id', reception.cmd_id).order('created_at').order('id').returns<Ligne[]>(),
      ]);
      if (eC) throw eC;
      if (eL) throw eL;
      let fournisseur: Fournisseur | null = null;
      if (commande.fournisseur_id) {
        const { data } = await supabase.from('fournisseur').select('*').eq('id', commande.fournisseur_id).maybeSingle();
        fournisseur = data;
      }
      return { reception, commande, fournisseur, lignes };
    },
    enabled: Boolean(recId),
  });
}

/** The receptions already linked to an order (G's own list when opened with no `recId`). */
export function useReceptionsLiees() {
  return useQuery({
    queryKey: ['reception', 'receptions-liees'],
    queryFn: async (): Promise<ReceptionListe[]> => {
      const { data: receptions, error } = await supabase
        .from('reception')
        .select('*')
        .not('cmd_id', 'is', null)
        .order('id', { ascending: false });
      if (error) throw error;
      return receptions.map((r) => ({ reception: r, fournisseur: null }));
    },
  });
}

export interface LigneControle {
  ligne: Ligne;
  commande: Commande;
  fournisseur: Fournisseur | null;
  reception: Reception | null;
  ficheProduit: FicheProduitStatutSeul | null;
  nomPropose: NomPropose | null;
}

/** H, screen for one product line's whole quality-control page. */
export function useLigneControle(ligneId: string | undefined) {
  return useQuery({
    queryKey: CLE_LIGNE_CONTROLE(ligneId ?? ''),
    queryFn: async (): Promise<LigneControle> => {
      const { data: ligne, error } = await supabase.from('ligne_lisible').select('*').eq('id', ligneId!).returns<Ligne[]>().single();
      if (error) throw error;
      const [{ data: commande, error: eC }, { data: receptions, error: eR }, { data: fiche }, { data: nomPropose }] =
        await Promise.all([
          supabase.from('commande_lisible').select('*').eq('id', ligne.cmd_id).returns<Commande[]>().single(),
          supabase.from('reception').select('*').eq('cmd_id', ligne.cmd_id).order('id', { ascending: false }),
          supabase.from('fiche_produit').select('ligne_id, statut').eq('ligne_id', ligneId!).maybeSingle(),
          ligne.nom_propose_id
            ? supabase.from('nom_propose').select('*').eq('id', ligne.nom_propose_id).maybeSingle()
            : Promise.resolve({ data: null }),
        ]);
      if (eC) throw eC;
      if (eR) throw eR;
      let fournisseur: Fournisseur | null = null;
      if (commande.fournisseur_id) {
        const { data } = await supabase.from('fournisseur').select('*').eq('id', commande.fournisseur_id).maybeSingle();
        fournisseur = data;
      }
      return {
        ligne,
        commande,
        fournisseur,
        reception: receptions?.[0] ?? null,
        ficheProduit: fiche ?? null,
        nomPropose: nomPropose ?? null,
      };
    },
    enabled: Boolean(ligneId),
  });
}

/**
 * H's own list: every present, not-yet-settled line of an order currently receiving.
 *
 * `controlable` is the same predicate `dispoDe` case `controle` reads and the same one
 * screen G's Contrôler button reads, so the two entry points to screen H are gated
 * identically. It used to filter on presence alone, which listed lines whose supplier
 * analysis was still missing and lines already settled (wave 4 drift 3).
 */
export function useLignesAControler() {
  return useQuery({
    queryKey: ['reception', 'a-controler'],
    queryFn: async (): Promise<{ ligne: Ligne; commande: Commande }[]> => {
      const { data: lignes, error } = await supabase.from('ligne_lisible').select('*').eq('presence', 'présent').returns<Ligne[]>();
      if (error) throw error;
      const controlables = lignes.filter(controlable);
      const ids = [...new Set(controlables.map((l) => l.cmd_id))];
      const { data: commandes, error: eC } = ids.length
        ? await supabase.from('commande_lisible').select('*').in('id', ids).eq('statut', 'Réception en cours').returns<Commande[]>()
        : { data: [] as Commande[], error: null };
      if (eC) throw eC;
      const cmdParId = new Map(commandes.map((c) => [c.id, c]));
      return controlables
        .filter((l) => cmdParId.has(l.cmd_id))
        .map((l) => ({ ligne: l, commande: cmdParId.get(l.cmd_id)! }));
    },
  });
}

export interface LigneLitige {
  ligne: Ligne;
  commande: Commande;
  fournisseur: Fournisseur | null;
  reception: Reception | null;
}

/** I: every line in Litige or Problème fournisseur, most recently controlled first. */
export function useLitiges() {
  return useQuery({
    queryKey: CLE_LITIGES,
    queryFn: async (): Promise<LigneLitige[]> => {
      const { data: lignes, error } = await supabase
        .from('ligne_lisible')
        .select('*')
        .in('pret_a_produire', ['Litige', 'Problème fournisseur'])
        .order('controle_le', { ascending: true }).returns<Ligne[]>();
      if (error) throw error;
      const cmdIds = [...new Set(lignes.map((l) => l.cmd_id))];
      const { data: commandes } = cmdIds.length
        ? await supabase.from('commande_lisible').select('*').in('id', cmdIds).returns<Commande[]>()
        : { data: [] as Commande[] };
      const { data: fournisseurs } = await supabase.from('fournisseur').select('*');
      const { data: receptions } = cmdIds.length
        ? await supabase.from('reception').select('*').in('cmd_id', cmdIds)
        : { data: [] as Reception[] };
      const cmdParId = new Map((commandes ?? []).map((c) => [c.id, c]));
      const fournParId = new Map((fournisseurs ?? []).map((f) => [f.id, f]));
      const recParCmd = new Map<string, Reception>();
      for (const r of receptions ?? []) if (r.cmd_id) recParCmd.set(r.cmd_id, r);
      return lignes.map((l) => {
        const commande = cmdParId.get(l.cmd_id)!;
        return {
          ligne: l,
          commande,
          fournisseur: commande?.fournisseur_id ? (fournParId.get(commande.fournisseur_id) ?? null) : null,
          reception: recParCmd.get(l.cmd_id) ?? null,
        };
      });
    },
  });
}

export interface LigneEtiquette {
  ligne: Ligne;
  commande: Commande;
  sachets: Sachet[];
}

/** J: every Prêt à produire line with a grammage set, printed batches last. */
export function useEtiquettes(ligneId: string | undefined) {
  return useQuery({
    queryKey: [...CLE_ETIQUETTES, ligneId ?? null],
    queryFn: async (): Promise<LigneEtiquette[]> => {
      let requete = supabase
        .from('ligne_lisible')
        .select('*')
        .eq('pret_a_produire', 'Prêt à produire')
        .not('grammage_sachet', 'is', null);
      if (ligneId) requete = requete.eq('id', ligneId);
      const { data: lignes, error } = await requete.returns<Ligne[]>();
      if (error) throw error;
      const cmdIds = [...new Set(lignes.map((l) => l.cmd_id))];
      const ligneIds = lignes.map((l) => l.id);
      const [{ data: commandes }, { data: sachets }] = await Promise.all([
        cmdIds.length
          ? supabase.from('commande_lisible').select('*').in('id', cmdIds).returns<Commande[]>()
          : Promise.resolve({ data: [] as Commande[] }),
        ligneIds.length ? supabase.from('sachet').select('*').in('ligne_id', ligneIds) : Promise.resolve({ data: [] as Sachet[] }),
      ]);
      const cmdParId = new Map((commandes ?? []).map((c) => [c.id, c]));
      const sachetsParLigne = new Map<string, Sachet[]>();
      for (const s of sachets ?? []) {
        if (!s.ligne_id) continue;
        sachetsParLigne.set(s.ligne_id, [...(sachetsParLigne.get(s.ligne_id) ?? []), s]);
      }
      return lignes
        .map((l) => ({
          ligne: l,
          commande: cmdParId.get(l.cmd_id)!,
          sachets: (sachetsParLigne.get(l.id) ?? []).sort((a, b) => (a.n ?? 0) - (b.n ?? 0)),
        }))
        .sort((a, b) => (a.ligne.etiquettes_imprimees ? 1 : 0) - (b.ligne.etiquettes_imprimees ? 1 : 0));
    },
  });
}

/**
 * J: the bags of one line in n order, read straight after a print so the labels carry the
 * IDs j_imprimer just gave them (0738: S- numbers from the counter). Not a query: the caller
 * prints what this returns, once.
 */
export async function lireSachetsLigne(ligneId: string): Promise<Sachet[]> {
  const { data, error } = await supabase.from('sachet').select('*').eq('ligne_id', ligneId).order('n');
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** O: the proposed names registry. */
export function useNomsProposes() {
  return useQuery({
    queryKey: CLE_NOMS,
    queryFn: async (): Promise<NomPropose[]> => {
      const { data, error } = await supabase.from('nom_propose').select('*').order('date', { ascending: false });
      if (error) throw error;
      return data;
    },
  });
}

/** Step 79's own data: the reception plus, once evaluated, its échantillon rows. */
export function useEvaluationEchantillons(recId: string | undefined) {
  return useQuery({
    queryKey: CLE_EVALUATION_ECH(recId ?? ''),
    queryFn: async (): Promise<{ reception: Reception; echantillons: Echantillon[] }> => {
      const { data: reception, error } = await supabase.from('reception').select('*').eq('id', recId!).single();
      if (error) throw error;
      const { data: echantillons, error: eE } = await supabase
        .from('echantillon')
        .select('*')
        .eq('reception_id', recId!)
        .order('rang');
      if (eE) throw eE;
      return { reception, echantillons };
    },
    enabled: Boolean(recId),
  });
}

/* ---------------------------------------------------------------------------
 * Mutations: E / F, steps 26 to 33
 * ------------------------------------------------------------------------- */

function useM<TArgs>(fn: string, mapArgs: (a: TArgs) => Record<string, unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: TArgs) => rpc<unknown>(fn, mapArgs(a)),
    onSuccess: () => invaliderTout(qc),
  });
}

/**
 * Step 26, "+ Réception". `f_nouvelle()` returns the new parcel id, so the caller can open
 * its Parcours straight away, which is what the mockup's `fNouvelle` does.
 */
export function useNouvelleReception() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => rpc<string>('f_nouvelle', {}),
    onSuccess: () => invaliderTout(qc),
  });
}

export function usePhotoEtiquette() {
  return useM<{
    receptionId: string;
    photo: string;
    lecture: 'ok' | 'illisible';
    expediteur?: string | null;
    transporteur?: string | null;
  }>('f_photo_etiquette', (a) => ({
    p_reception_id: a.receptionId,
    p_photo: a.photo,
    p_lecture: a.lecture,
    p_expediteur: a.expediteur ?? null,
    p_transporteur: a.transporteur ?? null,
  }));
}

export function useColisAbime() {
  return useM<{ receptionId: string; abime: boolean; photoCarton?: string | null }>('f_colis_abime', (a) => ({
    p_reception_id: a.receptionId,
    p_abime: a.abime,
    p_photo_carton: a.photoCarton ?? null,
  }));
}

export function useVideo() {
  return useM<{ receptionId: string; demarrer: boolean }>('f_video', (a) => ({
    p_reception_id: a.receptionId,
    p_demarrer: a.demarrer,
  }));
}

export function useAucuneCommande() {
  return useM<{ receptionId: string }>('f_aucune_commande', (a) => ({ p_reception_id: a.receptionId }));
}

export function useAucuneCommandeCorriger() {
  return useM<{ receptionId: string }>('f_aucune_commande_corriger', (a) => ({ p_reception_id: a.receptionId }));
}

export function usePhotosEch() {
  return useM<{ receptionId: string; photo: string }>('f_photos_ech', (a) => ({
    p_reception_id: a.receptionId,
    p_photo: a.photo,
  }));
}

/**
 * Step 32, the "Nombre d'échantillons" of a samples-only parcel (mockup `A.fEchNombre`,
 * actions line 429), which `ech_evaluer` reads as `reception.ech_nombre` (0708).
 */
export function useFEchNombre() {
  return useM<{ receptionId: string; nombre: number }>('f_ech_nombre', (a) => ({
    p_reception_id: a.receptionId,
    p_nombre: a.nombre,
  }));
}

export function useRelier() {
  return useM<{ receptionId: string; cmdId: string }>('relier', (a) => ({
    p_reception_id: a.receptionId,
    p_cmd_id: a.cmdId,
  }));
}

export function useRelierCorriger() {
  return useM<{ receptionId: string }>('relier_corriger', (a) => ({ p_reception_id: a.receptionId }));
}

/* ---------------------------------------------------------------------------
 * Mutations: G, steps 34 to 39
 * ------------------------------------------------------------------------- */

export function useGEch() {
  return useM<{ receptionId: string; oui: boolean }>('g_ech', (a) => ({ p_reception_id: a.receptionId, p_oui: a.oui }));
}

export function useGEchNombre() {
  return useM<{ receptionId: string; nombre: number }>('g_ech_nombre', (a) => ({
    p_reception_id: a.receptionId,
    p_nombre: a.nombre,
  }));
}

export function useGEchPhoto() {
  return useM<{ receptionId: string; photo: string }>('g_ech_photo', (a) => ({
    p_reception_id: a.receptionId,
    p_photo: a.photo,
  }));
}

export function useGPresence() {
  return useM<{ ligneId: string; valeur: 'présent' | 'absent' }>('g_presence', (a) => ({
    p_ligne_id: a.ligneId,
    p_valeur: a.valeur,
  }));
}

export function useGAnalyse() {
  return useM<{ ligneId: string; valeur: 'Reçue OK' | 'Manquante' }>('g_analyse', (a) => ({
    p_ligne_id: a.ligneId,
    p_valeur: a.valeur,
  }));
}

export function useGAnalyseFichier() {
  return useM<{ ligneId: string; fichier: string }>('g_analyse_fichier', (a) => ({
    p_ligne_id: a.ligneId,
    p_fichier: a.fichier,
  }));
}

/**
 * Step 35, "Pas reçu" on a line whose parcel never came (mockup `A.cPasRecu`, actions line
 * 582): sets `Prêt à produire ?` to `Pas reçu`, retires the `absent` task and runs the
 * closing check (0708). Resolves to the order's status after the call, so the caller can
 * append the mockup's `. Commande Clôturée` to its toast.
 */
export function usePasRecu() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { ligneId: string }) => rpc<string>('c_pas_recu', { p_ligne_id: a.ligneId }),
    onSuccess: () => invaliderTout(qc),
  });
}

/* ---------------------------------------------------------------------------
 * Mutations: H, steps 40 to 47 / 53 to 68
 * ------------------------------------------------------------------------- */

export function useHPesee() {
  return useM<{ ligneId: string; receptionId: string; quantiteKg: number; correction?: boolean }>('h_pesee', (a) => ({
    p_ligne_id: a.ligneId,
    p_reception_id: a.receptionId,
    p_quantite_kg: a.quantiteKg,
    p_correction: a.correction ?? false,
  }));
}

export function useHChecklist() {
  return useM<{ ligneId: string; reponses: Record<string, string>; correction?: boolean }>('h_checklist', (a) => ({
    p_ligne_id: a.ligneId,
    p_reponses: a.reponses,
    p_correction: a.correction ?? false,
  }));
}

export function useHSachets() {
  return useM<{ ligneId: string; diff: 'oui' | 'non'; commentaire?: string | null; correction?: boolean }>(
    'h_sachets',
    (a) => ({
      p_ligne_id: a.ligneId,
      p_diff: a.diff,
      p_commentaire: a.commentaire ?? null,
      p_correction: a.correction ?? false,
    }),
  );
}

export function useHPhoto() {
  return useM<{ ligneId: string; photo: string }>('h_photo', (a) => ({ p_ligne_id: a.ligneId, p_photo: a.photo }));
}

export function useHCaracteristiques() {
  return useM<{ ligneId: string; caracteristiques: Record<string, string> }>('h_caracteristiques', (a) => ({
    p_ligne_id: a.ligneId,
    p_caracteristiques: a.caracteristiques,
  }));
}

export function useHValiderControle() {
  return useM<{ ligneId: string }>('h_valider_controle', (a) => ({ p_ligne_id: a.ligneId }));
}

export function useHProposerNom() {
  return useM<{ ligneId: string }>('h_proposer_nom', (a) => ({ p_ligne_id: a.ligneId }));
}

export function useHCorrigerControle() {
  return useM<{ ligneId: string }>('h_corriger_controle', (a) => ({ p_ligne_id: a.ligneId }));
}

export function useHGrammage() {
  return useM<{ ligneId: string; grammage: number }>('h_grammage', (a) => ({
    p_ligne_id: a.ligneId,
    p_grammage: a.grammage,
  }));
}

export function useHCommentaire() {
  return useM<{ ligneId: string; commentaire: string }>('h_commentaire', (a) => ({
    p_ligne_id: a.ligneId,
    p_commentaire: a.commentaire,
  }));
}

/* ---------------------------------------------------------------------------
 * Mutations: I, steps 48 / 67
 * ------------------------------------------------------------------------- */

export function useITrancher() {
  return useM<{
    ligneId: string;
    decision: 'Prêt à produire' | 'Problème fournisseur' | 'Retour fournisseur';
    commentaire?: string | null;
  }>('i_trancher', (a) => ({ p_ligne_id: a.ligneId, p_decision: a.decision, p_commentaire: a.commentaire ?? null }));
}

export function useICorriger() {
  return useM<{ ligneId: string }>('i_corriger', (a) => ({ p_ligne_id: a.ligneId }));
}

/* ---------------------------------------------------------------------------
 * Mutations: J, steps 50 to 52 / 69 to 76
 * ------------------------------------------------------------------------- */

export function useJImprimer() {
  return useM<{ ligneId: string }>('j_imprimer', (a) => ({ p_ligne_id: a.ligneId }));
}

export function useJEtiquettesCollees() {
  return useM<{ ligneId: string }>('j_etiquettes_collees', (a) => ({ p_ligne_id: a.ligneId }));
}

export function useJAttendreNom() {
  return useM<{ ligneId: string }>('j_attendre_nom', (a) => ({ p_ligne_id: a.ligneId }));
}

/** Exactly one of `sachetId` (a single damaged label) or `ligneId` (the whole batch, once
 *  the Réf. CBDOO is validated) is given. */
export function useJReimprimer() {
  return useM<{ sachetId?: string; ligneId?: string }>('j_reimprimer', (a) => ({
    p_sachet_id: a.sachetId ?? null,
    p_ligne_id: a.ligneId ?? null,
  }));
}

export function useJRecolleFaite() {
  return useM<{ ligneId: string }>('j_recolle_faite', (a) => ({ p_ligne_id: a.ligneId }));
}

/* ---------------------------------------------------------------------------
 * Mutations: O, steps 60 to 61
 * ------------------------------------------------------------------------- */

export function useOAjouterNom() {
  return useM<{ nom: string; origine: string }>('o_ajouter_nom', (a) => ({ p_nom: a.nom, p_origine: a.origine }));
}

export function useORetirerNom() {
  return useM<{ nomId: string }>('o_retirer_nom', (a) => ({ p_nom_id: a.nomId }));
}

export function useOChoisir() {
  return useM<{ ligneId: string; nomId: string }>('o_choisir', (a) => ({ p_ligne_id: a.ligneId, p_nom_id: a.nomId }));
}

export function useOProposer() {
  return useM<{ ligneId: string; nom: string }>('o_proposer', (a) => ({ p_ligne_id: a.ligneId, p_nom: a.nom }));
}

/* ---------------------------------------------------------------------------
 * Mutation: step 79
 * ------------------------------------------------------------------------- */

export interface LigneEvaluationEnvoi {
  nom?: string | null;
  type: string;
  taille: string;
  aspect?: string | null;
  odeur?: string | null;
  gout?: string | null;
  note: number;
  menu: string;
  commentaire?: string | null;
}

export function useEchEvaluer() {
  return useM<{ receptionId: string; lignes: LigneEvaluationEnvoi[] }>('ech_evaluer', (a) => ({
    p_reception_id: a.receptionId,
    p_lignes: a.lignes,
  }));
}

/* ---------------------------------------------------------------------------
 * Dev-only escape hatch, exposed for completeness (verifier_cloture runs
 * automatically from inside every RPC above that could settle an order's last line).
 *
 * It calls `verifier_cloture_client`, the asserting front door, not the shared
 * `verifier_cloture` the four internal callers use. Migration 0705 separated the
 * two: the assertion belongs on a direct client call and must not become a second
 * permission gate on h_valider_controle, h_proposer_nom, i_trancher and ech_evaluer
 * (wave 6 NEW-4). `verifier_cloture` itself is revoked from authenticated.
 * ------------------------------------------------------------------------- */

export function useVerifierCloture() {
  return useM<{ cmdId: string }>('verifier_cloture_client', (a) => ({ p_cmd_id: a.cmdId }));
}
