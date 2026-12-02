import { describe, expect, it } from 'vitest';
import { SWEET, THREE_PT, made, shotResult, sweepSecs, tolerance } from './HoopRules';

/** 投篮的规则（home/HoopRules.ts）：停在准的那段进，差一点砸框，再偏不进；离得远更难。 */
describe('shooting hoops at home', () => {
  it('a release on the sweet spot goes in from anywhere, whatever the luck', () => {
    for (const d of [2, 5, THREE_PT + 1, 10]) for (const luck of [0, 0.49, 0.99]) expect(shotResult(SWEET, d, luck)).toBe('swish');
  });

  it('a little off is the rim (in or out by luck), well off is short or long', () => {
    const d = 4, tol = tolerance(d);
    expect(shotResult(SWEET + tol * 1.4, d, 0.2)).toBe('rimIn');
    expect(shotResult(SWEET + tol * 1.4, d, 0.8)).toBe('rimOut');
    expect(shotResult(SWEET - tol * 3, d, 0.2)).toBe('short');
    expect(shotResult(Math.min(1, SWEET + tol * 3), d, 0.2)).toBe('long');
    expect(made('swish') && made('rimIn')).toBe(true);
    expect(made('rimOut') || made('short') || made('long')).toBe(false);
  });

  it('gets harder with distance: a narrower sweet spot and a quicker meter', () => {
    expect(tolerance(9)).toBeLessThan(tolerance(3));
    expect(sweepSecs(9)).toBeLessThan(sweepSecs(3));
    // never impossible: from the far edge of the court the spot is still a twentieth of the bar each way
    expect(tolerance(11)).toBeGreaterThanOrEqual(0.045);
    // and the green never runs off the end of the bar
    expect(SWEET + tolerance(1.6)).toBeLessThan(1);
  });
});
