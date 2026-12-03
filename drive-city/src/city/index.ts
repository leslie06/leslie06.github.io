import * as changanLamps from './visual/ChanganLamps';
import { afterTitle, boot } from '../core/Boot';
import * as THREE from 'three';
import type { Engine } from '../core/Engine';
import { CG, groups } from '../core/Physics';
import type { EnvUniforms, LandmarkDef, LandmarkModel, RenderApi, WorldApi } from '../game/Contracts';
import type { RenderSystem } from '../render/RenderSystem';
import { TAXI } from '../vehicle/Spec';
import { loadCity, loadNetwork, unpackSkyline, type Manifest, type Network, type Skyline, type SkylinePack } from './Data';
import { project } from './Geo';
import { createCityMaterials } from './Materials';
import { Routes } from './Routes';
import { findDeadEnds } from './DeadEnds';
import { carStops } from './landmarks/CarStops';
import { disposeGlbLandmark, glbTextureCap } from './landmarks/glb/Glb';
import { lowMem } from '../core/Quality';
import { placeDeadEndSigns } from './visual/DeadEndSigns';
import { placeGuideSigns } from './visual/GuideSigns';
import { decodeRail, placeRailways, railZones, type RailFileV2 } from './visual/Railways';
import { placeTrains } from './visual/Trains';
import { placeTunnels, trenchZones, type TunnelsFile } from './visual/Tunnels';
import { footbridgeZones, placeFootbridges, underFootbridge, type FootbridgesFile } from './visual/Footbridges';
import { entranceZones, placeSubwayEntrances, type EntrancesFile } from './visual/SubwayEntrances';
import type { Closure, GuideSign } from './Signs';
import { SkylineLod } from './Skyline';
import { FarLayer } from './far';
import { CityStreamer, spawnTileWorkers } from './Streamer';
import { ShopFronts } from './visual/ShopFronts';
import { undergroundHoles } from '../underground/Layout';
import { mountainOn, WEST } from '../mountain/Data';
import { shortcutClear, stuntClear } from '../stunts/Structures';
import { overlaps } from './Clear';
import { JUMPS, OVERPASSES, SHORTCUTS } from '../stunts/spots';

export interface CityApi {
  name: 'city';
  manifest: Manifest;
  routes: Routes;
  streamer: CityStreamer;
}

// Optional until the landmark models land: a missing module must not break the build.
const landmarkModules = import.meta.glob('./landmarks/index.ts');

async function loadLandmarks(): Promise<LandmarkDef[]> {
  const loader = landmarkModules['./landmarks/index.ts'];
  if (!loader) return [];
  try { return ((await loader()) as { LANDMARKS?: LandmarkDef[] }).LANDMARKS ?? []; }
  catch (e) { console.warn('[city] landmarks unavailable', e); return []; }
}

/**
 * Landmarks at their OSM anchors, with colliders; returns their footprints and clear zones in world
 * XZ (flat), and a promise for the ones that load later (glb, see LandmarkDef.load). `?glb=0` leaves
 * the imported glb landmarks out altogether.
 *
 * The glb downloads wait for `gate` (the spawn's tiles) and then go nearest `from` first, two at a
 * time: fetched all at once at boot, 11 MB of them shared GitHub Pages' one HTTP/2 connection with
 * the tiles, textures and scripts the boot needs, and the live game took 166 s to become playable
 * instead of 48 (`.scratch/boottime.mjs`).
 */
/** Landmarks drawn: all within `near` m, and past that those whose height over distance is above `tall` (see placeLandmarks). */
export const LANDMARK_SIGHT: Record<'low' | 'medium' | 'high', { near: number; tall: number }> = {
  low: { near: 1200, tall: 0.03 }, medium: { near: 1800, tall: 0.022 }, high: { near: 2600, tall: 0.016 },
};

function placeLandmarks(engine: Engine, env: EnvUniforms, defs: LandmarkDef[], gate: Promise<void>, from: [number, number]): { footprints: number[][]; areas: { id: string; rings: number[][]; height: number }[]; clear: number[][]; trees: number[]; loaded: Promise<void> } {
  // The glb landmarks' pictures (glb/Glb.ts): a phone keeps them small (512, the night windows 256), a computer as its tier
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  glbTextureCap.max = touch ? 512 : engine.quality.textureRes;
  glbTextureCap.night = touch ? 256 : glbTextureCap.max;
  glbTextureCap.freeGeometry = touch;
  /** ?nostone skips the walkable stone colliders (for measuring what they cost). */
  const params = new URLSearchParams(location.search);
  const noStone = params.has('nostone');
  if (params.get('glb') === '0') defs = defs.filter((d) => !d.load);
  const { R, world } = engine.physics;
  const footprints: number[][] = [], clear: number[][] = [], trees: number[] = [], areas: { id: string; rings: number[][]; height: number }[] = [];
  /** A glb landmark to load: `live` while its model is in the scene, `busy` while loading, `failed` if it never will. */
  type Job = { x: number; z: number; d: number; live: boolean; busy: boolean; failed: boolean; run: () => Promise<void>; unload: () => void };
  const jobs: Job[] = [];
  const body = world.createRigidBody(R.RigidBodyDesc.fixed());
  const g = groups(CG.WORLD, CG.ALL);
  /** Same world geometry, but invisible to cars: see ColliderSpec.walkOnly. */
  const gWalk = groups(CG.WORLD, CG.ALL & ~CG.CAR);
  /** Only vehicles meet it: see ColliderSpec.carOnly and CarStops.ts. */
  const gCar = groups(CG.WORLD, CG.CAR);
  /** What is in the scene, for `LANDMARK_SIGHT`: each landmark's group, where, how tall. */
  const shown = new Map<string, { group: THREE.Object3D; x: number; z: number; h: number }>();
  const place = (def: LandmarkDef, model: LandmarkModel, colliders = true) => {
    const [x, z] = project(def.lat, def.lon);
    const rot = -def.headingDeg * Math.PI / 180;
    const c = Math.cos(rot), s = Math.sin(rot);
    const toWorld = (lx: number, lz: number): [number, number] => [x + lx * c + lz * s, z - lx * s + lz * c];
    model.group.position.set(x, 0, z);
    model.group.rotation.y = rot;
    model.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    model.group.name = `landmark ${def.id}`;
    engine.scene.add(model.group);
    shown.set(def.id, { group: model.group, x, z, h: Math.max(1, model.height) });
    if (!colliders) return;
    // Stone you can stand on. Terraces, steps and bridges are geometry only, so the player used to
    // stand on the ground *under* them and looked buried. Build trimesh colliders from the stone
    // meshes, preferring the far LOD (same shape, a fraction of the triangles).
    model.group.updateMatrixWorld(true);
    const stone = noStone ? /(?!)/ : /^(marble|paving|granite|stone)/i;
    const roots = [model.group.getObjectByName('far') ?? model.group.getObjectByName('detail'), model.group.getObjectByName('extras')];
    const wp = new THREE.Vector3();
    for (const root of roots) {
      root?.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !stone.test(mesh.name)) return;
        const geo = mesh.geometry as THREE.BufferGeometry;
        const pos = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
        const index = geo.getIndex();
        const tris = (index ? index.count : (pos?.count ?? 0)) / 3;
        if (!pos || tris < 1 || tris > 60000) return;
        const verts = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          wp.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
          verts[i * 3] = wp.x; verts[i * 3 + 1] = wp.y; verts[i * 3 + 2] = wp.z;
        }
        const idx = index ? Uint32Array.from(index.array) : Uint32Array.from({ length: pos.count }, (_, i) => i);
        engine.physics.tag(world.createCollider(R.ColliderDesc.trimesh(verts, idx).setCollisionGroups(g).setFriction(0.8), body), { surface: 'concrete', tag: `landmark:${def.id}` });
      });
    }
    for (const sp of [...model.colliders, ...carStops(model.colliders)]) {
      let desc: import('@dimforge/rapier3d-compat').ColliderDesc | null = null;
      if (sp.kind === 'box') {
        const [wx, wz] = toWorld(sp.center[0], sp.center[2]);
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot + (sp.yaw ?? 0));
        desc = R.ColliderDesc.cuboid(sp.half[0], sp.half[1], sp.half[2]).setTranslation(wx, sp.center[1], wz).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
      } else if (sp.kind === 'cylinder') {
        const [wx, wz] = toWorld(sp.center[0], sp.center[2]);
        desc = R.ColliderDesc.cylinder(sp.halfHeight, sp.radius).setTranslation(wx, sp.center[1], wz);
      } else {
        const pts = new Float32Array(sp.points.length);
        for (let i = 0; i < sp.points.length; i += 3) { const [wx, wz] = toWorld(sp.points[i], sp.points[i + 2]); pts[i] = wx; pts[i + 1] = sp.points[i + 1]; pts[i + 2] = wz; }
        desc = sp.kind === 'trimesh' ? R.ColliderDesc.trimesh(pts, Uint32Array.from(sp.indices)) : R.ColliderDesc.convexHull(pts);
      }
      if (desc) engine.physics.tag(world.createCollider(desc.setCollisionGroups(sp.walkOnly ? gWalk : sp.carOnly ? gCar : g).setFriction(0.6), body), { surface: 'concrete', tag: `landmark:${def.id}` });
    }
  };
  for (const def of defs) {
    let model;
    try { model = def.build(env); } catch (e) { console.warn('[city] landmark', def.id, e); continue; }
    const [x, z] = project(def.lat, def.lon);
    const rot = -def.headingDeg * Math.PI / 180;
    const c = Math.cos(rot), s = Math.sin(rot);
    const toWorld = (lx: number, lz: number): [number, number] => [x + lx * c + lz * s, z - lx * s + lz * c];
    const rings = [model.footprint, ...(model.moreFootprints ?? [])].map((f) => f.flatMap(([lx, lz]) => toWorld(lx, lz)));
    footprints.push(...rings);
    areas.push({ id: def.id, rings, height: model.height });
    for (const zone of model.clear ?? []) clear.push(zone.flatMap(([lx, lz]) => toWorld(lx, lz)));
    const tr = model.trees ?? [];
    for (let i = 0; i < tr.length; i += 4) trees.push(...toWorld(tr[i], tr[i + 1]), tr[i + 2], tr[i + 3]);
    place(def, model);
    // A glb: the boot has what it needs (the footprint); the model and its colliders come when loaded.
    if (def.load) {
      const placeholder = model.group, load = def.load;
      let group: THREE.Object3D | null = null, placed = false;
      const job: Job = {
        x, z, d: Math.hypot(x - from[0], z - from[1]), live: false, busy: false, failed: false,
        run: () => load(env).then((m) => {
          engine.get<RenderSystem>('render')?.prepare?.(m.group);
          engine.scene.remove(placeholder);
          // its colliders stay when the model goes (`unload`): made once
          place(def, m, !placed);
          placed = true; group = m.group; job.live = true;
        }).catch((e) => { job.failed = true; console.warn('[city] landmark', def.id, 'did not load', e); }),
        unload: () => {
          if (!group) return;
          engine.scene.remove(group);
          disposeGlbLandmark(group);
          group = null; job.live = false;
          // its stand-in back (a tower's prism: the skyline keeps it while the model is away)
          engine.scene.add(placeholder);
          shown.set(def.id, { group: placeholder, x, z, h: Math.max(1, model.height) });
        },
      };
      jobs.push(job);
    }
  }
  jobs.sort((a, b) => a.d - b.d);
  // A phone loads only the landmarks within `reach` of the camera, the nearest first, and the rest as it comes within
  // reach (checked every 2 s); a computer all of them, nearest the spawn first. 2026-10-19 (an iPhone's crashed tab): all
  // 69 came in a minute into every session, ~150 MB of geometry and most of a GB of pictures, wherever you were.
  // `loaded`: everything within reach is in (everything, on a computer).
  // 2026-10-25 (an iPhone on high, 「开高画质玩了一会重新加载了」): nothing let them go again, so a drive round the city piled them
  // up - touring them all, 12 to 56 in the scene took the GPU process 1.03 -> 1.41 GB and the two processes' peak 3.3 -> 4.2 GB
  // (`.scratch/phone/tour.mjs`). A phone now drops one `unload` m off (past `reach`, so one at the edge does not come and go)
  // and loads it again on the way back; its colliders stay.
  // (省内存, core/Quality.ts: nearer still - 1.4 km in, 2.2 km out)
  const reach = touch ? (lowMem ? 1400 : 2200) : Infinity, unload = touch ? (lowMem ? 2200 : 3200) : Infinity;
  const dist = (j: Job) => Math.hypot(j.x - engine.camera.position.x, j.z - engine.camera.position.z);
  const next = (): Job | null => {
    let best: Job | null = null, bd = Infinity;
    for (const j of jobs) {
      if (j.live || j.busy || j.failed) continue;
      if (!Number.isFinite(reach)) return j;   // sorted from the spawn: a computer takes them in order
      const d = dist(j);
      if (d < bd) { bd = d; best = j; }
    }
    return bd > reach ? null : best;
  };
  let settle: () => void = () => {};
  const settled = new Promise<void>((r) => { settle = r; });
  // before every load too: arriving somewhere new queues a string of loads, and the ones left behind must go first
  const drop = () => { if (Number.isFinite(unload)) for (const k of jobs) if (k.live && !k.busy && dist(k) > unload) k.unload(); };
  const worker = async () => {
    for (;;) {
      drop();
      const j = next();
      if (j) { j.busy = true; await j.run(); j.busy = false; continue; }
      settle();
      if (!Number.isFinite(unload)) break;   // a computer: all in, for good
      await new Promise((r) => setTimeout(r, 2000));
    }
    settle();
  };
  // Out of sight, out of the frame (2026-11-26, 「电脑版一直很卡」): a computer keeps all 69 in the scene, each drawn in full
  // whatever the distance, and from 建国门 low drew 567 draw calls a frame, 304 of them landmarks, most of them 5-12 km off
  // (白塔, 白云观, 景山 ... at 6-10 km: a few pixels in the haze, when the city lets them be seen at all). Kept: anything within
  // `near` m, and past it what stands tall enough to be on the skyline (`tall` rad of height over distance).
  // `?sight=0`: all of them, as before (to compare)
  const S = params.get('sight') === '0' ? { near: Infinity, tall: 0 } : LANDMARK_SIGHT[engine.quality.tier];
  const sight = { name: 'landmarkSight', t: 0, update(dt: number) {
    if ((this.t -= dt) > 0) return;
    this.t = 0.25;
    const cx = engine.camera.position.x, cz = engine.camera.position.z;
    for (const v of shown.values()) {
      const d = Math.hypot(v.x - cx, v.z - cz);
      v.group.visible = d < S.near || v.h / d > S.tall;
    }
  } };
  engine.add(sight);
  // two at a time on a computer; one on a phone, where two files' parsing at once was the page's tallest spike
  const loaded = gate.then(() => { void worker(); if (!touch) void worker(); return settled; });
  return { footprints, areas, clear, trees, loaded };
}

/**
 * Central Beijing from OpenStreetMap: 天安门 to 国贸, 故宫 to 天坛. Ground and colliders, the
 * streamed tiles, the far skyline, the landmarks, and the street-name lookup for the HUD.
 */
/**
 * The guide signs and the railways (half a megabyte compressed between them) download after the boot,
 * once the spawn's tiles are in: on a slow link they held up the first drive (2026-10-02, the live
 * game took minutes to become playable). Shot mode keeps them in the boot, for the same picture every run.
 */
const DEFER_EXTRAS = !new URLSearchParams(location.search).has('shot') || new URLSearchParams(location.search).has('defer');
const RAIL_ON = new URLSearchParams(location.search).get('rail') !== '0';
/** Trains on the railways (`?trains=0` for none). */
const TRAINS_ON = new URLSearchParams(location.search).get('trains') !== '0';

export async function install(engine: Engine): Promise<void> {
  const { scene, physics } = engine;
  const render = engine.get<RenderApi>('render');
  const env: EnvUniforms = render?.uniforms ?? { uNight: { value: 0 }, uWet: { value: 0 }, uTime: { value: 0 } };
  // The tile workers first: their module fetch is 42 KB the boot cannot finish without, and it must
  // go out before the facade photos below take the connection for the next minute (see Streamer).
  const tileWorkers = spawnTileWorkers();
  // The spawn's tiles in: the glb landmarks, the trees, the photo textures (outside shot mode) and the
  // extras below wait for it.
  let openGate = () => {};
  const bootDone = new Promise<void>((r) => { openGate = r; });
  // the loading bar counts the files as they arrive, weighted by size (those left for later count nothing; the
  // total is complete before any resolves: the array below is built synchronously)
  let got = 0, total = 0;
  const track = <T>(p: T | Promise<T>, w = 1): Promise<T> => {
    if (p == null) return Promise.resolve(p);
    total += w;
    return Promise.resolve(p).finally(() => { got += w; boot.sub(got / total); });
  };
  boot.stage(0.55, 0.85, 'boot.city', 17);
  const [manifest, network, skyline, mats, defs, signs, entrances, footbridges, rail, tunnels] = await Promise.all([
    track(loadCity<Manifest>('manifest.json')), track(loadNetwork(), 6), track(DEFER_EXTRAS ? null : loadCity<Skyline | SkylinePack>('skyline.json').then(unpackSkyline)),
    track(createCityMaterials(engine, env, DEFER_EXTRAS ? bootDone : undefined), 2), track(loadLandmarks()),
    // The guide signs (city/Signs.ts, placed by the build): optional, the city runs without them, and
    // after the boot (below) unless in shot mode.
    track(DEFER_EXTRAS ? null : loadCity<{ signs: GuideSign[]; closures: Closure[] }>('signs.json').catch(() => null)),
    // The subway entrances (scripts/city/entrances.mjs): optional too.
    track(new URLSearchParams(location.search).get('subway') === '0' ? null : loadCity<EntrancesFile>('entrances.json').catch(() => null)),
    // The footbridges (scripts/city/footbridges.mjs): optional too.
    track(new URLSearchParams(location.search).get('footbridges') === '0' ? null : loadCity<FootbridgesFile>('footbridges.json').catch(() => null)),
    // The railways above ground (scripts/city/railways.mjs): optional too.
    track(DEFER_EXTRAS || !RAIL_ON ? null : loadCity<RailFileV2>('rail.json').catch(() => null)),
    // The underpasses' trenches and tunnels (build.mjs): without them the sunk roads would have no floor.
    track(loadCity<TunnelsFile>('tunnels.json').catch(() => null)),
  ]);
  boot.stage(0.85, 0.86, 'boot.build', 1);
  const b = manifest.bounds;
  const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;

  // Ground: one collider at road level, one plane of paving with metre UVs - both with a hole where
  // the underground car park goes down (underground/): the collider round the whole car park (its
  // own floors and roof slab take over), the plane round its open ramp only (the roof slab is
  // street, drawn by this plane).
  const R = physics.R;
  const gbody = physics.world.createRigidBody(R.RigidBodyDesc.fixed());
  // the whole data box and a margin (a fixed 26 km left the east of the 2026-10-14 corridors, past x 16450, with
  // no ground: cars fell through on 京通快速路 at 116.59)
  const size = Math.max(26000, Math.max(b.x1 - b.x0, b.z1 - b.z0) + 1000), E = size / 2;
  const hole = undergroundHoles();
  // The underpasses' open trenches are holes in the ground too (a ring each, x, z pairs).
  const trenches = (tunnels?.holes ?? []).map((r) => { const P: [number, number][] = []; for (let i = 0; i < r.length; i += 2) P.push([r[i], r[i + 1]]); return P; });
  // The collider: windows cut out of the plane - the car park's whole footprint (its own floors and roof
  // slab take over) and a rectangle round each group of trenches, filled by a flat trimesh with the
  // trenches left out - and the rest as cuboids, column by column between the windows' edges.
  type Win = { x0: number; z0: number; x1: number; z1: number; holes: [number, number][][] };
  let wins: Win[] = trenches.map((P) => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [x, z] of P) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
    return { x0: x0 - 2, z0: z0 - 2, x1: x1 + 2, z1: z1 + 2, holes: [P] };
  });
  for (let merged = true; merged;) {
    merged = false;
    outer: for (let i = 0; i < wins.length; i++) for (let j = i + 1; j < wins.length; j++) {
      const a = wins[i], b = wins[j];
      if (a.x1 < b.x0 || b.x1 < a.x0 || a.z1 < b.z0 || b.z1 < a.z0) continue;
      wins[i] = { x0: Math.min(a.x0, b.x0), z0: Math.min(a.z0, b.z0), x1: Math.max(a.x1, b.x1), z1: Math.max(a.z1, b.z1), holes: [...a.holes, ...b.holes] };
      wins.splice(j, 1); merged = true; break outer;
    }
  }
  const cut: { x0: number; z0: number; x1: number; z1: number }[] = [...wins];
  if (hole) cut.push(hole.all);
  const xs = [...new Set([cx - E, cx + E, ...cut.flatMap((w) => [w.x0, w.x1])])].sort((a, b) => a - b);
  const slabs: [number, number, number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const xa = xs[i], xb = xs[i + 1];
    const zs = cut.filter((w) => w.x0 <= xa && w.x1 >= xb).map((w) => [w.z0, w.z1] as [number, number]).sort((a, b) => a[0] - b[0]);
    let z = cz - E;
    for (const [za, zb] of zs) { if (za > z) slabs.push([xa, z, xb, za]); z = Math.max(z, zb); }
    if (z < cz + E) slabs.push([xa, z, xb, cz + E]);
  }
  for (const [x0, z0, x1, z1] of slabs) {
    const ground = physics.world.createCollider(R.ColliderDesc.cuboid((x1 - x0) / 2, 1, (z1 - z0) / 2).setTranslation((x0 + x1) / 2, -0.97, (z0 + z1) / 2).setFriction(0.95)
      .setCollisionGroups(groups(CG.WORLD, CG.ALL)), gbody);
    physics.tag(ground, { surface: 'asphalt' });
  }
  for (const w of wins) {
    const contour = [new THREE.Vector2(w.x0, w.z0), new THREE.Vector2(w.x1, w.z0), new THREE.Vector2(w.x1, w.z1), new THREE.Vector2(w.x0, w.z1)];
    const holes = w.holes.map((P) => P.map(([x, z]) => new THREE.Vector2(x, z)));
    const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
    const pts = [...contour, ...holes.flat()];
    const verts = new Float32Array(pts.length * 3);
    pts.forEach((p, k) => verts.set([p.x, 0.03, p.y], k * 3));
    const idx = new Uint32Array(tris.flat());
    const col = physics.world.createCollider(R.ColliderDesc.trimesh(verts, idx).setFriction(0.95).setCollisionGroups(groups(CG.WORLD, CG.ALL)), gbody);
    physics.tag(col, { surface: 'asphalt' });
  }
  // The plane: a hole for the car park's open ramp and for each trench. Shape space is (x, y) facing +z;
  // laid down with rotateX(-90°) its y becomes -z and it faces up, so outlines are given as (x, -z).
  const v = (x: number, z: number) => new THREE.Vector2(x, -z);
  // a notch on the west for the hills (mountain/), from the edge of the data out
  const W = mountainOn() && WEST.x1 > cx - E ? WEST : null;
  const shape = new THREE.Shape(W
    ? [v(cx - E, cz - E), v(cx + E, cz - E), v(cx + E, cz + E), v(cx - E, cz + E), v(cx - E, Math.max(W.z1, cz - E)), v(W.x1, Math.max(W.z1, cz - E)), v(W.x1, Math.min(W.z0, cz + E)), v(cx - E, Math.min(W.z0, cz + E))]
    : [v(cx - E, cz - E), v(cx + E, cz - E), v(cx + E, cz + E), v(cx - E, cz + E)]);
  if (hole) { const o = hole.open; shape.holes.push(new THREE.Path([v(o.x0, o.z0), v(o.x0, o.z1), v(o.x1, o.z1), v(o.x1, o.z0)])); }
  for (const P of trenches) shape.holes.push(new THREE.Path(P.map(([x, z]) => v(x, z))));
  const pg = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
  const uv = pg.getAttribute('uv') as THREE.BufferAttribute, pos = pg.getAttribute('position');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i), pos.getZ(i));
  const groundMesh = new THREE.Mesh(pg, mats.ground);
  groundMesh.receiveShadow = true;
  groundMesh.name = 'ground';
  scene.add(groundMesh);

  // The spawn's tiles first; the glb landmarks and the Blender trees download after them.
  const { footprints, areas: landmarkAreas, clear, trees: landmarkTrees, loaded: landmarksLoaded } = placeLandmarks(engine, env, defs, bootDone, [manifest.spawn.x, manifest.spawn.z]);
  clear.push(...shortcutClear(SHORTCUTS), ...stuntClear(JUMPS, OVERPASSES));
  // Each kiosk keeps its ground clear of trees, lamps and kerb furniture, and takes the place of the
  // small box OSM drew for it.
  if (entrances) {
    // A kiosk standing in a stunt ramp's or overpass's run goes (ramp 9's run-up ended against one, 2026-10-03):
    // the runs were placed before the kiosks, and moving a ramp would renumber everyone's progress.
    const runs = stuntClear(JUMPS, OVERPASSES), zones = entranceZones(entrances);
    entrances.e = entrances.e.filter((_, i) => !runs.some((r) => overlaps(zones[i], r)));
    clear.push(...entranceZones(entrances));
  }
  // The far skyline: at once in shot mode, else after the boot (DEFER_EXTRAS: 0.36 MB the first drive
  // does not need - the streamed tiles cover the near city).
  let sky: SkylineLod | null = null;
  const putSky = (data: Skyline) => {
    sky = new SkylineLod(data, env);
    sky.exclude(footprints);
    scene.add(sky.mesh);
    sky.setDetailed(streamer.loadedKeys);
  };
  const streamer = new CityStreamer(engine, manifest, mats, env, footprints, await tileWorkers, clear, landmarkTrees);
  streamer.setNetwork(network);
  streamer.streetClear = [...(footbridges ? footbridgeZones(footbridges) : []), ...(rail ? railZones(rail) : [])];
  // 长安街的华灯（visual/ChanganLamps.ts）：原来的路灯和护栏在建网格时就去掉，要在第一批分块之前
  if (network) changanLamps.install(engine, streamer, network);
  // nothing stands in a trench: no tree, lamp, bin or building
  if (tunnels) clear.push(...trenchZones(tunnels));
  // 远景层（far/，2026-12-03）：细节分块以外的地面和矮楼，按细节分块掩码让开
  const far = mats.far && new URLSearchParams(location.search).get('far') !== '0' ? new FarLayer(engine, mats.far.mask, mats.far.ground, env, footprints) : null;
  if (far) { far.setDetailed(streamer.loadedKeys); engine.add(far); }
  streamer.onDetailChange = (keys) => { sky?.setDetailed(keys); far?.setDetailed(keys); };
  if (skyline) putSky(skyline);
  engine.add(streamer);
  engine.add(streamer.knocks);
  // What stands in front of the shops near the camera (visual/ShopFronts.ts); `?shops=0` off. The pavement goods not on low.
  if (new URLSearchParams(location.search).get('shops') !== '0') {
    const tier = engine.quality.tier;
    engine.add(new ShopFronts(engine.scene, streamer, env, tier === 'low' ? 70 : tier === 'medium' ? 100 : 130, tier !== 'low'));
  }
  const routes = new Routes(network);
  // 此路不通 at the mouth of every dead-end branch (「我把车开到了故宫，发现进了死胡同，开不出去了」).
  placeDeadEndSigns(engine, network, findDeadEnds(network, { ...manifest.bounds, regions: manifest.regions }), env);
  // A guide sign whose pole or plate stands under a footbridge's deck would hang through its girder (19 of 4877): left out.
  const putSigns = (sg: typeof signs) => {
    if (!sg || new URLSearchParams(location.search).get('signs') === '0') return;
    if (footbridges) sg.signs = sg.signs.filter((g) => !underFootbridge(footbridges, g));
    placeGuideSigns(engine, sg, env);
  };
  putSigns(signs);
  if (entrances) placeSubwayEntrances(engine, entrances, env);
  if (footbridges) placeFootbridges(engine, footbridges);
  if (rail) { placeRailways(engine, rail, footprints); if (TRAINS_ON) placeTrains(engine, decodeRail(rail), env); }
  if (tunnels) placeTunnels(engine, tunnels);

  const sp = manifest.spawn;
  const hx = Math.sin(sp.yaw), hz = Math.cos(sp.yaw);
  boot.stage(0.86, 0.96, 'boot.tiles', 6);
  await streamer.preload(sp.x, sp.z, (f) => boot.sub(f));
  // What the boot does not need goes once the title is up (shot mode waits for all of it, at once).
  const later = (f: () => void) => { if (DEFER_EXTRAS) void afterTitle.then(f); else f(); };
  later(openGate);
  // the far skyline (the title's view shows it: it rises behind the attract drive a few seconds in on a slow link)
  if (!skyline) later(() => void loadCity<Skyline | SkylinePack>('skyline.json').then(unpackSkyline).then(putSky, () => {}));
  // The extras the boot did not wait for (DEFER_EXTRAS): the railways' street clearing reaches the tiles
  // already built by building them again (CityStreamer.addStreetClear).
  const extrasLoaded = !DEFER_EXTRAS ? Promise.resolve() : (async () => {
    // not while the boot still downloads: when the player starts, or 20 s into the title's attract drive (20 s from
    // here was before the title on a slow link, and signs.json alone is 2 MB)
    await new Promise<void>((r) => { const off = engine.events.on('game:start', () => { off?.(); r(); }); void afterTitle.then(() => setTimeout(r, 20000)); });
    const [sg, rl] = await Promise.all([
      loadCity<{ signs: GuideSign[]; closures: Closure[] }>('signs.json').catch(() => null),
      RAIL_ON ? loadCity<RailFileV2>('rail.json').catch(() => null) : null,
    ]);
    putSigns(sg);
    if (rl) { streamer.addStreetClear(railZones(rl)); placeRailways(engine, rl, footprints); if (TRAINS_ON) placeTrains(engine, decodeRail(rl), env); }
  })();
  later(() => streamer.loadTrees());
  const path = routes.ahead(sp.x, sp.z, hx, hz, 3500);

  const api: WorldApi & { manifest: Manifest; routes: Routes; streamer: CityStreamer; landmarksLoaded: Promise<void>; extrasLoaded: Promise<void>; far: FarLayer | null } = {
    name: 'world',
    /** Resolves once the guide signs and railways are placed (they load after the boot outside shot mode). */
    extrasLoaded,
    /** Resolves once every glb landmark is in (probes and shots of one wait on it). */
    landmarksLoaded,
    spawn: { x: sp.x, y: 0.03 + TAXI.wheelRadius + 0.08, z: sp.z, yaw: sp.yaw },
    attract: { path, closed: false, speed: 15, start: { x: sp.x, z: sp.z, yaw: sp.yaw } },
    placeName: (x, z) => routes.nameAt(x, z),
    preload: (x, z) => streamer.preload(x, z),
    solidAt: (x, z, r) => streamer.solidAt(x, z, r),
    sharedBike: (x, z, r) => streamer.knocks.nearestBike(x, z, r),
    takeSharedBike: (b) => streamer.knocks.hide('bike', b.x, b.z),
    trenches: tunnels?.holes ?? [],
    landmarkAreas,
    manifest, routes, streamer, far,
  };
  engine.add(api);

  // ODbL attribution, always visible and out of the way.
  const credit = document.createElement('div');
  // A phone's short screen shows a short line (2026-10-20: the whole list ran across the bottom under the car); the map
  // screen shows the whole of it.
  credit.className = 'dc-credit';
  const full = document.createElement('span'), short = document.createElement('span');
  full.className = 'f'; full.textContent = manifest.attribution;
  short.className = 's'; short.textContent = '© OpenStreetMap contributors (ODbL) …'; short.style.display = 'none';
  credit.append(full, short);
  credit.style.cssText = 'position:fixed;right:6px;bottom:2px;z-index:30;font:10px/1.4 system-ui,sans-serif;color:rgba(255,255,255,.55);pointer-events:none;text-shadow:0 1px 2px rgba(0,0,0,.6)';
  document.body.appendChild(credit);
}
