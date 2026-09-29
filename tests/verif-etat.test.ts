/**
 * What the product sheet may say about steps 85 and 92 (src/domain/verifIa.ts, gap P1-2), and
 * who may press each of its buttons (QUI_CLIC_FICHE, gap P3-3). Wave 14, docs/wave14/woo.md.
 *
 * The screen is checked as text: the green OK is reachable only through etatVerif, and no
 * hand-written actor list is left in it.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { etatVerif, relancePossible, texteVerif } from '@/domain/verifIa';
import { transitionsFiche } from '@/domain/prix';
import { QUI_CLIC_FICHE } from '@/screens/produits/FichesProduit';

const ecran = readFileSync(new URL('../src/screens/produits/FichesProduit.tsx', import.meta.url), 'utf8');

describe('etatVerif', () => {
  it('rien de stocké : pas de bloc', () => {
    expect(etatVerif(null)).toBeNull();
    expect(etatVerif(undefined)).toBeNull();
    expect(relancePossible(null)).toBe(false);
  });

  it("une ligne d'avant la vague 14 (sans verifie) n'est jamais OK : le pilote de démonstration l'avait écrite", () => {
    const ancienne = { points: [], date: '2026-09-20' };
    expect(etatVerif(ancienne)).toBe('non_verifie');
    expect(texteVerif(ancienne)).toBe('Non vérifié : vérification non faite. À vérifier sur la page.');
    expect(relancePossible(ancienne)).toBe(true);
  });

  it('vérifié sans point ni contrôle manquant : OK, pas de Relancer', () => {
    const r = { points: [], date: '2026-09-28', verifie: true };
    expect(etatVerif(r)).toBe('ok');
    expect(texteVerif(r)).toBe('');
    expect(relancePossible(r)).toBe(false);
  });

  it('vérifié avec des points : orange, Relancer', () => {
    const r = { points: ['orthographe : 2 fautes', ' '], date: '2026-09-28', verifie: true };
    expect(etatVerif(r)).toBe('points');
    expect(texteVerif(r)).toBe('Points signalés : orthographe : 2 fautes');
    expect(relancePossible(r)).toBe(true);
  });

  it('vérifié en partie : orange, dit ce qui manque', () => {
    const r = { points: [], date: '2026-09-28', verifie: true, non_verifies: ['photos : origine Drive du batch (LU-20)'] };
    expect(etatVerif(r)).toBe('partiel');
    expect(texteVerif(r)).toBe('Non vérifié : photos : origine Drive du batch (LU-20). À vérifier sur la page.');
    expect(relancePossible(r)).toBe(true);
  });

  it('non vérifié : orange, avec la raison', () => {
    const r = { points: [], date: '2026-09-28', verifie: false, raison: 'page pas encore publiée' };
    expect(etatVerif(r)).toBe('non_verifie');
    expect(texteVerif(r)).toBe('Non vérifié : page pas encore publiée. À vérifier sur la page.');
    // Points on a non verified report are ignored: nothing checked them.
    expect(etatVerif({ ...r, points: ['x'] })).toBe('non_verifie');
    // verifie must be the boolean true, not a truthy string.
    expect(etatVerif({ points: [], date: '', verifie: 'true' as unknown as boolean })).toBe('non_verifie');
  });
});

describe("FichesProduit.tsx : le vert OK ne s'affiche que par etatVerif", () => {
  it('un seul OK vert, derrière etat === "ok"', () => {
    const verts = [...ecran.matchAll(/<span className="ok">OK<\/span>/g)];
    expect(verts).toHaveLength(1);
    const avant = ecran.slice(Math.max(0, (verts[0]?.index ?? 0) - 40), verts[0]?.index ?? 0);
    expect(avant).toMatch(/etat === 'ok' \? $/);
    expect(ecran).toContain('const etat = etatVerif(rapport);');
  });

  it("aucune décision tirée de la longueur des points", () => {
    expect(ecran).not.toMatch(/points\.length === 0/);
    expect(ecran).not.toMatch(/verifIa\.points|controle2\.points/);
  });
});

describe('QUI_CLIC_FICHE (P3-3)', () => {
  it("aucune liste d'acteurs écrite à la main dans l'écran", () => {
    expect(ecran).not.toMatch(/qui=\{\[/);
    const listes = [...ecran.matchAll(/qui=\{([^}]+)\}/g)].map((m) => m[1]);
    expect(listes.length).toBeGreaterThanOrEqual(13);
    for (const l of listes) expect(l).toMatch(/^QUI_CLIC_FICHE\.\w+$|^qui$/);
  });

  it("chaque arc de transitionsFiche : ceux dont c'est le tour peuvent cliquer", () => {
    const table = QUI_CLIC_FICHE as Record<string, readonly string[]>;
    const manquants: string[] = [];
    for (const arc of transitionsFiche) {
      const qui = table[arc.id];
      // "Corriger cette étape" on a sheet status is pressed in the Parcours (src/domain/parcours.ts), not on screen K.
      if (arc.id === 'k_corriger_fiche') continue;
      if (!qui) {
        manquants.push(arc.id);
        continue;
      }
      for (const a of arc.acteurs) expect(qui, arc.id).toContain(a);
    }
    expect(manquants).toEqual([]);
  });

  it("garde les listes d'avant la vague 14 (aucun droit élargi ni retiré)", () => {
    expect(QUI_CLIC_FICHE).toEqual({
      k_nom_valide: ['Gauthier', 'Lukasz'],
      k_fiche_redigee: ['Gauthier', 'Lukasz'],
      k_lien_modifier: ['Gauthier', 'Lukasz'],
      k_id_woo_retrouve: ['Gauthier', 'Lukasz'],
      k_verif_ia: ['Gauthier'],
      k_photos_ok: ['Karol', 'Lukasz'],
      k_proposer_prix: ['Karol'],
      k_valider_prix: ['Lukasz'],
      k_corriger_prix_proposes: ['Karol', 'Lukasz'],
      k_corriger_prix_valides: ['Lukasz'],
      k_en_ligne: ['Karol', 'Lukasz'],
      k_termine: ['Karol', 'Lukasz'],
      k_controle2: ['Karol'],
    });
  });
});
