import { describe, expect, it } from 'vitest';
import { catGrid } from './Cat';
import { HOUSE } from './House';
import { SEATS } from './Seats';

/**
 * 在家坐下的九个位置（home/Seats.ts）：提示够得着（范围里有能站人的地面）、座位在说的那个房间里、镜头在屋里不在墙里。
 * 用猫寻路的格子（home/Cat.ts `catGrid`，house.json 的碰撞体）判断哪里能站。
 */
const CELL = 0.12, X0 = -12, Z0 = -13, NX = 100;
const inRoom = (id: string, x: number, y: number, z: number): boolean => {
  const r = HOUSE.rooms[id];
  return x > r.min[0] && x < r.max[0] && z > r.min[2] && z < r.max[2] && y > r.min[1] - 0.1 && y < r.max[1];
};

describe('home seats', () => {
  const grid = catGrid(HOUSE.levels.ground);
  const indoor = SEATS.filter((s) => s.room && s.room !== 'terrace');

  it('has the nine of them', () => {
    expect(SEATS.map((s) => s.id).sort()).toEqual(['bath', 'console', 'desk', 'dining', 'lounger', 'pool', 'sofa', 'tea', 'terrace']);
  });

  it('indoor seats are in their rooms, and so are their cameras', () => {
    for (const s of indoor) {
      expect(inRoom(s.room!, s.seat[0], s.seat[1] + 0.3, s.seat[2]), `${s.id} seat`).toBe(true);
      expect(inRoom(s.room!, s.eye[0], s.eye[1], s.eye[2]), `${s.id} camera`).toBe(true);
    }
  });

  it('each indoor prompt can be reached: free floor inside its circle, in the same room', () => {
    const upper = catGrid(HOUSE.levels.upper);
    for (const s of indoor) {
      // (the games room and the bathroom are upstairs: their own floor's grid)
      const up = s.seat[1] > 1.5, g = up ? upper : grid, floor = up ? HOUSE.levels.upper : HOUSE.levels.ground;
      let free = 0;
      for (let iz = 0; iz < g.length / NX; iz++) for (let ix = 0; ix < NX; ix++) {
        if (g[iz * NX + ix]) continue;
        const x = X0 + (ix + 0.5) * CELL, z = Z0 + (iz + 0.5) * CELL;
        // (the player's capsule is wider than the cat: keep a margin inside the circle)
        if (Math.hypot(x - s.at[0], z - s.at[1]) < s.r - 0.3 && inRoom(s.room!, x, floor + 0.3, z)) free++;
      }
      // a square metre at least
      expect(free * CELL * CELL, s.id).toBeGreaterThan(1);
    }
  });

  it('the outdoor seats are outside the house, at the right height', () => {
    const tea = SEATS.find((s) => s.id === 'tea')!, terrace = SEATS.find((s) => s.id === 'terrace')!;
    expect(tea.seat[1]).toBeLessThan(0.2);
    expect(terrace.seat[1]).toBeCloseTo(HOUSE.levels.upper, 2);
    // the terrace is the garage's roof
    const g = HOUSE.rooms.garage;
    expect(terrace.seat[0] > g.min[0] && terrace.seat[0] < g.max[0] && terrace.seat[2] > g.min[2] && terrace.seat[2] < g.max[2]).toBe(true);
    expect(terrace.eye[0] > g.min[0] && terrace.eye[0] < g.max[0] && terrace.eye[2] > g.min[2] && terrace.eye[2] < g.max[2]).toBe(true);
    const pool = SEATS.find((s) => s.id === 'pool')!, lounger = SEATS.find((s) => s.id === 'lounger')!;
    for (const s of [tea, terrace, pool, lounger]) for (const id of Object.keys(HOUSE.rooms)) if (id !== 'garage') expect(inRoom(id, s.seat[0], s.seat[1] + 0.3, s.seat[2]), `${s.id} in ${id}`).toBe(false);
  });
});
