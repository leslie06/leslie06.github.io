import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { retry } from '../core/Retry';
import type { Engine } from '../core/Engine';
import { t, type TKey } from '../core/I18n';
import type { CameraApi, HudApi, PlayerApi } from '../game/Contracts';
import { ShopPanel } from '../district/Panel';
import { HOUSE, type House } from './House';
import { FOODS } from './Foods';

/**
 * 厨房的冰箱（2026-12-02，「冰箱打不开，里面的东西应该琳琅满目，我想吃什么就能吃什么。」）。
 *
 * 冰箱的钢壳和下面的冷冻抽屉在房子里（scripts/blender/home/house.py，上半截正面是空的）；门、内胆、搁板和里面的吃的
 * 在这里搭：门绕北边的合页转开，里面三层搁板、果蔬抽屉、门上的瓶架，摆满了。这些不在烘焙里：颜色乘厨房的平均光照
 * （`House.shade`），门开着时里面另有冰箱灯。
 *
 * 按 F：人站到冰箱前、门转开、镜头凑过去，旁边一张单子：想吃哪样点哪样，不要钱，不限次数，也不用等（每样回的血和效果
 * 不同）；猫罐头给元宝，它会跑过来。关上单子门就关上。
 * 坐标是别墅的本地坐标（游戏的 z 是 Blender 的 -y）。
 */
const F0 = HOUSE.levels.ground;
/** The fridge's box (house.py FX0..FX1, FY0..FY1) and its compartment over the freezer. */
const BOX = { x0: -3.94, x1: -3.22, z0: -9.77, z1: -9.05, y0: F0 + 0.728, y1: F0 + 1.86 };
const IN = { x0: BOX.x0 + 0.04, x1: BOX.x1 - 0.005, z0: BOX.z0 + 0.035, z1: BOX.z1 - 0.035, y0: BOX.y0 + 0.03, y1: BOX.y1 - 0.035 };
const SHELVES = [IN.y0 + 0.3, IN.y0 + 0.57, IN.y0 + 0.83];
const DOOR_T = 0.05, OPEN = 1.85, OPEN_SECS = 0.4;
const PHONE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
/** Where he stands to look in, and the camera over his shoulder. */
const STAND = { x: -2.6, z: -8.78 };   // (south of the fridge, out of the camera's way: it looks in from the east)
const EYE = { x: -1.45, y: F0 + 1.62, z: -9.2 }, AIM = { x: -3.6, y: F0 + 1.22, z: -9.42 };

/**
 * One label sheet for everything hand-built (`LABELS`, drawn on a canvas): a part is a colour (on its vertices) times a cell
 * of it; plain parts take the white cell. The labels and signs are Chinese, as in a Beijing kitchen.
 */
type Part = { geo: THREE.BufferGeometry; color: number; cell?: number };
const COLS = 4, ROWS = 4;
const colored = (g: THREE.BufferGeometry, color: number, cell = 0): THREE.BufferGeometry => {
  const geo = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(color), n = geo.getAttribute('position').count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  // the cell's rectangle in the sheet (the canvas's row 0 is the texture's top), a little inset against bleeding
  const cx = cell % COLS, cy = Math.floor(cell / COLS), e = 0.004;
  const u0 = cx / COLS + e, u1 = (cx + 1) / COLS - e, v0 = 1 - (cy + 1) / ROWS + e, v1 = 1 - cy / ROWS - e;
  const src = geo.getAttribute('uv') as THREE.BufferAttribute | undefined, uv = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const u = cell && src ? src.getX(i) : 0.5, v = cell && src ? src.getY(i) : 0.5;
    uv[i * 2] = u0 + (u1 - u0) * u; uv[i * 2 + 1] = v0 + (v1 - v0) * v;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.deleteAttribute('normal');
  return geo;
};
const merge = (parts: Part[]): THREE.BufferGeometry => mergeGeometries(parts.map((p) => colored(p.geo, p.color, p.cell)))!;
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const cyl = (r: number, h: number, x: number, y: number, z: number, n = 12) => new THREE.CylinderGeometry(r, r, h, n).translate(x, y + h / 2, z);
const ball = (r: number, x: number, y: number, z: number) => new THREE.SphereGeometry(r, 10, 7).translate(x, y, z);
/** A turned shape (a bottle, a pot, an egg) from [radius, height] pairs, standing at (x, y, z). */
const lathe = (pts: number[][], x: number, y: number, z: number, n = 14) => new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h)), n).translate(x, y, z);
/** A label round a bottle: an open band from h0 to h1 over its body. */
const band = (r: number, h0: number, h1: number, x: number, y: number, z: number, n = 16) => new THREE.CylinderGeometry(r, r, h1 - h0, n, 1, true).translate(x, y + (h0 + h1) / 2, z);
/** A flat label facing +x (out of the fridge) or another way (`ry`). */
const tag = (w: number, h: number, x: number, y: number, z: number, ry = Math.PI / 2) => new THREE.PlaneGeometry(w, h).rotateY(ry).translate(x, y, z);

const enum L { White, Bbyang, Douzhi, Tea, Juice, Cola, Yogurt, Milk, Dumpling, Luzhu, Chili, Soy, Tofu, Rind, Flesh }
function labels(): THREE.CanvasTexture {
  const cv = document.createElement('canvas'), W = 256, H = 128;
  cv.width = W * COLS; cv.height = H * ROWS;
  const g = cv.getContext('2d')!;
  const cell = (i: number, draw: () => void) => { g.save(); g.translate((i % COLS) * W, Math.floor(i / COLS) * H); g.beginPath(); g.rect(0, 0, W, H); g.clip(); draw(); g.restore(); };
  const word = (text: string, x: number, y: number, size: number, color: string, weight = 900) => { g.fillStyle = color; g.font = `${weight} ${size}px "PingFang SC","Microsoft YaHei",sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, x, y); };
  /** Twice round a band: one shows whichever way the bottle stands. */
  const twice = (text: string, size: number, color: string, y = H / 2) => { word(text, W * 0.25, y, size, color); word(text, W * 0.75, y, size, color); };
  cell(L.White, () => { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); });
  cell(L.Bbyang, () => { g.fillStyle = '#f4f1e6'; g.fillRect(0, 0, W, H); g.fillStyle = '#1d4fa6'; g.fillRect(0, 26, W, 76); twice('北冰洋', 34, '#ffffff'); g.fillStyle = '#e8781c'; g.fillRect(0, 98, W, 8); });
  cell(L.Douzhi, () => { g.fillStyle = '#e9dfc4'; g.fillRect(0, 0, W, H); twice('豆汁', 44, '#5b3a18'); g.fillStyle = '#9a2a1c'; g.fillRect(0, 8, W, 10); g.fillRect(0, 110, W, 10); });
  cell(L.Tea, () => { g.fillStyle = '#c4281c'; g.fillRect(0, 0, W, H); twice('冰红茶', 32, '#ffd23a'); });
  cell(L.Juice, () => { g.fillStyle = '#ffb21e'; g.fillRect(0, 0, W, H); g.fillStyle = '#2e8b3e'; g.fillRect(0, 0, W, 22); twice('橙汁', 40, '#ffffff', H / 2 + 8); });
  cell(L.Cola, () => { g.fillStyle = '#d0141c'; g.fillRect(0, 0, W, H); g.strokeStyle = '#fff'; g.lineWidth = 6; g.beginPath(); for (let x = 0; x <= W; x += 4) g.lineTo(x, 92 + 10 * Math.sin(x / 20)); g.stroke(); twice('可乐', 38, '#ffffff', 52); });
  cell(L.Yogurt, () => { g.fillStyle = '#f8f6ee'; g.fillRect(0, 0, W, H); g.fillStyle = '#2b5aa8'; g.fillRect(0, 14, W, 12); g.fillRect(0, 102, W, 12); twice('老北京酸奶', 24, '#2b5aa8'); });
  cell(L.Milk, () => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H); g.fillStyle = '#2a6fc8'; g.beginPath(); g.moveTo(0, 62); for (let x = 0; x <= W; x += 8) g.lineTo(x, 62 + 8 * Math.sin(x / 26)); g.lineTo(W, H); g.lineTo(0, H); g.fill(); word('鲜牛奶', W / 2, 98, 40, '#ffffff'); word('全脂', W / 2, 34, 22, '#2a6fc8', 700); });
  cell(L.Dumpling, () => { g.fillStyle = '#1f56b8'; g.fillRect(0, 0, W, H); word('速冻水饺', W / 2 - 20, 42, 38, '#ffffff'); word('猪肉白菜', W / 2 - 20, 88, 24, '#ffe04a', 700); g.fillStyle = '#f2ece0'; g.beginPath(); g.ellipse(214, 72, 30, 18, -0.3, 0, 7); g.fill(); g.fillStyle = '#d42a20'; g.fillRect(186, 10, 56, 22); word('鲜', 214, 21, 18, '#fff'); });
  cell(L.Luzhu, () => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H); g.fillStyle = '#c42018'; g.beginPath(); g.arc(W / 2, H / 2, 54, 0, 7); g.fill(); word('卤煮', W / 2, H / 2, 40, '#ffffff'); });
  cell(L.Chili, () => { g.fillStyle = '#c51a16'; g.fillRect(0, 0, W, H); twice('老干妈', 30, '#ffffff'); g.fillStyle = '#ffd23a'; g.fillRect(0, 100, W, 6); });
  cell(L.Soy, () => { g.fillStyle = '#f2e8d2'; g.fillRect(0, 0, W, H); g.fillStyle = '#b81c18'; g.fillRect(0, 0, W, 34); twice('生抽', 40, '#3a1a08', 78); });
  cell(L.Tofu, () => { g.fillStyle = '#f7f6ef'; g.fillRect(0, 0, W, H); word('内酯豆腐', W / 2, 52, 36, '#2e8a46'); g.fillStyle = '#2e8a46'; g.fillRect(30, 84, W - 60, 6); });
  cell(L.Rind, () => { g.fillStyle = '#2f7a2e'; g.fillRect(0, 0, W, H); g.fillStyle = '#163f18'; for (let x = 0; x < W; x += 32) { g.beginPath(); for (let y = 0; y <= H; y += 8) g.lineTo(x + 6 * Math.sin(y / 9 + x), y); for (let y = H; y >= 0; y -= 8) g.lineTo(x + 12 + 6 * Math.sin(y / 9 + x), y); g.fill(); } });
  cell(L.Flesh, () => { g.fillStyle = '#2f7a2e'; g.fillRect(0, 0, W, H); g.fillStyle = '#eef0d8'; g.beginPath(); g.ellipse(W / 2, H / 2, 62, 62, 0, 0, 7); g.fill(); g.fillStyle = '#e2333c'; g.beginPath(); g.ellipse(W / 2, H / 2, 56, 56, 0, 0, 7); g.fill(); g.fillStyle = '#1b1310'; for (let k = 0; k < 46; k++) { const a = k * 2.399 + (k % 5) * 0.7, r = 10 + 40 * Math.sqrt(((k * 37) % 46) / 46); g.beginPath(); g.ellipse(W / 2 + Math.cos(a) * r, H / 2 + Math.sin(a) * r, 2, 3.5, a, 0, 7); g.fill(); } });
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** A glass bottle (北冰洋, 豆汁儿): body, shoulder, neck, from its base at y. */
const bottle = (x: number, y: number, z: number, s = 1) => lathe([[0, 0], [0.024 * s, 0], [0.025 * s, 0.01], [0.025 * s, 0.1 * s], [0.02 * s, 0.13 * s], [0.012 * s, 0.155 * s], [0.012 * s, 0.17 * s], [0, 0.17 * s]], x, y, z);
/** A plastic drinks bottle (iced tea, juice). */
const pet = (x: number, y: number, z: number) => lathe([[0, 0], [0.026, 0], [0.027, 0.02], [0.025, 0.04], [0.027, 0.06], [0.027, 0.12], [0.018, 0.15], [0.012, 0.165], [0, 0.165]], x, y, z);

/** The inside, facing in: back, sides, top, floor (no front: that is the door). */
function lining(): THREE.BufferGeometry {
  const { x0, x1, z0, z1, y0, y1 } = IN, w = z1 - z0, h = y1 - y0, d = x1 - x0;
  const q = (g: THREE.PlaneGeometry) => g;
  const back = q(new THREE.PlaneGeometry(w, h)).rotateY(Math.PI / 2).translate(x0, (y0 + y1) / 2, (z0 + z1) / 2);
  const north = q(new THREE.PlaneGeometry(d, h)).translate((x0 + x1) / 2, (y0 + y1) / 2, z0);
  const south = q(new THREE.PlaneGeometry(d, h)).rotateY(Math.PI).translate((x0 + x1) / 2, (y0 + y1) / 2, z1);
  const top = q(new THREE.PlaneGeometry(d, w)).rotateX(Math.PI / 2).translate((x0 + x1) / 2, y1, (z0 + z1) / 2);
  const floor = q(new THREE.PlaneGeometry(d, w)).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, y0, (z0 + z1) / 2);
  const parts: Part[] = [back, north, south, top, floor].map((geo) => ({ geo, color: 0xe9ecee }));
  // the shelves (frosted glass, a white front edge) and the crisper drawers on the floor
  for (const y of SHELVES) {
    parts.push({ geo: box(d - 0.02, 0.008, w, (x0 + x1) / 2 - 0.01, y, (z0 + z1) / 2), color: 0xcfe1e6 });
    parts.push({ geo: box(0.012, 0.02, w, x1 - 0.03, y, (z0 + z1) / 2), color: 0xf4f6f6 });
  }
  for (const s of [-1, 1]) parts.push({ geo: box(d - 0.08, 0.07, w / 2 - 0.02, (x0 + x1) / 2, y0 + 0.035, (z0 + z1) / 2 + s * w / 4), color: 0xbfd8cf });
  // the lamp at the top of the back wall
  parts.push({ geo: box(0.01, 0.03, 0.16, x0 + 0.006, y1 - 0.06, (z0 + z1) / 2), color: 0xffffff });
  return merge(parts);
}

/** What is hand-built on the shelves: drinks, jars, the takeaway, the duck, the watermelon, the eggs (the fruit, the
 *  vegetables, the cakes, the buns and the tins are Poly Haven's: `PLACED`, drawn from fridge_food.glb). */
function food(): THREE.BufferGeometry {
  const P: Part[] = [];
  const { x0, x1, z0, z1 } = IN, mx = (x0 + x1) / 2, back = x0 + 0.1, front = x1 - 0.1, mz = (z0 + z1) / 2;
  // shelf 1: the dumplings' bag, the takeaway of 卤煮, half a watermelon
  let y = SHELVES[0] + 0.004;
  P.push({ geo: box(0.2, 0.07, 0.15, back + 0.06, y + 0.035, z1 - 0.12), color: 0x1f56b8 }, { geo: tag(0.15, 0.066, back + 0.161, y + 0.035, z1 - 0.12), color: 0xffffff, cell: L.Dumpling },
    { geo: tag(0.2, 0.15, back + 0.06, y + 0.071, z1 - 0.12).rotateZ(0), color: 0x1f56b8 });
  P.push({ geo: box(0.13, 0.07, 0.11, front - 0.01, y + 0.035, mz + 0.06), color: 0xf2f2ee }, { geo: box(0.134, 0.012, 0.114, front - 0.01, y + 0.076, mz + 0.06), color: 0xc22a22 },
    { geo: new THREE.PlaneGeometry(0.07, 0.035).rotateX(-Math.PI / 2).translate(front - 0.01, y + 0.083, mz + 0.06), color: 0xffffff, cell: L.Luzhu });
  const wx = front - 0.03, wz = z0 + 0.13;
  P.push({ geo: new THREE.SphereGeometry(0.1, 20, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).translate(wx, y + 0.1, wz), color: 0xffffff, cell: L.Rind },
    { geo: new THREE.CircleGeometry(0.1, 24).rotateX(-Math.PI / 2).translate(wx, y + 0.1005, wz), color: 0xffffff, cell: L.Flesh },
    { geo: cyl(0.004, 0.13, wx + 0.02, y + 0.06, wz - 0.02, 6).rotateZ(0), color: 0xc8ccd0 });
  // shelf 2: yogurt pots, a carton of milk, the eggs in their tray, the duck on its plate with the pancakes and the sauce
  y = SHELVES[1] + 0.004;
  for (let i = 0; i < 4; i++) {
    const px = back + (i % 2) * 0.07, pz = z0 + 0.07 + Math.floor(i / 2) * 0.07;
    P.push({ geo: lathe([[0, 0], [0.024, 0], [0.03, 0.025], [0.029, 0.05], [0.022, 0.07], [0.024, 0.075], [0, 0.075]], px, y, pz), color: 0xf6f3ea },
      { geo: band(0.0302, 0.02, 0.05, px, y, pz), color: 0xffffff, cell: L.Yogurt }, { geo: cyl(0.025, 0.004, px, y + 0.075, pz, 14), color: 0xf2f2f2 });
  }
  const cx = back + 0.02, cz = z1 - 0.08;
  P.push({ geo: box(0.075, 0.18, 0.075, cx, y + 0.09, cz), color: 0xffffff },
    { geo: tag(0.075, 0.13, cx + 0.0385, y + 0.07, cz), color: 0xffffff, cell: L.Milk }, { geo: tag(0.075, 0.13, cx, y + 0.07, cz + 0.0385, 0), color: 0xffffff, cell: L.Milk },
    { geo: new THREE.CylinderGeometry(0.004, 0.054, 0.045, 4, 1).rotateY(Math.PI / 4).scale(1, 1, 1).translate(cx, y + 0.2025, cz), color: 0xf2f4f8 });
  // eggs: a pulp tray, six eggs
  P.push({ geo: box(0.13, 0.03, 0.2, mx + 0.04, y + 0.015, mz - 0.02), color: 0xcfb88f });
  for (let i = 0; i < 6; i++) P.push({ geo: lathe([[0, 0], [0.014, 0.004], [0.021, 0.018], [0.02, 0.034], [0.012, 0.048], [0, 0.052]], mx + 0.012 + (i % 2) * 0.056, y + 0.016, mz - 0.08 + Math.floor(i / 2) * 0.06, 10), color: 0xf3e6d0 });
  // the duck: a white plate, sliced pieces in a fan, the pancakes, a dish of sauce
  const dx = front + 0.0, dz = z1 - 0.13;
  P.push({ geo: cyl(0.095, 0.012, dx, y, dz, 22), color: 0xf6f3ec });
  for (let i = 0; i < 7; i++) {
    const a = -0.9 + i * 0.3;
    P.push({ geo: box(0.05, 0.012, 0.022, 0, 0, 0).rotateY(a).translate(dx + Math.cos(a) * 0.04, y + 0.02 + i * 0.002, dz + Math.sin(a) * 0.04), color: i % 2 ? 0xb5652e : 0x9c4e22 });
  }
  for (let i = 0; i < 3; i++) P.push({ geo: cyl(0.035, 0.003, dx - 0.045, y + 0.013 + i * 0.004, dz + 0.04, 16), color: 0xf1e6cf });
  P.push({ geo: cyl(0.022, 0.012, dx + 0.05, y + 0.012, dz + 0.05, 12), color: 0xf6f3ec }, { geo: cyl(0.018, 0.004, dx + 0.05, y + 0.02, dz + 0.05, 12), color: 0x3a1a0c });
  // 冰糖葫芦 lying across the front
  for (let k = 0; k < 2; k++) {
    P.push({ geo: box(0.2, 0.004, 0.004, front - 0.06, y + 0.02 + k * 0.005, z0 + 0.06 + k * 0.03), color: 0xd8c39a });
    for (let i = 0; i < 5; i++) P.push({ geo: ball(0.016, front - 0.13 + i * 0.033, y + 0.02 + k * 0.005, z0 + 0.06 + k * 0.03), color: 0xc8161a });
  }
  // shelf 3: two jars of 老干妈, a bottle of soy sauce, cans of cola, a block of tofu
  y = SHELVES[2] + 0.004;
  for (let i = 0; i < 2; i++) {
    const jx = mx - 0.05 + i * 0.07, jz = mz - 0.02;
    P.push({ geo: lathe([[0, 0], [0.032, 0], [0.034, 0.01], [0.034, 0.06], [0.028, 0.072], [0.026, 0.078], [0, 0.078]], jx, y, jz), color: 0x5a140e },
      { geo: band(0.0345, 0.015, 0.055, jx, y, jz), color: 0xffffff, cell: L.Chili }, { geo: cyl(0.028, 0.016, jx, y + 0.076, jz, 14), color: 0xd62a20 });
  }
  const sx = mx + 0.11, sz = mz - 0.03;
  P.push({ geo: lathe([[0, 0], [0.026, 0], [0.026, 0.12], [0.014, 0.15], [0.01, 0.17], [0, 0.17]], sx, y, sz), color: 0x2a0e04 },
    { geo: band(0.0265, 0.03, 0.1, sx, y, sz), color: 0xffffff, cell: L.Soy }, { geo: cyl(0.011, 0.02, sx, y + 0.17, sz, 10), color: 0xc81e1e });
  for (let i = 0; i < 3; i++) {
    const kx = front + 0.02, kz = z1 - 0.07 - i * 0.07;
    P.push({ geo: cyl(0.031, 0.115, kx, y, kz, 16), color: 0xc9ccd0 }, { geo: band(0.0315, 0.012, 0.1, kx, y, kz), color: 0xffffff, cell: L.Cola });
  }
  P.push({ geo: box(0.1, 0.045, 0.08, back + 0.04, y + 0.022, z1 - 0.08), color: 0xf7f6ef }, { geo: new THREE.PlaneGeometry(0.1, 0.08).rotateX(-Math.PI / 2).translate(back + 0.04, y + 0.0455, z1 - 0.08), color: 0xffffff, cell: L.Tofu });
  return merge(P);
}

/**
 * Poly Haven's (scripts/blender/home/fridge_food.py → fridge_food.glb): [id, x, z, level, yaw, scale] — level 0 the
 * crisper trays, 1..3 the shelves; x, z in the compartment from its back-left corner (metres).
 */
const PLACED: [string, number, number, number, number, number][] = [
  // the crisper trays: avocados, limes, lemons on the left; onions and sweet potatoes on the right
  ['food_avocado_01', 0.12, 0.09, 0, 0.3, 1], ['food_avocado_01', 0.24, 0.08, 0, 1.9, 1], ['food_lime_01', 0.36, 0.08, 0, 0, 1], ['food_lime_01', 0.44, 0.16, 0, 1, 1],
  ['food_lime_01', 0.36, 0.2, 0, 2, 1], ['lemon', 0.5, 0.07, 0, 0.4, 1], ['lemon', 0.14, 0.22, 0, 2.6, 1], ['food_kiwi_01', 0.25, 0.2, 0, 0.7, 1],
  ['yellow_onion', 0.12, 0.42, 0, 0, 1], ['yellow_onion', 0.22, 0.47, 0, 1.2, 1], ['yellow_onion', 0.14, 0.54, 0, 2.2, 1],
  ['sweet_potato', 0.36, 0.42, 0, 1.4, 1.1], ['sweet_potato', 0.47, 0.5, 0, 0.2, 1.1], ['sweet_potato', 0.36, 0.56, 0, 2.7, 1.1],
  // shelf 1: the strawberry cake at the back left, two pomegranates and a kiwi in the middle
  ['strawberry_chocolate_cake', 0.15, 0.17, 1, 0.3, 0.9], ['food_pomegranate_01', 0.38, 0.55, 1, 0.8, 0.85], ['food_pomegranate_01', 0.4, 0.42, 1, 2.2, 0.8],
  ['food_kiwi_01', 0.33, 0.28, 1, 0.4, 1],
  // shelf 2: a croissant between the milk and the duck
  ['croissant', 0.3, 0.56, 2, 1.1, 0.85],
  // shelf 3: the carrot cake and the cat's tins at the back, lychees, apples at the front, the pears
  ['carrot_cake', 0.12, 0.12, 3, 0.4, 0.75], ['russian_food_cans_01', 0.1, 0.34, 3, Math.PI / 2, 1],
  ['food_apple_01', 0.55, 0.1, 3, 0.5, 1], ['food_apple_01', 0.56, 0.22, 3, 2.1, 1],
  ['food_pears_asian_01', 0.4, 0.5, 3, 0.2, 0.8],
  ['food_lychee_01', 0.3, 0.16, 3, 0, 1], ['food_lychee_01', 0.33, 0.11, 3, 1, 1], ['food_lychee_01', 0.27, 0.1, 3, 2, 1], ['food_lychee_01', 0.31, 0.06, 3, 3, 1],
];
const LEVELS = [IN.y0 + 0.07, ...SHELVES.map((y) => y + 0.004)];

/** The door: steel outside, white inside, the handle, and the bins on the inside with their bottles. Built at its hinge. */
function door(): THREE.BufferGeometry {
  const w = BOX.z1 - BOX.z0, h = BOX.y1 - BOX.y0 - 0.006, P: Part[] = [];
  P.push({ geo: box(DOOR_T, h, w, DOOR_T / 2, h / 2, w / 2), color: 0x8e9295 });
  P.push({ geo: box(0.004, h - 0.04, w - 0.04, -0.002, h / 2, w / 2), color: 0xe6e9eb });
  // the handle near the free edge, outside
  P.push({ geo: box(0.025, 0.32, 0.024, DOOR_T + 0.0125, h / 2 - 0.15, w - 0.07), color: 0x1c1d1f });
  // the bins inside, and what stands in them: 北冰洋 (orange glass, its blue label), 豆汁儿, iced tea, orange juice
  const bins = [0.18, 0.5, 0.82];
  bins.forEach((by, b) => {
    P.push({ geo: box(0.08, 0.06, w - 0.08, -0.04, by, w / 2), color: 0xdfe8ec });
    for (let i = 0; i < 4; i++) {
      const zz = 0.1 + i * ((w - 0.2) / 3), y0 = by - 0.03, x = -0.045;
      if (b === 0) P.push({ geo: bottle(x, y0, zz), color: 0xb85a12 }, { geo: band(0.0255, 0.035, 0.085, x, y0, zz), color: 0xffffff, cell: L.Bbyang }, { geo: cyl(0.013, 0.008, x, y0 + 0.17, zz, 10), color: 0x1d4fa6 });
      else if (b === 1) {
        const d = i < 2;
        P.push({ geo: bottle(x, y0, zz), color: d ? 0x8e8f72 : 0xb85a12 }, { geo: band(0.0255, 0.035, 0.085, x, y0, zz), color: 0xffffff, cell: d ? L.Douzhi : L.Bbyang },
          { geo: cyl(0.013, 0.008, x, y0 + 0.17, zz, 10), color: d ? 0xf2f2f2 : 0x1d4fa6 });
      } else {
        const tea = i < 2;
        P.push({ geo: pet(x, y0, zz), color: tea ? 0x7a2a10 : 0xf2a21a }, { geo: band(0.0275, 0.06, 0.115, x, y0, zz), color: 0xffffff, cell: tea ? L.Tea : L.Juice },
          { geo: cyl(0.013, 0.018, x, y0 + 0.165, zz, 10), color: tea ? 0xd8a22a : 0x2b8a3e });
      }
    }
  });
  return merge(P);
}

export class Fridge {
  /** Open 0..1. */
  open = 0;
  private want = 0;
  private readonly pivot = new THREE.Group();
  private readonly inside = new THREE.Group();
  private readonly labelTex = labels();
  private readonly doorMat = new THREE.MeshBasicMaterial({ vertexColors: true, map: this.labelTex });
  private readonly inMat = new THREE.MeshBasicMaterial({ vertexColors: true, map: this.labelTex });
  /** fridge_food.glb's materials (their own colour maps), lit as the rest of the inside. */
  private readonly foodMats: THREE.MeshBasicMaterial[] = [];
  private foodLoading = false;
  private readonly panel: ShopPanel;
  private pending = -1;
  private shot: ((c: THREE.PerspectiveCamera) => void) | null = null;
  private busy = false;

  /** `onCatFood`: the tin for 元宝 was opened (home/index.ts sends the cat to the kitchen). */
  constructor(private readonly engine: Engine, private readonly house: House, root: THREE.Group, private readonly onCatFood: () => void) {
    this.pivot.name = 'home-fridge-door';
    this.pivot.position.set(BOX.x1, BOX.y0 + 0.003, BOX.z0);
    this.pivot.add(new THREE.Mesh(door(), this.doorMat));
    this.inside.name = 'home-fridge-inside';
    this.inside.add(new THREE.Mesh(lining(), this.inMat), new THREE.Mesh(food(), this.inMat));
    for (const g of [this.pivot, this.inside]) { g.visible = false; root.add(g); }
    this.panel = new ShopPanel(engine);
  }

  /** Every frame: the door swinging, the colours by the kitchen's light (and the fridge's lamp while it is open). */
  update(dt: number): void {
    const ready = this.house.ready;
    this.pivot.visible = ready;
    if (!ready) return;
    if (this.house.near && !this.foodLoading) { this.foodLoading = true; void this.loadFood(); }
    if (this.pending >= 0 && (this.pending -= dt) < 0) this.showList();
    const to = this.want;
    if (this.open !== to) this.open = to > this.open ? Math.min(to, this.open + dt / OPEN_SECS) : Math.max(to, this.open - dt / OPEN_SECS);
    const e = this.open * this.open * (3 - 2 * this.open);
    this.pivot.rotation.y = e * OPEN;
    this.inside.visible = this.open > 0.001;
    const k = this.house.shade('kitchen');
    this.doorMat.color.setScalar(k * 1.05);
    this.inMat.color.setScalar(k + e * 0.45 * (this.house.isNight ? this.house.glow : 1));
    for (const m of this.foodMats) m.color.copy(this.inMat.color);
  }

  /** Poly Haven's fruit, vegetables, cakes, buns and tins (fridge_food.glb, 0.4 MB): one instanced mesh a kind. */
  private async loadFood(): Promise<void> {
    try {
      const url = `${import.meta.env.BASE_URL}models/home/fridge_food${PHONE ? '.m' : ''}.glb`;
      const gltf = await retry('fridge food', () => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url));
      const byId = new Map<string, typeof PLACED>();
      for (const p of PLACED) { const l = byId.get(p[0]) ?? []; l.push(p); byId.set(p[0], l); }
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3();
      for (const [id, list] of byId) {
        const src = gltf.scene.getObjectByName(id) as THREE.Mesh | undefined;
        if (!src?.isMesh) { console.warn('[home] fridge: no', id); continue; }
        const map = (src.material as THREE.MeshStandardMaterial).map ?? null;
        const mat = new THREE.MeshBasicMaterial({ map });
        this.foodMats.push(mat);
        const inst = new THREE.InstancedMesh(src.geometry, mat, list.length);
        // (the packed file keeps its positions quantised, scaled back by the node: that transform goes into every instance)
        gltf.scene.updateMatrixWorld(true);
        const node = src.matrixWorld.clone();
        list.forEach(([, x, z, level, yaw, s], i) => inst.setMatrixAt(i, m4.compose(v.set(IN.x0 + x, LEVELS[level], IN.z0 + z), q.setFromAxisAngle(up, yaw), sc.setScalar(s)).multiply(node)));
        inst.instanceMatrix.needsUpdate = true;
        inst.frustumCulled = false;
        inst.name = `fridge-${id}`;
        this.inside.add(inst);
      }
    } catch (e) { console.warn('[home] fridge food', e); }   // (not again: the shelves keep what was hand-built)
  }

  /** F at the fridge: he stands in front of it, the door opens, the camera leans in, then the list. */
  use(): void {
    const pl = this.engine.get<PlayerApi>('player'), cam = this.engine.get<CameraApi>('camera');
    if (!pl || this.busy) return;
    this.busy = true;
    const r = (this.pivot.parent as THREE.Object3D).position;
    pl.setRiding(null, { x: r.x + STAND.x, y: F0 + 0.05, z: r.z + STAND.z, yaw: Math.atan2(-3.6 - STAND.x, -9.41 - STAND.z) });
    if (cam) {
      // an upright phone has the list below: the fridge in the middle; elsewhere the list is on the left, the fridge right
      this.shot = (c) => {
        const tall = innerWidth < 640 && innerHeight > 560;
        const fx = AIM.x - EYE.x, fz = AIM.z - EYE.z, L = Math.hypot(fx, fz), sd = tall ? 0 : 0.42;
        c.position.set(r.x + EYE.x, EYE.y, r.z + EYE.z);
        c.lookAt(r.x + AIM.x + fz / L * sd, AIM.y - (tall ? 0.25 : 0), r.z + AIM.z - fx / L * sd);
        if (c.fov !== 50) { c.fov = 50; c.updateProjectionMatrix(); }
      };
      cam.override = this.shot;
    }
    this.want = 1;
    this.pending = OPEN_SECS + 0.1;
  }

  private showList(): void {
    this.pending = -1;
    const hud = this.engine.get<HudApi>('hud'), pl = this.engine.get<PlayerApi>('player');
    const render = (): boolean => this.panel.render(t('home.fr.sign'), t('home.fr.greet'), -1, FOODS.map((f) => ({
      label: t(`home.fr.${f.id}` as TKey),
      detail: [t(`home.fr.${f.id}.d` as TKey), f.heal ? t('home.fr.heal', { n: f.heal }) : '', f.guard ? t('home.fr.guard', { m: Math.round(f.guard[1] / 60) }) : ''].filter(Boolean).join(' · '),
      price: t(`home.fr.${f.verb}` as TKey),
      disabled: false,
      buy: () => {
        if (f.heal) pl?.heal(f.heal);
        if (f.guard) pl?.guard?.(f.guard[0], f.guard[1]);
        if (f.verb === 'feed') this.onCatFood();
        hud?.toast(t(`home.fr.${f.id}.said` as TKey), 2.6);
      },
    })), () => this.closeUp(), true);
    if (!render()) this.closeUp();
  }

  private closeUp(): void {
    this.want = 0;
    this.busy = false;
    const cam = this.engine.get<CameraApi>('camera');
    if (cam && cam.override === this.shot) { cam.override = null; cam.snap(); }
    this.shot = null;
  }

  get isOpen(): boolean { return this.busy; }
}
