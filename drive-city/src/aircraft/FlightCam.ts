import * as THREE from 'three';
import type { Engine } from '../core/Engine';
import { CG, groups } from '../core/Physics';

export type FlightView = 'chase' | 'far' | 'cockpit' | 'down';
export const VIEWS: readonly FlightView[] = ['chase', 'far', 'cockpit', 'down'];

/** 每种镜头：离多远、高多少、往下看多少（弧度）、视角。 */
const RIG: Record<FlightView, { d: number; h: number; pitch: number; fov: number }> = {
  chase: { d: 17, h: 4.5, pitch: 0.16, fov: 62 },
  far: { d: 36, h: 10, pitch: 0.24, fov: 58 },
  cockpit: { d: 0, h: 0, pitch: 0.08, fov: 72 },
  down: { d: 9, h: 26, pitch: 1.2, fov: 60 },
};

/**
 * 飞行镜头（§4.6）：跟在机尾后面（比开车远一倍）、远景、座舱、朝下看；V 切换。鼠标和右半屏拖动环视，松手几秒后回到正后方。
 * 离地近时压低一点、多看点地面。镜头和机身之间有墙就拉近（射线）。
 */
export class FlightCam {
  view: FlightView = 'chase';
  private yaw = 0;
  private orbit = 0;
  private tilt = 0;
  private idle = 0;
  private at = new THREE.Vector3();
  private look = new THREE.Vector3();
  private first = true;
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private want = new THREE.Vector3();
  private dir = new THREE.Vector3();
  private from = { x: 0, y: 0, z: 0 };
  /** 跟着的东西（机身原点、朝向、坡度、离地高度）。 */
  target = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, bank: 0, alt: 0, speed: 0, vx: 0, vy: 0, vz: 0 };

  constructor(private engine: Engine) {}

  snap(): void { this.first = true; }

  cycle(): FlightView {
    this.view = VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length];
    this.first = true;
    return this.view;
  }

  readonly update = (cam: THREE.PerspectiveCamera, dt: number): void => {
    const s = this.engine.input.state, t = this.target, r = RIG[this.view];
    // 环视
    if (s.lookDX || s.lookDY) { this.orbit -= s.lookDX * 0.0045; this.tilt = THREE.MathUtils.clamp(this.tilt + s.lookDY * 0.003, -0.5, 1.1); this.idle = 0; }
    else if ((this.idle += dt) > 2.5) { this.orbit *= 1 - Math.min(1, dt * 1.5); this.tilt *= 1 - Math.min(1, dt * 1.5); }
    let dy = t.yaw - this.yaw; dy -= Math.round(dy / (Math.PI * 2)) * Math.PI * 2;
    this.yaw = this.first ? t.yaw : this.yaw + dy * Math.min(1, dt * (this.view === 'cockpit' ? 12 : 2.6));
    const yaw = this.yaw + this.orbit;
    if (this.view === 'cockpit') {
      this.q.setFromEuler(this.e.set(t.pitch, t.yaw, t.bank, 'YXZ'));
      this.at.set(0, 1.55, 1.55).applyQuaternion(this.q).add(t);
      cam.position.copy(this.at);
      cam.quaternion.setFromEuler(this.e.set(-t.pitch * 0.6 - r.pitch - this.tilt * 0.6, t.yaw + Math.PI + this.orbit, 0, 'YXZ'));
    } else {
      // 离地近时压低一点、往下看（落地看得见地面）
      const low = THREE.MathUtils.clamp(1 - t.alt / 25, 0, 1);
      const pitch = r.pitch + this.tilt + (this.view === 'down' ? 0 : low * 0.12);
      const d = r.d * (this.view === 'chase' ? 1 + Math.min(0.2, t.speed / 250) : 1);
      const hx = Math.sin(yaw), hz = Math.cos(yaw);
      const want = this.want.set(t.x - hx * d * Math.cos(pitch * 0.5), t.y + 2 + r.h + Math.sin(pitch) * d * 0.4, t.z - hz * d * Math.cos(pitch * 0.5));
      if (this.view === 'down') want.set(t.x - hx * r.d, t.y + r.h, t.z - hz * r.d);
      // 墙挡住就拉近
      const from = this.from; from.x = t.x; from.y = t.y + 2.2; from.z = t.z;
      const dir = this.dir.set(want.x - from.x, want.y - from.y, want.z - from.z);
      const len = dir.length();
      if (len > 0.1) {
        dir.divideScalar(len);
        const hit = this.engine.physics.raycast(from, dir, len, groups(CG.PED, CG.WORLD), true);
        if (hit) want.set(from.x, from.y, from.z).addScaledVector(dir, Math.max(2.5, hit.distance - 0.6));
      }
      // 跟着机身走（速度先算进去，快的时候不拖在后面），剩下的差慢慢收
      this.at.x += t.vx * dt; this.at.y += t.vy * dt; this.at.z += t.vz * dt;
      if (this.first) this.at.copy(want);
      else this.at.lerp(want, Math.min(1, dt * 5));
      cam.position.copy(this.at);
      this.look.set(t.x + Math.sin(t.yaw) * (this.view === 'down' ? 6 : 4), t.y + (this.view === 'down' ? -6 : 2.2), t.z + Math.cos(t.yaw) * (this.view === 'down' ? 6 : 4));
      cam.lookAt(this.look);
      if (this.tilt && this.view !== 'down') cam.rotateX(-this.tilt * 0.4);
    }
    this.first = false;
    if (cam.fov !== r.fov) { cam.fov += (r.fov - cam.fov) * Math.min(1, dt * 4); if (Math.abs(cam.fov - r.fov) < 0.05) cam.fov = r.fov; cam.updateProjectionMatrix(); }
  };
}
