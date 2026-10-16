import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Actions, Btn, EcranNonVisible, EnAttenteDeLukasz, Block, Kv, KvLigne, TitreEcran } from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import { toast } from '@/components/toastStore';
// Directly, not through '@/components': the field and its stylesheet belong to this screen.
import { ChampScan, IgnorerScans } from '@/components/ChampScan';
import { choisirCode } from '@/lib/scan';
import {
  useAnnulerDernierScan,
  useCorrigerDernierOui,
  useRepondreNon,
  useRepondreOui,
  useSachetsCandidats,
  useSachetsSpeciaux,
  useScanLocal,
  useScanVide,
  useStock,
} from '@/hooks/stock';
import type { FinEcrite, SachetRow } from '@/hooks/stock';
import { Bandeau } from './Stock';
import { DerniersRetours } from './RetoursBox';
import { g, sg } from './format';

/**
 * M. Scan. Port of `renderScan`, crm-stock-maquette-06 (stock pipeline v10, columns 6, 7
 * and 21; spec steps 95, 102, 105, 112).
 *
 * Scanning a bag back from the box writes no ledger row: bags say where, never how much
 * moved (plan decision 4). A Non writes none either. A Oui writes Fin de sachet, Small bud
 * and Trim rows; the result block reads them back from the database (the `fin_de_sachet`
 * row and the ledger rows it lists) rather than recomputing them.
 *
 * The mockup's `picker()` is a select of candidate bags plus a "Scanner" button. Wave 14
 * (P1-12) makes it a scan field, ChampScan: a keyboard-wedge scanner types the code then
 * Enter, the phone camera reads the QR where the browser can, and the known bags stay as
 * suggestions. What was read goes through `choisirCode` (src/lib/scan.ts): a known id or qr
 * as typed, else the same code corrected (lower case, a US scanner on an AZERTY PC), else
 * as typed, so the server still answers "Étiquette inconnue". One scan is one RPC.
 */

type Mode = 'local' | 'vide';

interface Resultat {
  sachetId: string;
  ref: string;
  refus: boolean;
  message: string;
  lignes?: string[];
  ecart?: number | null;
  demarrage?: boolean;
  avertissement?: string | null;
  emplacement?: string | null;
}

interface Question {
  sachetId: string;
  ref: string;
  force: boolean;
  /** Bags emptied since the last Oui, this one included (mockup `q.count`). */
  compte: number;
  reponse: 'Oui' | null;
}

const EN_COURS = 'Enregistrement en cours';
const MSG_LOCAL = 'Passé En stock local. Aucune ligne Mouvements : le stock total ne change pas.';
const MSG_NON = 'Non : le fond va dans le sachet neuf. Sachet Vide, aucune ligne Mouvements.';

function refDe(s: SachetRow | undefined): string {
  return s?.ref_cbdoo || (s?.batch ? 'Batch ' + s.batch : '');
}

/** The mockup's "Lignes écrites" lines, from the ledger rows the Oui wrote. */
function lignesEcrites(e: FinEcrite): string[] {
  return e.lignes.map((m) =>
    m.type === 'Fin de sachet'
      ? `Fin de sachet, ${sg(m.quantite_g)} g, ${m.forme}`
      : `${m.type}, ${sg(m.quantite_g)} g, ${m.forme}${m.sachet_id ? ` (${m.sachet_id})` : ''}`,
  );
}

export default function Scan({ embedded }: ScreenProps) {
  const [params] = useSearchParams();
  const { peutVoir } = useAcces();
  const [mode, setMode] = useState<Mode>('local');
  const batchFiltre = mode === 'local' ? params.get('batch') : null;

  const { data: stock } = useStock();
  const candidats = useSachetsCandidats(mode, batchFiltre);
  // Every bag, for resolving what was scanned: the batch filter and the special bags only
  // narrow the suggestions, never what a scan can find.
  const tousSachets = useSachetsCandidats('vide', null);
  const speciaux = useSachetsSpeciaux();
  const parCode = useMemo(() => {
    const m = new Map<string, SachetRow>();
    const tous = [...tousSachets, ...speciaux];
    // A bag's id wins over another bag's qr (the server's own order, 0729).
    for (const s of tous) if (s.qr) m.set(s.qr, s);
    for (const s of tous) m.set(s.id, s);
    return m;
  }, [tousSachets, speciaux]);
  const connus = useMemo(() => new Set(parCode.keys()), [parCode]);
  const offertes = useMemo(() => suggestions(candidats), [candidats]);

  const scanLocal = useScanLocal();
  const scanVide = useScanVide();
  const repondreOui = useRepondreOui();
  const repondreNon = useRepondreNon();
  const corriger = useCorrigerDernierOui();
  const annulerDernier = useAnnulerDernierScan();

  const [resultat, setResultat] = useState<Resultat | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [small, setSmall] = useState('');
  const [trim, setTrim] = useState('');
  const [erreurPesee, setErreurPesee] = useState(false);
  const [dernierTraite, setDernierTraite] = useState<string | null>(null);
  // Mockup `S.snap`: the last bag scanned empty, what "Annuler le dernier scan" acts on.
  const [dernierScan, setDernierScan] = useState<string | null>(null);
  // Re-review L3: a keyboard-wedge QR scanner sends Enter by itself, so Enter and a tap can
  // fire two scans in the same tick, before `isPending` re-renders; the second one (a
  // refusal) would wipe the Oui / Non question. This ref closes that window.
  const scanEnVol = useRef(false);

  if (!peutVoir('M')) {
    return (
      <>
        <EcranNonVisible nom="Scan" />
      </>
    );
  }

  const aRamener = (stock ?? []).filter((v) => v.aRamener);
  const scanEnCours = scanLocal.isPending || scanVide.isPending;

  function changerMode(m: Mode) {
    setMode(m);
    setResultat(null);
    setQuestion(null);
    setDernierTraite(null);
    setDernierScan(null);
  }

  /** The open group of a variety: bags emptied since the last Oui (mockup `groupe`). */
  function groupeOuvert(ref: string) {
    return candidats.filter((s) => s.ref_cbdoo === ref && s.lieu === 'Vide' && !s.ferme_oui);
  }

  function ouvrirQuestion(sachetId: string, ref: string, force: boolean) {
    // The bag just scanned is already Vide server side; the list may not have refreshed yet.
    const autres = groupeOuvert(ref).filter((s) => s.id !== sachetId).length;
    setQuestion({ sachetId, ref, force, compte: autres + 1, reponse: null });
    setSmall('');
    setTrim('');
    setErreurPesee(false);
  }

  /** One scan: the code the field, the camera or a scanner burst read. */
  async function scanner(lu: string) {
    const code = choisirCode(lu, connus);
    if (!code || scanEnVol.current || scanEnCours) return;
    scanEnVol.current = true;
    // A qr resolves to its bag's id, which the Oui / Non, Annuler and Corriger calls take.
    const sachet = parCode.get(code);
    const id = sachet?.id ?? code;
    const ref = refDe(sachet);
    try {
      if (mode === 'local') {
        const r = await scanLocal.mutateAsync(id);
        setResultat({
          sachetId: id,
          ref,
          refus: r.refus,
          message: r.refus ? r.message : MSG_LOCAL,
          avertissement: r.avertissement,
          emplacement: r.emplacement,
        });
      } else {
        const r = await scanVide.mutateAsync(id);
        setDernierTraite(null);
        if (!r.refus) setDernierScan(id);
        if (!r.refus && r.question) {
          setResultat(null);
          ouvrirQuestion(id, r.ref ?? sachet?.ref_cbdoo ?? '', Boolean(r.force));
        } else {
          setQuestion(null);
          setResultat({ sachetId: id, ref, refus: r.refus, message: r.message });
          if (!r.refus) setDernierTraite(id);
        }
      }
    } catch (e) {
      // A refusal the server raises instead of returning (older builds: "Sachet introuvable")
      // is shown the same way as a returned one: a refusal block, never a silent toast.
      setQuestion(null);
      setResultat({ sachetId: id, ref, refus: true, message: e instanceof Error ? e.message : 'Scan impossible' });
    } finally {
      scanEnVol.current = false;
    }
  }

  async function repondreNonClic() {
    if (!question || question.force) return;
    try {
      await repondreNon.mutateAsync(question.sachetId);
      setResultat({ sachetId: question.sachetId, ref: question.ref, refus: false, message: MSG_NON });
      setDernierTraite(question.sachetId);
      setQuestion(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Impossible');
    }
  }

  async function validerOui() {
    if (!question) return;
    const s = Number(small);
    const t = Number(trim);
    if (small === '' || trim === '' || Number.isNaN(s) || Number.isNaN(t) || s < 0 || t < 0) {
      setErreurPesee(true);
      return;
    }
    setErreurPesee(false);
    // Weight of the group before it closes: the server keeps attendu, not the weight, so
    // "sorti depuis le dernier Oui" is weight minus attendu.
    const groupe = candidats.filter(
      (x) => x.id === question.sachetId || (x.ref_cbdoo === question.ref && x.lieu === 'Vide' && !x.ferme_oui),
    );
    const poids = groupe.reduce((sum, x) => sum + x.poids_g, 0);
    try {
      const ecrit = await repondreOui.mutateAsync({ sachetId: question.sachetId, small: s, trim: t });
      const fin = ecrit.fin;
      const attendu = fin?.attendu_g ?? 0;
      const smallGarde = fin?.small_g ?? 0;
      const trimGarde = fin?.trim_g ?? 0;
      const ignores = s + t - smallGarde - trimGarde;
      setResultat({
        sachetId: question.sachetId,
        ref: question.ref,
        refus: false,
        message:
          `Oui : ${fin?.sachets ?? groupe.length} sachet(s) fermés = ${poids} g, sorti depuis le dernier Oui ${poids - attendu} g, il devait rester ${attendu} g, pesé ${smallGarde + trimGarde} g.` +
          (ignores > 0 ? ` (${ignores} g ignorés : c'est le produit lui-même, à verser dans le sachet neuf)` : ''),
        lignes: lignesEcrites(ecrit),
        ecart: fin?.ecart_g ?? null,
        demarrage: fin?.demarrage ?? false,
      });
      setDernierTraite(question.sachetId);
      setQuestion(null);
      setSmall('');
      setTrim('');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Impossible');
    }
  }

  // "Corriger la réponse Oui / Non": the answer is taken back (a Oui by inverse rows), the
  // bag stays Vide and the question is asked again.
  async function corrigerReponse() {
    if (!dernierTraite) return;
    try {
      const r = await corriger.mutateAsync(dernierTraite);
      ouvrirQuestion(dernierTraite, r.ref ?? resultat?.ref ?? '', Boolean(r.force));
      setResultat(null);
      setDernierTraite(null);
      toast('Réponse annulée, réponds de nouveau');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Correction impossible');
    }
  }

  async function annulerDernierScan() {
    if (!dernierScan) return;
    try {
      await annulerDernier.mutateAsync(dernierScan);
      setDernierScan(null);
      setDernierTraite(null);
      setResultat(null);
      setQuestion(null);
      toast('Dernier scan annulé');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Annulation impossible');
    }
  }

  // Review H1: a second tap while a Oui or a Non is being written would write it twice.
  const occupe = repondreOui.isPending || repondreNon.isPending;
  const sachetQuestion = question ? candidats.find((s) => s.id === question.sachetId) : undefined;
  const stockResultat = resultat ? (stock ?? []).find((v) => v.ref === resultat.ref) : undefined;

  return (
    <>
      <TitreEcran lettre="M" embedded={embedded} />
      <div className="tabs">
        <button className={mode === 'local' ? 'cur' : ''} onClick={() => changerMode('local')} type="button">
          Au local
        </button>
        <button className={mode === 'vide' ? 'cur' : ''} onClick={() => changerMode('vide')} type="button">
          Sachet vide
        </button>
      </div>
      <Bandeau avecDerniers />

      {mode === 'local' ? (
        <>
          {aRamener.length ? (
            <Block ro titre="À ramener">
              {aRamener.map((v) => (
                <div key={v.ref}>
                  {v.ref} : {v.nbBox} au box, {v.nbLocal} au local
                </div>
              ))}
            </Block>
          ) : null}
          <Block titre="Scanner le QR du sachet ramené" extra={<span className="small muted">le lecteur ou la caméra lit l&apos;ID, rien d&apos;autre</span>}>
            {batchFiltre ? <div className="small muted">Batch {batchFiltre}</div> : null}
            <ChampScan
              suggestions={offertes}
              onCode={(code) => void scanner(code)}
              occupe={scanEnCours}
              actif={candidats.length > 0}
              raison="Aucun sachet"
              col={95}
              qui={['LUMECAV']}
            />
          </Block>
        </>
      ) : (
        <Block titre="Scanner le QR du sachet fini" extra={<span className="small muted">un seul sachet ouvert par variété</span>}>
          {question ? (
            <div className="wait">Réponds à la question du sachet scanné.</div>
          ) : (
            <ChampScan
              suggestions={offertes}
              onCode={(code) => void scanner(code)}
              occupe={scanEnCours}
              actif={candidats.length > 0}
              raison="Aucun sachet"
              col={6}
              qui={['LUMECAV']}
            />
          )}
          <Actions>
            <Btn
              kind="sec"
              qui={['LUMECAV']}
              col={6}
              actif={Boolean(dernierScan)}
              raison="Actif tant que rien d'autre n'a été scanné"
              onClick={() => void annulerDernierScan()}
            >
              Annuler le dernier scan
            </Btn>
          </Actions>
        </Block>
      )}

      {question && mode === 'vide' ? (
        <div className="block" style={{ borderColor: 'var(--ink)' }}>
          {/* The field is gone until the answer: a scan now must not press Oui or Non. */}
          <IgnorerScans onIgnore={(code) => toast(`Scan de ${code} ignoré : réponds d'abord à la question`)} />
          <Kv>
            <KvLigne k="Sachet">
              <b>{question.sachetId}</b> · {question.ref}
              {sachetQuestion ? ' · ' + g(sachetQuestion.poids_g) : ''}
            </KvLigne>
            <KvLigne k="Sachets vidés depuis le dernier Oui">
              {question.compte - 1} avant celui-ci{' '}
              {question.force || question.compte >= 4 ? <span className="orange">· 4e sachet : Oui obligatoire</span> : null}
            </KvLigne>
          </Kv>
          {!question.reponse ? (
            <>
              <h3 style={{ marginTop: 10 }}>Définir la small et la trim ?</h3>
              <Actions>
                <Btn kind="big" qui={['LUMECAV']} col={7} actif={!occupe} raison={EN_COURS} onClick={() => setQuestion({ ...question, reponse: 'Oui' })}>
                  Oui
                </Btn>
                {question.force ? null : (
                  <Btn kind="sec" qui={['LUMECAV']} col={6} actif={!occupe} raison={EN_COURS} onClick={() => void repondreNonClic()}>
                    Non (le fond va dans le sachet neuf)
                  </Btn>
                )}
              </Actions>
            </>
          ) : (
            <>
              <EnAttenteDeLukasz code="LU-19" />
              <div className="form" style={{ marginTop: 10 }}>
                <label htmlFor="mSmall">Small bud pesée (g)</label>
                <input
                  id="mSmall"
                  type="number"
                  min={0}
                  className="next"
                  value={small}
                  onChange={(e) => setSmall(e.target.value)}
                  style={{ maxWidth: 120 }}
                />
                <label htmlFor="mTrim">Trim pesée (g)</label>
                <input
                  id="mTrim"
                  type="number"
                  min={0}
                  className="next"
                  value={trim}
                  onChange={(e) => setTrim(e.target.value)}
                  style={{ maxWidth: 120 }}
                />
              </div>
              {erreurPesee ? <div className="note">Deux nombres, 0 ou plus.</div> : null}
              <Actions>
                <Btn qui={['LUMECAV']} col={7} actif={!occupe} raison={EN_COURS} onClick={() => void validerOui()}>
                  Valider les pesées
                </Btn>
              </Actions>
            </>
          )}
        </div>
      ) : null}

      {resultat && !question ? (
        <div
          className={resultat.refus ? 'block' : 'block ro'}
          style={{ borderColor: resultat.refus ? 'var(--orange)' : 'var(--ok)' }}
        >
          <Kv>
            <KvLigne k="Sachet">
              <b>{resultat.sachetId}</b>
              {resultat.ref ? ' · ' + resultat.ref : ''}
            </KvLigne>
            <KvLigne k="Résultat">
              <span className={resultat.refus ? 'orange' : 'ok'}>{resultat.message}</span>
            </KvLigne>
            {resultat.lignes ? (
              <KvLigne k="Lignes écrites">
                {resultat.lignes.map((l) => (
                  <div key={l}>{l}</div>
                ))}
              </KvLigne>
            ) : null}
            {resultat.ecart != null ? (
              <KvLigne k="Écart">
                {resultat.demarrage ? (
                  <span className="muted">{sg(resultat.ecart)} g, démarrage, ne compte pas</span>
                ) : (
                  <>
                    <b>{sg(resultat.ecart)} g</b> journalisé, sans alerte
                  </>
                )}
              </KvLigne>
            ) : null}
            {!resultat.refus && mode === 'local' ? (
              <>
                <KvLigne k="Emplacement">{resultat.emplacement ?? 'à saisir sur la fiche de la variété'}</KvLigne>
                {stockResultat ? (
                  <KvLigne k={stockResultat.ref}>
                    local {stockResultat.nbLocal} · box {stockResultat.nbBox}
                  </KvLigne>
                ) : null}
              </>
            ) : null}
            {resultat.avertissement ? (
              <KvLigne k="Avertissement">
                <span className="orange">{resultat.avertissement}</span>
              </KvLigne>
            ) : null}
          </Kv>
          {!resultat.refus && mode === 'local' ? <EnAttenteDeLukasz code="LU-06" /> : null}
          {mode === 'vide' && dernierTraite === resultat.sachetId && !resultat.refus ? (
            <Actions>
              <Btn kind="sec" qui={['LUMECAV']} col={7} actif={!corriger.isPending} raison={EN_COURS} onClick={() => void corrigerReponse()}>
                Corriger la réponse Oui / Non
              </Btn>
            </Actions>
          ) : null}
        </div>
      ) : null}

      {/* Lukasz, 2026-10-16: the last bags brought back, under the field and its result. */}
      {mode === 'local' ? <DerniersRetours /> : null}
    </>
  );
}

/** The known bags as the field's suggestions: id, then variety, weight and place. */
function suggestions(candidats: readonly SachetRow[]) {
  return candidats.map((s) => ({ id: s.id, libelle: `${refDe(s)} · ${s.poids_g} g · ${s.lieu}` }));
}
