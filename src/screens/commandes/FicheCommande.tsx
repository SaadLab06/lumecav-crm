import { useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Actions,
  Badge,
  Block,
  Btn,
  Check,
  Empty,
  Field,
  FileField,
  Form,
  Hdr,
  Kv,
  KvLigne,
  Pill,
  Select,
  SuiteEtapes,
  Table,
  Texte,
  Tr,
  Zone,
} from '@/components';
import type { ScreenProps } from '@/components';
import { CASES, MOTIFS_AVOIR } from '@/domain/constants';
import { MESSAGE_DEBLOQUE, messageExpedie } from '@/domain/messages';
import { comparaisonsSansDernier, dernierPrixConnu } from '@/domain/prix';
import type { ComparaisonPrix } from '@/domain/prix';
import type { MotifAvoir } from '@/domain/constants';
import { storage } from '@/adapters';
import { ai, MESSAGE_TROP_GROS, mimeDocument, tailleLectureOk } from '@/adapters/ai';
import { useAcces } from '@/lib/acces';
import { useDepot } from '@/lib/depot';
import { colisAttendu } from '@/screens/reception/regles';
import { factureAttendue } from '@/domain/parcours';
import { useAujourdhui } from '@/hooks/horloge';
import { toast } from '@/components/toastStore';
import { usePasRecu } from '@/hooks/reception';
import {
  useAjouterAvoir,
  useAjouterLigneBrouillon,
  useAnnulerCommande,
  useCocherCase,
  useCorrigerExpedition,
  useCorrigerFournisseur,
  useCorrigerLignes,
  useCorrigerLigneBatch,
  useCorrigerPaiement,
  useCorrigerVerif,
  useDateFactureManuelle,
  useDebloquer,
  useDerniersPrix,
  useExpedier,
  useFicheCommande,
  useModifierLigneBrouillon,
  usePayer,
  useReceptionLiee,
  useReceptionsCommande,
  useSignalerProbleme,
  useUploaderFacture,
  useVerifier,
} from '@/hooks/commandes';
import type { Ligne } from '@/hooks/commandes';
import { useFactureLue } from '@/hooks/lecture';
import { TableLignesEdit } from './TableLignesEdit';
import {
  casesActives,
  casesToutesCochees,
  enRetard,
  joursRetard,
  montantNet,
  peutAjouterAvoir,
  peutAnnuler,
  peutCorrigerExpedition,
  peutCorrigerPaiement,
  peutDebloquer,
  peutExpedier,
  peutMarquerPaye,
  peutPasserVerifie,
  peutSignalerProbleme,
  peutUploaderFacture,
} from './regles';
import type { CasesVerification } from './regles';

/**
 * C. Fiche commande. Port of `renderC` / `renderCLignes` / `renderC1` / `renderC2` /
 * `renderC3` / `renderC4`, mockup-v31-renders.js lines 94-262.
 *
 * "Corriger le paiement", "Corriger l'expédition", "Corriger le fournisseur", "Corriger
 * les lignes" and "Corriger la vérification" have no dedicated button in the mockup: they
 * only surface through screen U's generic "Corriger cette étape" control under the
 * Parcours (PLAN.md section 4.2), which is wave 3's build. Until that lands, this screen
 * exposes them directly next to the state they correct, calling the exact same RPCs, so
 * the 5 correction RPCs this slice owns are reachable through some UI today.
 */

interface Probleme {
  enCours?: boolean;
  caseEnCause?: string;
  commentaire?: string;
  date?: string;
  par?: string;
  resolu?: string;
  corrige?: string;
}

function eur(x: number | null): string {
  if (x === null) return '';
  return x.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' €';
}

function kg(x: number | null): string {
  if (x === null) return '';
  return x.toLocaleString('fr-FR');
}

function prixG(x: number | null): string {
  if (x === null) return '';
  return x.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €/g';
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

interface EcartDoubleCheck {
  champ: string;
  devis: number;
  facture: number;
}

/** The mockup's `ouvrir` link on a stored file, outside a `FileField`. */
async function ouvrirFichier(chemin: string | null): Promise<void> {
  if (!chemin) return;
  window.open(await storage.url(chemin), '_blank', 'noopener');
}

/**
 * The `.file` chip of a stored file, drawn as `FileField` draws it: the file name only
 * (columns hold `{entity}/{id}/{field}/{filename}`, src/adapters/storage.ts) and `ouvrir`.
 * A fixture name has no slash and prints unchanged. A path that is not where the CRM puts
 * this field for this order (the order itself, or B1's `nouvelle-` draft) prints whole, so a
 * value written around the upload stands out; the full path is always in the hover title.
 * `ouvrir` only where there is an object to open: a storage path (a fixture or seed name has
 * no slash and nothing behind it), and under `commande/` only for a viewer storage lets read
 * it (A, 0710 app.fichier_lisible).
 */
function ChipFichier({ chemin, cmdId, champ }: { chemin: string; cmdId: string; champ: string }) {
  const { peutVoir } = useAcces();
  const [entite, id, dossier, nom, ...reste] = chemin.split('/');
  const range =
    entite === 'commande' && (id === cmdId || id?.startsWith('nouvelle-')) && dossier === champ && nom && !reste.length;
  const ouvrable = chemin.includes('/') && (entite !== 'commande' || peutVoir('A'));
  return (
    <span className="file" title={chemin}>
      {!chemin.includes('/') ? chemin : range ? nom : chemin}
      {ouvrable ? (
        <button type="button" className="op" onClick={() => void ouvrirFichier(chemin)}>
          ouvrir
        </button>
      ) : null}
    </span>
  );
}

function lireDoubleCheck(brut: string | null): 'OK' | EcartDoubleCheck | null {
  if (!brut) return null;
  if (brut === 'OK' || brut === 'illisible' || brut === 'sans devis') return brut === 'OK' ? 'OK' : null;
  try {
    return JSON.parse(brut) as EcartDoubleCheck;
  } catch {
    return null;
  }
}

export default function FicheCommande({ embedded }: ScreenProps) {
  const { cmdId } = useParams<{ cmdId: string }>();
  const navigate = useNavigate();
  const { peutModifier } = useAcces();
  const fiche = useFicheCommande(cmdId);
  // One clock, and it is the database's (wave 4 finding 7).
  const aujourdhui = useAujourdhui().data ?? '';

  const corrigerFournisseur = useCorrigerFournisseur();
  const corrigerLignes = useCorrigerLignes();
  const ajouterLigne = useAjouterLigneBrouillon();

  if (!cmdId) return <p className="empty">Aucune commande sélectionnée.</p>;
  if (fiche.isPending || !fiche.data) return <p className="empty">Chargement...</p>;

  const { commande: c, avoirs, fournisseur: f } = fiche.data;
  const ro = c.statut === 'Annulée' || !peutModifier('C');
  const probleme = c.probleme as Probleme | null;
  const problemeEnCours = Boolean(probleme?.enCours);
  const retard = enRetard(c.statut, c.livraison_attendue, aujourdhui);
  const netAvoirs = avoirs.map((a) => a.montant ?? 0);
  const fournNom = f?.nom ?? c.fournisseur_lu ?? '';

  return (
    <>
      {!embedded ? (
        <Hdr>
          <div>
            <h2>
              <span className="let">C &middot; </span>Fiche commande <b>{c.id}</b>
            </h2>
            <div className="lead">
              <b style={{ fontSize: 15, color: 'var(--ink)' }}>{fournNom}</b> &middot;{' '}
              <b>{c.montant === null ? 'non lu' : eur(c.montant)}</b>
              {avoirs.length ? (
                <>
                  {' '}
                  &middot; net <b>{eur(montantNet(c.montant, netAvoirs))}</b>
                </>
              ) : null}{' '}
              &middot; <Pill st>{c.statut}</Pill>
              {problemeEnCours ? <Badge>Probl&egrave;me</Badge> : null}
              {retard ? <Badge>Retard {joursRetard(c.livraison_attendue!, aujourdhui)} j</Badge> : null}
              {c.statut === 'Clôturée' && c.date_cloture ? ' · clôturée le ' + fmtDate(c.date_cloture) : null}
            </div>
            <div className="small">
              {c.devis_fichier ? (
                <>
                  {/* Mockup line 1734 puts an "ouvrir" link after the filename (wave 4 C4). */}
                  Devis (fichier){' '}
                  <ChipFichier chemin={c.devis_fichier} cmdId={c.id} champ="devis" />
                </>
              ) : (
                <span className="muted">Pas de Devis (fichier) (commande créée avec la facture)</span>
              )}
              {ro ? (
                <>
                  {' '}
                  &nbsp; <Pill>lecture seule</Pill>
                </>
              ) : null}
            </div>
          </div>
        </Hdr>
      ) : null}

      {/* Wave 11: the person's part of this order is done, and who takes it from here.
          Screen U shows its own copy when this screen is embedded in it. */}
      {!embedded ? <SuiteEtapes id={c.id} /> : null}

      {c.statut === 'Devis reçu' && (!c.fournisseur_valide || !c.lignes_validees) ? (
        <div className="note">
          fournisseur ou lignes pas encore validés
          {!ro ? (
            <>
              {' '}
              <a
                style={{ cursor: 'pointer', textDecoration: 'underline' }}
                onClick={() => navigate('/parcours/nouvelle?cmdId=' + c.id)}
              >
                Reprendre la création
              </a>
            </>
          ) : null}
        </div>
      ) : null}

      {c.statut === 'Devis reçu' && !ro ? (
        <div className="small" style={{ marginBottom: 8 }}>
          {c.fournisseur_valide ? (
            <a
              style={{ cursor: 'pointer', textDecoration: 'underline', marginRight: 12 }}
              onClick={() => void corrigerFournisseur.mutateAsync(c.id)}
            >
              Corriger le fournisseur
            </a>
          ) : null}
          {c.lignes_validees ? (
            <a
              style={{ cursor: 'pointer', textDecoration: 'underline' }}
              onClick={() => void corrigerLignes.mutateAsync(c.id)}
            >
              Corriger les lignes
            </a>
          ) : null}
        </div>
      ) : null}

      <BlocLignes cmdId={c.id} />

      {/* C1 Vérification */}
      {!ro ? <BlocVerification cmdId={c.id} /> : null}

      {/* C2 Paiement */}
      {!ro ? <BlocPaiement cmdId={c.id} /> : null}

      {/* C4 Facture, avant C3 comme dans le mockup */}
      <BlocFacture cmdId={c.id} />

      {/* C3 Expédition */}
      <BlocExpedition cmdId={c.id} />

      {c.statut === 'Devis reçu' && !c.lignes_validees && !ro ? (
        <Actions>
          <Btn kind="sec" qui={['Lukasz']} col={6} onClick={() => ajouterLigne.mutate(c.id)}>
            Ajouter une ligne
          </Btn>
        </Actions>
      ) : null}
    </>
  );
}

/*
 * The blocks below are `renderCLignes`, `renderC1`, `renderC2`, `renderC4` and `renderC3`.
 * Screen C stacks them; screen U's `renderEtapeU` (mockup lines 2642 to 2647) shows exactly
 * one per step. Each takes the order id and reads the same `useFicheCommande` query the
 * page does, so both screens render one implementation from one cache entry. `ro` is the
 * page's own rule, which is also what the mockup hands `renderCLignes` from U.
 */

/** `renderCLignes`, mockup line 1705. */
export function BlocLignes({ cmdId }: { cmdId: string }) {
  const { peutModifier } = useAcces();
  const fiche = useFicheCommande(cmdId);
  const corrigerLigneBatch = useCorrigerLigneBatch();
  const modifierLigne = useModifierLigneBrouillon();
  const pasRecu = usePasRecu();

  if (!fiche.data) return null;
  const { commande: c, lignes } = fiche.data;
  const ro = c.statut === 'Annulée' || !peutModifier('C');

  return (
    <Block ro={ro} titre="Lignes produits">
      {/* The DB only accepts draft writes before "Valider les lignes" (0712). `mutate`: a
          refused write is toasted and the order reloaded by the hook itself (F8). */}
      {c.statut === 'Devis reçu' && !c.lignes_validees && !ro ? (
        <TableLignesEdit
          lignes={lignes}
          onChamp={(l, patch) => modifierLigne.mutate({ id: l.id, cmdId: c.id, champs: patch })}
        />
      ) : (
        <TableLignesRecap
          lignes={lignes}
          statut={c.statut}
          ro={ro}
          onCorriger={(l, champ, valeur) => {
            // A blur with nothing changed writes nothing (an empty Réf. CBDOO would lock the line).
            const v = valeur.trim();
            if (v === (l[champ] ?? '') || (!v && !l[champ])) return;
            void corrigerLigneBatch
              .mutateAsync({ ligneId: l.id, cmdId: c.id, champ, valeur: v })
              .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'));
          }}
          onPasRecu={(l) =>
            void pasRecu
              .mutateAsync({ ligneId: l.id })
              .then((statut) => toast(l.ref_fournisseur + ' : Pas reçu' + (statut === 'Clôturée' ? '. Commande Clôturée' : '')))
              .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'))
          }
        />
      )}
    </Block>
  );
}

/** `renderC1`, mockup line 1753: the "Vérification IA" block and the four cases. */
export function BlocVerification({ cmdId }: { cmdId: string }) {
  const navigate = useNavigate();
  const { peutModifier } = useAcces();
  const fiche = useFicheCommande(cmdId);
  // Only an order validated before 0734 lacks the frozen `dernier` and needs the old derivation.
  const itemsPrix = ((fiche.data?.commande.comparaisons as { prix?: ComparaisonPrix[] } | null)?.prix ?? []);
  const derniers = useDerniersPrix(fiche.data?.commande, comparaisonsSansDernier(itemsPrix));

  const cocherCase = useCocherCase();
  const verifier = useVerifier();
  const corrigerVerif = useCorrigerVerif();
  const signaler = useSignalerProbleme();
  const debloquer = useDebloquer();
  const annuler = useAnnulerCommande();

  // Mockup line 1780 renders this as an inline `.note`, not as a toast (wave 4 C2). The
  // trailing period is the mockup's own.
  const [noteSignal, setNoteSignal] = useState(false);
  const [signalOuvert, setSignalOuvert] = useState(false);
  const [signalCase, setSignalCase] = useState('prix');
  const [signalCommentaire, setSignalCommentaire] = useState('');
  const [corrigeTexte, setCorrigeTexte] = useState('');

  if (!fiche.data) return null;
  const { commande: c } = fiche.data;
  const ro = c.statut === 'Annulée' || !peutModifier('C');
  const probleme = c.probleme as Probleme | null;
  const problemeEnCours = Boolean(probleme?.enCours);
  const casesOk = casesToutesCochees(c.cases as CasesVerification);

  async function verifierCommande() {
    try {
      await verifier.mutateAsync(c.id);
      toast(c.id + ' : Vérifié');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Vérification impossible');
    }
  }

  async function envoyerSignal() {
    if (!signalCommentaire.trim()) {
      setNoteSignal(true);
      return;
    }
    try {
      await signaler.mutateAsync({ cmdId: c.id, caseEnCause: signalCase, commentaire: signalCommentaire });
      toast('Problème signalé, badge Problème, tâche dans le Mon poste de Lukasz');
      setSignalOuvert(false);
      setSignalCommentaire('');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Signalement impossible');
    }
  }

  async function debloquerCommande() {
    try {
      await debloquer.mutateAsync({ cmdId: c.id, corrige: corrigeTexte });
      toast(MESSAGE_DEBLOQUE);
      setCorrigeTexte('');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Déblocage impossible');
    }
  }

  async function annulerCommande() {
    if (!window.confirm('Annuler la commande ' + c.id + ' ? Elle sera archivée.')) return;
    try {
      await annuler.mutateAsync(c.id);
      toast(c.id + ' annulée et archivée, tâche dans le Mon poste de Karol');
      navigate('/commandes');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Annulation impossible');
    }
  }

  return (
    <>
      <Block ro titre="Vérification IA">
        {!c.lignes_validees || !c.comparaisons ? (
          <Empty>
            {c.lignes_validees
              ? "Commande importée de l'historique : pas de comparaisons enregistrées."
              : 'Les 3 comparaisons sont calculées au clic Valider des lignes.'}
          </Empty>
        ) : (
          <ComparaisonsIA comparaisons={c.comparaisons as Record<string, unknown>} derniers={derniers.data} />
        )}
      </Block>

      <Block centre ro={c.statut !== 'Devis reçu'} titre="Vérification">
        {c.lignes_validees && c.comparaisons ? (
          <>
            {CASES.map(([cle, label]) => {
              const cases = (c.cases as CasesVerification) ?? {};
              const coche = cases[cle]?.coche === true;
              const actif = casesActives(c.statut, problemeEnCours, c.lignes_validees) && !ro;
              return (
                <Check
                  key={cle}
                  label={label}
                  next={actif && !coche}
                  checked={coche}
                  disabled={!actif}
                  onChange={(e) =>
                    void cocherCase.mutateAsync({ cmdId: c.id, cle, val: e.target.checked })
                  }
                />
              );
            })}
          </>
        ) : null}

        {c.statut === 'Devis reçu' ? (
          <>
            {problemeEnCours ? (
              <>
                <div className="note">
                  <b>Problème signalé</b> par {probleme?.par} le {fmtDate(probleme?.date)} &middot; case en cause :{' '}
                  <b>{probleme?.caseEnCause}</b> &middot; commentaire : {probleme?.commentaire}
                </div>
                <div className="small">
                  <a style={{ cursor: 'pointer', textDecoration: 'underline' }} onClick={() => navigate('/fournisseurs')}>
                    Fiche fournisseur
                  </a>
                </div>
                <Form>
                  <Field label="Ce qui a été corrigé">
                    <Texte next value={corrigeTexte} onChange={(e) => setCorrigeTexte(e.target.value)} />
                  </Field>
                </Form>
              </>
            ) : null}

            {signalOuvert ? (
              <Block className="signal" titre="Signaler un problème">
                <Form>
                  <Field label="Case en cause">
                    <select value={signalCase} onChange={(e) => setSignalCase(e.target.value)}>
                      {CASES.map(([cle, label]) => (
                        <option key={cle} value={cle}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Commentaire (obligatoire)">
                    <Zone next value={signalCommentaire} onChange={(e) => setSignalCommentaire(e.target.value)} />
                  </Field>
                </Form>
                {noteSignal ? <div className="note">Commentaire obligatoire.</div> : null}
                <Actions>
                  <Btn qui={['Lukasz', 'Karol']} col={9} onClick={() => void envoyerSignal()}>
                    Envoyer
                  </Btn>
                  <Btn kind="sec" onClick={() => setSignalOuvert(false)}>
                    Fermer
                  </Btn>
                </Actions>
              </Block>
            ) : null}

            <Actions>
              <Btn
                qui={['Lukasz', 'Karol']}
                col={9}
                actif={peutPasserVerifie(c.statut, casesOk, problemeEnCours, c.lignes_validees)}
                raison={problemeEnCours ? "Désactivé jusqu'à Débloquer" : 'Actif seulement si les 4 cases sont cochées'}
                onClick={() => void verifierCommande()}
              >
                Passer en Vérifié
              </Btn>
              <Btn
                kind="sec"
                qui={['Lukasz', 'Karol']}
                col={9}
                actif={peutSignalerProbleme(c.statut, casesOk, problemeEnCours, c.lignes_validees)}
                raison={problemeEnCours ? "Désactivé jusqu'à Débloquer" : "Actif si au moins une case n'est pas cochée"}
                onClick={() => setSignalOuvert(true)}
              >
                Signaler un problème
              </Btn>
              <Btn
                qui={['Lukasz']}
                col={10}
                actif={peutDebloquer(problemeEnCours)}
                raison="Actif seulement si Problème signalé en cours"
                onClick={() => void debloquerCommande()}
              >
                Débloquer
              </Btn>
              <Btn
                kind="danger"
                qui={['Lukasz']}
                col={10}
                actif={peutAnnuler(c.statut)}
                onClick={() => void annulerCommande()}
              >
                Annuler la commande
              </Btn>
            </Actions>
            {probleme && !problemeEnCours ? (
              <div className="small muted" style={{ marginTop: 8 }}>
                Problème résolu le {fmtDate(probleme.resolu)}.
              </div>
            ) : null}
          </>
        ) : c.statut === 'Vérifié' ? (
          <Actions>
            <Btn
              kind="danger"
              qui={['Lukasz']}
              col={10}
              actif={peutAnnuler(c.statut)}
              onClick={() => void annulerCommande()}
            >
              Annuler la commande
            </Btn>
            <Btn
              kind="sec"
              qui={['Karol', 'Lukasz']}
              col={9}
              onClick={() => void corrigerVerif.mutateAsync(c.id)}
            >
              Corriger la vérification
            </Btn>
          </Actions>
        ) : null}
      </Block>
    </>
  );
}

/** `renderC2`, mockup line 1798. */
export function BlocPaiement({ cmdId }: { cmdId: string }) {
  const fiche = useFicheCommande(cmdId);
  const receptionLiee = useReceptionLiee(cmdId);
  const aujourdhui = useAujourdhui().data ?? '';
  const payer = usePayer();
  const corrigerPaiement = useCorrigerPaiement();

  const [preuveVirement, setPreuveVirement] = useState<string | null>(null);
  const [datePaiementSaisie, setDatePaiement] = useState<string | null>(null);

  if (!fiche.data) return null;
  const { commande: c, fournisseur: f } = fiche.data;
  const retard = enRetard(c.statut, c.livraison_attendue, aujourdhui);
  // The date field defaults to the simulated today and is overridden by hand.
  const datePaiement = datePaiementSaisie ?? aujourdhui;
  const recLiee = receptionLiee.data ?? false;

  async function payerCommande() {
    if (!preuveVirement) return;
    try {
      await payer.mutateAsync({ cmdId: c.id, datePaiement, preuveVirement });
      toast(c.id + ' : Payé.');
      setPreuveVirement(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Paiement impossible');
    }
  }

  return (
    <Block ro={!(c.statut === 'Devis reçu' || c.statut === 'Vérifié')} titre="Paiement">
      <Kv>
        <KvLigne k="Montant">{c.montant === null ? <span className="ecart">Montant non lu</span> : eur(c.montant)}</KvLigne>
        <KvLigne k="IBAN de référence">{f?.iban}</KvLigne>
        <KvLigne k="Statut commande">{c.statut}</KvLigne>
      </Kv>

      {c.statut === 'Devis reçu' || c.statut === 'Vérifié' ? (
        <>
          <Form>
            <Field label="Date paiement">
              <input type="date" value={datePaiement} onChange={(e) => setDatePaiement(e.target.value)} />
            </Field>
            <Field label="Preuve de virement">
              <FileField
                entity="commande"
                id={c.id}
                field="preuve_virement"
                accept="application/pdf,image/*"
                value={preuveVirement}
                onChange={setPreuveVirement}
                label="Déposer la preuve de virement (PDF ou capture)"
                next={c.statut === 'Vérifié'}
              />
            </Field>
          </Form>
          <Actions>
            <Btn
              qui={['Lukasz', 'Karol']}
              col={13}
              actif={peutMarquerPaye(c.statut, Boolean(preuveVirement))}
              raison={
                c.statut !== 'Vérifié'
                  ? 'Actif seulement si Statut commande = Vérifié'
                  : 'Actif seulement si la Preuve de virement est chargée'
              }
              onClick={() => void payerCommande()}
            >
              Marquer comme payé
            </Btn>
          </Actions>
        </>
      ) : c.date_paiement ? (
        <>
          <Kv>
            <KvLigne k="Date paiement">
              {fmtDate(c.date_paiement)}, payé par {c.paye_par}
            </KvLigne>
            <KvLigne k="Preuve de virement">
              {c.preuve_virement ? <ChipFichier chemin={c.preuve_virement} cmdId={c.id} champ="preuve_virement" /> : null}
            </KvLigne>
            <KvLigne k="Livraison attendue">
              <span className={retard ? 'orange' : undefined}>
                {fmtDate(c.livraison_attendue)}
                {retard ? ` (${joursRetard(c.livraison_attendue!, aujourdhui)} j de retard)` : ''}
              </span>
            </KvLigne>
          </Kv>
          {c.statut === 'Payé' ? (
            <div className="note" style={{ marginTop: 14, fontSize: 16, padding: '12px 14px' }}>
              <b>Il faut que tu transmettes l&apos;information au fournisseur.</b>
            </div>
          ) : null}
          {peutCorrigerPaiement(c.statut, recLiee) ? (
            <Actions>
              <Btn kind="sec" qui={['Karol', 'Lukasz']} col={13} onClick={() => void corrigerPaiement.mutateAsync(c.id)}>
                Corriger le paiement
              </Btn>
            </Actions>
          ) : null}
        </>
      ) : null}
    </Block>
  );
}

/** `renderC4`, mockup line 1829: invoice, double check and avoirs. */
export function BlocFacture({ cmdId }: { cmdId: string }) {
  const { peutModifier } = useAcces();
  const fiche = useFicheCommande(cmdId);
  const aujourdhui = useAujourdhui().data ?? '';
  const uploaderFacture = useUploaderFacture();
  // `ai.reel` (VITE_AI_DRIVER=n8n): a real file, stored and read at step 20 (src/hooks/lecture.ts).
  const factureLue = useFactureLue();
  const dateFactureManuelle = useDateFactureManuelle();
  const ajouterAvoir = useAjouterAvoir();

  const [factureReelle, setFactureReelle] = useState<File | null>(null);
  const inputFacture = useRef<HTMLInputElement>(null);
  const [factureVariante, setFactureVariante] = useState<'conforme' | 'ecart' | 'illisible' | null>(null);
  const [dateFactureSaisie, setDateFactureSaisie] = useState('');
  const [avoirOuvert, setAvoirOuvert] = useState(false);
  const [avoirFichier, setAvoirFichier] = useState<string | null>(null);
  const [avoirMontant, setAvoirMontant] = useState('');
  const [avoirMotif, setAvoirMotif] = useState<MotifAvoir>('écart facture');
  const [avoirDateSaisie, setAvoirDate] = useState<string | null>(null);
  const [pickerFacture, setPickerFacture] = useState(false);
  // Mockup line 1867 renders this as an inline `.note`, not as a toast (wave 4 C2).
  const [noteAvoir, setNoteAvoir] = useState(false);
  const depotFacture = useDepot(choisirFactureReelle, ai.reel && !factureLue.isPending);

  if (!fiche.data) return null;
  const { commande: c, lignes, avoirs, fournisseur: f } = fiche.data;
  const ro = c.statut === 'Annulée' || !peutModifier('C');
  // The date field defaults to the simulated today and is overridden by hand.
  const avoirDate = avoirDateSaisie ?? aujourdhui;
  const netAvoirs = avoirs.map((a) => a.montant ?? 0);
  const fournNom = f?.nom ?? c.fournisseur_lu ?? '';

  async function uploaderFactureAction() {
    if (ai.reel) {
      if (!factureReelle) return;
      try {
        // useFactureLue gives the stored copy its unique name (src/hooks/lecture.ts).
        const { illisible, sansDate } = await factureLue.mutateAsync({ cmdId: c.id, fichier: factureReelle });
        if (illisible) toast('Lecture impossible : saisir la Date facture à la main');
        else if (sansDate) toast('Date facture non lue : la saisir à la main');
        setFactureReelle(null);
      } catch (e) {
        // The file stays chosen, so a second click (after a step-up or an outage of the
        // reading service, say) sends it again. A thrown read has recorded nothing.
        toast(e instanceof Error ? e.message : 'Envoi impossible');
      }
      return;
    }
    if (!factureVariante) return;
    try {
      await uploaderFacture.mutateAsync({ cmdId: c.id, variante: factureVariante });
      setFactureVariante(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Envoi impossible');
    }
  }

  /** Same checks as NouvelleCommande's `choisirFichierReel`, before anything is stored or read. */
  function choisirFactureReelle(f: File) {
    if (!mimeDocument(f)) {
      setFactureReelle(null);
      toast('Format non pris en charge : PDF, JPEG, PNG ou WebP');
      return;
    }
    if (!tailleLectureOk(f)) {
      setFactureReelle(null);
      toast(MESSAGE_TROP_GROS);
      return;
    }
    setFactureReelle(f);
  }

  async function ajouterAvoirAction() {
    const montant = Number(avoirMontant);
    if (!avoirFichier || !montant) {
      setNoteAvoir(true);
      return;
    }
    try {
      await ajouterAvoir.mutateAsync({ cmdId: c.id, fichier: avoirFichier, montant, motif: avoirMotif, date: avoirDate });
      toast('Avoir ajouté, montant net recalculé');
      setAvoirOuvert(false);
      setAvoirFichier(null);
      setAvoirMontant('');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Ajout impossible');
    }
  }

  const nomFournisseurPropre = fournNom.replace(/\s+/g, '');
  const nomsFacture: Record<'conforme' | 'ecart' | 'illisible', string> = {
    conforme: `Facture_${nomFournisseurPropre}.pdf`,
    ecart: `Facture_${nomFournisseurPropre}_ecart.pdf`,
    illisible: 'facture_floue.jpg',
  };
  const present =
    c.mode !== 'Facture'
      ? lignes.length && lignes.every((l) => l.facture_presente === 'Oui')
        ? 'Oui'
        : lignes.some((l) => l.facture_presente === 'Non')
          ? 'Non'
          : ''
      : 'Oui';

  // Step 21's date. None stored on an unreadable invoice, nor (0721) after a read that found
  // lines but no date: c_date_facture_manuelle takes a hand-typed one in both cases.
  const dateFacture = c.date_facture ? (
    fmtDate(c.date_facture)
  ) : (
    <>
      <span className="orange">{c.double_check === 'illisible' ? 'lecture impossible' : 'date non lue'}</span>
      {peutUploaderFacture(c.statut) && !ro ? (
        <>
          {' '}
          <input
            type="date"
            value={dateFactureSaisie}
            onChange={(e) => setDateFactureSaisie(e.target.value)}
            onBlur={() =>
              dateFactureSaisie &&
              void dateFactureManuelle
                .mutateAsync({ cmdId: c.id, date: dateFactureSaisie })
                .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Saisie impossible'))
            }
          />
        </>
      ) : null}
    </>
  );

  return (
    <Block ro={!(peutUploaderFacture(c.statut) && !ro)} titre="Facture">
      {factureAttendue(c) ? (
        <div className="note">
          <b>Commande clôturée, facture manquante.</b> La facture peut arriver jusqu&apos;à deux semaines après la
          réception : à déposer ici dès qu&apos;elle est là.
        </div>
      ) : null}

      {c.mode === 'Facture' ? (
        <Kv>
          <KvLigne k="Facture présente">Oui</KvLigne>
          <KvLigne k="Facture (fichier)">
            {c.facture_fichier ? <ChipFichier chemin={c.facture_fichier} cmdId={c.id} champ="facture" /> : null}
          </KvLigne>
          {/* commande_lisible hides both columns from a viewer without A: blank, not "date non lue". */}
          <KvLigne k="Date facture">{c.facture_fichier ? dateFacture : null}</KvLigne>
        </Kv>
      ) : (
        <>
          <Kv>
            <KvLigne k="Facture présente">{present}</KvLigne>
            {c.facture_fichier ? (
              <>
                <KvLigne k="Facture (fichier)">
                  <ChipFichier chemin={c.facture_fichier} cmdId={c.id} champ="facture" />
                </KvLigne>
                <KvLigne k="Date facture">{dateFacture}</KvLigne>
              </>
            ) : null}
          </Kv>

          {peutUploaderFacture(c.statut) && !ro ? (
            <>
              {/* Mockup line 1845 calls `upload()`: one `.drop` button, and the `.picker`
                  only opens when it is clicked (wave 4 C5). */}
              <div style={{ marginTop: 10 }}>
                <div className="up" {...depotFacture.props}>
                  {ai.reel ? (
                    <>
                      <input
                        ref={inputFacture}
                        type="file"
                        accept="application/pdf,image/jpeg,image/png,image/webp"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) choisirFactureReelle(f);
                        }}
                      />
                      {factureReelle ? (
                        <>
                          <span className="file">{factureReelle.name}</span>{' '}
                          <button
                            type="button"
                            className="lnk"
                            disabled={factureLue.isPending}
                            onClick={() => inputFacture.current?.click()}
                          >
                            changer
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className={depotFacture.survol ? 'drop next' : 'drop'}
                          onClick={() => inputFacture.current?.click()}
                        >
                          Déposer la facture (PDF ou photo)
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      {factureVariante ? (
                        <>
                          <span className="file">{nomsFacture[factureVariante]}</span>{' '}
                          <button type="button" className="lnk" onClick={() => setPickerFacture(true)}>
                            changer
                          </button>
                        </>
                      ) : (
                        <button type="button" className="drop" onClick={() => setPickerFacture(true)}>
                          Déposer la facture (PDF ou photo)
                        </button>
                      )}
                      {pickerFacture ? (
                        <div className="picker">
                          {(['conforme', 'ecart', 'illisible'] as const).map((v) => (
                            <button
                              key={v}
                              type="button"
                              className="pf"
                              onClick={() => {
                                setFactureVariante(v);
                                setPickerFacture(false);
                              }}
                            >
                              {nomsFacture[v]}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </>
                  )}
                </div>
                {factureLue.isPending ? (
                  <p className="wait" style={{ marginTop: 10 }}>
                    Lecture en cours...
                  </p>
                ) : null}
              </div>
              <Actions>
                <Btn
                  qui={['Lukasz', 'Karol']}
                  col={20}
                  actif={Boolean(ai.reel ? factureReelle : factureVariante) && !factureLue.isPending}
                  raison={c.facture_fichier ? "Charger un fichier d'abord" : 'Actif dès Statut commande = Payé, avec un fichier chargé'}
                  onClick={() => void uploaderFactureAction()}
                >
                  {c.facture_fichier ? 'Remplacer la facture' : 'Uploader la facture'}
                </Btn>
              </Actions>
            </>
          ) : c.statut !== 'Clôturée' && c.statut !== 'Annulée' ? (
            // Mockup line 1848: the button stays, disabled, carrying its reason. Removing
            // it removed the explanation with it (wave 4 C1).
            <Actions>
              <Btn
                qui={['Lukasz', 'Karol']}
                col={20}
                actif={false}
                raison="Actif dès Statut commande = Payé, jusqu'à Clôturée"
              >
                Uploader la facture
              </Btn>
            </Actions>
          ) : null}

          {c.facture_fichier && c.double_check && c.double_check !== 'illisible' && c.double_check !== 'sans devis' ? (
            <>
              <h3 style={{ marginTop: 12 }}>Double check facture / devis</h3>
              <Table>
                <Tr>
                  <th>Réf. Fournisseur</th>
                  <th>Quantité commandée (kg)</th>
                  <th>Prix d&apos;achat / g</th>
                  <th>Résultat</th>
                </Tr>
                {lignes.map((l) => {
                  const d = lireDoubleCheck(l.double_check);
                  if (d === 'OK') {
                    return (
                      <Tr key={l.id} etat="vert">
                        <td>{l.ref_fournisseur}</td>
                        <td>{kg(l.quantite_kg)}</td>
                        <td>{prixG(l.prix_achat_g)}</td>
                        <td className="ok">OK</td>
                      </Tr>
                    );
                  }
                  if (d) {
                    return (
                      <Tr key={l.id} etat="orange">
                        <td>
                          {l.ref_fournisseur}
                          {d.champ.startsWith('Quantité') ? <span className="ecart"> facture : {kg(d.facture)}</span> : null}
                        </td>
                        <td>
                          {kg(l.quantite_kg)}
                          {d.champ.startsWith('Quantité') ? '' : null}
                        </td>
                        <td>
                          {prixG(l.prix_achat_g)}
                          {d.champ.startsWith('Prix') ? <span className="ecart"> facture : {prixG(d.facture)}</span> : null}
                        </td>
                        <td className="ecart">
                          écart <span className="small">({d.champ})</span>
                        </td>
                      </Tr>
                    );
                  }
                  return (
                    <Tr key={l.id}>
                      <td>{l.ref_fournisseur}</td>
                      <td>{kg(l.quantite_kg)}</td>
                      <td>{prixG(l.prix_achat_g)}</td>
                      <td className="muted">pas de double check</td>
                    </Tr>
                  );
                })}
              </Table>
            </>
          ) : null}
        </>
      )}

      <h3 style={{ marginTop: 14 }}>Avoirs</h3>
      {avoirs.length ? (
        <>
          <Table>
            <Tr>
              <th>Avoir (fichier)</th>
              <th>Montant</th>
              <th>Motif</th>
              <th>Date</th>
            </Tr>
            {avoirs.map((a) => (
              <Tr key={a.id}>
                <td>{a.fichier ? <ChipFichier chemin={a.fichier} cmdId={c.id} champ="avoir" /> : null}</td>
                <td>{eur(a.montant)}</td>
                <td>{a.motif}</td>
                <td>{fmtDate(a.date)}</td>
              </Tr>
            ))}
          </Table>
          <div style={{ marginTop: 6 }}>
            Montant net : <b>{eur(montantNet(c.montant, netAvoirs))}</b>
          </div>
        </>
      ) : (
        <div className="small muted">Aucun avoir.</div>
      )}

      {avoirOuvert ? (
        <Block titre="Ajouter un avoir">
          <Form>
            <Field label="Fichier">
              <FileField
                entity="commande"
                id={c.id}
                field="avoir"
                accept="application/pdf,image/*"
                value={avoirFichier}
                onChange={setAvoirFichier}
                label="Déposer l'avoir (PDF ou photo)"
              />
            </Field>
            <Field label="Montant">
              <input type="number" step="0.01" placeholder="€" value={avoirMontant} onChange={(e) => setAvoirMontant(e.target.value)} />
            </Field>
            <Field label="Motif">
              <Select options={MOTIFS_AVOIR} value={avoirMotif} onChange={(e) => setAvoirMotif(e.target.value as MotifAvoir)} />
            </Field>
            <Field label="Date">
              <input type="date" value={avoirDate} onChange={(e) => setAvoirDate(e.target.value)} />
            </Field>
          </Form>
          {noteAvoir ? <div className="note">Fichier et montant obligatoires.</div> : null}
          <Actions>
            <Btn qui={['Lukasz', 'Karol']} col={23} onClick={() => void ajouterAvoirAction()}>
              Ajouter
            </Btn>
            <Btn kind="sec" onClick={() => setAvoirOuvert(false)}>
              Fermer
            </Btn>
          </Actions>
        </Block>
      ) : !ro ? (
        <Actions>
          <Btn
            kind="sec"
            qui={['Lukasz', 'Karol']}
            col={23}
            actif={peutAjouterAvoir(c.statut)}
            raison="Actif dès Statut commande = Payé"
            onClick={() => setAvoirOuvert(true)}
          >
            Ajouter un avoir
          </Btn>
        </Actions>
      ) : null}
    </Block>
  );
}

/** `renderC3`, mockup line 1810. */
export function BlocExpedition({ cmdId }: { cmdId: string }) {
  const navigate = useNavigate();
  const { peutModifier } = useAcces();
  const fiche = useFicheCommande(cmdId);
  const receptions = useReceptionsCommande(cmdId);
  const aujourdhui = useAujourdhui().data ?? '';
  const expedier = useExpedier();
  const corrigerExpedition = useCorrigerExpedition();

  const [tracking, setTracking] = useState('');
  const [trackingCapture, setTrackingCapture] = useState<string | null>(null);

  if (!fiche.data) return null;
  const { commande: c } = fiche.data;
  const ro = c.statut === 'Annulée' || !peutModifier('C');
  const retard = enRetard(c.statut, c.livraison_attendue, aujourdhui);
  const recs = receptions.data ?? [];
  const peutExp = peutExpedier(c.statut) && !ro;

  async function expedierCommande() {
    try {
      await expedier.mutateAsync({ cmdId: c.id, tracking: tracking || null, trackingCapture });
      toast(messageExpedie(c.id));
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Expédition impossible');
    }
  }

  return (
    <Block ro={!peutExp} titre="Expédition">
      {c.statut === 'Devis reçu' || c.statut === 'Vérifié' || c.statut === 'Annulée' ? null : (
        <>
          <Kv>
            <KvLigne k="Livraison attendue">
              <span className={retard ? 'orange' : undefined}>{fmtDate(c.livraison_attendue)}</span>
            </KvLigne>
            {peutExp ? (
              <>
                <KvLigne k="Tracking (optionnel)">
                  <Texte value={tracking} onChange={(e) => setTracking(e.target.value)} style={{ minWidth: 'min(220px, 100%)' }} />
                </KvLigne>
                <KvLigne k="Tracking (capture, optionnel)">
                  <FileField
                    entity="commande"
                    id={c.id}
                    field="tracking_capture"
                    accept="application/pdf,image/*"
                    value={trackingCapture}
                    onChange={setTrackingCapture}
                    label="Déposer une capture"
                  />
                </KvLigne>
              </>
            ) : (
              <>
                <KvLigne k="Tracking">
                  {c.tracking || <span className="muted">aucun</span>}
                  {c.tracking_capture ? (
                    <ChipFichier chemin={c.tracking_capture} cmdId={c.id} champ="tracking_capture" />
                  ) : null}
                </KvLigne>
                {c.expedie_le ? (
                  <KvLigne k="Expédié">
                    le {fmtDate(c.expedie_le)} par {c.expedie_par}
                  </KvLigne>
                ) : null}
                {/* Mockup line 1824: every parcel linked to the order, each opening its
                    reception, with its date (wave 6 W6-3). */}
                {recs.length > 0 ? (
                  <KvLigne k="Réceptions">
                    {recs.map((r, i) => (
                      <span key={r.id}>
                        {i > 0 ? ', ' : null}
                        <a
                          style={{ cursor: 'pointer', textDecoration: 'underline' }}
                          onClick={() => navigate('/receptions/' + r.id)}
                        >
                          {r.id}
                        </a>{' '}
                        ({fmtDate(r.date_reception)})
                      </span>
                    ))}
                  </KvLigne>
                ) : null}
              </>
            )}
          </Kv>
          {peutExp ? (
            <Actions>
              <Btn qui={['Lukasz', 'Karol']} col={18} onClick={() => void expedierCommande()}>
                Marquer comme expédié
              </Btn>
            </Actions>
          ) : peutCorrigerExpedition(c.statut, recs.length > 0) ? (
            <Actions>
              <Btn kind="sec" qui={['Karol', 'Lukasz']} col={18} onClick={() => void corrigerExpedition.mutateAsync(c.id)}>
                Corriger l&apos;expédition
              </Btn>
            </Actions>
          ) : null}
        </>
      )}
    </Block>
  );
}

function ComparaisonsIA({
  comparaisons,
  derniers,
}: {
  comparaisons: Record<string, unknown>;
  /** Last known price per Réf. Fournisseur for an order validated before 0734, `undefined` while it loads or unused. */
  derniers: Record<string, number | null> | undefined;
}) {
  const prix = (comparaisons.prix as ComparaisonPrix[]) ?? [];
  const fournisseur = (comparaisons.fournisseur as { lu: string; fiche: string; res: string }) ?? {
    lu: '',
    fiche: '',
    res: '',
  };
  const iban = (comparaisons.iban as { lu: string; ref: string; res: string }) ?? { lu: '', ref: '', res: '' };

  // Mockup line 1796: the fallback is `ADEF('devis illisible')`, the orange outlined
  // `.adef` chip carrying its reason (wave 6 W6-2).
  function resCell(r: string) {
    if (r === 'OK') return <span className="ok">OK</span>;
    if (r === 'écart') return <span className="ecart">écart</span>;
    return <span className="adef">à définir : devis illisible</span>;
  }

  return (
    <>
      <Table>
        <Tr>
          <th>Prix, par ligne</th>
          <th>Prix d&apos;achat / g lu</th>
          <th>dernier Prix d&apos;achat / g connu</th>
          <th>Résultat</th>
        </Tr>
        {prix.map((p) => {
          const dernier = dernierPrixConnu(p, derniers);
          return (
            <Tr key={p.ligne_id}>
              <td>{p.ref}</td>
              <td>{prixG(p.prix)}</td>
              {/* Mockup line 1760 (wave 6 W6-1). */}
              <td>
                {dernier === undefined ? null : dernier.prix == null ? <span className="muted">jamais acheté</span> : prixG(dernier.prix)}
              </td>
              <td className={p.res === 'OK' ? 'ok' : p.res === 'écart' ? 'ecart' : 'muted'}>{p.res}</td>
            </Tr>
          );
        })}
      </Table>
      <Table className="small">
        <Tr>
          <th />
          <th>Lu sur le devis</th>
          <th>Fiche fournisseur</th>
          <th>Résultat</th>
        </Tr>
        <Tr>
          <td>Fournisseur</td>
          <td>{fournisseur.lu || <span className="muted">non lu</span>}</td>
          <td>{fournisseur.fiche}</td>
          <td>{resCell(fournisseur.res)}</td>
        </Tr>
        <Tr>
          <td>IBAN</td>
          <td>{iban.lu || <span className="muted">non lu</span>}</td>
          <td>{iban.ref}</td>
          <td>{resCell(iban.res)}</td>
        </Tr>
        <Tr>
          <td>TVA</td>
          <td className="muted" colSpan={3}>
            pas de contrôle automatique, à vérifier sur le devis
          </td>
        </Tr>
      </Table>
    </>
  );
}


/** Read-only recap table once the lines are no longer directly editable. Batch and Réf.
 *  CBDOO are hand-correctable on a Payé/Expédié order (step 16, `c_ligne_corriger`).
 *  `présence` / `quantité reçue` / `prêt à produire` are Reception's own columns: displayed
 *  here, and written from this screen only by the step 35 "Pas reçu" button. */
function TableLignesRecap({
  lignes,
  statut,
  ro,
  onCorriger,
  onPasRecu,
}: {
  lignes: readonly Ligne[];
  statut: string;
  ro: boolean;
  onCorriger: (l: Ligne, champ: 'batch' | 'ref_cbdoo', valeur: string) => void;
  onPasRecu: (l: Ligne) => void;
}) {
  const corrOk = (statut === 'Payé' || statut === 'Expédié') && !ro;
  // 0748 to 0753: while the order is being received, every line's Réf. CBDOO and Batch can
  // be given or corrected (its bags follow; labels already printed are reprinted with it).
  const nommable = corrOk || (statut === 'Réception en cours' && !ro);
  const recap = statut === 'Réception en cours' || statut === 'Clôturée';

  return (
    <Table>
      <Tr>
        <th>Réf. Fournisseur</th>
        <th>Quantité commandée (kg)</th>
        <th>Prix d&apos;achat / g</th>
        <th>Catégorie de prix</th>
        <th>Type produit</th>
        <th>Nouveau produit</th>
        <th>Batch</th>
        <th>Réf. CBDOO</th>
        {recap ? (
          <>
            <th>Présent / absent</th>
            <th>Quantité reçue (kg)</th>
            <th>Prêt à produire ?</th>
          </>
        ) : null}
      </Tr>
      {lignes.map((l) => {
        const attendu = colisAttendu(l);
        return (
          <Tr key={l.id}>
            <td>{l.ref_fournisseur}</td>
            <td>{kg(l.quantite_kg)}</td>
            <td>{prixG(l.prix_achat_g)}</td>
            <td>{l.categorie}</td>
            <td>{l.type_produit}</td>
            <td>{l.nouveau}</td>
            <td>
              {/* 0753: the batch too, in reception (bags follow, printed labels are reprinted). */}
              {nommable ? (
                <Texte
                  defaultValue={l.batch ?? ''}
                  onBlur={(e) => onCorriger(l, 'batch', e.target.value)}
                  style={{ maxWidth: 90 }}
                />
              ) : l.batch ? (
                <b>{l.batch}</b>
              ) : (
                <span className="muted">vide</span>
              )}
            </td>
            <td>
              {nommable ? (
                <Texte
                  // A new product's name is optional here: Gauthier still proposes one.
                  next={!l.ref_cbdoo && l.nouveau !== 'oui'}
                  placeholder={l.nouveau === 'oui' ? 'Nom à proposer' : 'Réf. CBDOO'}
                  defaultValue={l.ref_cbdoo ?? ''}
                  onBlur={(e) => onCorriger(l, 'ref_cbdoo', e.target.value)}
                  style={{ maxWidth: 140 }}
                />
              ) : l.ref_cbdoo ? (
                <b>{l.ref_cbdoo}</b>
              ) : l.nouveau === 'oui' && l.batch ? (
                // 0711 stores the placeholder as null.
                <span className="tagnew">Nom à proposer</span>
              ) : (
                <span className="muted">vide</span>
              )}
            </td>
            {recap ? (
              <>
                <td>
                  {attendu ? (
                    <span className="orange">colis attendu</span>
                  ) : l.presence === 'présent' ? (
                    'présent'
                  ) : l.pret_a_produire === 'Pas reçu' ? (
                    'absent'
                  ) : (
                    ''
                  )}
                  {/* Mockup renderCLignes (1716): a sec "Pas reçu" next to "colis attendu". */}
                  {attendu && !ro ? (
                    <>
                      {' '}
                      <Btn kind="sec" col={35} qui={['Lukasz']} onClick={() => onPasRecu(l)}>
                        Pas reçu
                      </Btn>
                    </>
                  ) : null}
                </td>
                <td>{l.quantite_recue_kg !== null ? kg(l.quantite_recue_kg) : ''}</td>
                <td>{l.pret_a_produire ?? ''}</td>
              </>
            ) : null}
          </Tr>
        );
      })}
    </Table>
  );
}
