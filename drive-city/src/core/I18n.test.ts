import { describe, it, expect } from 'vitest';
import { STRINGS, setLang, setTextVariant, t, type TKey } from './I18n';

describe('I18n', () => {
  it('every key has the same placeholders in both languages', () => {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    for (const key of Object.keys(STRINGS.en) as TKey[]) {
      expect(ph(STRINGS.zh[key]), key).toBe(ph(STRINGS.en[key]));
      expect(STRINGS.zh[key].length, key).toBeGreaterThan(0);
    }
  });
  it('fills templates', () => {
    setLang('en');
    expect(t('hud.best', { n: 1200 })).toBe('BEST 1200');
    setLang('zh');
    expect(t('hud.driftBank', { n: 42 })).toBe('+42 已入账');
  });
  // 林越's wording (2026-12-03): `<key>_f` stands in for `<key>` while the player is her
  it('every female variant has its line, the same placeholders, and never names the male lead', () => {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    for (const lang of ['zh', 'en'] as const) {
      const table = STRINGS[lang] as Record<string, string>;
      for (const k of Object.keys(table).filter((k) => k.endsWith('_f'))) {
        const base = k.slice(0, -2);
        expect(table[base], `${lang} ${k}`).toBeTruthy();
        expect(ph(table[k]), `${lang} ${k}`).toBe(ph(table[base]));
        expect(/沈铮|Shen Zheng/.test(table[k]), `${lang} ${k}`).toBe(false);
      }
      // a line that names him has her version
      for (const [k, v] of Object.entries(table)) if (!k.endsWith('_f') && /沈铮|Shen Zheng/.test(v) && !k.startsWith('persona.')) expect(table[`${k}_f`], `${lang} ${k}`).toBeTruthy();
    }
  });
  it('reads the female variant while it is on, in either language', () => {
    setLang('zh');
    setTextVariant('f');
    expect(t('cmp.who.chenye')).toBe('林越');
    setLang('en');
    expect(t('cmp.who.chenye')).toBe('Lin Yue');
    setTextVariant(null);
    expect(t('cmp.who.chenye')).toBe('Shen Zheng');
  });
});
