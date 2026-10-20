import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Actions,
  Block,
  Btn,
  Field,
  Form,
  Kv,
  KvLigne,
  Texte,
  TitreEcran,
} from '@/components';
import type { ScreenProps } from '@/components';
import { EnteteNouvelleCommande } from '@/screens/transverse/EnteteNouvelleCommande';
import { FICHIERS } from '@/domain/constants';
import type { FichierSimule } from '@/domain/constants';
import { ai, MESSAGE_TROP_GROS, mimeDocument, tailleLectureOk } from '@/adapters/ai';
import { storage } from '@/adapters/storage';
import { useDepot } from '@/lib/depot';
import { toast } from '@/components/toastStore';
import {
  useAjouterLigneBrouillon,
  useCreerCommande,
  useCreerFournisseur,
  useFicheCommande,
  useFournisseurs,
  useModifierLigneBrouillon,
  useSupprimerLigneBrouillon,
  useValiderFournisseur,
  useValiderLignes,
} from '@/hooks/commandes';
import { TableLignesEdit } from './TableLignesEdit';

/**
 * B1/B2/B3. Nouvelle commande. Port of `renderB`, mockup-v31-renders.js lines 47-91.
 *
 * Steps B1 and B4's AI read have no real OCR service behind them (PLAN.md section 6): the
 * `ai` adapter's local driver only knows the mockup's canned `FICHIERS` catalogue, so this
 * screen offers the same small picker the mockup does instead of a free file upload, for
 * the devis/facture file specifically. Everything B3 attaches after that (Preuve de
 * virement, tracking, invoice at C4, avoirs) goes through the real `FileField` on screen C.
 *
 * With `VITE_AI_DRIVER=n8n` (`ai.reel`) the picker is replaced by a real file input: the
 * OCR reads the file, then it goes to storage under a draft id (the order id does not exist
 * yet), then b1_creer runs exactly as with a fixture, with the stored path. An unreadable
 * file creates the order on the illisible path; a failed reading service creates nothing.
 *
 * Renders standalone at `/parcours/nouvelle` and embedded inside screen U; `embedded` drops
 * the header, matching every other screen in this slice. `?cmdId=` resumes an order that
 * has not finished B2/B3 yet (screen C's "Reprendre la création" link, port of
 * `A.reprendreB`), landing on B2 or B3 depending on how far it got.
 */

type Etape = 'B1' | 'B2' | 'B3';

function eur(x: number | null): string {
  if (x === null) return '';
  return x.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' €';
}

export default function NouvelleCommande({ embedded }: ScreenProps) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const reprise = params.get('cmdId');
  const dansU = !embedded && pathname === '/parcours/nouvelle';

  const [etape, setEtape] = useState<Etape>('B1');
  const [mode, setMode] = useState<'Devis' | 'Facture'>('Devis');
  const [fichierKey, setFichierKey] = useState<string | null>(null);
  const [refuse, setRefuse] = useState(false);
  const [lecture, setLecture] = useState(false);
  const [cmdId, setCmdId] = useState<string | null>(null);
  const [repriseInitialisee, setRepriseInitialisee] = useState(false);
  const [fichierReel, setFichierReel] = useState<File | null>(null);
  const inputFichier = useRef<HTMLInputElement>(null);
  // Storage path segment for a file picked before the order exists.
  const [brouillonId] = useState(() => 'nouvelle-' + crypto.randomUUID());

  const creerCommande = useCreerCommande();
  const ficheReprise = useFicheCommande(reprise ?? undefined);
  const depot = useDepot(choisirFichierReel, ai.reel && !lecture);

  useEffect(() => {
    if (reprise && !repriseInitialisee && ficheReprise.data) {
      setCmdId(reprise);
      setEtape(ficheReprise.data.commande.fournisseur_valide ? 'B3' : 'B2');
      setRepriseInitialisee(true);
    }
  }, [reprise, repriseInitialisee, ficheReprise.data]);

  const fichiersMode = Object.entries(FICHIERS).filter(([, f]) => f.mode === mode);

  async function creer() {
    if (!fichierKey) return;
    const fixture = FICHIERS[fichierKey];
    if (!fixture) return;
    setLecture(true);
    try {
      const lu = mode === 'Devis' ? await ai.lireDevis(fichierKey) : await ai.lireFacture(fichierKey);
      if (!lu) {
        toast('Fichier introuvable');
        return;
      }
      await enregistrer(lu, lu.nom);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Création impossible');
    } finally {
      setLecture(false);
    }
  }

  /** b1_creer with what was read. `lu` null is the illisible path. */
  async function enregistrer(lu: FichierSimule | null, fichier: string) {
    const lignes = (lu?.lignes ?? []).map((l) => ({
      ref_fournisseur: l.ref,
      quantite_kg: l.q,
      prix_achat_g: l.p,
    }));
    const id = await creerCommande.mutateAsync({
      mode,
      devisFichier: mode === 'Devis' ? fichier : null,
      factureFichier: mode === 'Facture' ? fichier : null,
      fournisseurLu: lu?.fournisseurLu ?? null,
      montant: lu?.montant ?? null,
      ibanLu: lu?.iban ?? null,
      dateFacture: mode === 'Facture' ? (lu?.dateFacture ?? null) : null,
      illisible: lu === null,
      lignes: lignes.length ? lignes : [{ ref_fournisseur: '', quantite_kg: null, prix_achat_g: null }],
    });
    toast('Commande ' + id + ' créée, Statut commande = Devis reçu');
    setCmdId(id);
    setEtape('B2');
  }

  /**
   * `ai.reel`: read the real file, then upload it, then the same b1_creer. The read comes
   * first: when the reading service fails the driver throws, nothing is stored, no order is
   * created on the illisible path, and the file stays chosen for another try.
   */
  async function creerReel() {
    if (!fichierReel) return;
    setLecture(true);
    try {
      const type = mode === 'Devis' ? 'devis' : 'facture';
      const lecture = await ai.lirePiece(type, fichierReel);
      const chemin = await storage.upload('commande', brouillonId, type, fichierReel);
      if (lecture.illisible) toast('Lecture impossible' + (lecture.detail ? ' : ' + lecture.detail : ''));
      await enregistrer(lecture.illisible ? null : lecture.lu, chemin);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Création impossible');
    } finally {
      setLecture(false);
    }
  }

  function choisirFichierReel(f: File) {
    setRefuse(false);
    const mime = mimeDocument(f);
    if (mode === 'Devis' && mime !== 'application/pdf') {
      setFichierReel(null);
      setRefuse(true);
      return;
    }
    if (!mime) {
      setFichierReel(null);
      toast('Format non pris en charge : PDF, JPEG, PNG ou WebP');
      return;
    }
    if (!tailleLectureOk(f)) {
      setFichierReel(null);
      toast(MESSAGE_TROP_GROS);
      return;
    }
    setFichierReel(f);
  }

  if (reprise && !repriseInitialisee) return <p className="empty">Chargement...</p>;

  if (etape === 'B1') {
    return (
      <>
        {/* Screen U wraps B1 in its own header and a frozen step bar while the order does
            not exist yet (mockup lines 2568 to 2576, wave 4 U5). */}
        {dansU ? <EnteteNouvelleCommande /> : null}
        <TitreEcran lettre="B1" nom="Nouvelle commande" embedded={embedded || dansU} />
        <Block>
          <Kv>
            <KvLigne k="Fichier">
              <label>
                <input
                  type="radio"
                  name="mode"
                  checked={mode === 'Devis'}
                  onChange={() => {
                    setMode('Devis');
                    setFichierKey(null);
                    setFichierReel(null);
                    setRefuse(false);
                  }}
                />{' '}
                Devis
              </label>{' '}
              &nbsp;{' '}
              <label>
                <input
                  type="radio"
                  name="mode"
                  checked={mode === 'Facture'}
                  onChange={() => {
                    setMode('Facture');
                    setFichierKey(null);
                    setFichierReel(null);
                    setRefuse(false);
                  }}
                />{' '}
                Facture
              </label>
            </KvLigne>
          </Kv>

          {ai.reel ? (
            <div style={{ marginTop: 12 }}>
              <p className="small muted">
                {mode === 'Devis' ? 'Déposer le devis (PDF)' : 'Déposer la facture (PDF ou photo)'}
              </p>
              <input
                ref={inputFichier}
                type="file"
                accept={mode === 'Devis' ? 'application/pdf' : 'application/pdf,image/jpeg,image/png,image/webp'}
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) choisirFichierReel(f);
                }}
              />
              <div className="up" {...depot.props}>
                {fichierReel ? (
                  <>
                    <span className="file">{fichierReel.name}</span>{' '}
                    <button type="button" className="lnk" disabled={lecture} onClick={() => inputFichier.current?.click()}>
                      changer
                    </button>
                  </>
                ) : (
                  <button type="button" className={depot.survol ? 'drop next' : 'drop'} onClick={() => inputFichier.current?.click()}>
                    {mode === 'Devis' ? 'Déposer le devis (PDF)' : 'Déposer la facture (PDF ou photo)'}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div style={{ marginTop: 12 }}>
              <p className="small muted">
                {mode === 'Devis' ? 'Déposer le devis (PDF)' : 'Déposer la facture (PDF ou photo)'}
              </p>
              <div className="picker">
                {fichiersMode.map(([k, f]) => (
                  <button
                    key={k}
                    type="button"
                    className="pf"
                    onClick={() => {
                      setRefuse(false);
                      if (mode === 'Devis' && f.nonPdf) {
                        setFichierKey(null);
                        setRefuse(true);
                        return;
                      }
                      setFichierKey(k);
                    }}
                  >
                    {f.nom}
                  </button>
                ))}
              </div>
              {fichierKey ? <span className="file">{FICHIERS[fichierKey]?.nom}</span> : null}
            </div>
          )}

          {refuse ? <div className="note">Fichier non PDF : refusé.</div> : null}
          {lecture ? <p className="wait" style={{ marginTop: 10 }}>Lecture en cours...</p> : null}

          <Actions>
            <Btn
              qui={['Lukasz']}
              col={mode === 'Devis' ? 3 : 4}
              actif={Boolean(ai.reel ? fichierReel : fichierKey) && !lecture}
              raison={
                mode === 'Devis'
                  ? 'Actif seulement quand un PDF est chargé'
                  : 'Actif quand un fichier est chargé'
              }
              onClick={() => void (ai.reel ? creerReel() : creer())}
            >
              Créer
            </Btn>
          </Actions>
        </Block>
      </>
    );
  }

  if (!cmdId) return <p className="empty">Commande introuvable.</p>;

  if (etape === 'B2') {
    return <EtapeB2 embedded={embedded} cmdId={cmdId} onValide={() => setEtape('B3')} />;
  }

  return <EtapeB3 embedded={embedded} cmdId={cmdId} onValide={(id) => navigate('/commandes/' + id)} />;
}

function EtapeB2({
  embedded,
  cmdId,
  onValide,
}: {
  embedded?: boolean;
  cmdId: string;
  onValide: () => void;
}) {
  const fiche = useFicheCommande(cmdId);
  const fournisseurs = useFournisseurs();
  const validerFournisseur = useValiderFournisseur();
  const creerFournisseur = useCreerFournisseur();

  const [fournChoisi, setFournChoisi] = useState<string | null>(null);
  const [creation, setCreation] = useState(false);
  const [brouillon, setBrouillon] = useState({ nom: '', iban: '', tel: '', commentaire: '' });
  const [initialise, setInitialise] = useState(false);

  useEffect(() => {
    if (!initialise && fiche.data) {
      setFournChoisi(fiche.data.commande.fournisseur_id);
      setInitialise(true);
    }
  }, [fiche.data, initialise]);

  if (fiche.isPending || !fiche.data) return <p className="empty">Chargement...</p>;
  const c = fiche.data.commande;
  const choisi = fournisseurs.data?.find((f) => f.id === fournChoisi) ?? null;

  async function valider() {
    if (!fournChoisi) return;
    try {
      await validerFournisseur.mutateAsync({ cmdId, fournisseurId: fournChoisi });
      onValide();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Validation impossible');
    }
  }

  async function creerEtRattacher() {
    if (!brouillon.nom.trim() || !brouillon.iban.trim()) {
      toast('Nom et IBAN de référence obligatoires');
      return;
    }
    try {
      const id = await creerFournisseur.mutateAsync(brouillon);
      await validerFournisseur.mutateAsync({ cmdId, fournisseurId: id });
      toast('Fiche fournisseur créée : ' + brouillon.nom);
      onValide();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Création impossible');
    }
  }

  return (
    <>
      {/* Mockup lines 1676 and 1686 print the order id in `muted small` (wave 4 B1). */}
      <TitreEcran
        lettre="B2"
        nom={
          <>
            Nouvelle commande <span className="muted small">{cmdId}</span>
          </>
        }
        embedded={embedded}
      />
      <Block>
        <Kv>
          <KvLigne k="Fournisseur lu sur le devis">
            {c.illisible ? <span className="muted">rien lu</span> : <b>{(c.fournisseur_lu ?? '').toUpperCase()}</b>}
          </KvLigne>
          <KvLigne k="Résultat">
            {c.illisible ? (
              <span className="muted">lecture impossible</span>
            ) : c.fournisseur_id ? (
              <span className="ok">trouvé</span>
            ) : (
              <span className="ecart">pas trouvé</span>
            )}
          </KvLigne>
          <KvLigne k="Fournisseurs">
            <select
              value={fournChoisi ?? ''}
              onChange={(e) => setFournChoisi(e.target.value || null)}
              style={{ textTransform: 'uppercase', fontWeight: 700 }}
              className={fournChoisi ? undefined : 'next'}
            >
              <option value="">choisir...</option>
              {(fournisseurs.data ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.nom}
                </option>
              ))}
            </select>
          </KvLigne>
        </Kv>

        {choisi ? (
          <Block ro titre="Fiche fournisseur">
            <Kv>
              <KvLigne k="Nom">{choisi.nom.toUpperCase()}</KvLigne>
              <KvLigne k="IBAN de référence">{choisi.iban}</KvLigne>
              <KvLigne k="Téléphone WhatsApp">{choisi.tel}</KvLigne>
              <KvLigne k="Commentaire">{choisi.commentaire}</KvLigne>
            </Kv>
          </Block>
        ) : null}

        <Actions>
          <Btn
            qui={['Lukasz']}
            col={5}
            actif={Boolean(fournChoisi)}
            raison="Actif si un fournisseur est trouvé ou choisi dans la liste"
            onClick={() => void valider()}
          >
            Valider ce fournisseur
          </Btn>
          <Btn kind="sec" qui={['Lukasz']} col={5} onClick={() => setCreation((v) => !v)}>
            Créer un fournisseur
          </Btn>
        </Actions>

        {creation ? (
          <Block titre="Nouveau fournisseur">
            <Form>
              <Field label="Nom">
                <Texte next value={brouillon.nom} onChange={(e) => setBrouillon({ ...brouillon, nom: e.target.value })} />
              </Field>
              <Field label="IBAN de référence">
                <Texte next value={brouillon.iban} onChange={(e) => setBrouillon({ ...brouillon, iban: e.target.value })} />
              </Field>
              <Field label="Téléphone WhatsApp">
                <Texte value={brouillon.tel} onChange={(e) => setBrouillon({ ...brouillon, tel: e.target.value })} />
              </Field>
              <Field label="Commentaire">
                <Texte value={brouillon.commentaire} onChange={(e) => setBrouillon({ ...brouillon, commentaire: e.target.value })} />
              </Field>
            </Form>
            <Actions>
              <Btn qui={['Lukasz']} col={5} onClick={() => void creerEtRattacher()}>
                Créer la fiche
              </Btn>
              <Btn kind="sec" onClick={() => setCreation(false)}>
                Annuler
              </Btn>
            </Actions>
          </Block>
        ) : null}
      </Block>
    </>
  );
}

function EtapeB3({
  embedded,
  cmdId,
  onValide,
}: {
  embedded?: boolean;
  cmdId: string;
  onValide: (cmdId: string) => void;
}) {
  const fiche = useFicheCommande(cmdId);
  const modifierLigne = useModifierLigneBrouillon();
  const ajouterLigne = useAjouterLigneBrouillon();
  const supprimerLigne = useSupprimerLigneBrouillon();
  const validerLignes = useValiderLignes();

  if (fiche.isPending || !fiche.data) return <p className="empty">Chargement...</p>;
  const { commande: c, lignes, fournisseur } = fiche.data;

  async function valider() {
    try {
      await validerLignes.mutateAsync(cmdId);
      toast('Lignes validées, tâche créée dans le Mon poste de Karol');
      onValide(cmdId);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Validation impossible');
    }
  }

  return (
    <>
      {/* Mockup lines 1676 and 1686 print the order id in `muted small` (wave 4 B1). */}
      <TitreEcran
        lettre="B3"
        nom={
          <>
            Nouvelle commande <span className="muted small">{cmdId}</span>
          </>
        }
        embedded={embedded}
      />
      <Block>
        <Kv>
          <KvLigne k="Fournisseur">{(fournisseur?.nom ?? '').toUpperCase()}</KvLigne>
          <KvLigne k="Montant">
            {c.montant === null ? <span className="ecart">Montant, devis illisible</span> : <b>{eur(c.montant)}</b>}
          </KvLigne>
        </Kv>

        <TableLignesEdit
          lignes={lignes}
          onChamp={(l, patch) => modifierLigne.mutate({ id: l.id, cmdId, champs: patch })}
          onSupprimer={(l) => supprimerLigne.mutate({ id: l.id, cmdId })}
        />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', marginTop: 12 }}>
          <div />
          <div>
            <Btn
              kind="big"
              qui={['Lukasz']}
              col={6}
              // 0749: a product already sold (Nouveau produit = non) needs its Réf. CBDOO.
              actif={lignes.every((l) => l.nouveau !== 'non' || Boolean(l.ref_cbdoo ?? (l.trouve as { ref_cbdoo?: string } | null)?.ref_cbdoo))}
              raison="Remplir la Réf. CBDOO des lignes Nouveau produit = non"
              onClick={() => void valider()}
            >
              Valider
            </Btn>
          </div>
          <div style={{ justifySelf: 'end' }}>
            <Btn kind="sec" qui={['Lukasz']} col={6} onClick={() => ajouterLigne.mutate(cmdId)}>
              Ajouter une ligne
            </Btn>
          </div>
        </div>
      </Block>
    </>
  );
}
