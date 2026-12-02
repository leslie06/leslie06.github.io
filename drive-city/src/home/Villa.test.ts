import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { dropInside } from '../city/Clear';
import type { TileData } from '../city/Data';
import { project } from '../city/Geo';
import type { ColliderSpec } from '../game/Contracts';
import { ANCHOR, DOOR, DRIVE, GARAGE, GATE, NEW_GARAGE, NEW_HOUSE, NEW_POOL, PLOT } from './Layout';
import { buildVillaExtras, buildVillaFar, buildVillaStatic, VILLA_KEYS } from './Villa';

/**
 * The plot has to let you home: a car through the gate and the garage door, nothing of the street on the drive, all of
 * it inside its own plot. The model is built by the same code the landmark builds, so a change that walls the player out
 * shows up here rather than in the game - where `placeLandmarks` would only console.warn about it. The house's own
 * rooms, stairs and doorways are House.test.ts (house.json); the old villa's tests went with it (2026-12-02).
 */
const BUS_W = 2.55;
const CAR_W = 2.0, CAR_H = 1.6;

describe('我家 the villa', () => {
  const built = buildVillaStatic();

  it('uses only material keys villaMaterials declares', () => {
    // Parts.build throws on a key with no material, and placeLandmarks would only console.warn -
    // the house would just be missing. villaMaterials is typed Record<VillaKey, Material>, so tsc
    // guarantees every VILLA_KEYS entry exists; this guarantees the models ask for nothing else.
    // (The materials cannot be built here: the kit's textures need a canvas.)
    for (const parts of [built.parts, buildVillaFar(), buildVillaExtras()]) {
      for (const key of parts.bufs.keys()) expect(VILLA_KEYS as readonly string[]).toContain(key);
    }
  });

  it('stays inside its own plot, so it cannot overhang the street', () => {
    for (const [x, z] of built.footprint) {
      expect(Math.abs(x)).toBeLessThanOrEqual(PLOT.hw + 0.001);
      expect(Math.abs(z)).toBeLessThanOrEqual(PLOT.hd + 0.001);
    }
    for (const r of [NEW_HOUSE, NEW_GARAGE, NEW_POOL, GARAGE]) {
      expect(r.x0).toBeGreaterThan(-PLOT.hw);
      expect(r.x1).toBeLessThan(PLOT.hw);
      expect(r.z0).toBeGreaterThan(-PLOT.hd);
      expect(r.z1).toBeLessThan(PLOT.hd);
    }
  });

  it('lets a car through the gate and into the garage', () => {
    expect(GATE.w).toBeGreaterThan(BUS_W + 2);
    expect(DOOR.w).toBeGreaterThan(CAR_W + 1);
    expect(DOOR.h).toBeGreaterThan(CAR_H + 0.8);
    expect(GARAGE.x1 - GARAGE.x0).toBeGreaterThan(5.5);
    expect(GARAGE.z1 - GARAGE.z0).toBeGreaterThan(4.5);
  });

  it('never blocks the garage opening with a wall collider', () => {
    const openZ0 = DOOR.z - DOOR.w / 2, openZ1 = DOOR.z + DOOR.w / 2;
    const x = GARAGE.x0;
    for (const c of built.colliders) {
      if (c.kind !== 'box') continue;
      const [cx, cy, cz] = c.center, [hx, hy, hz] = c.half;
      const spansX = Math.abs(cx - x) < hx + 0.01;
      const spansZ = cz - hz < openZ1 - 0.05 && cz + hz > openZ0 + 0.05;
      const lowEnough = cy - hy < DOOR.h - 0.1;
      // (the garage's floor slab runs out under the door: a few centimetres, not a wall)
      const wall = cy + hy > 0.3;
      expect(spansX && spansZ && lowEnough && wall).toBe(false);
    }
  });

  it('keeps the street off its drive: no tree or lamp where a car turns in', () => {
    // The plot is surveyed clear, but the drive runs on across 恒惠路's pavement, and a footprint
    // only removes buildings. Read the real tiles, as the worker does, and look for anything with a
    // collider (Streamer.addBody: trees r 0.24, lamps r 0.14) within a car's half width of the
    // paving. The villa's heading is 0, so local -> world is a translation.
    const [ax, az] = project(ANCHOR.lat, ANCHOR.lon);
    const zones = (built.clear ?? []).map((zone) => zone.flatMap(([x, z]) => [ax + x, az + z]));
    const TILE = 256, reach = CAR_W / 2 + 0.24 + 0.3;
    const paving = [DRIVE.kerb, DRIVE.in];
    const keys = new Set<string>();
    for (const r of paving) for (const x of [r.x0, r.x1]) for (const z of [r.z0, r.z1]) keys.add(`${Math.floor((ax + x) / TILE)}_${Math.floor((az + z) / TILE)}`);
    const inTheWay = (list: number[], stride: number): string[] => {
      const out: string[] = [];
      for (let i = 0; i < list.length; i += stride) {
        const x = list[i] - ax, z = list[i + 1] - az;
        if (paving.some((r) => x > r.x0 - reach && x < r.x1 + reach && z > r.z0 - reach && z < r.z1 + reach)) out.push(`(${x.toFixed(1)}, ${z.toFixed(1)})`);
      }
      return out;
    };
    let raw = 0;
    for (const k of keys) {
      const file = fileURLToPath(new URL(`../../public/city/t_${k}.json`, import.meta.url));
      if (!existsSync(file)) continue;
      const tile = JSON.parse(readFileSync(file, 'utf8')) as TileData;
      raw += inTheWay(tile.trees, 4).length + inTheWay(tile.lamps, 3).length;
      expect(inTheWay(dropInside(tile.trees, 4, zones), 4), `street trees on the drive, tile ${k}`).toEqual([]);
      expect(inTheWay(dropInside(tile.lamps, 3, zones), 3), `street lamps on the drive, tile ${k}`).toEqual([]);
    }
    // The control: OSM does plant this pavement, so an empty result above is the clear zone working
    // and not a test that looked in the wrong place. (If a re-extract ever moves the trees, this is
    // the line that fails, and the zone can go.)
    expect(raw).toBeGreaterThan(0);
  });

  /** `PROFILE=1 npx vitest run src/home/Villa.test.ts` writes the model's cost to .scratch/home. */
  it('records the model cost when PROFILE=1', () => {
    if (!process.env.PROFILE) return;
    const far = buildVillaFar();
    const n = (k: string) => built.colliders.filter((c) => c.kind === k).length;
    // How long the model takes to build: the landmark is assembled on the main thread when the
    // player streams into range, so this is a frame hitch you feel walking up to the house.
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) buildVillaStatic();
    const buildMs = (performance.now() - t0) / 5;
    const out = [
      `detail    ${built.parts.triangles()} tris, ${built.parts.bufs.size} draw calls`,
      `far LOD   ${far.triangles()} tris, ${far.bufs.size} draw calls`,
      `colliders ${built.colliders.length} (${n('box')} box, ${n('hull')} hull)`,
      `build     ${buildMs.toFixed(1)} ms per buildVillaStatic()`,
    ].join('\n');
    mkdirSync('.scratch/home', { recursive: true });
    writeFileSync('.scratch/home/stats.txt', out + '\n');
  });

  it('stays inside a landmark budget', () => {
    expect(built.parts.triangles()).toBeLessThan(200000);
    expect(buildVillaFar().triangles()).toBeLessThan(8000);
    // One draw call per material key: the grounds are a handful of them.
    expect(built.parts.bufs.size).toBeLessThanOrEqual(VILLA_KEYS.length);
    // the plot's walls, gate and pool, and the house's 238 (house.json)
    expect(built.colliders.length).toBeLessThan(320);
  });
});
