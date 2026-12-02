/** 投篮的规则（home/Hoop.ts；单列一个文件，测试不用带上界面）。 */
/** Past this many metres from the ring a basket is three points. */
export const THREE_PT = 6.75;
export type Shot = 'swish' | 'rimIn' | 'rimOut' | 'short' | 'long';
/** The meter's sweet spot, how wide it is from `dist` metres, and how long one sweep takes. */
export const SWEET = 0.72;
export const tolerance = (dist: number): number => Math.min(0.14, Math.max(0.045, 0.16 - 0.012 * dist));
export const sweepSecs = (dist: number): number => Math.min(1.6, Math.max(0.9, 1.7 - 0.07 * dist));
/** What a release at `meter` (0..1) from `dist` does; `luck` (0..1) decides a ball on the rim. */
export function shotResult(meter: number, dist: number, luck: number): Shot {
  const err = Math.abs(meter - SWEET), tol = tolerance(dist);
  if (err <= tol) return 'swish';
  if (err <= tol * 1.8) return luck < 0.5 ? 'rimIn' : 'rimOut';
  return meter < SWEET ? 'short' : 'long';
}
export const made = (s: Shot): boolean => s === 'swish' || s === 'rimIn';
