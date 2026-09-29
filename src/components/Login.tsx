import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { CLE_SESSION, seConnecter, useSession } from '@/lib/session';
import { Block } from './Block';

/**
 * Sign in. Six seeded accounts exist locally, one per role, all with the password
 * `lumecav`. Role is an authenticated identity and never a UI field: assumption A2.
 */
export function Login() {
  const [email, setEmail] = useState('');
  const [motDePasse, setMotDePasse] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const session = useSession();

  async function soumettre(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    setEnCours(true);
    try {
      await seConnecter(email.trim(), motDePasse);
      await qc.invalidateQueries({ queryKey: CLE_SESSION });
      navigate('/', { replace: true });
    } catch (err) {
      setErreur(err instanceof Error ? err.message : 'Connexion impossible');
    } finally {
      setEnCours(false);
    }
  }

  if (session.data) return <Navigate to="/" replace />;

  return (
    <div id="main">
      <div className="login">
        <h2>CRM LUMECAV</h2>
        <p className="lead">Connexion</p>
        <Block>
          <form onSubmit={(e) => void soumettre(e)}>
            <div className="form">
              <label htmlFor="email">Adresse e-mail</label>
              <input
                id="email"
                type="text"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <label htmlFor="mdp">Mot de passe</label>
              <input
                id="mdp"
                type="password"
                autoComplete="current-password"
                value={motDePasse}
                onChange={(e) => setMotDePasse(e.target.value)}
              />
            </div>
            <div className="actions">
              <div>
                <button type="submit" className="btn" disabled={enCours}>
                  {enCours ? 'Connexion...' : 'Se connecter'}
                </button>
              </div>
            </div>
            {erreur ? <p className="err">{erreur}</p> : null}
            {/* The only recovery is an Admin reset (Accès, block Comptes; wave 14, P1-5). */}
            <p className="muted small">Mot de passe oublié ? Demandez à l&apos;Admin de le réinitialiser.</p>
          </form>
        </Block>
      </div>
    </div>
  );
}

export default Login;
