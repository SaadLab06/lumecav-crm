import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { Block } from './Block';
import { Btn } from './Btn';
import { toast } from './toastStore';
import {
  declencherStepUp,
  executerStepUp,
  fermerMfa,
  ouvrirGestionMfa,
  useFacteursMfa,
  useModeMfa,
  type FacteurTotp,
} from '@/hooks/mfa';

/** GoTrue error codes that mean the current session is not aal2. */
function estErreurAal(message: string): boolean {
  return (
    message.includes('insufficient_aal') ||
    message.includes('MFA requise') ||
    message.includes('aal2')
  );
}

// ---------------------------------------------------------------------------
// Step-up prompt: enter the TOTP code to elevate the session to aal2
// ---------------------------------------------------------------------------

interface StepUpProps {
  facteurs: FacteurTotp[];
  onSucces: () => void;
  onAnnuler: () => void;
}

function StepUp({ facteurs, onSucces, onAnnuler }: StepUpProps) {
  const [code, setCode] = useState('');
  const [enCours, setEnCours] = useState(false);

  // No enrolled factor yet: redirect to the enrollment panel.
  if (facteurs.length === 0 || !facteurs.some((f) => f.status === 'verified')) {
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

  const facteur = facteurs.find((f) => f.status === 'verified')!;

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
    <Block titre="Double authentification" centre>
      <p>Entrez le code de votre application d'authentification.</p>
      <div className="kv">
        <div className="k">Code</div>
        <div>
          <input
            type="text"
            inputMode="numeric"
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
      <div className="actions">
        <Btn actif={code.length === 6 && !enCours} onClick={() => void valider()}>
          {enCours ? 'Vérification...' : 'Confirmer'}
        </Btn>
        <Btn kind="sec" onClick={onAnnuler} disabled={enCours}>
          Annuler
        </Btn>
      </div>
    </Block>
  );
}

// ---------------------------------------------------------------------------
// Enrollment panel: scan the QR code and confirm with a 6-digit code
// ---------------------------------------------------------------------------

interface InscriptionProps {
  onSucces: () => void;
  onAnnuler: () => void;
}

interface DonneesInscription {
  id: string;
  totp: { qr_code: string; secret: string };
}

function Inscription({ onSucces, onAnnuler }: InscriptionProps) {
  const [donnees, setDonnees] = useState<DonneesInscription | null>(null);
  const [code, setCode] = useState('');
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState('');

  useEffect(() => {
    async function demarrer(): Promise<void> {
      const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp' });
      if (error) {
        setErreur(error.message);
        return;
      }
      setDonnees(data as unknown as DonneesInscription);
    }
    void demarrer();
  }, []);

  async function confirmer(): Promise<void> {
    if (!donnees || code.length !== 6) return;
    setEnCours(true);
    try {
      await executerStepUp(donnees.id, code);
      toast('Double authentification activée');
      onSucces();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Code incorrect');
      setCode('');
    } finally {
      setEnCours(false);
    }
  }

  if (erreur) {
    return (
      <Block titre="Erreur" centre>
        <p>{erreur}</p>
        <div className="actions">
          <Btn kind="sec" onClick={onAnnuler}>
            Fermer
          </Btn>
        </div>
      </Block>
    );
  }

  if (!donnees) {
    return (
      <Block titre="Double authentification" centre>
        <p className="empty">Chargement...</p>
      </Block>
    );
  }

  return (
    <Block titre="Activer la double authentification">
      <p>
        Scannez ce code QR avec votre application d'authentification (Google Authenticator,
        Authy, etc.) ou saisissez la clé manuellement.
      </p>
      <div style={{ textAlign: 'center', margin: '1rem 0' }}>
        {/* qr_code is an SVG data URI returned by supabase-js, never raw HTML */}
        <img src={donnees.totp.qr_code} alt="QR code 2FA" width={192} height={192} />
      </div>
      <div className="kv">
        <div className="k">Clé manuelle</div>
        <div>
          <code style={{ wordBreak: 'break-all' }}>{donnees.totp.secret}</code>
        </div>
        <div className="k">Code de vérification</div>
        <div>
          <input
            type="text"
            inputMode="numeric"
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
        <Btn kind="sec" onClick={onAnnuler} disabled={enCours}>
          Annuler
        </Btn>
      </div>
    </Block>
  );
}

// ---------------------------------------------------------------------------
// Enrollment management panel: shows enrolled state, allows enroll / unenroll
// ---------------------------------------------------------------------------

interface GestionProps {
  facteurs: FacteurTotp[];
  onFermer: () => void;
  onRafraichir: () => void;
}

function Gestion({ facteurs, onFermer, onRafraichir }: GestionProps) {
  const [inscription, setInscription] = useState(false);
  const [suppressionEnCours, setSuppressionEnCours] = useState(false);

  async function supprimer(facteurId: string): Promise<void> {
    setSuppressionEnCours(true);
    try {
      const { error } = await supabase.auth.mfa.unenroll({ factorId: facteurId });
      if (error) {
        // GoTrue refuses unenroll when the session is aal1 (correct security behaviour:
        // a phished password cannot remove the factor). Route to step-up instead of
        // leaving the user stuck with only a toast.
        if (estErreurAal(error.message)) {
          declencherStepUp();
          return;
        }
        throw new Error(error.message);
      }
      toast('Double authentification désactivée');
      onRafraichir();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Erreur lors de la suppression');
    } finally {
      setSuppressionEnCours(false);
    }
  }

  if (inscription) {
    return (
      <Inscription
        onSucces={() => {
          setInscription(false);
          onRafraichir();
        }}
        onAnnuler={() => setInscription(false)}
      />
    );
  }

  const facteurActif = facteurs.find((f) => f.status === 'verified');

  return (
    <Block titre="Double authentification">
      {facteurActif ? (
        <>
          <p>La double authentification est activée.</p>
          <div className="actions">
            <Btn
              kind="danger"
              actif={!suppressionEnCours}
              onClick={() => void supprimer(facteurActif.id)}
            >
              {suppressionEnCours ? 'Suppression...' : 'Désactiver la 2FA'}
            </Btn>
            <Btn kind="sec" onClick={onFermer}>
              Fermer
            </Btn>
          </div>
        </>
      ) : (
        <>
          <p>La double authentification n'est pas encore activée.</p>
          <div className="actions">
            <Btn onClick={() => setInscription(true)}>Activer la 2FA</Btn>
            <Btn kind="sec" onClick={onFermer}>
              Fermer
            </Btn>
          </div>
        </>
      )}
    </Block>
  );
}

// ---------------------------------------------------------------------------
// Main portail: full-screen overlay hosting the active panel
// ---------------------------------------------------------------------------

/**
 * MFA overlay. Renders inside the authenticated Layout shell.
 *
 * On mount it calls getAuthenticatorAssuranceLevel(): if the session is at aal1 but the
 * user has a verified TOTP factor, the step-up prompt opens automatically so the session
 * is elevated before any protected action is attempted. The same check runs on SIGNED_IN
 * and INITIAL_SESSION events (not TOKEN_REFRESHED, so a user who dismissed the prompt is
 * not nagged on every hourly refresh).
 *
 * When an RPC returns 'MFA requise' (M-4), the appeler / rpc helpers call declencherStepUp()
 * which sets the same overlay to 'step-up'. If the user has no enrolled factor they are
 * redirected to the gestion panel.
 */
export function MfaPortail() {
  const mode = useModeMfa();
  const { facteurs, chargement, rafraichir } = useFacteursMfa();

  useEffect(() => {
    async function verifierNiveau(): Promise<void> {
      const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (data?.nextLevel === 'aal2' && data.currentLevel !== 'aal2') {
        declencherStepUp();
      }
    }

    void verifierNiveau();

    // Limit to sign-in events only. TOKEN_REFRESHED fires every hour and would nag a
    // user who deliberately cancelled the step-up prompt.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (session && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) {
        void verifierNiveau();
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  if (!mode) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(0,0,0,0.45)',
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
        if (e.target === e.currentTarget) fermerMfa();
      }}
    >
      <div style={{ maxWidth: 480, width: '100%', margin: 'auto' }}>
        {chargement ? (
          <Block titre="Double authentification" centre>
            <p className="empty">Chargement...</p>
          </Block>
        ) : mode === 'step-up' ? (
          <StepUp facteurs={facteurs} onSucces={fermerMfa} onAnnuler={fermerMfa} />
        ) : mode === 'gestion' ? (
          <Gestion
            facteurs={facteurs}
            onFermer={fermerMfa}
            onRafraichir={() => void rafraichir()}
          />
        ) : null}
      </div>
    </div>
  );
}
