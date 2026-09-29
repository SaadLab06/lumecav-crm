/**
 * The confirmation texts a click shows, where what they promise depends on the server.
 *
 * A toast that says "tâche dans le Mon poste de X" is a claim about rows the RPC wrote. The
 * mockup's wording was copied onto a few buttons whose RPC follows the spec card instead
 * (wave 14 P1-11), so the text lives here, next to the rule it states, and
 * `tests/messages.test.ts` ties each text to what the RPC actually writes.
 *
 * None of them says a Slack message was sent: until the Slack drain is switched on
 * (docs/wave14, P0-1) a notification is only a row waiting to go out.
 *
 * Dependency free like the rest of `src/domain/**` (PLAN.md risk R2).
 */

/**
 * Step 18, "Marquer comme expédié". The card: "Message Slack à LUMECAV, information seule :
 * pas de tâche, LUMECAV voit la commande sur Colis (règle du 21/09)". c_expedier queues the
 * notification with no `pour`, so no task exists to point at.
 */
export function messageExpedie(cmdId: string): string {
  return `${cmdId} : Expédié. LUMECAV la voit sur Colis (pas de tâche)`;
}

export type DecisionLitige = 'Prêt à produire' | 'Problème fournisseur' | 'Retour fournisseur';

/**
 * Steps 48 and 67, the ruling. The card: a "Litige tranché" task for LUMECAV on every
 * decision, and for Karol too on Retour fournisseur only ("Karol n'est dans la boucle que
 * pour un retour, décision du 18/09"), which is what i_trancher writes.
 *
 * `nomAValider`: a new product sent back without its Réf. CBDOO still blocks the closure
 * (step 80, "un Retour fournisseur d'un nouveau produit sans Réf. CBDOO bloque la
 * clôture"), so the text says who unblocks it.
 */
export function messageLitigeTranche(ref: string, decision: DecisionLitige, nomAValider = false): string {
  const retour = decision === 'Retour fournisseur';
  const taches = retour ? 'tâches dans le Mon poste de LUMECAV et Karol' : 'tâche dans le Mon poste de LUMECAV';
  const suite = retour && nomAValider ? '. Nom à valider par Gauthier avant la clôture' : '';
  return `${ref} : ${decision}, ${taches}${suite}`;
}

/**
 * Step 10, "Débloquer". True since migration 0734: c_debloquer recomputes the 3
 * comparisons (spec step 10, "Les 3 comparaisons recalculées"), unticks the 4 boxes and
 * gives Karol an "à re-vérifier" task.
 */
export const MESSAGE_DEBLOQUE = 'Débloquée : comparaisons recalculées, cases décochées, tâche dans le Mon poste de Karol';

/* ---------- the B3 line draft, SECURITY_AUDIT.md F8 ---------- */

/**
 * What a draft line write answers once Lukasz has clicked Valider des lignes on another
 * screen. The same words as the refusal of the `ligne_brouillon_verrou` trigger (migration 0735).
 */
export const LIGNES_DEJA_VALIDEES = 'Lignes déjà validées : rechargez la commande';

/**
 * A draft update or delete whose row the policy no longer lets through matches zero rows
 * and PostgREST answers 200 with an empty body, which used to read as "saved". The hooks
 * ask for the touched ids back and call this on them.
 */
export function exigerLigneTouchee(lignes: readonly unknown[] | null | undefined): void {
  if (!lignes || lignes.length === 0) throw new Error(LIGNES_DEJA_VALIDEES);
}

/**
 * The text a failed write shows. A thrown `Error` and a PostgREST error object both carry
 * `message` (the trigger's "Lignes déjà validées : ..." arrives as the latter); anything
 * else gets `defaut` rather than "[object Object]".
 */
export function messageErreur(e: unknown, defaut: string): string {
  if (e instanceof Error && e.message) return e.message;
  if (typeof e === 'object' && e !== null && 'message' in e) {
    const m = (e as { message: unknown }).message;
    if (typeof m === 'string' && m) return m;
  }
  return defaut;
}

/* ---------- step 80, "Vérifier la clôture" ---------- */

/** What the check found: closed, or still waiting on something this view may not show. */
export function messageVerifierCloture(cmdId: string, statut: string | null | undefined): string {
  return statut === 'Clôturée' ? `${cmdId} : Clôturée` : `${cmdId} : clôture pas encore possible`;
}
