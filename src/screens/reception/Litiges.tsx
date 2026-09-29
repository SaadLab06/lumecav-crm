import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Actions, Block, Btn, EcranNonVisible, Empty, Kv, KvLigne, TitreEcran, toast } from '@/components';
import type { ScreenProps } from '@/components';
import { messageLitigeTranche } from '@/domain/messages';
import { questionsPour } from '@/domain/verdict';
import { peutCorrigerLitige } from '@/domain/parcours';
import { useAcces } from '@/lib/acces';
import { useICorriger, useITrancher, useLitiges } from '@/hooks/reception';
import type { LigneLitige } from '@/hooks/reception';
import { VideoFichier } from './VideoOuverture';

/**
 * I. Litiges. Port of `renderI`, mockup-v31-renders.js lines 546 to 565.
 *
 * `?ligne=<id>` narrows to one line, matching the mockup's `S.ui.iOnly`: it is how a line's
 * own badge elsewhere in the app can link straight to its dispute.
 */

function kgN(x: number | null): string {
  if (x === null) return '';
  return x.toLocaleString('fr-FR');
}

export default function Litiges({ embedded }: ScreenProps) {
  const { peutVoir } = useAcces();
  const [params] = useSearchParams();
  const seule = params.get('ligne');
  const { data } = useLitiges();

  if (!peutVoir('I')) {
    return (
      <>
        <EcranNonVisible nom="Litiges" />
      </>
    );
  }

  const lignes = (data ?? []).filter((x) => !seule || x.ligne.id === seule);

  return (
    <>
      {!embedded && !seule ? <TitreEcran lettre="I" embedded={false} /> : null}
      {lignes.length === 0 ? <Empty>Aucun litige.</Empty> : null}
      {lignes.map((x) => (
        <CarteLitige key={x.ligne.id} x={x} />
      ))}
    </>
  );
}

function CarteLitige({ x }: { x: LigneLitige }) {
  const { peutModifier } = useAcces();
  const { ligne: l, commande: c, fournisseur: f, reception: r } = x;
  const peut = peutModifier('I');
  const pb = l.pret_a_produire === 'Problème fournisseur';
  const trancher = useITrancher();
  const corriger = useICorriger();
  const [commentaire, setCommentaire] = useState('');
  const checklist = (l.checklist as Record<string, string> | null) ?? {};
  const questions = questionsPour(l.nouveau);

  async function decider(decision: 'Prêt à produire' | 'Problème fournisseur' | 'Retour fournisseur') {
    if (decision !== 'Prêt à produire' && !commentaire.trim()) {
      toast('Commentaire obligatoire');
      return;
    }
    try {
      await trancher.mutateAsync({ ligneId: l.id, decision, commentaire: commentaire || null });
      // i_trancher gives LUMECAV a task on every decision and Karol one on Retour fournisseur
      // only (step 48 / 67 card); a new product sent back unnamed still waits for its name.
      toast(messageLitigeTranche(l.ref_fournisseur, decision, l.nouveau === 'oui' && !l.ref_cbdoo));
      setCommentaire('');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Impossible');
    }
  }

  return (
    <Block titre={
      <>
        {l.ref_fournisseur} <span className="pill ecart">{l.pret_a_produire}</span>{' '}
        {l.nouveau === 'oui' ? <span className="tagnew">Nouveau produit</span> : null}
      </>
    }>
      <Kv>
        <KvLigne k="Batch">
          <b>{l.batch ?? ''}</b>
          {l.ref_cbdoo ? (
            <>
              {' '}
              &middot; Réf. CBDOO <b>{l.ref_cbdoo}</b>
            </>
          ) : null}
        </KvLigne>
        <KvLigne k="Motifs">
          <span className="ecart">{(l.motifs ?? []).join(', ')}</span>
        </KvLigne>
        <KvLigne k="Colis abîmé">{r?.colis_abime ? <span className="badge">oui</span> : 'non'}</KvLigne>
        <KvLigne k="Quantité commandée (kg)">{kgN(l.quantite_kg)}</KvLigne>
        <KvLigne k="Quantité reçue (kg)">
          <span className={Number(l.quantite_recue_kg) < Number(l.quantite_kg) ? 'orange' : undefined}>
            {kgN(l.quantite_recue_kg)}
          </span>
        </KvLigne>
        <KvLigne k="Checklist">
          <span className="small">
            {questions
              .map(
                ([cle, label, , attendu]) =>
                  `${label} : ${checklist[cle] !== attendu ? checklist[cle] ?? '' : checklist[cle]}`,
              )
              .join(' · ')}
          </span>
        </KvLigne>
        <KvLigne k="Sachets fournisseur">
          {l.sachets_diff ?? ''}
          {l.sachets_com ? ` · ${l.sachets_com}` : ''}
        </KvLigne>
        <KvLigne k="Commentaire LUMECAV">{l.commentaire || <span className="muted">aucun</span>}</KvLigne>
        <KvLigne k="Photo produit ouvert">
          <span className="file">{l.photo_produit?.split('/').pop() ?? ''}</span>
        </KvLigne>
        <KvLigne k="Vidéo">{r?.video ? <VideoFichier video={r.video} /> : ''}</KvLigne>
        {l.commentaire_lukasz ? <KvLigne k="Commentaire Lukasz">{l.commentaire_lukasz}</KvLigne> : null}
        <KvLigne k="Fournisseur">{f?.nom ?? c.fournisseur_lu ?? ''}</KvLigne>
      </Kv>

      {peut ? (
        <>
          <div className="form" style={{ marginTop: 10 }}>
            <label htmlFor={`iCom_${l.id}`}>Commentaire</label>
            <input
              id={`iCom_${l.id}`}
              type="text"
              value={commentaire}
              onChange={(e) => setCommentaire(e.target.value)}
            />
          </div>
          <Actions>
            <Btn col={l.nouveau === 'oui' ? 67 : 48} qui={['Lukasz']} onClick={() => void decider('Prêt à produire')}>
              Prêt à produire
            </Btn>
            {pb ? null : (
              <Btn kind="sec" col={l.nouveau === 'oui' ? 67 : 48} qui={['Lukasz']} onClick={() => void decider('Problème fournisseur')}>
                Problème fournisseur
              </Btn>
            )}
            <Btn kind="danger" col={l.nouveau === 'oui' ? 67 : 48} qui={['Lukasz']} onClick={() => void decider('Retour fournisseur')}>
              Retour fournisseur
            </Btn>
          </Actions>
        </>
      ) : null}

      {peutCorrigerLitige(l, c.statut) ? (
        <Actions>
          <Btn
            kind="sec"
            qui={['Lukasz']}
            onClick={() =>
              void corriger.mutateAsync({ ligneId: l.id }).catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'))
            }
          >
            Corriger cette étape
          </Btn>
        </Actions>
      ) : null}
    </Block>
  );
}
