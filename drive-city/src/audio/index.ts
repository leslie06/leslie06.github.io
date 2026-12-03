import type { Engine, System } from '../core/Engine';
import type { VehicleApi, WantedApi, RenderApi, PlayerApi, HomeApi } from '../game/Contracts';
import type { TrafficApi } from '../traffic';
import type { HudApi } from '../game/Contracts';
import { Radio } from './Radio';
import type { TalkWorld } from './Talk';
import { Soundscape, type Where } from './Soundscape';
import { HomeSounds } from './HomeSounds';
import { CityClips } from './CityClips';
import { NavVoice } from './NavVoice';
import type { DialogueApi } from '../game/Contracts';
import type { WorldApi } from '../game/Contracts';
import { RADIO_ROADS, type RadioRoad } from './CityLines';
import { seasonAt } from '../render/Season';
import type { NavSystem } from '../nav';
import { babble } from './Babble';
import { StreetMusic, type MusicSource } from './StreetMusic';
import { Speech } from './Speech';
import { VoiceClips } from './VoiceClips';
import { lang } from '../core/I18n';
import * as THREE from 'three';

export interface AudioApi extends System {
  /** Must be called synchronously inside a user gesture (the start button). */
  unlock(): void;
  muted: boolean;
  setMuted(m: boolean): void;
  /** The car radio (Radio.ts), once the context exists. */
  radio: Radio | null;
  /** The context, once unlocked (voice/ plays its positional audio in it). */
  readonly context: AudioContext | null;
  /** The master bus (mute applies), once unlocked. */
  readonly output: AudioNode | null;
}

/**
 * The tyres' levels: near the limit (`noise`, `tone` at full strain) and sliding (`skid`, `squeal`). Measured on the driving bus
 * (.scratch/feel/livesound.mjs): at 0.2 / 0.014 the cue was 1 dB over the rest of 400-1200 Hz, and a drift's 0.22 / 0.05 was
 * under the engine altogether.
 */
export const SCRUB = { noise: 0.9, tone: 0.045, skid: 0.5, squeal: 0.1 };

/**
 * All sound is synthesised with Web Audio; there are no audio files.
 *
 * Engine: a four-cylinder fires twice per revolution, so the fundamental is rpm/30 Hz (28 Hz at
 * idle, 220 Hz at the limiter). Three oscillators on that fundamental through a soft clipper and a
 * throttle-opened low-pass give the note; band-passed noise on top is the intake. Tyres are
 * band-passed noise plus two detuned sines for the squeal, both scaled by how hard the tyres slide.
 */
export async function install(engine: Engine): Promise<void> {
  let ctx: AudioContext | null = null;
  let master: GainNode;
  let engineGain: GainNode, engineFilter: BiquadFilterNode, o1: OscillatorNode, o2: OscillatorNode, o3: OscillatorNode, intakeFilter: BiquadFilterNode, intakeGain: GainNode;
  let tyreGain: GainNode, tyreFilter: BiquadFilterNode, squealGain: GainNode, s1: OscillatorNode, s2: OscillatorNode;
  let scrubF: GainNode, scrubR: GainNode, scrubToneF: GainNode, scrubToneR: GainNode;
  let windGain: GainNode, hornGain: GainNode, nitroGain: GainNode;
  let rollGain: GainNode, rollFilter: BiquadFilterNode, rainGain: GainNode, rainFilter: BiquadFilterNode;
  let nitroWas = false;
  let sirenGain: GainNode, sirenLfo: OscillatorNode, siren2Gain: GainNode, siren2Lfo: OscillatorNode, rotorGain: GainNode, rotorLfo: OscillatorNode;
  let trainGain: GainNode, clackLfo: OscillatorNode, hornT = 0;
  let jetGain: GainNode, jetLp: BiquadFilterNode, jetWhine: OscillatorNode, jetWhineGain: GainNode;
  let cityGain: GainNode, passGain: GainNode, humGain: GainNode;
  let radio: Radio | null = null;
  let navVoice: NavVoice | null = null;
  let street: StreetMusic | null = null;
  let stepDist = 0;
  let noiseBuf: AudioBuffer;
  let shiftDip = 0;
  let muted = false;
  try { muted = localStorage.getItem('drivecity.muted') === '1'; } catch { /* ignore */ }

  const noise = (c: AudioContext) => {
    const src = c.createBufferSource();
    src.buffer = noiseBuf; src.loop = true; src.start();
    return src;
  };

  function build(c: AudioContext): void {
    master = c.createGain(); master.gain.value = muted ? 0 : 0.8; master.connect(c.destination);
    // Keep driving sounds below voices and music, including at full throttle: engine, intake, tyres, wind and nitro.
    // 0.5 on 2026-10-08, still too loud (「开车声音太大」, 2026-10-11): 0.25, another -6 dB.
    const drivingGain = c.createGain(); drivingGain.gain.value = 0.25; drivingGain.connect(master);
    noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    street = new StreetMusic(c, master, noiseBuf);

    // Engine.
    const shaper = c.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 2.4); }
    shaper.curve = curve;
    engineFilter = c.createBiquadFilter(); engineFilter.type = 'lowpass'; engineFilter.Q.value = 0.9;
    engineGain = c.createGain(); engineGain.gain.value = 0;
    const mix = c.createGain(); mix.gain.value = 0.5;
    o1 = c.createOscillator(); o1.type = 'sawtooth';
    o2 = c.createOscillator(); o2.type = 'square';
    o3 = c.createOscillator(); o3.type = 'sawtooth'; o3.detune.value = 8;
    const g1 = c.createGain(); g1.gain.value = 0.55; const g2 = c.createGain(); g2.gain.value = 0.35; const g3 = c.createGain(); g3.gain.value = 0.2;
    o1.connect(g1).connect(mix); o2.connect(g2).connect(mix); o3.connect(g3).connect(mix);
    mix.connect(shaper).connect(engineFilter).connect(engineGain).connect(drivingGain);
    for (const o of [o1, o2, o3]) o.start();
    intakeFilter = c.createBiquadFilter(); intakeFilter.type = 'bandpass'; intakeFilter.Q.value = 2.5;
    intakeGain = c.createGain(); intakeGain.gain.value = 0;
    noise(c).connect(intakeFilter).connect(intakeGain).connect(drivingGain);

    // Tyres.
    tyreFilter = c.createBiquadFilter(); tyreFilter.type = 'bandpass'; tyreFilter.frequency.value = 1100; tyreFilter.Q.value = 1.4;
    tyreGain = c.createGain(); tyreGain.gain.value = 0;
    noise(c).connect(tyreFilter).connect(tyreGain).connect(drivingGain);
    squealGain = c.createGain(); squealGain.gain.value = 0;
    s1 = c.createOscillator(); s1.type = 'triangle'; s1.frequency.value = 820;
    s2 = c.createOscillator(); s2.type = 'triangle'; s2.frequency.value = 1090;
    const lfo = c.createOscillator(); lfo.frequency.value = 7; const lfoG = c.createGain(); lfoG.gain.value = 18;
    lfo.connect(lfoG); lfoG.connect(s1.frequency); lfoG.connect(s2.frequency);
    s1.connect(squealGain); s2.connect(squealGain); squealGain.connect(drivingGain);
    for (const o of [s1, s2, lfo]) o.start();

    // The tyres near their limit, before they slide (2026-11-25, handling item 3): the squeal only came well past it, so
    // nothing said how much grip was left. The front (about to push wide) is a low scrub, the rear (about to step out) a
    // higher one, each with a thin tone near the top. Kept well under the skid.
    const scrub = (hz: number, tone: number): [GainNode, GainNode] => {
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = hz; f.Q.value = 2.2;
      const g = c.createGain(); g.gain.value = 0; noise(c).connect(f).connect(g).connect(drivingGain);
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = tone; lfoG.connect(o.frequency);
      const tg = c.createGain(); tg.gain.value = 0; o.connect(tg).connect(drivingGain); o.start();
      return [g, tg];
    };
    [scrubF, scrubToneF] = scrub(480, 590);
    [scrubR, scrubToneR] = scrub(950, 880);

    // Wind.
    const wf = c.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 520;
    windGain = c.createGain(); windGain.gain.value = 0;
    noise(c).connect(wf).connect(windGain).connect(drivingGain);
    // The tyres rolling (2026-11-10, docs/street-level-design.md A3): until now the tyres only sounded in a skid, so a
    // steady 60 km/h was an engine note and nothing else. Low noise that rises with speed, a little brighter the faster.
    rollFilter = c.createBiquadFilter(); rollFilter.type = 'lowpass'; rollFilter.frequency.value = 300; rollFilter.Q.value = 0.5;
    rollGain = c.createGain(); rollGain.gain.value = 0;
    noise(c).connect(rollFilter).connect(rollGain).connect(drivingGain);
    // Rain: a hiss in the street, duller and lower on the roof of a car.
    rainFilter = c.createBiquadFilter(); rainFilter.type = 'bandpass'; rainFilter.frequency.value = 5200; rainFilter.Q.value = 0.4;
    rainGain = c.createGain(); rainGain.gain.value = 0;
    noise(c).connect(rainFilter).connect(rainGain).connect(master);
    // Nitro: a gas hiss (band-passed noise) with a low roar under it, while it burns.
    const nf = c.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 1500; nf.Q.value = 0.6;
    const nl = c.createBiquadFilter(); nl.type = 'lowpass'; nl.frequency.value = 180;
    nitroGain = c.createGain(); nitroGain.gain.value = 0;
    noise(c).connect(nf).connect(nitroGain);
    noise(c).connect(nl).connect(nitroGain);
    nitroGain.connect(drivingGain);

    // Horn: the flat two-tone of a Chinese saloon.
    hornGain = c.createGain(); hornGain.gain.value = 0;
    const hf = c.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 2600;
    for (const f of [415, 520]) { const o = c.createOscillator(); o.type = 'square'; o.frequency.value = f; o.connect(hf); o.start(); }
    hf.connect(hornGain).connect(master);
    // Siren: a sawtooth swept by a slow triangle (wail) or a fast one (yelp), band-passed.
    sirenGain = c.createGain(); sirenGain.gain.value = 0;
    const so = c.createOscillator(); so.type = 'sawtooth'; so.frequency.value = 930;
    sirenLfo = c.createOscillator(); sirenLfo.type = 'triangle'; sirenLfo.frequency.value = 0.32;
    const sweep = c.createGain(); sweep.gain.value = 340;
    sirenLfo.connect(sweep).connect(so.frequency);
    const sbp = c.createBiquadFilter(); sbp.type = 'bandpass'; sbp.frequency.value = 1150; sbp.Q.value = 0.7;
    so.connect(sbp).connect(sirenGain).connect(master);
    so.start(); sirenLfo.start();
    // A second siren a little lower and out of step, for when the pack is close: sirens overlapping is the sound of a big chase.
    siren2Gain = c.createGain(); siren2Gain.gain.value = 0;
    const so2 = c.createOscillator(); so2.type = 'sawtooth'; so2.frequency.value = 820;
    siren2Lfo = c.createOscillator(); siren2Lfo.type = 'triangle'; siren2Lfo.frequency.value = 0.41;
    const sweep2 = c.createGain(); sweep2.gain.value = 300;
    siren2Lfo.connect(sweep2).connect(so2.frequency);
    const sbp2 = c.createBiquadFilter(); sbp2.type = 'bandpass'; sbp2.frequency.value = 1000; sbp2.Q.value = 0.7;
    so2.connect(sbp2).connect(siren2Gain).connect(master);
    so2.start(); siren2Lfo.start();
    // Helicopter: low noise chopped by the blade pass (a pulse at ~11 Hz), with a faint turbine whine.
    rotorGain = c.createGain(); rotorGain.gain.value = 0;
    const chop = c.createGain(); chop.gain.value = 0.5;
    rotorLfo = c.createOscillator(); rotorLfo.type = 'square'; rotorLfo.frequency.value = 11;
    const chopDepth = c.createGain(); chopDepth.gain.value = 0.5;
    rotorLfo.connect(chopDepth).connect(chop.gain);
    const rlp = c.createBiquadFilter(); rlp.type = 'lowpass'; rlp.frequency.value = 380; rlp.Q.value = 1.2;
    noise(c).connect(rlp).connect(chop).connect(rotorGain);
    const whine = c.createOscillator(); whine.type = 'sine'; whine.frequency.value = 2350;
    const wg = c.createGain(); wg.gain.value = 0.04;
    whine.connect(wg).connect(rotorGain);
    rotorGain.connect(master);
    rotorLfo.start(); whine.start();
    // 喷气发动机（2026-11-16，airport/）：低通噪声是轰鸣（越远截止频率越低、越闷），加一个压气机的啸叫（随推力，带多普勒）。
    jetGain = c.createGain(); jetGain.gain.value = 0;
    jetLp = c.createBiquadFilter(); jetLp.type = 'lowpass'; jetLp.frequency.value = 400; jetLp.Q.value = 0.5;
    const jetLp2 = c.createBiquadFilter(); jetLp2.type = 'lowpass'; jetLp2.frequency.value = 2600;
    noise(c).connect(jetLp).connect(jetLp2).connect(jetGain);
    jetWhine = c.createOscillator(); jetWhine.type = 'sawtooth'; jetWhine.frequency.value = 3100;
    const jwb = c.createBiquadFilter(); jwb.type = 'bandpass'; jwb.frequency.value = 3200; jwb.Q.value = 4;
    jetWhineGain = c.createGain(); jetWhineGain.gain.value = 0;
    jetWhine.connect(jwb).connect(jetWhineGain).connect(jetGain);
    jetGain.connect(master);
    jetWhine.start();
    // Trains (city/visual/Trains.ts): a low rumble, and the wheels' clack over the rail joints - noise
    // gated by a pulse whose rate follows the train's speed (two bogies a 25 m car).
    trainGain = c.createGain(); trainGain.gain.value = 0;
    const trl = c.createBiquadFilter(); trl.type = 'lowpass'; trl.frequency.value = 180; trl.Q.value = 0.8;
    noise(c).connect(trl).connect(trainGain);
    const clack = c.createGain(); clack.gain.value = 0;
    clackLfo = c.createOscillator(); clackLfo.type = 'square'; clackLfo.frequency.value = 2;
    const clackDepth = c.createGain(); clackDepth.gain.value = 0.5;
    clackLfo.connect(clackDepth).connect(clack.gain);
    const cbp = c.createBiquadFilter(); cbp.type = 'bandpass'; cbp.frequency.value = 900; cbp.Q.value = 2.5;
    noise(c).connect(cbp).connect(clack).connect(trainGain);
    trainGain.connect(master);
    clackLfo.start();
    // City: a low rumble bed, a whoosh from cars passing close, the hum of their engines.
    cityGain = c.createGain(); cityGain.gain.value = 0;
    const cf = c.createBiquadFilter(); cf.type = 'lowpass'; cf.frequency.value = 320;
    noise(c).connect(cf).connect(cityGain).connect(master);
    passGain = c.createGain(); passGain.gain.value = 0;
    const pf = c.createBiquadFilter(); pf.type = 'bandpass'; pf.frequency.value = 700; pf.Q.value = 0.6;
    noise(c).connect(pf).connect(passGain).connect(master);
    const hum = c.createOscillator(); hum.type = 'sawtooth'; hum.frequency.value = 62;
    humGain = c.createGain(); humGain.gain.value = 0;
    const hlp = c.createBiquadFilter(); hlp.type = 'lowpass'; hlp.frequency.value = 240;
    hum.connect(hlp).connect(humGain).connect(master); hum.start();

    // The radio, on its own bus under the master so mute covers it.
    radio = new Radio(c, master, noiseBuf, talkWorld());
    // 北京的街头声景（audio/Soundscape.ts）
    scape = new Soundscape(c, master, new CityClips(c), noiseBuf);
    // 家里的声音（audio/HomeSounds.ts）
    homeSounds = new HomeSounds(c, master, noiseBuf);
    // 语音导航（audio/NavVoice.ts），只在有导航的城里
    if (engine.get('nav')) navVoice = new NavVoice(c, master, new CityClips(c, 'nav'), (on) => radio?.duck(on));
    radio.onTrack = (label) => { if (engine.get<PlayerApi>('player')?.mode === 'driving' || engine.get<HomeApi>('home')?.ambience?.radio) engine.get<HudApi>('hud')?.toast(label); };
  }

  /**
   * What the traffic radio (audio/Talk.ts) needs from the world: the clock, the rain, where the player is, the radio's roads
   * near them (from the map's road chains, sampled every ~150 m, built the first time a report is read) and the day.
   */
  function talkWorld(): TalkWorld {
    let roads: { road: RadioRoad; pts: number[] }[] | null = null;
    const day = seasonAt().day;
    return {
      hour: () => engine.get<RenderApi>('render')?.timeOfDay ?? 12,
      rain: () => engine.get<RenderApi>('render')?.rain ?? 0,
      snow: () => engine.get<RenderApi>('render')?.snow ?? 0,
      snowCover: () => engine.get<RenderApi>('render')?.snowCover ?? 0,
      where: () => engine.get<PlayerApi>('player')?.position ?? { x: 0, z: 0 },
      day: () => day,
      roadsNear(x, z) {
        if (!roads) {
          const nav = engine.get<NavSystem>('nav');
          if (!nav?.places.length) return [];
          const chains = nav.labels().roads;
          roads = RADIO_ROADS.map((road) => {
            const pts: number[] = [];
            for (const ch of chains) if (road.match.test(ch.name.zh)) for (let i = 0; i < ch.pts.length; i += 16) pts.push(ch.pts[i], ch.pts[i + 1]);
            return { road, pts };
          }).filter((r) => r.pts.length);
        }
        // 路况表（traffic/Flow.ts，车流那边按路段缓存的 `levelOf`）：这条路离玩家最近的那一点上，两个方向里差的那个。
        // 表关着（`?rush=0`）就不给，交通台按钟点猜
        const tr = engine.get<TrafficApi & { ghosts?: { flowOn: boolean; levelOf(l: unknown): number } | null }>('traffic');
        const gh = tr?.ghosts?.flowOn ? tr.ghosts : null;
        const out: { road: RadioRoad; d: number; level?: number }[] = [];
        for (const r of roads) {
          let d = Infinity, nx = 0, nz = 0;
          for (let i = 0; i < r.pts.length; i += 2) { const q = Math.hypot(r.pts[i] - x, r.pts[i + 1] - z); if (q < d) { d = q; nx = r.pts[i]; nz = r.pts[i + 1]; } }
          let level: number | undefined;
          if (gh && tr && d < 5000) {
            level = 0;
            for (const id of tr.graph.near(nx, nz, 80)) { const l = tr.graph.links[id]; if (l.name && r.road.match.test(l.name)) level = Math.max(level, gh.levelOf(l)); }
          }
          out.push({ road: r.road, d, level });
        }
        return out.sort((a, b) => a.d - b.d);
      },
    };
  }

  // 街头声景：听的人在哪儿（每 1.5 秒看一次：路名像胡同、老城里、小区、公园、大马路）
  let scape: Soundscape | null = null, zoneT = 0;
  let homeSounds: HomeSounds | null = null;
  const where: Where = { x: 0, z: 0, fx: 0, fz: -1, hour: 12, day: seasonAt().day, hutong: false, old: false, resid: false, park: false, bigRoad: false, inCar: false, paused: false };
  const zoneAt = (x: number, z: number) => {
    const name = engine.get<WorldApi>('world')?.placeName?.(x, z) ?? '';
    where.hutong = /胡同$|巷$|[一二三四五六七八九十]条$|斜街$|夹道$|大院$/.test(name);
    where.bigRoad = /环|高速|快速|大街$|立交|桥$/.test(name);
    // 二环以内（游戏坐标的近似框）
    where.old = x > -4000 && x < 3150 && z > -4450 && z < 4750;
    let resid = false, park = false;
    for (const p of engine.get<NavSystem>('nav')?.places ?? []) {
      const dx = p.x - x, dz = p.z - z;
      if (Math.abs(dx) > 700 || Math.abs(dz) > 700) continue;
      if (p.cat === 'resid' && !resid && dx * dx + dz * dz < 220 * 220) resid = true;
      else if (p.cat === 'park' && !park) { const r = Math.sqrt(p.ha * 1e4 / Math.PI) + 30; if (dx * dx + dz * dz < r * r) park = true; }
    }
    where.resid = resid || where.hutong; where.park = park;
  };
  engine.events.on('traffic:bus', ({ x, z, arrive }) => scape?.bus(x, z, arrive, where));

  // 交通台插播「听众报料」：被追捕、甩掉警察、被抓、路口漂移
  engine.events.on('wanted:level', ({ level, up }) => { if (up) radio?.talk?.report(level >= 2 ? 'chase' : 'crazy'); });
  engine.events.on('wanted:escaped', () => radio?.talk?.report('escaped'));
  engine.events.on('wanted:busted', () => radio?.talk?.report('busted'));
  engine.events.on('drift:end', ({ score, crashed }) => { if (!crashed && score >= 1500) radio?.talk?.report('drift'); });

  /** One footstep: a short, soft noise tick (harder when running). */
  function footstep(k: number): void {
    const c = ctx!, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = noiseBuf;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900 + k * 900;
    const g = c.createGain(); g.gain.setValueAtTime(0.05 + k * 0.06, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    src.connect(lp).connect(g).connect(master); src.start(t, Math.random() * 1.5, 0.12);
  }

  /** A train's horn: two sawtooth tones a minor third apart (311 / 370 Hz), low-passed, 1.4 s. */
  function trainHorn(k: number): void {
    if (!ctx || muted) return;
    const c = ctx, t = c.currentTime;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.09 * k, t + 0.08);
    g.gain.setValueAtTime(0.09 * k, t + 1.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
    for (const f of [311, 370]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(lp); o.start(t); o.stop(t + 1.55); }
    lp.connect(g).connect(master);
  }

  function thump(strength: number, freq = 70): void {
    if (!ctx || muted) return;
    const c = ctx, t = c.currentTime;
    const src = c.createBufferSource(); src.buffer = noiseBuf;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900 + strength * 1400;
    const g = c.createGain();
    const a = Math.min(0.9, 0.15 + strength * 0.6);
    g.gain.setValueAtTime(a, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25 + strength * 0.2);
    src.connect(lp).connect(g).connect(master);
    src.start(t, Math.random()); src.stop(t + 0.6);
    const o = c.createOscillator(); o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * 0.5, t + 0.3);
    const og = c.createGain(); og.gain.setValueAtTime(a * 0.8, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    o.connect(og).connect(master); o.start(t); o.stop(t + 0.4);
  }

  /** A short band-passed noise burst at `t` (a tick of rattle, a crack, a scrape). */
  function burst(t: number, freq: number, q: number, gain: number, dur: number): void {
    const c = ctx!;
    const src = c.createBufferSource(); src.buffer = noiseBuf;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    src.connect(f).connect(g).connect(master); src.start(t, Math.random() * 1.5, dur + 0.02);
  }
  /** A decaying sine partial (metal ringing, a bell, a hollow bin). */
  function ring(t: number, freq: number, gain: number, dur: number, type: OscillatorType = 'sine'): void {
    const c = ctx!;
    const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = c.createGain(); g.gain.setValueAtTime(0.0005, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  /**
   * Street furniture hit by the car (city/Knock.ts): a pair of plastic sorting bins is a hollow
   * bonk and the rubbish rattling out; a shared bike a metal clatter with its bell; a railing a
   * steel clang (inharmonic partials) and a scrape. Louder the faster the car.
   */
  function knock(kind: 'bin' | 'bike' | 'rail', speed: number): void {
    if (!ctx || muted) return;
    const t = ctx.currentTime, k = Math.min(1, 0.35 + speed / 22), r = () => Math.random();
    if (kind === 'bin') {
      burst(t, 700, 0.8, 0.5 * k, 0.12);
      ring(t, 150 + r() * 40, 0.35 * k, 0.22, 'triangle');
      ring(t, 235 + r() * 50, 0.18 * k, 0.16, 'triangle');
      for (let i = 0; i < 5; i++) burst(t + 0.08 + r() * 0.45, 1400 + r() * 2500, 2, 0.12 * k, 0.04 + r() * 0.05);
    } else if (kind === 'bike') {
      burst(t, 2600, 1.2, 0.35 * k, 0.08);
      for (let i = 0; i < 6; i++) burst(t + 0.03 + r() * 0.5, 2500 + r() * 3500, 5, 0.16 * k, 0.03 + r() * 0.04);
      // The bell: two close partials, the second a little late (it swings on its bracket).
      ring(t + 0.02, 2350, 0.08 * k, 0.9); ring(t + 0.02, 3020, 0.045 * k, 0.7);
      ring(t + 0.25 + r() * 0.15, 2350, 0.05 * k, 0.6);
      ring(t, 480 + r() * 60, 0.12 * k, 0.25, 'triangle');
    } else {
      burst(t, 1800, 0.9, 0.45 * k, 0.07);
      for (const [f, a, d] of [[233, 0.2, 0.9], [587, 0.14, 0.7], [1161, 0.09, 0.55], [1893, 0.05, 0.4]] as const) ring(t, f * (0.97 + r() * 0.06), a * k, d);
      burst(t + 0.05, 3200, 1.5, 0.12 * k, 0.35 + speed * 0.01);
    }
  }

  /** Another driver's horn: a lower two-tone burst, quieter with distance. */
  function npcHorn(x: number, z: number): void {
    if (!ctx || muted) return;
    const c = ctx, t0 = c.currentTime, cam = engine.camera.position;
    const d = Math.hypot(x - cam.x, z - cam.z), vol = 0.07 * Math.max(0.15, 1 - d / 60);
    const g = c.createGain(); g.gain.setValueAtTime(0.001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.02); g.gain.setValueAtTime(vol, t0 + 0.45); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.55);
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2200;
    for (const fr of [370, 466]) { const o = c.createOscillator(); o.type = 'square'; o.frequency.value = fr; o.connect(f); o.start(t0); o.stop(t0 + 0.6); }
    f.connect(g).connect(master);
  }
  /** The wanted level rose: one siren whoop over everything. Fell to zero: a soft two-note all-clear. */
  function stinger(up: boolean): void {
    if (!ctx || muted) return;
    const c = ctx, t0 = c.currentTime;
    const g = c.createGain(); g.gain.setValueAtTime(0.001, t0); g.gain.exponentialRampToValueAtTime(up ? 0.16 : 0.09, t0 + 0.03); g.gain.exponentialRampToValueAtTime(0.001, t0 + (up ? 0.7 : 0.9));
    const o = c.createOscillator(); o.type = up ? 'sawtooth' : 'triangle';
    if (up) { o.frequency.setValueAtTime(520, t0); o.frequency.exponentialRampToValueAtTime(1500, t0 + 0.35); o.frequency.exponentialRampToValueAtTime(600, t0 + 0.7); }
    else { o.frequency.setValueAtTime(660, t0); o.frequency.setValueAtTime(880, t0 + 0.3); }
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1100; f.Q.value = 0.8;
    o.connect(f).connect(g).connect(master); o.start(t0); o.stop(t0 + 1);
  }
  /**
   * Someone talking (npc/, dialogue/, a shout from the pavement): Babble.ts, quieter with distance,
   * panned to where they stand; a passenger (x NaN) is in the car, centred. A new line from the same
   * speaker (`id`) fades the old one out.
   */
  const talking = new Map<string, GainNode>();
  const camF = new THREE.Vector3();
  /**
   * Spoken lines: recorded with neural voices (VoiceClips.ts, 2026-10-05) and panned and faded by distance;
   * a line with no recording (English) goes to the device's own speech synthesis (Speech.ts - a dialogue box
   * line cuts in, a shout only when nothing else is being said), and anything else (a second shout at once,
   * no local voice, `?voice=babble`) babbles (Babble.ts), which was all there was until 2026-10-04 and,
   * at a tenth of the knocks' level, read as no voice at all.
   */
  const speech = new Speech();
  const clips = new VoiceClips(`${import.meta.env.BASE_URL}voice/`);
  const babbleOnly = new URLSearchParams(location.search).get('voice') === 'babble';
  engine.events.on('npc:voice', ({ text, voice, x, z, id }) => {
    if (!ctx || muted || engine.paused) return;
    const c = ctx, cam = engine.camera.position;
    const line = id === 'dlg';
    let near = 1, pan = 0;
    if (Number.isFinite(x)) {
      const d = Math.hypot(x - cam.x, z - cam.z);
      if (d > 45) return;
      near = Math.max(0.15, 1 - d / 45);
    }
    if (Number.isFinite(x)) {
      const dx = x - cam.x, dz = z - cam.z, d = Math.hypot(dx, dz);
      engine.camera.getWorldDirection(camF);
      pan = d > 0.5 ? Math.max(-1, Math.min(1, (dx * -camF.z + dz * camF.x) / d)) * 0.75 : 0;
    }
    if (!babbleOnly && clips.play(c, master, text, voice, lang(), (line ? 1 : 0.35 + 0.65 * near) * 1.2, line ? pan * 0.5 : pan, line)) return;
    if (!babbleOnly && speech.say(text, voice, lang(), line ? 1 : 0.35 + 0.65 * near, line)) return;
    const vol = 0.3 * near;
    const out = c.createGain();
    const panner = c.createStereoPanner(); panner.pan.value = pan;
    out.connect(panner).connect(master);
    if (id) { const old = talking.get(id); if (old) old.gain.setTargetAtTime(0, c.currentTime, 0.03); talking.set(id, out); }
    const end = babble(c, out, noiseBuf, text, voice, vol, c.currentTime + 0.02);
    setTimeout(() => { panner.disconnect(); if (id && talking.get(id) === out) talking.delete(id); }, (end - c.currentTime + 0.4) * 1000);
  });
  engine.events.on('game:pause', ({ paused }) => { if (paused) { speech.stop(); clips.stop(ctx); } });
  engine.events.on('traffic:horn', ({ x, z }) => npcHorn(x, z));
  // A traffic officer's whistle: two sharp trills.
  engine.events.on('life:whistle', ({ x, z }) => {
    if (!ctx || muted) return;
    const c = ctx, t0 = c.currentTime, cam = engine.camera.position, vol = 0.12 * Math.max(0.2, 1 - Math.hypot(x - cam.x, z - cam.z) / 90);
    for (const [s, d] of [[0, 0.22], [0.3, 0.5]]) {
      const o = c.createOscillator(), lfo = c.createOscillator(), lg = c.createGain(), g = c.createGain();
      o.type = 'sine'; o.frequency.value = 2900; lfo.frequency.value = 28; lg.gain.value = 180; lfo.connect(lg).connect(o.frequency);
      g.gain.setValueAtTime(0.0001, t0 + s); g.gain.exponentialRampToValueAtTime(vol, t0 + s + 0.02); g.gain.setValueAtTime(vol, t0 + s + d - 0.04); g.gain.exponentialRampToValueAtTime(0.0001, t0 + s + d);
      o.connect(g).connect(master); o.start(t0 + s); lfo.start(t0 + s); o.stop(t0 + s + d + 0.02); lfo.stop(t0 + s + d + 0.02);
    }
  });
  engine.events.on('wanted:level', ({ up }) => stinger(up));
  engine.events.on('vehicle:impact', ({ strength }) => thump(Math.min(1, strength / 12)));
  engine.events.on('prop:hit', ({ kind, speed }) => knock(kind, speed));
  // Fist fights (combat/): a body blow is a short low thump under a slap of noise; one on the forearms is drier and
  // higher; a swing is a quick band of noise sweeping down. Quieter with distance from the camera.
  const near = (x: number, z: number) => { const c = engine.camera.position; return Math.max(0.15, 1 - Math.hypot(x - c.x, z - c.z) / 40); };
  engine.events.on('combat:hit', ({ x, z, power, blocked }) => {
    if (!ctx || muted) return;
    const t = ctx.currentTime, k = near(x, z) * (0.55 + 0.45 * power), r = Math.random();
    if (blocked) { burst(t, 1600 + r * 600, 1.4, 0.28 * k, 0.05); ring(t, 210 + r * 30, 0.16 * k, 0.09, 'triangle'); return; }
    burst(t, 900 + r * 500, 0.9, 0.42 * k, 0.06 + 0.04 * power);
    const c = ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(120 + 40 * r, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.14);
    g.gain.setValueAtTime(0.001, t); g.gain.exponentialRampToValueAtTime(0.5 * k, t + 0.008); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18 + 0.08 * power);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.3);
  });
  // A finisher: into a car a dull boom of sheet metal ringing out; into a wall a heavier, deader thud.
  engine.events.on('combat:finisher', ({ x, z, kind }) => {
    if (!ctx || muted) return;
    const t = ctx.currentTime, k = near(x, z);
    burst(t, kind === 'car' ? 700 : 400, 0.8, 0.5 * k, 0.12);
    if (kind === 'car') { ring(t, 92, 0.32 * k, 0.5, 'triangle'); ring(t, 163, 0.16 * k, 0.32, 'triangle'); ring(t + 0.01, 431, 0.07 * k, 0.22, 'sine'); }
    else ring(t, 62, 0.4 * k, 0.24, 'sine');
  });
  engine.events.on('combat:swing', ({ x, z, heavy }) => {
    if (!ctx || muted) return;
    const c = ctx, t = c.currentTime, k = near(x, z), dur = heavy ? 0.22 : 0.13;
    const src = c.createBufferSource(); src.buffer = noiseBuf;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.6;
    f.frequency.setValueAtTime(heavy ? 1400 : 2400, t); f.frequency.exponentialRampToValueAtTime(heavy ? 380 : 700, t + dur);
    const g = c.createGain(); g.gain.setValueAtTime(0.001, t); g.gain.exponentialRampToValueAtTime(0.14 * k, t + dur * 0.4); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(master); src.start(t, Math.random() * 1.5, dur + 0.02);
  });
  // A 兔儿爷 found: a bright rising three-note chime.
  // A landmark checked in: a camera's shutter (two clicks, the mirror up and down) and a bright chime.
  engine.events.on('checkin', () => {
    if (!ctx || muted) return;
    const t0 = ctx.currentTime;
    burst(t0, 3200, 1.6, 0.45, 0.025); burst(t0 + 0.075, 2200, 1.3, 0.35, 0.035);
    [1319, 1760, 2093].forEach((f, i) => ring(t0 + 0.18 + i * 0.08, f, 0.1, 0.55));
  });
  // The photo studio's camera in 南锣鼓巷 (district/): the shutter alone.
  const shutter = () => {
    if (!ctx || muted) return;
    const t0 = ctx.currentTime;
    burst(t0, 3200, 1.6, 0.45, 0.025); burst(t0 + 0.075, 2200, 1.3, 0.35, 0.035);
  };
  engine.events.on('district:photo', shutter);
  // 街头合影（favours/）也是这一声
  engine.events.on('favour:photo', shutter);
  // A cat (district/'s café, its lost cat): a mew - a voice gliding up and down through two vowel formants.
  engine.events.on('district:meow', ({ x, z }) => {
    if (!ctx || muted) return;
    const c = ctx, t0 = c.currentTime, cam = engine.camera.position, vol = 0.09 * Math.max(0, 1 - Math.hypot(x - cam.x, z - cam.z) / 40);
    if (vol <= 0.002) return;
    const r = Math.random(), dur = 0.45 + r * 0.25, f0 = 520 + r * 160;
    const o = c.createOscillator(), g = c.createGain(), out = c.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(f0 * 0.8, t0); o.frequency.linearRampToValueAtTime(f0 * 1.25, t0 + dur * 0.35); o.frequency.linearRampToValueAtTime(f0 * 0.7, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(1, t0 + 0.05); g.gain.setValueAtTime(1, t0 + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    out.gain.value = vol;
    o.connect(g);
    // "mi-a-ow": the first formant opens and closes
    for (const [f1, f2, q, k] of [[700, 1300, 6, 1], [2200, 3000, 8, 0.5]] as const) {
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = q;
      bp.frequency.setValueAtTime(f1 * 0.6, t0); bp.frequency.linearRampToValueAtTime(f2 * (k === 1 ? 0.7 : 1), t0 + dur * 0.4); bp.frequency.linearRampToValueAtTime(f1 * 0.55, t0 + dur);
      const kg = c.createGain(); kg.gain.value = k;
      g.connect(bp).connect(kg).connect(out);
    }
    out.connect(master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  });
  // Time trials: a beep through each checkpoint, three rising notes at the start and the finish.
  engine.events.on('trial:checkpoint', () => { if (!ctx || muted) return; ring(ctx.currentTime, 1760, 0.12, 0.18, 'square'); });
  engine.events.on('trial:start', () => { if (!ctx || muted) return; const t0 = ctx.currentTime; [880, 880, 1760].forEach((f, i) => ring(t0 + i * 0.12, f, 0.1, 0.12, 'square')); });
  engine.events.on('trial:finish', ({ medal }) => { if (!ctx || muted) return; const t0 = ctx.currentTime; [1047, 1319, 1568, medal >= 2 ? 2093 : 1568].forEach((f, i) => ring(t0 + i * 0.11, f, 0.12, 0.5)); });
  engine.events.on('collect:found', () => { if (!ctx || muted) return; const t0 = ctx.currentTime; [1047, 1319, 1568].forEach((f, i) => ring(t0 + i * 0.09, f, 0.12, 0.6)); });
  // 每日任务 (daily/): one done, a coin's two notes; all three, a stamp's thump and a rising run.
  engine.events.on('daily:done', () => { if (!ctx || muted) return; const t0 = ctx.currentTime; ring(t0, 1319, 0.08, 0.3); ring(t0 + 0.09, 1976, 0.1, 0.5); });
  engine.events.on('daily:full', () => {
    if (!ctx || muted) return;
    const t0 = ctx.currentTime;
    burst(t0 + 0.35, 260, 1.2, 0.6, 0.08);
    [1047, 1319, 1568, 2093].forEach((f, i) => ring(t0 + 0.5 + i * 0.1, f, 0.12, 0.6));
  });
  // A text message: the two-note phone chime, soft enough to sit under the radio.
  engine.events.on('phone:sms', () => { if (!ctx || muted) return; const t0 = ctx.currentTime; ring(t0, 1568, 0.07, 0.25); ring(t0 + 0.12, 2093, 0.07, 0.35); });
  engine.events.on('vehicle:land', ({ airTime }) => thump(Math.min(0.8, airTime * 0.5), 55));
  // a deck's joint, a kerb under the wheels (traffic/RoadFeel.ts): a small dull knock
  engine.events.on('road:bump', ({ strength, kind }) => {
    if (!ctx || muted) return;
    const c = ctx, t = c.currentTime, f = kind === 'kerb' ? 62 : 92, a = (kind === 'kerb' ? 0.1 : 0.06) * (0.5 + strength);
    const o = c.createOscillator(); o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.55, t + 0.12);
    const g = c.createGain(); g.gain.setValueAtTime(a, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.2);
  });
  engine.events.on('vehicle:shift', () => { shiftDip = 0.14; });

  const api: AudioApi = {
    name: 'audio',
    get muted() { return muted; },
    set muted(m: boolean) { api.setMuted(m); },
    get radio() { return radio; },
    get context() { return ctx; },
    get output() { return ctx ? master : null; },
    setMuted(m) {
      muted = m;
      if (m) { speech.stop(); clips.stop(ctx); }
      try { localStorage.setItem('drivecity.muted', m ? '1' : '0'); } catch { /* ignore */ }
      if (ctx) master.gain.setTargetAtTime(m ? 0 : 0.8, ctx.currentTime, 0.05);
    },
    unlock() {
      speech.unlock(); clips.prepare();
      if (ctx) { void ctx.resume(); return; }
      try {
        ctx = new AudioContext();
        build(ctx);
        void ctx.resume();
      } catch (e) { console.warn('[audio] unavailable', e); ctx = null; }
    },
    update(dt) {
      const v = engine.get<VehicleApi>('vehicle');
      if (!ctx || !v) return;
      const c = ctx, t = c.currentTime, car = v.car;
      if (engine.input.state.mutePressed) api.setMuted(!muted);
      const paused = engine.paused;
      const driving = v.occupied && engine.get<PlayerApi>('player')?.mode === 'driving';
      if (radio) {
        // the terrace at home has a radio too (home/Seats.ts: sitting by the fire)
        const listening = !!driving || !!engine.get<HomeApi>('home')?.ambience?.radio;
        if (engine.input.state.radioPressed && listening) radio.next();
        radio.update(listening, paused);
      }
      // The street's music (life/: a square dance's speaker, a busker, birds), heard where it is.
      if (street) {
        const cam = engine.camera.position;
        engine.camera.getWorldDirection(camF);
        const fl = Math.hypot(camF.x, camF.z) || 1;
        // the lane's dance machine (district/) plays through the same voices as the squares' dancing (life/)
        const lm = engine.get<{ name: string; music: readonly MusicSource[] }>('life')?.music ?? [], dm = engine.get<{ name: string; music: readonly MusicSource[] }>('district')?.music;
        street.update(dm?.length ? [...lm, ...dm] : lm, cam.x, cam.z, camF.x / fl, camF.z / fl, paused);
      }
      const nav = engine.get<NavSystem>('nav');
      if (navVoice && nav) navVoice.update(nav, car.speed, !!driving && !paused && !muted, !!engine.get<DialogueApi>('dialogue')?.busy);
      if (scape) {
        const cam = engine.camera.position;
        engine.camera.getWorldDirection(camF);
        const fl = Math.hypot(camF.x, camF.z) || 1;
        zoneT -= dt;
        if (zoneT <= 0) { zoneT = 1.5; zoneAt(cam.x, cam.z); }
        where.x = cam.x; where.z = cam.z; where.fx = camF.x / fl; where.fz = camF.z / fl;
        where.hour = engine.get<RenderApi>('render')?.timeOfDay ?? 12;
        where.inCar = !!driving && !['bike', 'ebike', 'moto'].includes(car.spec.name);
        where.paused = paused || muted;
        const amb = engine.get<HomeApi>('home')?.ambience;
        where.indoor = !!amb?.indoor;
        scape.update(dt, where);
        // the camera's right on the ground is its forward turned a quarter clockwise
        homeSounds?.update(dt, amb, cam, -where.fz, where.fx, paused || muted, muted);
      }
      // Engine off while the player is out of the car, and a bicycle or an electric scooter has none.
      const off = !v.occupied || car.spec.name === 'bike' || car.spec.name === 'ebike';
      const rpm = off ? 0 : car.rpm, thr = paused || off ? 0 : v.controls.throttle;
      const f = rpm / 30;
      shiftDip = Math.max(0, shiftDip - dt);
      const tc = 0.03;
      o1.frequency.setTargetAtTime(f, t, tc); o2.frequency.setTargetAtTime(f * 0.5, t, tc); o3.frequency.setTargetAtTime(f * 2, t, tc);
      const rn = (rpm - 850) / 6000;
      // the engine off (on foot: rpm 0) put it at -52 Hz, and Web Audio warned about it 60 times a second (2026-11-04)
      engineFilter.frequency.setTargetAtTime(Math.max(60, 260 + rn * 2200 + thr * 1600), t, 0.05);
      const eg = off ? 0 : paused ? 0.05 : (0.16 + thr * 0.22 + rn * 0.1) * (shiftDip > 0 ? 0.45 : 1);
      engineGain.gain.setTargetAtTime(eg, t, 0.04);
      intakeFilter.frequency.setTargetAtTime(f * 4, t, 0.05);
      intakeGain.gain.setTargetAtTime(paused ? 0 : thr * 0.05 * (0.3 + rn), t, 0.05);
      let skid = 0;
      for (const w of car.wheels) skid = Math.max(skid, w.skid);
      const sf = Math.min(1, car.speed / 8);
      tyreGain.gain.setTargetAtTime(paused ? 0 : skid * SCRUB.skid * sf, t, 0.05);
      squealGain.gain.setTargetAtTime(paused ? 0 : skid * skid * SCRUB.squeal * sf, t, 0.06);
      tyreFilter.frequency.setTargetAtTime(700 + car.speed * 25, t, 0.1);
      const quiet = paused || !v.occupied || !!car.spec.single;
      for (const [st, g, tg] of [[car.strainFront, scrubF, scrubToneF], [car.strainRear, scrubR, scrubToneR]] as const) {
        const k = quiet ? 0 : Math.max(0, st * (1 - 0.7 * skid));
        g.gain.setTargetAtTime(k * SCRUB.noise, t, 0.07);
        tg.gain.setTargetAtTime(k * k * k * SCRUB.tone, t, 0.08);
      }
      // wind from town speeds on (it was v²/9000: 0.03 at 60 km/h, nothing to hear), the tyres' roll under it
      windGain.gain.setTargetAtTime(paused ? 0 : Math.min(0.2, car.speed * car.speed / 5200), t, 0.2);
      const rolling = off && car.spec.name !== 'bike' && car.spec.name !== 'ebike' ? 0 : Math.min(1, car.speed / 30);
      rollGain.gain.setTargetAtTime(paused || !v.occupied ? 0 : 0.11 * Math.sqrt(rolling) * (car.grounded ? 1 : 0), t, 0.12);
      rollFilter.frequency.setTargetAtTime(220 + car.speed * 14, t, 0.2);
      const rain = engine.get<RenderApi>('render')?.rain ?? 0, inCar = !!v.occupied && !['bike', 'ebike', 'moto'].includes(car.spec.name);
      rainGain.gain.setTargetAtTime(paused ? 0 : rain * (inCar ? 0.035 : 0.06), t, 0.6);
      rainFilter.frequency.setTargetAtTime(inCar ? 1800 : 5200, t, 0.4);
      const n2o = v.nitroActive && !paused;
      nitroGain.gain.setTargetAtTime(n2o ? 0.2 : 0, t, n2o ? 0.03 : 0.12);
      if (n2o && !nitroWas && !muted) { burst(t, 700, 0.7, 0.4, 0.5); burst(t, 2600, 1.2, 0.15, 0.3); }
      nitroWas = n2o;
      hornGain.gain.setTargetAtTime(!paused && v.inputEnabled && engine.input.state.horn ? 0.09 : 0, t, 0.015);
      // City ambience (quieter at night), cars passing close, footsteps on foot.
      const traffic = engine.get<TrafficApi>('traffic');
      let pass = 0, near = 0;
      if (traffic) {
        const cam = engine.camera.position;
        for (const oc of traffic.cars()) {
          const d = Math.hypot(oc.pos.x - cam.x, oc.pos.z - cam.z);
          if (d < 40) { pass += oc.speed / (d + 4); near += 1 / (d + 6); }
        }
      }
      const night = engine.get<RenderApi>('render')?.night ?? 0;
      cityGain.gain.setTargetAtTime(paused || !traffic ? 0 : 0.035 * (1 - 0.5 * night), t, 0.5);
      passGain.gain.setTargetAtTime(paused ? 0 : Math.min(0.09, pass * 0.02), t, 0.15);
      humGain.gain.setTargetAtTime(paused ? 0 : Math.min(0.05, near * 0.12), t, 0.2);
      const foot = engine.get<PlayerApi>('player')?.foot;
      if (foot && !paused) {
        const sp = Math.hypot(foot.vel.x, foot.vel.z);
        stepDist += sp * dt;
        if (sp > 0.4 && stepDist > (sp > 4.5 ? 1.25 : sp > 2.5 ? 1.0 : 0.72)) { stepDist = 0; footstep(Math.min(1, sp / 6)); }
      }
      // Siren: louder as the nearest police car comes closer; wail far away, yelp up close.
      const wanted = engine.get<WantedApi>('wanted');
      const sd = wanted?.sirenDistance ?? Infinity;
      sirenGain.gain.setTargetAtTime(paused || !Number.isFinite(sd) ? 0 : 0.11 * Math.pow(Math.max(0, 1 - sd / 260), 1.6), t, 0.12);
      sirenLfo.frequency.setTargetAtTime(sd < 45 ? 3.2 : 0.32, t, 0.3);
      // The second-nearest police car drives the second siren.
      let s2 = Infinity;
      if (wanted && Number.isFinite(sd)) {
        const cam = engine.camera.position;
        for (const pc of wanted.policeCars()) { const d = Math.hypot(pc.pos.x - cam.x, pc.pos.z - cam.z); if (d > sd + 0.5 && d < s2) s2 = d; }
      }
      siren2Gain.gain.setTargetAtTime(paused || !Number.isFinite(s2) ? 0 : 0.08 * Math.pow(Math.max(0, 1 - s2 / 220), 1.6), t, 0.15);
      siren2Lfo.frequency.setTargetAtTime(s2 < 40 ? 2.7 : 0.41, t, 0.3);
      // The nearest train: rumble and clack by distance, and now and then the horn as one comes close.
      const trains = engine.get<System & { nearest(x: number, z: number): { d: number; speed: number; kind: number } }>('trains');
      if (trains) {
        const cam = engine.camera.position, nt = trains.nearest(cam.x, cam.z);
        const k = Number.isFinite(nt.d) ? Math.pow(Math.max(0, 1 - nt.d / 260), 1.8) : 0;
        trainGain.gain.setTargetAtTime(paused ? 0 : 0.16 * k, t, 0.25);
        clackLfo.frequency.setTargetAtTime(Math.max(0.5, nt.speed / 12.5), t, 0.5);
        hornT -= dt;
        if (!paused && nt.d < 90 && nt.kind === 0 && hornT <= 0) { hornT = 25 + Math.random() * 20; trainHorn(Math.max(0.25, 1 - nt.d / 90)); }
      }
      // 最近的一架飞机：1.8 公里内听得见，越近越响、越亮；朝这边飞的啸叫高一些（多普勒）
      const jet = engine.get<System & { nearestJet?(x: number, y: number, z: number): { d: number; thrust: number; closing: number } | null }>('airport')?.nearestJet?.(engine.camera.position.x, engine.camera.position.y, engine.camera.position.z);
      {
        const d = jet?.d ?? Infinity, k = Number.isFinite(d) ? Math.pow(Math.max(0, 1 - d / 1800), 2) : 0;
        const thr = jet?.thrust ?? 0;
        jetGain.gain.setTargetAtTime(paused ? 0 : 0.5 * k * (0.35 + 0.65 * thr), t, 0.15);
        jetLp.frequency.setTargetAtTime(160 + 1500 * k * k, t, 0.2);
        jetWhineGain.gain.setTargetAtTime(0.05 * k * k * thr, t, 0.2);
        jetWhine.frequency.setTargetAtTime(Math.min(6000, 2600 * (0.8 + 0.3 * thr) * 340 / Math.max(200, 340 - (jet?.closing ?? 0))), t, 0.1);
      }
      // 警用直升机，或者玩家自己开的那架（aircraft/：坐在里面最响，旋翼慢下来声音跟着小、跟着慢）
      const air = engine.get<System & { rotorDistance?: number; rotorSpin?: number; propDistance?: number; propThrottle?: number }>('aircraft');
      const own = air?.rotorDistance ?? Infinity, spin = air?.rotorSpin ?? 0;
      const ph = wanted?.heliDistance ?? Infinity;
      const mine = own < ph;
      const hd = Math.min(own, ph);
      const rnear = Number.isFinite(hd) ? Math.pow(Math.max(0, 1 - hd / 420), 1.4) : 0;
      rotorGain.gain.setTargetAtTime(paused || !Number.isFinite(hd) ? 0 : (mine ? 0.3 * spin : 0.22) * rnear, t, 0.2);
      rotorLfo.frequency.setTargetAtTime(mine ? 4 + 8 * spin : 11 + Math.max(0, 1 - hd / 200) * 1.5, t, 0.5);
      // 小飞机的螺旋桨：借发动机那条喷气的嗡嗡声（低一点、随油门）
      const pd = air?.propDistance ?? Infinity;
      if (Number.isFinite(pd) && !(jet && jet.d < pd)) {
        const k = Math.pow(Math.max(0, 1 - pd / 600), 2), thr = air?.propThrottle ?? 0;
        jetGain.gain.setTargetAtTime(paused ? 0 : 0.32 * k * (0.4 + 0.6 * thr), t, 0.15);
        jetLp.frequency.setTargetAtTime(220 + 700 * thr, t, 0.2);
        jetWhineGain.gain.setTargetAtTime(0, t, 0.2);
      }
    },
  };
  engine.add(api);
}
