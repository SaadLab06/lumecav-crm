import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

/**
 * Server alerts (wave 14, docs/gaps.md P1-7).
 *
 * deploy/veille/lumecav-veille.sh checks the server every 10 minutes and records each check
 * through `app.veille_noter()` (migration 0741). `veille_alertes()` returns the open ones to
 * whoever may modify screen S (Accès), which the seeded matrix gives to Admin alone, and
 * refuses everyone else: the hook only asks when the caller holds that right, so nobody
 * else ever sends the request. It also refuses a session that has not passed its second
 * factor ('MFA requise'): that read fails quietly (no step-up prompt from a background
 * poll) and the band stays hidden until the session is aal2.
 *
 * The alerts are not tasks: Admin never owns a task, and Mon poste keeps the spec's task
 * model. They show as a banner under the top bar (src/components/AlertesServeur.tsx).
 */

export type EtatAlerte = 'alerte' | 'critique';

export interface AlerteServeur {
  cle: string;
  etat: EtatAlerte;
  titre: string;
  detail: string;
  /**
   * ISO timestamp: when this state started. Null on the synthetic row saying the watchdog
   * never reported at all (no date to give, none invented).
   */
  depuis: string | null;
  /** ISO timestamp: the last watchdog run that reported it (null on that same row). */
  maj_le: string | null;
}

export const CLE_VEILLE = ['veille_alertes'] as const;

/** The watchdog runs every 10 minutes; the banner asks every 5 and when the tab regains focus. */
export const INTERVALLE_VEILLE_MS = 5 * 60_000;

async function lire(): Promise<AlerteServeur[]> {
  // Narrow escape hatch (see src/hooks/horloge.ts): veille_alertes is not in the generated types.
  const { data, error } = await supabase.rpc('veille_alertes' as never, {} as never);
  if (error) throw new Error(error.message);
  return (data as unknown as AlerteServeur[] | null) ?? [];
}

/** The open server alerts. `actif` false (no S modifier): no request at all. */
export function useAlertesServeur(actif: boolean) {
  return useQuery({
    queryKey: CLE_VEILLE,
    queryFn: lire,
    enabled: actif,
    staleTime: 60_000,
    refetchInterval: INTERVALLE_VEILLE_MS,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

const DEPUIS_PARIS = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** "depuis le 28/09 à 04:30", Paris time. Empty for null or a value that is not a date. */
export function libelleDepuis(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = Object.fromEntries(DEPUIS_PARIS.formatToParts(d).map((p) => [p.type, p.value]));
  return `depuis le ${parts.day}/${parts.month} à ${parts.hour}:${parts.minute}`;
}

/** The banner's headline: "Serveur : 1 alerte", "Serveur : 2 alertes dont 1 critique". */
export function titreAlertes(alertes: readonly AlerteServeur[]): string {
  const n = alertes.length;
  const critiques = alertes.filter((a) => a.etat === 'critique').length;
  const base = `Serveur : ${n} alerte${n > 1 ? 's' : ''}`;
  if (critiques === 0) return base;
  if (critiques === n) return `Serveur : ${n} alerte${n > 1 ? 's' : ''} critique${n > 1 ? 's' : ''}`;
  return `${base} dont ${critiques} critique${critiques > 1 ? 's' : ''}`;
}
