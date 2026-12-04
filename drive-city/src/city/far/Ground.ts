import * as THREE from 'three';
import type { EnvUniforms } from '../../game/Contracts';
import type { Network } from '../Data';
import type { MapTileMsg } from '../../nav/mapWorker';
import { tierOf } from '../../nav/MapData';
import type { TileMask } from './Mask';

/**
 * The far ground (2026-12-03, 远景层, docs/flight-design.md §3.1, 「分析一下能在游戏里面开飞机吗」): past the detailed tiles
 * the ground plane used to be bare paving with the road network drawn dark on it (Materials.ts `roadMap`, 2048² over the
 * whole map) - from 300 m up the city was grey boxes on an empty floor. Now it is painted: roads, water, green, plazas
 * and every building's roof in its kind's colour, from the maps' own data (nav/mapWorker.ts, which the map crawls
 * anyway), and at night the roads glow with their lamps.
 *
 * Three layers, each a canvas in world space: the whole map (fixed, repainted as the crawl brings tiles in), a middle
 * one round the camera and a near one round the camera (sharp), repainted as the camera moves on. Each is painted a
 * little at a time (`BUDGET` ms a frame) into its canvas and uploaded when done (the GPU keeps the last finished one till
 * then), so a repaint never hitches.
 * The colour canvases are transparent where nothing is painted: the ground's own material shows there, so the painted
 * and the detailed ground meet without a seam. The glow is a second canvas a quarter the pixels.
 */

interface Spec { px: number; metres: number; glow: number; stale: number }
/** By quality tier: [whole map, middle, near]; metres 0 = the whole map. 省电档只留整张图那层。 */
const SPECS: Record<'low' | 'medium' | 'high', [Spec, Spec, Spec]> = {
  high: [{ px: 2048, metres: 0, glow: 1024, stale: 15 }, { px: 2048, metres: 16384, glow: 1024, stale: 10 }, { px: 2048, metres: 4096, glow: 1024, stale: 5 }],
  medium: [{ px: 2048, metres: 0, glow: 1024, stale: 15 }, { px: 1024, metres: 12288, glow: 512, stale: 10 }, { px: 1024, metres: 3072, glow: 512, stale: 5 }],
  low: [{ px: 1024, metres: 0, glow: 512, stale: 20 }, { px: 1024, metres: 12288, glow: 512, stale: 12 }, { px: 1024, metres: 4096, glow: 256, stale: 6 }],
};
/** Painting time a frame, ms. */
const BUDGET = { high: 2.5, medium: 2, low: 1.2 };
/** Road cells for stroking: whole polylines filed by their first point's cell, padded by the longest piece when picked. */
/**
 * 省电档（弱手机、省内存档，2026-12-04「远处就像是白模」）：原来只有整张图（44 米一像素，屋顶和路全糊成一片底色），直升机上往外看
 * 细节分块（半径 1，约 400 米）外面就是空地面。加一层 6 公里的（6 米一像素）：一张 1024² 的画布。
 * 再加一层 2 公里的（2 米一像素，同一天「用手机开飞机 一直在不停的重新加载」）：手机飞起来以后一块细节地块都不留（aircraft/），
 * 飞机正下方的地面就是这一层，6 米一像素从 100 米高看路是一条糊的带子。
 */
const LITE: Spec[] = [{ px: 1024, metres: 0, glow: 512, stale: 20 }, { px: 1024, metres: 6144, glow: 256, stale: 10 }, { px: 1024, metres: 2048, glow: 256, stale: 6 }];
const CELL = 1024;
const ROAD_PAD = 900;
const ck = (ix: number, iz: number) => (ix + 32768) * 65536 + (iz + 32768);

/** Roof colours by building kind (KINDS: glass, office, resid, hutong, trad, wall, low, station), two shades each. */
const ROOF = [
  ['#66727c', '#56626b'], ['#a3a19b', '#8f8d88'], ['#a8a39a', '#97938b'], ['#6b6d6e', '#747676'],
  ['#86503f', '#7a5a4e'], ['#8d8d8a', '#7f7f7c'], ['#99958d', '#8a877f'], ['#a19e97', '#8f8c86'],
];
const ROAD = '#505154';
const WATER = '#33474c';
const PLAZA = '#aaa79f';
/** Narrowest a road is drawn, in pixels, by tier (service .. expressway): a 7 m street is a tenth of a far pixel. */
const MIN_PX = [0.35, 0.5, 0.75, 0.95, 1.25];
/** Night glow by tier (0..255 per stroke, added up where roads meet). */
const GLOW = [8, 26, 48, 70, 78];

interface RoadRun { tier: number; w: number; path: Path2D }
interface TileArt { msg: MapTileMsg; green?: Path2D | null; plaza?: Path2D | null; water?: Path2D | null; roofs?: (Path2D | null)[] }

class Layer {
  /** Painted in place: the GPU keeps its copy of the last finished painting until `done` uploads the new one. */
  readonly cv: HTMLCanvasElement;
  readonly glow: HTMLCanvasElement;
  readonly tex: THREE.CanvasTexture;
  readonly glowTex: THREE.CanvasTexture;
  /** x0, z0, 1 / size, on (0 until first painted). */
  readonly bounds = new THREE.Vector4(0, 0, 1, 0);
  /** Centre and size of what is painted (or being painted). */
  cx = NaN; cz = NaN; size = 0;
  painted = -Infinity;
  stale = false;
  constructor(readonly spec: Spec, anisotropy: number) {
    const cv = (n: number) => { const c = document.createElement('canvas'); c.width = c.height = n; return c; };
    this.cv = cv(spec.px); this.glow = cv(spec.glow);
    this.tex = new THREE.CanvasTexture(this.cv);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.premultiplyAlpha = true;
    this.tex.anisotropy = anisotropy;
    this.glowTex = new THREE.CanvasTexture(this.glow);
    for (const t of [this.tex, this.glowTex]) { t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; }
  }
  done(): void { this.tex.needsUpdate = true; this.glowTex.needsUpdate = true; }
}

export class FarGround {
  private layers: Layer[] = [];
  private roads = new Map<number, RoadRun[]>();
  private tiles = new Map<number, TileArt>();
  private job: Generator<void, void> | null = null;
  private jobLayer: Layer | null = null;
  private readonly budget: number;
  private readonly whole: { x0: number; z0: number; size: number };
  /** Tiles that came in since the whole-map layer was last painted. */
  private fresh = 0;
  readonly uniforms: Record<string, { value: unknown }>;

  /**
   * `lean`（手机）：每块地图的画图路径（Path2D，全城 50 万栋楼的屋顶）只留最细那层周围的，画完一层就把外面的丢掉——整张图把全城
   * 画一遍之后这些路径原来一直留着（2026-12-04：手机上常驻多一百多 MB，「玩了一会就重新加载了」）。电脑照旧全留，重画不用再建。
   */
  constructor(tier: 'low' | 'medium' | 'high', lite: boolean, bounds: { x0: number; z0: number; x1: number; z1: number }, net: Network, private mask: TileMask, private green: string, anisotropy = 8, private lean = false) {
    const specs = lite ? LITE : SPECS[tier];
    for (let i = 0; i < specs.length; i++) if (specs[i].px) this.layers.push(new Layer(specs[i], anisotropy));
    this.budget = lite ? 0.8 : BUDGET[tier];
    const pad = 600, size = Math.max(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0) + 2 * pad;
    this.whole = { x0: bounds.x0 - pad, z0: bounds.z0 - pad, size };
    for (const e of net.edges) {
      const p = e.p;
      if (p.length < 4) continue;
      const k = ck(Math.floor(p[0] / CELL), Math.floor(p[1] / CELL)), t = tierOf(e.c), w = Math.max(2, Math.round(e.w / 2) * 2);
      let list = this.roads.get(k);
      if (!list) this.roads.set(k, list = []);
      let run = list.find((r) => r.tier === t && r.w === w);
      if (!run) list.push(run = { tier: t, w, path: new Path2D() });
      run.path.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) run.path.lineTo(p[i], p[i + 1]);
    }
    for (const list of this.roads.values()) list.sort((a, b) => a.tier - b.tier || a.w - b.w);
    const L = this.layers;
    const empty = new THREE.DataTexture(new Uint8Array(4), 1, 1); empty.needsUpdate = true;
    const at = (i: number) => L[i] ?? null;
    this.uniforms = {
      tFar0: { value: at(0)?.tex ?? empty }, tFar1: { value: at(1)?.tex ?? empty }, tFar2: { value: at(2)?.tex ?? empty },
      tGlow0: { value: at(0)?.glowTex ?? empty }, tGlow1: { value: at(1)?.glowTex ?? empty }, tGlow2: { value: at(2)?.glowTex ?? empty },
      uFarB0: { value: at(0)?.bounds ?? new THREE.Vector4() }, uFarB1: { value: at(1)?.bounds ?? new THREE.Vector4() }, uFarB2: { value: at(2)?.bounds ?? new THREE.Vector4() },
      tTileMask: { value: mask.tex }, uMaskUV: { value: mask.uv },
    };
  }

  /** A map tile arrived (nav/MapData's crawl). */
  addTile(msg: MapTileMsg): void {
    this.tiles.set(ck(msg.ix, msg.iz), { msg });
    this.fresh++;
    const x = (msg.ix + 0.5) * 256, z = (msg.iz + 0.5) * 256;
    for (const L of this.layers) if (L.spec.metres && Math.abs(x - L.cx) < L.size / 2 + 256 && Math.abs(z - L.cz) < L.size / 2 + 256) L.stale = true;
  }

  /** Keep painting: call every frame with the camera's position. */
  update(camX: number, camZ: number): void {
    const now = performance.now() / 1000;
    if (!this.job) {
      // the sharpest layer first; a layer recentres when the camera is a quarter of its size from its middle
      for (let i = this.layers.length - 1; i >= 0; i--) {
        const L = this.layers[i];
        if (!L.spec.metres) {
          const due = L.painted === -Infinity || (this.fresh > 0 && now - L.painted > L.spec.stale);
          if (due) { this.fresh = 0; this.start(L, this.whole.x0 + this.whole.size / 2, this.whole.z0 + this.whole.size / 2, this.whole.size); break; }
          continue;
        }
        const off = Math.max(Math.abs(camX - L.cx), Math.abs(camZ - L.cz));
        if (!(off < L.spec.metres / 4) || (L.stale && now - L.painted > L.spec.stale)) {
          const snap = L.spec.metres / 64;
          this.start(L, Math.round(camX / snap) * snap, Math.round(camZ / snap) * snap, L.spec.metres);
          break;
        }
      }
    }
    if (!this.job) return;
    const t0 = performance.now();
    while (performance.now() - t0 < this.budget) {
      if (this.job.next().done) { this.job = null; this.jobLayer = null; break; }
    }
  }

  /** Paint everything due now, whole (screenshots and probes). */
  flush(camX: number, camZ: number): void {
    for (let n = 0; n < 4; n++) {
      this.update(camX, camZ);
      while (this.job) if (this.job.next().done) { this.job = null; this.jobLayer = null; }
    }
  }

  private start(L: Layer, cx: number, cz: number, size: number): void {
    L.cx = cx; L.cz = cz; L.size = size; L.stale = false;
    this.jobLayer = L;
    this.job = this.paint(L, cx - size / 2, cz - size / 2, size);
  }

  private *paint(L: Layer, x0: number, z0: number, S: number): Generator<void, void> {
    const g = L.cv.getContext('2d')!, gg = L.glow.getContext('2d')!;
    const k = L.spec.px / S, kg = L.spec.glow / S;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, L.spec.px, L.spec.px);
    gg.setTransform(1, 0, 0, 1, 0, 0); gg.globalCompositeOperation = 'source-over'; gg.fillStyle = '#000'; gg.fillRect(0, 0, L.spec.glow, L.spec.glow);
    g.setTransform(k, 0, 0, k, -x0 * k, -z0 * k);
    gg.setTransform(kg, 0, 0, kg, -x0 * kg, -z0 * kg);
    yield;
    // areas and roofs, tile by tile (a building sticks out of its tile by up to ~330 m: two tiles of margin)
    const T = 256;
    const tx0 = Math.floor(x0 / T) - 2, tx1 = Math.floor((x0 + S) / T) + 1, tz0 = Math.floor(z0 / T) - 2, tz1 = Math.floor((z0 + S) / T) + 1;
    let n = 0;
    for (let ix = tx0; ix <= tx1; ix++) for (let iz = tz0; iz <= tz1; iz++) {
      const a = this.tiles.get(ck(ix, iz));
      if (!a) continue;
      this.drawTile(g, a);
      if (++n % 4 === 0) yield;
    }
    // roads over them, and their glow
    g.lineCap = gg.lineCap = 'round'; g.lineJoin = gg.lineJoin = 'round';
    g.strokeStyle = ROAD;
    gg.globalCompositeOperation = 'lighter';
    const cx0 = Math.floor((x0 - ROAD_PAD) / CELL), cx1 = Math.floor((x0 + S + ROAD_PAD) / CELL), cz0 = Math.floor((z0 - ROAD_PAD) / CELL), cz1 = Math.floor((z0 + S + ROAD_PAD) / CELL);
    for (let ix = cx0; ix <= cx1; ix++) for (let iz = cz0; iz <= cz1; iz++) {
      const list = this.roads.get(ck(ix, iz));
      if (!list) continue;
      for (const r of list) {
        g.lineWidth = Math.max(r.w, MIN_PX[r.tier] / k);
        g.stroke(r.path);
        // 画得比真路宽的（一像素几十米的层）按比例调暗：整张图上每条小街都是一百米宽的光带，叠起来整片地面发亮
        // （2026-12-04，省电档只有这一层，夜里远处一片亮黄的沙地）
        const lw = Math.max(r.w + 14, 1.2 / kg);
        const v = Math.round(GLOW[r.tier] * (r.w + 14) / lw);
        if (v < 1) continue;
        gg.strokeStyle = `rgb(${v},${v},${v})`;
        gg.lineWidth = lw;
        gg.stroke(r.path);
      }
      yield;
    }
    L.done();
    L.bounds.set(x0, z0, 1 / S, 1);
    L.painted = performance.now() / 1000;
    if (this.lean) this.trim();
  }

  /** How many tiles hold their built paths (probes). */
  get artCount(): number { let n = 0; for (const a of this.tiles.values()) if (a.roofs) n++; return n; }

  /** Drop the built paths of the tiles outside the sharpest layer (all of them with only the whole-map layer). */
  private trim(): void {
    const near = this.layers[this.layers.length - 1];
    const keep = near.spec.metres && Number.isFinite(near.cx) ? near.size / 2 + 768 : -1;
    for (const a of this.tiles.values()) {
      if (!a.roofs) continue;
      const x = (a.msg.ix + 0.5) * 256, z = (a.msg.iz + 0.5) * 256;
      if (keep > 0 && Math.abs(x - near.cx) < keep && Math.abs(z - near.cz) < keep) continue;
      a.roofs = undefined; a.green = a.plaza = a.water = undefined;
    }
  }

  private drawTile(g: CanvasRenderingContext2D, a: TileArt): void {
    if (!a.roofs) this.build(a);
    if (a.green) { g.fillStyle = this.green; g.fill(a.green, 'evenodd'); }
    if (a.plaza) { g.fillStyle = PLAZA; g.fill(a.plaza, 'evenodd'); }
    if (a.water) { g.fillStyle = WATER; g.fill(a.water, 'evenodd'); }
    const roofs = a.roofs!;
    for (let i = 0; i < roofs.length; i++) {
      const p = roofs[i];
      if (p) { g.fillStyle = ROOF[i >> 1][i & 1]; g.fill(p, 'evenodd'); }
    }
  }

  /** The tile's paths, once. */
  private build(a: TileArt): void {
    const rings = (packed: Float32Array): Path2D | null => {
      if (!packed.length) return null;
      const p = new Path2D();
      for (let o = 0; o < packed.length;) {
        const n = packed[o++];
        if (n >= 3) { p.moveTo(packed[o], packed[o + 1]); for (let i = 1; i < n; i++) p.lineTo(packed[o + i * 2], packed[o + i * 2 + 1]); p.closePath(); }
        o += n * 2;
      }
      return p;
    };
    const m = a.msg;
    a.green = rings(m.green); a.plaza = rings(m.plaza); a.water = rings(m.water);
    const roofs: (Path2D | null)[] = new Array(16).fill(null);
    const b = m.bld, h = m.h;
    let cur: Path2D | null = null;
    for (let o = 0, r = 0; o < b.length; r++) {
      const n = b[o++];
      const v = r < h.length ? h[r] : 100 * 8 + 2;
      if (v >= 0) {
        // a hash of its first corner picks the shade
        const kind = v & 7, shade = (Math.floor(b[o] * 0.37 + b[o + 1] * 0.73) & 1);
        cur = roofs[kind * 2 + shade] ??= new Path2D();
      }
      if (cur && n >= 3) { cur.moveTo(b[o], b[o + 1]); for (let i = 1; i < n; i++) cur.lineTo(b[o + i * 2], b[o + i * 2 + 1]); cur.closePath(); }
      o += n * 2;
    }
    a.roofs = roofs;
  }

  /** Paint the far ground onto the city's ground material (Materials.ts): chained after its own hooks. */
  patch(ground: THREE.MeshStandardMaterial, env: EnvUniforms): void {
    const prev = ground.onBeforeCompile;
    const u = { ...this.uniforms, uFarNight: env.uNight };
    ground.onBeforeCompile = (sh, rr) => {
      prev.call(ground, sh, rr);
      Object.assign(sh.uniforms, u);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
uniform sampler2D tFar0, tFar1, tFar2, tGlow0, tGlow1, tGlow2, tTileMask;
uniform vec4 uFarB0, uFarB1, uFarB2, uMaskUV;
uniform float uFarNight;
float farGlow, farDark;
vec3 farPre;
float farIn(vec4 b, vec2 p, out vec2 uv) {
  uv = (p - b.xy) * b.z;
  vec2 e = min(uv, 1.0 - uv);
  uv.y = 1.0 - uv.y;
  return clamp(min(e.x, e.y) * 24.0, 0.0, 1.0) * b.w;
}`)
        .replace('#include <color_fragment>', `{
  vec2 uv0, uv1, uv2;
  float w0 = farIn(uFarB0, vCityXZ, uv0), w1 = farIn(uFarB1, vCityXZ, uv1), w2 = farIn(uFarB2, vCityXZ, uv2);
  vec4 c = texture2D(tFar0, uv0) * w0;
  float gl = texture2D(tGlow0, uv0).r * w0;
  if (w1 > 0.0) { c = mix(c, texture2D(tFar1, uv1), w1); gl = mix(gl, texture2D(tGlow1, uv1).r, w1); }
  if (w2 > 0.0) { c = mix(c, texture2D(tFar2, uv2), w2); gl = mix(gl, texture2D(tGlow2, uv2).r, w2); }
  // out where the tile is drawn in detail (soft over the detailed tile's own half)
  float wd = 1.0 - smoothstep(0.5, 1.0, texture2D(tTileMask, vCityXZ * uMaskUV.xy + uMaskUV.zw).r);
  diffuseColor.rgb = diffuseColor.rgb * (1.0 - c.a * wd) + c.rgb * wd;
  farGlow = gl * wd;
  // roads and water (the darkest paint; every roof is lighter) are swept of snow below
  vec3 cu = c.a > 0.01 ? c.rgb / c.a : vec3(1.0);
  farPre = diffuseColor.rgb;
  farDark = c.a * wd * (1.0 - smoothstep(0.09, 0.12, dot(cu, vec3(0.3, 0.59, 0.11))));
}
#include <color_fragment>`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  // after the snow (render/Wet.ts, at normal_fragment_maps): the ground's snow covered the painted roads too and the far
  // city went one white sheet; the detailed roads hold a fifth as much (Materials.ts \`thin\`). Only what snow brightened.
  float dl = dot(diffuseColor.rgb - farPre, vec3(0.3, 0.59, 0.11));
  diffuseColor.rgb = mix(diffuseColor.rgb, farPre, farDark * clamp(dl * 6.0, 0.0, 1.0) * 0.8);
}
totalEmissiveRadiance += vec3(1.0, 0.55, 0.22) * min(farGlow, 0.42) * uFarNight * 0.6;`);
    };
    ground.customProgramCacheKey = () => 'city-ground-far';
    ground.needsUpdate = true;
  }
}
