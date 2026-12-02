import * as THREE from 'three';
import { t } from '../core/I18n';
import type { Engine } from '../core/Engine';
import { CG, groups } from '../core/Physics';
import { Rng } from '../core/Rng';
import type { Actor, NpcVoice, Passer, PeopleApi, PlayerApi, RenderApi, VehicleApi, VoiceApi, VoiceArchetype, VoiceTrigger, WantedApi, CharacterModel } from '../game/Contracts';
import type { TrafficApi } from '../traffic';
import type { Link } from '../traffic/LaneGraph';
import type { Vehicle } from '../vehicle/Vehicle';
import { Gait, jointMatrices, type Action } from '../character/Animator';
import { randomLook, type Look } from '../character/Body';
import { CROWD_CAP } from '../character/Crowd';
import { loadCity } from '../city/Data';
import { SHOP_STRIDE } from '../city/Buildings';
import type { CityStreamer } from '../city/Streamer';
import { voiceOf, type VoiceSpec } from '../character/Voice';
import { installWalkers } from './Walkers';
import { installStrollers } from './Strollers';

import { SIDEWALK } from './Pavement';
import { FAMOUS, busyAt, famousAt } from '../city/Famous';
const GROUND = 0.045;
/** Longest walk across a junction. Wider roads are not crossed at street level (Beijing has underpasses). */
const MAX_CROSS = 26;
/**
 * How many pedestrians live around the camera (inside SPAWN_R). Doubled on 2026-09-25 (「增加路上行人
 * 的数量」): 34 on high left whole blocks empty. They are cheap - the people system took 0.09 ms a
 * frame at 34 and 0.15 ms at 80 (`.scratch/pedcost.mjs`), and the crowd draws in the same 8 calls -
 * so the bound is the look: a hundred inside 100 m reads as a demonstration, not a street. The
 * crowd texture (CROWD_CAP, less the player and a fare) is the hard limit; `?peds=N` overrides. Raised again
 * on 2026-10-11 with HOT_SHARE (below): at the spawn low had one person within 60 m.
 */
const PED_CAP = { low: 36, medium: 60, high: 90 } as const;
/**
 * The share of new passers-by put on a pavement near somewhere people go (an open shop, a bus stop, a subway
 * entrance: `hot`), not anywhere along any pavement (2026-10-11: the caps went 24/44/70 -> 36/60/90 and the crowd
 * 40/80/120 -> 56/100/140; spread evenly the extra people still left the shops' fronts as empty as a ring road's).
 */
const HOT_SHARE = 0.55;
/** A pedestrian steps off the kerb only when nothing would reach the crossing within this long. */
const GAP = 4.5;
/** Spawn and despawn distances from the camera: people further than ~100 m are a few pixels tall. */
const SPAWN_R = 100, DESPAWN_R = 125;
const RUN = 4.3;
/** Scripted people (npc/, missions/) on top of the passers-by: their slots come out of the same room. */
const ACTORS = 40;

/** 路人里带着一件事要求玩家的比例（favours/）：从 `seed` 算，不多抽一次随机数（截图的人群不变）。 */
const asks = (seed: number): boolean => Math.floor(seed * 4096) % 8 === 0;

type Mode = 'walk' | 'wait' | 'flee' | 'knocked' | 'down' | 'getup' | 'lost' | 'call' | 'script';

interface Ped {
  on: boolean;
  /** Where the feet stand: the street (GROUND), or a scripted person's floor (home/: a room upstairs, the terrace). */
  floor: number;
  mode: Mode;
  /** Seconds in the current mode, and how long it may last (wait, down, lost). */
  t: number; hold: number;
  fear: number;
  /** On the pavement of `link`: arc length, side of the road (+1 left of the link), place across the pavement (0 kerb .. 1 wall). */
  link: number; s: number; side: number; frac: number; fracT: number; dir: number;
  /** Walking a straight line (a crossing, or back to the pavement), `road` when it is on the carriageway. */
  cross: boolean; road: boolean; c0x: number; c0z: number; c1x: number; c1z: number; cl: number; ct: number;
  /** Signalised junction and phase this crossing waits for (-1: just looking both ways). */
  waitJ: number; waitPhase: number;
  /** The pavement they stood on before a kerb wait, to step back onto if a car scares them there. */
  backLink: number; backS: number; backDir: number; backSide: number;
  pos: THREE.Vector3; prev: THREE.Vector3; vel: THREE.Vector3; vy: number;
  yaw: number; want: number; pace: number; cur: number; moved: number;
  gait: Gait; look: Look; seed: number;
  /** Saw something: phones the police once they have stopped running. */
  willCall: boolean;
  /** A scripted person's handle (spawnActor), or null for a passer-by. */
  actor: ActorImpl | null;
  /** A gesture over the walk (a cheer, a chat with the player) and its clock, or null. */
  gest: Action | null; gestT: number; gestFor: number;
  /** Turned to face this way while chatting (NaN: no). */
  faceYaw: number;
  /** The archetype they speak as when it is not the one their look gives (a carjacked driver, a rider). */
  voiceArch: VoiceArchetype | null;
  /** 有事要求玩家（八个里一个，favours/）；`note` 给 favours/ 记这个人打过招呼、指过路没有。走到跟前换了人就清掉。 */
  ask: boolean; note: number;
  /** 别的模块看到的这个路人（`PeopleApi.passersNear`、`talk`）。 */
  view: Passer;
}

/** What a scripted person is told to do (people/ moves it in `stepPed`). */
interface ActorImpl extends Actor {
  p: Ped;
  pts: number[]; ptI: number; speed: number; faceTo: number; gesture: Action | null; gestureT: number; seat: number;
  pup: { x: number; z: number; yaw: number; speed: number } | null;
  arrivedF: boolean; hitsN: number; aliveF: boolean; voiceS: VoiceSpec;
}

const jointTmp = Array.from({ length: 17 }, () => new THREE.Matrix4());
const wrap = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

/**
 * Pedestrians on the pavements of the drivable network, spawned around the camera. They walk the
 * pavement lines, cross at junctions (with the parallel green at signalised ones), idle, run from
 * fast cars and horns, and get knocked flying by cars (then lie, get up and run). Kinematic: no
 * Rapier bodies, only a ray to stop a flying body at walls. Drawn through the player's crowd.
 * Emits `people:hit` { x, z, speed, byPlayer } for the wanted level.
 */
export async function install(engine: Engine): Promise<void> {
  const tr = engine.get<TrafficApi>('traffic');
  const pl = engine.get<PlayerApi>('player');
  if (!tr || !pl) return;
  const g = tr.graph, sig = tr.signals;
  // The crowd also draws the player and a taxi fare.
  const q = new URLSearchParams(location.search);
  const room = CROWD_CAP[engine.quality.tier] - 2 - tr.riderCap;   // the player, a taxi fare and the scooter riders share the crowd
  const cap = q.has('nopeople') ? 0 : Math.min(room, q.has('peds') ? Math.max(0, Number(q.get('peds')) || 0) : PED_CAP[engine.quality.tier]);
  const rng = new Rng(9001);
  const rnd = () => rng.next();
  const wallGroups = groups(CG.PED, CG.WORLD);
  const flyGroups = groups(CG.WORLD, CG.WORLD | CG.CAR);

  // Links ending at each node (LaneGraph keeps the ones leaving it).
  const inn: number[][] = g.out.map(() => []);
  for (const l of g.links) inn[l.to].push(l.id);
  // Nobody walks an interchange's decks and ramps (they have parapets, not pavements).
  /**
   * 胡同里有人（2026-11-10，docs/street-level-design.md B3）：行人原来只走有人行道的路，而胡同是 service / living_street，
   * 步行街是 pedestrian，没有人行道——名字带「胡同」的路约 190 公里，近六成一个行人都没有（帽儿胡同 60 米内 0 人）。
   * 二环以内（build.mjs 的 old 框）和名字像胡同的这三类路现在也走人：没有人行道，贴着路边走在路面上（`latOf`）。
   */
  const LANE_CLS = new Set(['service', 'living_street', 'pedestrian']);
  const laneWalk = new Int8Array(g.links.length).fill(-1);
  const isLane = (l: Link): boolean => {
    let v = laneWalk[l.id];
    if (v < 0) {
      const x = l.pts[0], z = l.pts[1];
      v = laneWalk[l.id] = LANE_CLS.has(l.cls) && l.hmax <= 0.3 && l.hw >= 1.4
        && ((x > -4650 && x < 2850 && z > -4350 && z < 4850) || /胡同|[巷条]$|斜街|夹道/.test(l.name ?? '')) ? 1 : 0;
    }
    return v === 1;
  };
  /** A lane's walkers keep this far inside its edge (frac 0..1 of a strip 0.8 m wide). */
  const LANE_W = 1;
  const walkW = (l: Link) => l.hmax > 0.3 ? 0 : SIDEWALK[l.cls] ?? (isLane(l) ? LANE_W : 0);
  /** How far from the road's middle someone walking at `frac` is: on the pavement beyond the kerb, or in a lane, along its edge. */
  const latOf = (l: Link, frac: number, w: number) => (isLane(l) ? Math.max(0.35, l.hw - 0.35 - frac * 0.8) : l.hw + inFrom(l, frac, w));
  const edgeOf = (id: number) => { const r = g.links[id].rev; return r >= 0 ? Math.min(id, r) : id; };
  /** How far short of `node` the pavement of `l` stops: the widest other road there plus the kerb; 0 where the road just continues. */
  const kerbAt = (l: Link, node: number): number => {
    const mine = edgeOf(l.id);
    let hw = 0, first = -1, many = false;
    const look = (c: number) => {
      const e = edgeOf(c);
      if (e === mine) return;
      if (first < 0) first = e; else if (e !== first) many = true;
      hw = Math.max(hw, g.links[c].hw);
    };
    for (const c of g.out[node]) look(c);
    for (const c of inn[node]) look(c);
    return many ? hw + 1.2 : 0;
  };
  const kerb = new Float32Array(g.links.length * 2).fill(-1);
  const span = { a: 0, b: 0, ka: 0, kb: 0 };
  const spanOf = (l: Link) => {
    if (kerb[l.id * 2] < 0) { kerb[l.id * 2] = kerbAt(l, l.from); kerb[l.id * 2 + 1] = kerbAt(l, l.to); }
    let a = kerb[l.id * 2], b = l.len - kerb[l.id * 2 + 1];
    if (a > b) a = b = l.len / 2;
    span.a = a; span.b = b; span.ka = kerb[l.id * 2]; span.kb = kerb[l.id * 2 + 1];
    return span;
  };
  /** How far in from the kerb someone walking at `frac` of the pavement is: clear of cars parked half up on it. */
  const inFrom = (l: Link, frac: number, w: number) => Math.max(frac * w, l.parkOut ? l.parkOut + 0.4 : 0);
  const offOf = (l: Link, p: Ped) => p.side * latOf(l, p.frac, walkW(l));

  const peds: Ped[] = Array.from({ length: cap }, () => ({
    on: false, floor: GROUND, mode: 'walk' as Mode, t: 0, hold: 0, fear: 0,
    link: 0, s: 0, side: 1, frac: 0.5, fracT: 0.5, dir: 1,
    cross: false, road: false, c0x: 0, c0z: 0, c1x: 0, c1z: 0, cl: 1, ct: 0,
    waitJ: -1, waitPhase: 0, backLink: 0, backS: 0, backDir: 1, backSide: 1,
    pos: new THREE.Vector3(), prev: new THREE.Vector3(), vel: new THREE.Vector3(), vy: 0,
    yaw: 0, want: 0, pace: 1.3, cur: 1.3, moved: 0,
    gait: new Gait(), look: randomLook(rnd), seed: rnd(), willCall: false,
    actor: null, gest: null, gestT: 0, gestFor: 0, faceYaw: NaN, voiceArch: null, ask: false, note: 0, view: null as unknown as Passer,
  }));
  // Actor slots after the passers-by: a scripted person always gets one (and passers-by thin out).
  const actorSlots: Ped[] = Array.from({ length: q.has('nopeople') ? 0 : ACTORS }, () => ({ on: false, floor: GROUND, mode: 'script' as Mode, t: 0, hold: 0, fear: 0,
    link: 0, s: 0, side: 1, frac: 0.5, fracT: 0.5, dir: 1, cross: false, road: false, c0x: 0, c0z: 0, c1x: 0, c1z: 0, cl: 1, ct: 0,
    waitJ: -1, waitPhase: 0, backLink: 0, backS: 0, backDir: 1, backSide: 1,
    pos: new THREE.Vector3(), prev: new THREE.Vector3(), vel: new THREE.Vector3(), vy: 0, yaw: 0, want: 0, pace: 1.3, cur: 0, moved: 0,
    gait: new Gait(), look: randomLook(rnd), seed: rnd(), willCall: false, actor: null, gest: null, gestT: 0, gestFor: 0, faceYaw: NaN, voiceArch: null,
    ask: false, note: 0, view: null as unknown as Passer }));
  const all: Ped[] = [...actorSlots, ...peds];
  let actorsOn = 0;
  let active = 0, spawnT = 0, frame = 0;
  const road: THREE.Vector3[] = [];
  const at = { x: 0, z: 0, dx: 0, dz: 0 }, at2 = { x: 0, z: 0, dx: 0, dz: 0 };
  const camDir = new THREE.Vector3(), draw = new THREE.Vector3();
  const vehicle = () => engine.get<VehicleApi>('vehicle')!;

  const place = (p: Ped) => {
    const l = g.links[p.link];
    g.at(l, p.s, offOf(l, p), at);
    p.pos.set(at.x, GROUND, at.z);
    p.want = Math.atan2(at.dx * p.dir, at.dz * p.dir);
  };

  /** End of the pavement: pick the next one at this node (short hops preferred) and walk over to it. */
  const arrive = (p: Ped) => {
    const l = g.links[p.link];
    const node = p.dir > 0 ? l.to : l.from;
    const sp = spanOf(l), atJunction = (p.dir > 0 ? sp.kb : sp.ka) > 0;
    g.at(l, p.s, offOf(l, p), at);
    const ex = at.x, ez = at.z, mine = edgeOf(l.id);
    const hx = at.dx * p.dir, hz = at.dz * p.dir;   // the way they were walking
    let bestScore = -Infinity, bl = -1, bs = 0, bdir = 1, bside = 1, bx = 0, bz = 0, bd = 0;
    const tryLink = (c: number, dir: number) => {
      const o = g.links[c], w = walkW(o);
      if (!w || o.len < 4 || edgeOf(c) === mine) return;
      const so = spanOf(o), s = dir > 0 ? so.a : so.b;
      for (let k = 0; k < (o.oneway ? 1 : 2); k++) {
        const side = o.oneway || k === 1 ? -1 : 1;
        g.at(o, s, side * latOf(o, p.frac, w), at2);
        const d = Math.hypot(at2.x - ex, at2.z - ez);
        if (d > MAX_CROSS) continue;
        // Walking on around the corner beats crossing, and a short crossing beats a long diagonal
        // one: with distance barely counted, people used to strike out across the middle of a
        // junction because the next kerb was picked almost at random.
        const straight = hx * at2.dx * dir + hz * at2.dz * dir;
        const score = (d < 1.5 ? 2.4 : 0) - d * 0.45 + straight * 0.9 + rnd() * 0.7;
        if (score > bestScore) { bestScore = score; bl = c; bs = s; bdir = dir; bside = side; bx = at2.x; bz = at2.z; bd = d; }
      }
    };
    for (const c of g.out[node]) tryLink(c, 1);
    for (const c of inn[node]) tryLink(c, -1);
    if (bl < 0) { p.dir = -p.dir; return; }   // dead end, or only roads too wide to cross: turn back
    p.backLink = p.link; p.backS = p.s; p.backDir = p.dir; p.backSide = p.side;
    p.link = bl; p.s = bs; p.dir = bdir; p.side = bside;
    if (bd < 1) return;
    p.cross = true; p.road = atJunction;
    p.c0x = ex; p.c0z = ez; p.c1x = bx; p.c1z = bz; p.cl = bd; p.ct = 0;
    if (!atJunction) return;
    const j = sig.junctionOf(node);
    // Someone running from a car still stops at a red: before, a fleeing pedestrian sprinted
    // straight over any kerb they reached. Only an unlit corner is run across.
    if (p.mode !== 'walk' && !(p.mode === 'flee' && j >= 0)) return;
    // At the kerb: wait for the green of the traffic running alongside, or (unlit) for a gap in it.
    // Where there is no light, `hold` is the point at which a Beijing pedestrian gives up and goes
    // anyway (drivers brake for anyone in the road, see `inRoad`). At a light it is a full cycle
    // and more, which every phase's green comes round inside: nobody crosses on red.
    p.mode = 'wait'; p.t = 0; p.fear = 0; p.waitJ = j; p.hold = j >= 0 ? sig.cycleOf(j) + 10 : 22;
    p.waitPhase = j >= 0 ? sig.phaseAlong(j, bx - ex, bz - ez) : 0;
    p.want = Math.atan2(bx - ex, bz - ez);
  };

  /** Give up a crossing they are waiting at the kerb for, and stand back on the pavement they came along. */
  const stepBack = (p: Ped) => {
    p.link = p.backLink; p.s = p.backS; p.side = p.backSide;
    p.dir = -p.backDir;   // away from the junction, or they would be straight back at the kerb
    p.cross = false; p.road = false;
    p.fracT = 0.92;
  };

  /** Back to the nearest pavement after a fall; `lost` if there is none nearby. */
  const reattach = (p: Ped) => {
    p.waitJ = -1;
    let bd = 40, bl = -1, bs = 0, bside = 1;
    for (const id of g.near(p.pos.x, p.pos.z, 40)) {
      const l = g.links[id], w = walkW(l);
      if (!w || (l.rev >= 0 && l.rev < id)) continue;
      for (let k = 1; k < l.cum.length; k++) {
        const ax = l.pts[k * 2 - 2], az = l.pts[k * 2 - 1], vx = l.pts[k * 2] - ax, vz = l.pts[k * 2 + 1] - az;
        const L2 = vx * vx + vz * vz || 1, L = Math.sqrt(L2);
        const u = Math.max(0, Math.min(1, ((p.pos.x - ax) * vx + (p.pos.z - az) * vz) / L2));
        const cx = ax + vx * u, cz = az + vz * u;
        const lat = ((p.pos.x - cx) * vz - (p.pos.z - cz) * vx) / L;
        const side = l.oneway ? -1 : lat >= 0 ? 1 : -1;
        const s = l.cum[k - 1] + u * L;
        g.at(l, s, side * latOf(l, p.frac, w), at2);
        const d = Math.hypot(at2.x - p.pos.x, at2.z - p.pos.z);
        if (d < bd) { bd = d; bl = id; bs = s; bside = side; }
      }
    }
    if (bl < 0) { p.mode = 'lost'; p.t = 0; p.hold = 20; return; }
    const l = g.links[bl], sp = spanOf(l);
    p.link = bl; p.s = Math.max(sp.a, Math.min(sp.b, bs)); p.side = bside; p.dir = rnd() < 0.5 ? 1 : -1;
    g.at(l, p.s, offOf(l, p), at2);
    p.cross = true; p.road = true; p.c0x = p.pos.x; p.c0z = p.pos.z; p.c1x = at2.x; p.c1z = at2.z;
    p.cl = Math.max(0.05, Math.hypot(at2.x - p.pos.x, at2.z - p.pos.z)); p.ct = 0;
    p.mode = 'flee'; p.fear = 4 + rnd() * 3; p.cur = 0; p.pos.y = GROUND;
  };

  const calm = (p: Ped) => p.mode === 'walk' || p.mode === 'wait' || p.mode === 'flee' || p.mode === 'script';

  /** Run from a threat at (fx, fz): along the pavement away from it (or on across the road). */
  const scare = (p: Ped, fx: number, fz: number, secs: number, byPlayer = false) => {
    if (p.actor) return;   // a scripted person does what its owner says
    // Scared mid-call: the call is dropped (no report), the line with it.
    if (p.mode === 'call') { p.mode = 'walk'; p.t = 0; voiceOfPed(p)?.stop(); }
    if (!calm(p)) return;
    if (byPlayer && rnd() < 0.35) shout(p, 'scare');
    // Waiting at the kerb they are already on the crossing's line, so fleeing used to mean
    // sprinting over it - on red, in front of the car that scared them, and every car passing in
    // the near lane is inside the scare zone. Jump back from the kerb instead.
    if (p.mode === 'wait' && p.cross) stepBack(p);
    else if (p.mode !== 'flee' && !p.cross) {
      g.at(g.links[p.link], p.s, 0, at2);
      p.dir = (p.pos.x - fx) * at2.dx + (p.pos.z - fz) * at2.dz >= 0 ? 1 : -1;
      p.fracT = 0.92;   // away from the kerb
    }
    if (p.mode === 'wait' && !p.cross) p.mode = 'walk';
    p.mode = 'flee'; p.fear = Math.max(p.fear, secs);
  };

  /** A line over someone's head, rate-limited so a crowd does not wallpaper the screen. */
  let shoutT = 0;
  const SHOUT_TRIGGER: Record<'hit' | 'shove' | 'scare' | 'call', VoiceTrigger> = { hit: 'hit', shove: 'bumped', scare: 'near_miss', call: 'police_call' };
  const shout = (p: Ped, kind: 'hit' | 'shove' | 'scare' | 'call', onDone?: (completed: boolean) => void): boolean => {
    // A scare is background chatter and waits its turn; being hit is always said.
    if (shoutT > 0 && kind === 'scare') return false;
    shoutT = kind === 'scare' ? 0.9 : 0.25;
    // A recorded bark in their archetype's voice (voice/) when there is one; else the old line and voice.
    if (bark2(p, SHOUT_TRIGGER[kind], onDone)) return true;
    const text = kind === 'call' ? t('shout.call') : t(`shout.${kind}${1 + Math.floor(rnd() * 3)}` as 'shout.hit1');
    speak(p, text, 2.2);
    return false;
  };
  /** The story is talking (VoiceApi.hushed): passers-by say nothing, out loud or in a bubble; scripted actors still do. */
  const hushed = (p: Ped) => !p.actor && !!engine.get<VoiceApi>('voices')?.hushed;
  /** Their voice (voice/): passers-by only, the archetype from their look unless they were given one. */
  const voiceOfPed = (p: Ped): NpcVoice | null => {
    const vs = engine.get<VoiceApi>('voices');
    if (!vs?.ready || p.actor) return null;
    const arch = p.voiceArch ?? vs.archetypeFor(p.look, p.seed, p.pos.x, p.pos.z);
    return vs.npc(p, arch, p.pos, { sex: (p.look.fem ?? 0) > 0.5 ? 'f' : 'm', seed: p.seed });
  };
  /** A recorded line for this event, with its text in a bubble over them. True when it is said. */
  const bark2 = (p: Ped, trigger: VoiceTrigger, onDone?: (completed: boolean) => void): boolean => {
    if (hushed(p)) return false;
    const text = voiceOfPed(p)?.say(trigger, onDone);
    if (!text) return false;
    engine.events.emit('people:shout', { x: p.pos.x, z: p.pos.z, text, follow: p.pos, secs: Math.min(3.5, 1.2 + text.length * 0.12) });
    return true;
  };
  /** A line over their head that follows them, in their own voice. */
  const speak = (p: Ped, text: string, secs: number, name?: string) => {
    if (hushed(p)) return;
    engine.events.emit('people:shout', { x: p.pos.x, z: p.pos.z, text, follow: p.pos, name, secs });
    engine.events.emit('npc:voice', { text, voice: p.actor?.voice ?? voiceOf(p.look, p.seed), x: p.pos.x, z: p.pos.z, id: p.actor ? `actor${actorSlots.indexOf(p)}` : undefined });
  };

  /**
   * Somebody saw that (a hit, a carjacking): the nearest walker within 30 m stops, pulls out a
   * phone and dials; `people:report` fires after the call unless they are knocked or scared off
   * first - so the player can still shut a witness up, which is very much the game.
   */
  const witness = (x: number, z: number) => {
    let best: Ped | null = null, bd = 40 * 40;
    for (const q of peds) {
      if (!q.on || !(q.mode === 'walk' || q.mode === 'wait' || q.mode === 'flee') || q.cross || q.willCall) continue;
      const dx = q.pos.x - x, dz = q.pos.z - z, d2 = dx * dx + dz * dz;
      if (d2 < bd && d2 > 4) { bd = d2; best = q; }
    }
    if (!best) return;
    if (best.mode === 'flee') { best.willCall = true; return; }   // once they have run clear
    startCall(best, x, z);
  };

  const startCall = (p: Ped, x: number, z: number) => {
    p.mode = 'call'; p.t = 0; p.hold = 3.5 + rnd() * 1.5; p.willCall = false; p.cross = false;
    p.want = Math.atan2(x - p.pos.x, z - p.pos.z);
    // Said out loud (voice/): the report goes in when the line ends - played out, or drowned by a louder
    // speaker while they are still on the phone; knocked or scared off it first, no report. The timer stays
    // as a backstop (and is the whole call when nothing is said).
    const seed = p.seed;
    if (shout(p, 'call', () => { if (p.on && p.mode === 'call' && p.seed === seed) endCall(p); })) p.hold = 15;
  };
  const endCall = (p: Ped) => { p.mode = 'walk'; p.t = 0; engine.events.emit('people:report', { x: p.pos.x, z: p.pos.z }); };

  const knock = (p: Ped, vx: number, vz: number, byPlayer: boolean, quiet = false) => {
    const speed = Math.hypot(vx, vz);
    p.mode = 'knocked'; p.t = 0; p.cross = false; p.willCall = false; p.gest = null;
    p.vel.set(vx, 0, vz); p.vy = Math.max(quiet ? 1.2 : 2.2, speed * 0.3);
    p.want = p.yaw = Math.atan2(-vx, -vz);   // face what hit them, fly backwards
    if (p.actor) p.actor.hitsN++;
    if (byPlayer && !p.actor) shout(p, speed > 4 ? 'hit' : 'shove');
    if (quiet) return;
    engine.events.emit('people:hit', { x: p.pos.x, z: p.pos.z, speed, byPlayer, fair: p.actor?.fair });
    for (const q of peds) {
      if (!q.on || q === p) continue;
      const dx = q.pos.x - p.pos.x, dz = q.pos.z - p.pos.z;
      if (dx * dx + dz * dz < 26 * 26) scare(q, p.pos.x, p.pos.z, 4 + rnd() * 3);
    }
  };

  /** Cars sweep people out of their footprint. */
  const carHits = (car: Vehicle, byPlayer: boolean) => {
    if (car.speed < 2.5) return;
    for (const p of all) {
      if (!p.on || p.mode === 'knocked') continue;
      const dx = p.pos.x - car.pos.x, dz = p.pos.z - car.pos.z;
      if (dx * dx + dz * dz > 9) continue;
      const lx = dx * car.left.x + dz * car.left.z, lz = dx * car.fwd.x + dz * car.fwd.z, dy = p.pos.y - car.pos.y;
      // A thief or a scammer (`fair`) goes over when a car brushes past them at the kerb, not only when
      // it drives right through them (the pavement's trees and posts stop a car mounting it).
      const reach = p.actor?.fair ? 1.9 : 1.1;
      if (Math.abs(lx) > reach || Math.abs(lz) > 2.45 || dy < -1.6 || dy > 1) continue;
      if ((p.mode === 'down' || p.mode === 'getup') && car.speed < 4) continue;
      const side = Math.sign(lx) || 1;
      knock(p, car.vel.x * 0.85 + car.left.x * side * 2.2, car.vel.z * 0.85 + car.left.z * side * 2.2, byPlayer);
      if (byPlayer) {
        // A person weighs something: the car loses a little speed and the player feels it.
        const m = 55;
        car.body.applyImpulse({ x: -car.vel.x * m, y: 0, z: -car.vel.z * m }, true);
        engine.events.emit('vehicle:impact', { strength: Math.min(4, car.speed * 0.22), point: [p.pos.x, p.pos.y + 1, p.pos.z] });
      }
    }
  };

  const trySpawn = (burst: boolean) => {
    const p = peds.find((q) => !q.on);
    if (!p) return;
    const cam = engine.camera.position;
    const ids = g.near(cam.x, cam.z, SPAWN_R);
    if (!ids.length) return;
    for (let attempt = 0; attempt < 8; attempt++) {
      // near somewhere people go: the pavement of a road beside it, a few metres either way
      const h = hot.length && rnd() < hotShare ? Math.floor(rnd() * hot.length / 2) * 2 : -1;
      const near = h >= 0 ? g.near(hot[h], hot[h + 1], 24) : ids;
      if (!near.length) continue;
      const l = g.links[near[Math.floor(rnd() * near.length)]];
      const w = walkW(l);
      if (!w || l.len < 8 || (l.rev >= 0 && l.rev < l.id)) continue;
      if (h < 0 && rnd() > (isLane(l) ? 2.4 : w) / 4.5) continue;   // busier on the big roads (a hutong counts as a middling one)
      const sp = spanOf(l);
      p.link = l.id; p.s = sp.a + rnd() * (sp.b - sp.a);
      p.side = l.oneway ? -1 : rnd() < 0.5 ? 1 : -1; p.dir = rnd() < 0.5 ? 1 : -1;
      if (h >= 0) {
        const pr = g.project(l, hot[h], hot[h + 1], l.len / 2);
        if (pr.d > 30) continue;
        p.s = Math.max(sp.a, Math.min(sp.b, pr.s + (rnd() - 0.5) * 16));
        g.at(l, p.s, 0, at);
        if (!l.oneway) p.side = (hot[h] - at.x) * at.dz - (hot[h + 1] - at.z) * at.dx > 0 ? 1 : -1;   // the side it is on (left of travel is (dz, -dx))
      }
      p.frac = p.fracT = 0.3 + rnd() * 0.6;
      g.at(l, p.s, offOf(l, p), at);
      const dx = at.x - cam.x, dz = at.z - cam.z, d = Math.hypot(dx, dz);
      if (d < 12 || d > SPAWN_R) continue;
      engine.camera.getWorldDirection(camDir);
      if (!burst && d < 55 && (dx * camDir.x + dz * camDir.z) / d > 0.25) continue;   // no popping in view up close
      p.on = true; p.mode = 'walk'; p.t = 0; p.fear = 0; p.cross = false; p.road = false;
      p.pace = 1.05 + rnd() * 0.55; p.cur = p.pace; p.moved = p.pace;
      place(p); p.prev.copy(p.pos); p.yaw = p.want;
      const nl = randomLook(rnd); p.look = nl; p.seed = rnd(); p.voiceArch = null;
      p.ask = asks(p.seed); p.note = 0;
      active++;
      return;
    }
  };
  const despawn = (p: Ped) => { p.on = false; active--; };
  /** Where people go near the camera: [x, z, ...] of open shops, bus shelters and subway entrances, every 2 s. */
  let hot: number[] = [], hotT = 0, kiosks: number[][] = [], hotShare = HOT_SHARE;
  void loadCity<{ e: number[][] }>('entrances.json').then((e) => { kiosks = e.e; }).catch(() => {});
  const hour = () => engine.get<RenderApi>('render')?.timeOfDay ?? 15;
  const refreshHot = () => {
    const streamer = (engine.get('world') as unknown as { streamer?: CityStreamer } | undefined)?.streamer, cam = engine.camera.position;
    const out: number[] = [];
    if (streamer) {
      const sh = streamer.sheltersNear(cam.x, cam.z, SPAWN_R);
      for (let i = 0; i < sh.length; i += 2) out.push(sh[i], sh[i + 1], sh[i], sh[i + 1]);   // a stop counts twice
      for (const list of streamer.shops.values()) for (let i = 0; i < list.length; i += SHOP_STRIDE) {
        if (list[i + 7] & 1 || list[i + 6] < 0) continue;
        const dx = list[i] - cam.x, dz = list[i + 1] - cam.z;
        if (dx * dx + dz * dz >= SPAWN_R * SPAWN_R) continue;
        out.push(list[i], list[i + 1]);
        // 名片街的店（city/Famous.ts，单位标志 8）：按这条街这个钟点有多热闹，再多算两到四回
        if (list[i + 7] & 8) { const f = famousAt(list[i], list[i + 1]); const k = f ? Math.round(1 + 3 * busyAt(FAMOUS[f - 1], hour())) : 0; for (let j = 0; j < k; j++) out.push(list[i], list[i + 1]); }
      }
    }
    for (const e of kiosks) if (Math.hypot(e[0] - cam.x, e[1] - cam.z) < SPAWN_R) out.push(e[0], e[1], e[0], e[1], e[0], e[1]);   // a subway entrance thrice
    hot = out;
    // 镜头在名片街上：新来的路人八成多往热点（主要是这条街的店门口）去，人都聚到街上来
    hotShare = famousAt(cam.x, cam.z, 40) ? 0.85 : HOT_SHARE;
  };

  /** Cars near the camera, gathered once a step: x, z, vx, vz, speed. */
  const threats = new Float32Array(96 * 5);
  let threatN = 0;
  const pushThreat = (c: Vehicle) => {
    if (threatN >= 96 || c.speed < 1.5) return;
    const cam = engine.camera.position;
    if (Math.hypot(c.pos.x - cam.x, c.pos.z - cam.z) > 150) return;
    const i = threatN * 5;
    threats[i] = c.pos.x; threats[i + 1] = c.pos.z; threats[i + 2] = c.vel.x; threats[i + 3] = c.vel.z; threats[i + 4] = c.speed;
    threatN++;
  };

  /** Nothing on the road would reach this crossing within GAP seconds. */
  const clearToCross = (p: Ped): boolean => {
    const vx = p.c1x - p.c0x, vz = p.c1z - p.c0z, L2 = vx * vx + vz * vz || 1;
    for (let i = 0; i < threatN; i++) {
      const cx = threats[i * 5], cz = threats[i * 5 + 1];
      const u = Math.max(0, Math.min(1, ((cx - p.c0x) * vx + (cz - p.c0z) * vz) / L2));
      const dx = p.c0x + vx * u - cx, dz = p.c0z + vz * u - cz, d = Math.hypot(dx, dz);
      if (d > 70) continue;
      const closing = (dx * threats[i * 5 + 2] + dz * threats[i * 5 + 3]) / (d || 1);
      if (closing > 1 && d / closing < GAP) return false;
    }
    return true;
  };

  /** Standing on a carriageway rather than a pavement (diagnostics only: it walks nearby links). */
  const onCarriageway = (x: number, z: number): boolean => {
    for (const id of g.near(x, z, 24)) {
      const l = g.links[id];
      if (l.rev >= 0 && l.rev < id) continue;
      for (let k = 1; k < l.cum.length; k++) {
        const ax = l.pts[k * 2 - 2], az = l.pts[k * 2 - 1], bx = l.pts[k * 2] - ax, bz = l.pts[k * 2 + 1] - az;
        const L2 = bx * bx + bz * bz || 1;
        const u = Math.max(0, Math.min(1, ((x - ax) * bx + (z - az) * bz) / L2));
        if (Math.hypot(ax + bx * u - x, az + bz * u - z) < l.hw - 0.2) return true;
      }
    }
    return false;
  };

  /** A scripted person: along its points at its speed, else standing (facing where it was told). */
  const stepActor = (p: Ped, dt: number) => {
    const a = p.actor!;
    a.gestureT += dt;
    // moved by its owner (combat/): where it is told, facing as told at once
    if (a.pup) { p.pos.x = a.pup.x; p.pos.z = a.pup.z; p.pos.y = p.floor; p.yaw = p.want = a.pup.yaw; p.cur = p.moved = a.pup.speed; return; }
    let moving = false;
    if (a.ptI * 2 < a.pts.length) {
      let step = a.speed * dt;
      while (step > 0 && a.ptI * 2 < a.pts.length) {
        const tx = a.pts[a.ptI * 2], tz = a.pts[a.ptI * 2 + 1], dx = tx - p.pos.x, dz = tz - p.pos.z, d = Math.hypot(dx, dz);
        if (d > 0.05) p.want = Math.atan2(dx, dz);
        if (d <= step) { p.pos.x = tx; p.pos.z = tz; step -= d; a.ptI++; if (a.ptI * 2 >= a.pts.length) a.arrivedF = true; }
        else { p.pos.x += dx / d * step; p.pos.z += dz / d * step; step = 0; }
      }
      moving = !a.arrivedF;
    }
    if (!moving && Number.isFinite(a.faceTo)) p.want = a.faceTo;
    p.cur = moving ? a.speed : 0;
    p.pos.y = p.floor;
    p.moved = p.cur;
  };

  class Act implements ActorImpl {
    pts: number[] = []; ptI = 0; speed = 0; faceTo = NaN; gesture: Action | null = null; gestureT = 0; seat = 0.46;
    arrivedF = true; hitsN = 0; aliveF = true; voiceS: VoiceSpec; fair = false; downFor = NaN;
    model: CharacterModel | null = null;
    pup: { x: number; z: number; yaw: number; speed: number } | null = null;
    puppet(q: { x: number; z: number; yaw: number; speed: number } | null) { this.pup = q ? { ...q } : null; }
    constructor(public p: Ped) { this.voiceS = voiceOf(p.look, p.seed); }
    get alive() { return this.aliveF; }
    get pos() { return this.p.pos; }
    get yaw() { return this.p.yaw; }
    get look() { return this.p.look; }
    get voice() { return this.voiceS; }
    get state(): 'script' | 'down' { return this.p.mode === 'script' ? 'script' : 'down'; }
    get hits() { return this.hitsN; }
    get arrived() { return this.arrivedF; }
    goTo(x: number, z: number, speed: number) { this.follow([x, z], speed); }
    follow(pts: ArrayLike<number>, speed: number) { this.pts = Array.from(pts); this.ptI = 0; this.speed = speed; this.arrivedF = this.pts.length < 2; this.faceTo = NaN; }
    stop() { this.pts = []; this.ptI = 0; this.arrivedF = true; }
    face(x: number, z: number) { this.faceTo = Math.atan2(x - this.p.pos.x, z - this.p.pos.z); }
    act(a: Action | null, o?: { t?: number; seat?: number }) {
      if (a !== this.gesture) { this.gesture = a; this.gestureT = 0; }
      if (o?.t !== undefined) this.gestureT = o.t;
      if (o?.seat !== undefined) this.seat = o.seat;
    }
    joint(j: number, out: THREE.Matrix4) { jointMatrices(this.p.pos, this.p.yaw, this.p.gait, jointTmp); out.copy(jointTmp[j]); }
    say(text: string, secs = 2.8, name?: string) { if (this.aliveF) speak(this.p, text, secs, name); }
    fall(vx: number, vz: number) { if (this.aliveF && this.p.mode === 'script') knock(this.p, vx, vz, false, true); }
    getUp() { if (this.p.mode === 'down') this.p.hold = 0; }
    release(how: 'walk' | 'flee' | 'vanish' = 'walk') {
      if (!this.aliveF) return;
      const p = this.p;
      this.aliveF = false; p.on = false; p.actor = null; actorsOn--;
      this.model?.hide(); this.model = null;
      if (how === 'vanish') return;
      // An ordinary passer-by from here: a pedestrian slot takes over (the farthest one if all are out).
      let q = peds.find((r) => !r.on);
      if (q) active++;
      else { let bd = -1; const cam = engine.camera.position; for (const r of peds) { const d = Math.hypot(r.pos.x - cam.x, r.pos.z - cam.z); if (d > bd) { bd = d; q = r; } } }
      if (!q) return;
      const g0 = q.gait; q.gait = p.gait; p.gait = g0;
      q.on = true; q.look = p.look; q.seed = p.seed; q.pos.copy(p.pos); q.floor = GROUND; q.prev.copy(p.prev); q.yaw = p.yaw; q.want = p.yaw;
      q.vel.set(0, 0, 0); q.vy = 0; q.cross = false; q.willCall = false; q.gest = null; q.faceYaw = NaN; q.pace = 1.2 + rnd() * 0.4; q.frac = q.fracT = 0.5;
      q.ask = false; q.note = 0;
      if (p.mode !== 'script') { q.mode = p.mode; q.t = p.t; q.hold = p.hold; q.vel.copy(p.vel); q.vy = p.vy; return; }   // still down: gets up as a passer-by
      reattach(q);
      if (q.mode === 'flee') { q.fear = how === 'flee' ? 6 + rnd() * 3 : 0.01; q.cur = how === 'flee' ? RUN : q.pace; }
    }
  }

  const spawnActor = (x: number, z: number, opts?: { look?: Look; yaw?: number; seed?: number; y?: number }): Actor | null => {
    const p = actorSlots.find((r) => !r.on);
    if (!p) return null;
    p.on = true; p.mode = 'script'; p.t = 0; p.hold = 0; p.cross = false; p.road = false; p.willCall = false; p.gest = null; p.faceYaw = NaN;
    p.floor = opts?.y ?? GROUND;
    p.pos.set(x, p.floor, z); p.prev.copy(p.pos); p.vel.set(0, 0, 0); p.vy = 0; p.cur = 0; p.moved = 0;
    p.yaw = p.want = opts?.yaw ?? 0;
    p.look = opts?.look ?? randomLook(rnd); p.seed = opts?.seed ?? rnd();
    const a = new Act(p);
    p.actor = a; actorsOn++;
    // Room in the crowd: the farthest passer-by out of view makes way.
    if (active > cap - actorsOn) {
      const cam = engine.camera.position;
      engine.camera.getWorldDirection(camDir);
      let far: Ped | null = null, bd = 30;
      for (const r of peds) { if (!r.on) continue; const dx = r.pos.x - cam.x, dz = r.pos.z - cam.z, d = Math.hypot(dx, dz); if (d > bd && (dx * camDir.x + dz * camDir.z) / d < 0.3) { bd = d; far = r; } }
      if (far) despawn(far);
    }
    return a;
  };

  /** A gesture over the walk for `secs` (a passer-by cheering the player, pointing them out). */
  const gesture = (p: Ped, a: Action, secs: number) => { p.gest = a; p.gestT = 0; p.gestFor = secs; };

  /**
   * 别的模块看到的路人（2026-11-11，favours/）：站住、说话、收编成脚本人物。每个槽一个，槽换了人还是这个对象，所以
   * 拿到手只能当帧用，不能留着。
   */
  const viewOf = (p: Ped): Passer => ({
    get alive() { return p.on && !p.actor && (p.mode === 'walk' || p.mode === 'wait') && !p.cross; },
    get pos() { return p.pos; },
    get look() { return p.look; },
    get voice() { return voiceOf(p.look, p.seed); },
    get ask() { return p.ask; }, set ask(v: boolean) { p.ask = v; },
    get note() { return p.note; }, set note(v: number) { p.note = v; },
    hold(secs, x, z, a) {
      if (!p.cross) { p.mode = 'wait'; p.t = 0; p.hold = secs + 0.4; p.waitJ = -1; }
      p.faceYaw = Math.atan2(x - p.pos.x, z - p.pos.z);
      if (a) gesture(p, a, secs);
    },
    say(text, secs = 3.2, name) { speak(p, text, secs, name); },
    take() {
      if (!p.on || p.actor || !actorSlots.some((r) => !r.on)) return null;
      const look = p.look, seed = p.seed, yaw = p.yaw, x = p.pos.x, z = p.pos.z;
      despawn(p);
      const a = spawnActor(x, z, { look, yaw, seed }) as Act | null;
      if (!a) return null;
      // 步子接着走：两个槽换一下 Gait，不然人在原地跳一下姿势
      const g0 = a.p.gait; a.p.gait = p.gait; p.gait = g0;
      a.p.prev.copy(a.p.pos);
      return a;
    },
  });
  for (const p of peds) p.view = viewOf(p);

  /** F by a passer-by: they stop, turn to the player and say something to suit the hour, the weather or the stars. */
  const chat = (p: Ped) => {
    const foot = pl.foot;
    if (!foot || !calm(p) || p.actor) return;
    // 问路、路人的委托（favours/）先接；它不接才是原来那一句
    if (api.talk?.use(p.view)) return;
    if (!p.cross) { p.mode = 'wait'; p.t = 0; p.hold = 3.6; p.waitJ = -1; }
    p.faceYaw = Math.atan2(foot.pos.x - p.pos.x, foot.pos.z - p.pos.z);
    gesture(p, 'talk', 3.2);
    const hour = engine.get<RenderApi>('render')?.timeOfDay ?? 15, rain = engine.get<RenderApi>('render')?.rain ?? 0;
    const wanted = (engine.get<WantedApi>('wanted')?.level ?? 0) > 0;
    const k = wanted ? 'npc.chat.wanted' : rain > 0.3 && rnd() < 0.6 ? 'npc.chat.rain' : hour >= 5 && hour < 10 && rnd() < 0.6 ? 'npc.chat.morning'
      : (hour >= 22 || hour < 4) && rnd() < 0.6 ? 'npc.chat.night' : `npc.chat.day${1 + Math.floor(rnd() * 6)}`;
    speak(p, t(k as 'npc.chat.day1'), 3.4, t('npc.who.passer'));
  };

  /** Someone near (x, z) calls out: the nearest calm passer-by within r, with a gesture. */
  let barkT = 0;
  let greetT = 0, idleT = 10;
  const bark = (x: number, z: number, r: number, key: string, act: Action, faceX = NaN, faceZ = NaN): boolean => {
    if (barkT > 0) return false;
    let best: Ped | null = null, bd = r;
    for (const p of peds) { if (!p.on || !(p.mode === 'walk' || p.mode === 'wait') || p.cross) continue; const d = Math.hypot(p.pos.x - x, p.pos.z - z); if (d < bd && d > 2) { bd = d; best = p; } }
    if (!best) return false;
    barkT = 4 + rnd() * 3;
    gesture(best, act, 1.8);
    if (Number.isFinite(faceX)) { if (best.mode === 'walk') { best.mode = 'wait'; best.t = 0; best.hold = 2; best.waitJ = -1; } best.faceYaw = Math.atan2(faceX - best.pos.x, faceZ - best.pos.z); }
    speak(best, t(key as 'npc.bark.praise1'), 2);
    return true;
  };
  // A stunt pulled off in front of people gets a cheer from the pavement.
  engine.events.on('stunt:event', ({ kind }) => {
    if (kind !== 'near' && kind !== 'drift' && kind !== 'air' && kind !== 'smash') return;
    const v = vehicle();
    if (!v.occupied || rnd() > 0.45) return;
    bark(v.car.pos.x, v.car.pos.z, 32, `npc.bark.praise${1 + Math.floor(rnd() * 4)}`, 'cheer');
  });

  const stepPed = (p: Ped, dt: number) => {
    p.t += dt;
    if (p.mode === 'knocked' || p.mode === 'down' || p.mode === 'getup') {
      const hs = Math.hypot(p.vel.x, p.vel.z);
      if (hs > 0.3) {
        // walls and cars stop a body in flight (a PED ray passes through a chassis: they flew through parked cars)
        const hit = engine.physics.raycast({ x: p.pos.x, y: p.pos.y + 0.7, z: p.pos.z }, { x: p.vel.x / hs, y: 0, z: p.vel.z / hs }, hs * dt + 0.35, flyGroups, true);
        if (hit) p.vel.multiplyScalar(-0.15);
      }
      p.pos.x += p.vel.x * dt; p.pos.z += p.vel.z * dt; p.pos.y += p.vy * dt; p.vy -= 9.81 * dt;
      let grounded = false;
      if (p.pos.y <= p.floor) { p.pos.y = p.floor; grounded = true; p.vy = p.vy < -3 ? -p.vy * 0.25 : 0; p.vel.multiplyScalar(Math.exp(-dt * 5)); }
      if (p.mode === 'knocked' && p.t > 0.45 && grounded && p.vy === 0 && hs < 2.5) { p.mode = 'down'; p.t = 0; p.hold = p.actor && Number.isFinite(p.actor.downFor) ? p.actor.downFor : 1.8 + rnd() * 2.5; }
      else if (p.mode === 'down') { p.vel.multiplyScalar(Math.exp(-dt * 8)); if (p.t > p.hold) { p.mode = 'getup'; p.t = 0; } }
      else if (p.mode === 'getup' && p.t > (p.actor?.model?.getupSecs ?? 0.9)) { if (p.actor) { p.mode = 'script'; p.t = 0; p.cur = 0; p.vel.set(0, 0, 0); } else reattach(p); }
      p.moved = 0;
      return;
    }
    if (p.mode === 'lost') { p.moved = 0; return; }
    if (p.mode === 'script') { stepActor(p, dt); return; }
    if (p.mode === 'wait') {
      p.moved = 0; p.cur = 0;
      // Only a kerb wait (`cross`) can end early: green with time to walk it, or a gap in traffic.
      // Crossing a six-lane arterial takes longer than the side street's whole green, so a walk
      // that cannot fit starts on the change instead and finishes into the amber, as people do.
      const need = p.cl / Math.max(1, p.pace * 1.35) + 2.5;
      const green = p.cross && p.waitJ >= 0 ? sig.greenLeft(p.waitJ, p.waitPhase, tr.time) : 0;
      const go = !p.cross ? false
        : p.waitJ >= 0 ? green > Math.min(need, sig.greenSpan(p.waitJ, p.waitPhase) - 2)
        : clearToCross(p);
      if (go || p.t > p.hold) {
        if (p.cross && p.waitJ >= 0) { lights.crossed++; if (green <= 0) lights.onRed++; }
        p.mode = 'walk'; p.t = 0;
      }
      return;
    }
    if (p.mode === 'call') {
      // (p.t already counts up above: counting it here too halved every call.) Standing still on
      // the phone: `moved` kept the walking speed it was picked at, and the legs walked on the spot.
      p.cur = 0; p.moved = 0;
      if (p.t > p.hold) endCall(p);
      return;
    }
    if (p.mode === 'flee') {
      p.fear -= dt;
      if (p.fear <= 0) {
        p.mode = 'walk'; p.t = 0; p.fracT = 0.3 + rnd() * 0.6;
        if (p.willCall && !p.cross) { const pc = vehicle().car; startCall(p, pc.pos.x, pc.pos.z); return; }
        p.willCall = false;
      }
    }
    else if (!p.cross && rnd() < dt * 0.012) { p.mode = 'wait'; p.t = 0; p.hold = 1.5 + rnd() * 3.5; p.waitJ = -1; return; }
    const target = p.mode === 'flee' ? RUN : p.cross ? p.pace * 1.35 : p.pace;
    p.cur += (target - p.cur) * (1 - Math.exp(-dt * 3));
    p.frac += Math.max(-dt * 0.8, Math.min(dt * 0.8, p.fracT - p.frac));
    const adv = p.cur * dt;
    if (p.cross) {
      p.ct += adv;
      const k = Math.min(1, p.ct / p.cl);
      p.pos.set(p.c0x + (p.c1x - p.c0x) * k, GROUND, p.c0z + (p.c1z - p.c0z) * k);
      p.want = Math.atan2(p.c1x - p.c0x, p.c1z - p.c0z);
      if (k >= 1) p.cross = false;
    } else {
      const sp = spanOf(g.links[p.link]);
      p.s += adv * p.dir;
      if (p.dir > 0 ? p.s >= sp.b : p.s <= sp.a) { p.s = p.dir > 0 ? sp.b : sp.a; arrive(p); }
      if (!p.cross) place(p);
    }
    // arrive() may have stopped them at a kerb.
    p.moved = (p.mode as Mode) === 'wait' ? 0 : p.cur;
  };

  /** Crossings started at a light since boot, and how many of them against it (`.scratch/order.mjs`). */
  const lights = { crossed: 0, onRed: 0 };
  interface Stats { active: number; cap: number; onRoad: number; crossing: number; waiting: number; walking: number; down: number; lightCrossings: number; crossedOnRed: number }
  const api: PeopleApi & { debug: { knocked(): number; stats(): Stats; nearest(x: number, z: number, r: number): { x: number; z: number } | null; positions(): { x: number; z: number }[] } } = {
    name: 'people',
    get count() { return active; },
    inRoad: () => road,
    debug: {
      positions: () => peds.filter((p) => p.on).map((p) => ({ x: p.pos.x, z: p.pos.z })),
      knocked: () => peds.reduce((n, p) => n + (p.on && !calm(p) ? 1 : 0), 0),
      stats: () => {
        const st: Stats = { active, cap, onRoad: 0, crossing: 0, waiting: 0, walking: 0, down: 0, lightCrossings: lights.crossed, crossedOnRed: lights.onRed };
        for (const p of peds) {
          if (!p.on) continue;
          if (!calm(p)) st.down++;
          else if (p.cross) st.crossing++;
          else if (p.mode === 'wait') st.waiting++;
          else st.walking++;
          if (onCarriageway(p.pos.x, p.pos.z)) st.onRoad++;
        }
        return st;
      },
      nearest: (x: number, z: number, r: number) => {
        let best: Ped | null = null, bd = r;
        for (const p of peds) { if (!p.on) continue; const d = Math.hypot(p.pos.x - x, p.pos.z - z); if (d < bd) { bd = d; best = p; } }
        return best ? { x: best.pos.x, z: best.pos.z } : null;
      },
    },
    witness,
    spawnActor,
    talk: null,
    passersNear(x, z, r, out) {
      out.length = 0;
      for (const p of peds) { if (!p.view.alive) continue; const dx = p.pos.x - x, dz = p.pos.z - z; if (dx * dx + dz * dz < r * r) out.push(p.view); }
      return out;
    },
    shove(x, z, dirX, dirZ) {
      let best: Ped | null = null, bd = 2.2;
      for (const p of all) {
        if (!p.on || !calm(p)) continue;
        const ex = p.pos.x - x, ez = p.pos.z - z, d = Math.hypot(ex, ez);
        if (d > bd) continue;
        if ((ex * dirX + ez * dirZ) / (d || 1) < 0.2) continue;   // has to be roughly in front
        bd = d; best = p;
      }
      if (!best) return false;
      knock(best, dirX * 4.6, dirZ * 4.6, true);
      return true;
    },
    spawnFleeing(x, z, opts) {
      let p = peds.find((q) => !q.on);
      if (p) active++;
      else {
        // Full: reuse whoever is furthest from the camera.
        const cam = engine.camera.position;
        let bd = -1;
        for (const q of peds) { const d = Math.hypot(q.pos.x - cam.x, q.pos.z - cam.z); if (d > bd) { bd = d; p = q; } }
      }
      if (!p) return;
      p.on = true; p.mode = 'getup'; p.t = 0; p.cross = false; p.fear = 0;
      p.pos.set(x, GROUND, z); p.prev.copy(p.pos); p.vel.set(0, 0, 0); p.vy = 0;
      p.look = randomLook(rnd); p.seed = rnd(); p.pace = 1.2 + rnd() * 0.4; p.frac = p.fracT = 0.5;
      p.voiceArch = opts?.voice ?? null; p.ask = false; p.note = 0;
      if (opts?.voice && p.look.fem && opts.voice !== 'office' && opts.voice !== 'tourist' && opts.voice !== 'auntie') p.look.fem = 0;   // a man's voice: a man
      if (opts?.say) bark2(p, opts.say);
    },
    voiceNear(x, z, r) {
      let best: Ped | null = null, bd = r;
      for (const p of peds) { if (!p.on || p.actor) continue; const d = Math.hypot(p.pos.x - x, p.pos.z - z); if (d < bd) { bd = d; best = p; } }
      if (!best) return null;
      const v = voiceOfPed(best);
      if (v) { const b = best; return { get archetype() { return v.archetype; }, get rate() { return v.rate; }, get speaking() { return v.speaking; }, stop: () => v.stop(),
        say: (tr, done) => { const text = v.say(tr, done); if (text) engine.events.emit('people:shout', { x: b.pos.x, z: b.pos.z, text, follow: b.pos, secs: 3 }); return text; } }; }
      return null;
    },
    fixedUpdate(dt) {
      // Scripted actors still move when ambient pedestrians are disabled (peds=0).
      frame++;
      shoutT = Math.max(0, shoutT - dt); barkT -= dt;
      spawnT -= dt;
      hotT -= dt;
      if (hotT <= 0) { hotT = 2; refreshHot(); }
      // 省电档（`engine.lite`）只少生成三成路人：走远的照常回收，人群慢慢稀下来
      if (spawnT <= 0) { spawnT = 0.05; const c = engine.lite ? Math.round(cap * 0.65) : cap; if (active < c - actorsOn) trySpawn(active < c * 0.35); }
      const v = vehicle(), pc = v.car;
      const horn = v.occupied && v.inputEnabled && engine.input.state.horn;
      const foot = pl.foot;
      const cam = engine.camera.position;
      engine.camera.getWorldDirection(camDir);
      road.length = 0;
      const cars = tr.cars(), cops = engine.get<WantedApi>('wanted')?.policeCars() ?? [];
      threatN = 0;
      pushThreat(pc);
      for (const c of cars) pushThreat(c);
      for (const c of cops) pushThreat(c);
      for (let i = 0; i < all.length; i++) {
        const p = all[i];
        if (!p.on) continue;
        p.prev.copy(p.pos);
        stepPed(p, dt);
        p.gestT += dt;
        if (p.gest && p.gestT > p.gestFor) p.gest = null;
        const cdx = p.pos.x - cam.x, cdz = p.pos.z - cam.z, cd = Math.hypot(cdx, cdz);
        if (p.actor) {
          // Its owner lets it go; a scripted person left behind out here is dropped.
          if (cd > 600) { p.actor.release('vanish'); continue; }
          if (p.mode === 'down' || p.mode === 'getup' || p.moved > 0.5) road.push(p.pos);
          if (p.mode === 'script') continue;
        }
        if (!p.actor && (cd > DESPAWN_R || (p.mode === 'lost' && (p.t > p.hold || (cdx * camDir.x + cdz * camDir.z) < 0)))) { despawn(p); continue; }
        if (!p.actor && ((p.cross && p.road) || p.mode === 'down' || p.mode === 'getup')) road.push(p.pos);
        // A witness on the phone is scared off it by a car coming at them (the player's way out).
        if (p.mode === 'call') {
          const dx = p.pos.x - pc.pos.x, dz = p.pos.z - pc.pos.z;
          if (pc.speed > 4 && dx * dx + dz * dz < 12 * 12) scare(p, pc.pos.x, pc.pos.z, 3, true);
        }
        if (!calm(p)) continue;
        // Threats, a third of the crowd per step: any car bearing down on them, not just the
        // player's. Someone caught on a crossing sprints the rest of the way (RUN) instead of
        // strolling into the wing of a traffic car.
        if ((i + frame) % 3 === 0) {
          for (let k = 0; k < threatN; k++) {
            const cx = threats[k * 5], cz = threats[k * 5 + 1], sp = threats[k * 5 + 4];
            if (sp < 5) continue;
            const dx = p.pos.x - cx, dz = p.pos.z - cz;
            if (dx * dx + dz * dz > 400) continue;
            const ahead = (dx * threats[k * 5 + 2] + dz * threats[k * 5 + 3]) / sp;
            const lat = Math.abs(dx * threats[k * 5 + 3] - dz * threats[k * 5 + 2]) / sp;
            if (ahead > -2 && ahead < 5 + sp * 0.8 && lat < 3.5) { scare(p, cx, cz, 3 + rnd() * 2, k === 0 && v.occupied); break; }
          }
          const dx = p.pos.x - pc.pos.x, dz = p.pos.z - pc.pos.z, d2 = dx * dx + dz * dz;
          if (horn && d2 < 20 * 20) scare(p, pc.pos.x, pc.pos.z, 2 + rnd() * 2, true);
        }
        // Walking into someone only makes them step aside and stop for a moment; it takes a
        // deliberate shove (see `shove`) to put anyone on the ground.
        if (foot) {
          const dx = p.pos.x - foot.pos.x, dz = p.pos.z - foot.pos.z;
          if (dx * dx + dz * dz < 0.6 && !p.cross) {
            p.fracT = p.frac < 0.5 ? 0.92 : 0.25;
            if (p.mode === 'walk' && rnd() < dt * 1.5) { p.mode = 'wait'; p.t = 0; p.hold = 0.4 + rnd() * 0.6; p.waitJ = -1; }
          }
        }
      }
      // Wanted and in plain sight: whoever is near points the player out.
      const wanted = engine.get<WantedApi>('wanted');
      // Recorded barks (voice/): a hello to the player walking up or creeping past in the car, and now and then
      // someone near the camera talking to themselves. Each speaker's own cooldowns and the speaker cap apply.
      greetT -= dt; idleT -= dt;
      if (greetT <= 0) {
        greetT = 1;
        const P = foot ? foot.pos : v.occupied && pc.speed < 3 ? pc.pos : null;
        if (P) {
          let best: Ped | null = null, bd = foot ? 3.5 : 6;
          for (const p of peds) { if (!p.on || !(p.mode === 'walk' || p.mode === 'wait') || p.cross) continue; const d = Math.hypot(p.pos.x - P.x, p.pos.z - P.z); if (d < bd) { bd = d; best = p; } }
          if (best && rnd() < 0.45 && bark2(best, 'greet')) gesture(best, 'wave', 1.6);
        }
      }
      if (idleT <= 0) {
        idleT = 7 + rnd() * 8;
        const near = peds.filter((p) => p.on && (p.mode === 'walk' || p.mode === 'wait') && Math.hypot(p.pos.x - cam.x, p.pos.z - cam.z) < 25);
        if (near.length) bark2(near[Math.floor(rnd() * near.length)], 'idle');
      }
      if (wanted && wanted.level > 0 && wanted.seen && barkT <= 0 && frame % 30 === 0) {
        const P = foot?.pos ?? pc.pos;
        if (foot || pc.speed < 6) bark(P.x, P.z, 20, `npc.bark.wanted${1 + Math.floor(rnd() * 2)}`, 'point', P.x, P.z);
      }
      carHits(pc, v.occupied);
      for (const c of cars) carHits(c, false);
      for (const c of cops) carHits(c, false);
    },
    update(dt, alpha) {
      // Render scripted actors independently of the ambient crowd limit.
      const cam = engine.camera.position;
      engine.camera.getWorldDirection(camDir);
      const crowd = pl.crowd;
      // F by a passer-by: talk to them (the nearest one in front, within reach).
      const foot = pl.foot;
      if (foot && pl.offer) {
        let best: Ped | null = null, bd = 1.9;
        const fx = Math.sin(foot.yaw), fz = Math.cos(foot.yaw);
        for (const p of peds) {
          if (!p.on || !(p.mode === 'walk' || p.mode === 'wait')) continue;
          const dx = p.pos.x - foot.pos.x, dz = p.pos.z - foot.pos.z, d = Math.hypot(dx, dz);
          if (d >= 1.9 || (dx * fx + dz * fz) / (d || 1) <= 0.2) continue;
          const score = p.ask ? d - 1 : d;   // 两个人挨着：有事相求的那个先接话
          if (score < bd) { bd = score; best = p; }
        }
        if (best) {
          // 有事相求的人算得近一些：他身边停着车的时候，F 是跟他说话，不是上那辆车
          const b = best, k = b.ask ? 0.3 : 1;
          pl.offer({ x: foot.pos.x + (b.pos.x - foot.pos.x) * k, z: foot.pos.z + (b.pos.z - foot.pos.z) * k, r: 1.9, label: api.talk?.label(b.view) ?? t('npc.talk'), kind: 'talk', use: () => chat(b) });
        }
      }
      // Scripted people first (`all` starts with them): a full crowd drops passers-by, not them.
      for (const p of all) {
        if (!p.on) continue;
        if (p.mode !== 'wait') p.faceYaw = NaN;
        if (Number.isFinite(p.faceYaw)) p.want = p.faceYaw;
        p.yaw += wrap(p.want - p.yaw) * Math.min(1, dt * (p.mode === 'flee' ? 12 : 7));
        const dx = p.pos.x - cam.x, dz = p.pos.z - cam.z, d = Math.hypot(dx, dz);
        if (d > 8 && dx * camDir.x + dz * camDir.z < -0.2 * d) { p.actor?.model?.hide(); continue; }   // behind the camera
        const down = p.mode === 'knocked' || p.mode === 'down' || p.mode === 'getup';
        const a = p.actor;
        const action: Action = down ? p.mode as Action : p.mode === 'call' ? 'phone' : a?.gesture ?? p.gest ?? 'move';
        const at = down ? p.t : a?.gesture ? a.gestureT : p.gest ? p.gestT : p.mode === 'call' ? p.t : p.t;
        p.gait.update({ speed: p.moved, action, t: at, seat: a?.seat }, dt, p.seed);
        if (p.mode === 'call') p.gait.prop = 1;
        draw.lerpVectors(p.prev, p.pos, alpha);
        // an authored model (a contact's: character/hero) near the camera, else the crowd's body
        const model = p.actor?.model;
        if (model && d < 70) model.draw(draw, p.yaw, p.gait);
        else { model?.hide(); crowd.add(draw, p.yaw, p.gait, p.look); }
      }
    },
  };
  // 名片街上逛街的人（people/Strollers.ts）：装在路人前面，人群画满了先丢路人
  if (pl?.crowd && !q.has('nopeople') && q.get('strollers') !== '0') installStrollers(engine, pl.crowd);
  engine.add(api);
  // People out of the subway and over the footbridges (people/Walkers.ts), in the crowd's room left over.
  const WALKERS = { low: 12, medium: 24, high: 30 } as const;
  if (pl?.crowd && !q.has('nopeople') && !q.has('nowalkers')) await installWalkers(engine, pl.crowd, Math.min(WALKERS[engine.quality.tier], room - cap));
}
