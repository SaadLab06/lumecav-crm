import qrcode from 'qrcode-generator';

/**
 * QR code as one SVG path, error correction H like docs/etiquettes/generer.py. The path is
 * built from the module matrix, so no HTML from the library ever reaches the page.
 * `taille` counts modules including the 4-module quiet zone on each side.
 */
export function qrChemin(texte: string): { taille: number; d: string } {
  const qr = qrcode(0, 'H');
  qr.addData(texte);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) d += `M${c + 4},${r + 4}h1v1h-1z`;
    }
  }
  return { taille: n + 8, d };
}
