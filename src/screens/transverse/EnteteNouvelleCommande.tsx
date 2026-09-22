import { useNavigate } from 'react-router-dom';
import { Btn, Dot, Hdr, Who } from '@/components';

/**
 * The wrapper screen U puts around B1 at `/parcours/nouvelle`, mockup lines 2568 to 2576.
 *
 * The order does not exist yet, so there is no Parcours to derive: U prints its own header,
 * an `Annuler` button and a frozen step bar reading `Étape 1` / `Devis` / Lukasz, and only
 * then embeds B1. As soon as the order exists the real Parcours takes over. React routed
 * straight to B1 and showed its `B1 · Nouvelle commande` header instead (wave 4 U5).
 *
 * It lives here rather than in `Parcours.tsx` because `NouvelleCommande` renders it and
 * `Parcours.tsx` already renders `NouvelleCommande` through `EcranEtape`.
 */
export function EnteteNouvelleCommande() {
  const navigate = useNavigate();

  return (
    <>
      <Hdr>
        <div>
          <h2>
            <span className="let">U &middot; </span>Nouvelle commande
          </h2>
        </div>
        <div className="actions" style={{ margin: 0 }}>
          <Btn kind="sec" onClick={() => navigate('/parcours')}>
            Annuler
          </Btn>
        </div>
      </Hdr>

      <div className="ubar">
        <button type="button" className="uarrow" disabled aria-label="Étape précédente">
          &#8592;
        </button>
        <div className="ucenter">
          <div className="small muted">Étape 1</div>
          <div className="utitle">
            <Dot etat="cur" /> Devis
          </div>
          <div className="small">
            <Who role="Lukasz" />
          </div>
        </div>
        <button type="button" className="uarrow" disabled aria-label="Étape suivante">
          &#8594;
        </button>
      </div>
    </>
  );
}
