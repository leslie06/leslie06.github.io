import * as THREE from 'three';
import type { Engine } from '../core/Engine';
import { t, type TKey } from '../core/I18n';
import type { Action } from '../character/Animator';
import type { CameraApi, PlayerApi } from '../game/Contracts';
import { HOUSE } from './House';

/**
 * 在家坐下（2026-12-02，「做吧」；docs/home-design.md「在家能做什么」）：沙发看电视、书房电脑前、葡萄架下的茶桌、露台火塘边、
 * 餐桌（「把家里剩下的做完」），游戏室的沙发床（打游戏机）、主卫的浴缸、院子的泳池和躺椅（「给摆设加互动」）。
 * 和南锣鼓巷的店里一个做法（district/ 的 `perch`）：`player.setRiding` 把人放到座位上、`setPose('sit')`，镜头交给一个固定的
 * 机位（`camera.override`），再按 F 起身，回到坐下之前站的地方。坐着每秒回一点血。
 * 每个座位坐下、坐着、起身时要做的事（开电视、开电台、打开电脑）由 home/index.ts 按 `seated` 接。
 * 坐标是别墅的本地坐标（scripts/blender/home/house.py 里家具的位置；游戏的 z 是 Blender 的 -y）。
 */
export type SeatId = 'sofa' | 'desk' | 'tea' | 'terrace' | 'dining' | 'console' | 'bath' | 'pool' | 'lounger';
interface Seat {
  id: SeatId;
  /** The room he must be standing in (null: outdoors, on the ground; 'terrace': up on the garage's roof). */
  room: string | null;
  /** Where the prompt is, and its reach. */
  at: [number, number]; r: number;
  /** The feet's place while seated, and the way he faces. */
  seat: [number, number, number]; yaw: number;
  pose: Action;
  label: TKey;
  /** The camera: where from, what at, the lens. */
  eye: [number, number, number]; look: [number, number, number]; fov: number;
}
const F0 = HOUSE.levels.ground, F1 = HOUSE.levels.upper;
export const SEATS: Seat[] = [
  // the sofa faces the set on the north wall; the camera is behind his right shoulder, long enough a lens to read the screen
  { id: 'sofa', room: 'living', at: [-6.6, -5.57], r: 1.75, seat: [-6.6, F0, -5.66], yaw: Math.PI, pose: 'sit', label: 'home.seat.sofa',
    eye: [-5.8, F0 + 1.6, -4.5], look: [-6.75, F0 + 1.08, -8.44], fov: 42 },
  // the study's chair, at the laptop
  { id: 'desk', room: 'study', at: [-7.75, -11.43], r: 1.35, seat: [-7.75, F0, -11.5], yaw: Math.PI, pose: 'sit', label: 'home.seat.desk',
    eye: [-6.85, F0 + 1.5, -10.45], look: [-7.85, F0 + 0.95, -12.35], fov: 46 },
  // the fourth stool at the tea table (the other three are the friends': home/Guests.ts)
  { id: 'tea', room: null, at: [-6.0, 4.05], r: 1.1, seat: [-6.0, 0.03, 4.05], yaw: Math.PI, pose: 'sit', label: 'home.seat.tea',
    eye: [-4.2, 1.55, 6.3], look: [-6.1, 0.85, 3.1], fov: 50 },
  // the dining table's south-west chair, facing east across the table (the dining end of the long room)
  { id: 'dining', room: 'living', at: [-2.38, -6.65], r: 1.3, seat: [-2.42, F0, -6.65], yaw: Math.PI / 2, pose: 'sit', label: 'home.seat.dining',
    eye: [-3.75, F0 + 1.6, -7.75], look: [-1.55, F0 + 0.8, -6.1], fov: 50 },
  // the chair west of the fire on the terrace: the fire in front, the town over the roof behind it
  { id: 'terrace', room: 'terrace', at: [-21.4, -9.6], r: 1.2, seat: [-21.4, F1, -9.6], yaw: Math.atan2(0.94, -0.34), pose: 'sit', label: 'home.seat.terrace',
    eye: [-24.9, F1 + 2.15, -7.9], look: [-14.0, F1 + 2.0, -11.4], fov: 54 },
  // the games room's couch, beside where 小雨 sits: the pad in hand, the camera on the old set's glass (home/Arcade.ts)
  { id: 'console', room: 'game', at: [-6.5, -10.3], r: 1.5, seat: [-6.55, F1, -10.3], yaw: Math.atan2(1.05, -2.3), pose: 'sit', label: 'home.seat.console',
    // (aimed a hand below the glass: the screen sits in the upper two thirds, clear of the prompt at the bottom - on a phone
    // the prompt is a third of the height)
    eye: [-6.07, F1 + 0.87, -11.905], look: [-5.632, F1 + 0.771, -12.343], fov: 33 },
  // in the tub, his back to its north end (the tap is at the south): the water is home/index.ts's
  { id: 'bath', room: 'mbath', at: [-0.53, -6.875], r: 1.5, seat: [-0.53, F1 - 0.16, -7.25], yaw: 0, pose: 'sit', label: 'home.seat.bath',
    eye: [-2.6, F1 + 1.7, -5.2], look: [-0.6, F1 + 0.5, -6.9], fov: 52 },
  // in the yard's pool from its south side (a raised pool, the water waist deep to a man sitting): facing the deck
  { id: 'pool', room: null, at: [7.0, 2.6], r: 1.7, seat: [7.0, -0.2, 0.85], yaw: 0, pose: 'sit', label: 'home.seat.pool',
    eye: [5.4, 1.6, 4.9], look: [7.0, 0.45, 0.9], fov: 50 },
  // the lounger by the pool, on his back, his head on its raised end (to the south), looking over the water at the house
  // (the lounger stands at z 3.55, its feet to the north: his head at 4.0, at the foot of its back, his feet at 2.3)
  { id: 'lounger', room: null, at: [4.6, 3.3], r: 1.2, seat: [4.6, 0.5, 2.8], yaw: Math.PI, pose: 'down', label: 'home.seat.lounger',
    eye: [2.3, 1.6, 1.9], look: [4.6, 0.6, 3.2], fov: 50 },
];
/** Health back a second while seated. */
const REST = 2;

export class Seats {
  /** The seat he is in, or null. */
  seated: SeatId | null = null;
  /** Seconds in it. */
  t = 0;
  private back = { x: 0, y: 0, z: 0, yaw: 0 };
  private shot: ((c: THREE.PerspectiveCamera) => void) | null = null;

  constructor(private readonly engine: Engine, private readonly ax: number, private readonly az: number) {}

  private get player(): PlayerApi | undefined { return this.engine.get<PlayerApi>('player'); }
  private get cam(): CameraApi | undefined { return this.engine.get<CameraApi>('camera'); }

  /** The label of the prompt while seated in `id` (what F and N do there). */
  upLabel: (id: SeatId) => string = () => t('home.seat.up');

  /**
   * Every frame he is on foot at home. `room`: the room his feet are in (House.roomAt), `y` their height.
   * Offers the seats in reach; in one, counts the time, rests him and offers getting up.
   */
  update(dt: number, room: string | null): void {
    const pl = this.player, f = pl?.foot;
    if (!pl || !f) return;
    if (this.seated) {
      // something else took him out of the seat (a fast travel, a chapter's cutscene, the hospital): let go quietly
      if (!pl.riding || pl.mode !== 'onfoot') { this.release(); return; }
      this.t += dt;
      if (pl.health < 100) pl.heal(REST * dt);
      const s = SEATS.find((q) => q.id === this.seated)!;
      if (this.t > 0.5) pl.offer?.({ x: this.ax + s.seat[0], z: this.az + s.seat[2], r: 9, label: this.upLabel(s.id), riding: true, use: () => this.stand() });
      return;
    }
    if (pl.riding || pl.mode !== 'onfoot') return;
    const x = f.pos.x - this.ax, z = f.pos.z - this.az, y = f.pos.y;
    for (const s of SEATS) {
      const where = s.room === 'terrace' ? (room === null && y > F1 - 0.3 && y < F1 + 1 ? 'terrace' : '-') : s.room === null ? (room === null && y < 1 ? null : '-') : room;
      if (where !== s.room || Math.hypot(x - s.at[0], z - s.at[1]) > s.r) continue;
      pl.offer?.({ x: this.ax + s.at[0], z: this.az + s.at[1], r: s.r, label: t(s.label), kind: 'seat', use: () => this.sit(s) });
    }
  }

  private sit(s: Seat): void {
    const pl = this.player, f = pl?.foot, cam = this.cam;
    if (!pl || !f || this.seated) return;
    this.back = { x: f.pos.x, y: f.pos.y + 0.05, z: f.pos.z, yaw: f.yaw };
    pl.setRiding({ pos: new THREE.Vector3(this.ax + s.seat[0], s.seat[1], this.az + s.seat[2]), yaw: s.yaw });
    pl.setPose?.(s.pose, 0);
    this.seated = s.id; this.t = 0;
    if (cam) {
      const ex = this.ax + s.eye[0], ez = this.az + s.eye[2], lx = this.ax + s.look[0], lz = this.az + s.look[2];
      // an upright phone sees a narrow slice: widen the lens so what he is looking at stays in the frame
      this.shot = (c) => {
        c.position.set(ex, s.eye[1], ez);
        c.lookAt(lx, s.look[1], lz);
        const fov = c.aspect < 1 ? Math.min(75, s.fov * 1.45) : s.fov;
        if (c.fov !== fov) { c.fov = fov; c.updateProjectionMatrix(); }
      };
      cam.override = this.shot;
    }
  }

  /** Up, and back to where he stood before sitting. */
  stand(): void {
    const pl = this.player;
    if (!this.seated || !pl) return;
    const b = this.back;
    pl.setPose?.(null);
    pl.setRiding(null, { x: b.x, y: b.y, z: b.z, yaw: b.yaw });
    this.release();
    this.cam?.snap();
  }

  private release(): void {
    const id = this.seated, cam = this.cam;
    if (!id) return;
    this.seated = null;
    this.player?.setPose?.(null);
    // (only if the camera is still ours: a cutscene that began meanwhile has put its own shot there)
    if (cam && cam.override === this.shot) cam.override = null;
    this.shot = null;
  }
}
