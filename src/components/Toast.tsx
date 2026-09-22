import { useEffect, useState } from 'react';
import { abonner, messageCourant } from './toastStore';

/** `#toast`. The fade and the position are in `index.css`; the timing is in `toastStore`. */
export function Toast() {
  const [m, setM] = useState<string | null>(messageCourant);

  useEffect(() => abonner(setM), []);

  return (
    <div id="toast" className={m ? 'on' : undefined} role="status" aria-live="polite">
      {m}
    </div>
  );
}
