import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Actions, Block, Btn, EcranNonVisible, EnAttenteDeLukasz, Kv, KvLigne, TitreEcran } from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import { toast } from '@/components/toastStore';
import {
  useAnnulerDernierScan,
  useCorrigerDernierOui,
  useListes,
  useRepondreNon,
  useRepondreOui,
  useSachetsCandidats,
  useScanLocal,
  useScanVide,
  useStockRefs,
} from '@/hooks/stock';
import type { LigneStockAffichee, SachetCandidat } from '@/hooks/stock';
import { BandeauDerniers } from './Stock';

/**
 * M. Scan. Port of `renderM`, mockup-v31-renders.js lines 732-758. Steps 95, 102, 105, 112.
 *
 * The mockup's `camera()` helper is itself a select of candidate bags plus a "Scanner"
 * button, not a live video feed, so this reproduces exactly that rather than wiring up
 * `getUserMedia`: PLAN.md section 8 flags the real camera as a secure-context concern for
 * the VPS, not something to fake in the UI. Step 112 (return from the box) is the stated
 * duplicate of step 95: it is the same "Au local" mode, entered from a different screen,
 * not a second component.
 */

type Mode = 'local' | 'vide';

interface Resultat {
  refus: boolean;
  message: string;
  avertissement?: string | null;
  emplacement?: string | null;
}

interface Question {
  sachetId: string;
  ref: string;
  force: boolean;
  reponse: 'Oui' | null;
}

export default function Scan({ embedded }: ScreenProps) {
  const [params] = useSearchParams();
  const { peutVoir } = useAcces();
  const [mode, setMode] = useState<Mode>('local');
  const batchFiltre = mode === 'local' ? params.get('batch') : null;

  const { aRamener } = useListes();
  const candidats = useSachetsCandidats(mode, batchFiltre);
  const { data: refs } = useStockRefs();

  const scanLocal = useScanLocal();
  const scanVide = useScanVide();
  const repondreOui = useRepondreOui();
  const repondreNon = useRepondreNon();
  const corriger = useCorrigerDernierOui();
  const annulerDernier = useAnnulerDernierScan();

  const [choix, setChoix] = useState('');
  const [resultat, setResultat] = useState<Resultat | null>(null);
  const [sachetResultat, setSachetResultat] = useState<string | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [small, setSmall] = useState('');
  const [trim, setTrim] = useState('');
  const [dernierTraite, setDernierTraite] = useState<string | null>(null);
  // Mockup `S.ui.mDernier`: the last bag scanned empty, overwritten by the next empty scan
  // and cleared by a mode change. It is what "Annuler le dernier scan" acts on.
  const [dernierScan, setDernierScan] = useState<string | null>(null);

  if (!peutVoir('M')) {
    return (
      <>
        <EcranNonVisible nom="Scan" />
      </>
    );
  }

  function changerMode(m: Mode) {
    setMode(m);
    setChoix('');
    setResultat(null);
    setSachetResultat(null);
    setQuestion(null);
    setDernierTraite(null);
    setDernierScan(null);
  }

  async function scanner() {
    if (!choix) return;
    try {
      if (mode === 'local') {
        const r = await scanLocal.mutateAsync(choix);
        setResultat(r);
        setSachetResultat(choix);
      } else {
        const r = await scanVide.mutateAsync(choix);
        setResultat(r);
        setSachetResultat(choix);
        setDernierTraite(null);
        if (!r.refus) setDernierScan(choix);
        if (!r.refus && r.question) {
          setQuestion({ sachetId: choix, ref: r.ref ?? '', force: Boolean(r.force), reponse: null });
        } else {
          setQuestion(null);
          if (!r.refus) setDernierTraite(choix);
        }
      }
      setChoix('');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Scan impossible');
    }
  }

  async function repondre(rep: 'Oui' | 'Non') {
    if (!question) return;
    if (rep === 'Non') {
      if (question.force) return;
      try {
        await repondreNon.mutateAsync(question.sachetId);
        setDernierTraite(question.sachetId);
        setQuestion(null);
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Impossible');
      }
      return;
    }
    setQuestion({ ...question, reponse: 'Oui' });
  }

  async function validerOui() {
    if (!question) return;
    try {
      await repondreOui.mutateAsync({ sachetId: question.sachetId, small: Number(small) || 0, trim: Number(trim) || 0 });
      setDernierTraite(question.sachetId);
      setQuestion(null);
      setSmall('');
      setTrim('');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Impossible');
    }
  }

  // Mockup A.mCorrigerFin: the answer is taken back, the bag stays Vide and the question
  // is asked again. "Annuler le dernier scan" stays active (S.ui.mDernier is kept).
  async function corrigerReponse() {
    if (!dernierTraite) return;
    try {
      const r = await corriger.mutateAsync(dernierTraite);
      setQuestion({ sachetId: dernierTraite, ref: r.ref ?? '', force: Boolean(r.force), reponse: null });
      setDernierTraite(null);
      setSmall('');
      setTrim('');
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
      setSachetResultat(null);
      setQuestion(null);
      toast('Scan annulé');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Annulation impossible');
    }
  }

  const candidatsSansSachetResultat = candidats.filter((s) => !s.special);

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
      <BandeauDerniers />

      {mode === 'local' ? (
        <>
          {aRamener.length ? (
            <Block ro titre="À ramener">
              {aRamener.map((x) => (
                <div key={x.ref}>
                  {x.ref} : {x.nbBox} sachet(s) au box, ramenés {x.nbLocal}
                </div>
              ))}
            </Block>
          ) : null}
          <Block titre="Scanner QR">
            {batchFiltre ? <div className="small muted">Batch {batchFiltre}</div> : null}
            <SelecteurCandidats
              candidats={candidatsSansSachetResultat}
              choix={choix}
              onChoisir={setChoix}
              actif={candidatsSansSachetResultat.length > 0}
              raison="Aucun sachet"
              col={95}
              onScanner={() => void scanner()}
            />
          </Block>
        </>
      ) : (
        <Block titre="Scanner QR">
          <SelecteurCandidats
            candidats={candidatsSansSachetResultat}
            choix={choix}
            onChoisir={setChoix}
            actif={candidatsSansSachetResultat.length > 0 && !question}
            raison={question ? 'Réponds à la question du sachet précédent' : 'Aucun sachet'}
            col={102}
            onScanner={() => void scanner()}
          />
          {/* Mockup renderM, Sachet vide mode, action A.mAnnulerDernier. */}
          <Actions>
            <Btn
              kind="sec"
              qui={['LUMECAV']}
              col={102}
              actif={Boolean(dernierScan)}
              raison="Actif tant que rien d'autre n'a été scanné"
              onClick={() => void annulerDernierScan()}
            >
              Annuler le dernier scan
            </Btn>
          </Actions>
        </Block>
      )}

      {resultat && !question ? (
        <ResultatBlock
          resultat={resultat}
          sachet={candidats.find((s) => s.id === sachetResultat) ?? null}
          sachetId={sachetResultat}
          stock={refs.find((r) => r.ref === (candidats.find((s) => s.id === sachetResultat)?.ref_cbdoo ?? '')) ?? null}
          mode={mode}
          peutCorriger={mode === 'vide' && dernierTraite === sachetResultat && Boolean(dernierTraite)}
          onCorriger={() => void corrigerReponse()}
        />
      ) : null}

      {question && mode === 'vide' ? (
        <QuestionFinDeSachet
          question={question}
          groupe={candidats.filter((s) => s.ref_cbdoo === question.ref && s.lieu === 'Vide' && !s.ferme_oui).length}
          small={small}
          trim={trim}
          onSmall={setSmall}
          onTrim={setTrim}
          onRepondre={(r) => void repondre(r)}
          onValider={() => void validerOui()}
        />
      ) : null}
    </>
  );
}

function SelecteurCandidats({
  candidats,
  choix,
  onChoisir,
  actif,
  raison,
  col,
  onScanner,
}: {
  candidats: readonly { id: string; qr: string | null; ref_cbdoo: string | null; batch: string | null; n: number | null; total: number | null; lieu: string }[];
  choix: string;
  onChoisir: (id: string) => void;
  actif: boolean;
  raison: string;
  /** Mockup camera(): 95 in the Au local mode, 102 in the Sachet vide mode. */
  col: number;
  onScanner: () => void;
}) {
  return (
    <>
      <div className="actions" style={{ marginTop: 0 }}>
        <select value={choix} onChange={(e) => onChoisir(e.target.value)}>
          <option value="">choisir un sachet...</option>
          {candidats.map((s) => (
            <option key={s.id} value={s.id}>
              {s.qr} · {s.ref_cbdoo ?? 'Batch ' + s.batch} · {s.n}/{s.total} · {s.lieu}
            </option>
          ))}
        </select>
        <Btn qui={['LUMECAV']} col={col} actif={actif && Boolean(choix)} raison={raison} onClick={onScanner}>
          Scanner
        </Btn>
      </div>
    </>
  );
}

function ResultatBlock({
  resultat,
  sachet,
  sachetId,
  stock,
  mode,
  peutCorriger,
  onCorriger,
}: {
  resultat: Resultat;
  sachet: SachetCandidat | null;
  sachetId: string | null;
  stock: LigneStockAffichee | null;
  mode: Mode;
  peutCorriger: boolean;
  onCorriger: () => void;
}) {
  const ref = sachet?.ref_cbdoo || (sachet?.batch ? 'Batch ' + sachet.batch : '');
  return (
    <Block ro={!resultat.refus} className={resultat.refus ? undefined : undefined}>
      <Kv>
        <KvLigne k="Sachet">
          <b>{sachetId}</b>
          {sachet?.n != null && sachet?.total != null ? ` · ${sachet.n}/${sachet.total}` : ''}
        </KvLigne>
        <KvLigne k="Réf. CBDOO">{ref}</KvLigne>
        <KvLigne k="Batch">{sachet?.batch ?? ''}</KvLigne>
        <KvLigne k="Résultat">
          <span className={resultat.refus ? 'orange' : 'ok'}>{resultat.message}</span>
        </KvLigne>
        {!resultat.refus && mode === 'local' ? (
          <>
            <KvLigne k="Emplacement">{resultat.emplacement ?? 'à saisir sur L · Stock'}</KvLigne>
            {/* Mockup line 2358 keys this line on the reference itself (wave 4 M2). */}
            <KvLigne k={ref}>
              local {stock?.nbLocal ?? 0} &middot; box {stock?.nbBox ?? 0}
            </KvLigne>
          </>
        ) : null}
        {!resultat.refus && mode === 'vide' ? (
          <KvLigne k="Restants">
            local {stock?.localG ?? 0} g &middot; box {stock?.boxG ?? 0} g
          </KvLigne>
        ) : null}
        {resultat.avertissement ? (
          <KvLigne k="Avertissement">
            <span className="orange">{resultat.avertissement}</span>
          </KvLigne>
        ) : null}
      </Kv>
      {!resultat.refus && mode === 'local' ? <EnAttenteDeLukasz code="LU-06" /> : null}
      {peutCorriger ? (
        <Actions>
          <Btn kind="sec" qui={['LUMECAV']} col={102} onClick={onCorriger}>
            Corriger la réponse Oui / Non
          </Btn>
        </Actions>
      ) : null}
    </Block>
  );
}

function QuestionFinDeSachet({
  question,
  groupe,
  small,
  trim,
  onSmall,
  onTrim,
  onRepondre,
  onValider,
}: {
  question: Question;
  groupe: number;
  small: string;
  trim: string;
  onSmall: (v: string) => void;
  onTrim: (v: string) => void;
  onRepondre: (r: 'Oui' | 'Non') => void;
  onValider: () => void;
}) {
  return (
    <Block titre="Définir la small et la trim ?">
      <div className="small muted">
        {question.ref} · {groupe} sachet(s) vidé(s) depuis le dernier Oui
        {question.force ? ' · 4 sachets : le Oui est obligatoire' : ''}
      </div>
      {!question.reponse ? (
        <Actions>
          <Btn qui={['LUMECAV']} col={105} onClick={() => onRepondre('Oui')}>
            Oui
          </Btn>
          {question.force ? null : (
            <Btn kind="sec" qui={['LUMECAV']} col={102} onClick={() => onRepondre('Non')}>
              Non
            </Btn>
          )}
        </Actions>
      ) : (
        <>
          <EnAttenteDeLukasz code="LU-19" />
          <div className="form">
            <label htmlFor="mSmall">Small bud (g)</label>
            <input id="mSmall" type="number" min={0} className="next" value={small} onChange={(e) => onSmall(e.target.value)} style={{ maxWidth: 100 }} />
            <label htmlFor="mTrim">Trim (g)</label>
            <input id="mTrim" type="number" min={0} className="next" value={trim} onChange={(e) => onTrim(e.target.value)} style={{ maxWidth: 100 }} />
          </div>
          <Actions>
            <Btn qui={['LUMECAV']} col={105} onClick={onValider}>
              Valider
            </Btn>
          </Actions>
        </>
      )}
    </Block>
  );
}
