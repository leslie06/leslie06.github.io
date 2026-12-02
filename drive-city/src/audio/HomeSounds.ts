import type { HomeAmbience } from '../game/Contracts';
import { babble } from './Babble';

/**
 * 家里的声音（2026-12-01，docs/home-design.md 第 3 步）：都是 Web Audio 合成的，按听的人离声源多远、在左在右混进来。
 *   冰箱     压缩机嗡嗡响一阵、歇一阵；
 *   钟       厨房和玄关的挂钟，一秒一下；
 *   电视     换一条新闻，里面的人「念」一遍（audio/Babble.ts 的合成人声，过一个小喇叭的滤波）；
 *   猫       叫一声、被摸的时候打呼噜；
 *   淋浴     冲一下水；
 *   屋里     一点很轻的底噪——进了门外面的声音闷下去（Soundscape 的 `indoor`），屋里不能是死的。
 * 人在屋外时这些都隔着墙：小一大半。home/ 不在跟前（`ambience` 是 null）时全停。
 */
export class HomeSounds {
  private readonly out: GainNode;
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
  }

  private loop(lowpass: number, q = 0.7): { src: AudioBufferSourceNode; filter: BiquadFilterNode } {
    const c = this.ctx, src = c.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    const filter = c.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = lowpass; filter.Q.value = q;
    src.connect(filter); src.start();
    return { src, filter };
  }

  private build(): void {
    const c = this.ctx;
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
  update(dt: number, a: HomeAmbience | null | undefined, cam: { x: number; y: number; z: number }, rx: number, rz: number, paused: boolean): void {
    const c = this.ctx, now = c.currentTime;
    if (!a || paused) { this.out.gain.setTargetAtTime(0, now, 0.2); return; }
    if (!this.fridge) this.build();
    // through the wall from outside: most of it stays in
    this.out.gain.setTargetAtTime(a.indoor ? 1 : 0.22, now, 0.25);
    const hear = (p: { x: number; y: number; z: number }, r: number): [number, number] => {
      const dx = p.x - cam.x, dy = p.y - cam.y, dz = p.z - cam.z, d = Math.hypot(dx, dy * 1.6, dz);   // a floor between counts for more
      return [1 / (1 + (d / r) * (d / r)), Math.max(-0.8, Math.min(0.8, (dx * rx + dz * rz) / Math.max(1, d)))];
    };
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
      this.purr.gain.gain.setTargetAtTime(a.cat.purr * 0.5 * g, now, 0.25);
      this.purr.pan.pan.setTargetAtTime(p, now, 0.1);
      if (this.seq.meow < 0) this.seq.meow = a.cat.meows;
      if (a.cat.meows !== this.seq.meow) { this.seq.meow = a.cat.meows; this.meow(g * 0.16, p); }
    }
    if (this.seq.shower < 0) this.seq.shower = a.shower;
    if (a.shower !== this.seq.shower) { this.seq.shower = a.shower; this.water(); }
  }

  private click(gain: number, pan: number, freq: number, len: number): void {
    const c = this.ctx, t = c.currentTime + 0.01;
    const src = c.createBufferSource(); src.buffer = this.noise;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 6;
    const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len * 3);
    const p = c.createStereoPanner(); p.pan.value = pan;
    src.connect(bp).connect(g).connect(p).connect(this.out);
    src.start(t, Math.random() * 0.5, len * 4);
  }

  /** A meow: a reedy tone that rises and falls through a mouth opening and closing. */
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
