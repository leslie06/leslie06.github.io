/**
 * 书房的保险箱（2026-12-02，「做这两样吧」：保险箱和家里的声音）：钱存进去，被捕罚款、进医院的账单都只扣身上的；
 * 存着的不能花，要用回家取。余额在 `drivecity.home.safe.v1`（跟着账号云存档走）。规则单列一个文件，测试不用带上界面。
 */
export const SAFE_KEY = 'drivecity.home.safe.v1';
/** The amounts on the panel's buttons (and "all of it"). */
export const STEPS = [1000, 10000, 100000] as const;

export function readSafe(): number {
  try { return Math.max(0, Math.floor(Number(localStorage.getItem(SAFE_KEY)) || 0)); } catch { return 0; }
}
export function writeSafe(n: number): void {
  try { localStorage.setItem(SAFE_KEY, String(Math.max(0, Math.floor(n)))); } catch { /* private mode */ }
}

/**
 * Move `want` yuan (Infinity: all there is) from one side to the other: how much moved (never more than `from` holds,
 * never negative). Depositing: from = cash on him; withdrawing: from = the safe.
 */
export function move(from: number, want: number): number {
  if (!(want > 0) || !(from > 0)) return 0;
  return Math.floor(Math.min(from, want));
}
