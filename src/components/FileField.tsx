import { useRef, useState } from 'react';
import { storage } from '@/adapters/storage';

/**
 * A file, a photo or a video, always through the storage adapter and never uploaded by
 * hand. The value held in state and written to a column is the storage path, never a URL.
 *
 * `.drop` is the mockup's dashed upload area and `.file` the chip that replaces it once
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
  accept?: string;
  disabled?: boolean;
  /** Why it is disabled, shown in `title` exactly as `Btn` does (wave 4 G2). */
  raison?: string;
  next?: boolean;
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
}: FileFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function envoyer(fichier: File) {
    setEnCours(true);
    setErreur(null);
    try {
      const chemin = await storage.upload(entity, id, field, fichier);
      onChange(chemin);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Envoi impossible');
    } finally {
      setEnCours(false);
    }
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
    return (
      <span className="file">
        {nom}
        <button type="button" className="op" onClick={() => void ouvrir()}>
          ouvrir
        </button>
        {disabled ? null : (
          <button type="button" className="op" onClick={() => void retirer()} disabled={enCours}>
            retirer
          </button>
        )}
        {erreur ? <span className="why">{erreur}</span> : null}
      </span>
    );
  }

  return (
    <div>
      <button
        type="button"
        className={next ? 'drop next' : 'drop'}
        disabled={disabled || enCours}
        title={disabled && raison ? raison : undefined}
        onClick={() => input.current?.click()}
      >
        {enCours ? 'Envoi en cours...' : label}
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void envoyer(f);
        }}
      />
      {erreur ? <span className="why">{erreur}</span> : null}
    </div>
  );
}
