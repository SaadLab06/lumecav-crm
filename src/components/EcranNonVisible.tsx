import { useSession } from '@/lib/session';

/**
 * Port of the mockup's `pasVisible(k)`, line 1623.
 *
 * Two things it does that seventeen hand-written copies did not (wave 4 finding X2): the
 * heading is the screen's name with the letter prefix stripped, and the sentence names the
 * person. `Écran pas visible pour Gauthier.` is the whole message.
 */
export function EcranNonVisible({ nom }: { nom: string }) {
  const role = useSession().data?.role ?? '';
  return (
    <>
      <h2>{nom}</h2>
      <p className="empty">Écran pas visible pour {role}.</p>
    </>
  );
}
