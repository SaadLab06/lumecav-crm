import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { DATE_DEMO } from '@/domain/constants';
import type { Niveau, Role } from '@/domain/constants';
import {
  attenteDe,
  indexU,
  redige,
  suivi,
  suiviReception,
} from '@/domain/parcours';
import type {
  Correction,
  EtapeRedigee,
  FicheRow,
  JournalRow,
  LigneRow,
  ReceptionRow,
  Suivi,
} from '@/domain/parcours';
import type { Tables } from '@/lib/types.generated';
import type { CommandeRow } from '@/domain/parcours';

/**
 * Data access for the five cross-cutting screens (Q, R, S, T, U) and for the undo system.
 *
 * `supabase.rpc()` is typed against `src/lib/types.generated.ts`, generated before any of
 * the RPC migrations existed, so `Database['public']['Functions']` is empty. `appeler()`
 * isolates the one cast that needs in a single place, exactly as `src/hooks/produits.ts`
 * does; the cast only widens the function name and never changes what goes over the wire.
 */

async function appeler<T = null>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}

export type Tache = Tables<'tache'>;
export type Journal = Tables<'journal'>;

export const CLE_PARCOURS = (id: string) => ['parcours', id] as const;
export const CLE_SUIVI = ['suivi'] as const;
export const CLE_TACHES = ['taches'] as const;
export const CLE_JOURNAL = ['journal'] as const;
export const CLE_RETOUR = ['retour-etat'] as const;

/* ---------------------------------------------------------------------------
 * The Parcours
 * ------------------------------------------------------------------------- */

/** What screen U renders. Shaped by the Edge Function, and by the local fallback below. */
export interface VueParcours {
  id: string;
  /** `commande` or `reception`: a parcel not yet attached to an order has its own list. */
  type: 'commande' | 'reception';
  /** Supplier name for an order, the parcel id for a reception. */
  titre: string;
  statut: string;
  echantillons: boolean;
  factureManquante: boolean;
  bloque: boolean;
  jours: number;
  faites: number;
  etapes: EtapeRedigee[];
  /** Step U lands on when the URL carries no index, computed from the unredacted list. */
  defaut?: number;
  /** True when the list came from the browser rather than from the Edge Function. */
  local: boolean;
}

function estReception(id: string): boolean {
  return id.startsWith('REC-');
}

async function lignesDe(cmdId: string): Promise<LigneRow[]> {
  const { data, error } = await supabase.from('ligne').select('*').eq('cmd_id', cmdId).order('created_at');
  if (error) throw error;
  return (data ?? []) as unknown as LigneRow[];
}

/**
 * The browser fallback. It derives the list from the rows TanStack Query can read, which
 * is everything for Lukasz, Karol, LUMECAV and Admin.
 *
 * It is a fallback and not the main path because two things only the server can do:
 * Gauthier has no select on `commande` at all (PLAN.md section 1.6), and `journal` is
 * visible to Lukasz and Admin only, so the who/when columns of a step come back empty for
 * everybody else. `redige` still runs here, so the restricted view is applied twice and
 * never only once.
 */
async function parcoursLocal(id: string, role: Role | undefined): Promise<VueParcours> {
  if (estReception(id)) {
    const { data: r, error } = await supabase.from('reception').select('*').eq('id', id).single();
    if (error) throw error;
    const { data: journal } = await supabase.from('journal').select('*').eq('reception_id', id);
    const sv = suiviReception(r as unknown as ReceptionRow, (journal ?? []) as unknown as JournalRow[]);
    return vueDepuisSuivi(id, 'reception', id, '', r.echantillons, sv, role, true);
  }

  const [{ data: commande, error: eCmd }, lignes, { data: receptions }, { data: journal }] = await Promise.all([
    supabase.from('commande').select('*, fournisseur(nom)').eq('id', id).single(),
    lignesDe(id),
    supabase.from('reception').select('*').eq('cmd_id', id),
    supabase.from('journal').select('*').eq('cmd_id', id),
  ]);
  if (eCmd) throw eCmd;

  const { data: fichesRows } = await supabase
    .from('fiche_produit')
    .select('*')
    .in('ligne_id', lignes.length ? lignes.map((l) => l.id) : ['00000000-0000-0000-0000-000000000000']);

  const fiches: Record<string, FicheRow> = {};
  for (const f of (fichesRows ?? []) as unknown as FicheRow[]) fiches[f.ligne_id] = f;

  const jointure = commande as unknown as CommandeRow & { fournisseur?: { nom: string } | null };
  const cmd: CommandeRow = { ...jointure, fournisseur_nom: jointure.fournisseur?.nom ?? jointure.fournisseur_lu };

  const sv = suivi(
    cmd,
    lignes,
    (receptions ?? []) as unknown as ReceptionRow[],
    fiches,
    (journal ?? []) as unknown as JournalRow[],
    DATE_DEMO,
  );
  return vueDepuisSuivi(id, 'commande', cmd.fournisseur_nom ?? '', cmd.statut, false, sv, role, true);
}

function vueDepuisSuivi(
  id: string,
  type: 'commande' | 'reception',
  titre: string,
  statut: string,
  echantillons: boolean,
  sv: Suivi,
  role: Role | undefined,
  local: boolean,
): VueParcours {
  return {
    id,
    type,
    titre,
    statut,
    echantillons,
    factureManquante: sv.factureManquante,
    bloque: sv.bloque,
    jours: sv.jours,
    faites: sv.faites,
    etapes: redige(sv.etapes, role, sv.ctx),
    defaut: indexU(sv.etapes, role),
    local,
  };
}

/**
 * Screen U's step list. The Edge Function is the enforcement point for the restricted view
 * (PLAN.md section 1.6): it runs the same `src/domain/parcours.ts` under Deno with a
 * service role client, so LUMECAV and Gauthier are never sent the fields they must not see.
 *
 * When that call fails, the browser derives what it can read itself, so a local stack with
 * no edge runtime still shows a Parcours to the four roles that can read the tables. The
 * `local` flag on the result says which path produced it.
 */
export function useParcours(id: string | undefined, role: Role | undefined) {
  return useQuery({
    queryKey: CLE_PARCOURS(id ?? ''),
    enabled: Boolean(id),
    queryFn: async (): Promise<VueParcours> => {
      try {
        const { data, error } = await supabase.functions.invoke('parcours', { body: { id } });
        if (error) throw error;
        return { ...(data as VueParcours), local: false };
      } catch (e) {
        console.warn("Fonction 'parcours' injoignable, dérivation locale", e);
        return parcoursLocal(id as string, role);
      }
    },
  });
}

export interface ItemParcours {
  id: string;
  type: 'commande' | 'reception';
  titre: string;
  statut: string;
  echantillons: boolean;
  courant: string;
  bloque: boolean;
}

export interface ListeParcours {
  colis: ItemParcours[];
  commandes: ItemParcours[];
}

/**
 * U's landing list. Same two paths as `useParcours`: the Edge Function first, because
 * Gauthier has no select on `commande`, then a local derivation for a stack with no edge
 * runtime.
 */
export function useParcoursListe(role: Role | undefined) {
  return useQuery({
    queryKey: ['parcours-liste', role ?? ''],
    enabled: Boolean(role),
    queryFn: async (): Promise<ListeParcours> => {
      try {
        const { data, error } = await supabase.functions.invoke('parcours', { body: { liste: true } });
        if (error) throw error;
        return data as ListeParcours;
      } catch (e) {
        console.warn("Fonction 'parcours' injoignable, liste locale", e);
        const [{ data: commandes }, { data: receptions }] = await Promise.all([
          supabase.from('commande').select('id, statut, fournisseur_lu, fournisseur(nom)').order('date_creation'),
          supabase.from('reception').select('id, cmd_id, expediteur, echantillons, photos_echantillons'),
        ]);
        return {
          colis: (receptions ?? [])
            .filter((r) => !r.cmd_id && (!r.echantillons || !r.photos_echantillons))
            .sort((a, b) => (a.id < b.id ? 1 : -1))
            .map((r) => ({
              id: r.id,
              type: 'reception' as const,
              titre: r.expediteur ?? '',
              statut: '',
              echantillons: r.echantillons,
              courant: '',
              bloque: false,
            })),
          commandes: (commandes ?? [])
            .filter((c) => c.statut !== 'Annulée')
            .map((c) => {
              const jointure = c as { id: string; statut: string; fournisseur_lu: string | null; fournisseur?: { nom: string } | null };
              return {
                id: jointure.id,
                type: 'commande' as const,
                titre: jointure.fournisseur?.nom ?? jointure.fournisseur_lu ?? '',
                statut: jointure.statut,
                echantillons: false,
                courant: '',
                bloque: false,
              };
            }),
        };
      }
    },
  });
}

/**
 * Where U lands when the URL carries no step index.
 *
 * Both producers compute it from the unredacted list, so a step an external role cannot
 * see never becomes their landing step by accident. This only re-derives it when the
 * payload predates that field.
 */
export function etapeParDefaut(vue: VueParcours | undefined, role: Role | undefined): number {
  if (!vue || vue.etapes.length === 0) return 0;
  if (typeof vue.defaut === 'number') return vue.defaut;
  const etapes = vue.etapes.map((x) => ({ ...x, kind: x.kind ?? 'cloture', qui2: x.qui2 ?? [] }));
  return indexU(etapes as never, role);
}

export { attenteDe };

/* ---------------------------------------------------------------------------
 * T. Suivi
 * ------------------------------------------------------------------------- */

export interface LigneSuivi {
  id: string;
  fournisseur: string;
  statut: string;
  faites: number;
  total: number;
  courant: string;
  attente: boolean;
  retard: boolean;
  bloque: boolean;
  jours: number;
  factureManquante: boolean;
}

/**
 * Screen T's list. Seeded access gives T to Lukasz and Admin only, both of whom read every
 * table including `journal`, so the whole list derives in the browser from one round of
 * queries rather than one Edge Function call per order.
 */
export function useSuiviListe() {
  return useQuery({
    queryKey: CLE_SUIVI,
    queryFn: async (): Promise<LigneSuivi[]> => {
      const [{ data: commandes, error }, { data: lignes }, { data: receptions }, { data: fichesRows }, { data: journal }] =
        await Promise.all([
          supabase.from('commande').select('*, fournisseur(nom)').order('date_creation'),
          supabase.from('ligne').select('*'),
          supabase.from('reception').select('*'),
          supabase.from('fiche_produit').select('*'),
          supabase.from('journal').select('*'),
        ]);
      if (error) throw error;

      const fiches: Record<string, FicheRow> = {};
      for (const f of (fichesRows ?? []) as unknown as FicheRow[]) fiches[f.ligne_id] = f;
      const toutesLignes = (lignes ?? []) as unknown as LigneRow[];
      const toutesRecs = (receptions ?? []) as unknown as ReceptionRow[];
      const toutJournal = (journal ?? []) as unknown as JournalRow[];

      return (commandes ?? [])
        .filter((c) => c.statut !== 'Annulée')
        .map((brut) => {
          const jointure = brut as unknown as CommandeRow & { fournisseur?: { nom: string } | null };
          const c: CommandeRow = { ...jointure, fournisseur_nom: jointure.fournisseur?.nom ?? jointure.fournisseur_lu };
          const sv = suivi(
            c,
            toutesLignes.filter((l) => l.cmd_id === c.id),
            toutesRecs.filter((r) => r.cmd_id === c.id),
            fiches,
            toutJournal.filter((j) => (j.objet ?? '').includes(c.id) || (j.objet ?? '').startsWith('Fiche produit ')),
            DATE_DEMO,
          );
          return {
            id: c.id,
            fournisseur: c.fournisseur_nom ?? '',
            statut: c.statut,
            faites: sv.faites,
            total: sv.etapes.length,
            courant: sv.courant ? sv.courant.etape : '',
            attente: sv.courant ? sv.courant.attente : false,
            retard: sv.courant ? sv.courant.retard : false,
            bloque: sv.bloque,
            jours: sv.jours,
            factureManquante: sv.factureManquante,
          };
        })
        .sort((a, b) => (b.bloque ? 1 : 0) - (a.bloque ? 1 : 0));
    },
  });
}

/* ---------------------------------------------------------------------------
 * Q. Mon poste
 * ------------------------------------------------------------------------- */

export interface TacheCarte extends Tache {
  /** Supplier name, shown large. Empty when the task hangs off a reference instead. */
  fournisseur: string;
  /** `CMD-014`, the short number the card prints under the title. */
  court: string;
}

/** Open tasks for one person, most recent on top, with no date on the card. */
export function useTaches(pour: Role | undefined) {
  return useQuery({
    queryKey: [...CLE_TACHES, pour ?? ''],
    enabled: Boolean(pour),
    queryFn: async (): Promise<TacheCarte[]> => {
      const { data, error } = await supabase
        .from('tache')
        .select('*')
        .eq('pour', pour as Role)
        .eq('ouverte', true)
        .order('date', { ascending: false })
        .order('heure', { ascending: false });
      if (error) throw error;

      const taches = data ?? [];
      const cmdIds = [...new Set(taches.map((t) => t.cmd_id).filter((x): x is string => !!x))];
      const noms: Record<string, string> = {};
      if (cmdIds.length) {
        const { data: cs } = await supabase.from('commande').select('id, fournisseur_lu, fournisseur(nom)').in('id', cmdIds);
        for (const c of cs ?? []) {
          const jointure = c as { id: string; fournisseur_lu: string | null; fournisseur?: { nom: string } | null };
          noms[jointure.id] = jointure.fournisseur?.nom ?? jointure.fournisseur_lu ?? '';
        }
      }

      return taches.map((t) => ({
        ...t,
        fournisseur: (t.cmd_id ? noms[t.cmd_id] : '') || t.ref || '',
        court: t.cmd_id ? 'CMD-' + t.cmd_id.slice(-3) : '',
      }));
    },
  });
}

export function useTacheFait() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (tacheId: string) => appeler('q_tache_fait', { p_tache_id: tacheId }),
    onSuccess: () => void qc.invalidateQueries(),
  });
}

/* ---------------------------------------------------------------------------
 * R. Journal
 * ------------------------------------------------------------------------- */

export interface FiltresJournal {
  qui: string;
  date: string;
  objet: string;
}

/** The audit log, newest first. RLS already limits it to Lukasz and Admin. */
export function useJournal(filtres: FiltresJournal) {
  return useQuery({
    queryKey: [...CLE_JOURNAL, filtres.qui, filtres.date, filtres.objet],
    queryFn: async (): Promise<Journal[]> => {
      let q = supabase.from('journal').select('*').order('id', { ascending: false }).limit(1000);
      if (filtres.qui) q = q.eq('qui', filtres.qui as NonNullable<Journal['qui']>);
      if (filtres.date) q = q.eq('quand', filtres.date);
      if (filtres.objet) q = q.ilike('objet', '%' + filtres.objet + '%');
      const { data, error } = await q;
      if (error) throw error;
      return data ?? [];
    },
  });
}

/* ---------------------------------------------------------------------------
 * S. Accès
 * ------------------------------------------------------------------------- */

export interface CelluleAcces {
  ecran: string;
  role: Role;
  niveau: Niveau;
}

/** The whole matrix, every screen by every role. `useAcces` reads the caller's own row. */
export function useMatriceComplete() {
  return useQuery({
    queryKey: ['acces-grille'],
    queryFn: async (): Promise<CelluleAcces[]> => {
      const { data, error } = await supabase.from('acces').select('ecran, role, niveau');
      if (error) throw error;
      return (data ?? []) as CelluleAcces[];
    },
  });
}

export function useDefinirAcces() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (c: CelluleAcces) =>
      appeler('s_acces', { p_ecran: c.ecran, p_role: c.role, p_niveau: c.niveau }),
    onSuccess: () => void qc.invalidateQueries(),
  });
}

/* ---------------------------------------------------------------------------
 * "Retour" and "Corriger cette étape"
 * ------------------------------------------------------------------------- */

export interface EtatRetour {
  actif: boolean;
  raison: string;
  label: string;
}

/**
 * The top bar button's own state, computed by `retour_etat()` from the same checks
 * `retour()` runs, so the disabled button carries the real reason and the client never
 * guesses it. PLAN.md section 4.1.
 */
export function useRetourEtat() {
  return useQuery({
    queryKey: CLE_RETOUR,
    queryFn: () => appeler<EtatRetour>('retour_etat'),
    staleTime: 0,
  });
}

export function useRetour() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => appeler<string>('retour'),
    onSuccess: () => void qc.invalidateQueries(),
    onError: () => void qc.invalidateQueries({ queryKey: CLE_RETOUR }),
  });
}

/**
 * "Corriger cette étape". The descriptor comes from `correctionPour` in
 * `src/domain/parcours.ts`, so the button and the RPC's own guard read the same function
 * and can never disagree.
 */
export function useCorriger() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (c: Correction) => appeler(c.act, c.args),
    onSuccess: () => void qc.invalidateQueries(),
  });
}

export type { Correction, EtapeRedigee };
