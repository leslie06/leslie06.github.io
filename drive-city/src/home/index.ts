import * as THREE from 'three';
import { project } from '../city/Geo';
import type { Engine } from '../core/Engine';
import { t } from '../core/I18n';
import { CG, groups } from '../core/Physics';
import type { HomeAmbience, HomeApi, HudApi, MissionApi, PlayerApi, RenderApi, VehicleApi, WantedApi, HomeCueKind } from '../game/Contracts';
import type { RenderSystem } from '../render/RenderSystem';
import type { TravelApi } from '../travel';
import type { EstateApi } from '../estate';
import { ANCHOR, DOOR, GARAGE, PLOT } from './Layout';
import { HomeCat } from './Cat';
import { HomeTv } from './Tv';
import { Guests } from './Guests';
import { Seats } from './Seats';
import { DeskPanel } from './Desk';
import { Yard } from './Yard';
import { Fridge } from './Fridge';
import { ArcadeScreen } from './Arcade';
import { Hoop } from './Hoop';
import { Safe } from './Safe';
import type { ContactsApi } from '../contacts';
import type { DamageApi } from '../damage';
import { House, HOUSE as NEW } from './House';
import { Progress } from './Progress';
import type { DistrictApi } from '../district';
import type { CameraApi } from '../game/Contracts';
import { garageDoor, villaMaterials } from './Villa';

/**
 * Home: the garage door opens for you, and parking inside banks the day.
 *
 * The door is a roller: its top is pinned at the head of the opening and the panel is scaled down
 * as it opens, which is both what a roller door does and the one animation that needs no second
 * body. Its collider is a plain static box that is switched off once the door is more than a third
 * open - the door opens from 16 m away, so the car is never in the opening while it is moving.
 *
 * Parking in the garage is the save: cash is already persisted by missions/, so what this adds is
 * the rest of a safehouse - the wanted level goes, the player is patched up, and the state is
 * written to localStorage so a later session can read what you came home with.
 */

const SAVE_KEY = 'drivecity.home.v1';
/** Where to stand at the guest room's bed (its west side), and the grill on the terrace (house.py). */
const GUEST_BED = { x: -1.9, z: -11.9 }, GRILL = { x: -13.2, z: -14.85 };
/** The safe's door (its west face, at the dial). */
const SAFE_AT = { x: -6.62, z: -8.86 };
/**
 * Where to stand for the hall's key board (home/Progress.ts hangs it on the west wall at x -11.87, z -5.7): out in the
 * hall, not against the wall, where the bench by the front door would push you away.
 */
const KEYBOARD = { x: -10.85, z: -5.8 };
/** Don't re-save while the car simply sits there. */
const SAVE_COOLDOWN = 45;
/** Slower than this counts as parked. */
const PARKED_SPEED = 1.6;

export interface HomeSave {
  /** ms since epoch. */
  at: number;
  cash: number;
  car: { body: string; upper: string; lower: string; taxi: boolean } | null;
  tod: number;
}

export function readHomeSave(): HomeSave | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw ? (JSON.parse(raw) as HomeSave) : null;
  } catch { return null; }
}

/** The villa with the handles poses and probes drive it by. */
export interface HomeSystem extends HomeApi {
  debug: { save(): void; bed(): { x: number; z: number }; setDoor(u: number): void; state(): { door: number; atHome: boolean; savedAt: number }; house?: House | null; arcade?: ArcadeScreen | null; hoop?: Hoop | null; fridge?: Fridge | null; cat?: HomeCat | null; tv?: HomeTv | null; guests?: Guests | null; seats?: Seats | null; yard?: Yard | null; desk?: DeskPanel | null };
}

export async function install(engine: Engine): Promise<void> {
  const player = engine.get<PlayerApi>('player');
  if (!player) return;
  const env = engine.get<RenderSystem & { uniforms: import('../game/Contracts').EnvUniforms }>('render')?.uniforms
    ?? { uNight: { value: 0 }, uWet: { value: 0 }, uTime: { value: 0 } };

  // The door sits in the same frame as the landmark: villa-local metres at the villa's anchor.
  const [ax, az] = project(ANCHOR.lat, ANCHOR.lon);
  const root = new THREE.Group();
  root.name = 'home';
  root.position.set(ax, 0, az);
  root.rotation.y = -ANCHOR.headingDeg * Math.PI / 180;
  engine.scene.add(root);

  // Pinned at the head of the opening, hanging down: scaling y closes it.
  const door = garageDoor(villaMaterials(env));
  const doorPivot = new THREE.Group();
  // on the garage's west wall, centred on its line
  const doorX = GARAGE.x0;
  doorPivot.position.set(doorX, DOOR.h, DOOR.z);
  door.position.y = -DOOR.h / 2;
  doorPivot.add(door);
  root.add(doorPivot);

  const { R, world } = engine.physics;
  const body = world.createRigidBody(R.RigidBodyDesc.fixed());
  const doorCol = world.createCollider(
    R.ColliderDesc.cuboid(DOOR.t / 2, DOOR.h / 2, DOOR.w / 2)
      .setTranslation(ax + doorX, DOOR.h / 2, az + DOOR.z)
      .setCollisionGroups(groups(CG.WORLD, CG.ALL)),
    body);
  engine.physics.tag(doorCol, { surface: 'metal', tag: 'home:door' });

  const doorAt = new THREE.Vector3(ax + doorX, 1.2, az + DOOR.z);
  // the new house (?home=new): its rooms come in as the player nears, and it knows which room a point is in
  const house = new House(engine, root, env);
  const progress = house ? new Progress(engine, house, root) : null;
  const cat = house ? new HomeCat(house, root, `${import.meta.env.BASE_URL}models/home/`) : null;
  const catAt = new THREE.Vector3();
  const tv = house ? new HomeTv(engine, house, root, env) : null;
  const guests = house ? new Guests(engine, ax, az) : null;
  // things to do with what stands about (2026-12-02, 「给摆设加互动」): the old set's racing game, the hoop on the court,
  // the bath's water, the grill
  const arcade = new ArcadeScreen(engine, house, root);
  const hoop = new Hoop(engine, root, ax, az);
  hoop.onSound = (kind, x, y, z, v) => sound(kind, x, y, z, v, true);
  const bathWater = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 1.59).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x9fd0d8, transparent: true, opacity: 0, depthWrite: false }));
  bathWater.position.set(-0.53, NEW.levels.upper + 0.46, -6.875); bathWater.name = 'home-bathwater'; bathWater.visible = false;
  root.add(bathWater);
  let soak = 0, soaked = false, grillT = -1, wonTonight = false;
  const TOUCHY = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  arcade.onResult = (won, secs, best) => {
    const withXiaoyu = !!guests?.present.includes('xiaoyu'), s = secs.toFixed(1);
    hud()?.toast(t(!won ? (withXiaoyu ? 'home.arcade.loseXiaoyu' : 'home.arcade.lose') : best ? 'home.arcade.best' : withXiaoyu ? 'home.arcade.winXiaoyu' : 'home.arcade.win', { s }), 4);
    // beating her at her own game is worth something, once an evening
    if (won && withXiaoyu && !wonTonight) { wonTonight = true; engine.get<ContactsApi>('contacts')?.addFriendship('xiaoyu', 2); }
  };
  // somewhere to sit (the sofa, the study's chair, the tea table, the terrace), the study's computer, the lamps outside
  const seats = house ? new Seats(engine, ax, az) : null;
  const desk = house ? new DeskPanel(engine) : null;
  const yard = house ? new Yard(engine, root, ax, az) : null;
  // the cat comes for the tin (and for any opening of the door: home/Cat.ts `beg`)
  const fridge = new Fridge(engine, house, root, () => cat?.beg(engine.get<RenderApi>('render')?.timeOfDay ?? 12));
  // the study's safe (home/Safe.ts): its dial, its bolt, the notes counted in and out
  const safe = new Safe(engine, house, root, (kind) => sound(kind, SAFE_AT.x, NEW.levels.ground + 0.45, SAFE_AT.z, 1));
  let wasSeat: string | null = null;
  // (a touch screen has no N: the set and the radio change by themselves there)
  const KEYS = !(typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  if (seats) seats.upLabel = (id) => t(KEYS && id === 'sofa' ? 'home.seat.upTv' : KEYS && id === 'terrace' ? 'home.seat.upRadio' : id === 'console' ? 'home.seat.upConsole' : 'home.seat.up');
  // (`?homefetch=0`: no fetching ahead, for the probe that watches a slow download from the yard)
  let wasHome = false, away = 0, waitT = 0, sayT = 0, asked = new URLSearchParams(location.search).get('homefetch') === '0';
  const SHOT = new URLSearchParams(location.search).has('shot');
  // what there is to hear (audio/HomeSounds.ts), in world coordinates: the fridge, the two wall clocks, the set, the cat
  const fr0 = NEW.spots.fridge;
  const amb: HomeAmbience = {
    indoor: false,
    fridge: { x: ax + fr0[0] - 0.85, y: NEW.levels.ground + 1, z: az + fr0[1] },
    clocks: [{ x: ax - 3.92, y: NEW.levels.ground + 1.9, z: az - 11.2 }, { x: ax - 11.86, y: NEW.levels.ground + 1.9, z: az - 5.05 }],
    tv: { x: 0, y: 0, z: 0, on: false, text: '', seq: 0 },
    cat: { x: 0, y: 0, z: 0, purr: 0, meows: 0 },
    shower: 0,
    // out of doors, and the bath (2026-12-02, 「做这两样吧」): audio/HomeSounds.ts
    fire: { x: ax - 20.0, y: NEW.levels.upper + 0.39, z: az - 9.0, lit: 0 },
    grill: { x: ax + GRILL.x, y: NEW.levels.upper + 0.9, z: az + GRILL.z, on: false },
    bath: { x: ax - 0.53, y: NEW.levels.upper + 0.46, z: az - 6.875, tap: 0, in: false },
    pool: { x: ax + 7.0, y: 0.2, z: az + 1.5, in: false },
    cues: [],
  };
  /** A one-off sound (villa frame): the hoop's, a splash, the safe's. Kept few: audio/ empties the list only while it runs. */
  const sound = (kind: HomeCueKind, x: number, y: number, z: number, v = 1, out = false): void => {
    const q = amb.cues!;
    if (q.length > 12) q.shift();
    q.push({ kind, x: ax + x, y, z: az + z, v, out });
  };
  let tapT = 0;
  const camPos = new THREE.Vector3();
  const here3: { x: number; y: number; z: number; level: 0 | 1 } = { x: 0, y: 0, z: 0, level: 0 };
  let washed = 0, dined = -1e9;
  const hud = () => engine.get<HudApi>('hud');
  /** Villa-local position of the player (the villa's heading is 0, so this is a translation). */
  const local = (out: THREE.Vector2): THREE.Vector2 => {
    const p = player.position;
    return out.set(p.x - ax, p.z - az);
  };

  let open = 0, want = 0, savedAt = 0, cooldown = 0, atHome = false, greeted = 0;
  const here = new THREE.Vector2();
  // the master bed (estate/'s sleep, as in the courtyard's 东厢房): where its prompt is, upstairs
  const bedAt = { x: ax + NEW.spots.bed[0], z: az + NEW.spots.bed[1] };

  const save = () => {
    const v = engine.get<VehicleApi>('vehicle');
    const cash = engine.get<MissionApi>('missions')?.cash ?? 0;
    const look = v?.look;
    const data: HomeSave = {
      at: Date.now(),
      cash,
      car: look ? {
        body: look.body ?? 'sedan',
        upper: `#${look.upper.getHexString()}`,
        lower: `#${look.lower.getHexString()}`,
        taxi: look.taxi,
      } : null,
      tod: engine.get<RenderApi>('render')?.timeOfDay ?? 0,
    };
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch { /* private mode */ }
    savedAt = data.at;
    cooldown = SAVE_COOLDOWN;
    player.heal(100);
    engine.get<WantedApi>('wanted')?.clear();
    hud()?.toast(t('home.saved', { cash }));
  };

  const inGarage = (x: number, z: number): boolean =>
    x > GARAGE.x0 && x < GARAGE.x1 && z > GARAGE.z0 && z < GARAGE.z1;

  const api: HomeSystem = {
    name: 'home',
    get atHome() { return atHome; },
    get doorOpen() { return open; },
    get savedAt() { return savedAt; },
    get ambience() { return house?.near ? amb : null; },
    debug: {
      save,
      bed: () => bedAt,
      setDoor(u) { open = want = Math.max(0, Math.min(1, u)); doorCol.setEnabled(open < 0.35); },
      state() { return { door: open, atHome, savedAt }; },
      house, arcade, hoop, fridge, cat, tv, guests, seats, yard, desk,
    },

    fixedUpdate(dt) {
      cooldown = Math.max(0, cooldown - dt);
      local(here);
      atHome = Math.abs(here.x) < PLOT.hw && Math.abs(here.y) < PLOT.hd;
      if (atHome) {
        if (greeted <= 0) { hud()?.toast(t('home.welcome')); greeted = 120; }
      } else if (greeted > 0) greeted = Math.max(0, greeted - dt);

      // Open for whoever comes up the drive, on foot or in a car; hysteresis so it does not flap.
      const d = player.position.distanceTo(doorAt);
      want = d < DOOR.open ? 1 : d > DOOR.shut ? 0 : want;
      const step = dt / DOOR.time;
      open = want > open ? Math.min(want, open + step) : Math.max(want, open - step);
      doorCol.setEnabled(open < 0.35);

      // Parking inside is the save.
      const v = engine.get<VehicleApi>('vehicle');
      if (v && v.occupied && player.mode === 'driving' && cooldown <= 0) {
        const car = v.car;
        const cx = car.pos.x - ax, cz = car.pos.z - az;
        if (inGarage(cx, cz) && car.vel.length() < PARKED_SPEED) save();
      }
    },

    update(dt: number) {
      // A zero scale is degenerate; leave a sliver of panel in the head.
      doorPivot.scale.y = Math.max(0.02, 1 - open);
      const f = player.foot;
      if (house) {
        // the lamps: off when he has been out a while at night, on room by room when he comes back (not in shot mode:
        // nobody is ever "home" there, and the probes look at lit rooms)
        house.hour = engine.get<RenderApi>('render')?.timeOfDay ?? 12;
        if (!SHOT) { if (atHome) { away = 0; house.arrive(); } else { away += dt; if (away > 25) house.leave(); } }
        house.update(dt, engine.camera.getWorldPosition(camPos));
        // the file is 6-9 MB and the mirror gives a few hundred KB a second: fetch it ahead for someone who has saved here
        // before (40 s into play, quietly) or who is within a kilometre and a half, and say so while he waits in the yard
        if (!house.ready) {
          waitT += dt;
          if (!asked && (Math.hypot(camPos.x - ax, camPos.z - az) < 1500 || (waitT > 40 && readHomeSave()))) { asked = true; house.prefetch(); }
          if (atHome && (sayT -= dt) <= 0) { sayT = 1; hud()?.toast(house.progress < 1 ? t('home.loading', { p: Math.round(house.progress * 100) }) : t('home.loadingSoon'), 1.6); }
        } else if (!house.furnished && f && !player.riding && house.roomAt(f.pos.x - ax, f.pos.y, f.pos.z - az) && (sayT -= dt) <= 0) {
          // the shell is up, the furniture is still coming: said once he is in a room
          sayT = 1; hud()?.toast(t('home.furnishing', { p: Math.round(house.furnProgress * 100) }), 1.6);
        }
        progress?.update(dt);
        const cam = engine.get<CameraApi>('camera');
        // (in one of the house's own seats he is still in the room; in a taxi at the gate he is not)
        const room = f && (!player.riding || seats?.seated) ? house.roomAt(f.pos.x - ax, f.pos.y, f.pos.z - az) : null;
        if (cam) cam.indoorHome = room && room !== 'garage' ? 1 : 0;
        // the cat (home/Cat.ts): it comes to the door when he drives in, and can be stroked
        const hour = engine.get<RenderApi>('render')?.timeOfDay ?? 12;
        if (cat) {
          if (atHome && !wasHome) cat.arrive(hour);
          wasHome = atHome;
          const inHouse = f && room && room !== 'garage';
          if (inHouse) { here3.x = f.pos.x - ax; here3.y = f.pos.y; here3.z = f.pos.z - az; here3.level = f.pos.y > (NEW.levels.ground + NEW.levels.upper) / 2 ? 1 : 0; }
          cat.update(dt, hour, inHouse ? here3 : null, house.near);
          if (inHouse && cat.visible && cat.level === here3.level && Math.hypot(here3.x - cat.pos.x, here3.z - cat.pos.z) < 1.25) {
            cat.world(root, catAt);
            player.offer?.({ x: catAt.x, z: catAt.z, r: 1.25, label: t('home.cat.pet'), kind: 'cat', use: () => {
              const how = cat.pet();
              hud()?.toast(t(how === 'asleep' ? 'home.cat.asleep' : (['home.cat.purr1', 'home.cat.purr2', 'home.cat.purr3'] as const)[cat.pets % 3]), 3);
            } });
          }
        }
        // the television (home/Tv.ts): on of an evening; F in front of it turns it on and off
        if (tv) {
          tv.update(dt, hour, !!(f && room && room !== 'garage'));
          if (tv.at && f && room === 'living' && Math.hypot(f.pos.x - ax - tv.at.x, f.pos.z - az - tv.at.z - 0.9) < 1.0) {
            player.offer?.({ x: ax + tv.at.x, z: az + tv.at.z + 0.9, r: 1.0, label: t(tv.on ? 'home.tv.off' : 'home.tv.on'), use: () => tv.toggle() });
          }
        }
        // friends at the tea table in the yard of an evening (home/Guests.ts)
        guests?.update(hour, house.near && house.furnished);   // (they sit on the furniture: its file first)
        if (!guests?.present.includes('xiaoyu')) wonTonight = false;   // (she has gone home: tomorrow evening counts again)
        // the old set: 小雨's game when she is in, his when he has the pad (the gas is the one key)
        arcade.update(dt, !!guests?.present.includes('xiaoyu'), seats?.seated === 'console' && engine.input.state.forward > 0.3);
        // the hoop on the court
        hoop.update(dt, house.ready);
        // the lamps outside: on with the house's at night, the fire with them (home/Yard.ts)
        yard?.update(dt, house.ready, house.isNight, house.outside, house.glow);
        // somewhere to sit (home/Seats.ts), and what each seat is for
        if (seats) {
          if ((atHome && house.furnished) || seats.seated) seats.update(dt, room);
          const seat = seats.seated;
          if (seat !== wasSeat) {
            if (seat === 'sofa') { tv?.watch(); cat?.join(hour); }
            if (seat === 'tea') hud()?.toast(t(guests?.present.includes('laok') ? 'home.seat.teaWith' : 'home.seat.teaAlone'), 3.5);
            // a meal at the table: health back and a while of taking less hurt, the cat comes for its share
            if (seat === 'dining') {
              const now = performance.now();
              if (now - dined < 180000) hud()?.toast(t('home.seat.dinedAlready'), 3);
              else { dined = now; player.heal(100); player.guard?.(0.7, 300); hud()?.toast(t('home.seat.dined', { m: 5 }), 4); cat?.beg(hour); }
            }
            // (the radio is the car's: if he has it switched off, it is off here too)
            if (seat === 'terrace') hud()?.toast(t(engine.get<{ name: string; radio: { station: string | null } | null }>('audio')?.radio?.station ? 'home.seat.terraceSay' : KEYS ? 'home.seat.terraceOff' : 'home.seat.terraceQuiet'), 3.5);
            if (seat === 'console') { arcade.start(); hud()?.toast(t(TOUCHY ? 'home.arcade.howTouch' : 'home.arcade.how'), 6); }
            if (wasSeat === 'console') arcade.stop();
            if (seat === 'bath') { soak = 0; soaked = false; tapT = 3.5; hud()?.toast(t('home.bath.in'), 3); }
            if (seat === 'pool') { soak = 0; soaked = false; hud()?.toast(t('home.pool.in'), 3); }
            if (seat === 'lounger') hud()?.toast(t(house.isNight ? 'home.lounger.night' : 'home.lounger.day'), 3);
            wasSeat = seat;
          }
          // the set's next programme on N; the study's chair is for the computer, and closing it gets him up
          if (seat === 'sofa' && engine.input.state.radioPressed) tv?.zap();
          if (seat === 'desk' && seats.t > 0.7 && desk && !desk.open) { if (!desk.present(() => seats.stand())) seats.stand(); }
          amb.radio = seat === 'terrace';
          // a soak: the bath fills, health comes back faster, and after a while he is the better for it
          const inBath = seat === 'bath', mw = bathWater.material as THREE.MeshBasicMaterial;
          mw.opacity += ((inBath ? 0.72 : 0) - mw.opacity) * Math.min(1, dt * 2.5);
          bathWater.visible = mw.opacity > 0.02;
          mw.color.setHex(0x9fd0d8).multiplyScalar(house.shade('mbath') * 1.6);
          // what there is to hear of it: the tap while it fills, the water, the fire and the grill out on the terrace
          tapT = inBath ? Math.max(0, tapT - dt) : 0;
          amb.bath!.tap = tapT; amb.bath!.in = inBath; amb.pool!.in = seat === 'pool';
          amb.fire!.lit = yard?.fire ?? 0;
          amb.grill!.on = grillT >= 0 || !!guests?.present.includes('daliu');
          if (inBath || seat === 'pool') {
            soak += dt;
            if (player.health < 100) player.heal(6 * dt);
            if (soak > 8 && !soaked) {
              soaked = true;
              if (inBath) { player.guard?.(0.75, 300); hud()?.toast(t('home.bath.done', { m: 5 }), 4); } else hud()?.toast(t('home.pool.done'), 3.5);
            }
          }
        }
        // for the ears: is the camera in a room, where the set and the cat are
        const cr = house.roomAt(camPos.x - ax, camPos.y - 0.3, camPos.z - az);
        amb.indoor = !!cr && cr !== 'garage';
        if (tv?.at && amb.tv) { amb.tv.x = ax + tv.at.x; amb.tv.y = tv.at.y; amb.tv.z = az + tv.at.z; amb.tv.on = tv.on; amb.tv.text = tv.speech.text; amb.tv.seq = tv.speech.seq; }
        if (cat && amb.cat) { amb.cat.x = ax + cat.pos.x; amb.cat.y = cat.pos.y; amb.cat.z = az + cat.pos.z; amb.cat.purr = cat.visible ? cat.purr : 0; amb.cat.meows = cat.meows; }
        // the fridge (home/Fridge.ts): the door swings open on a full fridge, and a list to eat or drink anything from
        fridge.update(dt);
        safe.update(dt);
        const fr = NEW.spots.fridge;
        if (f && room === 'kitchen' && !fridge.isOpen && Math.hypot(f.pos.x - ax - fr[0], f.pos.z - az - fr[1]) < 1.3) {
          player.offer?.({ x: ax + fr[0], z: az + fr[1], r: 1.3, label: t('home.fridge'), use: () => {
            fridge.use();
            cat?.beg(engine.get<RenderApi>('render')?.timeOfDay ?? 12);
          } });
        }
        const at = (k: string, r: number): boolean => { const p = NEW.spots[k]; return !!f && !!p && Math.hypot(f.pos.x - ax - p[0], f.pos.z - az - p[1]) < r; };
        const offer = (k: string, r: number, label: string, use: () => void) => { const p = NEW.spots[k]; player.offer?.({ x: ax + p[0], z: az + p[1], r, label, use }); };
        const sleep = () => { const why = engine.get<EstateApi>('estate')?.sleep(); if (why) hud()?.toast(why, 3); };
        // the key board in the hall: a key a place he owns; F reads the books' line (estate/)
        if (room === 'hall' && f && Math.hypot(f.pos.x - ax - KEYBOARD.x, f.pos.z - az - KEYBOARD.z) < 1.2) {
          player.offer?.({ x: ax + KEYBOARD.x, z: az + KEYBOARD.z, r: 1.2, label: t('home.keys'), use: () => {
            const line = engine.get<EstateApi>('estate')?.line ?? '';
            hud()?.toast(line || t('home.keysNone'), 4.5);
          } });
        }
        // upstairs: the bed, the dressing room's rail (what he owns, nothing for sale), the shower
        if (room === 'master' && at('bed', 1.5)) offer('bed', 1.5, t('est.offer.bed'), sleep);
        // the guest room's bed is a bed too
        if (room === 'guest' && f && Math.hypot(f.pos.x - ax - GUEST_BED.x, f.pos.z - az - GUEST_BED.z) < 1.4) player.offer?.({ x: ax + GUEST_BED.x, z: az + GUEST_BED.z, r: 1.4, label: t('est.offer.bed'), use: sleep });
        // the garage's bench: the car in the garage is put right, for nothing
        if (room === 'garage' && at('bench', 1.6)) offer('bench', 1.6, t('home.bench'), () => {
          const v = engine.get<VehicleApi>('vehicle'), c = v?.car;
          const inside = !!c && c.pos.x - ax > GARAGE.x0 && c.pos.x - ax < GARAGE.x1 && c.pos.z - az > GARAGE.z0 && c.pos.z - az < GARAGE.z1;
          if (inside) engine.get<DamageApi>('damage')?.repair(c);
          hud()?.toast(t(inside ? 'home.bench.done' : 'home.bench.noCar'), 3);
        });
        // the grill on the terrace: 大刘 hands over two skewers if he is at it, else he grills his own (a few seconds)
        if (grillT >= 0) {
          grillT += dt;
          if (grillT > 4.5 || !player.riding) {
            if (player.riding) { player.setPose?.(null); player.setRiding(null, { x: ax + GRILL.x, y: NEW.levels.upper + 0.05, z: az + GRILL.z + 0.75, yaw: Math.PI }); player.heal(50); hud()?.toast(t('home.grill.done'), 3.5); }
            grillT = -1;
          }
        } else if (f && !player.riding && room === null && f.pos.y > NEW.levels.upper - 0.3 && Math.hypot(f.pos.x - ax - GRILL.x, f.pos.z - az - GRILL.z) < 1.7) {
          const daliu = !!guests?.present.includes('daliu');
          player.offer?.({ x: ax + GRILL.x, z: az + GRILL.z, r: 1.7, label: t(daliu ? 'home.grill.daliu' : 'home.grill'), use: () => {
            if (daliu) { player.heal(50); hud()?.toast(t('home.grill.fromDaliu'), 3.5); return; }
            player.setRiding({ pos: new THREE.Vector3(ax + GRILL.x, NEW.levels.upper, az + GRILL.z + 0.7), yaw: Math.PI });
            player.setPose?.('cook', 0);
            grillT = 0; hud()?.toast(t('home.grill.cooking'), 3);
          } });
        }
        // the safe in the study's corner: money in and out (home/Safe.ts)
        if (room === 'study' && at('safe', 1.3) && !safe.isOpen) offer('safe', 1.3, t('home.safe'), () => safe.use());
        if (room === 'closet' && at('wardrobe', 1.4)) offer('wardrobe', 1.4, t('home.wardrobe'), () => { engine.get<DistrictApi>('district')?.wearPanel('owned', t('home.wardrobeSign'), t('home.wardrobeGreet')); });
        if (room === 'mbath' && at('shower', 1.2)) offer('shower', 1.2, t('home.shower'), () => {
          const now = performance.now();
          if (now - washed < 60000) { hud()?.toast(t('home.clean'), 2.5); return; }
          washed = now; player.heal(40); hud()?.toast(t('home.showered'), 3); amb.shower++;
        });
        return;
      }
    },
  };
  engine.add(api);
  // 快速前往 (travel/): home - driving, the car comes in at the gate and stops on the drive, facing the house
  const tr = engine.get<TravelApi>('travel');
  tr?.register({ id: 'home', group: 'home', label: 'travel.home', x: ax - 30, z: az - 10, go: () => {
    void tr.land({ car: { x: ax - 38, z: az - 10, yaw: Math.PI / 2 }, foot: { x: ax - 34, z: az - 10, yaw: Math.PI / 2 }, caption: t('travel.homeArrived'), footCaption: t('travel.homeArrivedFoot'), look: 0 });
  } });
  // Built here rather than streamed, but it still needs the night/wet/shadow patch a tile gets.
  queueMicrotask(() => engine.get<RenderSystem>('render')?.prepare?.(root));
}
