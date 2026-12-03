import type { Wear } from '../game/Contracts';
import type { HeadFit, SuitBase } from '../character/hero/Wear';
import { setTextVariant } from '../core/I18n';

/**
 * 选主角（2026-11-29，「我想做一个出租车司机的人物角色，用户进入游戏可以选择这个角色」）：标题画面和暂停菜单的「角色」，
 * 存在本地，换了当场换模型（player/index.ts）。只换外形：剧情、存档、对话里的名字都不变。
 * - chenye 男主（2026-12-03 起；id 不变，老玩家存的 'chenye' 就是他）：用户自己用 AI 生成的模型（art/characters/男主.fbx：
 *   黑色飞行员夹克、工装裤、马丁靴），rig_fbx.py 减面到 5 万三角形、绑骨，public/models/characters/hero.glb。原来 MPFB 捏的
 *   陈野（chenye.glb）不再给玩家用，文件留着。
 * - heroine 女主（2026-12-03，「我想把游戏的主角变成男女主角，在新用户进游戏的时候，可以选一个」）：art/characters/女主.fbx
 *   （酒红皮夹克、黑背心、工装裤），heroine.glb。只换外形：剧情里的称呼和配音还是按男主写的。
 * - cabbie 夜班司机：用户自己用 AI 生成的模型（2026-11-29，art/characters/taxi_driver.fbx：莫西干头、飞行员墨镜、M-65
 *   野战夹克、牛仔裤、工装靴），scripts/blender/characters/rig_fbx.py 绑上游戏的骨架，public/models/characters/taxidriver.glb。
 *   墨镜是模型自带的。
 * `?persona=cabbie` 临时指定（不存）。
 */
export const PERSONAS = ['chenye', 'heroine', 'cabbie'] as const;
export type PersonaId = typeof PERSONAS[number];
/**
 * 菜单里能选的（2026-12-03，「把夜班司机的角色先隐藏」）：夜班司机的数据和模型留着，只是不给选；存过它的玩家回到男主，
 * `?persona=cabbie` 还能临时看。
 */
export const SHOWN: readonly PersonaId[] = ['chenye', 'heroine'];

export interface Persona {
  id: PersonaId;
  /** The cast model (public/models/characters/cast.json). */
  model: string;
  /** A woman: the text tables' `<key>_f` variants (core/I18n.ts `setTextVariant`) and her own voice in the story. */
  fem?: boolean;
  /** Measured off the glb (.scratch/chars/headm.mjs) against Chen Ye's: the eyes, the forehead's front, the band. */
  head: HeadFit;
  /** The suit's jacket and jeans as pack.mjs coloured them: the clothes shop's recolour keeps shading against these. */
  suit: SuitBase;
  /** What they wear when the player has not chosen otherwise (a field left out or null in the player's own wear). */
  wear: Wear;
}

export const PERSONA: Record<PersonaId, Persona> = {
  chenye: {
    id: 'chenye', model: 'hero',
    // .scratch/chars/headm.mjs (one mesh: the eyes from the nose tip); 1.80 m
    head: { cx: 0, cy: 1.71, cz: -0.019, rx: 0.076, rz: 0.09, eyeY: 1.67, eyeX: 0.032, faceZ: 0.075, earX: 0.071, earZ: -0.02 },
    // one PBR texture, no MakeHuman suit: the clothes shop's jacket and trouser colours do not apply
    suit: { jacket: '#2e3029', pants: '#2b2c2e' },
    wear: {},
  },
  heroine: {
    id: 'heroine', model: 'heroine', fem: true,
    // 1.68 m; the band and the ears are her hair's
    head: { cx: 0, cy: 1.60, cz: 0.027, rx: 0.089, rz: 0.103, eyeY: 1.562, eyeX: 0.032, faceZ: 0.108, earX: 0.101, earZ: 0.025 },
    suit: { jacket: '#5a1a1e', pants: '#33302f' },
    wear: {},
  },
  cabbie: {
    id: 'cabbie', model: 'taxidriver',
    // measured off the rigged model's slices (the glasses' middle 1.655 m up; the skull 19 cm deep, 15 wide at the band)
    head: { cx: 0, cy: 1.695, cz: 0.047, rx: 0.077, rz: 0.097, eyeY: 1.655, eyeX: 0.033, faceZ: 0.15, earX: 0.085, earZ: 0.04 },
    // one PBR texture, no MakeHuman suit: the clothes shop's jacket and trouser colours do not apply (no suit material)
    suit: { jacket: '#3d3e27', pants: '#34425c' },
    // the sunglasses are part of the model
    wear: {},
  },
};

/** The player's own wear over the persona's: what the player left unset keeps the persona's. */
export function wearFor(p: Persona, w: Wear): Wear {
  const out: Wear = { ...p.wear };
  for (const [k, v] of Object.entries(w) as [keyof Wear, string | null | undefined][]) if (v != null) out[k] = v;
  return out;
}

const KEY = 'drivecity.persona';
const valid = (s: unknown): s is PersonaId => PERSONAS.includes(s as PersonaId);
let value: PersonaId = 'chenye';
/** Picked once already (stored), or named in the URL: the first visit's pick card (ui/PersonaPick.ts) is not shown. */
let chosen = false;
const fromUrl = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('persona');
if (valid(fromUrl)) { value = fromUrl; chosen = true; }
// a hidden one stored (夜班司机) goes back to the male lead; still picked, so no pick card
else try { const s = localStorage.getItem(KEY); if (valid(s)) { value = SHOWN.includes(s) ? s : 'chenye'; chosen = true; } } catch { /* private mode, or Node */ }
// the female lead's wording in every text table (core/I18n.ts)
setTextVariant(PERSONA[value].fem ? 'f' : null);
const listeners: ((p: PersonaId) => void)[] = [];

export const personaPref = {
  get value(): PersonaId { return value; },
  set(p: PersonaId): void {
    if (p === value || !valid(p)) return;
    value = p; chosen = true;
    setTextVariant(PERSONA[p].fem ? 'f' : null);
    try { localStorage.setItem(KEY, p); } catch { /* private mode */ }
    for (const f of listeners) f(p);
  },
  onChange(f: (p: PersonaId) => void): void { listeners.push(f); },
  get chosen(): boolean { return chosen; },
  /** Stores the current one as picked (the pick card's default, which set() would not store). */
  confirm(): void {
    chosen = true;
    try { localStorage.setItem(KEY, value); } catch { /* private mode */ }
  },
};
