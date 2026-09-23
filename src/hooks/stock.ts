import { useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { invaliderParcours } from './transverse';
import type { Categorie } from '@/domain/constants';
import { GRAMMAGE } from '@/domain/constants';
import {
  alertesFinVariete,
  ventesDepuisOui,
  aRamener as calculerARamener,
  compositionActive,
  fermetureGroupe,
  repartitionProposee,
  ruptureEstimee,
  stockParRef,
  vendable,
} from '@/domain/stock';
import type {
  CompositionDatee,
  DernierOui,
  MouvementStock,
  ResultatAlerteFinVariete,
  SachetVendable,
  VenteStock,
} from '@/domain/stock';
import { CLE_AUJOURDHUI, useAujourdhui } from './horloge';

/**
 * Data access for screens L, M, N, P (steps 94 to 116).
 *
 * Every derived number (local/box grams, vendable, rupture estimate, the two "fin de
 * variété" triggers, the local/box split proposal) is computed here, in the browser, by
 * the dependency free functions in `src/domain/stock.ts`, from plain rows read through
 * ordinary `supabase-js` queries. This mirrors PLAN.md section 0's architecture: one pure
 * implementation, usable from the browser, a future Edge Function and vitest alike. The
 * `app.*` SQL mirrors in `supabase/migrations/0501_rpc_stock.sql` exist only so the guarded
 * write RPCs can re-check their own guards server side; they are not exposed over
 * PostgREST (`supabase/config.toml` exposes `public` only) and this file never calls them
 * directly except through the `public.*` RPC wrappers below.
 *
 * `supabase.rpc()` is typed against `src/lib/types.generated.ts`, generated before this
 * slice's RPCs existed. Every RPC call goes through `appeler()`, which isolates the one
 * `as never` cast this needs to a single place, same pattern as `src/hooks/produits.ts`.
 */

async function appeler<T = null>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}

/* ---------- the simulated "today" ---------- */

/**
 * `app.aujourd_hui()`, read through the one public wrapper. Steps 94 to 116 all key off
 * this rather than the host's wall clock, so seeded sales stay 30-day-window coherent.
 *
 * It now lives in `src/hooks/horloge.ts`, because every other slice reads the same clock
 * (wave 4 finding 7). Re-exported so this slice's call sites keep working.
 */
export { CLE_AUJOURDHUI, useAujourdhui };

/** Dev only: "Jour suivant", port of the mockup's nextDay(), scoped to steps 107/108/110. */
export function useJourSuivant() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => appeler<string>('jour_suivant', {}),
    onSuccess: () => {
      void client.invalidateQueries();
    },
  });
}

/* ---------- raw rows, fetched in bulk and combined client side ---------- */

export interface MouvementRow {
  ref_cbdoo: string;
  batch: string | null;
  sachet_id: string | null;
  type: string;
  lieu: string | null;
  grammes: number;
  special: boolean;
  date: string;
  qui: string | null;
  commentaire: string | null;
  col: string | null;
}

interface SachetRow {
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
  vide_le: string | null;
  ferme_oui: string | null;
  special: string | null;
  /** Set once the last bag's remainder was weighed (step 115): mockup `x.restePese`. */
  reste_pese: unknown;
}

interface VenteRow {
  id: string;
  date: string;
  num_site: string | null;
  ref_cbdoo: string;
  grammes: number;
  etat: string | null;
  box_produit_id: string | null;
  option_vente: string | null;
}

interface ReferenceRow {
  ref_cbdoo: string;
  emplacement: string | null;
  derniers_sachets_le: string | null;
  rupture_le: string | null;
  coupee_le: string | null;
  remise_en_ligne_le: string | null;
  option_small_bud: string | null;
  promo: boolean;
  relance_ramener_le: string | null;
  a_recommander_le: string | null;
  dernier_oui_le: string | null;
  dernier_oui_seq: number;
}

interface LigneStockRow {
  id: string;
  cmd_id: string;
  ref_fournisseur: string;
  ref_cbdoo: string | null;
  batch: string | null;
  categorie: string | null;
  prix_achat_g: number | null;
  grammage_sachet: number | null;
  repartition: { local?: number; box?: number; par?: string; quand?: string } | null;
  etiquettes_imprimees: string | null;
  date_creation_ligne: string | null;
  created_at: string;
  fournisseur_nom: string | null;
}

export const CLE_MOUVEMENTS = ['stock', 'mouvements'] as const;
export const CLE_SACHETS = ['stock', 'sachets'] as const;
export const CLE_VENTES = ['stock', 'ventes'] as const;
export const CLE_REFERENCES = ['stock', 'references'] as const;
export const CLE_LIGNES = ['stock', 'lignes'] as const;
export const CLE_FIN_DE_SACHET = ['stock', 'fins'] as const;
export const CLE_BOX_PRODUITS = ['stock', 'box-produits'] as const;
export const CLE_PLANS_BOX = ['stock', 'plans-box'] as const;

function useMouvements() {
  return useQuery({
    queryKey: CLE_MOUVEMENTS,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('mouvement')
        .select('ref_cbdoo, batch, sachet_id, type, lieu, grammes, special, date, qui, commentaire, col')
        .order('date', { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []) as MouvementRow[];
    },
  });
}

function useSachets() {
  return useQuery({
    queryKey: CLE_SACHETS,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sachet')
        .select('id, ligne_id, batch, n, total, poids_g, ref_cbdoo, qr, lieu, emplacement, plan_id, vide_le, ferme_oui, special, reste_pese');
      if (error) throw new Error(error.message);
      return (data ?? []) as SachetRow[];
    },
  });
}

function useVentes() {
  return useQuery({
    queryKey: CLE_VENTES,
    queryFn: async () => {
      // `option_vente` is a column this slice's own migration adds (0501_rpc_stock.sql):
      // src/lib/types.generated.ts predates it and this slice does not own that file, so
      // the row is cast through unknown rather than waiting on a regeneration.
      const { data, error } = await supabase
        .from('vente')
        .select('id, date, num_site, ref_cbdoo, grammes, etat, box_produit_id, option_vente')
        .order('date', { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []) as unknown as VenteRow[];
    },
  });
}

function useReferences() {
  return useQuery({
    queryKey: CLE_REFERENCES,
    queryFn: async () => {
      const { data, error } = await supabase.from('reference').select('*');
      if (error) throw new Error(error.message);
      return (data ?? []) as ReferenceRow[];
    },
  });
}

/**
 * The projected row `useLignesStock` reads, before the fournisseur name is merged in.
 *
 * Typed explicitly because the read goes through `ligne_lisible` (migration 0704), and a
 * view column is always nullable to the type generator: Postgres cannot prove NOT NULL
 * through a view. The view selects straight from `ligne`, so a column that is NOT NULL in
 * the table is NOT NULL here; only `prix_achat_g`, which the view redacts outside screen
 * A, can genuinely arrive null, and it is nullable in the table too.
 */
interface LigneStockSelect extends Omit<LigneStockRow, 'fournisseur_nom' | 'repartition'> {
  repartition: unknown;
}

/**
 * Supplier name per order id, for the lines read from `ligne_lisible`.
 *
 * Two plain reads merged here, the way `src/hooks/reception.ts` does it, rather than a
 * `commande:cmd_id ( fournisseur:fournisseur_id ( nom ) )` embed: PostgREST resolves an
 * embed through the FK, so from `ligne_lisible` it joins the base `commande` table, whose
 * SELECT policy needs screen A, and LUMECAV got an empty supplier name (wave 8 R8-1).
 * `commande_lisible` has no row filter and `fournisseur` is readable with screen C, which
 * LUMECAV, Karol and Lukasz all have.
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

function useLignesStock() {
  return useQuery({
    queryKey: CLE_LIGNES,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ligne_lisible')
        .select(
          'id, cmd_id, ref_fournisseur, ref_cbdoo, batch, categorie, prix_achat_g, grammage_sachet, repartition, etiquettes_imprimees, date_creation_ligne, created_at',
        )
        .not('batch', 'is', null)
        .returns<LigneStockSelect[]>();
      if (error) throw new Error(error.message);
      const lignes = data ?? [];
      const fournisseurs = await fournisseursParCommande(lignes.map((l) => l.cmd_id));
      return lignes.map(
        (l) =>
          ({
            id: l.id,
            cmd_id: l.cmd_id,
            ref_fournisseur: l.ref_fournisseur,
            ref_cbdoo: l.ref_cbdoo,
            batch: l.batch,
            categorie: l.categorie,
            prix_achat_g: l.prix_achat_g,
            grammage_sachet: l.grammage_sachet,
            repartition: l.repartition as LigneStockRow['repartition'],
            etiquettes_imprimees: l.etiquettes_imprimees,
            date_creation_ligne: l.date_creation_ligne,
            created_at: l.created_at,
            fournisseur_nom: fournisseurs.get(l.cmd_id) ?? null,
          }) satisfies LigneStockRow,
      );
    },
  });
}

/**
 * The reference's last lot: mockup `dernierBatchRef(ref)`, lines carrying a batch sorted by
 * `etiquettesImprimees || dateCreationLigne` descending. `app.verifier_fin_variete` picks
 * the same line with the same ordering (0706), `created_at` breaking ties on both sides,
 * so the 10 % threshold computed here and the one the server fires on agree (NEW-8).
 */
function dernierLigneRef(lignes: readonly LigneStockRow[], ref: string): LigneStockRow | null {
  const cle = (l: LigneStockRow) => l.etiquettes_imprimees ?? l.date_creation_ligne ?? '';
  const triees = lignes
    .filter((l) => l.ref_cbdoo === ref && l.batch)
    .sort((a, b) => {
      if (cle(a) !== cle(b)) return cle(a) < cle(b) ? 1 : -1;
      return a.created_at < b.created_at ? 1 : -1;
    });
  return triees[0] ?? null;
}

export interface BatchAffiche {
  ligneId: string;
  batch: string;
  refAffiche: string;
  nbSachets: number;
  range: boolean;
}

/** The batches list at the bottom of screen L's Stock tab: every labelled batch with at
 * least one bag, "rangé" once a bag of it has been scanned local. Port of the mockup's
 * `batchs` list in `renderL`. */
export function useBatchsStock() {
  const lignes = useLignesStock();
  const sachets = useSachets();
  return useMemo(() => {
    const batchs = (lignes.data ?? []).filter((l) => l.etiquettes_imprimees && (sachets.data ?? []).some((s) => s.ligne_id === l.id));
    return batchs.map((l): BatchAffiche => {
      const sa = (sachets.data ?? []).filter((s) => s.ligne_id === l.id);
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

function useFinsDeSachet() {
  return useQuery({
    queryKey: CLE_FIN_DE_SACHET,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fin_de_sachet')
        .select('id, ref_cbdoo, batch, sachet_id, date, qui, reponse, small_g, trim_g, attendu_g, ecart_g, sachets')
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return data ?? [];
    },
  });
}

interface BoxCompositionRow {
  id: string;
  date: string;
  par: string | null;
  lignes: { ref_cbdoo: string; grammes: number }[];
}

interface BoxProduitRow {
  id: string;
  nom: string | null;
  id_woo: string | null;
  compositions: BoxCompositionRow[];
}

function useBoxProduitsBruts() {
  return useQuery({
    queryKey: CLE_BOX_PRODUITS,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('box_produit')
        .select('id, nom, id_woo, box_composition ( id, date, par, lignes )');
      if (error) throw new Error(error.message);
      return (data ?? []).map((b) => ({
        id: b.id,
        nom: b.nom,
        id_woo: b.id_woo,
        compositions: ((b.box_composition ?? []) as { id: string; date: string; par: string | null; lignes: unknown }[]).map(
          (c) => ({ id: c.id, date: c.date, par: c.par, lignes: (c.lignes ?? []) as { ref_cbdoo: string; grammes: number }[] }),
        ),
      })) as BoxProduitRow[];
    },
  });
}

/* ---------- L. Stock: the aggregate table, one row per Réf. CBDOO ---------- */

export interface LigneStockAffichee {
  ref: string;
  totalG: number;
  localG: number;
  boxG: number;
  theoriqueG: number;
  vendableG: number;
  nbLocal: number;
  nbBox: number;
  nbVides: number;
  emplacement: string | null;
  dernierBatch: string | null;
  categorie: Categorie | null;
  smallBudG: number | null;
  vitesse: number | null;
  jours: number | null;
  dateRupture: string | null;
  risque: boolean;
  enRupture: boolean;
  ruptureLe: string | null;
  coupeeLe: string | null;
  aRamener: boolean;
  aRecommander: boolean;
  promo: boolean;
  /** Step 113. `declenchee` is false once `reference.derniers_sachets_le` is set. */
  finVariete: ResultatAlerteFinVariete;
  /** The "Dernier achat" column of "À recommander": supplier, their ref, price and batch. */
  dernierAchat: { fournisseur: string; refFournisseur: string; prixG: number | null; batch: string } | null;
  /** `reference.option_small_bud`: null, `demandée` or `créée`. */
  optionSmallBud: string | null;
}

/** Karol's own running total (step 101): bagged at reception minus site/box sales, samples,
 * losses and replacements, plus customer returns. Independently maintained from "stock
 * physique"; conflict C6, nothing here reconciles the two. */
function stockTheorique(mouvements: readonly MouvementRow[], ref: string): number {
  let total = 0;
  for (const m of mouvements) {
    if (m.ref_cbdoo !== ref || m.special) continue;
    if (m.type === 'entrée box') total += m.grammes;
    else if (m.type === 'sortie échantillon' || m.type === 'perte' || m.type === 'remplacement') total -= m.grammes;
    else if (m.type === 'retour client') total += m.grammes;
  }
  return total;
}

export function useStockRefs() {
  const aujourdhui = useAujourdhui();
  const mouvements = useMouvements();
  const sachets = useSachets();
  const ventes = useVentes();
  const references = useReferences();
  const lignes = useLignesStock();

  const isPending =
    aujourdhui.isPending || mouvements.isPending || sachets.isPending || ventes.isPending || references.isPending || lignes.isPending;

  const data = useMemo<LigneStockAffichee[]>(() => {
    if (isPending || !aujourdhui.data) return [];
    const today = aujourdhui.data;
    const stocks = stockParRef((mouvements.data ?? []) as MouvementStock[]);
    const refs = new Set<string>();
    for (const r of Object.keys(stocks)) refs.add(r);
    for (const s of sachets.data ?? []) if (s.ref_cbdoo && !s.special) refs.add(s.ref_cbdoo);

    return [...refs].map((ref) => {
      const stock = stocks[ref] ?? { local: 0, box: 0, total: 0 };
      const refSachets = (sachets.data ?? []).filter((s) => s.ref_cbdoo === ref && !s.special);
      const refVentes = (ventes.data ?? []).filter((v) => v.ref_cbdoo === ref) as VenteStock[];
      const reference = (references.data ?? []).find((r) => r.ref_cbdoo === ref) ?? null;
      const dernierOui: DernierOui | null = reference?.dernier_oui_le
        ? { date: reference.dernier_oui_le, seq: reference.dernier_oui_seq }
        : null;
      const vendableG = vendable(
        refSachets.map((s): SachetVendable => ({ poids_g: s.poids_g, ferme_oui: s.ferme_oui, special: s.special })),
        refVentes,
        dernierOui,
      );
      const rupture = ruptureEstimee(stock.total, refVentes, today);
      const dernierLigne = dernierLigneRef(lignes.data ?? [], ref);
      const categorie = (dernierLigne?.categorie as Categorie | null) ?? null;
      const smallBud = (sachets.data ?? []).find((s) => s.ref_cbdoo === ref && s.special === 'smallbud') ?? null;

      // Step 113. The last lot's bagged weight is the printed weight of its own bags, which
      // is what `alertesFinVariete` compares the sellable grams against. No batched line
      // means no lot, 0 g, as in the SQL twin, where a null batch matches nothing.
      const poidsLotG = dernierLigne
        ? refSachets.filter((s) => s.batch === dernierLigne.batch).reduce((total, s) => total + s.poids_g, 0)
        : 0;

      return {
        ref,
        totalG: stock.total,
        localG: stock.local,
        boxG: stock.box,
        theoriqueG: stockTheorique(mouvements.data ?? [], ref),
        vendableG,
        nbLocal: refSachets.filter((s) => s.lieu === 'En stock local').length,
        nbBox: refSachets.filter((s) => s.lieu === 'Au box').length,
        nbVides: refSachets.filter((s) => s.lieu === 'Vide').length,
        emplacement: reference?.emplacement ?? null,
        dernierBatch: dernierLigne?.batch ?? null,
        categorie,
        smallBudG: smallBud?.poids_g ?? null,
        vitesse: rupture.vitesse,
        jours: rupture.jours,
        dateRupture: rupture.date,
        risque: rupture.risque,
        enRupture: Boolean(reference?.rupture_le) && !reference?.coupee_le,
        ruptureLe: reference?.rupture_le ?? null,
        coupeeLe: reference?.coupee_le ?? null,
        aRamener: calculerARamener(rupture.risque, stock.local, stock.box, categorie ?? 'Cher'),
        aRecommander: rupture.risque && stock.box <= 0,
        promo: Boolean(reference?.promo),
        dernierAchat: dernierLigne
          ? {
              fournisseur: dernierLigne.fournisseur_nom ?? '',
              refFournisseur: dernierLigne.ref_fournisseur,
              prixG: dernierLigne.prix_achat_g,
              batch: dernierLigne.batch ?? '',
            }
          : null,
        optionSmallBud: reference?.option_small_bud ?? null,
        finVariete: alertesFinVariete(
          vendableG,
          poidsLotG,
          refSachets.filter((s) => s.lieu !== 'Vide').length,
          Boolean(reference?.derniers_sachets_le),
        ),
      };
    });
  }, [isPending, aujourdhui.data, mouvements.data, sachets.data, ventes.data, references.data, lignes.data]);

  return { data, isPending };
}

/* ---------- L. one reference / one batch ---------- */

export function useSachetsRef(ref: string | null) {
  const sachets = useSachets();
  return useMemo(() => (sachets.data ?? []).filter((s) => s.ref_cbdoo === ref), [sachets.data, ref]);
}

export function useMouvementsRef(ref: string | null) {
  const mouvements = useMouvements();
  return useMemo(() => (mouvements.data ?? []).filter((m) => m.ref_cbdoo === ref), [mouvements.data, ref]);
}

/** `ligne_lisible` columns `useLigneBatch` reads, typed for the same reason as `LigneStockSelect`. */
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
        .select(
          'id, cmd_id, ref_fournisseur, ref_cbdoo, batch, categorie, grammage_sachet, pret_a_produire, repartition',
        )
        .eq('id', ligneId as string)
        .returns<LigneBatchSelect[]>()
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      // A separate read, not an embed: see `fournisseursParCommande` (R8-1).
      const fournisseurs = await fournisseursParCommande([data.cmd_id]);
      // The batch fiche prints the reference's emplacement (mockup 2336, wave 6 W6-10).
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

/** The proposed local/box split for a not-yet-overridden batch: PLAN.md step 94. */
export function repartitionProposeePourBatch(categorie: Categorie | null, grammageSachet: number | null, nombreSachets: number) {
  return repartitionProposee(categorie ?? 'Cher', grammageSachet ?? GRAMMAGE[categorie ?? 'Cher'], nombreSachets);
}

/* ---------- L / M. À ramener, à recommander, fin de variété ---------- */

export function useListes() {
  const refs = useStockRefs();
  const aRamener = useMemo(() => refs.data.filter((r) => r.aRamener), [refs.data]);
  const aRecommander = useMemo(() => refs.data.filter((r) => r.aRecommander), [refs.data]);
  return { aRamener, aRecommander, isPending: refs.isPending };
}

/**
 * `bandeauDerniers()`, mockup line 2277, shown on L and M: every reference in the
 * "derniers sachets" state with its count of non-empty bags (`nonVides(ref)`).
 *
 * The mockup keeps `S.derniersSachets` apart from `S.alertes10`, and only the 2-bag trigger
 * fills it. `app.verifier_fin_variete` records both triggers in one column,
 * `reference.derniers_sachets_le`, so the 2-bag condition is applied again here: the flag
 * is set and at most two bags are left. That is the state a mockup entry describes, since
 * it is only ever created at two bags or fewer and the count only falls until a new lot,
 * scanned local, clears the flag (`m_scan_local`).
 */
export function useDerniersSachets() {
  const references = useReferences();
  const sachets = useSachets();
  return useMemo(() => {
    const flagges = (references.data ?? [])
      .filter((r) => r.derniers_sachets_le)
      .sort((a, b) => ((a.derniers_sachets_le ?? '') < (b.derniers_sachets_le ?? '') ? -1 : 1));
    return flagges
      .map((r) => ({
        ref: r.ref_cbdoo,
        restants: (sachets.data ?? []).filter((s) => s.ref_cbdoo === r.ref_cbdoo && !s.special && s.lieu !== 'Vide').length,
      }))
      .filter((d) => d.restants <= 2);
  }, [references.data, sachets.data]);
}

/** One row of L's "Fonds de sachet par variété" table (mockup line 2308, wave 4 L1). */
export interface FondDeSachet {
  ref: string;
  sachetSmall: string | null;
  smallG: number | null;
  vendusOption: number;
  stockOptionG: number;
  sachetTrim: string | null;
  trimG: number | null;
  /** null, `demandée` or `créée`. */
  option: string | null;
}

export function useFondsDeSachet() {
  const sachets = useSachets();
  const ventes = useVentes();
  const references = useReferences();

  return useMemo<FondDeSachet[]>(() => {
    const speciaux = (sachets.data ?? []).filter((s) => s.special);
    const refs = [...new Set(speciaux.map((s) => s.ref_cbdoo).filter((r): r is string => !!r))];
    return refs.map((ref) => {
      const sb = speciaux.find((s) => s.ref_cbdoo === ref && s.special === 'smallbud') ?? null;
      const tr = speciaux.find((s) => s.ref_cbdoo === ref && s.special === 'trim') ?? null;
      const refVentes = (ventes.data ?? []).filter((v) => v.ref_cbdoo === ref) as VenteStock[];
      const vendusOption = ventesDepuisOui(refVentes, null, 'smallbud');
      return {
        ref,
        sachetSmall: sb?.qr ?? null,
        smallG: sb?.poids_g ?? null,
        vendusOption,
        // `stockOption(ref,'smallbud')` at mockup helper line 94.
        stockOptionG: sb ? Math.max(0, sb.poids_g - vendusOption) : 0,
        sachetTrim: tr?.qr ?? null,
        trimG: tr?.poids_g ?? null,
        option: (references.data ?? []).find((r) => r.ref_cbdoo === ref)?.option_small_bud ?? null,
      };
    });
  }, [sachets.data, ventes.data, references.data]);
}

/** `aDeposer()`, mockup helper line 110: bags at the box that no printed plan covers yet. */
export function useADeposer() {
  const sachets = useSachets();
  return useMemo(
    () => (sachets.data ?? []).filter((s) => s.lieu === 'Au box' && !s.plan_id),
    [sachets.data],
  );
}

/** The last printed box plan, for the "Dernier plan imprimé le" line (wave 4 L3). */
export function useDernierPlanBox() {
  return useQuery({
    queryKey: CLE_PLANS_BOX,
    queryFn: async (): Promise<{ date: string | null } | null> => {
      const { data, error } = await supabase
        .from('plan_box')
        .select('date')
        .order('created_at', { ascending: false })
        .limit(1);
      if (error) throw new Error(error.message);
      return data?.[0] ?? null;
    },
  });
}

/* ---------- M. Scan ---------- */

/** One row of the scan candidate list, which is also what the result block reads back. */
export type SachetCandidat = SachetRow;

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

function useInvalidateStock() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: ['stock'] });
    // A stock write records an action_log row and can open or close a tache, so the
    // Retour button and the task counts go stale with it (wave 6 NEW-2). The Parcours
    // keys are harmless extra work: no step kind derives from `sachet` or `mouvement`.
    invaliderParcours(client);
  };
}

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
    mutationFn: ({ sachetId, small, trim }: { sachetId: string; small: number; trim: number }) =>
      appeler('m_repondre_oui', { p_sachet_id: sachetId, p_small: small, p_trim: trim }),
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

/** "Corriger la réponse Oui / Non", mockup A.mCorrigerFin: takes the last answer back and
 * asks the question again; the bag stays Vide (0708). Resolves to the question to ask, in
 * m_scan_vide's shape. */
export function useCorrigerDernierOui() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: (sachetId: string) => appeler<ScanResultat>('m_corriger_dernier_oui', { p_sachet_id: sachetId }),
    onSuccess: invalider,
  });
}

/** "Annuler le dernier scan", mockup A.mAnnulerDernier: puts the last bag scanned empty
 * back to local. The server refuses once anything else was scanned or the bag was closed
 * by a Oui (0706). */
export function useAnnulerDernierScan() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: (sachetId: string) => appeler('m_annuler_dernier', { p_sachet_id: sachetId }),
    onSuccess: invalider,
  });
}

/** Pure preview of `fermer_groupe`'s arithmetic, so the Scan screen can show the exit
 * movement and the écart before the person clicks Valider. Server side, `m_repondre_oui`
 * recomputes the same thing from the same rows: this is a preview, never the source of truth. */
export function previsualiserFermeture(
  sachetsGroupe: readonly { poidsG: number }[],
  ventesDepuisOuiG: number,
  small: number,
  trim: number,
) {
  return fermetureGroupe(sachetsGroupe, ventesDepuisOuiG, small, trim);
}


/* ---------- N. Mouvements ---------- */

export interface FiltresMouvements {
  ref?: string;
  type?: string;
  du?: string;
  au?: string;
}

export function useMouvementsFiltres(filtres: FiltresMouvements) {
  const mouvements = useMouvements();
  return useMemo(() => {
    let liste = mouvements.data ?? [];
    if (filtres.ref) liste = liste.filter((m) => m.ref_cbdoo === filtres.ref);
    if (filtres.type) liste = liste.filter((m) => m.type === filtres.type);
    if (filtres.du) liste = liste.filter((m) => m.date >= filtres.du!);
    if (filtres.au) liste = liste.filter((m) => m.date <= filtres.au!);
    return liste;
  }, [mouvements.data, filtres.ref, filtres.type, filtres.du, filtres.au]);
}

export function useAjouterMouvement() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ ref, type, grammes, commentaire }: { ref: string; type: string; grammes: number | null; commentaire: string }) =>
      appeler('n_ajouter_mouvement', { p_ref: ref, p_type: type, p_grammes: grammes, p_commentaire: commentaire }),
    onSuccess: invalider,
  });
}

export function useSav() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ ref, type, grammes, refClient }: { ref: string; type: string; grammes: number | null; refClient: string | null }) =>
      appeler('n_sav', { p_ref: ref, p_type: type, p_grammes: grammes, p_reference_client: refClient }),
    onSuccess: invalider,
  });
}

/* ---------- L. répartition, emplacement, small bud, plan du box, cycle de vie ---------- */

export function useRepartition() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({ ligneId, local }: { ligneId: string; local: number }) =>
      appeler('l_repartition', { p_ligne_id: ligneId, p_local: local }),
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
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: () => appeler<string>('l_plan_box', {}),
    onSuccess: invalider,
  });
}

export function useAplanir() {
  return useSachets();
}

/* ---------- Ventes (dev "Vente site" simulate button, step 100) ---------- */

export { useVentes };

export function useVenteWebhook() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: ({
      numSite,
      ref,
      grammes,
      option,
      boxProduitId,
    }: {
      numSite: string;
      ref: string | null;
      grammes: number | null;
      option?: 'smallbud' | null;
      boxProduitId?: string | null;
    }) =>
      appeler('vente_webhook', {
        p_num_site: numSite,
        p_ref_cbdoo: ref,
        p_grammes: grammes,
        p_id_woo: null,
        p_option_vente: option ?? null,
        p_box_produit_id: boxProduitId ?? null,
      }),
    onSuccess: invalider,
  });
}

/** "Annulée sur le site" (dev simulation, step 100), mockup A.lVenteAnnuler. */
export function useVenteAnnuler() {
  const invalider = useInvalidateStock();
  return useMutation({
    mutationFn: (venteId: string) => appeler('l_vente_annuler', { p_vente_id: venteId }),
    onSuccess: invalider,
  });
}

/* ---------- Small bud / trim, per reference ---------- */

export function useSachetsSpeciaux() {
  const sachets = useSachets();
  return useMemo(() => (sachets.data ?? []).filter((s) => s.special), [sachets.data]);
}

export function useFinsDeSachetListe() {
  return useFinsDeSachet();
}

/* ---------- P. Box produit ---------- */

export interface BoxProduitAffiche {
  id: string;
  nom: string;
  idWoo: string | null;
  composition: BoxCompositionRow | null;
  historique: readonly BoxCompositionRow[];
}

export function useBoxProduits() {
  const boxes = useBoxProduitsBruts();
  const aujourdhui = useAujourdhui();

  const data = useMemo<BoxProduitAffiche[]>(() => {
    if (!aujourdhui.data) return [];
    return (boxes.data ?? []).map((b) => {
      const compositions: CompositionDatee[] = b.compositions.map((c) => ({ date: c.date, lignes: c.lignes }));
      const active = compositionActive(compositions, aujourdhui.data);
      const composition = active ? b.compositions.find((c) => c.date === active.date && c.lignes === active.lignes) ?? null : null;
      return {
        id: b.id,
        nom: b.nom ?? '',
        idWoo: b.id_woo,
        composition,
        historique: b.compositions,
      };
    });
  }, [boxes.data, aujourdhui.data]);

  return { data, isPending: boxes.isPending || aujourdhui.isPending };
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
