/**
 * The notification outbox. PLAN.md section 6.
 *
 * The mockup has 33 `slack()` call sites. Each one became a row in `notification`, inserted
 * by the RPC inside the same transaction as the business write (`app.notifier`, migration
 * 0200), with its `col` (spec step number), `canal`, `mention[]`, `titre` and `lignes[]`
 * preserved verbatim. A Slack outage can therefore never roll back a business write.
 *
 * Delivery is server side, never in the browser (wave 14, migration 0730): the n8n workflow
 * `deploy/n8n/workflows/slack-envoi.json` reserves queued rows with `public.notif_reserver`,
 * posts them to Slack with the bot token it alone holds, and records the answer with
 * `public.notif_marquer`. Nothing is sent until `app.slack_activer()` runs on the VPS; the
 * Journal screen shows which state it is in (`src/hooks/slack.ts`).
 *
 * What stays here is the row's shape and a console driver for local debugging. No screen
 * calls it: the browser has no update right on `notification` (0009) and must not, so the
 * old `sent_at` stamp from here is gone.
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

/** Prints a message the way Slack would lay it out. Writes nothing anywhere. */
export class LogDriver implements NotificationDriver {
  async send(n: Notification): Promise<void> {
    const entete = [n.canal, n.mention.join(' '), n.titre].filter(Boolean).join(' ');
    console.info('[notification:log] col ' + n.col + ' · ' + entete);
    for (const ligne of n.lignes) console.info('    ' + ligne);
  }
}

const DRIVERS: Record<string, () => NotificationDriver> = {
  log: () => new LogDriver(),
};

/**
 * `VITE_SLACK_DRIVER=log`, the only browser driver. deploy/deploy.sh still sets it; the value
 * no longer decides whether Slack messages leave (the server does, see above).
 */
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
