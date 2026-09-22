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

const racine = document.getElementById('root');
if (!racine) throw new Error('Élément #root introuvable dans index.html');

createRoot(racine).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
