import { Block, Empty, Kv, KvLigne, Pill } from '@/components';
import type { EtapeRedigee } from '@/domain/parcours';
import FicheCommande from '@/screens/commandes/FicheCommande';
import NouvelleCommande from '@/screens/commandes/NouvelleCommande';
import CommandesAttendues from '@/screens/reception/CommandesAttendues';
import ControleQualite from '@/screens/reception/ControleQualite';
import Etiquettes from '@/screens/reception/Etiquettes';
import Litiges from '@/screens/reception/Litiges';
import ReceptionCommande from '@/screens/reception/ReceptionCommande';
import { EvaluationEchantillons } from '@/screens/reception/EvaluationEchantillons';
import { FicheColis } from '@/screens/reception/Receptions';
import FichesProduit from '@/screens/produits/FichesProduit';
import { Embarque } from './Embarque';

/**
 * Port of `renderEtapeU(x, c)`, mockup-v31-renders.js lines 1040 to 1096: which screen a
 * step of the Parcours shows inline.
 *
 * The mockup does this by assigning `S.screen` / `S.arg`, calling the render function and
 * restoring both afterwards. Here every wave 2 screen already takes `embedded` and reads
 * its own subject from the URL, so `Embarque` supplies the route parameters or the query
 * string that screen expects and the screen is otherwise untouched.
 *
 * Two steps are the wizard's own small panels rather than a whole screen: `colis_attente`
 * shows the expected delivery before any parcel exists, and `cloture` shows the closing
 * status. They are plain blocks here, exactly as they are in the mockup.
 */
export function EcranEtape({ etape: x, cmdId }: { etape: EtapeRedigee; cmdId: string | null }) {
  const ligneId = x.ligneId ?? undefined;
  const recId = x.receptionId ?? undefined;

  switch (x.kind) {
    /* ---- the order itself, screen C ---- */
    case 'devis':
    case 'verif':
    case 'paiement':
    case 'expedition':
    case 'facture':
      return cmdId ? (
        <Embarque params={{ cmdId }}>
          <FicheCommande embedded />
        </Embarque>
      ) : (
        <Empty />
      );

    /* ---- B2 and B3 until they are validated, then C ---- */
    case 'fournisseur':
    case 'lignes':
      if (!cmdId) return <Empty />;
      return x.fait ? (
        <Embarque params={{ cmdId }}>
          <FicheCommande embedded />
        </Embarque>
      ) : (
        <Embarque search={'?cmdId=' + encodeURIComponent(cmdId)}>
          <NouvelleCommande embedded />
        </Embarque>
      );

    /* ---- the parcel ---- */
    case 'colis_attente':
      return (
        <Embarque>
          <CommandesAttendues embedded />
        </Embarque>
      );

    case 'colis':
    case 'fiche_colis':
    case 'photos_ech':
      return recId ? <FicheColis recId={recId} embedded /> : <Empty />;

    case 'relier':
      return recId ? (
        <Embarque search={'?relier=' + encodeURIComponent(recId)}>
          <CommandesAttendues embedded />
        </Embarque>
      ) : (
        <Empty />
      );

    case 'video':
    case 'ech':
    case 'presence':
    case 'analyse':
      return recId ? (
        <Embarque params={{ recId }}>
          <ReceptionCommande embedded />
        </Embarque>
      ) : (
        <Empty>En attente d&apos;un colis.</Empty>
      );

    /* ---- the product line ---- */
    case 'controle':
      return ligneId ? (
        <Embarque params={{ ligneId }}>
          <ControleQualite embedded />
        </Embarque>
      ) : (
        <Empty />
      );

    case 'litige':
      return ligneId ? (
        <Embarque search={'?ligne=' + encodeURIComponent(ligneId)}>
          <Litiges embedded />
        </Embarque>
      ) : (
        <Empty />
      );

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
      return (
        <Block ro>
          <Kv>
            <KvLigne k="Statut commande">
              <Pill st>{x.fait ? 'Clôturée' : 'en cours'}</Pill>
            </KvLigne>
            {x.quand ? <KvLigne k="Clôturée le">{x.quand}</KvLigne> : null}
          </Kv>
        </Block>
      );

    default:
      return <Empty>Rien à afficher.</Empty>;
  }
}
