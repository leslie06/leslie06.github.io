import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Engine } from '../core/Engine';
import type { RenderSystem } from '../render/RenderSystem';
import { HOUSE } from './House';

/**
 * 院子和露台的灯（2026-12-02，「做吧」：第 3 步之后的收尾，朋友晚上坐在暗处）。屋里的光是烘焙的，照不到屋外；屋外的东西和城里
 * 的街道一样，夜里靠路灯那张俯视的光照图（render/StreetLights）——所以院灯也画进那张图：`render.setLampPools`，每盏给位置、
 * 亮度（相对一盏路灯）、范围（比路灯的光斑窄几倍）。看得见的灯具在这里用代码搭：
 *   - 葡萄架：横梁下一串小灯泡，茶桌上方两只纸灯笼
 *   - 门廊：正门两边和落地窗东边的壁灯
 *   - 车库卷帘门上方一条泛光灯，照车道
 *   - 露台：通楼梯厅那扇门两边的壁灯；火塘夜里烧着（几片朝着镜头的火舌，各有各的节拍）
 * 天黑（屋里换成晚上那套光）而且人在家时亮；人不在家和屋里的灯一起灭，回家时最先亮（`House.outside`）。
 * 灯具两次绘制（金属、灯罩），火亮着时另有六次，不按数量花 CPU。位置都是别墅的本地坐标，和 scripts/blender/home/house.py 里的东西对着。
 */
const F1 = HOUSE.levels.upper;
/** [x, z, weight, spread] in the villa's frame. */
const POOLS: number[][] = [
  [-29.5, -10.0, 0.4, 1.5],     // the drive in front of the roller door
  [-10.7, -2.5, 0.3, 2.2],      // the porch at the front door
  [-5.2, -2.5, 0.28, 2.2],      // the porch at the glass doors
  [-6.0, 3.2, 0.55, 1.8],       // the tea table under the trellis
  [-15.0, -9.2, 0.22, 1.5],     // the terrace (3 m nearer the map's lamp height: it takes much less)
  [-20.0, -9.0, 0.22, 2.4],      // the fire
];
const FIRE = { x: -20.0, y: F1 + 0.39, z: -9.0 };
const WARM = new THREE.Color(1.0, 0.72, 0.4), OFF = new THREE.Color(0, 0, 0);

const box = (w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

function flameTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 64; c.height = 128;
  const g = c.getContext('2d')!;
  // one tongue: a full belly low down, a point at the top; yellow at the foot, orange then red as it thins
  for (let y = 0; y < 128; y++) {
    const v = 1 - y / 127, half = 30 * Math.pow(1 - v, 0.75) * (0.4 + 0.6 * Math.min(1, v * 5));
    if (half < 0.5) continue;
    const grad = g.createLinearGradient(32 - half, 0, 32 + half, 0);
    const a = Math.min(1, (1 - v) * 1.5) * Math.min(1, v * 8);
    const core = `rgba(255,${Math.round(215 - 150 * v)},${Math.round(95 * (1 - v) * (1 - v))},${a.toFixed(3)})`;
    grad.addColorStop(0, 'rgba(255,70,5,0)'); grad.addColorStop(0.5, core); grad.addColorStop(1, 'rgba(255,70,5,0)');
    g.fillStyle = grad; g.fillRect(32 - half, y, half * 2, 1);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/** The fire's tongues: [x, z] off the pit's middle, width, height. */
const TONGUES: number[][] = [[0, 0, 0.5, 0.72], [0.17, 0.05, 0.34, 0.5], [-0.15, 0.1, 0.32, 0.46], [0.03, -0.18, 0.3, 0.42], [-0.08, -0.06, 0.4, 0.58]];

export class Yard {
  /** The lamps are lit. */
  lit = false;
  private readonly group = new THREE.Group();
  private readonly shade: THREE.MeshStandardMaterial;
  private readonly flame: THREE.MeshBasicMaterial;
  private readonly flames: THREE.Mesh[] = [];
  private readonly embers: THREE.MeshBasicMaterial;
  private readonly pools: Float32Array;
  private level = 0;
  /** How high the terrace's fire burns, 0..1 (audio/HomeSounds.ts hears it). */
  get fire(): number { return this.level; }
  private t = 0;

  constructor(private readonly engine: Engine, root: THREE.Group, ax: number, az: number) {
    this.group.name = 'home-yard-lights';
    this.pools = new Float32Array(POOLS.flatMap(([x, z, w, s]) => [ax + x, az + z, w, s]));
    const metal: THREE.BufferGeometry[] = [], glass: THREE.BufferGeometry[] = [];
    // the trellis (posts at x -8.4, -6, -3.6 and z 1.2, 5.2; the beams' undersides at 2.45): bulbs strung under both beams
    for (const z of [1.2, 5.2]) {
      metal.push(box(4.9, 0.012, 0.012, -6.0, 2.43, z));
      for (let i = 0; i < 9; i++) {
        const x = -8.2 + i * 0.55, drop = 0.05 + 0.03 * Math.sin(i * 1.7);
        metal.push(box(0.02, drop, 0.02, x, 2.43 - drop / 2, z));
        glass.push(new THREE.SphereGeometry(0.04, 7, 5).translate(x, 2.43 - drop - 0.035, z));
      }
    }
    // two paper lanterns over the tea table, on cords from the slats
    for (const x of [-6.95, -5.05]) {
      metal.push(box(0.012, 0.42, 0.012, x, 2.39, 3.2));
      metal.push(new THREE.CylinderGeometry(0.07, 0.07, 0.03, 10).translate(x, 2.17, 3.2), new THREE.CylinderGeometry(0.07, 0.07, 0.03, 10).translate(x, 1.87, 3.2));
      glass.push(new THREE.SphereGeometry(0.15, 12, 8).scale(1, 0.92, 1).translate(x, 2.02, 3.2));
    }
    // sconces: a back plate on the wall, a glass box, a cap. `n`: the wall's outward normal (x, z).
    const sconce = (x: number, y: number, z: number, nx: number, nz: number) => {
      const along = nx ? 'z' : 'x', w = (a: number, b: number) => (along === 'x' ? [a, b] : [b, a]) as [number, number];
      const [pw, pd] = w(0.16, 0.02), [gw, gd] = w(0.11, 0.09), [cw, cd] = w(0.15, 0.13);
      metal.push(box(pw, 0.3, pd, x + nx * 0.01, y, z + nz * 0.01), box(cw, 0.02, cd, x + nx * 0.07, y + 0.12, z + nz * 0.07), box(cw, 0.02, cd, x + nx * 0.07, y - 0.12, z + nz * 0.07));
      glass.push(box(gw, 0.22, gd, x + nx * 0.07, y, z + nz * 0.07));
    };
    // the porch: the south wall's outer face is z -3.88
    for (const x of [-11.6, -9.9, -3.75]) sconce(x, HOUSE.levels.ground + 1.85, -3.88, 0, 1);
    // the terrace door (the upper west wall's outer face, x -12.12; the door runs z -9.42 .. -8.62)
    for (const z of [-9.75, -8.3]) sconce(-12.12, F1 + 1.9, z, -1, 0);
    // over the roller door (the garage's west wall, outer face x -26.12): a bar of light looking down the drive
    metal.push(box(0.1, 0.07, 1.5, -26.19, 3.22, -10.0), box(0.05, 0.05, 0.05, -26.15, 3.22, -10.55), box(0.05, 0.05, 0.05, -26.15, 3.22, -9.45));
    glass.push(box(0.07, 0.025, 1.4, -26.2, 3.175, -10.0));

    const dark = new THREE.MeshStandardMaterial({ color: '#1b1c1e', roughness: 0.6, metalness: 0.4 });
    this.shade = new THREE.MeshStandardMaterial({ color: '#d9d2c2', roughness: 0.55, emissive: OFF.clone() });
    const mm = new THREE.Mesh(mergeGeometries(metal.map((g) => g.toNonIndexed()))!, dark);
    const gm = new THREE.Mesh(mergeGeometries(glass.map((g) => g.toNonIndexed()))!, this.shade);
    mm.castShadow = gm.castShadow = false;
    this.group.add(mm, gm);

    // the fire: a handful of tongues that turn to the camera, each on its own beat, and the bed of embers under them
    this.flame = new THREE.MeshBasicMaterial({ map: flameTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });   // (not additive: on a snowed-over deck there is nothing left to add to)
    for (const [x, z, w, h] of TONGUES) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0), this.flame);
      m.position.set(FIRE.x + x, FIRE.y - 0.04, FIRE.z + z);
      m.renderOrder = 3;
      this.flames.push(m); this.group.add(m);
    }
    this.embers = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const bed = new THREE.Mesh(new THREE.CircleGeometry(0.34, 14).rotateX(-Math.PI / 2), this.embers);
    bed.position.set(FIRE.x, FIRE.y + 0.01, FIRE.z);
    this.group.add(bed);
    this.group.visible = false;
    root.add(this.group);
  }

  /**
   * `ready`: the house is in the scene; `night`: its lamps are the night's; `home`: somebody is in (0..1, the garage's
   * lamp coming on); `glow`: what a lamp multiplies its colour by at this exposure.
   */
  update(dt: number, ready: boolean, night: boolean, home: number, glow: number): void {
    this.group.visible = ready;
    const want = ready && night && home > 0.5;
    if (want !== this.lit) {
      this.lit = want;
      this.engine.get<RenderSystem>('render')?.setLampPools?.('home', want ? this.pools : null);
    }
    const to = want ? 1 : 0;
    if (this.level === to && !want) { for (const f of this.flames) f.visible = false; return; }
    this.level += Math.sign(to - this.level) * Math.min(Math.abs(to - this.level), dt * 2.5);
    this.shade.emissive.copy(WARM).multiplyScalar(this.level * 2.6 * glow);
    // the fire: each sheet breathes on its own beat and they turn slowly, so no two frames stack the same
    this.t += dt;
    const k = this.level;
    this.flame.color.setScalar(k * 1.5 * glow); this.flame.opacity = Math.min(1, k * 1.2);
    const pulse = 0.85 + 0.15 * Math.sin(this.t * 3.1);
    this.embers.color.setRGB(0.75 * k * glow * pulse, 0.2 * k * glow * pulse, 0.03 * k * glow);
    const cam = this.engine.camera.position, root = this.group.parent!;
    for (let i = 0; i < this.flames.length; i++) {
      const f = this.flames[i], t = this.t * (6.1 + i * 1.7) + i * 2.1;
      f.visible = k > 0.02;
      if (!f.visible) continue;
      f.scale.set(0.82 + 0.22 * Math.sin(t * 0.63 + i), k * (0.78 + 0.24 * Math.sin(t) + 0.12 * Math.sin(t * 2.3 + 1)), 1);
      f.rotation.y = Math.atan2(cam.x - root.position.x - f.position.x, cam.z - root.position.z - f.position.z) + 0.2 * Math.sin(t * 0.4);
    }
  }
}
