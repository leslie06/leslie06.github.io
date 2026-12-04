import * as THREE from 'three';
import type { Engine, System } from '../../core/Engine';
import type { EnvUniforms, RenderApi } from '../../game/Contracts';
import { shotMode } from '../../debug/ShotMode';
import type { MapTileMsg } from '../../nav/mapWorker';
import { FarBlocks } from './Blocks';
import type { FarGround } from './Ground';
import type { TileMask } from './Mask';

/** How far round the camera the low-rise blocks stand, by tier (m); 0 none. */
const BLOCK_RANGE = { high: 2500, medium: 1500, low: 1000 };
/**
 * 省电档（2026-12-04，「远处就像是白模，远处建筑都是长方体」）：低画质和省电档原来没有矮楼，从直升机上看细节分块外面只有 20 米以上
 * 的盒子立在空地上。一个 1024 米的块三四千个三角形、一次绘制，身边六七块：比一个细节分块便宜得多。
 */
const BLOCK_RANGE_LITE = 700;

/**
 * 远景层（2026-12-03，docs/flight-design.md §3）：细节分块以外的城市。地面（Ground.ts）画路、水、绿地和屋顶，矮楼（Blocks.ts）
 * 从轮廓拉高，两样都从大地图的数据来（nav/ 的 MapData 爬到一块就交过来），都按 streamer 的细节分块掩码（Mask.ts）让开。
 * `?far=0` 关掉（地面也回到不画）。
 */
export class FarLayer implements System {
  name = 'far';
  readonly blocks: FarBlocks | null;
  constructor(private engine: Engine, readonly mask: TileMask, readonly ground: FarGround, env: EnvUniforms, footprints: number[][]) {
    const range = engine.lite ? BLOCK_RANGE_LITE : BLOCK_RANGE[engine.quality.tier];
    const render = () => engine.get<RenderApi & { prepare?: (o: THREE.Object3D) => void }>('render');
    this.blocks = range ? new FarBlocks(range, mask, env, footprints, (o) => render()?.prepare?.(o)) : null;
    if (this.blocks) engine.scene.add(this.blocks.group);
  }
  setDetailed(keys: Iterable<string>): void { this.mask.set(keys); }
  addTile(msg: MapTileMsg): void { this.ground.addTile(msg); this.blocks?.addTile(msg); }
  blockDone(key: string): void { this.blocks?.blockDone(key); }
  update(): void {
    // shots are drawn with a fixed step: everything due is painted at once, so a pose looks the same every run
    if (shotMode) { this.flush(); return; }
    const c = this.engine.camera.position;
    this.ground.update(c.x, c.z);
    this.blocks?.update(c.x, c.z);
  }
  /** Paint everything due and build every block in range now (screenshots, probes). */
  flush(): void {
    const c = this.engine.camera.position;
    this.ground.flush(c.x, c.z);
    for (let i = 0; i < 400 && this.blocks; i++) { const n = this.blocks.tris; this.blocks.update(c.x, c.z); if (this.blocks.tris === n && i > 2) break; }
  }
}
