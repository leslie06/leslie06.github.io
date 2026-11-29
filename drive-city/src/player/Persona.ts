import type { Wear } from '../game/Contracts';
import { CHENYE_HEAD, CHENYE_SUIT, type HeadFit, type SuitBase } from '../character/hero/Wear';

/**
 * 选主角（2026-11-29，「我想做一个出租车司机的人物角色，用户进入游戏可以选择这个角色」）：标题画面和暂停菜单的「角色」，
 * 存在本地，换了当场换模型（player/index.ts）。只换外形：剧情、存档、对话里的名字都不变。
 * - chenye 陈野：原来的主角。
 * - cabbie 夜班司机：用户自己用 AI 生成的模型（2026-11-29，art/characters/taxi_driver.fbx：莫西干头、飞行员墨镜、M-65
 *   野战夹克、牛仔裤、工装靴），scripts/blender/characters/rig_fbx.py 绑上游戏的骨架，public/models/characters/taxidriver.glb。
 *   墨镜是模型自带的。
 * `?persona=cabbie` 临时指定（不存）。
 */
export const PERSONAS = ['chenye', 'cabbie'] as const;
export type PersonaId = typeof PERSONAS[number];

export interface Persona {
  id: PersonaId;
  /** The cast model (public/models/characters/cast.json). */
  model: string;
  /** Measured off the glb (.scratch/chars/headm.mjs) against Chen Ye's: the eyes, the forehead's front, the band. */
  head: HeadFit;
  /** The suit's jacket and jeans as pack.mjs coloured them: the clothes shop's recolour keeps shading against these. */
  suit: SuitBase;
  /** What they wear when the player has not chosen otherwise (a field left out or null in the player's own wear). */
  wear: Wear;
}

export const PERSONA: Record<PersonaId, Persona> = {
  chenye: {
    id: 'chenye', model: 'chenye',
    head: CHENYE_HEAD,
    suit: CHENYE_SUIT,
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
const fromUrl = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('persona');
if (valid(fromUrl)) value = fromUrl;
else try { const s = localStorage.getItem(KEY); if (valid(s)) value = s; } catch { /* private mode, or Node */ }
const listeners: ((p: PersonaId) => void)[] = [];

export const personaPref = {
  get value(): PersonaId { return value; },
  set(p: PersonaId): void {
    if (p === value || !valid(p)) return;
    value = p;
    try { localStorage.setItem(KEY, p); } catch { /* private mode */ }
    for (const f of listeners) f(p);
  },
  onChange(f: (p: PersonaId) => void): void { listeners.push(f); },
};
