# 我家的 Blender 工具（house.py 用；样板间 showroom.py 是它的前身）：材质、面片、光照图排布、现成模型的摆放、烘焙。
# 坐标：Blender X 东、Y 北、Z 上，和游戏里别墅的本地坐标同一个原点（游戏 x = X，z = -Y，y = Z）。
import bpy, math, os
import numpy as np
from mathutils import Vector

ASSETS = os.path.abspath('art/home/polyhaven')
OUT = '.'
M = {}        # material name -> bpy material
FLAT = {}     # flat colours drawn by the one 'flat' material, as vertex colours: name -> (r, g, b)
TILE = {}     # material name -> metres one texture tile covers (default 1)


def setup(out):
    global OUT
    OUT = out
    os.makedirs(OUT, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    return bpy.context.scene


def derived(tex, name, towards, amount, gain=(1, 1, 1)):
    """The texture's colour mixed `amount` of the way to `towards`, times `gain`, saved beside the output: a tint the
    exported file carries (a node in the material would be in the bake and not in the game)."""
    src = bpy.data.images.load(f'{ASSETS}/{tex}/{tex}_diff.jpg')
    w, h = src.size
    px = np.array(src.pixels[:], dtype=np.float32).reshape(h, w, 4)
    px[:, :, :3] = (px[:, :, :3] * (1 - amount) + np.array(towards, dtype=np.float32) * amount) * np.array(gain, dtype=np.float32)
    out = bpy.data.images.new(name, w, h)
    out.pixels = np.clip(px, 0, 1).ravel()
    os.makedirs(f'{OUT}/tex', exist_ok=True)
    out.filepath_raw = f'{OUT}/tex/{name}.jpg'; out.file_format = 'JPEG'; out.save()
    return bpy.data.images.load(f'{OUT}/tex/{name}.jpg')


def tex_mat(name, tex, tile=1.0, image=None, rough=0.6):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    p = nt.nodes['Principled BSDF']
    d = f'{ASSETS}/{tex}'
    img = nt.nodes.new('ShaderNodeTexImage')
    img.image = image or bpy.data.images.load(f'{d}/{tex}_diff.jpg')
    nt.links.new(img.outputs['Color'], p.inputs['Base Color'])
    if os.path.exists(f'{d}/{tex}_nor.jpg'):
        n = nt.nodes.new('ShaderNodeTexImage'); n.image = bpy.data.images.load(f'{d}/{tex}_nor.jpg'); n.image.colorspace_settings.name = 'Non-Color'
        nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(n.outputs['Color'], nm.inputs['Color']); nt.links.new(nm.outputs[0], p.inputs['Normal'])
    p.inputs['Roughness'].default_value = rough
    M[name] = m; TILE[name] = tile
    return m


def flat_mat(name, color, rough=0.6, own=False):
    """A plain colour. Unless `own` (a material the game treats specially: the television, glass, a mirror), it is not a
    material of its own: its faces are drawn by the one 'flat' material with the colour on their vertices, so a room's
    trims, frames, door leaves, ceiling and fittings are one draw call instead of ten."""
    if not own:
        FLAT[name] = color
        if 'flat' not in M:
            m = bpy.data.materials.new('flat')
            m.use_nodes = True
            p = m.node_tree.nodes['Principled BSDF']
            vc = m.node_tree.nodes.new('ShaderNodeVertexColor'); vc.layer_name = 'Col'
            m.node_tree.links.new(vc.outputs['Color'], p.inputs['Base Color'])
            p.inputs['Roughness'].default_value = 0.6
            M['flat'] = m
        return M['flat']
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Roughness'].default_value = rough
    M[name] = m
    return m


class Mesh:
    """Quads gathered per material into one object. UVs: metres over the material's tile along the face's own axes;
    lightmap UVs are given later by `pack_lightmap` (every quad its own rectangle of the atlas)."""
    def __init__(self, name):
        self.name, self.v, self.f, self.uv, self.mi, self.mats, self.size, self.lm, self.col, self.src = name, [], [], [], [], [], [], [], [], []

    def quad(self, a, b, c, d, mat):
        """Counter-clockwise seen from the side the normal points to: the normal is (b - a) x (d - a)."""
        a, b, c, d = Vector(a), Vector(b), Vector(c), Vector(d)
        i = len(self.v)
        self.v += [a, b, c, d]; self.f.append((i, i + 1, i + 2, i + 3))
        u, v = (b - a), (d - a)
        if u.length < 1e-6 or v.length < 1e-6:
            self.v = self.v[:-4]; self.f.pop(); return
        s = TILE.get(mat, 1.0)
        ud, vd = u.normalized(), v.normalized()
        self.uv.append([(p.dot(ud) / s, p.dot(vd) / s) for p in (a, b, c, d)])
        self.src.append(mat)   # the name asked for (a flat colour keeps it here: house.py sorts faces by it)
        self.col.append(FLAT.get(mat, (1.0, 1.0, 1.0)))
        if mat in FLAT: mat = 'flat'
        if mat not in self.mats: self.mats.append(mat)
        self.mi.append(self.mats.index(mat))
        self.size.append((u.length, v.length))

    def box(self, x0, x1, y0, y1, z0, z1, mat, skip='', top=None):
        """All six faces outward but those named in `skip` (x-, x+, y-, y+, z-, z+); `top` another material for z+."""
        if 'z+' not in skip: self.quad((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1), top or mat)
        if 'z-' not in skip: self.quad((x0, y1, z0), (x1, y1, z0), (x1, y0, z0), (x0, y0, z0), mat)
        if 'y-' not in skip: self.quad((x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1), mat)
        if 'y+' not in skip: self.quad((x1, y1, z0), (x0, y1, z0), (x0, y1, z1), (x1, y1, z1), mat)
        if 'x-' not in skip: self.quad((x0, y1, z0), (x0, y0, z0), (x0, y0, z1), (x0, y1, z1), mat)
        if 'x+' not in skip: self.quad((x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (x1, y0, z1), mat)

    def wall(self, axis, c, lo, hi, z0, z1, facing, mat):
        """A piece of wall in the plane x = c (axis 'x', running lo..hi in y) or y = c (axis 'y', in x), facing +1 or -1 along that axis."""
        if hi - lo < 1e-4 or z1 - z0 < 1e-4: return
        if axis == 'x':
            a, b = ((c, lo), (c, hi)) if facing > 0 else ((c, hi), (c, lo))
        else:
            a, b = ((hi, c), (lo, c)) if facing > 0 else ((lo, c), (hi, c))
        self.quad((*a, z0), (*b, z0), (*b, z1), (*a, z1), mat)

    def build(self, collection):
        if not self.f: return None
        me = bpy.data.meshes.new(self.name)
        me.from_pydata([tuple(p) for p in self.v], [], self.f)
        uvl = me.uv_layers.new(name='UVMap')
        for poly, uvs, mi in zip(me.polygons, self.uv, self.mi):
            poly.material_index = mi
            for li, uv in zip(poly.loop_indices, uvs): uvl.data[li].uv = uv
        if self.lm:
            lm = me.uv_layers.new(name='LM')
            for poly, r in zip(me.polygons, self.lm):
                x, y, w, h = r
                for li, uv in zip(poly.loop_indices, ((x, y), (x + w, y), (x + w, y + h), (x, y + h))): lm.data[li].uv = uv
        ca = me.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
        for poly, c in zip(me.polygons, self.col):
            for li in poly.loop_indices: ca.data[li].color = (*c, 1.0)
        me.color_attributes.active_color = ca; me.color_attributes.render_color_index = 0
        for m in self.mats: me.materials.append(M[m])
        ob = bpy.data.objects.new(self.name, me)
        collection.objects.link(ob)
        return ob


def pack_lightmap(meshes, size, pad=2.5, lo=4):
    """Every quad of these meshes a rectangle of one atlas, at one texel density (the most that fits): shelves of
    rectangles sorted by height. Returns the density in texels a metre."""
    quads = [(m, i, w, h) for m in meshes for i, (w, h) in enumerate(m.size)]
    quads.sort(key=lambda q: -q[3])

    def lay(k):
        x = y = row = 0.0
        out = []
        for m, i, w, h in quads:
            pw, ph = max(lo, w * k) + 2 * pad, max(lo, h * k) + 2 * pad
            if pw > size: return None
            if x + pw > size: x, y, row = 0.0, y + row, 0.0
            out.append((x, y, pw, ph)); x += pw; row = max(row, ph)
        return out if y + row <= size else None

    a, b = 1.0, 600.0
    for _ in range(40):
        mid = (a + b) / 2
        if lay(mid): a = mid
        else: b = mid
    rects = lay(a)
    for m in meshes: m.lm = [None] * len(m.size)
    for (m, i, w, h), (x, y, pw, ph) in zip(quads, rects):
        m.lm[i] = ((x + pad) / size, (y + pad) / size, (pw - 2 * pad) / size, (ph - 2 * pad) / size)
    return a


def load(id, budget=None, scale=1.0):
    """A Poly Haven model as one object: its base centre at the origin, facing -Y (south). `budget`: triangles at most."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=f'{ASSETS}/{id}/{id}.gltf')
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == 'MESH']
    empties = [o.name for o in new if o.type != 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes: o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    if len(meshes) > 1: bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for n in empties:
        if n in bpy.data.objects: bpy.data.objects.remove(bpy.data.objects[n])
    tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if ob.data.shape_keys: ob.shape_key_clear()   # a modifier will not apply over them
    if budget and tris > budget * 1.15:
        mod = ob.modifiers.new('dec', 'DECIMATE'); mod.ratio = budget / tris
        bpy.ops.object.modifier_apply(modifier=mod.name)
    co = np.array([v.co[:] for v in ob.data.vertices])
    lo, hi = co.min(0), co.max(0)
    off = Vector(((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]))
    for v in ob.data.vertices: v.co -= off
    ob['dims'] = [float(hi[i] - lo[i]) * scale for i in range(3)]
    ob.name = id
    ob.rotation_mode = 'XYZ'   # the importer leaves quaternions, and a quaternion object ignores rotation_euler
    ob.scale = (scale,) * 3
    return ob


def furniture_lightmap_uvs(obs, size, pad=3):
    """The furniture's lightmap UVs: every piece keeps its own unwrap (Poly Haven's are unique: their textures are
    baked), scaled into a square cell of one atlas, the cells sized by surface area."""
    cells = []
    for ob in obs:
        me = ob.data
        uv = me.uv_layers[0].data
        sc = ob.scale[0] ** 2
        per = {}
        for poly in me.polygons:
            e = per.setdefault(poly.material_index, [0.0, 1e9, 1e9, -1e9, -1e9])
            e[0] += poly.area * sc
            for li in poly.loop_indices:
                u, v = uv[li].uv
                e[1] = min(e[1], u); e[2] = min(e[2], v); e[3] = max(e[3], u); e[4] = max(e[4], v)
        for slot, e in per.items(): cells.append([ob, slot, max(e[0], 1e-4), e[1:]])
    cells.sort(key=lambda c: -c[2])
    lo_px = 12 / size

    def pack(k):
        x = y = row = 0.0
        out = []
        for c in cells:
            w = max(lo_px, math.sqrt(c[2]) * k)
            if w > 1: return None
            if x + w > 1: x, y, row = 0.0, y + row, 0.0
            out.append((x, y, w)); x += w; row = max(row, w)
        return out if y + row <= 1 else None

    a, b = 0.0, 4.0
    for _ in range(40):
        mid = (a + b) / 2
        if pack(mid): a = mid
        else: b = mid
    rects = pack(a)
    where = {(c[0].name, c[1]): (r, c[3]) for c, r in zip(cells, rects)}
    p = pad / size
    for ob in obs:
        me = ob.data
        lm = me.uv_layers.new(name='LM')
        uv = me.uv_layers[0].data
        for poly in me.polygons:
            (x, y, w), (u0, v0, u1, v1) = where[(ob.name, poly.material_index)]
            su, sv = (w - 2 * p) / max(u1 - u0, 1e-6), (w - 2 * p) / max(v1 - v0, 1e-6)
            for li in poly.loop_indices:
                u, v = uv[li].uv
                lm.data[li].uv = (x + p + (u - u0) * su, y + p + (v - v0) * sv)
    return a * size


def no_metal():
    """A diffuse bake of a metal is black: every material is a dielectric for the bake."""
    for m in bpy.data.materials:
        if not m.use_nodes: continue
        for n in m.node_tree.nodes:
            if n.type == 'BSDF_PRINCIPLED':
                for l in list(n.inputs['Metallic'].links): m.node_tree.links.remove(l)
                n.inputs['Metallic'].default_value = 0


def cycles(scene, samples):
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    try:
        prefs.compute_device_type = 'METAL'; prefs.get_devices()
        for d in prefs.devices: d.use = True
        scene.cycles.device = 'GPU'
    except Exception as e:
        print('no GPU:', e)
    scene.cycles.samples = samples
    scene.cycles.max_bounces = 8; scene.cycles.diffuse_bounces = 6
    scene.cycles.sample_clamp_indirect = 6.0


def bake(obs, size, name, collection):
    """The objects' diffuse lighting (direct and indirect, no colour) into one image by their LM UVs, saved as <name>.npy.
    They are baked as one joined copy (one BVH build, one pass), the originals left as they are."""
    obs = [o for o in obs if o is not None]
    if not obs: return
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.duplicate()
    copies = list(bpy.context.selected_objects)
    for o in obs: o.hide_render = True   # the copy stands in for them
    bpy.context.view_layer.objects.active = copies[0]
    if len(copies) > 1: bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    img = bpy.data.images.new(name, size, size, alpha=False, float_buffer=True)
    made = []
    for m in ob.data.materials:
        if m.name in made: continue
        n = m.node_tree.nodes.new('ShaderNodeTexImage'); n.image = img; n.name = 'BAKE'
        m.node_tree.nodes.active = n; made.append(m.name)
    ob.data.uv_layers.active = ob.data.uv_layers['LM']
    bpy.context.scene.render.bake.margin = 3
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, uv_layer='LM', use_clear=True, margin=3)
    px = np.array(img.pixels[:], dtype=np.float32).reshape(size, size, 4)[:, :, :3]
    np.save(f'{OUT}/{name}.npy', px)
    for mn in made: bpy.data.materials[mn].node_tree.nodes.remove(bpy.data.materials[mn].node_tree.nodes['BAKE'])
    bpy.data.objects.remove(ob)
    bpy.data.images.remove(img)
    for o in obs: o.hide_render = False
    print(f'{name}: baked {size}, p50 {float(np.percentile(px, 50)):.3f} p99 {float(np.percentile(px, 99)):.2f}', flush=True)


def export_only_colour():
    """The game draws the house unlit, albedo times lightmap: only the base colour goes into the file."""
    for m in bpy.data.materials:
        if not m.use_nodes: continue
        nt = m.node_tree
        for n in list(nt.nodes):
            if n.type == 'BSDF_PRINCIPLED':
                for inp in ('Normal', 'Roughness', 'Metallic', 'Specular IOR Level'):
                    if inp in n.inputs:
                        for l in list(n.inputs[inp].links): nt.links.remove(l)


GLOWS = ('ceiling_globe', 'pipe_lamp_glass', 'fluorescent', 'desk_lamp')   # the game lights these at night: they keep their materials


def special(m):
    """A furniture material that cannot go into the atlas: cut out or see-through, or one the game lights at night."""
    if any(g in m.name for g in GLOWS): return True
    if m.name.startswith(('ceramic', 'chrome')): return True   # the bathroom's white china and taps: their own sheen in the game
    if not m.use_nodes: return False
    for n in m.node_tree.nodes:
        if n.type == 'BSDF_PRINCIPLED':
            a = n.inputs['Alpha']
            if a.is_linked or a.default_value < 0.999: return True
    return False


def furniture_atlas(obs, size, name, collection):
    """The furniture's colours into one image in the lightmap's layout, and one material for all of it: a room's forty
    pieces with forty textures are one draw call (and one texture instead of forty). Cut-out leaves, glass and the lamps
    the game lights keep their own materials."""
    obs = [o for o in obs if o is not None]
    if not obs: return None
    bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.duplicate()
    copies = list(bpy.context.selected_objects)
    for o in obs: o.hide_render = True
    bpy.context.view_layer.objects.active = copies[0]
    if len(copies) > 1: bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    img = bpy.data.images.new(name, size, size, alpha=False)
    made = []
    for m in ob.data.materials:
        if m.name in made: continue
        n = m.node_tree.nodes.new('ShaderNodeTexImage'); n.image = img; n.name = 'BAKE'
        m.node_tree.nodes.active = n; made.append(m.name)
    ob.data.uv_layers.active = ob.data.uv_layers['LM']
    scene = bpy.context.scene
    keep = scene.cycles.samples
    scene.cycles.samples = 1
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'}, uv_layer='LM', use_clear=True, margin=6)
    scene.cycles.samples = keep
    os.makedirs(f'{OUT}/tex', exist_ok=True)
    img.filepath_raw = f'{OUT}/tex/{name}.png'; img.file_format = 'PNG'; img.save()
    for mn in made: bpy.data.materials[mn].node_tree.nodes.remove(bpy.data.materials[mn].node_tree.nodes['BAKE'])
    bpy.data.objects.remove(ob)
    for o in obs: o.hide_render = False
    # the one material: the atlas by the lightmap's UVs
    am = bpy.data.materials.new(name)
    am.use_nodes = True
    nt = am.node_tree
    p = nt.nodes['Principled BSDF']
    uv = nt.nodes.new('ShaderNodeUVMap'); uv.uv_map = 'LM'
    it = nt.nodes.new('ShaderNodeTexImage'); it.image = bpy.data.images.load(f'{OUT}/tex/{name}.png')
    nt.links.new(uv.outputs['UV'], it.inputs['Vector']); nt.links.new(it.outputs['Color'], p.inputs['Base Color'])
    p.inputs['Roughness'].default_value = 0.6
    for o in obs:
        slots = o.data.materials
        to = None
        remap = {}
        for i, m in enumerate(slots):
            if m is None or special(m): continue
            if to is None: to = i
            remap[i] = to
        if to is None: continue
        for poly in o.data.polygons:
            if poly.material_index in remap: poly.material_index = remap[poly.material_index]
        slots[to] = am
        bpy.ops.object.select_all(action='DESELECT')
        o.select_set(True); bpy.context.view_layer.objects.active = o
        bpy.ops.object.material_slot_remove_unused()
    print(f'{name}: atlas {size}, {len(made)} materials into one', flush=True)
    return am
