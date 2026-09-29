import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { seDeconnecter } from '@/lib/session';
import { useAcces } from '@/lib/acces';
import { queryClient } from '@/lib/queryClient';
import { Block } from './Block';
import { Btn } from './Btn';
import { MotDePasse } from './MotDePasse';
import { toast } from './toastStore';
import {
  declencherStepUp,
  demarrerInscription,
  executerStepUp,
  fermerMfa,
  figerArrierePlan,
  lireEtatCompte,
  messageMfa,
  noterMfa,
  ouvrirGestionMfa,
  reinitialiserMfa,
  terminerInscription,
  useFacteursMfa,
  useModeMfa,
  verifierObligations,
  type DonneesInscription,
  type EtatCompte,
  type FacteurTotp,
  type ModeMfa,
} from '@/hooks/mfa';

/**
 * Dev build only, and only on request: VITE_MFA_DEV_OFF=1 in .env.local treats every
 * account as not obliged, so the "Je suis" switch to Lukasz or Admin needs no authenticator
 * after each `supabase db reset`. A production build replaces import.meta.env.DEV with false,
 * so this is always false there. The server's aal2 gates (0715, 0740) do not change.
 */
const SANS_2FA_DEV: boolean = import.meta.env.DEV && import.meta.env.VITE_MFA_DEV_OFF === '1';

const lireEtat = SANS_2FA_DEV
  ? async (): Promise<EtatCompte> => ({ ...(await lireEtatCompte()), obligatoire: false })
  : lireEtatCompte;

function estImpose(m: ModeMfa): boolean {
  return m === 'inscription-obligatoire' || m === 'code-obligatoire' || m === 'mot-de-passe-impose';
}

/** The person's own 2FA changed: the Journal row, then the Journal and Retour re-read. */
function noterEtRafraichir(quoi: 'inscription' | 'changement' | 'retrait'): void {
  void noterMfa(quoi).then(() => queryClient.invalidateQueries());
}

/** GoTrue error codes that mean the current session is not aal2. */
function estErreurAal(e: { code?: string; message: string }): boolean {
  return (
    e.code === 'insufficient_aal' ||
    e.message.includes('insufficient_aal') ||
    e.message.includes('MFA requise') ||
    e.message.includes('aal2')
  );
}

/** The only way out of an imposed panel other than doing what it asks. */
function BoutonDeconnexion({ disabled }: { disabled?: boolean }) {
  return (
    <Btn kind="sec" disabled={disabled} onClick={() => void seDeconnecter()}>
      Se déconnecter
    </Btn>
  );
}

// ---------------------------------------------------------------------------
// Step-up prompt: enter the TOTP code to elevate the session to aal2
// ---------------------------------------------------------------------------

interface StepUpProps {
  facteurs: FacteurTotp[];
  /** code-obligatoire: at sign-in, for an account that must use 2FA. Not dismissable. */
  impose: boolean;
  /**
   * Whether "the Admin can remove it from Accès" holds for this account. Not for one that
   * can modify S itself: nobody acts on their own account there (0740 app.compte_cible),
   * and Admin's own lost phone is a server operation (deploy/ACCESS.md).
   */
  indicePerdu: boolean;
  onSucces: () => void;
  onAnnuler: () => void;
}

function StepUp({ facteurs, impose, indicePerdu, onSucces, onAnnuler }: StepUpProps) {
  const [code, setCode] = useState('');
  const [choix, setChoix] = useState('');
  const [enCours, setEnCours] = useState(false);

  const verifies = facteurs.filter((f) => f.status === 'verified');

  // No enrolled factor yet: redirect to the enrollment panel. Imposed, the account has one
  // (verifierObligations checked): the list is only being refreshed.
  if (verifies.length === 0 && impose) {
    return (
      <Block titre="Double authentification obligatoire" centre>
        <p className="empty">Chargement...</p>
        <div className="actions">
          <BoutonDeconnexion />
        </div>
      </Block>
    );
  }
  if (verifies.length === 0) {
    return (
      <Block titre="Double authentification requise" centre>
        <p>
          Cette action nécessite la double authentification. Activez-la d'abord dans le
          panneau "Double authentification".
        </p>
        <div className="actions">
          <Btn
            onClick={() => {
              onAnnuler();
              ouvrirGestionMfa();
            }}
          >
            Configurer la 2FA
          </Btn>
          <Btn kind="sec" onClick={onAnnuler}>
            Annuler
          </Btn>
        </div>
      </Block>
    );
  }

  const facteur = verifies.find((f) => f.id === choix) ?? verifies[0]!;

  async function valider(): Promise<void> {
    if (code.length !== 6) return;
    setEnCours(true);
    try {
      await executerStepUp(facteur.id, code);
      onSucces();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Code incorrect');
      setCode('');
    } finally {
      setEnCours(false);
    }
  }

  return (
    <Block titre={impose ? 'Double authentification obligatoire' : 'Double authentification'} centre>
      <p>
        {impose
          ? 'Entrez le code de votre application d\'authentification pour accéder au CRM.'
          : 'Entrez le code de votre application d\'authentification.'}
      </p>
      <div className="kv">
        {verifies.length > 1 ? (
          <>
            <div className="k">Téléphone</div>
            <div>
              <select value={facteur.id} onChange={(e) => setChoix(e.target.value)}>
                {verifies.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.friendly_name || 'Téléphone'}
                  </option>
                ))}
              </select>
            </div>
          </>
        ) : null}
        <div className="k">Code</div>
        <div>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            value={code}
            autoFocus
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void valider();
            }}
            placeholder="000000"
          />
        </div>
      </div>
      {impose && indicePerdu ? (
        <p className="muted small">
          Téléphone perdu ? L'Admin peut retirer votre double authentification depuis l'écran Accès.
        </p>
      ) : null}
      <div className="actions">
        <Btn actif={code.length === 6 && !enCours} onClick={() => void valider()}>
          {enCours ? 'Vérification...' : 'Confirmer'}
        </Btn>
        {impose ? (
          <BoutonDeconnexion disabled={enCours} />
        ) : (
          <Btn kind="sec" onClick={onAnnuler} disabled={enCours}>
            Annuler
          </Btn>
        )}
      </div>
    </Block>
  );
}

// ---------------------------------------------------------------------------
// Enrollment panel: scan the QR code and confirm with a 6-digit code
// ---------------------------------------------------------------------------

/**
 * One enrolment at a time. StrictMode runs the mount effect twice in development, and two
 * concurrent enrolments race on GoTrue's per-account name check; the second mount reuses
 * the first one's request instead.
 */
let demarrage: Promise<DonneesInscription> | null = null;
function demarrerUneFois(): Promise<DonneesInscription> {
  demarrage ??= demarrerInscription().finally(() => {
    demarrage = null;
  });
  return demarrage;
}

interface InscriptionProps {
  /** inscription-obligatoire: the account may not use the CRM without it. Not dismissable. */
  impose: boolean;
  /** "Changer de téléphone": the factor to remove once the new one is verified. */
  ancienId: string | null;
  onSucces: () => void;
  onAnnuler: () => void;
}

function Inscription({ impose, ancienId, onSucces, onAnnuler }: InscriptionProps) {
  const [donnees, setDonnees] = useState<DonneesInscription | null>(null);
  const [code, setCode] = useState('');
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState('');
  /** Bumped by "Réessayer": a failed start (network, GoTrue) is retried in place. */
  const [essai, setEssai] = useState(0);

  useEffect(() => {
    let actif = true;
    demarrerUneFois().then(
      (d) => {
        if (actif) setDonnees(d);
      },
      (e: unknown) => {
        if (actif) setErreur(e instanceof Error ? e.message : 'Inscription impossible');
      },
    );
    return () => {
      actif = false;
    };
  }, [essai]);

  async function confirmer(): Promise<void> {
    if (!donnees || code.length !== 6) return;
    setEnCours(true);
    try {
      const r = await terminerInscription(donnees.id, code, ancienId);
      if (ancienId) {
        toast(r.ancienRetire ? 'Nouveau téléphone activé, l\'ancien est retiré' : 'Nouveau téléphone activé, mais l\'ancien n\'a pas pu être retiré');
      } else {
        toast('Double authentification activée');
      }
      noterEtRafraichir(ancienId ? 'changement' : 'inscription');
      onSucces();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Code incorrect');
      setCode('');
    } finally {
      setEnCours(false);
    }
  }

  function annuler(): void {
    // The unverified factor would block nothing (the next enrolment clears it), but it
    // need not wait for that.
    if (donnees) void supabase.auth.mfa.unenroll({ factorId: donnees.id });
    onAnnuler();
  }

  const titre = impose
    ? 'Double authentification obligatoire'
    : ancienId
      ? 'Changer de téléphone'
      : 'Activer la double authentification';

  if (erreur) {
    return (
      <Block titre={titre} centre>
        <p>{erreur}</p>
        <div className="actions">
          <Btn
            onClick={() => {
              setErreur('');
              setEssai((n) => n + 1);
            }}
          >
            Réessayer
          </Btn>
          {impose ? <BoutonDeconnexion /> : (
            <Btn kind="sec" onClick={onAnnuler}>
              Fermer
            </Btn>
          )}
        </div>
      </Block>
    );
  }

  if (!donnees) {
    return (
      <Block titre={titre} centre>
        <p className="empty">Chargement...</p>
      </Block>
    );
  }

  return (
    <Block titre={titre}>
      {impose ? (
        <p className="note">
          La double authentification est obligatoire pour votre compte. Installez une application
          d'authentification sur votre téléphone (Google Authenticator, Authy, etc.), puis
          scannez ce code QR.
        </p>
      ) : ancienId ? (
        <p>
          Scannez ce code QR avec le nouveau téléphone. L'ancien sera retiré dès que le nouveau
          est vérifié.
        </p>
      ) : (
        <p>
          Scannez ce code QR avec votre application d'authentification (Google Authenticator,
          Authy, etc.) ou saisissez la clé manuellement.
        </p>
      )}
      <div style={{ textAlign: 'center', margin: '1rem 0' }}>
        {/* qr_code is an SVG data URI returned by supabase-js, never raw HTML */}
        <img src={donnees.qr} alt="QR code 2FA" width={192} height={192} />
      </div>
      <div className="kv">
        <div className="k">Clé manuelle</div>
        <div>
          <code style={{ wordBreak: 'break-all' }}>{donnees.secret}</code>
        </div>
        <div className="k">Code de vérification</div>
        <div>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void confirmer();
            }}
            placeholder="000000"
          />
        </div>
      </div>
      <div className="actions">
        <Btn actif={code.length === 6 && !enCours} onClick={() => void confirmer()}>
          {enCours ? 'Vérification...' : 'Activer'}
        </Btn>
        {impose ? (
          <BoutonDeconnexion disabled={enCours} />
        ) : (
          <Btn kind="sec" onClick={annuler} disabled={enCours}>
            Annuler
          </Btn>
        )}
      </div>
    </Block>
  );
}

// ---------------------------------------------------------------------------
// Enrollment management panel: enrolled phones, change phone, add or remove one
// ---------------------------------------------------------------------------

interface GestionProps {
  facteurs: FacteurTotp[];
  /** mfa_obligatoire (0740): the last phone cannot be removed, only replaced. */
  obligatoire: boolean;
  onFermer: () => void;
  onChangement: () => void;
}

function Gestion({ facteurs, obligatoire, onFermer, onChangement }: GestionProps) {
  const [inscription, setInscription] = useState<{ ancienId: string | null } | null>(null);
  const [enCours, setEnCours] = useState(false);

  async function retirer(ids: string[]): Promise<void> {
    setEnCours(true);
    try {
      for (const id of ids) {
        const { error } = await supabase.auth.mfa.unenroll({ factorId: id });
        if (error) {
          // GoTrue refuses unenroll when the session is aal1 (correct security behaviour:
          // a phished password cannot remove the factor). Route to step-up instead of
          // leaving the user stuck with only a toast.
          if (estErreurAal(error)) {
            declencherStepUp();
            return;
          }
          throw new Error(messageMfa(error));
        }
      }
      toast(ids.length === facteurs.length ? 'Double authentification désactivée' : 'Téléphone retiré');
      noterEtRafraichir('retrait');
      onChangement();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur lors de la suppression');
    } finally {
      setEnCours(false);
    }
  }

  if (inscription) {
    return (
      <Inscription
        impose={false}
        ancienId={inscription.ancienId}
        onSucces={() => {
          setInscription(null);
          onChangement();
        }}
        onAnnuler={() => setInscription(null)}
      />
    );
  }

  if (facteurs.length === 0) {
    return (
      <Block titre="Double authentification">
        <p>La double authentification n'est pas encore activée.</p>
        <div className="actions">
          <Btn onClick={() => setInscription({ ancienId: null })}>Activer la 2FA</Btn>
          <Btn kind="sec" onClick={onFermer}>
            Fermer
          </Btn>
        </div>
      </Block>
    );
  }

  const seul = facteurs.length === 1 ? facteurs[0]! : null;

  return (
    <Block titre="Double authentification">
      <p>La double authentification est activée.</p>
      {obligatoire ? (
        <p className="muted small">
          Elle est obligatoire pour votre compte : vous pouvez changer de téléphone, pas la désactiver.
        </p>
      ) : null}
      <div className="kv">
        {facteurs.map((f) => (
          <div key={f.id} style={{ display: 'contents' }}>
            <div className="k">{f.friendly_name || 'Téléphone'}</div>
            <div>
              {facteurs.length > 1 ? (
                <Btn kind={['sec', 'danger']} actif={!enCours} onClick={() => void retirer([f.id])}>
                  Retirer
                </Btn>
              ) : (
                <span className="ok">Actif</span>
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="actions">
        {seul ? (
          <Btn actif={!enCours} onClick={() => setInscription({ ancienId: seul.id })}>
            Changer de téléphone
          </Btn>
        ) : null}
        <Btn kind="sec" actif={!enCours} onClick={() => setInscription({ ancienId: null })}>
          Ajouter un téléphone
        </Btn>
        {obligatoire ? null : (
          <Btn kind="danger" actif={!enCours} onClick={() => void retirer(facteurs.map((f) => f.id))}>
            {enCours ? 'Suppression...' : 'Désactiver la 2FA'}
          </Btn>
        )}
        <Btn kind="sec" onClick={onFermer}>
          Fermer
        </Btn>
      </div>
    </Block>
  );
}

// ---------------------------------------------------------------------------
// Main portail: full-screen overlay hosting the active panel
// ---------------------------------------------------------------------------

/**
 * MFA and password overlay. Renders inside the authenticated Layout shell.
 *
 * On mount, and on SIGNED_IN and INITIAL_SESSION (not TOKEN_REFRESHED, so a user who
 * dismissed an optional prompt is not nagged on every hourly refresh), it runs
 * verifierObligations() (src/hooks/mfa.ts): an account that can reach an aal2-gated
 * operation (mfa_obligatoire, 0740) must enrol a phone, then type its code, before using
 * the CRM; an account whose password an Admin reset must choose a new one. Those panels
 * cannot be dismissed, only left through "Se déconnecter", and while one stands the page
 * behind is hidden (opaque backdrop) and inert (figerArrierePlan), so neither Tab nor a
 * click reaches it. Any other account with a verified factor gets the optional step-up
 * prompt, as before. In a dev build, VITE_MFA_DEV_OFF=1 lifts the 2FA obligation only
 * (SANS_2FA_DEV above).
 *
 * When an RPC returns 'MFA requise' (M-4), the appeler / rpc helpers call declencherStepUp()
 * which sets the same overlay to 'step-up'. If the user has no enrolled factor they are
 * redirected to the gestion panel.
 */
export function MfaPortail() {
  const mode = useModeMfa();
  const { facteurs, chargement, rafraichir } = useFacteursMfa();
  const [etat, setEtat] = useState<EtatCompte | null>(null);
  const { peutModifier } = useAcces();
  const overlay = useRef<HTMLDivElement>(null);
  const impose = estImpose(mode);

  const reverifier = useCallback(async (): Promise<void> => {
    // An unreadable state keeps the last one read, as the obligations do: a blip must not
    // turn "Changer de téléphone" back into "Désactiver la 2FA".
    const lu = await verifierObligations(supabase.auth, lireEtat);
    if (lu) setEtat(lu);
    await rafraichir();
  }, [rafraichir]);

  // An obligation keeps the CRM out of reach, not only out of sight (figerArrierePlan).
  useEffect(() => {
    if (!impose || !overlay.current) return;
    return figerArrierePlan(overlay.current);
  }, [impose]);

  useEffect(() => {
    void reverifier();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        reinitialiserMfa();
        return;
      }
      // Deferred: a supabase-js call awaited inside this callback can deadlock on the
      // client's own session lock.
      if (session && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) {
        setTimeout(() => void reverifier(), 0);
      }
    });

    return () => {
      subscription.unsubscribe();
      reinitialiserMfa();
    };
  }, [reverifier]);

  if (!mode) return null;

  /** An optional panel is done: close it, then see whether anything is still owed. */
  const terminer = (): void => {
    fermerMfa();
    void reverifier();
  };
  /** An imposed panel is done: the check lifts it, or moves on to the next obligation. */
  const suivant = (): void => {
    void reverifier();
  };

  return (
    <div
      ref={overlay}
      role="dialog"
      aria-modal="true"
      style={{
        position: 'fixed',
        inset: 0,
        // Imposed: the page behind is not shown at all until the obligation is met.
        background: impose ? 'var(--bg)' : 'rgba(0,0,0,0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9000,
        padding: '1rem',
        // A panel taller than a phone screen (the enrolment QR) scrolls instead of being cut
        // off at the top; the child's auto margin keeps it centred whenever it fits.
        overflowY: 'auto',
      }}
      onClick={(e) => {
        // fermerMfa() leaves an imposed panel where it is (src/hooks/mfa.ts diffuser).
        if (e.target === e.currentTarget) fermerMfa();
      }}
    >
      <div style={{ maxWidth: 480, width: '100%', margin: 'auto' }}>
        {chargement ? (
          <Block titre="Double authentification" centre>
            <p className="empty">Chargement...</p>
          </Block>
        ) : mode === 'step-up' ? (
          <StepUp facteurs={facteurs} impose={false} indicePerdu={false} onSucces={terminer} onAnnuler={fermerMfa} />
        ) : mode === 'code-obligatoire' ? (
          <StepUp
            facteurs={facteurs}
            impose
            indicePerdu={!peutModifier('S')}
            onSucces={suivant}
            onAnnuler={fermerMfa}
          />
        ) : mode === 'inscription-obligatoire' ? (
          <Inscription impose ancienId={null} onSucces={suivant} onAnnuler={fermerMfa} />
        ) : mode === 'gestion' ? (
          <Gestion
            facteurs={facteurs}
            obligatoire={etat?.obligatoire ?? false}
            onFermer={fermerMfa}
            onChangement={() => void reverifier()}
          />
        ) : mode === 'mot-de-passe' ? (
          <MotDePasse impose={false} facteurs={facteurs} onFini={terminer} onAnnuler={fermerMfa} />
        ) : mode === 'mot-de-passe-impose' ? (
          <MotDePasse impose facteurs={facteurs} onFini={suivant} onAnnuler={fermerMfa} />
        ) : null}
      </div>
    </div>
  );
}
