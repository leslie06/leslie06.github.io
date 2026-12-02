import type { Engine } from '../core/Engine';
import { t, type TKey } from '../core/I18n';
import type { Action } from '../character/Animator';
import type { Actor, DialogueApi, PeopleApi, PlayerApi, Speaker } from '../game/Contracts';
import type { ContactId, ContactsApi } from '../contacts';
import type { CampaignApi } from '../campaign';
import { HOUSE } from './House';
import { SET } from './Arcade';

/**
 * 朋友来串门（2026-12-01，docs/home-design.md 第 3 步「人气」）：晚上六点到十点半，熟人到家里来——
 * 主线第一章做完以后才有人来；老K 总可能来，小雨、大刘要有一颗心以上的交情（contacts/）。每个晚上掷一次：各有六成会来。
 * 人是 people/ 的脚本人物，长相和声音是熟人自己的（`contacts.appearance`）；他们在这儿的时候，街上自己的摊位上没有人
 * （`contacts.reserve`）。走近了先招呼一句；F 搭话，每人每晚头一回聊加 2 点交情。
 * 各在各的地方（2026-12-02，「把家里剩下的做完」：原来三个人都只能坐在院子里，脚本人物的脚钉在街面高度；people/ 的
 * `spawnActor` 现在能给 `y`）：
 *   - 老K 在院子葡萄架下的茶桌边喝茶（茶桌四个凳子里的一个，scripts/blender/home/house.py 的 `chinese_stool`）
 *   - 小雨在二楼游戏室，坐在沙发床上打那台旧游戏机，电视上放着赛车游戏（home/Arcade.ts）
 *   - 大刘在露台的烤炉边烤串
 * 位置是别墅的本地坐标（游戏的 z 是 Blender 的 -y）；`face` 是人朝着的点。
 */
interface Seat { id: ContactId; name: TKey; color: string; x: number; z: number; y: number; face: { x: number; z: number }; act: Action; seat?: number; hi: TKey; chat: TKey[] }
const TABLE = { x: -6.0, z: 3.2 };
const F1 = HOUSE.levels.upper;
const SEATS: Seat[] = [
  { id: 'laok', name: 'who.laok', color: '#f3b50f', x: -6.85, z: 3.2, y: 0.045, face: TABLE, act: 'drink', seat: 0.43, hi: 'home.guest.laok.hi', chat: ['home.guest.laok.a', 'home.guest.laok.b'] },
  { id: 'xiaoyu', name: 'who.xiaoyu', color: '#5ac8fa', x: -5.85, z: -10.25, y: F1, face: { x: SET.x, z: SET.z }, act: 'sit', seat: 0.42, hi: 'home.guest.xiaoyu.hi', chat: ['home.guest.xiaoyu.a', 'home.guest.xiaoyu.b'] },
  { id: 'daliu', name: 'who.daliu', color: '#ff6b5a', x: -13.2, z: -14.15, y: F1, face: { x: -13.2, z: -14.85 }, act: 'cook', hi: 'home.guest.daliu.hi', chat: ['home.guest.daliu.a', 'home.guest.daliu.b'] },
];
const FROM = 18, TO = 22.5;
export const guestHours = (hour: number): boolean => hour >= FROM && hour < TO;

export class Guests {
  /** Who is coming this evening (rolled as the evening begins). */
  private coming: ContactId[] | null = null;
  private readonly here = new Map<ContactId, Actor>();
  private readonly talked = new Set<ContactId>();
  private greeted = false;
  private readonly force = new URLSearchParams(location.search).get('guests');

  constructor(private readonly engine: Engine, private readonly ax: number, private readonly az: number) {}

  /** Who is here now. */
  get present(): ContactId[] { return [...this.here.keys()]; }

  private leave(): void {
    const contacts = this.engine.get<ContactsApi>('contacts');
    for (const [id, a] of this.here) { if (a.alive) a.release('vanish'); contacts?.reserve(id, false); }
    this.here.clear();
  }

  /** `near`: the house (and its furniture) is drawn. */
  update(hour: number, near: boolean): void {
    const e = this.engine, contacts = e.get<ContactsApi>('contacts'), people = e.get<PeopleApi>('people'), pl = e.get<PlayerApi>('player');
    if (!contacts || !people?.spawnActor || !pl) return;
    const evening = this.force === '1' || guestHours(hour);
    if (!evening) { this.coming = null; this.talked.clear(); this.greeted = false; if (this.here.size) this.leave(); return; }
    if (!this.coming) {
      // nobody before the story's first chapter is done (老K is still ringing to say come to the stall); then 老K, who
      // has a key, and the other two once they are friends. `?guests=1` brings all three, for the probes.
      const met = (e.get<CampaignApi>('campaign')?.done.length ?? 0) >= 1;
      this.coming = SEATS.filter((s) => this.force === '1' || (met && (s.id === 'laok' || contacts.hearts(s.id) >= 1) && Math.random() < 0.6)).map((s) => s.id);
    }
    if (!near) { if (this.here.size) this.leave(); return; }
    for (const s of SEATS) {
      if (!this.coming.includes(s.id)) continue;
      let a = this.here.get(s.id);
      if (a && !a.alive) { this.here.delete(s.id); contacts.reserve(s.id, false); a = undefined; }
      const x = this.ax + s.x, z = this.az + s.z, tx = this.ax + s.face.x, tz = this.az + s.face.z;
      if (!a) {
        a = people.spawnActor(x, z, { look: contacts.appearance(s.id), yaw: Math.atan2(tx - x, tz - z), seed: 8800 + SEATS.indexOf(s), y: s.y }) ?? undefined;
        if (!a) continue;
        a.stop(); a.face(tx, tz); a.act(s.act, s.seat ? { seat: s.seat } : undefined);
        contacts.reserve(s.id, true);
        this.here.set(s.id, a);
      }
      const f = pl.foot;
      if (!f || pl.riding || a.state !== 'script') continue;
      // (on the same floor: the games room is right over the living room)
      const d = Math.abs(f.pos.y - s.y) < 1.6 ? Math.hypot(f.pos.x - x, f.pos.z - z) : Infinity;
      // the first of them he comes up to says hello
      if (!this.greeted && d < 6) { this.greeted = true; a.say(t(s.hi), 3.5, t(s.name)); }
      if (d < 2.4) {
        pl.offer?.({ x, z, r: 2.4, label: t('con.talk', { name: t(s.name) }), kind: 'guest', use: () => {
          const sp: Speaker = { name: t(s.name), color: s.color, look: a!.look, voice: { ...a!.voice, character: s.id }, at: a!.pos };
          const first = !this.talked.has(s.id);
          e.get<DialogueApi>('dialogue')?.say(sp, t(s.chat[first ? 0 : 1]), { prio: 2 });
          if (first) { this.talked.add(s.id); contacts.addFriendship(s.id, 2); }
        } });
      }
    }
  }
}
