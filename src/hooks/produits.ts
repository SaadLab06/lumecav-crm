import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { ai, MESSAGE_INTROUVABLE, MESSAGE_LIEN_INVALIDE, normaliserLien, wordpress } from '@/adapters';
import type { AiDriver, RapportIA, ResolutionWoo, WordPressDriver } from '@/adapters';
import type { StatutFiche } from '@/domain/constants';
import type { EtatPrix, Prix } from '@/domain/prix';
import { RAISON_INDISPONIBLE, RAISON_NON_CONFIGUREE } from '@/domain/verifIa';
import type { RapportVerif } from '@/domain/verifIa';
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
  /** 0736: false for an ID saved before wave 14 (computed from the link) or not found yet. */
  idWooVerifie: boolean;
  prix: Prix | null;
  prixEtat: EtatPrix;
  prixProposePar: string | null;
  prixValidePar: string | null;
  prixDate: string | null;
  verifIa: RapportVerif | null;
  controle2: RapportVerif | null;
  version: number;
  ligne: FicheProduitLigne;
}

const SELECT_FICHE = `
  ligne_id, statut, statut_depuis, thread, lien_wp, id_woo, id_woo_verifie, prix, prix_etat,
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
  id_woo_verifie: boolean | null;
  prix: Prix | null;
  prix_etat: string;
  prix_propose_par: string | null;
  prix_valide_par: string | null;
  prix_date: string | null;
  verif_ia: RapportVerif | null;
  controle2: RapportVerif | null;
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
    idWooVerifie: f.id_woo_verifie === true,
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
 * Steps 85 and 92, shared by the four hooks below. The driver never throws; a failure of the
 * driver itself is still caught and recorded, so a click never leaves the sheet without its
 * block. When verifier-fiche already stored the report (`ecrit`), nothing is posted; otherwise
 * the browser records what it has: on the real clock only "non vérifié" (0737), on the
 * simulated clock the demo driver's canned answer too. A verified post the server refuses (the
 * demo driver on the real clock: 0737 answers 42501) is recorded once more as "non vérifié",
 * so the sheet still gets its block. Exported for tests/ai-verif.test.ts, which passes the n8n
 * driver in `pilote`.
 */
export async function enregistrerVerif(etape: 85 | 92, ligneId: string, lien: string, pilote: AiDriver = ai): Promise<void> {
  let r: RapportIA;
  try {
    r = etape === 85 ? await pilote.verifierDescription({ ligneId, lien }) : await pilote.controleFinal({ ligneId, lien });
  } catch {
    r = { points: [], verifie: false, raison: RAISON_INDISPONIBLE };
  }
  if (r.ecrit) return;
  const rpc = etape === 85 ? 'k_verif_ia' : 'k_controle2';
  const nonVerifie = (raison: string) =>
    appeler(rpc, { p_ligne_id: ligneId, p_points: [], p_verifie: false, p_raison: raison, p_non_verifies: null });
  if (!r.verifie) {
    await nonVerifie(r.raison ?? RAISON_INDISPONIBLE);
    return;
  }
  try {
    await appeler(rpc, {
      p_ligne_id: ligneId,
      p_points: r.points,
      p_verifie: true,
      p_raison: null,
      p_non_verifies: r.nonVerifies?.length ? r.nonVerifies : null,
    });
  } catch {
    await nonVerifie(RAISON_NON_CONFIGUREE);
  }
}

/**
 * What a step that chains into a check answers: the step is saved; `avertissement` says the
 * check could not be recorded after it (the screen shows it, the step is not undone).
 */
export interface ResultatEtape {
  avertissement?: string;
}

async function puisVerif(etape: 85 | 92, ligneId: string, lien: string, pilote: AiDriver): Promise<ResultatEtape> {
  try {
    await enregistrerVerif(etape, ligneId, lien, pilote);
    return {};
  } catch (e) {
    const quoi = etape === 85 ? 'Fiche rédigée' : 'Terminé';
    return { avertissement: quoi + ', vérification non enregistrée : ' + (e instanceof Error ? e.message : 'erreur inconnue') };
  }
}

/**
 * The ID produit WooCommerce behind a link, for step 84's live preview. Debounced so typing
 * does not fire one lookup per key; cached a minute per link.
 */
export function useResolutionWoo(lien: string) {
  const [attendu, setAttendu] = useState(normaliserLien(lien));
  useEffect(() => {
    const t = setTimeout(() => setAttendu(normaliserLien(lien)), 400);
    return () => clearTimeout(t);
  }, [lien]);
  return useQuery({
    queryKey: ['woo-produit', attendu],
    enabled: attendu !== '',
    staleTime: 60_000,
    retry: false,
    queryFn: () => wordpress.resolveProductId(attendu),
  });
}

/**
 * The ID to store for a link: the one WooCommerce gave (`verifie`), or `null` ("à retrouver")
 * when it could not be asked. Throws the spec's refusal when no product sits behind the link,
 * and on a link the lookup does not understand. Never invents a number.
 */
async function idPourLien(lien: string, wp: WordPressDriver): Promise<{ id: string | null; verifie: boolean }> {
  const r: ResolutionWoo = await wp.resolveProductId(lien);
  if (r.etat === 'introuvable') throw new Error(MESSAGE_INTROUVABLE);
  if (r.etat === 'lien_invalide') throw new Error(r.message ?? MESSAGE_LIEN_INVALIDE);
  return r.etat === 'trouve' ? { id: r.id, verifie: true } : { id: null, verifie: false };
}

/**
 * Step 84 without React, exported for tests/ai-verif.test.ts. p_id_verifie is true only for an
 * ID the lookup found (0736: the server stores any other ID non vérifié). Then the step 85
 * check "auto-fires"; its failure never undoes the saved step.
 */
export async function redigerFiche(
  { ligneId, lien }: { ligneId: string; lien: string },
  wp: WordPressDriver = wordpress,
  pilote: AiDriver = ai,
): Promise<ResultatEtape> {
  const propre = normaliserLien(lien);
  const { id, verifie } = await idPourLien(propre, wp);
  await appeler('k_fiche_redigee', { p_ligne_id: ligneId, p_lien_wp: propre, p_id_woo: id, p_id_verifie: verifie });
  return puisVerif(85, ligneId, propre, pilote);
}

/** "Modifier le lien", exported for the tests. The ID is looked up again, never kept. */
export async function modifierLien({ ligneId, lien }: { ligneId: string; lien: string }, wp: WordPressDriver = wordpress): Promise<void> {
  const propre = normaliserLien(lien);
  const { id, verifie } = await idPourLien(propre, wp);
  await appeler('k_lien_modifier', { p_ligne_id: ligneId, p_lien_wp: propre, p_id_woo: id, p_id_verifie: verifie });
}

/** Step 91 then the step 92 check, exported for the tests; same rule as redigerFiche. */
export async function terminerFiche({ ligneId, lien }: { ligneId: string; lien: string }, pilote: AiDriver = ai): Promise<ResultatEtape> {
  await appeler('k_termine', { p_ligne_id: ligneId });
  return puisVerif(92, ligneId, lien, pilote);
}

function useFicheAction<V extends { ligneId: string }, R = void>(action: (v: V) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSuccess: (_d, { ligneId }) => {
      void client.invalidateQueries({ queryKey: CLE_FICHES_PRODUIT });
      void client.invalidateQueries({ queryKey: [...CLE_FICHES_PRODUIT, ligneId] });
      invaliderParcours(client);
    },
  });
}

/**
 * Step 84. Looks the ID up through the WordPress driver (the CRM never writes to WordPress,
 * PLAN.md section 6), refuses when WooCommerce says there is no product, saves the link with
 * no ID when WooCommerce cannot be asked, then chains into the step 85 check so it
 * "auto-fires" from the user's point of view. Resolves with `avertissement` when the step was
 * saved but its check could not be recorded.
 */
export function useFicheRedigee() {
  return useFicheAction((v: { ligneId: string; lien: string }) => redigerFiche(v));
}

/**
 * "Modifier le lien", until the page goes live; after that only an edit link, replaced by the
 * page's address (0736). The ID is looked up again, never kept.
 */
export function useLienModifier() {
  return useFicheAction((v: { ligneId: string; lien: string }) => modifierLien(v));
}

/**
 * "Retrouver l'ID produit WooCommerce" (0736 k_id_woo_retrouve): the lookup for the saved
 * link, at any status. Refused with the reason when WooCommerce cannot be asked yet.
 */
export function useRetrouverIdWoo() {
  return useFicheAction(async ({ ligneId, lien }: { ligneId: string; lien: string }) => {
    const r = await wordpress.resolveProductId(normaliserLien(lien));
    if (r.etat === 'introuvable') throw new Error(MESSAGE_INTROUVABLE);
    if (r.etat === 'lien_invalide') throw new Error(r.message ?? MESSAGE_LIEN_INVALIDE);
    if (r.etat === 'non_relie') throw new Error('ID produit WooCommerce non retrouvé : ' + r.raison);
    await appeler('k_id_woo_retrouve', { p_ligne_id: ligneId, p_id_woo: r.id });
  });
}

/** "Relancer la vérification": runs the step 85 check again and records it. */
export function useRelancerVerif() {
  return useFicheAction(({ ligneId, lien }: { ligneId: string; lien: string }) => enregistrerVerif(85, ligneId, lien));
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
 * the first: the click reads as one action. Same `avertissement` as useFicheRedigee.
 */
export function useTermine() {
  return useFicheAction((v: { ligneId: string; lien: string }) => terminerFiche(v));
}

/** "Relancer le contrôle". */
export function useRelancerControle() {
  return useFicheAction(({ ligneId, lien }: { ligneId: string; lien: string }) => enregistrerVerif(92, ligneId, lien));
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
