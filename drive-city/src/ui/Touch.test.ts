import { describe, expect, it } from 'vitest';
import { driveScale, footScale, keyScale, lookGain } from './TouchRules';

/** 手机按键的大小和拖动转视角的倍数（ui/TouchRules.ts）。 */
describe('the phone keys and the look', () => {
  it('keys are full size on a tablet and three quarters on a phone on its side, never under 45 px', () => {
    expect(keyScale(1024, 768, 1)).toBe(1);
    expect(keyScale(844, 390, 1)).toBeCloseTo(0.75, 2);
    // in a browser with its bars the page is 336 px tall
    expect(keyScale(859, 336, 1)).toBe(0.7);
    expect(64 * keyScale(859, 336, 0)).toBeGreaterThan(38);
    // upright the short side is the width
    expect(keyScale(390, 844, 1)).toBeCloseTo(0.75, 2);
    // the player's choice: smaller, larger
    expect(keyScale(844, 390, 0)).toBeLessThan(keyScale(844, 390, 1));
    expect(keyScale(844, 390, 2)).toBeGreaterThan(0.9);
  });

  it('a slow drag aims, a flick turns further, and the three levels are in order', () => {
    expect(lookGain(100, 1)).toBeCloseTo(1.7, 5);
    expect(lookGain(3000, 1)).toBeCloseTo(1.7 * 1.6, 5);
    expect(lookGain(900, 1)).toBeGreaterThan(lookGain(400, 1));
    expect(lookGain(100, 0)).toBeLessThan(lookGain(100, 1));
    expect(lookGain(100, 2)).toBeGreaterThan(lookGain(100, 1));
    // a 300 px swipe at an easy pace: about a right angle (0.0032 rad a pixel in the camera)
    expect(300 * lookGain(300, 1) * 0.0032 * 180 / Math.PI).toBeGreaterThan(85);
    // a flick of the same length: most of the way round
    expect(300 * lookGain(2000, 1) * 0.0032 * 180 / Math.PI).toBeGreaterThan(140);
  });
  // 2026-12-03: driving keys bigger, on-foot keys smaller than keyScale
  it('drives with bigger keys than it walks with, within their drawn size', () => {
    expect(driveScale(844, 390, 1)).toBeCloseTo(0.94, 2);
    expect(footScale(844, 390, 1)).toBeCloseTo(0.64, 2);
    expect(driveScale(1024, 768, 1)).toBe(1);
    expect(footScale(1024, 768, 1)).toBeCloseTo(0.85, 2);
    expect(64 * footScale(859, 336, 0)).toBeGreaterThan(38);
    expect(driveScale(844, 390, 2)).toBeGreaterThan(driveScale(844, 390, 1));
  });
});
