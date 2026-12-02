/**
 * Every tunable quality number lives here. Nothing else hardcodes pixel ratio, shadow map size or
 * particle counts.
 *
 * Tiers are picked from the GPU the renderer actually bound (see core/Gpu.ts): the user's Windows
 * desktop runs browsers on its Ryzen iGPU even though it has a discrete card, and a CPU-core
 * heuristic picks `high` there.
 */
import { type GpuInfo } from './Gpu';

export { classifyGpu, detectGpu, type GpuInfo, type GpuKind } from './Gpu';

export type QualityTier = 'low' | 'medium' | 'high';

export interface QualitySettings {
  tier: QualityTier;
  pixelRatio: number;
  /** Hardware MSAA on the default framebuffer. There is no post chain yet, so this is the only AA. */
  antialias: boolean;
  shadowMapSize: number;
  /** Half-size (m) of the sun's shadow frustum, which follows the car. */
  shadowExtent: number;
  anisotropy: number;
  /** Largest edge of a loaded file texture (Assets.fit). */
  textureRes: 512 | 1024 | 2048;
  /** Largest edge of a procedurally drawn canvas texture (Assets.compact). */
  canvasTextureRes: 512 | 1024 | 2048 | 4096;
  /** Tyre smoke particles alive at once (one instanced draw call). */
  smokeParticles: number;
  /** Skid mark quads kept before the oldest is overwritten (one draw call). */
  skidSegments: number;
  /** Trees and lamp posts around the yard. */
  propDensity: number;
  /** City tiles loaded round the camera, in tiles each way (city/Streamer.ts), and the band of them that gets trees. */
  tileRadius: number;
  vegRadius: number;
  // --- resolution policy (core/Resolution.ts) ---
  adaptiveResolution: boolean;
  targetFps: number;
  minRenderScale: number;
  maxRenderScale: number;
  /** Drawing-buffer cap in megapixels, applied before the governor. */
  maxPixels: number;
  /** Presented frames per second, 0 = display refresh. `?fps=N` overrides. */
  frameCap: number;
  // --- render/ (post chain, sky, shadows, weather). `shadowMapSize`/`shadowExtent` above are the
  // single-map path used when shadowCascades is 1. ---
  /** Sun/moon shadow cascades. 1 = one stabilised map around the car (no CSM). */
  shadowCascades: number;
  /** Map size of each cascade when shadowCascades > 1. */
  csmMapSize: number;
  /** Reach (m) of the cascades from the camera. */
  shadowDistance: number;
  /** Hardware-filtered PCF taps per shadow lookup (5 = three's default kernel). */
  shadowPcfTaps: number;
  /** Screen-space AO (n8ao): 0 off, 1 one half-res pass, 2 one full-res pass. */
  ao: 0 | 1 | 2;
  aoSamples: number;
  /** AO radius (m). */
  aoRadius: number;
  /** Bloom mip levels (each level is a down + up blur pass at falling resolution). */
  bloomLevels: number;
  /** SMAA preset 0 low .. 3 ultra. */
  smaaPreset: 0 | 1 | 2 | 3;
  /** Camera motion-blur taps, 0 = off. */
  motionBlurSamples: number;
  /** Cloud-layer march steps, 0 = no cloud layer. */
  cloudSteps: number;
  sunShafts: boolean;
  /** Film grain amplitude, 0 = off. */
  filmGrain: number;
  /** CAS sharpen strength, 0 = off (it costs a pass of its own). */
  sharpen: number;
  /** Sky-view LUT width (height is half) and view-ray steps of the scattering integral. */
  skyLutSize: number;
  skySteps: number;
  /** Environment cube face size (reflections and image-based ambient, PMREM input). */
  envSize: number;
  /** Rain streak quads (one draw call). */
  rainStreaks: number;
  /** Rain ripples in puddles (wet-surface patch). */
  wetRipples: boolean;
}

/**
 * Device pixels per CSS pixel in the drawing buffer, before `maxPixels` trims it.
 *
 * The budget that matters is the *number* of pixels (`maxPixels`, applied by `Engine.baseRatio`),
 * not the ratio: a 2 MP buffer costs the same whether it came from a big window at 1x or a small
 * one at 2x. Capping the ratio as well double-counts the same budget, and it double-counts hardest
 * exactly where it hurts - a phone, where CSS pixels are few and device pixels are many. A 3x
 * iPhone in landscape is 750x342 CSS, so `pixelRatio: 1` drew 0.26 MP and let the browser blow it
 * up 3x onto a 2250x1026 screen - one rendered pixel per nine physical ones, and six times *under*
 * the low tier's own 1.6 MP budget. That was the whole of "it looks terrible on my phone"; the old
 * `coarse ? 1.3` clamp was the same mistake made twice.
 *
 * So: one cap, at 2, where further device pixels stop being visible, and `maxPixels` does the
 * budgeting. Where the window is big enough for that budget to bind, the buffer is unchanged -
 * 1920x1080 at low is ratio 0.879 either way, because the cap is on pixels, not on the ratio.
 */
const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

export const QUALITY: Record<QualityTier, QualitySettings> = {
  low: {
    // Phones get this tier, and on 2026-09-25 it read as 「画面特别差，画面不清晰」: a 3x screen showing a
    // 2x buffer the governor had cut to 0.75 (a 2x upscale), 512 px photo maps, 4x anisotropy, no
    // sharpening. Maps are 1024 (the deployed files are 1024 colour / 512 normal and roughness, so
    // nothing more is downloaded), anisotropy 8, a CAS sharpen, and the resolution floor is 1: the
    // frame here is dominated by fixed per-frame cost (~200 draw calls), not fill - measured on one
    // phone-sized buffer, 4x the pixels cost +32% of a frame - so shedding pixels bought the governor
    // a few percent of frame time for a visibly softer picture.
    tier: 'low', pixelRatio: dpr, antialias: true, shadowMapSize: 1024, shadowExtent: 40, anisotropy: 8,
    textureRes: 1024, canvasTextureRes: 1024, smokeParticles: 160, skidSegments: 1500, propDensity: 0.5, tileRadius: 2, vegRadius: 1,
    adaptiveResolution: true, targetFps: 60, minRenderScale: 1, maxRenderScale: 1, maxPixels: 1.6, frameCap: 60,
    shadowCascades: 1, csmMapSize: 1024, shadowDistance: 40, shadowPcfTaps: 5, ao: 0, aoSamples: 8, aoRadius: 1.2,
    bloomLevels: 4, smaaPreset: 0, motionBlurSamples: 0, cloudSteps: 0, sunShafts: false, filmGrain: 0.012, sharpen: 0.3,
    skyLutSize: 128, skySteps: 14, envSize: 64, rainStreaks: 2500, wetRipples: false,
  },
  medium: {
    tier: 'medium', pixelRatio: dpr, antialias: true, shadowMapSize: 2048, shadowExtent: 55, anisotropy: 4,
    textureRes: 1024, canvasTextureRes: 2048, smokeParticles: 320, skidSegments: 3000, propDensity: 0.8, tileRadius: 3, vegRadius: 2,
    adaptiveResolution: true, targetFps: 60, minRenderScale: 0.6, maxRenderScale: 1, maxPixels: 2.4, frameCap: 60,
    shadowCascades: 2, csmMapSize: 2048, shadowDistance: 120, shadowPcfTaps: 8, ao: 1, aoSamples: 12, aoRadius: 1.4,
    bloomLevels: 5, smaaPreset: 1, motionBlurSamples: 6, cloudSteps: 3, sunShafts: true, filmGrain: 0.015, sharpen: 0,
    skyLutSize: 192, skySteps: 20, envSize: 128, rainStreaks: 5000, wetRipples: true,
  },
  high: {
    tier: 'high', pixelRatio: dpr, antialias: true, shadowMapSize: 4096, shadowExtent: 70, anisotropy: 8,
    textureRes: 2048, canvasTextureRes: 2048, smokeParticles: 600, skidSegments: 5000, propDensity: 1, tileRadius: 4, vegRadius: 3,
    adaptiveResolution: true, targetFps: 60, minRenderScale: 0.6, maxRenderScale: 1, maxPixels: 3.6, frameCap: 60,
    shadowCascades: 3, csmMapSize: 2048, shadowDistance: 200, shadowPcfTaps: 12, ao: 2, aoSamples: 16, aoRadius: 1.5,
    bloomLevels: 6, smaaPreset: 2, motionBlurSamples: 10, cloudSteps: 5, sunShafts: true, filmGrain: 0.018, sharpen: 0.25,
    skyLutSize: 256, skySteps: 24, envSize: 128, rainStreaks: 9000, wetRipples: true,
  },
};

/** The tier the player last picked by hand. Only an explicit choice is stored here. */
export const QUALITY_CHOICE_KEY = 'drivecity.quality.choice';

function savedTier(): QualityTier | null {
  try {
    const q = localStorage.getItem(QUALITY_CHOICE_KEY);
    return q && q in QUALITY ? (q as QualityTier) : null;
  } catch { return null; }
}

/**
 * Written every 5 s while playing (online/Funnel.ts), wiped on leaving or going to the background: still there at the next
 * launch means the system killed the page mid-game. `q` is the tier it was killed on.
 */
export const ALIVE_KEY = 'drivecity.alive.v1';
/** The tier this launch stepped down from (`stepDownAfterKill`), for the HUD to say so; null if it did not. */
export let steppedDownFrom: QualityTier | null = null;

/**
 * A phone killed mid-game on medium or high comes back one tier lower (2026-10-25, 「会闪退咋办 手机是iPhone17pm 开的高画质
 * 在开着车就重新加载了」). A phone's browser kills a page past its memory limit and loads it again, and high costs
 * ~0.7 GB more than low (city tiles 4 out against 2, 2048 maps, the post chain's buffers: `.scratch/phone/qmem.mjs`).
 * Stored as the player's choice, so it holds; the menu can still put it back up. Only for the tier it was killed on: a
 * reload on a tier picked since then is left alone.
 */
function stepDownAfterKill(tier: QualityTier, phone: boolean): QualityTier {
  if (!phone) return tier;
  let killedOn: unknown = null;
  try { const a = localStorage.getItem(ALIVE_KEY); killedOn = a ? JSON.parse(a).q : null; } catch { return tier; }
  lowMem = tier === 'low' && wantsLowMem();
  if (killedOn !== tier) return tier;
  // killed on low: there is no tier under it, so 省内存 goes on (below), unless it already was
  if (tier === 'low') {
    if (!lowMem) { lowMem = lowMemJustOn = true; try { localStorage.setItem(LOWMEM_KEY, '1'); } catch { /* private mode */ } }
    return tier;
  }
  const down: QualityTier = tier === 'high' ? 'medium' : 'low';
  try { localStorage.setItem(QUALITY_CHOICE_KEY, down); } catch { /* private mode */ }
  // the reload comes back on the same address, `?quality=` and all (the menu sets it)
  const u = new URL(location.href);
  if (u.searchParams.has('quality')) { u.searchParams.set('quality', down); history.replaceState(history.state, '', u); }
  steppedDownFrom = tier;
  lowMem = down === 'low' && wantsLowMem();
  return down;
}

/**
 * 省内存（2026-12-02，用户把游戏「添加到主屏幕」后：「玩了一会游戏，游戏又重新加载了。重新进入游戏，玩了一会，又重新加载了」）。
 * 低画质在 iPhone 上本来就贴着内存上限（docs/notes/hosting-phones.md：手机每天进城的会话有两成到一半报「上次被系统杀了」），
 * 低画质下面没有再低的一档可降。这是低画质下面的一档：只在手机的低画质上起作用，`LOWMEM` 里的几项盖在低画质上，
 * 省电档跟着打开（core/Engine.ts），地标加载得近一些（city/index.ts）。
 *   - 手机在低画质上被杀：下次打开自动开（`lowMemJustOn`，进城后提示一句）；
 *   - iPhone 从桌面图标打开的（没选过的）：一开始就开——那里是一份新的存储，之前在浏览器里降过的档、开过的省电档都不跟过来；
 *   - 暂停菜单「省内存：开 / 关」（`drivecity.lowmem.v1`，这台设备的）；`?lowmem=1|0` 给 probe。
 */
export const LOWMEM_KEY = 'drivecity.lowmem.v1';
export let lowMem = false;
/** This launch turned it on because the last one was killed on low (the HUD says so). */
export let lowMemJustOn = false;
/**
 * Measured (.scratch/phone3/run.sh: the built game, an iPhone's screen, 100 s of driving from the spawn; page + GPU
 * process, peak): low 2823 MB; the lite mode with the tiles and trees one ring in 2569; with 512 px maps and 1.1 MP
 * as well 2434 (-390 MB, a seventh); the maps and pixels alone 2614.
 */
const LOWMEM: Partial<QualitySettings> = { tileRadius: 1, vegRadius: 1, textureRes: 512, canvasTextureRes: 512, maxPixels: 1.2 };
function wantsLowMem(): boolean {
  const q = new URLSearchParams(location.search).get('lowmem');
  if (q !== null) return q !== '0';
  let saved: string | null = null;
  try { saved = localStorage.getItem(LOWMEM_KEY); } catch { /* private mode */ }
  if (saved !== null) return saved === '1';
  return /iPhone|iPod|iPad/.test(navigator.userAgent) && (navigator as Navigator & { standalone?: boolean }).standalone === true;
}
/** The player's choice in the menu (the page loads again to take it). */
export function setLowMem(on: boolean): void { try { localStorage.setItem(LOWMEM_KEY, on ? '1' : '0'); } catch { /* private mode */ } }

export function pickTier(gpu?: GpuInfo): QualityTier {
  const phone = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  const q = new URLSearchParams(location.search).get('quality') as QualityTier | null;
  if (q && q in QUALITY) return stepDownAfterKill(q, phone);
  const saved = savedTier();
  if (saved) return stepDownAfterKill(saved, phone);
  if (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)) return stepDownAfterKill('low', true);
  if (gpu && (gpu.kind === 'software' || gpu.kind === 'integrated')) return 'low';
  const cores = navigator.hardwareConcurrency || 4;
  return cores >= 8 ? 'high' : 'medium';
}

/**
 * The settings for `tier`, with `?qset=key:value,…` laid over them (probes: what one setting costs, e.g.
 * `?quality=high&qset=ao:1,textureRes:1024`).
 */
export function settingsFor(tier: QualityTier): QualitySettings {
  const q: QualitySettings = { ...QUALITY[tier] };
  if (tier === 'low' && lowMem) Object.assign(q, LOWMEM);
  const over = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('qset') : null;
  for (const kv of over ? over.split(',') : []) {
    const [k, v] = kv.split(':');
    if (!(k in q) || k === 'tier' || v === undefined) continue;
    (q as unknown as Record<string, unknown>)[k] = v === 'true' ? true : v === 'false' ? false : Number(v);
  }
  return q;
}
