import { lang, onLangChange, t } from '../core/I18n';
import CHANGELOG from './changelog.json';
import { C, F, css, el } from './theme';

/**
 * 版本号和更新内容（2026-12-02，「把更新的内容写到新进入游戏的面板里面，添加版本号。在后台保存每次更新的内容。」）。
 *
 * `changelog.json` 是唯一的来源，最新的在最前：每次发布一条（版本号、日期、中英文几句）。发布脚本（scripts/deploy.mjs）
 * 要求最前面那条的版本比线上的大，不然不让发布；发布完把整张表存到统计服务器（`/rel/put`，后台看板的「更新记录」）。
 * 版本号 = 1.发布次数：2026-09-12 起第 1 次到 2026-12-02 第 112 次是从发布提交里补的（只有中文），1.113 是这张表开始的那次。
 *
 * 开始界面一行「v1.113 · 12月2日更新：……  更新内容 ›」，点开是这个面板；老玩家遇到没看过的版本自动弹一次（ui/index.ts）。
 */
export interface Release { v: string; date: string; zh: string[]; en: string[] }
export const RELEASES = CHANGELOG as Release[];
export const VERSION = RELEASES[0].v;
/** 上次看过更新内容的版本（随云存档走：别的设备上看过，这里不再弹）。 */
export const SEEN_KEY = 'drivecity.seenVersion';

const lines = (r: Release): string[] => (lang() === 'en' && r.en.length ? r.en : r.zh);
/** 「12月2日」/「Dec 2」 */
export function releaseDate(r: Release): string {
  const [, m, d] = r.date.split('-').map(Number);
  return lang() === 'en' ? `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${d}` : `${m}月${d}日`;
}
/** The title screen's line: the version, the day and the first thing in it. */
export function versionLine(): string {
  const r = RELEASES[0];
  return t('wn.line', { v: r.v, date: releaseDate(r), text: lines(r)[0] });
}

css(`
.wn{position:fixed;inset:0;z-index:46;display:grid;place-items:center;background:rgba(9,11,13,.6);font-family:${F.ui};color:${C.paper};padding:16px;box-sizing:border-box}
.wn[hidden]{display:none}
.wn .box{width:min(560px,100%);max-height:100%;overflow:auto;box-sizing:border-box;padding:18px 20px 16px;border-radius:12px;background:#15191c;border:1px solid ${C.line};box-shadow:0 18px 60px rgba(0,0,0,.5)}
.wn .top{display:flex;align-items:center;justify-content:space-between;margin-bottom:4px}
.wn h2{margin:0;font:800 13px/1 ${F.num};letter-spacing:.24em;color:${C.yellow}}
.wn button{font:inherit;cursor:pointer;border:0;border-radius:6px;color:inherit;touch-action:manipulation}
.wn .x{background:transparent;color:${C.muted};font-size:22px;line-height:1;padding:2px 8px}
.wn .x:focus-visible{outline:2px solid ${C.yellow}}
.wn .cur{margin:8px 0 4px;font:800 20px/1.2 ${F.num}}
.wn .cur small{margin-left:10px;font:600 13px/1 ${F.ui};color:${C.muted}}
.wn ul{margin:6px 0 0;padding:0 0 0 18px;display:grid;gap:6px;font:500 15px/1.5 ${F.ui}}
.wn h3{margin:18px 0 6px;font:700 12px/1.2 ${F.ui};letter-spacing:.14em;color:${C.muted}}
.wn ol{list-style:none;margin:0;padding:0;display:grid;gap:2px}
.wn ol li{display:grid;grid-template-columns:62px 64px 1fr;gap:8px;padding:6px 0;border-top:1px solid rgba(244,241,232,.07);font:500 13px/1.45 ${F.ui};color:${C.paper}}
.wn ol li .v{font:700 12px/1.5 ${F.num};color:${C.yellow}}
.wn ol li .d{font:600 12px/1.5 ${F.num};color:${C.muted}}
.wn .note{margin-top:8px;font:500 12px/1.5 ${F.ui};color:${C.muted}}
@media (max-height:470px){.wn{padding:8px}.wn .box{padding:12px 14px}.wn ul{font-size:14px}}
@media (max-width:420px){.wn ol li{grid-template-columns:52px 1fr}.wn ol li .d{display:none}}
`);

/** 更新内容: this version's list, then every earlier one (a line each). From the title and the pause screen. */
export class WhatsNewPanel {
  private readonly root: HTMLDivElement;
  private readonly body: HTMLDivElement;
  private readonly head: HTMLHeadingElement;

  constructor(container: HTMLElement) {
    const root = this.root = el('div', 'wn', container);
    root.hidden = true;
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true');
    root.addEventListener('click', (e) => { if (e.target === root) this.hide(); });
    root.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.hide(); e.stopPropagation(); });
    for (const ev of ['pointerdown', 'mousedown', 'touchstart', 'wheel']) root.addEventListener(ev, (e) => e.stopPropagation());
    const box = el('div', 'box', root);
    const top = el('div', 'top', box);
    this.head = el('h2', '', top);
    const x = el('button', 'x', top); x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', t('wn.close'));
    x.addEventListener('click', () => this.hide());
    this.body = el('div', '', box);
    onLangChange(() => { if (!root.hidden) this.build(); });
  }

  private build(): void {
    this.head.textContent = t('wn.title');
    this.body.replaceChildren();
    const [cur, ...rest] = RELEASES;
    const c = el('div', 'cur', this.body);
    c.textContent = `v${cur.v}`;
    el('small', '', c).textContent = releaseDate(cur);
    const ul = el('ul', '', this.body);
    for (const s of lines(cur)) el('li', '', ul).textContent = s;
    el('h3', '', this.body).textContent = t('wn.earlier');
    const ol = el('ol', '', this.body);
    for (const r of rest) {
      const li = el('li', '', ol);
      el('span', 'v', li).textContent = `v${r.v}`;
      el('span', 'd', li).textContent = r.date.slice(5).replace('-', '/');
      el('span', '', li).textContent = lines(r).join('；');
    }
    if (lang() === 'en') el('div', 'note', this.body).textContent = t('wn.zhOnly');
  }

  show(): void {
    this.root.hidden = false;
    this.build();
    (this.root.querySelector('.x') as HTMLButtonElement).focus({ preventScroll: true });
    try { localStorage.setItem(SEEN_KEY, VERSION); } catch { /* private mode */ }
  }
  hide(): void { this.root.hidden = true; }
  get open(): boolean { return !this.root.hidden; }
}
