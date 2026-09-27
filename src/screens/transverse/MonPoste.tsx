import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Btn, EcranNonVisible, Empty, TitreEcran, cheminDe, toast } from '@/components';
import type { ScreenProps } from '@/components';
import { PERSONNES } from '@/domain/constants';
import type { Personne, Role } from '@/domain/constants';
import { kindPourTache } from '@/domain/parcours';
import { useAcces } from '@/lib/acces';
import { useSession } from '@/lib/session';
import { useTacheFait, useTaches } from '@/hooks/transverse';
import type { TacheCarte } from '@/hooks/transverse';

/**
 * Q. Mon poste. Port of `renderQ`, `A.qFait` and `A.qOuvrir`,
 * mockup-v31-renders.js lines 1098 to 1116 and mockup-v31-actions.js lines 862 to 884.
 *
 * A task appears only when the person must click in the CRM or decide: an informational
 * notification carries no `pour` and so produces no task at all (PLAN.md section 5). That
 * is structural and nothing on this screen needs to know about it.
 *
 * The card is the spec's: supplier large, the title, the short number (CMD-014), no date,
 * most recent on top. A click opens the Parcours on the step the task belongs to.
 */

/** A lien as the RPC layer writes it. Two shapes are in use across the migrations. */
interface Lien {
  screen?: string;
  arg?: string | null;
  route?: string;
  params?: Record<string, string>;
}

/** Strips the supplier name and the long order number the mockup also strips from a title. */
function titreCourt(t: TacheCarte): string {
  let titre = t.titre.replace(/\s*·\s*CMD-\d{4}-\d{3}\s*$/, '');
  if (t.fournisseur) titre = titre.split(t.fournisseur).join(' ').replace(/\s+/g, ' ').trim();
  return titre.replace(/CMD-\d{4}-(\d{3})/g, 'CMD-$1');
}

export default function MonPoste({ embedded }: ScreenProps) {
  const session = useSession();
  const { peutVoir } = useAcces();
  const role = session.data?.role;

  /**
   * Lukasz and Admin get one tab per person. Driven by who may read the Journal rather than
   * by a role name: with the seeded matrix that is exactly those two, and it stays a cell
   * Lukasz can move on screen S (PLAN.md decision C2).
   */
  const voitToutLeMonde = peutVoir('R');
  const [onglet, setOnglet] = useState<Personne>('Lukasz');
  const perso: Role | undefined = voitToutLeMonde ? onglet : role;

  const { data, isPending } = useTaches(perso);
  const fait = useTacheFait();
  const navigate = useNavigate();

  if (!peutVoir('Q')) {
    return (
      <>
        <EcranNonVisible nom="Mon poste" />
      </>
    );
  }

  /**
   * Where a card lands. The Parcours when the task hangs off an order and the person may
   * open it, carrying the step kind so U lands on that step rather than on the first
   * yellow one; otherwise the screen the `lien` names.
   */
  function ouvrir(t: TacheCarte) {
    const lien = (t.lien ?? {}) as Lien;
    const kind = kindPourTache(t.type, lien.screen ?? null);

    if (t.cmd_id && peutVoir('U')) {
      const q = new URLSearchParams();
      if (kind) q.set('kind', kind);
      if (t.ligne_id) q.set('ligne', t.ligne_id);
      const suffixe = q.toString();
      navigate('/parcours/' + t.cmd_id + (suffixe ? '?' + suffixe : ''));
      return;
    }
    if (t.reception_id && peutVoir('U')) {
      navigate('/parcours/' + t.reception_id);
      return;
    }
    // Stock tasks (pipeline v10). A variety task (couper, remettre, recommander, option_sb,
    // etiquette_speciale) opens its page; box_alerte opens the Box produit tab; a WooCommerce
    // ID to paste opens the Ventes tab, where the waiting lines are; a customer return
    // received by LUMECAV opens Jay's Mouvements on the Réception rows.
    if (lien.screen === 'L' && lien.arg?.startsWith('ref:')) {
      navigate('/stock?ref=' + encodeURIComponent(lien.arg.slice(4)));
      return;
    }
    if (lien.screen === 'L' && lien.arg === 'box') {
      navigate('/stock?onglet=box');
      return;
    }
    if (t.type === 'id_woo') {
      navigate('/stock?onglet=ventes');
      return;
    }
    if (t.type === 'retour_client') {
      navigate('/mouvements?source=' + encodeURIComponent('Réception'));
      return;
    }
    if (lien.route) {
      const params = new URLSearchParams(lien.params ?? {});
      const suffixe = params.toString();
      navigate(lien.route + (suffixe ? '?' + suffixe : ''));
      return;
    }
    if (lien.screen) {
      const chemin = cheminDe(lien.screen);
      navigate(lien.arg ? chemin.replace(/:[A-Za-z]+/, encodeURIComponent(lien.arg)) : chemin);
    }
  }

  async function marquerFait(t: TacheCarte) {
    try {
      await fait.mutateAsync(t.id);
      toast('Fait');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Impossible de fermer la tâche');
    }
  }

  const taches = data ?? [];

  return (
    <>
      <TitreEcran lettre="Q" embedded={embedded} />

      {voitToutLeMonde ? (
        <div className="tabs">
          {PERSONNES.map((p) => (
            <button key={p} type="button" className={onglet === p ? 'cur' : ''} onClick={() => setOnglet(p)}>
              {p}
            </button>
          ))}
        </div>
      ) : null}

      {isPending ? <Empty>Chargement...</Empty> : null}
      {/* Wave 11, asked for by the user: say plainly that there is nothing to do right now,
          and that a task shows up here the moment someone needs this person. */}
      {!isPending && taches.length === 0 ? (
        <Empty>
          {perso === role
            ? "Rien à faire pour vous en ce moment : une tâche apparaîtra ici dès qu'on aura besoin de vous."
            : `Rien à faire pour ${perso ?? ''} en ce moment.`}
        </Empty>
      ) : null}

      {taches.map((t) => (
        <div className="task" key={t.id}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap' }}>
            <div style={{ fontWeight: 800, fontSize: 17, textTransform: 'uppercase', minWidth: 140 }}>
              {t.fournisseur}
            </div>
            <div
              className="tt"
              role="button"
              tabIndex={0}
              onClick={() => ouvrir(t)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  ouvrir(t);
                }
              }}
            >
              {titreCourt(t)}
              {t.court && !/CMD-\d{3}/.test(titreCourt(t)) ? (
                <span className="muted small"> {t.court}</span>
              ) : null}
            </div>
          </div>
          <div>
            <Btn kind="sec" col={7} qui={[t.pour]} onClick={() => void marquerFait(t)}>
              Fait
            </Btn>
          </div>
        </div>
      ))}
    </>
  );
}
