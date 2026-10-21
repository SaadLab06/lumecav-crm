import { useEffect, useRef } from 'react';
import { useIsMutating } from '@tanstack/react-query';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Actions, Block, Btn, Dot, EcranNonVisible, Empty, Hdr, Pill, Row, SuiteEtapes, TitreEcran, Who, toast } from '@/components';
import type { ScreenProps } from '@/components';
import { useAcces } from '@/lib/acces';
import { useSession } from '@/lib/session';
import { indexPourTache, peutAgir, prochaineEtape, SEUIL_RETARD } from '@/domain/parcours';
import type { EtapeRedigee, KindEtape } from '@/domain/parcours';
import { etapeParDefaut, useCorriger, useParcours, useParcoursListe } from '@/hooks/transverse';
import { BoutonNouvelleReception } from '@/screens/reception/BoutonNouvelleReception';
import { EcranEtape } from './EcranEtape';

/**
 * U. Parcours. Port of `renderU`, `etapesU`, `indexU` and `renderEtapeU`,
 * mockup-v31-renders.js lines 923 to 1096.
 *
 * One order, one screen, one step at a time, in column order. The step list is derived and
 * never stored (PLAN.md section 0), and the step index lives in the URL
 * (`/parcours/:id/etape/:idx`) rather than in component state, so a Mon poste card and a
 * Suivi row can both link straight to a step.
 *
 * Everyone sees every step, but not every detail: LUMECAV and Gauthier get a bar with the
 * number, the dot, the title and "En attente de CBDOO" for anything that is not theirs.
 * That redaction is applied by the server (`supabase/functions/parcours`), so this screen
 * has nothing to hide: it renders exactly what it was sent.
 */

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/** The bracketed supplier reference a line's step title opens with, or ''. A reference that
 *  holds its own code ("[[TK/I] Teriyaki Sauce] ...", 0750) gives the code, "TK/I". */
function refDansTitre(etape: string): string {
  const m = etape.match(/^\[\[?([^\]]*)\]/);
  return m && m[1] ? m[1] : '';
}

export default function Parcours({ embedded }: ScreenProps) {
  const { id, idx } = useParams<{ id: string; idx: string }>();
  const [recherche] = useSearchParams();
  const navigate = useNavigate();
  const session = useSession();
  const role = session.data?.role;
  const { peutVoir, peutModifier, entreeParLesColis } = useAcces();

  const vue = useParcours(id, role);
  const liste = useParcoursListe(id ? undefined : role);
  const corriger = useCorriger();

  if (!peutVoir('U')) {
    return (
      <>
        <EcranNonVisible nom="Parcours" />
      </>
    );
  }

  if (!id) {
    const d = liste.data;
    return (
      <>
        <Hdr>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
            <h2>
              <span className="let">U &middot; </span>
              {/* Mockup line 2580 reads `S.role==='LUMECAV'?'Colis':'Parcours'`. Testing
                  `peutVoir('A')` put Gauthier on the wrong side of it, because he cannot see
                  the kanban either (wave 4 U1). `entreeParLesColis` is the matrix-derived
                  form of the same distinction. */}
              {entreeParLesColis ? 'Colis' : 'Parcours'}
            </h2>
            {peutModifier('B') ? (
              <Btn kind="big" col={2} onClick={() => navigate('/parcours/nouvelle')}>
                + Nouvelle commande
              </Btn>
            ) : null}
            {peutModifier('F') ? <BoutonNouvelleReception kind="big" /> : null}
          </div>
        </Hdr>

        {/* Mockup line 2584 gates this on `lum || S.role==='Lukasz'`, with `lum` being LUMECAV
            or Admin: the people who handle parcels, plus the owner. From the matrix that is
            `entreeParLesColis` (LUMECAV) or whoever sees R, the Journal (Lukasz and Admin).
            `peutModifier('F')` also let Karol in, which the mockup does not (NEW-7). */}
        {d && d.colis.length && (entreeParLesColis || peutVoir('R')) ? (
          <Block titre="Colis à traiter">
            {d.colis.map((c) => (
              <Row key={c.id} onClick={() => navigate('/parcours/' + c.id)}>
                <span className="rid">{c.id}</span>
                <span>{c.titre}</span>
                {c.echantillons ? <Pill>Échantillons</Pill> : null}
                <span className={c.courant ? '' : 'ok'}>{c.courant || 'terminé'}</span>
              </Row>
            ))}
          </Block>
        ) : null}

        <Block titre="Commandes">
          {d && d.commandes.length ? (
            d.commandes.map((c) => (
              <Row key={c.id} onClick={() => navigate('/parcours/' + c.id)}>
                <span className="rid">{c.titre}</span>
                <span>{c.id}</span>
                <Pill st>{c.statut}</Pill>
                <span className={c.bloque ? 'orange' : ''}>{c.courant || 'terminée'}</span>
              </Row>
            ))
          ) : (
            <Empty>Aucune commande en cours.</Empty>
          )}
        </Block>
      </>
    );
  }

  if (vue.isPending) return <Empty>Chargement...</Empty>;
  if (vue.isError || !vue.data) {
    return <Empty>{vue.error instanceof Error ? vue.error.message : 'Parcours illisible.'}</Empty>;
  }

  const d = vue.data;
  const etapes = d.etapes;
  if (!etapes.length) {
    return (
      <>
        <TitreEcran lettre="U" embedded={embedded} />
        <Empty>Rien à voir sur cette commande pour {role}.</Empty>
      </>
    );
  }

  // A Mon poste card links here carrying the step kind its task belongs to, which is the
  // mockup's `A.qOuvrir` landing rule; without one, `indexU` picks the first yellow step
  // the connected person can act on.
  const parTache = indexPourTache(
    etapes,
    (recherche.get('kind') as KindEtape | null) ?? null,
    recherche.get('ligne'),
  );
  const demande =
    idx !== undefined ? Number(idx) : parTache >= 0 ? parTache : etapeParDefaut(d, role);
  const i = Math.min(Math.max(Number.isFinite(demande) ? demande : 0, 0), etapes.length - 1);
  const x = etapes[i] as EtapeRedigee;

  const versEtape = (k: number) => navigate(`/parcours/${d.id}/etape/${k}`);

  /**
   * Port of the mockup's back button. The label is chosen from the access matrix and never
   * from a person's name (PLAN.md decision C2): whoever sees screen A goes back to the
   * orders, whoever owns the parcel screens goes back to the parcels, everybody else goes
   * back to the list. With the seeded matrix that lands on LUMECAV exactly as the spec says.
   */
  const retour = peutVoir('A')
    ? { label: 'Retour aux commandes', vers: '/commandes' }
    : peutModifier('F')
      ? { label: 'Retour aux colis', vers: '/parcours' }
      : { label: 'Retour à la liste', vers: '/parcours' };

  const suivante = i < etapes.length - 1;
  const avancer = suivante && (x.fait || x.sautee);
  // The person's next yellow step, where a finished step sends them (spec, see prochaineEtape).
  const suite = prochaineEtape(etapes, i, role);
  const peutAgirIci = !x.externe && peutAgir(x.qui2, role);
  // Mockup line 2607: `x.kind==='litige' && !x.fait`, nothing wider. `litige` survives the
  // redaction so the test is the same for a step whose `kind` was stripped (wave 4 U3).
  const titreOrange = x.litige && !x.fait;

  async function corrigerEtape() {
    if (!x.correction) return;
    try {
      await corriger.mutateAsync(x.correction);
      toast('Étape corrigée');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Correction impossible');
    }
  }

  return (
    <>
      <Hdr>
        <div>
          <h2>
            <span className="let">U &middot; </span>
            {d.type === 'reception' ? (
              <>
                Colis <b>{d.id}</b> {d.echantillons ? <Pill>Échantillons</Pill> : null}
              </>
            ) : (
              <>
                {d.titre} <span className="muted small">{d.id}</span> <Pill st>{d.statut}</Pill>
                {d.factureManquante ? <span className="pill ecart">facture manquante</span> : null}
              </>
            )}
          </h2>
        </div>
        <div className="actions" style={{ margin: 0 }}>
          <Btn kind="sec" onClick={() => navigate(retour.vers)}>
            {d.type === 'reception' ? 'Retour aux colis' : retour.label}
          </Btn>
          {d.type === 'commande' && peutVoir('T') ? (
            <Btn kind="sec" onClick={() => navigate('/suivi/' + d.id + '?de=parcours')}>
              Suivi
            </Btn>
          ) : null}
        </div>
      </Hdr>

      {/* Wave 11: once the connected person has no yellow step left, say so and name the
          next step(s) and who takes them, as the redacted payload allows. */}
      <SuiteEtapes id={d.id} />

      <div className="ubar">
        <button
          type="button"
          className="uarrow sec"
          disabled={i === 0}
          onClick={() => versEtape(i - 1)}
          aria-label="Étape précédente"
        >
          &#8592;
        </button>

        <div className="ucenter">
          <div className="small muted">
            Étape {i + 1} / {etapes.length}
          </div>
          <div className={titreOrange ? 'utitle orange' : 'utitle'}>
            {x.sautee ? <Dot /> : x.fait ? <Dot etat="ok" /> : x.dispo ? <Dot etat="cur" /> : <Dot />} {x.etape}
          </div>
          <div className="small">
            <LigneDetail x={x} peutAgirIci={peutAgirIci} />
          </div>
        </div>

        <button
          type="button"
          className={avancer ? 'uarrow' : 'uarrow sec'}
          disabled={!suivante}
          onClick={() => versEtape(i + 1)}
          aria-label="Étape suivante"
        >
          &#8594;
        </button>
      </div>

      {x.correction ? (
        <div className="actions" style={{ justifyContent: 'center', margin: '-6px 0 10px' }}>
          <Btn
            kind="sec"
            qui={x.correction.qui as never}
            disabled={corriger.isPending}
            onClick={() => void corrigerEtape()}
          >
            Corriger cette étape
          </Btn>
        </div>
      ) : null}

      <PointsDeProgression etapes={etapes} courant={i} onAller={versEtape} />

      {!x.fait && x.prerequis === false ? (
        <Block ro className="uwait" titre="À venir">
          <div>{x.etape}</div>
          <div className="small muted" style={{ marginTop: 6 }}>
            {avantMoi(etapes, i)}
          </div>
        </Block>
      ) : (
        <>
          {/* Mockup line 2609: `x.kind==='litige' && !x.fait && S.role==='LUMECAV'`. It used
              to fire on `x.externe && x.bloque`, which caught Gauthier and caught `bloque` on
              `verif` and `presence` as well, so people were told to call CBDOO about a
              dispute that did not exist (wave 4 U3). */}
          {x.litige && !x.fait && entreeParLesColis ? (
            <div className="block" style={{ borderColor: 'var(--orange)' }}>
              <h3 className="orange" style={{ margin: '0 0 6px' }}>
                Litige en cours
              </h3>
              <div>
                <b>Appelle CBDOO pour le régler.</b>
              </div>
            </div>
          ) : null}

          {x.externe ? null : (
            <>
              {!x.fait && !peutAgirIci ? (
                <Block className="uwait" titre={'En attente de ' + x.attenteDe}>
                  <div className={x.litige ? 'orange' : ''}>{x.etape}</div>
                  {d.jours > 0 ? (
                    <div
                      className={d.jours > SEUIL_RETARD ? 'small orange' : 'small muted'}
                      style={{ marginTop: 6 }}
                    >
                      depuis {d.jours} jour{d.jours > 1 ? 's' : ''}
                    </div>
                  ) : null}
                </Block>
              ) : null}

              <div className={!x.fait && !peutAgirIci ? 'ro' : undefined}>
                <EcranEtape etape={x} cmdId={d.type === 'commande' ? d.id : null} statut={d.statut} />
              </div>
            </>
          )}
        </>
      )}

      {/* Lukasz, 2026-10-21: "when I finish this page there is no yellow button to move next
          step". The arrow at the top turns yellow too, but the page ends down here. */}
      {avancer ? (
        <Actions>
          <Btn onClick={() => versEtape(i + 1)}>Étape suivante</Btn>
        </Actions>
      ) : null}
      <AvanceAuto cle={d.id + ' ' + x.etape} fait={x.fait} suite={suite} onAller={versEtape} />
    </>
  );
}

/**
 * The step on screen just got done by a click on this screen (its own button, embedded): go
 * to the person's next yellow step, as the spec's Parcours does. Armed only by a write made
 * while this step was shown not done, so a step someone else finished (a stale cache
 * refetched) never moves the screen; disarmed for good by a correction, so its Retour does
 * not either.
 */
function AvanceAuto({ cle, fait, suite, onAller }: { cle: string; fait: boolean; suite: number; onAller: (k: number) => void }) {
  const ecritures = useIsMutating();
  const etat = useRef<{ cle: string; fait: boolean; arme: boolean; corrige: boolean } | null>(null);
  useEffect(() => {
    const p = etat.current && etat.current.cle === cle ? etat.current : null;
    const corrige = !!p && (p.corrige || (p.fait && !fait));
    const arme = !corrige && ((!!p && p.arme) || (ecritures > 0 && !fait));
    etat.current = { cle, fait, arme, corrige };
    if (p && arme && !p.fait && fait && suite >= 0) onAller(suite);
  }, [cle, fait, suite, onAller, ecritures]);
  return null;
}

/**
 * The step bar's third line: who and when for a step the person may see in full, the
 * collapsed "En attente de ..." label otherwise.
 */
function LigneDetail({ x, peutAgirIci }: { x: EtapeRedigee; peutAgirIci: boolean }) {
  if (x.externe) return <>{x.fait || x.sautee ? '' : 'En attente de ' + x.attenteDe}</>;
  if (x.fait && !x.sautee) {
    return (
      <>
        {x.qui ? <Who role={x.qui} /> : null} {fmtDate(x.quand)} {x.detail ? '· ' + x.detail : ''}
      </>
    );
  }
  if (x.sautee) return <>{x.detail}</>;
  if (peutAgirIci) {
    return (
      <>
        {(x.qui2 ?? []).map((q) => (
          <Who key={q} role={q} />
        ))}
      </>
    );
  }
  return <>{x.attenteDe}</>;
}

/** The last unfinished step before this one, named in the "À venir" panel. */
function avantMoi(etapes: readonly EtapeRedigee[], i: number): string {
  const precedents = etapes.slice(0, i).filter((y) => !y.fait);
  const p = precedents[precedents.length - 1];
  return p ? 'après : ' + p.etape : '';
}

const GROUPE_COMMANDE = ['devis', 'fournisseur', 'lignes', 'verif', 'paiement', 'expedition'];
const GROUPE_COLIS = ['colis', 'colis_attente', 'video', 'ech', 'fiche_colis', 'relier', 'photos_ech'];

/**
 * `.udots`. The steps grouped the way the mockup groups them: the order, then the parcel,
 * then one group per product line, then the tail. Each dot is clickable and carries its
 * step title as a tooltip.
 */
function PointsDeProgression({
  etapes,
  courant,
  onAller,
}: {
  etapes: readonly EtapeRedigee[];
  courant: number;
  onAller: (i: number) => void;
}) {
  const nomDuGroupe = (y: EtapeRedigee): string => {
    if (y.kind && GROUPE_COMMANDE.includes(y.kind)) return 'Commande';
    if (y.kind && GROUPE_COLIS.includes(y.kind)) return 'Colis';
    // A redacted step carries no kind, so it is grouped by the bracketed reference its
    // title already shows, which is all the restricted view exposes anyway.
    return refDansTitre(y.etape) || 'Fin';
  };

  const groupes: { nom: string; items: { y: EtapeRedigee; k: number }[] }[] = [];
  etapes.forEach((y, k) => {
    const nom = nomDuGroupe(y);
    const dernier = groupes[groupes.length - 1];
    if (!dernier || dernier.nom !== nom) groupes.push({ nom, items: [{ y, k }] });
    else dernier.items.push({ y, k });
  });

  return (
    <div className="udots">
      {groupes.map((g, gi) => (
        <span key={gi} className={g.items.some((it) => it.k === courant) ? 'ugrp cur' : 'ugrp'}>
          <span className="ugl">
            {g.nom}{' '}
            <span className="muted">
              {g.items.filter((it) => it.y.fait).length}/{g.items.length}
            </span>
          </span>
          <span className="ugd">
            {g.items.map(({ y, k }) => (
              <button
                key={k}
                type="button"
                className={[
                  'udot',
                  y.sautee ? '' : y.fait ? 'ok' : y.dispo ? 'cur' : '',
                  y.litige && !y.fait ? 'warn' : '',
                  k === courant ? 'sel' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                title={y.etape + (y.sautee ? ' (sautée)' : '')}
                onClick={() => onAller(k)}
              />
            ))}
          </span>
        </span>
      ))}
    </div>
  );
}
