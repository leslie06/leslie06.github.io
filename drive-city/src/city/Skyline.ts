import * as THREE from 'three';
import type { EnvUniforms } from '../game/Contracts';
import type { Skyline } from './Data';
import { TILE } from './Geo';

/** Far-box colours by kind (glass, office, resid, hutong, trad, wall, low, station): the detail palette. */
const COL = ['#5f7688', '#d6d1c6', '#dcd3c2', '#a3a5a4', '#9a3226', '#9c9ea0', '#c9c5bb', '#ddd4c4'];

/**
 * Every building of 20 m or more as an instanced box, drawn only where the detailed tiles are not
 * loaded: the city keeps its silhouette to the horizon for one draw call. Windows are a world-space
 * grid that fades to its average where it would alias; glass towers are dark and glossy; roofs
 * are grey. Windows light up at night like the detailed facades.
 */
export class SkylineLod {
  readonly mesh: THREE.InstancedMesh;
  private data: number[];
  private tiles: string[];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private hidden = new Set<string>();
  /** Per packed instance, its kind (packed with the matrices and colours). */
  private kinds: THREE.InstancedBufferAttribute;
  private cols: THREE.Color[] = [];

  constructor(sky: Skyline, env: EnvUniforms) {
    this.data = sky.b;
    const n = this.data.length / 8;
    // No bottom face (it stands on the ground): 10 triangles, not 12.
    const box = new THREE.BoxGeometry(2, 1, 2).translate(0, 0.5, 0);
    const geo = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'uv'] as const) geo.setAttribute(k, box.getAttribute(k));
    const bi = box.getIndex()!.array;
    geo.setIndex(Array.from(bi).filter((_, t) => Math.floor(t / 6) !== 3));      // BoxGeometry's faces: +x -x +y -y +z -z
    box.dispose();
    this.kinds = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
    geo.setAttribute('aKind', this.kinds);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 });
    mat.customProgramCacheKey = () => 'skyline3';
    // 2026-12-03：雨里变深、屋顶积雪（render/Wet.ts），和近处的楼、远景层的矮楼一样（从天上看，白屋顶中间立着一片米色盒子）
    mat.userData.wet = true;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uNight = env.uNight;
      sh.uniforms.uLate = env.uLate ?? { value: 0 };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aKind;\nvarying float vKind;\nvarying vec3 vW;\nvarying vec3 vN;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvKind = aKind;\nvW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\nvN = normalize(mat3(modelMatrix * instanceMatrix) * normal);');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uNight, uLate;\nvarying float vKind;\nvarying vec3 vW;\nvarying vec3 vN;\nfloat skyHash(vec2 p){ uvec2 q = uvec2(ivec2(floor(p)) + 32768); uint h = (q.x * 0x9E3779B1u) ^ (q.y * 0x85EBCA77u); h ^= h >> 15; h *= 0x2C1B3C6Du; h ^= h >> 12; return float(h & 0xFFFFu) / 65535.0; }\nfloat skyWin; float skyGlass;')
        .replace('#include <color_fragment>', `#include <color_fragment>
{
  float side = 1.0 - abs(vN.y);
  skyGlass = 1.0 - step(0.5, vKind);
  float u = abs(vN.x) > abs(vN.z) ? vW.z : vW.x;
  vec2 cell = vec2(u / (skyGlass > 0.5 ? 1.6 : 3.2), vW.y / (skyGlass > 0.5 ? 4.0 : 3.1));
  vec2 f = fract(cell);
  float fw = max(fwidth(cell.x), fwidth(cell.y));
  float pat = skyGlass > 0.5 ? (step(0.06, f.x) * step(0.25, f.y)) : step(0.2, f.x) * step(f.x, 0.8) * step(0.3, f.y) * step(f.y, 0.85);
  skyWin = mix(pat, skyGlass > 0.5 ? 0.7 : 0.33, smoothstep(0.2, 0.6, fw)) * step(4.0, vW.y) * side;
  diffuseColor.rgb *= skyGlass > 0.5 ? mix(1.25, 0.8, skyWin) : 1.0 - 0.42 * skyWin;
  // 2026-12-04（手机上从直升机看「远处就像是白模，远处建筑都是长方体」）：窗户远了淡成平均色，整栋楼就是一个纯色盒子。
  // 淡掉之后换一层粗的：每四层一道腰线、每三开间一道竖线（它们自己也糊了再淡掉），墙脚往下暗一点。
  {
    float farK = smoothstep(0.2, 0.6, fw);
    vec2 g = vec2(u / 9.6, vW.y / 12.6);
    vec2 gf = fract(g);
    vec2 gw = fwidth(g);
    vec2 ln = smoothstep(vec2(0.0), vec2(0.1, 0.14), gf) * (1.0 - smoothstep(vec2(0.9, 0.86), vec2(1.0), gf));
    ln = mix(ln, vec2(0.8, 0.74), smoothstep(vec2(0.12), vec2(0.5), gw));
    diffuseColor.rgb *= mix(1.0, (0.87 + 0.13 * ln.x) * (0.78 + 0.22 * ln.y) * 1.1, farK * side);
    diffuseColor.rgb *= mix(1.0, 0.78 + 0.22 * smoothstep(0.0, 26.0, vW.y), side);
  }
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.52, 0.52, 0.5), smoothstep(0.5, 0.9, vN.y) * 0.75);
}`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.12, skyGlass * (1.0 - abs(vN.y)));')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.8, skyGlass * (1.0 - abs(vN.y)));')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float u = abs(vN.x) > abs(vN.z) ? vW.z : vW.x;
  vec2 cell = vec2(u / 3.2, vW.y / 3.2);
  // as the detailed facades (Materials.ts): fewer lit the later it is, glass towers a cool white, housing warm; dim enough
  // to keep its colour under the night's exposure
  float thr = mix(0.52, 0.9, uLate);
  // far off a pixel covers many windows: their share lit, not one window's coin toss (2026-12-03: from the air the
  // skyline crawled like a carpet), and dimmer: a wall of averaged windows glowed as one beige slab
  // 2026-12-04：玻璃楼不再一扇一扇掷硬币（远看是一块二维码），按楼层成条地亮（一条 25 米），亮度有深浅；窗户糊了以后先换成
  // 「四层 × 25 米」一块的深浅（还看得出哪几层亮着），再远才是平均亮度
  vec2 site = floor(vW.xz / 40.0);
  vec2 c0 = skyGlass > 0.5 ? vec2(floor(cell.x / 8.0), floor(cell.y)) : floor(cell);
  float h0 = skyHash(c0 + site);
  float on0 = step(thr, h0) * (skyGlass > 0.5 ? mix(0.45, 1.0, skyHash(c0 + site + 71.0)) : 1.0);
  vec2 c1 = vec2(floor(cell.x / 8.0), floor(cell.y / 4.0));
  float on1 = smoothstep(thr - 0.3, thr + 0.3, skyHash(c1 + site + 17.0)) * 2.0 * (1.0 - thr);
  vec2 cw = fwidth(cell);
  float k0 = smoothstep(0.25, 0.8, max(cw.x, cw.y)), k1 = smoothstep(0.25, 0.8, max(cw.x / 8.0, cw.y / 4.0));
  float on = mix(on0, mix(on1, 1.0 - thr, k1) * 0.4, k0);
  totalEmissiveRadiance += mix(vec3(1.0, 0.7, 0.4), vec3(0.62, 0.8, 1.0), skyGlass) * skyWin * on * uNight * 0.4;
}`);
    };
    this.mesh = new THREE.InstancedMesh(geo, mat, n);
    this.mesh.name = 'skyline';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    this.tiles = [];
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const o = i * 8;
      this.tiles.push(`${Math.floor(this.data[o] / TILE)}_${Math.floor(this.data[o + 1] / TILE)}`);
      c.set(COL[this.data[o + 6]] ?? COL[1]).offsetHSL(0, 0, (this.data[o + 7] - 0.5) * 0.08);
      this.cols.push(c.clone());
      this.mesh.setColorAt(i, c);
    }
    this.write();
  }

  /** Boxes inside a landmark footprint (flat world [x, z, ...] polygons): the landmark model replaces them. */
  private excluded = new Set<number>();
  /** Where the detailed tiles are centred: far boxes thin out with distance from it. */
  private cx = 0;
  private cz = 0;
  exclude(footprints: number[][]): void {
    const d = this.data;
    const inside = (x: number, z: number, r: number[]) => {
      let c = false;
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const ax = r[i], az = r[i + 1], bx = r[j], bz = r[j + 1];
        if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c;
      }
      return c;
    };
    for (let i = 0; i < this.tiles.length; i++) {
      const x = d[i * 8], z = d[i * 8 + 1];
      if (footprints.some((f) => f.length >= 6 && inside(x, z, f))) this.excluded.add(i);
    }
    this.write();
  }

  /** Hide the boxes of tiles that are drawn in detail. */
  setDetailed(keys: Set<string>): void {
    let changed = keys.size !== this.hidden.size;
    if (!changed) for (const k of keys) if (!this.hidden.has(k)) { changed = true; break; }
    if (!changed) return;
    this.hidden = new Set(keys);
    // Where the detail is: the middle of the detailed tiles (the camera's neighbourhood).
    let sx = 0, sz = 0;
    for (const k of keys) { const [ix, iz] = k.split('_').map(Number); sx += (ix + 0.5) * TILE; sz += (iz + 0.5) * TILE; }
    if (keys.size) { this.cx = sx / keys.size; this.cz = sz / keys.size; }
    this.write();
  }

  /**
   * Write the boxes to draw, packed (2026-09-28): the hidden ones - every tile drawn in detail, every
   * landmark footprint - used to stay in the mesh scaled to nothing, so all 5301 boxes were drawn every
   * frame, 15% of a low-tier frame's triangles at the spawn.
   */
  private write(): void {
    const d = this.data, kinds = this.kinds.array as Float32Array;
    let k = 0;
    for (let i = 0; i < this.tiles.length; i++) {
      if (this.hidden.has(this.tiles[i]) || this.excluded.has(i)) continue;
      const o = i * 8;
      // With the map out to the 4th Ring there are 27k boxes (46% of a low-tier frame's triangles at the
      // spawn): past 3 km only what stands out over the roofs round it, past 7 km only the towers.
      const dd = Math.hypot(d[o] - this.cx, d[o + 1] - this.cz), h = d[o + 5];
      if ((dd > 3000 && h < 36) || (dd > 7000 && h < 70)) continue;
      this.s.set(d[o + 3], d[o + 5], d[o + 4]);
      this.q.setFromAxisAngle(SkylineLod.UP, -d[o + 2]);
      this.p.set(d[o], 0, d[o + 1]);
      this.mesh.setMatrixAt(k, this.m.compose(this.p, this.q, this.s));
      this.mesh.setColorAt(k, this.cols[i]);
      kinds[k] = d[o + 6];
      k++;
    }
    this.mesh.count = k;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.kinds.needsUpdate = true;
  }

  private static readonly UP = new THREE.Vector3(0, 1, 0);
}
