import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { invaliderParcours } from './transverse';
import type { Categorie } from '@/domain/constants';
import { GRAMMAGE } from '@/domain/constants';
import { compositionActive, repartitionProposee } from '@/domain/stock';
import type { CompositionDatee } from '@/domain/stock';
import type { RetourBox } from '@/domain/retoursBox';
import { CLE_AUJOURDHUI, useAujourdhui } from './horloge';

/**
 * Data access for screens L, M, N, P and the "Retour client" block of F (stock pipeline v10,
 * mockup 06).
 *
 * Every stock figure comes from the `v_stock` view, computed once in SQL (wave 13, plan
 * decision 3): this file reads it and never recomputes a stock number. The ledger itself is
 * `mouvement`, append-only; the only way to write to it is one of the RPCs below.
 *
 * Every RPC call goes through `appeler()`, which isolates the one `as never` cast
 * `supabase.rpc()` needs for a function name held in a string.
 */

async function appeler<T = null>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}

/**
 * PostgREST returns at most `max_rows` (1000) rows per request, silently, and a server may be
 * configured lower. Every stock read that can grow past that (bags: J0 alone adds about
 * 1 300; ledger; exports) goes through this: it asks for pages of `PAGE` rows on a unique,
 * stable order, advances by the number of rows actually returned, and stops on an empty page
 * or once `max` rows are in. It never infers the end from a short page.
 */
const PAGE = 1000;

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

async function lirePages<T>(page: (de: number, a: number) => Page<T>, max = Number.POSITIVE_INFINITY): Promise<T[]> {
  const tout: T[] = [];
  while (tout.length < max) {
    const de = tout.length;
    const a = Math.min(de + PAGE, max) - 1;
    const { data, error } = await page(de, a);
    if (error) throw new Error(error.message);
    const lot = data ?? [];
    if (lot.length === 0) break;
    tout.push(...lot);
  }
  return tout.slice(0, max);
}

/* ---------- the simulated "today" ---------- */

/** Re-exported from `src/hooks/horloge.ts` so this slice's call sites keep one import. */
export { CLE_AUJOURDHUI, useAujourdhui };

/** Dev only: "Jour suivant", on the simulated clock. */
export function useJourSuivant() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => appeler<string>('jour_suivant', {}),
    onSuccess: () => {
      void client.invalidateQueries();
    },
  });
}

/* ---------- query keys, all under 'stock' so one invalidation refreshes them ---------- */

export const CLE_V_STOCK = ['stock', 'v_stock'] as const;
export const CLE_REACHAT = ['stock', 'reachat'] as const;
export const CLE_MOUVEMENTS = ['stock', 'mouvements'] as const;
export const CLE_SACHETS = ['stock', 'sachets'] as const;
export const CLE_REFERENCES = ['stock', 'references'] as const;
export const CLE_LIGNES = ['stock', 'lignes'] as const;
export const CLE_FIN_DE_SACHET = ['stock', 'fins'] as const;
export const CLE_BOX_PRODUITS = ['stock', 'box-produits'] as const;
export const CLE_PLANS_BOX = ['stock', 'plans-box'] as const;
export const CLE_VENTES_EXPORTEES = ['stock', 'ventes-exportees'] as const;
export const CLE_EXPEDITION = ['stock', 'expedition'] as const;
export const CLE_RETOURS_ATTENDUS = ['stock', 'retours-attendus'] as const;
export const CLE_RETOURS_BOX = ['stock', 'retours-box'] as const;

/* ---------- v_stock: one row per Réf. CBDOO ---------- */

/** One `v_stock` row. A view column is always nullable to the type generator; the view
 * coalesces every figure, so the nulls kept here are the meaningful ones. */
export interface StockVariete {
  ref: string;
  forme: string;
  categorie: string | null;
  batches: string[];
  theoriqueG: number;
  physiqueG: number;
  vendablesG: number;
  ecartG: number;
  localG: number;
  boxG: number;
  nbLocal: number;
  nbBox: number;
  nbVide: number;
  /** Stock of the small bud option (ledger, forme small bud). Null: never had one. */
  smallBudG: number | null;
  /** Stock of the trim (ledger, forme trim). Null: never had one. */
  trimG: number | null;
  sortiesDepuisOuiG: number;
  dernierOuiLe: string | null;
  dernierOuiJ0: boolean;
  /** Grams per day over 30 days, null without sales. */
  vitesse: number | null;
  joursRestants: number | null;
  ruptureEstimeeLe: string | null;
  aRisque: boolean;
  enRupture: boolean;
  derniersSachets: boolean;
  aRamener: boolean;
  aRecommander: boolean;
  /** When the rupture alert fired (`reference.rupture_le`). */
  ruptureLe: string | null;
  optionSmallBud: string | null;
  idWoo: string | null;
}

export function useStock() {
  return useQuery({
    queryKey: CLE_V_STOCK,
    queryFn: async (): Promise<StockVariete[]> => {
      const data = await lirePages((de, a) => supabase.from('v_stock').select('*').order('ref_cbdoo').range(de, a));
      return data
        .filter((r) => r.ref_cbdoo)
        .map((r) => ({
          ref: r.ref_cbdoo as string,
          forme: r.forme ?? 'big bud',
          categorie: r.categorie,
          batches: r.batches ?? [],
          theoriqueG: r.theorique_g ?? 0,
          physiqueG: r.physique_g ?? 0,
          vendablesG: r.vendables_g ?? 0,
          ecartG: r.ecart_g ?? 0,
          localG: r.local_g ?? 0,
          boxG: r.box_g ?? 0,
          nbLocal: r.nb_local ?? 0,
          nbBox: r.nb_box ?? 0,
          nbVide: r.nb_vide ?? 0,
          smallBudG: r.small_bud_g,
          trimG: r.trim_g,
          sortiesDepuisOuiG: r.sorties_depuis_oui_g ?? 0,
          dernierOuiLe: r.dernier_oui_le,
          dernierOuiJ0: r.dernier_oui_j0 ?? true,
          vitesse: r.vitesse_g_jour,
          joursRestants: r.jours_restants,
          ruptureEstimeeLe: r.rupture_estimee_le,
          aRisque: Boolean(r.a_risque),
          enRupture: Boolean(r.en_rupture),
          derniersSachets: Boolean(r.derniers_sachets),
          aRamener: Boolean(r.a_ramener),
          aRecommander: Boolean(r.a_recommander),
          ruptureLe: r.rupture_le,
          optionSmallBud: r.option_small_bud,
          idWoo: r.id_woo,
        }));
    },
  });
}

/** The mockup's `marqueursTxt(ref)`: rupture or derniers sachets, then the two list markers. */
export function marqueursStock(v: StockVariete): string[] {
  const m: string[] = [];
  if (v.enRupture) m.push('rupture');
  else if (v.derniersSachets) m.push('derniers sachets');
  if (v.aRamener) m.push('à ramener du box');
  if (v.aRecommander) m.push('à recommander');
  return m;
}

/** The Stock table's Alertes column: every marker but "à ramener du box", which Lukasz had
 * taken out of the table on 2026-10-16. The variety page, the À ramener lists and the Plan
 * keep it. */
export function alertesTableau(v: StockVariete): string[] {
  return marqueursStock(v).filter((m) => m !== 'à ramener du box');
}

/* ---------- v_reachat, column 17 ---------- */

export interface LigneReachat {
  ref: string;
  categorie: string | null;
  vendusMoisG: number;
  moisRestants: number;
  necessaireG: number;
  physiqueG: number;
  transitG: number;
  aRacheterG: number;
  tauxRecommande: number | null;
}

export function useReachat() {
  return useQuery({
    queryKey: CLE_REACHAT,
    queryFn: async (): Promise<LigneReachat[]> => {
      const data = await lirePages((de, a) => supabase.from('v_reachat').select('*').order('ref_cbdoo').range(de, a));
      return data
        .filter((r) => r.ref_cbdoo)
        .map((r) => ({
          ref: r.ref_cbdoo as string,
          categorie: r.categorie,
          vendusMoisG: r.vendus_mois_g ?? 0,
          moisRestants: r.mois_restants ?? 0,
          necessaireG: r.necessaire_g ?? 0,
          physiqueG: r.physique_g ?? 0,
          transitG: r.transit_g ?? 0,
          aRacheterG: r.a_racheter_g ?? 0,
          tauxRecommande: r.taux_recommande,
        }));
    },
  });
}

/* ---------- the ledger ---------- */

export interface MouvementRow {
  n: number;
  date: string;
  ref_cbdoo: string;
  forme: string;
  quantite_g: number;
  type: string;
  source: string;
  reference: string | null;
  auteur: string;
  commentaire: string | null;
  sachet_id: string | null;
  inverse_de: number | null;
}

const COLONNES_MOUVEMENT =
  'n, date, ref_cbdoo, forme, quantite_g, type, source, reference, auteur, commentaire, sachet_id, inverse_de';

export interface FiltresMouvements {
  ref?: string;
  type?: string;
  source?: string;
  /** Période, inclusive ISO dates. */
  du?: string;
  au?: string;
  /** Any of these types (the Ventes tab). */
  types?: readonly string[];
}

/** Rows shown before "Afficher plus". */
export const LIGNES_PAR_PAGE = 200;

/**
 * Ledger rows, newest first (the mockup's `S.mvts.slice().reverse()`), filtered in the
 * database. `limite` rows at most, paged past PostgREST's row cap; `plus` says whether older
 * rows exist beyond them (the screens show an "Afficher plus" button).
 */
export function useMouvements(filtres: FiltresMouvements = {}, limite = LIGNES_PAR_PAGE) {
  return useQuery({
    queryKey: [...CLE_MOUVEMENTS, filtres, limite],
    queryFn: async (): Promise<{ lignes: MouvementRow[]; plus: boolean }> => {
      const lignes = await lirePages((de, a) => {
        let requete = supabase.from('mouvement').select(COLONNES_MOUVEMENT);
        if (filtres.ref) requete = requete.eq('ref_cbdoo', filtres.ref);
        if (filtres.type) requete = requete.eq('type', filtres.type);
        if (filtres.source) requete = requete.eq('source', filtres.source);
        if (filtres.du) requete = requete.gte('date', filtres.du);
        if (filtres.au) requete = requete.lte('date', filtres.au);
        if (filtres.types) requete = requete.in('type', [...filtres.types]);
        return requete.order('n', { ascending: false }).range(de, a);
      }, limite + 1);
      return { lignes: lignes.slice(0, limite), plus: lignes.length > limite };
    },
  });
}

/** Plan decision 2: until the J0 Inventaire rows exist (reference 'J0 DD/MM/YYYY'),
 * théorique is 0 and the Stock tab says so. `undefined` while loading. */
export function useJ0Ecrit() {
  return useQuery({
    queryKey: [...CLE_MOUVEMENTS, 'j0'],
    queryFn: async (): Promise<boolean> => {
      const { data, error } = await supabase
        .from('mouvement')
        .select('n')
        .eq('type', 'Inventaire')
        .like('reference', 'J0 %')
        .limit(1);
      if (error) throw new Error(error.message);
      return (data ?? []).length > 0;
    },
  });
}

/**
 * Every variety name the person can see: `v_stock` (screen L) plus the ledger (N or L).
 * Jay holds N but not L, and still picks a variety in the CRM SAV panel.
 */
export function useVarietes(): string[] {
  const stock = useStock();
  const duLedger = useQuery({
    queryKey: [...CLE_MOUVEMENTS, 'varietes'],
    // Every variety enters the ledger through its J0 Inventaire or a Réception: reading those
    // two types, paged, lists them all without reading the whole ledger.
    queryFn: async (): Promise<string[]> => {
      const data = await lirePages((de, a) =>
        supabase.from('mouvement').select('ref_cbdoo').in('type', ['Inventaire', 'Réception']).order('n').range(de, a),
      );
      return data.map((m) => m.ref_cbdoo);
    },
  });
  return useMemo(
    () => [...new Set([...(stock.data ?? []).map((v) => v.ref), ...(duLedger.data ?? [])])].sort(),
    [stock.data, duLedger.data],
  );
}

/* ---------- bags ---------- */

export interface SachetRow {
  id: string;
  ligne_id: string | null;
  batch: string | null;
  n: number | null;
  total: number | null;
  poids_g: number;
  ref_cbdoo: string | null;
  qr: string | null;
  lieu: string;
  emplacement: string | null;
  plan_id: string | null;
  /** Date of the move to local (col 3), set by m_scan_local. */
  local_le: string | null;
  vide_le: string | null;
  ferme_oui: string | null;
  special: string | null;
  reste_pese: unknown;
}

const COLONNES_SACHET =
  'id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, lieu, emplacement, plan_id, local_le, vide_le, ferme_oui, special, reste_pese';

/** Every bag, paged (J0 alone adds about 1 300). */
function useSachets() {
  return useQuery({
    queryKey: CLE_SACHETS,
    queryFn: async (): Promise<SachetRow[]> =>
      lirePages((de, a) => supabase.from('sachet').select(COLONNES_SACHET).order('id').range(de, a)),
  });
}

/** One variety's bags, special ones included, filtered in the database. */
export function useSachetsRef(ref: string) {
  const q = useQuery({
    queryKey: [...CLE_SACHETS, 'ref', ref],
    queryFn: async (): Promise<SachetRow[]> =>
      lirePages((de, a) => supabase.from('sachet').select(COLONNES_SACHET).eq('ref_cbdoo', ref).order('id').range(de, a)),
  });
  return q.data ?? [];
}

/** The special small bud and trim bags (field 63), filtered in the database. */
export function useSachetsSpeciaux() {
  const q = useQuery({
    queryKey: [...CLE_SACHETS, 'speciaux'],
    queryFn: async (): Promise<SachetRow[]> =>
      lirePages((de, a) => supabase.from('sachet').select(COLONNES_SACHET).not('special', 'is', null).order('id').range(de, a)),
  });
  return q.data ?? [];
}

/** `aDeposer()`: bags at the box that no printed plan covers yet (Plan tab, step 111). */
export function useADeposer() {
  const sachets = useSachets();
  return useMemo(() => (sachets.data ?? []).filter((s) => s.lieu === 'Au box' && !s.special && !s.plan_id), [sachets.data]);
}

/** Scan candidates, special bags excluded, sorted like the mockup's `renderScan`. */
export function useSachetsCandidats(mode: 'local' | 'vide', batch: string | null) {
  const sachets = useSachets();
  return useMemo(() => {
    let liste = (sachets.data ?? []).filter((s) => !s.special);
    if (mode === 'local') {
      if (batch) liste = liste.filter((s) => s.batch === batch);
      return [...liste].sort((a, b) => (a.lieu === 'Au box' ? 0 : 1) - (b.lieu === 'Au box' ? 0 : 1) || (a.id < b.id ? -1 : 1));
    }
    return [...liste].sort((a, b) => (a.lieu === 'En stock local' ? 0 : 1) - (b.lieu === 'En stock local' ? 0 : 1) || (a.id < b.id ? -1 : 1));
  }, [sachets.data, mode, batch]);
}

/* ---------- references (the flags v_stock does not carry) ---------- */

interface ReferenceRow {
  ref_cbdoo: string;
  emplacement: string | null;
  coupee_le: string | null;
  remise_en_ligne_le: string | null;
  taux_recommande: number | null;
}

export function useReferences() {
  return useQuery({
    queryKey: CLE_REFERENCES,
    queryFn: async (): Promise<ReferenceRow[]> => {
      return lirePages((de, a) =>
        supabase.from('reference').select('ref_cbdoo, emplacement, coupee_le, remise_en_ligne_le, taux_recommande').order('ref_cbdoo').range(de, a),
      );
    },
  });
}

/* ---------- fins de sachet (fields 64 to 69) ---------- */

export interface FinDeSachetRow {
  id: string;
  ref_cbdoo: string | null;
  sachet_id: string | null;
  date: string | null;
  qui: string | null;
  reponse: string | null;
  small_g: number | null;
  trim_g: number | null;
  attendu_g: number | null;
  ecart_g: number | null;
  sachets: number | null;
  demarrage: boolean;
  mouvements: number[] | null;
}

const COLONNES_FIN = 'id, ref_cbdoo, sachet_id, date, qui, reponse, small_g, trim_g, attendu_g, ecart_g, sachets, demarrage, mouvements';

/** One variety's fins de sachet, newest first. */
export function useFinsDeSachet(ref: string) {
  return useQuery({
    queryKey: [...CLE_FIN_DE_SACHET, ref],
    queryFn: async (): Promise<FinDeSachetRow[]> =>
      lirePages((de, a) =>
        supabase.from('fin_de_sachet').select(COLONNES_FIN).eq('ref_cbdoo', ref).order('created_at', { ascending: false }).order('id').range(de, a),
      ),
  });
}

/* ---------- Ventes tab: exported lines and the CRM Expédition instructions ---------- */

export interface VenteExporteeRow {
  id: string;
  date: string;
  commande: string;
  id_woo: string;
  variation_g: number | null;
  quantite: number;
  option: string | null;
  ref_cbdoo: string | null;
  box_produit_id: string | null;
  statut: string;
}

export function useVentesExportees() {
  return useQuery({
    queryKey: CLE_VENTES_EXPORTEES,
    queryFn: async (): Promise<VenteExporteeRow[]> =>
      lirePages((de, a) =>
        supabase
          .from('vente_exportee')
          .select('id, date, commande, id_woo, variation_g, quantite, option, ref_cbdoo, box_produit_id, statut')
          .order('created_at', { ascending: false })
          .order('id')
          .range(de, a),
      ),
  });
}

export function useInstructionsExpedition() {
  return useQuery({
    queryKey: CLE_EXPEDITION,
    queryFn: async () =>
      lirePages((de, a) =>
        supabase
          .from('instruction_expedition')
          .select('id, date, commande, message')
          .order('created_at', { ascending: false })
          .order('id')
          .range(de, a),
      ),
  });
}

/** Column 13: the returns Jay announced, not yet received on screen F. */
export function useRetoursAttendus() {
  return useQuery({
    queryKey: CLE_RETOURS_ATTENDUS,
    queryFn: async () =>
      lirePages((de, a) => supabase.from('retour_attendu').select('commande, date, par').order('date').order('commande').range(de, a)),
  });
}

/* ---------- batches (steps 94, 97): the lines that were bagged ---------- */

interface LigneStockSelect {
  id: string;
  ref_fournisseur: string;
  ref_cbdoo: string | null;
  batch: string | null;
  etiquettes_imprimees: string | null;
}

export interface BatchAffiche {
  ligneId: string;
  batch: string;
  refAffiche: string;
  nbSachets: number;
  range: boolean;
}

/** Every labelled batch with at least one bag, "rangé" once a bag of it was scanned local. */
export function useBatchsStock() {
  const sachets = useSachets();
  const lignes = useQuery({
    queryKey: CLE_LIGNES,
    queryFn: async () =>
      lirePages((de, a) =>
        supabase
          .from('ligne_lisible')
          .select('id, ref_fournisseur, ref_cbdoo, batch, etiquettes_imprimees')
          .not('batch', 'is', null)
          .order('id')
          .range(de, a)
          .returns<LigneStockSelect[]>(),
      ),
  });
  return useMemo(() => {
    const tous = sachets.data ?? [];
    return (lignes.data ?? [])
      .filter((l) => l.etiquettes_imprimees && tous.some((s) => s.ligne_id === l.id))
      .map((l): BatchAffiche => {
        const sa = tous.filter((s) => s.ligne_id === l.id);
        return {
          ligneId: l.id,
          batch: l.batch ?? '',
          refAffiche: l.ref_cbdoo && l.ref_cbdoo !== 'Nom à proposer' ? l.ref_cbdoo : l.ref_fournisseur,
          nbSachets: sa.length,
          range: sa.some((s) => s.lieu === 'En stock local'),
        };
      });
  }, [lignes.data, sachets.data]);
}

/**
 * Supplier name per order id. Two plain reads rather than an embed: from `ligne_lisible`
 * PostgREST would join the base `commande` table, whose SELECT policy needs screen A, and
 * LUMECAV got an empty supplier name (wave 8 R8-1).
 */
async function fournisseursParCommande(cmdIds: readonly string[]): Promise<Map<string, string>> {
  if (!cmdIds.length) return new Map();
  const [{ data: commandes, error: eC }, { data: fournisseurs, error: eF }] = await Promise.all([
    supabase
      .from('commande_lisible')
      .select('id, fournisseur_id')
      .in('id', [...new Set(cmdIds)])
      .returns<{ id: string; fournisseur_id: string | null }[]>(),
    supabase.from('fournisseur').select('id, nom'),
  ]);
  if (eC) throw new Error(eC.message);
  if (eF) throw new Error(eF.message);
  const nomParId = new Map((fournisseurs ?? []).map((f) => [f.id, f.nom]));
  const resultat = new Map<string, string>();
  for (const c of commandes ?? []) {
    const nom = c.fournisseur_id ? nomParId.get(c.fournisseur_id) : undefined;
    if (nom) resultat.set(c.id, nom);
  }
  return resultat;
}

/** `ligne_lisible` columns `useLigneBatch` reads: a view column is always nullable to the
 * type generator, so the projection is typed here. */
interface LigneBatchSelect {
  id: string;
  cmd_id: string;
  ref_fournisseur: string;
  ref_cbdoo: string | null;
  batch: string | null;
  categorie: string | null;
  grammage_sachet: number | null;
  pret_a_produire: string | null;
  repartition: unknown;
}

export function useLigneBatch(ligneId: string | null) {
  return useQuery({
    queryKey: [...CLE_LIGNES, 'batch', ligneId],
    enabled: Boolean(ligneId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ligne_lisible')
        .select('id, cmd_id, ref_fournisseur, ref_cbdoo, batch, categorie, grammage_sachet, pret_a_produire, repartition')
        .eq('id', ligneId as string)
        .returns<LigneBatchSelect[]>()
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const fournisseurs = await fournisseursParCommande([data.cmd_id]);
      // `ligne` carries no FK to `reference`, the two are joined on the CBDOO reference.
      const { data: reference } = data.ref_cbdoo
        ? await supabase.from('reference').select('emplacement').eq('ref_cbdoo', data.ref_cbdoo).maybeSingle()
        : { data: null };
      return {
        id: data.id,
        emplacement: reference?.emplacement ?? null,
        cmdId: data.cmd_id,
        refFournisseur: data.ref_fournisseur,
        refCbdoo: data.ref_cbdoo,
        batch: data.batch,
        categorie: data.categorie as Categorie | null,
        grammageSachet: data.grammage_sachet,
        pretAProduire: data.pret_a_produire,
        repartition: data.repartition as { local?: number; box?: number; par?: string; quand?: string } | null,
        fournisseurNom: fournisseurs.get(data.cmd_id) ?? '',
      };
    },
  });
}

export function useSachetsBatch(ligneId: string | null) {
  return useQuery({
    queryKey: [...CLE_SACHETS, 'batch', ligneId],
    enabled: Boolean(ligneId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sachet')
        .select('id, n, total, poids_g, lieu, emplacement')
        .eq('ligne_id', ligneId as string)
        .order('n', { ascending: true });
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}

/** The proposed local/box split for a not-yet-overridden batch: step 94. */
export function repartitionProposeePourBatch(categorie: Categorie | null, grammageSachet: number | null, nombreSachets: number) {
  return repartitionProposee(categorie ?? 'Cher', grammageSachet ?? GRAMMAGE[categorie ?? 'Cher'], nombreSachets);
}

/** A printed box plan (step 111): what `l_plan_box` recorded, see src/domain/planBox.ts. */
export interface PlanBoxRow {
  id: string;
  date: string | null;
  par: string | null;
  depots: unknown;
  retraits: unknown;
  created_at: string;
}

const COLONNES_PLAN_BOX = 'id, date, par, depots, retraits, created_at';

/** The last printed box plan: the "Dernier plan imprimé le" line and "Réimprimer le dernier plan". */
export function useDernierPlanBox() {
  return useQuery({
    queryKey: CLE_PLANS_BOX,
    queryFn: async (): Promise<PlanBoxRow | null> => {
      const { data, error } = await supabase
        .from('plan_box')
        .select(COLONNES_PLAN_BOX)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(1);
      if (error) throw new Error(error.message);
      return data?.[0] ?? null;
    },
  });
}

/** One plan, read back right after `l_plan_box` returned its id. */
export async function lirePlanBox(id: string): Promise<PlanBoxRow> {
  const { data, error } = await supabase.from('plan_box').select(COLONNES_PLAN_BOX).eq('id', id).single();
  if (error) throw new Error(error.message);
  return data;
}

/**
 * The bags a plan stamped, by their plan_id (paged: a first plan after the labels can list
 * hundreds, and their ids never go into a URL).
 */
export async function lireSachetsPlan(planId: string): Promise<SachetRow[]> {
  return lirePages((de, a) => supabase.from('sachet').select(COLONNES_SACHET).eq('plan_id', planId).order('id').range(de, a));
}

/* ---------- P. Box produit ---------- */

interface BoxCompositionRow {
  id: string;
  date: string;
  par: string | null;
  lignes: { ref_cbdoo: string; grammes: number }[];
}

export interface BoxProduitAffiche {
  id: string;
  nom: string;
  idWoo: string | null;
  composition: BoxCompositionRow | null;
  historique: readonly BoxCompositionRow[];
}

function useBoxProduitsBruts() {
  return useQuery({
    queryKey: CLE_BOX_PRODUITS,
    queryFn: async () => {
      const { data, error } = await supabase.from('box_produit').select('id, nom, id_woo, box_composition ( id, date, par, lignes )');
      if (error) throw new Error(error.message);
      return (data ?? []).map((b) => ({
        id: b.id,
        nom: b.nom ?? '',
        id_woo: b.id_woo,
        compositions: ((b.box_composition ?? []) as { id: string; date: string; par: string | null; lignes: unknown }[]).map(
          (c): BoxCompositionRow => ({ id: c.id, date: c.date, par: c.par, lignes: (c.lignes ?? []) as BoxCompositionRow['lignes'] }),
        ),
      }));
    },
  });
}

/** The composition of `box` active on `date`, the same rule `app.derniere_composition` uses. */
export function compositionDuJour(historique: readonly BoxCompositionRow[], date: string): BoxCompositionRow | null {
  const datees: CompositionDatee[] = historique.map((c) => ({ date: c.date, lignes: c.lignes }));
  const active = compositionActive(datees, date);
  return active ? (historique.find((c) => c.date === active.date && c.lignes === active.lignes) ?? null) : null;
}

export function useBoxProduits() {
  const boxes = useBoxProduitsBruts();
  const aujourdhui = useAujourdhui();

  const data = useMemo<BoxProduitAffiche[]>(() => {
    if (!aujourdhui.data) return [];
    return (boxes.data ?? []).map((b) => ({
      id: b.id,
      nom: b.nom,
      idWoo: b.id_woo,
      composition: compositionDuJour(b.compositions, aujourdhui.data),
      historique: b.compositions,
    }));
  }, [boxes.data, aujourdhui.data]);

  return { data, isPending: boxes.isPending || aujourdhui.isPending };
}

/* ---------- mutations ---------- */

function useInvalidateStock() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: ['stock'] });
    // A stock write records an action_log row and can open or close a tache, so the
    // Retour button and the task counts go stale with it.
    invaliderParcours(client);
  };
}

/* M. Scan */

interface ScanResultat {
  refus: boolean;
  message: string;
  avertissement?: string | null;
  emplacement?: string | null;
  question?: boolean;
  ref?: string;
  force?: boolean;
  groupe?: number;
}

/** What a Oui or a Non wrote, read back from the database for the result block. */
export interface FinEcrite {
  fin: FinDeSachetRow | null;
  lignes: MouvementRow[];
}

async function lireFinEcrite(sachetId: string): Promise<FinEcrite> {
  const { data: fins, error } = await supabase
    .from('fin_de_sachet')
    .select(COLONNES_FIN)
    .eq('sachet_id', sachetId)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  const fin = fins?.[0] ?? null;
  const ns = fin?.mouvements ?? [];
  if (!ns.length) return { fin, lignes: [] };
  const { data: lignes, error: eM } = await supabase.from('mouvement').select(COLONNES_MOUVEMENT).in('n', ns).order('n');
  if (eM) throw new Error(eM.message);
  return { fin, lignes: lignes ?? [] };
}

export function useScanLocal() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: (sachetId: string) => appeler<ScanResultat>('m_scan_local', { p_sachet_id: sachetId }),
    onSuccess: invalider,
  });
}

export function useScanVide() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: (sachetId: string) => appeler<ScanResultat>('m_scan_vide', { p_sachet_id: sachetId }),
    onSuccess: invalider,
  });
}

export function useRepondreOui() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: async ({ sachetId, small, trim }: { sachetId: string; small: number; trim: number }) => {
      await appeler('m_repondre_oui', { p_sachet_id: sachetId, p_small: small, p_trim: trim });
      return lireFinEcrite(sachetId);
    },
    onSuccess: invalider,
  });
}

export function useRepondreNon() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: (sachetId: string) => appeler('m_repondre_non', { p_sachet_id: sachetId }),
    onSuccess: invalider,
  });
}

/** "Corriger la réponse Oui / Non": the last answer is taken back (a Oui by inverse rows),
 * the bag stays Vide and the question is asked again. Resolves in m_scan_vide's shape. */
export function useCorrigerDernierOui() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: (sachetId: string) => appeler<ScanResultat>('m_corriger_dernier_oui', { p_sachet_id: sachetId }),
    onSuccess: invalider,
  });
}

/** "Annuler le dernier scan": puts the last bag scanned empty back to local. */
export function useAnnulerDernierScan() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: (sachetId: string) => appeler('m_annuler_dernier', { p_sachet_id: sachetId }),
    onSuccess: invalider,
  });
}

/**
 * The bags brought back from the box, newest first (migration 0745, m_retours_box), one
 * variety or all (''), paged like the ledger: `plus` says whether older rows exist.
 */
export function useRetoursBox(ref = '', limite = LIGNES_PAR_PAGE) {
  return useQuery({
    queryKey: [...CLE_RETOURS_BOX, ref, limite],
    queryFn: async (): Promise<{ lignes: RetourBox[]; plus: boolean }> => {
      const rangees = await lirePages((de, a) => {
        let requete = supabase.rpc('m_retours_box');
        if (ref) requete = requete.eq('ref_cbdoo', ref);
        return requete.order('id', { ascending: false }).range(de, a);
      }, limite + 1);
      const lignes = rangees.slice(0, limite).map((r) => ({
        id: r.id,
        le: r.le,
        heure: r.heure,
        qui: r.qui,
        sachetId: r.sachet_id,
        ref: r.ref_cbdoo,
        batch: r.batch,
        emplacementBox: r.emplacement_box,
        lieu: r.lieu,
        annuleLe: r.annule_le,
        annuleQui: r.annule_qui,
      }));
      return { lignes, plus: rangees.length > limite };
    },
  });
}

/** "Annuler" on a row of that history, behind the code the server checks (0745). */
export function useAnnulerRetour() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ sachetId, code }: { sachetId: string; code: string }) =>
      appeler('m_annuler_retour', { p_sachet_id: sachetId, p_code: code }),
    onSuccess: invalider,
  });
}

/* N. Mouvements: Inventaire (column 18), CRM SAV (9 to 12), retour annoncé (13) */

export function useAjouterInventaire() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ ref, forme, grammes, commentaire }: { ref: string; forme: string; grammes: number; commentaire: string }) =>
      appeler<number>('n_ajouter_mouvement', { p_ref: ref, p_forme: forme, p_grammes: grammes, p_commentaire: commentaire }),
    onSuccess: invalider,
  });
}

export function useSav() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ type, ref, grammes, reference, forme }: { type: string; ref: string; grammes: number; reference: string | null; forme: string }) =>
      appeler<number>('n_sav', { p_type: type, p_ref: ref, p_grammes: grammes, p_reference: reference, p_forme: forme }),
    onSuccess: invalider,
  });
}

export function useAnnoncerRetour() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: (commande: string) => appeler('n_annoncer_retour', { p_commande: commande }),
    onSuccess: invalider,
  });
}

/* F. Retour client (column 13) */

export interface LigneRetour {
  ref_cbdoo: string;
  grammes: number;
  revendable: boolean;
  /** Optional (0727): the variety's small bud option comes back as small bud. */
  forme: string;
}

export function useRetourClient() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ commande, lignes }: { commande: string; lignes: LigneRetour[] }) =>
      appeler('f_retour_client', { p_commande: commande, p_lignes: lignes }),
    onSuccess: invalider,
  });
}

/* L. Stock */

export interface ResultatExport {
  ecrites: number;
  en_attente: number;
  deja: number;
}

/** Columns 4, 5, 8 (LU-13): what the n8n export will call. Simulation buttons only. */
export function useVenteExport() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({
      commande,
      lignes,
    }: {
      commande: string;
      lignes: { id_woo: string; variation_g: number | null; quantite: number; option: 'small bud' | null }[];
    }) => appeler<ResultatExport>('vente_export', { p_commande: commande, p_lignes: lignes }),
    onSuccess: invalider,
  });
}

/** Field 74 pasted on the variety page. Resolves to the number of waiting lines written. */
export function useIdWoo() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ ref, idWoo }: { ref: string; idWoo: string }) => appeler<number>('l_id_woo', { p_ref: ref, p_id_woo: idWoo }),
    onSuccess: invalider,
  });
}

/** Renames a variety everywhere (0746). Every screen names varieties, so every query refreshes. */
export function useRenommerVariete() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ ref, nouveau }: { ref: string; nouveau: string }) => appeler('l_renommer_variete', { p_ref: ref, p_nouveau: nouveau }),
    onSuccess: () => void client.invalidateQueries(),
  });
}

/** Changes one batch of a variety on its bags and order lines (0746); returns the bag count. */
export function useChangerBatch() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ ref, ancien, nouveau }: { ref: string; ancien: string; nouveau: string }) =>
      appeler<number>('l_changer_batch', { p_ref: ref, p_ancien: ancien, p_nouveau: nouveau }),
    onSuccess: () => void client.invalidateQueries(),
  });
}

export function useTauxRecommande() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ ref, taux }: { ref: string; taux: number | null }) => appeler('l_taux_recommande', { p_ref: ref, p_taux: taux }),
    onSuccess: invalider,
  });
}

/** Column 22: an opened bag weighed and labelled, En stock local plus an Inventaire row. */
export function useSacEntame() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ ref, poids, sachetId }: { ref: string; poids: number; sachetId: string }) =>
      appeler('l_sac_entame', { p_ref: ref, p_poids: poids, p_sachet_id: sachetId }),
    onSuccess: invalider,
  });
}

export function useRepartition() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ ligneId, local }: { ligneId: string; local: number }) => appeler('l_repartition', { p_ligne_id: ligneId, p_local: local }),
    onSuccess: invalider,
  });
}

export function useEmplacement() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ ref, emplacement }: { ref: string; emplacement: string }) =>
      appeler('l_emplacement', { p_ref: ref, p_emplacement: emplacement }),
    onSuccess: invalider,
  });
}

export function useOptionSmallBudCreee() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: (ref: string) => appeler('l_option_small_bud_creee', { p_ref: ref }),
    onSuccess: invalider,
  });
}

export function useCouperVariete() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: (ref: string) => appeler('l_couper_variete', { p_ref: ref }),
    onSuccess: invalider,
  });
}

export function useRemettreEnLigne() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: (ref: string) => appeler('l_remettre_en_ligne', { p_ref: ref }),
    onSuccess: invalider,
  });
}

export function usePlanBox() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => appeler<string>('l_plan_box', {}),
    // Awaited, unlike the other stock writes: mutateAsync resolves once the "à déposer" list
    // and the last plan are fresh, so the button never comes back live on a stale list (a
    // second click would record a second, retraits-only plan, and the reprint would follow it).
    onSuccess: async () => {
      invaliderParcours(client);
      await client.invalidateQueries({ queryKey: ['stock'] });
    },
  });
}

/* P. Box produit */

/** The ID produit WooCommerce of a Box produit, changed on "Modifier" (0728). */
export function useBoxIdWoo() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ boxId, idWoo }: { boxId: string; idWoo: string }) => appeler('p_box_id_woo', { p_box_id: boxId, p_id_woo: idWoo }),
    onSuccess: invalider,
  });
}

export function useCreerBox() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ idWoo, nom }: { idWoo: string; nom: string }) => appeler<string>('p_creer_box', { p_id_woo: idWoo, p_nom: nom }),
    onSuccess: invalider,
  });
}

export function useComposition() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ boxId, lignes }: { boxId: string; lignes: { ref_cbdoo: string; grammes: number }[] }) =>
      appeler('p_composition', { p_box_id: boxId, p_lignes: lignes }),
    onSuccess: invalider,
  });
}
