import { useState } from 'react';
import { storage } from '@/adapters/storage';
import type { Role } from '@/domain/constants';
import { messageEnvoi } from '@/lib/medias';
import { Btn } from './Btn';
import { ChoixMedia } from './ChoixMedia';

/**
 * A file, a photo or a video, always through the storage adapter and never uploaded by
 * hand. The value held in state and written to a column is the storage path, never a URL.
 *
 * Wave 11 (docs/wave11/medias.md): nothing is uploaded on selection any more. ChoixMedia
 * offers the sources `accept` allows ("Prendre une photo" and "Filmer" live in the page,
 * "Importer un fichier" always), shows the file back (image, playable video, or name and
 * size with an "ouvrir" link), and uploads only on "Confirmer"; "Reprendre" drops it.
 * The replacement button (`reprendre`) goes through the same flow.
 *
 * `.media` is the mockup's dashed upload area and `.file` the chip that replaces it once
 * something is attached. `next` paints the area pale yellow when this is the control the
 * person is expected to fill now.
 */
export interface FileFieldProps {
  /** Table name, used as the first path segment: `commande`, `reception`, `ligne`. */
  entity: string;
  /** Row identifier, second path segment. */
  id: string;
  /** Column name, third path segment: `devis`, `facture`, `photo_etiquette`. */
  field: string;
  /** Stored path, or null when nothing is attached yet. */
  value: string | null;
  onChange: (chemin: string | null) => void;
  label?: string;
  /**
   * `<input accept>` value, which also picks the live sources: `image/*` for photos,
   * `application/pdf,image/*` for documents (a phone photo of a paper is valid, 0714),
   * `video/*` for videos. Every call site passes one.
   */
  accept?: string;
  disabled?: boolean;
  /** Why it is disabled, shown in `title` exactly as `Btn` does (wave 4 G2). */
  raison?: string;
  next?: boolean;
  /**
   * Label of the mockup `camera()` helper's `reprendre` button (line 1021): once a file is
   * attached, a `sec` button that picks a replacement, in place of the `retirer` link.
   * `Reprendre la photo` on F and H, `Remplacer` on G (wave 6 W6-14).
   */
  reprendre?: string;
  /** Spec step number and actor list of that button, as `camera()` passes `o.col` / `o.qui`. */
  reprendreCol?: number;
  reprendreQui?: readonly Role[];
}

export function FileField({
  entity,
  id,
  field,
  value,
  onChange,
  label = 'Choisir un fichier',
  accept,
  disabled,
  raison,
  next,
  reprendre,
  reprendreCol,
  reprendreQui,
}: FileFieldProps) {
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  // The replacement flow is open (the `reprendre` button was pressed).
  const [remplacement, setRemplacement] = useState(false);

  /** ChoixMedia's `onConfirmer`: throws so the preview stays up with the message. */
  async function envoyer(fichier: File) {
    let chemin: string;
    try {
      chemin = await storage.upload(entity, id, field, fichier);
    } catch (e) {
      throw new Error(messageEnvoi(e));
    }
    setRemplacement(false);
    setErreur(null);
    onChange(chemin);
  }

  async function ouvrir() {
    if (!value) return;
    const lien = await storage.url(value);
    window.open(lien, '_blank', 'noopener');
  }

  async function retirer() {
    if (!value) return;
    setEnCours(true);
    try {
      await storage.remove(value);
      onChange(null);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Suppression impossible');
    } finally {
      setEnCours(false);
    }
  }

  if (value) {
    const nom = value.split('/').pop() ?? value;
    const chip = (
      <span className="file">
        {nom}
        <button type="button" className="op" onClick={() => void ouvrir()}>
          ouvrir
        </button>
        {disabled || reprendre ? null : (
          <button type="button" className="op" onClick={() => void retirer()} disabled={enCours}>
            retirer
          </button>
        )}
        {erreur ? <span className="why">{erreur}</span> : null}
      </span>
    );
    if (!reprendre) return chip;
    return (
      <div className="up">
        {chip}{' '}
        {remplacement && !disabled ? (
          <ChoixMedia
            accept={accept}
            titre={reprendre}
            onConfirmer={envoyer}
            onAnnuler={() => setRemplacement(false)}
          />
        ) : (
          <Btn
            kind="sec"
            col={reprendreCol}
            qui={reprendreQui}
            actif={!disabled && !enCours}
            raison={raison}
            onClick={() => setRemplacement(true)}
          >
            {reprendre}
          </Btn>
        )}
      </div>
    );
  }

  return (
    <ChoixMedia
      accept={accept}
      titre={label}
      next={next}
      disabled={disabled}
      raison={raison}
      onConfirmer={envoyer}
    />
  );
}
