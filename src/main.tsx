import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

/**
 * Archivo at the four weights the mockup uses, self hosted through `@fontsource/archivo`.
 * No Google Fonts call, so the app works offline and on a VPS behind a firewall.
 */
import '@fontsource/archivo/400.css';
import '@fontsource/archivo/500.css';
import '@fontsource/archivo/600.css';
import '@fontsource/archivo/800.css';
import './index.css';

import App from './App';
import { bloquerDepotHorsZone } from './lib/depot';

bloquerDepotHorsZone();

/**
 * A tab opened before a deploy still asks for the old build's screen files. deploy keeps
 * them for 30 days (remote-install.sh), and past that a failed screen load reloads the page
 * once onto the new build instead of "Failed to fetch dynamically imported module"
 * (Lukasz, 2026-10-19). One reload a minute at most, so a real outage cannot loop.
 */
window.addEventListener('vite:preloadError', (e) => {
  try {
    const derniere = Number(sessionStorage.getItem('rechargement-build') ?? 0);
    if (Date.now() - derniere < 60_000) return;
    sessionStorage.setItem('rechargement-build', String(Date.now()));
  } catch {
    // No sessionStorage: reload anyway, the browser keeps no loop going without a new deploy.
  }
  e.preventDefault();
  window.location.reload();
});

const racine = document.getElementById('root');
if (!racine) throw new Error('Élément #root introuvable dans index.html');

createRoot(racine).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
