import * as THREE from 'three';
import type { EnvUniforms } from '../../game/Contracts';
import type { MapTileMsg } from '../../nav/mapWorker';
import type { TileMask } from './Mask';

/** Wall colours by building kind (KINDS: glass, office, resid, hutong, trad, wall, low, station): the far skyline's. */
const WALL = ['#5f7688', '#d6d1c6', '#dcd3c2', '#a3a5a4', '#9a3226', '#9c9ea0', '#c9c5bb', '#ddd4c4'];
const ROOF = ['#6a747c', '#a19f99', '#a29e96', '#626465', '#7c4a3a', '#8d8d8a', '#97938b', '#a19e97'];
/** Only what the skyline leaves out (it has everything of 20 m and up) and what stands up from the ground (平房 are painted). */
const H_MIN = 6, H_MAX = 20;
const BLOCK = 1024;

interface Block { key: string; bx: number; bz: number; tiles: Map<string, MapTileMsg>; ready: boolean; mesh: THREE.Mesh | null; tris: number }

/**
 * The far low-rise blocks (2026-12-03, 远景层, docs/flight-design.md §3.2): every building of 6 to 20 m in the map's data
 * (nav/mapWorker.ts, with its height and kind since build.mjs wrote `h`), extruded from its outline with a flat roof, for
 * the map blocks (1024 m) within `range` of the camera. The skyline (Skyline.ts) only has the buildings of 20 m and up,
 * and 九成 of Beijing's are lower: from the air the city past the detailed tiles was boxes standing on an empty floor.
 *
 * One mesh a block, built on the main thread one block a frame (`lastMs` says how long). A building in a tile drawn in
 * detail is dropped in the vertex shader (the streamer's tile mask, TileMask), so the blocks never stand in the
 * detailed city and nothing is rebuilt as tiles come and go. Windows as the skyline's: a world-space grid, lit at night.
 */
export class FarBlocks {
  readonly group = new THREE.Group();
  private blocks = new Map<string, Block>();
  private mat: THREE.MeshStandardMaterial;
  /** ms the last block took to build; triangles drawn (before the mask). */
  lastMs = 0;
  tris = 0;

  constructor(private range: number, private mask: TileMask, env: EnvUniforms, private footprints: number[][], private prepare: (o: THREE.Object3D) => void) {
    this.group.name = 'far-blocks';
    const mat = this.mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
    mat.customProgramCacheKey = () => 'far-blocks2';
    // rain darkens it, snow settles on the roofs (render/Wet.ts), as on the detailed city round it
    mat.userData.wet = true;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.tTileMask = { value: mask.tex };
      sh.uniforms.uNight = env.uNight;
      sh.uniforms.uLate = env.uLate ?? { value: 0 };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 aTile;\nuniform sampler2D tTileMask;\nvarying vec3 vW;\nvarying vec3 vN;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvN = normal;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nif (texelFetch(tTileMask, ivec2(aTile), 0).r > 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uNight, uLate;\nvarying vec3 vW;\nvarying vec3 vN;\nfloat fbWin;\nfloat fbHash(vec2 p){ uvec2 q = uvec2(ivec2(floor(p)) + 32768); uint h = (q.x * 0x9E3779B1u) ^ (q.y * 0x85EBCA77u); h ^= h >> 15; h *= 0x2C1B3C6Du; h ^= h >> 12; return float(h & 0xFFFFu) / 65535.0; }')
        .replace('#include <color_fragment>', `#include <color_fragment>
{
  float side = 1.0 - abs(vN.y);
  float u = abs(vN.x) > abs(vN.z) ? vW.z : vW.x;
  vec2 cell = vec2(u / 3.2, vW.y / 3.0);
  vec2 f = fract(cell);
  float fw = max(fwidth(cell.x), fwidth(cell.y));
  float pat = step(0.2, f.x) * step(f.x, 0.8) * step(0.3, f.y) * step(f.y, 0.85);
  fbWin = mix(pat, 0.33, smoothstep(0.2, 0.6, fw)) * step(2.5, vW.y) * side;
  diffuseColor.rgb *= 1.0 - 0.38 * fbWin;
}`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float u = abs(vN.x) > abs(vN.z) ? vW.z : vW.x;
  vec2 cell = vec2(u / 3.2, vW.y / 3.0);
  float thr = mix(0.5, 0.88, uLate);
  // far off a pixel covers many windows: their share lit, not one window's coin toss (it read as a crawling carpet)
  float farK = smoothstep(0.25, 0.8, max(fwidth(cell.x), fwidth(cell.y)));
  // and dimmer: a wall of averaged windows glowed as one beige slab
  float on = mix(step(thr, fbHash(floor(cell) + floor(vW.xz / 40.0))), (1.0 - thr) * 0.4, farK);
  totalEmissiveRadiance += vec3(1.0, 0.7, 0.4) * fbWin * on * uNight * 0.4;
}`);
    };
  }

  addTile(msg: MapTileMsg): void {
    const bx = Math.floor(msg.ix / 4), bz = Math.floor(msg.iz / 4), key = `${bx}_${bz}`;
    let b = this.blocks.get(key);
    if (!b) this.blocks.set(key, b = { key, bx, bz, tiles: new Map(), ready: false, mesh: null, tris: 0 });
    // by key: a second crawl (a probe's) brings the same tiles again
    b.tiles.set(msg.key, msg);
  }

  /** All of a block's tiles are in (MapData's `block`). */
  blockDone(key: string): void {
    const b = this.blocks.get(key);
    if (b) b.ready = true;
  }

  update(camX: number, camZ: number): void {
    let best: Block | null = null, bestD = Infinity;
    for (const b of this.blocks.values()) {
      const d = Math.hypot((b.bx + 0.5) * BLOCK - camX, (b.bz + 0.5) * BLOCK - camZ) - BLOCK * 0.7;
      if (b.mesh && d > this.range + 800) {
        this.group.remove(b.mesh); b.mesh.geometry.dispose(); b.mesh = null; this.tris -= b.tris; b.tris = 0;
      } else if (!b.mesh && b.ready && d < this.range && d < bestD) { best = b; bestD = d; }
    }
    if (best) this.build(best);
  }

  private inLandmark(x: number, z: number): boolean {
    for (const r of this.footprints) {
      let c = false;
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const ax = r[i], az = r[i + 1], bx = r[j], bz = r[j + 1];
        if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c;
      }
      if (c) return true;
    }
    return false;
  }

  private build(b: Block): void {
    const t0 = performance.now();
    const pos: number[] = [], nor: number[] = [], col: number[] = [], tile: number[] = [], idx: number[] = [];
    const cw = new THREE.Color(), cr = new THREE.Color();
    const fp = this.footprints.filter((r) => {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); }
      return x1 > b.bx * BLOCK - 400 && x0 < (b.bx + 1) * BLOCK + 400 && z1 > b.bz * BLOCK - 400 && z0 < (b.bz + 1) * BLOCK + 400;
    });
    const saved = this.footprints;
    this.footprints = fp;
    for (const m of b.tiles.values()) {
      const h = m.h, bl = m.bld;
      if (!h || !h.length) continue;
      const tx = m.ix - this.mask.ix0, tz = m.iz - this.mask.iz0;
      // one building: its outer ring and the holes after it
      let rings: number[][] = [], H = 0, kind = 0;
      const flush = () => {
        if (rings.length && H >= H_MIN && H < H_MAX) {
          const o = rings[0];
          let cx = 0, cz = 0;
          for (let i = 0; i < o.length; i += 2) { cx += o[i]; cz += o[i + 1]; }
          cx /= o.length / 2; cz /= o.length / 2;
          if (!fp.length || !this.inLandmark(cx, cz)) {
            const s = ((Math.floor(o[0] * 0.37 + o[1] * 0.73) % 7) / 7 - 0.5) * 0.08;
            cw.set(WALL[kind]).offsetHSL(0, 0, s); cr.set(ROOF[kind]).offsetHSL(0, 0, s * 0.5);
            this.extrude(rings, H, cw, cr, tx, tz, pos, nor, col, tile, idx);
          }
        }
        rings = [];
      };
      for (let o = 0, r = 0; o < bl.length; r++) {
        const n = bl[o++];
        const v = r < h.length ? h[r] : -1;
        const ring = Array.from(bl.subarray(o, o + n * 2));
        o += n * 2;
        if (v >= 0) { flush(); H = (v >> 3) / 10; kind = v & 7; }
        if (n >= 3) rings.push(ring);
      }
      flush();
    }
    this.footprints = saved;
    b.ready = true;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Uint8BufferAttribute(col, 3, true));
    geo.setAttribute('aTile', new THREE.Float32BufferAttribute(tile, 2));
    geo.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    const mesh = b.mesh = new THREE.Mesh(geo, this.mat);
    mesh.name = `far-block-${b.key}`;
    mesh.castShadow = false; mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    b.tris = idx.length / 3; this.tris += b.tris;
    this.prepare(mesh);
    this.group.add(mesh);
    this.lastMs = performance.now() - t0;
  }

  private extrude(rings: number[][], H: number, cw: THREE.Color, cr: THREE.Color, tx: number, tz: number, pos: number[], nor: number[], col: number[], tile: number[], idx: number[]): void {
    const wr = Math.round(cw.r * 255), wg = Math.round(cw.g * 255), wb = Math.round(cw.b * 255);
    const rr = Math.round(cr.r * 255), rg = Math.round(cr.g * 255), rb = Math.round(cr.b * 255);
    const vert = (x: number, y: number, z: number, nx: number, ny: number, nz: number, roof: boolean) => {
      pos.push(x, y, z); nor.push(nx, ny, nz);
      if (roof) col.push(rr, rg, rb); else col.push(wr, wg, wb);
      tile.push(tx, tz);
      return pos.length / 3 - 1;
    };
    // walls: outward from the building (into the courtyard for a hole)
    rings.forEach((r, ri) => {
      const n = r.length / 2;
      let a2 = 0;
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; a2 += r[i * 2] * r[j * 2 + 1] - r[j * 2] * r[i * 2 + 1]; }
      const s = (a2 > 0 ? 1 : -1) * (ri === 0 ? 1 : -1);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = r[i * 2], az = r[i * 2 + 1], bx = r[j * 2], bz = r[j * 2 + 1];
        const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        const nx = s * dz / len, nz = -s * dx / len;
        const v0 = vert(ax, 0, az, nx, 0, nz, false), v1 = vert(bx, 0, bz, nx, 0, nz, false);
        const v2 = vert(bx, H, bz, nx, 0, nz, false), v3 = vert(ax, H, az, nx, 0, nz, false);
        // front face is counter-clockwise seen from outside: (b - a) x (up) points along -n for one order
        const cx = -dz * H, cz = dx * H;   // (b0 - a0) x (a1 - a0) = (dx, 0, dz) x (0, H, 0)
        if (cx * nx + cz * nz > 0) idx.push(v0, v1, v2, v0, v2, v3);
        else idx.push(v0, v2, v1, v0, v3, v2);
      }
    });
    // the roof
    const toV = (r: number[]) => { const out: THREE.Vector2[] = []; for (let i = 0; i < r.length; i += 2) out.push(new THREE.Vector2(r[i], r[i + 1])); return out; };
    const contour = toV(rings[0]), holes = rings.slice(1).map(toV);
    let faces: number[][];
    try { faces = THREE.ShapeUtils.triangulateShape(contour, holes); } catch { return; }
    const all = [contour, ...holes].flat();
    const base = pos.length / 3;
    for (const p of all) vert(p.x, H, p.y, 0, 1, 0, true);
    for (const [a, b2, c] of faces) {
      const A = all[a], B = all[b2], C = all[c];
      // seen from above (+y) counter-clockwise: in x, z that is clockwise ((B - A) x (C - A) has y = -cross2d)
      const cr2 = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
      if (cr2 < 0) idx.push(base + a, base + b2, base + c); else idx.push(base + a, base + c, base + b2);
    }
  }
}
