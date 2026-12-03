import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** 一块几何体刷成一个颜色（顶点色），挪到 (x, y, z)。 */
function paint(g: THREE.BufferGeometry, color: string, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.rotateX(rx); geo.rotateY(ry); geo.rotateZ(rz);
  geo.translate(x, y, z);
  const c = new THREE.Color(color), n = geo.getAttribute('position').count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (geo.getAttribute('uv')) geo.deleteAttribute('uv');
  return geo;
}

/** 机身：一圈圈截面放样（机头圆、到座舱最粗、往机尾收细）。 */
function fuselage(color: string, belly: string): THREE.BufferGeometry {
  // z（往前为正）、半宽、上沿、下沿
  const S: [number, number, number, number][] = [
    [-5.2, 0.08, 1.95, 1.75], [-4.2, 0.22, 1.9, 1.4], [-2.6, 0.42, 1.95, 1.05], [-1.0, 0.56, 2.05, 0.72],
    [0.4, 0.6, 2.2, 0.62], [1.6, 0.58, 2.1, 0.64], [2.4, 0.5, 1.7, 0.72], [2.9, 0.36, 1.42, 0.86], [3.05, 0.2, 1.3, 1.0],
  ];
  const R = 12, pos: number[] = [], col: number[] = [], idx: number[] = [];
  const top = new THREE.Color(color), bot = new THREE.Color(belly);
  for (const [z, w, hi, lo] of S) {
    const cy = (hi + lo) / 2, hy = (hi - lo) / 2;
    for (let i = 0; i < R; i++) {
      const a = i / R * Math.PI * 2, y = cy + Math.cos(a) * hy;
      pos.push(Math.sin(a) * w, y, z);
      const c = Math.cos(a) < -0.2 ? bot : top;
      col.push(c.r, c.g, c.b);
    }
  }
  for (let s = 0; s < S.length - 1; s++) for (let i = 0; i < R; i++) {
    const a = s * R + i, b = s * R + (i + 1) % R, c = a + R, d = b + R;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  const out = g.toNonIndexed();
  out.computeVertexNormals();
  return out;
}

/**
 * 小飞机（2026-12-03，第三批，§5.1）：四座单发上单翼螺旋桨飞机。原计划走 Blender 管线，这台机器上没装 Blender，就在代码里拼：
 * 放样的机身、上单翼和斜撑、平尾垂尾、前三点起落架、两叶螺旋桨。翼展 11 米、长 8.3 米。原点在轮子底下，机头朝 +Z。
 */
export class PlaneMesh {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  private prop: THREE.Mesh;
  private disc: THREE.Mesh;
  private discMat: THREE.MeshBasicMaterial;
  private strobe: THREE.MeshBasicMaterial;
  private angle = 0;
  spin = 0;

  constructor(own: boolean) {
    const white = own ? '#1d2a44' : '#f2f2ee', stripe = own ? '#d9a53a' : '#c8351e', dark = '#1c1e22', grey = '#8b8f94';
    const parts: THREE.BufferGeometry[] = [
      fuselage(white, own ? '#16203a' : '#d9dbd8'),
      // 机身腰线
      paint(new THREE.BoxGeometry(1.2, 0.14, 5.6), stripe, 0, 1.22, -1.4),
      // 上单翼（翼尖涂色）、斜撑
      paint(new THREE.BoxGeometry(10.2, 0.16, 1.55), white, 0, 2.28, 0.55),
      paint(new THREE.BoxGeometry(0.5, 0.17, 1.55), stripe, 5.35, 2.28, 0.55),
      paint(new THREE.BoxGeometry(0.5, 0.17, 1.55), stripe, -5.35, 2.28, 0.55),
      paint(new THREE.BoxGeometry(0.07, 2.0, 0.12), grey, 1.55, 1.55, 0.6, 0, 0, 0.85),
      paint(new THREE.BoxGeometry(0.07, 2.0, 0.12), grey, -1.55, 1.55, 0.6, 0, 0, -0.85),
      // 平尾、垂尾
      paint(new THREE.BoxGeometry(3.6, 0.1, 0.95), white, 0, 1.82, -4.75),
      paint(new THREE.BoxGeometry(0.1, 1.5, 1.2), white, 0, 2.55, -4.85, -0.35, 0, 0),
      paint(new THREE.BoxGeometry(0.12, 0.5, 0.9), stripe, 0, 3.0, -5.05, -0.35, 0, 0),
      // 起落架：前轮、两个主轮和支柱
      paint(new THREE.CylinderGeometry(0.22, 0.22, 0.14, 12), dark, 0, 0.22, 2.3, 0, 0, Math.PI / 2),
      paint(new THREE.BoxGeometry(0.08, 0.6, 0.08), grey, 0, 0.55, 2.3),
      paint(new THREE.CylinderGeometry(0.28, 0.28, 0.18, 12), dark, 1.15, 0.28, -0.1, 0, 0, Math.PI / 2),
      paint(new THREE.CylinderGeometry(0.28, 0.28, 0.18, 12), dark, -1.15, 0.28, -0.1, 0, 0, Math.PI / 2),
      paint(new THREE.BoxGeometry(1.2, 0.06, 0.16), grey, 0.6, 0.56, -0.1, 0, 0, -0.42),
      paint(new THREE.BoxGeometry(1.2, 0.06, 0.16), grey, -0.6, 0.56, -0.1, 0, 0, 0.42),
      // 机头整流罩、桨毂
      paint(new THREE.ConeGeometry(0.2, 0.42, 12), dark, 0, 1.15, 3.25, Math.PI / 2),
    ];
    const geo = mergeGeometries(parts.map((g) => { if (!g.getAttribute('normal')) g.computeVertexNormals(); return g; }))!;
    const hull = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.2 }));
    hull.castShadow = true;
    // 座舱玻璃
    const glass = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.6, 1.9).translate(0, 1.85, 0.55),
      new THREE.MeshStandardMaterial({ color: '#0f1c26', roughness: 0.06, metalness: 0.7 }));
    // 螺旋桨：两叶，转起来换成一个半透明的盘
    this.prop = new THREE.Mesh(paint(new THREE.BoxGeometry(1.9, 0.14, 0.04), dark), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }));
    this.prop.position.set(0, 1.15, 3.36);
    this.discMat = new THREE.MeshBasicMaterial({ color: '#26282b', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(0.95, 24), this.discMat);
    this.disc.position.set(0, 1.15, 3.37);
    this.strobe = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const s1 = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 4), this.strobe); s1.position.set(5.62, 2.28, 0.6);
    const s2 = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 4), this.strobe); s2.position.set(-5.62, 2.28, 0.6);
    this.body.add(hull, glass, this.prop, this.disc, s1, s2);
    this.root.add(this.body);
    this.root.name = 'aircraft-plane';
  }

  place(pos: THREE.Vector3Like, yaw: number, pitch = 0, bank = 0): void {
    this.root.position.set(pos.x, pos.y, pos.z);
    this.body.rotation.set(pitch, yaw, bank, 'YXZ');
  }

  animate(dt: number, time: number): void {
    this.angle += dt * 60 * this.spin;
    this.prop.rotation.z = this.angle;
    this.prop.visible = this.spin < 0.7;
    this.discMat.opacity = 0.25 * Math.max(0, (this.spin - 0.3) / 0.7);
    const on = this.spin > 0.05 && (time * 1.3) % 1 < 0.06;
    this.strobe.color.setScalar(on ? 8 : 0.6);
  }
}
