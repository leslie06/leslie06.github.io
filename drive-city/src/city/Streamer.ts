import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { Engine, System } from '../core/Engine';
import { CG, groups } from '../core/Physics';
import type { EnvUniforms } from '../game/Contracts';
import type { RenderSystem } from '../render/RenderSystem';
import type { Manifest, Network, RoadPiece } from './Data';
import type { CityMaterials } from './Materials';
import type { TileResult } from './tileWorker';
import { TILE, tileOf } from './Geo';
import { treeGeometries, treeMaterials, lampGeometries, LAMP_REACH } from './Vegetation';
import { loadBlenderTrees, TREE_VARIANTS, useTreeMap, variantGeometry } from './visual/BlenderTrees';
import { furnitureGeometries, furnitureMaterials } from './visual/FurnitureGeo';
import type { Furniture } from './visual/StreetFurniture';
import { StreetKnocks } from './Knock';
import { freeAfterUpload, glbTextureCap } from './landmarks/glb/Glb';

const RAIL_COLOURS = [[1, 1, 1], [0.86, 0.93, 1]];
const BIKE_COLOURS = [[0.98, 0.74, 0.08], [0.16, 0.5, 0.92], [0.28, 0.72, 0.36]];

const BASE: string = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';

interface Tile {
  key: string; ix: number; iz: number;
  group: THREE.Group;
  colVerts: Float32Array; colIdx: Uint32Array;
  deckVerts?: Float32Array; deckIdx?: Uint32Array;
  /** Lamps on the decks' parapets, [x, y, z, yaw]: drawn and lighting the road like the others, no colliders. */
  deckLamps: number[];
  trees: number[]; lamps: number[];
  /** On the low tier, whether this is the focus tile (the only one drawing its roof things there). */
  focus: boolean;
  body: RAPIER_NS.RigidBody | null;
  /** Tiles two or more away drop pavements and paint (a few pixels there): two draw calls each. */
  far: boolean;
}

/** Instanced pool fed by the loaded tiles: one draw call per part per type, rebuilt when the set changes. */
/** The Blender roof things on the near tiles (`?roofprops=0` hides them, for A/B). */
const ROOF_PROPS = typeof location === 'undefined' || new URLSearchParams(location.search).get('roofprops') !== '0';

/** Railings nearer the focus than this are the full model, the rest the flat one. */
const RAIL_NEAR = 90;
/** Shared bikes, bins and bus shelters are Blender's models within these (m), the old boxes beyond. */
const BIKE_NEAR = 50, SHELTER_NEAR = 160, BIN_NEAR = 45;

/** Which of n variants the tree at (x, z) is: a hash of its position, the same every refill. */
function variantOf(x: number, z: number, n: number): number {
  const h = Math.sin(x * 12.9898 + z * 78.233 + 3.7) * 43758.5453;
  return Math.floor((h - Math.floor(h)) * n);
}

class InstancePool {
  readonly meshes: THREE.InstancedMesh[];
  constructor(parts: { geo: THREE.BufferGeometry; mat: THREE.Material; shadow: boolean; depth?: THREE.Material }[], private cap: number, scene: THREE.Scene, colours = false, name = 'pool') {
    this.meshes = parts.map(({ geo, mat, shadow, depth }, i) => {
      const m = new THREE.InstancedMesh(geo, mat, cap);
      m.name = parts.length > 1 ? `${name}:${i}` : name;
      m.count = 0; m.frustumCulled = false; m.castShadow = shadow; m.receiveShadow = true;
      if (depth) m.customDepthMaterial = depth;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (colours) { m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3); m.instanceColor.setUsage(THREE.DynamicDrawUsage); }
      scene.add(m);
      return m;
    });
  }
  /**
   * `lists` are flat mat4 arrays (16 floats per instance), one per contributing tile; `colours` RGB
   * per instance. With `keep`, only instances whose position passes it are copied (distance LOD).
   */
  set(lists: Float32Array[], colours?: Float32Array[], keep?: (x: number, z: number) => boolean): void {
    let n = 0;
    for (const mesh of this.meshes) {
      const dst = mesh.instanceMatrix.array as Float32Array;
      const cdst = mesh.instanceColor?.array as Float32Array | undefined;
      n = 0;
      lists.forEach((l, li) => {
        const c = colours?.[li];
        if (keep) {
          for (let i = 0, k = 0; i < l.length && n < this.cap; i += 16, k += 3) {
            if (!keep(l[i + 12], l[i + 14])) continue;
            dst.set(l.subarray(i, i + 16), n * 16);
            if (cdst && c) cdst.set(c.subarray(k, k + 3), n * 3);
            n++;
          }
          return;
        }
        const take = Math.min(l.length / 16, this.cap - n);
        if (take <= 0) return;
        dst.set(take * 16 === l.length ? l : l.subarray(0, take * 16), n * 16);
        if (cdst && c) cdst.set(c.subarray(0, take * 3), n * 3);
        n += take;
      });
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
}

/**
 * The tile workers. Spawned on their own so the city can start their module fetch before it asks
 * for anything else: on GitHub Pages this 42 KB script was only requested after the facade photos
 * resolved, and then trickled in behind 10 MB of images - 42 s for 42 KB, with the whole boot
 * waiting on it, because no tile can be meshed without a worker (`.scratch/waterfall.mjs`).
 */
const workerCount = () => Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) - 2));
// Always written out in full: Vite only bundles a worker from `new Worker(new URL('…', import.meta.url))` as one
// expression (taken apart, it shipped tileWorker.ts as a plain file and no tile was ever built).
const newTileWorker = () => new Worker(new URL('./tileWorker.ts', import.meta.url), { type: 'module' });
function newTileWorkers(n = workerCount()): Worker[] { return Array.from({ length: n }, newTileWorker); }
export async function spawnTileWorkers(n = workerCount()): Promise<Worker[]> {
  // One first, the rest once it answers a ping: four started together each downloaded the script (4 x 59 KB before
  // the title, 2026-10-17); started after, they read it from the HTTP cache (Pages sends max-age=600).
  const first = newTileWorker();
  if (n > 1) {
    await new Promise<void>((r) => {
      first.onmessage = () => r();
      first.onerror = () => r();
      setTimeout(r, 15000);
      first.postMessage({ ping: true });
    });
    first.onmessage = first.onerror = null;
  }
  return [first, ...newTileWorkers(n - 1)];
}

/**
 * Streams the city around the camera. Tiles within `radius` are fetched and meshed in workers and
 * wrapped here (one tile per frame at most); tiles within `physRadius` of the focus also get their
 * static colliders (building walls as a trimesh, tree trunks and lamp posts as cylinders); trees
 * and lamps within `vegRadius` feed the shared instanced pools.
 */
export class CityStreamer implements System {
  /** Zones that clear only the street (trees, lamps, kerb furniture), never a building: the footbridges' decks and stairs. Set before the first update. */
  streetClear: number[][] = [];
  /** Zones where only the lamps and the railings go (长安街's own lamps stand there instead, visual/ChanganLamps.ts). */
  lampClear: number[][] = [];
  /** More lamp heads (x, z pairs) for render/StreetLights: lamps not from the tiles (长安街's). */
  extraHeads: number[] = [];
  /** Each clear zone's and footprint's box, for picking the ones near a tile (tens of thousands with the railways'). */
  private zoneBox = new WeakMap<number[], number[]>();
  name = 'cityStreamer';
  readonly focus = new THREE.Vector3();
  /**
   * While a preload waits, streaming stays centred here instead of on the camera. It used to move
   * the camera for one call, but in the real frame loop the camera rig puts it back behind the car
   * every frame and `update` then streamed round the car and never loaded the preloaded spot: the
   * opening getaway, 2 km from the spawn, sat on 「准备中……」 with the car locked for the whole 60 s
   * timeout (the probes tick by hand, so none saw it).
   */
  private pin: { x: number; z: number } | null = null;
  private tiles = new Map<string, Tile>();
  private inflight = new Map<string, number>();
  private done: TileResult[] = [];
  private workers: Worker[] = [];
  private rr = 0;
  private waiters: (() => void)[] = [];
  private radius: number;
  /**
   * 细节半径少几块（2026-12-03，aircraft/：离地 200 米以上少一块，docs/flight-design.md §7）：飞高了画面里的细节地块比地面多，
   * 远景层接得住，省下的正好抵掉。只管新取和卸掉，物理块照旧。
   */
  detailCut = 0;
  /** -1：一块细节都不要（省电档的手机飞高了，2026-12-04：全交给远景层，见 aircraft/）。 */
  private get liveRadius(): number { return this.detailCut > this.radius ? -1 : Math.max(1, this.radius - this.detailCut); }
  private vegRadius: number;
  private physRadius = 1;
  private treeLists = new Map<string, { m: Float32Array[]; c: Float32Array[] }>();
  private lampLists = new Map<string, Float32Array>();
  /** Every loaded tile's lamp heads changed: hand them to the renderer (street light). */
  private headsDirty = false;
  /** Each loaded tile's furniture as placed (the knock test reads it). */
  private furnRaw = new Map<string, Furniture>();
  /**
   * Told when a tile's colliders come (`park`: the cars parked along its kerbs, visual/Parking.ts records) and go
   * (null): parking/ draws and simulates the parked cars of the tiles with colliders.
   */
  onParked: ((key: string, park: number[] | null) => void) | null = null;
  /** Each loaded tile's shop units (Buildings.ts `shops`), and a count bumped when the set changes (visual/ShopFronts.ts). */
  readonly shops = new Map<string, number[]>();
  shopVer = 0;
  /** Bins, bikes and railings the car can knock flying (a System of its own: city/index adds it). */
  readonly knocks: StreetKnocks;
  private knockVer = 0;
  /** Tiles and focus the furniture pools were last filled for. */
  private furnAt = { mid: [] as string[], near: [] as string[], x: 0, z: 0 };
  private furnLists = new Map<string, { rail: Float32Array; railC: Float32Array; shelter: Float32Array; bin: Float32Array; bike: Float32Array; bikeC: Float32Array }>();
  private railPool: InstancePool;
  /** Railings past RAIL_NEAR: the flat 6-triangle version. */
  private railFarPool: InstancePool;
  private shelterPool: InstancePool;
  private shelterFarPool: InstancePool;
  private bikeFarPool: InstancePool;
  private binFarPool: InstancePool;
  private binPool: InstancePool;
  private bikePool: InstancePool;
  private vegKey = '';
  /** Per species, per variant (one pool on low, TREE_VARIANTS on the others: `variantOf` picks a tree's). */
  private treeNear: InstancePool[][];
  private treeMid: InstancePool[][];
  private treeFar: InstancePool[];
  private lowTier = false;
  /** Resolves when the Blender trees have replaced the procedural ones (or failed to). */
  treesReady: Promise<void> = Promise.resolve();
  private treeSwap: { tm: ReturnType<typeof treeMaterials>; env: EnvUniforms; low: boolean } | null = null;

  /**
   * Fetch the Blender trees and swap them in (visual/BlenderTrees.ts). Called once the spawn's tiles are in,
   * so their 1.5 MB does not queue in front of what the boot needs; `?trees=old` keeps the procedural ones.
   */
  loadTrees(): void {
    const sw = this.treeSwap;
    if (!sw || new URLSearchParams(location.search).get('trees') === 'old') return;
    this.treeSwap = null;
    const { tm, env, low } = sw;
    this.treesReady = loadBlenderTrees(low ? 4 : 8).then((bt) => {
      useTreeMap(tm, bt.map, env);
      const swap = (pools: InstancePool[], geos: THREE.BufferGeometry[]) => pools.forEach((p, i) => { const old = p.meshes[0].geometry; p.meshes[0].geometry = geos[i]; old.dispose(); });
      // Split pools take one variant's triangles each; a single pool keeps them all and the shader picks
      const swapV = (pools: InstancePool[][], geos: THREE.BufferGeometry[]) => pools.forEach((vs, i) => {
        if (vs.length === 1) swap(vs, [geos[i]]);
        else vs.forEach((p, v) => swap([p], [variantGeometry(geos[i], v)]));
      });
      swapV(this.treeNear, low ? bt.mid : bt.near);
      swapV(this.treeMid, low ? bt.far : bt.mid);
      swap(this.treeFar, bt.far);
      if (!low) tm.variants.value = 1;          // every pool now holds one variant, marked -1: nothing to collapse
    }).catch((e) => console.warn('[city] Blender trees did not load; keeping the procedural ones', e));
  }
  /** Distance LOD bands (m from the focus): shadow-casting detail, and the mid band. */
  private nearD: number;
  private midD: number;
  private vegAt = new THREE.Vector3(1e9, 0, 1e9);
  private lampNear: InstancePool;
  private lampHeads!: InstancePool;
  private lampPool: InstancePool;
  private lampHead: THREE.MeshStandardMaterial;
  private _m = new THREE.Matrix4(); private _q = new THREE.Quaternion(); private _p = new THREE.Vector3(); private _s = new THREE.Vector3();
  onDetailChange?: (keys: Set<string>) => void;

  /** Landmarks' trees ([x, z, species, scale] in world metres), handed to the tile they stand on as it loads. */
  private extraTrees = new Map<string, number[]>();

  constructor(private engine: Engine, private manifest: Manifest, private mats: CityMaterials, private env: EnvUniforms, private footprints: number[][], workers?: Worker[], private clear: number[][] = [], trees: number[] = []) {
    for (let i = 0; i < trees.length; i += 4) {
      const [ix, iz] = tileOf(trees[i], trees[i + 1]), k = `${ix}_${iz}`;
      let l = this.extraTrees.get(k);
      if (!l) this.extraTrees.set(k, (l = []));
      l.push(trees[i], trees[i + 1], trees[i + 2], trees[i + 3]);
    }
    const tier = engine.quality.tier;
    this.radius = engine.quality.tileRadius;
    this.vegRadius = engine.quality.vegRadius;
    for (const w of workers ?? newTileWorkers()) {
      w.onmessage = (ev: MessageEvent<TileResult>) => this.done.push(ev.data);
      this.workers.push(w);
    }
    const scene = engine.scene;
    // Trees by distance from the focus: full crowns that cast shadows close by, then fewer and
    // bigger cards without shadows. InstancedMeshes are not culled per instance, and every casting
    // pool is drawn whole into each shadow cascade, so only the near band casts.
    const tg = treeGeometries(tier), tm = treeMaterials(env, tier);
    const low = tier === 'low';
    this.lowTier = low;
    this.nearD = low ? 70 : 110; this.midD = low ? 1e9 : 320;
    const nv = low ? 1 : TREE_VARIANTS;
    this.treeNear = tg.near.map((geo) => Array.from({ length: nv }, () => new InstancePool([{ geo, mat: tm.mat, shadow: true, depth: tm.depth }], low ? 1500 : 3000, scene, true, 'pool:tree-near')));
    this.treeMid = tg.mid.map((geo) => Array.from({ length: nv }, () => new InstancePool([{ geo, mat: tm.mat, shadow: false }], low ? 4000 : 8000, scene, true, 'pool:tree-mid')));
    this.treeFar = tg.far.map((geo) => new InstancePool([{ geo, mat: tm.mat, shadow: false }], low ? 1 : 16000, scene, true, 'pool:tree-far'));
    // The Blender trees replace these once loadTrees fetches them (visual/BlenderTrees.ts); on low the mid
    // band draws the far level's geometry, as it did with the procedural trees.
    this.treeSwap = { tm, env, low };
    // Street furniture: railings and shelters on the tiles within two of the focus, bins and bikes on the nearest nine.
    const fg = furnitureGeometries(), fm = furnitureMaterials(env);
    this.railPool = new InstancePool([{ geo: fg.rail, mat: fm.rail, shadow: false, depth: fm.railDepth }], low ? 1000 : 2000, scene, true, 'pool:furn-rail');
    this.railFarPool = new InstancePool([{ geo: fg.railFar, mat: fm.rail, shadow: false }], low ? 2500 : 6000, scene, true, 'pool:furn-rail-far');
    this.shelterPool = new InstancePool([{ geo: fg.shelter, mat: fm.props, shadow: true }], 120, scene, false, 'pool:furn-shelter');
    this.shelterFarPool = new InstancePool([{ geo: fg.shelterFar, mat: fm.props, shadow: false }], 400, scene, false, 'pool:furn-shelter-far');
    this.binPool = new InstancePool([{ geo: fg.bin, mat: fm.props, shadow: true }], low ? 120 : 300, scene, false, 'pool:furn-bin');
    this.binFarPool = new InstancePool([{ geo: fg.binFar, mat: fm.props, shadow: false }], low ? 300 : 800, scene, false, 'pool:furn-bin-far');
    this.bikePool = new InstancePool([{ geo: fg.bike, mat: fm.props, shadow: true }], low ? 250 : 600, scene, true, 'pool:furn-bike');
    this.bikeFarPool = new InstancePool([{ geo: fg.bikeFar, mat: fm.props, shadow: false }], low ? 400 : 1500, scene, true, 'pool:furn-bike-far');
    this.knocks = new StreetKnocks(engine, {
      geo: { bin: fg.bin, bike: fg.bike, rail: fg.rail }, mat: { bin: fm.props, bike: fm.props, rail: fm.rail }, depth: { rail: fm.railDepth },
      bikeColours: BIKE_COLOURS, railColours: RAIL_COLOURS,
    }, (x, z) => this.furnitureNear(x, z));
    const lg = lampGeometries();
    queueMicrotask(() => this.engine.get<RenderSystem>('render')?.prepare?.(scene));
    this.lampHead = new THREE.MeshStandardMaterial({ color: '#fff6e0', emissive: '#ffcf8a', emissiveIntensity: 0.1, roughness: 0.4 });
    const postMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.4 });
    postMat.userData.wet = 'surface';
    // Every street has lamps: up to ~1350 on the 5x5 tiles round the densest spot, ~2200 on 7x7.
    this.lampPool = new InstancePool([{ geo: lg.post, mat: postMat, shadow: false }], tier === 'low' ? 700 : 1500, scene, false, 'pool:lamp');
    this.lampHeads = new InstancePool([{ geo: lg.head, mat: this.lampHead, shadow: false }], tier === 'low' ? 700 : 2400, scene, false, 'pool:lamp-head');
    this.lampNear = new InstancePool([{ geo: lg.near, mat: postMat, shadow: true }], 200, scene, false, 'pool:lamp-near');
  }

  /** Tiles drawn in detail right now. */
  get loadedKeys(): Set<string> { return new Set(this.tiles.keys()); }

  private wanted(): string[] {
    const [fx, fz] = tileOf(this.focus.x, this.focus.z);
    const out: { k: string; d: number }[] = [];
    const r = this.liveRadius;
    if (r < 0) return out.map((o) => o.k);
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const d = dx * dx + dz * dz;
      if (d > (r + 0.5) * (r + 0.5)) continue;
      const k = `${fx + dx}_${fz + dz}`;
      if (this.manifest.tiles[k]) out.push({ k, d });
    }
    return out.sort((a, b) => a.d - b.d).map((o) => o.k);
  }

  /**
   * Street-clearing zones that arrive after the boot (the railways' and footbridges' data loads in the
   * background, see city/index.ts): added for the tiles still to come, and the tiles already built that
   * they reach are built again - the old tile stays drawn and solid until its replacement is in.
   */
  /** The bus shelters within r of (x, z) with their yaw (local +z towards the road, visual/StreetFurniture.ts): [x, z, yaw, ...]. */
  shelterPoses(x: number, z: number, r: number): number[] {
    const out: number[] = [];
    for (const f of this.furnRaw.values()) for (let i = 0; i < f.shelter.length; i += 4) {
      const dx = f.shelter[i] - x, dz = f.shelter[i + 2] - z;
      if (dx * dx + dz * dz < r * r) out.push(f.shelter[i], f.shelter[i + 2], f.shelter[i + 3]);
    }
    return out;
  }

  /** The bus shelters of the tiles built round (x, z) within r: [x, z, ...] (buses stop at them, traffic/). */
  sheltersNear(x: number, z: number, r: number): number[] {
    const out: number[] = [];
    for (const f of this.furnRaw.values()) for (let i = 0; i < f.shelter.length; i += 4) {
      const dx = f.shelter[i] - x, dz = f.shelter[i + 2] - z;
      if (dx * dx + dz * dz < r * r) out.push(f.shelter[i], f.shelter[i + 2]);
    }
    return out;
  }

  addStreetClear(zones: number[][]): void {
    if (!zones.length) return;
    this.streetClear.push(...zones);
    const T = this.manifest.tile, boxes: number[][] = zones.map((r) => {
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (let i = 0; i < r.length; i += 2) { a0 = Math.min(a0, r[i]); a1 = Math.max(a1, r[i]); b0 = Math.min(b0, r[i + 1]); b1 = Math.max(b1, r[i + 1]); }
      return [a0, b0, a1, b1];
    });
    for (const t of this.tiles.values()) {
      const x0 = t.ix * T, z0 = t.iz * T, x1 = x0 + T, z1 = z0 + T;
      if (boxes.some((b) => b[2] > x0 && b[0] < x1 && b[3] > z0 && b[1] < z1)) this.request(t.key, true);
    }
  }

  /** The drivable network, gridded by 64 m cells (`setNetwork`), and each edge as a road piece once asked for. */
  private net: Network | null = null;
  private netGrid = new Map<number, number[]>();
  private netPieces = new Map<number, RoadPiece>();
  /**
   * Give the tiles the roads beyond their edges (2026-10-11): a building belongs to the tile its middle is on, and
   * one facing a road the next tile holds had no street in front of it - no shop fronts on whole stretches of
   * 恒惠西路. Each request carries the network's edges within 120 m of the tile (`near`).
   */
  setNetwork(net: Network): void {
    this.net = net;
    net.edges.forEach((e, i) => {
      const seen = new Set<number>();
      for (let k = 0; k < e.p.length; k += 2) {
        const c = (Math.floor(e.p[k] / 64) + 4096) * 8192 + Math.floor(e.p[k + 1] / 64) + 4096;
        if (seen.has(c)) continue;
        seen.add(c);
        const l = this.netGrid.get(c); if (l) l.push(i); else this.netGrid.set(c, [i]);
      }
    });
  }
  private roadsNear(x0: number, z0: number, x1: number, z1: number): RoadPiece[] {
    if (!this.net) return [];
    const ids = new Set<number>();
    for (let cx = Math.floor(x0 / 64); cx <= Math.floor(x1 / 64); cx++) for (let cz = Math.floor(z0 / 64); cz <= Math.floor(z1 / 64); cz++)
      for (const i of this.netGrid.get((cx + 4096) * 8192 + cz + 4096) ?? []) ids.add(i);
    const out: RoadPiece[] = [];
    for (const i of ids) {
      let r = this.netPieces.get(i);
      if (!r) {
        const e = this.net.edges[i];
        r = { c: e.c, w: e.w, o: e.o, l: e.l, br: 0, n: e.n, p: e.p, j: new Array(e.p.length / 2).fill(0), a: 0, b: 0, ...(e.h ? { h: e.h } : {}) };
        this.netPieces.set(i, r);
      }
      out.push(r);
    }
    return out;
  }

  private request(k: string, again = false): void {
    if ((this.tiles.has(k) && !again) || this.inflight.has(k)) return;
    const w = this.workers[this.rr++ % this.workers.length];
    this.inflight.set(k, performance.now());
    // Only the zones near the tile: the clear list holds every subway kiosk in the city, and the worker
    // tests each tree, lamp and building against each zone.
    const [ix, iz] = k.split('_').map(Number), T = this.manifest.tile, M = 160;
    const x0 = ix * T - M, z0 = iz * T - M, x1 = (ix + 1) * T + M, z1 = (iz + 1) * T + M;
    const near = (r: number[]) => {
      let b = this.zoneBox.get(r);
      if (!b) {
        let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
        for (let i = 0; i < r.length; i += 2) { a0 = Math.min(a0, r[i]); a1 = Math.max(a1, r[i]); b0 = Math.min(b0, r[i + 1]); b1 = Math.max(b1, r[i + 1]); }
        this.zoneBox.set(r, b = [a0, b0, a1, b1]);
      }
      return b[2] > x0 && b[0] < x1 && b[3] > z0 && b[1] < z1;
    };
    const R = 120, roads = this.roadsNear(ix * T - R, iz * T - R, (ix + 1) * T + R, (iz + 1) * T + R);
    w.postMessage({ key: k, url: new URL(`${BASE}city/t_${k}.json`, document.baseURI).href, footprints: this.footprints.filter(near), clear: this.clear.filter(near), street: this.streetClear.filter(near), lampClear: this.lampClear.filter(near), near: roads });
  }

  private build(res: TileResult): void {
    this.inflight.delete(res.key);
    if (res.error || !res.geoms) { console.warn('[city] tile', res.key, res.error); return; }
    const [ix, iz] = res.key.split('_').map(Number);
    const group = new THREE.Group();
    group.name = `tile ${res.key}`;
    for (const pg of res.geoms) {
      const g = new THREE.BufferGeometry();
      for (const a of pg.attrs) g.setAttribute(a.name, new THREE.BufferAttribute(a.array, a.itemSize));
      if (pg.index) g.setIndex(new THREE.BufferAttribute(pg.index, 1));
      g.computeBoundingSphere();
      const [kind, sub] = pg.name.split(':');
      const m = this.mats;
      const mat = kind === 'area' ? m.areas[sub as keyof CityMaterials['areas']] : (m as unknown as Record<string, THREE.Material>)[kind];
      if (!mat) { g.dispose(); continue; }
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = pg.name;
      if (pg.name === 'roofprops') mesh.visible = ROOF_PROPS;
      mesh.receiveShadow = true;
      // One shadow caster per tile: the buildings (roofs and roof clutter are in the same mesh).
      mesh.castShadow = kind === 'facade' || kind === 'bridge';
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
    group.matrixAutoUpdate = false;
    // 手机上地块几何体上传显卡后丢掉页面里那份（2026-11-16，iPhone 17 低画质「车开着开着就重新加载了」：低画质同时约 16 个
    // 地块、约 40 MB）。碰撞体用的是 colVerts/colIdx，不读网格；可见性切换不碰顶点。
    if (glbTextureCap.freeGeometry) freeAfterUpload(group);
    // Patch the materials for shadow cascades / wetness now, not up to 30 frames later.
    this.engine.get<RenderSystem>('render')?.prepare?.(group);
    this.engine.scene.add(group);
    // Built again (addStreetClear): the old one goes now, and its colliders are swapped in the same step.
    const old = this.tiles.get(res.key);
    let hadBody = false;
    if (old) {
      this.engine.scene.remove(old.group);
      old.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
      hadBody = !!old.body;
      this.dropBody(old);
      this.vegKey = '';
    }
    const t: Tile = { key: res.key, ix, iz, group, colVerts: res.colVerts!, colIdx: res.colIdx!, deckVerts: res.deckVerts, deckIdx: res.deckIdx, deckLamps: res.deckLamps ?? [], trees: [...(res.trees ?? []), ...(this.extraTrees.get(res.key) ?? [])], lamps: res.lamps ?? [], body: null, far: false, focus: true };
    this.tiles.set(res.key, t);
    this.treeLists.set(res.key, this.treeMatrices(t.trees));
    this.lampLists.set(res.key, this.lampMatrices(t.lamps, t.deckLamps));
    this.headsDirty = true;
    this.furnLists.set(res.key, this.furnMatrices(res.furniture));
    if (res.furniture) this.furnRaw.set(res.key, res.furniture);
    this.shops.set(res.key, res.shops ?? []); this.shopVer++;
    if (hadBody) this.addBody(t);
    this.onDetailChange?.(this.loadedKeys);
  }

  /**
   * Trees from outside the tiles (2026-10-22: the hills west of the city, mountain/): [x, y, z, type, scale] each, filed
   * on the tile grid and drawn by the same pools and distance bands as the tiles' own.
   */
  addTrees(trees: Float32Array, tint = 1): void {
    const per = new Map<string, number[]>();
    for (let i = 0; i < trees.length; i += 5) {
      const [ix, iz] = tileOf(trees[i], trees[i + 2]), k = `x${ix}_${iz}`;
      (per.get(k) ?? per.set(k, []).get(k)!).push(trees[i], trees[i + 2], trees[i + 3], trees[i + 4], trees[i + 1]);
    }
    for (const [k, l] of per) {
      const [ix, iz] = tileOf(l[0], l[1]);
      const lists = this.treeMatrices(l, 5);
      if (tint !== 1) for (const c of lists.c) for (let i = 0; i < c.length; i++) c[i] *= tint;
      this.treeLists.set(k, lists);
      this.extraTiles.set(k, { ix, iz, key: k });
    }
    this.vegKey = '';
  }
  private extraTiles = new Map<string, { ix: number; iz: number; key: string }>();

  private treeMatrices(trees: number[], stride = 4): { m: Float32Array[]; c: Float32Array[] } {
    const per: number[][] = [[], [], [], []], col: number[][] = [[], [], [], []];
    const c = new THREE.Color();
    for (let i = 0; i < trees.length; i += stride) {
      const x = trees[i], z = trees[i + 1], type = trees[i + 2], s = trees[i + 3], y = stride > 4 ? trees[i + 4] : 0;
      const h = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1, h2 = Math.abs(Math.sin(x * 4.1 + z * 9.7) * 23421.631) % 1;
      this._m.compose(this._p.set(x, y, z), this._q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), h * 6.283), this._s.set(s, s * (0.88 + 0.24 * h2), s));
      if (!per[type]) continue;
      per[type].push(...this._m.elements);
      // Per-tree tint: a little lighter/darker, a little yellower/bluer.
      c.setRGB(0.9 + 0.2 * h2, 0.92 + 0.16 * h, 0.86 + 0.2 * ((h + h2) % 1));
      col[type].push(c.r, c.g, c.b);
    }
    return { m: per.map((l) => new Float32Array(l)), c: col.map((l) => new Float32Array(l)) };
  }

  private furnMatrices(f?: Furniture): { rail: Float32Array; railC: Float32Array; shelter: Float32Array; bin: Float32Array; bike: Float32Array; bikeC: Float32Array } {
    const up = new THREE.Vector3(0, 1, 0);
    const mats = (a: number[] | undefined, stride: number) => {
      const out = new Float32Array(((a?.length ?? 0) / stride) * 16);
      for (let i = 0, k = 0; a && i < a.length; i += stride, k += 16) {
        this._m.compose(this._p.set(a[i], a[i + 1], a[i + 2]), this._q.setFromAxisAngle(up, a[i + 3]), this._s.set(1, 1, 1));
        out.set(this._m.elements, k);
      }
      return out;
    };
    const cols = (a: number[] | undefined, stride: number, pal: number[][]) => {
      const out = new Float32Array(((a?.length ?? 0) / stride) * 3);
      for (let i = 0, k = 0; a && i < a.length; i += stride, k += 3) out.set(pal[a[i + 4]] ?? pal[0], k);
      return out;
    };
    return {
      rail: mats(f?.rail, 5), railC: cols(f?.rail, 5, RAIL_COLOURS),
      shelter: mats(f?.shelter, 4), bin: mats(f?.bin, 4),
      bike: mats(f?.bike, 5), bikeC: cols(f?.bike, 5, BIKE_COLOURS),
    };
  }

  /** Furniture pools round the focus, less whatever has been knocked out of its place. */
  private fillFurniture(): void {
    const { mid, near, x: ox, z: oz } = this.furnAt, kn = this.knocks;
    this.knockVer = kn.version;
    const F = (k: string) => this.furnLists.get(k)!;
    const within = (r: number) => (x: number, z: number) => (x - ox) * (x - ox) + (z - oz) * (z - oz) < r * r;
    const standing = (kind: 'rail' | 'bin' | 'bike', r: number) => { const w = within(r); return kn.anyHidden ? (x: number, z: number) => w(x, z) && !kn.isHidden(kind, x, z) : w; };
    // Full railings within RAIL_NEAR, flat ones from there to 360 m (the refill runs every 20 m of travel).
    const rail = standing('rail', 360), near2 = RAIL_NEAR * RAIL_NEAR;
    const d2 = (x: number, z: number) => (x - ox) * (x - ox) + (z - oz) * (z - oz);
    this.railPool.set(mid.map((k) => F(k).rail), mid.map((k) => F(k).railC), (x, z) => d2(x, z) < near2 && rail(x, z));
    this.railFarPool.set(mid.map((k) => F(k).rail), mid.map((k) => F(k).railC), (x, z) => d2(x, z) >= near2 && rail(x, z));
    // Blender's bikes and shelters near, the old boxes beyond (casting no shadow: past 45-160 m a bin's is a few pixels,
    // and the far pools casting too cost the low tier three more draw calls).
    const shelter = within(420), sn2 = SHELTER_NEAR * SHELTER_NEAR, bike = standing('bike', 170), bn2 = BIKE_NEAR * BIKE_NEAR;
    this.shelterPool.set(mid.map((k) => F(k).shelter), undefined, (x, z) => d2(x, z) < sn2 && shelter(x, z));
    this.shelterFarPool.set(mid.map((k) => F(k).shelter), undefined, (x, z) => d2(x, z) >= sn2 && shelter(x, z));
    const bin = standing('bin', 150), in2 = BIN_NEAR * BIN_NEAR;
    this.binPool.set(near.map((k) => F(k).bin), undefined, (x, z) => d2(x, z) < in2 && bin(x, z));
    this.binFarPool.set(near.map((k) => F(k).bin), undefined, (x, z) => d2(x, z) >= in2 && bin(x, z));
    this.bikePool.set(near.map((k) => F(k).bike), near.map((k) => F(k).bikeC), (x, z) => d2(x, z) < bn2 && bike(x, z));
    this.bikeFarPool.set(near.map((k) => F(k).bike), near.map((k) => F(k).bikeC), (x, z) => d2(x, z) >= bn2 && bike(x, z));
  }

  /** The parked cars of every tile with colliders now (parking/ starts after the city's first tiles are in). */
  parkedNow(): [string, number[]][] {
    const out: [string, number[]][] = [];
    for (const t of this.tiles.values()) if (t.body) out.push([t.key, this.furnRaw.get(t.key)?.park ?? []]);
    return out;
  }

  /** The furniture on the tile under (x, z) and its eight neighbours. */
  private furnitureNear(x: number, z: number): Furniture[] {
    const [ix, iz] = tileOf(x, z), out: Furniture[] = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const f = this.furnRaw.get(`${ix + dx}_${iz + dz}`); if (f) out.push(f); }
    return out;
  }

  /** Head positions (x, z) of every lamp on the loaded tiles, for render/StreetLights. */
  private pushHeads(): void {
    this.headsDirty = false;
    const render = this.engine.get<RenderSystem>('render');
    if (!render?.setStreetLamps) return;
    let n = 0;
    for (const t of this.tiles.values()) n += t.lamps.length / 3 + t.deckLamps.length / 4;
    const out = new Float32Array(n * 2 + this.extraHeads.length);
    out.set(this.extraHeads);
    let k = this.extraHeads.length;
    for (const t of this.tiles.values()) {
      const l = t.lamps;
      for (let i = 0; i < l.length; i += 3, k += 2) { out[k] = l[i] + Math.sin(l[i + 2]) * LAMP_REACH; out[k + 1] = l[i + 1] + Math.cos(l[i + 2]) * LAMP_REACH; }
      const d = t.deckLamps;
      for (let i = 0; i < d.length; i += 4, k += 2) { out[k] = d[i] + Math.sin(d[i + 3]) * LAMP_REACH; out[k + 1] = d[i + 2] + Math.cos(d[i + 3]) * LAMP_REACH; }
    }
    render.setStreetLamps(out);
  }

  private lampMatrices(lamps: number[], deck: number[] = []): Float32Array {
    const out: number[] = [];
    for (let i = 0; i < lamps.length; i += 3) {
      this._m.compose(this._p.set(lamps[i], 0, lamps[i + 1]), this._q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), lamps[i + 2]), this._s.set(1, 1, 1));
      out.push(...this._m.elements);
    }
    for (let i = 0; i < deck.length; i += 4) {
      this._m.compose(this._p.set(deck[i], deck[i + 1], deck[i + 2]), this._q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), deck[i + 3]), this._s.set(1, 1, 1));
      out.push(...this._m.elements);
    }
    return new Float32Array(out);
  }

  private unload(t: Tile): void {
    this.engine.scene.remove(t.group);
    t.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.geometry.dispose(); });
    this.dropBody(t);
    this.tiles.delete(t.key);
    this.treeLists.delete(t.key);
    this.lampLists.delete(t.key);
    this.headsDirty = true;
    this.furnLists.delete(t.key);
    this.furnRaw.delete(t.key);
    this.shops.delete(t.key); this.shopVer++;
    this.onDetailChange?.(this.loadedKeys);
  }

  private addBody(t: Tile): void {
    const { R, world } = this.engine.physics;
    const body = world.createRigidBody(R.RigidBodyDesc.fixed());
    const g = groups(CG.WORLD, CG.ALL);
    if (t.colIdx.length) {
      const c = world.createCollider(R.ColliderDesc.trimesh(t.colVerts, t.colIdx).setCollisionGroups(g).setFriction(0.4), body);
      this.engine.physics.tag(c, { surface: 'concrete', tag: 'building' });
    }
    // Interchange decks: the wheels run on them, so asphalt, and the grip of a road.
    if (t.deckIdx?.length) {
      const c = world.createCollider(R.ColliderDesc.trimesh(t.deckVerts!, t.deckIdx).setCollisionGroups(g).setFriction(0.9), body);
      this.engine.physics.tag(c, { surface: 'asphalt', tag: 'bridge' });
    }
    for (let i = 0; i < t.trees.length; i += 4) {
      const c = world.createCollider(R.ColliderDesc.cylinder(1.6, 0.24).setTranslation(t.trees[i], 1.6, t.trees[i + 1]).setCollisionGroups(g).setFriction(0.6), body);
      this.engine.physics.tag(c, { surface: 'concrete', tag: 'tree' });
    }
    for (let i = 0; i < t.lamps.length; i += 3) {
      const c = world.createCollider(R.ColliderDesc.cylinder(3.5, 0.14).setTranslation(t.lamps[i], 3.5, t.lamps[i + 1]).setCollisionGroups(g), body);
      this.engine.physics.tag(c, { surface: 'metal', tag: 'lamp' });
    }
    // Bus shelters (visual/FurnitureGeo shelterGeometry, 7.4 m along local +x, the road at +z): the
    // back row of posts, glass, lightbox and bench as one box, and the canopy as another, 2.59 m up -
    // a car passes under it, a bus does not.
    const sh = this.furnRaw.get(t.key)?.shelter ?? [];
    for (let i = 0; i < sh.length; i += 4) {
      const x = sh[i], y = sh[i + 1], z = sh[i + 2], yaw = sh[i + 3], c = Math.cos(yaw), sn = Math.sin(yaw);
      const rot = this._q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      const r = { x: rot.x, y: rot.y, z: rot.z, w: rot.w };
      for (const [hx, hy, hz, lx, ly, lz] of [[3.95, 1.3, 0.31, 0.45, 1.3, -0.56], [3.7, 0.16, 0.99, 0, 2.7, 0.1]]) {
        const col = world.createCollider(R.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x + lx * c + lz * sn, y + ly, z - lx * sn + lz * c).setRotation(r).setCollisionGroups(g).setFriction(0.5), body);
        this.engine.physics.tag(col, { surface: 'metal', tag: 'shelter' });
      }
    }
    t.body = body;
    this.onParked?.(t.key, this.furnRaw.get(t.key)?.park ?? []);
  }

  private dropBody(t: Tile): void {
    if (!t.body) return;
    for (let i = 0; i < t.body.numColliders(); i++) this.engine.physics.untag(t.body.collider(i));
    this.engine.physics.world.removeRigidBody(t.body);
    t.body = null;
    this.onParked?.(t.key, null);
  }

  update(): void {
    const cam = this.pin ?? { x: this.engine.camera.position.x, z: this.engine.camera.position.z };
    this.focus.set(cam.x, 0, cam.z);
    const want = this.wanted();
    // 省电档一次最多取 3 块（2026-12-04）：飞机降下来时身边 9 块一起回来，9 份 worker 的结果同时压在内存里；开车本来就是一次 3 块
    for (const k of want) { if (this.engine.lite && this.inflight.size >= 3) break; this.request(k); }
    // Build at most one finished tile per frame, nearest first.
    if (this.done.length) {
      const [fx, fz] = tileOf(this.focus.x, this.focus.z);
      this.done.sort((a, b) => dist(a.key, fx, fz) - dist(b.key, fx, fz));
      this.build(this.done.shift()!);
    }
    // Unload beyond radius + 1.
    const [fx, fz] = tileOf(this.focus.x, this.focus.z);
    for (const t of this.tiles.values()) {
      const d = Math.max(Math.abs(t.ix - fx), Math.abs(t.iz - fz));
      const far = d >= 2;
      if (far !== t.far || (this.lowTier && (d === 0) !== t.focus)) {
        t.focus = d === 0;
        t.far = far;
        for (const o of t.group.children) {
          if (o.name === 'paint' || o.name === 'sidewalk') o.visible = !far;
          else if (o.name === 'roofprops') o.visible = ROOF_PROPS && (this.lowTier ? d === 0 : !far);
        }
      }
      if (d > this.liveRadius + 1 || this.liveRadius < 0) this.unload(t);
      else if (d <= this.physRadius && !t.body) this.addBody(t);
      else if (d > this.physRadius + 1 && t.body) this.dropBody(t);
    }
    // Vegetation and lamps from the tiles near the focus: full trees on the 3x3 tiles around it.
    const vk: string[] = [], near: string[] = [], far: string[] = [], mid: string[] = [];
    for (const t of this.tiles.values()) {
      const d = Math.max(Math.abs(t.ix - fx), Math.abs(t.iz - fz));
      if (d > this.vegRadius) continue;
      vk.push(t.key);
      (d <= 1 ? near : far).push(t.key);
      if (d <= 2) mid.push(t.key);
    }
    // trees from outside the tiles (addTrees): trees only, no lamps or furniture
    const tk: string[] = [], tnear: string[] = [];
    for (const t of this.extraTiles.values()) {
      const d = Math.max(Math.abs(t.ix - fx), Math.abs(t.iz - fz));
      if (d > this.vegRadius) continue;
      tk.push(t.key);
      if (d <= 1) tnear.push(t.key);
    }
    tk.sort(); tnear.sort();
    vk.sort(); near.sort(); far.sort(); mid.sort();
    const key = vk.join('|') + (tk.length ? `|${tk.join('|')}` : '');
    const moved = Math.hypot(this.focus.x - this.vegAt.x, this.focus.z - this.vegAt.z) > 20;
    if (key !== this.vegKey || moved) {
      this.vegKey = key;
      this.vegAt.copy(this.focus);
      const ox = this.focus.x, oz = this.focus.z, n2 = this.nearD * this.nearD, m2 = this.midD * this.midD;
      const d2 = (x: number, z: number) => (x - ox) * (x - ox) + (z - oz) * (z - oz);
      const isNear = (x: number, z: number) => d2(x, z) < n2;
      const isMid = (x: number, z: number) => { const d = d2(x, z); return d >= n2 && d < m2; };
      const isFar = (x: number, z: number) => d2(x, z) >= m2;
      const T = (k: string) => this.treeLists.get(k)!;
      const fill = (pools: InstancePool[], keys: string[], keep: (x: number, z: number) => boolean) => pools.forEach((pool, type) => pool.set(keys.map((k) => T(k).m[type]), keys.map((k) => T(k).c[type]), keep));
      const fillV = (pools: InstancePool[][], keys: string[], keep: (x: number, z: number) => boolean) => pools.forEach((vs, type) => vs.forEach((pool, v) => {
        const k = vs.length === 1 ? keep : (x: number, z: number) => keep(x, z) && variantOf(x, z, vs.length) === v;
        pool.set(keys.map((kk) => T(kk).m[type]), keys.map((kk) => T(kk).c[type]), k);
      }));
      fillV(this.treeNear, tnear.length ? near.concat(tnear) : near, isNear);
      fillV(this.treeMid, tk.length ? vk.concat(tk) : vk, isMid);
      // the hills' trees stop at the mid band: their far cards read as white cut-outs against a backlit hillside
      fill(this.treeFar, vk, isFar);
      this.lampPool.set(mid.map((k) => this.lampLists.get(k)!), undefined, (x, z) => !isNear(x, z));
      this.lampHeads.set(vk.map((k) => this.lampLists.get(k)!));
      this.lampNear.set(near.map((k) => this.lampLists.get(k)!), undefined, isNear);
      this.furnAt = { mid, near, x: ox, z: oz };
      this.fillFurniture();
    } else if (this.knocks.version !== this.knockVer) this.fillFurniture();
    this.lampHead.emissiveIntensity = 0.1 + 7 * this.env.uNight.value;
    if (this.headsDirty) this.pushHeads();
    if (this.waiters.length && want.every((k) => this.tiles.has(k) || !this.manifest.tiles[k])) {
      const w = this.waiters; this.waiters = []; for (const f of w) f();
    }
  }

  /**
   * Load everything around (x, z) now (spawn, shots): keeps pumping worker results until every
   * wanted tile is built, then adds colliders around the point.
   */
  /**
   * 以 (x, z) 为中心、`r` 米见方以内的地块碰撞体（地面上的楼、桥面、匝道）都在不在（2026-11-17）。碰撞体只建在镜头周围
   * 3×3 块地块上，再远就拆；停在桥上的车拆的时候会被 Rapier 叫醒、掉到桥下去，停着的车要先问这个。
   * 数据里没有的地块（城外、山路那边）算在：那里本来就没有地块的碰撞体可拆。
   */
  solidAt(x: number, z: number, r = 6): boolean {
    for (const [dx, dz] of [[-r, -r], [r, -r], [-r, r], [r, r]]) {
      const [ix, iz] = tileOf(x + dx, z + dz), k = `${ix}_${iz}`;
      if (this.manifest.tiles[k] && !this.tiles.get(k)?.body) return false;
    }
    return true;
  }

  /** `progress` hears the fraction of the tiles in (the loading bar). */
  async preload(x: number, z: number, progress?: (f: number) => void): Promise<void> {
    this.pin = { x, z };
    try { await this.preloadAt(x, z, progress); } finally { this.pin = null; }
  }

  private async preloadAt(x: number, z: number, progress?: (f: number) => void): Promise<void> {
    this.focus.set(x, 0, z);
    const cam = this.engine.camera.position;
    const saved = cam.clone();
    cam.set(x, cam.y, z);
    const want = this.wanted();
    for (const k of want) this.request(k);
    const t0 = performance.now();
    while (want.some((k) => !this.tiles.has(k)) && performance.now() - t0 < 60000) {
      await new Promise((r) => setTimeout(r, 16));
      while (this.done.length) this.build(this.done.shift()!);
      progress?.(want.filter((k) => this.tiles.has(k)).length / want.length);
    }
    const [fx, fz] = tileOf(x, z);
    for (const t of this.tiles.values()) if (Math.max(Math.abs(t.ix - fx), Math.abs(t.iz - fz)) <= this.physRadius && !t.body) this.addBody(t);
    cam.copy(saved);
    this.vegKey = '';
    this.focus.set(x, 0, z);
    const camNow = this.engine.camera.position; const back = camNow.clone(); camNow.set(x, camNow.y, z); this.update(); camNow.copy(back);
  }
}

const dist = (key: string, fx: number, fz: number) => { const [ix, iz] = key.split('_').map(Number); return (ix - fx) ** 2 + (iz - fz) ** 2; };
export { TILE };
