import { describe, expect, it } from 'vitest';
import type { Engine } from '../core/Engine';
import type { MapTileMsg } from '../nav/mapWorker';
import { Roofs } from './Roofs';

// 楼顶索引（2026-12-04）：飞过的地块只增不减，手机上飞一会儿内存就涨上去；`trim` 把离得远的地块忘掉，再问到会重新建。
const TILE = 256;
/** 一块地图：正中一栋 40×40 米、30 米高的楼。 */
function tile(ix: number, iz: number): MapTileMsg {
  const cx = (ix + 0.5) * TILE, cz = (iz + 0.5) * TILE;
  const ring = [cx - 20, cz - 20, cx + 20, cz - 20, cx + 20, cz + 20, cx - 20, cz + 20];
  return { key: `${ix}_${iz}`, ix, iz, water: new Float32Array(0), green: new Float32Array(0), plaza: new Float32Array(0), bld: Float32Array.from([4, ...ring]), bbox: [0, 0, 0, 0], h: Int32Array.from([300 * 8 + 2]) };
}

describe('Roofs', () => {
  it('问到哪儿索引到哪儿，楼顶高度对', () => {
    const r = new Roofs({} as Engine, tile, TILE);
    expect(r.height(128, 128)).toBeCloseTo(30);
    expect(r.height(10, 10)).toBe(0);
    expect(r.indexedCount).toBe(9);
  });
  it('trim 忘掉远处的地块，回来再问还在', () => {
    const r = new Roofs({} as Engine, tile, TILE);
    for (let i = 0; i < 60; i++) r.height((i + 0.5) * TILE, 128);
    expect(r.indexedCount).toBeGreaterThan(150);
    r.trim(59.5 * TILE, 128);
    expect(r.indexedCount).toBeLessThanOrEqual(81);
    expect(r.height(59.5 * TILE, 128)).toBeCloseTo(30);
    expect(r.height(128, 128)).toBeCloseTo(30);
  });
});
