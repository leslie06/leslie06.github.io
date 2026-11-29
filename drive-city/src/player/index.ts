import * as THREE from 'three';
import type { Action, Motion } from '../character/Animator';
import { J, SKELETON } from '../character/Body';
import { SEAT, type TwoWheeler } from '../vehicle/TwoWheelers';
import type { Engine } from '../core/Engine';
import { CG, groups } from '../core/Physics';
import type { CameraApi, CarLook, CombatApi, HudApi, Interaction, MissionApi, ParkApi, PeopleApi, PlayerApi, SharedBike, TrafficCars, VehicleApi, WantedApi, Wear, WorldApi } from '../game/Contracts';
import type { TrafficApi } from '../traffic';
import { project } from '../city/Geo';
import { t } from '../core/I18n';
import { Banner } from '../ui/Banner';
import type { Vehicle } from '../vehicle/Vehicle';
import { CameraRig } from './CameraRig';
import { OnFoot } from './OnFoot';
import { Crowd, CROWD_CAP } from '../character/Crowd';
import type { Look } from '../character/Body';
import { Hero } from '../character/hero/Hero';
import { CAST_ON, castModel } from '../character/Cast';
import { Wardrobe, wearOnLook } from '../character/hero/Wear';
import { PERSONA, personaPref, wearFor, type Persona } from './Persona';
import type { RenderSystem } from '../render/RenderSystem';

/** The player: a Beijing cabbie in a slate jacket over a white tee. */
export const PLAYER_LOOK: Look = {
  skin: new THREE.Color('#e2bd98'), shirt: new THREE.Color('#39424e'), pants: new THREE.Color('#1b2536'),
  shoes: new THREE.Color('#1a1a1a'), hair: new THREE.Color('#141212'),
  top: 'jacket', inner: new THREE.Color('#e8e6df'), sleeve: 0.53, bottom: 'trousers',
  hairStyle: 'short', height: 1.78, build: 0.12, age: 0.35, beard: true, sole: new THREE.Color('#2a2a2c'),
};

const REACH = 4.2;
/** A shared bike is taken from beside it (they stand 0.62 m apart in a rack). */
const BIKE_REACH = 1.8;
const BIKE_FRAME = new THREE.Color('#2a2b2d');
/** The leap across to a car alongside: seconds of game time (the world runs at LEAP_SLOW meanwhile). */
const LEAP_SECS = 0.85, LEAP_SLOW = 0.4;
/** Doors further apart than this as he lands: he misses and falls. */
const LEAP_MISS = 6;
/** Where the wasted wake up: 北京协和医院, on 东单北大街 (rough WGS84 hint; the street name decides). */
const HOSPITAL = { road: '东单北大街', lat: 39.9125, lon: 116.415 };

/**
 * Who the player is right now: the driver of `vehicle.car`, or a person on foot. F gets out (a
 * normal exit at the driver's door when slow, a tumble when fast) and gets into the nearest car:
 * the player's own, a parked one, or a traffic car (carjacking: traffic hands it over and gets
 * the player's previous car back as a parked car).
 */
export async function install(engine: Engine): Promise<void> {
  const cam = new CameraRig(engine);
  engine.add(cam);
  const foot = new OnFoot(engine.physics);
  const crowd = new Crowd(engine.scene, CROWD_CAP[engine.quality.tier]);
  crowd.cam = engine.camera;
  const look = PLAYER_LOOK;
  // The player's own model (character/hero), loaded in the background; until it arrives (or with
  // ?hero=0) the player is drawn by the crowd like everyone else.
  let hero: Hero | null = null;
  // what the player wears (district/'s clothes shop and barber): on Chen Ye's model, or on the crowd's look until then
  let wardrobe: Wardrobe | null = null, wear: Wear = {};
  const baseLook = { ...look, shirt: look.shirt.clone(), pants: look.pants.clone(), hair: look.hair.clone() };
  const oldHero = () => Hero.load(`${import.meta.env.BASE_URL}models/hero/`, look)
    .then((h) => { engine.get<RenderSystem>('render')?.prepare(h.root); engine.scene.add(h.root); hero = h; });
  // who the player is (player/Persona.ts: 陈野 or 夜班司机, picked on the title and the pause screen): their model, and
  // what they wear unless the player chose otherwise
  let persona: Persona = PERSONA[personaPref.value];
  const worn = (): Wear => wearFor(persona, wear);
  let loads = 0;
  const loadPersona = (p: Persona): Promise<void> => {
    const n = ++loads;
    return castModel(engine, p.model, look).then((h) => {
      // a later pick came in first
      if (n !== loads) { h.root.removeFromParent(); return; }
      // the old one is only taken out (not disposed: core/Assets.compact has released its textures' sources, and a pick
      // back would load the file again anyway)
      hero?.root.removeFromParent();
      hero = h; foot.getupSecs = h.getupSecs ?? 0.9;
      wardrobe = new Wardrobe(h, p.head, p.suit); wardrobe.apply(worn());
    });
  };
  const heroOn = new URLSearchParams(location.search).get('hero') !== '0';
  wearOnLook(look, worn(), baseLook);
  const heroReady: Promise<void> = !heroOn ? Promise.resolve()
    // the persona's model from the realistic cast (character/Cast.ts); the old placeholder with ?cast=0 or if it fails
    : (CAST_ON ? loadPersona(persona)
      .catch((e) => { console.warn('cast model failed to load; the old player model instead', e); return oldHero(); })
      : oldHero())
    .catch((e) => console.warn('hero model failed to load; drawing the player with the crowd', e));
  personaPref.onChange((id) => {
    persona = PERSONA[id];
    wearOnLook(look, worn(), baseLook);
    if (heroOn && CAST_ON) loadPersona(persona).catch((e) => console.warn(`persona ${id} failed to load`, e));
  });
  let mode: 'driving' | 'onfoot' = 'driving';
  let health = 100, hurtT = 99, wastedT = -1;
  const banner = new Banner();
  let hpEl: HTMLDivElement | null = null, hpBar: HTMLElement | null = null, hpShown = -1;
  // a guard (district/: 南锣鼓巷's tea, 2026-11-03) takes the edge off every hurt for a while
  let guardScale = 1, guardT = 0;
  const hurt = (n: number) => { if (wastedT >= 0) return; health = Math.max(0, health - n * (guardT > 0 ? guardScale : 1)); hurtT = 0; };
  /** Patched up at home. Clamped at 100, which hurt(-n) would not be. */
  const heal = (n: number) => { if (wastedT >= 0) return; health = Math.min(100, health + Math.abs(n)); hurtT = 99; };
  /** A lane on the hospital's street, facing along it; the world spawn outside the city. */
  const hospital = (): { x: number; z: number; yaw: number } => {
    const tr = engine.get<TrafficApi>('traffic');
    const w = engine.get<WorldApi>('world')!;
    if (tr) {
      const [hx, hz] = project(HOSPITAL.lat, HOSPITAL.lon);
      const at = { x: 0, z: 0, dx: 0, dz: 0 };
      let best = -1, bd = Infinity;
      for (const l of tr.graph.links) {
        if (l.name !== HOSPITAL.road) continue;
        tr.graph.at(l, l.len / 2, 0, at);
        const d = Math.hypot(at.x - hx, at.z - hz);
        if (d < bd) { bd = d; best = l.id; }
      }
      if (best >= 0) {
        const l = tr.graph.links[best];
        tr.graph.at(l, l.len / 2, tr.graph.laneOffset(l, Math.max(0, l.lanes - 1)), at);
        return { x: at.x, z: at.z, yaw: Math.atan2(at.dx, at.dz) };
      }
    }
    return { x: w.spawn.x, z: w.spawn.z, yaw: w.spawn.yaw };
  };
  const wakeUp = () => {
    wastedT = -1; banner.hide(); health = 100; hurtT = 99;
    engine.get<WantedApi>('wanted')?.clear();
    const m = engine.get<MissionApi>('missions');
    const bill = m ? Math.min(m.cash, 200) : 0;
    if (m && bill > 0) m.addCash(-bill);
    if (m) engine.get<HudApi>('hud')?.toast(t('player.bill', { n: bill }));
    const h = hospital(), v = vehicle();
    v.reset({ x: h.x, y: 0.03 + v.car.spec.wheelRadius + 0.08, z: h.z }, h.yaw);
    v.inputEnabled = true;
  };
  let jumpLatch = false;
  const shotLeap = new URLSearchParams(location.search).has('shot');
  let nearCar = false;
  /** F's offers (PlayerApi.offer): this frame's, collected while systems update, and last frame's, used now. */
  let offers: Interaction[] = [], offered: Interaction[] = [];
  let prompt: string | null = null;
  /** Posed in place (PlayerApi.setPose): the action and its clock. */
  let pose: Action | null = null, poseT = 0;
  /** Strapped into a fairground ride: physics is off and the seat drives the character. */
  let rideSeat: { pos: THREE.Vector3; yaw: number } | null = null;
  const position = new THREE.Vector3();
  const prevFeet = new THREE.Vector3(), curFeet = new THREE.Vector3(), drawFeet = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const camDir = new THREE.Vector3();
  const vehicle = () => engine.get<VehicleApi>('vehicle')!;
  const traffic = () => engine.get<TrafficCars>('traffic');

  const footView = { pos: foot.pos, vel: foot.vel, get yaw() { return foot.yaw; } };
  /** On a motorcycle or bicycle the player is in plain sight: drawn in the saddle, leaning with it. */
  const rideMotion: Motion = { speed: 0, action: 'ride', t: 0, ride: 'moto', lean: 0 };
  const seatPos = new THREE.Vector3(), seatFwd = new THREE.Vector3();
  const twoWheeler = (): TwoWheeler | null => { const b = vehicle().look.body; return b === 'moto' || b === 'bike' || b === 'ebike' ? b : null; };
  // No bodywork round you: a crash on a bike hurts.
  engine.events.on('vehicle:impact', (e) => {
    if (mode === 'driving' && twoWheeler() && e.strength > 4) hurt(Math.min(45, (e.strength - 4) * 5));
  });

  const exitCar = () => {
    const v = vehicle(), car = v.car;
    // Driver's door: left-hand drive, so the car's left (+X). If a wall is there, use the right.
    let side = 1;
    // Clear of the body, whatever it is: a bus is far wider than the taxi.
    const out = v.model.size.width / 2 + 0.55;
    const hit = engine.physics.raycast({ x: car.pos.x, y: car.pos.y + 0.4, z: car.pos.z }, { x: car.left.x, y: 0, z: car.left.z }, out + 0.8, groups(CG.PED, CG.WORLD), true, car.body);
    if (hit) side = -1;
    tmp.copy(car.pos).addScaledVector(car.left, side * out);
    // Stand on whatever is under the door (road, kerb, a ramp).
    const top = car.pos.y + 1.5;
    const ground = engine.physics.raycast({ x: tmp.x, y: top, z: tmp.z }, { x: 0, y: -1, z: 0 }, 6, groups(CG.PED, CG.WORLD), true);
    foot.enable(tmp.x, ground ? top - ground.distance : car.pos.y - 0.6, tmp.z, Math.atan2(car.fwd.x, car.fwd.z));
    if (car.speed > 4) foot.hit(tmp.copy(car.vel).multiplyScalar(0.8));   // bailing out at speed
    v.occupied = false;
    mode = 'onfoot';
    engine.events.emit('player:mode', { mode, carjacked: false });
    prevFeet.copy(foot.pos); curFeet.copy(foot.pos);
    cam.snap();
  };

  /** Walking to the driver's door; the car is already the player's (parked, handbrake on). */
  let entering: { t: number; dur: number; carjacked: boolean } | null = null;
  const enterCar = (target: Vehicle) => {
    const v = vehicle();
    let carjacked = false;
    if (target !== v.car) {
      const tr = traffic();
      const taken = tr?.takeCar(target);
      if (!taken) return;
      const prev = v.swapCar(target, taken);
      tr!.parkCar(prev.car, prev.look);
      carjacked = !taken.parked;
      // The driver ends up on the road by the door, gets up and runs.
      // ...shouting after their car (voice/'s driver archetype).
      if (carjacked) engine.get<PeopleApi>('people')?.spawnFleeing(target.pos.x + target.left.x * 1.6 - target.fwd.x * 0.8, target.pos.z + target.left.z * 1.6 - target.fwd.z * 0.8, { voice: 'driver', say: 'car_stolen' });
    }
    const d = Math.hypot(v.car.pos.x - foot.pos.x, v.car.pos.z - foot.pos.z);
    entering = { t: 0, dur: Math.max(0.25, Math.min(0.9, (d - 1) / 3.2)), carjacked };
  };
  /** Ride off on a shared bike from a street rack: it leaves the rack as a bicycle of the same colour. */
  const takeSharedBike = (b: SharedBike) => {
    const v = vehicle(), tr = traffic(), world = engine.get<WorldApi>('world');
    if (!tr?.rentBike || !world?.takeSharedBike) return;
    world.takeSharedBike(b);
    const bike = tr.rentBike(b);
    const prev = v.swapCar(bike, { upper: b.colour.clone(), lower: BIKE_FRAME.clone(), taxi: false, parked: true, body: 'bike' });
    tr.parkCar(prev.car, prev.look);
    entering = { t: 0, dur: 0.3, carjacked: false };
  };
  const finishEnter = () => {
    const v = vehicle(), carjacked = entering?.carjacked ?? false;
    entering = null;
    foot.disable();
    v.occupied = true;
    mode = 'driving';
    engine.events.emit('player:mode', { mode, carjacked });
    cam.snap();
  };

  /**
   * Leaping into a car alongside (PlayerApi.leap): from the door of the car he is in to the facing door of `to`, both
   * moving, along an arc; `side*` say which side of each car faces the other.
   */
  let leapS: { to: Vehicle; look: CarLook; t: number; sideA: number; sideB: number; input: boolean; done: Parameters<NonNullable<PlayerApi['leap']>>[2] } | null = null;
  const leapFrom = new THREE.Vector3(), leapTo = new THREE.Vector3(), leapPos = new THREE.Vector3(), leapCam = new THREE.Vector3(), leapLook = new THREE.Vector3();
  const doorOf = (car: Vehicle, side: number, half: number, out: THREE.Vector3) => out.copy(car.pos).addScaledVector(car.left, side * half);
  /** Where he is in the air at `k` (0..1 of the leap), feet. */
  const leapAt = (k: number, out: THREE.Vector3, l = leapS!) => {
    const v = vehicle();
    doorOf(v.car, l.sideA, v.model.size.width / 2 + 0.2, leapFrom);
    doorOf(l.to, l.sideB, 1.05, leapTo);
    const e = k * k * (3 - 2 * k);
    out.lerpVectors(leapFrom, leapTo, e);
    out.y = leapFrom.y + (leapTo.y - leapFrom.y) * e - 0.35 + 0.8 * Math.sin(Math.PI * k);
    return out;
  };
  const endLeap = () => {
    const v = vehicle(), l = leapS;
    if (!l) return;
    leapS = null;
    v.slowMo = 1;
    const cr = engine.get<CameraApi>('camera');
    if (cr) cr.override = null;
    leapAt(1, leapPos, l);
    const gap = Math.hypot(leapFrom.x - leapTo.x, leapFrom.z - leapTo.z);
    if (gap > LEAP_MISS || l.to.up.y < 0.5) {
      // the cars drew apart: he gets as far across as a jump goes
      leapPos.lerpVectors(leapFrom, leapTo, Math.min(1, LEAP_MISS * 0.6 / gap));
      // short of it: down on the road, rolling with the speed he had
      const ground = engine.physics.raycast({ x: leapPos.x, y: leapPos.y + 1.5, z: leapPos.z }, { x: 0, y: -1, z: 0 }, 6, groups(CG.PED, CG.WORLD), true);
      foot.enable(leapPos.x, ground ? leapPos.y + 1.5 - ground.distance : leapPos.y, leapPos.z, Math.atan2(v.car.fwd.x, v.car.fwd.z));
      foot.hit(tmp.copy(v.car.vel).multiplyScalar(0.7));
      hurt(22);
      v.occupied = false; v.inputEnabled = l.input;
      mode = 'onfoot';
      engine.events.emit('player:mode', { mode, carjacked: false });
      prevFeet.copy(foot.pos); curFeet.copy(foot.pos);
      cam.snap();
      l.done({ ok: false, prev: null });
      return;
    }
    const prev = v.swapCar(l.to, l.look);
    v.occupied = true; v.inputEnabled = l.input;
    // not a carjacking the police hear of: the car is a gang's, nobody calls it in (the mission decides what follows)
    engine.events.emit('player:mode', { mode: 'driving', carjacked: false });
    l.done({ ok: true, prev });
  };

  // A reset (respawn, a new game, a shot pose) puts the player back in the driver's seat.
  engine.events.on('vehicle:reset', () => {
    if (leapS) { const l = leapS; leapS = null; vehicle().slowMo = 1; vehicle().inputEnabled = l.input; const cr = engine.get<CameraApi>('camera'); if (cr) cr.override = null; }
    foot.dead = false; entering = null; rideSeat = null;
    if (mode !== 'onfoot') return;
    foot.disable();
    vehicle().occupied = true;
    mode = 'driving';
    engine.events.emit('player:mode', { mode, carjacked: false });
  });

  const api: PlayerApi & { debugLeap(): unknown } = {
    name: 'player',
    get mode() { return mode; },
    get position() { return mode === 'onfoot' ? position.copy(foot.pos) : position.copy(vehicle().car.pos); },
    get foot() { return mode === 'onfoot' ? footView : null; },
    get nearCar() { return nearCar; },
    offer(o) { offers.push(o); },
    dress(w) {
      wear = { ...w };
      wardrobe?.apply(worn());
      wearOnLook(look, worn(), baseLook);
      engine.events.emit('player:dress', { wear });
    },
    get wear() { return wear; },
    get prompt() { return prompt; },
    setPose(a, t = 0) { pose = a; poseT = t; },
    crowd,
    heroReady,
    getOut() { if (mode === 'driving' && !leapS) exitCar(); },
    get leaping() { return !!leapS; },
    debugLeap: () => (leapS ? { t: leapS.t, pos: leapPos.toArray().map(Math.round), from: leapFrom.toArray().map(Math.round), to: leapTo.toArray().map(Math.round), a: vehicle().car.pos.toArray().map(Math.round), b: leapS.to.pos.toArray().map(Math.round) } : null),
    leap(to, carLook, done) {
      const v = vehicle();
      if (mode !== 'driving' || leapS || !v.occupied || to === v.car) return false;
      const dx = to.pos.x - v.car.pos.x, dz = to.pos.z - v.car.pos.z;
      const sideA = dx * v.car.left.x + dz * v.car.left.z >= 0 ? 1 : -1, sideB = -dx * to.left.x - dz * to.left.z >= 0 ? 1 : -1;
      leapS = { to, look: carLook, t: 0, sideA, sideB, input: v.inputEnabled, done };
      // nobody at the wheel: the car rolls on (occupied, no input) while he is in the air
      v.inputEnabled = false;
      if (!shotLeap) v.slowMo = LEAP_SLOW;
      leapAt(0, leapPos);
      leapCam.copy(engine.camera.position);
      const cr = engine.get<CameraApi>('camera');
      if (cr) cr.override = (c, dt) => {
        // out past the far side of his car, a little behind, low: side on to the gap he crosses
        const car = vehicle().car, l = leapS;
        if (!l) return;
        leapLook.copy(leapPos);
        tmp.copy(car.pos).addScaledVector(to.pos, 1).multiplyScalar(0.5).addScaledVector(car.fwd, -3).addScaledVector(car.left, -l.sideA * 6.5);
        tmp.y = Math.max(car.pos.y, to.pos.y) + 1.6;
        leapCam.lerp(tmp, 1 - Math.exp(-dt * 7));
        c.position.copy(leapCam);
        c.lookAt(leapLook.x, leapLook.y + 0.9, leapLook.z);
      };
      return true;
    },
    strike(action, secs, yaw, lunge, chainFrom) { return mode === 'onfoot' && !rideSeat && !entering && foot.play(action, secs, yaw, lunge, chainFrom); },
    struck(fromX, fromZ, knock) {
      if (mode !== 'onfoot' || rideSeat || foot.knock) return;
      const dx = foot.pos.x - fromX, dz = foot.pos.z - fromZ, d = Math.hypot(dx, dz) || 1;
      if (knock) { foot.move = null; foot.hit(tmp.set(dx / d * 3.2, 0, dz / d * 3.2)); return; }
      // a flinch: turned to the hitter, rocked back half a metre
      foot.move = { action: 'flinch', t: 0, secs: 0.4, yaw: Math.atan2(-dx, -dz), lunge: -0.45 };
    },
    get move() { return foot.move ? { action: foot.move.action, t: foot.move.t, secs: foot.move.secs } : null; },
    get health() { return health; },
    hurt,
    heal,
    guard(scale, secs) { guardScale = scale; guardT = secs; },
    get guarded() { return Math.max(0, guardT); },
    get riding() { return !!rideSeat; },
    setRiding(seat, at) {
      rideSeat = seat;
      if (seat) { foot.disable(); prevFeet.copy(seat.pos); curFeet.copy(seat.pos); }
      else if (at) { foot.enable(at.x, at.y, at.z, at.yaw); prevFeet.copy(foot.pos); curFeet.copy(foot.pos); cam.snap(); }
    },
    fixedUpdate(dt) {
      // Health: back up to half on its own after a quiet spell; at zero, wasted.
      hurtT += dt;
      if (guardT > 0) guardT -= dt;
      if (hurtT > 6 && health < 50) health = Math.min(50, health + 3 * dt);
      if (health <= 0 && wastedT < 0) {
        wastedT = 0; foot.dead = true;
        banner.show(t('player.wasted'));
        vehicle().inputEnabled = false;
      }
      if (wastedT >= 0) { wastedT += dt; if (wastedT > 4.5) wakeUp(); }
      if (leapS) {
        leapS.t += dt;
        if (leapS.t >= LEAP_SECS) endLeap();
        return;
      }
      if (mode !== 'onfoot') return;
      // On a ride: the seat is the only thing that moves the character.
      if (rideSeat) {
        prevFeet.copy(curFeet);
        foot.pos.copy(rideSeat.pos); foot.yaw = rideSeat.yaw; foot.vel.set(0, 0, 0);
        curFeet.copy(foot.pos);
        jumpLatch = false;   // a jump pressed in the seat (a taxi's skip) is not a hop on getting out
        return;
      }
      const inp = engine.input.state;
      const v = vehicle();
      engine.camera.getWorldDirection(camDir);
      const camYaw = Math.atan2(camDir.x, camDir.z);
      prevFeet.copy(curFeet);
      const enabled = v.inputEnabled;
      if (entering) {
        // A few steps to the driver's door (left side), then in.
        const car = v.car, e = entering;
        e.t += dt;
        tmp.copy(car.pos).addScaledVector(car.left, v.model.size.width / 2 + 0.15).addScaledVector(car.fwd, 0.15);
        const k = Math.min(1, dt / Math.max(dt, e.dur - e.t + dt));
        const mx = (tmp.x - foot.pos.x) * k, mz = (tmp.z - foot.pos.z) * k;
        if (Math.hypot(mx, mz) > 1e-4) foot.yaw = Math.atan2(mx, mz);
        foot.pos.x += mx; foot.pos.z += mz;
        foot.vel.set(mx / dt, 0, mz / dt);
        curFeet.copy(foot.pos);
        if (e.t >= e.dur) finishEnter();
        return;
      }
      foot.step(enabled ? inp.steer : 0, enabled ? inp.forward - inp.back : 0, enabled && inp.sprint, enabled && jumpLatch, camYaw, dt);
      jumpLatch = false;
      curFeet.copy(foot.pos);
      // Cars that hit the person: inside the car's footprint and moving.
      const check = (car: Vehicle) => {
        if (car.speed < 2.5 || foot.knock) return;
        tmp.subVectors(foot.pos, car.pos);
        const lx = tmp.dot(car.left), lz = tmp.dot(car.fwd);
        if (Math.abs(lx) < 1.15 && Math.abs(lz) < 2.55 && tmp.y > -1.5 && tmp.y < 1.5) {
          hurt(Math.min(120, Math.max(8, (car.speed - 2.5) * 7)));
          foot.hit(tmp.copy(car.vel).multiplyScalar(0.85).addScaledVector(car.left, Math.sign(lx) * 2));
          engine.events.emit('vehicle:impact', { strength: Math.min(8, car.speed * 0.4), point: [foot.pos.x, foot.pos.y + 1, foot.pos.z] });
        }
      };
      check(v.car);
      const tr = traffic() as (TrafficCars & { cars?: () => Vehicle[] }) | undefined;
      for (const c of tr?.cars?.() ?? []) check(c);
      for (const c of engine.get<WantedApi>('wanted')?.policeCars() ?? []) check(c);
    },
    update(dt, alpha) {
      const inp = engine.input.state;
      const v = vehicle();
      if (inp.jumpPressed) jumpLatch = true;
      nearCar = false;
      prompt = null;
      { const t0 = offered; offered = offers; offers = t0; offers.length = 0; }
      // A fairground ride in reach has F to itself (park/ reads it and shows its own prompt).
      const parkHas = !!engine.get<ParkApi>('park')?.prompt;
      if (mode === 'onfoot' && !rideSeat && !parkHas) {
        // Only cars that have (nearly) stopped can be got into.
        const close = traffic()?.nearestCar(foot.pos.x, foot.pos.z, REACH);
        const other = close && close.speed < 4 ? close : null;
        const mineD = Math.hypot(v.car.pos.x - foot.pos.x, v.car.pos.z - foot.pos.z);
        const target = mineD < REACH && (!other || mineD <= Math.hypot(other.pos.x - foot.pos.x, other.pos.z - foot.pos.z)) ? v.car : other;
        // Mouse / E / gamepad B: a strike when there is a fight (combat/), else shove whoever is in front.
        const combat = engine.get<CombatApi>('combat');
        if (v.inputEnabled && inp.punchPressed && !entering && !combat?.attack(false) && foot.shove()) {
          engine.get<PeopleApi>('people')?.shove(foot.pos.x, foot.pos.z, Math.sin(foot.yaw), Math.cos(foot.yaw));
        }
        // Q / right mouse / LB: counter or block.
        if (v.inputEnabled && inp.counterPressed && !entering) combat?.counter();
        foot.guard = !!combat?.engaged;
        // A shared bike in a rack, when it is nearer than any car.
        const sb = engine.get<WorldApi>('world')?.sharedBike?.(foot.pos.x, foot.pos.z, BIKE_REACH) ?? null;
        const bike = sb && (!target || Math.hypot(sb.x - foot.pos.x, sb.z - foot.pos.z) < Math.hypot(target.pos.x - foot.pos.x, target.pos.z - foot.pos.z)) ? sb : null;
        // F: the nearest of the car, the bike and whatever is on offer (someone to talk to, a bag to pick up).
        const dCar = target ? Math.hypot(target.pos.x - foot.pos.x, target.pos.z - foot.pos.z) - 1.2 : Infinity;   // a car is big: measured to its side, not its middle
        const dBike = bike ? Math.hypot(bike.x - foot.pos.x, bike.z - foot.pos.z) : Infinity;
        let use: Interaction | null = null, dUse = Infinity;
        for (const o of offered) { if (o.riding) continue; const d = Math.hypot(o.x - foot.pos.x, o.z - foot.pos.z); if (d <= o.r && d < dUse) { dUse = d; use = o; } }
        const free = !foot.knock && !entering;
        if (use && dUse < Math.min(dCar, dBike)) { if (free) prompt = use.label; }
        else { use = null; nearCar = (!!target || !!bike) && free; if (nearCar) prompt = t('hud.enterCar'); }
        if (v.inputEnabled && inp.enterPressed && free) {
          if (use) { engine.events.emit('player:use', { label: use.label, kind: use.kind }); use.use(); } else if (bike) takeSharedBike(bike); else if (target) enterCar(target);
        }
      } else if (mode === 'onfoot' && rideSeat) {
        // in a seat (a passenger on a bus, in a taxi: travel/Ride.ts): only what is offered to someone in a seat
        let use: Interaction | null = null;
        for (const o of offered) if (o.riding) { use = o; break; }
        if (use) {
          prompt = use.label;
          if (v.inputEnabled && inp.enterPressed) { engine.events.emit('player:use', { label: use.label, kind: use.kind }); use.use(); }
        }
      } else if (mode === 'driving' && !leapS) {
        // an offer in reach of the car (the hijack's leap) has F instead of getting out
        let use: Interaction | null = null, dUse = Infinity;
        for (const o of offered) { const d = Math.hypot(o.x - v.car.pos.x, o.z - v.car.pos.z); if (d <= o.r && d < dUse) { dUse = d; use = o; } }
        if (use && v.occupied) prompt = use.label;
        if (v.inputEnabled && v.occupied && inp.enterPressed && !v.autopilot) { if (use) use.use(); else exitCar(); }
      }
      // Health bar (top-right, under the cash) while on foot or hurt.
      if (!hpEl) {
        const hud = document.querySelector('.hud');
        if (hud) {
          const style = document.createElement('style');
          // Same right-hand column as the wanted stars and the cash (see ui/Hud.ts --hud-x/y).
          style.textContent = '.hud .health{position:absolute;top:calc(var(--hud-y) + 100px);right:var(--hud-x);width:118px;height:7px;border-radius:4px;background:rgba(8,10,12,.55);box-shadow:inset 0 0 0 1px rgba(244,241,232,.18);overflow:hidden}'
            + '.hud .health[hidden]{display:none}.hud .health i{display:block;height:100%;border-radius:4px;background:#62cf6b;transition:width .25s}';
          document.head.appendChild(style);
          hpEl = document.createElement('div'); hpEl.className = 'health';
          hpBar = document.createElement('i'); hpEl.appendChild(hpBar);
          hud.appendChild(hpEl);
        }
      }
      if (hpEl && hpBar) {
        hpEl.hidden = !(mode === 'onfoot' || health < 100);
        const pct = Math.round(health);
        if (pct !== hpShown) { hpShown = pct; hpBar.style.width = `${pct}%`; hpBar.style.background = pct < 30 ? '#e0463a' : '#62cf6b'; }
      }
      crowd.begin();
      // A rider is inside the car with the camera on their seat: drawing them fills the view.
      if (mode === 'onfoot' && !rideSeat) {
        foot.animate(dt);
        drawFeet.lerpVectors(prevFeet, curFeet, alpha);
        if (hero) hero.draw(drawFeet, foot.yaw, foot.gait); else crowd.add(drawFeet, foot.yaw, foot.gait, look);
      } else if (mode === 'onfoot' && rideSeat && pose) {
        // In place and posed: dancing with the square, tai chi with the park.
        poseT += dt;
        foot.gait.update({ speed: 0, action: pose, t: poseT }, dt, 0.3);
        drawFeet.copy(rideSeat.pos);
        if (hero) hero.draw(drawFeet, rideSeat.yaw, foot.gait); else crowd.add(drawFeet, rideSeat.yaw, foot.gait, look);
      } else if (mode === 'driving' && twoWheeler()) {
        // The pelvis on the saddle, the saddle leaning with the drawn body, the feet-root under it.
        const two = twoWheeler()!, seat = SEAT[two], lean = v.lean;
        seatPos.set(seat[0], seat[1], seat[2]).applyEuler(new THREE.Euler(lean.pitch, 0, lean.roll)).applyQuaternion(v.renderQuat).add(v.renderPos);
        seatFwd.set(0, 0, 1).applyQuaternion(v.renderQuat);
        rideMotion.ride = two; rideMotion.lean = lean.roll; rideMotion.speed = v.car.forwardSpeed;
        foot.gait.update(rideMotion, dt, 0.3);
        seatPos.y -= SKELETON[J.pelvis].offset[1] * foot.gait.scale;
        if (hero) hero.draw(seatPos, Math.atan2(seatFwd.x, seatFwd.z), foot.gait); else crowd.add(seatPos, Math.atan2(seatFwd.x, seatFwd.z), foot.gait, look);
      } else if (leapS) {
        // in the air between the cars
        leapAt(Math.min(1, leapS.t / LEAP_SECS), leapPos);
        foot.gait.update({ speed: 0, action: 'air', t: leapS.t + 0.3 }, dt, 0.3);
        const car = v.car, dx = leapTo.x - leapFrom.x, dz = leapTo.z - leapFrom.z, dd = Math.hypot(dx, dz) || 1;
        const yaw = Math.atan2(car.fwd.x * 0.8 + dx / dd, car.fwd.z * 0.8 + dz / dd);
        if (hero) hero.draw(leapPos, yaw, foot.gait); else crowd.add(leapPos, yaw, foot.gait, look);
      } else hero?.hide();
    },
  };
  engine.add(api);
}
