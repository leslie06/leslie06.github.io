import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { Engine } from '../core/Engine';
import { CG, groups } from '../core/Physics';
import type { MapTileMsg } from '../nav/mapWorker';

/** One building from the map data: its rings (outer first, then holes), roof height over its ground, bbox. */
export interface Bld { key: string; rings: Float32Array[]; h: number; x0: number; z0: number; x1: number; z1: number }

const CELL = 32;
const ck = (cx: number, cz: number) => (cx + 32768) * 65536 + (cz + 32768);

function inRing(x: number, z: number, r: Float32Array): boolean {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const ax = r[i], az = r[i + 1], bx = r[j], bz = r[j + 1];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c;
  }
  return c;
}

/**
 * 楼顶（2026-12-03，docs/flight-design.md §4.4）：大地图的楼轮廓和高度（`MapData`，全城都有，不管细节地块来没来）按 32 米的格子
 * 建索引，问「(x, z) 底下是哪栋楼、多高」。直升机拿它当地板（落楼顶）和墙（身边 3×3 块以外没有碰撞体的地方也撞得上）。
 *
 * 楼的碰撞体只有墙没有顶（`Buildings.ts`）：设计里原打算给全城的楼加顶盖，但那会改掉开车的结果（飞坡落在房顶上），要重跑一串探针。
 * 现在只在直升机落上去的那栋楼临时建一块顶（`cap`），人下了飞机能站在上面；离远了拆掉。车的世界一点没变。
 */
export class Roofs {
  private cells = new Map<number, Bld[]>();
  /** Per indexed tile, the cells its buildings went into (to take them out again, `trim`). */
  private indexed = new Map<string, { ix: number; iz: number; cells: Set<number> }>();
  private caps = new Map<string, { body: RAPIER_NS.RigidBody; y: number; x: number; z: number }>();

  constructor(private engine: Engine, private tileMsg: (ix: number, iz: number) => MapTileMsg | null, private tile: number) {}

  private index(ix: number, iz: number): void {
    const k = `${ix}_${iz}`;
    if (this.indexed.has(k)) return;
    const m = this.tileMsg(ix, iz);
    if (!m) return;
    const mine = new Set<number>();
    this.indexed.set(k, { ix, iz, cells: mine });
    const h = m.h, bl = m.bld;
    if (!h || !h.length) return;
    let cur: Bld | null = null, n = 0;
    const flush = () => {
      if (!cur) return;
      const b = cur;
      cur = null;
      if (b.h < 2.5) return;
      for (let cx = Math.floor(b.x0 / CELL); cx <= Math.floor(b.x1 / CELL); cx++) {
        for (let cz = Math.floor(b.z0 / CELL); cz <= Math.floor(b.z1 / CELL); cz++) {
          const c = ck(cx, cz);
          (this.cells.get(c) ?? this.cells.set(c, []).get(c)!).push(b);
          mine.add(c);
        }
      }
    };
    for (let o = 0, r = 0; o < bl.length; r++) {
      const cnt = bl[o++];
      const v = r < h.length ? h[r] : -1;
      const ring = bl.subarray(o, o + cnt * 2);
      o += cnt * 2;
      if (v >= 0) {
        flush();
        let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
        for (let i = 0; i < ring.length; i += 2) { x0 = Math.min(x0, ring[i]); x1 = Math.max(x1, ring[i]); z0 = Math.min(z0, ring[i + 1]); z1 = Math.max(z1, ring[i + 1]); }
        cur = { key: `${k}#${n++}`, rings: [], h: (v >> 3) / 10, x0, z0, x1, z1 };
      }
      if (cur && cnt >= 3) cur.rings.push(ring);
    }
    flush();
  }

  /** The building standing at (x, z) (the tallest, where two overlap), or null. Its tile and the ones round it get indexed. */
  at(x: number, z: number): Bld | null {
    const ix = Math.floor(x / this.tile), iz = Math.floor(z / this.tile);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) this.index(ix + a, iz + b);
    const list = this.cells.get(ck(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return null;
    let best: Bld | null = null;
    for (const b of list) {
      if (x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1 || (best && best.h >= b.h)) continue;
      if (!inRing(x, z, b.rings[0])) continue;
      let hole = false;
      for (let i = 1; i < b.rings.length && !hole; i++) hole = inRing(x, z, b.rings[i]);
      if (!hole) best = b;
    }
    return best;
  }

  /** How many tiles are indexed (probes). */
  get indexedCount(): number { return this.indexed.size; }

  /**
   * Forget the tiles more than `keep` tiles from (x, z) (2026-12-04): the index only ever grew, and a flight across the
   * city left every building it passed in memory (a phone's page is killed at its limit). They index again when asked.
   */
  trim(x: number, z: number, keep = 4): void {
    if (this.indexed.size < (2 * keep + 1) * (2 * keep + 1)) return;
    const ix = Math.floor(x / this.tile), iz = Math.floor(z / this.tile);
    for (const [k, t] of this.indexed) {
      if (Math.abs(t.ix - ix) <= keep && Math.abs(t.iz - iz) <= keep) continue;
      const tag = k + '#';
      for (const c of t.cells) {
        const list = this.cells.get(c);
        if (!list) continue;
        const left = list.filter((b) => !b.key.startsWith(tag));
        if (left.length) this.cells.set(c, left); else this.cells.delete(c);
      }
      this.indexed.delete(k);
    }
  }

  /** Roof height (metres over the ground) at (x, z); 0 where no building. */
  height(x: number, z: number): number { return this.at(x, z)?.h ?? 0; }

  /** A flat roof on building `b` at world height `y` the player can stand on (and the helicopter rests on). */
  cap(b: Bld, y: number): void {
    if (this.caps.has(b.key)) return;
    const { R, world } = this.engine.physics;
    const outer = b.rings[0];
    const pts = (r: Float32Array) => { const out: THREE.Vector2[] = []; for (let i = 0; i < r.length; i += 2) out.push(new THREE.Vector2(r[i], r[i + 1])); if (out.length > 2 && out[0].equals(out[out.length - 1])) out.pop(); return out; };
    const contour = pts(outer), holes = b.rings.slice(1).map(pts).filter((h) => h.length >= 3);
    const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
    const all = [contour, ...holes].flat();
    const verts = new Float32Array(all.length * 3);
    all.forEach((p, i) => { verts[i * 3] = p.x; verts[i * 3 + 1] = y; verts[i * 3 + 2] = p.y; });
    const idx = new Uint32Array(tris.length * 3);
    tris.forEach((t, i) => { idx[i * 3] = t[0]; idx[i * 3 + 1] = t[1]; idx[i * 3 + 2] = t[2]; });
    if (!idx.length) return;
    const body = world.createRigidBody(R.RigidBodyDesc.fixed());
    const c = world.createCollider(R.ColliderDesc.trimesh(verts, idx).setCollisionGroups(groups(CG.WORLD, CG.ALL)).setFriction(0.8), body);
    this.engine.physics.tag(c, { surface: 'concrete', tag: 'roof' });
    this.caps.set(b.key, { body, y, x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2 });
  }

  /** Is there a roof cap at about (x, z)? */
  get capCount(): number { return this.caps.size; }

  /** Drop the caps more than `r` metres from (x, z) (the player has gone). */
  prune(x: number, z: number, r: number): void {
    for (const [k, c] of this.caps) {
      if (Math.hypot(c.x - x, c.z - z) < r) continue;
      for (let i = 0; i < c.body.numColliders(); i++) this.engine.physics.untag(c.body.collider(i));
      this.engine.physics.world.removeRigidBody(c.body);
      this.caps.delete(k);
    }
  }
}
