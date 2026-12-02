import { describe, expect, it } from 'vitest';
import { CAT_SPOTS, CAT_STAIR, catGrid, catPath, catRoute, catWants } from './Cat';
import DATA from './house.json';

/**
 * The cat's floor (home/Cat.ts): the cells it can stand on come from the house's own colliders, so a sofa moved in
 * scripts/blender/home/house.py moves the cat's way round it. What must hold: every place it rests can be reached from
 * every other, both floors by the stair, and no leg of a route goes through a wall.
 */
const F0 = DATA.levels.ground, F1 = DATA.levels.upper;
const grids = [catGrid(F0), catGrid(F1)];
const blocked = (lv: number, x: number, z: number): boolean => grids[lv][Math.floor((z + 13) / 0.12) * 100 + Math.floor((x + 12) / 0.12)] === 1;

describe('the cat at home', () => {
  it('rests where there is floor: each spot (or the point it jumps from) is free, and on its floor', () => {
    for (const [id, s] of Object.entries(CAT_SPOTS)) {
      const p = s.from ?? s.p;
      expect(blocked(s.level, p[0], p[2]), id).toBe(false);
      expect(Math.abs(p[1] - (s.level ? F1 : F0)), id).toBeLessThan(0.05);
      if (s.from) expect(s.p[1] - s.from[1], id).toBeGreaterThan(0.3);
    }
  });

  it('can walk from every spot to every other, across the stair when they are on different floors', () => {
    const ids = Object.keys(CAT_SPOTS);
    for (const a of ids) for (const b of ids) {
      if (a === b) continue;
      const A = CAT_SPOTS[a], B = CAT_SPOTS[b];
      const r = catRoute(A.from ?? A.p, A.level, B.from ?? B.p, B.level);
      expect(r, `${a} -> ${b}`).not.toBeNull();
      let len = 0;
      for (let i = 3; i < r!.length; i += 3) len += Math.hypot(r![i] - r![i - 3], r![i + 2] - r![i - 1]);
      // nowhere in a 12 x 9 m house is more than forty metres' walk away
      expect(len, `${a} -> ${b}`).toBeLessThan(40);
      if (A.level !== B.level) expect(Math.max(...r!.filter((_, i) => i % 3 === 1)) - Math.min(...r!.filter((_, i) => i % 3 === 1)), `${a} -> ${b}`).toBeCloseTo(F1 - F0, 1);
      // every leg on a floor is clear of furniture and walls (the stair's own points are not on the grid)
      for (let i = 3; i < r!.length; i += 3) {
        const y0 = r![i - 2], y1 = r![i + 1];
        if (y0 !== y1 || (Math.abs(y0 - F0) > 0.01 && Math.abs(y0 - F1) > 0.01)) continue;
        const lv = Math.abs(y0 - F1) < 0.01 ? 1 : 0;
        const onStair = (x: number, z: number) => x < -9.5 && z < -9.19;
        if (onStair(r![i - 3], r![i - 1]) || onStair(r![i], r![i + 2])) continue;
        for (let k = 0; k <= 20; k++) expect(blocked(lv, r![i - 3] + (r![i] - r![i - 3]) * k / 20, r![i - 1] + (r![i + 2] - r![i - 1]) * k / 20), `${a} -> ${b} leg ${i / 3}`).toBe(false);
      }
    }
  });

  it('the stair goes from the hall floor to the landing upstairs, and both ends are open floor', () => {
    expect(CAT_STAIR[0][1]).toBeCloseTo(F0); expect(CAT_STAIR[CAT_STAIR.length - 1][1]).toBeCloseTo(F1);
    expect(blocked(0, CAT_STAIR[0][0], CAT_STAIR[0][2])).toBe(false);
    expect(blocked(1, CAT_STAIR[CAT_STAIR.length - 1][0], CAT_STAIR[CAT_STAIR.length - 1][2])).toBe(false);
  });

  it('a wall stops it: no way from the living room straight into the study through the wall', () => {
    // the living room and the study share the wall z = -8.5; the door is at x -9.3..-8.4
    const p = catPath(grids[0], -7.0, -8.0, -7.0, -9.2)!;
    expect(p).not.toBeNull();
    let len = 0;
    for (let i = 2; i < p.length; i += 2) len += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    expect(len).toBeGreaterThan(2.5);
  });

  it('has somewhere to be at every hour, and sleeps on the bed at night', () => {
    for (let h = 0; h < 24; h += 0.5) { const w = catWants(h); expect(w.length).toBeGreaterThan(0); for (const id of w) expect(CAT_SPOTS[id], id).toBeDefined(); }
    expect(catWants(2)).toEqual(['bed']); expect(catWants(23.5)).toEqual(['bed']);
  });
});
