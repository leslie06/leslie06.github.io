import type { Engine } from '../core/Engine';
import { LANG_NAME, LANGS, lang, setLang, onLangChange, t } from '../core/I18n';
import { QUALITY_CHOICE_KEY, type QualityTier } from '../core/Quality';
import { C, F, css, el } from './theme';
import { L } from './lang';
import { TOUCH, touchPrefs, type Level3 } from './Touch';
import { fullscreen } from './Fullscreen';
import { lowMem, setLowMem } from '../core/Quality';
import { HUD_MODES, hudMode } from './HudMode';
import { NAV_VOICE_PREFS, navVoicePref } from '../audio/NavVoice';
import { STEER_LEVELS, steerPref, type SteerLevel } from '../vehicle/SteerPref';
import { PERSONAS, personaPref } from '../player/Persona';

css(`
.menu{position:fixed;inset:0;z-index:20;font-family:${F.ui};color:${C.paper};display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:end;gap:32px;
  padding:max(28px,4vh) max(28px,4vw);box-sizing:border-box;
  background:linear-gradient(90deg,rgba(9,11,13,.86) 0%,rgba(9,11,13,.55) 38%,rgba(9,11,13,0) 70%),linear-gradient(0deg,rgba(9,11,13,.6),rgba(9,11,13,0) 40%)}
.menu[hidden]{display:none}
.menu .left{max-width:560px;display:grid;gap:14px}
.menu .tag{font:700 12px/1 ${F.num};letter-spacing:.28em;color:${C.yellow};text-transform:uppercase}
.menu h1{margin:0;font:900 clamp(56px,9vw,112px)/.88 ${F.num};letter-spacing:-.035em}
.menu .sub{font:600 17px/1.5 ${F.ui};color:${C.paper}}
.menu .note{font:400 14px/1.6 ${F.ui};color:${C.muted};max-width:46ch}
.menu .online{font:600 13px/1.4 ${F.ui};color:${C.muted};margin-top:10px}
.menu .online::before{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;background:#3ccf6e;box-shadow:0 0 6px #3ccf6e;margin-right:8px;vertical-align:1px}
.menu .online[hidden]{display:none}
.menu .row{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-top:8px}
.menu button{font:inherit;cursor:pointer;border:0;border-radius:6px}
.menu .go{padding:15px 30px;background:${C.yellow};color:${C.ink};font:800 18px/1 ${F.ui};letter-spacing:.12em;box-shadow:0 8px 28px rgba(243,181,15,.28)}
.menu .go:hover,.menu .go:focus-visible{background:#ffd04a;outline:none}
.menu .ghost{padding:14px 20px;background:rgba(244,241,232,.1);color:${C.paper};font:800 15px/1 ${F.ui};letter-spacing:.1em;border:1px solid ${C.line}}
.menu .ghost:hover,.menu .ghost:focus-visible{background:rgba(244,241,232,.18);outline:none}
.menu .ghost[hidden]{display:none}
.menu .badge{display:inline-block;min-width:18px;padding:0 5px;margin-left:8px;border-radius:9px;background:#e8433a;color:#fff;font:800 11px/18px ${F.num};letter-spacing:0;text-align:center;vertical-align:1px}
.menu .badge[hidden]{display:none}
.menu .seg{display:inline-flex;border:1px solid ${C.line};border-radius:6px;overflow:hidden}
.menu .seg button{padding:9px 13px;background:transparent;color:${C.muted};font:700 12px/1 ${F.ui};letter-spacing:.1em}
.menu .seg button.on{background:rgba(244,241,232,.14);color:${C.paper}}
.menu .seg button:focus-visible{outline:2px solid ${C.yellow};outline-offset:-2px}
.menu .grp{display:inline-flex;align-items:center;gap:8px}
/* the pause screen over the game: the dial (bottom centre on a phone) sat on the settings rows */
body:has(.menu:not([hidden])) .hud .speedo{visibility:hidden}
.menu .seglabel{font:700 11px/1 ${F.num};letter-spacing:.2em;color:${C.muted};margin-right:2px}
.menu .card{min-width:300px;padding:18px 20px;border-radius:10px;box-sizing:border-box;overflow:auto;
  /* never taller than the screen: a taller card pushed the start button below a 720-px window (2026-10-23) */
  max-height:calc(100vh - 2 * max(28px, 4vh));max-height:calc(100dvh - 2 * max(28px, 4vh));background:${C.inkGlass};border:1px solid ${C.line};backdrop-filter:blur(8px)}
.menu .card h2{margin:0 0 10px;font:800 12px/1 ${F.num};letter-spacing:.24em;color:${C.yellow}}
.menu .card .k{display:grid;grid-template-columns:auto 1fr;gap:8px 16px;align-items:center;font:500 13px/1.3 ${F.ui}}
.menu .card kbd{display:inline-block;min-width:22px;padding:0 6px;margin-right:4px;border-radius:4px;border:1px solid ${C.line};background:rgba(244,241,232,.08);font:700 11px/22px ${F.mono};text-align:center}
.menu .card .pad{margin-top:12px;font:400 12px/1.5 ${F.ui};color:${C.muted};max-width:36ch}
.menu .pausehint{font:500 14px/1.4 ${F.ui};color:${C.muted}}
.menu .progress{font:700 13px/1.9 ${F.ui};color:${C.paper};letter-spacing:.04em;white-space:pre-line}
.menu .progress[hidden]{display:none}
.menu .dailyline{display:inline-block;margin-top:12px;padding:8px 12px;border-left:3px solid ${C.yellow};background:rgba(243,181,15,.1);color:${C.paper};font:700 14px/1.4 ${F.ui};cursor:pointer;border-radius:0 6px 6px 0}
.menu .dailyline:hover{background:rgba(243,181,15,.18)}
.menu .dailyline[hidden]{display:none}
/* 版本号和这一版的头一条（ui/WhatsNew.ts）：点开是更新内容；没看过的版本前面一个红点 */
.menu .ver{display:flex;align-items:baseline;gap:8px;max-width:52ch;padding:0;background:transparent;color:${C.muted};font:600 13px/1.45 ${F.ui};text-align:left;cursor:pointer}
.menu .ver .t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.menu .ver .m{flex:none;color:${C.yellow};font-weight:800}
.menu .ver.new::before{content:"";flex:none;width:8px;height:8px;border-radius:50%;background:#e8433a;align-self:center}
.menu .ver:hover .t,.menu .ver:focus-visible .t{color:${C.paper}}.menu .ver:focus-visible{outline:2px solid ${C.yellow};outline-offset:2px}
@media (max-width: 820px){.menu{grid-template-columns:1fr;align-items:end}.menu .card{display:none}}
/* a phone held upright: the map credit wraps to three lines at the bottom and sat over the settings row */
@media (max-width: 820px) and (orientation: portrait){.menu{padding-bottom:calc(64px + env(safe-area-inset-bottom,0px))}}
/* 手机（2026-10-18，埋点：手机到了标题却不进城）：851x393 这种横屏宽过 820，键盘操作卡片还在，782px 高的卡片把菜单
   撑高，「进入城市」掉到屏幕下面，要在菜单里往下滑才看得到。触屏用不上键盘，矮屏放不下卡片，都不显示；触屏换成一行
   触屏操作的提示（摇杆是隐形的，按下才出现）。 */
.menu .touchhint{display:none;font:600 13px/1.5 ${F.ui};color:${C.yellow}}
.menu .fstip{max-width:56ch;padding:7px 11px;border-left:3px solid ${C.yellow};background:rgba(243,181,15,.1);border-radius:0 6px 6px 0;font:600 12.5px/1.5 ${F.ui};color:${C.paper}}
body.dc-touch .menu .touchhint{display:block}
body.dc-touch .menu .card{display:none}
body.dc-touch .menu{grid-template-columns:1fr}
/* A phone held sideways is only ~390px tall: compact the title so the start button stays on screen. */
@media (max-height: 470px){
  .menu{padding:12px 16px;gap:12px;align-items:center;overflow:auto}
  .menu .left{gap:7px}
  .menu h1{font-size:clamp(28px,7.5vh,52px)}
  .menu h1 .place{font-size:clamp(20px,5.5vh,38px);margin-top:2px}
  .menu .note{display:none}
  .menu .card{display:none}
  .menu{grid-template-columns:1fr}
  .menu .sub{font-size:14px}
  .menu .go{padding:11px 22px;font-size:15px}
}
`);

/** `overlay`: a game screen of its own is up (the garage): no menu, no driving, the world runs on. */
export type MenuState = 'title' | 'playing' | 'paused' | 'overlay';

/** Title and pause screens over the live scene. */
export class Menu {
  readonly root: HTMLDivElement;
  private goLabel: Text;
  private title: HTMLElement;
  private pauseHint: HTMLElement;
  private noteEl: HTMLElement;
  private subEl: HTMLElement;
  private progressEl!: HTMLElement;
  onStart: () => void = () => {};
  /** The 排行榜 button; unset (the yard), the button stays hidden. */
  onBoards: (() => void) | null = null;
  private boardsBtn: HTMLButtonElement;
  /** The 主线章节 button (title and pause); unset (no story in this world), hidden. */
  onChapters: (() => void) | null = null;
  private chaptersBtn: HTMLButtonElement;
  /** 每日任务 (daily/): its button (a red count of what is left today) and a line under the title. */
  onDaily: (() => void) | null = null;
  private dailyBtn: HTMLButtonElement;
  private dailyBadge: HTMLSpanElement;
  private dailyLine: HTMLElement;
  /** The 登录 / 注册 button (title and pause; 账号：名字 once logged in); unset (no server in this build), hidden. */
  onAccount: (() => void) | null = null;
  private accountBtn: HTMLButtonElement;
  /** The 意见反馈 button (title and pause); unset, it stays hidden. */
  onFeedback: (() => void) | null = null;
  onFriends: (() => void) | null = null;
  /** 漂移练习场 from Beijing, 回北京 from there (title and pause); unset (the yard), hidden. */
  onWorld: (() => void) | null = null;
  private worldBtn: HTMLButtonElement;
  /** 快速前往 (pause only): the map open on its card; unset (no travel/), hidden. */
  onTravel: (() => void) | null = null;
  private travelBtn: HTMLButtonElement;
  private feedbackBtn: HTMLButtonElement;
  private friendsBtn: HTMLButtonElement;
  private feedbackBadge: HTMLSpanElement;
  /** 更新内容（ui/WhatsNew.ts）: the version line's button. */
  onWhatsNew: (() => void) | null = null;
  private verBtn: HTMLButtonElement;
  private verText: HTMLSpanElement;
  private verMore: HTMLSpanElement;
  /** 当前在线 N 人 (online/Presence.ts), hidden until there is a reading. */
  private onlineEl: HTMLElement;
  private onlineN: [number, number] | null = null;

  constructor(private engine: Engine, container: HTMLElement) {
    const root = this.root = el('div', 'menu', container);
    const left = el('div', 'left', root);
    const tag = el('div', 'tag', left); tag.appendChild(L('title.tag'));
    const h1 = this.title = el('h1', '', left);
    h1.appendChild(L('title.name'));
    this.subEl = el('div', 'sub', left); this.subEl.appendChild(L('title.sub'));
    this.noteEl = el('div', 'note', left); this.noteEl.appendChild(L('title.note'));
    const touchHint = el('div', 'touchhint', left);
    const showTouchHint = () => touchHint.replaceChildren(L(touchPrefs.autoGas ? 'title.touchAuto' : 'title.touch'));
    showTouchHint();
    this.pauseHint = el('div', 'pausehint', left); this.pauseHint.appendChild(L('pause.hint'));
    this.progressEl = el('div', 'progress', left);
    this.progressEl.hidden = true;
    this.dailyLine = el('div', 'dailyline', left);
    this.dailyLine.hidden = true;
    this.dailyLine.addEventListener('click', () => this.onDaily?.());
    // 版本号和更新内容（ui/WhatsNew.ts）
    const ver = this.verBtn = el('button', 'ver', left);
    ver.type = 'button'; ver.id = 'whatsnew';
    this.verText = el('span', 't', ver);
    this.verMore = el('span', 'm', ver);
    ver.addEventListener('click', () => this.onWhatsNew?.());
    const row = el('div', 'row', left);
    const go = el('button', 'go', row);
    go.id = 'start';
    this.goLabel = L('title.start');
    go.appendChild(this.goLabel);
    go.addEventListener('click', () => this.onStart());
    const travel = this.travelBtn = el('button', 'ghost', row);
    travel.id = 'travel';
    travel.appendChild(L('travel.button'));
    travel.addEventListener('click', () => this.onTravel?.());
    const chapters = this.chaptersBtn = el('button', 'ghost', row);
    chapters.id = 'chapters';
    chapters.appendChild(L('cmp.sel.button'));
    chapters.addEventListener('click', () => this.onChapters?.());
    const daily = this.dailyBtn = el('button', 'ghost', row);
    daily.id = 'daily';
    daily.appendChild(L('dly.button'));
    this.dailyBadge = el('span', 'badge', daily); this.dailyBadge.hidden = true;
    daily.addEventListener('click', () => this.onDaily?.());
    const wb = this.worldBtn = el('button', 'ghost', row);
    wb.id = 'world';
    wb.addEventListener('click', () => this.onWorld?.());
    const boards = this.boardsBtn = el('button', 'ghost', row);
    boards.appendChild(L('lb.title'));
    boards.addEventListener('click', () => this.onBoards?.());
    this.onlineEl = el('div', 'online', left);
    this.onlineEl.hidden = true;
    const acct = this.accountBtn = el('button', 'ghost', row);
    acct.id = 'account';
    acct.textContent = t('acct.button');
    acct.addEventListener('click', () => this.onAccount?.());
    const fr = this.friendsBtn = el('button', 'ghost', row);
    fr.id = 'friends';
    fr.textContent = t('mp.button');
    fr.addEventListener('click', () => this.onFriends?.());
    const fb = this.feedbackBtn = el('button', 'ghost', row);
    fb.id = 'feedback';
    fb.appendChild(L('fb.button'));
    this.feedbackBadge = el('span', 'badge', fb); this.feedbackBadge.hidden = true;
    fb.addEventListener('click', () => this.onFeedback?.());
    const opts = el('div', 'row', left);
    // 选主角（player/Persona.ts）：陈野或夜班司机，换了当场换模型
    {
      const pGrp = el('span', 'grp', opts);
      const pLabel = el('span', 'seglabel', pGrp); pLabel.appendChild(L('settings.persona'));
      const pSeg = el('div', 'seg', pGrp);
      for (const id of PERSONAS) {
        const b = el('button', id === personaPref.value ? 'on' : '', pSeg);
        b.id = `persona-${id}`;
        b.appendChild(L(`persona.${id}` as 'persona.chenye'));
        b.addEventListener('click', () => personaPref.set(id));
      }
      personaPref.onChange((v) => [...pSeg.children].forEach((x, i) => x.classList.toggle('on', PERSONAS[i] === v)));
    }
    const langSeg = el('div', 'seg', opts);
    for (const l of LANGS) {
      const b = el('button', l === lang() ? 'on' : '', langSeg);
      b.textContent = LANG_NAME[l];
      b.addEventListener('click', () => setLang(l));
    }
    onLangChange(() => this.setAccount(this.accountName));
    onLangChange(() => this.setRoom(...this.roomN));
    onLangChange((l) => { [...langSeg.children].forEach((b, i) => b.classList.toggle('on', LANGS[i] === l)); if (this.onlineN) this.setOnline(...this.onlineN); });
    const qGrp = el('span', 'grp', opts);
    const qLabel = el('span', 'seglabel', qGrp); qLabel.appendChild(L('settings.quality'));
    const qSeg = el('div', 'seg', qGrp);
    for (const tier of ['low', 'medium', 'high'] as QualityTier[]) {
      const b = el('button', tier === engine.quality.tier ? 'on' : '', qSeg);
      b.appendChild(L(`settings.q.${tier}` as 'settings.q.low'));
      b.addEventListener('click', () => {
        if (tier === engine.quality.tier) return;
        try { localStorage.setItem(QUALITY_CHOICE_KEY, tier); } catch { /* ignore */ }
        const u = new URL(location.href); u.searchParams.set('quality', tier); location.href = u.toString();
      });
    }
    // 方向灵敏度（vehicle/SteerPref.ts）
    const sGrp = el('span', 'grp', opts);
    const sLabel = el('span', 'seglabel', sGrp); sLabel.appendChild(L('settings.steer'));
    const sSeg = el('div', 'seg', sGrp);
    STEER_LEVELS.forEach((_, i) => {
      const lv = i as SteerLevel;
      const b = el('button', lv === steerPref.level ? 'on' : '', sSeg);
      b.id = `steer-${lv + 1}`;
      b.appendChild(L(`settings.steer.${lv + 1}` as 'settings.steer.1'));
      b.addEventListener('click', () => steerPref.set(lv));
    });
    steerPref.onChange((v) => [...sSeg.children].forEach((x, i) => x.classList.toggle('on', i === v)));
    // 界面三档（ui/HudMode.ts）：只在有小地图的城里
    if (engine.get('nav')) {
      const hGrp = el('span', 'grp', opts);
      const hLabel = el('span', 'seglabel', hGrp); hLabel.appendChild(L('settings.hud'));
      const hSeg = el('div', 'seg', hGrp);
      for (const m of HUD_MODES) {
        const b = el('button', m === hudMode.value ? 'on' : '', hSeg);
        b.id = `hud-${m}`;
        b.appendChild(L(`settings.hud.${m}` as 'settings.hud.full'));
        b.addEventListener('click', () => hudMode.set(m));
      }
      hudMode.onChange((v) => [...hSeg.children].forEach((x, i) => x.classList.toggle('on', HUD_MODES[i] === v)));
      // 语音导航（audio/NavVoice.ts）
      const vGrp = el('span', 'grp', opts);
      const vLabel = el('span', 'seglabel', vGrp); vLabel.appendChild(L('settings.navVoice'));
      const vSeg = el('div', 'seg', vGrp);
      for (const p of NAV_VOICE_PREFS) {
        const b = el('button', p === navVoicePref.value ? 'on' : '', vSeg);
        b.id = `navvoice-${p}`;
        b.appendChild(L(`settings.navVoice.${p}` as 'settings.navVoice.j'));
        b.addEventListener('click', () => navVoicePref.set(p));
      }
      navVoicePref.onChange((v) => [...vSeg.children].forEach((x, i) => x.classList.toggle('on', NAV_VOICE_PREFS[i] === v)));
    }
    // phones: the car accelerates by itself (QQ飞车) or a gas key does it (ui/Touch.ts)
    if (TOUCH) {
      const gGrp = el('span', 'grp', opts);
      const gLabel = el('span', 'seglabel', gGrp); gLabel.appendChild(L('settings.autoGas'));
      const gSeg = el('div', 'seg', gGrp);
      for (const on of [true, false]) {
        const b = el('button', on === touchPrefs.autoGas ? 'on' : '', gSeg);
        b.id = on ? 'autogas-on' : 'autogas-off';
        b.appendChild(L(on ? 'settings.on' : 'settings.off'));
        b.addEventListener('click', () => {
          touchPrefs.setAutoGas(on);
          showTouchHint();
          [...gSeg.children].forEach((x, i) => x.classList.toggle('on', (i === 0) === on));
        });
      }
    }
    if (TOUCH) {
      // how big the keys are, how far a drag turns the view (ui/Touch.ts), and the page full screen (ui/Fullscreen.ts)
      const three = (label: 'settings.keySize' | 'settings.look', ids: string, names: ('settings.small' | 'settings.mid' | 'settings.big' | 'settings.lo' | 'settings.hi')[], now: () => Level3, set: (v: Level3) => void): void => {
        const grp = el('span', 'grp', opts);
        el('span', 'seglabel', grp).appendChild(L(label));
        const seg = el('div', 'seg', grp);
        names.forEach((name, i) => {
          const b = el('button', i === now() ? 'on' : '', seg);
          b.id = `${ids}-${i}`;
          b.appendChild(L(name));
          b.addEventListener('click', () => { set(i as Level3); [...seg.children].forEach((x, j) => x.classList.toggle('on', j === i)); });
        });
      };
      // 省内存 (core/Quality.ts): under the low tier, for a phone the system keeps closing the game on
      if (engine.quality.tier === 'low') {
        const grp = el('span', 'grp', opts);
        el('span', 'seglabel', grp).appendChild(L('settings.lowMem'));
        const seg = el('div', 'seg', grp);
        for (const on of [true, false]) {
          const b = el('button', on === lowMem ? 'on' : '', seg);
          b.id = on ? 'lowmem-on' : 'lowmem-off';
          b.appendChild(L(on ? 'settings.on' : 'settings.off'));
          b.addEventListener('click', () => { if (on === lowMem) return; setLowMem(on); location.reload(); });
        }
      }
      three('settings.keySize', 'keysize', ['settings.small', 'settings.mid', 'settings.big'], () => touchPrefs.size, (v) => touchPrefs.setSize(v));
      three('settings.look', 'looksens', ['settings.lo', 'settings.mid', 'settings.hi'], () => touchPrefs.look, (v) => touchPrefs.setLook(v));
      if (fullscreen.can) {
        const grp = el('span', 'grp', opts);
        el('span', 'seglabel', grp).appendChild(L('settings.fullscreen'));
        const seg = el('div', 'seg', grp);
        for (const on of [true, false]) {
          const b = el('button', on === fullscreen.wanted ? 'on' : '', seg);
          b.id = on ? 'fs-on' : 'fs-off';
          b.appendChild(L(on ? 'settings.on' : 'settings.off'));
          b.addEventListener('click', () => { fullscreen.set(on); [...seg.children].forEach((x, i) => x.classList.toggle('on', (i === 0) === on)); });
        }
      } else if (fullscreen.ios && !fullscreen.standalone) {
        // an iPhone's browser cannot: the home screen icon is the way (and the save goes with the account, not the icon)
        el('div', 'fstip', left).appendChild(L('title.fsIos'));
      }
    }
    const card = el('div', 'card', root);
    const h2 = el('h2', '', card); h2.appendChild(L('title.controls'));
    const k = el('div', 'k', card);
    const rows: [string, Parameters<typeof L>[0]][] = [['W S', 'ctl.drive'], ['A D', 'ctl.steer'], ['@key.space', 'ctl.handbrake'], ['V', 'ctl.camera'], ['C', 'ctl.lookBack'], ['@key.mouse', 'ctl.orbit'], ['E', 'ctl.horn'], ['R', 'ctl.reset'], ['F', 'ctl.enter'], ['Shift', 'ctl.nitro'], ['Shift', 'ctl.sprint'], ['LMB', 'ctl.shove'], ['Tab', 'ctl.map'], ['W+S', 'ctl.burnout'], ['M', 'ctl.mute'], ['N', 'ctl.radio'], ['T', 'ctl.phone'], ['B', 'ctl.dealer'], ['Y', 'ctl.chat'], ['G', 'ctl.room'], ['F1', 'ctl.help'], ['Esc', 'ctl.pause']];
    for (const [keys, key] of rows) {
      const a = el('span', '', k);
      for (const x of keys.split(' ')) { const kb = el('kbd', '', a); kb.append(x.startsWith('@') ? L(x.slice(1) as 'key.space') : x); }
      const b = el('span', '', k); b.appendChild(L(key));
    }
    const pad = el('div', 'pad', card); pad.appendChild(L('ctl.pad'));
    this.set('title');
  }

  /** The world button's label (漂移练习场 / 回北京). */
  setWorldLabel(text: Text): void { this.worldBtn.replaceChildren(text); }

  /** How many are playing now and today (online/Presence.ts). */
  setOnline(n: number, d: number): void {
    this.onlineN = [n, d];
    this.onlineEl.textContent = t('online.count', { n, d });
    this.onlineEl.hidden = false;
  }

  /** 和朋友联机 (online/Multiplayer.ts): the button says the room while in one. */
  setRoom(room: string | null, n = 0): void { this.roomN = [room, n]; this.friendsBtn.textContent = room ? t('mp.buttonIn', { room, n }) : t('mp.button'); }
  private roomN: [string | null, number] = [null, 0];

  /** Developer replies to the player's feedback not read yet (online/Feedback.ts): a red count on 意见反馈. */
  setFeedbackUnread(n: number): void { this.feedbackBadge.hidden = !n; this.feedbackBadge.textContent = n > 99 ? '99+' : String(n); }

  /** Who is logged in (the account button's label), or null. */
  setAccount(name: string | null): void { this.accountName = name; this.accountBtn.textContent = name ? t('acct.buttonUser', { name }) : t('acct.button'); }
  private accountName: string | null = null;

  /** 每日任务's line ('' none: not open yet) and how many are left today (the button's count). */
  setDaily(line: string, left: number): void {
    this.dailyLine.textContent = line;
    this.dailyLine.hidden = !line;
    this.dailyBadge.hidden = !line || left <= 0;
    this.dailyBadge.textContent = String(left);
  }

  /** The version line (`v1.113 · 12月2日更新：…`), and whether this version's notes are unread (a red dot). */
  setVersion(text: string, unread: boolean): void {
    this.verText.textContent = text;
    this.verMore.textContent = t('wn.more');
    this.verBtn.classList.toggle('new', unread);
  }

  /** The pause screen's progress lines (ramps, 兔儿爷, bests), or '' for none. */
  setProgress(text: string): void { this.progressEl.textContent = text; }

  set(state: MenuState): void {
    this.root.hidden = state === 'playing' || state === 'overlay';
    this.boardsBtn.hidden = !this.onBoards;
    this.worldBtn.hidden = !this.onWorld;
    this.feedbackBtn.hidden = !this.onFeedback;
    this.friendsBtn.hidden = !this.onFriends;
    this.accountBtn.hidden = !this.onAccount;
    this.setAccount(this.accountName);
    const paused = state === 'paused';
    this.travelBtn.hidden = !paused || !this.onTravel;
    this.chaptersBtn.hidden = !this.onChapters;
    this.dailyBtn.hidden = !this.onDaily;
    this.goLabel.data = t(paused ? 'title.resume' : 'title.start');
    this.pauseHint.hidden = !paused;
    this.progressEl.hidden = !paused || !this.progressEl.textContent;
    this.noteEl.hidden = paused;
    this.subEl.hidden = paused;
    this.title.style.opacity = paused ? '0.85' : '1';
  }
}
