import * as THREE from 'three';
import type { Engine } from '../core/Engine';
import { t } from '../core/I18n';
import type { HudApi, PlayerApi } from '../game/Contracts';
import { C, F, css, el } from '../ui/theme';
import { SWEET, THREE_PT, made, shotResult, sweepSecs, tolerance, type Shot } from './HoopRules';

/**
 * 院子里的篮球架能投篮（2026-12-02，「给摆设加互动」）。球架在回车场东头（scripts/blender/home/house.py：立柱在
 * x -13、z -0.6，篮板朝西，篮筐中心 (-14.185, 3.05, -0.6)），人站在它西边的场地上。
 *
 * 按 F 举球瞄准：屏幕下方一条力度条，游标来回走，中间偏右一段是「准」；再按 F 出手。离得越远游标走得越快、准的那段越窄，
 * 过了三分线（6.75 米）算 3 分。停在准的那段：空心入网；差一点：砸框，一半进；再偏：短了砸前沿，或者大了砸板。
 * 连中的个数和总分记在屏幕上，最多连中存在 `drivecity.home.hoops.v1`。
 * 球是个画了纹路的橙色球，飞行是一条抛物线，落地自己弹几下，再滚回球架下。位置都是别墅的本地坐标。
 */
const RING = { x: -14.185, y: 3.05, z: -0.6 }, BALL_R = 0.12, REST = { x: -13.6, z: 0.35 };
/** Where a shot may be taken from: on the court west of the hoop, this far from the ring. */
const NEAR = 1.6, FAR = 11;
const BEST_KEY = 'drivecity.home.hoops.v1';

css(`
.home-meter{position:fixed;left:50%;bottom:36vh;transform:translateX(-50%);z-index:30;width:min(320px,70vw);font-family:${F.ui};color:${C.paper};text-align:center;pointer-events:none}
.home-meter[hidden]{display:none}
.home-meter .bar{position:relative;height:16px;border-radius:8px;background:${C.inkGlass};border:1px solid ${C.line};overflow:hidden}
.home-meter .ok{position:absolute;top:0;bottom:0;background:rgba(80,200,110,.55)}
.home-meter .m{position:absolute;top:-2px;bottom:-2px;width:4px;margin-left:-2px;border-radius:2px;background:${C.yellow};box-shadow:0 0 8px ${C.yellow}}
.home-meter .s{margin-top:6px;font:700 13px/1.3 ${F.ui};text-shadow:0 1px 3px #000}
`);

function ballTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 128; c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#d9722a'; g.fillRect(0, 0, 128, 64);
  g.strokeStyle = '#2a1608'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(0, 32); g.lineTo(128, 32); g.stroke();
  for (const x of [0, 64, 128]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 64); g.stroke(); }
  for (const x of [32, 96]) { g.beginPath(); g.ellipse(x, 32, 18, 30, 0, 0, Math.PI * 2); g.stroke(); }
  const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace;
  return tx;
}

export class Hoop {
  /** Holding the ball, the meter running. */
  aiming = false;
  score = 0; streak = 0; best = 0; shots = 0;
  private readonly ball: THREE.Mesh;
  private readonly pos = new THREE.Vector3(REST.x, BALL_R + 0.03, REST.z);
  private readonly vel = new THREE.Vector3();
  /** 'rest' under the hoop, 'held', 'fly' along its arc to `to`, 'loose' bouncing, 'home' rolling back. */
  private state: 'rest' | 'held' | 'fly' | 'loose' | 'home' = 'rest';
  private from = new THREE.Vector3(); private to = new THREE.Vector3();
  private u = 0; private T = 1; private lift = 1; private looseT = 0;
  private shot: Shot = 'swish'; private dist = 0; private meterT = 0;
  private at = { x: 0, y: 0, z: 0, yaw: 0 };
  private cheer = 0;
  /** A sound at a place (villa frame): the net, the ring, the board, the ball on the court (audio/HomeSounds.ts). */
  onSound: ((kind: 'swish' | 'rim' | 'board' | 'bounce', x: number, y: number, z: number, v: number) => void) | null = null;
  private readonly net: THREE.LineSegments;
  private readonly root: HTMLDivElement; private readonly ok: HTMLDivElement; private readonly mark: HTMLDivElement; private readonly line: HTMLDivElement;

  constructor(private readonly engine: Engine, private readonly group: THREE.Group, private readonly ax: number, private readonly az: number) {
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(BALL_R, 18, 12), new THREE.MeshStandardMaterial({ map: ballTexture(), roughness: 0.85 }));
    this.ball.name = 'home-basketball';
    this.ball.castShadow = true;
    this.ball.position.copy(this.pos);
    group.add(this.ball);
    // a net under the ring (the file's hoop is a bare square of bar): twelve strands and two hoops of cord
    const net: number[] = [], R0 = 0.22, R1 = 0.13, H = 0.4, N = 12;
    for (let i = 0; i < N; i++) {
      const a0 = i / N * Math.PI * 2, a1 = (i + 1) / N * Math.PI * 2, am = (a0 + a1) / 2, Rm = (R0 + R1) / 2;
      // a zigzag: top to the middle half a step round, the middle to the bottom
      net.push(Math.cos(a0) * R0, 0, Math.sin(a0) * R0, Math.cos(am) * Rm, -H / 2, Math.sin(am) * Rm, Math.cos(a1) * R0, 0, Math.sin(a1) * R0, Math.cos(am) * Rm, -H / 2, Math.sin(am) * Rm);
      net.push(Math.cos(am) * Rm, -H / 2, Math.sin(am) * Rm, Math.cos(a0) * R1, -H, Math.sin(a0) * R1, Math.cos(am) * Rm, -H / 2, Math.sin(am) * Rm, Math.cos(a1) * R1, -H, Math.sin(a1) * R1);
      net.push(Math.cos(a0) * R1, -H, Math.sin(a0) * R1, Math.cos(a1) * R1, -H, Math.sin(a1) * R1);
    }
    const ng = new THREE.BufferGeometry(); ng.setAttribute('position', new THREE.Float32BufferAttribute(net, 3));
    const lines = new THREE.LineSegments(ng, new THREE.LineBasicMaterial({ color: 0xe8e8e2 }));
    lines.position.set(RING.x, RING.y - 0.01, RING.z); lines.name = 'home-hoop-net';
    this.net = lines; group.add(lines);
    const root = this.root = el('div', 'home-meter', document.body); root.hidden = true;
    const bar = el('div', 'bar', root);
    this.ok = el('div', 'ok', bar); this.mark = el('div', 'm', bar);
    this.line = el('div', 's', root);
    try { this.best = Math.max(0, Math.floor(Number(localStorage.getItem(BEST_KEY)) || 0)); } catch { /* private mode */ }
  }

  private get player(): PlayerApi | undefined { return this.engine.get<PlayerApi>('player'); }
  private meter(): number { const p = (this.meterT / sweepSecs(this.dist)) % 2; return p < 1 ? p : 2 - p; }

  /** Every frame at home. Offers the shot from the court; runs the meter, the ball's flight and its bounces. */
  update(dt: number, visible: boolean): void {
    this.ball.visible = this.net.visible = visible;
    const pl = this.player, f = pl?.foot;
    if (this.aiming) {
      // taken out of it by something else (a cutscene, a fast travel): the ball drops
      if (!pl?.riding) { this.aiming = false; this.root.hidden = true; this.drop(); }
      else {
        this.meterT += dt;
        const m = this.meter(), tol = tolerance(this.dist);
        this.ok.style.left = `${(SWEET - tol) * 100}%`; this.ok.style.width = `${tol * 200}%`;
        this.mark.style.left = `${m * 100}%`;
        this.pos.set(this.at.x - this.ax + Math.sin(this.at.yaw) * 0.32, this.at.y + 1.5, this.at.z - this.az + Math.cos(this.at.yaw) * 0.32);
        pl.offer?.({ x: this.at.x, z: this.at.z, r: 9, label: t('home.hoop.release'), riding: true, use: () => this.release() });
      }
    } else if (pl && f && !pl.riding && pl.mode === 'onfoot' && visible && this.state !== 'fly' && f.pos.y < 1) {
      const x = f.pos.x - this.ax, z = f.pos.z - this.az, d = Math.hypot(x - RING.x, z - RING.z);
      if (x < RING.x - 0.9 && d > NEAR && d < FAR && z > -3.7 && z < 2.6) {
        pl.offer?.({ x: f.pos.x, z: f.pos.z, r: 1, label: t('home.hoop.shoot'), kind: 'hoop', use: () => this.aim(d) });
      }
    }
    // after the release: a moment with the arms up, then on his feet again
    if (this.cheer > 0 && (this.cheer -= dt) <= 0 && pl?.riding) { pl.setPose?.(null); pl.setRiding(null, this.at); }
    if (this.state === 'fly') {
      this.u += dt / this.T;
      const u = Math.min(1, this.u);
      this.pos.lerpVectors(this.from, this.to, u);
      this.pos.y += 4 * this.lift * u * (1 - u);
      if (this.u >= 1) this.land();
    } else if (this.state === 'loose') {
      this.looseT += dt;
      this.vel.y -= 9.81 * dt;
      this.pos.addScaledVector(this.vel, dt);
      const floor = BALL_R + 0.03;
      if (this.pos.y < floor) {
        if (this.vel.y < -1.2) this.onSound?.('bounce', this.pos.x, this.pos.y, this.pos.z, Math.min(1, -this.vel.y / 6));
        this.pos.y = floor; this.vel.y = this.vel.y < -1.2 ? -this.vel.y * 0.55 : 0; this.vel.x *= 0.8; this.vel.z *= 0.8;
      }
      if (this.looseT > 2.6) this.state = 'home';
    } else if (this.state === 'home') {
      const dx = REST.x - this.pos.x, dz = REST.z - this.pos.z, d = Math.hypot(dx, dz);
      const step = Math.min(d, 6 * dt);
      if (d > 0.02) { this.pos.x += dx / d * step; this.pos.z += dz / d * step; this.ball.rotation.z -= step / BALL_R; }
      else this.state = 'rest';
      this.pos.y = BALL_R + 0.03;
    }
    if (this.state === 'fly' || this.state === 'loose') { this.ball.rotation.x += dt * 9; }
    this.ball.position.copy(this.pos);
  }

  private aim(dist: number): void {
    const pl = this.player, f = pl?.foot;
    if (!pl || !f || this.aiming) return;
    const yaw = Math.atan2(this.ax + RING.x - f.pos.x, this.az + RING.z - f.pos.z);
    this.at = { x: f.pos.x, y: f.pos.y, z: f.pos.z, yaw };
    pl.setRiding({ pos: new THREE.Vector3(f.pos.x, f.pos.y, f.pos.z), yaw });
    pl.setPose?.('photo', 0);
    this.aiming = true; this.state = 'held'; this.dist = dist; this.meterT = 0; this.cheer = 0;
    this.line.textContent = t(dist >= THREE_PT ? 'home.hoop.aim3' : 'home.hoop.aim2', { d: dist.toFixed(1) });
    this.root.hidden = false;
  }

  private release(): void {
    const pl = this.player;
    if (!this.aiming || !pl) return;
    this.aiming = false; this.root.hidden = true;
    this.shot = shotResult(this.meter(), this.dist, Math.random());
    pl.setPose?.('cheer', 0);
    this.cheer = 0.55;
    // the arc: from over his head to the ring (or short of it, or onto the board)
    this.from.copy(this.pos); this.from.y += 0.35;
    const dir = new THREE.Vector3(RING.x - this.from.x, 0, RING.z - this.from.z).normalize();
    this.to.set(RING.x, RING.y + 0.05, RING.z);
    if (this.shot === 'short') this.to.addScaledVector(dir, -0.42).setY(RING.y - 0.25);
    else if (this.shot === 'long') this.to.addScaledVector(dir, 0.24).setY(RING.y + 0.45);
    else if (this.shot !== 'swish') this.to.addScaledVector(dir, -0.2);
    this.T = 0.75 + 0.06 * this.dist;
    this.lift = 1.3 + 0.1 * this.dist;
    this.u = 0; this.state = 'fly';
  }

  /** The ball has reached the ring (or missed it): the score, and where it goes from there. */
  private land(): void {
    const hud = this.engine.get<HudApi>('hud'), s = this.shot, three = this.dist >= THREE_PT;
    const back = new THREE.Vector3(this.from.x - this.to.x, 0, this.from.z - this.to.z).normalize();
    this.shots++;
    if (made(s)) {
      const pts = three ? 3 : 2;
      this.score += pts; this.streak++;
      if (this.streak > this.best) { this.best = this.streak; try { localStorage.setItem(BEST_KEY, String(this.best)); } catch { /* private mode */ } }
      this.pos.set(RING.x, RING.y - 0.1, RING.z);
      this.vel.set(back.x * 0.6, -2.5, back.z * 0.6);
      if (s === 'rimIn') this.onSound?.('rim', RING.x, RING.y, RING.z, 0.7);
      this.onSound?.('swish', RING.x, RING.y - 0.2, RING.z, 1);
      hud?.toast(t(s === 'swish' ? 'home.hoop.swish' : 'home.hoop.rimIn', { pts, n: this.streak, score: this.score }), 2.4);
    } else {
      this.streak = 0;
      const side = (Math.random() - 0.5) * 3;
      if (s === 'long') this.vel.set(back.x * 3.2 - back.z * side * 0.3, 0.5, back.z * 3.2 + back.x * side * 0.3);
      else this.vel.set(back.x * 1.8 - back.z * side, 2.6, back.z * 1.8 + back.x * side);
      // short: off the front of the ring; long: off the board (behind the ring)
      this.onSound?.(s === 'long' ? 'board' : 'rim', this.pos.x, this.pos.y, this.pos.z, s === 'rimOut' ? 0.8 : 1);
      hud?.toast(t(s === 'rimOut' ? 'home.hoop.rimOut' : s === 'short' ? 'home.hoop.short' : 'home.hoop.long', { score: this.score }), 2.2);
    }
    this.state = 'loose'; this.looseT = 0;
  }

  private drop(): void { this.vel.set(0, 0, 0); this.state = 'loose'; this.looseT = 1.6; }
}
