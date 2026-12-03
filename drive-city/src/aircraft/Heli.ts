import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import { CG, groups, type Physics } from '../core/Physics';

/** 手感（docs/flight-design.md §4.3）：米/秒、米/秒²、弧度/秒。 */
export const HELI = {
  top: 55, back: 12, up: 12, down: 10,
  /** 往前加速、松手和反向的减速、侧滑收掉。 */
  acc: 9, dec: 17, side: 14,
  /** 升降的加速度。 */
  vacc: 14,
  /** 悬停时每秒转多少、全速时多少。 */
  yawHover: 70 * Math.PI / 180, yawFast: 30 * Math.PI / 180,
  /** 离地多高以上不让再升（离地面或楼顶）。 */
  ceiling: 600,
};

export interface HeliInput { fwd: number; turn: number; lift: number }

/**
 * 直升机的飞行（2026-12-03，§4.3）：Rapier 动力学刚体，不受重力，转动锁死（机身的俯仰和坡度只是画面），每步朝「想要的速度」加速度有上限地
 * 推过去——所以撞上墙是真的碰撞，速度被吃掉多少就是撞得多重（`impact`）。原点在滑橇底下。
 *
 * 地板（`floor`，世界高度）由外面给：脚下的地面、桥、楼顶（`Roofs`）、停机坪。离地 20 米以内下降自动放慢，贴地时钉住不弹。
 */
export class HeliFlight {
  readonly body: RAPIER_NS.RigidBody;
  yaw = 0;
  yawRate = 0;
  /** 离地面（`floor`）多高。 */
  alt = 0;
  /** 着地（滑橇贴在地板上、几乎不动）。 */
  landed = true;
  /** 失控掉下去了。 */
  falling = false;
  /** 这一步撞掉的速度（米/秒）。 */
  impact = 0;
  /** 画面：机头低多少、坡度（弧度）。 */
  pitch = 0;
  bank = 0;
  /** 最快（省电档 40）。 */
  top = HELI.top;
  readonly vel = new THREE.Vector3();
  private set = new THREE.Vector3();
  private fwdAcc = 0;
  private q = new THREE.Quaternion();
  private static readonly Y = new THREE.Vector3(0, 1, 0);

  constructor(private physics: Physics, x: number, y: number, z: number, yaw: number) {
    const { R, world } = physics;
    this.yaw = yaw;
    this.q.setFromAxisAngle(HeliFlight.Y, yaw);
    this.body = world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(x, y, z).setRotation(this.q).setGravityScale(0)
      .lockRotations().setCcdEnabled(true).setLinearDamping(0).setCanSleep(false));
    const g = groups(CG.CAR, CG.WORLD | CG.CAR | CG.PROP);
    // 座舱一个球、尾梁一个小球（离地 0.2 米起：贴地时不和地面碰撞，地板由 `floor` 管）
    world.createCollider(R.ColliderDesc.ball(1.4).setTranslation(0, 1.6, 0.4).setDensity(180).setCollisionGroups(g).setFriction(0.3).setRestitution(0.1), this.body);
    world.createCollider(R.ColliderDesc.ball(0.55).setTranslation(0, 1.9, -5.2).setDensity(60).setCollisionGroups(g).setFriction(0.3), this.body);
  }

  get pos(): RAPIER_NS.Vector { return this.body.translation(); }

  dispose(): void { this.physics.world.removeRigidBody(this.body); }

  /** 放到 (x, y, z)，朝 yaw，停住。 */
  place(x: number, y: number, z: number, yaw: number): void {
    this.yaw = yaw; this.yawRate = 0;
    this.body.setTranslation({ x, y, z }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.set.set(0, 0, 0); this.vel.set(0, 0, 0);
    this.landed = true; this.falling = false;
    this.q.setFromAxisAngle(HeliFlight.Y, yaw);
    this.body.setRotation(this.q, true);
  }

  /**
   * 一个固定步。`floor`：脚下能落的地方的世界高度；`cap`：这一步最快多少（前面的地图还没来时限速）；`inp` null 是没人开（旋翼停着、
   * 原地不动）。
   */
  step(dt: number, inp: HeliInput | null, floor: number, cap: number): void {
    const lv = this.body.linvel(), p = this.body.translation();
    // 撞掉的速度：上一步设的和物理算完的差
    this.impact = Math.hypot(this.set.x - lv.x, this.set.y - lv.y, this.set.z - lv.z);
    this.vel.set(lv.x, lv.y, lv.z);
    // 物理把机身从墙里推出来会多出速度：不比上一步设的快
    const was = this.set.length(), now = this.vel.length();
    if (now > was + 0.5) this.vel.multiplyScalar((was + 0.5) / now);
    this.alt = p.y - floor;
    const v = this.vel;
    if (this.falling) {
      // 失控：打转、往下掉
      this.yawRate = 3.2;
      this.yaw += this.yawRate * dt;
      v.x *= 1 - dt * 0.4; v.z *= 1 - dt * 0.4; v.y -= 9.81 * dt;
      this.finish(dt, p.y, floor);
      return;
    }
    const sp = Math.hypot(v.x, v.z);
    if (!inp) {
      // 没人：落着不动（在空中就慢慢落下去）
      v.x = v.z = 0;
      v.y = this.alt > 0.05 ? Math.max(-4, v.y - 6 * dt) : 0;
      this.yawRate = 0;
      this.finish(dt, p.y, floor);
      return;
    }
    // 转向：悬停快、全速慢
    const want = -inp.turn * THREE.MathUtils.lerp(HELI.yawHover, HELI.yawFast, Math.min(1, sp / this.top));
    this.yawRate += (want - this.yawRate) * Math.min(1, dt * 5);
    if (this.landed && inp.lift <= 0 && inp.fwd === 0) this.yawRate = 0;
    this.yaw += this.yawRate * dt;
    const hx = Math.sin(this.yaw), hz = Math.cos(this.yaw);
    let s = v.x * hx + v.z * hz, l = v.x * hz - v.z * hx;
    // 前后
    const top = Math.min(this.top, cap);
    const target = inp.fwd > 0 ? inp.fwd * top : inp.fwd * HELI.back;
    const grounded = this.alt < 0.6;
    const tgt = grounded && inp.lift <= 0 ? 0 : target;
    const sameWay = tgt !== 0 && Math.sign(tgt) === Math.sign(s || tgt) && Math.abs(tgt) > Math.abs(s);
    const a = (sameWay ? HELI.acc : HELI.dec) * dt;
    const s0 = s;
    s += THREE.MathUtils.clamp(tgt - s, -a, a);
    this.fwdAcc += ((s - s0) / dt - this.fwdAcc) * Math.min(1, dt * 4);
    // 侧滑收掉（转弯是「刻」出来的）
    l -= THREE.MathUtils.clamp(l, -HELI.side * dt, HELI.side * dt);
    // 升降：W 在地上时自己带一点升力，离开地面
    let vy = inp.lift > 0 ? inp.lift * HELI.up : inp.lift < 0 ? inp.lift * HELI.down : 0;
    if (grounded && inp.fwd > 0.1 && inp.lift >= 0) vy = Math.max(vy, 4);
    if (vy < 0 && this.alt < 20) vy = Math.max(vy, -Math.max(1.2, this.alt * 0.55));
    if (this.alt > HELI.ceiling) vy = Math.min(vy, -(this.alt - HELI.ceiling));
    v.y += THREE.MathUtils.clamp(vy - v.y, -HELI.vacc * dt, HELI.vacc * dt);
    v.x = hx * s + hz * l; v.z = hz * s - hx * l;
    // 画面：机头随速度往下压、加速时更低；转弯带坡度
    this.pitch += (THREE.MathUtils.clamp(s / HELI.top * 0.16 + this.fwdAcc * 0.012, -0.22, 0.3) - this.pitch) * Math.min(1, dt * 3);
    this.bank += (THREE.MathUtils.clamp(-this.yawRate * Math.max(4, s) * 0.022, -0.52, 0.52) - this.bank) * Math.min(1, dt * 3);
    this.finish(dt, p.y, floor);
  }

  private finish(dt: number, y: number, floor: number): void {
    const v = this.vel;
    // 贴着地板：钉住，不弹
    const next = y + v.y * dt;
    if (next <= floor + 0.02 && v.y <= 0) {
      v.y = 0;
      if (y < floor - 0.02 || y > floor + 0.02) this.body.setTranslation({ x: this.body.translation().x, y: floor, z: this.body.translation().z }, true);
      this.landed = Math.hypot(v.x, v.z) < 1.5;
    } else this.landed = false;
    this.body.setLinvel(v, true);
    this.set.copy(v);
    this.q.setFromAxisAngle(HeliFlight.Y, this.yaw);
    this.body.setRotation(this.q, true);
    if (this.landed) { this.pitch *= 1 - Math.min(1, dt * 4); this.bank *= 1 - Math.min(1, dt * 4); }
  }
}
