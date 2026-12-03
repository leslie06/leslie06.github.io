"""
选人卡片的照片（2026-12-03，「在新用户进游戏的时候，可以选一个」）：原始 FBX 用 Eevee 渲半身像（四分之三侧、暖色主光、冷色
轮廓光、透明背景），scripts/hero/portrait.mjs 再转成 WebP 放到 public/models/characters/<persona>.portrait.webp。

  .scratch/bpyenv/bin/python3 scripts/hero/portrait.py -- art/characters/男主.fbx .scratch/persona/chenye.png
"""
import bpy, sys, math
import numpy as np
from mathutils import Vector

src, out = sys.argv[sys.argv.index("--") + 1:][:2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=src)
o = next(o for o in bpy.data.objects if o.type == "MESH")
co = np.array([o.matrix_world @ v.co for v in o.data.vertices])
top, bot = co[:, 2].max(), co[:, 2].min()
H = top - bot
sc = bpy.context.scene
eng = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
sc.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in eng else "BLENDER_EEVEE"
sc.render.resolution_x, sc.render.resolution_y = 480, 600
sc.render.film_transparent = True
sc.view_settings.view_transform = "AgX" if "AgX" in [x.identifier for x in bpy.types.ColorManagedViewSettings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
try:
    sc.view_settings.look = "AgX - Medium High Contrast"
except TypeError:
    pass
w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.6, 0.7, 1)
w.node_tree.nodes["Background"].inputs[1].default_value = 0.15


def light(kind, energy, color, loc, size=1.0):
    L = bpy.data.lights.new(kind, kind)
    L.energy = energy; L.color = color
    if kind == "AREA":
        L.size = size
    lo = bpy.data.objects.new(kind, L); sc.collection.objects.link(lo)
    lo.location = Vector(loc) * H
    d = Vector((0, 0, bot + 0.8 * H)) - lo.location
    lo.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


light("AREA", 200, (1.0, 0.88, 0.74), (-0.9, -1.4, 1.2), 1.2)      # key, warm, front left
light("AREA", 30, (0.75, 0.85, 1.0), (1.2, -0.8, 0.9), 1.5)       # fill, cool
light("AREA", 320, (0.7, 0.8, 1.0), (0.6, 1.3, 1.1), 0.8)         # rim, behind right
cam = bpy.data.cameras.new("c"); cam.lens = 85
co_ = bpy.data.objects.new("c", cam); sc.collection.objects.link(co_); sc.camera = co_
# head and shoulders down to the waist, turned a little to the left
aim = Vector((0, 0, bot + 0.83 * H))
a = math.radians(-20)
co_.location = aim + Vector((math.sin(a), -math.cos(a), 0.02)) * (1.2 * H)
co_.rotation_euler = (aim - co_.location).to_track_quat("-Z", "Y").to_euler()
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
