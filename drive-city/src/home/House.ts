import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { Engine } from '../core/Engine';
import type { EnvUniforms } from '../game/Contracts';
import type { RenderSystem } from '../render/RenderSystem';
import { retry } from '../core/Retry';
import { net } from '../core/Net';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { freeAfterUpload } from '../city/landmarks/glb/Glb';
import HOUSE_DATA from './house.json';

/**
 * 我家的新房子（2026-12-02，docs/home-design.md 第 1 步，「质感可以，按这个做」；`?home=new`）：车库旁的两层小楼。
 * scripts/blender/home/house.py 建的 glb：每个房间一组墙地顶（`<room>__shell`）和一组家具（`<room>__furn`），屋外 `ext`，玻璃 `glass`。
 *
 * - **屋里**不受场景的灯影响：`MeshBasicMaterial`，颜色贴图 × 烘焙的光照图（第二套 UV；每个区一张墙地的、一张家具的，白天晚上
 *   各一套，`house.lm.json`）。白天的亮度跟着游戏的太阳走（烘焙时太阳是 `sun`），所以屋里和窗外是一个曝光；晚上按灯烘的，
 *   除掉游戏夜里放大的曝光。天黑（`uNight` 过半）换成晚上那套，灯泡、灯管、电视屏幕自己发亮。
 * - **光泽**：每个房间一张反射立方体贴图（在房间中心拍，离家近了以后一帧拍一个房间），材质里按菲涅耳加上去，反射方向按
 *   房间的盒子做视差修正。每种材质多亮多糊在 GLOSS 里按名字给。
 * - **屋外**（`ext`：外墙、屋顶、露台、门廊）是普通材质，和城里别的楼一样受太阳、夜晚、雨的影响（`render.prepare`）。
 * - 离家 `LOAD` 米以内才下载；`FURN` 米以外不画家具。碰撞体和能用的东西的位置在 house.json 里（开局就要，随主包走）。
 */
const LOAD = 260, FURN = 70;
/**
 * 远处（2026-12-02，「把家里剩下的做完」：远处的 LOD）：电脑上房子加载后不卸载，150–800 米外还要画八九十到一百多次
 * draw call，多数是屋里十三间房的墙地。INTERIOR 米以外它们不画，窗玻璃换成不透明的：白天深灰，夜里有人在家时是暖黄的灯光。
 */
const INTERIOR = 110;
/**
 * 手机（触屏）：取小一半的那份（`house.shell.m.glb`、`house.furn.m.glb`、`lm_*.m.webp`，scripts/home/pack.mjs --phone、lightmap.py），走出 UNLOAD 米就整个卸掉，
 * 几何体上传显卡后不留内存副本。电脑那份的贴图在显卡里约 450 MB，而 iPhone 的网页本来就贴着系统的内存上限：
 * 上线当天「苹果手机一直报这个错」（一到家网页就被系统杀掉，2026-12-01，docs/home-design.md「手机」）。
 */
const PHONE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const UNLOAD = 420;
/** The stand-in is drawn this far out; a download with nothing arriving for this many seconds is started again. */
const STAND_IN = 900, STALL = 25;
/** Within this of the house he is waiting for it: its files go ahead of the background's (`holding`). */
const WAIT_NEAR = 150;
/**
 * 两个文件（2026-12-02，「做外壳」）：外壳（外墙、屋顶、露台、门廊、玻璃、每间屋的墙地顶）先到，家具（每间屋的家具、书房的
 * 纪念品、院子的桌椅）后到。原来一个文件，手机 6.2 MB、电脑 9.4 MB，到家要对着替身等；外壳只有零点几 MB。
 * 大小是 content-length 缺席时算进度用的。
 */
/**
 * 家具再按区域拆成四份（2026-12-02，「第一次进游戏，房子几秒就建了，家具还是几十秒才加载出来」；scripts/home/split-furn.mjs）：
 * 院子 ext、车库 gar、一层 g、二层 u。一次下一份，人在哪先下哪份（`zoneOrder`）：眼前的家具不用等整个 5.6 MB。
 */
type Zone = 'ext' | 'gar' | 'g' | 'u';
type Part = 'shell' | `furn.${Zone}`;
const ZONES: readonly Zone[] = ['ext', 'gar', 'g', 'u'];
const SIZE: Record<Part, number> = PHONE
  ? { shell: 0.63e6, 'furn.ext': 0.6e6, 'furn.gar': 0.8e6, 'furn.g': 2.92e6, 'furn.u': 1.45e6 }
  : { shell: 1.84e6, 'furn.ext': 0.83e6, 'furn.gar': 1.0e6, 'furn.g': 3.91e6, 'furn.u': 2.12e6 };
const FURN_TOTAL = ZONES.reduce((n, z) => n + SIZE[`furn.${z}`], 0);
/** How much brighter the rooms are drawn than the bake says: the eye's adaptation indoors. */
const INDOOR = 2.2, INDOOR_NIGHT = 2.4;
/** A room's mean baked light is brought up towards TARGET (the living room's by day), by EVEN at most. */
const TARGET = 0.13, EVEN = 2.6;

/** [strength, blur (mip levels), F0] by material name; the first match. */
const GLOSS: [RegExp, number, number, number][] = [
  // the bathrooms' china and taps (scripts/blender/home/house.py `toilet`, `basin`, `bathtub`, `shower_head`: their own materials)
  [/^ceramic/, 0.75, 1.3, 0.06], [/^chrome/, 1.0, 0.7, 0.5],
  [/^wood/, 0.38, 3.0, 0.05], [/^flat/, 0.3, 3.0, 0.04], [/^furnatlas/, 0.4, 3.0, 0.045], [/^(duvet|blanket)/, 0, 0, 0], [/^(tile|stone|white|mirror)/, 0.6, 2.0, 0.06], [/^concrete/, 0.2, 3.5, 0.04], [/^tv/, 0.35, 1.8, 0.05], [/^(black|safe)/, 1, 1.2, 0.06],
  [/^(rug|curtain|ceil|cork|paper|block)/, 0, 0, 0], [/^(wall|trim|doorleaf)/, 0.1, 4, 0.04], [/^(frame|steel|cabinet|oak)/, 0.5, 2.6, 0.05],
  [/sofa|lounge_chair|arm_chair|covered_car/, 0.75, 3.0, 0.05], [/coffee_table|cabinet|side_table|shelves|Ukulele|baseball|desk|bookshelf|bench|table/, 0.4, 3.2, 0.04],
  [/boombox|console|gamepad|toolbox|tool_chest|lamp|clock|thermos|spray|tyre|glass|bottle|tea_set|stove|microwave|kettle|laptop|jerrycan|cart|rim|pan|pot/, 0.6, 2.6, 0.05],
  [/plant|basket|box|pillow|football|suitcase|croissant|apple|banana|bag|boots|ladder|crate/, 0.12, 4, 0.04],
];
/** At night these are the light: [r, g, b] over white (the bloom picks up what is past 1). */
const GLOW: [RegExp, number[]][] = [
  [/ceiling_globe|pipe_lamp_glass|desk_lamp.*(bulb|glass|light)/, [5.5, 4.2, 2.6]], [/fluorescent/, [4.2, 4.6, 5.0]], [/^tv/, [0.22, 0.36, 0.7]],
];

/** The floors downstairs are a few centimetres over the city's ground, whose lawns and paving are drawn with a depth
 *  offset (city/Materials.ts `layer`, up to 7): without one of their own the grass shows through at a grazing angle. */
const FLOORS = /^(wood|tile|concrete|white|rug)/;
/**
 * 回家亮灯（2026-12-01，第 3 步）：夜里没人在家，屋里的灯是关的；进了院子，车库、玄关、客厅……一间一间亮起来。
 * 每间屋从 `arrive()` 起过多少秒开灯。
 */
const LIGHTS_ON: Record<string, number> = { garage: 0, hall: 0.35, living: 0.75, kitchen: 1.05, study: 1.3, bath: 1.5, uhall: 1.75, closet: 1.95, corridor: 2.1, master: 2.3, mbath: 2.5, game: 2.65, guest: 2.8 };
/** 深夜（23 点半到 5 点）只留几盏：客厅、主卧一盏灯，过道留一点，别的屋关了。 */
const LATE: Record<string, number> = { living: 0.42, master: 0.5, hall: 0.28, uhall: 0.28, corridor: 0.22 };
const LATE_REST = 0.08, DARK = 0.035;
const ramp = (x: number, a: number, b: number): number => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };
/** How far into the small hours' look the clock is (0 evening .. 1 the dead of night). */
export const lateNight = (hour: number): number => hour >= 12 ? ramp(hour, 23.25, 23.75) : 1 - ramp(hour, 4.5, 5);
/** The low sun's warmth on the day's light: early morning and the hour before dusk. */
export const lowSun = (hour: number): number => Math.max(1 - ramp(hour, 7.5, 9), ramp(hour, 16, 17.5));
const lift = (m: THREE.Material): void => { m.polygonOffset = true; m.polygonOffsetFactor = -8; m.polygonOffsetUnits = -8; };

interface RoomMeta { zone: string; min: number[]; max: number[]; lamps: number[][]; lum?: number | null; lumNight?: number | null }
interface LmMeta { scale: number; maps: Record<string, string> }
export const HOUSE = HOUSE_DATA as unknown as {
  sun: number; rooms: Record<string, RoomMeta>; zones: Record<string, { furn: boolean }>; spots: Record<string, number[]>;
  /** Where what the player has won stands: [x, y, z, yaw] in the villa's frame. */
  slots: Record<string, number[][]>;
  /** Walls that fill with pictures: the lower left corner, the direction along the wall (x, z), width and height. */
  walls: Record<string, { o: number[]; u: number[]; w: number; h: number }[]>;
  levels: { garage: number; ground: number; upper: number; roof: number };
};

interface Room {
  meta: RoomMeta; probe: THREE.WebGLCubeRenderTarget; cam: THREE.CubeCamera; captured: number;
  u: { uProbe: { value: THREE.Texture }; uProbePos: { value: THREE.Vector3 }; uBoxMin: { value: THREE.Vector3 }; uBoxMax: { value: THREE.Vector3 } };
}

export class House {
  /** Loaded and in the scene. */
  ready = false;
  /** Loaded and the camera close enough that the furniture is drawn. */
  near = false;
  /** The television's board in the villa's frame (home/Tv.ts lays its screen on it); and whether the set is on. */
  tv: THREE.Box3 | null = null;
  tvOn = false;
  /** What a lamp or a screen multiplies its colour by to glow at this exposure (1 by day). */
  glow = 1;
  get isNight(): boolean { return this.night; }
  private loading = false;
  /** The background downloads are held back for the house's files (the release), while he stands waiting for them. */
  private holding: (() => void) | null = null;
  private readonly group = new THREE.Group();
  private readonly furn: THREE.Object3D[] = [];
  private readonly mats: { m: THREE.MeshBasicMaterial; zone: string; kind: 'shell' | 'furn'; glow: number[] | null; day: THREE.Color; room: RoomMeta; id: string }[] = [];
  private readonly rooms = new Map<string, Room>();
  private readonly panes: THREE.MeshBasicMaterial[] = [];
  /** The rooms' walls, floors and ceilings (not drawn from far off). */
  private readonly shells: THREE.Object3D[] = [];
  private inside = true;
  /** What each chapter left on the study's shelf (`study__sv1`…): shown as the chapters are cleared. */
  private readonly keeps = new Map<number, THREE.Object3D>();
  private shown = 0;
  private k = 1;
  private readonly glossOn = { value: 0 };
  private lm: LmMeta | null = null;
  private readonly tex = new Map<string, THREE.Texture>();
  private night = false;
  private wantNight = false;
  private swapping = false;
  private t = 0;
  private stamp = 1;
  /** Night, nobody home: the lamps are off. `litT`: seconds since they began coming on (-1: steady). */
  private dark = false;
  private litT = -1;
  private lateQ = 0;
  /** The game's clock, for the morning's warmth and the small hours (home/index.ts sets it). */
  hour = 12;
  private readonly base = `${import.meta.env.BASE_URL}models/home/`;
  private readonly centre = new THREE.Vector3();
  /** What `load` and `furnish` put in the scene: the shell's file, then the furniture's. */
  private readonly scenes: THREE.Object3D[] = [];
  /** How much of each file is down, 0..1 (home/index.ts says so while he waits). */
  progress = 0;
  furnProgress = 0;
  /** The furniture is all in (its four files): what sits on it (the cat on the sofa, the trophies, the seats) waits for it. */
  furnished = false;
  /** The zones whose furniture is in so far, and how much of each file on its way is down (0..1). */
  private readonly zonesIn = new Set<Zone>();
  private readonly got: Partial<Record<Part, number>> = {};
  /** The camera in the villa's frame (`update`): which zone's furniture comes first. */
  private readonly camLocal = new THREE.Vector3();
  /** For probes: the zones furnished so far, in the order they came. */
  get partsDone(): Zone[] { return [...this.zonesIn]; }
  private furnishing = false;
  /** Each file's bytes, on their way or here: asked for ahead (`prefetch`) or when he comes near. Let go once parsed. */
  private readonly bytes: Partial<Record<Part, Promise<ArrayBuffer>>> = {};
  /** After a failed load: not again before this (performance.now()). */
  private retryAt = 0;
  private furnRetryAt = 0;
  /** Bumped by `unload`: a furnishing that was on its way when the house went is thrown away. */
  private gen = 0;
  /**
   * 房子的文件还没到的时候站在那儿的替身（2026-12-02，「现在看不到我家了，只有一条黑线」）：三个盒子——车库、砖的一层、
   * 白的二层。外壳那个文件（`house.shell*.glb`）小，一般几秒就到；没到之前就是它。
   */
  private readonly standIn: THREE.Mesh;

  constructor(private readonly engine: Engine, private readonly root: THREE.Group, private readonly env: EnvUniforms) {
    this.group.name = 'house';
    root.add(this.group);
    const part = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, colour: number): THREE.BufferGeometry => {
      const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2).toNonIndexed();
      const c = new THREE.Color(colour), n = g.getAttribute('position').count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
      return g;
    };
    const L = HOUSE.levels;
    const geo = mergeGeometries([
      part(-26.12, -11.88, 0, L.upper + 1.0, -16.12, -3.88, 0x8f8b83),     // the garage and its parapet, in block
      part(-12.12, 0.12, 0, L.upper, -13.12, -3.88, 0x5c4136),             // the ground storey, in brick
      part(-12.1, 0.1, L.upper, L.roof + 0.35, -13.1, -3.9, 0xd9d3c7),     // the upper storey, in plaster
    ])!;
    this.standIn = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }));
    this.standIn.name = 'house-stand-in';
    this.standIn.castShadow = true; this.standIn.receiveShadow = true;
    root.add(this.standIn);
  }

  /**
   * Start fetching the file now, quietly: he is likely to come home (home/index.ts: he has saved here before, or is
   * driving this way). The bytes wait in memory until `load` wants them.
   */
  prefetch(): void {
    if (this.ready || this.loading) return;
    // (the furniture's files quietly too, one after another, until he is at the door: then `furnish` takes them in its own order)
    void this.meta().catch(() => { /* `load` asks again */ });
    void (async () => {
      await this.download('shell', true);
      for (const z of ZONES) { if (this.furnished || this.furnishing || this.holding) break; if (!this.zonesIn.has(z)) await this.download(`furn.${z}`, true); }
    })().catch(() => { /* `load` asks again */ });
  }

  /** The lightmaps' table (a small file every load waits for first: `prefetch` asks for it ahead too). */
  private lmP: Promise<LmMeta> | null = null;
  private meta(): Promise<LmMeta> {
    const p = this.lmP ??= retry('home lightmaps', async () => (await fetch(`${this.base}house.lm.json`)).json() as Promise<LmMeta>, 3, 3000, undefined, true);
    p.catch(() => { if (this.lmP === p) this.lmP = null; });
    return p;
  }

  private download(part: Part, quiet = false): Promise<ArrayBuffer> {
    const have = this.bytes[part];
    if (have) { if (!quiet) this.promote(part); return have; }
    const url = `${this.base}house.${part}${PHONE ? '.m' : ''}.glb`;
    // (`urgent`: these are what core/Net.ts holds the background downloads back for)
    const p = retry(`home ${part}`, () => this.fetchBytes(url, quiet, part), 4, 2000, undefined, true);
    this.bytes[part] = p;
    p.catch(() => { if (this.bytes[part] === p) delete this.bytes[part]; });
    return p;
  }

  /** The downloads on their way: `quiet` ones (asked for ahead, low priority) can be `promote`d when he is at the door. */
  private readonly flights: Partial<Record<Part, { quiet: boolean; promote: boolean; ac: AbortController }>> = {};
  /**
   * He is here and waiting for a file that was asked for ahead at low priority: drop that request and ask again, at the
   * normal priority, for the part not here yet (a `Range` request: what has come is kept).
   */
  private promote(part: Part): void {
    const f = this.flights[part];
    if (f && f.quiet && !f.promote) { f.promote = true; f.ac.abort(); }
  }

  /**
   * A file, counted as it comes; a download that stops coming for STALL seconds is dropped and asked for again.
   * `quiet`: at low priority (a hint Chromium takes - the city's tiles come first; elsewhere it is ignored).
   */
  private async fetchBytes(url: string, quiet: boolean, part: Part): Promise<ArrayBuffer> {
    const say = (u: number) => {
      if (part === 'shell') { this.progress = u; return; }
      this.got[part] = u;
      this.furnProgress = ZONES.reduce((n, z) => n + (this.zonesIn.has(z) ? 1 : this.got[`furn.${z}`] ?? 0) * SIZE[`furn.${z}`], 0) / FURN_TOTAL;
    };
    const flight = this.flights[part] = { quiet, promote: false, ac: new AbortController() };
    const chunks: Uint8Array[] = [];
    let n = 0, last = performance.now(), ranged = true;
    const watch = setInterval(() => { if (performance.now() - last > STALL * 1000) flight.ac.abort(); }, 2000);
    try {
      for (;;) {
        // (the rest of it, after a promotion: `ranged` goes false if the server or the browser will not do a range)
        const from = ranged ? n : 0;
        if (!from) { chunks.length = 0; n = 0; }
        try {
          const res = await fetch(url, { signal: flight.ac.signal, ...(flight.quiet ? { priority: 'low' } : {}), ...(from ? { headers: { Range: `bytes=${from}-` } } : {}) } as RequestInit);
          if (!res.ok) throw new Error(`house.${part} ${res.status}`);
          // asked for the rest and sent the whole file: start over with what comes
          if (from && res.status !== 206) { chunks.length = 0; n = 0; }
          const total = n + (Number(res.headers.get('content-length')) || SIZE[part] - n);
          if (!res.body) { const all = new Uint8Array(await res.arrayBuffer()); chunks.push(all); n += all.length; }
          else {
            const reader = res.body.getReader();
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              chunks.push(value); n += value.length; last = performance.now();
              say(Math.min(0.99, n / total));
            }
          }
          break;
        } catch (e) {
          if (flight.promote) {
            // dropped by `promote`: again, loud, from where it stopped
            flight.promote = false; flight.quiet = false; flight.ac = new AbortController(); last = performance.now();
            continue;
          }
          // a range request that failed (a cross-origin preflight refused, say): once more, the whole file
          if (from && !flight.ac.signal.aborted) { ranged = false; continue; }
          throw e;
        }
      }
      const out = new Uint8Array(n);
      let o = 0;
      for (const c of chunks) { out.set(c, o); o += c.length; }
      say(1);
      return out.buffer;
    } finally { clearInterval(watch); if (this.flights[part] === flight) delete this.flights[part]; }
  }

  /** The house's box in the villa's frame, a little grown: is this point (villa-local) indoors? Returns the room, or null. */
  roomAt(x: number, y: number, z: number): string | null {
    for (const [id, r] of Object.entries(HOUSE.rooms)) {
      if (x > r.min[0] - 0.1 && x < r.max[0] + 0.1 && z > r.min[2] - 0.1 && z < r.max[2] + 0.1 && y > r.min[1] - 0.5 && y < r.max[1]) return id;
    }
    return null;
  }

  update(dt: number, camWorld: THREE.Vector3): void {
    this.root.getWorldPosition(this.centre);
    const d = Math.hypot(camWorld.x - (this.centre.x - 12), camWorld.z - (this.centre.z - 9));
    this.camLocal.set(camWorld.x - this.centre.x, camWorld.y, camWorld.z - this.centre.z);
    if (PHONE && this.ready && d > UNLOAD && !this.swapping) this.unload();
    this.standIn.visible = !this.ready && d < STAND_IN;
    // He is at the house and it is not all here: its files first (core/Net.ts: the voice packs, landmarks and people's
    // models not yet begun wait; a file asked for ahead at low priority is asked for again at the normal one).
    const waiting = d < WAIT_NEAR && (!this.ready || !this.furnished);
    if (waiting && !this.holding) { this.holding = net.hold(60); this.promote('shell'); }
    else if (!waiting && this.holding) { this.holding(); this.holding = null; }
    if (!this.ready) {
      if (!this.loading && d < LOAD && performance.now() >= this.retryAt) {
        this.loading = true;
        void this.load().catch((e) => {
          console.warn('[home] house', e);
          // (not again at once: a file that will not parse would be fetched and parsed every frame)
          this.loading = false; this.retryAt = performance.now() + 8000;
          // into the session's funnel (index.html's `__stat`): the first error a session had is what the dashboard shows
          const st = (globalThis as { __stat?: { e?: string; err?: number } }).__stat;
          if (st) { st.err = (st.err ?? 0) + 1; st.e ??= `home: ${String((e as Error)?.message ?? e)}`.slice(0, 150); }
        });
      }
      return;
    }
    // the furniture's file, once the shell is up (not while the lightmaps are being swapped: it takes the set in use)
    if (!this.furnished && !this.furnishing && !this.swapping && performance.now() >= this.furnRetryAt) {
      this.furnishing = true;
      const gen = this.gen;
      void this.furnish(gen).catch((e) => {
        console.warn('[home] furniture', e);
        if (gen === this.gen) { this.furnishing = false; this.furnRetryAt = performance.now() + 8000; }
        const st = (globalThis as { __stat?: { e?: string; err?: number } }).__stat;
        if (st) { st.err = (st.err ?? 0) + 1; st.e ??= `home furn: ${String((e as Error)?.message ?? e)}`.slice(0, 150); }
      });
    }
    const near = this.near = d < FURN;
    // from far off: no rooms behind the windows, and the windows solid (dark by day, lamplit at night)
    const inside = d < INTERIOR;
    if (inside !== this.inside) { this.inside = inside; for (const o of this.shells) o.visible = inside; this.panesFor(); }
    if (!inside && this.night) this.panesFor();
    for (const o of this.furn) o.visible = near;
    for (const [n, o] of this.keeps) o.visible = near && n <= this.shown;
    this.t += dt;
    // day or night: by the sky, with some slack so dusk does not flap
    const n = this.env.uNight.value;
    this.wantNight = this.wantNight ? n > 0.35 : n > 0.6;
    if (this.wantNight !== this.night && !this.swapping && !this.furnishing) void this.swap(this.wantNight);
    if (this.litT >= 0) {
      // the lamps coming on room by room: every frame until the last is lit, then the rooms' reflections are taken again
      this.litT += dt; this.level();
      if (this.litT > 3.4) { this.litT = -1; this.stamp++; }
    } else if (this.t > 0.5) { this.t = 0; this.level(); }
    // one room's reflections a frame, the nearest first, until all are of this lighting
    if (near) this.captureOne(camWorld);
  }

  private async texture(name: string): Promise<THREE.Texture> {
    const have = this.tex.get(name);
    if (have) return have;
    const url = this.base + (PHONE ? this.lm!.maps[name].replace(/\.webp$/, '.m.webp') : this.lm!.maps[name]);
    // 手机上用 ImageBitmap：上传显卡后 Assets.compact 会把它关掉；<img> 解码出来的那份在 iPhone 上一直留在网页进程里
    const t = PHONE && typeof createImageBitmap === 'function'
      ? new THREE.Texture(await retry(`home ${name}`, () => new THREE.ImageBitmapLoader().setOptions({ imageOrientation: 'none', premultiplyAlpha: 'none' }).loadAsync(url), 3, 3000, undefined, true))
      : await retry(`home ${name}`, () => new THREE.TextureLoader().loadAsync(url), 3, 3000, undefined, true);
    t.needsUpdate = true;
    t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.channel = 1;
    t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
    this.tex.set(name, t);
    return t;
  }

  private mapName(zone: string, kind: string, night: boolean): string { return `lm_${zone}_${kind}${night ? '_night' : ''}`; }

  private async load(): Promise<void> {
    this.lm = await this.meta();
    const night = this.env.uNight.value > 0.6;
    // (the first of the furniture's files sets off now, beside the shell's lightmaps: `furnish` finds it on its way or here)
    void this.download(`furn.${this.zoneOrder()[0]}`).catch(() => { /* `furnish` asks again */ });
    const [gltf] = await Promise.all([
      this.download('shell').then((buf) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buf, this.base)),
      ...Object.keys(HOUSE.zones).map((z) => this.texture(this.mapName(z, 'shell', night))),
    ]);
    delete this.bytes.shell;
    this.night = this.wantNight = night;
    const origin = this.root.getWorldPosition(new THREE.Vector3());
    for (const [id, meta] of Object.entries(HOUSE.rooms)) {
      const probe = new THREE.WebGLCubeRenderTarget(PHONE ? 64 : 128, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
      const cam = new THREE.CubeCamera(0.05, 60, probe);
      const c = new THREE.Vector3((meta.min[0] + meta.max[0]) / 2, meta.min[1] + Math.min(1.3, (meta.max[1] - meta.min[1]) / 2), (meta.min[2] + meta.max[2]) / 2);
      cam.position.copy(c).add(origin);
      this.rooms.set(id, {
        meta, probe, cam, captured: 0,
        u: { uProbe: { value: probe.texture }, uProbePos: { value: cam.position.clone() },
          uBoxMin: { value: new THREE.Vector3(meta.min[0], meta.min[1], meta.min[2]).add(origin) }, uBoxMax: { value: new THREE.Vector3(meta.max[0], meta.max[1], meta.max[2]).add(origin) } },
      });
    }
    this.take(gltf.scene, origin);
    this.level();
    this.ready = true;
  }

  /** Whose furniture first: the zone the camera is in, then the ones next to it; from outside, the yard's, then the nearer of the garage and the house. */
  private zoneOrder(): Zone[] {
    const c = this.camLocal, room = this.roomAt(c.x, c.y, c.z), z = room ? HOUSE.rooms[room as keyof typeof HOUSE.rooms].zone : null;
    if (z === 'u') return ['u', 'g', 'gar', 'ext'];
    if (z === 'g') return ['g', 'ext', 'gar', 'u'];
    if (z === 'gar') return ['gar', 'g', 'ext', 'u'];
    // (the garage is the west end: its east wall at x -12)
    return c.x < -12 ? ['ext', 'gar', 'g', 'u'] : ['ext', 'g', 'gar', 'u'];
  }

  /**
   * The furniture (four files, a zone each: every room's furniture, the keepsakes on the study's shelf, the yard's table
   * and chairs), into the rooms the shell made, one zone at a time, nearest first. Lit by the lightmap set in use:
   * `update` does not swap sets meanwhile. A zone that fails leaves the ones before it in; `update` asks again.
   */
  private async furnish(gen: number): Promise<void> {
    const night = this.night;
    while (this.zonesIn.size < ZONES.length) {
      const zone = this.zoneOrder().find((z) => !this.zonesIn.has(z))!, part: Part = `furn.${zone}`;
      const [gltf] = await Promise.all([
        this.download(part).then((buf) => {
          // the next zone's file sets off while this one is parsed and put in
          const next = this.zoneOrder().find((z) => z !== zone && !this.zonesIn.has(z));
          if (next) void this.download(`furn.${next}`).catch(() => { /* asked for again in its turn */ });
          return new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buf, this.base);
        }),
        ...(HOUSE.zones[zone as keyof typeof HOUSE.zones]?.furn ? [this.texture(this.mapName(zone, 'furn', night))] : []),
      ]);
      delete this.bytes[part];
      // the house went (a phone that drove off) while it was on its way: nowhere to put it
      if (gen !== this.gen || !this.ready) { gltf.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); return; }
      this.take(gltf.scene, this.root.getWorldPosition(new THREE.Vector3()));
      this.zonesIn.add(zone);
      // the rooms' reflections were taken empty: again, with the furniture in them
      this.stamp++;
      this.level();
    }
    this.furnishing = false;
    this.furnished = true;
  }

  /** One of the two files into the house: each mesh gets the material its place calls for (`where`), then the scene goes in. */
  private take(scene: THREE.Object3D, origin: THREE.Vector3): void {
    const night = this.night;
    const ext: THREE.Object3D[] = [];
    const where = (o: THREE.Object3D): [string, string] => {
      for (let p: THREE.Object3D | null = o; p; p = p.parent) {
        if (/^ext/.test(p.name)) return ['', 'ext'];
        const m = /^([a-z]+)__(shell|furn|sv\d+)/.exec(p.name);
        if (m) return [m[1], m[2]];
        if (/^glass/.test(p.name)) return ['', 'glass'];
      }
      return ['', 'ext'];
    };
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.material as THREE.MeshStandardMaterial;
      const [room, kind0] = where(mesh);
      const sv = /^sv(\d+)/.exec(kind0), kind = sv ? 'furn' : kind0;
      if (kind === 'ext') {
        src.metalness = 0; src.roughness = 0.9;
        src.side = THREE.FrontSide;   // the file says double-sided (Blender's default): both faces in the shadow map drew dark slits along the roof's edge
        if (/^deck/.test(src.name)) lift(src);
        src.userData.wet = 'surface';
        // the yard's chairs and planters (`ext__furn`, twenty-odd meshes) cast nothing: three cascades of them were sixty draw calls
        let furn: THREE.Object3D | null = null;
        for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (/^ext__furn/.test(p.name)) furn = p;
        mesh.castShadow = !furn; mesh.receiveShadow = true;
        // (and like the rooms' furniture they are not drawn from far off)
        if (furn && !this.furn.includes(furn)) this.furn.push(furn);
        ext.push(mesh);
        return;
      }
      mesh.castShadow = false; mesh.receiveShadow = false;
      if (kind === 'glass') {
        const g = new THREE.MeshBasicMaterial({ name: 'glass', color: 0xa9c0c8, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide });
        this.panes.push(g);
        mesh.material = g;
        mesh.renderOrder = 2;
        this.panesFor();
        return;
      }
      const r = this.rooms.get(room)!;
      // the glass of a picture frame or a clock face: a pane with a sheen, not the dark slab its colour alone would be
      if (/_glass$|_Glass$|_alpha$/.test(src.name) && src.transparent && !/lamp/.test(src.name)) {
        const g = new THREE.MeshBasicMaterial({ name: 'glass', color: 0xffffff, transparent: true, opacity: 0.06, depthWrite: false });
        this.gloss(g, r, [1, 0.6, 0.08]);
        mesh.material = g; mesh.renderOrder = 1;
        src.dispose();
        return;
      }
      // the walls are single faces looking into the room (the file says double-sided: Blender's default)
      const m = new THREE.MeshBasicMaterial({ name: src.name, map: src.map, color: src.color.clone(), vertexColors: src.vertexColors, side: kind === 'shell' && !/curtain/.test(src.name) ? THREE.FrontSide : src.side, alphaTest: src.alphaTest });
      if (src.transparent && !m.alphaTest) m.alphaTest = 0.5;
      if (kind === 'shell' && r.meta.zone !== 'u' && (FLOORS.test(m.name) || (r.meta.zone === 'gar' && m.name === 'flat'))) lift(m);
      const glow = GLOW.find(([re]) => re.test(m.name))?.[1] ?? null;
      m.lightMap = glow && night ? null : this.tex.get(this.mapName(r.meta.zone, kind, night)) ?? null;
      const g = GLOSS.find(([re]) => re.test(m.name));
      this.gloss(m, r, g ? [g[1], g[2], g[3]] : [0.25, 4, 0.04]);
      this.mats.push({ m, zone: r.meta.zone, kind: kind as 'shell' | 'furn', glow, day: m.color.clone(), room: r.meta, id: room });
      mesh.material = m;
      if (kind === 'shell') { this.shells.push(mesh); mesh.visible = this.inside; }
      src.dispose();
      if (sv) { let top: THREE.Object3D = mesh; while (top.parent && !/__sv\d/.test(top.name)) top = top.parent; top.visible = Number(sv[1]) <= this.shown; this.keeps.set(Number(sv[1]), top); }
      else if (kind === 'furn') { let top: THREE.Object3D = mesh; while (top.parent && !/__furn/.test(top.name)) top = top.parent; if (!this.furn.includes(top)) this.furn.push(top); }
    });
    this.group.add(scene);
    // the outside takes the city's night, wet and shadow patch like any building; the meshes stay where the file put them
    const render = this.engine.get<RenderSystem>('render');
    for (const o of ext) render?.prepare?.(o);
    // where the television hangs: the board the file calls `tv`, measured before a phone lets the vertices go
    scene.updateMatrixWorld(true);
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && (mesh.material as THREE.Material).name === 'tv') this.tv = new THREE.Box3().setFromObject(mesh).translate(origin.clone().negate());
    });
    if (PHONE) freeAfterUpload(scene);
    this.scenes.push(scene);
  }

  /** Everything `load` made goes (a phone that has left): the file comes back from the browser's cache on the way home. */
  private unload(): void {
    if (!this.scenes.length) return;
    this.gen++;
    for (const scene of this.scenes) { this.group.remove(scene); scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        const map = (m as THREE.MeshBasicMaterial).map;
        if (map) { map.dispose(); (map.image as ImageBitmap | null)?.close?.(); }
        m.dispose();
      }
    }); }
    this.scenes.length = 0;
    for (const t of this.tex.values()) t.dispose();
    this.tex.clear();
    for (const r of this.rooms.values()) r.probe.dispose();
    this.rooms.clear();
    this.furn.length = 0; this.mats.length = 0; this.panes.length = 0; this.shells.length = 0;
    this.keeps.clear();
    this.glossOn.value = 0;
    this.ready = false; this.loading = false; this.near = false;
    this.furnished = false; this.furnishing = false;
    this.zonesIn.clear();
    for (const k of Object.keys(this.got)) delete this.got[k as Part];
    this.progress = 0; this.furnProgress = 0;
  }

  /** The window glass for where the camera is: a faint film close to, solid from far off (lamplit at night if anyone is in). */
  private panesFor(): void {
    for (const g of this.panes) {
      if (this.inside) { g.color.setHex(this.night ? 0x070a0e : 0xa9c0c8); g.opacity = this.night ? 0.28 : 0.12; continue; }
      g.opacity = 0.92;
      if (this.night && !this.dark) g.color.setRGB(1.0, 0.72, 0.4).multiplyScalar(0.55 * this.glow * (1 - 0.6 * lateNight(this.hour)));
      else g.color.setHex(this.night ? 0x0e1216 : 0x3a454c);
    }
  }

  /** Night: he has gone out, the lamps go off (the next `arrive` brings them on room by room). */
  leave(): void { if (!this.dark) { this.dark = true; this.litT = -1; this.stamp++; if (this.ready) this.level(); } }
  /** He is back through the gate. */
  arrive(): void { if (this.dark && this.ready) { this.dark = false; this.litT = this.night ? 0 : -1; this.level(); } }   // (not before the house is in: after a fast travel it arrives a second later, dark, and then lights up)
  /** The lamps outside (home/Yard.ts): on with the first of the house's, off with them. 0..1. */
  get outside(): number { return this.dark ? 0 : this.litT < 0 ? 1 : ramp(this.litT, 0, 0.3); }
  /** How lit a room is by its lamps now, 0..1 (1 by day): for what stands in it and is not in the bake. */
  lamps(room: string): number {
    if (!this.night) return 1;
    const on = this.dark ? DARK : this.litT < 0 ? 1 : DARK + (1 - DARK) * ramp(this.litT, LIGHTS_ON[room] ?? 1, (LIGHTS_ON[room] ?? 1) + 0.3);
    return on * (1 + lateNight(this.hour) * ((LATE[room] ?? LATE_REST) - 1));
  }

  /** How many chapters' keepsakes stand on the study's shelf. */
  setKeeps(n: number): void { this.shown = n; }

  /**
   * What a thing that is not in the bake (home/Progress.ts: the 兔儿爷, the photographs, the cups) multiplies its colour
   * by to sit in `room`'s light: the room's mean baked light at the strength the lightmaps are drawn with now.
   */
  shade(room: string): number {
    const r = HOUSE.rooms[room];
    const lum = (this.night ? r?.lumNight : r?.lum) ?? 0.1;
    return THREE.MathUtils.clamp(lum * this.k * this.lamps(room) * THREE.MathUtils.clamp(TARGET / Math.max(lum, 1e-4), 1, EVEN) / Math.PI, 0.02, 1.6);
  }

  /** The room's reflections on a material: Fresnel, the probe asked for where the reflected ray leaves the room's box. */
  private gloss(m: THREE.MeshBasicMaterial, r: Room, g: number[]): void {
    if (!g[0]) return;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, r.u, { uGloss: { value: new THREE.Vector3(g[0], PHONE ? Math.max(0, g[1] - 1) : g[1], g[2]) }, uGlossOn: this.glossOn });
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRoomPos;\nvarying vec3 vRoomNrm;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvRoomPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRoomNrm = mat3(modelMatrix) * normal;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vRoomPos; varying vec3 vRoomNrm;
uniform samplerCube uProbe; uniform vec3 uProbePos, uBoxMin, uBoxMax, uGloss; uniform float uGlossOn;`)
        .replace('#include <envmap_fragment>', `{
  vec3 V = normalize(cameraPosition - vRoomPos), N = normalize(vRoomNrm);
  if (!gl_FrontFacing) N = -N;
  vec3 R = reflect(-V, N);
  vec3 a = (uBoxMax - vRoomPos) / R, b = (uBoxMin - vRoomPos) / R, far = max(a, b);
  vec3 hit = vRoomPos + R * max(min(min(far.x, far.y), far.z), 0.0);
  float fres = uGloss.z + (1.0 - uGloss.z) * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0);
  outgoingLight += min(textureCube(uProbe, hit - uProbePos, uGloss.y).rgb, vec3(6.0)) * fres * uGloss.x * uGlossOn;
}`);
    };
    m.customProgramCacheKey = () => 'room-gloss';
  }

  /** The lightmaps' strength for the light outside now, and the lamps' glow. */
  private level(): void {
    if (!this.lm) return;
    let sun = 0;
    this.engine.scene.traverse((o) => { const l = o as THREE.DirectionalLight; if (l.isDirectionalLight && l.intensity > sun) sun = l.intensity; });
    const ex = 0.5 / Math.max(0.2, (this.engine.get('render') as unknown as { exposure?: number } | null)?.exposure ?? 1);
    const k = Math.PI * this.lm.scale * (this.night ? ex * INDOOR_NIGHT : Math.max(0.25, (sun || 3) / HOUSE.sun) * INDOOR);
    // window glass: a pale film by day, dark at night (a pale one over a black sky reads as frosted)
    this.panesFor();
    this.k = k; this.glow = this.night ? ex : 1;
    // the day's light is warmer early and late; in the small hours most of the lamps are off
    const warm = this.night ? 0 : lowSun(this.hour), late = this.night ? lateNight(this.hour) : 0;
    // the rooms' reflections are of the lamps as they were: taken again as the small hours come on and go
    const lq = Math.round(late * 3);
    if (lq !== this.lateQ) { this.lateQ = lq; this.stamp++; }
    const tr = 1 + 0.10 * warm, tg = 1 - 0.03 * warm, tb = 1 - 0.20 * warm;
    for (const e of this.mats) {
      // a room with one north window is a tenth as bright as the one with the glass doors: the eye evens them out, so do we (up to EVEN)
      const lum = this.night ? e.room.lumNight : e.room.lum;
      // this room's lamps: off while nobody is home, coming on in turn when he arrives, a few left on late
      let on = 1;
      if (this.night) {
        on = this.dark ? DARK : this.litT < 0 ? 1 : DARK + (1 - DARK) * ramp(this.litT, LIGHTS_ON[e.id] ?? 1, (LIGHTS_ON[e.id] ?? 1) + 0.3);
        on *= 1 + late * ((LATE[e.id] ?? LATE_REST) - 1);
      }
      e.m.lightMapIntensity = k * on * (lum ? THREE.MathUtils.clamp(TARGET / lum, 1, EVEN) : 1);
      if (!e.glow) e.m.color.setRGB(e.day.r * tr, e.day.g * tg, e.day.b * tb);
      if (e.glow && this.night && e.m.name !== 'tv') { e.m.color.setRGB(e.glow[0] * ex * on, e.glow[1] * ex * on, e.glow[2] * ex * on); continue; }
      // (the television's board does not glow: the picture is home/Tv.ts's, laid over it)
      if (e.glow) e.m.color.copy(e.day);
    }
  }

  private async swap(night: boolean): Promise<void> {
    this.swapping = true;
    try {
      const names: string[] = [];
      for (const [z, v] of Object.entries(HOUSE.zones)) { names.push(this.mapName(z, 'shell', night)); if (v.furn) names.push(this.mapName(z, 'furn', night)); }
      await Promise.all(names.map((n) => this.texture(n)));
      // a bulb or a screen at night is drawn at its own colour, with no lightmap over it
      for (const e of this.mats) {
        const had = !!e.m.lightMap;
        e.m.lightMap = e.glow && night ? null : this.tex.get(this.mapName(e.zone, e.kind, night)) ?? null;
        if (had !== !!e.m.lightMap) e.m.needsUpdate = true;
      }
      // the other set goes: two sets of five atlases is too much to keep on a phone
      for (const [name, t] of this.tex) if (/_night$/.test(name) !== night) { t.dispose(); this.tex.delete(name); }
      this.night = night;
      this.stamp++;
      this.level();
    } finally { this.swapping = false; }
  }

  private captureOne(cam: THREE.Vector3): void {
    let best: Room | null = null, bd = Infinity;
    for (const r of this.rooms.values()) {
      if (r.captured === this.stamp) continue;
      const d = r.cam.position.distanceToSquared(cam);
      if (d < bd) { bd = d; best = r; }
    }
    if (!best) { this.glossOn.value = 1; return; }
    const r = this.engine.renderer, tm = r.toneMapping, rt = r.getRenderTarget();
    const on = this.glossOn.value;
    this.glossOn.value = 0; r.toneMapping = THREE.NoToneMapping;
    best.cam.update(r, this.engine.scene);
    r.toneMapping = tm; r.setRenderTarget(rt); this.glossOn.value = on;
    best.captured = this.stamp;
  }
}
