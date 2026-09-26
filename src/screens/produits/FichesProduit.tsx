import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Actions, Block, Btn, EcranNonVisible, EnAttenteDeLukasz, Field, Form, Kanban, KanbanCard, KanbanCol, Kv, KvLigne, Table, Texte, TitreEcran, Tr, toast } from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import { useAujourdhui } from '@/hooks/horloge';
import { CARACS, STATUTS_FICHE, VARIATIONS } from '@/domain/constants';
import type { StatutFiche } from '@/domain/constants';
import {
  SEUIL_STATUT_ORANGE,
  joursDepuisStatut,
  peutMettreEnLigne,
  prixComplets,
  prixParGramme,
  transitionsFiche,
} from '@/domain/prix';
import type { EtatFiche, EtatPrix, Prix } from '@/domain/prix';
import { idWooDepuisLien } from '@/adapters';
import {
  useCorrigerPrixProposes,
  useCorrigerPrixValides,
  useEnLigne,
  useFicheProduit,
  useFicheRedigee,
  useFichesProduit,
  useLienModifier,
  useNomValide,
  usePhotosOk,
  useProposerPrix,
  useRelancerControle,
  useRelancerVerif,
  useTermine,
  useValiderPrix,
} from '@/hooks/produits';
import type { FicheProduit } from '@/hooks/produits';

/**
 * Screen K, Fiches produit. Spec steps 81 to 93.
 *
 * `renderK` (the kanban) and `renderFicheProduit` (the detail) from the mockup, ported.
 * K's own route (`/produits`) carries no path parameter, unlike C/G/H, so the selected
 * sheet is read from `?ligne=<uuid>` rather than `useParams()`. A `tache.lien` this slice
 * writes (`{route:'/produits', params:{ligne}}`) points here.
 *
 * The mockup's "Noms proposés" tab inside K is screen O, owned by the Reception agent
 * (`/noms`) -- out of this slice's owned paths, so it is not reproduced here; it is reached
 * from the nav instead.
 */
export default function FichesProduit({ embedded }: ScreenProps) {
  const [params, setParams] = useSearchParams();
  const { peutVoir } = useAcces();
  const ligneId = params.get('ligne');

  if (!peutVoir('K')) {
    return (
      <>
        <EcranNonVisible nom="Fiches produit" />
      </>
    );
  }

  if (ligneId) {
    return (
      <FicheDetail
        key={ligneId}
        ligneId={ligneId}
        embedded={embedded}
        onRetour={() => setParams({}, { replace: true })}
      />
    );
  }

  return <VueKanban embedded={embedded} onOuvrir={(id) => setParams({ ligne: id })} />;
}

const SEUIL_ARCHIVE_TERMINE_JOURS = 30;

function VueKanban({ embedded, onOuvrir }: ScreenProps & { onOuvrir: (ligneId: string) => void }) {
  const { data: fiches, isPending } = useFichesProduit();
  // One clock, and it is the database's (wave 4 finding 7). The demo clock is nine days
  // behind the host's, so the wall clock turned every card orange on arrival.
  const aujourdhui = useAujourdhui().data ?? '';

  const visibles = (fiches ?? []).filter((f) => {
    if (f.statut !== 'Terminé') return true;
    return joursDepuisStatut({ statut_depuis: f.statutDepuis }, aujourdhui) <= SEUIL_ARCHIVE_TERMINE_JOURS;
  });

  return (
    <>
      <TitreEcran lettre="K" embedded={embedded} />
      {isPending ? (
        <p className="empty">Chargement...</p>
      ) : (
        <Kanban>
          {STATUTS_FICHE.map((statut) => {
            const cartes = visibles.filter((f) => f.statut === statut);
            return (
              <KanbanCol key={statut} titre={statut} compte={cartes.length}>
                {cartes.length === 0 ? (
                  <div className="cd" style={{ color: '#a3aa9f', fontSize: 11.5 }}>
                    vide
                  </div>
                ) : (
                  cartes.map((f) => <CarteFiche key={f.ligneId} fiche={f} aujourdhui={aujourdhui} onOuvrir={onOuvrir} />)
                )}
              </KanbanCol>
            );
          })}
        </Kanban>
      )}
    </>
  );
}

function CarteFiche({
  fiche,
  aujourdhui,
  onOuvrir,
}: {
  fiche: FicheProduit;
  aujourdhui: string;
  onOuvrir: (ligneId: string) => void;
}) {
  const { ligne } = fiche;
  const nomAffiche =
    ligne.refCbdoo && ligne.refCbdoo !== 'Nom à proposer'
      ? ligne.refCbdoo
      : (ligne.nomPropose?.nom ?? ligne.refFournisseur);
  const jours = joursDepuisStatut({ statut_depuis: fiche.statutDepuis }, aujourdhui);
  const orange = jours >= SEUIL_STATUT_ORANGE && fiche.statut !== 'Terminé';

  return (
    <KanbanCard onClick={() => onOuvrir(fiche.ligneId)}>
      <div className="cid">{nomAffiche}</div>
      <div>
        {ligne.refFournisseur} · Batch {ligne.batch ?? ''}
      </div>
      <div className="cd">
        {ligne.fournisseurNom} · {ligne.commandeId}
      </div>
      <div className="cd">Nom proposé : {ligne.nomPropose?.nom ?? ''}</div>
      <div className="cd">
        {ligne.caracteristiques ? CARACS.map(([cle]) => ligne.caracteristiques?.[cle] ?? '').join(', ') : ''}
      </div>
      <div className="cd">
        <span className="file">{ligne.photoProduit?.split('/').pop() ?? ''}</span>
      </div>
      <div className="cd">{fiche.thread ?? ''}</div>
      <div className={orange ? 'cd orange' : 'cd'}>
        Statut depuis {jours} jour{jours > 1 ? 's' : ''}
      </div>
    </KanbanCard>
  );
}

/* ---------- detail ---------- */

function formatEur(x: number | null | undefined): string {
  if (x == null) return '';
  return x.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' €';
}

function formatEurG(x: number | null): string {
  if (x == null) return '';
  return x.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €/g';
}

function guardArc(id: string, aCible: StatutFiche | EtatPrix, etat: EtatFiche): boolean {
  return transitionsFiche.some((arc) => arc.id === id && arc.sens === 'arriere' && arc.a === aCible && arc.guard(etat));
}

function FicheDetail({
  ligneId,
  embedded,
  onRetour,
}: ScreenProps & { ligneId: string; onRetour: () => void }) {
  const { data: fiche, isPending } = useFicheProduit(ligneId);

  const nomValide = useNomValide();
  const ficheRedigee = useFicheRedigee();
  const lienModifier = useLienModifier();
  const relancerVerif = useRelancerVerif();
  const photosOk = usePhotosOk();
  const proposerPrix = useProposerPrix();
  const corrigerPrixProposes = useCorrigerPrixProposes();
  const validerPrix = useValiderPrix();
  const corrigerPrixValides = useCorrigerPrixValides();
  const enLigne = useEnLigne();
  const termine = useTermine();
  const relancerControle = useRelancerControle();

  const [refInput, setRefInput] = useState('');
  const [lienInput, setLienInput] = useState('');
  const [editLien, setEditLien] = useState(false);
  const [lienCorrInput, setLienCorrInput] = useState('');
  const [prixInput, setPrixInput] = useState<Record<string, string>>({});

  // Deliberately narrow deps: `fiche` gets a new object identity on every background
  // refetch, and depending on it would wipe whatever the person is mid-typing each time
  // TanStack Query revalidates. These only need to reset when the sheet itself changes, or
  // (for prices) when the price state moves on to the next person's turn.
  useEffect(() => {
    if (!fiche) return;
    setRefInput((fiche.ligne.nomPropose?.nom ?? '').toUpperCase());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fiche?.ligneId]);

  useEffect(() => {
    if (!fiche) return;
    const depart: Record<string, string> = {};
    for (const v of VARIATIONS) {
      const val = fiche.prix?.[String(v) as keyof Prix];
      depart[String(v)] = val != null ? String(val) : '';
    }
    setPrixInput(depart);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fiche?.ligneId, fiche?.prixEtat]);

  if (isPending) return <p className="empty">Chargement...</p>;
  if (!fiche) return <p className="empty">Fiche produit introuvable.</p>;

  const { ligne } = fiche;
  const nom = ligne.refCbdoo && ligne.refCbdoo !== 'Nom à proposer' ? ligne.refCbdoo : (ligne.nomPropose?.nom ?? ligne.refFournisseur);
  const idWooApercu = idWooDepuisLien(lienInput);
  const prixSaisis: Prix = Object.fromEntries(
    VARIATIONS.map((v) => [String(v), prixInput[String(v)] === '' ? null : Number(prixInput[String(v)])]),
  );
  const etat: EtatFiche = { statut: fiche.statut, prixEtat: fiche.prixEtat };

  return (
    <>
      {embedded ? null : (
        <div className="hdr">
          <div>
            <h2>
              <span className="let">K · </span>Fiche produit <b>{nom}</b> <span className="pill st">{fiche.statut}</span>
            </h2>
          </div>
          <div className="actions" style={{ margin: 0 }}>
            <Btn kind="sec" onClick={onRetour}>
              Retour au kanban
            </Btn>
          </div>
        </div>
      )}

      <Block ro>
        <Kv>
          <KvLigne k="Réf. Fournisseur">
            {ligne.refFournisseur} · Batch <b>{ligne.batch ?? ''}</b> · {ligne.fournisseurNom} · {ligne.commandeId}
          </KvLigne>
          <KvLigne k="Nom proposé">
            <b>{ligne.nomPropose?.nom ?? ''}</b>{' '}
            <span className="small muted">{ligne.nomPropose?.origine ?? ''}</span>
          </KvLigne>
          <KvLigne k="Caractéristiques">
            {ligne.caracteristiques
              ? CARACS.map(([cle, label]) => `${label} : ${ligne.caracteristiques?.[cle] ?? ''}`).join(' · ')
              : ''}
          </KvLigne>
          <KvLigne k="Photo produit ouvert">
            <span className="file">{ligne.photoProduit?.split('/').pop() ?? ''}</span>
          </KvLigne>
          <KvLigne k="Thread Slack produit">{fiche.thread ?? ''}</KvLigne>
          {ligne.refCbdoo && ligne.refCbdoo !== 'Nom à proposer' ? (
            <KvLigne k="Réf. CBDOO">
              <b>{ligne.refCbdoo}</b>
            </KvLigne>
          ) : null}
          {fiche.lienWp ? (
            <KvLigne k="Lien fiche WordPress">
              {editLien ? (
                <>
                  <Texte
                    next
                    value={lienCorrInput}
                    onChange={(e) => setLienCorrInput(e.target.value)}
                    style={{ minWidth: 'min(320px, 100%)' }}
                  />{' '}
                  <Btn
                    col={84}
                    qui={['Gauthier', 'Lukasz']}
                    onClick={() => {
                      const id = idWooDepuisLien(lienCorrInput);
                      if (!id) {
                        toast('Aucun produit WooCommerce trouvé pour ce lien');
                        return;
                      }
                      lienModifier.mutate([ligneId, lienCorrInput, id] as never, {
                        onSuccess: () => setEditLien(false),
                        onError: (e) => toast(e instanceof Error ? e.message : 'Modification impossible'),
                      });
                    }}
                  >
                    Enregistrer
                  </Btn>{' '}
                  <Btn kind="sec" onClick={() => setEditLien(false)}>
                    Annuler
                  </Btn>
                </>
              ) : (
                <>
                  <a href={fiche.lienWp} target="_blank" rel="noopener noreferrer">
                    {fiche.lienWp}
                  </a>{' '}
                  · ID produit WooCommerce <b>{fiche.idWoo}</b>{' '}
                  {STATUTS_FICHE.indexOf(fiche.statut) < STATUTS_FICHE.indexOf('En ligne') ? (
                    <Btn
                      kind="sec"
                      col={84}
                      qui={['Gauthier', 'Lukasz']}
                      onClick={() => {
                        setLienCorrInput(fiche.lienWp ?? '');
                        setEditLien(true);
                      }}
                    >
                      Modifier le lien
                    </Btn>
                  ) : null}
                </>
              )}
            </KvLigne>
          ) : null}
        </Kv>
      </Block>

      {/* colonne 74 */}
      {fiche.statut === 'Caractéristiques remplies' ? (
        <Block titre="Nom validé">
          <Form>
            <Field label="Réf. CBDOO" htmlFor="kRef">
              <Texte id="kRef" next value={refInput} onChange={(e) => setRefInput(e.target.value)} />
            </Field>
          </Form>
          <Actions>
            <Btn
              col={74}
              qui={['Gauthier', 'Lukasz']}
              actif={refInput.trim() !== ''}
              raison="Actif seulement si la Réf. CBDOO est remplie"
              onClick={() =>
                nomValide.mutate([ligneId, refInput] as never, {
                  onError: (e) => toast(e instanceof Error ? e.message : 'Validation impossible'),
                })
              }
            >
              Nom validé
            </Btn>
          </Actions>
        </Block>
      ) : null}

      {/* colonne 84 */}
      {fiche.statut === 'Nom validé' ? (
        <Block titre="Fiche rédigée">
          <Form>
            <Field label="Lien fiche WordPress" htmlFor="kLien">
              <Texte
                id="kLien"
                next={!idWooApercu}
                value={lienInput}
                placeholder="https://cbdoo.fr/produit/..."
                onChange={(e) => setLienInput(e.target.value)}
              />
            </Field>
            <Field label="ID produit WooCommerce">
              {lienInput ? (
                idWooApercu ? (
                  <b>{idWooApercu}</b>
                ) : (
                  <span className="orange">aucun produit WooCommerce trouvé pour ce lien</span>
                )
              ) : (
                <span className="muted">retrouvé à partir du lien</span>
              )}
            </Field>
          </Form>
          <Actions>
            <Btn
              col={84}
              qui={['Gauthier', 'Lukasz']}
              actif={Boolean(idWooApercu)}
              raison="Actif seulement si le lien est collé et l'ID produit WooCommerce retrouvé"
              onClick={() =>
                ficheRedigee.mutate(
                  { ligneId, lien: lienInput },
                  { onError: (e) => toast(e instanceof Error ? e.message : 'Impossible') },
                )
              }
            >
              Fiche rédigée
            </Btn>
          </Actions>
        </Block>
      ) : null}

      {/* colonne 85 */}
      {fiche.verifIa ? (
        <Block ro titre="Vérification IA de la description">
          <div>
            {fiche.verifIa.points.length === 0 ? (
              <span className="ok">OK</span>
            ) : (
              <span className="ecart">Points signalés : {fiche.verifIa.points.join(', ')}</span>
            )}{' '}
            <span className="small muted">le {fiche.verifIa.date}</span>
          </div>
          {fiche.verifIa.points.length > 0 ? (
            <Actions>
              <Btn
                kind="sec"
                col={85}
                qui={['Gauthier']}
                onClick={() =>
                  relancerVerif.mutate(
                    { ligneId, lien: fiche.lienWp ?? '' },
                    { onError: (e) => toast(e instanceof Error ? e.message : 'Impossible') },
                  )
                }
              >
                Relancer la vérification
              </Btn>
            </Actions>
          ) : null}
        </Block>
      ) : null}

      {/* colonne 86 */}
      {fiche.statut === 'Fiche rédigée' ? (
        <Block titre="Photos">
          <EnAttenteDeLukasz code="LU-20" />
          <Actions>
            <Btn col={86} qui={['Karol', 'Lukasz']} onClick={() => photosOk.mutate([ligneId] as never, { onError: (e) => toast(e instanceof Error ? e.message : 'Impossible') })}>
              Photos OK
            </Btn>
          </Actions>
        </Block>
      ) : null}

      {/* colonnes 87, 88, 89 */}
      {(['Photos OK', 'En ligne', 'Terminé'] as readonly StatutFiche[]).includes(fiche.statut) && fiche.prix !== null ? (
        <Block ro={fiche.prixEtat === 'validé'} titre="Prix de vente">
          <div className="small muted" style={{ marginBottom: 6 }}>
            Catégorie de prix {ligne.categorie ?? ''} · Prix d'achat / g {formatEurG(ligne.prixAchatG)}
          </div>
          <EnAttenteDeLukasz code="LU-17" />
          <Table>
            <Tr>
              {VARIATIONS.map((v) => (
                <th key={v}>{v} g</th>
              ))}
            </Tr>
            <Tr>
              {VARIATIONS.map((v) => {
                const editable =
                  (fiche.prixEtat === 'à proposer') || fiche.prixEtat === 'proposé';
                const valeur = prixInput[String(v)] ?? '';
                const parGramme = prixParGramme(prixSaisis, v);
                return (
                  <td key={v}>
                    {editable ? (
                      <Texte
                        next
                        type="number"
                        step="0.01"
                        style={{ maxWidth: 80 }}
                        value={valeur}
                        onChange={(e) =>
                          setPrixInput((prev) => ({ ...prev, [String(v)]: e.target.value }))
                        }
                      />
                    ) : (
                      formatEur(fiche.prix?.[String(v) as keyof Prix] ?? null)
                    )}
                    <div className="small muted">{parGramme != null ? formatEurG(parGramme) : ''}</div>
                  </td>
                );
              })}
            </Tr>
          </Table>
          <div className="small" style={{ marginTop: 6 }}>
            {fiche.prixEtat === 'à proposer' ? null : fiche.prixEtat === 'proposé' ? (
              <span className="orange">en attente</span>
            ) : (
              <span className="ok">validés</span>
            )}
          </div>
          {fiche.prixEtat === 'à proposer' ? (
            <Actions>
              <Btn
                col={87}
                qui={['Karol']}
                actif={prixComplets(prixSaisis)}
                raison="Actif si chaque variation a un prix"
                onClick={() =>
                  proposerPrix.mutate([ligneId, prixSaisis] as never, {
                    onError: (e) => toast(e instanceof Error ? e.message : 'Impossible'),
                  })
                }
              >
                Valider les prix
              </Btn>
            </Actions>
          ) : null}
          {fiche.prixEtat === 'proposé' ? (
            <Actions>
              <Btn
                col={88}
                qui={['Lukasz']}
                onClick={() =>
                  validerPrix.mutate([ligneId, prixSaisis] as never, {
                    onError: (e) => toast(e instanceof Error ? e.message : 'Impossible'),
                  })
                }
              >
                Valider les prix
              </Btn>{' '}
              {guardArc('k_corriger_prix_proposes', 'à proposer', etat) ? (
                <Btn
                  kind="sec"
                  qui={['Karol', 'Lukasz']}
                  onClick={() =>
                    corrigerPrixProposes.mutate([ligneId] as never, {
                      onError: (e) => toast(e instanceof Error ? e.message : 'Impossible'),
                    })
                  }
                >
                  Corriger cette étape
                </Btn>
              ) : null}
            </Actions>
          ) : null}
          {fiche.prixEtat === 'validé' && guardArc('k_corriger_prix_valides', 'proposé', etat) ? (
            <Actions>
              <Btn
                kind="sec"
                qui={['Lukasz']}
                onClick={() =>
                  corrigerPrixValides.mutate([ligneId] as never, {
                    onError: (e) => toast(e instanceof Error ? e.message : 'Impossible'),
                  })
                }
              >
                Corriger la validation des prix
              </Btn>
            </Actions>
          ) : null}
        </Block>
      ) : null}

      {/* colonne 89 */}
      {fiche.statut === 'Photos OK' ? (
        <Block titre="Mise en ligne">
          <Actions>
            <Btn
              col={89}
              qui={['Karol', 'Lukasz']}
              actif={peutMettreEnLigne({ statut: fiche.statut, prix_etat: fiche.prixEtat })}
              raison="Actif seulement si les prix sont validés"
              onClick={() => enLigne.mutate([ligneId] as never, { onError: (e) => toast(e instanceof Error ? e.message : 'Impossible') })}
            >
              En ligne
            </Btn>
          </Actions>
        </Block>
      ) : null}

      {/* colonne 91 */}
      {fiche.statut === 'En ligne' ? (
        <Block titre="Terminé">
          <Actions>
            <Btn
              col={91}
              qui={['Karol', 'Lukasz']}
              onClick={() =>
                termine.mutate(
                  { ligneId, lien: fiche.lienWp ?? '' },
                  { onError: (e) => toast(e instanceof Error ? e.message : 'Impossible') },
                )
              }
            >
              Terminé
            </Btn>
          </Actions>
        </Block>
      ) : null}

      {/* colonne 92 */}
      {fiche.controle2 ? (
        <Block ro titre="Second contrôle IA de la fiche">
          <div>
            {fiche.controle2.points.length === 0 ? (
              <span className="ok">OK</span>
            ) : (
              <span className="ecart">Points signalés : {fiche.controle2.points.join(', ')}</span>
            )}{' '}
            <span className="small muted">le {fiche.controle2.date}</span>
          </div>
          {fiche.controle2.points.length > 0 ? (
            <Actions>
              <Btn
                kind="sec"
                col={92}
                qui={['Karol']}
                onClick={() =>
                  relancerControle.mutate(
                    { ligneId, lien: fiche.lienWp ?? '' },
                    { onError: (e) => toast(e instanceof Error ? e.message : 'Impossible') },
                  )
                }
              >
                Relancer le contrôle
              </Btn>
            </Actions>
          ) : null}
        </Block>
      ) : null}
    </>
  );
}
