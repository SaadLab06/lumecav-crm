import { useMutation } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { queryClient } from '@/lib/queryClient';
import { ai } from '@/adapters/ai';
import { storage } from '@/adapters/storage';
import { CLE_COMMANDE, CLE_COMMANDES } from './commandes';
import { invaliderParcours } from './transverse';
import { declencherStepUp } from './mfa';

/**
 * C4 with a real invoice (steps 20 and 21, `VITE_AI_DRIVER=n8n`): the file goes to storage
 * and to the OCR at once, then `c_facture_lue` (0719) records it and runs the double check
 * against the quote from the lines read. An unreadable invoice takes the illisible path,
 * where Karol types the date by hand (`useDateFactureManuelle`, unchanged).
 *
 * The fixtures twin is `useUploaderFacture` in ./commandes.ts (`c_facture`, variante).
 */
export function useFactureLue() {
  return useMutation({
    mutationFn: async (a: { cmdId: string; fichier: File }): Promise<{ illisible: boolean }> => {
      const [chemin, lecture] = await Promise.all([
        storage.upload('commande', a.cmdId, 'facture', a.fichier),
        ai.lirePiece('facture', a.fichier),
      ]);
      const lu = lecture.illisible ? null : lecture.lu;
      const { error } = await supabase.rpc('c_facture_lue', {
        p_cmd_id: a.cmdId,
        p_fichier: chemin,
        // The generator types every date argument as non null; the RPC takes NULL (no date read).
        p_date: (lu?.dateFacture ?? null) as string,
        p_lignes: (lu?.lignes ?? []).map((l) => ({ ref: l.ref, q: l.q, p: l.p })),
        p_illisible: lu === null,
      });
      if (error) {
        if (error.message.includes('MFA requise')) declencherStepUp();
        throw new Error(error.message);
      }
      return { illisible: lu === null || (lu.lignes ?? []).length === 0 };
    },
    onSuccess: (_d, a) => {
      void queryClient.invalidateQueries({ queryKey: CLE_COMMANDES });
      void queryClient.invalidateQueries({ queryKey: CLE_COMMANDE(a.cmdId) });
      invaliderParcours(queryClient);
    },
  });
}
