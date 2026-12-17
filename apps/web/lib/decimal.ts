/**
 * Amounts typed by people. A dot is the decimal separator on screen, but many keyboards write 1,5 for one and a half:
 * a comma must never be dropped, or 1,5 would become 15.
 */

/** One comma and exactly three digits after it: 1,500 is 1500 to some readers and 1.5 to others. */
export const isAmbiguousComma = (s: string) => /^[1-9]\d{0,2},\d{3}$/.test(s.trim());

/** What to write instead of an ambiguous amount. */
export const commaHint = (s: string) => `Write ${s.trim().replace(',', '')} or ${s.trim().replace(',', '.')}, without a comma`;

/**
 * The same amount with a dot for decimals and no grouping, or null when it can be read in two ways or in none.
 * 1,5 → 1.5; 0,001 → 0.001; 1,234.50 → 1234.50; 1,234,567 → 1234567; 1,500 → null; 1.234,5 → null.
 */
export function normalizeDecimal(input: string): string | null {
  const s = input.trim();
  if (!s.includes(',')) return s;
  if (/^\d{1,3}(,\d{3})+\.\d*$/.test(s) || /^\d{1,3}(,\d{3}){2,}$/.test(s)) return s.replace(/,/g, '');
  if (isAmbiguousComma(s)) return null;
  return /^\d*,\d*$/.test(s) ? s.replace(',', '.') : null;
}

/** Why an amount that could not be read was refused: too many decimals for the token, or not a number at all. */
export function amountProblem(input: string, decimals: number): string {
  const t = normalizeDecimal(input);
  return t !== null && /^\d*\.\d+$/.test(t) && t.split('.')[1].length > decimals ? `At most ${decimals} decimals` : 'Enter a valid amount';
}
