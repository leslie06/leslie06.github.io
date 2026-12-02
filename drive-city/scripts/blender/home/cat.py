# 家里的猫（docs/home-design.md 第 3 步，2026-12-01）：一只胖橘，白肚皮白爪子。没有现成的 CC0 猫模型，自己做：
# 每个姿势是一堆融在一起的球（metaball），转成网格、抹平、减面；颜色写进顶点色（橘色带虎斑、白胸口白爪、粉鼻子粉耳朵），
# 再把环境光遮蔽和「上亮下暗」烘进顶点色——游戏里不受场景灯影响，颜色乘房间的平均光照（和进度陈列一样）。
# 姿势：sit 坐、loaf 揣手趴、curl 蜷着睡、stand 站、walk0..walk5 走路的六帧（游戏里翻页）。
#   .scratch/bpyenv/bin/python3 scripts/blender/home/cat.py <out dir> [--preview]
# 坐标：猫的鼻子朝 +X，Z 向上，脚底在 Z=0（导出成 glTF 后鼻子朝 +X、y 向上；游戏里按 yaw 转）。单位米。
import bpy, bmesh, math, os, sys
import numpy as np
from mathutils import Vector
from mathutils.kdtree import KDTree

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
OUT = argv[0] if argv and not argv[0].startswith('--') else '.scratch/home3/cat'
os.makedirs(OUT, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

ORANGE, DARK, WHITE, PINK = (0.82, 0.44, 0.15), (0.42, 0.17, 0.04), (0.93, 0.90, 0.84), (0.86, 0.50, 0.48)


class Pose:
    """A pose as balls: (centre, radii, part). `part`: 'o' orange (striped along `axis`), 'w' white, 'p' pink."""
    def __init__(self):
        self.balls = []

    def ball(self, c, r, part='o', axis=None, s=None):
        r = (r, r, r) if isinstance(r, (int, float)) else r
        self.balls.append((Vector(c), Vector(r), part, None if axis is None else Vector(axis), s))

    def chain(self, pts, r0, r1, part='o', step=0.012, parts=None, ringed=False):
        """Balls along a polyline, the radius going r0 -> r1; `parts(u)` picks the part along it."""
        pts = [Vector(p) for p in pts]
        seg = [(pts[i + 1] - pts[i]).length for i in range(len(pts) - 1)]
        total = sum(seg)
        n = max(2, int(total / step))
        for k in range(n + 1):
            u = k / n
            d = u * total
            i = 0
            while i < len(seg) - 1 and d > seg[i]: d -= seg[i]; i += 1
            p = pts[i].lerp(pts[i + 1], d / seg[i] if seg[i] else 0)
            ax = (pts[i + 1] - pts[i]).normalized()
            self.ball(p, r0 + (r1 - r0) * u, parts(u) if parts else part, ax, u * total if ringed else None)

    def head(self, c, yaw=0.0, pitch=0.0, sleepy=False):
        """The head at `c`, looking along +X turned by yaw (about Z) and pitched down by `pitch`."""
        c = Vector(c)
        cy, sy, cp, sp = math.cos(yaw), math.sin(yaw), math.cos(pitch), math.sin(pitch)
        def w(x, y, z):   # head-local -> world
            x, z = x * cp + z * sp, -x * sp + z * cp
            return c + Vector((x * cy - y * sy, x * sy + y * cy, z))
        self.ball(c, (0.064, 0.068, 0.058), 'o', w(0, 1, 0) - c)
        for s in (-1, 1): self.ball(w(0.040, s * 0.026, -0.024), 0.024, 'w')      # cheeks
        self.ball(w(0.054, 0, -0.018), 0.028, 'w')                                 # muzzle
        self.ball(w(0.076, 0, -0.008), 0.0105, 'p')                                # nose
        self.ball(w(0.036, 0, -0.040), 0.022, 'w')                                 # chin
        self.extras = getattr(self, 'extras', [])
        for s in (-1, 1):
            self.extras.append(('ear', w(-0.006, s * 0.040, 0.040), w(-0.010, s * 0.052, 0.094), w(0, 1, 0) - c))
            self.extras.append(('shut' if sleepy else 'eye', w(0.050, s * 0.030, 0.012), w(1, 0, 0) - c, w(0, 1, 0) - c))


def tail_on_ground(P, start, sweep, radius, z=0.016, r0=0.019, r1=0.012, turn=1):
    """The tail laid round the body on the floor: an arc of `sweep` radians about the body's centre from `start`."""
    cx, cy = 0.0, 0.0
    a0 = math.atan2(start[1] - cy, start[0] - cx)
    pts = [Vector(start)]
    for k in range(1, 9):
        a = a0 + turn * sweep * k / 8
        rr = radius * (1 + 0.04 * k / 8)
        pts.append(Vector((cx + rr * math.cos(a), cy + rr * math.sin(a), z)))
    P.chain(pts, r0, r1, 'o', parts=lambda u: 'w' if u > 0.9 else 'o', ringed=True)


def stand(phase=None):
    """Standing; with `phase` (0..1) a frame of the walk: diagonal pairs, the body bobbing a little."""
    P = Pose()
    bob = 0.004 * math.cos(phase * 4 * math.pi) if phase is not None else 0
    Z = 0.178 + bob
    P.ball((0.095, 0, Z), (0.088, 0.074, 0.082), 'o', (1, 0, 0))            # chest
    P.ball((-0.02, 0, Z - 0.010), (0.118, 0.090, 0.094), 'o', (1, 0, 0))    # belly: a well-fed cat
    P.ball((-0.145, 0, Z + 0.002), (0.088, 0.078, 0.084), 'o', (1, 0, 0))   # rump
    P.ball((0.10, 0, Z - 0.062), (0.060, 0.045, 0.040), 'w')                # white chest
    P.ball((-0.02, 0, Z - 0.088), (0.095, 0.056, 0.030), 'w')               # white belly
    P.chain([(0.14, 0, Z + 0.03), (0.185, 0, Z + 0.062)], 0.054, 0.050, 'o')   # neck
    nod = 0.006 * math.sin(phase * 4 * math.pi) if phase is not None else 0
    P.head((0.226, 0, Z + 0.084 + nod), pitch=0.12)
    def leg(front, side, ph):
        # ph: 0..1 in this leg's cycle: 0-0.6 on the ground moving back, 0.6-1 lifted swinging forward
        if phase is None: dx, lift = 0.0, 0.0
        elif ph < 0.6: dx, lift = 0.05 - 0.10 * ph / 0.6, 0.0
        else: u = (ph - 0.6) / 0.4; dx, lift = -0.05 + 0.10 * u, 0.028 * math.sin(u * math.pi)
        y = side * 0.043
        if front:
            sh = Vector((0.115, y, Z - 0.035)); paw = Vector((0.118 + dx, y, 0.018 + lift))
            el = sh.lerp(paw, 0.5) + Vector((-0.012 - 0.3 * lift, 0, 0))
            P.chain([sh, el, paw], 0.034, 0.024, parts=lambda u: 'w' if u > 0.62 else 'o')
            P.ball(paw + Vector((0.012, 0, -0.002)), (0.022, 0.018, 0.015), 'w')
        else:
            y = side * 0.05
            hip = Vector((-0.15, y, Z - 0.03)); paw = Vector((-0.165 + dx, y, 0.018 + lift))
            knee = Vector((-0.118 + dx * 0.4, y, 0.100 + lift * 0.5)); hock = Vector((-0.190 + dx * 0.8, y, 0.056 + lift))
            P.ball(hip.lerp(knee, 0.4), (0.056, 0.036, 0.056), 'o', (0, 0, 1))   # thigh
            P.chain([knee, hock, paw], 0.030, 0.022, parts=lambda u: 'w' if u > 0.7 else 'o')
            P.ball(paw + Vector((0.014, 0, -0.002)), (0.024, 0.018, 0.015), 'w')
    ph = phase or 0
    leg(True, 1, ph % 1); leg(False, -1, (ph + 0.08) % 1); leg(True, -1, (ph + 0.5) % 1); leg(False, 1, (ph + 0.58) % 1)
    sway = 0.02 * math.sin(ph * 2 * math.pi) if phase is not None else 0.012
    P.chain([(-0.205, 0, Z + 0.035), (-0.265, sway * 0.5, Z + 0.075), (-0.305, sway, Z + 0.145), (-0.31, sway * 1.4, Z + 0.215), (-0.29, sway * 1.2, Z + 0.26)],
            0.022, 0.013, parts=lambda u: 'w' if u > 0.9 else 'o', ringed=True)
    P.spine = lambda v: (v.x, math.atan2(v.y, v.z - Z))
    return P


def sit():
    P = Pose()
    P.ball((-0.055, 0, 0.098), (0.098, 0.090, 0.096), 'o', (0.3, 0, 1))      # haunches on the floor
    P.ball((-0.005, 0, 0.175), (0.080, 0.074, 0.105), 'o', (0.3, 0, 1))      # the back rising to the shoulders
    P.ball((0.035, 0, 0.245), (0.060, 0.058, 0.060), 'o', (0.3, 0, 1))       # shoulders
    P.ball((0.050, 0, 0.175), (0.040, 0.046, 0.080), 'w')                    # white bib
    P.head((0.068, 0, 0.318), pitch=0.05)
    for s in (-1, 1):
        P.chain([(0.050, s * 0.034, 0.20), (0.062, s * 0.034, 0.10), (0.064, s * 0.034, 0.020)], 0.030, 0.021, parts=lambda u: 'w' if u > 0.78 else 'o')
        P.ball((0.078, s * 0.034, 0.016), (0.024, 0.020, 0.015), 'w')
        P.ball((-0.035, s * 0.078, 0.066), (0.074, 0.040, 0.066), 'o', (0, 0, 1))   # folded thigh
        P.ball((0.030, s * 0.076, 0.020), (0.040, 0.022, 0.019), 'w')              # hind paw peeping out
    tail_on_ground(P, (-0.125, -0.03, 0.03), 2.6, 0.128, turn=-1, r0=0.022)
    P.spine = lambda v: (v.z * 0.9 - v.x * 0.4, math.atan2(v.y, -(v.x + 0.02)))
    return P


def loaf():
    P = Pose()
    P.ball((-0.02, 0, 0.092), (0.17, 0.102, 0.094), 'o', (1, 0, 0))          # one long well-fed body
    P.ball((-0.10, 0, 0.096), (0.09, 0.100, 0.092), 'o', (1, 0, 0))
    P.ball((0.075, 0, 0.098), (0.085, 0.096, 0.090), 'o', (1, 0, 0))
    P.ball((0.125, 0, 0.060), (0.045, 0.062, 0.050), 'w')                    # the tucked paws under the chest
    P.head((0.168, 0, 0.150), pitch=0.10, sleepy=True)
    tail_on_ground(P, (-0.165, 0.03, 0.03), 2.0, 0.165, turn=1, r0=0.022)
    P.spine = lambda v: (v.x, math.atan2(v.y, v.z - 0.05))
    return P


def curl():
    P = Pose()
    R = 0.088
    # the body bent round in a ring, rump to shoulders; the middle filled by the belly and the tucked legs (no hole)
    arc = [(R * math.cos(a), R * math.sin(a), 0.072) for a in np.linspace(math.radians(-160), math.radians(140), 12)]
    P.chain(arc, 0.076, 0.066, 'o', step=0.016)
    P.ball((0, 0, 0.070), (0.082, 0.082, 0.062), 'o')                        # the middle, as high as the ring
    P.ball((R * math.cos(math.radians(150)) * 0.6, R * math.sin(math.radians(150)) * 0.6, 0.040), (0.05, 0.05, 0.03), 'w')   # chest fur
    # the head laid on the rump where the ring closes, chin down, ears up: you see the face and the ears
    ha = math.radians(158)
    P.head(((R + 0.03) * math.cos(ha), (R + 0.03) * math.sin(ha), 0.142), yaw=ha + math.radians(55), pitch=0.42, sleepy=True)
    for a in (195, 215): P.ball((0.075 * math.cos(math.radians(a)), 0.075 * math.sin(math.radians(a)), 0.030), (0.027, 0.021, 0.017), 'w')
    # the tail round the outside, its tip over the nose
    t = [((R + 0.07) * math.cos(a), (R + 0.07) * math.sin(a), 0.024) for a in np.linspace(math.radians(-160), math.radians(-335), 9)]
    P.chain(t, 0.021, 0.013, parts=lambda u: 'w' if u > 0.9 else 'o', ringed=True)
    # stripes run round the ring
    P.spine = lambda v: (math.atan2(v.y, v.x) * R, math.atan2(math.hypot(v.x, v.y) - R, v.z - 0.05))
    return P


EARS = []


def build(name, P):
    EARS.clear()
    mb = bpy.data.metaballs.new(name)
    mb.resolution = 0.0045; mb.render_resolution = 0.0045; mb.threshold = 0.6
    ob = bpy.data.objects.new(name, mb)
    scene.collection.objects.link(ob)
    for c, r, part, ax, _ in P.balls:
        e = mb.elements.new(type='ELLIPSOID')
        e.co = c
        e.radius = 2.0     # the ellipsoid's size is size_* × radius; with threshold 0.6 the surface sits near size
        e.size_x, e.size_y, e.size_z = r.x * 0.64, r.y * 0.64, r.z * 0.64
        e.stiffness = 2.0
    bpy.context.view_layer.objects.active = ob
    ob.select_set(True)
    bpy.context.view_layer.update()
    bpy.ops.object.convert(target='MESH')
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    me = ob.data
    # smooth the lumps where balls meet, then thin the mesh
    # (a Laplacian smooth keeps the volume: the plain one shrank the legs and the tail as it took the seams out)
    sm = ob.modifiers.new('smooth', 'LAPLACIANSMOOTH'); sm.lambda_factor = 0.8; sm.iterations = 12; sm.use_volume_preserve = True
    bpy.ops.object.modifier_apply(modifier='smooth')
    sm = ob.modifiers.new('smooth', 'SMOOTH'); sm.factor = 0.6; sm.iterations = 8
    bpy.ops.object.modifier_apply(modifier='smooth')
    dec = ob.modifiers.new('dec', 'DECIMATE'); dec.ratio = min(1.0, 5000 / max(1, len(me.polygons) * 2))
    bpy.ops.object.modifier_apply(modifier='dec')
    me = ob.data
    # colour by the nearest ball (distance over its radius); the orange parts get the tabby by the cat's own spine
    # (`P.spine(v)`: how far along the back, and the angle round it from the top), so the bands run on from one ball to
    # the next and curve down the flanks; the tail by its length
    col = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    spine = getattr(P, 'spine', lambda v: (v.x, math.atan2(v.y, v.z)))
    sm = lambda x, a, b: min(1.0, max(0.0, (x - a) / (b - a)))
    for v in me.vertices:
        best, bd = None, 1e9
        for ball in P.balls:
            c, r, part, ax, sl = ball
            d = v.co - c
            q = math.sqrt((d.x / r.x) ** 2 + (d.y / r.y) ** 2 + (d.z / r.z) ** 2)
            if part != 'o': q *= 0.86     # the white and pink patches win where they touch
            if q < bd: best, bd = ball, q
        c, r, part, ax, sl = best
        if part == 'w': rgb = WHITE
        elif part == 'p': rgb = PINK
        else:
            up = sm(v.normal.z, -0.3, 0.25)          # fading out towards the underside
            if sl is not None:
                band = 0.5 + 0.5 * math.sin(sl * 2 * math.pi / 0.034)
                k = sm(band, 0.55, 0.8) * 0.75
            else:
                along, round_ = spine(v.co)
                # the bands bow back as they run down the side, and wobble a little
                band = 0.5 + 0.5 * math.sin((along + 0.022 * abs(round_)) * 2 * math.pi / 0.036 + 0.25 * math.sin(v.co.y * 60 + v.co.z * 40))
                k = sm(band, 0.58, 0.82) * 0.72 * up
                # the darker line down the middle of the back
                k = max(k, sm(0.35 - abs(round_), 0.0, 0.2) * 0.55 * up)
            rgb = tuple(ORANGE[i] * (1 - k) + DARK[i] * k for i in range(3))
        col.data[v.index].color = (*rgb, 1)
    ob.select_set(False)
    # the ears and the eyes are their own little meshes (a ball cannot be thin)
    parts = [ob]
    from mathutils.bvhtree import BVHTree
    skin = BVHTree.FromObject(ob, bpy.context.evaluated_depsgraph_get())
    def onto(p, d):
        """Where the ray from 0.12 m out along d, coming back towards p, meets the skin (p itself if it misses)."""
        d = d.normalized()
        hit = skin.ray_cast(p + d * 0.12, -d, 0.3)[0]
        return hit if hit is not None else p
    for ex in getattr(P, 'extras', []):
        if ex[0] == 'ear':
            _, base, tip, side = ex
            up0 = (tip - base).normalized()
            base = onto(base, up0) - up0 * 0.008
            tip = base + up0 * 0.050
            m = bpy.data.meshes.new('ear'); bm = bmesh.new()
            up = (tip - base); side = side.normalized(); fwd = up.cross(side).normalized()
            a, b = base - side * 0.032 + fwd * 0.010, base + side * 0.032 + fwd * 0.010
            back = base - fwd * 0.024
            vs = [bm.verts.new(p) for p in (a, b, back, tip)]
            for f in ((0, 1, 3), (1, 2, 3), (2, 0, 3)): bm.faces.new([vs[i] for i in f])
            bm.to_mesh(m); bm.free()
            ca = m.color_attributes.new('Color', 'FLOAT_COLOR', 'CORNER')
            for poly in m.polygons:
                for li in poly.loop_indices: ca.data[li].color = ((*PINK, 1) if poly.index == 0 else (*ORANGE, 1))
            o = bpy.data.objects.new('ear', m); scene.collection.objects.link(o); parts.append(o)
            EARS.extend([tuple(round(x, 4) for x in p) for p in (a, b, back, tip)])
        else:
            kind, c, fwd, side = ex
            c = onto(c, fwd)
            bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=0.0108, location=c - fwd.normalized() * 0.0015)
            o = bpy.context.object
            # flat against the face: local X along the look direction
            o.rotation_euler = fwd.to_track_quat('X', 'Z').to_euler()
            o.scale = (0.3, 1.3, 0.2) if kind == 'shut' else (0.3, 1.0, 0.95)
            bpy.context.view_layer.update()
            ca = o.data.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
            for v in o.data.vertices:
                # an amber eye with a dark pupil in front; shut: a dark line
                front = (o.matrix_world @ v.co - c).normalized().dot(fwd.normalized()) if kind == 'eye' else 0
                ca.data[v.index].color = (0.02, 0.02, 0.02, 1) if (kind == 'shut' or abs((o.matrix_world @ v.co - c).dot(side.normalized())) < 0.0035) else (0.62, 0.50, 0.10, 1)
            parts.append(o)
    # one mesh: the corner colours of the ears become the same attribute as the body's
    for o in parts[1:]:
        if o.data.color_attributes[0].domain != 'CORNER': continue
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        o.select_set(True)
        if o.data.color_attributes[0].domain == 'POINT':
            bpy.context.view_layer.objects.active = o
            bpy.ops.geometry.attribute_convert(mode='GENERIC', domain='CORNER', data_type='FLOAT_COLOR')
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.join()
    ob = bpy.context.object
    ob.name = name
    for p in ob.data.polygons: p.use_smooth = True
    return ob


def shade(ob):
    """Ambient occlusion (with the floor under it) and a soft light from above, multiplied into the colours."""
    me = ob.data
    me.calc_loop_triangles()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    from mathutils.bvhtree import BVHTree
    bvh = BVHTree.FromObject(ob, depsgraph)
    rng = np.random.default_rng(3)
    dirs = rng.normal(size=(128, 3)); dirs /= np.linalg.norm(dirs, axis=1)[:, None]
    col = me.color_attributes['Color']
    ao = {}
    for v in me.vertices:
        n = v.normal
        open_, tot = 0.0, 0.0
        for d in dirs:
            d = Vector(d)
            w = d.dot(n)
            if w <= 0.05: continue
            tot += w
            o = v.co + n * 0.004
            hit = bvh.ray_cast(o, d, 0.16)[0]
            floor = d.z < 0 and o.z / -d.z < 0.16      # the floor it stands on
            if hit is None and not floor: open_ += w
        a = open_ / tot if tot else 1
        ao[v.index] = 0.9 if tuple(round(x, 4) for x in v.co) in EARS else (0.30 + 0.70 * a) * (0.80 + 0.20 * max(0.0, n.z) + 0.06 * min(0.0, n.z))
    # (each vertex's occlusion from a handful of random rays is noisy: averaged with its neighbours it reads as shading,
    # not as the mottling the first cat had)
    nb = {v.index: [] for v in me.vertices}
    for e in me.edges: a, b = e.vertices; nb[a].append(b); nb[b].append(a)
    for _ in range(3):
        ao = {i: 0.5 * k + 0.5 * (sum(ao[j] for j in nb[i]) / len(nb[i]) if nb[i] else k) for i, k in ao.items()}
    for poly in me.polygons:
        for li, vi in zip(poly.loop_indices, poly.vertices):
            c = col.data[li].color
            k = ao[vi]
            col.data[li].color = (c[0] * k, c[1] * k, c[2] * k, 1)


POSES = {'sit': sit(), 'loaf': loaf(), 'curl': curl(), 'stand': stand()}
for i in range(6): POSES[f'walk{i}'] = stand(i / 6)
mat = bpy.data.materials.new('cat')
mat.use_nodes = True
bsdf = mat.node_tree.nodes['Principled BSDF']
vc = mat.node_tree.nodes.new('ShaderNodeVertexColor'); vc.layer_name = 'Color'
mat.node_tree.links.new(vc.outputs['Color'], bsdf.inputs['Base Color'])
bsdf.inputs['Roughness'].default_value = 0.9
obs = []
for i, (name, P) in enumerate(POSES.items()):
    ob = build(name, P)
    shade(ob)
    ob.data.materials.append(mat)
    obs.append(ob)
    print(name, len(ob.data.polygons), 'faces', 'z', round(min(v.co.z for v in ob.data.vertices), 3), round(max(v.co.z for v in ob.data.vertices), 3))

if '--preview' in argv:
    # the poses side by side, lit plainly: a look at the shapes before the game sees them
    for i, ob in enumerate(obs[:5]): ob.location = (i * 0.62, 0, 0)
    for ob in obs[5:]: ob.location = (0, 30, 0)
    bpy.ops.mesh.primitive_plane_add(size=8, location=(1.2, -0.3, 0))
    floor = bpy.context.object; fm = bpy.data.materials.new('floor'); fm.diffuse_color = (0.55, 0.5, 0.45, 1); floor.data.materials.append(fm)
    scene.render.engine = 'CYCLES'; scene.cycles.samples = 48; scene.cycles.device = 'GPU'
    w = bpy.data.worlds.new('w'); scene.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs['Strength'].default_value = 1.0
    sun = bpy.data.lights.new('sun', 'SUN'); sun.energy = 2.5; so = bpy.data.objects.new('sun', sun); so.rotation_euler = (0.9, 0.2, 0.6); scene.collection.objects.link(so)
    cam = bpy.data.cameras.new('cam'); cam.lens = 55; co = bpy.data.objects.new('cam', cam); scene.collection.objects.link(co); scene.camera = co
    scene.render.resolution_x, scene.render.resolution_y = 1600, 800
    for tag, loc, at in (('a', (1.25, -3.6, 1.0), (1.25, 0, 0.12)), ('b', (4.6, 2.2, 0.9), (1.3, 0, 0.12)), ('c', (0.75, -0.75, 0.45), (0.0, 0, 0.16)), ('d', (3.2, -0.9, 0.45), (2.5, 0, 0.16))):
        co.location = loc
        d = Vector(at) - Vector(loc); co.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = os.path.join(OUT, f'preview_{tag}.png')
        bpy.ops.render.render(write_still=True)
    for ob in obs: ob.location = (0, 0, 0)
    bpy.data.objects.remove(floor)

bpy.ops.object.select_all(action='DESELECT')
for ob in obs: ob.select_set(True)
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'cat.glb'), use_selection=True, export_yup=True, export_apply=True,
                          export_vertex_color='ACTIVE', export_all_vertex_colors=True, export_active_vertex_color_when_no_material=True, export_materials='EXPORT')
print('wrote', os.path.join(OUT, 'cat.glb'), os.path.getsize(os.path.join(OUT, 'cat.glb')) // 1024, 'KB')
