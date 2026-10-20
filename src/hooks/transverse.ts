import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { Niveau, Role } from '@/domain/constants';
import { declencherStepUp } from './mfa';
import {
  etapeDuMagasin,
  indexU,
  redige,
  suivi,
  suiviReception,
  vueRestreinte,
} from '@/domain/parcours';
import { dateDuJour } from './horloge';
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
  if (error) {
    if (error.message.includes('MFA requise')) declencherStepUp();
    throw new Error(error.message);
  }
  return data as T;
}

export type Tache = Tables<'tache'>;
export type Journal = Tables<'journal'>;

export const CLE_PARCOURS = (id: string) => ['parcours', id] as const;
export const CLE_PARCOURS_TOUS = ['parcours'] as const;
export const CLE_PARCOURS_LISTE = ['parcours-liste'] as const;
export const CLE_SUIVI = ['suivi'] as const;
/** Screen Q's cards and the Nav badge read the same prefix, so one invalidation feeds both. */
export const CLE_TACHES = ['taches'] as const;
export const CLE_JOURNAL = ['journal'] as const;
export const CLE_RETOUR = ['retour-etat'] as const;

/**
 * Every mutation that can change a Parcours calls this.
 *
 * Wave 4 finding 8: `CLE_PARCOURS(id)` was invalidated by nobody, and the wave-2 hooks
 * invalidated only their own keys, so pressing a commit button inside screen U's embedded
 * screen left the step bar above it showing its old dot, title, arrow state and "Corriger
 * cette étape" until you navigated away. The mockup re-renders everything on every action.
 *
 * The step list is derived from the rows, so anything that writes a row can move a step:
 * the four derived views (the Parcours, its landing list, Suivi and Mon poste) are all
 * invalidated together rather than one hook guessing which of them it touched.
 */
export function invaliderParcours(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: CLE_PARCOURS_TOUS });
  void qc.invalidateQueries({ queryKey: CLE_PARCOURS_LISTE });
  void qc.invalidateQueries({ queryKey: CLE_SUIVI });
  void qc.invalidateQueries({ queryKey: CLE_TACHES });
  void qc.invalidateQueries({ queryKey: CLE_RETOUR });
}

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
  const { data, error } = await supabase.from('ligne_lisible').select('*').eq('cmd_id', cmdId).order('created_at').order('id');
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
    const sv = suiviReception(r as unknown as ReceptionRow, (journal ?? []) as unknown as JournalRow[], await dateDuJour());
    return vueDepuisSuivi(id, 'reception', id, '', r.echantillons, sv, role, true);
  }

  const [{ data: commande, error: eCmd }, lignes, { data: receptions }, { data: journal }] = await Promise.all([
    supabase.from('commande_lisible').select('*, fournisseur(nom)').eq('id', id).single(),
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
    await dateDuJour(),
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

/* ---------------------------------------------------------------------------
 * Calling the enforcement point
 * ------------------------------------------------------------------------- */

/**
 * The restricted view is enforced by `supabase/functions/parcours`, not by this file
 * (PLAN.md section 1.6). Wave 4 finding 3: the previous `try { ... } catch { local }` here
 * swallowed every failure including a 403, so the browser fallback was the only path that
 * ever ran and the app fetched every field then declined to render some of them. That is
 * the markup hiding the brief forbids.
 *
 * So the fallback is now narrow, on two axes at once:
 *
 * 1. Only a genuine transport failure falls back. `supabase-js` raises
 *    `FunctionsFetchError` when no HTTP answer came back at all. Anything the function or
 *    the gateway did answer, 401, 403, 4xx or 5xx, is a decision and surfaces as an error
 *    on screen U with the server's own message.
 * 2. Never for LUMECAV or Gauthier. The browser derivation reads `commande`, `ligne` and
 *    `journal` directly and redacts afterwards, which is exactly the leak for the two roles
 *    whose detail must be withheld. `ROLES_EXTERNES` is the restricted-view list from
 *    `src/domain/parcours.ts`, a view scoping and not a permission check (decision C2:
 *    permissions go through `peutVoir` / `peutModifier`).
 */
function transportInjoignable(e: unknown): boolean {
  return e instanceof Error && e.name === 'FunctionsFetchError';
}

/** The message the function itself put in the body, so the screen states the real reason. */
async function messageDeLaFonction(e: unknown): Promise<string> {
  const contexte = (e as { context?: unknown })?.context;
  if (contexte instanceof Response) {
    try {
      const corps: unknown = await contexte.clone().json();
      const message = (corps as { message?: unknown })?.message;
      if (typeof message === 'string' && message) return message;
    } catch {
      // A body that is not JSON tells us nothing more than the status does.
    }
    return `Parcours indisponible (HTTP ${contexte.status})`;
  }
  return e instanceof Error ? e.message : 'Parcours indisponible';
}

/**
 * One call to the Edge Function, with the fallback rule above applied to its failure.
 * `secours` derives the same shape in the browser and is only ever reached for a role the
 * restricted view does not apply to.
 */
async function viaFonction<T>(
  corps: Record<string, unknown>,
  role: Role | undefined,
  secours: () => Promise<T>,
): Promise<T> {
  let reponse;
  try {
    reponse = await supabase.functions.invoke('parcours', { body: corps });
  } catch (e) {
    if (!transportInjoignable(e) || vueRestreinte(role)) throw e;
    console.warn("Fonction 'parcours' injoignable, dérivation locale", e);
    return secours();
  }
  if (reponse.error) {
    const e = reponse.error;
    if (transportInjoignable(e) && !vueRestreinte(role)) {
      console.warn("Fonction 'parcours' injoignable, dérivation locale", e);
      return secours();
    }
    throw new Error(await messageDeLaFonction(e));
  }
  return reponse.data as T;
}

/**
 * Screen U's step list. The Edge Function is the enforcement point for the restricted view
 * (PLAN.md section 1.6): it runs the same `src/domain/parcours.ts` under Deno with a
 * service role client, so LUMECAV and Gauthier are never sent the fields they must not see.
 *
 * The `local` flag on the result says which path produced it.
 */
export function useParcours(id: string | undefined, role: Role | undefined) {
  return useQuery({
    queryKey: CLE_PARCOURS(id ?? ''),
    enabled: Boolean(id),
    queryFn: async (): Promise<VueParcours> => {
      const vue = await viaFonction<VueParcours>({ id }, role, () => parcoursLocal(id as string, role));
      return vue.local ? vue : { ...vue, local: false };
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
  /** The current step is one LUMECAV can act on: the nav badge on U counts these. */
  courantLumecav: boolean;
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
    queryKey: [...CLE_PARCOURS_LISTE, role ?? ''],
    enabled: Boolean(role),
    // P1-4: the Nav A and U badges catch up when the tab regains focus. No interval: this
    // one goes through the parcours Edge Function.
    refetchOnWindowFocus: 'always',
    queryFn: async (): Promise<ListeParcours> => {
      return viaFonction<ListeParcours>({ liste: true }, role, async () => {
        const aujourdhui = await dateDuJour();
        const [{ data: commandes }, { data: lignes }, { data: receptions }, { data: fichesRows }, { data: journal }] =
          await Promise.all([
            supabase.from('commande_lisible').select('*, fournisseur(nom)').order('date_creation'),
            supabase.from('ligne_lisible').select('*'),
            supabase.from('reception').select('*'),
            supabase.from('fiche_produit').select('*'),
            supabase.from('journal').select('*'),
          ]);

        const fiches: Record<string, FicheRow> = {};
        for (const f of (fichesRows ?? []) as unknown as FicheRow[]) fiches[f.ligne_id] = f;
        const toutesLignes = (lignes ?? []) as unknown as LigneRow[];
        const toutesRecs = (receptions ?? []) as unknown as ReceptionRow[];
        const toutJournal = (journal ?? []) as unknown as JournalRow[];

        return {
          colis: toutesRecs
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
            }),
          commandes: (commandes ?? [])
            .map((brut) => {
              const jointure = brut as unknown as CommandeRow & { fournisseur?: { nom: string } | null };
              return { ...jointure, fournisseur_nom: jointure.fournisseur?.nom ?? jointure.fournisseur_lu };
            })
            .filter((c) => c.statut !== 'Annulée')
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
                courantLumecav: etapeDuMagasin(sv.courant),
              };
            }),
        };
      });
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
      const aujourdhui = await dateDuJour();
      const [{ data: commandes, error }, { data: lignes }, { data: receptions }, { data: fichesRows }, { data: journal }] =
        await Promise.all([
          supabase.from('commande_lisible').select('*, fournisseur(nom)').order('date_creation'),
          supabase.from('ligne_lisible').select('*'),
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
            aujourdhui,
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

/**
 * docs/gaps.md P1-4: a task somebody else creates reaches Mon poste and the Nav badge
 * without a reload. Polling, not Realtime (PLAN.md R9): TanStack Query stops the interval
 * while the tab is hidden, and 'always' refetches on focus despite the global 30 s
 * staleTime, so coming back to the tab shows new tasks at once. Both task hooks share the
 * CLE_TACHES prefix, so the cards and the badge move together.
 */
const RAFRAICHIR_TACHES_MS = 30_000;

/** Open tasks for one person, most recent on top, with no date on the card. */
export function useTaches(pour: Role | undefined) {
  return useQuery({
    queryKey: [...CLE_TACHES, pour ?? ''],
    enabled: Boolean(pour),
    refetchInterval: RAFRAICHIR_TACHES_MS,
    refetchOnWindowFocus: 'always',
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
        const { data: cs } = await supabase.from('commande_lisible').select('id, fournisseur_lu, fournisseur(nom)').in('id', cmdIds);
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

/**
 * The task half of the mockup's `aFaire(k)` (line 1597): the connected person's open tasks,
 * counted by the screen their `lien` points at, plus the total.
 *
 * `aFaire` also counts blocked orders for A and parcels plus LUMECAV steps for U; those are
 * derived from the Parcours and come from `useParcoursListe` instead.
 */
export interface CompteursTaches {
  total: number;
  parEcran: Record<string, number>;
}

export function useCompteursTaches(pour: Role | undefined) {
  return useQuery({
    queryKey: [...CLE_TACHES, 'compteurs', pour ?? ''],
    enabled: Boolean(pour),
    refetchInterval: RAFRAICHIR_TACHES_MS,
    refetchOnWindowFocus: 'always',
    queryFn: async (): Promise<CompteursTaches> => {
      const { data, error } = await supabase
        .from('tache')
        .select('lien')
        .eq('pour', pour as Role)
        .eq('ouverte', true);
      if (error) throw error;
      const parEcran: Record<string, number> = {};
      for (const t of data ?? []) {
        const ecran = (t.lien as { screen?: string } | null)?.screen;
        if (ecran) parEcran[ecran] = (parEcran[ecran] ?? 0) + 1;
      }
      return { total: (data ?? []).length, parEcran };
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
