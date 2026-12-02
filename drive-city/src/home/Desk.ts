import { readSafe } from './SafeBank';
import type { Engine } from '../core/Engine';
import { t, type TKey } from '../core/I18n';
import type { MissionApi } from '../game/Contracts';
import type { CampaignApi } from '../campaign';
import type { CheckinApi } from '../checkin';
import type { CollectApi } from '../collect';
import type { ContactId, ContactsApi } from '../contacts';
import type { DailyApi } from '../daily';
import type { EstateApi } from '../estate';
import { dailyOf, ESTATE_IDS, PROPERTIES } from '../estate/Ledger';
import type { GarageApi } from '../garage';
import type { LightupApi } from '../lightup';
import type { BoardId, LeaderboardApi } from '../online/Leaderboard';
import { COURSES } from '../trials/Courses';
import { Modal } from '../district/Panel';
import { formatPlaytime, readPlaytime } from '../ui/PlayTime';
import { C, F, css, el } from '../ui/theme';

/**
 * 书房的电脑（2026-12-02，docs/home-design.md「在家能做什么」：「书房电脑看产业账、时长、名次、主线进度」）。
 * 一张只读的总账：主线每章的成绩、三处产业的日进账和柜上的钱、收集和记录、熟人的交情、玩了多久、排行榜上的名次。
 * 数全是别的系统现成的（campaign/、estate/、collect/、checkin/、trials/、lightup/、garage/、daily/、contacts/、online/），
 * 这里不存任何东西。开着的时候游戏暂停（和商店的面板一个基类）；名次要问服务器，问到了再补上，问不到就写连不上。
 */
css(`
.home-pc{position:fixed;inset:0;z-index:45;background:rgba(4,8,12,.62);display:grid;place-items:center;padding:16px;box-sizing:border-box;font-family:${F.ui};color:${C.paper};touch-action:pan-y}
.home-pc[hidden]{display:none}
.home-pc .screen{width:min(860px,100%);max-height:calc(100dvh - 32px);overflow:auto;box-sizing:border-box;padding:0 0 14px;border-radius:10px;
  background:linear-gradient(#131a20,#0d1216);border:1px solid rgba(120,190,220,.35);box-shadow:0 18px 70px #000a,inset 0 0 60px rgba(60,140,180,.06)}
.home-pc .bar{position:sticky;top:0;z-index:1;display:flex;align-items:center;gap:12px;padding:10px 16px;background:#1b252d;border-bottom:1px solid rgba(120,190,220,.25)}
.home-pc .bar .ttl{font:700 15px/1.2 ${F.ui};letter-spacing:2px;color:#9fd4ea}
.home-pc .bar .sub{flex:1;font:500 12px/1.2 ${F.num};color:${C.muted};white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.home-pc .bar button{min-width:44px;min-height:36px;padding:0 14px;border-radius:6px;border:1px solid rgba(120,190,220,.35);background:transparent;color:${C.paper};font:700 13px/1 ${F.ui};cursor:pointer;touch-action:manipulation}
.home-pc .bar button:hover{border-color:#9fd4ea}.home-pc .bar button:focus-visible{outline:2px solid ${C.yellow};outline-offset:2px}
.home-pc .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:14px 16px 0}
.home-pc .card{border:1px solid ${C.line};border-radius:8px;padding:10px 12px 8px;background:rgba(255,255,255,.025);min-width:0}
.home-pc .card.wide{grid-column:1 / -1}
.home-pc h3{margin:0 0 6px;font:700 12px/1.3 ${F.ui};letter-spacing:2px;color:#9fd4ea}
.home-pc .row{display:grid;grid-template-columns:1fr auto;gap:10px;align-items:baseline;padding:5px 0;border-top:1px solid rgba(244,241,232,.07);font-size:14px;line-height:1.35}
.home-pc .row:first-of-type{border-top:0}
.home-pc .row .k{min-width:0;overflow-wrap:anywhere}
.home-pc .row .k small{display:block;font-size:12px;color:${C.muted}}
.home-pc .row .v{font:700 14px/1.2 ${F.num};color:${C.paper};text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.home-pc .row .v.gold{color:#f3c64a}.home-pc .row .v.dim{color:${C.muted};font-weight:500}.home-pc .row .v.ok{color:#9fe08a}
.home-pc .note{padding:5px 0;font-size:12px;line-height:1.5;color:${C.muted}}
@media(max-width:640px){.home-pc{padding:8px}.home-pc .screen{max-height:calc(100dvh - 16px)}.home-pc .grid{grid-template-columns:1fr;padding:10px 10px 0;gap:10px}}
`);

const yuan = (n: number): string => `¥${Math.round(n).toLocaleString()}`;
const FRIENDS: [ContactId, TKey][] = [['laok', 'who.laok'], ['xiaoyu', 'who.xiaoyu'], ['daliu', 'who.daliu'], ['wang', 'who.wang']];
const BOARDS: [BoardId, TKey][] = [['combo', 'lb.combo'], ['taxi', 'lb.taxi'], ['heist', 'lb.heist']];
type Rank = { rank: number; total: number } | 'none' | 'error';

export class DeskPanel extends Modal {
  readonly root: HTMLDivElement;
  private readonly sub: HTMLDivElement;
  private readonly grid: HTMLDivElement;
  private readonly leave: HTMLButtonElement;
  private readonly ttl: HTMLDivElement;
  private ranks: Partial<Record<string, Rank>> = {};
  private asked = 0;

  constructor(engine: Engine) {
    super(engine);
    this.root = el('div', 'home-pc', document.body); this.root.hidden = true;
    this.root.setAttribute('role', 'dialog'); this.root.setAttribute('aria-modal', 'true');
    const screen = el('div', 'screen', this.root);
    const bar = el('div', 'bar', screen);
    this.ttl = el('div', 'ttl', bar);
    this.sub = el('div', 'sub', bar);
    this.leave = el('button', '', bar); this.leave.type = 'button';
    this.leave.addEventListener('click', () => this.close());
    this.grid = el('div', 'grid', screen);
    for (const ev of ['pointerdown', 'mousedown', 'touchstart', 'wheel']) this.root.addEventListener(ev, (e) => e.stopPropagation());
    this.root.addEventListener('click', (e) => { if (e.target === this.root) this.close(); });
  }

  /** Sit down at it: false when the game is not in a state to open a sheet. */
  present(onClose?: () => void): boolean {
    if (!this.open && !this.show(onClose)) return false;
    this.build();
    this.leave.focus({ preventScroll: true });
    this.ask();
    return true;
  }

  private card(title: string, wide = false): HTMLDivElement {
    const c = el('div', wide ? 'card wide' : 'card', this.grid);
    el('h3', '', c).textContent = title;
    return c;
  }

  private row(card: HTMLElement, key: string, value: string, cls = '', small = ''): void {
    const r = el('div', 'row', card);
    const k = el('div', 'k', r);
    k.textContent = key;
    if (small) el('small', '', k).textContent = small;
    el('div', cls ? `v ${cls}` : 'v', r).textContent = value;
  }

  private build(): void {
    const e = this.engine;
    const cash = e.get<MissionApi>('missions')?.cash ?? 0;
    this.ttl.textContent = t('home.pc.title');
    this.sub.textContent = t('home.pc.sub', { cash: yuan(cash), safe: yuan(readSafe()), time: formatPlaytime(readPlaytime()) });
    this.leave.textContent = t('home.pc.close');
    this.grid.replaceChildren();

    // the story: every chapter and how it went
    const campaign = e.get<CampaignApi>('campaign');
    const story = this.card(t('home.pc.story'));
    const list = campaign?.list() ?? [];
    if (!list.length) el('div', 'note', story).textContent = t('home.pc.none');
    for (const r of list) {
      const medal = r.state === 'gold' || r.state === 'silver' || r.state === 'bronze';
      this.row(story, r.title, medal ? t(`cmp.sel.medal.${r.state}` as 'cmp.sel.medal.gold') : t(`cmp.sel.${r.state}` as 'cmp.sel.next'),
        r.state === 'gold' ? 'gold' : medal ? '' : r.state === 'next' ? 'ok' : 'dim', r.kick);
    }

    // the books: what each place takes in a day, and what is waiting behind its counter
    const estate = e.get<EstateApi>('estate');
    const books = this.card(t('home.pc.estate'));
    let day = 0, till = 0;
    for (const id of ESTATE_IDS) {
      const h = estate?.saved.owned[id];
      if (h) {
        const d = dailyOf(id, h), w = Math.floor(h.till);
        day += d; till += w;
        this.row(books, t(PROPERTIES[id].name), yuan(w), w > 0 ? 'gold' : '', t('home.pc.perDay', { n: yuan(d) }));
      } else this.row(books, t(PROPERTIES[id].name), t('home.pc.notOwned'), 'dim', t('home.pc.price', { n: yuan(PROPERTIES[id].price) }));
    }
    this.row(books, t('home.pc.dayTotal'), yuan(day));
    this.row(books, t('home.pc.earned'), yuan(estate?.saved.earned ?? 0));
    if (till > 0) el('div', 'note', books).textContent = t('home.pc.tillNote', { n: yuan(till) });

    // what he has found and won
    const collect = e.get<CollectApi>('collect'), checkin = e.get<CheckinApi>('checkins');
    const trials = e.get<{ name: string; medals: number }>('trials'), garage = e.get<GarageApi>('garage');
    const light = e.get<LightupApi>('lightup')?.stats() ?? null, daily = e.get<DailyApi>('daily');
    const of = (a: number, b: number) => t('home.pc.of', { a, b });
    const rec = this.card(t('home.pc.records'));
    if (collect) this.row(rec, t('home.pc.rabbits'), of(collect.found, collect.total), collect.found >= collect.total ? 'gold' : '');
    if (checkin) this.row(rec, t('home.pc.checkins'), of(checkin.found, checkin.total), checkin.found >= checkin.total ? 'gold' : '');
    if (trials) this.row(rec, t('home.pc.medals'), of(trials.medals, COURSES.length * 3), trials.medals >= COURSES.length * 3 ? 'gold' : '');
    if (light) this.row(rec, t('home.pc.light'), `${(light.total ? light.lit / light.total * 100 : 0).toFixed(1)}%`, '', t('home.pc.lightKm', { km: Math.round(light.km) }));
    if (garage) this.row(rec, t('home.pc.cars'), t('home.pc.carsN', { n: garage.debug.fleet().length }));
    if (daily?.open) this.row(rec, t('home.pc.daily'), t('home.pc.streak', { n: daily.streak }), '', t('home.pc.dailyToday', { n: daily.done }));

    // who he knows
    const contacts = e.get<ContactsApi>('contacts');
    const friends = this.card(t('home.pc.friends'));
    if (!contacts) el('div', 'note', friends).textContent = t('home.pc.none');
    else for (const [id, name] of FRIENDS) { const h = contacts.hearts(id); this.row(friends, t(name), '♥'.repeat(h) + '♡'.repeat(5 - h), h >= 5 ? 'gold' : h ? '' : 'dim'); }

    // where he stands on the boards
    const lb = e.get<LeaderboardApi>('leaderboard');
    const boards = this.card(t('home.pc.ranks'), true);
    if (!lb?.enabled) el('div', 'note', boards).textContent = t('lb.off');
    else for (const [id, name] of BOARDS) {
      const r = this.ranks[id];
      this.row(boards, t(name), !r ? t('lb.loading') : r === 'error' ? t('home.pc.offline') : r === 'none' ? t('home.pc.noScore') : t('home.pc.rank', { rank: r.rank, total: r.total }),
        !r || typeof r === 'string' ? 'dim' : r.rank <= 3 ? 'gold' : '');
    }
  }

  /** The boards, at most once a minute: each answer redraws the sheet if it is still open. */
  private ask(): void {
    const lb = this.engine.get<LeaderboardApi>('leaderboard');
    if (!lb?.enabled || performance.now() - this.asked < 60000 && this.asked) return;
    this.asked = performance.now();
    for (const [id] of BOARDS) {
      void lb.fetch(id).then((d) => { this.ranks[id] = !d ? 'error' : d.me ? { rank: d.me.rank, total: d.total } : 'none'; })
        .catch(() => { this.ranks[id] = 'error'; })
        .then(() => { if (this.open) this.build(); });
    }
  }
}
