import { beforeAll, describe, expect, it } from 'vitest';
import { Physics } from '../core/Physics';
import { HeliFlight, HELI } from './Heli';
import { PlaneFlight, PLANE } from './Plane';

// 直升机和小飞机的飞行模型（docs/flight-design.md §4.3、§5.2）：无头 Rapier，没有地面碰撞体，地板由测试给（y = 0）。
let ph: Physics;
beforeAll(async () => { ph = new Physics(); await ph.init(); });
const run = (f: { step(dt: number, i: { fwd: number; turn: number; lift: number } | null, floor: number, cap: number): void }, secs: number, inp: { fwd: number; turn: number; lift: number } | null) => {
  for (let i = 0; i < secs * 60; i++) { f.step(1 / 60, inp, 0, Infinity); ph.step(); }
};

describe('直升机', () => {
  it('松手停在原地、着地', () => {
    const h = new HeliFlight(ph, 0, 0, 0, 0);
    run(h, 2, { fwd: 0, turn: 0, lift: 0 });
    expect(h.landed).toBe(true);
    expect(h.body.translation().y).toBeCloseTo(0, 1);
    h.dispose();
  });
  it('升 12 米/秒，松手悬停，降到地上不弹', () => {
    const h = new HeliFlight(ph, 0, 0, 0, 0);
    run(h, 4, { fwd: 0, turn: 0, lift: 1 });
    expect(h.vel.y).toBeCloseTo(HELI.up, 0);
    run(h, 2, { fwd: 0, turn: 0, lift: 0 });
    const y = h.body.translation().y;
    expect(Math.abs(h.vel.y)).toBeLessThan(0.3);
    run(h, 2, { fwd: 0, turn: 0, lift: 0 });
    expect(Math.abs(h.body.translation().y - y)).toBeLessThan(0.5);
    run(h, 25, { fwd: 0, turn: 0, lift: -1 });
    expect(h.landed).toBe(true);
    expect(h.body.translation().y).toBeGreaterThan(-0.05);
    h.dispose();
  });
  it('最快 55 米/秒，松手 3 秒多停住；悬停转得快、全速转得慢', () => {
    const h = new HeliFlight(ph, 0, 50, 0, 0);
    run(h, 1, { fwd: 0, turn: 0, lift: 0 });
    run(h, 10, { fwd: 1, turn: 0, lift: 0 });
    expect(Math.hypot(h.vel.x, h.vel.z)).toBeCloseTo(HELI.top, 0);
    let y0 = h.yaw;
    run(h, 1, { fwd: 1, turn: 1, lift: 0 });
    const fast = Math.abs(h.yaw - y0);
    run(h, 4, { fwd: 0, turn: 0, lift: 0 });
    expect(Math.hypot(h.vel.x, h.vel.z)).toBeLessThan(1);
    y0 = h.yaw;
    run(h, 1, { fwd: 0, turn: 1, lift: 0 });
    expect(Math.abs(h.yaw - y0)).toBeGreaterThan(fast * 1.5);
    h.dispose();
  });
});

describe('小飞机', () => {
  it('满油门滑跑、过了抬轮速度拉杆离地，起飞滑跑 70–200 米', () => {
    const p = new PlaneFlight(ph, 0, 0, 0, 0);
    let s = 0;
    for (let i = 0; i < 60 * 30 && p.alt < 3; i++) { p.step(1 / 60, { fwd: 1, turn: 0, lift: p.v > PLANE.rotate + 2 ? 1 : 0 }, 0, Infinity); ph.step(); s = p.body.translation().z; }
    expect(p.alt).toBeGreaterThan(3);
    expect(s).toBeGreaterThan(70);
    expect(s).toBeLessThan(200);
    p.dispose();
  });
  it('空中满油门平飞到 70 多、收油门拉杆会失速，推杆加速能改出', () => {
    const p = new PlaneFlight(ph, 0, 300, 0, 0);
    p.v = 50; p.landed = false;
    run(p, 40, { fwd: 1, turn: 0, lift: 0 });
    expect(p.v).toBeGreaterThan(65);
    run(p, 3, { fwd: -1, turn: 0, lift: 0 });
    let stalled = false;
    for (let i = 0; i < 60 * 25; i++) { p.step(1 / 60, { fwd: 0, turn: 0, lift: 1 }, 0, Infinity); ph.step(); stalled ||= p.stalled; }
    expect(stalled).toBe(true);
    run(p, 8, { fwd: 1, turn: 0, lift: -1 });
    expect(p.stalled).toBe(false);
    p.dispose();
  });
  it('收油门贴着地面会自己沉下去接地，刹车停住', () => {
    const p = new PlaneFlight(ph, 0, 2, 0, 0);
    p.v = 32; p.landed = false; p.throttle = 0.2;
    let landed = false;
    for (let i = 0; i < 60 * 10 && !landed; i++) { p.step(1 / 60, { fwd: 0, turn: 0, lift: 0 }, 0, Infinity); ph.step(); landed = p.landed && p.alt < 0.05; }
    expect(landed).toBe(true);
    expect(p.impact).toBeLessThan(6);
    run(p, 12, { fwd: -1, turn: 0, lift: 0 });
    expect(p.v).toBeLessThan(0.5);
    p.dispose();
  });
});
