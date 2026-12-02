/**
 * 我家 · the plot, as plain data: where the house and its garage stand, the drive, the gate, the walls, the pool, the
 * trees. One file for every position and dimension, like world/Layout.ts for the yard and park/Layout.ts for 欢乐谷, so
 * the grounds (Villa.ts), the garage door and save point (index.ts), the shot poses, intro/ and garage/ and the tests all
 * read the same numbers. The house's rooms are in house.json (scripts/blender/home/house.py).
 *
 * Local frame: +X east, +Z south, +Y up, origin at the centre of the plot, which is also the landmark anchor. The plot is
 * a real gap in the city: 96 x 50 m of open ground east of 恒惠路, surveyed off the OSM tiles as holding no buildings, no
 * street trees and no lamps. 恒惠路 runs north-south 18 m off the west edge, so the drive and the garage face west onto it.
 * (The old villa on its stone plinth, rebuilt 2026-09-12 from photographs of a Californian house, was replaced by the new
 * house on 2026-12-02 and its numbers removed the same month: 「把家里剩下的做完」.)
 */

/** The new house and its garage in plan (villa-local x, z): what the grounds keep clear, the far level's massing. */
export const NEW_HOUSE = { x0: -12.12, x1: 0.12, z0: -13.12, z1: -3.88, h: 6.6 };
export const NEW_GARAGE = { x0: -26.12, x1: -11.88, z0: -16.12, z1: -3.88, h: 4.2 };
/** The yard's raised pool (a stone surround 0.45 m high, the water just under its lip) and the paving under the trellis. */
export const NEW_POOL = { x0: 3, x1: 11, z0: -2.6, z1: 1.6, rim: 0.45, lip: 0.4 };
export const NEW_TRELLIS = { x0: -8.9, x1: -3.1, z0: 0.7, z1: 5.7 };

export const ANCHOR = { lat: 39.904455, lon: 116.450504, headingDeg: 0 };

/** Half-extent of the plot: the landmark footprint, and where the hedge runs. */
export const PLOT = { hw: 48, hd: 25 };

/**
 * Ground heights. The motor court and lawn sit just under the city ground collider's 0.03 top, so everyone walks on that
 * one surface out there and no paving edge becomes a kerb; polygon offset decides what draws over what (see villaMaterials).
 */
export const Y = { lawn: 0.02, court: 0.024, path: 0.028 };

/** The garage on the west, its roller door facing the drive (the house's garage room in house.json is inside this). */
export const GARAGE = { x0: -26, x1: -12, z0: -16, z1: -4 };

/** The roller garage door: the one thing here that moves (home/index.ts). */
export const DOOR = { z: -10, w: 5.0, h: 2.7, t: 0.22, open: 16, shut: 22, time: 1.6 };

/** Where the car is meant to stop: the middle of the garage. */
export const PARK_AT = { x: (GARAGE.x0 + GARAGE.x1) / 2, z: DOOR.z, yaw: Math.PI / 2 };

/** The drive in from 恒惠路, as the rectangles it is paved from. */
export const DRIVE = {
  in: { x0: -PLOT.hw, x1: -30, z0: -13.2, z1: -6.8 },
  court: { x0: -30, x1: -9, z0: -16, z1: 2 },
  /** Outside the plot, across the verge to 恒惠路's kerb: the landmark's `extras`. */
  kerb: { x0: -66.2, x1: -PLOT.hw, z0: -13.2, z1: -6.8 },
};

/**
 * What the city has to keep off the drive where it leaves the plot and crosses 恒惠路's pavement:
 * street trees, lamps and kerbside furniture (the landmark's `clear` zone).
 *
 * The plot was surveyed clear of trees and lamps, but the drive runs 18 m beyond it, across a
 * pavement OSM lines with a tree every 9 m. One stood 0.6 m off the drive's centre line with a lamp
 * 0.4 m off its north edge, 2.6 m apart: a car turning in from the north was wedged between them
 * with the throttle wide open (「每次把车开到别墅门口就卡住」, 2026-09-21), and nothing caught it
 * because every home probe *teleported* the car to x -52 or further in, east of the tree line.
 * Wider than the paving by `FLARE` each side, because a car turning in off the road cuts the corner:
 * the next trees along stand 5 m and 6.4 m beyond the paving and stay.
 */
const FLARE = 3;
export const DRIVE_CLEAR = {
  x0: DRIVE.kerb.x0 - 1, x1: DRIVE.kerb.x1,
  z0: DRIVE.kerb.z0 - FLARE, z1: DRIVE.kerb.z1 + FLARE,
};

/** Low stone wall and hedge on the plot line, with the gate left open on the west. */
export const EDGE = { wall: 0.7, t: 0.4, inset: 0.6, hedge: 1.1 };

/**
 * The gate: an opening in the west wall with a splayed mouth (八字口), the way a drive meets a street.
 *
 * Nobody arrives along the drive's axis off 恒惠路 the way every home probe did: the block round the
 * plot is an OSM parking lot and two pitches, flat drivable paving with no colliders, so a player
 * comes at the gate from anywhere on it - the one in the screenshot of 2026-09-23 (「我把车开到家
 * 门口就卡住了」) came diagonally across it from the south-west at 20 km/h. With straight walls and
 * the piers on the plot line, any line that grazes the wall beside the opening puts the car's nose
 * into the inside corner between the wall's face and the pier's face: the throttle only spins the
 * wheels (the smoke in the screenshot), sliding on along the wall is stopped by the pier, and only
 * reverse gets it out. So the last `splay` metres of wall each side turn 45° away from the drive,
 * and the piers stand at the inner ends of those wings, turned with them so their faces continue
 * the wing's: a car cutting across the plaza meets a wall parallel to its heading and is led in,
 * and there is no corner for a nose to lodge in. `w` is between the wings' inner ends on the centre
 * line (the clear opening between their faces is 0.28 m less); the mouth on the plot wall is
 * `w + 2 * splay` wide. `Gate.test.ts` drives the real car in along the lines players take.
 */
export const GATE = { z: -10, w: 7.6, pierW: 1.2, pierH: 2.6, splay: 4 };

/** The plot wall's centre line on the west, where the drive leaves the plot. */
export const WALL_X = -(PLOT.hw - EDGE.inset);

/** The mouth of the gate on the plot wall: the z extent between the wings' outer ends. */
export const gateMouth = (): { z0: number; z1: number } =>
  ({ z0: GATE.z - GATE.w / 2 - GATE.splay, z1: GATE.z + GATE.w / 2 + GATE.splay });

/**
 * One side of the mouth (`s` -1 north, +1 south): the wing wall's centre line from the plot wall
 * (`outer`) to its inner end (`inner`), the yaw a box needs to lie along it (local +x runs outer to
 * inner, and `dir` is that unit vector), and `back`, the unit normal away from the drive. The model
 * stands the pier at `inner` from these.
 */
export function gateWing(s: -1 | 1): {
  outer: { x: number; z: number }; inner: { x: number; z: number };
  yaw: number; dir: { x: number; z: number }; back: { x: number; z: number };
} {
  const r = Math.SQRT1_2;
  return {
    outer: { x: WALL_X, z: GATE.z + s * (GATE.w / 2 + GATE.splay) },
    inner: { x: WALL_X + GATE.splay, z: GATE.z + s * GATE.w / 2 },
    yaw: s * Math.PI / 4,
    dir: { x: r, z: -s * r },
    back: { x: r, z: s * r },
  };
}

/**
 * The drive inside the plot as one polygon: the bell mouth between the wings, a verge off their
 * faces, then the straight run to the court. `DRIVE.in` is that straight run's rectangle, which the
 * tests and probes still measure against.
 */
export function driveInPoly(): [number, number][] {
  const v = 0.6, m = gateMouth(), r = DRIVE.in;
  return [[r.x0, m.z0 + v], [r.x0 + GATE.splay, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0 + GATE.splay, r.z1], [r.x0, m.z1 - v]];
}

export const TREES: [number, number, number][] = [
  [-36, 14, 8], [-30, -20, 8.5], [-42, -4, 7.5], [44, -18, 8.5], [45, 14, 8], [38, 21, 7],
  [-20, 20, 7], [8, -20, 7.5], [-4, -21, 7], [20, -20, 7.5], [30, -20, 7.2], [-14, 21, 6.8],
  [12, 22, 7.4], [-26, 8, 6.6],
];

