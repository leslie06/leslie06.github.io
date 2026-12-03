import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { FarBlocks } from './Blocks';
import { TileMask } from './Mask';
import type { MapTileMsg } from '../../nav/mapWorker';

const ring = (...xz: number[]) => [xz.length / 2, ...xz];
/** A map tile with buildings: each [outer ring, height m, kind, ...hole rings]. */
function tile(ix: number, iz: number, blds: { o: number[]; h: number; kind?: number; holes?: number[][] }[]): MapTileMsg {
  const b: number[] = [], h: number[] = [];
  for (const d of blds) {
    b.push(...ring(...d.o)); h.push(Math.round(d.h * 10) * 8 + (d.kind ?? 2));
    for (const x of d.holes ?? []) { b.push(...ring(...x)); h.push(-1); }
  }
  const e = new Float32Array(0);
  return { key: `${ix}_${iz}`, ix, iz, water: e, green: e, plaza: e, bld: Float32Array.from(b), bbox: [0, 0, 0, 0], h: Int32Array.from(h) };
}

function build(blds: Parameters<typeof tile>[2], footprints: number[][] = []) {
  const mask = new TileMask({ x0: -1000, z0: -1000 }, 256);
  const fb = new FarBlocks(5000, mask, { uNight: { value: 0 }, uWet: { value: 0 }, uTime: { value: 0 } }, footprints, () => {});
  fb.addTile(tile(0, 0, blds));
  fb.blockDone('0_0');
  fb.update(500, 500);
  const mesh = fb.group.children[0] as THREE.Mesh | undefined;
  return { fb, mesh, mask };
}

describe('far low-rise blocks (远景层)', () => {
  it('keeps only 6 to 20 m buildings, and none in a landmark', () => {
    const sq = (x: number) => [x, 0, x + 10, 0, x + 10, 10, x, 10];
    expect(build([{ o: sq(0), h: 4 }]).fb.tris).toBe(0);
    expect(build([{ o: sq(0), h: 25 }]).fb.tris).toBe(0);
    expect(build([{ o: sq(0), h: 12 }]).fb.tris).toBe(4 * 2 + 2);
    expect(build([{ o: sq(0), h: 12 }], [[-5, -5, 20, -5, 20, 20, -5, 20]]).fb.tris).toBe(0);
  });

  it('faces every wall out and the roof up, whichever way the outline runs, holes into the courtyard', () => {
    const cw = [0, 0, 0, 30, 30, 30, 30, 0], ccw = [0, 0, 30, 0, 30, 30, 0, 30];
    for (const o of [cw, ccw]) {
      const { mesh } = build([{ o, h: 10, holes: [[10, 10, 20, 10, 20, 20, 10, 20]] }]);
      const g = mesh!.geometry, p = g.getAttribute('position'), n = g.getAttribute('normal'), idx = g.getIndex()!;
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), fn = new THREE.Vector3(), mid = new THREE.Vector3();
      let walls = 0, roofs = 0;
      for (let t = 0; t < idx.count; t += 3) {
        a.fromBufferAttribute(p, idx.getX(t)); b.fromBufferAttribute(p, idx.getX(t + 1)); c.fromBufferAttribute(p, idx.getX(t + 2));
        fn.subVectors(b, a).cross(c.clone().sub(a)).normalize();
        // the face's winding agrees with its stored normal (three draws the front, counter-clockwise, side)
        expect(fn.dot(new THREE.Vector3().fromBufferAttribute(n, idx.getX(t)))).toBeGreaterThan(0.99);
        mid.copy(a).add(b).add(c).divideScalar(3);
        if (fn.y > 0.9) { roofs++; expect(mid.x > 10 && mid.x < 20 && mid.z > 10 && mid.z < 20).toBe(false); continue; }
        walls++;
        // out of the building: away from the middle of the block on the outer walls, towards it on the courtyard's
        const towards = fn.x * (15 - mid.x) + fn.z * (15 - mid.z) > 0, courtyard = mid.x > 9 && mid.x < 21 && mid.z > 9 && mid.z < 21;
        expect(towards).toBe(courtyard);
      }
      expect(walls).toBe(16);
      expect(roofs).toBe(8);
    }
  });

  it('marks each vertex with its tile, for the shader to drop the ones the detailed city covers', () => {
    const { mesh, mask } = build([{ o: [0, 0, 10, 0, 10, 10, 0, 10], h: 9 }]);
    const t = mesh!.geometry.getAttribute('aTile');
    expect(t.getX(0)).toBe(-mask.ix0);
    expect(t.getY(0)).toBe(-mask.iz0);
    mask.set(['0_0']);
    expect((mask.tex.image.data as Uint8Array)[-mask.iz0 * 256 - mask.ix0]).toBe(255);
  });
});
