import * as THREE from 'three';
import type { ColliderSpec, EnvUniforms } from '../game/Contracts';
import { Parts, box, cyl, flat, lathe, prism, rectPoly } from '../city/landmarks/kit/geo';
import { landmarkMaterials, nightGlow } from '../city/landmarks/kit/mats';
import { grimeTex, pavingTex } from '../city/landmarks/kit/tex';
import HOUSE_DATA from './house.json';
import { DOOR, DRIVE, DRIVE_CLEAR, EDGE, GATE, PLOT, TREES, Y, driveInPoly, gateMouth, gateWing, NEW_GARAGE, NEW_HOUSE, NEW_POOL, NEW_TRELLIS } from './Layout';
import { lounger, parasol } from './Furniture';

/**
 * 我家的地块：围墙、大门、车道和回车场、草地、泳池、树（`newGrounds`），远处的体块（`buildVillaFar`），材质表，卷帘门。
 * 房子本身是 home/House.ts 加载的 glb（scripts/blender/home/house.py），碰撞体在 house.json。老别墅（一根长条的现代主义
 * 盒子、弧形楼梯、`?home=old`）2026-12-02 删掉了（「把家里剩下的做完」）。
 *
 * Everything static is baked into the landmark (landmark.ts) because a landmark is built once and never animated; the
 * garage door is the exception and is built here for home/index.ts to move.
 *   - `Parts.build` throws if a buffer's key has no material, so villaMaterials must cover every key used by the detail
 *     model AND the far one. VILLA_KEYS makes that a compile-time fact.
 *   - `placeLandmarks` auto-builds trimesh colliders from meshes named marble/paving/granite/stone, preferring the far
 *     LOD. Every key here starts with `v`, so nothing is picked up by accident.
 */

type Rect = { x0: number; x1: number; z0: number; z1: number };
const poly = (r: Rect): [number, number][] => [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]];
const mid = (a: number, b: number) => (a + b) / 2;
const hash = (n: number): number => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const slab = (r: Rect, y0: number, y1: number): ColliderSpec =>
  ({ kind: 'box', center: [mid(r.x0, r.x1), mid(y0, y1), mid(r.z0, r.z1)], half: [(r.x1 - r.x0) / 2, (y1 - y0) / 2, (r.z1 - r.z0) / 2] });
const grow = (r: Rect, d: number): Rect => ({ x0: r.x0 - d, x1: r.x1 + d, z0: r.z0 - d, z1: r.z1 + d });
const real = (r: Rect): boolean => r.x1 - r.x0 > 0.05 && r.z1 - r.z0 > 0.05;

/**
 * Every material key the villa's own geometry uses. `villaMaterials` is typed
 * Record<VillaKey, Material>, so tsc refuses a missing or stray one - worth pinning down because
 * `Parts.build` throws on a key with no material and `placeLandmarks` would only console.warn,
 * leaving the house silently absent from the city. One draw call each, which at two dozen is
 * nothing against the park's 17 or the city's 333.
 */
export const VILLA_KEYS = [
  // the grounds: concrete, stone, the lawn, the hedge, trees, water; paving laid on the ground over the city's own
  'vConcrete', 'vTravertine', 'vLawn', 'vHedge', 'vTrunk', 'vLeaf', 'vWaterDark', 'vCourt', 'vPave', 'vDeckLow',
  // the loungers by the pool (Furniture.ts) and the roller door
  'vFabricWhite', 'vFabricTan', 'vLouvre', 'vLight',
] as const;
export type VillaKey = (typeof VILLA_KEYS)[number];

const matCache = new WeakMap<EnvUniforms, Record<string, THREE.Material>>();

/** The landmark kit's materials plus the plot's own palette. */
export function villaMaterials(env: EnvUniforms): Record<string, THREE.Material> {
  const hit = matCache.get(env);
  if (hit) return hit;
  const std = (p: THREE.MeshStandardMaterialParameters, glow: 'flood' | 'lamp' | null = 'flood',
    color = '#ffe3b8', wet: boolean | 'ground' | 'surface' = 'surface') => {
    const m = new THREE.MeshStandardMaterial(p);
    if (glow) nightGlow(m, env, glow, color);
    m.userData.wet = wet;
    return m;
  };
  /** Coplanar ground needs polygon offset, not millimetre lifts: the paving out here sits within a
   *  centimetre of the city's ground plane and of the OSM parking/pitch polygons under the plot,
   *  which the depth buffer cannot separate a few hundred metres out. Bigger k = drawn over. */
  const layer = <T extends THREE.Material>(m: T, k: number): T => {
    m.polygonOffset = true; m.polygonOffsetFactor = -k; m.polygonOffsetUnits = -k;
    return m;
  };
  /** Shared kit textures, repeated in metres: flat colour is what made the first pass read as
   *  grey plastic, and these cost nothing (one canvas each, drawn once for the whole city). */
  const rep = <T extends THREE.Texture>(tx: T, sx: number, sy = sx): T => {
    const c = tx.clone(); c.needsUpdate = true; c.repeat.set(1 / sx, 1 / sy); return c as T;
  };
  const own: Record<VillaKey, THREE.Material> = {
    /** The drive and motor court sit 4 mm above the lawn, and the lawn carries a 1.6 depth bias:
     *  without a bigger one of its own the paving loses at eye level and the court reads as grass
     *  (visible from the air, gone from the driver's seat). Under the water at 2.2. */
    vConcrete: layer(std({ color: '#b8b3a8', map: rep(grimeTex(), 6), roughness: 0.78 }, 'flood', '#ffe3b8', true), 2),
    /** Pale stone floors, terrace and steps. */
    vTravertine: std({ color: '#d6c8a8', map: rep(pavingTex(), 4), roughness: 0.52 }, 'lamp', '#ffe6bc', true),
    // On the ground itself, these must out-layer the city's grass at any distance: with the concrete's 2 the court
    // in front of the roller door turned to lawn from the drive (a grazing view multiplies the offsets apart).
    vCourt: layer(std({ color: '#b8b3a8', map: rep(grimeTex(), 6), roughness: 0.78 }, 'flood', '#ffe3b8', true), 5.5),
    vPave: layer(std({ color: '#d6c8a8', map: rep(pavingTex(), 4), roughness: 0.52 }, 'lamp', '#ffe6bc', true), 5.5),
    vDeckLow: layer(std({ color: '#a8794a', roughness: 0.7 }, 'flood', '#ffd9a0', true), 5.5),
    /** Dark bronze: louvre blades, window frames, railings, fascias. */
    vLouvre: std({ color: '#2f2f2c', metalness: 0.5, roughness: 0.44 }),
    /** Near-black water: the infinity pool and the entry reflecting pool. */
    vWaterDark: layer(std({ color: '#14232a', roughness: 0.03, metalness: 0.35 }, null, '#fff', false), 2.2),
    vLawn: layer(std({ color: '#6d8a52', roughness: 0.95 }, null, '#fff', true), 1.6),
    vHedge: std({ color: '#425c33', roughness: 0.93 }, null, '#fff', true),
    vTrunk: std({ color: '#6b5a45', roughness: 0.95 }, null, '#fff', true),
    vLeaf: std({ color: '#5c7c46', roughness: 0.9 }, null, '#fff', true),
    vFabricWhite: std({ color: '#e6e1d6', roughness: 0.92 }, 'lamp', '#ffe6c8', true),
    vFabricTan: std({ color: '#9c7350', roughness: 0.9 }, 'lamp', '#ffdcae', true),
    /** Self-lit: coves, uplights, lamps, the lit mirrors. */
    vLight: std({ color: '#f8f1dd', roughness: 0.4 }, 'lamp', '#ffdca8'),
  };
  const m: Record<string, THREE.Material> = { ...landmarkMaterials(env), ...own };
  matCache.set(env, m);
  return m;
}

// --------------------------------------------------------------------------------------- helpers

/** A rounded blob of foliage: tree crowns, shrubs, planters. */
function blob(P: Parts, key: string, cx: number, cz: number, r: number, y: number, h: number): void {
  lathe(P.get(key), [
    [0.02, y - h / 2], [r * 0.5, y - h * 0.36], [r * 0.9, y - h * 0.1], [r, y + h * 0.06],
    [r * 0.82, y + h * 0.28], [r * 0.46, y + h * 0.42], [0.02, y + h / 2],
  ], 9, cx, cz);
}

/**
 * Tile `r` with rectangles that avoid `holes`, so a slab can have a pool or a stairwell cut out of
 * it. Cells whose centre falls in a hole are dropped, and so are degenerate ones.
 */
function tileAround(r: Rect, holes: Rect[]): Rect[] {
  const cut = (lo: number, hi: number, vals: number[]) =>
    [...new Set([lo, hi, ...vals.filter((v) => v > lo && v < hi)])].sort((a, b) => a - b);
  const xs = cut(r.x0, r.x1, holes.flatMap((h) => [h.x0, h.x1]));
  const zs = cut(r.z0, r.z1, holes.flatMap((h) => [h.z0, h.z1]));
  const out: Rect[] = [];
  for (let i = 0; i + 1 < xs.length; i++) for (let j = 0; j + 1 < zs.length; j++) {
    const c = { x0: xs[i], x1: xs[i + 1], z0: zs[j], z1: zs[j + 1] };
    if (!real(c)) continue;
    const cx = mid(c.x0, c.x1), cz = mid(c.z0, c.z1);
    if (holes.some((h) => cx > h.x0 && cx < h.x1 && cz > h.z0 && cz < h.z1)) continue;
    out.push(c);
  }
  return out;
}

// ------------------------------------------------------------------------------- plinth and garden

/** The plot's wall, hedge and splayed gate: the same for the old villa and the new house. */
function plotEdge(P: Parts): ColliderSpec[] {
  const out: ColliderSpec[] = [];
  const conc = P.get('vConcrete');
  // Low concrete wall and clipped hedge on the plot line. The gate on the west is splayed (GATE in
  // Layout.ts): the last `splay` metres of wall each side turn 45° away from the drive, and the
  // piers stand at the inner ends of those wings, turned with them so their faces continue the
  // wing's. A car cutting across the plaza then meets a face parallel to its heading instead of
  // the inside corner between a straight wall and its pier, which is where the taxi's nose lodged.
  const hx = PLOT.hw - EDGE.inset, hz = PLOT.hd - EDGE.inset;
  const mouth = gateMouth();
  const runs: Rect[] = [
    { x0: -hx, x1: hx, z0: -hz - EDGE.t / 2, z1: -hz + EDGE.t / 2 },
    { x0: -hx, x1: hx, z0: hz - EDGE.t / 2, z1: hz + EDGE.t / 2 },
    { x0: hx - EDGE.t / 2, x1: hx + EDGE.t / 2, z0: -hz, z1: hz },
    { x0: -hx - EDGE.t / 2, x1: -hx + EDGE.t / 2, z0: -hz, z1: mouth.z0 },
    { x0: -hx - EDGE.t / 2, x1: -hx + EDGE.t / 2, z0: mouth.z1, z1: hz },
  ];
  for (const r of runs) {
    prism(conc, poly(r), 0, EDGE.wall);
    out.push(slab(r, 0, EDGE.wall + EDGE.hedge));
    box(P.get('vHedge'), mid(r.x0, r.x1), EDGE.wall + EDGE.hedge / 2, mid(r.z0, r.z1),
      r.x1 - r.x0 + 1.2, EDGE.hedge, r.z1 - r.z0 + 1.2);
  }
  const pierL = GATE.pierW * 1.6, guard = EDGE.wall + EDGE.hedge;
  for (const s of [-1, 1] as const) {
    const g = gateWing(s);
    // The wing, run half a thickness into the wall's corner so the mitre is closed.
    const o = { x: g.outer.x - g.dir.x * EDGE.t / 2, z: g.outer.z - g.dir.z * EDGE.t / 2 };
    const len = Math.hypot(g.inner.x - o.x, g.inner.z - o.z);
    const c = { x: (o.x + g.inner.x) / 2, z: (o.z + g.inner.z) / 2 };
    box(conc, c.x, EDGE.wall / 2, c.z, len, EDGE.wall, EDGE.t, { ry: g.yaw });
    out.push({ kind: 'box', center: [c.x, guard / 2, c.z], half: [len / 2, guard / 2, EDGE.t / 2], yaw: g.yaw });
    // The hedge on it stops where the pier starts, rather than growing out of the pier's face.
    const hl = len - pierL;
    box(P.get('vHedge'), o.x + g.dir.x * hl / 2, EDGE.wall + EDGE.hedge / 2, o.z + g.dir.z * hl / 2, hl, EDGE.hedge, EDGE.t + 1.2, { ry: g.yaw });
    // The pier is the thickened end of the wing: its drive-side face flush with the wing's, the
    // extra thickness on the garden side, its far end flush with the wing's end.
    const p = {
      x: g.inner.x - g.dir.x * pierL / 2 + g.back.x * (GATE.pierW - EDGE.t) / 2,
      z: g.inner.z - g.dir.z * pierL / 2 + g.back.z * (GATE.pierW - EDGE.t) / 2,
    };
    box(conc, p.x, GATE.pierH / 2, p.z, pierL, GATE.pierH, GATE.pierW, { ry: g.yaw });
    out.push({ kind: 'box', center: [p.x, GATE.pierH / 2, p.z], half: [pierL / 2, GATE.pierH / 2, GATE.pierW / 2], yaw: g.yaw });
  }
  return out;
}

// ------------------------------------------------------------------------------------------ house

/**
 * The grounds of the house: lawn, drive and court, the plot's edge and the trees that do not stand
 * where it does. The house itself is home/House.ts (a glb, lightmapped); its colliders come from house.json.
 */
function newGrounds(P: Parts): ColliderSpec[] {
  const conc = P.get('vCourt');
  // nothing is laid under the buildings: their floors are a few centimetres up, and the lawn's depth offset drew over them
  const built = [NEW_GARAGE, NEW_HOUSE, { x0: -12.0, x1: 0.12, z0: -3.88, z1: -1.6 }];
  for (const c of tileAround({ x0: -PLOT.hw, x1: PLOT.hw, z0: -PLOT.hd, z1: PLOT.hd }, built)) flat(P.get('vLawn'), poly(c), Y.lawn);
  flat(conc, driveInPoly(), Y.court);
  for (const c of tileAround(DRIVE.court, built)) flat(conc, poly(c), Y.court);
  // a path from the court along the porch's step; the apron in front of the roller door is the court itself
  flat(conc, poly({ x0: -9, x1: 0.6, z0: -1.6, z1: -0.5 }), Y.court);
  const out = plotEdge(P);
  // stone paving under the trellis and its tea table (the posts, the table and the stools are in the house's file)
  flat(P.get('vPave'), poly(NEW_TRELLIS), Y.path);
  // the pool: a raised stone surround with the water just under its lip, a strip of deck and two loungers on its south side
  const pl = NEW_POOL, stone = P.get('vTravertine'), w = 0.45;
  const ring: Rect[] = [
    { x0: pl.x0 - w, x1: pl.x1 + w, z0: pl.z0 - w, z1: pl.z0 }, { x0: pl.x0 - w, x1: pl.x1 + w, z0: pl.z1, z1: pl.z1 + w },
    { x0: pl.x0 - w, x1: pl.x0, z0: pl.z0, z1: pl.z1 }, { x0: pl.x1, x1: pl.x1 + w, z0: pl.z0, z1: pl.z1 },
  ];
  for (const r of ring) { prism(stone, poly(r), 0, pl.rim); out.push(slab(r, 0, pl.rim)); }
  flat(P.get('vLouvre'), poly(pl), 0.05);
  flat(P.get('vWaterDark'), poly(pl), pl.lip);
  out.push(slab(pl, 0, 0.12));
  const deck = { x0: pl.x0 - w, x1: pl.x1 + w, z0: pl.z1 + w, z1: pl.z1 + w + 2.6 };
  flat(P.get('vDeckLow'), poly(deck), Y.path);
  for (const lx of [pl.x0 + 1.6, pl.x0 + 4.0]) P.at(lx, Y.path, deck.z0 + 1.2, Math.PI, () => lounger(P));
  P.at(pl.x0 + 6.4, Y.path, deck.z0 + 1.3, 0, () => parasol(P, 2.4, 1.4));
  const trunk = P.get('vTrunk');
  const keep = grow({ x0: NEW_GARAGE.x0, x1: pl.x1 + w, z0: NEW_GARAGE.z0, z1: 6.5 }, 3.5);
  for (const [x, z, h] of TREES) {
    if (x > keep.x0 && x < keep.x1 && z > keep.z0 && z < keep.z1) continue;
    const th = h * 0.42;
    cyl(trunk, x, 0, z, 0.26, 0.18, th, 6);
    const r = h * 0.33, cy = th + (h - th) / 2, ch = h - th;
    blob(P, 'vLeaf', x, z, r, cy, ch);
    blob(P, 'vLeaf', x + (hash(x * 3.1 + z) - 0.5) * r * 0.8, z + (hash(z * 2.7 + x) - 0.5) * r * 0.8, r * 0.62, cy + ch * 0.16, ch * 0.66);
  }
  return out;
}

export interface VillaStatic { parts: Parts; colliders: ColliderSpec[]; footprint: [number, number][]; clear: [number, number][][]; height: number }

export function buildVillaStatic(): VillaStatic {
  const P = new Parts();
  const colliders = [...newGrounds(P), ...(HOUSE_DATA.colliders as ColliderSpec[])];
  return { parts: P, colliders, footprint: rectPoly(PLOT.hw, PLOT.hd), clear: [poly(DRIVE_CLEAR)], height: NEW_HOUSE.h };
}

/** Outside the footprint: the drive crossing the verge to 恒惠路's kerb. */
export function buildVillaExtras(): Parts {
  const P = new Parts();
  flat(P.get('vCourt'), poly(DRIVE.kerb), Y.court);
  return P;
}

/** Far LOD: the garage, the house's two storeys and the lawn as massing. */
export function buildVillaFar(): Parts {
  const P = new Parts();
  prism(P.get('vConcrete'), poly(NEW_GARAGE), 0, NEW_GARAGE.h);
  prism(P.get('vConcrete'), poly(NEW_HOUSE), 0, 3.2);
  prism(P.get('vTravertine'), poly(NEW_HOUSE), 3.2, NEW_HOUSE.h);
  flat(P.get('vLawn'), rectPoly(PLOT.hw, PLOT.hd), Y.lawn);
  return P;
}

/**
 * The roller garage door, built for home/index.ts to slide: the panel hangs from a group at the
 * head of the opening, so scaling that group is the whole animation.
 */
export function garageDoor(mats: Record<string, THREE.Material>): THREE.Group {
  const P = new Parts();
  const b = P.get('vLouvre'), l = P.get('vLight');
  box(b, 0, 0, 0, DOOR.t, DOOR.h, DOOR.w);
  for (let i = 0; i < 5; i++) {
    box(l, -DOOR.t / 2 - 0.015, -DOOR.h / 2 + (i + 0.5) * (DOOR.h / 5), 0, 0.03, 0.04, DOOR.w - 0.5);
  }
  const g = P.build(mats);
  g.name = 'garageDoor';
  return g;
}

