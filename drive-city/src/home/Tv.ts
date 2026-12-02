import * as THREE from 'three';
import type { Engine } from '../core/Engine';
import { t } from '../core/I18n';
import type { EnvUniforms } from '../game/Contracts';
import type { CampaignApi } from '../campaign';
import { seasonAt } from '../render/Season';
import type { House } from './House';

/**
 * 客厅的电视（2026-12-01，docs/home-design.md 第 3 步）：屏幕是一张画布贴图（384×216），开着的时候每秒重画 8 次，三档节目轮着放：
 *   新闻   主播、右边一块城市夜景，标题跟主线进度走（黑豹帮的事一章一条），中间插几条城里的事；底下滚动字幕；
 *   天气   环路地图（二环到五环）上几个区的天气，按游戏里现在下不下雨雪、现实的季节给温度；
 *   赛车   俯视的赛道上几个点在跑，旁边是排名，写着你的计时赛奖牌数。
 * 晚上回家（17 点以后进屋）自己开着，白天关着；走到跟前按 F 开关。屏幕在哪儿是从 glb 里那块叫 `tv` 的板子量出来的。
 * `speech` 给声音用（audio/HomeSounds.ts）：换一条标题，电视里的人就「念」一遍。
 */
const W = 384, H = 216, FPS = 8;
const FONT = '"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif';
type Show = 'news' | 'weather' | 'race';
const SHOWS: [Show, number][] = [['news', 22], ['weather', 12], ['news', 22], ['race', 14]];
const NEWS = ['home.tv.n0', 'home.tv.n1', 'home.tv.n2', 'home.tv.n3', 'home.tv.n4', 'home.tv.n5'] as const;
const FILL = ['home.tv.f1', 'home.tv.f2', 'home.tv.f3', 'home.tv.f4'] as const;
const RACERS = ['home.tv.r1', 'home.tv.r2', 'home.tv.r3', 'home.tv.r4'] as const;
const WKEY = { sun: 'home.tv.w.sun', cloud: 'home.tv.w.cloud', rain: 'home.tv.w.rain', snow: 'home.tv.w.snow' } as const;

export class HomeTv {
  on = false;
  /** What the set is saying now, and a count that goes up with each new line. */
  speech = { text: '', seq: 0 };
  /** The middle of the screen, villa-local; null until the house is in. */
  at: THREE.Vector3 | null = null;
  private mesh: THREE.Mesh | null = null;
  private readonly cv = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private readonly mat: THREE.MeshBasicMaterial;
  private t = 0;
  private drawT = 0;
  private show = 0;
  private showT = 0;
  private headline = '';
  private nth = 0;
  private wasReady = false;
  private readonly skyline: number[] = [];
  private manual = false;
  private wasIn = false;

  constructor(private readonly engine: Engine, private readonly house: House, private readonly root: THREE.Group, private readonly env: EnvUniforms) {
    this.cv.width = W; this.cv.height = H;
    this.g = this.cv.getContext('2d')!;
    this.tex = new THREE.CanvasTexture(this.cv);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.userData.keepImage = true;   // drawn again and again: Assets.compact must not let the canvas go
    this.mat = new THREE.MeshBasicMaterial({ map: this.tex, toneMapped: true });
    for (let i = 0; i < 26; i++) this.skyline.push(0.25 + 0.75 * Math.abs(Math.sin(i * 12.9898) * 43758.5453 % 1));
  }

  toggle(): void { this.on = !this.on; this.manual = true; if (this.on) this.next(true); }
  /** He has sat down in front of it: on, if it was not. */
  watch(): void { if (!this.on) { this.on = true; this.manual = true; this.next(true); } }
  /** The next programme now (N on the sofa). */
  zap(): void { if (this.on) this.next(false); }

  /** `inHouse`: the player is on foot indoors. `hour`: the game's clock. */
  update(dt: number, hour: number, inHouse: boolean): void {
    // the house came in (or, on a phone, went): the screen goes on the board the file calls `tv`
    if (this.house.ready !== this.wasReady) {
      this.wasReady = this.house.ready;
      if (this.mesh) { this.root.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh = null; this.at = null; }
      const b = this.house.tv;
      if (this.house.ready && b) {
        const w = b.max.x - b.min.x, h = b.max.y - b.min.y;
        this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.04, h - 0.04), this.mat);
        // on the north wall, looking south into the room
        this.mesh.position.set((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, b.max.z + 0.004);
        this.mesh.name = 'home-tv';
        this.root.add(this.mesh);
        this.at = this.mesh.position.clone();
      }
    }
    // coming in of an evening it is on; by day it is off until he turns it on
    if (inHouse && !this.wasIn && !this.manual) { this.on = hour >= 17 || hour < 1; if (this.on) this.next(true); }
    if (!inHouse && this.wasIn) this.manual = false;
    this.wasIn = inHouse;
    this.house.tvOn = this.on;
    if (!this.mesh) return;
    this.mesh.visible = this.on && this.house.near;
    if (!this.mesh.visible) return;
    // a lit screen: by day about as bright as a white wall in the sun, at night well over the room
    this.mat.color.setScalar(this.house.isNight ? 2.4 * this.house.glow : 1.15);
    this.t += dt; this.showT += dt;
    if (this.showT > SHOWS[this.show][1]) this.next(false);
    this.drawT -= dt;
    if (this.drawT <= 0) {
      this.drawT = 1 / (this.engine.lite ? FPS / 2 : FPS);
      this.draw(hour);
      this.tex.needsUpdate = true;
    }
  }

  private next(first: boolean): void {
    this.show = first ? 0 : (this.show + 1) % SHOWS.length;
    this.showT = 0;
    const show = SHOWS[this.show][0];
    if (show === 'news') {
      // every other bulletin is the story's; between them, the town's
      const done = Math.min(NEWS.length - 1, this.engine.get<CampaignApi>('campaign')?.done.length ?? 0);
      this.headline = t(this.nth % 2 === 0 ? NEWS[done] : FILL[(this.nth >> 1) % FILL.length]);
      this.nth++;
      this.speech = { text: this.headline, seq: this.speech.seq + 1 };
    } else if (show === 'weather') this.speech = { text: `${t('home.tv.weather')}。${this.forecast().text}`, seq: this.speech.seq + 1 };
    else this.speech = { text: t('home.tv.raceSay'), seq: this.speech.seq + 1 };
  }

  private forecast(): { kind: 'sun' | 'rain' | 'snow' | 'cloud'; lo: number; hi: number; text: string } {
    const day = seasonAt().day;
    // Beijing's year: about -4°C in mid January, 27°C in late July
    const mean = 11.5 - 15.5 * Math.cos((day - 20) / 365 * Math.PI * 2);
    const wet = this.env.uWet.value > 0.3, cold = mean < 2;
    const kind = wet ? (cold ? 'snow' : 'rain') : (Math.sin(day * 1.7) > 0.5 ? 'cloud' : 'sun');
    const lo = Math.round(mean - 5), hi = Math.round(mean + 5);
    return { kind, lo, hi, text: `${t(WKEY[kind])}，${lo}～${hi}℃` };
  }

  private bar(title: string, hour: number): void {
    const g = this.g;
    g.fillStyle = 'rgba(8,14,34,0.82)'; g.fillRect(0, 0, W, 22);
    g.fillStyle = '#e23b2e'; g.fillRect(6, 4, 46, 14);
    g.fillStyle = '#fff'; g.font = `700 11px ${FONT}`; g.textBaseline = 'middle'; g.textAlign = 'center';
    g.fillText(t('home.tv.channel'), 29, 11.5);
    g.textAlign = 'left'; g.font = `600 11px ${FONT}`; g.fillStyle = '#cfd8f0';
    g.fillText(title, 60, 11.5);
    const hh = Math.floor(hour) % 24, mm = Math.floor((hour % 1) * 60);
    g.textAlign = 'right'; g.fillStyle = '#fff'; g.font = `600 12px ${FONT}`;
    g.fillText(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, W - 8, 11.5);
    g.textAlign = 'left';
  }

  private draw(hour: number): void {
    const g = this.g, T = this.t, show = SHOWS[this.show][0];
    if (show === 'news') {
      const bg = g.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#0d1f4a'); bg.addColorStop(1, '#1b3f86');
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      // the studio's light bands, drifting
      g.globalAlpha = 0.12; g.fillStyle = '#9fc4ff';
      for (let i = 0; i < 5; i++) { const x = ((i * 97 + T * 14) % (W + 120)) - 60; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 46, 0); g.lineTo(x - 30, H); g.lineTo(x - 76, H); g.fill(); }
      g.globalAlpha = 1;
      // the picture beside the reader: the town at night, lights moving along the road
      const px = 196, py = 34, pw = 172, ph = 104;
      g.fillStyle = '#060b1c'; g.fillRect(px, py, pw, ph);
      g.save(); g.beginPath(); g.rect(px, py, pw, ph); g.clip();
      const sky = g.createLinearGradient(0, py, 0, py + ph); sky.addColorStop(0, '#182a5c'); sky.addColorStop(1, '#e0703a');
      g.fillStyle = sky; g.fillRect(px, py, pw, ph * 0.62);
      for (let i = 0; i < this.skyline.length; i++) {
        const bw = pw / this.skyline.length, bh = this.skyline[i] * ph * 0.5;
        g.fillStyle = '#0b1226'; g.fillRect(px + i * bw, py + ph * 0.62 - bh, bw + 0.5, bh);
        g.fillStyle = 'rgba(255,214,130,0.75)';
        for (let k = 0; k < 3; k++) if ((i * 7 + k * 3 + Math.floor(T / 3)) % 4) g.fillRect(px + i * bw + 1.5, py + ph * 0.62 - bh + 3 + k * 5, 1.6, 1.6);
      }
      g.fillStyle = '#10131c'; g.fillRect(px, py + ph * 0.62, pw, ph * 0.38);
      for (let lane = 0; lane < 2; lane++) for (let i = 0; i < 7; i++) {
        const dir = lane ? 1 : -1, x = px + ((i * 31 + dir * T * (26 + i * 3)) % (pw + 20) + pw + 20) % (pw + 20) - 10, y = py + ph * (0.74 + lane * 0.14);
        g.fillStyle = lane ? '#ff4a3a' : '#fff3c4'; g.fillRect(x, y, 4, 1.8);
      }
      g.restore();
      g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = 1; g.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
      // the reader: a head and shoulders behind the desk, nodding as he talks
      const nod = Math.sin(T * 5.2) * 1.1 + Math.sin(T * 2.1) * 0.8, ax = 96;
      g.fillStyle = '#23324f'; g.beginPath(); g.moveTo(ax - 52, 150); g.quadraticCurveTo(ax - 44, 104, ax - 14, 98); g.lineTo(ax + 14, 98); g.quadraticCurveTo(ax + 44, 104, ax + 52, 150); g.fill();
      g.fillStyle = '#e9eef8'; g.beginPath(); g.moveTo(ax - 9, 98); g.lineTo(ax, 118); g.lineTo(ax + 9, 98); g.fill();
      g.fillStyle = '#b3262b'; g.fillRect(ax - 2, 104, 4, 18);
      g.fillStyle = '#d9a983'; g.beginPath(); g.ellipse(ax, 76 + nod, 17, 21, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#1b1612'; g.beginPath(); g.ellipse(ax, 64 + nod, 18, 13, 0, Math.PI, Math.PI * 2); g.fill();
      g.fillStyle = '#5a2b22'; g.fillRect(ax - 4, 86 + nod, 8, 1.5 + Math.abs(Math.sin(T * 11)) * 2.2);   // the mouth
      g.fillStyle = '#12213f'; g.fillRect(20, 146, 160, 18);
      g.fillStyle = '#31558f'; g.fillRect(20, 146, 160, 2);
      // the headline
      g.fillStyle = '#e23b2e'; g.fillRect(0, 164, 54, 30);
      g.fillStyle = '#f4f6fb'; g.fillRect(54, 164, W - 54, 30);
      g.fillStyle = '#fff'; g.font = `700 14px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(t('home.tv.news'), 27, 179.5);
      g.textAlign = 'left'; g.fillStyle = '#10182c';
      let size = 15;
      g.font = `700 ${size}px ${FONT}`;
      while (size > 9 && g.measureText(this.headline).width > W - 66) { size--; g.font = `700 ${size}px ${FONT}`; }
      g.fillText(this.headline, 60, 179.5);
      // the crawl
      g.fillStyle = '#0a1024'; g.fillRect(0, 194, W, 22);
      g.fillStyle = '#ffd24a'; g.font = `500 11px ${FONT}`;
      const crawl = `${t('home.tv.f1')}　·　${t('home.tv.f2')}　·　${t('home.tv.f3')}　·　${t('home.tv.f4')}　·　`;
      const cw = g.measureText(crawl).width || 1, off = (T * 34) % cw;
      g.fillText(crawl, -off, 205.5); g.fillText(crawl, cw - off, 205.5);
      this.bar(t('home.tv.live'), hour);
      if (Math.floor(T * 1.5) % 2) { g.fillStyle = '#ff3b30'; g.beginPath(); g.arc(W - 52, 11, 3, 0, Math.PI * 2); g.fill(); }
    } else if (show === 'weather') {
      const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#1d5fa8'); bg.addColorStop(1, '#58a7d8');
      g.fillStyle = bg; g.fillRect(0, 0, W, H);
      // the ring roads, two to five
      g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 1.4;
      const mx = 132, my = 122;
      for (let r = 0; r < 4; r++) { const s = 24 + r * 22, k = 8 + r * 3; g.beginPath(); g.roundRect(mx - s, my - s * 0.86, s * 2, s * 1.72, k); g.stroke(); }
      g.fillStyle = 'rgba(255,255,255,0.9)'; g.fillRect(mx - 3, my - 3, 6, 6);
      const f = this.forecast();
      const spots: [number, number][] = [[mx - 58, my - 44], [mx + 50, my - 52], [mx + 62, my + 30], [mx - 44, my + 48], [mx + 2, my - 2]];
      spots.forEach(([x, y], i) => this.icon(x, y, i === 1 && f.kind === 'sun' ? 'cloud' : f.kind, T + i));
      // the panel on the right
      g.fillStyle = 'rgba(8,20,48,0.72)'; g.fillRect(244, 40, 128, 130);
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `600 13px ${FONT}`; g.fillText(t('home.tv.tomorrow'), 308, 58);
      this.icon(308, 92, f.kind, T, 1.7);
      g.font = `700 16px ${FONT}`; g.fillText(t(WKEY[f.kind]), 308, 128);
      g.font = `600 14px ${FONT}`; g.fillStyle = '#ffe28a'; g.fillText(`${f.lo}～${f.hi}℃`, 308, 152);
      g.textAlign = 'left';
      this.bar(t('home.tv.weather'), hour);
    } else {
      g.fillStyle = '#16301c'; g.fillRect(0, 0, W, H);
      // the circuit from above: a ring with a kink, the cars as dots
      const pts: [number, number][] = [];
      for (let i = 0; i < 80; i++) { const a = i / 80 * Math.PI * 2, r = 1 + 0.22 * Math.sin(a * 3 + 0.6) + 0.1 * Math.sin(a * 5); pts.push([128 + Math.cos(a) * 92 * r, 122 + Math.sin(a) * 58 * r]); }
      g.lineJoin = 'round'; g.strokeStyle = '#3c3f46'; g.lineWidth = 15; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.stroke();
      g.strokeStyle = '#e8e8e8'; g.lineWidth = 0.8; g.setLineDash([5, 5]); g.stroke(); g.setLineDash([]);
      const cols = ['#ffd23a', '#e23b2e', '#3aa0ff', '#f4f4f4'];
      const order: [number, number][] = [];
      cols.forEach((c, i) => {
        const u = ((T * (0.062 - i * 0.004) + i * 0.035) % 1 + 1) % 1, k = u * 80, i0 = Math.floor(k) % 80, i1 = (i0 + 1) % 80, fr = k - Math.floor(k);
        const x = pts[i0][0] + (pts[i1][0] - pts[i0][0]) * fr, y = pts[i0][1] + (pts[i1][1] - pts[i0][1]) * fr;
        g.fillStyle = c; g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.fill();
        order.push([i, T * (0.062 - i * 0.004) + i * 0.035]);
      });
      order.sort((a, b) => b[1] - a[1]);
      g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(250, 34, 124, 100);
      g.font = `600 11px ${FONT}`; g.textBaseline = 'middle';
      order.forEach(([i], n) => {
        g.fillStyle = cols[i]; g.fillRect(256, 44 + n * 22, 4, 14);
        g.fillStyle = '#fff'; g.fillText(`${n + 1}  ${t(RACERS[i])}`, 266, 51.5 + n * 22);
      });
      const medals = this.engine.get<{ name: string; medals: number }>('trials')?.medals ?? 0;
      g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect(250, 140, 124, 30);
      g.fillStyle = '#ffd23a'; g.font = `600 11px ${FONT}`; g.fillText(t('home.tv.medals', { n: medals }), 256, 155.5);
      g.fillStyle = '#0a1024'; g.fillRect(0, 190, W, 26);
      g.fillStyle = '#fff'; g.font = `700 13px ${FONT}`; g.fillText(t('home.tv.raceTitle'), 10, 203.5);
      this.bar(t('home.tv.race'), hour);
    }
    // scan lines, a touch: it is a television in a room, not a window
    g.fillStyle = 'rgba(0,0,0,0.06)';
    for (let y = (Math.floor(T * FPS) % 2); y < H; y += 3) g.fillRect(0, y, W, 1);
  }

  private icon(x: number, y: number, kind: string, T: number, s = 1): void {
    const g = this.g;
    g.save(); g.translate(x, y); g.scale(s, s);
    if (kind === 'sun') {
      g.fillStyle = '#ffd94a'; g.beginPath(); g.arc(0, 0, 6.5, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#ffd94a'; g.lineWidth = 1.6;
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + T * 0.4; g.beginPath(); g.moveTo(Math.cos(a) * 9, Math.sin(a) * 9); g.lineTo(Math.cos(a) * 12.5, Math.sin(a) * 12.5); g.stroke(); }
    } else {
      g.fillStyle = kind === 'cloud' ? '#f2f5fa' : '#cfd6e2';
      g.beginPath(); g.arc(-5, 0, 5.5, 0, Math.PI * 2); g.arc(1, -3.5, 6.5, 0, Math.PI * 2); g.arc(7, 0.5, 5, 0, Math.PI * 2); g.fill(); g.fillRect(-6, 0, 14, 5.5);
      if (kind === 'rain' || kind === 'snow') {
        g.fillStyle = kind === 'rain' ? '#9fd4ff' : '#fff';
        for (let i = 0; i < 3; i++) { const d = ((T * 9 + i * 3) % 9); if (kind === 'rain') g.fillRect(-6 + i * 6 - d * 0.3, 7 + d, 1.4, 3.5); else { g.beginPath(); g.arc(-6 + i * 6 + Math.sin(T * 2 + i) * 1.2, 8 + d, 1.5, 0, Math.PI * 2); g.fill(); } }
      }
    }
    g.restore();
  }
}
