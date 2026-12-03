import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { CG, groups, type Physics } from '../core/Physics';
import type { HeliInput } from './Heli';

const G = 9.81;
/** 手感（§5.1–5.2，初稿）：米/秒、米/秒²、弧度。 */
export const PLANE = {
  /** 失速、拉得起来、最快（满油门平飞）、省电档最快。满油门滑跑约 100 米抬轮（设计初稿是 300 米：短了长安街上也起得来）。 */
  stall: 25, rotate: 29, top: 72, liteTop: 60,
  /** 满油门的推力、阻力系数（top 时推力 = 阻力）。 */
  thrust: 7.2,
  /** 地上：滚动阻力、刹车、前轮最大转角速率。 */
  roll: 0.25, brake: 5.5, steer: 0.75,
  /** 坡度最大、改平速度；拉杆每秒抬多少航迹角、最陡。 */
  bankMax: 50 * Math.PI / 180, bankRate: 1.6, climbRate: 0.42, gammaMax: 0.42,
  /** 离地多高以上不让再爬。 */
  ceiling: 1200,
  /** 原点（轮子底下）离地。 */
  rest: 0,
  /** 着陆时比这个下沉得快、坡度比这个大就是摔了。 */
  hardSink: 6.5, hardBank: 0.5,
};

/**
 * 小飞机的飞行（2026-12-03，第三批）：街机式，键位和直升机对齐（W/S 油门和刹车、A/D 压坡度、空格拉杆、Shift 推杆），松手自动改平。
 * 状态是空速 `v`、航迹角 `gamma`、航向 `yaw`、坡度 `bank`：推力减阻力减重力沿航迹的分量给加速度；协调转弯（每秒转 g·tanφ/v）；
 * 空速低于失速，机头往下掉（航迹角往下压），推杆加速能改出。刚体和直升机一样不受重力、每步设速度，撞墙是真的碰撞。
 * 地上用射线量出来的地板（`floor`）当跑道：滑跑、前轮转向、刹车；离地要拉杆、过了抬轮速度。
 */
export class PlaneFlight {
  readonly body: RAPIER_NS.RigidBody;
  yaw = 0;
  /** 画面：机头角度（正的是低头，和直升机一样）、坡度。 */
  pitch = 0;
  bank = 0;
  alt = 0;
  landed = true;
  falling = false;
  impact = 0;
  top = PLANE.top;
  /** 油门 0–1、空速、航迹角。 */
  throttle = 0;
  v = 0;
  gamma = 0;
  stalled = false;
  readonly vel = new THREE.Vector3();
  private set = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private static readonly Y = new THREE.Vector3(0, 1, 0);

  constructor(private physics: Physics, x: number, y: number, z: number, yaw: number) {
    const { R, world } = physics;
    this.yaw = yaw;
    this.q.setFromAxisAngle(PlaneFlight.Y, yaw);
    this.body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, y, z).setRotation(this.q).setGravityScale(0)
      .lockRotations().setCcdEnabled(true).setCanSleep(false));
    const g = groups(CG.CAR, CG.WORLD | CG.CAR | CG.PROP);
    world.createCollider(R.ColliderDesc.ball(0.75).setTranslation(0, 1.35, 1.0).setDensity(300).setCollisionGroups(g).setFriction(0.3), this.body);
    world.createCollider(R.ColliderDesc.ball(0.6).setTranslation(0, 1.45, -2.2).setDensity(100).setCollisionGroups(g).setFriction(0.3), this.body);
    // 翼尖（擦到墙也算撞）
    world.createCollider(R.ColliderDesc.ball(0.35).setTranslation(4.6, 2.3, 0.55).setDensity(20).setCollisionGroups(g), this.body);
    world.createCollider(R.ColliderDesc.ball(0.35).setTranslation(-4.6, 2.3, 0.55).setDensity(20).setCollisionGroups(g), this.body);
  }

  dispose(): void { this.physics.world.removeRigidBody(this.body); }

  place(x: number, y: number, z: number, yaw: number): void {
    this.yaw = yaw; this.v = 0; this.gamma = 0; this.bank = 0; this.throttle = 0;
    this.body.setTranslation({ x, y, z }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.set.set(0, 0, 0); this.vel.set(0, 0, 0);
    this.landed = true; this.falling = false;
  }

  step(dt: number, inp: HeliInput | null, floor: number, cap: number): void {
    const lv = this.body.linvel(), p = this.body.translation();
    this.impact = Math.hypot(this.set.x - lv.x, this.set.y - lv.y, this.set.z - lv.z);
    // 撞掉的速度从空速里扣（只扣不加：物理把机身从墙里推出来的那点速度不算）
    if (this.impact > 1) this.v = Math.max(0, Math.min(this.v, lv.x * Math.sin(this.yaw) + lv.z * Math.cos(this.yaw)));
    this.alt = p.y - floor - PLANE.rest;
    const ground = this.alt < 0.15 && this.gamma <= 0.001;
    const fwd = inp?.fwd ?? 0, turn = inp?.turn ?? 0, lift = inp?.lift ?? 0;
    // 油门：空中 W 推上去、S 收回来，松手停在那儿；地上按住 W 才有（松手回怠速，S 是刹车），滑行好控制
    if (!inp) this.throttle = Math.max(0, this.throttle - dt);
    else if (fwd > 0) this.throttle = Math.min(1, this.throttle + dt * 0.9 * fwd);
    else if (ground) this.throttle = Math.max(0, this.throttle - dt * (fwd < 0 ? 3 : 1.5));
    else if (fwd < 0) this.throttle = Math.max(0, this.throttle + dt * 0.9 * fwd);
    const top = Math.min(this.top, cap === Infinity ? this.top : Math.max(cap, PLANE.stall + 8));
    const drag = PLANE.thrust / (top * top);
    if (this.falling) {
      this.bank += dt * 1.4;
      this.gamma = Math.max(-1.2, this.gamma - dt * 0.8);
      this.v += (-G * Math.sin(this.gamma) - drag * this.v * this.v) * dt;
    } else if (ground) {
      // 滑跑：油门推、阻力、刹车；前轮转向；过了抬轮速度拉杆离地
      let a = this.throttle * PLANE.thrust - drag * this.v * this.v - PLANE.roll * Math.sign(this.v);
      if (fwd < 0 || !inp) a -= PLANE.brake * Math.sign(this.v) * (fwd < 0 ? -fwd : 1);
      const v0 = this.v;
      this.v += a * dt;
      if (Math.sign(this.v) !== Math.sign(v0) && v0 !== 0 && this.throttle < 0.05) this.v = 0;
      if (Math.abs(this.v) < 0.05 && this.throttle < 0.05) this.v = 0;
      this.yaw += -turn * PLANE.steer * Math.min(1, Math.abs(this.v) / 6) * dt * Math.sign(this.v || 1);
      this.bank *= 1 - Math.min(1, dt * 6);
      this.gamma = 0;
      if (lift > 0 && this.v > PLANE.rotate) this.gamma = 0.05;
      this.stalled = false;
    } else {
      // 空中
      this.stalled = this.v < PLANE.stall;
      const want = this.stalled ? 0 : turn * PLANE.bankMax;
      this.bank += THREE.MathUtils.clamp(want - this.bank, -PLANE.bankRate * dt, PLANE.bankRate * dt);
      const lim = Math.min(1, (this.v - PLANE.stall * 0.8) / 15);
      // 贴着跑道、油门收了：慢慢沉下去接地（不用推杆去「砸」跑道）
      const settle = this.alt < 4 && this.throttle < 0.35 && lift <= 0;
      if (this.stalled) this.gamma -= dt * 0.55;
      else if (lift !== 0) this.gamma += lift * PLANE.climbRate * Math.max(0.2, lim) * dt;
      else if (settle) this.gamma += (-0.035 - this.gamma) * Math.min(1, dt * 2);
      else this.gamma -= THREE.MathUtils.clamp(this.gamma, -0.25 * dt, 0.25 * dt);
      // 转弯掉高度：坡度大的时候航迹往下一点
      this.gamma -= (1 / Math.cos(this.bank) - 1) * 0.08 * dt;
      this.gamma = THREE.MathUtils.clamp(this.gamma, -0.7, PLANE.gammaMax * Math.max(0.3, lim));
      if (this.alt > PLANE.ceiling) this.gamma = Math.min(this.gamma, -0.02);
      this.v += (this.throttle * PLANE.thrust - drag * this.v * this.v - G * Math.sin(this.gamma)) * dt;
      this.v = Math.max(0, this.v);
      this.yaw += -G * Math.tan(this.bank) / Math.max(15, this.v) * dt;
    }
    const cg = Math.cos(this.gamma);
    this.vel.set(Math.sin(this.yaw) * cg * this.v, Math.sin(this.gamma) * this.v, Math.cos(this.yaw) * cg * this.v);
    // 失速了再往下掉一点（升力不够）
    if (this.stalled && !ground) this.vel.y -= Math.min(8, (PLANE.stall - this.v) * 0.6);
    // 着陆
    const next = p.y + this.vel.y * dt;
    if ((next <= floor + PLANE.rest && this.vel.y <= 0) || (ground && this.gamma <= 0)) {
      if (!ground && !this.falling && (this.vel.y < -PLANE.hardSink || Math.abs(this.bank) > PLANE.hardBank)) this.impact = Math.max(this.impact, 20);
      this.vel.y = 0; this.gamma = 0;
      if (Math.abs(p.y - floor - PLANE.rest) > 0.02) this.body.setTranslation({ x: p.x, y: floor + PLANE.rest, z: p.z }, true);
      this.landed = true;
    } else this.landed = this.alt < 0.15;
    this.body.setLinvel(this.vel, true);
    this.set.copy(this.vel);
    this.q.setFromAxisAngle(PlaneFlight.Y, this.yaw);
    this.body.setRotation(this.q, true);
    // 画面：机头 = 航迹角 + 迎角（慢的时候抬得多）；地上前三点放平
    const aoa = this.landed ? 0 : THREE.MathUtils.clamp(0.06 * (40 / Math.max(20, this.v)) ** 2, 0, 0.3);
    this.pitch += (-(this.gamma + aoa) - this.pitch) * Math.min(1, dt * 5);
  }
}
