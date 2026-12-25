/**
 * Columns and rows for a bank of equal gauges. The bank fills the screen: 3 and
 * 4 feeds get larger gauges, not a half-empty 3×2. Only 5 and 7 leave one place.
 */
export function bankShape(count: number, landscape: boolean): { cols: number; rows: number } {
  const n = Math.max(0, Math.min(8, Math.floor(count) || 0));
  if (n === 4) return { cols: 2, rows: 2 };
  const long = n <= 3 ? Math.max(1, n) : n <= 6 ? 3 : 4;
  const short = n <= 3 ? 1 : 2;
  return landscape ? { cols: long, rows: short } : { cols: short, rows: long };
}
