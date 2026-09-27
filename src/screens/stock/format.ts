/**
 * The stock mockup's display helpers (`fmtDate`, `g`, `sg`, crm-stock-maquette-06 lines
 * 24 to 28), shared by screens L, M, N and P.
 */

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/** Grams, French thousands separator: "9 175 g". */
export function g(x: number | null | undefined): string {
  return Number(x ?? 0).toLocaleString('fr-FR') + ' g';
}

/** Signed grams without the unit: "+ 20", "- 5", "0". */
export function sg(x: number): string {
  return (x > 0 ? '+ ' : x < 0 ? '- ' : '') + Math.abs(x).toLocaleString('fr-FR');
}
