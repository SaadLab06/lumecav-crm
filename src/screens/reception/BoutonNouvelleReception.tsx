import { useNavigate } from 'react-router-dom';
import { Btn, toast } from '@/components';
import type { BtnKind } from '@/components';
import { useNouvelleReception } from '@/hooks/reception';

/**
 * "+ Réception", spec step 26 and the entry point to the whole of phase B.
 *
 * The mockup renders it in four places, all calling the same `fNouvelle`: screen E's header
 * (line 1904), screen F's header (1940), screen U's landing list (2582) and U's
 * `colis_attente` step (2652). One component so the label, the column number and the
 * `qui:['LUMECAV']` gate cannot drift between them.
 *
 * `f_nouvelle()` returns the new parcel id, and the mockup opens its Parcours straight
 * away, so this navigates there rather than leaving the person on the list.
 */
export function BoutonNouvelleReception({ kind }: { kind?: BtnKind }) {
  const navigate = useNavigate();
  const creer = useNouvelleReception();

  async function creerEtOuvrir() {
    try {
      const id = await creer.mutateAsync();
      navigate('/parcours/' + id);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Création impossible');
    }
  }

  return (
    <Btn kind={kind} col={26} qui={['LUMECAV']} onClick={() => void creerEtOuvrir()}>
      + Réception
    </Btn>
  );
}
