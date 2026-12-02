import { describe, expect, it } from 'vitest';
import { move, STEPS } from './SafeBank';

/** 保险箱的存取（home/SafeBank.ts）：不会存出负数，也不会取出比里面多的钱。 */
describe('the safe', () => {
  it('moves what was asked, or all there is, never more', () => {
    expect(move(5000, 1000)).toBe(1000);
    expect(move(500, 1000)).toBe(500);
    expect(move(600360, Infinity)).toBe(600360);
    expect(move(0, 1000)).toBe(0);
    expect(move(1000, 0)).toBe(0);
    expect(move(1000, -5)).toBe(0);
    expect(move(1234.9, Infinity)).toBe(1234);
  });
  it('has three steps, smallest first', () => {
    expect([...STEPS]).toEqual([1000, 10000, 100000]);
  });
});
