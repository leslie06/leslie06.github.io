import * as THREE from 'three';
import type { Engine } from '../core/Engine';
import { t } from '../core/I18n';
import type { CameraApi, MissionApi, PlayerApi } from '../game/Contracts';
import { ShopPanel, type Row } from '../district/Panel';
import { HOUSE, type House } from './House';
import { STEPS, move, readSafe, writeSafe } from './SafeBank';

/**
 * 书房的保险箱（2026-12-02，「做这两样吧」）：走到书房东北角的保险箱前按 F，镜头凑过去，转几下密码盘、咔哒开锁，
 * 左边一张单子：存进去 1 千、1 万、10 万、全部；取出来同样。存着的钱被捕罚款、进医院的账单都扣不着（它们只扣身上的），
 * 也不能花。余额和规则在 home/SafeBank.ts；保险箱上的钞票摞数按身上加箱里的算（home/Progress.ts）。
 * 坐标是别墅本地的：保险箱在书房东南角，x -6.61..-6.06、z -9.13..-8.58，门朝西；人站在它西边（house.json `spots.safe`）。
 */
const F0 = HOUSE.levels.ground;
const STAND = { x: HOUSE.spots.safe[0], z: HOUSE.spots.safe[1] };
/** The camera in the study (x -9.44..-6.06, z -12.88..-8.56) over his left shoulder, clear of him, on the safe's door. */
const EYE = { x: -7.5, y: F0 + 1.45, z: -10.1 }, AIM = { x: -6.5, y: F0 + 0.5, z: -8.86 };
/** Seconds from the F to the list: the dial turned and the bolt drawn. */
const OPEN_SECS = 0.65;
const yuan = (n: number): string => `¥${Math.round(n).toLocaleString()}`;

export type SafeCue = 'dial' | 'bolt' | 'bills';

export class Safe {
  private readonly panel: ShopPanel;
  private shot: ((c: THREE.PerspectiveCamera) => void) | null = null;
  private pending = -1;
  private busy = false;
  /** The dial and the door's outline on the safe's west face (the box itself is the baked house's: plain). */
  private readonly dial: THREE.Mesh;
  private readonly mats: THREE.MeshBasicMaterial[] = [];
  private spin = 0;

  constructor(private readonly engine: Engine, private readonly house: House, private readonly root: THREE.Group, private readonly cue: (kind: SafeCue) => void) {
    this.panel = new ShopPanel(engine);
    const g = new THREE.Group(); g.name = 'home-safe';
    const steel = new THREE.MeshBasicMaterial({ color: 0x9aa3a8 }), seam = new THREE.MeshBasicMaterial({ color: 0x050607 });
    this.mats.push(steel, seam);
    // the dial: a ring of ticks and numbers drawn on its face, above the handle
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const c = cv.getContext('2d')!;
    c.fillStyle = '#b9c0c4'; c.beginPath(); c.arc(64, 64, 63, 0, 7); c.fill();
    c.fillStyle = '#2a2e31'; c.beginPath(); c.arc(64, 64, 40, 0, 7); c.fill();
    c.strokeStyle = '#1b1e20'; c.lineWidth = 2;
    for (let i = 0; i < 40; i++) { const a = i / 40 * Math.PI * 2, r0 = i % 5 ? 54 : 48; c.beginPath(); c.moveTo(64 + Math.sin(a) * r0, 64 - Math.cos(a) * r0); c.lineTo(64 + Math.sin(a) * 61, 64 - Math.cos(a) * 61); c.stroke(); }
    c.fillStyle = '#d8dde0'; c.beginPath(); c.arc(64, 64, 12, 0, 7); c.fill();
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const face = new THREE.MeshBasicMaterial({ map: tex }); this.mats.push(face);
    this.dial = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.058, 0.025, 28), [steel, face, steel]);
    // the cylinder's axis along x, its face to the west
    this.dial.rotation.z = Math.PI / 2;
    this.dial.position.set(-6.625, F0 + 0.56, -8.855);
    g.add(this.dial);
    // the door: a dark seam 4 cm in from the box's edges (x -6.61, z -9.13..-8.58, y 0..0.75)
    const X = -6.612, z0 = -9.09, z1 = -8.62, y0 = F0 + 0.05, y1 = F0 + 0.7, w = 0.006;
    for (const [sz, sy, z, y] of [[z1 - z0, w, (z0 + z1) / 2, y0], [z1 - z0, w, (z0 + z1) / 2, y1], [w, y1 - y0, z0, (y0 + y1) / 2], [w, y1 - y0, z1, (y0 + y1) / 2]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.004, sy, sz), seam); m.position.set(X, y, z); g.add(m);
    }
    root.add(g);
  }

  get balance(): number { return readSafe(); }
  get isOpen(): boolean { return this.busy; }

  use(): void {
    const pl = this.engine.get<PlayerApi>('player'), cam = this.engine.get<CameraApi>('camera');
    if (!pl || this.busy) return;
    this.busy = true;
    const r = this.root.position;
    pl.setRiding(null, { x: r.x + STAND.x, y: F0 + 0.05, z: r.z + STAND.z, yaw: Math.PI / 2 });
    if (cam) {
      // the list on the left, the safe right of the middle (an upright phone: the list below, the safe in the middle)
      this.shot = (c) => {
        const tall = innerWidth < 640 && innerHeight > 560;
        const fx = AIM.x - EYE.x, fz = AIM.z - EYE.z, L = Math.hypot(fx, fz), sd = tall ? 0 : 0.38;
        c.position.set(r.x + EYE.x, EYE.y, r.z + EYE.z);
        c.lookAt(r.x + AIM.x + fz / L * sd, AIM.y - (tall ? 0.2 : 0), r.z + AIM.z - fx / L * sd);
        if (c.fov !== 50) { c.fov = 50; c.updateProjectionMatrix(); }
      };
      cam.override = this.shot;
    }
    this.cue('dial');
    this.spin = OPEN_SECS;
    this.pending = OPEN_SECS;
  }

  update(dt: number): void {
    // lit as the study is (not in the bake: home/Progress.ts does the same)
    const k = this.house.shade('study') * 1.6;
    this.mats[0].color.setHex(0x9aa3a8).multiplyScalar(k); this.mats[2].color.setScalar(k);
    // the dial turned this way and that while it opens
    if (this.spin > 0) { this.spin = Math.max(0, this.spin - dt); this.dial.rotation.x = Math.sin((OPEN_SECS - this.spin) * 14) * 1.4 + (OPEN_SECS - this.spin) * 3; }
    if (this.pending >= 0 && (this.pending -= dt) < 0) { this.cue('bolt'); this.show(); }
  }

  private show(): void {
    this.pending = -1;
    const m = this.engine.get<MissionApi>('missions');
    if (!m) { this.closeUp(); return; }
    const render = (): boolean => {
      const cash = m.cash, safe = readSafe();
      const row = (dir: 'in' | 'out', want: number, section?: string): Row => {
        const from = dir === 'in' ? cash : safe, n = move(from, want), all = !Number.isFinite(want);
        return {
          section,
          label: t(all ? (dir === 'in' ? 'home.safe.inAll' : 'home.safe.outAll') : dir === 'in' ? 'home.safe.in' : 'home.safe.out'),
          price: yuan(all ? from : want),
          detail: '',
          disabled: all ? n <= 0 : from < want,
          buy: () => {
            const k = move(dir === 'in' ? m.cash : readSafe(), want);
            if (k <= 0) return;
            if (dir === 'in') { m.addCash(-k); writeSafe(readSafe() + k); } else { writeSafe(readSafe() - k); m.addCash(k); }
            this.cue('bills');
            render();
          },
        };
      };
      const rows: Row[] = [
        ...STEPS.map((s, i) => row('in', s, i === 0 ? t('home.safe.putSec') : undefined)), row('in', Infinity),
        ...STEPS.map((s, i) => row('out', s, i === 0 ? t('home.safe.takeSec') : undefined)), row('out', Infinity),
      ];
      return this.panel.render(t('home.safe.sign'), t('home.safe.greet', { n: yuan(safe) }), cash, rows, () => this.closeUp(), true);
    };
    if (!render()) this.closeUp();
  }

  private closeUp(): void {
    if (!this.busy) return;
    this.busy = false;
    this.pending = -1;
    this.cue('bolt');
    const cam = this.engine.get<CameraApi>('camera');
    if (cam && cam.override === this.shot) { cam.override = null; cam.snap(); }
    this.shot = null;
  }
}
