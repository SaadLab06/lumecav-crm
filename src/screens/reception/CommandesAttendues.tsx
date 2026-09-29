import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Actions, Block, Btn, EcranNonVisible, Empty, Hdr, toast } from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import {
  useAucuneCommande,
  useCommandesAttendues,
  useCommandesPourFournisseur,
  useFournisseursR,
  useReception,
  useRelier,
} from '@/hooks/reception';
import { colisAttendu } from './regles';
import { BoutonNouvelleReception } from './BoutonNouvelleReception';
import { enRetard } from '@/screens/commandes/regles';
import { useAujourdhui } from '@/hooks/horloge';

/**
 * E. Commandes attendues. Port of `renderE` / `renderRelier`, mockup-v31-renders.js lines
 * 289 to 323.
 *
 * The mockup's `S.ui.relier` UI state becomes a `?relier=<recId>` query param: F's fiche
 * colis links here to start the flow (`A.fRelierOuvrir`), matching the search-param pattern
 * `screens/produits/FichesProduit.tsx` already uses for a screen with no route parameter.
 */

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function kg(x: number | null): string {
  if (x === null) return '';
  return x.toLocaleString('fr-FR') + ' kg';
}

export default function CommandesAttendues({ embedded }: ScreenProps) {
  const { peutVoir } = useAcces();
  const [params] = useSearchParams();
  const recId = params.get('relier');

  if (!peutVoir('E')) {
    return (
      <>
        <EcranNonVisible nom="Commandes attendues" />
      </>
    );
  }

  if (recId) return <Relier recId={recId} embedded={embedded} />;
  return <ListeCommandesAttendues embedded={embedded} />;
}

function ListeCommandesAttendues({ embedded }: ScreenProps) {
  const navigate = useNavigate();
  const { data } = useCommandesAttendues();
  const aujourdhui = useAujourdhui().data ?? '';

  return (
    <>
      {!embedded ? (
        <Hdr>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
            <h2>
              <span className="let">E &middot; </span>Commandes attendues
            </h2>
            <BoutonNouvelleReception kind="big" />
          </div>
        </Hdr>
      ) : null}

      {(data ?? []).length === 0 ? <Empty>Aucune commande attendue.</Empty> : null}

      {(data ?? []).map(({ commande: c, fournisseur: f, lignes }) => {
        // The predicate `tests/commandes.test.ts` covers, against the database's own clock.
        // A local copy here read the host's wall clock, nine days ahead of the demo date,
        // and marked orders late that screens A, C and U agreed were on time (wave 4 drift 2).
        const retard = enRetard(c.statut, c.livraison_attendue, aujourdhui);
        return (
          <div key={c.id} className="ecmd">
            <div
              className="eh"
              style={{ cursor: 'pointer' }}
              onClick={() => navigate(`/commandes/${c.id}`)}
            >
              <b className="fn">{f?.nom ?? c.fournisseur_lu ?? ''}</b>
              <span className={retard ? 'orange' : undefined}>
                {c.statut === 'Payé' ? `attendue le ${fmtDate(c.livraison_attendue)}` : `Livraison attendue ${fmtDate(c.livraison_attendue)}`}
                {retard ? ' (dépassée)' : ''}
              </span>
              <span className="pill st">{c.statut}</span>
              {c.statut === 'Expédié' ? (
                <span>
                  Tracking : <b>{c.tracking || (c.tracking_capture ? 'capture' : 'aucun')}</b>
                </span>
              ) : null}
              <span className="cid">{c.id}</span>
            </div>
            {lignes.map((l) => (
              <div key={l.id} className="eline">
                <div>
                  {l.nouveau === 'oui' ? <span className="tagnew">Nouveau produit</span> : null}{' '}
                  <b>{l.ref_fournisseur}</b>
                  {l.nouveau !== 'oui' ? (
                    <>
                      {' '}
                      &middot; Réf. CBDOO <b>{l.ref_cbdoo ?? ''}</b>
                    </>
                  ) : null}
                  <b className="qte">{kg(l.quantite_kg)}</b>
                  {colisAttendu(l) ? <span className="orange" style={{ marginLeft: 14 }}>colis attendu</span> : null}
                </div>
                <div className="l2">
                  {l.type_produit} &middot; {l.nouveau === 'oui' ? 'Nouveau produit' : 'Réassort'} &middot; Batch{' '}
                  <b>{l.batch ?? ''}</b>
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </>
  );
}

function Relier({ recId, embedded }: { recId: string } & ScreenProps) {
  const navigate = useNavigate();
  const { peutModifier } = useAcces();
  const { data: recData } = useReception(recId);
  const { data: fournisseurs } = useFournisseursR();
  const [fournId, setFournId] = useState<string | null>(null);
  const [cmdChoisie, setCmdChoisie] = useState<string | null>(null);
  // The supplier read from the label counts until someone picks another one; querying only the
  // picked one left the list empty for a label-read supplier.
  const { data: commandes } = useCommandesPourFournisseur(fournId ?? recData?.reception?.fournisseur_id ?? null);
  const relier = useRelier();
  const aucuneCommande = useAucuneCommande();

  const r = recData?.reception;
  if (!r) return <p className="empty">Chargement...</p>;
  const peut = peutModifier('E');
  const effectifFournId = fournId ?? r.fournisseur_id ?? null;

  async function relierAction() {
    if (!cmdChoisie) return;
    try {
      await relier.mutateAsync({ receptionId: r!.id, cmdId: cmdChoisie });
      toast(`${r!.id} reliée à ${cmdChoisie} : Réception en cours`);
      navigate(`/receptions/${r!.id}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Impossible de relier');
    }
  }

  async function aucuneCommandeAction() {
    try {
      await aucuneCommande.mutateAsync({ receptionId: r!.id });
      navigate('/receptions');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Impossible');
    }
  }

  return (
    <>
      {!embedded ? (
        <Hdr>
          <div>
            <h2>
              <span className="let">E &middot; </span>Commandes attendues <span className="muted small">relier {r.id}</span>
            </h2>
          </div>
        </Hdr>
      ) : null}

      <Block ro>
        <div className="kv">
          <div className="k">N° réception</div>
          <div>
            <b>{r.id}</b>
          </div>
          <div className="k">Expéditeur</div>
          <div>{r.expediteur || <span className="muted">non lu</span>}</div>
          <div className="k">Date réception</div>
          <div>{fmtDate(r.date_reception)}</div>
          <div className="k">Fournisseur</div>
          <div>
            <select
              value={effectifFournId ?? ''}
              disabled={!peut}
              style={{ textTransform: 'uppercase', fontWeight: 700 }}
              onChange={(e) => {
                setFournId(e.target.value || null);
                setCmdChoisie(null);
              }}
            >
              <option value="">{effectifFournId ? 'choisir...' : 'fournisseur inconnu, choisir...'}</option>
              {(fournisseurs ?? []).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.nom}
                </option>
              ))}
            </select>
          </div>
        </div>
      </Block>

      {!effectifFournId
        ? null
        : (commandes ?? []).length === 0
          ? (
              <p className="empty">
                Aucune commande attendue pour {fournisseurs?.find((f) => f.id === effectifFournId)?.nom ?? ''}.
              </p>
            )
          : (commandes ?? []).map(({ commande: c, lignes }) => {
              const on = cmdChoisie === c.id;
              return (
                <div
                  key={c.id}
                  className={on ? 'choix on' : 'choix'}
                  onClick={() => setCmdChoisie(c.id)}
                >
                  <input type="radio" name="relier" checked={on} disabled={!peut} readOnly />
                  <div style={{ flex: 1 }}>
                    <div className="eh" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', alignItems: 'baseline' }}>
                      <b>{c.id}</b>
                      <b>{(c.fournisseur_lu ?? '').toUpperCase()}</b>
                      <span>Livraison attendue {fmtDate(c.livraison_attendue)}</span>
                      {c.tracking ? (
                        <span>
                          Tracking : <b>{c.tracking}</b>
                        </span>
                      ) : null}
                    </div>
                    {lignes.map((l) => (
                      <div key={l.id} className="small" style={{ marginTop: 3 }}>
                        {l.ref_fournisseur} <b>{kg(l.quantite_kg)}</b>
                        {colisAttendu(l) ? <span className="orange"> colis attendu</span> : null}
                        {l.pret_a_produire ? <span className="muted"> {l.pret_a_produire}</span> : null}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}

      <Actions>
        <Btn
          col={31}
          qui={['LUMECAV']}
          actif={!!cmdChoisie}
          raison="Actif seulement si une commande est sélectionnée"
          onClick={() => void relierAction()}
        >
          Relier
        </Btn>
        <Btn kind="sec" onClick={() => navigate(`/receptions/${r.id}`)}>
          Retour à la réception
        </Btn>
        {!effectifFournId || (commandes ?? []).length === 0 ? (
          <Btn kind="sec" col={32} qui={['LUMECAV']} onClick={() => void aucuneCommandeAction()}>
            Aucune commande
          </Btn>
        ) : null}
      </Actions>
    </>
  );
}
