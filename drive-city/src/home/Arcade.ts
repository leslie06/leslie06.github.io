import * as THREE from 'three';
import type { Engine } from '../core/Engine';
import { HOUSE, type House } from './House';

/**
 * 游戏室那台旧电视上的赛车游戏（2026-12-02；原来只是小雨在时放的一段画面，「给摆设加互动」后玩家坐下能玩）。
 *
 * 一条椭圆赛道，俯视，一个键：按住油门加速，松开减速。两头的弯急，太快冲进去会甩出去（停一秒多）；两边的弯缓，能全油门。
 * 跑 3 圈，和蓝车比谁先到。蓝车开得稳但留了余量，弯前松得准就能赢。最好成绩存在 `drivecity.home.arcade.v1`。
 *   - `ArcadeRace` 是纯逻辑（Arcade.test.ts 在 Node 里开它）；
 *   - `ArcadeScreen` 把它画到画布贴图上，盖在电视屏幕的位置：没人玩、小雨在时是两辆车自己跑的演示。
 * 屏幕里的字（LAP、WIN）是那台游戏机的，不翻译；给玩家的提示走 HUD（home/index.ts）。
 */
const A = 58, B = 38, CX = 80, CY = 64;
export const LAPS = 3;
/** Top speed, gas and lift (canvas pixels a second, a second squared); `GRIP`: speed² × curvature a car holds. */
const VTOP = 78, ACC = 46, DEC = 70, COAST = 14, GRIP = 64, SLIDE = 1.1, SPIN = 1.4;
const TAU = Math.PI * 2;
/** Arc length per radian, and the fastest the bend at `a` can be taken. */
export const arc = (a: number): number => Math.hypot(A * Math.sin(a), B * Math.cos(a));
export const bendSpeed = (a: number): number => Math.sqrt(GRIP * arc(a) ** 3 / (A * B));

class Car {
  a = -Math.PI / 2; v = 0; spin = 0; spins = 0; turns = 0;
  /** Laps done (the line is at the top of the oval, where they start). */
  get laps(): number { return Math.floor(this.turns / TAU); }
  step(dt: number, gas: boolean): void {
    if (this.spin > 0) { this.spin -= dt; this.v = 0; return; }
    this.v = Math.min(VTOP, Math.max(COAST, this.v + (gas ? ACC : -DEC) * dt));
    if (this.v > SLIDE * bendSpeed(this.a)) { this.spin = SPIN; this.spins++; this.v = 0; return; }
    const d = this.v / arc(this.a) * dt;
    this.a += d; this.turns += d;
  }
}

export type RacePhase = 'count' | 'race' | 'done';
export class ArcadeRace {
  readonly me = new Car();
  readonly rival = new Car();
  phase: RacePhase = 'count';
  /** Seconds: of the countdown left, then of the race run. */
  t = 3;
  won = false;
  /** The rival's driving: full gas while under this share of the bend's speed a little ahead. */
  constructor(private readonly pace = 0.86) { this.rival.a = this.me.a; }

  /** The rival lifts for the bend ahead of it. */
  private rivalGas(): boolean {
    const c = this.rival;
    for (let k = 0; k <= 4; k++) if (c.v > this.pace * bendSpeed(c.a + k * 0.16) + k * 9) return false;
    return true;
  }

  step(dt: number, gas: boolean): void {
    if (this.phase === 'count') { this.t -= dt; if (this.t <= 0) { this.phase = 'race'; this.t = 0; } return; }
    if (this.phase === 'done') return;
    this.t += dt;
    this.me.step(dt, gas);
    this.rival.step(dt, this.rivalGas());
    if (this.me.laps >= LAPS || this.rival.laps >= LAPS) { this.phase = 'done'; this.won = this.me.laps >= LAPS && this.me.turns >= this.rival.turns; }
  }
}

const F1 = HOUSE.levels.upper;
/** The set on its side table (house.py `television_02`, turned to the couch), and its glass from the table's middle. */
export const SET = { x: -5.5, y: F1 + 0.551, z: -12.6 };
const SCREEN = { w: 0.3, h: 0.24, y: 0.27, dx: -0.132, dz: 0.257, yaw: -Math.PI / 4 };
/** The middle of the glass (villa frame): what the camera looks at while he plays. */
export const GLASS = { x: SET.x + SCREEN.dx, y: SET.y + SCREEN.y, z: SET.z + SCREEN.dz };
const BEST_KEY = 'drivecity.home.arcade.v1';

export class ArcadeScreen {
  /** The race he is playing, or null (the demo, or off). */
  race: ArcadeRace | null = null;
  best = 0;
  private readonly cv = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private readonly mat: THREE.MeshBasicMaterial;
  readonly mesh: THREE.Mesh;
  private t = 0;
  private drawT = 0;
  private again = 0;
  /** Called once when a race ends: won, the time, and whether it is a new best. */
  onResult: ((won: boolean, secs: number, best: boolean) => void) | null = null;

  constructor(private readonly engine: Engine, private readonly house: House, root: THREE.Group) {
    this.cv.width = 320; this.cv.height = 240;
    this.g = this.cv.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.cv);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.userData.keepImage = true;   // drawn again and again: Assets.compact must not let the canvas go
    this.mat = new THREE.MeshBasicMaterial({ map: this.tex });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(SCREEN.w, SCREEN.h), this.mat);
    this.mesh.position.set(GLASS.x, GLASS.y, GLASS.z);
    this.mesh.rotation.y = SCREEN.yaw;
    this.mesh.name = 'home-arcade';
    this.mesh.visible = false;
    root.add(this.mesh);
    try { this.best = Math.max(0, Number(localStorage.getItem(BEST_KEY)) || 0); } catch { /* private mode */ }
  }

  /** He has sat down with the pad: a race from the countdown. */
  start(): void { this.race = new ArcadeRace(); this.again = 0; }
  stop(): void { this.race = null; }

  /** `demo`: someone else is playing (小雨); `gas`: his throttle while he plays. */
  update(dt: number, demo: boolean, gas: boolean): void {
    const on = (demo || !!this.race) && this.house.near;
    this.mesh.visible = on;
    if (!on) return;
    this.mat.color.setScalar(this.house.isNight ? 2.2 * this.house.glow : 1.1);
    this.t += dt;
    const r = this.race;
    if (r) {
      const was = r.phase;
      // (the frame's dt in steps of a sixtieth at most: a long frame must not carry a car through a bend)
      for (let left = Math.min(dt, 0.1); left > 1e-5; left -= 1 / 60) r.step(Math.min(left, 1 / 60), gas);
      if (r.phase === 'done' && was !== 'done') {
        const best = r.won && (!this.best || r.t < this.best);
        if (best) { this.best = r.t; try { localStorage.setItem(BEST_KEY, r.t.toFixed(2)); } catch { /* private mode */ } }
        this.onResult?.(r.won, r.t, best);
        this.again = 1.5;
      }
      // done: the gas again, after a moment, is another race
      if (r.phase === 'done' && (this.again -= dt) <= 0 && gas) this.start();
    }
    this.drawT -= dt;
    if (this.drawT > 0) return;
    this.drawT = r ? 1 / 30 : 1 / (this.engine.lite ? 4 : 8);
    this.draw();
    this.tex.needsUpdate = true;
  }

  private draw(): void {
    const g = this.g, w = 160, h = 120, t = this.t, r = this.race;
    g.setTransform(2, 0, 0, 2, 0, 0);
    // the track: a rounded oval in grey on green, a dashed middle line, the start line at the top
    g.fillStyle = '#2f7a3a'; g.fillRect(0, 0, w, h);
    g.lineCap = 'round'; g.lineJoin = 'round';
    const path = () => { g.beginPath(); g.ellipse(CX, CY, A, B, 0, 0, TAU); };
    g.strokeStyle = '#c8c8c8'; g.lineWidth = 24; path(); g.stroke();
    g.strokeStyle = '#555'; g.lineWidth = 20; path(); g.stroke();
    g.setLineDash([5, 6]); g.strokeStyle = '#ddd'; g.lineWidth = 1; path(); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#fff'; g.fillRect(CX - 2, CY - B - 10, 4, 20);
    const car = (a: number, lane: number, col: string, spin = 0) => {
      // spun out: thrown to the outside of the bend, turning
      const out = spin > 0 ? 9 : 0;
      const x = CX + Math.cos(a) * (A + lane + out), y = CY + Math.sin(a) * (B + lane + out);
      g.save(); g.translate(x, y); g.rotate(a + Math.PI / 2 + (spin > 0 ? spin * 9 : 0));
      g.fillStyle = col; g.fillRect(-3, -5, 6, 10); g.fillStyle = '#222'; g.fillRect(-3, -2, 6, 3);
      g.restore();
    };
    g.font = 'bold 9px monospace'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    const tag = (text: string) => { g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(2, 2, 6 + text.length * 5.5, 13); g.fillStyle = '#ffe14d'; g.fillText(text, 5, 11); };
    if (r) {
      car(r.rival.a, -5, '#3b7bff', r.rival.spin); car(r.me.a, 5, '#ff3b30', r.me.spin);
      tag(`LAP ${Math.min(LAPS, r.me.laps + 1)}/${LAPS}  ${r.phase === 'count' ? '0.0' : r.t.toFixed(1)}`);
      g.textAlign = 'center';
      const big = (text: string, col: string) => { g.font = 'bold 26px monospace'; g.fillStyle = '#000'; g.fillText(text, CX + 1, CY + 10); g.fillStyle = col; g.fillText(text, CX, CY + 9); };
      if (r.phase === 'count') big(String(Math.max(1, Math.ceil(r.t))), '#ffe14d');
      else if (r.phase === 'race' && r.t < 0.7) big('GO', '#7dff6a');
      else if (r.phase === 'done') {
        big(r.won ? 'WIN' : 'LOSE', r.won ? '#7dff6a' : '#ff6a5a');
        g.font = 'bold 9px monospace'; g.fillStyle = '#fff';
        if (this.best) g.fillText(`BEST ${this.best.toFixed(2)}`, CX, CY + 24);
      }
    } else {
      // the demo: two cars a little apart, swapping the lead now and then
      const a1 = t * 1.6, a2 = t * 1.6 + 0.35 * Math.sin(t * 0.4);
      car(a2, -5, '#3b7bff'); car(a1, 5, '#ff3b30');
      tag(`LAP ${1 + Math.floor(a1 / TAU) % 5}/5  ${Math.sin(t * 0.4) < 0 ? '1ST' : '2ND'}`);
    }
    // the old set's scan lines
    g.fillStyle = 'rgba(0,0,0,.18)'; for (let y = 0; y < h; y += 3) g.fillRect(0, y, w, 1);
  }
}
