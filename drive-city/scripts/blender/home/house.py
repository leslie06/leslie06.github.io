# 我家的新房子（2026-12-02，docs/home-design.md 第 1 步，「质感可以，按这个做」）：车库旁边的两层小楼。墙、地、楼梯、橱柜这些
# 脚本建，家具是 Poly Haven 的现成模型（scripts/home/fetch-polyhaven.py），屋里的光照用 Cycles 烘成光照图（白天、晚上各一套）。
#   .scratch/bpyenv/bin/python3 scripts/blender/home/house.py --out .scratch/home2/house [--preview] [--bake] [--night] [--samples 256]
# 出：<out>/house.glb（每个房间 `<room>__shell`、`<room>__furn`，屋外 `ext`，玻璃 `glass`）、<out>/lm_<zone>_<shell|furn>[_night].npy、
#     <out>/house.json（房间的盒子、碰撞体、能用的东西的位置；都是游戏的本地坐标）。之后 scripts/home/lightmap.py、pack.mjs。
# 坐标：Blender X 东、Y 北、Z 上，原点是别墅的锚点（Layout.ts ANCHOR）；游戏 x = X、z = -Y、y = Z。
# 位置不动的：车库（x -26..-12、z -16..-4）和它西墙上的卷帘门（z = -10，宽 5，高 2.7：home/index.ts 画的），大门、车道、围墙。
import bpy, math, os, sys, json
import numpy as np
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit
from kit import Mesh, M, TILE, tex_mat, flat_mat, derived

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
def arg(name, default=None):
    return argv[argv.index(name) + 1] if name in argv else default
OUT = os.path.abspath(arg('--out', '.scratch/home2/house'))
SAMPLES = int(arg('--samples', '256'))
NIGHT = '--night' in argv
scene = kit.setup(OUT)
col = scene.collection

# ---------------------------------------------------------------------------------- levels and materials
G0, F0, C0 = 0.06, 0.20, 2.95       # the garage floor; the house's ground floor and its ceiling
F1, C1, ROOF = 3.20, 5.95, 6.25     # the upper floor, its ceiling, the roof's top
GAR_C = 2.95
EXT, INT = 0.12, 0.06               # half thickness of an outside wall and of a partition
EXT_X, EXT_Y = (-26.0, -12.0, 0.0), (4.0, 13.0, 16.0)

tex_mat('wood', 'wood_floor', 1.6)
tex_mat('wall', 'beige_wall_001', 2.2, derived('beige_wall_001', 'wall_light', (0.93, 0.91, 0.86), 0.72))
tex_mat('wallgrey', 'beige_wall_001', 2.2, derived('beige_wall_001', 'wall_grey', (0.72, 0.74, 0.74), 0.7))
tex_mat('tile', 'floor_tiles_06', 1.2)
tex_mat('walltile', 'long_white_tiles', 1.0)
tex_mat('concrete', 'concrete_floor_worn_001', 3.0)
tex_mat('block', 'concrete_block_wall', 2.4, derived('concrete_block_wall', 'block_light', (0.8, 0.8, 0.78), 0.45))
tex_mat('rug', 'dirty_carpet', 1.2, derived('dirty_carpet', 'rug_warm', (0.5, 0.42, 0.34), 0.35, (1.0, 0.92, 0.84)))
tex_mat('oak', 'oak_veneer_01', 1.2)
tex_mat('cabinet', 'oak_veneer_01', 1.2, derived('oak_veneer_01', 'cabinet_dark', (0.16, 0.2, 0.22), 0.72))
tex_mat('stone', 'marble_01', 1.5, derived('marble_01', 'stone_grey', (0.75, 0.75, 0.74), 0.3))
tex_mat('brick', 'brick_wall_001', 1.8, derived('brick_wall_001', 'brick_dark', (0.3, 0.29, 0.28), 0.45))
tex_mat('plaster', 'white_plaster_02', 2.5)
tex_mat('deck', 'wood_planks_grey', 2.0)
tex_mat('timber', 'brown_planks_09', 2.0)
flat_mat('ceil', (0.86, 0.86, 0.84), 0.9)
flat_mat('trim', (0.82, 0.81, 0.78), 0.5)
flat_mat('frame', (0.07, 0.07, 0.075), 0.45)
flat_mat('doorleaf', (0.36, 0.25, 0.16), 0.5)
flat_mat('curtain', (0.72, 0.68, 0.6), 0.95)
flat_mat('tv', (0.015, 0.015, 0.018), 0.25, own=True)
flat_mat('glass', (0.7, 0.8, 0.85), 0.05, own=True)
flat_mat('steel', (0.55, 0.56, 0.57), 0.35)
flat_mat('white', (0.88, 0.88, 0.87), 0.4)
flat_mat('black', (0.03, 0.03, 0.035), 0.5)
flat_mat('cork', (0.55, 0.4, 0.26), 0.9)
flat_mat('paper', (0.9, 0.88, 0.8), 0.9)
flat_mat('mirror', (0.75, 0.78, 0.8), 0.05, own=True)
flat_mat('roof', (0.2, 0.2, 0.21), 0.9)
flat_mat('safe', (0.1, 0.12, 0.13), 0.4)
flat_mat('sheet', (0.86, 0.85, 0.82), 0.9)
flat_mat('tubin', (0.72, 0.78, 0.8), 0.3)
flat_mat('hoop', (0.85, 0.3, 0.08), 0.5)
for i, c in enumerate(((0.12, 0.13, 0.16), (0.3, 0.32, 0.2), (0.45, 0.12, 0.1), (0.75, 0.74, 0.7), (0.16, 0.24, 0.4), (0.5, 0.36, 0.2), (0.08, 0.08, 0.09), (0.55, 0.57, 0.6))): flat_mat(f'cl{i}', c, 0.9)
tex_mat('duvet', 'cotton_jersey', 0.8, derived('cotton_jersey', 'duvet_blue', (0.32, 0.4, 0.5), 0.7))
tex_mat('blanket', 'cotton_jersey', 0.5, derived('cotton_jersey', 'blanket_rust', (0.5, 0.22, 0.12), 0.75))

COL = []      # colliders, game coordinates
SPOTS = {}    # things to use: name -> [x, z, y] in the game's frame
SLOTS = {}    # where what the player has won stands (home/Progress.ts): name -> [[x, y, z, yaw], ...] in the game's frame
WALLS = {}    # walls that fill with pictures: name -> [{o: [x, y, z], u: [dx, dz], w, h}] (o the lower left corner, u along the wall)


def gbox(x0, x1, y0, y1, z0, z1, yaw=0.0, **kw):
    """A box collider from Blender extents (before `yaw` about its centre)."""
    COL.append({'kind': 'box', 'center': [round((x0 + x1) / 2, 3), round((z0 + z1) / 2, 3), round(-(y0 + y1) / 2, 3)],
                'half': [round((x1 - x0) / 2, 3), round((z1 - z0) / 2, 3), round((y1 - y0) / 2, 3)], **({'yaw': round(yaw, 4)} if yaw else {}), **kw})


def gwedge(x0, x1, y0, y1, zlow, zhigh, along, **kw):
    """A ramp collider under a flight of steps: low at one end, `zhigh` at the other. along: '+x', '-x', '+y', '-y' (the way up)."""
    pts = []
    for x in (x0, x1):
        for y in (y0, y1):
            t = {'+x': (x - x0) / (x1 - x0), '-x': (x1 - x) / (x1 - x0), '+y': (y - y0) / (y1 - y0), '-y': (y1 - y) / (y1 - y0)}[along]
            pts += [x, zlow - 0.12, -y, x, zlow + (zhigh - zlow) * t, -y]
    COL.append({'kind': 'hull', 'points': [round(v, 3) for v in pts], **kw})


def spot(name, x, y, z): SPOTS[name] = [round(x, 2), round(-y, 2), round(z, 2)]
def slot(name, x, y, z, yaw=0.0): SLOTS.setdefault(name, []).append([round(x, 3), round(z, 3), round(-y, 3), round(yaw, 3)])
def picture_wall(name, x0, y0, x1, y1, z0, z1):
    """A stretch of wall from (x0, y0) to (x1, y1), seen from the left of that direction."""
    L = math.hypot(x1 - x0, y1 - y0)
    WALLS.setdefault(name, []).append({'o': [round(x0, 3), round(z0, 3), round(-y0, 3)], 'u': [round((x1 - x0) / L, 4), round(-(y1 - y0) / L, 4)], 'w': round(L, 3), 'h': round(z1 - z0, 3)})


# ---------------------------------------------------------------------------------- rooms and openings
class Room:
    def __init__(self, id, zone, x0, x1, y0, y1, zf, zc, floor='wood', wall='wall', ceil='ceil', skirt=True, void=None):
        self.id, self.zone, self.c, self.zf, self.zc = id, zone, (x0, x1, y0, y1), zf, zc
        self.floor, self.wallm, self.ceil, self.skirt, self.void = floor, wall, ceil, skirt, void
        hx0, hx1 = (EXT if x0 in EXT_X else INT), (EXT if x1 in EXT_X else INT)
        hy0, hy1 = (EXT if y0 in EXT_Y else INT), (EXT if y1 in EXT_Y else INT)
        self.x0, self.x1, self.y0, self.y1 = x0 + hx0, x1 - hx1, y0 + hy0, y1 - hy1   # the inside faces
        self.shell = Mesh(f'{id}__shell')
        self.furn = []
        self.lights = []   # night: (x, y, z, watts, radius)


ROOMS = {r.id: r for r in [
    Room('garage', 'gar', -26, -12, 4, 16, G0, GAR_C, floor='concrete', wall='block', skirt=False),
    Room('hall', 'g', -12, -9.5, 4, 13, F0, C0),
    Room('living', 'g', -9.5, 0, 4, 8.5, F0, C0),
    Room('study', 'g', -9.5, -6, 8.5, 13, F0, C0, wall='wallgrey'),
    Room('bath', 'g', -6, -4, 8.5, 13, F0, C0, floor='tile', wall='walltile', skirt=False),
    Room('kitchen', 'g', -4, 0, 8.5, 13, F0, C0, floor='tile'),
    Room('uhall', 'u', -12, -9.5, 8.5, 13, F1, C1),
    Room('closet', 'u', -12, -9.5, 4, 8.5, F1, C1),
    Room('corridor', 'u', -9.5, -3.5, 8.5, 9.7, F1, C1),
    Room('master', 'u', -9.5, -3.5, 4, 8.5, F1, C1),
    Room('mbath', 'u', -3.5, 0, 4, 9.7, F1, C1, floor='tile', wall='walltile', skirt=False),
    Room('game', 'u', -9.5, -5, 9.7, 13, F1, C1),
    Room('guest', 'u', -5, 0, 9.7, 13, F1, C1),
]}
# the stair: two flights round a spine in the north of the hall, a landing between them
ST = dict(y0=9.5, y1=11.66, split=-10.72, gap=0.06, mid=F0 + 1.5, n=9, tread=0.27)
ROOMS['hall'].void = (ROOMS['hall'].x0, ROOMS['hall'].x1, ST['y0'], ROOMS['hall'].y1)     # no ceiling over the stair
ROOMS['uhall'].void = (ROOMS['uhall'].x0, ROOMS['uhall'].x1, ST['y0'], ROOMS['uhall'].y1)  # no floor either

# axis 'x': in the wall x = at, from a0 to a1 in y; axis 'y': in the wall y = at, from a0 to a1 in x. z above the level's floor.
# kind: window | slider (glass doors, the west third open) | door (leaf open into `into`) | open | closed | front | gdoor
O = lambda lv, axis, at, a0, a1, z0, z1, kind, **kw: dict(lv=lv, axis=axis, at=at, a0=a0, a1=a1, z0=z0, z1=z1, kind=kind, **kw)
OPENINGS = [
    O(0, 'x', -26, 7.5, 12.5, 0, 2.7, 'gdoor'),
    O(0, 'y', 16, -24.2, -22.2, 1.7, 2.5, 'window'), O(0, 'y', 16, -18.0, -16.0, 1.7, 2.5, 'window'), O(0, 'y', 4, -17.0, -15.0, 1.2, 2.3, 'window'),
    O(0, 'x', -12, 6.1, 7.0, 0, 2.05, 'door', into='garage', hinge='a1'),
    O(0, 'y', 4, -11.25, -10.25, 0, 2.1, 'front', into='hall', hinge='a0'),
    O(0, 'x', -9.5, 5.4, 7.6, 0, 2.3, 'open'),
    O(0, 'y', 4, -8.3, -5.1, 0, 2.3, 'slider'),
    O(0, 'y', 4, -2.4, -0.6, 0.9, 2.3, 'window'), O(0, 'x', 0, 5.2, 7.2, 0.9, 2.3, 'window'),
    O(0, 'y', 8.5, -9.3, -8.4, 0, 2.05, 'door', into='study', hinge='a0'),
    O(0, 'y', 8.5, -5.45, -4.65, 0, 2.05, 'door', into='bath', hinge='a1'),
    O(0, 'y', 8.5, -3.2, -0.8, 0, 2.3, 'open'),
    O(0, 'y', 13, -3.0, -1.4, 1.05, 2.1, 'window'), O(0, 'y', 13, -5.4, -4.6, 1.5, 2.1, 'window'), O(0, 'y', 13, -8.6, -6.9, 0.9, 2.3, 'window'),
    # upstairs
    O(1, 'y', 13, -11.4, -10.0, 0.25, 1.9, 'window'),
    O(1, 'x', -12, 8.62, 9.42, 0, 2.05, 'open', ext=True),          # out onto the terrace over the garage
    O(1, 'x', -9.5, 8.62, 9.44, 0, 2.3, 'open'),
    O(1, 'y', 8.5, -11.5, -10.6, 0, 2.05, 'open'),                  # the dressing room, from the landing
    O(1, 'x', -9.5, 5.6, 6.5, 0, 2.05, 'open'),                     # and from the bedroom
    O(1, 'y', 8.5, -7.6, -6.7, 0, 2.05, 'door', into='master', hinge='a0'),
    O(1, 'x', -3.5, 4.5, 5.3, 0, 2.05, 'door', into='mbath', hinge='a0'),
    O(1, 'y', 9.7, -8.2, -7.3, 0, 2.05, 'door', into='game', hinge='a0'),
    O(1, 'y', 9.7, -4.6, -3.7, 0, 2.05, 'door', into='guest', hinge='a1'),
    O(1, 'y', 4, -11.3, -10.3, 1.0, 2.2, 'window'), O(1, 'y', 4, -8.6, -5.4, 0.6, 2.3, 'window'), O(1, 'y', 4, -2.4, -1.0, 1.2, 2.1, 'window'),
    O(1, 'x', 0, 5.4, 7.0, 1.2, 2.1, 'window'), O(1, 'x', 0, 10.4, 12.2, 0.9, 2.3, 'window'),
    O(1, 'y', 13, -8.4, -6.2, 0.9, 2.3, 'window'), O(1, 'y', 13, -3.8, -1.8, 0.9, 2.3, 'window'),
]
LEVEL_Z = {0: F0, 1: F1}
for o in OPENINGS:
    base = G0 if (o['lv'] == 0 and o['kind'] in ('gdoor',)) else LEVEL_Z[o['lv']]
    if o['lv'] == 0 and o['axis'] == 'y' and o['at'] in (16.0,) or (o['lv'] == 0 and o['at'] == 4.0 and o['axis'] == 'y' and o['a1'] <= -12): base = G0   # the garage's own windows
    o['zb0'], o['zb1'] = base + o['z0'], base + o['z1']
    o['half'] = EXT if (o['at'] in (EXT_X if o['axis'] == 'x' else EXT_Y)) else INT


def room_level(r): return 1 if r.zone == 'u' else 0


def holes(r, axis, at, lo, hi):
    return sorted([o for o in OPENINGS if o['lv'] == room_level(r) and o['axis'] == axis and abs(o['at'] - at) < 1e-6 and o['a0'] < hi and o['a1'] > lo], key=lambda o: o['a0'])


def wall_with_holes(mesh, axis, c, lo, hi, z0, z1, hs, facing, mat, skirt=None):
    """A wall face cut round its openings; `skirt` (material) a skirting board along the pieces that reach the floor."""
    x = lo
    def piece(a, b, za, zb):
        mesh.wall(axis, c, a, b, za, zb, facing, mat)
    for o in hs:
        a0, a1 = max(lo, o['a0']), min(hi, o['a1'])
        piece(x, a0, z0, z1)
        if skirt and a0 - x > 0.05: skirting(mesh, axis, c, x, a0, z0, facing, skirt)
        if o['zb0'] > z0 + 1e-3:
            piece(a0, a1, z0, min(o['zb0'], z1))
            if skirt: skirting(mesh, axis, c, a0, a1, z0, facing, skirt)
        if o['zb1'] < z1 - 1e-3: piece(a0, a1, max(o['zb1'], z0), z1)
        x = a1
    piece(x, hi, z0, z1)
    if skirt and hi - x > 0.05: skirting(mesh, axis, c, x, hi, z0, facing, skirt)


def skirting(mesh, axis, c, a, b, z, facing, mat, h=0.09, t=0.015):
    c0, c1 = (c, c + t) if facing > 0 else (c - t, c)
    if axis == 'x': mesh.box(c0, c1, a, b, z, z + h, mat, 'z-' + ('x-' if facing > 0 else 'x+'))
    else: mesh.box(a, b, c0, c1, z, z + h, mat, 'z-' + ('y-' if facing > 0 else 'y+'))


def tile_around(x0, x1, y0, y1, hole):
    if not hole: return [(x0, x1, y0, y1)]
    hx0, hx1, hy0, hy1 = hole
    out = [(x0, x1, y0, hy0), (x0, x1, hy1, y1), (x0, hx0, hy0, hy1), (hx1, x1, hy0, hy1)]
    return [r for r in out if r[1] - r[0] > 1e-3 and r[3] - r[2] > 1e-3]


for r in ROOMS.values():
    m = r.shell
    lv = room_level(r)
    for (a, b, c, d) in tile_around(r.x0, r.x1, r.y0, r.y1, r.void if lv == 1 else None):
        m.quad((a, c, r.zf), (b, c, r.zf), (b, d, r.zf), (a, d, r.zf), r.floor)
    for (a, b, c, d) in tile_around(r.x0, r.x1, r.y0, r.y1, r.void if lv == 0 else None):
        m.quad((a, d, r.zc), (b, d, r.zc), (b, c, r.zc), (a, c, r.zc), r.ceil)
    sk = 'trim' if r.skirt else None
    cx0, cx1, cy0, cy1 = r.c
    wall_with_holes(m, 'x', r.x0, r.y0, r.y1, r.zf, r.zc, holes(r, 'x', cx0, r.y0, r.y1), +1, r.wallm, sk)
    wall_with_holes(m, 'x', r.x1, r.y0, r.y1, r.zf, r.zc, holes(r, 'x', cx1, r.y0, r.y1), -1, r.wallm, sk)
    wall_with_holes(m, 'y', r.y0, r.x0, r.x1, r.zf, r.zc, holes(r, 'y', cy0, r.x0, r.x1), +1, r.wallm, sk)
    wall_with_holes(m, 'y', r.y1, r.x0, r.x1, r.zf, r.zc, holes(r, 'y', cy1, r.x0, r.x1), -1, r.wallm, sk)
    # colliders: the floor, and each wall as boxes round its openings (a window is solid)
    if lv == 1:
        for (a, b, c, d) in tile_around(cx0, cx1, cy0, cy1, r.void): gbox(a, b, c, d, C0, F1)
    for axis, at, lo, hi in (('x', cx0, cy0, cy1), ('x', cx1, cy0, cy1), ('y', cy0, cx0, cx1), ('y', cy1, cx0, cx1)):
        h = EXT if at in (EXT_X if axis == 'x' else EXT_Y) else INT
        x = lo
        def wb(a, b, za, zb):
            if b - a < 1e-3 or zb - za < 1e-3: return
            if axis == 'x': gbox(at - h, at + h, a, b, za, zb)
            else: gbox(a, b, at - h, at + h, za, zb)
        for o in holes(r, axis, at, lo, hi):
            wb(x, o['a0'], r.zf - 0.2, r.zc)
            passable = o['kind'] in ('door', 'open', 'front', 'gdoor')
            if o['kind'] == 'slider':   # the west third stands open
                third = (o['a1'] - o['a0']) / 3
                wb(o['a0'] + third, o['a1'], r.zf - 0.2, r.zc)
                wb(o['a0'], o['a0'] + third, o['zb1'], r.zc)
            elif passable: wb(o['a0'], o['a1'], o['zb1'], r.zc)
            else: wb(o['a0'], o['a1'], r.zf - 0.2, r.zc)
            x = o['a1']
        wb(x, hi, r.zf - 0.2, r.zc)
# the slabs people (and in the garage, the car) stand on downstairs
gbox(-12.12, 0.12, 3.88, 13.12, 0.0, F0)
gbox(-26.0, -12.12, 3.88, 16.12, 0.0, G0)

# ---------------------------------------------------------------------------------- openings: reveals, frames, glass, leaves
glass = Mesh('glass')
FR = 0.05


def side_rooms(o):
    """The rooms on the low and the high side of the opening's wall (None outdoors)."""
    out = [None, None]
    for r in ROOMS.values():
        if room_level(r) != o['lv']: continue
        cx0, cx1, cy0, cy1 = r.c
        lo, hi = (cy0, cy1) if o['axis'] == 'x' else (cx0, cx1)
        if not (o['a0'] >= lo - 1e-6 and o['a1'] <= hi + 1e-6): continue
        if abs((cx1 if o['axis'] == 'x' else cy1) - o['at']) < 1e-6: out[0] = r
        if abs((cx0 if o['axis'] == 'x' else cy0) - o['at']) < 1e-6: out[1] = r
    return out


def P(o, along, across, z):
    """A point of the opening's frame: `along` the wall, `across` it (from its centre line), at height z."""
    return (o['at'] + across, along, z) if o['axis'] == 'x' else (along, o['at'] + across, z)


for o in OPENINGS:
    low, high = side_rooms(o)
    owner = high or low
    m = owner.shell
    h, a0, a1, z0, z1 = o['half'], o['a0'], o['a1'], o['zb0'], o['zb1']
    flip = o['axis'] == 'x'   # so the quads face into the opening for both axes (they faced into the wall: lit by nothing in the bake, and culled)
    def q(p0, p1, p2, p3, mat, mesh=m):
        if flip: mesh.quad(p3, p2, p1, p0, mat)
        else: mesh.quad(p0, p1, p2, p3, mat)
    # the wall's thickness: two jambs, the head, the sill or threshold
    q(P(o, a0, -h, z0), P(o, a0, h, z0), P(o, a0, h, z1), P(o, a0, -h, z1), 'trim')
    q(P(o, a1, h, z0), P(o, a1, -h, z0), P(o, a1, -h, z1), P(o, a1, h, z1), 'trim')
    q(P(o, a0, -h, z1), P(o, a0, h, z1), P(o, a1, h, z1), P(o, a1, -h, z1), 'trim')
    q(P(o, a0, h, z0), P(o, a0, -h, z0), P(o, a1, -h, z0), P(o, a1, h, z0), 'trim' if o['z0'] > 0 else owner.floor)
    k = o['kind']

    def bar(b0, b1, zz0, zz1, mat='frame', t=0.022, mesh=m):
        lo_, hi_ = P(o, b0, -t, zz0), P(o, b1, t, zz1)
        mesh.box(min(lo_[0], hi_[0]), max(lo_[0], hi_[0]), min(lo_[1], hi_[1]), max(lo_[1], hi_[1]), zz0, zz1, mat)

    if k in ('window', 'slider'):
        bar(a0, a0 + FR, z0, z1); bar(a1 - FR, a1, z0, z1); bar(a0, a1, z1 - FR, z1); bar(a0, a1, z0, z0 + FR)
        n = 3 if k == 'slider' else (2 if a1 - a0 > 1.3 else 1)
        for i in range(1, n): bar(a0 + (a1 - a0) * i / n - FR / 2, a0 + (a1 - a0) * i / n + FR / 2, z0, z1)
        g0 = a0 + (a1 - a0) / 3 if k == 'slider' else a0
        q(P(o, g0, 0, z0), P(o, a1, 0, z0), P(o, a1, 0, z1), P(o, g0, 0, z1), 'glass', glass)
        if k == 'slider':   # the open leaf, slid behind the middle one
            q(P(o, g0 + 0.05, 0.05, z0), P(o, g0 + (a1 - a0) / 3, 0.05, z0), P(o, g0 + (a1 - a0) / 3, 0.05, z1), P(o, g0 + 0.05, 0.05, z1), 'glass', glass)
            bar(g0 + 0.02, g0 + 0.07, z0, z1, t=0.07)
    if k in ('door', 'front', 'closed'):
        # architraves on both faces, and the leaf
        for r_, sgn in ((low, -1), (high, 1)):
            if not r_: continue
            mm = r_.shell
            f0, f1 = sorted((sgn * h, sgn * (h + 0.02)))
            for b0, b1, zz0, zz1 in ((a0 - 0.07, a0, z0, z1 + 0.07), (a1, a1 + 0.07, z0, z1 + 0.07), (a0, a1, z1, z1 + 0.07)):
                lo_, hi_ = P(o, b0, f0, zz0), P(o, b1, f1, zz1)
                mm.box(min(lo_[0], hi_[0]), max(lo_[0], hi_[0]), min(lo_[1], hi_[1]), max(lo_[1], hi_[1]), zz0, zz1, 'trim')
        if k == 'closed':
            bar(a0, a1, z0, z1, 'doorleaf', t=0.02)
            if o['axis'] == 'x': gbox(o['at'] - 0.03, o['at'] + 0.03, a0, a1, z0, z1)
            else: gbox(a0, a1, o['at'] - 0.03, o['at'] + 0.03, z0, z1)
        else:
            # open at a right angle, against the wall of the room it opens into
            into = ROOMS[o['into']]
            sgn = 1 if into is high else -1
            hinge = a0 if o['hinge'] == 'a0' else a1
            w = a1 - a0
            lo_, hi_ = P(o, hinge - 0.02, sgn * h, z0), P(o, hinge + 0.02, sgn * (h + w), z1 - 0.02)
            into.shell.box(min(lo_[0], hi_[0]), max(lo_[0], hi_[0]), min(lo_[1], hi_[1]), max(lo_[1], hi_[1]), z0 + 0.01, z1 - 0.02, 'doorleaf')

# ---------------------------------------------------------------------------------- the stair
hall, uhall = ROOMS['hall'], ROOMS['uhall']
hm = hall.shell
rise = (F1 - F0) / (2 * ST['n'])
xe0, xe1 = ST['split'] + ST['gap'], hall.x1      # the lower flight, on the east: up to the north
xw0, xw1 = hall.x0, ST['split'] - ST['gap']      # the upper flight, on the west: back to the south
for i in range(1, ST['n']):
    ya = ST['y0'] + (i - 1) * ST['tread']
    hm.box(xe0, xe1, ya, ya + ST['tread'], F0, F0 + i * rise, 'trim', 'z-y+x-x+', top='oak')
    yb = ST['y1'] - (i - 1) * ST['tread']
    hm.box(xw0, xw1, yb - ST['tread'], yb, F0, ST['mid'] + i * rise, 'trim', 'z-y-x-x+', top='oak')
# the landing, the spine between the flights (a wall up past the upper floor: its guard too), what closes the space under the upper flight
hm.box(hall.x0, hall.x1, ST['y1'], hall.y1, F0, ST['mid'], 'trim', 'z-y+x-x+', top='oak')
hm.box(ST['split'] - ST['gap'], ST['split'] + ST['gap'], ST['y0'] - 0.02, ST['y1'], F0, F1 + 1.0, 'wall', 'z-')
hm.wall('y', ST['y0'], xw0, xw1, F0, F1, -1, 'wall')
# the band of wall between the two storeys, round the well
for axis, c, lo, hi, f in (('x', hall.x0, ST['y0'], hall.y1, 1), ('x', hall.x1, ST['y0'], hall.y1, -1), ('y', hall.y1, hall.x0, hall.x1, -1)):
    hm.wall(axis, c, lo, hi, C0, F1, f, 'wall')
hm.wall('y', ST['y0'], xe0, hall.x1, C0, F1, 1, 'trim')    # the upper floor's edge over the lower flight
uhall.shell.box(xe0, hall.x1, ST['y0'], ST['y0'] + 0.05, F1, F1 + 1.0, 'wall', 'z-')   # the guard at the head of the well
gwedge(xe0, xe1, ST['y0'], ST['y1'], F0, ST['mid'], '+y')
gbox(hall.x0, hall.x1, ST['y1'], hall.y1, F0, ST['mid'])
gwedge(xw0, xw1, ST['y0'], ST['y1'], ST['mid'], F1, '-y')
gbox(xw0, xw1, ST['y0'], ST['y1'], F0, ST['mid'] - 0.12)
gbox(ST['split'] - ST['gap'], ST['split'] + ST['gap'], ST['y0'], ST['y1'], F0, F1 + 1.0)
gbox(xe0, hall.x1, ST['y0'], ST['y0'] + 0.05, F1, F1 + 1.0)
# the step between the garage and the hall, and the porch's
gwedge(-12.75, -12.12, 6.1, 7.0, G0, F0, '+x', walkOnly=True)
ROOMS['garage'].shell.box(-12.45, -12.12, 6.05, 7.05, G0, G0 + (F0 - G0) / 2, 'concrete', 'z-x+')

# ---------------------------------------------------------------------------------- outside: lit by the game like any building
ext = Mesh('ext')


def ext_wall(axis, c, lo, hi, z0, z1, facing, mat, lv):
    hs = sorted([o for o in OPENINGS if o['lv'] == lv and o['axis'] == axis and abs(o['at'] - (c - facing * EXT)) < 1e-6 and o['a0'] < hi and o['a1'] > lo], key=lambda o: o['a0'])
    wall_with_holes(ext, axis, c, lo, hi, z0, z1, hs, facing, mat)


PAR = 1.0   # the terrace's parapet over the garage
# ground storey: the garage in concrete block, the house in dark brick
ext_wall('x', -26.12, 3.88, 16.12, 0, F1 + PAR, -1, 'block', 0)
ext_wall('y', 16.12, -26.12, -11.88, 0, F1 + PAR, 1, 'block', 0)
ext_wall('y', 3.88, -26.12, -12.0, 0, F1 + PAR, -1, 'block', 0)
ext_wall('x', -11.88, 13.12, 16.12, 0, F1 + PAR, 1, 'block', 0)
ext_wall('y', 3.88, -12.0, 0.12, 0, F1, -1, 'brick', 0)
ext_wall('x', 0.12, 3.88, 13.12, 0, F1, 1, 'brick', 0)
ext_wall('y', 13.12, -11.88, 0.12, 0, F1, 1, 'brick', 0)
# upper storey: white plaster, a parapet round the roof
RP = ROOF + 0.35
ext_wall('y', 3.88, -12.12, 0.12, F1, RP, -1, 'plaster', 1)
ext_wall('x', 0.12, 3.88, 13.12, F1, RP, 1, 'plaster', 1)
ext_wall('y', 13.12, -12.12, 0.12, F1, RP, 1, 'plaster', 1)
ext_wall('x', -12.12, 3.88, 13.12, F1, RP, -1, 'plaster', 1)
ext.quad((-12.12, 3.88, ROOF), (0.12, 3.88, ROOF), (0.12, 13.12, ROOF), (-12.12, 13.12, ROOF), 'roof')
for x0, x1, y0, y1 in ((-12.12, 0.12, 3.88, 4.08), (-12.12, 0.12, 12.92, 13.12), (-12.12, -11.92, 4.08, 12.92), (-0.08, 0.12, 4.08, 12.92)):
    ext.box(x0, x1, y0, y1, ROOF, RP, 'plaster', 'z-' + ('y-' if y0 == 3.88 else '') + ('y+' if y1 == 13.12 else '') + ('x-' if x0 == -12.12 and x1 < -11 else '') + ('x+' if x1 == 0.12 and x0 > -1 else ''))
# the terrace on the garage: a deck and the parapet's inside and top
TZ = F1
ext.quad((-25.88, 4.12, TZ), (-12.12, 4.12, TZ), (-12.12, 15.88, TZ), (-25.88, 15.88, TZ), 'deck')
ext.box(-26.12, -11.88, 3.88, 4.12, TZ, TZ + PAR, 'plaster', 'z-y-'); ext.box(-26.12, -11.88, 15.88, 16.12, TZ, TZ + PAR, 'plaster', 'z-y+')
ext.box(-26.12, -25.88, 4.12, 15.88, TZ, TZ + PAR, 'plaster', 'z-x-'); ext.box(-12.12, -11.88, 13.12, 15.88, TZ, TZ + PAR, 'plaster', 'z-x+')
gbox(-26.12, -11.88, 3.88, 16.12, GAR_C, TZ)
for x0, x1, y0, y1 in ((-26.12, -11.88, 3.88, 4.12), (-26.12, -11.88, 15.88, 16.12), (-26.12, -25.88, 4.12, 15.88), (-12.12, -11.88, 13.12, 15.88)): gbox(x0, x1, y0, y1, TZ, TZ + PAR)
gbox(-12.12, 0.12, 3.88, 13.12, C1, ROOF)
# the porch along the south front: a timber deck one step up, a canopy on posts, the step
PY0, PY1 = 2.2, 3.88
ext.box(-12.0, 0.12, PY0, PY1, 0.0, F0 - 0.02, 'deck', 'z-y+')
ext.box(-12.0, 0.12, PY0 - 0.35, PY0, 0.0, (F0 - 0.02) / 2, 'deck', 'z-y+')
ext.box(-12.0, 0.3, PY0 - 0.25, PY1, 2.92, 3.04, 'timber')
for px in (-11.9, -6.0, 0.1): ext.box(px - 0.06, px + 0.06, PY0 + 0.05, PY0 + 0.17, F0 - 0.02, 2.92, 'frame', 'z-z+')
gbox(-12.0, 0.12, PY0, PY1, 0.0, F0 - 0.02)
gwedge(-12.0, 0.12, PY0 - 0.6, PY0, 0.03, F0 - 0.02, '+y', walkOnly=True)
gbox(-12.0, 0.3, PY0 - 0.25, PY1, 2.92, 3.04)
for px in (-11.9, -6.0, 0.1): gbox(px - 0.06, px + 0.06, PY0 + 0.05, PY0 + 0.17, 0, 2.92)
# the lintel over the roller door, and a threshold strip
ext.box(-26.2, -26.12, 7.3, 12.7, 2.7, 3.0, 'frame', 'x+')

# ---------------------------------------------------------------------------------- fitted things (built here, lit by the lightmap)
def cupboard(room, x0, x1, y0, y1, z0, z1, front, mat='cabinet', top=None, doors=0, solid=True):
    """A run of cabinets: a box with door seams and handles on its `front` ('x-', 'x+', 'y-', 'y+')."""
    m = ROOMS[room].shell
    m.box(x0, x1, y0, y1, z0, z1, mat, 'z-', top=top)
    if doors:
        along_x = front[0] == 'y'
        a0, a1 = (x0, x1) if along_x else (y0, y1)
        f = {'x-': x0, 'x+': x1, 'y-': y0, 'y+': y1}[front]
        s = -1 if front[1] == '-' else 1
        for i in range(doors):
            c = a0 + (a1 - a0) * (i + 0.5) / doors + (a1 - a0) / doors * 0.32 * (1 if i % 2 == 0 else -1)
            zc = z0 + (z1 - z0) * (0.82 if z0 < 0.6 else 0.15)
            if along_x: m.box(c - 0.008, c + 0.008, min(f, f + s * 0.03), max(f, f + s * 0.03), zc - 0.07, zc + 0.07, 'steel')
            else: m.box(min(f, f + s * 0.03), max(f, f + s * 0.03), c - 0.008, c + 0.008, zc - 0.07, zc + 0.07, 'steel')
            if i:
                e = a0 + (a1 - a0) * i / doors
                if along_x: m.box(e - 0.004, e + 0.004, min(f, f + s * 0.004), max(f, f + s * 0.004), z0 + 0.02, z1 - 0.02, 'black')
                else: m.box(min(f, f + s * 0.004), max(f, f + s * 0.004), e - 0.004, e + 0.004, z0 + 0.02, z1 - 0.02, 'black')
    if solid: gbox(x0, x1, y0, y1, z0, z1)


K = ROOMS['kitchen']
# kitchen: counters along the north and east walls, the fridge by the door, wall cupboards either side of the window
cupboard('kitchen', K.x0, K.x1, K.y1 - 0.62, K.y1, F0, F0 + 0.88, 'y-', doors=6)
K.shell.box(K.x0, K.x1, K.y1 - 0.64, K.y1, F0 + 0.88, F0 + 0.92, 'stone')
cupboard('kitchen', K.x1 - 0.62, K.x1, 9.5, 10.25, F0, F0 + 0.88, 'x-', doors=1)
cupboard('kitchen', K.x1 - 0.62, K.x1, 10.95, K.y1 - 0.62, F0, F0 + 0.88, 'x-', doors=2)
K.shell.box(K.x1 - 0.64, K.x1, 9.5, 10.25, F0 + 0.88, F0 + 0.92, 'stone'); K.shell.box(K.x1 - 0.64, K.x1, 10.95, K.y1 - 0.64, F0 + 0.88, F0 + 0.92, 'stone')
cupboard('kitchen', K.x0, -3.05, K.y1 - 0.36, K.y1, F0 + 1.5, F0 + 2.25, 'y-', doors=2, solid=False)
cupboard('kitchen', -1.35, K.x1, K.y1 - 0.36, K.y1, F0 + 1.5, F0 + 2.25, 'y-', doors=2, solid=False)
K.shell.box(K.x1 - 0.5, K.x1, 10.28, 10.92, F0 + 1.65, F0 + 1.8, 'steel')                      # the hood over the stove
K.shell.box(K.x1 - 0.32, K.x1, 10.42, 10.78, F0 + 1.8, K.zc, 'steel', 'z+')
K.shell.box(-2.55, -1.85, K.y1 - 0.52, K.y1 - 0.12, F0 + 0.9, F0 + 0.925, 'steel')              # the sink, and its tap
K.shell.box(-2.22, -2.18, K.y1 - 0.1, K.y1 - 0.06, F0 + 0.92, F0 + 1.2, 'steel'); K.shell.box(-2.22, -2.18, K.y1 - 0.26, K.y1 - 0.06, F0 + 1.18, F0 + 1.21, 'steel')
# the fridge: a steel box, the freezer drawer below with its handle; the fridge above is open at the front (2026-12-02,
# 「冰箱打不开」): its door, lining, shelves and what is in it are the game's (src/home/Fridge.ts), so the door can swing open
FX0, FX1, FY0, FY1 = K.x0, K.x0 + 0.72, 9.05, 9.77
K.shell.box(FX0, FX1, FY0, FY1, F0, F0 + 0.72, 'steel', 'z-x-')
K.shell.box(FX0, FX1, FY0, FY1, F0 + 0.72, F0 + 1.86, 'steel', 'z-x-x+')
K.shell.box(FX1, FX1 + 0.004, FY0 + 0.01, FY1 - 0.01, F0 + 0.72, F0 + 0.728, 'black')
K.shell.box(FX1, FX1 + 0.035, FY0 + 0.06, FY0 + 0.085, F0 + 0.45 - 0.16, F0 + 0.45 + 0.16, 'black')
gbox(FX0, FX1, FY0, FY1, F0, F0 + 1.86)
spot('fridge', FX1 + 0.55, (FY0 + FY1) / 2, F0)

B = ROOMS['bath']
# bathroom: basin unit and mirror on the west wall, the toilet opposite, a washing machine by the door, the shower at the north end
cupboard('bath', B.x0, B.x0 + 0.48, 9.75, 10.65, F0 + 0.3, F0 + 0.82, 'x+', mat='oak', doors=2)
B.shell.box(B.x0, B.x0 + 0.015, 9.8, 10.6, F0 + 1.1, F0 + 1.95, 'mirror', 'x-')
gbox(B.x1 - 0.68, B.x1, 10.45, 10.85, F0, F0 + 0.8)
B.shell.box(B.x1 - 0.6, B.x1, B.y0 + 0.02, B.y0 + 0.62, F0, F0 + 0.85, 'white', 'z-x+y-')   # the washing machine
B.shell.box(B.x1 - 0.605, B.x1 - 0.6, B.y0 + 0.14, B.y0 + 0.5, F0 + 0.25, F0 + 0.61, 'black')
gbox(B.x1 - 0.6, B.x1, B.y0, B.y0 + 0.62, F0, F0 + 0.85)
glass.quad((B.x0 + 0.75, 11.75, F0), (B.x1, 11.75, F0), (B.x1, 11.75, F0 + 2.0), (B.x0 + 0.75, 11.75, F0 + 2.0), 'glass')   # the shower screen
B.shell.box(B.x0 + 0.72, B.x0 + 0.76, 11.73, 11.77, F0, F0 + 2.0, 'steel'); gbox(B.x0 + 0.75, B.x1, 11.73, 11.77, F0, F0 + 2.0)
spot('shower', (B.x0 + B.x1) / 2, 11.4, F0)

S = ROOMS['study']
# study: the board of the case on the west wall, a safe in the corner
S.shell.box(S.x0, S.x0 + 0.03, 10.1, 11.9, F0 + 1.0, F0 + 2.1, 'cork', 'x-'); S.shell.box(S.x0, S.x0 + 0.04, 10.06, 11.94, F0 + 0.96, F0 + 1.0, 'oak'); S.shell.box(S.x0, S.x0 + 0.04, 10.06, 11.94, F0 + 2.1, F0 + 2.14, 'oak')
for i, (py, pz, w, hgt) in enumerate(((10.3, 1.75, 0.22, 0.16), (10.7, 1.6, 0.16, 0.22), (11.15, 1.8, 0.24, 0.17), (11.55, 1.45, 0.2, 0.26), (10.45, 1.25, 0.2, 0.14), (11.0, 1.2, 0.3, 0.2), (11.6, 1.85, 0.15, 0.2))):
    S.shell.box(S.x0 + 0.03, S.x0 + 0.034, py, py + w, F0 + pz, F0 + pz + hgt, 'paper', 'x-')
S.shell.box(S.x1 - 0.55, S.x1, S.y0 + 0.02, S.y0 + 0.57, F0, F0 + 0.75, 'safe', 'z-x+y-'); S.shell.box(S.x1 - 0.56, S.x1 - 0.55, S.y0 + 0.26, S.y0 + 0.33, F0 + 0.32, F0 + 0.43, 'steel')
gbox(S.x1 - 0.55, S.x1, S.y0, S.y0 + 0.57, F0, F0 + 0.75)
spot('safe', S.x1 - 0.95, S.y0 + 0.3, F0)

L = ROOMS['living']
# living room: the rug, the television on the north wall, curtains at the glass doors
L.shell.quad((-8.0, 4.85, F0 + 0.012), (-5.2, 4.85, F0 + 0.012), (-5.2, 7.2, F0 + 0.012), (-8.0, 7.2, F0 + 0.012), 'rug')
TVX = -6.85
L.shell.box(TVX - 0.65, TVX + 0.65, L.y1 - 0.045, L.y1 - 0.005, F0 + 0.98, F0 + 1.72, 'tv', 'y+')
L.shell.box(-8.85, -4.85, L.y0 + 0.09, L.y0 + 0.115, F0 + 2.42, F0 + 2.445, 'frame')


def curtain(mesh, x0, x1, y, z0, z1, n=14):
    for i in range(n):
        xa, xb = x0 + (x1 - x0) * i / n, x0 + (x1 - x0) * (i + 1) / n
        ya, yb = y + 0.035 * math.sin(i * 2.4), y + 0.035 * math.sin((i + 1) * 2.4)
        mesh.quad((xb, yb, z0), (xa, ya, z0), (xa, ya, z1), (xb, yb, z1), 'curtain')


curtain(L.shell, -8.85, -8.2, L.y0 + 0.1, F0 + 0.03, F0 + 2.43); curtain(L.shell, -5.2, -4.85, L.y0 + 0.1, F0 + 0.03, F0 + 2.43, 8)
spot('sofa', -6.6, 7.38, F0)

G = ROOMS['garage']
# garage: a bench along the north wall, a pegboard over it, the bay's lines on the floor
G.shell.box(-21.5, -14.0, G.y1 - 0.7, G.y1, G0 + 0.84, G0 + 0.9, 'oak'); G.shell.box(-21.5, -14.0, G.y1 - 0.66, G.y1, G0, G0 + 0.84, 'cabinet', 'z-z+y+')
gbox(-21.5, -14.0, G.y1 - 0.7, G.y1, G0, G0 + 0.9)
G.shell.box(-20.5, -15.0, G.y1 - 0.02, G.y1, G0 + 1.15, G0 + 2.05, 'cork', 'y+')
for lx in (-21.6, -16.4): G.shell.quad((lx, 7.6, G0 + 0.004), (lx + 0.1, 7.6, G0 + 0.004), (lx + 0.1, 12.4, G0 + 0.004), (lx, 12.4, G0 + 0.004), 'white')

# ---------------------------------------------------------------------------------- furniture: Poly Haven's models
FACE = {'S': 0, 'E': 90, 'N': 180, 'W': -90}
count = 0


def place(room, id, x, y, z=None, face='S', rz=None, budget=1500, scale=1.0, tilt=None, solid=False, extra=None):
    """`face`: which way its front looks (or `rz` degrees, anticlockwise from south). z: above the room's floor by default 0."""
    global count
    r = ROOMS[room]
    ob = kit.load(id, int(budget * 0.72), scale)
    count += 1
    ob.name = f'{count:03d}_{id}'
    yaw = math.radians(FACE[face] if rz is None else rz)
    zz = r.zf + (z or 0.0)
    ob.location = (x, y, zz); ob.rotation_euler = (tilt[0] if tilt else 0, tilt[1] if tilt else 0, yaw)
    r.furn.append(ob)
    if extra: ob['extra'] = extra   # kept as its own object `<room>__<extra>`: the game shows it when it is earned
    if solid:
        d = ob['dims']
        gbox(x - d[0] / 2, x + d[0] / 2, y - d[1] / 2, y + d[1] / 2, zz, zz + d[2], yaw)
    return ob


# ---------------------------------------------------------------------------------- bathroom fixtures
# 洁具（2026-12-02，「把家里剩下的做完」：原来是墙地网格里的方块）：白瓷和镀铬，用 Blender 的基本体加倒角、细分拼出来，
# 当家具走（家具的光照图、`ceramic` / `chrome` 两个材质不进颜色图集，游戏里给它们自己的反光）。每件在本地坐标里建，
# 背靠 +Y、正面朝 -Y（和 Poly Haven 的模型一个朝向），再按 `face` 转过去放好。
def _mat(name, color, rough, metal=0.0):
    if name in bpy.data.materials: return bpy.data.materials[name]
    m = bpy.data.materials.new(name); m.use_nodes = True
    p = m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = (*color, 1); p.inputs['Roughness'].default_value = rough; p.inputs['Metallic'].default_value = metal
    return m


CERAMIC = lambda: _mat('ceramic', (0.86, 0.86, 0.84), 0.12)
CHROME = lambda: _mat('chrome', (0.62, 0.63, 0.65), 0.2)


def _done(ob, mat, bevel=0.0, seg=3, sub=0):
    """Modifiers applied, one material, smooth shading."""
    bpy.context.view_layer.objects.active = ob
    if bevel:
        b = ob.modifiers.new('bev', 'BEVEL'); b.width = bevel; b.segments = seg; b.limit_method = 'ANGLE'
    if sub:
        d = ob.modifiers.new('sub', 'SUBSURF'); d.levels = sub; d.render_levels = sub
    for mod in list(ob.modifiers): bpy.ops.object.modifier_apply(modifier=mod.name)
    ob.data.materials.clear(); ob.data.materials.append(mat)
    for poly in ob.data.polygons: poly.use_smooth = True
    return ob


def _cube(sx, sy, sz, x, y, z, mat, bevel=0.0, seg=3, sub=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, z))
    ob = bpy.context.object; ob.scale = (sx, sy, sz)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return _done(ob, mat, bevel, seg, sub)


def _cyl(r, h, x, y, z, mat, sy=1.0, bevel=0.0, seg=3, sub=0, verts=40, rot=None):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=h, location=(x, y, z), rotation=rot or (0, 0, 0))
    ob = bpy.context.object; ob.scale = (1, sy, 1)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    return _done(ob, mat, bevel, seg, sub)


def _bowl(rx, ry, rz, x, y, z, mat, wall=0.012):
    """The lower half of an ellipsoid, hollow: a basin on a counter, its rim at z + rz."""
    bpy.ops.mesh.primitive_uv_sphere_add(segments=40, ring_count=20, radius=1, location=(0, 0, 0))
    ob = bpy.context.object
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.bisect(plane_co=(0, 0, 0), plane_no=(0, 0, 1), clear_outer=True)
    bpy.ops.object.mode_set(mode='OBJECT')
    ob.scale = (rx, ry, rz); ob.location = (x, y, z + rz)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    s = ob.modifiers.new('sol', 'SOLIDIFY'); s.thickness = wall; s.offset = 1
    return _done(ob, mat)


def fixture(room, parts, x, y, face, name):
    """The parts as one object, unwrapped on its own (its lightmap cells must not overlap), put in the room's furniture."""
    global count
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts: o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1: bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    # (the join keeps the first part's origin: back to the fixture's own, the base of its back at the wall)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.02)
    bpy.ops.object.mode_set(mode='OBJECT')
    count += 1
    ob.name = f'{count:03d}_{name}'
    ob.rotation_mode = 'XYZ'
    ob.location = (x, y, ROOMS[room].zf); ob.rotation_euler = (0, 0, math.radians(FACE[face]))
    ROOMS[room].furn.append(ob)
    return ob


def toilet(room, x, y, face):
    """A close-coupled toilet: the cistern against the wall, the pan, the seat and the lid down."""
    c, k = CERAMIC(), CHROME()
    parts = [
        _cube(0.40, 0.17, 0.36, 0, 0.255, 0.62, c, bevel=0.03, seg=4),               # the cistern
        _cube(0.42, 0.20, 0.035, 0, 0.25, 0.815, c, bevel=0.012),                     # its lid
        _cyl(0.11, 0.30, 0, 0.06, 0.15, c, sy=1.3, bevel=0.03),                       # the foot
        _cyl(0.185, 0.14, 0, -0.03, 0.33, c, sy=1.32, bevel=0.05, seg=5),             # the bowl
        _cyl(0.19, 0.025, 0, -0.035, 0.413, c, sy=1.33, bevel=0.01),                  # the seat
        _cyl(0.178, 0.02, 0, -0.03, 0.437, c, sy=1.31, bevel=0.009),                  # the lid
        _cyl(0.022, 0.012, 0.08, 0.25, 0.838, k, verts=20),                           # the flush button
    ]
    return fixture(room, parts, x, y, face, 'toilet')


def basin(room, x, y, face, w):
    """A china counter on its cupboard, a bowl standing on it and a tap behind the bowl. The counter's top at 0.86."""
    c, k = CERAMIC(), CHROME()
    parts = [
        _cube(w, 0.5, 0.04, 0, 0, 0.84, c, bevel=0.012),                              # the counter
        _bowl(0.17, 0.22, 0.13, 0, -0.03, 0.86, c),                                   # the bowl
        _cyl(0.016, 0.22, 0, 0.21, 0.97, k, verts=20),                                # the tap's column
        _cyl(0.012, 0.13, 0, 0.15, 1.07, k, verts=16, rot=(math.radians(90), 0, 0)),  # its spout, over the bowl
        _cyl(0.02, 0.05, 0.05, 0.2, 1.06, k, verts=16, rot=(0, math.radians(90), 0)), # its lever
    ]
    return fixture(room, parts, x, y, face, 'basin')


def bathtub(room, x, y, face, w, l, h):
    """A built-in tub: the china box, its inside hollowed out with rounded corners, the tap at the foot."""
    c, k = CERAMIC(), CHROME()
    outer = _cube(w, l, h, 0, 0, h / 2, c, bevel=0.025)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, h / 2 + 0.11))
    cut = bpy.context.object; cut.scale = (w - 0.16, l - 0.16, h)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    b = cut.modifiers.new('bev', 'BEVEL'); b.width = 0.12; b.segments = 6
    bpy.context.view_layer.objects.active = cut; bpy.ops.object.modifier_apply(modifier='bev')
    bo = outer.modifiers.new('cut', 'BOOLEAN'); bo.operation = 'DIFFERENCE'; bo.object = cut; bo.solver = 'EXACT'
    bpy.context.view_layer.objects.active = outer; bpy.ops.object.modifier_apply(modifier='cut')
    bpy.data.objects.remove(cut)
    for poly in outer.data.polygons: poly.use_smooth = True
    parts = [
        outer,
        _cyl(0.018, 0.2, 0, -l / 2 + 0.035, h + 0.1, k, verts=20),                                  # the tap's column
        _cyl(0.014, 0.14, 0, -l / 2 + 0.1, h + 0.19, k, verts=16, rot=(math.radians(90), 0, 0)),     # its spout
    ]
    return fixture(room, parts, x, y, face, 'bathtub')


def shower_head(room, x, y, z, face):
    """A riser on the wall and a round head on an arm, the head at z over the floor."""
    k = CHROME()
    parts = [
        _cyl(0.012, 1.1, 0, 0.03, z - 0.55, k, verts=16),                                           # the riser
        _cyl(0.01, 0.24, 0, -0.09, z + 0.02, k, verts=16, rot=(math.radians(90), 0, 0)),             # the arm
        _cyl(0.1, 0.015, 0, -0.2, z, k, verts=40, bevel=0.004),                                      # the head
        _cyl(0.035, 0.09, 0.07, 0.03, z - 0.95, k, verts=20, rot=(0, math.radians(90), 0)),          # the mixer
    ]
    return fixture(room, parts, x, y, face, 'shower')


_B, _MB = ROOMS['bath'], ROOMS['mbath']
# downstairs: the basin on the cupboard by the west wall, the toilet opposite, the shower's head on the east wall at the north end
basin('bath', _B.x0 + 0.25, 10.2, 'E', 0.94)
toilet('bath', _B.x1 - 0.34, 10.65, 'W')
shower_head('bath', _B.x1, 12.27, 2.1, 'W')
# upstairs: the tub under the east window, the basin on the north wall, the toilet on the west wall, the shower in the corner
bathtub('mbath', _MB.x1 - 0.41, 6.875, 'S', 0.82, 1.75, 0.56)
basin('mbath', -2.3, _MB.y1 - 0.25, 'S', 1.44)
toilet('mbath', _MB.x0 + 0.34, 7.4, 'E')
shower_head('mbath', _MB.x1, 4.625, 2.1, 'W')


# living room (the west of the long room): the sofa faces the television on the north wall
place('living', 'modern_wooden_cabinet', TVX, L.y1 - 0.3, face='S', budget=6000, solid=True)
CAB = 0.68
place('living', 'gaming_console', TVX - 0.75, L.y1 - 0.32, CAB, budget=1500)
place('living', 'boombox', TVX + 0.78, L.y1 - 0.3, CAB, rz=-10, budget=2500)
place('living', 'standing_picture_frame_01', TVX + 0.2, L.y1 - 0.26, CAB, rz=15)
place('living', 'plastic_thermos', TVX - 0.2, L.y1 - 0.3, CAB, rz=30, budget=700)
place('living', 'lubricant_spray', TVX - 0.42, L.y1 - 0.34, CAB, budget=500)
place('living', 'potted_plant_04', TVX - 1.08, L.y1 - 0.3, CAB, rz=20, budget=2500)
place('living', 'alarm_clock_01', TVX + 0.42, L.y1 - 0.24, CAB, rz=10, budget=900)
# lanes a person walks through without thinking (the capsule is 0.56 m wide): a metre between the cabinet and the table,
# a metre behind the sofa, 0.9 m between the shelves and the side table. At 0.8 m the walk snagged on the corners.
place('living', 'modern_coffee_table_01', -6.6, 6.58, 0.012, face='S', budget=3000, solid=True)
TBL = 0.012 + 0.39
place('living', 'tea_set_01', -6.3, 6.58, TBL, rz=6, budget=3500, scale=0.6)
place('living', 'food_apple_01', -6.9, 6.65, TBL, budget=500); place('living', 'food_apple_01', -6.97, 6.51, TBL, rz=140, budget=500)
place('living', 'gamepad', -6.63, 6.45, TBL, rz=115, budget=1200, scale=0.4)
place('living', 'cigarette_pack', -6.71, 6.73, TBL, rz=290, budget=400)
place('living', 'vintage_lighter', -6.83, 6.75, TBL + 0.008, rz=160, budget=500, tilt=(math.radians(90), 0))
place('living', 'croissant', -6.75, 6.58, TBL, rz=130, budget=600)
sofa = place('living', 'sofa_02', -6.6, 5.57, face='N', budget=3000, solid=True)
place('living', 'throw_pillows_01', -6.95, 5.54, 0.47, rz=170, budget=2500, scale=0.6)
place('living', 'mid_century_lounge_chair', -4.6, 6.6, rz=-105, budget=5000, solid=True)
place('living', 'side_table_01', -7.9, 5.57, face='S', budget=1500, solid=True)
place('living', 'industrial_pipe_lamp', -7.9, 5.57, 0.551, rz=150, budget=2000)
place('living', 'wooden_display_shelves_01', L.x0 + 0.2, 4.72, face='E', budget=3200, solid=True)
SH = 1.556
place('living', 'book_encyclopedia_set_01', L.x0 + 0.2, 4.5, SH, face='E', budget=3000)
place('living', 'wine_bottles_01', L.x0 + 0.2, 4.98, SH, rz=100, budget=3000, scale=0.9)
place('living', 'Ukulele_01', L.x0 + 0.1, 5.33, face='E', budget=2500, tilt=(0, math.radians(-9)))
place('living', 'football', -8.8, 4.5, rz=65, budget=1500)
place('living', 'potted_plant_02', -4.75, 4.55, rz=40, budget=9000)
place('living', 'modern_ceiling_lamp_01', -6.6, 6.5, C0 - F0 - 0.952, budget=3000)
L.lights.append((-6.6, 6.5, C0 - 1.02, 150, 0.1)); L.lights.append((-7.9, 5.57, F0 + 0.85, 40, 0.06))
# dining (the east of it): the table lengthways, four chairs, the dartboard, a lamp over the table
place('living', 'dining_table', -1.55, 6.1, face='E', budget=1200, solid=True)
for cy in (5.55, 6.65):
    place('living', 'dining_chair_02', -2.38, cy, face='E', budget=900); place('living', 'dining_chair_02', -0.72, cy, face='W', budget=900)
place('living', 'ceramic_vase_01', -1.55, 6.1, 0.875, budget=800)
place('living', 'bananas', -1.5, 5.6, 0.875, rz=40, budget=900)
place('living', 'modern_ceiling_lamp_01', -1.55, 6.1, C0 - F0 - 0.952, budget=3000)
place('living', 'dartboard', -3.92, L.y1 - 0.022, 1.38, face='S', budget=2500)
place('living', 'hanging_picture_frame_02', -0.2 + 0.06, 8.0, 1.25, face='W', budget=1200)
L.lights.append((-1.55, 6.1, C0 - 1.02, 110, 0.1))

# kitchen
place('kitchen', 'electric_stove', K.x1 - 0.31, 10.6, face='W', budget=5000, solid=True)
place('kitchen', 'pot_enamel_01', K.x1 - 0.3, 10.45, 0.86, budget=1200)
place('kitchen', 'brass_pan_01', K.x1 - 0.34, 10.78, 0.86, rz=60, budget=1000)
place('kitchen', 'vintage_microwave', -0.75, K.y1 - 0.32, 0.92, face='S', budget=3000, scale=0.55)
place('kitchen', 'vintage_electric_kettle', -1.15, K.y1 - 0.3, 0.92, rz=30, budget=1800)
place('kitchen', 'wooden_cutting_board', -3.3, K.y1 - 0.3, 0.92, rz=80, budget=600)
place('kitchen', 'bananas', -3.3, K.y1 - 0.3, 0.94, rz=20, budget=900)
place('kitchen', 'food_apple_01', -3.55, K.y1 - 0.36, 0.92, budget=400)
place('kitchen', 'wall_clock', K.x0 + 0.025, 11.2, 1.9, face='E', budget=1500)
place('kitchen', 'trashbag', K.x0 + 0.3, 11.9, rz=20, budget=1200)
K.lights.append((-2.0, 10.6, C0 - 0.12, 150, 0.15))

# study: the desk under the window, shelves on the east wall
place('study', 'metal_office_desk', -7.75, S.y1 - 0.5, face='S', budget=4000, solid=True)
place('study', 'classic_laptop', -7.85, S.y1 - 0.5, 0.788, face='S', budget=3000, scale=0.6)
place('study', 'desk_lamp_arm_01', -8.5, S.y1 - 0.35, 0.788, rz=-30, budget=3000)
place('study', 'office_notepads', -7.2, S.y1 - 0.55, 0.788, rz=15, budget=300)
place('study', 'binder_notebook', -7.1, S.y1 - 0.3, 0.788, rz=-70, budget=1500, scale=0.7)
place('study', 'modern_arm_chair_01', -7.75, S.y1 - 1.45, face='N', budget=4000, solid=True)
place('study', 'wooden_bookshelf_worn', S.x1 - 0.31, 10.9, face='W', budget=5000, solid=True)
place('study', 'book_encyclopedia_set_01', S.x1 - 0.31, 10.75, 1.02, face='W', budget=3000)
place('study', 'cardboard_box_01', S.x1 - 0.4, 12.3, rz=12, budget=1500, solid=True)
place('study', 'hanging_picture_frame_01', -6.3, S.y0 + 0.012, 1.15, face='N', budget=1200)
S.lights.append((-7.7, 10.7, C0 - 0.12, 110, 0.15)); S.lights.append((-8.4, S.y1 - 0.4, F0 + 1.25, 25, 0.05))
spot('desk', -8.8, S.y1 - 1.5, F0)

# hall: a bench and boots by the front door, a tall chest, the suitcases he came back with
H = ROOMS['hall']
place('hall', 'painted_wooden_bench', H.x0 + 0.27, 5.05, face='E', budget=2500, solid=True)
place('hall', 'rubber_boots', H.x0 + 0.3, 4.45, face='E', budget=2500, scale=0.75)
place('hall', 'drawer_cabinet', H.x0 + 0.26, 7.95, face='E', budget=4000, solid=True)
place('hall', 'ornate_mirror_01', H.x1 - 0.014, 4.75, 1.35, face='W', budget=2000)
place('hall', 'vintage_suitcase', H.x1 - 0.14, 8.55, face='W', budget=4000, solid=True)
place('hall', 'wall_clock', H.x0 + 0.025, 5.05, 1.9, face='E', budget=1500)
place('hall', 'baseball_bat', H.x0 + 0.08, 8.75, face='E', budget=900, tilt=(0, math.radians(-8)))
H.lights.append((-10.7, 6.3, C0 - 0.12, 110, 0.15)); H.lights.append((-10.72, 11.0, F1 + 2.4, 110, 0.15))

# garage: the car under its cover in the south bay, shelves on the east wall, the bench's tools, tyres in the corner
place('garage', 'covered_car', -19.5, 5.55, face='E', budget=6000, solid=True)
for i, sy in enumerate((13.6, 14.75)):
    place('garage', 'steel_frame_shelves_01', G.x1 - 0.3, sy, face='W', budget=2500, scale=0.1, solid=True)
place('garage', 'metal_jerrycan', G.x1 - 0.3, 13.6, 0.42, face='W', budget=2500); place('garage', 'plastic_crate_02', G.x1 - 0.3, 14.75, 0.42, face='W', budget=1500)
place('garage', 'metal_jerrycan_green', G.x1 - 0.3, 13.2, face='W', budget=2500)
place('garage', 'metal_tool_chest', -20.6, G.y1 - 0.35, 0.9, face='S', budget=4000)
place('garage', 'bench_vice_01', -15.0, G.y1 - 0.4, 0.9, face='S', budget=1800, scale=0.1)
place('garage', 'metal_toolbox', -18.2, G.y1 - 0.35, 0.9, rz=-12, budget=2500)
place('garage', 'ratchet_wrench', -17.2, G.y1 - 0.4, 0.92, rz=40, budget=900, tilt=(math.radians(90), 0))
place('garage', 'combination_wrench', -16.6, G.y1 - 0.02, 1.5, face='S', budget=500)
place('garage', 'tool_cart', -22.8, 14.6, rz=20, budget=3500, solid=True)
for i in range(3): place('garage', 'old_tyre', -13.0 + 0.03 * i, 12.4 + 0.3, 0.083 + 0.166 * i, rz=25 * i, budget=1200, tilt=(math.radians(90), 0))
for i in range(2): place('garage', 'old_tyre', -13.75, 12.3 + 0.3, 0.083 + 0.166 * i, rz=40 * i, budget=1200, tilt=(math.radians(90), 0))
gbox(-14.1, -12.6, 12.25, 13.0, G0, G0 + 0.5)
place('garage', 'rusted_wheel_rim_01', -14.6, G.y1 - 0.08, 1.6, face='S', budget=3000)
place('garage', 'wooden_ladder', G.x0 + 0.3, 14.8, face='E', budget=2500, tilt=(0, math.radians(8)))
place('garage', 'wooden_stool_01', -19.0, 14.7, budget=2500)
place('garage', 'cardboard_box_01', -24.9, 5.0, rz=20, budget=1500, solid=True); place('garage', 'cardboard_box_01', -24.85, 5.0, 0.342, rz=-10, budget=1500, scale=0.85)
place('garage', 'trashbag', -25.2, 6.0, rz=70, budget=1200)
for lx in (-22.5, -15.5):
    for ly in (7.5, 12.5): place('garage', 'mounted_fluorescent_lights', lx, ly, GAR_C - G0 - 0.0, budget=600, tilt=(math.radians(180), 0))
for lx in (-22.5, -15.5):
    for ly in (7.5, 12.5): G.lights.append((lx, ly, GAR_C - 0.15, 160, 0.3))
spot('bench', -17.5, G.y1 - 1.3, G0)
ROOMS['bath'].lights.append((-5.0, 10.6, C0 - 0.12, 90, 0.12))
ROOMS['uhall'].lights.append((-10.7, 9.0, C1 - 0.12, 60, 0.12))


# ---------------------------------------------------------------------------------- upstairs
def bed(room, x0, x1, y0, y1, blanket=True):
    """A bed with its head on the wall at y1: base, mattress, duvet, pillows, headboard."""
    r = ROOMS[room]; m = r.shell; z = r.zf
    m.box(x0, x1, y0, y1 - 0.06, z, z + 0.3, 'cabinet', 'z-')
    m.box(x0 + 0.03, x1 - 0.03, y0 + 0.03, y1 - 0.08, z + 0.3, z + 0.52, 'sheet', 'z-')
    m.box(x0 - 0.02, x1 + 0.02, y0 - 0.02, y1 - 0.75, z + 0.3, z + 0.58, 'duvet', 'z-y+', top='duvet')
    if blanket: m.box(x0 - 0.03, x1 + 0.03, y0 + 0.25, y0 + 0.8, z + 0.3, z + 0.6, 'blanket', 'z-')
    n = 2 if x1 - x0 > 1.5 else 1
    for i in range(n):
        cx = x0 + (x1 - x0) * (i + 0.5) / n
        m.box(cx - 0.33, cx + 0.33, y1 - 0.62, y1 - 0.14, z + 0.52, z + 0.67, 'sheet', 'z-')
    m.box(x0 - 0.04, x1 + 0.04, y1 - 0.07, y1, z, z + 1.12, 'cabinet', 'z-y+')
    gbox(x0, x1, y0, y1, z, z + 0.6)


MA, CL, MB, CO, GA, GU, UH = (ROOMS[k] for k in ('master', 'closet', 'mbath', 'corridor', 'game', 'guest', 'uhall'))
# master bedroom: the bed's head on the north wall, a commode by the dressing room's door, a chair in the window
bed('master', -5.9, -4.1, 6.34, MA.y1)
spot('bed', -5.0, 5.75, F1)
place('master', 'painted_wooden_nightstand', -6.2, MA.y1 - 0.27, face='S', budget=1500, solid=True)
place('master', 'painted_wooden_nightstand', -3.83, MA.y1 - 0.27, face='S', budget=1500, solid=True)
place('master', 'alarm_clock_01', -6.2, MA.y1 - 0.25, 0.616, rz=15, budget=900)
place('master', 'industrial_pipe_lamp', -3.83, MA.y1 - 0.25, 0.616, rz=-20, budget=2000)
place('master', 'cassette_player', -6.25, MA.y1 - 0.4, 0.62, rz=30, budget=900, tilt=(math.radians(90), 0))
place('master', 'GothicCommode_01', MA.x0 + 0.3, 7.5, face='E', budget=4000, solid=True)
place('master', 'standing_picture_frame_01', MA.x0 + 0.3, 7.2, 1.212, face='E', budget=1200)
place('master', 'potted_plant_04', MA.x0 + 0.3, 7.85, 1.212, rz=60, budget=2500)
place('master', 'modern_arm_chair_01', -8.7, 5.0, rz=140, budget=4000, solid=True)
place('master', 'hanging_picture_frame_03', -5.0, MA.y1 - 0.02, 1.45, face='S', budget=1200)
place('master', 'ceiling_fan', -6.4, 6.0, C1 - F1 - 0.516, budget=4000)
MA.shell.quad((-6.7, 5.1, F1 + 0.012), (-3.7, 5.1, F1 + 0.012), (-3.7, 7.5, F1 + 0.012), (-6.7, 7.5, F1 + 0.012), 'rug')
MA.shell.box(-9.2, -4.85, MA.y0 + 0.09, MA.y0 + 0.115, F1 + 2.42, F1 + 2.445, 'frame')
curtain(MA.shell, -9.2, -8.5, MA.y0 + 0.1, F1 + 0.03, F1 + 2.43); curtain(MA.shell, -5.5, -4.85, MA.y0 + 0.1, F1 + 0.03, F1 + 2.43, 10)
MA.lights.append((-6.4, 6.0, C1 - 0.6, 130, 0.12)); MA.lights.append((-3.83, MA.y1 - 0.25, F1 + 0.95, 30, 0.05))

# dressing room: wardrobes on the west wall, half of them open with the clothes on a rail, a long mirror, a bench
cupboard('closet', CL.x0, CL.x0 + 0.6, 4.3, 6.3, F1, F1 + 2.3, 'x+', mat='oak', doors=4)
CL.shell.box(CL.x0, CL.x0 + 0.6, 6.4, 8.3, F1 + 1.95, F1 + 2.0, 'oak'); CL.shell.box(CL.x0, CL.x0 + 0.6, 6.4, 8.3, F1 + 0.22, F1 + 0.26, 'oak')
CL.shell.box(CL.x0, CL.x0 + 0.6, 6.36, 6.4, F1, F1 + 2.3, 'oak', 'z-'); CL.shell.box(CL.x0, CL.x0 + 0.6, 8.3, 8.34, F1, F1 + 2.3, 'oak', 'z-')
CL.shell.box(CL.x0 + 0.28, CL.x0 + 0.31, 6.4, 8.3, F1 + 1.8, F1 + 1.83, 'steel')
for i in range(11):
    hy = 6.52 + i * 0.165
    CL.shell.box(CL.x0 + 0.06, CL.x0 + 0.54, hy, hy + 0.045, F1 + (0.75 if i % 3 else 0.55), F1 + 1.78, f'cl{(i * 3) % 8}', 'z-')
gbox(CL.x0, CL.x0 + 0.6, 6.36, 8.34, F1, F1 + 2.3)
CL.shell.box(CL.x1 - 0.02, CL.x1, 7.0, 7.55, F1 + 0.25, F1 + 1.95, 'mirror', 'x+'); CL.shell.box(CL.x1 - 0.03, CL.x1, 6.97, 7.58, F1 + 0.22, F1 + 1.98, 'frame', 'x+x-')
place('closet', 'rubber_boots', CL.x0 + 0.3, 7.0, 0.26, face='E', budget=2500, scale=0.7)
place('closet', 'painted_wooden_bench', -10.8, CL.y0 + 0.27, face='N', budget=2500, solid=True)
place('closet', 'wicker_basket_02', CL.x1 - 0.3, 4.5, rz=20, budget=2500)
place('closet', 'vintage_suitcase', CL.x0 + 0.3, 5.3, 2.3, face='E', budget=3000, scale=0.6)
CL.lights.append((-10.7, 6.3, C1 - 0.12, 90, 0.12))
spot('wardrobe', -10.75, 7.3, F1)

# bathroom: the bath under the east window, basin and mirror on the north wall, the shower in the corner
gbox(MB.x1 - 0.82, MB.x1, 6.0, 7.75, F1, F1 + 0.56)
cupboard('mbath', -3.0, -1.6, MB.y1 - 0.5, MB.y1, F1 + 0.3, F1 + 0.82, 'y-', mat='oak', doors=3)
MB.shell.box(-2.95, -1.65, MB.y1 - 0.015, MB.y1, F1 + 1.1, F1 + 1.95, 'mirror', 'y+')
gbox(MB.x0, MB.x0 + 0.68, 7.2, 7.6, F1, F1 + 0.8)
glass.quad((-1.15, MB.y0, F1), (-1.15, 5.25, F1), (-1.15, 5.25, F1 + 2.0), (-1.15, MB.y0, F1 + 2.0), 'glass'); gbox(-1.17, -1.13, MB.y0, 5.25, F1, F1 + 2.0)
MB.shell.box(MB.x0, MB.x0 + 0.03, 8.3, 9.1, F1 + 1.1, F1 + 1.13, 'steel'); MB.shell.box(MB.x0 + 0.01, MB.x0 + 0.05, 8.35, 8.7, F1 + 0.55, F1 + 1.12, 'cl3', 'z-'); MB.shell.box(MB.x0 + 0.01, MB.x0 + 0.05, 8.72, 9.05, F1 + 0.65, F1 + 1.12, 'cl4', 'z-')
place('mbath', 'potted_plant_04', -1.75, MB.y1 - 0.25, 0.86, rz=40, budget=2500)
MB.lights.append((-1.8, 6.8, C1 - 0.12, 110, 0.12))
spot('shower', -0.65, 5.55, F1)

# corridor: a runner, and the wall that fills with the places he has been
CO.shell.quad((-9.2, 8.85, F1 + 0.012), (-3.8, 8.85, F1 + 0.012), (-3.8, 9.4, F1 + 0.012), (-9.2, 9.4, F1 + 0.012), 'rug')
picture_wall('photos', -7.75, CO.y0, -9.3, CO.y0, F1 + 0.78, F1 + 2.08); picture_wall('photos', -3.75, CO.y0, -6.55, CO.y0, F1 + 0.78, F1 + 2.08)
CO.lights.append((-8.0, 9.1, C1 - 0.12, 60, 0.1)); CO.lights.append((-5.0, 9.1, C1 - 0.12, 60, 0.1))

# games room: three boards for the 兔儿爷, an old television and the console, a couch, shelves of boxes
for bi, bz in enumerate((0.85, 1.3, 1.75)):
    GA.shell.box(GA.x0, GA.x0 + 0.2, 10.1, 12.6, F1 + bz, F1 + bz + 0.03, 'oak')
    for by in (10.3, 11.35, 12.4): GA.shell.box(GA.x0, GA.x0 + 0.16, by - 0.012, by + 0.012, F1 + bz - 0.14, F1 + bz, 'frame')
    for i in range(9): slot('rabbits', GA.x0 + 0.1, 10.27 + i * 0.27, F1 + bz + 0.03, math.pi / 2)
place('game', 'side_table_01', -5.5, GA.y1 - 0.4, rz=135, budget=1500, solid=True)
place('game', 'television_02', -5.5, GA.y1 - 0.4, 0.551, rz=-45, budget=2000)   # facing the couch (rz=135 had it look into the corner)
place('game', 'gaming_console', -5.5, GA.y1 - 0.38, 0.19, rz=-45, budget=1500, scale=0.9)
place('game', 'vintage_day_bed', -6.25, GA.y0 + 0.45, face='N', budget=2500, solid=True)
place('game', 'throw_pillows_01', -6.6, GA.y0 + 0.42, 0.42, rz=10, budget=2500, scale=0.55)
place('game', 'steel_frame_shelves_03', GA.x1 - 0.38, 11.5, face='W', budget=3500, solid=True)
place('game', 'cardboard_box_01', GA.x1 - 0.4, 11.0, 0.75, rz=95, budget=1500, scale=0.8); place('game', 'plastic_crate_02', GA.x1 - 0.4, 11.9, 0.75, rz=88, budget=1500)
place('game', 'american_football', -7.6, 11.0, rz=30, budget=1200)
place('game', 'hanging_picture_frame_01', -6.9, GA.y0 + 0.012, 1.25, face='N', budget=1200)
GA.shell.quad((-8.6, 10.2, F1 + 0.012), (-5.9, 10.2, F1 + 0.012), (-5.9, 12.3, F1 + 0.012), (-8.6, 12.3, F1 + 0.012), 'rug')
GA.lights.append((-7.2, 11.3, C1 - 0.12, 120, 0.12))

# guest room: a single bed, a painted cabinet, a tall plant
bed('guest', -1.45, -0.25, 10.78, GU.y1, blanket=False)
place('guest', 'painted_wooden_nightstand', -1.78, GU.y1 - 0.27, face='S', budget=1500, solid=True)
place('guest', 'desk_lamp_arm_01', -1.78, GU.y1 - 0.25, 0.616, rz=-140, budget=2500, scale=0.7)
place('guest', 'painted_wooden_cabinet', GU.x0 + 0.33, 11.5, face='E', budget=3500, solid=True)
place('guest', 'potted_plant_01', GU.x0 + 0.4, 10.2, rz=20, budget=5000)
place('guest', 'fancy_picture_frame_01', -3.0, GU.y0 + 0.02, 1.3, face='N', budget=2000)
GU.shell.quad((-3.4, 10.5, F1 + 0.012), (-1.6, 10.5, F1 + 0.012), (-1.6, 12.2, F1 + 0.012), (-3.4, 12.2, F1 + 0.012), 'rug')
GU.lights.append((-2.6, 11.3, C1 - 0.12, 100, 0.12))

# study: boards for the cups over the safe, a shelf under the case's board for what each chapter left, the cash on the safe
for bz in (1.3, 1.75):
    S.shell.box(-8.15, -6.2, S.y0, S.y0 + 0.16, F0 + bz, F0 + bz + 0.03, 'oak')
    for i in range(6): slot('trophies', -8.0 + i * 0.33, S.y0 + 0.08, F0 + bz + 0.03, 0)
S.shell.box(S.x0, S.x0 + 0.18, 10.1, 11.9, F0 + 0.8, F0 + 0.83, 'oak')
KEEPS = (('modified_thermos', 1.0, 1200), ('Camera_01', 1.0, 2500), ('binder_notebook', 0.55, 1500), ('vintage_binocular', 1.0, 2500), ('vintage_pocket_watch', 1.4, 1500))
for i, (kid, ksc, kb) in enumerate(KEEPS):
    place('study', kid, S.x0 + 0.09, 10.3 + i * 0.35, 0.83 + (0.03 if kid == 'vintage_binocular' else 0), rz=70 + 25 * i, budget=kb, scale=ksc, extra=f'sv{i + 1}')
for i in range(6): slot('cash', S.x1 - 0.42 + (i % 3) * 0.13, S.y0 + 0.2 + (i // 3) * 0.2, F0 + 0.75, 0)
# garage: the number plates of the cars he has had, along the south wall
for i in range(9): slot('plates', -24.6 + i * 0.62, G.y0 + 0.012, G0 + 1.55, math.pi)

# ---------------------------------------------------------------------------------- the terrace and the yard: lit by the game
extf = []


def outside(id, x, y, z=0.0, face='S', rz=None, budget=1500, scale=1.0, solid=False):
    ob = kit.load(id, int(budget * 0.72), scale)
    yaw = math.radians(FACE[face] if rz is None else rz)
    ob.location = (x, y, z); ob.rotation_euler = (0, 0, yaw)
    extf.append(ob)
    if solid:
        d = ob['dims']
        gbox(x - d[0] / 2, x + d[0] / 2, y - d[1] / 2, y + d[1] / 2, z, z + d[2], yaw)
    return ob


# the terrace over the garage: a table by the door, a fire and chairs, planters along the parapet, a grill
outside('outdoor_table_chair_set_01', -14.6, 10.6, TZ, rz=20, budget=3000, solid=True)
outside('stone_fire_pit', -20.0, 9.0, TZ, budget=2000, solid=True)
for cx, cy, cr in ((-21.4, 9.6, -70), (-20.6, 7.6, 20), (-18.7, 9.8, 110)): outside('plastic_monobloc_chair_01', cx, cy, TZ, rz=cr, budget=1500)
for px in (-23.5, -20.5, -17.5): outside('planter_box_02' if px != -20.5 else 'planter_box_01', px, 15.55, TZ, face='S', budget=4000, solid=True)
ext.box(-13.6, -12.8, 14.6, 15.1, TZ + 0.55, TZ + 0.85, 'black'); ext.box(-13.55, -12.85, 14.65, 15.05, TZ + 0.85, TZ + 0.87, 'steel')
for lx, ly in ((-13.55, 14.65), (-12.85, 14.65), (-13.55, 15.05), (-12.85, 15.05)): ext.box(lx - 0.02, lx + 0.02, ly - 0.02, ly + 0.02, TZ, TZ + 0.55, 'black', 'z-z+')
gbox(-13.6, -12.8, 14.6, 15.1, TZ, TZ + 0.87)
# the yard: a trellis with the tea table under it, a hoop on the court, planters by the east wall, the air conditioner's box
TX0, TX1, TY0, TY1 = -8.4, -3.6, -5.2, -1.2
for px in (TX0, (TX0 + TX1) / 2, TX1):
    for py in (TY0, TY1):
        ext.box(px - 0.06, px + 0.06, py - 0.06, py + 0.06, 0.0, 2.45, 'timber', 'z-z+'); gbox(px - 0.06, px + 0.06, py - 0.06, py + 0.06, 0, 2.45)
for py in (TY0, TY1): ext.box(TX0 - 0.3, TX1 + 0.3, py - 0.05, py + 0.05, 2.45, 2.6, 'timber')
for i in range(11):
    sx = TX0 - 0.15 + i * (TX1 - TX0 + 0.3) / 10
    ext.box(sx - 0.03, sx + 0.03, TY0 - 0.35, TY1 + 0.35, 2.6, 2.69, 'timber')
outside('chinese_tea_table', -6.0, -3.2, 0.03, budget=2500, solid=True)
for sx, sy in ((-6.0, -2.35), (-6.0, -4.05), (-6.85, -3.2), (-5.15, -3.2)): outside('chinese_stool', sx, sy, 0.03, rz=0 if sx == -6.0 else 90, budget=1200)
outside('tea_set_01', -6.0, -3.2, 0.03 + 0.499, rz=30, budget=2500, scale=0.5)
HX, HY = -13.0, 0.6
ext.box(HX - 0.07, HX + 0.07, HY - 0.07, HY + 0.07, 0.0, 3.05, 'frame', 'z-'); gbox(HX - 0.07, HX + 0.07, HY - 0.07, HY + 0.07, 0, 3.05)
ext.box(HX - 0.9, HX, HY - 0.04, HY + 0.04, 2.95, 3.05, 'frame')
ext.box(HX - 0.95, HX - 0.9, HY - 0.9, HY + 0.9, 2.85, 3.9, 'white')
for a, b, c, d in ((-1.42, -0.95, -0.24, -0.21), (-1.42, -0.95, 0.21, 0.24), (-1.42, -1.39, -0.24, 0.24)): ext.box(HX + a, HX + b, HY + c, HY + d, 3.03, 3.06, 'hoop')
for py in (6.2, 8.0, 9.8): outside('planter_box_01', 0.55, py, 0.03, face='E', budget=4000, solid=True)
outside('exterior_aircon_unit', -19.0, 16.12 + 0.19, 0.35, face='N', budget=2500)
# ---------------------------------------------------------------------------------- lightmaps' layout
ZONES = {'g': 2048, 'gar': 2048, 'u': 2048}
FURN = {'g': 2048, 'gar': 1024, 'u': 2048}
ATLAS = {'g': 4096, 'gar': 2048, 'u': 4096}   # the furniture's colours, one image a zone in the lightmap's layout
for z, size in ZONES.items():
    k = kit.pack_lightmap([r.shell for r in ROOMS.values() if r.zone == z], size)
    print(f'zone {z}: shell lightmap {size}, {k:.0f} texels a metre')
for z, size in FURN.items():
    obs = [o for r in ROOMS.values() if r.zone == z for o in r.furn]
    k = kit.furniture_lightmap_uvs(obs, size)
    print(f'zone {z}: furniture lightmap {size}, {len(obs)} pieces, {k:.0f} texels a metre, {sum(len(p.vertices) - 2 for o in obs for p in o.data.polygons)} triangles')
def joined(obs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    if len(obs) > 1: bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    ob.name = name
    return ob


shell_obs, furn_obs = {}, {}   # furn_obs: the room's furniture as one object, then its extras (each its own)
for r in ROOMS.values():
    shell_obs[r.id] = r.shell.build(col)
    main = [o for o in r.furn if 'extra' not in o]
    extras = [(o, o['extra']) for o in r.furn if 'extra' in o]   # read before the join deletes the others
    out = [joined(main, f'{r.id}__furn')] if main else []
    for o, tag in extras: out.append(joined([o], f'{r.id}__{tag}'))
    if out: furn_obs[r.id] = out
extf_ob = joined(extf, 'ext__furn') if extf else None
ext_ob = ext.build(col)
glass_ob = glass.build(col)
kit.no_metal()
kit.cycles(scene, SAMPLES)
for z, size in ATLAS.items(): kit.furniture_atlas([o for r in ROOMS.values() if r.zone == z for o in furn_obs.get(r.id, [])], size, f'furnatlas_{z}', col)

# ---------------------------------------------------------------------------------- light
kit.cycles(scene, SAMPLES)
world = bpy.data.worlds.new('sky'); scene.world = world; world.use_nodes = True
bg = world.node_tree.nodes['Background']
SUN_DIR = Vector((0.52, 0.66, -0.54)).normalized()   # in at the south windows, towards the north-east
SUN = 4.2
if NIGHT:
    bg.inputs['Color'].default_value = (0.02, 0.03, 0.06, 1); bg.inputs['Strength'].default_value = 0.25
    for r in ROOMS.values():
        for i, (x, y, z, w, rad) in enumerate(r.lights):
            l = bpy.data.lights.new(f'{r.id}{i}', 'POINT'); l.energy = w; l.color = (1.0, 0.74, 0.5) if r.id != 'garage' else (0.9, 0.95, 1.0); l.shadow_soft_size = rad
            o = bpy.data.objects.new(l.name, l); col.objects.link(o); o.location = (x, y, z)
    tvl = bpy.data.lights.new('tvglow', 'AREA'); tvl.energy = 12; tvl.color = (0.55, 0.7, 1.0); tvl.shape = 'RECTANGLE'; tvl.size = 1.2; tvl.size_y = 0.7
    to = bpy.data.objects.new('tvglow', tvl); col.objects.link(to); to.location = (TVX, L.y1 - 0.07, F0 + 1.35); to.rotation_euler = (math.radians(-90), 0, 0)
else:
    sky = world.node_tree.nodes.new('ShaderNodeTexSky')
    kinds = [e.identifier for e in sky.bl_rna.properties['sky_type'].enum_items]
    sky.sky_type = next(k for k in ('MULTIPLE_SCATTERING', 'NISHITA', 'HOSEK_WILKIE', 'PREETHAM') if k in kinds)
    if hasattr(sky, 'sun_disc'): sky.sun_disc = False
    if hasattr(sky, 'sun_elevation'): sky.sun_elevation = math.asin(-SUN_DIR.z); sky.sun_rotation = math.atan2(-SUN_DIR.x, -SUN_DIR.y)
    world.node_tree.links.new(sky.outputs[0], bg.inputs['Color'])
    bg.inputs['Strength'].default_value = 0.75
    sun = bpy.data.lights.new('sun', 'SUN'); sun.energy = SUN; sun.angle = math.radians(1.2); sun.color = (1.0, 0.93, 0.82)
    so = bpy.data.objects.new('sun', sun); col.objects.link(so)
    so.rotation_euler = SUN_DIR.to_track_quat('-Z', 'Y').to_euler()
    # a light portal in every window: the sky is sampled through them. An area light looks down its -Z.
    for i, o in enumerate(OPENINGS):
        if o['kind'] not in ('window', 'slider', 'front', 'gdoor') and not o.get('ext'): continue
        low, high = side_rooms(o)
        inward = 1 if (high and (not low or not o.get('ext'))) else -1
        if o.get('ext'): inward = 1 if high else -1
        l = bpy.data.lights.new(f'portal{i}', 'AREA'); l.shape = 'RECTANGLE'; l.size = o['a1'] - o['a0']; l.size_y = o['zb1'] - o['zb0']; l.cycles.is_portal = True
        po = bpy.data.objects.new(l.name, l); col.objects.link(po)
        mid, zc = (o['a0'] + o['a1']) / 2, (o['zb0'] + o['zb1']) / 2
        d = Vector((inward, 0, 0)) if o['axis'] == 'x' else Vector((0, inward, 0))
        po.location = P(o, mid, -inward * o['half'], zc)
        po.rotation_euler = d.to_track_quat('-Z', 'Z').to_euler()
bpy.ops.mesh.primitive_plane_add(size=160, location=(-12, 0, -0.02))
ground = bpy.context.object; ground.name = 'ground'
ground.data.materials.append(flat_mat('ground', (0.2, 0.26, 0.13), 0.9, own=True))
glass_ob.hide_render = True
# the roller door: open in the day's bake (the bay by the door is lit from outside), shut at night
if NIGHT:
    bpy.ops.mesh.primitive_plane_add(size=1, location=(-26.0, 10.0, G0 + 1.35), rotation=(0, math.radians(90), 0))
    rd = bpy.context.object; rd.scale = (2.7, 5.0, 1); rd.name = 'rollerdoor'; rd.data.materials.append(M['tv'])

# ---------------------------------------------------------------------------------- previews
if '--preview' in argv:
    cam = bpy.data.cameras.new('cam'); cam.lens = 18
    co = bpy.data.objects.new('cam', cam); col.objects.link(co)
    scene.camera = co
    scene.render.resolution_x, scene.render.resolution_y = 800, 450
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    vt = [e.identifier for e in scene.view_settings.bl_rna.properties['view_transform'].enum_items]
    scene.view_settings.view_transform = 'AgX' if 'AgX' in vt else 'Filmic'
    scene.view_settings.exposure = 1.3 if not NIGHT else 0.0
    VIEWS = {
        'living': ((-3.6, 4.5, 1.7), (-7.6, 7.6, 0.9)), 'living2': ((-9.2, 8.1, 1.7), (-5.5, 5.0, 0.9)), 'dining': ((-4.2, 4.5, 1.7), (-0.8, 7.2, 1.0)),
        'kitchen': ((-3.0, 8.9, 1.75), (-0.8, 12.6, 1.0)), 'study': ((-9.2, 8.9, 1.75), (-6.8, 12.4, 1.0)), 'bath': ((-5.7, 8.8, 1.8), (-4.4, 12.2, 0.9)),
        'hall': ((-10.7, 4.4, 1.7), (-10.8, 9.5, 1.3)), 'stair': ((-10.2, 8.9, 1.7), (-10.4, 12.5, 2.2)), 'uhall': ((-10.0, 8.9, F1 + 1.6), (-11.0, 12.5, F1 + 0.6)),
        'master': ((-9.1, 4.5, F1 + 1.7), (-5.0, 7.8, F1 + 0.8)), 'master2': ((-3.9, 4.5, F1 + 1.7), (-8.0, 7.8, F1 + 0.9)), 'closet': ((-9.9, 4.5, F1 + 1.7), (-11.6, 7.6, F1 + 1.0)),
        'mbath': ((-3.2, 4.5, F1 + 1.75), (-0.8, 8.4, F1 + 0.8)), 'corridor': ((-9.2, 9.3, F1 + 1.65), (-4.0, 8.8, F1 + 1.3)), 'game': ((-5.4, 10.0, F1 + 1.7), (-9.0, 12.4, F1 + 1.0)),
        'guest': ((-4.7, 10.0, F1 + 1.7), (-0.8, 12.4, F1 + 0.8)), 'gameset': ((-8.8, 11.4, F1 + 1.5), (-5.6, 12.2, F1 + 0.8)), 'terrace': ((-13.0, 5.0, F1 + 1.8), (-21.0, 12.0, F1 + 0.3)), 'yard': ((-1.0, -9.0, 2.2), (-7.0, 0.0, 1.2)),
        'garage': ((-25.4, 4.6, 2.0), (-16.0, 13.0, 0.8)), 'garage2': ((-12.6, 15.4, 2.0), (-22.0, 7.0, 0.8)),
        'ext': ((-14.0, -9.0, 5.5), (-10.0, 8.0, 2.5)), 'ext2': ((8.0, -4.0, 4.0), (-8.0, 9.0, 2.5)), 'top': ((-12.0, 3.0, 24.0), (-12.0, 9.5, 0.0)),
    }
    only = arg('--views')
    for name, (frm, to_) in VIEWS.items():
        if only and name not in only.split(','): continue
        co.location = frm
        co.rotation_euler = (Vector(to_) - Vector(frm)).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = f'{OUT}/pv_{name}{"_night" if NIGHT else ""}.png'
        bpy.ops.render.render(write_still=True)
    scene.cycles.samples = SAMPLES

# ---------------------------------------------------------------------------------- bake and export
sfx = '_night' if NIGHT else ''
if '--bake' in argv:
    for z, size in ZONES.items(): kit.bake([shell_obs[r.id] for r in ROOMS.values() if r.zone == z], size, f'lm_{z}_shell{sfx}', col)
    for z, size in ({} if '--shell-only' in argv else FURN).items(): kit.bake([o for r in ROOMS.values() if r.zone == z for o in furn_obs.get(r.id, [])], size, f'lm_{z}_furn{sfx}', col)

if '--export' in argv or ('--bake' in argv and not NIGHT and '--shell-only' not in argv):
    kit.export_only_colour()
    bpy.ops.object.select_all(action='DESELECT')
    for o in [*shell_obs.values(), *[o for l in furn_obs.values() for o in l], ext_ob, extf_ob, glass_ob]:
        if o: o.select_set(True)
    glass_ob.hide_render = False
    bpy.ops.export_scene.gltf(filepath=f'{OUT}/house.glb', export_format='GLB', use_selection=True, export_apply=True,
                              export_yup=True, export_texcoords=True, export_normals=True, export_materials='EXPORT', export_image_format='AUTO', export_vertex_color='MATERIAL')
    def room_light(r, suffix):
        """The room's mean baked light (its floor and walls): the game evens the rooms out by it, as an eye adapts."""
        f = f'{OUT}/lm_{r.zone}_shell{suffix}.npy'
        if not os.path.exists(f) or not r.shell.lm: return None
        a = np.load(f); n = a.shape[0]; tot = w = 0.0
        for (x, y, lw, lh), (sw, sh), mi in zip(r.shell.lm, r.shell.size, r.shell.mi):
            if sw * sh < 0.5 or r.shell.mats[mi] not in (r.floor, r.wallm): continue
            px = a[int(y * n):max(int(y * n) + 1, int((y + lh) * n)), int(x * n):max(int(x * n) + 1, int((x + lw) * n))]
            tot += float(np.median(px.mean(2))) * sw * sh; w += sw * sh
        return round(tot / w, 4) if w else None
    rooms = {r.id: {'zone': r.zone, 'lum': room_light(r, ''), 'lumNight': room_light(r, '_night'), 'min': [round(r.x0, 3), round(r.zf, 3), round(-r.y1, 3)], 'max': [round(r.x1, 3), round(r.zc, 3), round(-r.y0, 3)],
                    'lamps': [[round(x, 2), round(z, 2), round(-y, 2)] for x, y, z, w, rad in r.lights]} for r in ROOMS.values()}
    # the well is one space with the hall: its reflections' box runs up to the upper ceiling there
    json.dump({'sun': SUN, 'sunDir': list(SUN_DIR), 'rooms': rooms, 'zones': {z: {'furn': z in FURN} for z in ZONES}, 'colliders': COL, 'spots': SPOTS, 'slots': SLOTS, 'walls': WALLS,
               'levels': {'garage': G0, 'ground': F0, 'upper': F1, 'roof': ROOF}}, open(f'{OUT}/house.json', 'w'))
    print('exported', os.path.getsize(f'{OUT}/house.glb') // 1024, 'KB,', len(COL), 'colliders')
