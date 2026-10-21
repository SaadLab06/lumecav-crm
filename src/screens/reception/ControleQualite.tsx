import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Actions, Block, Btn, EcranNonVisible, Empty, EnAttenteDeLukasz, FileField, Hdr, Kv, KvLigne, Row, SuiteEtapes, TitreEcran, toast } from '@/components';
import type { ScreenProps } from '@/components';
import { CARACS } from '@/domain/constants';
import { etapeH, grammageTxt, questionsPour, sachetsTxt } from '@/domain/verdict';
import { useAcces } from '@/lib/acces';
import {
  useHCaracteristiques,
  useHChecklist,
  useHCommentaire,
  useHGrammage,
  useHPesee,
  useHPhoto,
  useHProposerNom,
  useHSachets,
  useHValiderControle,
  useLigneControle,
  useLignesAControler,
} from '@/hooks/reception';
import type { Ligne } from '@/hooks/reception';

/**
 * H. Contrôle qualité. Port of `renderH`, mockup-v31-renders.js lines 439 to 524. The
 * biggest screen in this slice: pesée, checklist (12 questions, 11 for a new product,
 * `questionsPour` from `src/domain/verdict.ts`), sachet par sachet, photo, then for a new
 * product caractéristiques and the nom proposé loop, before the verdict.
 *
 * Access to every control here is gated on `peutModifier('H')` alone (the acces matrix),
 * never on a role name: decision C2. The mockup additionally restricts several inputs to
 * LUMECAV or Admin specifically (`lum`); the RPCs this screen calls do not enforce that
 * finer grain either (they check `app.peut_modifier('H')`), so this port relies on the
 * access matrix the same way every other screen does, and reserves `qui={['LUMECAV']}` for
 * the commit buttons the phase doc actually names LUMECAV's.
 */

function kgN(x: number | null): string {
  if (x === null) return '';
  return x.toLocaleString('fr-FR');
}

export default function ControleQualite({ embedded }: ScreenProps) {
  const { ligneId } = useParams<{ ligneId: string }>();
  const { peutVoir } = useAcces();
  const { data: enCours } = useLignesAControler();

  if (!peutVoir('H')) {
    return (
      <>
        <EcranNonVisible nom="Contrôle qualité" />
      </>
    );
  }

  if (!ligneId) return <IndexAControler embedded={embedded} liste={enCours ?? []} />;
  return <PageLigne ligneId={ligneId} embedded={embedded} />;
}

function IndexAControler({
  embedded,
  liste,
}: ScreenProps & { liste: { ligne: Ligne; commande: { id: string; fournisseur_lu: string | null } }[] }) {
  const navigate = useNavigate();
  return (
    <>
      <TitreEcran lettre="H" embedded={embedded} />
      {liste.length === 0 ? <Empty>Aucun produit à contrôler.</Empty> : null}
      {liste.map(({ ligne: l, commande: c }) => (
        <Row key={l.id} onClick={() => navigate(`/controle/${l.id}`)}>
          <span className="rid">{l.ref_fournisseur}</span>
          <span>{c.fournisseur_lu ?? ''}</span>
          <span>
            Batch <b>{l.batch ?? ''}</b>
          </span>
          <span className="cid">
            {c.id} &middot; {l.pret_a_produire ?? 'à contrôler'}
          </span>
        </Row>
      ))}
    </>
  );
}

function PageLigne({ ligneId, embedded }: { ligneId: string } & ScreenProps) {
  const navigate = useNavigate();
  const { peutModifier, peutVoir } = useAcces();
  const { data, isPending } = useLigneControle(ligneId);
  const hCommentaire = useHCommentaire();
  const [commentaireDraft, setCommentaireDraft] = useState<string | null>(null);
  const [editWeight, setEditWeight] = useState(false);
  const [editChecklist, setEditChecklist] = useState(false);
  const [editSachets, setEditSachets] = useState(false);

  if (isPending || !data) return <p className="empty">Chargement...</p>;
  const { ligne: l, reception: r } = data;
  const peut = peutModifier('H');
  const nouveau = l.nouveau === 'oui';
  const et = etapeH({
    pret_a_produire: l.pret_a_produire,
    quantite_recue_kg: l.quantite_recue_kg,
    checklist: l.checklist as Record<string, string> | null,
    sachets_diff: l.sachets_diff,
    photo_produit: l.photo_produit,
    nouveau: l.nouveau,
    caracteristiques: l.caracteristiques as Record<string, string> | null,
    nom_propose_id: l.nom_propose_id,
  });
  const corrigeable = !l.pret_a_produire && peut;
  // Lukasz, 2026-10-20: "it should propose a button to go to label printing, always click on
  // a button to go to the next step". Once the line is ready, straight to its labels; at the
  // top and again at the end, where the control finishes (2026-10-21: "I need to scroll top").
  // Inside the Parcours, U moves to the labels step itself.
  const versEtiquettes =
    !embedded && l.pret_a_produire === 'Prêt à produire' && !l.etiquettes_imprimees && peutVoir('J') ? (
      <Actions>
        <Btn col={50} qui={['LUMECAV']} onClick={() => navigate(`/etiquettes/${l.id}`)}>
          Imprimer les étiquettes
        </Btn>
      </Actions>
    ) : null;

  return (
    <>
      {!embedded ? (
        <Hdr>
          <div>
            <h2>
              <span className="let">H &middot; </span>Contrôle qualité <b>{l.ref_fournisseur}</b>{' '}
              {nouveau ? <span className="tagnew">Nouveau produit</span> : null}
            </h2>
          </div>
          <div className="actions" style={{ margin: 0 }}>
            <Btn kind="sec" onClick={() => navigate(r ? `/receptions/${r.id}` : '/receptions')}>
              Retour à la réception
            </Btn>
          </div>
        </Hdr>
      ) : null}

      {/* Wave 11: once the verdict closes the person's last step on this order, say so and
          name who takes over (Lukasz for a Litige). Screen U shows its own copy. */}
      {!embedded ? <SuiteEtapes id={l.cmd_id} /> : null}

      {versEtiquettes}

      <Block ro>
        <Kv>
          <KvLigne k="Réf. Fournisseur">
            <b>{l.ref_fournisseur}</b>
          </KvLigne>
          <KvLigne k="Batch">
            <b>{l.batch ?? ''}</b>
          </KvLigne>
          <KvLigne k="Réf. CBDOO">
            {/* 0749: a new product may already have its name, given on the order. */}
            {l.ref_cbdoo ? <b>{l.ref_cbdoo}</b> : nouveau ? <span className="tagnew">Nom à définir</span> : null}
          </KvLigne>
          <KvLigne k="Quantité commandée (kg)">{kgN(l.quantite_kg)}</KvLigne>
        </Kv>
      </Block>

      {/* Verdict */}
      {l.pret_a_produire ? (
        <VerdictBlock l={l} navigate={navigate} embedded={!!embedded} />
      ) : null}

      {/* étape 1 : pesée */}
      {r ? (
        <PeseeBlock
          l={l}
          recId={r.id}
          actif={et === 1 || editWeight}
          fait={et === 'fin' || (typeof et === 'number' && et > 1) || et === 'O' || et === 6}
          corrigeable={corrigeable}
          editing={editWeight}
          onEdit={() => setEditWeight(true)}
          onAnnuler={() => setEditWeight(false)}
          onDone={() => setEditWeight(false)}
        />
      ) : null}

      {/* commentaire, disponible dès la pesée */}
      {et !== 1 || editWeight ? null : null}
      {l.quantite_recue_kg != null ? (
        <Block>
          <div className="form" style={{ marginTop: 10 }}>
            <label>Commentaire (optionnel)</label>
            {peut ? (
              <input
                type="text"
                defaultValue={l.commentaire ?? ''}
                onBlur={(e) => {
                  const v = e.target.value;
                  if (v === (l.commentaire ?? '')) return;
                  setCommentaireDraft(v);
                  void hCommentaire.mutateAsync({ ligneId: l.id, commentaire: v });
                }}
                style={{ minWidth: 'min(260px, 100%)' }}
              />
            ) : (
              (commentaireDraft ?? l.commentaire ?? '')
            )}
          </div>
        </Block>
      ) : null}

      {/* étape 2 : checklist */}
      {et !== 1 || editChecklist ? (
        <ChecklistBlock
          l={l}
          actif={et === 2 || editChecklist}
          corrigeable={corrigeable}
          editing={editChecklist}
          onEdit={() => setEditChecklist(true)}
          onAnnuler={() => setEditChecklist(false)}
          onDone={() => setEditChecklist(false)}
        />
      ) : null}

      {/* étape 3 : sachet par sachet */}
      {(typeof et === 'number' && et >= 3) || et === 'O' || et === 'fin' || editSachets ? (
        <SachetsBlock
          l={l}
          actif={et === 3 || editSachets}
          corrigeable={corrigeable}
          editing={editSachets}
          onEdit={() => setEditSachets(true)}
          onAnnuler={() => setEditSachets(false)}
          onDone={() => setEditSachets(false)}
        />
      ) : null}

      {/* étape 4 : photo */}
      {(typeof et === 'number' && et >= 4) || et === 'O' || et === 'fin' ? (
        <PhotoBlock l={l} actif={et === 4} peut={peut} nouveau={nouveau} />
      ) : null}

      {/* étape 5 : caractéristiques (nouveau produit) */}
      {nouveau && (et === 5 || et === 'O' || et === 6 || et === 'fin') && l.photo_produit ? (
        <CaracteristiquesBlock l={l} actif={et === 5} />
      ) : null}

      {/* étape nom (O) et 6 */}
      {nouveau && (et === 'O' || et === 6 || et === 'fin') && l.caracteristiques ? (
        <NomProposeBlock l={l} nom={data.nomPropose?.nom ?? null} embedded={!!embedded} et={et} navigate={navigate} />
      ) : null}

      {versEtiquettes}
    </>
  );
}

function VerdictBlock({
  l,
  navigate,
  embedded,
}: {
  l: Ligne;
  navigate: ReturnType<typeof useNavigate>;
  embedded: boolean;
}) {
  const [editGram, setEditGram] = useState(false);
  const [gramInput, setGramInput] = useState(l.grammage_sachet ?? 250);
  const hGrammage = useHGrammage();
  const ok = l.pret_a_produire === 'Prêt à produire';
  const nouveau = l.nouveau === 'oui';

  return (
    <Block titre="Verdict">
      <div>
        <span className={ok ? 'pill ok' : 'pill ecart'} style={{ fontSize: 13 }}>
          {l.pret_a_produire}
        </span>
        {ok ? null : ' : ' + (l.motifs ?? []).join(', ')}
      </div>
      {ok ? (
        <>
          <Kv>
            <KvLigne k="Grammage sachet">
              {editGram ? (
                <select value={gramInput} onChange={(e) => setGramInput(Number(e.target.value))}>
                  {[250, 500, 1000].map((g) => (
                    <option key={g} value={g}>
                      {grammageTxt(g)}
                    </option>
                  ))}
                </select>
              ) : (
                <b>{l.grammage_sachet ? grammageTxt(l.grammage_sachet) : ''}</b>
              )}
            </KvLigne>
            <KvLigne k="Sachets">{sachetsTxt(l.quantite_recue_kg, l.grammage_sachet)}</KvLigne>
          </Kv>
          <Actions>
            {editGram ? (
              <>
                <Btn
                  col={nouveau ? 68 : 49}
                  qui={['Lukasz', 'LUMECAV']}
                  onClick={() =>
                    void hGrammage
                      .mutateAsync({ ligneId: l.id, grammage: gramInput })
                      .then(() => setEditGram(false))
                      .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'))
                  }
                >
                  Valider
                </Btn>
                <Btn kind="sec" onClick={() => setEditGram(false)}>
                  Annuler
                </Btn>
              </>
            ) : (
              <Btn
                kind="sec"
                col={nouveau ? 68 : 49}
                qui={['Lukasz', 'LUMECAV']}
                actif={!l.etiquettes_imprimees}
                raison="Actif avant l'impression des étiquettes"
                onClick={() => setEditGram(true)}
              >
                Modifier le Grammage sachet
              </Btn>
            )}
            {/* Inside the Parcours this would leave it for screen J alone (Lukasz, 2026-10-21):
                U goes to the line's labels step instead. */}
            {!l.etiquettes_imprimees && !embedded ? (
              <Btn kind="sec" col={nouveau ? 69 : 50} qui={['LUMECAV']} onClick={() => navigate(`/etiquettes/${l.id}`)}>
                Imprimer les étiquettes
              </Btn>
            ) : null}
          </Actions>
        </>
      ) : null}
    </Block>
  );
}

function PeseeBlock({
  l,
  recId,
  actif,
  fait,
  corrigeable,
  editing,
  onEdit,
  onAnnuler,
  onDone,
}: {
  l: Ligne;
  recId: string;
  actif: boolean;
  fait: boolean;
  corrigeable: boolean;
  editing: boolean;
  onEdit: () => void;
  onAnnuler: () => void;
  onDone: () => void;
}) {
  const hPesee = useHPesee();
  const [valeur, setValeur] = useState('');
  const nouveau = l.nouveau === 'oui';

  async function enregistrer() {
    const v = Number(valeur);
    if (!v) return;
    try {
      await hPesee.mutateAsync({ ligneId: l.id, receptionId: recId, quantiteKg: v, correction: editing });
      setValeur('');
      onDone();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Pesée impossible');
    }
  }

  return (
    <Block ro={!actif} titre="Pesée">
      {(fait || l.quantite_recue_kg != null) && !editing ? (
        <>
          <Kv>
            <KvLigne k="Quantité reçue (kg)">
              <span className={(l.quantite_manquante_kg ?? 0) > 0 ? 'orange' : undefined}>
                {kgN(l.quantite_recue_kg)}
              </span>
            </KvLigne>
            {l.quantite_manquante_kg && l.quantite_manquante_kg !== 0 ? (
              <KvLigne k="Quantité manquante (kg)">
                <span className="orange">
                  {kgN(l.quantite_manquante_kg)}
                  {l.quantite_manquante_kg < 0 ? ' (quantité en plus)' : ''}
                </span>
              </KvLigne>
            ) : null}
          </Kv>
          {corrigeable ? (
            <Actions>
              <Btn kind="sec" col={nouveau ? 53 : 40} qui={['LUMECAV']} onClick={onEdit}>
                Modifier la pesée
              </Btn>
            </Actions>
          ) : null}
        </>
      ) : null}
      {actif ? (
        <>
          <div className="form" style={{ marginTop: 6 }}>
            <label htmlFor="hQte">Quantité reçue (kg)</label>
            <input
              id="hQte"
              type="number"
              className="next"
              step="0.01"
              min="0"
              placeholder="kg"
              style={{ maxWidth: 120 }}
              value={valeur}
              onChange={(e) => setValeur(e.target.value)}
            />
          </div>
          <Actions>
            <Btn
              col={nouveau ? 53 : 40}
              qui={['LUMECAV']}
              actif={valeur.trim() !== ''}
              raison="Actif si la quantité est saisie"
              onClick={() => void enregistrer()}
            >
              {editing ? 'Valider' : 'Enregistrer la pesée'}
            </Btn>
            {editing ? (
              <Btn kind="sec" onClick={onAnnuler}>
                Annuler
              </Btn>
            ) : null}
          </Actions>
        </>
      ) : null}
    </Block>
  );
}

function ChecklistBlock({
  l,
  actif,
  corrigeable,
  editing,
  onEdit,
  onAnnuler,
  onDone,
}: {
  l: Ligne;
  actif: boolean;
  corrigeable: boolean;
  editing: boolean;
  onEdit: () => void;
  onAnnuler: () => void;
  onDone: () => void;
}) {
  const hChecklist = useHChecklist();
  const sauvegarde = (l.checklist as Record<string, string> | null) ?? null;
  const [reponses, setReponses] = useState<Record<string, string>>(() =>
    editing && sauvegarde ? { ...sauvegarde } : {},
  );
  const qs = questionsPour(l.nouveau);
  const nouveau = l.nouveau === 'oui';

  async function enregistrer() {
    if (!qs.every(([cle]) => reponses[cle])) return;
    try {
      await hChecklist.mutateAsync({ ligneId: l.id, reponses, correction: editing });
      onDone();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Checklist impossible');
    }
  }

  return (
    <Block ro={!actif} titre="Checklist qualité">
      {qs.map(([cle, label, options, attendu]) => {
        const v = actif ? reponses[cle] : (sauvegarde?.[cle] ?? undefined);
        const manque = actif && !v;
        return (
          <div key={cle} className="row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
            <span className={manque ? 'orange' : undefined}>
              {label}
              {sauvegarde && !editing && v !== attendu ? <span className="ecart"> à revoir</span> : null}
            </span>
            <span className="seg">
              {options.map((o) => (
                <button
                  key={o}
                  type="button"
                  className={v === o ? 'on' : ''}
                  disabled={!actif}
                  onClick={() => setReponses((prev) => ({ ...prev, [cle]: o }))}
                >
                  {o}
                </button>
              ))}
            </span>
          </div>
        );
      })}
      {actif ? (
        <Actions>
          <Btn
            col={nouveau ? 56 : 43}
            qui={['LUMECAV']}
            actif={qs.every(([cle]) => reponses[cle])}
            raison="Actif si toutes les questions ont une réponse"
            onClick={() => void enregistrer()}
          >
            {editing ? 'Valider' : 'Enregistrer la checklist'}
          </Btn>
          {editing ? (
            <Btn kind="sec" onClick={onAnnuler}>
              Annuler
            </Btn>
          ) : null}
        </Actions>
      ) : sauvegarde && corrigeable ? (
        <Actions>
          <Btn kind="sec" col={nouveau ? 56 : 43} qui={['LUMECAV']} onClick={onEdit}>
            Modifier la checklist
          </Btn>
        </Actions>
      ) : null}
    </Block>
  );
}

function SachetsBlock({
  l,
  actif,
  corrigeable,
  editing,
  onEdit,
  onAnnuler,
  onDone,
}: {
  l: Ligne;
  actif: boolean;
  corrigeable: boolean;
  editing: boolean;
  onEdit: () => void;
  onAnnuler: () => void;
  onDone: () => void;
}) {
  const hSachets = useHSachets();
  const [v, setV] = useState<'oui' | 'non' | null>(null);
  const [commentaire, setCommentaire] = useState('');
  const nouveau = l.nouveau === 'oui';
  const valeur = actif ? v : (l.sachets_diff as 'oui' | 'non' | null);

  async function enregistrer() {
    if (!v) return;
    if (v === 'oui' && !commentaire.trim()) {
      toast('Commentaire obligatoire');
      return;
    }
    try {
      await hSachets.mutateAsync({ ligneId: l.id, diff: v, commentaire: commentaire || null, correction: editing });
      onDone();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Impossible');
    }
  }

  return (
    <Block ro={!actif} titre="Sachet par sachet">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span>Différence de qualité entre les sachets fournisseur ?</span>
        <span className="seg">
          <button
            type="button"
            className={valeur === 'oui' ? 'on warn' : ''}
            disabled={!actif}
            onClick={() => setV('oui')}
          >
            oui
          </button>
          <button type="button" className={valeur === 'non' ? 'on' : ''} disabled={!actif} onClick={() => setV('non')}>
            non
          </button>
        </span>
      </div>
      {actif ? (
        <>
          <div className="form" style={{ marginTop: 8 }}>
            <label htmlFor="hSachCom">Commentaire{v === 'oui' ? ' (obligatoire)' : ''}</label>
            <input
              id="hSachCom"
              type="text"
              className={v === 'oui' ? 'next' : undefined}
              value={commentaire}
              onChange={(e) => setCommentaire(e.target.value)}
            />
          </div>
          <Actions>
            <Btn
              col={nouveau ? 57 : 44}
              qui={['LUMECAV']}
              actif={!!v}
              raison="Actif si oui ou non est choisi"
              onClick={() => void enregistrer()}
            >
              {editing ? 'Valider' : 'Enregistrer'}
            </Btn>
            {editing ? (
              <Btn kind="sec" onClick={onAnnuler}>
                Annuler
              </Btn>
            ) : null}
          </Actions>
        </>
      ) : (
        <>
          {l.sachets_com ? (
            <div className="small muted" style={{ marginTop: 6 }}>
              {l.sachets_com}
            </div>
          ) : null}
          {l.sachets_diff && corrigeable ? (
            <Actions>
              <Btn kind="sec" col={nouveau ? 57 : 44} qui={['LUMECAV']} onClick={onEdit}>
                Modifier
              </Btn>
            </Actions>
          ) : null}
        </>
      )}
    </Block>
  );
}

function PhotoBlock({ l, actif, peut, nouveau }: { l: Ligne; actif: boolean; peut: boolean; nouveau: boolean }) {
  const hPhoto = useHPhoto();
  const hValider = useHValiderControle();

  return (
    <Block ro={!actif} titre="Photo">
      <EnAttenteDeLukasz code="LU-20" />
      <FileField
        entity="ligne"
        id={l.id}
        field="photo_produit"
        accept="image/*"
        value={l.photo_produit}
        disabled={!peut || (!actif && !!l.pret_a_produire)}
        label="Prendre la Photo produit ouvert"
        reprendre={l.pret_a_produire ? undefined : 'Reprendre la photo'}
        reprendreCol={nouveau ? 58 : 45}
        reprendreQui={['LUMECAV']}
        onChange={(chemin) => {
          if (!chemin) return;
          void hPhoto.mutateAsync({ ligneId: l.id, photo: chemin });
        }}
      />
      {!nouveau && actif ? (
        <Actions>
          <Btn
            col={45}
            qui={['LUMECAV']}
            actif={!!l.photo_produit}
            raison="Actif seulement si pesée, checklist, question sachets et photo sont faites"
            onClick={() =>
              void hValider
                .mutateAsync({ ligneId: l.id })
                .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'))
            }
          >
            Valider le contrôle qualité
          </Btn>
        </Actions>
      ) : null}
    </Block>
  );
}

function CaracteristiquesBlock({ l, actif }: { l: Ligne; actif: boolean }) {
  const hCaracs = useHCaracteristiques();
  const [valeurs, setValeurs] = useState<Record<string, string>>({});
  const caracteristiques = l.caracteristiques as Record<string, string> | null;

  async function enregistrer() {
    if (!CARACS.every(([cle]) => valeurs[cle]?.trim())) {
      toast('Les 5 champs sont obligatoires');
      return;
    }
    try {
      await hCaracs.mutateAsync({ ligneId: l.id, caracteristiques: valeurs });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Impossible');
    }
  }

  return (
    <Block ro={!actif} titre="Caractéristiques">
      {actif ? (
        <>
          <div className="form">
            {CARACS.map(([cle, label]) => (
              <div key={cle} style={{ display: 'contents' }}>
                <label htmlFor={`hc_${cle}`}>{label}</label>
                <input
                  id={`hc_${cle}`}
                  type="text"
                  className="next"
                  value={valeurs[cle] ?? ''}
                  onChange={(e) => setValeurs((prev) => ({ ...prev, [cle]: e.target.value }))}
                />
              </div>
            ))}
          </div>
          <Actions>
            <Btn col={59} qui={['LUMECAV']} raison="Actif si les 5 champs sont remplis" onClick={() => void enregistrer()}>
              Enregistrer les caractéristiques
            </Btn>
          </Actions>
        </>
      ) : (
        <Kv>
          {CARACS.map(([cle, label]) => (
            <KvLigne key={cle} k={label}>
              {caracteristiques?.[cle] ?? ''}
            </KvLigne>
          ))}
        </Kv>
      )}
    </Block>
  );
}

function NomProposeBlock({
  l,
  nom,
  embedded,
  et,
  navigate,
}: {
  l: Ligne;
  nom: string | null;
  embedded: boolean;
  et: ReturnType<typeof etapeH>;
  navigate: ReturnType<typeof useNavigate>;
}) {
  const hProposerNom = useHProposerNom();

  return (
    <Block ro={!(et === 'O' || et === 6)} titre="Nom proposé">
      {et === 'O' ? (
        !embedded ? (
          <Actions>
            <Btn col={61} qui={['LUMECAV']} onClick={() => navigate(`/noms?ligne=${l.id}`)}>
              Choisir le nom
            </Btn>
          </Actions>
        ) : null
      ) : (
        <Kv>
          <KvLigne k="Nom proposé">
            <b>{nom ?? ''}</b>
          </KvLigne>
          {l.nom_propose_date ? <KvLigne k="Contrôle validé">le {l.nom_propose_date}</KvLigne> : null}
        </Kv>
      )}
      {et === 6 ? (
        <Actions>
          <Btn
            col={62}
            qui={['LUMECAV']}
            onClick={() =>
              void hProposerNom
                .mutateAsync({ ligneId: l.id })
                .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'))
            }
          >
            Valider le contrôle qualité
          </Btn>
        </Actions>
      ) : null}
    </Block>
  );
}
