import { useState } from 'react';
import type { KeyboardEvent } from 'react';
import { seDeconnecter, useSession } from '@/lib/session';
import {
  changerMonMotDePasse,
  ErreurCompte,
  MDP_LONGUEUR_MIN,
  MESSAGE_ENREGISTREMENT,
  noterMotDePasseChange,
  problemeMotDePasse,
} from '@/hooks/comptes';
import type { Enregistrement } from '@/hooks/comptes';
import type { FacteurTotp } from '@/hooks/mfa';
import { Block } from './Block';
import { Btn } from './Btn';
import { toast } from './toastStore';

/**
 * "Changer mon mot de passe" (wave 14, P1-5). Opened from the top bar, or imposed after an
 * Admin reset or request (mode mot-de-passe-impose), in which case it cannot be dismissed:
 * the way out is a new password or "Se déconnecter".
 *
 * The current password is checked first (a throwaway sign-in, src/hooks/comptes.ts). With a
 * 2FA factor and an aal1 session GoTrue refuses the change (insufficient_aal): the form then
 * asks for the code as well and runs the step-up itself, so nothing typed is lost.
 *
 * A change GoTrue accepted but mot_de_passe_change() did not record is said as such, never
 * as a plain success: "Réessayer" records it without a second change, or, when an Admin
 * asked for a new password in between, the form asks for one more change.
 */
export interface MotDePasseProps {
  impose: boolean;
  facteurs: FacteurTotp[];
  onFini: () => void;
  onAnnuler: () => void;
}

export function MotDePasse({ impose, facteurs, onFini, onAnnuler }: MotDePasseProps) {
  const session = useSession();
  const [actuel, setActuel] = useState('');
  const [nouveau, setNouveau] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [besoinCode, setBesoinCode] = useState(false);
  const [facteurId, setFacteurId] = useState('');
  const [code, setCode] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  /** The password changed, its record did not: only "Réessayer" is left to do. */
  const [enAttente, setEnAttente] = useState(false);

  const probleme = problemeMotDePasse(nouveau, confirmation, actuel);
  const facteur = facteurs.find((f) => f.id === facteurId) ?? facteurs[0];
  const pret = Boolean(actuel) && probleme === null && (!besoinCode || code.length === 6) && !enCours;

  function conclure(r: Enregistrement): void {
    if (r === 'enregistre') {
      toast('Mot de passe changé');
      onFini();
      return;
    }
    setErreur(MESSAGE_ENREGISTREMENT[r]);
    setEnAttente(r === 'en-attente');
    if (r === 'a-refaire') {
      setActuel('');
      setNouveau('');
      setConfirmation('');
    }
  }

  async function reessayer(): Promise<void> {
    setEnCours(true);
    try {
      conclure(await noterMotDePasseChange());
    } finally {
      setEnCours(false);
    }
  }

  async function valider(): Promise<void> {
    if (!pret) return;
    const email = session.data?.email ?? '';
    setEnCours(true);
    setErreur(null);
    try {
      conclure(
        await changerMonMotDePasse({
          email,
          actuel,
          nouveau,
          code: besoinCode && facteur ? { facteurId: facteur.id, valeur: code } : null,
        }),
      );
    } catch (e) {
      if (e instanceof ErreurCompte && e.code === 'insufficient_aal' && facteurs.length > 0) {
        setBesoinCode(true);
      }
      setErreur(e instanceof Error ? e.message : 'Changement impossible');
      setCode('');
    } finally {
      setEnCours(false);
    }
  }

  function surEntree(e: KeyboardEvent): void {
    if (e.key === 'Enter') void valider();
  }

  if (enAttente) {
    return (
      <Block titre={impose ? 'Choisissez un nouveau mot de passe' : 'Changer mon mot de passe'}>
        <p className="orange">{erreur}</p>
        <div className="actions">
          <Btn actif={!enCours} onClick={() => void reessayer()}>
            {enCours ? 'Enregistrement...' : 'Réessayer'}
          </Btn>
          {impose ? (
            <Btn kind="sec" disabled={enCours} onClick={() => void seDeconnecter()}>
              Se déconnecter
            </Btn>
          ) : (
            <Btn kind="sec" disabled={enCours} onClick={onFini}>
              Fermer
            </Btn>
          )}
        </div>
      </Block>
    );
  }

  return (
    <Block titre={impose ? 'Choisissez un nouveau mot de passe' : 'Changer mon mot de passe'}>
      {impose ? (
        <p className="note">
          Votre mot de passe a été réinitialisé, ou l'Admin vous demande d'en choisir un nouveau.
          Choisissez-en un que vous seul connaissez.
        </p>
      ) : null}
      <div className="form">
        <label htmlFor="mdpActuel">Mot de passe actuel</label>
        <input
          id="mdpActuel"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={actuel}
          onChange={(e) => setActuel(e.target.value)}
          onKeyDown={surEntree}
        />
        <label htmlFor="mdpNouveau">Nouveau mot de passe</label>
        <input
          id="mdpNouveau"
          type="password"
          autoComplete="new-password"
          value={nouveau}
          onChange={(e) => setNouveau(e.target.value)}
          onKeyDown={surEntree}
        />
        <label htmlFor="mdpConfirmation">Confirmer</label>
        <input
          id="mdpConfirmation"
          type="password"
          autoComplete="new-password"
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
          onKeyDown={surEntree}
        />
        {besoinCode ? (
          <>
            {facteurs.length > 1 ? (
              <>
                <label htmlFor="mdpFacteur">Téléphone</label>
                <select id="mdpFacteur" value={facteur?.id ?? ''} onChange={(e) => setFacteurId(e.target.value)}>
                  {facteurs.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.friendly_name || 'Téléphone'}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
            <label htmlFor="mdpCode">Code à 6 chiffres</label>
            <input
              id="mdpCode"
              type="text"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              onKeyDown={surEntree}
              placeholder="000000"
            />
          </>
        ) : null}
      </div>
      <p className="muted small">
        Au moins {MDP_LONGUEUR_MIN} caractères, avec une minuscule, une majuscule et un chiffre. Vos autres
        appareils seront déconnectés.
      </p>
      {nouveau && probleme ? <p className="orange small">{probleme}</p> : null}
      {erreur ? <p className="orange">{erreur}</p> : null}
      <div className="actions">
        {/* On a phone the orange paragraph above already says the rule once a password is typed. */}
        <Btn actif={pret} raison={probleme ?? ''} raisonTel={!nouveau} onClick={() => void valider()}>
          {enCours ? 'Vérification...' : 'Changer le mot de passe'}
        </Btn>
        {impose ? (
          <Btn kind="sec" disabled={enCours} onClick={() => void seDeconnecter()}>
            Se déconnecter
          </Btn>
        ) : (
          <Btn kind="sec" disabled={enCours} onClick={onAnnuler}>
            Annuler
          </Btn>
        )}
      </div>
    </Block>
  );
}
