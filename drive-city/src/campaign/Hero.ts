import * as THREE from 'three';
import { t } from '../core/I18n';
import type { Speaker } from '../game/Contracts';
import { randomLook, type Look } from '../character/Body';
import { Rng } from '../core/Rng';
import { PERSONA, personaPref } from '../player/Persona';

/**
 * 剧情里主角说话（2026-12-03，「改女主的称呼和剧情配音」；男女主改名「沈铮 & 林越」）：对话框上的名字、头像和录音的嗓音跟着
 * 当前人物走（player/Persona.ts）。沈铮用原来的嗓音（录音目录还叫 chenye），林越用自己设计的女声（linyue）。台词本身的
 * 女性版在文本表的 `<key>_f`（core/I18n.ts `setTextVariant`）。每次说话时现取，暂停菜单里换了人马上就变。
 */
const looks = new Map<'m' | 'f', Look>();
function lookOf(fem: boolean): Look {
  const k = fem ? 'f' : 'm';
  let l = looks.get(k);
  if (!l) {
    const rng = new Rng(fem ? 2512 : 2511), r = () => rng.next();
    l = fem
      // 酒红皮夹克、黑背心、深灰工装裤、黑色长发（heroine.glb）
      ? { ...randomLook(r), fem: 1, age: 0.28, top: 'jacket', shirt: new THREE.Color('#5a1a1e'), inner: new THREE.Color('#141414'), sleeve: 0.53, bottom: 'trousers', hem: 0.8, pants: new THREE.Color('#33302f'), hairStyle: 'long', hair: new THREE.Color('#141110'), glasses: false, beard: false, cap: null, mask: null, print: false }
      // 黑色飞行员夹克、黑 T 恤、黑工装裤（hero.glb）
      : { ...randomLook(r), fem: 0, age: 0.3, top: 'jacket', shirt: new THREE.Color('#2e3029'), inner: new THREE.Color('#1b1b1d'), sleeve: 0.53, bottom: 'trousers', hem: 0.8, pants: new THREE.Color('#2b2c2e'), hairStyle: 'short', glasses: false, beard: false, cap: null, mask: null, print: false };
    looks.set(k, l);
  }
  return l;
}

/** Whether the player is the female lead now. */
export const heroIsFem = (): boolean => !!PERSONA[personaPref.value].fem;

/** The hero as a dialogue speaker, as the player is now. */
export function heroSpeaker(): Speaker {
  const fem = heroIsFem();
  return {
    name: t('cmp.who.chenye'), color: '#e8e4da', look: lookOf(fem),
    voice: fem
      ? { pitch: 205, rate: 1, bright: 0.8, fem: 1, age: 0.3, character: 'linyue' }
      : { pitch: 104, rate: 1, bright: 0.85, fem: 0, age: 0.3, character: 'chenye' },
    at: null,
  };
}
