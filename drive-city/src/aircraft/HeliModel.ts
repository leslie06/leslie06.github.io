import * as THREE from 'three';
import { late } from '../core/Late';
import { group, type HeliModel } from '../police/Heli';

/** 民用涂装：白机身、橙红条（police 的蓝换掉），旋翼和尾桨照旧。 */
const CIVIL: Record<string, string> = { white: '#f1f1ee', blue: '#d4471c', dark: '#1b1d20', grey: '#8a8e92', glass: '#0d1a24' };
/** 自己买的那架：深蓝机身、金条。 */
const OWNED: Record<string, string> = { white: '#1d2a44', blue: '#d9a53a', dark: '#141518', grey: '#9a9ea2', glass: '#0d1a24' };

/** 警用的「警察 POLICE」字是贴在尾梁两侧 |x| = 0.305 / 0.205 的平面三角形（scripts/blender/vehicles/heli.py `lettering`）：去掉。 */
const lettering = (mat: string, p: readonly number[], i: readonly number[], t: number): boolean => {
  if (mat !== 'blue') return true;
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < 3; j++) { const x = Math.abs(p[i[t + j] * 3] / 1000); lo = Math.min(lo, x); hi = Math.max(hi, x); }
  return !(hi - lo < 0.004 && (Math.abs(lo - 0.305) < 0.004 || Math.abs(lo - 0.205) < 0.004));
};

interface Geos { hull: THREE.BufferGeometry; glass: THREE.BufferGeometry | null; rotor: THREE.BufferGeometry; fan: THREE.BufferGeometry }
const cache = new Map<string, Promise<Geos>>();
function geos(livery: 'civil' | 'owned'): Promise<Geos> {
  let p = cache.get(livery);
  if (!p) {
    p = new Promise<Geos>((res) => {
      void late(() => import('../police/heli.json'), (m) => {
        const model = m.default as unknown as HeliModel, col = livery === 'owned' ? OWNED : CIVIL;
        const hull = group(model, 'hull', 0, 0, 0, col, lettering);
        res({ hull: hull.paint, glass: hull.glass, rotor: group(model, 'rotor', 0, -2.85, 0, col).paint, fan: group(model, 'fan', 0, -2.25, 6.05, col).paint });
      });
    });
    cache.set(livery, p);
  }
  return p;
}

/**
 * 玩家的直升机（2026-12-03，docs/flight-design.md §4）：警用直升机那个 Blender 模型（`police/heli.json`），换涂装、去掉字。
 * 原点在滑橇底下，机头朝 +Z。旋翼转速 `spin` 0–1（停着慢慢停下来），机身俯仰和坡度只是画面。
 */
export class HeliMesh {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  private rotor: THREE.Mesh;
  private disc: THREE.Mesh;
  private discMat: THREE.MeshBasicMaterial;
  private fan: THREE.Mesh;
  private beacon: THREE.MeshBasicMaterial;
  private angle = 0;
  /** 0 停着 .. 1 全速。 */
  spin = 0;

  constructor(livery: 'civil' | 'owned') {
    const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.25 });
    const hull = new THREE.Mesh(new THREE.BufferGeometry(), paint);
    hull.castShadow = true;
    const glass = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: '#0d1a24', roughness: 0.08, metalness: 0.6 }));
    this.rotor = new THREE.Mesh(new THREE.BufferGeometry(), paint);
    this.rotor.position.set(0, 2.85, 0);
    this.rotor.castShadow = true;
    this.discMat = new THREE.MeshBasicMaterial({ color: '#202326', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(5.2, 32).rotateX(-Math.PI / 2), this.discMat);
    this.disc.position.set(0, 2.84, 0);
    this.fan = new THREE.Mesh(new THREE.BufferGeometry(), paint);
    this.fan.position.set(0, 2.25, -6.05);
    this.beacon = new THREE.MeshBasicMaterial({ color: '#ff2020' });
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), this.beacon);
    b.position.set(0, 2.2, -1.4);
    this.body.add(hull, glass, this.rotor, this.disc, this.fan, b);
    this.root.add(this.body);
    this.root.name = 'aircraft-heli';
    void geos(livery).then((g) => {
      hull.geometry = g.hull;
      if (g.glass) glass.geometry = g.glass;
      this.rotor.geometry = g.rotor;
      this.fan.geometry = g.fan;
    });
  }

  /** 摆到 (pos)，朝 yaw，机头低 `pitch`、坡度 `bank`（弧度）。 */
  place(pos: THREE.Vector3Like, yaw: number, pitch = 0, bank = 0): void {
    this.root.position.set(pos.x, pos.y, pos.z);
    this.body.rotation.set(pitch, yaw, bank, 'YXZ');
  }

  /** 旋翼转起来、尾灯闪。 */
  animate(dt: number, time: number): void {
    this.angle += dt * 42 * this.spin;
    this.rotor.rotation.y = this.angle;
    this.fan.rotation.x = this.angle * 2.3;
    this.discMat.opacity = 0.16 * Math.max(0, (this.spin - 0.4) / 0.6);
    this.beacon.color.setRGB((time * 1.1) % 1 < 0.1 ? 6 : 0.3, 0.02, 0.02);
  }
}
