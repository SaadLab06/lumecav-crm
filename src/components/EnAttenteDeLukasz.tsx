import { estAdmin, useSession } from '@/lib/session';

/**
 * The six decisions Lukasz has not made yet. PLAN.md section 9.
 *
 * Each one gets an orange bordered panel in the screen that would own it, naming the task
 * and what is missing. The data path around it is built; only the decision is absent, so
 * the panel marks a seam and not a gap in the implementation.
 */

export type CodeLukasz = 'LU-06' | 'LU-13' | 'LU-17' | 'LU-18' | 'LU-19' | 'LU-20';

interface Attente {
  titre: string;
  manque: string;
  consequence: string;
}

const ATTENTES: Record<CodeLukasz, Attente> = {
  'LU-06': {
    titre: 'Cartographie du box',
    manque: 'le plan du box et le numéro des emplacements',
    consequence:
      "L'emplacement d'un sachet ne peut pas être attribué et la feuille de picking sort dans un ordre non trié.",
  },
  'LU-13': {
    titre: "Automatisation de l'export des commandes",
    manque:
      "la clé WooCommerce en lecture seule, la façon dont WooCommerce marque une commande exportée (colonne « État d'export ») et l'écriture des grammes sur une variation, puis le J0",
    consequence:
      "Les lignes Vente s'écrivent à l'export des commandes, jamais au paiement. Le CRM est prêt à les recevoir ; tant que l'export n'est pas branché, aucune vente n'entre dans le stock.",
  },
  'LU-17': {
    titre: 'Logique de prix',
    manque: 'la règle de calcul des six prix de vente',
    consequence:
      'Aucun prix ne peut être suggéré ni pré-rempli : les six champs restent vides et saisis à la main, avec le prix au gramme sous chacun.',
  },
  'LU-18': {
    titre: "Flux d'échange produit",
    manque: "le déroulé de l'échange et qui le déclenche",
    consequence:
      "Le type de mouvement « Échange » arrive du CRM SAV, mais le déroulé complet de l'échange n'est pas encore décidé.",
  },
  'LU-19': {
    titre: 'Seuils écart de démarque',
    manque: "à partir de quel écart en grammes une alerte doit partir, et vers qui",
    consequence:
      "L'écart est calculé et journalisé à chaque « Oui », et aucune alerte de vol ou d'erreur de pesée ne part.",
  },
  'LU-20': {
    titre: 'Processus photos et Drive',
    manque: 'le chemin des photos entre le CRM, Drive et WordPress',
    consequence:
      "Les photos sont envoyées dans le stockage du CRM et s'arrêtent là : aucun transfert vers Drive ni vers WordPress.",
  },
};

export function EnAttenteDeLukasz({ code }: { code: CodeLukasz }) {
  const session = useSession();
  const a = ATTENTES[code];
  // Lukasz, 2026-10-20, on LU-20 under the QC photo: "I don't think this message is normal".
  // These panels are notes for whoever builds the CRM, not for the people using it: Admin only.
  if (!estAdmin(session.data?.role)) return null;
  return (
    <div className="lu-attente">
      <div className="lh">
        <span className="lc">{code}</span>
        <span className="lt">En attente de Lukasz : {a.titre}</span>
      </div>
      <div className="lm">
        Manque : {a.manque}. {a.consequence}
      </div>
    </div>
  );
}
