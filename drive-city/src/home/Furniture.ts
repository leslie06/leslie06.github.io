import { Parts, box, cyl, lathe } from '../city/landmarks/kit/geo';

/**
 * 我家 · the yard's pool furniture: the loungers and the parasol by the pool (Villa.ts `newGrounds`). The rooms' furniture
 * is in the house's glb (scripts/blender/home/house.py); the old villa's soft furnishings that lived here went with it
 * (2026-12-02, 「把家里剩下的做完」).
 *
 * Every piece is built at the local origin, standing on y = 0, and the caller places it with `P.at(x, y, z, ry, () => …)`.
 * Material keys are plain strings from Villa.ts's palette, so this file imports nothing from it.
 */

const K = {
  wood: 'vWoodDark', timber: 'vTimberClad', white: 'vFabricWhite', tan: 'vFabricTan',
  velvet: 'vVelvet', sheer: 'vSheer', drape: 'vDrape', brass: 'vBrass', light: 'vLight',
  marble: 'vMarbleWhite', dark: 'vMarbleDark', metal: 'vLouvre', rug: 'vRug', leaf: 'vLeaf',
  art: 'vArt', mirror: 'vMirror', book: 'vBook', glass: 'vGlass', plaster: 'vPlaster',
  stone: 'vStoneWall', fire: 'vFire',
} as const;

// ------------------------------------------------------------------------------------ soft goods

/** A throw blanket folded over the foot of a bed or the arm of a sofa. */
export function throwOver(P: Parts, key: string, w: number, d: number, drop: number): void {
  const b = P.get(key);
  box(b, 0, 0.03, 0, w, 0.06, d);
  for (const s of [-1, 1]) box(b, 0, -drop / 2 + 0.03, s * d / 2, w, drop, 0.05);
}

// --------------------------------------------------------------------------------------- seating

// ------------------------------------------------------------------------------------- bedrooms

// ----------------------------------------------------------------------------- tables and objects

// ----------------------------------------------------------------------------------------- light

// --------------------------------------------------------------------------------- wall dressing

// ------------------------------------------------------------------------------------- bathrooms

// ------------------------------------------------------------------------------------- outdoors

/** A sun lounger by the pool: slatted frame, a mattress, and a folded towel. */
export function lounger(P: Parts): void {
  const f = P.get(K.metal);
  for (const sx of [-1, 1]) {
    box(f, sx * 0.32, 0.16, 0.2, 0.05, 0.32, 2.3);
    for (const sz of [-0.86, 1.26]) box(f, sx * 0.32, 0.08, sz, 0.06, 0.16, 0.06);
  }
  // (the flat of it 1.8 m: a man lies on it with his head at the foot of the back - home/Seats.ts `lounger`; at 1.6 m his
  // shoulders lay in the raised back)
  box(P.get(K.white), 0, 0.38, 0.4, 0.68, 0.14, 1.8);
  // The raised back is what makes it a lounger and not a bench.
  for (let i = 0; i < 5; i++) {
    box(P.get(K.white), 0, 0.42 + i * 0.09, -0.66 - i * 0.07, 0.68, 0.13, 0.2, { ry: 0 });
  }
  P.at(0, 0.46, 1.05, 0, () => throwOver(P, K.tan, 0.44, 0.3, 0.12));
}

/** A parasol. */
export function parasol(P: Parts, h = 2.4, r = 1.5): void {
  cyl(P.get(K.metal), 0, 0, 0, 0.05, 0.04, h, 8);
  lathe(P.get(K.white), [[0.04, h - 0.04], [r * 0.6, h - 0.26], [r, h - 0.5], [r, h - 0.44]], 12);
  cyl(P.get(K.metal), 0, 0, 0, 0.34, 0.3, 0.08, 12);
}

