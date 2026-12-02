import type { Engine } from '../core/Engine';
import { project } from '../city/Geo';
import type { CameraApi, HudApi, PlayerApi, VehicleApi, WantedApi, WorldApi } from '../game/Contracts';
import { registerPose } from '../debug/PoseRegistry';
import type { UiApi } from '../ui';
import type { HomeSystem } from '.';
import { ANCHOR, DOOR, DRIVE, GARAGE, GATE, PARK_AT } from './Layout';
import { HOUSE } from './House';

/**
 * 我家 screenshot poses (`node scripts/shot.mjs --world city --poses home_...`).
 *
 * The villa is 300 m from the spawn, so every pose streams its own corner in first. Poses share one
 * page, so each resets what the last one left set (a vehicle reset also takes the player out of any
 * seat, and the wanted level has to be cleared by hand).
 *
 * The car always goes on the drive, never at the point the camera looks at: `reset` teleports it, so
 * aiming a pose at the living room once parked a taxi in it. To stand the player indoors the car
 * stays outside and `setRiding(null, at)` enables the foot capsule where we want it. Parking out
 * there also keeps the car clear of the garage door's 16 m trigger, so the door is shut in the
 * exterior shots.
 */

const [AX, AZ] = project(ANCHOR.lat, ANCHOR.lon);
/** Villa-local metres to world (the villa's heading is 0, so this is a translation). */
const W = (x: number, z: number) => ({ x: AX + x, z: AZ + z });
/** On the drive, 20 m from the garage door: clear of the house and of the door trigger. */
const CAR_SPOT = { x: -40, z: -10 };

async function base(e: Engine) {
  const v = e.get<VehicleApi>('vehicle')!, cam = e.get<CameraApi>('camera')!;
  const ui = e.get<UiApi>('ui')!, hud = e.get<HudApi>('hud')!, world = e.get<WorldApi>('world')!;
  ui.state = 'playing';
  (document.querySelector('.menu') as HTMLElement).hidden = true;
  hud.setVisible(new URLSearchParams(location.search).has('hud'));
  v.autopilot = null; v.inputEnabled = false; cam.override = null; cam.mode = 'chase';
  e.get<WantedApi>('wanted')?.clear();
  const at = W(CAR_SPOT.x, CAR_SPOT.z);
  v.reset({ x: at.x, y: 1.2, z: at.z }, Math.PI / 2);
  await world.preload?.(at.x, at.z);
  return { v, cam, world, home: e.get<HomeSystem>('home') };
}

function run(e: Engine, seconds: number, render = 1.5): void {
  const dt = 1 / 60;
  for (let i = 0, n = Math.max(0, Math.round((seconds - render) * 60)); i < n; i++) e.stepFixed(dt);
  for (let i = 0, n = Math.round(render * 60); i < n; i++) e.tick(dt);
}

/** Point the camera at a villa-local target from a villa-local eye, and stream that corner in. */
async function shot(e: Engine, eye: [number, number, number], look: [number, number, number], fov = 52): Promise<void> {
  const p = W(eye[0], eye[2]), q = W(look[0], look[2]);
  e.get<CameraApi>('camera')!.override = (c) => {
    c.position.set(p.x, eye[1], p.z);
    c.lookAt(q.x, look[1], q.z);
    c.fov = fov;
    c.updateProjectionMatrix();
  };
  e.tick(1 / 60);
  await e.get<WorldApi>('world')!.preload?.(p.x, p.z);
}

/** Stand the player on foot at a villa-local spot, leaving the car out on the drive. */
function standAt(e: Engine, x: number, z: number, y: number, yaw: number): void {
  const pl = e.get<PlayerApi>('player')!;
  pl.getOut();
  const at = W(x, z);
  pl.setRiding(null, { x: at.x, y, z: at.z, yaw });
}

const F0 = HOUSE.levels.ground;

export function registerHomePoses(): void {
  registerPose({
    name: 'home_aerial',
    description: '我家 from 170 m: the garage with the terrace on its roof, the two-storey house, the yard, the pool.',
    async apply(e) {
      await base(e);
      await shot(e, [-40, 170, 90], [14, 4, 2], 50);
      run(e, 0.6, 0.6);
    },
  });

  registerPose({
    name: 'home_front',
    description: 'The south front from the yard: the porch, the glass doors to the living room, the trellis and its tea table.',
    async apply(e) {
      await base(e);
      await shot(e, [-1.5, 2.2, 9.5], [-7.5, 1.6, -4], 58);
      run(e, 0.6, 0.6);
    },
  });

  registerPose({
    name: 'home_living',
    description: 'The living room: the sofa facing the television, the dining table at the east end (the house loads first).',
    async apply(e) {
      const { home } = await base(e);
      standAt(e, -4.6, -5.0, F0 + 0.1, Math.PI);
      run(e, 0.4, 0);
      await shot(e, [-3.2, F0 + 1.7, -4.5], [-7.4, F0 + 1.0, -7.6], 64);
      for (let i = 0; i < 600 && !home?.debug.house?.furnished; i++) { e.tick(1 / 60); await new Promise((r) => setTimeout(r, 5)); }
      run(e, 0.6, 0.6);
    },
  });

  registerPose({
    name: 'home_garage',
    description: 'The garage with the roller door up and the car parked inside: where the day is banked.',
    async apply(e) {
      const { home } = await base(e);
      const spot = W(PARK_AT.x, PARK_AT.z);
      e.get<VehicleApi>('vehicle')!.reset({ x: spot.x, y: 1.0, z: spot.z }, PARK_AT.yaw);
      home?.debug.setDoor(1);
      run(e, 0.6, 0);
      await shot(e, [GARAGE.x0 - 15, 4.0, DOOR.z + 7], [PARK_AT.x, 1.6, PARK_AT.z], 56);
      run(e, 0.6, 0.6);
    },
  });

  registerPose({
    name: 'home_drive',
    description: 'The mouth of the drive from 恒惠路, as you turn in: nothing of the street may stand in it.',
    async apply(e) {
      await base(e);
      await shot(e, [DRIVE.kerb.x0 - 11, 3.4, GATE.z - 15], [DRIVE.kerb.x1 - 6, 0.8, GATE.z], 58);
      run(e, 0.6, 0.6);
    },
  });

  registerPose({
    name: 'home_gate',
    description: 'The splayed gate from the plaza south-west of it, where the taxi of 2026-09-23 was heading when it stuck: the wing walls lead a car in.',
    async apply(e) {
      await base(e);
      await shot(e, [-62, 2.6, 6], [-44, 1.0, GATE.z], 58);
      run(e, 0.6, 0.6);
    },
  });
}
