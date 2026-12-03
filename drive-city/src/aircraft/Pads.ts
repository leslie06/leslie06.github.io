import * as THREE from 'three';
import type { TKey } from '../core/I18n';

/**
 * 停机坪（§4.5、§11）：国贸三期楼顶、后海、欢乐谷、首都机场 T3，买了的另停我家院子。`y` 有值的是楼顶上的（国贸，318 米，模型上本来就
 * 有停机坪），从楼下门口（`door`）坐电梯上去；别的都在地上，走过去。坐标在 `.scratch/fly/pads.mjs` 里找的：周围 12 米没有楼、树、
 * 路灯和车道。
 */
export interface Pad {
  id: string;
  name: TKey;
  x: number; z: number; yaw: number;
  /** 楼顶停机坪的高度（世界）；没有就是地面。 */
  y?: number;
  /** 楼下坐电梯的地方。 */
  door?: { x: number; z: number; yaw: number };
  /** 只给自己买的那架用（我家院子）。 */
  home?: boolean;
}

export const PADS: readonly Pad[] = [
  { id: 'cbd', name: 'air.pad.cbd', x: 4679, z: -239, yaw: Math.PI, y: 318.1, door: { x: 4679, z: -205, yaw: Math.PI } },
  { id: 'houhai', name: 'air.pad.houhai', x: -1162, z: -3238, yaw: 1.85 },
  { id: 'park', name: 'air.pad.park', x: 8137, z: 4880, yaw: -Math.PI / 2 },
  { id: 't3', name: 'air.pad.t3', x: 18062, z: -16022, yaw: -Math.PI / 2 },
  { id: 'home', name: 'air.pad.home', x: 4548, z: 489, yaw: Math.PI, home: true },
];

/** 地上画的停机坪：黄圈、白 H。 */
export function padDecal(r = 9): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d')!;
  x.clearRect(0, 0, 256, 256);
  x.fillStyle = 'rgba(40,44,48,0.85)';
  x.beginPath(); x.arc(128, 128, 124, 0, Math.PI * 2); x.fill();
  x.strokeStyle = '#f2c230'; x.lineWidth = 12;
  x.beginPath(); x.arc(128, 128, 104, 0, Math.PI * 2); x.stroke();
  x.fillStyle = '#f4f4f0';
  x.fillRect(80, 64, 22, 128); x.fillRect(154, 64, 22, 128); x.fillRect(80, 117, 96, 22);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(r * 2, r * 2).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  m.receiveShadow = true;
  m.renderOrder = 1;
  m.name = 'helipad';
  return m;
}
