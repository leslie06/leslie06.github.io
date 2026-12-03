import { t } from '../core/I18n';
import { C, F, css, el } from '../ui/theme';

css(`
.air-hud{position:absolute;right:var(--hud-x,28px);bottom:var(--hud-y,28px);display:flex;gap:14px;align-items:flex-end;pointer-events:none;color:${C.paper};
  font:700 12px/1 ${F.ui};padding:12px 16px;border-radius:14px;background:rgba(10,12,14,.55);box-shadow:inset 0 0 0 1px ${C.line}}
.air-hud[hidden]{display:none}
.air-hud .cell{display:flex;flex-direction:column;align-items:center;gap:5px;min-width:64px}
.air-hud .v{font:800 34px/1 ${F.num};font-variant-numeric:tabular-nums;letter-spacing:-.02em}
.air-hud .u{font:700 10px/1 ${F.num};letter-spacing:.2em;color:${C.muted}}
.air-hud .vs{font:800 22px/1 ${F.num};width:22px;text-align:center;color:${C.yellow}}
.air-hud .hp{width:6px;height:52px;border-radius:3px;background:rgba(255,255,255,.12);position:relative;overflow:hidden}
.air-hud .hp i{position:absolute;left:0;right:0;bottom:0;background:#6fd08a}
.air-hud .warn{position:absolute;left:0;right:0;top:-26px;text-align:center;font:800 14px/1 ${F.ui};color:${C.red};letter-spacing:.12em}
.air-hint{position:absolute;left:50%;top:calc(78px + env(safe-area-inset-top,0px));transform:translateX(-50%);padding:8px 14px;border-radius:10px;background:rgba(10,12,14,.6);
  font:600 13px/1.4 ${F.ui};color:${C.paper};pointer-events:none;white-space:nowrap;transition:opacity .6s}
.air-hint.off{opacity:0}
body.dc-touch .air-hud{right:auto;left:calc(var(--arrow-w,92px) * 2 + 34px + env(safe-area-inset-left,0px));bottom:calc(14px + env(safe-area-inset-bottom,0px));transform:scale(.6);transform-origin:bottom left;top:auto}
body.dc-touch .air-hint{bottom:auto;top:calc(110px + env(safe-area-inset-top,0px));font-size:12px}
`);

/** 飞行表（§4.6）：速度、离地高度、升降箭头、机身完好度；开头几秒一行操作说明。 */
export class AirHud {
  readonly root: HTMLDivElement;
  private spd: HTMLElement;
  private alt: HTMLElement;
  private vs: HTMLElement;
  private hp: HTMLElement;
  private warn: HTMLElement;
  private hint: HTMLDivElement;
  private hintT = 0;
  private shown = { spd: -1, alt: -1, vs: '', hp: -1, warn: '' };

  constructor() {
    const host = document.querySelector<HTMLElement>('.hud') ?? document.body;
    this.root = el('div', 'air-hud', host);
    this.root.hidden = true;
    this.warn = el('div', 'warn', this.root);
    const hp = el('div', 'hp', this.root);
    this.hp = el('i', '', hp);
    const a = el('div', 'cell', this.root);
    this.spd = el('div', 'v', a);
    el('div', 'u', a).textContent = t('air.kmh');
    const b = el('div', 'cell', this.root);
    this.alt = el('div', 'v', b);
    el('div', 'u', b).textContent = `${t('air.agl')} ${t('air.m')}`;
    this.vs = el('div', 'vs', this.root);
    this.hint = el('div', 'air-hint off', host);
  }

  showHint(text: string, secs = 7): void { this.hint.textContent = text; this.hint.classList.remove('off'); this.hintT = secs; }

  update(dt: number, on: boolean, kmh: number, alt: number, vy: number, hp: number, warn: string): void {
    this.root.hidden = !on;
    if (this.hintT > 0 && (this.hintT -= dt) <= 0 || !on) this.hint.classList.add('off');
    if (!on) return;
    const s = this.shown;
    const k = Math.round(kmh), h = Math.max(0, Math.round(alt)), v = vy > 1 ? '▲' : vy < -1 ? '▼' : '';
    if (k !== s.spd) { s.spd = k; this.spd.textContent = String(k); }
    if (h !== s.alt) { s.alt = h; this.alt.textContent = String(h); }
    if (v !== s.vs) { s.vs = v; this.vs.textContent = v; }
    const p = Math.round(hp);
    if (p !== s.hp) { s.hp = p; this.hp.style.height = `${p}%`; this.hp.style.background = p > 50 ? '#6fd08a' : p > 25 ? '#f3b50f' : '#e2402f'; }
    if (warn !== s.warn) { s.warn = warn; this.warn.textContent = warn; }
  }
}
