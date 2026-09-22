/**
 * The 21 screens, their French names, their route paths and the module each one lives in.
 *
 * This is the single table `src/router.tsx` builds every route from and the single table
 * `Nav` resolves a letter to a path with. It exists as its own module only to keep the
 * router out of the component import graph, which would otherwise be a cycle:
 * router imports Layout imports Nav.
 *
 * Wave 2 agents never open this file and never open `router.tsx`. Dropping a module at the
 * `module` path below, with a default export taking `ScreenProps`, is all it takes for a
 * route to stop rendering the placeholder and start rendering the real screen.
 */

export interface EcranCRM {
  /** The spec letter. It stays visible in the screen header, as the mockup prints it. */
  lettre: string;
  /** French screen name, verbatim from the spec and the mockup. */
  nom: string;
  /** Path under `src/screens/`, without the extension. */
  module: string;
  /** Route paths. The first one is the canonical link target. */
  chemins: readonly string[];
}

export const ECRANS: readonly EcranCRM[] = [
  { lettre: 'A', nom: 'Commandes', module: 'commandes/Commandes', chemins: ['/commandes'] },
  { lettre: 'B', nom: 'Nouvelle commande', module: 'commandes/NouvelleCommande', chemins: ['/parcours/nouvelle'] },
  { lettre: 'C', nom: 'Fiche commande', module: 'commandes/FicheCommande', chemins: ['/commandes/:cmdId'] },
  { lettre: 'D', nom: 'Fournisseurs', module: 'commandes/Fournisseurs', chemins: ['/fournisseurs'] },
  { lettre: 'E', nom: 'Commandes attendues', module: 'reception/CommandesAttendues', chemins: ['/commandes-attendues'] },
  { lettre: 'F', nom: 'Réceptions', module: 'reception/Receptions', chemins: ['/receptions'] },
  { lettre: 'G', nom: 'Réception de commande', module: 'reception/ReceptionCommande', chemins: ['/receptions/:recId'] },
  { lettre: 'H', nom: 'Contrôle qualité', module: 'reception/ControleQualite', chemins: ['/controle/:ligneId'] },
  { lettre: 'I', nom: 'Litiges', module: 'reception/Litiges', chemins: ['/litiges'] },
  { lettre: 'J', nom: 'Étiquettes', module: 'reception/Etiquettes', chemins: ['/etiquettes/:ligneId'] },
  { lettre: 'O', nom: 'Noms proposés', module: 'reception/NomsProposes', chemins: ['/noms'] },
  { lettre: 'K', nom: 'Fiches produit', module: 'produits/FichesProduit', chemins: ['/produits'] },
  { lettre: 'L', nom: 'Stock', module: 'stock/Stock', chemins: ['/stock'] },
  { lettre: 'M', nom: 'Scan', module: 'stock/Scan', chemins: ['/scan'] },
  { lettre: 'N', nom: 'Mouvements', module: 'stock/Mouvements', chemins: ['/mouvements'] },
  { lettre: 'P', nom: 'Box produit', module: 'stock/BoxProduits', chemins: ['/box-produits'] },
  { lettre: 'Q', nom: 'Mon poste', module: 'transverse/MonPoste', chemins: ['/mon-poste'] },
  { lettre: 'R', nom: 'Journal', module: 'transverse/Journal', chemins: ['/journal'] },
  { lettre: 'S', nom: 'Accès', module: 'transverse/Acces', chemins: ['/acces'] },
  { lettre: 'T', nom: 'Suivi', module: 'transverse/Suivi', chemins: ['/suivi', '/suivi/:cmdId'] },
  {
    lettre: 'U',
    nom: 'Parcours',
    module: 'transverse/Parcours',
    chemins: ['/parcours', '/parcours/:id', '/parcours/:id/etape/:idx'],
  },
];

const PAR_LETTRE = new Map(ECRANS.map((e) => [e.lettre, e]));

export function ecran(lettre: string): EcranCRM | undefined {
  return PAR_LETTRE.get(lettre);
}

/** Canonical, parameter free link target for a screen letter. */
export function cheminDe(lettre: string): string {
  return PAR_LETTRE.get(lettre)?.chemins[0] ?? '/mon-poste';
}
