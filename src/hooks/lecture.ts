import { useMutation } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { queryClient } from '@/lib/queryClient';
import { ai } from '@/adapters/ai';
import { storage } from '@/adapters/storage';
import { CLE_COMMANDE, CLE_COMMANDES } from './commandes';
import { invaliderParcours } from './transverse';
import { declencherStepUp } from './mfa';

/**
 * C4 with a real invoice (steps 20 and 21, `VITE_AI_DRIVER=n8n`): the OCR reads the file,
 * then the file goes to storage under a name of its own, then `c_facture_lue` (0719, 0721)
 * records it and runs the double check against the quote from the lines read. An unreadable
 * invoice takes the illisible path, where Karol types the date by hand
 * (`useDateFactureManuelle`); since 0721 so does a read that found lines but no date.
 *
 * The fixtures twin is `useUploaderFacture` in ./commandes.ts (`c_facture`, variante).
 * The parcel label photo (steps 27 and 29) follows the same order: `useEtiquetteLue` below.
 */

export interface ResultatFactureLue {
  /** No line read: c_facture_lue took the illisible path (no double check, no date). */
  illisible: boolean;
  /** No invoice date stored, illisible or not: the screen asks for it by hand. */
  sansDate: boolean;
}

/**
 * The chosen file renamed `{UTC yyyymmddhhmmss}_{name}`, the name made path safe with
 * cheminFichier's rule (same bytes, type and lastModified). Storage upserts on
 * `{entity}/{id}/{field}/{name}`, so a second `image.jpg` would overwrite the bytes the
 * current column points at, and Retour, which puts the previous path back (0719 for the
 * invoice, f_photo_etiquette's inverse for the label), would restore a path whose file is
 * gone. This is the one place an invoice or label photo name is made unique; the screens
 * pass the file as chosen.
 */
export function nomUnique(f: File, maintenant: Date = new Date()): File {
  const stamp = maintenant.toISOString().replace(/\D/g, '').slice(0, 14);
  const nom = f.name.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'fichier';
  return new File([f], stamp + '_' + nom, { type: f.type, lastModified: f.lastModified });
}

/**
 * After a stored file's RPC failed. Only when PostgREST answered (the error has a code): the
 * transaction rolled back, so nothing points at the new object. A network failure may hide a
 * commit, and removing the object then would leave the column pointing at nothing. A refused
 * delete is ignored: the object is an orphan, not a loss. Also used by step 33's video
 * (./video.ts).
 */
export async function retirerApresRefus(chemin: string, error: { code?: string; message: string }): Promise<never> {
  if (error.code) await storage.remove(chemin).catch(() => undefined);
  if (error.message.includes('MFA requise')) declencherStepUp();
  throw new Error(error.message);
}

/**
 * Read, then store, then record. The read comes first so a service failure (the driver
 * throws, src/adapters/ai.ts reponseLecture) leaves nothing behind: no object, no row, no
 * illisible. If the RPC then answers with an error, the object it would have pointed at is
 * removed, best effort.
 */
export async function lireEtEnregistrerFacture(a: { cmdId: string; fichier: File }): Promise<ResultatFactureLue> {
  const lecture = await ai.lirePiece('facture', a.fichier);
  const chemin = await storage.upload('commande', a.cmdId, 'facture', nomUnique(a.fichier));
  const lu = lecture.illisible ? null : lecture.lu;
  const { error } = await supabase.rpc('c_facture_lue', {
    p_cmd_id: a.cmdId,
    p_fichier: chemin,
    // The generator types every date argument as non null; the RPC takes NULL (no date read).
    p_date: (lu?.dateFacture ?? null) as string,
    p_lignes: (lu?.lignes ?? []).map((l) => ({ ref: l.ref, q: l.q, p: l.p })),
    p_illisible: lu === null,
  });
  if (error) await retirerApresRefus(chemin, error);
  const illisible = lu === null || (lu.lignes ?? []).length === 0;
  // c_facture_lue stores no date on the illisible path, and none when the read had none.
  return { illisible, sansDate: illisible || !lu?.dateFacture };
}

export function useFactureLue() {
  return useMutation({
    mutationFn: lireEtEnregistrerFacture,
    onSuccess: (_d, a) => {
      void queryClient.invalidateQueries({ queryKey: CLE_COMMANDES });
      void queryClient.invalidateQueries({ queryKey: CLE_COMMANDE(a.cmdId) });
      invaliderParcours(queryClient);
    },
  });
}

/**
 * Step 27 and 29 with a real photo (Receptions `photoEtiquetteReelle`): the same order as
 * the invoice. Read first, so an outage stores and records nothing; then the photo under a
 * unique name, so a retake never overwrites the bytes of the photo the row (or its Retour)
 * points at; then f_photo_etiquette, and on a refusal the new object is removed. The RPC is
 * called here rather than through usePhotoEtiquette (./reception.ts), whose rpc() keeps only
 * the message and so cannot tell a refusal from a lost answer.
 */
export async function lireEtEnregistrerEtiquette(a: { receptionId: string; fichier: File }): Promise<void> {
  const lu = await ai.lireEtiquetteFichier(a.fichier);
  const chemin = await storage.upload('reception', a.receptionId, 'photo_etiquette', nomUnique(a.fichier));
  const { error } = await supabase.rpc('f_photo_etiquette', {
    p_reception_id: a.receptionId,
    p_photo: chemin,
    p_lecture: lu.illisible ? 'illisible' : 'ok',
    // Left out when not read: the RPC's NULL defaults.
    p_expediteur: lu.exp,
    p_transporteur: lu.transp,
  });
  if (error) await retirerApresRefus(chemin, error);
}

export function useEtiquetteLue() {
  return useMutation({
    mutationFn: lireEtEnregistrerEtiquette,
    // What usePhotoEtiquette's invaliderTout (./reception.ts) refreshes.
    onSuccess: () => {
      for (const prefixe of ['reception', 'commandes', 'commande', 'produits']) {
        void queryClient.invalidateQueries({ queryKey: [prefixe] });
      }
      invaliderParcours(queryClient);
    },
  });
}
