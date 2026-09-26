import { useMutation } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { queryClient } from '@/lib/queryClient';
import { storage } from '@/adapters/storage';
import { messageEnvoi } from '@/lib/medias';
import { nomUnique, retirerApresRefus } from './lecture';
import { invaliderParcours } from './transverse';

/**
 * Step 33 for real (wave 11, docs/wave11/medias.md). The opening video, recorded in the page
 * or imported from the phone's camera app and reviewed before this runs, goes to storage
 * under reception/{id}/video/{file}; then `f_video_fichier` (0722) checks the object is
 * there and records its path. On a refusal the new object is removed, as for the invoice
 * and the label photo (./lecture.ts). The RPC is called here rather than through the
 * `rpc()` of ./reception.ts, which keeps only the message and so cannot tell a refusal
 * from a lost answer.
 *
 * Every attempt uploads under a name of its own (nomUnique, ./lecture.ts). The capture's
 * name is fixed when the recording stops, so a second "Confirmer" of the same file would
 * otherwise overwrite the object a lost-but-committed first attempt recorded, and the
 * refusal that follows ("Vidéo déjà enregistrée") would then remove the recorded video.
 * A lost answer (no error code) removes nothing and reads as a French sentence; the
 * queries are refreshed on every outcome, so a hidden commit shows as the recorded video.
 *
 * `useVideo` (./reception.ts, f_video) is the simulated recorder of the earlier waves. The
 * screens no longer call it; the function stays for the rows it wrote and their Retour.
 */
export async function enregistrerVideo(a: { receptionId: string; fichier: File }): Promise<void> {
  let chemin: string;
  try {
    chemin = await storage.upload('reception', a.receptionId, 'video', nomUnique(a.fichier));
  } catch (e) {
    throw new Error(messageEnvoi(e));
  }
  const { error } = await supabase.rpc('f_video_fichier', {
    p_reception_id: a.receptionId,
    p_chemin: chemin,
  });
  if (error) {
    // No code: PostgREST never answered and the RPC may have committed, so the object stays.
    if (!error.code) throw new Error(messageEnvoi(error.message));
    await retirerApresRefus(chemin, error);
  }
}

export function useVideoFichier() {
  return useMutation({
    mutationFn: enregistrerVideo,
    // What useVideo's invaliderTout (./reception.ts) refreshes. On error too: a lost answer
    // may hide a commit, and the refreshed reception then shows the video instead of Confirmer.
    onSettled: () => {
      for (const prefixe of ['reception', 'commandes', 'commande', 'produits']) {
        void queryClient.invalidateQueries({ queryKey: [prefixe] });
      }
      invaliderParcours(queryClient);
    },
  });
}
