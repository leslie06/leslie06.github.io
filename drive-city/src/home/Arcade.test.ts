import { describe, expect, it } from 'vitest';
import { ArcadeRace, bendSpeed, LAPS } from './Arcade';

/**
 * 游戏室的赛车游戏（home/Arcade.ts 的 `ArcadeRace`，纯逻辑）：一直按着油门会在急弯甩出去、输给蓝车；
 * 弯前松油门能赢；蓝车自己不会甩。
 */
const run = (drive: (r: ArcadeRace) => boolean, secs = 90): ArcadeRace => {
  const r = new ArcadeRace();
  for (let t = 0; t < secs && r.phase !== 'done'; t += 1 / 60) r.step(1 / 60, drive(r));
  return r;
};
/** Lift when over 93% of the speed of the bend a little ahead. */
const careful = (r: ArcadeRace): boolean => { for (let k = 0; k <= 4; k++) if (r.me.v > 0.93 * bendSpeed(r.me.a + k * 0.16) + k * 9) return false; return true; };

describe('the games room racer', () => {
  it('the ends of the oval are slower than its sides', () => {
    expect(bendSpeed(0)).toBeLessThan(bendSpeed(Math.PI / 2) * 0.6);
  });

  it('flat out all the way spins at the tight bends and loses', () => {
    const r = run(() => true);
    expect(r.phase).toBe('done');
    expect(r.me.spins).toBeGreaterThan(2);
    expect(r.won).toBe(false);
  });

  it('lifting before the bends wins, in a sensible time, without a spin', () => {
    const r = run(careful);
    expect(r.phase).toBe('done');
    expect(r.me.spins).toBe(0);
    expect(r.won).toBe(true);
    expect(r.t).toBeGreaterThan(12);
    expect(r.t).toBeLessThan(40);
    expect(r.me.laps).toBe(LAPS);
  });

  it('the rival never spins, and finishes when nobody touches the gas', () => {
    const r = run(() => false);
    expect(r.phase).toBe('done');
    expect(r.rival.spins).toBe(0);
    expect(r.won).toBe(false);
    // one spin costs a careful driver the race or nearly: the margin is a second or two, not ten
    const mine = run(careful).t;
    expect(r.t - mine).toBeGreaterThan(0.5);
    expect(r.t - mine).toBeLessThan(6);
  });
});
