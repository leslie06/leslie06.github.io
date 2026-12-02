import type { HomeAmbience, HomeCue } from '../game/Contracts';
import { babble } from './Babble';
import { retry } from '../core/Retry';

/**
 * 家里的声音（2026-12-01，docs/home-design.md 第 3 步）：都是 Web Audio 合成的，按听的人离声源多远、在左在右混进来。
 *   冰箱     压缩机嗡嗡响一阵、歇一阵；
 *   钟       厨房和玄关的挂钟，一秒一下；
 *   电视     换一条新闻，里面的人「念」一遍（audio/Babble.ts 的合成人声，过一个小喇叭的滤波）；
 *   猫       叫一声、被摸的时候打呼噜；
 *   淋浴     冲一下水；
 *   屋里     一点很轻的底噪——进了门外面的声音闷下去（Soundscape 的 `indoor`），屋里不能是死的。
 * 人在屋外时这些都隔着墙：小一大半。home/ 不在跟前（`ambience` 是 null）时全停。
 *
 * 2026-12-02（「做这两样吧」：保险箱和补声音）又加了：
 *   火塘     夜里露台的火：低低的呼呼声，加上一阵阵噼啪；
 *   烤炉     烤串的滋滋声（大刘在烤或者自己在烤），偶尔油滴下去「啪」一下；
 *   浴缸     放水的哗哗声，泡着时轻轻的水晃；进出时溅一下；
 *   泳池     下水、上来各溅一下，泡着时水晃；
 *   投篮     空心入网的「唰」、砸框的「哐」、砸板的「咚」、球落地一下下弹；
 *   保险箱   转密码盘的咔哒、开锁关锁的闷响、存取钱时点钞的沙沙。
 * 火塘、烤炉、泳池、投篮在屋外（`out` 那一路）：人在屋外听得清，进了屋隔着墙小一大半——和屋里的声音反过来。
 * 保险箱的声音在面板开着（游戏暂停）时也要响：暂停时一次性音效走 `fx`，不跟着 `out` 一起关。
 *
 * 猫叫和呼噜换成真猫的录音（2026-12-02，「猫叫声音不真实」）。第一版用 OpenGameArt 上 Kerzoven 的录音，用户说「还不像，猫叫
 * 应该是细长的」：那几声短（0.5–0.9 秒）、低（550–750 Hz）、混着呼噜。换成 Freesound 上 CC0 的三声，是用户从 8 声候选里挑的
 * （先「选1 7 8」，又「换成1 2」）：同一只小猫拖长的两声（meow_kitten 1.1 秒、meow_kitten2 0.9 秒，都约 850 Hz）。
 * 呼噜还是 Kerzoven 的那段循环（purr.mp3）。人到家附近、第一次要出声时才下载；叫的时候两声轮着来（不连着重复同一声），音高随机偏一点
 * （±4%，偏多了就不是那只猫了）；到之前还是原来的合成声。来源和裁法见 art/sounds/cat/README.md。
 */
const CAT_FILES = ['meow_kitten', 'meow_kitten2'] as const;
export class HomeSounds {
  private readonly out: GainNode;
  /** The yard and the terrace's sounds: full out of doors, through the walls from inside. */
  private readonly yard: GainNode;
  /** One-off sounds while the game is paused (the safe's panel is open): straight out, not with the rest. */
  private readonly fx: GainNode;
  private fire: { gain: GainNode; pan: StereoPannerNode } | null = null;
  private sizzle: { gain: GainNode; pan: StereoPannerNode } | null = null;
  private tap: { gain: GainNode; pan: StereoPannerNode } | null = null;
  private lap: { gain: GainNode; pan: StereoPannerNode } | null = null;
  private crackleT = 0;
  private wasIn = { bath: false, pool: false };
  private lapBus: GainNode | null = null;
  /** The cat's recordings, once here (null until then, or if they never come: the synthetic ones stand in). */
  private meows: AudioBuffer[] | null = null;
  private lastMeow = -1;
  private purrRec: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private catAsked = false;
  private fridge: { gain: GainNode; pan: StereoPannerNode } | null = null;
  private purr: { gain: GainNode; pan: StereoPannerNode } | null = null;
  private tone: GainNode | null = null;
  private tv: { gain: GainNode; pan: StereoPannerNode; bus: AudioNode } | null = null;
  private tick = 0;
  private tock = false;
  private fridgeT = 12;
  private fridgeOn = true;
  private seq = { tv: -1, meow: -1, shower: -1 };
  private tvQuiet = 0;

  constructor(private readonly ctx: AudioContext, master: AudioNode, private readonly noise: AudioBuffer) {
    this.out = ctx.createGain(); this.out.gain.value = 0;
    this.out.connect(master);
    this.yard = ctx.createGain(); this.yard.gain.value = 0;
    this.yard.connect(master);
    this.fx = ctx.createGain(); this.fx.gain.value = 0.8;
    this.fx.connect(master);
  }

  private loop(lowpass: number, q = 0.7): { src: AudioBufferSourceNode; filter: BiquadFilterNode } {
    const c = this.ctx, src = c.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    const filter = c.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = lowpass; filter.Q.value = q;
    src.connect(filter); src.start();
    return { src, filter };
  }

  /** The cat's recordings: fetched once, the first time the house is heard. */
  private loadCat(): void {
    if (this.catAsked) return;
    this.catAsked = true;
    const c = this.ctx, base = new URL(`${import.meta.env.BASE_URL}sounds/cat/`, document.baseURI).href;
    const get = (name: string): Promise<AudioBuffer> => retry(`cat ${name}`, async () => {
      const r = await fetch(`${base}${name}.mp3`);
      if (!r.ok) throw new Error(`${name} ${r.status}`);
      return c.decodeAudioData(await r.arrayBuffer());
    });
    void Promise.all(CAT_FILES.map(get)).then((b) => { this.meows = b; }, (e) => console.warn('[audio] cat meows', e));
    void get('purr').then((buf) => {
      // the recorded purr takes over from the synthetic one: a loop, its level set by `update`
      const src = c.createBufferSource(); src.buffer = buf; src.loop = true;
      // (clear of the mp3's padding at either end: a click at the seam)
      src.loopStart = 0.03; src.loopEnd = Math.max(0.1, buf.duration - 0.03);
      const gain = c.createGain(); gain.gain.value = 0;
      src.connect(gain).connect(this.purr!.pan);
      src.start(c.currentTime + 0.05, 0.03);
      this.purrRec = { src, gain };
    }, (e) => console.warn('[audio] cat purr', e));
  }

  private build(): void {
    const c = this.ctx;
    this.loadCat();
    // the fridge: mains hum and its octave, a little air
    {
      const gain = c.createGain(); gain.gain.value = 0;
      const pan = c.createStereoPanner();
      for (const [f, g] of [[50, 0.5], [100, 0.32], [150, 0.1]] as const) { const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f; const og = c.createGain(); og.gain.value = g; o.connect(og).connect(gain); o.start(); }
      const n = this.loop(220); const ng = c.createGain(); ng.gain.value = 0.5; n.filter.connect(ng).connect(gain);
      gain.connect(pan).connect(this.out);
      this.fridge = { gain, pan };
    }
    // a purr: low noise chopped at twenty-odd a second
    {
      const gain = c.createGain(); gain.gain.value = 0;
      const pan = c.createStereoPanner();
      const n = this.loop(260, 1.5), chop = c.createGain(); chop.gain.value = 0.5;
      const lfo = c.createOscillator(); lfo.type = 'sawtooth'; lfo.frequency.value = 24; const depth = c.createGain(); depth.gain.value = 0.5;
      lfo.connect(depth).connect(chop.gain); lfo.start();
      // breathing in and out
      const breath = c.createOscillator(); breath.type = 'sine'; breath.frequency.value = 0.55; const bd = c.createGain(); bd.gain.value = 0.25;
      const breathed = c.createGain(); breathed.gain.value = 0.75; breath.connect(bd).connect(breathed.gain); breath.start();
      n.filter.connect(chop).connect(breathed).connect(gain).connect(pan).connect(this.out);
      this.purr = { gain, pan };
    }
    // the room itself
    {
      const n = this.loop(420); this.tone = c.createGain(); this.tone.gain.value = 0;
      n.filter.connect(this.tone).connect(this.out);
    }
    // the fire: a low roar of air (the crackles are one-offs, `update`)
    {
      const gain = c.createGain(); gain.gain.value = 0;
      const pan = c.createStereoPanner();
      const n = this.loop(320, 0.6);
      const flick = c.createOscillator(); flick.type = 'sine'; flick.frequency.value = 0.7; const fd = c.createGain(); fd.gain.value = 0.3;
      const breathe = c.createGain(); breathe.gain.value = 0.7; flick.connect(fd).connect(breathe.gain); flick.start();
      n.filter.connect(breathe).connect(gain).connect(pan).connect(this.yard);
      this.fire = { gain, pan };
    }
    // skewers on the grill: a bright hiss that flutters
    {
      const gain = c.createGain(); gain.gain.value = 0;
      const pan = c.createStereoPanner();
      const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true; src.playbackRate.value = 0.93;
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2600;
      const pk = c.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 6500; pk.gain.value = 6; pk.Q.value = 0.8;
      const flut = c.createGain(); flut.gain.value = 0.65;
      for (const [f, d] of [[7.3, 0.2], [11.9, 0.14], [3.1, 0.12]] as const) { const o = c.createOscillator(); o.frequency.value = f; const og = c.createGain(); og.gain.value = d; o.connect(og).connect(flut.gain); o.start(); }
      src.connect(hp).connect(pk).connect(flut).connect(gain).connect(pan).connect(this.yard);
      src.start();
      this.sizzle = { gain, pan };
    }
    // the bath's tap: water falling into water, a gurgle in it
    {
      const gain = c.createGain(); gain.gain.value = 0;
      const pan = c.createStereoPanner();
      const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 0.9;
      const gurgle = c.createOscillator(); gurgle.frequency.value = 5.3; const gd = c.createGain(); gd.gain.value = 260; gurgle.connect(gd).connect(bp.frequency); gurgle.start();
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 380;
      src.connect(bp).connect(hp).connect(gain).connect(pan).connect(this.out);
      src.start();
      this.tap = { gain, pan };
    }
    // water moving round someone lying in it (the bath, the pool): slow, soft sloshes
    {
      const gain = c.createGain(); gain.gain.value = 0;
      const pan = c.createStereoPanner();
      const n = this.loop(650, 0.9);
      const slosh = c.createGain(); slosh.gain.value = 0.45;
      for (const [f, d] of [[0.31, 0.3], [0.53, 0.22]] as const) { const o = c.createOscillator(); o.frequency.value = f; const og = c.createGain(); og.gain.value = d; o.connect(og).connect(slosh.gain); o.start(); }
      n.filter.connect(slosh).connect(gain).connect(pan);
      // (indoors in the bath, out of doors in the pool: `update` picks the bus)
      this.lap = { gain, pan };
    }
    // the television's little speaker
    {
      const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 320;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3400;
      const gain = c.createGain(); gain.gain.value = 0;
      const pan = c.createStereoPanner();
      hp.connect(lp).connect(gain).connect(pan).connect(this.out);
      this.tv = { gain, pan, bus: hp };
    }
  }

  /** `cam`: the listener; `rx, rz`: the camera's right on the ground, normalised. */
  update(dt: number, a: HomeAmbience | null | undefined, cam: { x: number; y: number; z: number }, rx: number, rz: number, paused: boolean, muted = paused): void {
    const c = this.ctx, now = c.currentTime;
    const hear = (p: { x: number; y: number; z: number }, r: number): [number, number] => {
      const dx = p.x - cam.x, dy = p.y - cam.y, dz = p.z - cam.z, d = Math.hypot(dx, dy * 1.6, dz);   // a floor between counts for more
      return [1 / (1 + (d / r) * (d / r)), Math.max(-0.8, Math.min(0.8, (dx * rx + dz * rz) / Math.max(1, d)))];
    };
    if (!a || paused) {
      this.out.gain.setTargetAtTime(0, now, 0.2); this.yard.gain.setTargetAtTime(0, now, 0.2);
      // the safe's panel pauses the game: its clicks and the notes still sound
      if (a?.cues?.length) { if (!muted) for (const q of a.cues) this.cue(q, hear(q, 1.5), this.fx); a.cues.length = 0; }
      return;
    }
    if (!this.fridge) this.build();
    // through the wall from outside: most of it stays in; and the yard's sounds the other way round
    this.out.gain.setTargetAtTime(a.indoor ? 1 : 0.22, now, 0.25);
    this.yard.gain.setTargetAtTime(a.indoor ? 0.25 : 1, now, 0.25);
    // the one-offs
    if (a.cues?.length) { for (const q of a.cues) this.cue(q, hear(q, q.kind === 'rim' || q.kind === 'splash' ? 4 : 2.2), q.out ? this.yard : this.out); a.cues.length = 0; }
    // the fire: its roar, and a crackle now and then (more of them the higher it burns)
    if (a.fire && this.fire) {
      const [g, p] = hear(a.fire, 2.4), lit = a.fire.lit;
      this.fire.gain.gain.setTargetAtTime(0.16 * lit * g, now, 0.4); this.fire.pan.pan.setTargetAtTime(p, now, 0.1);
      this.crackleT -= dt;
      if (this.crackleT <= 0) {
        this.crackleT = 0.05 + Math.random() * 0.35;
        if (lit > 0.1 && g > 0.02) {
          const big = Math.random() < 0.12;
          this.click((big ? 0.4 : 0.12 + Math.random() * 0.16) * lit * g, p, big ? 900 + Math.random() * 500 : 1800 + Math.random() * 3200, big ? 0.03 : 0.006 + Math.random() * 0.01, this.yard);
        }
      }
    } else this.fire?.gain.gain.setTargetAtTime(0, now, 0.4);
    // the grill: the hiss, and fat spitting on the coals
    if (a.grill && this.sizzle) {
      const [g, p] = hear(a.grill, 1.6), on = a.grill.on ? 1 : 0;
      this.sizzle.gain.gain.setTargetAtTime(0.11 * on * g, now, 0.3); this.sizzle.pan.pan.setTargetAtTime(p, now, 0.1);
      if (on && g > 0.03 && Math.random() < dt * 2.2) this.click(0.14 * g, p, 2200 + Math.random() * 2000, 0.012, this.yard);
    } else this.sizzle?.gain.gain.setTargetAtTime(0, now, 0.3);
    // the bath: the tap while it fills, then the water round him; a splash getting in and out
    if (a.bath && this.tap && this.lap) {
      const [g, p] = hear(a.bath, 1.5);
      this.tap.gain.gain.setTargetAtTime(a.bath.tap > 0 ? 0.08 * g : 0, now, a.bath.tap > 0 ? 0.15 : 0.5); this.tap.pan.pan.setTargetAtTime(p, now, 0.1);
      if (a.bath.in !== this.wasIn.bath) { this.wasIn.bath = a.bath.in; this.cue({ kind: 'splash', ...a.bath, v: 0.35 }, [g, p], this.out); }
    }
    if (a.pool && a.pool.in !== this.wasIn.pool) { this.wasIn.pool = a.pool.in; const [g, p] = hear(a.pool, 2.5); this.cue({ kind: 'splash', ...a.pool, v: 0.8 }, [g, p], this.yard); }
    if (this.lap) {
      const src = a.bath?.in ? a.bath : a.pool?.in ? a.pool : null;
      if (src) {
        const [g, p] = hear(src, 1.5), bus = src === a.bath ? this.out : this.yard;
        if (this.lapBus !== bus) { if (this.lapBus) this.lap.pan.disconnect(); this.lap.pan.connect(bus); this.lapBus = bus; }
        this.lap.gain.gain.setTargetAtTime(0.05 * g, now, 0.6); this.lap.pan.pan.setTargetAtTime(p, now, 0.1);
      } else this.lap.gain.gain.setTargetAtTime(0, now, 0.6);
    }
    // fridge: forty seconds on, half a minute off
    this.fridgeT -= dt;
    if (this.fridgeT <= 0) { this.fridgeOn = !this.fridgeOn; this.fridgeT = this.fridgeOn ? 35 + Math.random() * 15 : 22 + Math.random() * 14; }
    if (a.fridge && this.fridge) { const [g, p] = hear(a.fridge, 1.6); this.fridge.gain.gain.setTargetAtTime(this.fridgeOn ? 0.05 * g : 0, now, 0.8); this.fridge.pan.pan.setTargetAtTime(p, now, 0.1); }
    this.tone?.gain.setTargetAtTime(a.indoor ? 0.012 : 0, now, 0.4);
    // the clocks
    this.tick -= dt;
    if (this.tick <= 0) {
      this.tick += 1; if (this.tick < 0) this.tick = 1;
      this.tock = !this.tock;
      let best = 0, bp = 0;
      for (const k of a.clocks) { const [g, p] = hear(k, 1.3); if (g > best) { best = g; bp = p; } }
      if (best > 0.02) this.click(best * 0.05, bp, this.tock ? 2100 : 2700, 0.018);
    }
    // the television
    if (a.tv && this.tv) {
      const [g, p] = hear(a.tv, 2.6);
      this.tv.gain.gain.setTargetAtTime(a.tv.on ? g : 0, now, 0.15);
      this.tv.pan.pan.setTargetAtTime(p, now, 0.1);
      this.tvQuiet -= dt;
      if (a.tv.on && a.tv.seq !== this.seq.tv && this.tvQuiet <= 0) {
        this.seq.tv = a.tv.seq;
        const end = babble(c, this.tv.bus, this.noise, a.tv.text, { pitch: 128, rate: 1.12, bright: 0.6 }, 0.11, now + 0.3);
        this.tvQuiet = end - now + 0.4;
      }
      if (!a.tv.on) this.seq.tv = -1;
    }
    // the cat
    if (a.cat && this.purr) {
      const [g, p] = hear(a.cat, 1.2);
      // the recording once it is here (its own gain: the synthetic one's goes to nothing)
      if (this.purrRec) { this.purrRec.gain.gain.setTargetAtTime(a.cat.purr * 0.45 * g, now, 0.25); this.purr.gain.gain.setTargetAtTime(0, now, 0.25); }
      else this.purr.gain.gain.setTargetAtTime(a.cat.purr * 0.5 * g, now, 0.25);
      this.purr.pan.pan.setTargetAtTime(p, now, 0.1);
      if (this.seq.meow < 0) this.seq.meow = a.cat.meows;
      if (a.cat.meows !== this.seq.meow) { this.seq.meow = a.cat.meows; if (this.meows) this.meowRec(g * 0.14, p); else this.meow(g * 0.16, p); }
    }
    if (this.seq.shower < 0) this.seq.shower = a.shower;
    if (a.shower !== this.seq.shower) { this.seq.shower = a.shower; this.water(); }
  }

  /** A one-off at its place: `hp` how loud and where from (`hear`), `bus` which way it goes out. */
  private cue(q: HomeCue, [g, p]: [number, number], bus: AudioNode): void {
    const v = q.v ?? 1, c = this.ctx, t = c.currentTime + 0.01;
    if (g < 0.01) return;
    switch (q.kind) {
      case 'swish': {
        // the ball through the net: a soft hiss that falls
        const src = c.createBufferSource(); src.buffer = this.noise;
        const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.2; bp.frequency.setValueAtTime(5200, t); bp.frequency.exponentialRampToValueAtTime(1800, t + 0.25);
        const e = c.createGain(); e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(0.16 * g, t + 0.03); e.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
        const pn = c.createStereoPanner(); pn.pan.value = p;
        src.connect(bp).connect(e).connect(pn).connect(bus); src.start(t, Math.random(), 0.4);
        break;
      }
      case 'rim': {
        // the iron ring: a few out-of-tune partials ringing down, and the knock of the hit
        const pn = c.createStereoPanner(); pn.pan.value = p; pn.connect(bus);
        const f0 = 430 + Math.random() * 40;
        for (const [k, a, d] of [[1, 0.5, 0.9], [2.76, 0.3, 0.6], [5.4, 0.18, 0.35], [8.93, 0.1, 0.2]] as const) {
          const o = c.createOscillator(); o.frequency.value = f0 * k;
          const e = c.createGain(); e.gain.setValueAtTime(a * 0.1 * v * g, t); e.gain.exponentialRampToValueAtTime(0.0001, t + d);
          o.connect(e).connect(pn); o.start(t); o.stop(t + d + 0.05);
        }
        this.click(0.08 * v * g, p, 2400, 0.01, bus);
        break;
      }
      case 'board': this.thud(0.13 * v * g, p, 105, 0.14, bus); this.click(0.07 * v * g, p, 900, 0.03, bus); break;
      // a basketball on concrete: the hollow ping of the ball and the slap of it
      case 'bounce': this.thud(0.14 * v * g, p, 170, 0.12, bus); this.ring(0.035 * v * g, p, 760, 0.07, bus); this.click(0.06 * v * g, p, 2000, 0.006, bus); break;
      case 'splash': {
        const src = c.createBufferSource(); src.buffer = this.noise;
        const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1700; bp.Q.value = 0.5;
        const len = 0.35 + 0.5 * v;
        const e = c.createGain(); e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(0.2 * v * g, t + 0.012); e.gain.exponentialRampToValueAtTime(0.0001, t + len);
        const pn = c.createStereoPanner(); pn.pan.value = p;
        src.connect(bp).connect(e).connect(pn).connect(bus); src.start(t, Math.random(), len + 0.1);
        this.thud(0.2 * v * g, p, 85, 0.18, bus);
        break;
      }
      // the safe's dial: clicks as it turns
      case 'dial': for (let i = 0; i < 6; i++) this.click(0.32 * g, p, 3000 + (i % 2) * 500, 0.006, bus, t + i * 0.085 + Math.random() * 0.02); break;
      // the bolt: a heavy clunk
      case 'bolt': this.thud(0.13 * g, p, 140, 0.09, bus); this.click(0.12 * g, p, 1300, 0.02, bus); break;
      // notes counted out: a riffle of paper
      case 'bills': for (let i = 0; i < 8; i++) this.click((0.3 - i * 0.025) * g, p, 3600 + Math.random() * 1500, 0.012, bus, t + i * 0.04); break;
    }
  }

  /** A low knock: a sine that drops in pitch as it dies. */
  private thud(gain: number, pan: number, freq: number, len: number, bus: AudioNode): void {
    const c = this.ctx, t = c.currentTime + 0.01;
    const o = c.createOscillator(); o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * 0.55, t + len);
    const e = c.createGain(); e.gain.setValueAtTime(gain, t); e.gain.exponentialRampToValueAtTime(0.0001, t + len);
    const pn = c.createStereoPanner(); pn.pan.value = pan;
    o.connect(e).connect(pn).connect(bus); o.start(t); o.stop(t + len + 0.03);
  }

  /** A short pure ring (the hollow of a ball). */
  private ring(gain: number, pan: number, freq: number, len: number, bus: AudioNode): void {
    const c = this.ctx, t = c.currentTime + 0.01;
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = freq;
    const e = c.createGain(); e.gain.setValueAtTime(gain, t); e.gain.exponentialRampToValueAtTime(0.0001, t + len);
    const pn = c.createStereoPanner(); pn.pan.value = pan;
    o.connect(e).connect(pn).connect(bus); o.start(t); o.stop(t + len + 0.03);
  }

  private click(gain: number, pan: number, freq: number, len: number, bus: AudioNode = this.out, at = 0): void {
    const c = this.ctx, t = Math.max(at, c.currentTime + 0.01);
    const src = c.createBufferSource(); src.buffer = this.noise;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 6;
    const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len * 3);
    const p = c.createStereoPanner(); p.pan.value = pan;
    src.connect(bp).connect(g).connect(p).connect(bus);
    src.start(t, Math.random() * 0.5, len * 4);
  }

  /** A recorded meow: not the one before, a little higher or lower each time. */
  private meowRec(gain: number, pan: number): void {
    const m = this.meows!, c = this.ctx, t = c.currentTime + 0.02;
    let i = Math.floor(Math.random() * m.length);
    if (i === this.lastMeow) i = (i + 1 + Math.floor(Math.random() * (m.length - 1))) % m.length;
    this.lastMeow = i;
    const src = c.createBufferSource(); src.buffer = m[i]; src.playbackRate.value = 0.96 + Math.random() * 0.08;
    const g = c.createGain(); g.gain.value = gain;
    const p = c.createStereoPanner(); p.pan.value = pan;
    src.connect(g).connect(p).connect(this.out);
    src.start(t);
  }

  /** A meow: a reedy tone that rises and falls through a mouth opening and closing (until the recordings are here). */
  private meow(gain: number, pan: number): void {
    const c = this.ctx, t = c.currentTime + 0.02, len = 0.5 + Math.random() * 0.15, f0 = 560 + Math.random() * 90;
    const o = c.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(f0 * 0.82, t); o.frequency.linearRampToValueAtTime(f0 * 1.28, t + len * 0.32); o.frequency.linearRampToValueAtTime(f0 * 0.74, t + len);
    const f1 = c.createBiquadFilter(); f1.type = 'bandpass'; f1.Q.value = 3;
    f1.frequency.setValueAtTime(700, t); f1.frequency.linearRampToValueAtTime(1500, t + len * 0.35); f1.frequency.linearRampToValueAtTime(800, t + len);
    const f2 = c.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 2900; f2.Q.value = 4;
    const g2 = c.createGain(); g2.gain.value = 0.4;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.07); g.gain.setValueAtTime(gain, t + len * 0.55); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    const p = c.createStereoPanner(); p.pan.value = pan;
    o.connect(f1).connect(g); o.connect(f2).connect(g2).connect(g);
    g.connect(p).connect(this.out);
    o.start(t); o.stop(t + len + 0.05);
  }

  /** The shower: three seconds of water on tile. */
  private water(): void {
    const c = this.ctx, t = c.currentTime + 0.02;
    const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1400;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.09, t + 0.3); g.gain.setValueAtTime(0.09, t + 2.6); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);
    src.connect(hp).connect(g).connect(this.out);
    src.start(t); src.stop(t + 3.5);
  }
}
