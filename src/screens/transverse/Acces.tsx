import { useState } from 'react';
import { Block, Btn, EcranNonVisible, Empty, Table, TitreEcran, Tr, Who, toast } from '@/components';
import type { ScreenProps } from '@/components';
import { ECRANS_ACCES, NIVEAUX, ROLES } from '@/domain/constants';
import type { Niveau, Role } from '@/domain/constants';
import { estAdmin, useSession } from '@/lib/session';
import { useAcces } from '@/lib/acces';
import { useDefinirAcces, useMatriceComplete } from '@/hooks/transverse';
import { dateHeure, texteRetraitPartiel, useActionCompte, useComptes } from '@/hooks/comptes';
import type { ActionCompte, Compte } from '@/hooks/comptes';
import { declencherStepUp } from '@/hooks/mfa';

/**
 * S. Accès. Port of `renderS` and `A.acces`, mockup-v31-renders.js lines 1135 to 1152.
 *
 * The matrix is data, not a compile time constant: a cell changed here takes effect on the
 * next query with no deploy, which is exactly what makes every other screen's
 * `peutVoir` / `peutModifier` gate meaningful (PLAN.md section 1.6).
 *
 * The Admin column is immutable, and is guarded three times over: this screen never renders
 * a control for it, `s_acces` refuses it, and a trigger on the table refuses it again. The
 * one place in the app outside `src/lib/` where a role is named is that column test, and it
 * goes through `estAdmin` for exactly that reason.
 *
 * Below the matrix, for whoever can modify S, the Comptes block (wave 14, P1-5 and P1-6):
 * each account's last sign-in and 2FA state, and the Admin actions on another person's
 * account. The server gates all of it on S modifier and aal2 (migration 0740); this screen
 * only decides whether to render the block.
 */
export default function Acces({ embedded }: ScreenProps) {
  const { peutVoir, peutModifier } = useAcces();
  const { data, isPending } = useMatriceComplete();
  const definir = useDefinirAcces();

  if (!peutVoir('S')) {
    return (
      <>
        <EcranNonVisible nom="Accès" />
      </>
    );
  }

  const modifiable = peutModifier('S');
  const matrice = new Map((data ?? []).map((c) => [c.ecran + '|' + c.role, c.niveau]));
  const niveauDe = (ecran: string, role: Role): Niveau => matrice.get(ecran + '|' + role) ?? 'rien';

  async function changer(ecran: string, role: Role, niveau: Niveau) {
    try {
      await definir.mutateAsync({ ecran, role, niveau });
      toast('Accès mis à jour');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Modification refusée');
    }
  }

  return (
    <>
      <TitreEcran lettre="S" embedded={embedded} />
      {isPending ? <Empty>Chargement...</Empty> : null}

      <Block>
        <Table>
          <tbody>
            <tr>
              <th>Écran</th>
              {ROLES.map((r) => (
                <th key={r}>
                  <Who role={r} />
                </th>
              ))}
            </tr>
            {ECRANS_ACCES.map(([cle, label]) => (
              <Tr key={cle}>
                <td>
                  <b>{label}</b>
                </td>
                {ROLES.map((r) => {
                  const valeur = niveauDe(cle, r);
                  // Mockup line 2712: `k==='S' && r==='Admin'`, one cell, so an admin cannot
                  // lock themselves out of this screen. Locking the whole Admin column made
                  // the other twenty cells read-only too (wave 4 S1).
                  const verrouille = cle === 'S' && estAdmin(r);
                  return (
                    <td key={r}>
                      {modifiable && !verrouille ? (
                        <select
                          value={valeur}
                          disabled={definir.isPending}
                          onChange={(e) => void changer(cle, r, e.target.value as Niveau)}
                        >
                          {NIVEAUX.map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className={valeur === 'rien' ? 'muted' : ''}>{valeur}</span>
                      )}
                    </td>
                  );
                })}
              </Tr>
            ))}
          </tbody>
        </Table>
      </Block>

      {modifiable ? <Comptes /> : null}
    </>
  );
}

/* ---------------------------------------------------------------------------
 * Comptes
 * ------------------------------------------------------------------------- */

interface Demande {
  compte: Compte;
  action: ActionCompte;
}

const LIBELLE_ACTION: Record<ActionCompte, string> = {
  reinitialiser_mdp: 'Réinitialiser le mot de passe',
  retirer_2fa: 'Retirer la 2FA (téléphone perdu)',
  exiger_mdp: 'Demander un nouveau mot de passe',
};

function texteConfirmation({ compte, action }: Demande): string {
  const qui = compte.nom || compte.role;
  switch (action) {
    case 'reinitialiser_mdp':
      return (
        qui +
        ' : le mot de passe sera remplacé par un mot de passe provisoire, affiché une seule fois ici. ' +
        'Ses sessions ouvertes seront fermées (dans l\'heure au plus tard), et un nouveau mot de passe lui sera demandé à la prochaine connexion.'
      );
    case 'retirer_2fa':
      return (
        qui +
        ' : la double authentification sera retirée.' +
        (compte.obligatoire
          ? ' Elle reste obligatoire pour ce compte : un nouveau téléphone sera demandé à la prochaine connexion.'
          : '')
      );
    case 'exiger_mdp':
      return qui + ' : un nouveau mot de passe sera demandé à la prochaine connexion.';
  }
}

function Comptes() {
  const session = useSession();
  const moi = session.data?.userId ?? null;
  const comptes = useComptes(true);
  const action = useActionCompte();
  const [demande, setDemande] = useState<Demande | null>(null);
  const [provisoire, setProvisoire] = useState<{ qui: string; motDePasse: string; journal: boolean } | null>(null);
  /** An action that did only part of its job (a 2FA removal GoTrue half refused). */
  const [avertissement, setAvertissement] = useState<string | null>(null);

  const erreur = comptes.error instanceof Error ? comptes.error.message : null;

  if (erreur && erreur.includes('MFA requise')) {
    return (
      <Block titre="Comptes">
        <p>Entrez le code de votre double authentification pour voir et gérer les comptes.</p>
        <div className="actions">
          <Btn onClick={declencherStepUp}>Entrer mon code</Btn>
        </div>
      </Block>
    );
  }

  async function confirmer(): Promise<void> {
    if (!demande) return;
    const { compte, action: quoi } = demande;
    const qui = compte.nom || compte.role;
    setAvertissement(null);
    try {
      const r = await action.mutateAsync({ action: quoi, id: compte.id });
      setDemande(null);
      if (quoi === 'reinitialiser_mdp' && r.mot_de_passe) {
        setProvisoire({ qui, motDePasse: r.mot_de_passe, journal: r.journal !== false });
      } else if (quoi === 'retirer_2fa' && (r.restants ?? 0) > 0) {
        // The account keeps a phone: it is still asked for a code it may not have.
        setAvertissement(texteRetraitPartiel(qui, r.retires ?? 0, r.restants ?? 0));
      } else if (quoi === 'retirer_2fa') {
        toast('Double authentification retirée pour ' + qui + (r.journal === false ? ' (Journal non écrit)' : ''));
      } else {
        toast('Nouveau mot de passe demandé à ' + qui);
      }
    } catch (e) {
      setDemande(null);
      toast(e instanceof Error ? e.message : 'Action refusée');
    }
  }

  function copier(texte: string): void {
    void navigator.clipboard?.writeText(texte).then(
      () => toast('Copié'),
      () => toast('Copie impossible : recopiez-le à la main'),
    );
  }

  return (
    <Block titre="Comptes">
      <p className="muted small">
        La double authentification est obligatoire pour tout compte qui peut modifier cet écran ou
        annuler une commande. Une réinitialisation ferme les sessions ouvertes de la personne, dans l'heure au plus tard.
      </p>

      {provisoire ? (
        <div className="info">
          <p>
            Mot de passe provisoire de {provisoire.qui} : <code>{provisoire.motDePasse}</code>
          </p>
          <p className="small">
            Il ne sera plus affiché. Transmettez-le à la personne, qui en choisira un nouveau à sa
            connexion.
            {provisoire.journal ? '' : ' Le Journal n\'a pas pu être écrit.'}
          </p>
          <div className="actions">
            <Btn kind="sec" onClick={() => copier(provisoire.motDePasse)}>
              Copier
            </Btn>
            <Btn onClick={() => setProvisoire(null)}>J'ai noté</Btn>
          </div>
        </div>
      ) : null}

      {demande ? (
        <div className="note">
          <p>{texteConfirmation(demande)}</p>
          <div className="actions">
            <Btn kind="danger" actif={!action.isPending} onClick={() => void confirmer()}>
              {action.isPending ? 'En cours...' : LIBELLE_ACTION[demande.action]}
            </Btn>
            <Btn kind="sec" disabled={action.isPending} onClick={() => setDemande(null)}>
              Annuler
            </Btn>
          </div>
        </div>
      ) : null}

      {avertissement ? <p className="orange">{avertissement}</p> : null}
      {comptes.isPending ? <Empty>Chargement...</Empty> : null}
      {erreur ? <p className="orange">{erreur}</p> : null}

      {comptes.data ? (
        <Table>
          <tbody>
            <tr>
              <th>Compte</th>
              <th>Identifiant</th>
              <th>Dernière connexion</th>
              <th>Double authentification</th>
              <th>Mot de passe</th>
              <th />
            </tr>
            {comptes.data.map((c) => (
              <Tr key={c.id}>
                <td>
                  <Who role={c.role} />
                  {c.nom && c.nom !== c.role ? <span className="small"> {c.nom}</span> : null}
                </td>
                <td className="small">{c.email}</td>
                <td className="small">{dateHeure(c.derniere_connexion) || <span className="muted">jamais</span>}</td>
                <td className="small">
                  {c.facteurs > 0 ? (
                    <>
                      <span className="ok">Active</span>
                      {c.dernier_facteur ? <span className="muted"> depuis le {dateHeure(c.dernier_facteur)}</span> : null}
                    </>
                  ) : c.obligatoire ? (
                    <span className="orange">Obligatoire, pas encore activée</span>
                  ) : (
                    <span className="muted">Non activée</span>
                  )}
                </td>
                <td className="small">{c.mdp_a_changer ? <span className="orange">À changer</span> : null}</td>
                <td>
                  {c.id === moi ? (
                    <span className="muted small">Votre compte : boutons en haut de page</span>
                  ) : (
                    <div className="actions">
                      <Btn
                        kind="sec"
                        actif={!action.isPending}
                        onClick={() => setDemande({ compte: c, action: 'reinitialiser_mdp' })}
                      >
                        {LIBELLE_ACTION.reinitialiser_mdp}
                      </Btn>
                      {c.facteurs > 0 ? (
                        <Btn
                          kind="sec"
                          actif={!action.isPending}
                          onClick={() => setDemande({ compte: c, action: 'retirer_2fa' })}
                        >
                          {LIBELLE_ACTION.retirer_2fa}
                        </Btn>
                      ) : null}
                      {c.mdp_a_changer ? null : (
                        <Btn
                          kind="sec"
                          actif={!action.isPending}
                          onClick={() => setDemande({ compte: c, action: 'exiger_mdp' })}
                        >
                          {LIBELLE_ACTION.exiger_mdp}
                        </Btn>
                      )}
                    </div>
                  )}
                </td>
              </Tr>
            ))}
          </tbody>
        </Table>
      ) : null}
    </Block>
  );
}
