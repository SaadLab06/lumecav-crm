import { supabase } from '@/lib/supabase';

/**
 * Files, photos and videos. PLAN.md section 6.
 *
 * One bucket, `fichiers`, and one path shape: `{entity}/{id}/{field}/{filename}`, for
 * example `commande/CMD-2026-014/devis/Devis_GV.pdf`. Columns store that path and never a
 * URL, so moving to another host is an env var change.
 *
 * Everything goes through here, including step 33's opening video: the spec says photos
 * and videos always reach Drive through the CRM and are never uploaded by hand. Drive
 * itself is LU-20 and stays absent; files stop at Supabase Storage for now.
 */

export const BUCKET = 'fichiers';

export interface StorageAdapter {
  /** Returns the stored path, which is what a column holds. */
  upload(entity: string, id: string, field: string, fichier: File): Promise<string>;
  /** Short lived link for display or download. */
  url(chemin: string): Promise<string>;
  remove(chemin: string): Promise<void>;
}

/** `{entity}/{id}/{field}/{filename}`, with the pieces made path safe. */
export function cheminFichier(entity: string, id: string, field: string, nom: string): string {
  const net = (s: string) => s.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '');
  return [net(entity), net(id), net(field), net(nom)].join('/');
}

/** Browsers leave `File.type` empty for some formats (.heic on Windows). storage-js
 *  would then send text/plain, which the bucket refuses (0714), so fall back on the
 *  extension. Anything unknown still goes out untyped and gets the bucket's 415. */
const TYPE_PAR_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  heic: 'image/heic', heif: 'image/heif',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  pdf: 'application/pdf',
};

export class SupabaseStorageAdapter implements StorageAdapter {
  async upload(entity: string, id: string, field: string, fichier: File): Promise<string> {
    const chemin = cheminFichier(entity, id, field, fichier.name);
    const extension = fichier.name.split('.').pop()?.toLowerCase() ?? '';
    const { error } = await supabase.storage.from(BUCKET).upload(chemin, fichier, {
      upsert: true,
      contentType: fichier.type || TYPE_PAR_EXTENSION[extension],
    });
    if (error) throw error;
    return chemin;
  }

  async url(chemin: string): Promise<string> {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(chemin, 3600);
    if (error || !data) {
      return supabase.storage.from(BUCKET).getPublicUrl(chemin).data.publicUrl;
    }
    return data.signedUrl;
  }

  async remove(chemin: string): Promise<void> {
    const { error } = await supabase.storage.from(BUCKET).remove([chemin]);
    if (error) throw error;
  }
}

const DRIVERS: Record<string, () => StorageAdapter> = {
  supabase: () => new SupabaseStorageAdapter(),
};

/** `VITE_STORAGE_DRIVER=supabase`. `drive` is LU-20 and is not implemented. */
export function storageAdapter(): StorageAdapter {
  const nom = String(import.meta.env.VITE_STORAGE_DRIVER ?? 'supabase');
  const fabrique = DRIVERS[nom];
  if (!fabrique) {
    console.warn('VITE_STORAGE_DRIVER inconnu : ' + nom + '. Retour au driver supabase.');
    return new SupabaseStorageAdapter();
  }
  return fabrique();
}

export const storage = storageAdapter();
