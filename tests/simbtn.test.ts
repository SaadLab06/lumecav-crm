/**
 * tests/simbtn.test.ts
 *
 * SimBtn (the mockup's SIM() helper) shows only once the database has confirmed the
 * simulated clock (wave 12, docs/wave12/simulations.md). On the real clock, and while the
 * flag is loading or failed, it renders nothing: fail closed. The server refuses the same
 * RPCs on the real clock (0724, tests/simulations-fermees.test.ts).
 *
 * Rendered to static markup in node (react-dom/server), with the horloge_reelle cache entry
 * set by hand: no DOM, no network, the component tree exactly as the app mounts it.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { SimBtn } from '@/components/SimBtn';
import { CLE_HORLOGE_REELLE } from '@/hooks/horloge';

type Etat = 'chargement' | 'erreur' | boolean;

function rendu(etat: Etat): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (typeof etat === 'boolean') {
    client.setQueryData(CLE_HORLOGE_REELLE, etat);
  } else if (etat === 'erreur') {
    // What useQuery holds after lireReelle() threw: no data, an error.
    client
      .getQueryCache()
      .build(client, { queryKey: CLE_HORLOGE_REELLE })
      .setState({ status: 'error', error: new Error('réseau'), data: undefined } as never);
  }
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(SimBtn, null, 'Vente site (WooCommerce)')),
  );
}

describe('SimBtn', () => {
  it("s'affiche sur l'horloge simulée confirmée", () => {
    const html = rendu(false);
    expect(html).toContain('class="sim"');
    expect(html).toContain('Simulation');
    expect(html).toContain('Vente site (WooCommerce)');
  });

  it("ne rend rien sur l'horloge réelle", () => {
    expect(rendu(true)).toBe('');
  });

  it("ne rend rien tant que l'horloge n'est pas connue (chargement)", () => {
    expect(rendu('chargement')).toBe('');
  });

  it("ne rend rien si la lecture de l'horloge a échoué", () => {
    expect(rendu('erreur')).toBe('');
  });
});
