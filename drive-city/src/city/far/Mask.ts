import * as THREE from 'three';

/** Texels a side: one per 256 m tile, 65 km either way - the whole map with room round it. */
export const MASK_N = 256;

/**
 * Which tiles are drawn in detail right now (the streamer's), one byte a tile in a texture (2026-12-03, 远景层,
 * docs/flight-design.md §3): the far ground fades its painting out where a tile is detailed (filtered: soft over half a
 * tile), and the far low-rise blocks drop the buildings of a detailed tile (`texelFetch`, exact). One texture for both,
 * so the two never disagree about where the detail is.
 */
export class TileMask {
  readonly tex: THREE.DataTexture;
  /** The tile at texel (0, 0). */
  readonly ix0: number;
  readonly iz0: number;
  private data = new Uint8Array(MASK_N * MASK_N);

  constructor(bounds: { x0: number; z0: number }, readonly tile: number) {
    this.ix0 = Math.floor(bounds.x0 / tile) - 8;
    this.iz0 = Math.floor(bounds.z0 / tile) - 8;
    const t = this.tex = new THREE.DataTexture(this.data, MASK_N, MASK_N, THREE.RedFormat, THREE.UnsignedByteType);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
  }

  /** The detailed tiles now (keys 'ix_iz'). */
  set(keys: Iterable<string>): void {
    this.data.fill(0);
    for (const k of keys) {
      const u = k.indexOf('_'), x = +k.slice(0, u) - this.ix0, z = +k.slice(u + 1) - this.iz0;
      if (x >= 0 && z >= 0 && x < MASK_N && z < MASK_N) this.data[z * MASK_N + x] = 255;
    }
    this.tex.needsUpdate = true;
  }

  /** World (x, z) to the mask's uv, for the shaders: uv = xz * s.xy + s.zw. */
  get uv(): THREE.Vector4 {
    const k = 1 / (this.tile * MASK_N);
    return new THREE.Vector4(k, k, -this.ix0 / MASK_N, -this.iz0 / MASK_N);
  }
}
