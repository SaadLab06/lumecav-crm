import { useNavigate } from 'react-router-dom';
import { Actions, Block, Btn, Empty, FileField, Kv, KvLigne, Pill, Who, toast } from '@/components';
import type { EtapeRedigee } from '@/domain/parcours';
import { ageColisAttendu } from '@/domain/delais';
import { messageErreur, messageVerifierCloture } from '@/domain/messages';
import { etapeH } from '@/domain/verdict';
import type { LigneEtape } from '@/domain/verdict';
import { useAcces } from '@/lib/acces';
import { useClotureEnAttente, useFicheCommande, useVerifierClotureCommande } from '@/hooks/commandes';
import { useAujourdhui } from '@/hooks/horloge';
import {
  useAucuneCommandeCorriger,
  useFEchNombre,
  useLigneControle,
  usePasRecu,
  usePhotosEch,
  useReception,
} from '@/hooks/reception';
import {
  BlocExpedition,
  BlocFacture,
  BlocLignes,
  BlocPaiement,
  BlocVerification,
} from '@/screens/commandes/FicheCommande';
import NouvelleCommande from '@/screens/commandes/NouvelleCommande';
import CommandesAttendues from '@/screens/reception/CommandesAttendues';
import ControleQualite from '@/screens/reception/ControleQualite';
import Etiquettes from '@/screens/reception/Etiquettes';
import Litiges from '@/screens/reception/Litiges';
import NomsProposes from '@/screens/reception/NomsProposes';
import { BlocEchantillons, BlocLigneG, BlocVideo } from '@/screens/reception/ReceptionCommande';
import { EvaluationEchantillons } from '@/screens/reception/EvaluationEchantillons';
import { FicheColis } from '@/screens/reception/Receptions';
import { colisAttendu } from '@/screens/reception/regles';
import FichesProduit from '@/screens/produits/FichesProduit';
import { BoutonNouvelleReception } from '@/screens/reception/BoutonNouvelleReception';
import { Embarque } from './Embarque';

/**
 * Port of `renderEtapeU(x, c)`, mockup lines 2623 to 2667: what a step of the Parcours
 * shows inline.
 *
 * Each kind shows the one block that step is about, never the whole screen around it
 * (wave 8 U6). The blocks of C and G are exported by those screens and take an id, so
 * screen C, screen G and this dispatch render one implementation each. The small panels
 * the mockup writes inline in `renderEtapeU` itself (`devis`, a validated `fournisseur`,
 * a linked `relier`, `photos_ech`, a `presence` still waiting for its parcel, a ruled
 * `litige`, `colis_attente`, `cloture`) are written inline here too.
 *
 * Where the mockup does call a whole screen's render (`renderB` for B2 and B3,
 * `renderRelier`, `renderH`, `renderO`, `renderI`, `renderJ`, `renderK`), `Embarque`
 * supplies the route parameters or the query string that screen expects and the screen is
 * otherwise untouched.
 *
 * Nothing here widens what a person sees: screen U only mounts this for a step whose
 * detail it already shows, and a redacted step carries no `kind`, so it falls through to
 * `Rien à afficher.`
 */
function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function eur(x: number): string {
  return x.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' €';
}

function kg(x: number | null): string {
  if (x === null) return '';
  return x.toLocaleString('fr-FR') + ' kg';
}

export function EcranEtape({
  etape: x,
  cmdId,
  statut,
}: {
  etape: EtapeRedigee;
  cmdId: string | null;
  statut?: string;
}) {
  const navigate = useNavigate();
  const ligneId = x.ligneId ?? undefined;
  const recId = x.receptionId ?? undefined;

  switch (x.kind) {
    /* ---- the order itself, screen C, one block per step ---- */
    case 'devis':
      return cmdId ? <EtapeDevis cmdId={cmdId} /> : <Empty />;

    case 'verif':
      return cmdId ? <BlocVerification cmdId={cmdId} /> : <Empty />;

    case 'paiement':
      return cmdId ? <BlocPaiement cmdId={cmdId} /> : <Empty />;

    case 'expedition':
      return cmdId ? <BlocExpedition cmdId={cmdId} /> : <Empty />;

    case 'facture':
      return cmdId ? <BlocFacture cmdId={cmdId} /> : <Empty />;

    /* ---- B2 and B3 until they are validated, then one read only block ---- */
    case 'fournisseur':
    case 'lignes':
      if (!cmdId) return <Empty />;
      if (!x.fait) {
        return (
          <Embarque search={'?cmdId=' + encodeURIComponent(cmdId)}>
            <NouvelleCommande embedded />
          </Embarque>
        );
      }
      return x.kind === 'fournisseur' ? <EtapeFournisseur cmdId={cmdId} /> : <BlocLignes cmdId={cmdId} />;

    /* ---- the parcel ---- */
    case 'colis_attente':
      // Mockup line 2648: two keys and two buttons, not the whole of screen E. "+ Réception"
      // is one of the four places the mockup puts it and the only one reachable from inside
      // a Parcours (wave 4 E1).
      return (
        <Block ro>
          <Kv>
            <KvLigne k="Livraison attendue">
              <span className={x.retard ? 'orange' : undefined}>{fmtDate(x.livraisonAttendue)}</span>
            </KvLigne>
            {x.tracking ? (
              <KvLigne k="Tracking">
                <b>{x.tracking}</b>
              </KvLigne>
            ) : null}
          </Kv>
          <Actions>
            <BoutonNouvelleReception />
            <Btn kind="sec" onClick={() => navigate('/commandes-attendues')}>
              Commandes attendues
            </Btn>
          </Actions>
        </Block>
      );

    case 'colis':
    case 'fiche_colis':
      return recId ? <FicheColis recId={recId} embedded /> : <Empty />;

    case 'relier':
      return recId ? <EtapeRelier recId={recId} /> : <Empty />;

    case 'photos_ech':
      return recId ? <EtapePhotosEch recId={recId} /> : <Empty />;

    case 'video':
      return recId ? <BlocVideo recId={recId} statutCommande={statut} /> : <Empty />;

    case 'ech':
      return recId ? <BlocEchantillons recId={recId} /> : <Empty />;

    case 'presence':
    case 'analyse':
      return ligneId ? <EtapePresence ligneId={ligneId} recId={recId} depuis={x.quand} /> : <Empty />;

    /* ---- the product line ---- */
    case 'controle':
      return ligneId ? <EtapeControle ligneId={ligneId} /> : <Empty />;

    case 'litige':
      return ligneId ? <EtapeLitige ligneId={ligneId} /> : <Empty />;

    case 'etiquettes':
      return ligneId ? (
        <Embarque params={{ ligneId }}>
          <Etiquettes embedded />
        </Embarque>
      ) : (
        <Empty />
      );

    case 'fiche':
      return ligneId ? (
        <Embarque search={'?ligne=' + encodeURIComponent(ligneId)}>
          <FichesProduit embedded />
        </Embarque>
      ) : (
        <Empty />
      );

    /* ---- step 79, not a lettered screen ---- */
    case 'ech_eval':
      return recId ? <EvaluationEchantillons receptionId={recId} /> : <Empty />;

    /* ---- the tail ---- */
    case 'cloture':
      return <EtapeCloture cmdId={cmdId} statut={statut} fait={x.fait} quand={x.quand} />;

    default:
      return (
        <Block ro>
          <Empty>Rien à afficher.</Empty>
        </Block>
      );
  }
}

/** Mockup line 2635: the quote as it was read, four keys. */
function EtapeDevis({ cmdId }: { cmdId: string }) {
  const { data } = useFicheCommande(cmdId);
  if (!data) return null;
  const c = data.commande;
  return (
    <Block ro>
      <Kv>
        <KvLigne k="Fichier">
          {c.devis_fichier ? <span className="file">{c.devis_fichier.split('/').pop()}</span> : <span className="muted">facture sans devis</span>}
        </KvLigne>
        <KvLigne k="Fournisseur lu">{c.fournisseur_lu ?? ''}</KvLigne>
        <KvLigne k="Montant">{c.montant == null ? 'non lu' : eur(c.montant)}</KvLigne>
        <KvLigne k="Créée">
          <Who role={c.cree_par ?? 'Lukasz'} /> {fmtDate(c.date_creation)}
        </KvLigne>
      </Kv>
    </Block>
  );
}

/** Mockup line 2638: the validated supplier, four keys. */
function EtapeFournisseur({ cmdId }: { cmdId: string }) {
  const { data } = useFicheCommande(cmdId);
  if (!data) return null;
  const { commande: c, fournisseur: f } = data;
  return (
    <Block ro>
      <Kv>
        <KvLigne k="Fournisseur">
          <b>{(f?.nom ?? c.fournisseur_lu ?? '').toUpperCase()}</b>
        </KvLigne>
        <KvLigne k="IBAN de référence">{f?.iban ?? ''}</KvLigne>
        <KvLigne k="Téléphone WhatsApp">{f?.tel ?? ''}</KvLigne>
        <KvLigne k="Commentaire">{f?.commentaire ?? ''}</KvLigne>
      </Kv>
    </Block>
  );
}

/**
 * Mockup lines 2630 to 2633. Once the parcel has an order, or was marked samples only, one
 * key says which, and a samples parcel whose photos are not taken yet can still be turned
 * back into one to link. Until then, `renderRelier`, which is screen E's Relier control.
 */
function EtapeRelier({ recId }: { recId: string }) {
  const { data } = useReception(recId);
  const corriger = useAucuneCommandeCorriger();
  if (!data) return null;
  const r = data.reception;

  if (!r.cmd_id && !r.echantillons) {
    return (
      <Embarque search={'?relier=' + encodeURIComponent(recId)}>
        <CommandesAttendues embedded />
      </Embarque>
    );
  }

  return (
    <Block ro>
      <Kv>
        <KvLigne k="Commande">{r.cmd_id ? <b>{r.cmd_id}</b> : <Pill>Échantillons sans commande</Pill>}</KvLigne>
      </Kv>
      {r.echantillons && !r.photos_echantillons ? (
        <Actions>
          <Btn
            kind="sec"
            col={32}
            qui={['LUMECAV']}
            onClick={() =>
              void corriger
                .mutateAsync({ receptionId: r.id })
                .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'))
            }
          >
            Corriger : il y a une commande
          </Btn>
        </Actions>
      ) : null}
    </Block>
  );
}

/**
 * Mockup line 2634: how many samples, then their photos. Both freeze once the photos are
 * taken. The mockup's `S.role==='LUMECAV'||S.role==='Admin'` is F's edit right here,
 * which is what `f_photos_ech` itself asserts (decision C2).
 */
function EtapePhotosEch({ recId }: { recId: string }) {
  const { peutModifier } = useAcces();
  const { data } = useReception(recId);
  const echNombre = useFEchNombre();
  const photosEch = usePhotosEch();
  if (!data) return null;
  const r = data.reception;
  const fige = !!r.photos_echantillons || !peutModifier('F');

  return (
    <Block ro={!!r.photos_echantillons}>
      <Kv>
        <KvLigne k="Nombre d'échantillons">
          <input
            key={r.ech_nombre ?? ''}
            type="number"
            min={1}
            className={r.ech_nombre ? '' : 'next'}
            defaultValue={r.ech_nombre ?? ''}
            disabled={fige}
            style={{ maxWidth: 120 }}
            onBlur={(ev) => {
              const v = Number(ev.target.value);
              if (v > 0 && v !== r.ech_nombre) {
                echNombre
                  .mutateAsync({ receptionId: r.id, nombre: v })
                  .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'));
              }
            }}
          />
        </KvLigne>
        <KvLigne k="Photos échantillons">
          <FileField
            entity="reception"
            id={r.id}
            field="photos_echantillons"
            accept="image/*"
            value={r.photos_echantillons}
            disabled={fige}
            label="Prendre les Photos échantillons"
            onChange={(chemin) => {
              if (!chemin) return;
              photosEch
                .mutateAsync({ receptionId: r.id, photo: chemin })
                .then(() => toast('Échantillons : tâche dans le Mon poste de Lukasz'))
                .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'));
            }}
          />
        </KvLigne>
      </Kv>
    </Block>
  );
}

/**
 * Mockup lines 2653 to 2655. A line whose parcel is still expected shows what it is and
 * lets Lukasz settle it as `Pas reçu` (step 35); any other line is G's own line block.
 *
 * Wave 14 P3-7: the spec sets no deadline, so nothing is ever marked `Pas reçu`
 * automatically and no message goes out. The wait is counted from the step's own date
 * (`depuis`, the Présent / absent click) and turns orange once past `SEUIL_COLIS_ATTENDU_JOURS`
 * days; until then it reads as plain text. Without a known date it stays "colis attendu".
 */
function EtapePresence({ ligneId, recId, depuis }: { ligneId: string; recId?: string; depuis?: string }) {
  const { data } = useLigneControle(ligneId);
  const aujourdhui = useAujourdhui().data;
  const pasRecu = usePasRecu();
  if (!data) return null;
  const l = data.ligne;

  if (!colisAttendu(l)) return <BlocLigneG ligneId={ligneId} recId={recId} />;
  const age = ageColisAttendu(depuis, aujourdhui);

  return (
    <Block>
      <Kv>
        <KvLigne k="Produit">
          <b>{l.ref_fournisseur}</b> &middot; {kg(l.quantite_kg)}
        </KvLigne>
        <KvLigne k="État">
          {age ? <span className={age.orange ? 'orange' : undefined}>{age.texte}</span> : <span className="orange">colis attendu</span>}
        </KvLigne>
      </Kv>
      <Actions>
        <Btn
          col={35}
          qui={['Lukasz']}
          onClick={() =>
            void pasRecu
              .mutateAsync({ ligneId: l.id })
              .then((statut) => toast(l.ref_fournisseur + ' : Pas reçu' + (statut === 'Clôturée' ? '. Commande Clôturée' : '')))
              .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Impossible'))
          }
        >
          Pas reçu
        </Btn>
      </Actions>
    </Block>
  );
}

/**
 * Step 80. Mockup line 2660 prints the order's own status, not a hardcoded "Clôturée".
 *
 * Wave 14 P1-10: while the order is Réception en cours the step also says what it waits
 * for, one line per blocker and whose turn it is, from `raisonsNonCloture`,
 * the same code as `peutCloturer` and condition by condition `verifier_cloture`. Before,
 * an order held by a returned new product with no name sat in Réception en cours with
 * nothing saying why. Screen U mounts this only for someone who sees the step's detail
 * (LUMECAV and Gauthier get the bar), so it names no more than the step already did. The
 * spec's column numbers stay out of the text, as everywhere else on screen (`Btn`'s `col`).
 *
 * With no blocker in view it promises nothing: an order whose last condition was met before
 * migration 0733 made the product sheet re-check the closure stays Réception en cours until
 * something runs step 80 again. Whoever may modify G or H (the gate of
 * `verifier_cloture_client`) gets "Vérifier la clôture", which runs it now and says what it
 * found. A failed read says so instead of showing nothing.
 */
function EtapeCloture({
  cmdId,
  statut,
  fait,
  quand,
}: {
  cmdId: string | null;
  statut?: string;
  fait: boolean;
  quand?: string;
}) {
  const { peutVoir, peutModifier } = useAcces();
  const enCours = statut === 'Réception en cours';
  const attente = useClotureEnAttente(cmdId ?? undefined, enCours);
  const verifier = useVerifierClotureCommande();
  const raisons = attente.data ?? [];
  const peutVerifier = Boolean(cmdId) && (peutModifier('G') || peutModifier('H'));
  // A sample evaluation lives on the reception (F, G) and a sheet's status on K: a role
  // without them could miss a blocker, and is told so instead of shown a short list.
  const partiel = !peutVoir('K') || !(peutVoir('F') || peutVoir('G'));

  return (
    <Block ro>
      <Kv>
        <KvLigne k="Statut commande">
          <Pill st>{statut || (fait ? 'Clôturée' : 'en cours')}</Pill>
        </KvLigne>
        {quand ? <KvLigne k="Clôturée le">{fmtDate(quand)}</KvLigne> : null}
      </Kv>
      {enCours && attente.error ? (
        <div className="small muted">
          Clôture en attente : lecture impossible ({messageErreur(attente.error, 'erreur inconnue')}).
        </div>
      ) : null}
      {enCours && attente.data ? (
        raisons.length ? (
          <div className="note">
            <b>Clôture en attente :</b>
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              {raisons.map((r, i) => (
                <li key={i}>
                  {r.texte}
                  {r.qui.length ? (
                    <>
                      {', '}
                      {r.qui.map((q, k) => (
                        <span key={q}>
                          {k ? ' ou ' : null}
                          <Who role={q} />
                        </span>
                      ))}
                    </>
                  ) : null}
                </li>
              ))}
            </ul>
            {partiel ? <div className="small muted">Liste partielle : cet accès ne montre pas tout.</div> : null}
          </div>
        ) : (
          <>
            <div className="small muted">
              {partiel ? 'Clôture en attente : aucun blocage visible avec cet accès.' : 'Aucun blocage trouvé.'}
            </div>
            {peutVerifier ? (
              <Actions>
                <Btn
                  kind="sec"
                  col={80}
                  disabled={verifier.isPending}
                  onClick={() =>
                    void verifier
                      .mutateAsync(cmdId!)
                      .then((s) => toast(messageVerifierCloture(cmdId!, s)))
                      .catch((e: unknown) => toast(messageErreur(e, 'Vérification impossible')))
                  }
                >
                  Vérifier la clôture
                </Btn>
              </Actions>
            ) : null}
          </>
        )
      ) : null}
    </Block>
  );
}

/**
 * Mockup line 2656: screen H for the line and, while a new product waits at the naming
 * step, screen O for it inside a bordered "Choisir le nom" block. That wrapper exists only
 * here, which is why H embedded leaves out its own "Choisir le nom" button.
 */
function EtapeControle({ ligneId }: { ligneId: string }) {
  const { data } = useLigneControle(ligneId);
  // `checklist` and `caracteristiques` come back as the generated `Json` type; `etapeH`
  // only reads them for emptiness, which is what `LigneEtape` describes.
  const auNom = data ? etapeH(data.ligne as unknown as LigneEtape) === 'O' : false;

  return (
    <>
      <Embarque params={{ ligneId }}>
        <ControleQualite embedded />
      </Embarque>
      {auNom ? (
        <div className="block" style={{ borderColor: 'var(--sel-line)' }}>
          <div className="bt">
            <h3>Choisir le nom</h3>
          </div>
          <Embarque search={'?ligne=' + encodeURIComponent(ligneId)}>
            <NomsProposes embedded />
          </Embarque>
        </div>
      ) : null}
    </>
  );
}

/**
 * Mockup line 2657: once Lukasz has ruled and the line is out of dispute, the ruling in two
 * keys; before that, screen I narrowed to this one line.
 */
function EtapeLitige({ ligneId }: { ligneId: string }) {
  const { data } = useLigneControle(ligneId);
  if (!data) return null;
  const l = data.ligne;
  const tranche =
    !!l.litige_tranche_le && l.pret_a_produire !== 'Litige' && l.pret_a_produire !== 'Problème fournisseur';

  if (!tranche) {
    return (
      <Embarque search={'?ligne=' + encodeURIComponent(ligneId)}>
        <Litiges embedded />
      </Embarque>
    );
  }

  return (
    <Block ro>
      <Kv>
        <KvLigne k="Décision">
          <b>{l.pret_a_produire}</b>
          {l.commentaire_lukasz ? ' · ' + l.commentaire_lukasz : null}
        </KvLigne>
        <KvLigne k="Tranché">
          <Who role="Lukasz" /> {fmtDate(l.litige_tranche_le)}
        </KvLigne>
      </Kv>
    </Block>
  );
}
