import * as THREE from 'three';
import type RAPIER_NS from '@dimforge/rapier3d-compat';
import type { Engine, System } from '../core/Engine';
import { CG, groups } from '../core/Physics';
import { lang, t } from '../core/I18n';
import type { CameraApi, HudApi, Interaction, MissionApi, PlayerApi, WantedApi } from '../game/Contracts';
import type { NavSystem } from '../nav';
import type { CheckinApi } from '../checkin';
import type { TravelApi } from '../travel';
import type { UiApi } from '../ui';
import type { AirRow } from '../garage/GarageMenu';
import { TILE } from '../city/Geo';
import { shotMode } from '../debug/ShotMode';
import { HeliFlight, type HeliInput } from './Heli';
import { HeliMesh } from './HeliModel';
import { FlightCam } from './FlightCam';
import { AirHud } from './AirHud';
import { PADS, padDecal, type Pad } from './Pads';
import { Roofs, type Bld } from './Roofs';
import { Boom } from './Boom';
import { PlaneFlight, PLANE } from './Plane';
import { PlaneMesh } from './PlaneModel';

export type AirKind = 'heli' | 'plane';

/** 租一次、买一架（§11：比最贵的车（蛮牛 5 万）高一截）、摔了修。 */
export const AIR_PRICE = { heliRent: 300, heli: 80000, planeRent: 500, plane: 150000, repair: 2000 };
/** 飞出数据框多远开始喊、直升机和小飞机各多远（§4.8、§5.3）。 */
const OUT = { heli: 1500, plane: 3000 };
/** 撞多重（米/秒）：以下没事、以上掉血、再以上失控（§4.7）。 */
const HIT = { soft: 6, hard: 18 };
/** 丢下的飞机离玩家多远收走。 */
const ABANDON = 1500;
const SAVE_KEY = 'drivecity.aircraft.v1';

interface Save { heli: boolean; plane: boolean; m: number; roofs: number; air: string[] }

/** 一架飞机的飞行模型（直升机、小飞机共用的那部分）。 */
interface Flight {
  readonly body: RAPIER_NS.RigidBody;
  readonly vel: THREE.Vector3;
  yaw: number; pitch: number; bank: number; alt: number;
  landed: boolean; falling: boolean; impact: number; top: number;
  place(x: number, y: number, z: number, yaw: number): void;
  step(dt: number, inp: HeliInput | null, floor: number, cap: number): void;
  dispose(): void;
}
interface Mesh { root: THREE.Group; spin: number; place(p: THREE.Vector3Like, yaw: number, pitch?: number, bank?: number): void; animate(dt: number, time: number): void }

interface Craft {
  kind: AirKind;
  own: boolean;
  flight: Flight;
  mesh: Mesh;
  hp: number;
  prev: THREE.Vector3;
  cur: THREE.Vector3;
  prevYaw: number;
  /** 这一段飞了多少米。 */
  leg: number;
  /** 上一次落的楼顶。 */
  roof: string | null;
  /** 现在脚下的楼（地板是它的顶）。 */
  under: Bld | null;
  /** 坠毁了、正在等爆炸后的收尾。 */
  dead: boolean;
}

export interface AircraftApi extends System {
  /** 玩家坐在驾驶座上（落地了也算；下了飞机就不是）。 */
  readonly flying: boolean;
  readonly kind: AirKind | null;
  /** 离地高度、速度（米/秒）。 */
  readonly alt: number;
  readonly speed: number;
  /** 买了哪些。 */
  readonly owned: { heli: boolean; plane: boolean };
  /** 镜头到玩家那架转着的旋翼多远（声音用），转速 0–1。没有就是 Infinity。 */
  readonly rotorDistance: number;
  readonly rotorSpin: number;
  /** 小飞机的螺旋桨：离镜头多远、油门 0–1。 */
  readonly propDistance: number;
  readonly propThrottle: number;
  dealerRows(): AirRow[];
  buy(kind: string): boolean;
  /** 公务机坪和去跑道的滑行道上：小飞机的主人在这里不算闯空侧（police/）。 */
  allowedAirside(x: number, z: number): boolean;
  debug: unknown;
}

export function installAircraft(engine: Engine): void {
  const pl = engine.get<PlayerApi>('player')!;
  const nav = () => engine.get<NavSystem>('nav');
  const missions = () => engine.get<MissionApi>('missions');
  const camApi = () => engine.get<CameraApi>('camera');
  const toast = (s: string, secs = 3.5) => engine.get<HudApi>('hud')?.toast(s, secs);
  const playing = () => engine.get<UiApi>('ui')?.state === 'playing' && !nav()?.mapOpen;
  const wanted = () => (engine.get<WantedApi>('wanted')?.level ?? 0) > 0;
  const touch = () => document.body.classList.contains('dc-touch');
  const lite = () => engine.lite;

  let save: Save = { heli: false, plane: false, m: 0, roofs: 0, air: [] };
  try { save = { ...save, ...(JSON.parse(localStorage.getItem(SAVE_KEY) ?? '{}') as Partial<Save>) }; } catch { /* private mode */ }
  const store = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch { /* ignore */ } };

  const roofs = new Roofs(engine, (ix, iz) => nav()?.map.tileMsg(ix, iz) ?? null, TILE);
  const cam = new FlightCam(engine);
  const hud = new AirHud();
  const boom = new Boom(engine.scene);
  const down = { x: 0, y: -1, z: 0 };
  const seat = { pos: new THREE.Vector3(), yaw: 0 };

  // 停机坪：地上的画、停着的那架（镜头附近才画）
  const ground = (x: number, z: number, from = 400): number => {
    const h = engine.physics.raycast({ x, y: from, z }, down, from + 200, groups(CG.CAR, CG.WORLD), true);
    return h ? h.point[1] : 0;
  };
  const padY = (p: Pad) => p.y ?? padGround.get(p.id) ?? 0;
  const padGround = new Map<string, number>();
  const padShow = PADS.map((p) => {
    const decal = padDecal(p.y ? 0 : 8.5);
    decal.visible = false;
    engine.scene.add(decal);
    const mesh = new HeliMesh(p.home ? 'owned' : 'civil');
    mesh.root.visible = false;
    engine.scene.add(mesh.root);
    return { pad: p, decal, mesh };
  });
  // 公务机坪的小飞机（第三批）
  let ga: { x: number; z: number; yaw: number; y: number; taxi: number[][] } | null = null;
  const gaMesh = new PlaneMesh(false);
  gaMesh.root.visible = false;
  engine.scene.add(gaMesh.root);

  let craft: Craft | null = null;
  /** 玩家在驾驶座上。 */
  let piloting = false;
  let outT = 0, towerSaid = false;
  let holdId: string | null = null, holdT = 0;
  let rotorDistance = Infinity, propDistance = Infinity;
  let warnT = 0;
  /** 手机上飞起来不留细节地块（见 update 里 detailCut 那段）：省电档，或者低画质的触屏。 */
  const touchLow = engine.quality.tier === 'low' && typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  let landT = 0;
  const log: string[] = [];
  const note = (s: string) => { log.push(`${engine.time.toFixed(1)} ${s}`); if (log.length > 60) log.shift(); };

  const makeCraft = (kind: AirKind, own: boolean, x: number, y: number, z: number, yaw: number): Craft => {
    if (craft) dropCraft();
    const flight: Flight = kind === 'heli' ? new HeliFlight(engine.physics, x, y, z, yaw) : new PlaneFlight(engine.physics, x, y, z, yaw);
    if (lite()) flight.top = kind === 'heli' ? 40 : PLANE.liteTop;
    const mesh: Mesh = kind === 'heli' ? new HeliMesh(own ? 'owned' : 'civil') : new PlaneMesh(own);
    engine.scene.add(mesh.root);
    const p = new THREE.Vector3(x, y, z);
    mesh.place(p, yaw);
    const c: Craft = { kind, own, flight, mesh, hp: 100, prev: p.clone(), cur: p.clone(), prevYaw: yaw, leg: 0, roof: null, under: null, dead: false };
    craft = c;
    note(`make ${kind} own=${own} at ${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}`);
    return c;
  };
  const dropCraft = () => {
    const c = craft;
    if (!c) return;
    if (piloting) leaveSeat(null);
    engine.scene.remove(c.mesh.root);
    c.flight.dispose();
    craft = null;
    note('drop');
  };

  // ---------------------------------------------------------------- floor and walls

  /** 脚下能落的地方：地面、桥（射线），楼顶（地图数据），停机坪。 */
  const floorAt = (c: Craft, x: number, y: number, z: number): { y: number; roof: Bld | null } => {
    const hit = engine.physics.raycast({ x, y: y + 1.2, z }, down, y + 1400, groups(CG.CAR, CG.WORLD), true, c.flight.body);
    const g = hit ? hit.point[1] : 0;
    for (const p of PADS) if (p.y !== undefined && Math.hypot(x - p.x, z - p.z) < 12.5 && y > p.y - 3) return { y: p.y, roof: null };
    if (hit?.userData.tag === 'roof' || hit?.userData.tag === 'bridge') return { y: g, roof: null };
    const b = c.kind === 'heli' || y > g + 3 ? roofs.at(x, z) : null;
    if (b && !padBuilding(b) && g + b.h > g) return { y: Math.max(g, g + b.h), roof: b };
    return { y: g, roof: null };
  };
  const padBuilding = (b: Bld) => PADS.some((p) => p.y !== undefined && p.x > b.x0 - 20 && p.x < b.x1 + 20 && p.z > b.z0 - 20 && p.z < b.z1 + 20);

  /** 地图上的楼当墙（身边 3×3 块以外没有碰撞体）：下一步进到一栋比自己高的楼里，就撞上了。 */
  const wall = (c: Craft, gy: number): number => {
    const p = c.flight.body.translation(), v = c.flight.vel;
    const sp = Math.hypot(v.x, v.z);
    if (sp < 1) return 0;
    const ahead = Math.max(1.5, sp * 2 / 60);
    const nx = p.x + v.x / sp * (ahead + 1.6), nz = p.z + v.z / sp * (ahead + 1.6);
    const b = roofs.at(nx, nz);
    if (!b || padBuilding(b) || p.y > gy + b.h - 0.4 || b === c.under) return 0;
    const imp = sp;
    c.flight.vel.x *= -0.15; c.flight.vel.z *= -0.15;
    c.flight.body.setLinvel(c.flight.vel, true);
    return imp;
  };

  /** 前面的地图数据还没来（刚开局爬图还没爬到）：限速 30。 */
  const mapCap = (x: number, z: number, vx: number, vz: number): number => {
    const m = nav()?.map;
    if (!m) return 30;
    const ax = x + vx * 4, az = z + vz * 4;
    return m.tileMsg(Math.floor(ax / TILE), Math.floor(az / TILE)) ? Infinity : 30;
  };

  // ---------------------------------------------------------------- seat

  const takeSeat = (c: Craft) => {
    seat.pos.copy(c.cur); seat.yaw = c.flight.yaw;
    pl.setRiding(seat);
    piloting = true;
    cam.view = c.kind === 'plane' ? 'chase' : cam.view;
    cam.snap();
    const ca = camApi();
    if (ca) ca.override = cam.update;
    hud.showHint(t(c.kind === 'plane' ? (touch() ? 'air.planeHintTouch' : 'air.planeHint') : (touch() ? 'air.hintTouch' : 'air.hint')));
    engine.events.emit('air:board', { kind: c.kind, own: c.own });
    note(`board ${c.kind}`);
  };
  /** 下飞机：人放在左边舱门外（`at` 给了就放那儿）。 */
  const leaveSeat = (at: { x: number; y: number; z: number; yaw: number } | null) => {
    const ca = camApi();
    if (ca && ca.override === cam.update) ca.override = null;
    const was = piloting;
    piloting = false;
    if (!was || !pl.riding) return;
    const c = craft;
    if (!at && c) {
      const p = c.flight.body.translation(), yaw = c.flight.yaw, side = c.kind === 'heli' ? 2.6 : 3.4;
      const lx = Math.cos(yaw), lz = -Math.sin(yaw);
      let x = p.x + lx * side, z = p.z + lz * side;
      // 那边是墙就从右边下
      const w = engine.physics.raycast({ x: p.x, y: p.y + 1, z: p.z }, { x: lx, y: 0, z: lz }, side + 0.8, groups(CG.PED, CG.WORLD), true, c.flight.body);
      if (w) { x = p.x - lx * side; z = p.z - lz * side; }
      const g = engine.physics.raycast({ x, y: p.y + 2, z }, down, 8, groups(CG.PED, CG.WORLD), true, c.flight.body);
      at = { x, y: (g ? p.y + 2 - g.distance : p.y) + 0.05, z, yaw };
    }
    if (at) pl.setRiding(null, at);
    note(`leave at ${at ? `${at.x.toFixed(0)},${at.y.toFixed(1)},${at.z.toFixed(0)}` : '-'}`);
  };

  // ---------------------------------------------------------------- boarding

  const canFly = (): boolean => {
    if (wanted()) { toast(t('air.wanted')); return false; }
    if (missions()?.travelBlocked?.()) { toast(t('air.busy')); return false; }
    return true;
  };
  const pay = (n: number): boolean => {
    const m = missions();
    if (!m || m.cash < n) { toast(t('air.poor', { n })); return false; }
    m.addCash(-n);
    toast(t('air.rented', { n }));
    return true;
  };
  /** 在停机坪上机：自己的免费叫来，不然租。 */
  const boardAt = (p: Pad) => {
    if (!canFly()) return;
    const own = save.heli;
    if (!own && !pay(AIR_PRICE.heliRent)) return;
    const y = padY(p);
    const c = makeCraft('heli', own, p.x, y, p.z, p.yaw);
    takeSeat(c);
  };
  const boardPlane = () => {
    if (!ga || !canFly()) return;
    const own = save.plane;
    if (!own && !pay(AIR_PRICE.planeRent)) return;
    const c = makeCraft('plane', own, ga.x, ga.y + PLANE.rest, ga.z, ga.yaw);
    takeSeat(c);
  };
  const reboard = () => { if (craft && !craft.dead && canFly()) takeSeat(craft); };
  /** 国贸：楼下门口坐电梯，直接坐进楼顶的那架。 */
  const lift = (p: Pad) => {
    if (!canFly()) return;
    const tr = engine.get<TravelApi>('travel');
    const own = save.heli;
    if (!own && (missions()?.cash ?? 0) < AIR_PRICE.heliRent) { toast(t('air.poor', { n: AIR_PRICE.heliRent })); return; }
    // 黑一下：travel/ 的落地动画只管地上，这里直接坐上去
    void (async () => {
      if (tr) await tr.land({ foot: { x: p.door!.x, z: p.door!.z, yaw: p.door!.yaw }, caption: t(p.name) });
      if (!own && !pay(AIR_PRICE.heliRent)) return;
      const c = makeCraft('heli', own, p.x, padY(p), p.z, p.yaw);
      takeSeat(c);
    })();
  };
  const liftDown = (p: Pad) => {
    const d = p.door!;
    const tr = engine.get<TravelApi>('travel');
    if (tr) void tr.land({ foot: { x: d.x, z: d.z, yaw: d.yaw }, caption: t(p.name) });
    else pl.setRiding(null, { x: d.x, y: ground(d.x, d.z, 30) + 0.05, z: d.z, yaw: d.yaw });
  };

  const offer: Interaction = { x: 0, z: 0, r: 1, label: '', use: () => {} };
  const put = (x: number, z: number, r: number, label: string, use: () => void, riding = false) => {
    offer.x = x; offer.z = z; offer.r = r; offer.label = label; offer.use = use; offer.riding = riding; offer.kind = 'air';
    pl.offer?.(offer);
  };

  // ---------------------------------------------------------------- crash

  const crash = (c: Craft) => {
    if (c.flight.falling || c.dead) return;
    c.flight.falling = true;
    c.hp = 0;
    toast(t('air.mayday'), 3);
    camApi()?.shake(1);
    note('mayday');
  };
  const explode = (c: Craft) => {
    if (c.dead) return;
    c.dead = true;
    const p = c.flight.body.translation();
    boom.go(p.x, p.y + 1.2, p.z);
    camApi()?.shake(1.6);
    engine.events.emit('air:crash', { kind: c.kind });
    note(`boom at ${p.x.toFixed(0)},${p.y.toFixed(1)},${p.z.toFixed(0)}`);
    c.mesh.root.visible = false;
    if (piloting) pl.hurt(1000);
    // 买的那架拖回去修好（下次上机前扣钱），租的没了
    if (c.own) {
      const m = missions();
      const fee = Math.min(m?.cash ?? 0, AIR_PRICE.repair);
      if (m && fee > 0) m.addCash(-fee);
      setTimeout(() => toast(t('air.repair', { n: fee }), 4), 6000);
    }
  };

  // ---------------------------------------------------------------- the frame

  const input = (): HeliInput | null => {
    if (!playing()) return { fwd: 0, turn: 0, lift: 0 };
    const s = engine.input.state;
    return { fwd: s.forward - s.back, turn: s.steer, lift: (s.handbrake ? 1 : 0) - (s.nitro ? 1 : 0) };
  };
  const bounds = () => nav()?.bounds ?? null;

  const fixedUpdate = (dt: number) => {
    const c = craft;
    if (!c) return;
    // 被重置回车里了（R、被抓、医院醒来）：人不在座上了
    if (piloting && !pl.riding) { piloting = false; const ca = camApi(); if (ca && ca.override === cam.update) ca.override = null; note('seat lost'); }
    if (c.dead) { if (!piloting) dropCraft(); return; }
    const f = c.flight;
    c.prev.copy(c.cur); c.prevYaw = f.yaw;
    const p = f.body.translation();
    const fl = floorAt(c, p.x, p.y, p.z);
    let inp = piloting ? input() : null;
    // 飞出范围：喊一声，5 秒后自己掉头
    const b = bounds();
    if (piloting && b && inp) {
      const out = OUT[c.kind];
      const outside = p.x < b.x0 - out || p.x > b.x1 + out || p.z < b.z0 - out || p.z > b.z1 + out;
      if (outside) {
        outT += dt;
        if (!towerSaid) { towerSaid = true; toast(t('air.tower'), 5); }
        if (outT > 5) {
          const cx = (b.x0 + b.x1) / 2, cz = (b.z0 + b.z1) / 2;
          let d = Math.atan2(cx - p.x, cz - p.z) - f.yaw; d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
          inp = { fwd: 1, turn: THREE.MathUtils.clamp(-d * 2, -1, 1), lift: c.kind === 'plane' ? 0.2 : 0 };
          if (outT < 5 + dt * 1.5) toast(t('air.towerTurn'), 3);
        }
      } else if (p.x > b.x0 - out + 300 && p.x < b.x1 + out - 300 && p.z > b.z0 - out + 300 && p.z < b.z1 + out - 300) { outT = 0; towerSaid = false; }
    }
    const cap = mapCap(p.x, p.z, f.vel.x, f.vel.z);
    f.step(dt, inp, fl.y, cap);
    // 撞：物理吃掉的速度，或者地图上的墙
    const hit = Math.max(f.impact, f.falling ? 0 : wall(c, fl.roof ? fl.y - fl.roof.h : fl.y));
    if (hit > HIT.soft && !f.falling) {
      c.hp -= (hit - HIT.soft) * 7;
      camApi()?.shake(Math.min(1, hit / 20));
      note(`hit ${hit.toFixed(1)} hp=${c.hp.toFixed(0)}`);
      if (hit > HIT.hard || c.hp <= 0) crash(c);
      else { warnT = 2; toast(t('air.damage'), 1.5); }
    }
    if (f.falling && (f.alt < 0.4 || f.impact > 4)) explode(c);
    const q = f.body.translation();
    c.cur.set(q.x, q.y, q.z);
    // 落地：一段飞完、楼顶
    const wasUnder = c.under;
    c.under = fl.roof;
    if (f.landed && c.leg > 30) {
      engine.events.emit('air:leg', { kind: c.kind, m: Math.round(c.leg) });
      save.m += c.leg; c.leg = 0; store();
    } else if (!f.landed) c.leg += Math.hypot(c.cur.x - c.prev.x, c.cur.z - c.prev.z);
    if (f.landed && c.kind === 'heli' && fl.roof) {
      roofs.cap(fl.roof, fl.y);
      if (fl.roof.key !== c.roof) {
        c.roof = fl.roof.key;
        save.roofs++; store();
        engine.events.emit('air:roof', { key: fl.roof.key, n: save.roofs });
        if (piloting) toast(t('air.roof', { n: save.roofs }));
      }
    }
    void wasUnder;
    if (piloting) { seat.pos.copy(c.cur); seat.yaw = f.yaw; }
  };

  const tmpP = new THREE.Vector3();
  const update = (dt: number, alpha: number) => {
    const c = craft;
    const camPos = engine.camera.position;
    // 停机坪：近了才画
    for (const s of padShow) {
      const p = s.pad, d = Math.hypot(camPos.x - p.x, camPos.z - p.z);
      const near = d < 900;
      if (near && !padGround.has(p.id) && p.y === undefined && d < 400) {
        const g = engine.physics.raycast({ x: p.x, y: 60, z: p.z }, down, 120, groups(CG.CAR, CG.WORLD), true);
        if (g) padGround.set(p.id, g.point[1]);
      }
      const y = padY(p);
      s.decal.visible = near && p.y === undefined;
      s.decal.position.set(p.x, y + 0.04, p.z);
      // 停着的那架：没被开走（自己的停在家里，别的停机坪停的是租的）
      const busy = !!c && !c.dead && Math.hypot(c.cur.x - p.x, c.cur.z - p.z) < 14;
      const show = near && !busy && (p.home ? save.heli && !(c?.own && c.kind === 'heli') : true);
      s.mesh.root.visible = show;
      if (show) { s.mesh.place({ x: p.x, y, z: p.z }, p.yaw); s.mesh.spin = 0; s.mesh.animate(dt, engine.time); }
    }
    // 公务机坪的小飞机
    if (ga) {
      const d = Math.hypot(camPos.x - ga.x, camPos.z - ga.z);
      const busy = !!c && !c.dead && c.kind === 'plane' && Math.hypot(c.cur.x - ga.x, c.cur.z - ga.z) < 16;
      gaMesh.root.visible = d < 1500 && !busy && !(c?.kind === 'plane' && c.own && save.plane && !c.dead && false);
      if (gaMesh.root.visible) { gaMesh.place({ x: ga.x, y: ga.y + PLANE.rest, z: ga.z }, ga.yaw); gaMesh.animate(dt, engine.time); }
    }
    boom.update(dt);
    rotorDistance = Infinity; propDistance = Infinity;
    if (c && !c.dead) {
      const f = c.flight;
      tmpP.lerpVectors(c.prev, c.cur, alpha);
      let dy = f.yaw - c.prevYaw; dy -= Math.round(dy / (Math.PI * 2)) * Math.PI * 2;
      const yaw = c.prevYaw + dy * alpha;
      c.mesh.place(tmpP, yaw, f.pitch, f.bank);
      const want = piloting ? 1 : 0;
      c.mesh.spin += (want - c.mesh.spin) * Math.min(1, dt * (want ? 0.8 : 0.25));
      c.mesh.animate(dt, engine.time);
      const d = camPos.distanceTo(tmpP);
      if (c.kind === 'heli' && c.mesh.spin > 0.03) rotorDistance = d;
      if (c.kind === 'plane' && c.mesh.spin > 0.03) propDistance = d;
      const t2 = cam.target;
      t2.x = tmpP.x; t2.y = tmpP.y; t2.z = tmpP.z; t2.yaw = yaw; t2.pitch = f.pitch; t2.bank = f.bank; t2.alt = f.alt; t2.speed = f.vel.length(); t2.vx = f.vel.x; t2.vy = f.vel.y; t2.vz = f.vel.z;
      // 丢下太远：收走
      if (!piloting && Math.hypot(pl.position.x - c.cur.x, pl.position.z - c.cur.z) > ABANDON) { dropCraft(); if (!c.own) toast(t('air.gone')); }
    }
    roofs.prune(pl.position.x, pl.position.z, 400);
    roofs.trim(craft ? craft.cur.x : pl.position.x, craft ? craft.cur.z : pl.position.z);
    // 飞高了细节半径少一块（§7）：220 米以上少、180 米以下回来；手机上见下
    const st = engine.get<System & { detailCut: number }>('cityStreamer');
    if (st) {
      const fl = piloting && craft ? craft.flight : null;
      const a = fl ? fl.alt : 0;
      let cut = st.detailCut;
      if (engine.lite || touchLow) {
        // 手机（省电档，或者低画质的触屏）离地 70 米以上一块细节都不留，地面、矮楼、高楼全交给远景层；降到 45 米以下、或者落稳 2 秒再装身边的。
        // 2026-12-04「玩了一会就重新加载了」：飞着比开车多出来的内存就是一路装卸的细节地块，手机本来就贴着上限。
        // 同一天晚些「用手机开飞机 一直在不停的重新加载」：第一版还看速度（慢下来就装回来），飞一会停一会就是每次 9 块装了又卸，
        // 回收之前一直顶在 2.8 GB（.scratch/flyphone/wk.mjs PAT=flap）。现在只看高度：一次起飞卸一回，一次降落装一回。
        // 按世界高度算，不按离楼顶的高度：从一栋 70 米的楼上飞过去不算「降下来了」。
        landT = fl && fl.landed ? landT + dt : 0;
        const y = fl && craft && landT < 2 ? craft.cur.y : 0;
        if (y > 70) cut = 99;
        else if (y < 45) cut = 0;
      } else cut = a > 220 ? 1 : a < 180 ? 0 : cut;
      if (cut !== st.detailCut) st.detailCut = cut;
    }
    // 飞行表、镜头切换
    const fc = craft;
    if (piloting && fc) {
      const f = fc.flight;
      warnT -= dt;
      const stall = fc.kind === 'plane' && (f as PlaneFlight).stalled;
      hud.update(dt, true, f.vel.length() * 3.6, f.alt, f.vel.y, Math.max(0, fc.hp), stall ? t('air.stall') : warnT > 0 ? t('air.damage') : '');
      if (playing() && engine.input.state.cameraPressed) { engine.input.state.cameraPressed = false; toast(t(`air.view.${cam.cycle()}` as 'air.view.chase'), 1.2); }
    } else hud.update(dt, false, 0, 0, 0, 0, '');
    if (!playing()) return;
    // F：下飞机、上飞机、租、坐电梯
    if (piloting && fc && !fc.dead) {
      const f = fc.flight;
      const still = f.landed && f.vel.length() < 1.2;
      if (still) put(pl.position.x, pl.position.z, 1, t('air.exit'), () => leaveSeat(null), true);
      // 空中打卡：在地标上空 150 米内悬停 3 秒
      airCheckin(dt, fc);
      return;
    }
    if (pl.mode !== 'onfoot' || pl.riding) return;
    const fp = pl.foot?.pos ?? pl.position;
    if (c && !c.dead && Math.hypot(fp.x - c.cur.x, fp.z - c.cur.z) < (c.kind === 'heli' ? 6 : 7) && Math.abs(fp.y - c.cur.y) < 3) {
      put(c.cur.x, c.cur.z, 7, t(c.kind === 'plane' ? 'air.boardPlane' : c.own ? 'air.boardOwn' : 'air.board'), reboard);
      return;
    }
    for (const s of padShow) {
      const p = s.pad, y = padY(p);
      if (p.home && !save.heli) continue;
      if (Math.hypot(fp.x - p.x, fp.z - p.z) < 8 && Math.abs(fp.y - y) < 3) {
        put(p.x, p.z, 8, save.heli ? t('air.boardOwn') : t('air.rent', { n: AIR_PRICE.heliRent }), () => boardAt(p));
        return;
      }
      if (p.door && Math.hypot(fp.x - p.door.x, fp.z - p.door.z) < 5 && fp.y < 8) { put(p.door.x, p.door.z, 5, t('air.lift'), () => lift(p)); return; }
      if (p.door && p.y !== undefined && fp.y > p.y - 4 && Math.hypot(fp.x - p.x, fp.z - p.z) < 30) { put(fp.x + 2, fp.z, 3, t('air.liftDown'), () => liftDown(p)); return; }
    }
    if (ga && Math.hypot(fp.x - ga.x, fp.z - ga.z) < 11 && Math.abs(fp.y - ga.y) < 3) {
      put(ga.x, ga.z, 11, save.plane ? t('air.boardPlane') : t('air.rentPlane', { n: AIR_PRICE.planeRent }), boardPlane);
    }
  };

  const airCheckin = (dt: number, c: Craft) => {
    const ck = engine.get<CheckinApi>('checkin');
    if (!ck) return;
    const p = c.cur, f = c.flight;
    let here: { id: string; name: { zh: string; en: string } } | null = null;
    if (f.alt > 15 && f.alt < 260 && f.vel.length() < (c.kind === 'heli' ? 6 : 1e9)) {
      for (const s of ck.sites) if (Math.hypot(s.x - p.x, s.z - p.z) < 110 && !save.air.includes(s.id)) { here = s; break; }
    }
    if (!here) { holdId = null; holdT = 0; return; }
    if (holdId !== here.id) { holdId = here.id; holdT = 0; toast(t('air.hold', { name: lang() === 'zh' ? here.name.zh : here.name.en }), 2.5); }
    holdT += dt;
    if (holdT < 3) return;
    save.air.push(here.id); store();
    const cash = 200;
    missions()?.addCash(cash);
    toast(t('air.stamp', { name: lang() === 'zh' ? here.name.zh : here.name.en, n: save.air.length, of: ck.sites.length, cash }), 4);
    engine.events.emit('air:checkin', { id: here.id });
    holdId = null; holdT = 0;
  };

  // 快速前往：四个停机坪（楼顶那个落在楼下门口）
  engine.events.on('game:start', () => {
    const tr = engine.get<TravelApi>('travel');
    if (!tr) return;
    for (const p of PADS) {
      if (p.home) continue;
      const at = p.door ?? { x: p.x + Math.sin(p.yaw + Math.PI / 2) * 11, z: p.z + Math.cos(p.yaw + Math.PI / 2) * 11, yaw: p.yaw };
      tr.register({ id: `pad-${p.id}`, group: 'play', label: p.name, x: p.x, z: p.z, go: () => {
        // 开着车去的：车停在最近的路上，人下车走过去
        void tr.land({ foot: { x: at.x, z: at.z, yaw: Math.atan2(p.x - at.x, p.z - at.z) }, road: { x: at.x, z: at.z, yaw: 0 }, caption: t(p.name), footCaption: t(p.door ? 'air.lift' : 'air.padArrived', { name: t(p.name) }) });
      } });
    }
  });
  // 公务机坪（airport/ 取到 airfield.json 以后才知道在哪）
  const findGa = () => {
    if (ga) return;
    const ap = engine.get<System & { gaSpot?(): { x: number; z: number; yaw: number; y: number; taxi: number[][] } | null }>('airport');
    const s = ap?.gaSpot?.();
    if (!s) return;
    ga = s;
    const tr = engine.get<TravelApi>('travel');
    tr?.register({ id: 'pad-ga', group: 'play', label: 'air.pad.ga', x: s.x, z: s.z, go: () => {
      const ax = s.x + Math.cos(s.yaw) * 7, az = s.z - Math.sin(s.yaw) * 7;
      // 只有走路去（车开不进空侧）：开着车的先下车，车留在原地
      const go = () => void tr.land({ foot: { x: ax, z: az, yaw: Math.atan2(s.x - ax, s.z - az) }, caption: t('air.gaArrived') });
      if (pl.mode === 'driving') { pl.getOut(); setTimeout(go, 700); } else go();
    } });
  };

  const api: AircraftApi = {
    name: 'aircraft',
    get flying() { return piloting; },
    get kind() { return piloting && craft ? craft.kind : null; },
    get alt() { return craft?.flight.alt ?? 0; },
    get speed() { return craft ? craft.flight.vel.length() : 0; },
    get owned() { return { heli: save.heli, plane: save.plane }; },
    get rotorDistance() { return rotorDistance; },
    get rotorSpin() { return craft?.kind === 'heli' ? craft.mesh.spin : 0; },
    get propDistance() { return propDistance; },
    get propThrottle() { return craft?.kind === 'plane' ? (craft.flight as PlaneFlight).throttle : 0; },
    dealerRows() {
      return [
        { kind: 'heli', name: t('air.heli'), what: t('air.heliWhat'), price: AIR_PRICE.heli, have: save.heli, haveLabel: t('air.have') },
        { kind: 'plane', name: t('air.plane'), what: t('air.planeWhat'), price: AIR_PRICE.plane, have: save.plane, haveLabel: t('air.have') },
      ];
    },
    buy(kind) {
      const m = missions();
      const price = kind === 'heli' ? AIR_PRICE.heli : kind === 'plane' ? AIR_PRICE.plane : 0;
      if (!m || !price || m.cash < price || (kind === 'heli' ? save.heli : save.plane)) return false;
      m.addCash(-price);
      if (kind === 'heli') save.heli = true; else save.plane = true;
      store();
      toast(t(kind === 'heli' ? 'air.bought' : 'air.boughtPlane'), 5);
      return true;
    },
    allowedAirside(x, z) {
      if (!ga) return false;
      if (piloting && craft?.kind === 'plane') return true;
      // 走路来租飞机的（快速前往就落在机坪上）：机坪 60 米内不算；开车进来照旧算
      if (pl.mode === 'onfoot' && Math.hypot(x - ga.x, z - ga.z) < 60) return true;
      return craft?.kind === 'plane' && !craft.dead && Math.hypot(x - craft.cur.x, z - craft.cur.z) < 40;
    },
    fixedUpdate,
    update(dt, alpha) {
      if (!ga && engine.frame % 30 === 0) findGa();
      update(dt, alpha);
    },
    debug: {
      log: () => log,
      state: () => (craft ? {
        kind: craft.kind, own: craft.own, piloting, hp: Math.round(craft.hp), dead: craft.dead,
        pos: [+craft.cur.x.toFixed(1), +craft.cur.y.toFixed(2), +craft.cur.z.toFixed(1)], yaw: +craft.flight.yaw.toFixed(2),
        vel: [+craft.flight.vel.x.toFixed(1), +craft.flight.vel.y.toFixed(1), +craft.flight.vel.z.toFixed(1)],
        alt: +craft.flight.alt.toFixed(2), landed: craft.flight.landed, falling: craft.flight.falling, roof: craft.under?.key ?? null,
      } : null),
      save: () => save,
      roofAt: (x: number, z: number) => { const b = roofs.at(x, z); return b ? { key: b.key, h: b.h, box: [b.x0, b.z0, b.x1, b.z1] } : null; },
      caps: () => roofs.capCount,
      roofTiles: () => roofs.indexedCount,
      pads: () => PADS.map((p) => ({ id: p.id, x: p.x, z: p.z, y: padY(p) })),
      ga: () => ga,
      /** 探针用：直接在 (x, y, z) 坐上一架。 */
      spawn: (kind: AirKind, x: number, y: number, z: number, yaw = 0, own = false) => { const c = makeCraft(kind, own, x, y, z, yaw); takeSeat(c); return true; },
      board: (id: string) => { const p = PADS.find((q) => q.id === id); if (p) boardAt(p); return !!craft; },
      boardPlane: () => { findGa(); boardPlane(); return !!craft; },
      exit: () => leaveSeat(null),
      drop: () => dropCraft(),
      setOwned: (k: AirKind, v: boolean) => { save[k] = v; store(); },
      view: () => cam.view,
    },
  };
  if (shotMode) void 0;
  engine.add(api);
}
