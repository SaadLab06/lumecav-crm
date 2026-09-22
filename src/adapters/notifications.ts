import { supabase } from '@/lib/supabase';

/**
 * The notification outbox. PLAN.md section 6.
 *
 * The mockup has 33 `slack()` call sites. Each one becomes a row in `notification`,
 * inserted inside the same transaction as the business write, with its `col` (spec step
 * number), `canal`, `mention[]`, `titre` and `lignes[]` preserved verbatim. Delivery is a
 * separate step on purpose: a Slack outage must never roll back a business write, and a
 * future `SlackDriver` renders these rows without a single call site changing.
 */

export interface Notification {
  id?: string;
  /** Spec step number, as a string because the mockup writes it as one. */
  col: string;
  canal: string;
  mention: readonly string[];
  titre: string;
  lignes: readonly string[];
  pour?: string | null;
  pour2?: string | null;
  cmd_id?: string | null;
  ligne_id?: string | null;
  reception_id?: string | null;
  tache_titre?: string | null;
  tache_type?: string | null;
}

export interface NotificationDriver {
  send(n: Notification): Promise<void>;
}

/**
 * Local driver. Prints the message the way Slack would lay it out and stamps `sent_at` on
 * the row so the outbox does not redeliver.
 *
 * The update is best effort from the browser: RLS on `notification` grants update to the
 * service role only, so a client side call affects zero rows. That is deliberate. The real
 * drain is a service-role worker; this keeps the seam honest while the demo runs.
 */
export class LogDriver implements NotificationDriver {
  async send(n: Notification): Promise<void> {
    const entete = [n.canal, n.mention.join(' '), n.titre].filter(Boolean).join(' ');
    console.info('[notification:log] col ' + n.col + ' · ' + entete);
    for (const ligne of n.lignes) console.info('    ' + ligne);

    if (!n.id) return;
    const { error } = await supabase
      .from('notification')
      .update({ sent_at: new Date().toISOString() })
      .eq('id', n.id);
    if (error) {
      console.warn('[notification:log] sent_at non marqué (RLS) : ' + error.message);
    }
  }
}

const DRIVERS: Record<string, () => NotificationDriver> = {
  log: () => new LogDriver(),
};

/** `VITE_SLACK_DRIVER=log`. */
export function notificationDriver(): NotificationDriver {
  const nom = String(import.meta.env.VITE_SLACK_DRIVER ?? 'log');
  const fabrique = DRIVERS[nom];
  if (!fabrique) {
    console.warn('VITE_SLACK_DRIVER inconnu : ' + nom + '. Retour au driver log.');
    return new LogDriver();
  }
  return fabrique();
}

export const notifications = notificationDriver();
