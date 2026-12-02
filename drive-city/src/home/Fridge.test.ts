import { describe, expect, it } from 'vitest';
import { STRINGS, type TKey } from '../core/I18n';
import { catGrid } from './Cat';
import { HOUSE } from './House';
import { FOODS } from './Foods';

/** 厨房的冰箱（home/Fridge.ts）：每样吃的中英文都齐，人站的地方在厨房里、是能站的地面。 */
describe('the fridge', () => {
  it('has a dozen things, each named, described and said in both languages', () => {
    expect(FOODS.length).toBeGreaterThanOrEqual(12);
    for (const f of FOODS) for (const lang of ['zh', 'en'] as const) for (const k of ['', '.d', '.said']) {
      const key = `home.fr.${f.id}${k}` as TKey;
      expect(STRINGS[lang][key], `${lang} ${key}`).toBeTruthy();
    }
    for (const lang of ['zh', 'en'] as const) for (const k of ['sign', 'greet', 'eat', 'drink', 'feed', 'heal', 'guard']) expect(STRINGS[lang][`home.fr.${k}` as TKey]).toBeTruthy();
  });

  it('everything does something: health back, a while of less hurt, or the cat', () => {
    for (const f of FOODS) expect(f.heal > 0 || !!f.guard || f.verb === 'feed', f.id).toBe(true);
    for (const f of FOODS) if (f.guard) { expect(f.guard[0]).toBeGreaterThan(0.4); expect(f.guard[0]).toBeLessThan(1); }
  });

  it('where he stands to look in is free floor in the kitchen, beside the fridge', () => {
    // the same numbers as Fridge.ts STAND (exported data would be overkill for one point)
    const STAND = { x: -2.6, z: -8.78 };
    const k = HOUSE.rooms.kitchen;
    expect(STAND.x > k.min[0] && STAND.x < k.max[0] && STAND.z > k.min[2] && STAND.z < k.max[2]).toBe(true);
    const grid = catGrid(HOUSE.levels.ground), CELL = 0.12, X0 = -12, Z0 = -13, NX = 100;
    const ix = Math.floor((STAND.x - X0) / CELL), iz = Math.floor((STAND.z - Z0) / CELL);
    expect(grid[iz * NX + ix], 'a free cell').toBe(0);
  });
});
