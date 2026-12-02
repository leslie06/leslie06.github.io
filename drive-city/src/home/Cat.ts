import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { retry } from '../core/Retry';
import { HOUSE, type House } from './House';
import HOUSE_DATA from './house.json';
import type { ColliderSpec } from '../game/Contracts';

/**
 * 家里的猫「元宝」（2026-12-01，docs/home-design.md 第 3 步「人气」）：一只胖橘。模型是 scripts/blender/home/cat.py 做的
 * （每个姿势一个网格：sit 坐、loaf 揣手趴、curl 蜷着睡、stand 站、walk0..5 走路的六帧，颜色和明暗在顶点色里）。
 *   - 按钟点过日子：夜里在主卧床尾睡，早上到厨房等饭，白天在落地窗边晒太阳或沙发上睡，晚上醒着到处换地方；
 *   - 自己走路：每层楼一张 12 厘米的格子图（house.json 的碰撞体，和人撞的是同一批），A* 找路，上下楼走楼梯；
 *   - 你回家（进院子）它到门口坐着等，走近了叫一声；开冰箱它跑来厨房；
 *   - 能摸（F）：呼噜，醒着的话跟你走半分钟。
 * 都在别墅的本地坐标里（x 东、y 上、z 南，等于 Blender 的 X、Z、-Y）。不在烘焙里：颜色乘 House.shade(房间)。
 */
export type CatPose = 'sit' | 'loaf' | 'curl' | 'stand' | 'walk';
interface Spot {
  /** Where it rests. */
  p: [number, number, number]; yaw: number; pose: CatPose;
  /** For a place off the floor (the sofa, the bed): the floor point it jumps from. */
  from?: [number, number, number];
  level: 0 | 1;
}
const F0 = HOUSE.levels.ground, F1 = HOUSE.levels.upper;
/** Yaw: the nose's heading, 0 = east (+x), π/2 = north (-z). */
const N = Math.PI / 2, S = -Math.PI / 2, E = 0, W = Math.PI;
export const CAT_SPOTS: Record<string, Spot> = {
  sofa: { p: [-6.1, F0 + 0.44, -5.62], yaw: N + 0.5, pose: 'curl', from: [-6.1, F0, -6.35], level: 0 },
  sun: { p: [-6.3, F0, -4.75], yaw: E + 0.4, pose: 'loaf', level: 0 },
  rug: { p: [-7.5, F0 + 0.012, -6.95], yaw: N + 0.25, pose: 'sit', level: 0 },
  door: { p: [-10.75, F0, -5.05], yaw: S, pose: 'sit', level: 0 },
  kitchen: { p: [-2.2, F0, -9.75], yaw: W - 0.5, pose: 'sit', level: 0 },
  bed: { p: [-5.35, F1 + 0.6, -6.9], yaw: W + 0.4, pose: 'curl', from: [-5.35, F1, -5.95], level: 1 },
  mrug: { p: [-6.2, F1 + 0.012, -5.5], yaw: E - 0.3, pose: 'loaf', level: 1 },
  landing: { p: [-10.9, F1, -8.95], yaw: N, pose: 'sit', level: 1 },
};
/** Where it would be at this hour (the first is where it starts the day's part). */
export function catWants(hour: number): string[] {
  if (hour >= 23 || hour < 6.5) return ['bed'];
  if (hour < 8.5) return ['kitchen', 'door', 'landing'];
  if (hour < 17) return ['sun', 'sofa', 'mrug', 'sofa'];
  return ['rug', 'sofa', 'kitchen', 'landing', 'door', 'sun'];
}

// ---------------------------------------------------------------------------------------- the floor it can walk on
const CELL = 0.12, X0 = -12, Z0 = -13, NX = 100, NZ = 75, GIRTH = 0.13;
/** The stair in the hall: both flights and the landing, the same footprint on both floors (the well above). */
const STAIR = { x0: -12, x1: -9.5, z0: -13, z1: -9.5 };
/** The way up, bottom to top (the lower flight on the east going north, the landing, the upper flight back south). */
const MID = F0 + 1.5;
export const CAT_STAIR: [number, number, number][] = [
  [-10.1, F0, -9.25], [-10.1, F0, -9.5], [-10.1, MID, -11.66], [-10.1, MID, -12.3], [-11.33, MID, -12.3], [-11.33, MID, -11.66], [-11.33, F1, -9.5], [-11.33, F1, -9.2],
];

/** 1 where a cat cannot stand on this floor: a wall, a piece of furniture, the stair. */
export function catGrid(floorY: number, cols: ColliderSpec[] = HOUSE_DATA.colliders as ColliderSpec[]): Uint8Array {
  const g = new Uint8Array(NX * NZ);
  const block = (x0: number, x1: number, z0: number, z1: number) => {
    const i0 = Math.max(0, Math.floor((x0 - X0) / CELL)), i1 = Math.min(NX - 1, Math.floor((x1 - X0) / CELL));
    const j0 = Math.max(0, Math.floor((z0 - Z0) / CELL)), j1 = Math.min(NZ - 1, Math.floor((z1 - Z0) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) g[j * NX + i] = 1;
  };
  for (const c of cols) {
    if (c.walkOnly || c.carOnly) continue;
    if (c.kind === 'box') {
      if (c.center[1] + c.half[1] < floorY + 0.08 || c.center[1] - c.half[1] > floorY + 0.3) continue;
      const cs = Math.abs(Math.cos(c.yaw ?? 0)), sn = Math.abs(Math.sin(c.yaw ?? 0));
      const hx = c.half[0] * cs + c.half[2] * sn + GIRTH, hz = c.half[0] * sn + c.half[2] * cs + GIRTH;
      block(c.center[0] - hx, c.center[0] + hx, c.center[2] - hz, c.center[2] + hz);
    } else if (c.kind === 'cylinder') {
      if (c.center[1] + c.halfHeight < floorY + 0.08 || c.center[1] - c.halfHeight > floorY + 0.3) continue;
      block(c.center[0] - c.radius - GIRTH, c.center[0] + c.radius + GIRTH, c.center[2] - c.radius - GIRTH, c.center[2] + c.radius + GIRTH);
    }
  }
  block(STAIR.x0, STAIR.x1, STAIR.z0, STAIR.z1);
  // the edge of the house: the doors to the yard, the garage and the terrace stand open, and a cat stays in
  for (let i = 0; i < NX; i++) { g[i] = 1; g[(NZ - 1) * NX + i] = 1; }
  for (let j = 0; j < NZ; j++) { g[j * NX] = 1; g[j * NX + NX - 1] = 1; }
  return g;
}
const cellOf = (x: number, z: number): number => Math.min(NZ - 1, Math.max(0, Math.floor((z - Z0) / CELL))) * NX + Math.min(NX - 1, Math.max(0, Math.floor((x - X0) / CELL)));
const cx = (c: number): number => X0 + ((c % NX) + 0.5) * CELL, cz = (c: number): number => Z0 + (Math.floor(c / NX) + 0.5) * CELL;
/** The nearest free cell to (x, z), within a couple of metres. */
function freeNear(g: Uint8Array, x: number, z: number): number {
  const c = cellOf(x, z);
  if (!g[c]) return c;
  const ci = c % NX, cj = Math.floor(c / NX);
  for (let r = 1; r < 20; r++) {
    let best = -1, bd = Infinity;
    for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
      if (i < 0 || j < 0 || i >= NX || j >= NZ || (Math.abs(i - ci) !== r && Math.abs(j - cj) !== r) || g[j * NX + i]) continue;
      const d = (i - ci) ** 2 + (j - cj) ** 2;
      if (d < bd) { bd = d; best = j * NX + i; }
    }
    if (best >= 0) return best;
  }
  return c;
}
/** Is the straight line between two points clear? Every cell the line crosses is looked at (a walk along the grid lines). */
function clear(g: Uint8Array, ax: number, az: number, bx: number, bz: number): boolean {
  let i = Math.floor((ax - X0) / CELL), j = Math.floor((az - Z0) / CELL);
  const i1 = Math.floor((bx - X0) / CELL), j1 = Math.floor((bz - Z0) / CELL);
  const dx = bx - ax, dz = bz - az, si = dx > 0 ? 1 : -1, sj = dz > 0 ? 1 : -1;
  // how far along the line (0..1) to the next grid line in x, in z; and from one line to the next
  const di = dx ? CELL / Math.abs(dx) : Infinity, dj = dz ? CELL / Math.abs(dz) : Infinity;
  let ti = dx ? ((X0 + (i + (si > 0 ? 1 : 0)) * CELL) - ax) / dx : Infinity, tj = dz ? ((Z0 + (j + (sj > 0 ? 1 : 0)) * CELL) - az) / dz : Infinity;
  for (let n = 0; n < NX + NZ + 2; n++) {
    if (i < 0 || j < 0 || i >= NX || j >= NZ || g[j * NX + i]) return false;
    if (i === i1 && j === j1) return true;
    if (Math.abs(ti - tj) < 1e-7) {
      // through a corner: both cells beside it must be open too (as the search does not cut corners)
      if (g[j * NX + i + si] || g[(j + sj) * NX + i]) return false;
      i += si; j += sj; ti += di; tj += dj;
    } else if (ti < tj) { i += si; ti += di; } else { j += sj; tj += dj; }
  }
  return false;
}
/** A* over one floor's cells: the way from a to b as [x, z, x, z…], pulled straight where the line is clear; null if none. */
export function catPath(g: Uint8Array, ax: number, az: number, bx: number, bz: number): number[] | null {
  const start = freeNear(g, ax, az), goal = freeNear(g, bx, bz);
  const cost = new Float32Array(NX * NZ).fill(Infinity), came = new Int32Array(NX * NZ).fill(-1), shut = new Uint8Array(NX * NZ);
  const open: number[] = [start];
  cost[start] = 0;
  const h = (c: number) => Math.hypot((c % NX) - (goal % NX), Math.floor(c / NX) - Math.floor(goal / NX));
  while (open.length) {
    let bi = 0, bf = Infinity;
    for (let k = 0; k < open.length; k++) { const f = cost[open[k]] + h(open[k]); if (f < bf) { bf = f; bi = k; } }
    const c = open[bi];
    open[bi] = open[open.length - 1]; open.pop();
    if (c === goal) break;
    if (shut[c]) continue;
    shut[c] = 1;
    const i = c % NX, j = Math.floor(c / NX);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= NX || nj >= NZ) continue;
      const n = nj * NX + ni;
      if (g[n] || shut[n] || (di && dj && (g[j * NX + ni] || g[nj * NX + i]))) continue;   // no cutting a corner
      const nc = cost[c] + (di && dj ? 1.4142 : 1);
      if (nc < cost[n]) { cost[n] = nc; came[n] = c; open.push(n); }
    }
  }
  if (goal !== start && came[goal] < 0) return null;
  const cells: number[] = [];
  for (let c = goal; c >= 0; c = came[c]) { cells.push(c); if (c === start) break; }
  cells.reverse();
  // pull the string: from each kept point, skip to the farthest cell seen in a straight line
  const out: number[] = [cx(cells[0]), cz(cells[0])];
  let k = 0;
  while (k < cells.length - 1) {
    let far = k + 1;
    for (let m = cells.length - 1; m > k + 1; m--) if (clear(g, cx(cells[k]), cz(cells[k]), cx(cells[m]), cz(cells[m]))) { far = m; break; }
    out.push(cx(cells[far]), cz(cells[far]));
    k = far;
  }
  return out;
}

const GRIDS = [catGrid(F0), catGrid(F1)];
const LEVEL_Y = [F0, F1];
/** The whole way from one floor point to another, across the stair if they are on different floors: [x, y, z…] or null. */
export function catRoute(a: [number, number, number], la: 0 | 1, b: [number, number, number], lb: 0 | 1): number[] | null {
  const leg = (lv: 0 | 1, x0: number, z0: number, x1: number, z1: number): number[] | null => {
    const p = catPath(GRIDS[lv], x0, z0, x1, z1);
    if (!p) return null;
    const o: number[] = [];
    for (let i = 0; i < p.length; i += 2) o.push(p[i], LEVEL_Y[lv], p[i + 1]);
    return o;
  };
  if (la === lb) return leg(la, a[0], a[2], b[0], b[2]);
  const st = la === 0 ? CAT_STAIR : [...CAT_STAIR].reverse();
  const first = leg(la, a[0], a[2], st[0][0], st[0][2]), last = leg(lb, st[st.length - 1][0], st[st.length - 1][2], b[0], b[2]);
  if (!first || !last) return null;
  return [...first, ...st.flat(), ...last];
}

const SPEED = 0.85, TROT = 1.7, STRIDE = 0.17, HOP = 0.42;
const _v = new THREE.Vector3();

export class HomeCat {
  /** Villa-local. */
  readonly pos = new THREE.Vector3();
  yaw = 0;
  pose: CatPose = 'curl';
  level: 0 | 1 = 0;
  /** 0..1, for the sound. */
  purr = 0;
  /** Counts up with each meow, for the sound. */
  meows = 0;
  /** Times stroked this save. */
  pets = 0;
  spot = '';
  private readonly group = new THREE.Group();
  private readonly frames = new Map<string, THREE.Object3D>();
  private readonly mat = new THREE.MeshBasicMaterial({ vertexColors: true });
  private shadow: THREE.Mesh | null = null;
  private loading = false;
  private mode: 'rest' | 'walk' | 'up' | 'down' = 'rest';
  private path: number[] = [];
  private pi = 0;
  private walked = 0;
  private hopT = 0;
  private readonly hopFrom = new THREE.Vector3();
  private readonly hopTo = new THREE.Vector3();
  private goal = '';
  private dwell = 0;
  private follow = 0;
  private followT = 0;
  private greet = false;
  private trot = false;
  private part = -1;
  private shadeT = 0;
  private breath = 0;
  private placed = false;

  constructor(private readonly house: House, root: THREE.Group, private readonly base: string) {
    this.group.name = 'home-cat';
    this.group.visible = false;
    root.add(this.group);
    try { this.pets = Number(localStorage.getItem('drivecity.cat.v1') ?? 0) || 0; } catch { /* private mode */ }
  }

  get ready(): boolean { return this.frames.size > 0; }
  get asleep(): boolean { return this.mode === 'rest' && this.pose === 'curl'; }
  get visible(): boolean { return this.group.visible; }

  private async load(): Promise<void> {
    const gltf = await retry('home cat', () => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${this.base}cat.glb`));
    // the file's own nodes stay as they are (the packer's quantisation leaves a transform on them): only the material changes
    gltf.scene.traverse((o) => {
      if (/^(sit|loaf|curl|stand|walk\d)$/.test(o.name)) { this.frames.set(o.name, o); o.visible = false; }
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      (m.material as THREE.Material).dispose();
      m.material = this.mat; m.castShadow = false; m.receiveShadow = false; m.frustumCulled = false;
    });
    this.group.add(gltf.scene);
    // a soft dark patch under it: the bake has no cat in it
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const g = cv.getContext('2d')!, rg = g.createRadialGradient(32, 32, 2, 32, 32, 31);
    rg.addColorStop(0, 'rgba(0,0,0,0.62)'); rg.addColorStop(0.45, 'rgba(0,0,0,0.5)'); rg.addColorStop(0.75, 'rgba(0,0,0,0.2)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(cv);
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.62), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -12, polygonOffsetUnits: -12 }));
    sh.rotation.x = -Math.PI / 2; sh.position.y = 0.006; sh.renderOrder = 1;
    this.group.add(sh);
    this.shadow = sh;
  }

  /** Straight to where it would be at this hour, no walking: the first frame, or back from a long way off. */
  private settle(hour: number): void {
    const want = catWants(hour);
    this.rest(want[Math.floor(Math.random() * Math.min(2, want.length))], hour);
    this.placed = true;
  }

  private rest(id: string, hour: number): void {
    const s = CAT_SPOTS[id];
    this.spot = id; this.goal = '';
    this.pos.set(s.p[0], s.p[1], s.p[2]); this.yaw = s.yaw; this.level = s.level;
    // the sofa by day is for sleeping, of an evening for watching
    this.pose = id === 'sofa' && hour >= 17 && hour < 23 ? 'loaf' : s.pose;
    this.mode = 'rest';
    const night = hour >= 23 || hour < 6.5, day = hour >= 8.5 && hour < 17;
    this.dwell = night ? 1e9 : day ? 80 + Math.random() * 120 : 25 + Math.random() * 45;
  }

  /** Set off for a spot (its floor point if it is up on something). False if there is no way. */
  private go(id: string, trot = false): boolean {
    const s = CAT_SPOTS[id], cur = CAT_SPOTS[this.spot];
    if (!s) return false;
    const to = s.from ?? s.p;
    // down off the sofa first
    const here: [number, number, number] = this.mode === 'rest' && cur?.from ? cur.from : [this.pos.x, LEVEL_Y[this.level], this.pos.z];
    const r = catRoute(here, this.level, to, s.level);
    if (!r) return false;
    this.goal = id; this.trot = trot;
    this.path = r; this.pi = 0;
    if (this.mode === 'rest' && cur?.from) {
      this.mode = 'down'; this.hopT = 0; this.hopFrom.copy(this.pos); this.hopTo.set(cur.from[0], cur.from[1], cur.from[2]);
    } else this.mode = 'walk';
    this.pose = 'walk';
    this.spot = '';
    return true;
  }

  /** The player is home (through the gate): it comes to the door, unless it is asleep for the night. */
  arrive(hour: number): void {
    if (!this.placed) this.settle(hour);
    if (hour >= 23 || hour < 6.5) return;
    this.greet = true;
    if (this.spot !== 'door' && this.goal !== 'door') this.go('door', true);
    else this.dwell = Math.max(this.dwell, 40);
  }

  /** The fridge opened: that is worth a run to the kitchen. */
  beg(hour: number): void {
    if (!this.ready || hour >= 23 || hour < 6.5 || this.follow > 0) return;
    if (this.spot === 'kitchen') { this.meows++; return; }
    if (this.go('kitchen', true)) this.greet = true;
  }

  /** He has sat down on the sofa: an awake cat comes up beside him. */
  join(hour: number): void {
    if (!this.ready || hour >= 23 || hour < 6.5 || this.follow > 0 || this.spot === 'sofa') return;
    this.go('sofa');
  }

  /** Stroked. Returns which line to show: asleep, or one of the awake ones. */
  pet(): 'asleep' | 'awake' {
    this.pets++;
    try { localStorage.setItem('drivecity.cat.v1', String(this.pets)); } catch { /* private mode */ }
    this.purr = 1;
    if (this.asleep) return 'asleep';
    this.follow = 30; this.followT = 2.5;
    if (Math.random() < 0.5) this.meows++;
    return 'awake';
  }

  /**
   * `player`: the player on foot in the house's frame, with the floor he is on (null: not in the house).
   * `near`: the house is drawn with its furniture.
   */
  update(dt: number, hour: number, player: { x: number; y: number; z: number; level: 0 | 1 } | null, near: boolean): void {
    if (!near || !this.house.furnished) { this.group.visible = false; return; }
    if (!this.ready) {
      if (!this.loading) { this.loading = true; void this.load().catch((e) => { console.warn('[home] cat', e); this.loading = false; }); }
      return;
    }
    if (!this.placed) this.settle(hour);
    this.group.visible = true;
    this.purr = Math.max(0, this.purr - dt / 6);
    // a new part of the day: off to where that part starts (bed at eleven, the kitchen at half past six…)
    const want = catWants(hour), part = hour >= 23 || hour < 6.5 ? 0 : hour < 8.5 ? 1 : hour < 17 ? 2 : 3;
    if (part !== this.part) {
      if (this.part >= 0 && this.follow <= 0 && !want.includes(this.spot)) this.go(want[0]);
      this.part = part;
    }

    if (this.mode === 'rest') {
      // following whoever just stroked it: keep close, sit when he stops
      if (this.follow > 0) {
        this.follow -= dt; this.followT -= dt;
        if (this.followT <= 0) {
          this.followT = 0.7;
          if (player) {
            const d = Math.hypot(player.x - this.pos.x, player.z - this.pos.z);
            if (player.level !== this.level || d > 1.5) this.goTo(player.x, player.z, player.level, d > 3.5, 0.75);
          }
        }
        if (this.follow <= 0) this.dwell = 6 + Math.random() * 10;
      } else {
        this.dwell -= dt;
        if (this.dwell <= 0) {
          const others = want.filter((s) => s !== this.spot);
          const next = others[Math.floor(Math.random() * others.length)];
          if (!next || !this.go(next)) this.dwell = 30;
        }
      }
      // sitting up, it watches whoever is near
      if (this.pose === 'sit' && player && player.level === this.level) {
        const dx = player.x - this.pos.x, dz = player.z - this.pos.z, d = Math.hypot(dx, dz);
        if (d < 4 && d > 0.3) this.turn(Math.atan2(-dz, dx), dt * 2.2);
        if (this.greet && d < 3.2) { this.greet = false; this.meows++; }
      }
    } else if (this.mode === 'walk') {
      let left = (this.trot ? TROT : SPEED) * dt;
      while (left > 0 && this.pi < this.path.length) {
        const tx = this.path[this.pi], ty = this.path[this.pi + 1], tz = this.path[this.pi + 2];
        const dx = tx - this.pos.x, dy = ty - this.pos.y, dz = tz - this.pos.z, d = Math.hypot(dx, dz);
        if (d <= left) { this.pos.set(tx, ty, tz); this.walked += d; left -= d + 1e-6; this.pi += 3; continue; }
        const u = left / d;
        this.pos.x += dx * u; this.pos.y += dy * u; this.pos.z += dz * u; this.walked += left;
        this.turn(Math.atan2(-dz, dx), dt * 7);
        left = 0;
      }
      this.level = this.pos.y > (F0 + F1) / 2 ? 1 : 0;
      if (this.pi >= this.path.length) this.arrived(hour);
    } else {
      // a jump onto or off the sofa or the bed
      this.hopT += dt / HOP;
      const u = Math.min(1, this.hopT);
      this.pos.lerpVectors(this.hopFrom, this.hopTo, u);
      this.pos.y += Math.sin(u * Math.PI) * 0.16;
      this.turn(Math.atan2(-(this.hopTo.z - this.hopFrom.z), this.hopTo.x - this.hopFrom.x), dt * 9);
      if (u >= 1) {
        if (this.mode === 'up') this.rest(this.goal, hour);
        else this.mode = 'walk';
      }
    }

    // what is drawn
    const frame = this.pose === 'walk' ? `walk${Math.floor(this.walked / STRIDE * 6) % 6}` : this.pose;
    for (const [name, m] of this.frames) m.visible = name === frame;
    this.breath += dt;
    const lying = this.pose === 'curl' || this.pose === 'loaf';
    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
    // breathing: asleep slow and deep, awake a little
    const b = this.mode === 'rest' ? Math.sin(this.breath * (this.pose === 'curl' ? 1.6 : 2.6)) * (lying ? 0.022 : 0.008) : 0;
    this.group.scale.set(1, 1 + b, 1 + b * 0.5);
    if (this.shadow) {
      this.shadow.visible = this.mode !== 'up' && this.mode !== 'down';
      this.shadow.scale.set(this.pose === 'sit' ? 0.7 : this.pose === 'curl' ? 0.72 : 1, lying ? 1 : 0.85, 1);
    }
    this.shadeT -= dt;
    if (this.shadeT <= 0) {
      this.shadeT = 0.5;
      const room = this.house.roomAt(this.pos.x, this.pos.y + 0.2, this.pos.z) ?? (this.level ? 'master' : 'living');
      // fur is not a white wall: the baked colours are already dark underneath, lift the whole a little
      this.mat.color.setScalar(Math.min(1.5, this.house.shade(room) * 1.1));
    }
  }

  /** Walk to a point on a floor (following the player), stopping `short` of it. */
  private goTo(x: number, z: number, level: 0 | 1, trot: boolean, short: number): void {
    const cur = CAT_SPOTS[this.spot];
    const here: [number, number, number] = cur?.from ?? [this.pos.x, LEVEL_Y[this.level], this.pos.z];
    const r = catRoute(here, this.level, [x, LEVEL_Y[level], z], level);
    if (!r || r.length < 6) return;
    // stop short: walk the last leg back from its end
    let cut = short;
    while (cut > 0 && r.length >= 6) {
      const n = r.length, dx = r[n - 3] - r[n - 6], dz = r[n - 1] - r[n - 4], d = Math.hypot(dx, dz);
      if (d > cut) { r[n - 3] -= dx * cut / d; r[n - 1] -= dz * cut / d; break; }
      cut -= d; r.length = n - 3;
    }
    if (r.length < 6) return;
    this.goal = ''; this.trot = trot; this.path = r; this.pi = 0;
    if (cur?.from) { this.mode = 'down'; this.hopT = 0; this.hopFrom.copy(this.pos); this.hopTo.set(cur.from[0], cur.from[1], cur.from[2]); }
    else this.mode = 'walk';
    this.pose = 'walk'; this.spot = '';
  }

  private arrived(hour: number): void {
    const s = CAT_SPOTS[this.goal];
    if (!s) {
      // at the player's feet
      this.mode = 'rest'; this.pose = 'sit'; this.dwell = 8;
      return;
    }
    if (s.from) { this.mode = 'up'; this.hopT = 0; this.hopFrom.copy(this.pos); this.hopTo.set(s.p[0], s.p[1], s.p[2]); this.pose = 'walk'; return; }
    this.rest(this.goal, hour);
    if (this.greet && this.spot === 'kitchen') { this.greet = false; this.meows++; }
  }

  private turn(to: number, k: number): void {
    let d = to - this.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    this.yaw += d * Math.min(1, k);
  }

  /** World position, for the F prompt and the sounds. */
  world(root: THREE.Object3D, out: THREE.Vector3 = _v): THREE.Vector3 { return out.copy(this.pos).add(root.position); }
}
