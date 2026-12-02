import * as THREE from 'three';
import type { Engine } from '../core/Engine';
import { lang } from '../core/I18n';
import type { MissionApi } from '../game/Contracts';
import type { CampaignApi } from '../campaign';
import type { CheckinApi } from '../checkin';
import type { CollectApi } from '../collect';
import type { GarageApi } from '../garage';
import type { EstateApi } from '../estate';
import { ESTATE_IDS } from '../estate/Ledger';
import { HOUSE, type House } from './House';
import { readSafe } from './SafeBank';

/**
 * 家记得你做过的事（2026-12-02，docs/home-design.md 第 2 步）：游戏里已有的收集和进度，在新房子里变成看得见的东西。
 * 位置是 house.json 的 `slots` / `walls`（scripts/blender/home/house.py 定的，和架子、墙一起）。
 *   - 兔儿爷（collect/）→ 游戏室西墙三层搁板，找到几个摆几个（27 个位置）
 *   - 地标打卡（checkin/）→ 二层走廊南墙的照片，打卡一处多一张（画出来的小卡片：天色、楼的剪影、地名）
 *   - 计时赛的奖牌（trials/）→ 书房保险柜上面两层搁板的奖杯
 *   - 车库里有过的车（garage/）→ 车库南墙的车牌
 *   - 钱（missions/ 身上的加 home/Safe.ts 箱里的）→ 保险柜上的钞票，1 千、5 千、2 万、5 万、15 万、50 万各多一摞
 *   - 主线通关的章数（campaign/）→ 书房线索板下面搁板上的纪念品（它们在 glb 里，House.setKeeps 开关）
 *   - 产业（estate/）→ 玄关：西墙通车库那扇门旁的钥匙板上一处一把钥匙，东墙行李箱上方一处一张照片（2026-12-02，「把家里剩下的做完」）
 * 这些不在烘焙里：材质不受场景灯影响，颜色乘 House.shade(房间)——那个房间的平均光照。每 2 秒看一次数有没有变。
 */
const CASH = [1000, 5000, 20000, 50000, 150000, 500000];
const hash = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

export class Progress {
  private readonly group = new THREE.Group();
  private t = 9;
  private key = '';
  private rabbits: THREE.InstancedMesh | null = null;
  private cups: THREE.InstancedMesh | null = null;
  private notes: THREE.InstancedMesh | null = null;
  private photos: THREE.Mesh | null = null;
  private plates: THREE.Mesh | null = null;
  private keys: THREE.Mesh | null = null;
  private shots: THREE.Mesh | null = null;
  private readonly lit: [THREE.MeshBasicMaterial, string, THREE.Color][] = [];

  constructor(private readonly engine: Engine, private readonly house: House, root: THREE.Group) {
    this.group.name = 'home-progress';
    root.add(this.group);
  }

  update(dt: number): void {
    // (the shelves, the safe's top and the cabinet are in the furniture's file: nothing stands in the air before it)
    this.group.visible = this.house.furnished && this.house.near;
    if (!this.house.furnished) return;
    this.t += dt;
    if (this.t < 2) return;
    this.t = 0;
    const e = this.engine;
    const collect = e.get<CollectApi>('collect'), checkin = e.get<CheckinApi>('checkins'), campaign = e.get<CampaignApi>('campaign');
    const trials = e.get<{ name: string; medals: number }>('trials'), garage = e.get<GarageApi>('garage'), cash = (e.get<MissionApi>('missions')?.cash ?? 0) + readSafe();   // (on him and in the safe: home/Safe.ts)
    const sites = checkin ? checkin.sites.filter((s) => checkin.debug.has(s.id)) : [];
    const fleet = garage?.debug.fleet().map((c) => c.body) ?? [];
    const stacks = CASH.filter((n) => cash >= n).length;
    const estate = e.get<EstateApi>('estate'), places = [...ESTATE_IDS.filter((id) => estate?.owns(id)), ...(estate?.safehouse ? ['yard'] : [])];
    const key = [collect?.found ?? 0, collect?.figure ? 1 : 0, sites.length, trials?.medals ?? 0, fleet.join(), stacks, campaign?.done.length ?? 0, places.join(), lang()].join('|');
    if (key !== this.key) {
      this.key = key;
      this.house.setKeeps(campaign?.done.length ?? 0);
      this.setRabbits(collect);
      this.setPhotos(sites);
      this.setCups(trials?.medals ?? 0);
      this.setPlates(fleet);
      this.setCash(stacks);
      this.setEstate(places);
    }
    for (const [m, room, base] of this.lit) m.color.copy(base).multiplyScalar(this.house.shade(room));
  }

  private mat(room: string, color: number, map?: THREE.Texture): THREE.MeshBasicMaterial {
    const m = new THREE.MeshBasicMaterial({ color, map });
    this.lit.push([m, room, new THREE.Color(color)]);
    return m;
  }

  private drop(o: THREE.Object3D | null): void {
    if (!o) return;
    this.group.remove(o);
    const mesh = o as THREE.Mesh;
    if (mesh.geometry && mesh !== this.rabbits) mesh.geometry.dispose();
  }

  private place(mesh: THREE.InstancedMesh, slots: number[][], n: number, scale: number, lift = 0): void {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(scale, scale, scale), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < n; i++) {
      const [x, y, z, yaw] = slots[i];
      mesh.setMatrixAt(i, m.compose(p.set(x, y + lift, z), q.setFromAxisAngle(up, yaw), s));
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** 兔儿爷 on the games room's boards: the collectible's own figure, a quarter of a metre tall. */
  private setRabbits(collect: CollectApi | undefined): void {
    const slots = HOUSE.slots.rabbits ?? [], fig = collect?.figure;
    if (!fig || !slots.length) return;
    if (!this.rabbits) {
      fig.geometry.computeBoundingBox();
      const bb = fig.geometry.boundingBox!;
      this.rabbits = new THREE.InstancedMesh(fig.geometry, fig.material, slots.length);
      this.rabbits.userData.scale = 0.24 / Math.max(0.01, bb.max.y - bb.min.y);
      this.rabbits.userData.foot = -bb.min.y;
      this.rabbits.frustumCulled = false;
      this.group.add(this.rabbits);
    }
    const sc = this.rabbits.userData.scale as number;
    this.place(this.rabbits, slots, Math.min(collect?.found ?? 0, slots.length), sc, (this.rabbits.userData.foot as number) * sc);
  }

  /** Cups on the study's boards, one a medal. */
  private setCups(n: number): void {
    const slots = HOUSE.slots.trophies ?? [];
    if (!this.cups) {
      const pts = [[0.0, 0], [0.035, 0], [0.035, 0.012], [0.01, 0.02], [0.01, 0.06], [0.03, 0.075], [0.045, 0.13], [0.04, 0.132], [0.0, 0.08]].map(([x, y]) => new THREE.Vector2(x, y));
      this.cups = new THREE.InstancedMesh(new THREE.LatheGeometry(pts, 12), this.mat('study', 0xd9a520), slots.length);
      this.cups.frustumCulled = false;
      this.group.add(this.cups);
    }
    this.place(this.cups, slots, Math.min(n, slots.length), 1);
  }

  /** Bundles of notes on the safe. */
  private setCash(n: number): void {
    const slots = HOUSE.slots.cash ?? [];
    if (!this.notes) {
      this.notes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.11, 0.05, 0.16).translate(0, 0.025, 0), this.mat('study', 0xc8707a), slots.length);
      this.notes.frustumCulled = false;
      this.group.add(this.notes);
    }
    this.place(this.notes, slots, Math.min(n, slots.length), 1);
  }

  /** Quads on a wall from a canvas of cells: `draw` paints cell i; each quad `w` x `h` at `at(i)` (centre, yaw). */
  private sheet(room: string, n: number, cw: number, ch: number, w: number, h: number, at: (i: number) => [number, number, number, number], draw: (g: CanvasRenderingContext2D, i: number) => void): THREE.Mesh {
    const cols = Math.max(1, Math.ceil(Math.sqrt(n * ch / cw))), rows = Math.ceil(n / cols);
    const cv = document.createElement('canvas');
    cv.width = cols * cw; cv.height = rows * ch;
    const g = cv.getContext('2d')!;
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const cx = i % cols, cy = Math.floor(i / cols);
      g.save(); g.translate(cx * cw, cy * ch); g.beginPath(); g.rect(0, 0, cw, ch); g.clip(); draw(g, i); g.restore();
      const [x, y, z, yaw] = at(i), ux = Math.cos(yaw), uz = -Math.sin(yaw), b = pos.length / 3;
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) pos.push(x + ux * sx * w / 2, y + sy * h / 2, z + uz * sx * w / 2);
      const u0 = cx / cols, u1 = (cx + 1) / cols, v1 = 1 - cy / rows, v0 = 1 - (cy + 1) / rows;
      uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const m = this.mat(room, 0xffffff, tex);
    m.side = THREE.DoubleSide;
    const mesh = new THREE.Mesh(geo, m);
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return mesh;
  }

  private forget(mesh: THREE.Mesh | null): void {
    if (!mesh) return;
    const m = mesh.material as THREE.MeshBasicMaterial;
    m.map?.dispose(); m.dispose();
    const i = this.lit.findIndex((l) => l[0] === m);
    if (i >= 0) this.lit.splice(i, 1);
    this.drop(mesh);
  }

  /** A photograph for every landmark checked in, in rows along the corridor's wall. */
  private setPhotos(sites: readonly { id: string; name: { zh: string; en: string } }[]): void {
    this.forget(this.photos); this.photos = null;
    const walls = HOUSE.walls.photos ?? [];
    if (!sites.length || !walls.length) return;
    const W = 0.2, H = 0.25, GX = 0.045, GY = 0.06;
    // the cells of every stretch of wall, row by row from the top
    const cells: [number, number, number, number][] = [];
    for (const wl of walls) {
      const cols = Math.floor((wl.w + GX) / (W + GX)), rows = Math.floor((wl.h + GY) / (H + GY));
      const yaw = Math.atan2(-wl.u[1], wl.u[0]), pad = (wl.w - (cols * (W + GX) - GX)) / 2;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const a = pad + c * (W + GX) + W / 2;
        // 6 mm off the wall, towards the room (the wall is seen from the left of `u`)
        cells.push([wl.o[0] + wl.u[0] * a - wl.u[1] * 0.006, wl.o[1] + wl.h - r * (H + GY) - H / 2, wl.o[2] + wl.u[1] * a + wl.u[0] * 0.006, yaw]);
      }
    }
    const n = Math.min(sites.length, cells.length), en = lang() === 'en';
    this.photos = this.sheet('corridor', n, 128, 160, W, H, (i) => cells[i], (g, i) => {
      const h = hash(sites[i].id), hue = h % 360;
      g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, 128, 160);
      const sky = g.createLinearGradient(0, 8, 0, 118);
      sky.addColorStop(0, `hsl(${hue}, 45%, ${52 + (h >> 9) % 20}%)`); sky.addColorStop(1, `hsl(${(hue + 40) % 360}, 55%, 82%)`);
      g.fillStyle = sky; g.fillRect(8, 8, 112, 110);
      // a skyline of its own: a few blocks, one taller
      g.fillStyle = `hsl(${(hue + 200) % 360}, 18%, 24%)`;
      let x = 8;
      for (let k = 0; x < 120; k++) { const w = 10 + ((h >> (k * 3)) & 15), ht = 14 + ((h >> (k * 2 + 5)) & 31) + (k === (h & 3) + 1 ? 30 : 0); g.fillRect(x, 118 - ht, Math.min(w, 120 - x), ht); x += w + 2; }
      g.fillStyle = '#2a2a2e'; g.font = '600 15px "PingFang SC", "Microsoft YaHei", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      const name = en ? sites[i].name.en : sites[i].name.zh;
      g.fillText(name.length > (en ? 14 : 7) ? `${name.slice(0, en ? 13 : 6)}…` : name, 64, 140, 116);
    });
  }

  /** A number plate for every car in the garage's books, on the garage's south wall. */
  private setPlates(bodies: string[]): void {
    this.forget(this.plates); this.plates = null;
    const slots = HOUSE.slots.plates ?? [];
    const n = Math.min(bodies.length, slots.length);
    if (!n) return;
    this.plates = this.sheet('garage', n, 220, 70, 0.44, 0.14, (i) => [slots[i][0], slots[i][1], slots[i][2], slots[i][3]], (g, i) => {
      const h = hash(`${bodies[i]}${i}`);
      g.fillStyle = '#1b3f9c'; g.fillRect(0, 0, 220, 70);
      g.strokeStyle = '#ffffff'; g.lineWidth = 3; g.strokeRect(5, 5, 210, 60);
      g.fillStyle = '#ffffff'; g.font = '700 38px "DIN Alternate", "Arial Narrow", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      const tail = Array.from({ length: 5 }, (_, k) => '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'[((h >>> (k * 5)) & 31) % 34]).join('');
      g.fillText(`京${'ANPQ'[h & 3]}·${tail}`, 110, 37, 196);
    });
  }

  /** The key board by the door to the garage, and a photograph of every place he owns on the hall's east wall. */
  private setEstate(places: string[]): void {
    this.forget(this.keys); this.keys = null;
    this.forget(this.shots); this.shots = null;
    const F0 = HOUSE.levels.ground;
    // the board: a plank with four hooks, a key on each hook of a place he owns, its tag in the place's colour
    this.keys = this.sheet('hall', 1, 256, 96, 0.46, 0.17, () => [KEYS.x, F0 + KEYS.y, KEYS.z, Math.PI / 2], (g) => {
      const wood = g.createLinearGradient(0, 0, 0, 96);
      wood.addColorStop(0, '#7a5232'); wood.addColorStop(1, '#5e3d24');
      g.fillStyle = wood; g.fillRect(0, 0, 256, 34);
      g.fillStyle = 'rgba(255,255,255,.08)'; for (let x = 0; x < 256; x += 23) g.fillRect(x, 0, 1, 34);
      PLACES.forEach((pl, k) => {
        const hx = 32 + k * 64;
        g.fillStyle = '#c9c4b8'; g.beginPath(); g.arc(hx, 24, 3.5, 0, Math.PI * 2); g.fill();
        if (!places.includes(pl.id)) return;
        // the ring, the key's bow and blade, the tag on its string
        g.strokeStyle = '#d8c27a'; g.lineWidth = 2.5; g.beginPath(); g.arc(hx, 34, 8, 0, Math.PI * 2); g.stroke();
        g.fillStyle = '#c8a85a'; g.beginPath(); g.arc(hx - 2, 48, 6, 0, Math.PI * 2); g.fill();
        g.fillRect(hx - 4, 52, 4, 26); g.fillRect(hx, 66, 5, 3); g.fillRect(hx, 72, 4, 3);
        g.strokeStyle = '#e8e2d0'; g.lineWidth = 1; g.beginPath(); g.moveTo(hx + 6, 38); g.lineTo(hx + 14, 52); g.stroke();
        g.fillStyle = pl.tag; g.fillRect(hx + 8, 52, 16, 24);
      });
    });
    const own = PLACES.filter((p) => places.includes(p.id));
    if (!own.length) return;
    // left to right as seen from the hall (the wall faces west: +z is to the right)
    this.shots = this.sheet('hall', own.length, 150, 124, 0.3, 0.248, (i) => [SHOTS.x, F0 + SHOTS.y, SHOTS.z0 + i * 0.36, -Math.PI / 2], (g, i) => paintPlace(g, own[i].id));
  }
}

/** The board's middle (villa frame; y over the floor), on the hall's west wall beside the door to the garage. */
const KEYS = { x: -11.87, y: 1.45, z: -5.7 };
/** The photographs' row on the hall's east wall over the suitcase, the first (leftmost) at z0, 0.36 m apart. */
const SHOTS = { x: -9.57, y: 1.6, z0: -9.14 };
const PLACES: { id: string; tag: string }[] = [{ id: 'grill', tag: '#d8402e' }, { id: 'bar', tag: '#d99a2b' }, { id: 'hhbar', tag: '#2f6fd8' }, { id: 'yard', tag: '#4a8f4e' }];

/** One place at night in a white-bordered print: its front, its sign (in Chinese, as in the street), its light. */
function paintPlace(g: CanvasRenderingContext2D, id: string): void {
  g.fillStyle = '#f2ede2'; g.fillRect(0, 0, 150, 124);
  const X = 8, Y = 8, W = 134, H = 108;
  g.save(); g.beginPath(); g.rect(X, Y, W, H); g.clip();
  const sky = g.createLinearGradient(0, Y, 0, Y + H);
  sky.addColorStop(0, '#0d1424'); sky.addColorStop(1, '#2a2440');
  g.fillStyle = sky; g.fillRect(X, Y, W, H);
  const sign = (text: string, x: number, y: number, w: number, bg: string, fg: string) => {
    g.fillStyle = bg; g.fillRect(x, y, w, 16);
    g.fillStyle = fg; g.font = '700 12px "PingFang SC", "Microsoft YaHei", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, x + w / 2, y + 8.5, w - 4);
  };
  const lantern = (x: number, y: number) => { g.fillStyle = '#e8402a'; g.beginPath(); g.ellipse(x, y, 5, 7, 0, 0, Math.PI * 2); g.fill(); g.fillStyle = 'rgba(255,140,80,.25)'; g.beginPath(); g.arc(x, y, 13, 0, Math.PI * 2); g.fill(); };
  if (id === 'grill') {
    // a stall on the pavement: the awning, the grill's glow, smoke, two stools
    g.fillStyle = '#3a3a40'; g.fillRect(X, Y + 70, W, 38);
    g.fillStyle = '#b22a20'; g.fillRect(X + 20, Y + 30, 94, 12);
    g.fillStyle = '#5a4030'; g.fillRect(X + 30, Y + 58, 74, 14);
    g.fillStyle = '#ff7a2a'; g.fillRect(X + 34, Y + 56, 66, 3);
    g.fillStyle = 'rgba(220,220,230,.18)'; for (let k = 0; k < 4; k++) { g.beginPath(); g.arc(X + 50 + k * 10, Y + 46 - k * 6, 8 + k * 2, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = '#d23a2a'; g.fillRect(X + 26, Y + 82, 10, 10); g.fillRect(X + 98, Y + 84, 10, 10);
    sign('京味烤串', X + 30, Y + 12, 74, '#ffd23a', '#9a1a12');
  } else if (id === 'bar') {
    // grey brick in a hutong, a wooden door, a warm window, two lanterns
    g.fillStyle = '#4a4c52'; g.fillRect(X, Y + 26, W, 82);
    g.strokeStyle = 'rgba(0,0,0,.25)'; g.lineWidth = 1; for (let y = Y + 30; y < Y + H; y += 6) { g.beginPath(); g.moveTo(X, y); g.lineTo(X + W, y); g.stroke(); }
    g.fillStyle = '#6a3a1e'; g.fillRect(X + 56, Y + 54, 24, 54);
    g.fillStyle = '#ffcf7a'; g.fillRect(X + 18, Y + 58, 26, 22); g.fillRect(X + 92, Y + 58, 26, 22);
    lantern(X + 50, Y + 48); lantern(X + 86, Y + 48);
    sign('锣鼓小酒馆', X + 34, Y + 30, 68, '#2a1a10', '#e8c06a');
  } else if (id === 'hhbar') {
    // the lake at night: the bar's front, a blue sign, its light on the water
    g.fillStyle = '#1a2a3e'; g.fillRect(X, Y + 74, W, 34);
    g.fillStyle = '#3a3036'; g.fillRect(X + 14, Y + 30, 106, 44);
    g.fillStyle = '#ffb860'; for (let k = 0; k < 4; k++) g.fillRect(X + 22 + k * 25, Y + 50, 16, 16);
    g.fillStyle = 'rgba(80,150,255,.35)'; for (let k = 0; k < 6; k++) g.fillRect(X + 30 + k * 3, Y + 80 + k * 4, 70 - k * 8, 2);
    g.fillStyle = 'rgba(255,184,96,.3)'; for (let k = 0; k < 4; k++) g.fillRect(X + 22 + k * 25, Y + 82, 16, 14);
    sign('蓝莲花', X + 40, Y + 32, 54, '#0b1830', '#5aa8ff');
  } else {
    // the courtyard's gate: grey tiles, a red door, two lanterns
    g.fillStyle = '#55575c'; g.fillRect(X, Y + 40, W, 68);
    g.fillStyle = '#2e3034'; g.beginPath(); g.moveTo(X + 20, Y + 40); g.lineTo(X + 67, Y + 22); g.lineTo(X + 114, Y + 40); g.closePath(); g.fill();
    g.fillStyle = '#9a1c16'; g.fillRect(X + 52, Y + 56, 30, 52);
    g.fillStyle = '#d8b04a'; g.beginPath(); g.arc(X + 63, Y + 82, 2, 0, Math.PI * 2); g.arc(X + 71, Y + 82, 2, 0, Math.PI * 2); g.fill();
    lantern(X + 42, Y + 54); lantern(X + 92, Y + 54);
    sign('四合院', X + 44, Y + 88 - 50, 46, '#1a1a1a', '#e8d8a8');
  }
  g.restore();
}
