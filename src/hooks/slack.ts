import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

/**
 * The Slack drain's status, for the one line at the top of the Journal (screen R).
 *
 * Delivery itself is server side (migration 0730): the n8n workflow
 * `deploy/n8n/workflows/slack-envoi.json` reserves outbox rows with `public.notif_reserver`,
 * posts them and marks them with `public.notif_marquer` (both executable by the n8n role
 * `lumecav_notif` only). The browser never sends anything; it
 * only asks `slack_etat()` how that is going, so Lukasz and Admin can tell "nothing is sent
 * yet" apart from "Slack is failing" apart from "all good".
 *
 * `slack_etat` is not in `src/lib/types.generated.ts` yet (regenerated once at the end of the
 * wave), hence the same narrow `as never` cast as `src/hooks/horloge.ts`.
 */

export interface EtatSlack {
  /** False until `app.slack_activer()` runs on the VPS, and again while the kill switch is on. */
  actif: boolean;
  /**
   * When Slack was first switched on, null before that. Not `actif` with a date means the
   * kill switch (`update app.slack_reglage set actif = false`), not "never set up".
   */
  active_le: string | null;
  /** Channels mapped in `app.slack_canal`. */
  canaux: number;
  /** Not sent and not given up. */
  en_attente: number;
  /** Among those, the ones whose last try failed (they are retried). */
  en_erreur: number;
  /** Among those, the ones on a channel with no Slack id: never sent until it is mapped. */
  sans_canal: number;
  /**
   * Among those, the ones waiting more than 15 minutes with no error: nobody is draining
   * (n8n stopped, workflow unpublished). Only meaningful while `actif`.
   */
  en_retard: number;
  /**
   * Given up in the last 7 days: 8 failed tries, 3 reservations with no answer, or a channel
   * still unmapped after a day (the backlog skipped at activation excluded).
   */
  abandonnes_7j: number;
  /** Timestamp of the last message Slack accepted, null when none yet. */
  dernier_envoi: string | null;
}

export const CLE_ETAT_SLACK = ['slack-etat'] as const;

async function lire(): Promise<EtatSlack> {
  const { data, error } = await supabase.rpc('slack_etat' as never, {} as never);
  if (error) throw new Error(error.message);
  return data as unknown as EtatSlack;
}

/** Only for someone who sees screen R: `slack_etat()` refuses everybody else. */
export function useSlackEtat() {
  return useQuery({
    queryKey: CLE_ETAT_SLACK,
    queryFn: lire,
    staleTime: 60_000,
    refetchOnWindowFocus: 'always',
  });
}

export type TonEtatSlack = 'gris' | 'vert' | 'orange';

function pluriel(n: number, mot: string): string {
  return `${n} ${mot}${n > 1 ? 's' : ''}`;
}

const JOUR_PARIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit' });
const HEURE_PARIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });

/** "à 11:05" today in Paris, "le 26/09 à 23:30" otherwise. */
function quand(iso: string, maintenant: Date): string {
  const d = new Date(iso);
  const heure = HEURE_PARIS.format(d);
  return JOUR_PARIS.format(d) === JOUR_PARIS.format(maintenant) ? `à ${heure}` : `le ${JOUR_PARIS.format(d)} à ${heure}`;
}

/**
 * The status line. Grey while Slack has never been switched on (the honest default: nothing
 * leaves the CRM), orange while the kill switch is on, as soon as anything is failing, stuck
 * on an unmapped channel, left waiting with nobody draining, or was given up this week,
 * green otherwise.
 */
export function resumeEtatSlack(e: EtatSlack, maintenant: Date = new Date()): { ton: TonEtatSlack; texte: string } {
  if (!e.actif) {
    const attente = e.en_attente > 0 ? `${pluriel(e.en_attente, 'message')} en attente` : 'aucun message en attente';
    return e.active_le
      ? { ton: 'orange', texte: `Slack coupé : ${attente}, rien n'est envoyé.` }
      : { ton: 'gris', texte: `Slack pas encore branché : ${attente}, rien n'est envoyé.` };
  }

  const problemes = [
    e.en_erreur > 0 ? `${pluriel(e.en_erreur, 'message')} en erreur` : '',
    e.en_retard > 0
      ? `${pluriel(e.en_retard, 'message')} en attente depuis plus de 15 minutes (l'envoi semble arrêté)`
      : '',
    e.sans_canal > 0 ? `${pluriel(e.sans_canal, 'message')} sans canal Slack configuré` : '',
    e.abandonnes_7j > 0
      ? `${pluriel(e.abandonnes_7j, 'message')} abandonné${e.abandonnes_7j > 1 ? 's' : ''} ces 7 derniers jours`
      : '',
  ].filter(Boolean);
  if (problemes.length) {
    return { ton: 'orange', texte: `Slack : ${problemes.join(', ')}.` };
  }

  const envoi = e.dernier_envoi ? `dernier envoi ${quand(e.dernier_envoi, maintenant)}` : "aucun message envoyé pour l'instant";
  const attente = e.en_attente > 0 ? `, ${e.en_attente} en attente` : '';
  return { ton: 'vert', texte: `Slack actif, ${envoi}${attente}.` };
}

/**
 * What the Journal paints from the query. Nothing while loading. When `slack_etat()` fails
 * (0730 missing on a stack, a grant or guard regression, the network) the line says so in
 * orange rather than vanishing, which would look exactly like a build without the feature
 * and hide the one place Slack failures show; stale data after a failed refetch is not
 * shown either, it could be a green that no longer holds.
 */
export function ligneEtatSlack(
  q: { data?: EtatSlack | undefined; isError: boolean },
  maintenant: Date = new Date(),
): { ton: TonEtatSlack; texte: string } | null {
  if (q.isError) return { ton: 'orange', texte: "État de l'envoi Slack indisponible." };
  return q.data ? resumeEtatSlack(q.data, maintenant) : null;
}
