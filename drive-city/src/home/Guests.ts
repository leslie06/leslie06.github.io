import * as THREE from 'three';
import type { Engine } from '../core/Engine';
import { t, type TKey } from '../core/I18n';
import type { Action } from '../character/Animator';
import type { Actor, DialogueApi, PeopleApi, PlayerApi, Speaker } from '../game/Contracts';
import type { ContactId, ContactsApi } from '../contacts';
import type { CampaignApi } from '../campaign';
import { HOUSE, type House } from './House';

/**
 * 朋友来串门（2026-12-01，docs/home-design.md 第 3 步「人气」）：晚上六点到十点半，熟人到家里来——
 * 主线第一章做完以后才有人来；老K 总可能来，小雨、大刘要有一颗心以上的交情（contacts/）。每个晚上掷一次：各有六成会来。
 * 人是 people/ 的脚本人物，长相和声音是熟人自己的（`contacts.appearance`）；他们在这儿的时候，街上自己的摊位上没有人
 * （`contacts.reserve`）。走近了先招呼一句；F 搭话，每人每晚头一回聊加 2 点交情。
 * 各在各的地方（2026-12-02，「把家里剩下的做完」：原来三个人都只能坐在院子里，脚本人物的脚钉在街面高度；people/ 的
 * `spawnActor` 现在能给 `y`）：
 *   - 老K 在院子葡萄架下的茶桌边喝茶（茶桌四个凳子里的一个，scripts/blender/home/house.py 的 `chinese_stool`）
 *   - 小雨在二楼游戏室，坐在沙发床上打那台旧游戏机，电视上放着赛车游戏（`ArcadeScreen`）
 *   - 大刘在露台的烤炉边烤串
 * 位置是别墅的本地坐标（游戏的 z 是 Blender 的 -y）；`face` 是人朝着的点。
 */
interface Seat { id: ContactId; name: TKey; color: string; x: number; z: number; y: number; face: { x: number; z: number }; act: Action; seat?: number; hi: TKey; chat: TKey[] }
const TABLE = { x: -6.0, z: 3.2 };
const F1 = HOUSE.levels.upper;
/** The games room's old television (`television_02` on its side table, turned to face the couch). */
const SET = { x: -5.5, y: F1 + 0.551, z: -12.6 };   // (house.py: the side table 0.4 m off the north wall at y 13)
const SEATS: Seat[] = [
  { id: 'laok', name: 'who.laok', color: '#f3b50f', x: -6.85, z: 3.2, y: 0.045, face: TABLE, act: 'drink', seat: 0.43, hi: 'home.guest.laok.hi', chat: ['home.guest.laok.a', 'home.guest.laok.b'] },
  { id: 'xiaoyu', name: 'who.xiaoyu', color: '#5ac8fa', x: -5.85, z: -10.25, y: F1, face: { x: SET.x, z: SET.z }, act: 'sit', seat: 0.42, hi: 'home.guest.xiaoyu.hi', chat: ['home.guest.xiaoyu.a', 'home.guest.xiaoyu.b'] },
  { id: 'daliu', name: 'who.daliu', color: '#ff6b5a', x: -13.2, z: -14.15, y: F1, face: { x: -13.2, z: -14.85 }, act: 'cook', hi: 'home.guest.daliu.hi', chat: ['home.guest.daliu.a', 'home.guest.daliu.b'] },
];
const FROM = 18, TO = 22.5;
export const guestHours = (hour: number): boolean => hour >= FROM && hour < TO;

/**
 * 游戏室那台旧电视的屏幕：小雨在的时候亮着，放一个俯视的赛车游戏（一条弯道、两辆车你追我赶、圈数和名次），
 * 每秒画 8 次（省电档 4 次）。和客厅电视一个做法：画布贴图盖在屏幕的位置上，颜色按房子的曝光放亮。
 */
class ArcadeScreen {
  private readonly cv = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private readonly mat: THREE.MeshBasicMaterial;
  readonly mesh: THREE.Mesh;
  private t = 0;
  private drawT = 0;

  constructor(private readonly engine: Engine, private readonly house: House, root: THREE.Group) {
    this.cv.width = 160; this.cv.height = 120;
    this.g = this.cv.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.cv);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.userData.keepImage = true;   // drawn again and again: Assets.compact must not let the canvas go
    this.mat = new THREE.MeshBasicMaterial({ map: this.tex });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(SCREEN.w, SCREEN.h), this.mat);
    this.mesh.position.set(SET.x + SCREEN.dx, SET.y + SCREEN.y, SET.z + SCREEN.dz);
    this.mesh.rotation.y = SCREEN.yaw;
    this.mesh.name = 'home-arcade';
    this.mesh.visible = false;
    root.add(this.mesh);
  }

  update(dt: number, on: boolean): void {
    this.mesh.visible = on && this.house.near;
    if (!this.mesh.visible) return;
    this.mat.color.setScalar(this.house.isNight ? 2.2 * this.house.glow : 1.1);
    this.t += dt; this.drawT -= dt;
    if (this.drawT > 0) return;
    this.drawT = 1 / (this.engine.lite ? 4 : 8);
    const g = this.g, w = 160, h = 120, t = this.t;
    // the track: a rounded oval in grey on green, a dashed middle line, the start line
    g.fillStyle = '#2f7a3a'; g.fillRect(0, 0, w, h);
    g.lineCap = 'round'; g.lineJoin = 'round';
    const path = () => { g.beginPath(); g.ellipse(80, 62, 58, 38, 0, 0, Math.PI * 2); };
    g.strokeStyle = '#c8c8c8'; g.lineWidth = 24; path(); g.stroke();
    g.strokeStyle = '#555'; g.lineWidth = 20; path(); g.stroke();
    g.setLineDash([5, 6]); g.strokeStyle = '#ddd'; g.lineWidth = 1; path(); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#fff'; g.fillRect(78, 14, 4, 20);
    // two cars, the player's red one and the rival's blue, a little apart and swapping the lead now and then
    const car = (a: number, lane: number, col: string) => {
      const x = 80 + Math.cos(a) * (58 + lane), y = 62 + Math.sin(a) * (38 + lane);
      g.save(); g.translate(x, y); g.rotate(a + Math.PI / 2);
      g.fillStyle = col; g.fillRect(-3, -5, 6, 10); g.fillStyle = '#222'; g.fillRect(-3, -2, 6, 3);
      g.restore();
    };
    const a1 = t * 1.6, a2 = t * 1.6 + 0.35 * Math.sin(t * 0.4);
    car(a2, -5, '#3b7bff'); car(a1, 5, '#ff3b30');
    // the lap and the place, in the corner
    const lap = 1 + Math.floor(a1 / (Math.PI * 2)) % 5, first = Math.sin(t * 0.4) < 0;
    g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(2, 2, 58, 13);
    g.fillStyle = '#ffe14d'; g.font = 'bold 9px monospace'; g.fillText(`LAP ${lap}/5  ${first ? '1ST' : '2ND'}`, 5, 11);
    // the old set's scan lines
    g.fillStyle = 'rgba(0,0,0,.18)'; for (let y = 0; y < h; y += 3) g.fillRect(0, y, w, 1);
    this.tex.needsUpdate = true;
  }
}
/**
 * The screen of `television_02` from the middle of its side table (villa frame), measured off the packed furniture (the
 * densest layer of its vertices, `.scratch/home6`): 0.275 m out towards the couch along (-0.71, +0.71) (clear of the tube's
 * bulging glass), then placed on the glass from a straight-on screenshot (`rooms.mjs` `gameface`).
 */
const SCREEN = { w: 0.3, h: 0.24, y: 0.27, dx: -0.132, dz: 0.257, yaw: -Math.PI / 4 };   // (the knobs are on the right: the glass is left of the middle)

export class Guests {
  /** Who is coming this evening (rolled as the evening begins). */
  private coming: ContactId[] | null = null;
  private readonly here = new Map<ContactId, Actor>();
  private readonly talked = new Set<ContactId>();
  private greeted = false;
  private readonly force = new URLSearchParams(location.search).get('guests');

  private readonly arcade: ArcadeScreen;

  constructor(private readonly engine: Engine, private readonly ax: number, private readonly az: number, house: House, root: THREE.Group) {
    this.arcade = new ArcadeScreen(engine, house, root);
  }

  /** Who is here now. */
  get present(): ContactId[] { return [...this.here.keys()]; }

  private leave(): void {
    const contacts = this.engine.get<ContactsApi>('contacts');
    for (const [id, a] of this.here) { if (a.alive) a.release('vanish'); contacts?.reserve(id, false); }
    this.here.clear();
  }

  /** `near`: the house (and its furniture) is drawn. */
  update(hour: number, near: boolean, dt = 0): void {
    this.arcade.update(dt, this.here.has('xiaoyu') && !!this.here.get('xiaoyu')?.alive);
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
