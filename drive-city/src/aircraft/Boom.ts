import * as THREE from 'three';

/** 坠毁的火球和黑烟（§4.7）：一个发光球胀开变暗，几团烟往上飘。一次只有一个。 */
export class Boom {
  private group = new THREE.Group();
  private fire: THREE.Mesh;
  private fireMat: THREE.MeshBasicMaterial;
  private smoke: THREE.Mesh[] = [];
  private smokeMat: THREE.MeshBasicMaterial;
  private t = -1;

  constructor(scene: THREE.Scene) {
    this.fireMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 1.6, 0.4), transparent: true, depthWrite: false });
    this.fire = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), this.fireMat);
    this.smokeMat = new THREE.MeshBasicMaterial({ color: '#222326', transparent: true, depthWrite: false });
    for (let i = 0; i < 6; i++) {
      const s = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), this.smokeMat);
      s.userData.v = new THREE.Vector3(Math.sin(i * 2.4) * 1.5, 3 + (i % 3), Math.cos(i * 2.4) * 1.5);
      this.smoke.push(s);
      this.group.add(s);
    }
    this.group.add(this.fire);
    this.group.visible = false;
    this.group.name = 'air-boom';
    scene.add(this.group);
  }

  go(x: number, y: number, z: number): void {
    this.t = 0;
    this.group.position.set(x, y, z);
    this.group.visible = true;
    for (const s of this.smoke) s.position.set(0, 0, 0);
  }

  update(dt: number): void {
    if (this.t < 0) return;
    this.t += dt;
    const t = this.t;
    const k = Math.min(1, t / 0.5);
    this.fire.scale.setScalar(2 + 9 * Math.sqrt(k));
    this.fireMat.opacity = Math.max(0, 1 - t / 1.4);
    for (const s of this.smoke) {
      s.position.addScaledVector(s.userData.v as THREE.Vector3, dt);
      s.scale.setScalar(2 + t * 2.2);
    }
    this.smokeMat.opacity = Math.max(0, 0.75 * Math.min(1, t / 0.4) * (1 - t / 7));
    if (t > 7) { this.t = -1; this.group.visible = false; }
  }
}
