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
    titre: 'Automatisation de export des commandes',
    manque: "le format de export et le seuil qui déclenche l'alerte",
    consequence: "L'alerte de manque de stock local est écrite mais rien ne l'appelle.",
  },
  'LU-17': {
    titre: 'Logique de prix',
    manque: 'la règle de calcul des six prix de vente',
    consequence:
      'Aucun prix ne peut être suggéré ni pré-rempli : les six champs restent vides et saisis à la main, avec le prix au gramme sous chacun.',
  },
  'LU-18': {
    titre: 'Flux de remplacement produit',
    manque: 'le déroulé du remplacement et qui le déclenche',
    consequence:
      "Le type de mouvement « remplacement » existe, mais aucun écran ne permet d'en créer un.",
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
  const a = ATTENTES[code];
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
