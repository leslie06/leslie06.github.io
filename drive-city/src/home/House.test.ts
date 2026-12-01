import { describe, expect, it } from 'vitest';
import type { ColliderSpec } from '../game/Contracts';
import DATA from './house.json';
import { DOOR, GARAGE, PARK_AT } from './Layout';

/**
 * The new house's data (scripts/blender/home/house.py -> house.json): rooms, colliders, the things to use. The walk
 * itself (porch, every room, both flights, the garage) is `.scratch/home2/housewalk.mjs` with the real controller.
 */
const rooms = DATA.rooms as Record<string, { zone: string; min: number[]; max: number[] }>;
const cols = DATA.colliders as ColliderSpec[];
const boxes = cols.filter((c): c is Extract<ColliderSpec, { kind: 'box' }> => c.kind === 'box');
/** Is the point inside a box collider (its yaw ignored: the furniture that has one is small)? */
const solidAt = (x: number, y: number, z: number): boolean => boxes.some((b) => !b.walkOnly
  && Math.abs(x - b.center[0]) < b.half[0] && Math.abs(y - b.center[1]) < b.half[1] && Math.abs(z - b.center[2]) < b.half[2]);

describe('the new house', () => {
  it('rooms are boxes with room in them, on two floors and in the garage', () => {
    expect(Object.keys(rooms).length).toBeGreaterThanOrEqual(12);
    for (const [id, r] of Object.entries(rooms)) {
      for (let i = 0; i < 3; i++) expect(r.max[i] - r.min[i], id).toBeGreaterThan(i === 1 ? 2.4 : 1);
    }
    expect(rooms.garage.min[1]).toBeLessThan(rooms.hall.min[1]);
    expect(rooms.master.min[1]).toBeGreaterThan(rooms.living.max[1]);
  });

  it('colliders are finite and have a size', () => {
    expect(cols.length).toBeGreaterThan(150);
    for (const c of cols) {
      if (c.kind === 'box') { for (const v of [...c.center, ...c.half]) expect(Number.isFinite(v)).toBe(true); for (const h of c.half) expect(h).toBeGreaterThan(0); }
      if (c.kind === 'hull') { expect(c.points.length % 3).toBe(0); expect(c.points.length).toBeGreaterThanOrEqual(12); }
    }
  });

  it('the garage is where home/index.ts parks and opens the door: the bay is clear, the roller door\'s opening too', () => {
    const g = rooms.garage;
    expect(g.min[0]).toBeGreaterThan(GARAGE.x0 - 0.01); expect(g.max[0]).toBeLessThan(GARAGE.x1 + 0.01);
    expect(g.min[2]).toBeGreaterThan(GARAGE.z0 - 0.01); expect(g.max[2]).toBeLessThan(GARAGE.z1 + 0.01);
    // a car's box at the parking spot, and the way in from the door
    for (let dx = -2.4; dx <= 2.4; dx += 0.4) for (let dz = -1.0; dz <= 1.0; dz += 0.4) expect(solidAt(PARK_AT.x + dx, 0.8, PARK_AT.z + dz), `${dx},${dz}`).toBe(false);
    for (let x = GARAGE.x0 - 1; x < PARK_AT.x; x += 0.4) for (let dz = -DOOR.w / 2 + 0.3; dz <= DOOR.w / 2 - 0.3; dz += 0.4) expect(solidAt(x, 1.2, DOOR.z + dz), `${x},${dz}`).toBe(false);
    // and the wall either side of the door is there
    expect(solidAt(GARAGE.x0, 1.2, DOOR.z - DOOR.w / 2 - 0.5)).toBe(true);
    expect(solidAt(GARAGE.x0, 1.2, DOOR.z + DOOR.w / 2 + 0.5)).toBe(true);
  });

  it('every thing to use stands in a room, on free floor', () => {
    const spots = DATA.spots as Record<string, number[]>;
    for (const k of ['fridge', 'sofa', 'desk', 'bench']) expect(spots[k], k).toBeTruthy();
    for (const [k, [x, z, y]] of Object.entries(spots)) {
      const inRoom = Object.values(rooms).some((r) => x > r.min[0] && x < r.max[0] && z > r.min[2] && z < r.max[2] && y > r.min[1] - 0.01 && y < r.max[1]);
      expect(inRoom, k).toBe(true);
      expect(solidAt(x, y + 0.9, z), k).toBe(false);
    }
  });

  it('what the player has won has somewhere to stand: boards for the 兔儿爷, cups, plates, cash, and walls for the photographs', () => {
    const slots = DATA.slots as Record<string, number[][]>, walls = DATA.walls as Record<string, { o: number[]; u: number[]; w: number; h: number }[]>;
    expect(slots.rabbits.length).toBeGreaterThanOrEqual(25);   // collect/ has 25
    expect(slots.trophies.length).toBeGreaterThanOrEqual(10);
    expect(slots.plates.length).toBeGreaterThanOrEqual(8);
    expect(slots.cash.length).toBe(6);
    for (const [k, list] of Object.entries(slots)) for (const [x, y, z] of list) {
      const inRoom = Object.values(rooms).some((r) => x > r.min[0] - 0.01 && x < r.max[0] + 0.01 && z > r.min[2] - 0.01 && z < r.max[2] + 0.01 && y > r.min[1] && y < r.max[1]);
      expect(inRoom, `${k} ${x},${y},${z}`).toBe(true);
    }
    // 62 landmarks to check in: 0.2 m photographs 0.045 apart, in rows 0.31 m apart
    const room = walls.photos.reduce((n, w) => n + Math.floor((w.w + 0.045) / 0.245) * Math.floor((w.h + 0.06) / 0.31), 0);
    expect(room).toBeGreaterThanOrEqual(62);
  });

  it('upstairs: the bed, the wardrobe and the shower are in their rooms', () => {
    const spots = DATA.spots as Record<string, number[]>;
    const within = (k: string, id: string) => { const [x, z, y] = spots[k], r = rooms[id]; return x > r.min[0] && x < r.max[0] && z > r.min[2] && z < r.max[2] && Math.abs(y - r.min[1]) < 0.01; };
    expect(within('bed', 'master')).toBe(true);
    expect(within('wardrobe', 'closet')).toBe(true);
    expect(within('shower', 'mbath')).toBe(true);
    expect(within('fridge', 'kitchen')).toBe(true);
  });

  it('doorways are open and windows are not: the front door, the hall to the living room, the kitchen', () => {
    const y = (DATA.levels as { ground: number }).ground + 1;
    expect(solidAt(-10.75, y, -4)).toBe(false);     // front door
    expect(solidAt(-9.5, y, -6.5)).toBe(false);     // hall -> living
    expect(solidAt(-2, y, -8.5)).toBe(false);       // dining -> kitchen
    expect(solidAt(-12, y, -6.55)).toBe(false);     // hall -> garage
    expect(solidAt(-1.5, y + 0.5, -4)).toBe(true);  // the dining room's window
    expect(solidAt(-6, y, -4)).toBe(true);          // the glass doors' fixed leaves
    expect(solidAt(-7.8, y, -4)).toBe(false);       // and the one that stands open
  });
});
